import { T } from '../i18n';
import { CompileError } from './model';

// The small JavaScript of lab 64: numbers, true, false, undefined and functions, which may be nested and may be values.
// One parser serves four purposes: it can build the tree of a function, or only check it and note which names it uses,
// or jump over it with the help of an earlier note, or count braces until the function ends. What it does with a
// nested function is decided by the loader (lazy.ts), so every count comes from tokens that were really read.

export interface LzSpan {
  start: number;
  end: number;
}
export const LZ_LIMITS = {
  source: 2000, functions: 24, params: 4, depth: 8, steps: 40_000, calls: 60, prints: 200, integer: 2 ** 31 - 1,
};
/** A mistake that JavaScript itself reports before the program runs, not a limit of this page. */
export class LzEarlyError extends CompileError {}
const problem = (at: LzSpan, message: string) => ({ stage: 'lazy' as const, message, start: at.start, end: at.end });
const fail = (at: LzSpan, message: string): never => { throw new CompileError(problem(at, message)); };
const early = (at: LzSpan, message: string): never => { throw new LzEarlyError(problem(at, message)); };

/* ----------------------------------------------------------------- scanner */

export interface LzToken extends LzSpan {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
}
const SYMBOLS = ['===', '!==', '=>', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '...', '+', '-', '*', '/', '%', '=', '<', '>', '!', '?', ':', '(', ')', '{', '}', '[', ']', ',', ';', '.', '"', "'", '`', '&', '|', '^', '~', '#'];
const MISSING_SYMBOLS = new Set(['=>', '==', '!=', '++', '--', '+=', '-=', '*=', '/=', '...', '/', '%', '?', ':', '[', ']', '.', '"', "'", '`', '&', '|', '^', '~', '#']);
/** Reserved in JavaScript and used here. */
const USED = new Set(['const', 'else', 'false', 'function', 'if', 'let', 'return', 'true', 'while']);
/** Names that mean something fixed in JavaScript, or that this page keeps for itself. */
const TAKEN = new Set(['print', 'undefined', 'NaN', 'Infinity', 'arguments', 'eval']);
/** Every word V8 looks for (src/parsing/keywords.txt, V8 12.4), with those reserved in strict mode only. */
export const JS_KEYWORDS = [
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum',
  'export', 'extends', 'false', 'finally', 'for', 'function', 'get', 'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'let', 'new',
  'null', 'of', 'package', 'private', 'protected', 'public', 'return', 'set', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try',
  'typeof', 'using', 'var', 'void', 'while', 'with', 'yield',
];
/** Keywords only in some places; elsewhere they are names like any other. */
export const JS_CONTEXTUAL = new Set(['async', 'get', 'of', 'set', 'using']);
const RESERVED = new Set(JS_KEYWORDS.filter((word) => !JS_CONTEXTUAL.has(word)));

export function scanLazy(source: string): LzToken[] {
  if (source.length > LZ_LIMITS.source) fail({ start: LZ_LIMITS.source, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
  const tokens: LzToken[] = [];
  let at = 0;
  while (at < source.length) {
    if (/\s/.test(source[at])) {
      at++;
      continue;
    }
    if (source.startsWith('//', at)) {
      while (at < source.length && source[at] !== '\n') at++;
      continue;
    }
    const found = /^(?:[A-Za-z_$][\w$]*|\d+)/.exec(source.slice(at))?.[0] ?? SYMBOLS.find((symbol) => source.startsWith(symbol, at));
    if (!found) return fail({ start: at, end: at + 1 }, T('看不懂字符「{#0}」。', source[at]));
    const token: LzToken = { kind: /^\d/.test(found) ? 'number' : /^[\w$]/.test(found) ? 'name' : 'symbol', text: found, start: at, end: at + found.length };
    if (MISSING_SYMBOLS.has(found) || (RESERVED.has(found) && !USED.has(found))) {
      const instead: Record<string, string> = { '==': '===', '!=': '!==' };
      fail(token, instead[found] ? T('本页的方言没有 {#0}，请写成 {#1}。', found, instead[found]) : T('本页的方言没有 {#0}，请换一种写法。', found));
    }
    if (token.kind === 'number' && /[A-Za-z_$]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && (Number(found) > LZ_LIMITS.integer || /^0\d/.test(found))) fail(token, T('整数写成十进制，最大是 2147483647。'));
    tokens.push(token);
    at = token.end;
  }
  const extra = tokens.filter((token) => token.text === 'function')[LZ_LIMITS.functions];
  if (extra) fail(extra, T('最多写 {#0} 个函数。', LZ_LIMITS.functions));
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* -------------------------------------------------------------------- tree */

export type LzExpr = LzSpan & (
  | { kind: 'literal'; value: number | boolean | undefined }
  | { kind: 'name'; name: string }
  | { kind: 'unary'; operator: '-' | '!'; operand: LzExpr }
  | { kind: 'binary'; operator: string; left: LzExpr; right: LzExpr }
  | { kind: 'call'; callee: LzExpr; args: LzExpr[] }
  | { kind: 'function'; id: number }
);
/** Statements with names of their own; `shared` are the names that a function inside also uses. */
export interface LzBlock {
  body: LzStmt[];
  shared: Set<string>;
}
export type LzStmt = LzSpan & (
  | { kind: 'declare'; name: string; fixed: boolean; value?: LzExpr }
  | { kind: 'assign'; name: string; value: LzExpr }
  | { kind: 'function'; name: string; id: number }
  | { kind: 'if'; condition: LzExpr; then: LzBlock; otherwise?: LzBlock }
  | { kind: 'while'; condition: LzExpr; body: LzBlock }
  | { kind: 'return'; value?: LzExpr }
  | { kind: 'print'; value: LzExpr }
  | { kind: 'run'; value: LzExpr }
);
export interface LzTree {
  params: string[];
  block: LzBlock;
}

/** What a look at a function tells without a tree: where it ends, and which names of the outside it uses. */
export interface LzNote {
  /** Index of the token behind the closing brace. */
  next: number;
  end: number;
  outside: string[];
}
/** What is known of a function from the text around it. */
export interface LzHead {
  /** Index of the token `(` in front of the parameters; it also serves as the number of the function. */
  id: number;
  start: number;
  name?: string;
  /** Written as (function … or !function …, which looks like a call right away. */
  hinted: boolean;
  depth: number;
}
/** How the parser goes on when it meets a nested function: it returns the note, and moves the cursor itself. */
export type LzNested = (parser: LzParser, head: LzHead, building: boolean) => LzNote;

/* ------------------------------------------------------------------ parser */

interface Scope {
  parent?: Scope;
  /** The function this scope belongs to; names that cross into another function have to be shared. */
  owner: object;
  names: Map<string, 'variable' | 'param' | 'function'>;
  shared: Set<string>;
  /** Names used here or further in, and whether a function inside uses them. */
  used: Map<string, boolean>;
}
const PRECEDENCE: Record<string, number> = { '||': 1, '&&': 2, '===': 3, '!==': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6 };
/** After these an expression cannot go on, in this dialect or in JavaScript. */
const CLOSING = new Set([')', '}', ';', ',', '+', '*', '<', '>', '<=', '>=', '===', '!==', '&&', '||', '=']);

/** All parsers of one run write into the same tally. */
export interface LzTally {
  /** For every token how often it was read. */
  seen: number[];
  /** Nodes of the trees built. */
  nodes: number;
}
export class LzParser {
  cursor: number;
  private scope?: Scope;
  private nesting = 0;
  private inFunction: boolean;
  constructor(readonly tokens: LzToken[], readonly tally: LzTally, from: number, private building: boolean, private depth: number, private nested: LzNested) {
    this.cursor = from;
    this.inFunction = depth > 0;
  }

  peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  is(text: string, ahead = 0) { return this.peek(ahead).text === text && this.peek(ahead).kind !== 'eof'; }
  take(expected?: string): LzToken {
    const token = this.peek();
    if (expected && !this.is(expected)) {
      const message = T('期望「{#0}」，实际读到「{#1}」。', expected, token.text);
      // A bracket that is never closed is a mistake in JavaScript too; other surprises may only be missing here.
      // A missing semicolon may be fine: JavaScript puts some in by itself.
      if (expected !== ';' && (token.kind === 'eof' || ((expected === ')' || expected === '}') && [';', '}'].includes(token.text)))) early(token, message);
      fail(token, message);
    }
    this.tally.seen[this.cursor]++;
    this.cursor++;
    return token;
  }
  private name(): LzToken {
    const token = this.peek();
    if (token.kind === 'name' && RESERVED.has(token.text)) early(token, T('{#0} 是关键字，不能当名字。', token.text));
    if (token.kind === 'name' && TAKEN.has(token.text)) fail(token, T('{#0} 在本页另有用处，请换一个名字。', token.text));
    if (token.kind !== 'name') fail(token, T('这里需要 ASCII 标识符。'));
    return this.take();
  }
  private node<R>(make: () => R): R {
    if (!this.building) return undefined as R;
    this.tally.nodes++;
    return make();
  }
  private span(from: LzSpan): LzSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private nest<R>(read: () => R): R {
    if (++this.nesting > 64) fail(this.peek(), T('语法嵌套超过 {#0} 层，请缩小示例。', 64));
    const result = read();
    this.nesting--;
    return result;
  }

  /* names */

  private open(owner: object) { this.scope = { parent: this.scope, owner, names: new Map(), shared: new Set(), used: new Map() }; }
  private declare(token: LzToken, kind: 'variable' | 'param' | 'function') {
    const known = this.scope!.names.get(token.text);
    // JavaScript lets a function replace a parameter or a function of the same name; this page does not.
    if (known && kind === 'function' && known !== 'variable') fail(token, T('本页不许用函数盖掉同名的参数或函数，请换一个名字。'));
    if (known) early(token, T('{#0} 已经声明过了。', token.text));
    this.scope!.names.set(token.text, kind);
  }
  private use(name: string, inside = false) { this.scope!.used.set(name, inside || !!this.scope!.used.get(name)); }
  /** Names that are not declared here belong further out. */
  private close(): Set<string> {
    const { names, used, shared, parent, owner } = this.scope!;
    for (const [name, inside] of used) {
      if (names.has(name)) {
        if (inside) shared.add(name);
      } else if (parent) {
        parent.used.set(name, inside || parent.owner !== owner || !!parent.used.get(name));
      }
    }
    this.scope = parent;
    return shared;
  }

  /* functions */

  /** Stands on the bracket in front of the parameters and reads to the closing brace. */
  function(): { tree?: LzTree; note: LzNote } {
    const outer = { scope: this.scope, inFunction: this.inFunction, nesting: this.nesting };
    const owner = {};
    const outside: Scope = { owner: {}, names: new Map(), shared: new Set(), used: new Map() };
    this.scope = outside;
    this.inFunction = true;
    this.nesting = 0;
    this.open(owner);
    const params: string[] = [];
    this.take('(');
    while (!this.is(')')) {
      if (params.length === LZ_LIMITS.params) fail(this.peek(), T('一个函数最多 {#0} 个参数。', LZ_LIMITS.params));
      const param = this.name();
      this.declare(param, 'param');
      params.push(param.text);
      this.node(() => param);
      if (!this.is(')')) this.take(',');
    }
    this.take(')');
    this.take('{');
    const body = this.statements();
    this.take('}');
    const shared = this.close();
    this.scope = outer.scope;
    this.inFunction = outer.inFunction;
    this.nesting = outer.nesting;
    return {
      tree: this.building ? { params, block: { body, shared } } : undefined,
      note: { next: this.cursor, end: this.tokens[this.cursor - 1].end, outside: [...outside.used.keys()] },
    };
  }
  /** Reads to the closing brace without looking at anything else. */
  braces(): LzNote {
    let depth = 0;
    let opened = false;
    while (!opened || depth) {
      if (this.peek().kind === 'eof') early(this.peek(), T('期望「{#0}」，实际读到「{#1}」。', '}', this.peek().text));
      if (this.is('{')) {
        depth++;
        opened = true;
      }
      if (this.is('}')) depth--;
      this.take();
    }
    return { next: this.cursor, end: this.tokens[this.cursor - 1].end, outside: [] };
  }
  /** Goes on behind a function that was looked at before. */
  jump(note: LzNote) { this.cursor = note.next; }
  /** Reads `function`, the name and then whatever the loader decides; returns the number of the function. */
  private head(declared: boolean, hinted: boolean): { id: number; name?: LzToken } {
    const start = this.take('function');
    if (this.is('*')) fail(this.peek(), T('本页的方言没有 {#0}，请换一种写法。', 'function*'));
    let name: LzToken | undefined;
    if (declared) {
      name = this.name();
      this.declare(name, 'function');
    } else if (!this.is('(')) {
      fail(this.peek(), T('写在式子里的函数，本页不给名字：写成 function (…) { … }。'));
    }
    if (!this.is('(')) this.take('(');
    if (this.depth >= LZ_LIMITS.depth) fail(start, T('函数最多套 {#0} 层。', LZ_LIMITS.depth));
    const id = this.cursor;
    this.depth++;
    const note = this.nested(this, { id, name: name?.text, hinted, depth: this.depth, start: this.tokens[id].start }, this.building);
    this.depth--;
    for (const used of note.outside) this.use(used, true);
    return { id, name };
  }

  /* statements */

  script(): LzBlock {
    this.open(this);
    const body = this.statements();
    if (this.peek().kind !== 'eof') early(this.peek(), T('这个「{#0}」没有对应的开头。', this.peek().text));
    return { body, shared: this.close() };
  }
  private statements(): LzStmt[] {
    const list: LzStmt[] = [];
    while (this.peek().kind !== 'eof' && !this.is('}')) {
      const statement = this.is('function') ? this.declared() : this.statement();
      if (this.building) list.push(statement);
    }
    return list;
  }
  private declared(): LzStmt {
    const start = this.peek();
    const { id, name } = this.head(true, false);
    return this.node(() => ({ kind: 'function', name: name!.text, id, ...this.span(start) }));
  }
  private block(): LzBlock {
    this.take('{');
    this.open(this.scope!.owner);
    const body = this.nest(() => {
      const list: LzStmt[] = [];
      while (this.peek().kind !== 'eof' && !this.is('}')) {
        if (this.is('function')) fail(this.peek(), T('函数声明只能写在最外层，或者直接写在另一个函数里，不能写在 if 和 while 里。'));
        const statement = this.statement();
        if (this.building) list.push(statement);
      }
      return list;
    });
    this.take('}');
    return { body, shared: this.close() };
  }
  private statement(): LzStmt {
    const start = this.peek();
    if (this.is('let') || this.is('const')) {
      const fixed = this.take().text === 'const';
      const name = this.name();
      this.declare(name, 'variable');
      if (fixed && !this.is('=')) early(this.peek(), T('const 声明时就要给出值。'));
      let value: LzExpr | undefined;
      if (this.is('=')) {
        this.take();
        value = this.expression();
      }
      this.take(';');
      return this.node(() => ({ kind: 'declare', name: name.text, fixed, value, ...this.span(start) }));
    }
    if (this.is('if')) {
      this.take();
      this.take('(');
      const condition = this.expression();
      this.take(')');
      const then = this.block();
      let otherwise: LzBlock | undefined;
      if (this.is('else')) {
        this.take();
        if (this.is('if')) {
          this.open(this.scope!.owner);
          const inner = this.nest(() => this.statement());
          otherwise = { body: this.building ? [inner] : [], shared: this.close() };
        } else {
          otherwise = this.block();
        }
      }
      return this.node(() => ({ kind: 'if', condition, then, otherwise, ...this.span(start) }));
    }
    if (this.is('while')) {
      this.take();
      this.take('(');
      const condition = this.expression();
      this.take(')');
      const body = this.block();
      return this.node(() => ({ kind: 'while', condition, body, ...this.span(start) }));
    }
    if (this.is('return')) {
      if (!this.inFunction) early(start, T('return 只能写在函数里。'));
      this.take();
      const value = this.is(';') ? undefined : this.expression();
      this.take(';');
      return this.node(() => ({ kind: 'return', value, ...this.span(start) }));
    }
    if (this.is('print')) {
      this.take();
      this.take('(');
      const value = this.expression();
      this.take(')');
      this.take(';');
      return this.node(() => ({ kind: 'print', value, ...this.span(start) }));
    }
    if (start.kind === 'name' && !RESERVED.has(start.text) && this.is('=', 1)) {
      const name = this.name();
      this.use(name.text);
      this.take('=');
      const value = this.expression();
      this.take(';');
      return this.node(() => ({ kind: 'assign', name: name.text, value, ...this.span(start) }));
    }
    const value = this.expression();
    this.take(';');
    return this.node(() => ({ kind: 'run', value, ...this.span(start) }));
  }

  /* expressions */

  private expression(level = 1): LzExpr {
    return this.nest(() => {
      const start = this.peek();
      let left = this.unary();
      while (this.peek().kind === 'symbol' && (PRECEDENCE[this.peek().text] ?? 0) >= level) {
        const operator = this.take().text;
        const right = this.expression(PRECEDENCE[operator] + 1);
        const first = left;
        left = this.node(() => ({ kind: 'binary', operator, left: first, right, ...this.span(start) }));
      }
      return left;
    });
  }
  private unary(): LzExpr {
    const start = this.peek();
    if (this.is('-') || this.is('!')) {
      const operator = this.take().text as '-' | '!';
      const operand = this.nest(() => (operator === '!' && this.is('function') ? this.calls(true) : this.unary()));
      return this.node(() => ({ kind: 'unary', operator, operand, ...this.span(start) }));
    }
    return this.calls(false);
  }
  private calls(hinted: boolean): LzExpr {
    const start = this.peek();
    let callee = this.primary(hinted);
    while (this.is('(')) {
      this.take();
      const args: LzExpr[] = [];
      while (!this.is(')')) {
        if (args.length === LZ_LIMITS.params) fail(this.peek(), T('一次调用最多写 {#0} 个实参。', LZ_LIMITS.params));
        const arg = this.expression();
        if (this.building) args.push(arg);
        if (!this.is(')')) this.take(',');
      }
      this.take(')');
      const called = callee;
      callee = this.node(() => ({ kind: 'call', callee: called, args, ...this.span(start) }));
    }
    return callee;
  }
  private primary(hinted: boolean): LzExpr {
    const token = this.peek();
    if (this.is('(')) {
      this.take();
      const inner = this.is('function') ? this.bracketed() : this.expression();
      this.take(')');
      return inner;
    }
    if (this.is('function')) {
      const { id } = this.head(false, hinted);
      return this.node(() => ({ kind: 'function', id, ...this.span(token) }));
    }
    if (token.kind === 'number') {
      this.take();
      return this.node(() => ({ kind: 'literal', value: Number(token.text), ...this.span(token) }));
    }
    if (['true', 'false', 'undefined'].includes(token.text)) {
      this.take();
      return this.node(() => ({ kind: 'literal', value: token.text === 'undefined' ? undefined : token.text === 'true', ...this.span(token) }));
    }
    if (token.kind === 'eof' || CLOSING.has(token.text) || (token.kind === 'name' && RESERVED.has(token.text))) {
      early(token, T('这里缺一个值，读到的是「{#0}」。', token.text));
    }
    if (this.is('{')) fail(token, T('本页的方言没有对象，也没有单独的语句块。'));
    if (token.text === 'print') fail(token, T('print 只能单独写成一句 print(x);。'));
    const name = this.name();
    this.use(name.text);
    return this.node(() => ({ kind: 'name', name: name.text, ...this.span(name) }));
  }
  /** Behind an opening bracket: a function that comes first is probably called at once. */
  private bracketed(): LzExpr {
    const start = this.peek();
    let left = this.calls(true);
    while (this.peek().kind === 'symbol' && PRECEDENCE[this.peek().text]) {
      const operator = this.take().text;
      const right = this.expression(PRECEDENCE[operator] + 1);
      const first = left;
      left = this.node(() => ({ kind: 'binary', operator, left: first, right, ...this.span(start) }));
    }
    return left;
  }
}

/* ------------------------------------------------------------- interpreter */

export class LzClosure {
  constructor(readonly id: number, readonly env: Env) {}
}
export type LzValue = number | boolean | undefined | LzClosure;
interface Cell {
  value: LzValue;
  /** A let or const cannot be used before its own line ran. */
  ready: boolean;
  fixed: boolean;
}
class Env {
  readonly cells = new Map<string, Cell>();
  constructor(readonly parent?: Env) {}
  find(name: string): Cell | undefined { return this.cells.get(name) ?? this.parent?.find(name); }
}
export interface LzResult {
  output: string[];
  steps: number;
  error?: string;
  at?: LzSpan;
  /** Stopped by a limit of this page, not by the program. */
  limited?: boolean;
  /** The text is no valid program; `started` says whether part of it had already run by then. */
  syntax?: boolean;
  started?: boolean;
}
class Stop extends Error {
  constructor(message: string, readonly at: LzSpan, readonly limited = false) { super(message); }
}

/** Runs the program; `treeOf` hands over the tree of a function, which may only be made at that moment. */
export function runLazy(load: () => LzBlock, treeOf: (id: number, at: LzSpan) => LzTree): LzResult {
  const output: string[] = [];
  let [steps, calls, started] = [0, 0, false];
  let here: LzSpan = { start: 0, end: 0 };
  const tick = (at: LzSpan) => {
    here = at;
    if (++steps > LZ_LIMITS.steps) throw new Stop(T('执行超过 {#0} 步，已停止。检查循环和递归能不能结束。', LZ_LIMITS.steps), at, true);
  };
  type Done = { value: LzValue } | undefined;
  const number = (value: LzValue, at: LzSpan): number => {
    if (typeof value !== 'number') throw new Stop(value === undefined ? T('这里要一个数，得到的却是 undefined。') : T('这里要一个数。'), at);
    return value;
  };
  const small = (value: number, at: LzSpan): number => {
    if (Math.abs(value) > LZ_LIMITS.integer) throw new Stop(T('结果超出 32 位整数的范围，本页不支持。'), at, true);
    return value + 0;
  };
  const cell = (name: string, env: Env, at: LzSpan): Cell => {
    const found = env.find(name);
    if (!found) throw new Stop(T('{#0} 没有声明过。', name), at);
    if (!found.ready) throw new Stop(T('{#0} 的声明还没有执行到，现在不能用。', name), at);
    return found;
  };
  const evaluate = (expr: LzExpr, env: Env): LzValue => {
    tick(expr);
    switch (expr.kind) {
      case 'literal': return expr.value;
      case 'name': return cell(expr.name, env, expr).value;
      case 'function': return new LzClosure(expr.id, env);
      case 'unary': {
        const value = evaluate(expr.operand, env);
        return expr.operator === '!' ? !value : small(-number(value, expr.operand), expr);
      }
      case 'binary': {
        const left = evaluate(expr.left, env);
        if (expr.operator === '&&') return left ? evaluate(expr.right, env) : left;
        if (expr.operator === '||') return left ? left : evaluate(expr.right, env);
        const right = evaluate(expr.right, env);
        if (expr.operator === '===') return left === right;
        if (expr.operator === '!==') return left !== right;
        const [a, b] = [number(left, expr.left), number(right, expr.right)];
        switch (expr.operator) {
          case '+': return small(a + b, expr);
          case '-': return small(a - b, expr);
          case '*': return small(a * b, expr);
          case '<': return a < b;
          case '<=': return a <= b;
          case '>': return a > b;
          default: return a >= b;
        }
      }
      default: {
        const callee = evaluate(expr.callee, env);
        const args = expr.args.map((item) => evaluate(item, env));
        if (!(callee instanceof LzClosure)) throw new Stop(callee === undefined ? T('undefined 不是函数，不能调用。') : T('这个值不是函数，不能调用。'), expr);
        if (++calls > LZ_LIMITS.calls) throw new Stop(T('函数调用超过 {#0} 层，已停止。', LZ_LIMITS.calls), expr, true);
        const { params, block } = treeOf(callee.id, expr);
        const own = new Env(callee.env);
        params.forEach((param, index) => own.cells.set(param, { value: args[index], ready: true, fixed: false }));
        const result = execute(block, own);
        calls--;
        return result?.value;
      }
    }
  };
  const execute = (block: LzBlock, env: Env): Done => {
    // Functions can be called above their own line; the other names exist too, but are not ready.
    for (const stmt of block.body) {
      if (stmt.kind === 'function') env.cells.set(stmt.name, { value: new LzClosure(stmt.id, env), ready: true, fixed: false });
      if (stmt.kind === 'declare') env.cells.set(stmt.name, { value: undefined, ready: false, fixed: stmt.fixed });
    }
    for (const stmt of block.body) {
      if (stmt.kind === 'function') continue;
      tick(stmt);
      switch (stmt.kind) {
        case 'declare': {
          const value = stmt.value && evaluate(stmt.value, env);
          Object.assign(env.cells.get(stmt.name)!, { value, ready: true });
          break;
        }
        case 'assign': {
          const value = evaluate(stmt.value, env);
          const target = cell(stmt.name, env, stmt);
          if (target.fixed) throw new Stop(T('{#0} 是用 const 声明的，不能再赋值。', stmt.name), stmt);
          target.value = value;
          break;
        }
        case 'if': {
          const done = evaluate(stmt.condition, env) ? execute(stmt.then, new Env(env)) : stmt.otherwise && execute(stmt.otherwise, new Env(env));
          if (done) return done;
          break;
        }
        case 'while':
          while (evaluate(stmt.condition, env)) {
            const done = execute(stmt.body, new Env(env));
            if (done) return done;
            tick(stmt);
          }
          break;
        case 'return': return { value: stmt.value && evaluate(stmt.value, env) };
        case 'print': {
          const value = evaluate(stmt.value, env);
          if (value instanceof LzClosure) throw new Stop(T('print 只能打印数、真假和 undefined。'), stmt);
          if (output.length === LZ_LIMITS.prints) throw new Stop(T('输出超过 {#0} 项，已停止。', LZ_LIMITS.prints), stmt, true);
          output.push(String(value));
          break;
        }
        default: evaluate(stmt.value, env);
      }
    }
    return undefined;
  };
  try {
    const script = load();
    started = true;
    execute(script, new Env());
    return { output, steps, started };
  } catch (error) {
    if (error instanceof Stop) return { output, steps, error: error.message, at: error.at, limited: error.limited || undefined, started };
    if (error instanceof LzEarlyError) {
      const { message, start, end } = error.diagnostic;
      return { output, steps, error: message, at: { start, end }, syntax: true, started };
    }
    if (error instanceof RangeError) return { output, steps, error: T('嵌套太深，已停止。'), at: here, limited: true, started };
    throw error;
  }
}
