import { T } from '../i18n';
import { CompileError } from './model';

// Lab 94: the program a visitor writes. It is JavaScript that Node runs with --allow-natives-syntax: one small function,
// calls that give the interpreter something to observe, `%OptimizeFunctionOnNextCall(f)`, and calls that run the
// optimized code. A `builtin` block replaces one of the builtins of the interpreter; that part is made for this page.

export const TF_LIMITS = { code: 2000, params: 3, operators: 12, warm: 6, later: 8, text: 40, depth: 24, builtin: 60 };
export interface TfSpan { start: number; end: number }
const fail = (at: TfSpan, message: string): never => { throw new CompileError({ stage: 'turbofan', message, start: at.start, end: at.end }); };

export type TfValue = number | string | boolean | null | undefined;
export type TfArithmetic = '+' | '-' | '*' | '|' | '&' | '^' | '<<' | '>>' | '>>>';
export type TfCompare = '<' | '<=' | '>' | '>=';
/** `neg` is the minus sign in front of a value. */
export type TfOperator = TfArithmetic | TfCompare | 'neg';
export type TfExpr = TfSpan & (
  | { kind: 'constant'; value: number | string }
  | { kind: 'param'; index: number }
  | { kind: 'local'; name: string }
  | { kind: 'operator'; operator: TfOperator; /** Position among the operators of the function, in the order they run. */ site: number; args: TfExpr[] }
);
export interface TfLet extends TfSpan { name: string; value: TfExpr }
export interface TfFunction extends TfSpan { name: string; params: string[]; lets: TfLet[]; result: TfExpr }
export interface TfCall extends TfSpan { args: TfValue[] }
/** Bits of a Smi: 32 as in Node, 31 with pointer compression as in Chrome and in the book. */
export type TfSmi = 31 | 32;
export interface TfSource { fn: TfFunction; smi: TfSmi; warm: TfCall[]; later: TfCall[]; builtins: TmBuiltinSource[]; sites: TfExpr[] }

/* The macros of a builtin. */
export type TmExpr = TfSpan & (
  | { kind: 'number'; value: number }
  | { kind: 'name'; name: string }
  | { kind: 'not'; operand: TmExpr }
  | { kind: 'and' | 'or'; left: TmExpr; right: TmExpr }
  | { kind: 'call'; name: string; args: TmExpr[] }
);
export type TmStmt = TfSpan & (
  | { kind: 'const'; name: string; value: TmExpr }
  | { kind: 'if'; condition: TmExpr; then: TmStmt[]; otherwise?: TmStmt[] }
  | { kind: 'return'; value: TmExpr }
);
export interface TmBuiltinSource extends TfSpan { name: string; params: string[]; body: TmStmt[]; text: string }

export const TF_BUILTIN: Record<TfOperator, string> = {
  '+': 'Add', '-': 'Subtract', '*': 'Multiply', '|': 'BitwiseOr', '&': 'BitwiseAnd', '^': 'BitwiseXor', '<<': 'ShiftLeft', '>>': 'ShiftRight', '>>>': 'ShiftRightLogical',
  '<': 'LessThan', '<=': 'LessThanOrEqual', '>': 'GreaterThan', '>=': 'GreaterThanOrEqual', neg: 'Negate',
};
const PRECEDENCE: Record<string, number> = { '|': 1, '^': 2, '&': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '<<': 5, '>>': 5, '>>>': 5, '+': 6, '-': 6, '*': 7 };
export const tfIsCompare = (operator: string): operator is TfCompare => PRECEDENCE[operator] === 4;

/** What JavaScript computes; the reference every other way of running the function is compared with. */
export function tfOperate(operator: TfOperator, left: TfValue, right?: TfValue): TfValue {
  // The arguments are primitive values, so the operators of the host language are those of the program.
  const [a, b] = [left as number, right as number];
  switch (operator) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '|': return a | b;
    case '&': return a & b;
    case '^': return a ^ b;
    case '<<': return a << b;
    case '>>': return a >> b;
    case '>>>': return a >>> b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    case 'neg': return -a;
  }
}
export function tfText(value: TfValue): string {
  return typeof value === 'string' ? JSON.stringify(value) : Object.is(value, -0) ? '-0' : String(value);
}

interface Token extends TfSpan { kind: 'name' | 'number' | 'string' | 'sign' | 'native' | 'eof'; text: string; value?: number | string }
const SIGNS = ['>>>', '<<', '>>', '<=', '>=', '&&', '||', '(', ')', '{', '}', ',', ';', '=', '+', '-', '*', '|', '&', '^', '<', '>', '!'];
function scan(code: string): { tokens: Token[]; smi: TfSmi } {
  const tokens: Token[] = [];
  let smi: TfSmi = 32;
  let at = 0;
  while (at < code.length) {
    const rest = code.slice(at);
    const blank = /^\s+/.exec(rest);
    if (blank) { at += blank[0].length; continue; }
    const comment = /^\/\/[^\n]*/.exec(rest);
    if (comment) {
      const bits = /^\/\/\s*smi\s*:?\s*(\S+)\s*$/i.exec(comment[0]);
      if (bits) {
        if (bits[1] !== '31' && bits[1] !== '32') fail({ start: at, end: at + comment[0].length }, T('Smi 只能是 31 或 32 位，例如 // smi 31。'));
        smi = Number(bits[1]) as TfSmi;
      }
      at += comment[0].length;
      continue;
    }
    if (rest.startsWith('/*')) {
      const end = code.indexOf('*/', at + 2);
      if (end < 0) fail({ start: at, end: at + 2 }, T('块注释没有结束。'));
      at = end + 2;
      continue;
    }
    const number = /^(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(rest);
    if (number) {
      const end = at + number[0].length;
      if (/^[\w$]/.test(code.slice(end)) || /^0\d/.test(number[0])) fail({ start: at, end: end + 1 }, T('这个数字的写法不支持。'));
      tokens.push({ kind: 'number', text: number[0], value: Number(number[0]), start: at, end });
      at = end;
      continue;
    }
    const name = /^%?[A-Za-z_$][\w$]*/.exec(rest);
    if (name) {
      tokens.push({ kind: name[0][0] === '%' ? 'native' : 'name', text: name[0], start: at, end: at + name[0].length });
      at += name[0].length;
      continue;
    }
    if (rest[0] === "'" || rest[0] === '"') {
      const text = rest[0] === '"' ? /^"([^"\\\n]*)"/.exec(rest) : /^'([^'\\\n]*)'/.exec(rest);
      if (!text) { fail({ start: at, end: at + 1 }, T('字符串没有结束，或者用了反斜杠；这里只支持普通字符。')); break; }
      if (text[1].length > TF_LIMITS.text) fail({ start: at, end: at + text[0].length }, T('一个字符串最多 {#0} 个字符。', TF_LIMITS.text));
      tokens.push({ kind: 'string', text: text[0], value: text[1], start: at, end: at + text[0].length });
      at += text[0].length;
      continue;
    }
    const sign = SIGNS.find((item) => rest.startsWith(item));
    if (!sign) { fail({ start: at, end: at + 1 }, T('不认识的字符「{#0}」。', Array.from(rest)[0])); break; }
    tokens.push({ kind: 'sign', text: sign, start: at, end: at + sign.length });
    at += sign.length;
  }
  tokens.push({ kind: 'eof', text: T('文件末尾'), start: code.length, end: code.length });
  return { tokens, smi };
}

const WORDS = new Set(['function', 'return', 'let', 'const', 'var', 'if', 'else', 'while', 'for', 'builtin', 'true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'arguments', 'eval', 'this', 'new', 'typeof', 'class']);
class Parser {
  private cursor = 0;
  private depth = 0;
  private fn?: TfFunction;
  private sites: TfExpr[] = [];
  constructor(private tokens: Token[], private code: string) {}

  private peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  private is(text: string, ahead = 0) { const token = this.peek(ahead); return token.text === text && token.kind !== 'eof' && token.kind !== 'string'; }
  private take(expected?: string): Token {
    const token = this.peek();
    if (expected !== undefined && !this.is(expected)) fail(token, T('期望「{#0}」，实际读到「{#1}」。', expected, token.text));
    this.cursor++;
    return token;
  }
  private eat(text: string) { if (this.is(text)) { this.cursor++; return true; } return false; }
  private previous() { return this.tokens[this.cursor - 1]; }
  private name(what: string): Token {
    const token = this.take();
    if (token.kind !== 'name' || WORDS.has(token.text)) fail(token, T('这里要写{#0}，实际读到「{#1}」。', what, token.text));
    return token;
  }
  private nested<Item>(work: () => Item): Item {
    if (++this.depth > TF_LIMITS.depth) fail(this.peek(), T('嵌套太深，最多 {#0} 层。', TF_LIMITS.depth));
    const item = work();
    this.depth--;
    return item;
  }

  program(smi: TfSmi): TfSource {
    const warm: TfCall[] = [];
    const later: TfCall[] = [];
    const builtins: TmBuiltinSource[] = [];
    let optimized: Token | undefined;
    while (this.peek().kind !== 'eof') {
      const token = this.peek();
      if (this.eat(';')) continue;
      if (this.is('function')) {
        if (this.fn) fail(token, T('这里只写一个函数；要看另一个函数，请换掉现在这个。'));
        this.function();
      } else if (this.is('builtin')) {
        const made = this.builtin();
        if (builtins.some((item) => item.name === made.name)) fail(made, T('内置函数 {#0} 写了两次。', made.name));
        builtins.push(made);
      } else if (token.kind === 'native') {
        const native = this.take();
        if (native.text !== '%PrepareFunctionForOptimization' && native.text !== '%OptimizeFunctionOnNextCall') fail(native, T('只支持 %PrepareFunctionForOptimization 和 %OptimizeFunctionOnNextCall。'));
        this.take('(');
        const name = this.name(T('一个函数名'));
        if (!this.fn || name.text !== this.fn.name) fail(name, T('要先写好函数 {#0}，再在这里用它。', name.text));
        this.take(')');
        if (native.text === '%OptimizeFunctionOnNextCall') {
          if (optimized) fail(native, T('%OptimizeFunctionOnNextCall 只写一次。'));
          if (!warm.length) fail(native, T('编译之前至少要调用一次 {#0}，解释器才有东西可以记录。', name.text));
          optimized = native;
        }
      } else {
        const name = this.name(T('function、builtin 或对函数的调用'));
        if (!this.fn || name.text !== this.fn.name) fail(name, T('没有叫 {#0} 的函数。', name.text));
        const args = this.args();
        if (args.length !== this.fn!.params.length) fail({ start: name.start, end: this.previous().end }, T('{#0} 有 {#1} 个参数，这里给了 {#2} 个。', name.text, this.fn!.params.length, args.length));
        const list = optimized ? later : warm;
        list.push({ start: name.start, end: this.previous().end, args });
        if (warm.length > TF_LIMITS.warm) fail(name, T('编译之前最多调用 {#0} 次。', TF_LIMITS.warm));
        if (later.length > TF_LIMITS.later) fail(name, T('编译之后最多调用 {#0} 次。', TF_LIMITS.later));
        if (!this.eat(';') && this.peek().kind !== 'eof' && !/\n/.test(this.code.slice(this.previous().end, this.peek().start))) fail(this.peek(), T('语句之间要有分号或者换行。'));
      }
    }
    const end = { start: Math.max(0, this.code.length - 1), end: this.code.length };
    if (!this.fn) return fail(end, T('先写一个函数，例如 function add(a, b) { return a + b; }。'));
    if (!warm.length) fail(end, T('编译之前至少要调用一次 {#0}，解释器才有东西可以记录。', this.fn.name));
    if (!optimized) fail(end, T('还要写一行 %OptimizeFunctionOnNextCall({#0});，编译器从这里开始工作。', this.fn.name));
    if (!later.length) fail(end, T('编译之后至少再调用一次 {#0}，才能运行编译出来的代码。', this.fn.name));
    return { fn: this.fn, smi, warm, later, builtins, sites: this.sites };
  }
  private args(): TfValue[] {
    this.take('(');
    const values: TfValue[] = [];
    while (!this.is(')')) {
      const minus = this.eat('-');
      const token = this.take();
      const words: Record<string, TfValue> = { true: true, false: false, null: null, undefined, NaN, Infinity };
      if (token.kind === 'number' || (token.kind === 'name' && (token.text === 'NaN' || token.text === 'Infinity'))) { const value = token.kind === 'number' ? token.value as number : words[token.text] as number; values.push(minus ? -value : value); }
      else if (!minus && token.kind === 'string') values.push(token.value as string);
      else if (!minus && token.kind === 'name' && token.text in words) values.push(words[token.text]);
      else fail(token, T('参数只能是数字、字符串、true、false、null 或 undefined。'));
      if (!this.eat(',')) break;
    }
    this.take(')');
    return values;
  }
  private function() {
    const start = this.take('function').start;
    const name = this.name(T('一个函数名')).text;
    this.take('(');
    const params: string[] = [];
    while (!this.is(')')) {
      const token = this.name(T('参数名'));
      if (params.includes(token.text) || token.text === name) fail(token, T('名字 {#0} 用了两次。', token.text));
      params.push(token.text);
      if (params.length > TF_LIMITS.params) fail(token, T('最多 {#0} 个参数。', TF_LIMITS.params));
      if (!this.eat(',')) break;
    }
    this.take(')');
    this.take('{');
    const lets: TfLet[] = [];
    while (this.is('let') || this.is('const')) {
      const from = this.take();
      const token = this.name(T('一个变量名'));
      if (params.includes(token.text) || token.text === name || lets.some((item) => item.name === token.text)) fail(token, T('名字 {#0} 用了两次。', token.text));
      this.take('=');
      const value = this.expression(0, params, lets);
      lets.push({ name: token.text, value, start: from.start, end: value.end });
      this.eat(';');
    }
    this.take('return');
    const result = this.expression(0, params, lets);
    this.eat(';');
    const end = this.take('}').end;
    if (!this.sites.length) fail({ start, end }, T('函数里要有至少一个运算，编译器才有事可做。'));
    if (this.sites.length > TF_LIMITS.operators) fail({ start, end }, T('一个函数最多 {#0} 个运算。', TF_LIMITS.operators));
    this.fn = { name, params, lets, result, start, end };
  }
  private truth(expr: TfExpr, lets: TfLet[]): boolean {
    return expr.kind === 'operator' ? tfIsCompare(expr.operator) : expr.kind === 'local' && this.truth(lets.find((item) => item.name === expr.name)!.value, lets);
  }
  private operator(operator: TfOperator, args: TfExpr[], at: TfSpan, lets: TfLet[]): TfExpr {
    for (const item of args) if (this.truth(item, lets)) fail(item, T('比较的结果在这里只能直接返回或者存进变量，不能再参加运算。'));
    // V8 combines numbers that are written out while it parses.
    if (args.every((item) => item.kind === 'constant' && typeof item.value === 'number') && !tfIsCompare(operator)) return { ...at, kind: 'constant', value: tfOperate(operator, ...(args.map((item) => (item as { value: number }).value) as [number, number])) as number };
    if (args.every((item) => item.kind === 'constant')) fail(at, T('这个运算两边都是写死的常数，请换一个参数进来。'));
    const made: TfExpr = { ...at, kind: 'operator', operator, site: this.sites.length, args };
    this.sites.push(made);
    return made;
  }
  private expression(level: number, params: string[], lets: TfLet[]): TfExpr {
    return this.nested(() => {
      let left = this.unary(params, lets);
      for (;;) {
        const token = this.peek();
        const power = token.kind === 'sign' ? PRECEDENCE[token.text] : undefined;
        if (!power || power <= level) return left;
        this.take();
        const right = this.expression(power, params, lets);
        left = this.operator(token.text as TfOperator, [left, right], { start: left.start, end: right.end }, lets);
      }
    });
  }
  private unary(params: string[], lets: TfLet[]): TfExpr {
    const token = this.take();
    if (token.kind === 'sign' && token.text === '-') {
      const operand = this.nested(() => this.unary(params, lets));
      return this.operator('neg', [operand], { start: token.start, end: operand.end }, lets);
    }
    if (token.kind === 'sign' && token.text === '(') {
      const inner = this.expression(0, params, lets);
      const end = this.take(')').end;
      return { ...inner, start: token.start, end };
    }
    if (token.kind === 'number' || token.kind === 'string') return { kind: 'constant', value: token.value!, start: token.start, end: token.end };
    if (token.kind === 'name' && !WORDS.has(token.text)) {
      const at = { start: token.start, end: token.end };
      if (params.includes(token.text)) return { ...at, kind: 'param', index: params.indexOf(token.text) };
      if (lets.some((item) => item.name === token.text)) return { ...at, kind: 'local', name: token.text };
      return fail(token, T('没有叫 {#0} 的参数或变量。', token.text));
    }
    return fail(token, T('这里要写一个值，实际读到「{#0}」。', token.text));
  }

  /* ---------------------------------------------------------------- macros */

  private builtin(): TmBuiltinSource {
    const start = this.take('builtin').start;
    const name = this.take();
    if (!Object.values(TF_BUILTIN).includes(name.text)) fail(name, T('没有这样的内置函数。可以改写的有：{#0}。', Object.values(TF_BUILTIN).join(', ')));
    this.take('(');
    const params: string[] = [];
    const wanted = name.text === 'Negate' ? 1 : 2;
    while (!this.is(')')) {
      const token = this.name(T('参数名'));
      if (params.includes(token.text)) fail(token, T('名字 {#0} 用了两次。', token.text));
      params.push(token.text);
      if (!this.eat(',')) break;
    }
    this.take(')');
    if (params.length !== wanted) fail(name, T('{#0} 要有 {#1} 个参数。', name.text, wanted));
    const body = this.block();
    const end = this.previous().end;
    return { name: name.text, params, body, start, end, text: this.code.slice(start, end) };
  }
  private block(): TmStmt[] {
    return this.nested(() => {
      this.take('{');
      const list: TmStmt[] = [];
      while (!this.is('}')) list.push(this.statement());
      this.take('}');
      return list;
    });
  }
  private statement(): TmStmt {
    const token = this.peek();
    if (this.eat('const') || this.eat('let')) {
      const name = this.name(T('一个变量名')).text;
      this.take('=');
      const value = this.macro(0);
      this.eat(';');
      return { kind: 'const', name, value, start: token.start, end: value.end };
    }
    if (this.eat('if')) {
      this.take('(');
      const condition = this.macro(0);
      this.take(')');
      const then = this.is('{') ? this.block() : [this.nested(() => this.statement())];
      const otherwise = this.eat('else') ? this.is('{') ? this.block() : [this.nested(() => this.statement())] : undefined;
      return { kind: 'if', condition, then, otherwise, start: token.start, end: this.previous().end };
    }
    if (this.eat('return')) {
      const value = this.macro(0);
      this.eat(';');
      return { kind: 'return', value, start: token.start, end: value.end };
    }
    return fail(token, T('内置函数里只能写 const、if 和 return，实际读到「{#0}」。', token.text));
  }
  private macro(level: number): TmExpr {
    return this.nested(() => {
      let left = this.macroUnary();
      for (;;) {
        const power = this.is('||') ? 1 : this.is('&&') ? 2 : 0;
        if (!power || power <= level) return left;
        const kind = this.take().text === '&&' ? 'and' as const : 'or' as const;
        const right = this.macro(power);
        left = { kind, left, right, start: left.start, end: right.end };
      }
    });
  }
  private macroUnary(): TmExpr {
    const token = this.take();
    if (token.kind === 'sign' && token.text === '!') { const operand = this.nested(() => this.macroUnary()); return { kind: 'not', operand, start: token.start, end: operand.end }; }
    if (token.kind === 'sign' && token.text === '(') { const inner = this.macro(0); const end = this.take(')').end; return { ...inner, start: token.start, end }; }
    if (token.kind === 'number') return { kind: 'number', value: token.value as number, start: token.start, end: token.end };
    if (token.kind === 'sign' && token.text === '-' && this.peek().kind === 'number') { const number = this.take(); return { kind: 'number', value: -(number.value as number), start: token.start, end: number.end }; }
    if (token.kind === 'name' && !WORDS.has(token.text)) {
      if (!this.is('(')) return { kind: 'name', name: token.text, start: token.start, end: token.end };
      this.take('(');
      const args: TmExpr[] = [];
      while (!this.is(')')) { args.push(this.macro(0)); if (!this.eat(',')) break; }
      const end = this.take(')').end;
      return { kind: 'call', name: token.text, args, start: token.start, end };
    }
    return fail(token, T('这里要写一个宏或者一个名字，实际读到「{#0}」。', token.text));
  }
}

export function parseTurbo(code: string): TfSource {
  if (code.length > TF_LIMITS.code) fail({ start: TF_LIMITS.code, end: code.length }, T('程序最多 {#0} 个字符。', TF_LIMITS.code));
  const { tokens, smi } = scan(code);
  return new Parser(tokens, code).program(smi);
}
/** A builtin of this page, written in the same macros. */
export function parseBuiltin(code: string): TmBuiltinSource {
  const parser = new Parser(scan(code).tokens, code);
  return (parser as unknown as { builtin(): TmBuiltinSource }).builtin();
}
