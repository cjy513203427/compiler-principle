import { T } from '../i18n';
import { CompileError } from './model';

// The dialect of lab 63: a small part of JavaScript with objects whose properties may come and go at any time.
// Every program it accepts is also a JavaScript program with the same output (print is console.log). This file holds
// the scanner, the parser, the checks and one evaluator; how an object is kept in memory is left to a ShHeap, so that
// five ways of finding a property can run the same program.

export interface ShSpan {
  start: number;
  end: number;
}
export const SH_LIMITS = {
  source: 2000, functions: 8, params: 4, sites: 24, literal: 8, properties: 16, elements: 24, objects: 300,
  steps: 40_000, calls: 60, prints: 200, integer: 2 ** 31 - 1,
};
const fail = (at: ShSpan, message: string): never => {
  throw new CompileError({ stage: 'shapes', message, start: at.start, end: at.end });
};

export type ShExpr = ShSpan & (
  | { kind: 'literal'; value: number | boolean | undefined }
  | { kind: 'name'; name: string }
  | { kind: 'unary'; operator: '-' | '!'; operand: ShExpr }
  | { kind: 'binary'; operator: string; left: ShExpr; right: ShExpr }
  | { kind: 'call'; name: string; args: ShExpr[] }
  | { kind: 'object'; names: string[]; values: ShExpr[] }
  | { kind: 'array'; items: ShExpr[] }
  | { kind: 'get'; object: ShExpr; name: string; site: number }
);
export type ShStmt = ShSpan & (
  | { kind: 'declare'; name: string; fixed: boolean; value: ShExpr }
  | { kind: 'assign'; name: string; value: ShExpr }
  | { kind: 'set'; object: ShExpr; name: string; site: number; value: ShExpr }
  | { kind: 'delete'; object: ShExpr; name: string; site: number }
  | { kind: 'if'; condition: ShExpr; then: ShStmt[]; otherwise?: ShStmt[] }
  | { kind: 'while'; condition: ShExpr; body: ShStmt[] }
  | { kind: 'each'; name: string; list: ShExpr; body: ShStmt[] }
  | { kind: 'return'; value?: ShExpr }
  | { kind: 'print'; value: ShExpr }
  | { kind: 'run'; value: ShExpr }
);
export interface ShFunction extends ShSpan {
  name: string;
  params: string[];
  body: ShStmt[];
}
/** A place in the program that reads, writes or deletes a property. */
export interface ShSite extends ShSpan {
  index: number;
  kind: 'get' | 'set' | 'delete';
  name: string;
  text: string;
  line: number;
}
export interface ShProgram {
  source: string;
  functions: ShFunction[];
  main: ShStmt[];
  sites: ShSite[];
}

/* ----------------------------------------------------------------- scanner */

interface Tok extends ShSpan {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
}
const SYMBOLS = ['===', '!==', '=>', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '...', '+', '-', '*', '/', '%', '=', '<', '>', '!', '?', ':', '(', ')', '{', '}', '[', ']', ',', ';', '.', '"', "'", '`', '&', '|', '^', '~', '#'];
const MISSING = new Set(['=>', '==', '!=', '++', '--', '+=', '-=', '*=', '/=', '...', '/', '%', '?', '"', "'", '`', '&', '|', '^', '~', '#', 'var', 'do', 'break', 'continue', 'switch', 'class', 'new', 'this', 'null', 'typeof', 'instanceof', 'in', 'throw', 'try', 'async', 'await', 'yield', 'super', 'void', 'with', 'import', 'export', 'NaN', 'Infinity', 'arguments', 'eval', 'enum', 'extends', 'static', 'case', 'catch', 'default', 'finally', 'debugger']);
const KEYWORDS = new Set(['let', 'const', 'function', 'if', 'else', 'while', 'for', 'of', 'return', 'print', 'delete', 'true', 'false', 'undefined']);
/** Every object inherits these in JavaScript, so reading them would not give undefined. */
const INHERITED = new Set(['constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString']);
const PRECEDENCE: Record<string, number> = { '||': 1, '&&': 2, '===': 3, '!==': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6 };

function scan(source: string): Tok[] {
  if (source.length > SH_LIMITS.source) fail({ start: SH_LIMITS.source, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
  const tokens: Tok[] = [];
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
    const found = /^(?:[A-Za-z_]\w*|\d+)/.exec(source.slice(at))?.[0] ?? SYMBOLS.find((symbol) => source.startsWith(symbol, at));
    if (!found) return fail({ start: at, end: at + 1 }, T('看不懂字符「{#0}」。', source[at]));
    const token: Tok = { kind: /^\d/.test(found) ? 'number' : /^\w/.test(found) ? 'name' : 'symbol', text: found, start: at, end: at + found.length };
    if (MISSING.has(found)) {
      const instead: Record<string, string> = { '==': '===', '!=': '!==' };
      fail(token, instead[found] ? T('本页的方言没有 {#0}，请写成 {#1}。', found, instead[found]) : T('本页的方言没有 {#0}，请换一种写法。', found));
    }
    if (token.kind === 'number' && /[A-Za-z_]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && (Number(found) > SH_LIMITS.integer || /^0\d/.test(found))) fail(token, T('整数写成十进制，最大是 2147483647。'));
    tokens.push(token);
    at = token.end;
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* ------------------------------------------------------------------ parser */

class Parser {
  private cursor = 0;
  private nesting = 0;
  readonly sites: ShSite[] = [];
  constructor(private source: string, private tokens: Tok[]) {}

  peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  is(text: string, ahead = 0) { return this.peek(ahead).text === text && this.peek(ahead).kind !== 'eof'; }
  get done() { return this.peek().kind === 'eof'; }
  bad(message: string, at: ShSpan = this.peek()): never { return fail(at, message); }
  take(expected?: string) {
    if (expected && !this.is(expected)) this.bad(T('期望「{#0}」，实际读到「{#1}」。', expected, this.peek().text));
    return this.tokens[this.cursor++];
  }
  name(): Tok {
    const token = this.peek();
    if (token.kind === 'name' && KEYWORDS.has(token.text)) this.bad(T('{#0} 是关键字，不能当名字。', token.text));
    if (token.kind !== 'name') this.bad(T('这里需要 ASCII 标识符。'));
    return this.take();
  }
  /** The name of a property: here a keyword is fine, but not a name that every object inherits. */
  property(): Tok {
    const token = this.peek();
    if (token.kind !== 'name') this.bad(T('这里需要 ASCII 标识符。'));
    if (INHERITED.has(token.text) || token.text.startsWith('__')) this.bad(T('每个对象都从原型得到了 {#0}，本页不讲原型，请换一个名字。', token.text));
    return this.take();
  }
  private span(from: ShSpan): ShSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private nested<R>(read: () => R): R {
    if (++this.nesting > 64) this.bad(T('语法嵌套超过 {#0} 层，请缩小示例。', 64));
    const result = read();
    this.nesting--;
    return result;
  }
  private site(kind: ShSite['kind'], name: Tok, from: ShSpan): number {
    const span = { start: from.start, end: name.end };
    if (this.sites.length === SH_LIMITS.sites) this.bad(T('读写属性的地方最多 {#0} 处，请缩小示例。', SH_LIMITS.sites), name);
    return this.sites.push({
      index: this.sites.length, kind, name: name.text, ...span,
      text: this.source.slice(span.start, span.end).replace(/\s+/g, ' '), line: this.source.slice(0, name.start).split('\n').length,
    }) - 1;
  }

  expression(level = 1): ShExpr {
    return this.nested(() => {
      const from = this.peek();
      let left = this.unary();
      for (;;) {
        const operator = this.peek();
        const binding = operator.kind === 'symbol' ? PRECEDENCE[operator.text] : undefined;
        if (!binding || binding < level) return left;
        this.take();
        const right = this.expression(binding + 1);
        left = { kind: 'binary', operator: operator.text, left, right, ...this.span(from) };
      }
    });
  }
  private unary(): ShExpr {
    const from = this.peek();
    if (this.is('-') || this.is('!')) {
      const operator = this.take().text as '-' | '!';
      const operand = this.nested(() => this.unary());
      return { kind: 'unary', operator, operand, ...this.span(from) };
    }
    return this.reference(true);
  }
  /** Something with any number of .name behind it. The last one is left out of `sites` when it is written to. */
  private reference(reading: boolean): ShExpr & { target?: Tok } {
    const from = this.peek();
    let left: ShExpr = this.primary();
    while (this.is('.')) {
      this.take();
      const name = this.property();
      if (!reading && !this.is('.')) return { ...left, target: name };
      left = { kind: 'get', object: left, name: name.text, site: this.site('get', name, from), ...this.span(from) };
    }
    if (this.is('[')) this.bad(T('本页的方言没有下标，要逐个取出数组的元素，请写 for (const p of points)。'));
    return left;
  }
  private primary(): ShExpr {
    const token = this.peek();
    if (token.kind === 'number') return { kind: 'literal', value: Number(this.take().text), ...this.span(token) };
    if (this.is('true') || this.is('false')) return { kind: 'literal', value: this.take().text === 'true', ...this.span(token) };
    if (this.is('undefined')) {
      this.take();
      return { kind: 'literal', value: undefined, ...this.span(token) };
    }
    if (this.is('(')) {
      this.take();
      const inner = this.expression();
      this.take(')');
      return { ...inner, ...this.span(token) };
    }
    if (this.is('{')) return this.object();
    if (this.is('[')) {
      this.take();
      const items = this.separated(']', SH_LIMITS.elements, T('一个数组最多写 {#0} 个元素。', SH_LIMITS.elements));
      return { kind: 'array', items, ...this.span(token) };
    }
    if (token.kind !== 'name' || (KEYWORDS.has(token.text))) this.bad(T('期望表达式，实际读到「{#0}」。', token.text));
    this.take();
    if (!this.is('(')) return { kind: 'name', name: token.text, ...this.span(token) };
    this.take();
    const args = this.separated(')', SH_LIMITS.params, T('一次调用最多写 {#0} 个实参。', SH_LIMITS.params));
    return { kind: 'call', name: token.text, args, ...this.span(token) };
  }
  private separated(close: string, limit: number, message: string): ShExpr[] {
    const items: ShExpr[] = [];
    while (!this.is(close)) {
      if (items.length) this.take(',');
      if (items.length && this.is(close)) break;
      if (items.length === limit) this.bad(message);
      items.push(this.expression());
    }
    this.take(close);
    return items;
  }
  private object(): ShExpr {
    const from = this.take('{');
    const names: string[] = [];
    const values: ShExpr[] = [];
    while (!this.is('}')) {
      if (names.length) this.take(',');
      if (names.length && this.is('}')) break;
      const name = this.property();
      if (names.includes(name.text)) this.bad(T('这个对象里已经写过 {#0} 了。', name.text), name);
      if (names.length === SH_LIMITS.literal) this.bad(T('一个对象最多直接写 {#0} 个属性。', SH_LIMITS.literal), name);
      this.take(':');
      names.push(name.text);
      values.push(this.expression());
    }
    this.take('}');
    return { kind: 'object', names, values, ...this.span(from) };
  }

  block(owner: string): ShStmt[] {
    if (!this.is('{')) this.bad(T('{#0} 的主体需要花括号。', owner));
    this.take('{');
    const body: ShStmt[] = [];
    while (!this.is('}')) {
      if (this.done) this.take('}');
      body.push(this.nested(() => this.statement()));
    }
    this.take('}');
    return body;
  }
  statement(): ShStmt {
    const from = this.peek();
    if (this.is('function')) this.bad(T('函数只能写在最外层。'));
    if (this.is('let') || this.is('const')) {
      const fixed = this.take().text === 'const';
      const name = this.name();
      if (!this.is('=')) this.bad(T('声明变量时要写初值，例如 let i = 0;'));
      this.take();
      const value = this.expression();
      if (this.is(',')) this.bad(T('一条声明只写一个变量。'));
      this.take(';');
      return { kind: 'declare', name: name.text, fixed, value, ...this.span(from) };
    }
    if (this.is('if')) {
      this.take();
      this.take('(');
      const condition = this.expression();
      this.take(')');
      const then = this.block('if');
      let otherwise: ShStmt[] | undefined;
      if (this.is('else')) {
        this.take();
        otherwise = this.is('if') ? [this.nested(() => this.statement())] : this.block('else');
      }
      return { kind: 'if', condition, then, otherwise, ...this.span(from) };
    }
    if (this.is('while')) {
      this.take();
      this.take('(');
      const condition = this.expression();
      this.take(')');
      return { kind: 'while', condition, body: this.block('while'), ...this.span(from) };
    }
    if (this.is('for')) {
      this.take();
      this.take('(');
      if (!this.is('const') || this.peek(2).text !== 'of') this.bad(T('for 只有一种写法：for (const p of points) { … }。要数数，请用 while。'));
      this.take();
      const name = this.name();
      this.take('of');
      const list = this.expression();
      this.take(')');
      return { kind: 'each', name: name.text, list, body: this.block('for'), ...this.span(from) };
    }
    if (this.is('return')) {
      this.take();
      const value = this.is(';') ? undefined : this.expression();
      this.take(';');
      return { kind: 'return', value, ...this.span(from) };
    }
    if (this.is('print')) {
      this.take();
      this.take('(');
      const value = this.expression();
      this.take(')');
      this.take(';');
      return { kind: 'print', value, ...this.span(from) };
    }
    if (this.is('delete')) {
      this.take();
      const { target, ...object } = this.reference(false);
      if (!target) return this.bad(T('delete 后面要写一个属性，例如 delete p.x;'), object);
      const site = this.site('delete', target, object);
      this.take(';');
      return { kind: 'delete', object: object as ShExpr, name: target.text, site, ...this.span(from) };
    }
    if (from.kind !== 'name' || KEYWORDS.has(from.text)) this.bad(T('这里需要声明、赋值、调用、delete、print、if、while、for 或 return。'));
    const { target, ...left } = this.reference(false);
    const object = left as ShExpr;
    if (target) {
      // The place is written down before the value, so that the places are numbered from left to right.
      if (!this.is('=')) this.bad(T('单独成句的只能是调用或者赋值。'), { start: from.start, end: target.end });
      const site = this.site('set', target, object);
      this.take();
      const value = this.expression();
      this.take(';');
      return { kind: 'set', object, name: target.text, site, value, ...this.span(from) };
    }
    if (this.is('=')) {
      if (object.kind !== 'name') return this.bad(T('等号左边只能是变量或者对象的属性。'), object);
      this.take();
      const value = this.expression();
      this.take(';');
      return { kind: 'assign', name: object.name, value, ...this.span(from) };
    }
    if (object.kind !== 'call') this.bad(T('单独成句的只能是调用或者赋值。'), object);
    this.take(';');
    return { kind: 'run', value: object, ...this.span(from) };
  }
  function(): ShFunction {
    const from = this.take('function');
    const name = this.name();
    this.take('(');
    const params: string[] = [];
    while (!this.is(')')) {
      if (params.length) this.take(',');
      if (params.length === SH_LIMITS.params) this.bad(T('每个函数最多 {#0} 个形参。', SH_LIMITS.params));
      const param = this.name();
      if (params.includes(param.text)) this.bad(T('{#0} 已经声明过了。', param.text), param);
      params.push(param.text);
    }
    this.take(')');
    return { name: name.text, params, body: this.block(name.text), ...this.span(from) };
  }
}

/* ------------------------------------------------------------------ checks */

/** Every name has to be declared before it is used, and no block hides a name from outside. */
function check(program: ShProgram) {
  const functions = new Map(program.functions.map((item) => [item.name, item]));
  const walk = (body: ShStmt[], outer: Map<string, boolean>, inFunction: boolean) => {
    const scope = new Map(outer);
    const declare = (name: string, fixed: boolean, at: ShSpan) => {
      if (scope.has(name) || functions.has(name)) fail(at, T('{#0} 已经声明过了。', name));
      scope.set(name, fixed);
    };
    const expr = (item: ShExpr): void => {
      if (item.kind === 'name' && !scope.has(item.name)) {
        fail(item, functions.has(item.name) ? T('函数只能调用，写成 {#0}(…)。', item.name)
          : inFunction ? T('没有声明过叫 {#0} 的变量或函数；函数里看不到主程序的变量。', item.name) : T('没有声明过叫 {#0} 的变量或函数。', item.name));
      }
      if (item.kind === 'unary') expr(item.operand);
      if (item.kind === 'binary') [item.left, item.right].forEach(expr);
      if (item.kind === 'object') item.values.forEach(expr);
      if (item.kind === 'array') item.items.forEach(expr);
      if (item.kind === 'get') expr(item.object);
      if (item.kind === 'call') {
        const called = functions.get(item.name);
        if (!called) return fail(item, T('没有声明过叫 {#0} 的函数。', item.name));
        if (called.params.length !== item.args.length) fail(item, T('{#0} 需要 {#1} 个实参，这里写了 {#2} 个。', item.name, called.params.length, item.args.length));
        item.args.forEach(expr);
      }
    };
    for (const stmt of body) {
      if ('condition' in stmt) expr(stmt.condition);
      if ('list' in stmt) expr(stmt.list);
      if ('object' in stmt) expr(stmt.object);
      if ('value' in stmt && stmt.value) expr(stmt.value);
      if (stmt.kind === 'declare') declare(stmt.name, stmt.fixed, stmt);
      if (stmt.kind === 'assign') {
        if (!scope.has(stmt.name)) fail(stmt, T('没有声明过叫 {#0} 的变量，不能给它赋值。', stmt.name));
        if (scope.get(stmt.name)) fail(stmt, T('{#0} 是用 const 声明的，不能再赋值。', stmt.name));
      }
      if (stmt.kind === 'return' && !inFunction) fail(stmt, T('return 只能写在函数里。'));
      if (stmt.kind === 'if') {
        walk(stmt.then, scope, inFunction);
        if (stmt.otherwise) walk(stmt.otherwise, scope, inFunction);
      }
      if (stmt.kind === 'while') walk(stmt.body, scope, inFunction);
      if (stmt.kind === 'each') {
        if (scope.has(stmt.name) || functions.has(stmt.name)) fail(stmt, T('{#0} 已经声明过了。', stmt.name));
        walk(stmt.body, new Map([...scope, [stmt.name, true]]), inFunction);
      }
    }
  };
  for (const item of program.functions) walk(item.body, new Map(item.params.map((param) => [param, false])), true);
  walk(program.main, new Map(), false);
}

export function parseShapes(source: string): ShProgram {
  const parser = new Parser(source, scan(source));
  const functions: ShFunction[] = [];
  const main: ShStmt[] = [];
  while (!parser.done) {
    if (!parser.is('function')) {
      main.push(parser.statement());
      continue;
    }
    if (functions.length === SH_LIMITS.functions) parser.bad(T('函数最多写 {#0} 个。', SH_LIMITS.functions));
    const at = parser.peek(1);
    const item = parser.function();
    if (functions.some((other) => other.name === item.name)) fail(at, T('{#0} 已经声明过了。', item.name));
    functions.push(item);
  }
  if (!main.length) fail({ start: 0, end: source.length }, T('还没有主程序：在函数外面写要执行的语句，例如 print(1);'));
  const program = { source, functions, main, sites: parser.sites };
  check(program);
  return program;
}

/* --------------------------------------------------------------- evaluator */

/** An object as the program sees it. What it looks like in memory is the business of the heap. */
export class ShRef {
  constructor(readonly id: number, readonly at: ShSpan) {}
}
export type ShValue = number | boolean | undefined | ShRef | ShValue[];
export interface ShHeap {
  create(ref: ShRef, names: string[], values: ShValue[]): void;
  get(ref: ShRef, name: string, site: number): ShValue;
  set(ref: ShRef, name: string, value: ShValue, site: number): void;
  remove(ref: ShRef, name: string, site: number): void;
}
export interface ShResult {
  output: string[];
  error?: string;
  /** Where the program stopped. */
  at?: ShSpan;
  steps: number;
  /** Stopped by a limit of this page, not by the program. */
  limited?: boolean;
}
class Stop extends Error {
  constructor(message: string, readonly at: ShSpan, readonly limited = false) { super(message); }
}
/** For heaps: something went wrong that the program itself cannot cause. */
export class ShMemoryError extends Error {}

export function runShapes(program: ShProgram, heap: ShHeap): ShResult {
  const functions = new Map(program.functions.map((item) => [item.name, item]));
  const output: string[] = [];
  let [steps, calls, objects] = [0, 0, 0];
  /** The names each object has now; the limit has to be the same for every heap. */
  const owned = new Map<number, Set<string>>();
  let here: ShSpan = { start: 0, end: 0 };
  const tick = (at: ShSpan) => {
    here = at;
    if (++steps > SH_LIMITS.steps) throw new Stop(T('执行超过 {#0} 步，已停止。检查循环和递归能不能结束。', SH_LIMITS.steps), at, true);
  };
  type Env = Map<string, ShValue>;
  type Done = { value: ShValue } | undefined;
  const number = (value: ShValue, at: ShSpan): number => {
    if (typeof value !== 'number') throw new Stop(value === undefined ? T('这里要一个数，得到的却是 undefined。') : T('这里要一个数。'), at);
    return value;
  };
  const small = (value: number, at: ShSpan): number => {
    if (Math.abs(value) > SH_LIMITS.integer) throw new Stop(T('结果超出 32 位整数的范围。V8 会换一种存法，本页没有做。'), at);
    return value + 0;
  };
  const object = (value: ShValue, name: string, at: ShSpan): ShRef => {
    if (!(value instanceof ShRef)) throw new Stop(value === undefined ? T('undefined 没有属性 {#0}。', name) : T('这个值不是对象，没有属性 {#0}。', name), at);
    return value;
  };
  const evaluate = (expr: ShExpr, env: Env): ShValue => {
    tick(expr);
    switch (expr.kind) {
      case 'literal': return expr.value;
      case 'name': return env.get(expr.name);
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
      case 'array': return expr.items.map((item) => evaluate(item, env));
      case 'object': {
        const values = expr.values.map((item) => evaluate(item, env));
        if (++objects > SH_LIMITS.objects) throw new Stop(T('一次运行最多新建 {#0} 个对象，已停止。', SH_LIMITS.objects), expr, true);
        const ref = new ShRef(objects, expr);
        here = expr;
        owned.set(ref.id, new Set(expr.names));
        heap.create(ref, expr.names, values);
        return ref;
      }
      case 'get': {
        const from = object(evaluate(expr.object, env), expr.name, expr);
        here = expr;
        return heap.get(from, expr.name, expr.site);
      }
      default: {
        const called = functions.get(expr.name)!;
        const args = expr.args.map((item) => evaluate(item, env));
        if (++calls > SH_LIMITS.calls) throw new Stop(T('函数调用超过 {#0} 层，已停止。', SH_LIMITS.calls), expr, true);
        const result = execute(called.body, new Map(called.params.map((param, index) => [param, args[index]])));
        calls--;
        return result?.value;
      }
    }
  };
  const execute = (body: ShStmt[], env: Env): Done => {
    for (const stmt of body) {
      tick(stmt);
      switch (stmt.kind) {
        case 'declare':
        case 'assign': env.set(stmt.name, evaluate(stmt.value, env)); break;
        case 'set': {
          const target = evaluate(stmt.object, env);
          const value = evaluate(stmt.value, env);
          const into = object(target, stmt.name, stmt);
          here = stmt;
          if (owned.get(into.id)!.add(stmt.name).size > SH_LIMITS.properties) throw new Stop(T('一个对象最多有 {#0} 个属性，已停止。', SH_LIMITS.properties), stmt, true);
          heap.set(into, stmt.name, value, stmt.site);
          break;
        }
        case 'delete': {
          const from = object(evaluate(stmt.object, env), stmt.name, stmt);
          here = stmt;
          owned.get(from.id)!.delete(stmt.name);
          heap.remove(from, stmt.name, stmt.site);
          break;
        }
        case 'if': {
          const done = evaluate(stmt.condition, env) ? execute(stmt.then, env) : stmt.otherwise && execute(stmt.otherwise, env);
          if (done) return done;
          break;
        }
        case 'while':
          while (evaluate(stmt.condition, env)) {
            const done = execute(stmt.body, env);
            if (done) return done;
            tick(stmt);
          }
          break;
        case 'each': {
          const list = evaluate(stmt.list, env);
          if (!Array.isArray(list)) throw new Stop(T('of 后面要是一个数组。'), stmt.list);
          for (const item of list) {
            env.set(stmt.name, item);
            const done = execute(stmt.body, env);
            if (done) return done;
            tick(stmt);
          }
          break;
        }
        case 'return': return { value: stmt.value && evaluate(stmt.value, env) };
        case 'print': {
          const value = evaluate(stmt.value, env);
          if (typeof value === 'object') throw new Stop(T('print 只能打印数、真假和 undefined。'), stmt);
          if (output.length === SH_LIMITS.prints) throw new Stop(T('输出超过 {#0} 项，已停止。', SH_LIMITS.prints), stmt, true);
          output.push(String(value));
          break;
        }
        default: evaluate(stmt.value, env);
      }
    }
    return undefined;
  };
  try {
    execute(program.main, new Map());
    return { output, steps };
  } catch (error) {
    if (error instanceof Stop) return { output, steps, error: error.message, at: error.at, limited: error.limited || undefined };
    if (error instanceof ShMemoryError) return { output, steps, error: error.message, at: here };
    if (error instanceof RangeError) return { output, steps, error: T('嵌套太深，已停止。'), at: here, limited: true };
    throw error;
  }
}

/** The meaning of the program: every object is a plain table. */
export function referenceHeap(): ShHeap {
  const tables = new Map<number, Map<string, ShValue>>();
  return {
    create: (ref, names, values) => void tables.set(ref.id, new Map(names.map((name, index) => [name, values[index]]))),
    get: (ref, name) => tables.get(ref.id)!.get(name),
    set: (ref, name, value) => void tables.get(ref.id)!.set(name, value),
    remove: (ref, name) => void tables.get(ref.id)!.delete(name),
  };
}
