import { T } from '../i18n';
import { CompileError } from './model';

// The dialect of lab 62: int variables, functions, if / while, and macros. A macro takes expressions, operators or
// blocks and stands for an expression or for statements. This file holds the scanner, a parser that works on any
// row of tokens (so that text put together by a macro can be parsed again), the checks, and a reference interpreter
// that never expands a macro: it hands the arguments over by name and works them out where the body asks for them.

export interface MaSpan {
  start: number;
  end: number;
}
export const MA_LIMITS = {
  source: 2000, macros: 8, functions: 8, params: 4, locals: 24, instances: 200, depth: 40, nodes: 8000, nesting: 800,
  steps: 40_000, calls: 40, prints: 200, compiled: 60_000,
};
export const maFail = (at: MaSpan, message: string): never => {
  throw new CompileError({ stage: 'macro', message, start: at.start, end: at.end });
};
const fail = maFail;

/** `mark` tells who wrote a name: 0 is the program, any other number one use of a macro. */
type Base = MaSpan & {
  mark: number;
  /** Set on whatever takes the place of a macro use written in the program: where that use began. */
  site?: number;
};
export type MaExpr = Base & (
  | { kind: 'literal'; value: number }
  | { kind: 'name'; name: string; global?: boolean }
  | { kind: 'unary'; operator: string; operand: MaExpr }
  | { kind: 'binary'; operator: string; left: MaExpr; right: MaExpr }
  /** `when` is a choice that has to be settled while the macro is being expanded. */
  | { kind: 'choose' | 'when'; condition: MaExpr; then: MaExpr; otherwise: MaExpr }
  | { kind: 'call'; name: string; args: MaArg[] }
  | { kind: 'block'; body: MaStmt[]; value: MaExpr }
);
export type MaArg = MaSpan & ({ kind: 'value'; value: MaExpr } | { kind: 'operator'; operator: string } | { kind: 'block'; body: MaStmt[] });
export type MaStmt = Base & (
  | { kind: 'declare'; name: string; value: MaExpr }
  | { kind: 'assign'; target: MaExpr; value: MaExpr }
  | { kind: 'if'; condition: MaExpr; then: MaStmt[]; otherwise?: MaStmt[] }
  | { kind: 'while'; condition: MaExpr; body: MaStmt[] }
  | { kind: 'return'; value?: MaExpr }
  | { kind: 'print'; value: MaExpr }
  | { kind: 'run'; value: MaExpr }
  | { kind: 'scope'; body: MaStmt[] }
  /** A parameter that stands for a block, alone in a statement. */
  | { kind: 'paste'; name: string }
);
export type MaParamKind = 'value' | 'operator' | 'block';
export interface MaMacro extends MaSpan {
  name: string;
  params: string[];
  kinds: MaParamKind[];
  /** Whether the body assigns to the parameter, so that it has to be given a variable. */
  writes: boolean[];
  body: MaStmt[];
  /** What the macro stands for; without it the macro can only be a statement. */
  value?: MaExpr;
  /** The text of the body, as rows of tokens; `when` is already written the way C can take it. */
  tokens: MaTok[];
}
export interface MaFunction extends MaSpan {
  name: string;
  params: string[];
  result: 'int' | 'void';
  body: MaStmt[];
}
export interface MaProgram {
  source: string;
  macros: Map<string, MaMacro>;
  functions: MaFunction[];
  main: MaStmt[];
}

/* ----------------------------------------------------------------- scanner */

export interface MaTok extends MaSpan {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
  mark: number;
  /** A macro's own name inside its own text: C never looks at it again. */
  painted?: boolean;
}
const SYMBOLS = ['=>', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '<<', '>>', '+', '-', '*', '/', '%', '=', '<', '>', '!', '?', ':', '(', ')', '{', '}', ',', ';', '&', '|', '^', '~', '[', ']', '.', '#', '"', "'"];
const MISSING = new Set(['++', '--', '+=', '-=', '*=', '/=', '%=', '<<', '>>', '&', '|', '^', '~', '[', ']', '.', '#', '"', "'", 'for', 'do', 'break', 'continue', 'bool', 'const', 'let', 'goto', 'define']);
const KEYWORDS = new Set(['int', 'void', 'if', 'else', 'while', 'return', 'print', 'macro', 'when']);
export const MA_PRECEDENCE: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

export function scanMacros(source: string): MaTok[] {
  if (source.length > MA_LIMITS.source) fail({ start: MA_LIMITS.source, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
  const tokens: MaTok[] = [];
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
    const token: MaTok = { kind: /^\d/.test(found) ? 'number' : /^\w/.test(found) ? 'name' : 'symbol', text: found, start: at, end: at + found.length, mark: 0 };
    if (MISSING.has(found)) fail(token, T('本页的方言没有 {#0}，请换一种写法。', found));
    if (token.kind === 'number' && /[A-Za-z_]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && (Number(found) >= 2 ** 31 || /^0\d/.test(found))) fail(token, T('整数写成十进制，最大是 2147483647。'));
    tokens.push(token);
    at = token.end;
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at, mark: 0 });
  return tokens;
}

/* ------------------------------------------------------------------ parser */

/** Reads tokens. Expanded text may also hold ({ … }), empty statements and expressions that stand alone. */
class Parser {
  private cursor = 0;
  private nesting = 0;
  /** The parameters of the macro whose body is being read. */
  private params?: Set<string>;
  readonly operators = new Set<string>();
  /** Where each `when (c) a else b` stands, as positions in the row of tokens. */
  private choices: { at: number; close: number; otherwise: number; end: number }[] = [];
  constructor(private tokens: MaTok[], private expanded: boolean) {}

  peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  is(text: string, ahead = 0) { return this.peek(ahead).text === text && this.peek(ahead).kind !== 'eof'; }
  get done() { return this.peek().kind === 'eof'; }
  bad(message: string, at: MaSpan = this.peek()): never { return fail(at, message); }
  take(expected?: string) {
    if (expected && !this.is(expected)) this.bad(T('期望「{#0}」，实际读到「{#1}」。', expected, this.peek().text));
    return this.tokens[this.cursor++];
  }
  isName(ahead = 0) { return this.peek(ahead).kind === 'name' && !KEYWORDS.has(this.peek(ahead).text); }
  name() {
    if (this.peek().kind === 'name' && KEYWORDS.has(this.peek().text)) this.bad(T('{#0} 是关键字，不能当名字。', this.peek().text));
    if (!this.isName()) this.bad(T('这里需要 ASCII 标识符。'));
    return this.take();
  }
  private node(from: MaTok) { return { start: from.start, end: Math.max(from.end, this.tokens[this.cursor - 1].end), mark: from.mark }; }
  private nested<R>(read: () => R): R {
    if (++this.nesting > (this.expanded ? 200 : 64)) this.bad(T('语法嵌套超过 {#0} 层，请缩小示例。', this.expanded ? 200 : 64));
    const result = read();
    this.nesting--;
    return result;
  }
  /** Names in parentheses, separated by commas. */
  list(limit: number, message: string): MaTok[] {
    const names: MaTok[] = [];
    this.take('(');
    while (!this.is(')')) {
      if (names.length) this.take(',');
      if (names.length === limit) this.bad(message);
      names.push(this.name());
    }
    this.take(')');
    return names;
  }

  expression(): MaExpr {
    return this.nested(() => {
      const from = this.peek();
      if (this.is('when')) {
        if (!this.params) this.bad(T('when 只能写在宏的定义里。'));
        const choice = { at: this.cursor, close: 0, otherwise: 0, end: 0 };
        this.choices.push(choice);
        this.take();
        this.take('(');
        const condition = this.expression();
        choice.close = this.cursor;
        this.take(')');
        const then = this.expression();
        choice.otherwise = this.cursor;
        this.take('else');
        const otherwise = this.expression();
        choice.end = this.cursor;
        return { kind: 'when', condition, then, otherwise, ...this.node(from) };
      }
      const condition = this.binary(1);
      if (!this.is('?')) return condition;
      const { mark } = this.take();
      const then = this.expression();
      this.take(':');
      const otherwise = this.expression();
      return { kind: 'choose', condition, then, otherwise, ...this.node(from), mark };
    });
  }
  private binary(level: number): MaExpr {
    const from = this.peek();
    let left = this.unary();
    for (;;) {
      const operator = this.peek();
      if (this.params?.has(operator.text) && operator.kind === 'name') this.bad(T('把参数当运算符用时，要连同两边单独用括号括起来，例如 (a op b)。'));
      const binding = operator.kind === 'symbol' ? MA_PRECEDENCE[operator.text] : undefined;
      if (!binding || binding < level) return left;
      this.take();
      const right = this.nested(() => this.binary(binding + 1));
      // Whoever wrote the operator wrote the node, not whoever wrote its first operand.
      left = { kind: 'binary', operator: operator.text, left, right, ...this.node(from), mark: operator.mark };
    }
  }
  private unary(): MaExpr {
    const from = this.peek();
    if (this.is('-') || this.is('!')) {
      const operator = this.take().text;
      const operand = this.nested(() => this.unary());
      return { kind: 'unary', operator, operand, ...this.node(from) };
    }
    return this.primary();
  }
  private primary(): MaExpr {
    const token = this.peek();
    if (token.kind === 'number') return { kind: 'literal', value: Number(this.take().text), ...this.node(token) };
    if (this.is('(')) {
      this.take();
      if (this.is('{') && this.expanded) {
        const { body } = this.block(false);
        this.take(')');
        const last = body.pop();
        if (last?.kind !== 'run') return this.bad(T('({ … }) 的最后一句要是一个式子。'), token);
        return { kind: 'block', body, value: last.value, ...this.node(token) };
      }
      // (a op b): the operator comes with the arguments.
      const mark = this.cursor;
      if (this.params && this.isName(1) && this.params.has(this.peek(1).text) && (this.peek().kind !== 'symbol')) {
        const left = this.primary();
        if (this.isName() && this.params.has(this.peek().text)) {
          const operator = this.take();
          this.operators.add(operator.text);
          const right = this.unary();
          this.take(')');
          return { kind: 'binary', operator: operator.text, left, right, ...this.node(token) };
        }
        this.cursor = mark;
      }
      const inner = this.expression();
      if (this.params && inner.kind !== 'binary' && this.isName() && this.params.has(this.peek().text)) {
        const operator = this.take();
        this.operators.add(operator.text);
        const right = this.unary();
        this.take(')');
        return { kind: 'binary', operator: operator.text, left: inner, right, ...this.node(token) };
      }
      this.take(')');
      return { ...inner, ...this.node(token), mark: inner.mark };
    }
    if (!this.isName()) this.bad(T('期望表达式，实际读到「{#0}」。', token.text));
    this.take();
    if (!this.is('(')) return { kind: 'name', name: token.text, ...this.node(token) };
    this.take();
    const args: MaArg[] = [];
    while (!this.is(')')) {
      if (args.length) this.take(',');
      if (args.length === MA_LIMITS.params) this.bad(T('一次调用最多写 {#0} 个实参。', MA_LIMITS.params));
      args.push(this.argument());
    }
    this.take(')');
    return { kind: 'call', name: token.text, args, ...this.node(token) };
  }
  private argument(): MaArg {
    const from = this.peek();
    if (this.is('{')) {
      const { body } = this.block(false);
      return { kind: 'block', body, ...this.node(from) };
    }
    if (from.kind === 'symbol' && MA_PRECEDENCE[from.text] && (this.is(',', 1) || this.is(')', 1))) return { kind: 'operator', operator: this.take().text, ...this.node(from) };
    const value = this.expression();
    return { kind: 'value', value, ...this.node(from) };
  }
  /** { … }, with an expression at the end when `valued` allows it. */
  block(valued: boolean): { body: MaStmt[]; value?: MaExpr } {
    this.take('{');
    const body: MaStmt[] = [];
    while (!this.is('}')) {
      if (this.done) this.take('}');
      if (this.expanded && this.is(';')) {
        this.take();
        continue;
      }
      const found = this.nested(() => this.statement(valued));
      if ('value' in found && !('kind' in found)) {
        this.take('}');
        return { body, value: found.value };
      }
      body.push(found as MaStmt);
    }
    this.take('}');
    return { body };
  }
  statement(valued = false): MaStmt | { value: MaExpr } {
    const from = this.peek();
    const body = () => (this.is('{') ? this.block(false).body : this.bad(T('{#0} 的主体需要花括号。', from.text)));
    if (this.is('{')) return { kind: 'scope', body: this.block(false).body, ...this.node(from) };
    if (this.is('int')) {
      this.take();
      const name = this.name();
      if (this.is('(')) this.bad(T('函数只能写在最外层。'), name);
      if (!this.is('=')) this.bad(T('声明变量时要写初值，例如 int i = 0;'));
      this.take();
      const value = this.expression();
      this.take(';');
      // The name belongs to whoever wrote it, not to whoever wrote `int`; in this dialect that is always the same.
      return { kind: 'declare', name: name.text, value, ...this.node(from), mark: name.mark };
    }
    if (this.is('if')) {
      this.take();
      this.take('(');
      const condition = this.expression();
      this.take(')');
      const then = body();
      let otherwise: MaStmt[] | undefined;
      if (this.is('else')) {
        this.take();
        otherwise = this.is('if') ? [this.nested(() => this.statement()) as MaStmt] : body();
      }
      return { kind: 'if', condition, then, otherwise, ...this.node(from) };
    }
    if (this.is('while')) {
      this.take();
      this.take('(');
      const condition = this.expression();
      this.take(')');
      return { kind: 'while', condition, body: body(), ...this.node(from) };
    }
    if (this.is('return')) {
      this.take();
      const value = this.is(';') ? undefined : this.expression();
      this.take(';');
      return { kind: 'return', value, ...this.node(from) };
    }
    if (this.is('print')) {
      this.take();
      this.take('(');
      const value = this.expression();
      this.take(')');
      this.take(';');
      return { kind: 'print', value, ...this.node(from) };
    }
    if (this.is('macro')) this.bad(T('宏只能写在最外层。'));
    if (this.params?.has(from.text) && this.is(';', 1)) {
      this.take();
      this.take(';');
      return { kind: 'paste', name: from.text, ...this.node(from) };
    }
    const value = this.expression();
    if (valued && this.is('}')) return { value };
    if (this.is('=')) {
      if (value.kind !== 'name') this.bad(T('等号左边要是一个变量。'), value);
      this.take();
      const right = this.expression();
      this.take(';');
      return { kind: 'assign', target: value, value: right, ...this.node(from) };
    }
    if (value.kind !== 'call' && !this.expanded) this.bad(T('单独成句的只能是调用或者赋值。'), value);
    this.take(';');
    return { kind: 'run', value, ...this.node(from) };
  }

  macro(): MaMacro {
    const from = this.take('macro');
    const name = this.name();
    const params = this.list(MA_LIMITS.params, T('每个宏最多 {#0} 个参数。', MA_LIMITS.params));
    params.forEach((param, index) => {
      if (params.findIndex((other) => other.text === param.text) !== index) this.bad(T('{#0} 已经声明过了。', param.text), param);
    });
    this.params = new Set(params.map((param) => param.text));
    this.operators.clear();
    const at = this.cursor;
    let body: MaStmt[] = [];
    let value: MaExpr | undefined;
    if (this.is('=>')) {
      this.take();
      value = this.expression();
      this.take(';');
    } else if (this.is('{')) ({ body, value } = this.block(true));
    else this.bad(T('宏名和参数后面写 => 式子; 或者 { 语句 }。'));
    const tokens = this.tokens.slice(at, this.cursor).flatMap((token, index) => this.inC(token, at + index));
    this.params = undefined;
    return {
      name: name.text, params: params.map((param) => param.text), kinds: params.map((param) => (this.operators.has(param.text) ? 'operator' : 'value')),
      writes: params.map(() => false), body, value, tokens: tokens[0].text === '=>' ? tokens.slice(1, -1) : tokens, start: from.start, end: this.tokens[this.cursor - 1].end,
    };
  }
  /** when (c) a else b, written with ? and : so that text substitution has something C can read. */
  private inC(token: MaTok, index: number): MaTok[] {
    const symbol = (text: string): MaTok => ({ ...token, kind: 'symbol', text });
    const closing = this.choices.filter((choice) => choice.end === index).map(() => symbol(')'));
    const own = this.choices.some((choice) => choice.at === index) ? [symbol('(')]
      : this.choices.some((choice) => choice.close === index) ? [token, symbol('?')]
        : this.choices.some((choice) => choice.otherwise === index) ? [symbol(':')] : [token];
    return [...closing, ...own];
  }
  fn(): MaFunction {
    const from = this.take();
    const name = this.name();
    this.take('(');
    const params: MaTok[] = [];
    while (!this.is(')')) {
      if (params.length) this.take(',');
      if (params.length === MA_LIMITS.params) this.bad(T('每个函数最多 {#0} 个形参。', MA_LIMITS.params));
      this.take('int');
      const param = this.name();
      if (params.some((other) => other.text === param.text)) this.bad(T('{#0} 已经声明过了。', param.text), param);
      params.push(param);
    }
    this.take(')');
    if (!this.is('{')) this.bad(T('函数体需要花括号；不支持函数原型。'));
    const { body } = this.block(false);
    return { name: name.text, params: params.map((param) => param.text), result: from.text as 'int' | 'void', body, start: from.start, end: this.tokens[this.cursor - 1].end };
  }
}

/** Reads functions and statements out of a row of tokens that holds no macro definitions any more. */
export function parseTokens(tokens: MaTok[], expanded = true): { functions: MaFunction[]; main: MaStmt[] } {
  const parser = new Parser(tokens, expanded);
  const functions: MaFunction[] = [];
  const main: MaStmt[] = [];
  while (!parser.done) {
    if (expanded && parser.is(';')) parser.take();
    else if (parser.is('void') || (parser.is('int') && parser.isName(1) && parser.is('(', 2))) functions.push(parser.fn());
    else main.push(parser.statement() as MaStmt);
  }
  return { functions, main };
}
/** Reads one piece of text the way eval gets it: an expression, or statements. */
export function parsePiece(tokens: MaTok[], statement: boolean): MaExpr | MaStmt[] {
  const parser = new Parser([...tokens, { kind: 'eof', text: 'EOF', start: tokens.at(-1)?.end ?? 0, end: tokens.at(-1)?.end ?? 0, mark: 0 }], true);
  if (!statement) {
    const value = parser.expression();
    if (!parser.done) parser.bad(T('期望「{#0}」，实际读到「{#1}」。', ';', parser.peek().text));
    return value;
  }
  const body: MaStmt[] = [];
  while (!parser.done) {
    if (parser.is(';')) parser.take();
    else body.push(parser.statement() as MaStmt);
  }
  return body;
}

/* ------------------------------------------------------------------- walks */

export function partsOfExpr(expr: MaExpr): MaExpr[] {
  switch (expr.kind) {
    case 'literal': case 'name': return [];
    case 'unary': return [expr.operand];
    case 'binary': return [expr.left, expr.right];
    case 'choose': case 'when': return [expr.condition, expr.then, expr.otherwise];
    case 'call': return expr.args.flatMap((arg) => (arg.kind === 'value' ? [arg.value] : []));
    case 'block': return [expr.value];
  }
}
/** Calls back for every expression and statement, outside first. A callback that gives false keeps out of the inside. */
export function walkMacros(nodes: MaStmt[], onExpr: (expr: MaExpr, statement: boolean) => unknown, onStmt: (stmt: MaStmt) => unknown = () => undefined) {
  const expr = (node: MaExpr, statement = false): void => {
    if (onExpr(node, statement) === false) return;
    if (node.kind === 'block') node.body.forEach(stmt);
    if (node.kind === 'call') for (const arg of node.args) if (arg.kind === 'block') arg.body.forEach(stmt);
    partsOfExpr(node).forEach((part) => expr(part));
  };
  const stmt = (node: MaStmt): void => {
    if (onStmt(node) === false) return;
    if (node.kind === 'if' || node.kind === 'while') expr(node.condition);
    if (node.kind === 'if') [...node.then, ...(node.otherwise ?? [])].forEach(stmt);
    if (node.kind === 'while' || node.kind === 'scope') node.body.forEach(stmt);
    if (node.kind === 'assign') expr(node.target);
    if ('value' in node && node.value) expr(node.value, node.kind === 'run');
  };
  nodes.forEach(stmt);
}

/* ------------------------------------------------------------------ checks */

export interface MaCode {
  functions: MaFunction[];
  main: MaStmt[];
}
/** What a program without macros has to keep to. With `macros`, uses of a macro are left alone. */
export function checkCode({ functions, main }: MaCode, macros?: Map<string, MaMacro>, only?: MaMacro) {
  const byName = new Map(functions.map((fn) => [fn.name, fn]));
  const globals = new Set(main.flatMap((stmt) => (stmt.kind === 'declare' ? [stmt.name] : [])));
  /** Whether running these statements always ends in a return. */
  const returns = (nodes: MaStmt[]): boolean => nodes.some((stmt) =>
    stmt.kind === 'return' || (stmt.kind === 'scope' && returns(stmt.body)) || (stmt.kind === 'if' && !!stmt.otherwise && returns(stmt.then) && returns(stmt.otherwise)));
  function body(nodes: MaStmt[], owner: MaFunction | undefined, outer: Set<string>[]) {
    const scopes = [...outer];
    let count = 0;
    const known = (name: string) => scopes.some((scope) => scope.has(name));
    const declare = (name: string, at: MaSpan) => {
      if (scopes.at(-1)!.has(name)) fail(at, T('{#0} 已经声明过了。', name));
      if (macros?.has(name) || byName.has(name)) fail(at, T('{#0} 已经是宏或者函数的名字，变量要换一个名字。', name));
      if (macros && ++count > MA_LIMITS.locals) fail(at, T('一个函数最多 {#0} 个变量，请拆开。', MA_LIMITS.locals));
      scopes.at(-1)!.add(name);
    };
    const inside = (list: MaStmt[]) => {
      scopes.push(new Set());
      list.forEach(statement);
      scopes.pop();
    };
    const name = (expr: MaExpr & { kind: 'name' }) => {
      if (macros?.has(expr.name)) fail(expr, T('{#0} 是宏，后面要写括号和实参。', expr.name));
      if (!(expr.global ? globals.has(expr.name) : known(expr.name))) fail(expr, T('没有声明过叫 {#0} 的变量。', expr.name));
    };
    function check(expr: MaExpr, statement = false) {
      if (expr.kind === 'name') return name(expr);
      if (expr.kind === 'call') {
        if (macros?.has(expr.name)) return expr.args.forEach((arg) => (arg.kind === 'value' ? check(arg.value) : arg.kind === 'block' && inside(arg.body)));
        const fn = byName.get(expr.name);
        if (!fn) return fail(expr, T('没有声明过叫 {#0} 的函数。', expr.name));
        for (const arg of expr.args) if (arg.kind !== 'value') fail(arg, arg.kind === 'block' ? T('函数的实参要是一个值，不能是一段语句。') : T('函数的实参要是一个值，不能是运算符。'));
        if (fn.params.length !== expr.args.length) fail(expr, T('{#0} 需要 {#1} 个实参，这里写了 {#2} 个。', expr.name, fn.params.length, expr.args.length));
        if (fn.result === 'void' && !statement) fail(expr, T('{#0} 没有返回值，不能当值用。', expr.name));
      }
      if (expr.kind === 'block') {
        scopes.push(new Set());
        expr.body.forEach(statementOf);
        check(expr.value);
        scopes.pop();
        return;
      }
      partsOfExpr(expr).forEach((part) => check(part));
    }
    const statementOf = (stmt: MaStmt) => statement(stmt);
    function statement(stmt: MaStmt) {
      switch (stmt.kind) {
        case 'declare':
          // As in C, the name already counts inside its own first value.
          declare(stmt.name, stmt);
          return check(stmt.value);
        case 'assign':
          if (stmt.target.kind !== 'name') return fail(stmt.target, T('等号左边要是一个变量。'));
          name(stmt.target);
          return check(stmt.value);
        case 'if':
          check(stmt.condition);
          inside(stmt.then);
          return inside(stmt.otherwise ?? []);
        case 'while':
          check(stmt.condition);
          return inside(stmt.body);
        case 'scope': return inside(stmt.body);
        case 'return':
          if (!owner) return fail(stmt, T('return 只能写在函数里。'));
          if (owner.result === 'void' && stmt.value) fail(stmt, T('{#0} 没有返回值，return 后面不能写式子。', owner.name));
          if (owner.result === 'int' && !stmt.value) fail(stmt, T('{#0} 要返回 {#1}，return 后面不能空着。', owner.name, 'int'));
          return stmt.value && check(stmt.value);
        case 'print': return check(stmt.value);
        case 'run': return check(stmt.value, true);
        case 'paste': return;
      }
    }
    nodes.forEach(statement);
  }
  // A macro sees its parameters and the variables of the main program, wherever it is used.
  if (only) return body(bodyOf(only), undefined, [globals, new Set(only.params)]);
  for (const fn of functions) {
    body(fn.body, fn, [globals, new Set(fn.params)]);
    if (fn.result === 'int' && !returns(fn.body)) fail({ start: fn.start, end: fn.end }, T('{#0} 有的路走到最后也没有 return。', fn.name));
  }
  body(main, undefined, [new Set()]);
}

export function parseMacros(source: string): MaProgram {
  const parser = new Parser(scanMacros(source), false);
  const macros = new Map<string, MaMacro>();
  const functions: MaFunction[] = [];
  const main: MaStmt[] = [];
  const taken = (item: { name: string } & MaSpan) => {
    if (macros.has(item.name) || functions.some((fn) => fn.name === item.name)) fail({ start: item.start, end: item.start + 5 }, T('{#0} 已经声明过了。', item.name));
  };
  while (!parser.done) {
    if (parser.is('macro')) {
      const found = parser.macro();
      taken(found);
      macros.set(found.name, found);
      if (macros.size > MA_LIMITS.macros) fail(found, T('宏最多写 {#0} 个。', MA_LIMITS.macros));
    } else if (parser.is('void') || (parser.is('int') && parser.isName(1) && parser.is('(', 2))) {
      const found = parser.fn();
      taken(found);
      functions.push(found);
      if (functions.length > MA_LIMITS.functions) fail(found, T('函数最多写 {#0} 个。', MA_LIMITS.functions));
    } else main.push(parser.statement() as MaStmt);
  }
  if (!main.length) fail({ start: source.length, end: source.length }, T('还没有主程序：在函数外面写要执行的语句，例如 print(1);'));
  settleKinds(macros);
  for (const macro of macros.values()) checkMacro(macro, macros, { functions, main });
  const uses = (nodes: MaStmt[]) => walkMacros(nodes, (expr, statement) => {
    if (expr.kind === 'call' && macros.has(expr.name)) checkUse(expr, macros, statement);
  });
  functions.forEach((fn) => uses(fn.body));
  uses(main);
  checkCode({ functions, main }, macros);
  return { source, macros, functions, main };
}
/** A parameter that is only handed on to another macro is whatever that macro wants it to be. */
function settleKinds(macros: Map<string, MaMacro>) {
  const write = (macro: MaMacro, name: string) => {
    if (macro.params.includes(name)) macro.writes[macro.params.indexOf(name)] = true;
  };
  for (const macro of macros.values()) walkMacros(macro.body, () => undefined, (stmt) => {
    if (stmt.kind === 'paste') macro.kinds[macro.params.indexOf(stmt.name)] = 'block';
    if (stmt.kind === 'assign' && stmt.target.kind === 'name') write(macro, stmt.target.name);
  });
  for (let changed = true; changed;) {
    changed = false;
    for (const macro of macros.values()) walkMacros(bodyOf(macro), (expr) => {
      const other = expr.kind === 'call' && macros.get(expr.name);
      if (other) expr.args.forEach((arg, index) => {
        const own = arg.kind === 'value' && arg.value.kind === 'name' ? macro.params.indexOf(arg.value.name) : -1;
        const kind = other.kinds[index];
        if (own >= 0 && kind && kind !== 'value' && macro.kinds[own] === 'value') {
          macro.kinds[own] = kind;
          changed = true;
        }
        if (own >= 0 && other.writes[index] && !macro.writes[own]) {
          macro.writes[own] = true;
          changed = true;
        }
      });
    });
  }
}
/** The body as statements, with the value as a last one. */
export const bodyOf = (macro: MaMacro): MaStmt[] => [...macro.body, ...(macro.value ? [{ kind: 'print', value: macro.value, start: macro.value.start, end: macro.value.end, mark: 0 } as MaStmt] : [])];

function checkUse(expr: MaExpr & { kind: 'call' }, macros: Map<string, MaMacro>, statement: boolean, inside?: MaMacro) {
  const macro = macros.get(expr.name)!;
  if (macro.params.length !== expr.args.length) fail(expr, T('{#0} 需要 {#1} 个实参，这里写了 {#2} 个。', expr.name, macro.params.length, expr.args.length));
  if (!macro.value && !statement) fail(expr, T('{#0} 是一组语句，没有值，不能放在式子里。', expr.name));
  expr.args.forEach((arg, index) => {
    const own = inside && arg.kind === 'value' && arg.value.kind === 'name' ? inside.kinds[inside.params.indexOf(arg.value.name)] : undefined;
    const given = own ?? arg.kind;
    const param = macro.params[index];
    if (given === macro.kinds[index]) {
      if (macro.writes[index] && arg.kind === 'value' && arg.value.kind !== 'name') fail(arg, T('{#0} 会给 {#1} 赋值，这里要写一个变量。', macro.name, param));
      return;
    }
    if (macro.kinds[index] === 'operator') fail(arg, T('{#0} 的 {#1} 要一个运算符，例如 < 或者 +。', macro.name, param));
    if (macro.kinds[index] === 'block') fail(arg, T('{#0} 的 {#1} 要一段语句，写在花括号里。', macro.name, param));
    fail(arg, T('{#0} 的 {#1} 要一个式子。', macro.name, param));
  });
}
function checkMacro(macro: MaMacro, macros: Map<string, MaMacro>, code: MaCode) {
  const special = (name: string) => macro.kinds[macro.params.indexOf(name)] && macro.kinds[macro.params.indexOf(name)] !== 'value';
  const handed = new Set<MaExpr>();
  walkMacros(bodyOf(macro), (expr, statement) => {
    if (expr.kind === 'name' && !handed.has(expr) && special(expr.name)) fail(expr, T('{#0} 在这个宏里已经当成运算符或者一段语句用了，不能又当值用。', expr.name));
    if (expr.kind !== 'call' || !macros.has(expr.name)) return;
    checkUse(expr, macros, statement, macro);
    // An operator or a block that is only handed on to another macro is no value.
    for (const arg of expr.args) if (arg.kind === 'value' && arg.value.kind === 'name') handed.add(arg.value);
  }, (stmt) => {
    if (stmt.kind === 'return') fail(stmt, T('本页的宏里不能写 return。'));
    if (stmt.kind === 'declare' && macro.params.includes(stmt.name)) fail(stmt, T('{#0} 已经是这个宏的参数，里面的变量要换一个名字。', stmt.name));
  });
  checkCode(code, macros, macro);
}

/* --------------------------------------------------------------- reference */

export class MaStop extends Error {
  constructor(message: string, public at?: MaSpan, public limited = false) {
    super(message);
  }
}
export const MA_MESSAGES = {
  steps: () => T('执行超过 {#0} 步，已停止。检查循环和递归能不能结束。', MA_LIMITS.steps),
  calls: () => T('函数调用超过 {#0} 层，已停止。', MA_LIMITS.calls),
  depth: () => T('宏里套宏超过 {#0} 层，已停止。', MA_LIMITS.depth),
  prints: () => T('输出超过 {#0} 项，已停止。', MA_LIMITS.prints),
  compiled: () => T('运行时编译的文字超过 {#0} 个词，已停止。', MA_LIMITS.compiled),
  zero: () => T('除数是 0。'),
  empty: (name: string) => T('{#0} 还没有值就被读了。', name),
};
export interface MaOutcome {
  output: number[];
  error?: string;
  line?: number;
  limited?: boolean;
  steps: number;
  /** How often a function was called. */
  calls: number;
  /** Text turned into code while the program ran: how often, and how many words. */
  compiled: number;
  words: number;
}
/** Arithmetic on 32-bit whole numbers; nothing for a division by 0. */
export function maArithmetic(operator: string, a: number, b: number): number | undefined {
  switch (operator) {
    case '+': return (a + b) | 0;
    case '-': return (a - b) | 0;
    case '*': return Math.imul(a, b);
    case '/': return b === 0 ? undefined : (a / b) | 0;
    case '%': return b === 0 ? undefined : (a % b) | 0;
    case '<': return +(a < b);
    case '<=': return +(a <= b);
    case '>': return +(a > b);
    case '>=': return +(a >= b);
    case '==': return +(a === b);
    default: return +(a !== b);
  }
}
export const maLine = (source: string, offset: number) => source.slice(0, offset).split('\n').length;

/** One level of names. `given` holds the arguments of a macro, each with the place where its own names are looked up. */
interface Names {
  values: Map<string, number | undefined>;
  outer?: Names;
  given?: Map<string, { arg: MaArg; names: Names }>;
}
type Value = MaExpr & { kind: 'name' };
/** Leaves a function with its value. */
class Back extends Error {
  constructor(public value: number) {
    super('return');
  }
}
/**
 * Runs a program. A macro is never expanded here: its arguments are handed over by name, and each is worked out where
 * the macro asks for it, among the names of the place it was written in. With `build`, every use of a macro becomes a
 * piece of text instead, which is read and run on the spot, among whatever names are there.
 */
export function runMacros(program: Pick<MaProgram, 'source' | 'macros' | 'functions' | 'main'>, build?: (macro: MaMacro, args: MaArg[]) => MaTok[]): MaOutcome {
  const result: MaOutcome = { output: [], steps: 0, calls: 0, compiled: 0, words: 0 };
  const functions = new Map(program.functions.map((fn) => [fn.name, fn]));
  const globals: Names = { values: new Map(program.main.flatMap((stmt) => (stmt.kind === 'declare' ? [[stmt.name, undefined] as const] : []))) };
  let active = 0;
  let macros = 0;
  let nesting = 0;
  const step = (at: MaSpan) => {
    if (++result.steps > MA_LIMITS.steps) throw new MaStop(MA_MESSAGES.steps(), at, true);
  };
  type Found = { values: Map<string, number | undefined>; name: string } | { arg: MaArg; names: Names };
  /** Finds what a name stands for: a variable, or an argument that lives somewhere else. */
  function find(name: string, from: Names, at: MaSpan): Found {
    for (let level: Names | undefined = from; level; level = level.outer) {
      if (level.values.has(name)) return { values: level.values, name };
      const given = level.given?.get(name);
      if (given) return given.arg.kind === 'value' && given.arg.value.kind === 'name' ? find(given.arg.value.name, given.names, at) : given;
    }
    // Only text that is put together at run time gets this far.
    throw new MaStop(T('没有声明过叫 {#0} 的变量。', name), at);
  }
  const lookUp = (expr: Value, names: Names) => find(expr.name, expr.global ? globals : names, expr);
  const operatorOf = (operator: string, names: Names, at: MaSpan): string => {
    if (!/^\w/.test(operator)) return operator;
    const found = find(operator, names, at);
    return 'arg' in found && found.arg.kind === 'operator' ? found.arg.operator : operator;
  };
  function evaluate(expr: MaExpr, names: Names): number {
    step(expr);
    if (++nesting > MA_LIMITS.nesting) throw new MaStop(T('嵌套太深，已停止。'), expr, true);
    const value = valueOf(expr, names);
    nesting--;
    return value;
  }
  function valueOf(expr: MaExpr, names: Names): number {
    switch (expr.kind) {
      case 'literal': return expr.value;
      case 'name': {
        const found = lookUp(expr, names);
        if ('arg' in found) return evaluate((found.arg as MaArg & { kind: 'value' }).value, found.names);
        const value = found.values.get(found.name);
        if (value === undefined) throw new MaStop(MA_MESSAGES.empty(expr.name), expr);
        return value;
      }
      case 'unary': return expr.operator === '-' ? -evaluate(expr.operand, names) | 0 : +!evaluate(expr.operand, names);
      case 'binary': {
        const operator = operatorOf(expr.operator, names, expr);
        const left = evaluate(expr.left, names);
        if (operator === '&&') return +!!(left && evaluate(expr.right, names));
        if (operator === '||') return +!!(left || evaluate(expr.right, names));
        const value = maArithmetic(operator, left, evaluate(expr.right, names));
        if (value === undefined) throw new MaStop(MA_MESSAGES.zero(), expr);
        return value;
      }
      case 'choose': case 'when': return evaluate(evaluate(expr.condition, names) ? expr.then : expr.otherwise, names);
      case 'block': return inside(expr.body, { values: new Map(), outer: names }, expr.value);
      case 'call': return program.macros.has(expr.name) ? use(expr, names) : call(expr, names);
    }
  }
  function inside(body: MaStmt[], names: Names, value?: MaExpr): number {
    for (const stmt of body) execute(stmt, names);
    return value ? evaluate(value, names) : 0;
  }
  function use(expr: MaExpr & { kind: 'call' }, names: Names): number {
    const macro = program.macros.get(expr.name)!;
    if (++macros > MA_LIMITS.depth) throw new MaStop(MA_MESSAGES.depth(), expr, true);
    let value: number;
    if (build) {
      const tokens = build(macro, expr.args);
      result.compiled++;
      result.words += tokens.length;
      if (result.words > MA_LIMITS.compiled) throw new MaStop(MA_MESSAGES.compiled(), expr, true);
      const piece = parsePiece(tokens, !macro.value);
      value = Array.isArray(piece) ? inside(piece, { values: new Map(), outer: names }) : evaluate(piece, names);
    } else {
      value = inside(macro.body, { values: new Map(), outer: globals, given: new Map(macro.params.map((param, index) => [param, { arg: expr.args[index], names }])) }, macro.value);
    }
    macros--;
    return value;
  }
  function call(expr: MaExpr & { kind: 'call' }, names: Names): number {
    const fn = functions.get(expr.name);
    if (!fn) throw new MaStop(T('没有声明过叫 {#0} 的函数。', expr.name), expr);
    const own: Names = { values: new Map(), outer: globals };
    expr.args.forEach((arg, index) => own.values.set(fn.params[index], evaluate((arg as MaArg & { kind: 'value' }).value, names)));
    if (++active > MA_LIMITS.calls) throw new MaStop(MA_MESSAGES.calls(), expr, true);
    result.calls++;
    const before = { macros, nesting };
    macros = 0;
    let value = 0;
    try {
      inside(fn.body, { values: new Map(), outer: own });
    } catch (signal) {
      if (!(signal instanceof Back)) throw signal;
      value = signal.value;
    }
    ({ macros, nesting } = before);
    active--;
    return value;
  }
  function execute(stmt: MaStmt, names: Names): void {
    step(stmt);
    switch (stmt.kind) {
      case 'declare':
        names.values.set(stmt.name, undefined);
        names.values.set(stmt.name, evaluate(stmt.value, names));
        return;
      case 'assign': {
        const value = evaluate(stmt.value, names);
        const found = lookUp(stmt.target as Value, names);
        if ('arg' in found) throw new Error('Not a variable');
        found.values.set(found.name, value);
        return;
      }
      case 'if': return void inside(evaluate(stmt.condition, names) ? stmt.then : stmt.otherwise ?? [], { values: new Map(), outer: names });
      case 'while':
        while (evaluate(stmt.condition, names)) inside(stmt.body, { values: new Map(), outer: names });
        return;
      case 'scope': return void inside(stmt.body, { values: new Map(), outer: names });
      case 'return': throw new Back(stmt.value ? evaluate(stmt.value, names) : 0);
      case 'print':
        result.output.push(evaluate(stmt.value, names));
        if (result.output.length > MA_LIMITS.prints) throw new MaStop(MA_MESSAGES.prints(), stmt, true);
        return;
      case 'run': return void evaluate(stmt.value, names);
      case 'paste': {
        const found = find(stmt.name, names, stmt);
        if ('arg' in found && found.arg.kind === 'block') inside(found.arg.body, { values: new Map(), outer: found.names });
        return;
      }
    }
  }
  try {
    inside(program.main, globals);
  } catch (error) {
    if (error instanceof CompileError) error = new MaStop(error.diagnostic.message, error.diagnostic);
    if (!(error instanceof MaStop)) throw error;
    Object.assign(result, { error: error.message, line: error.at && maLine(program.source, error.at.start), limited: error.limited || undefined });
  }
  return result;
}
