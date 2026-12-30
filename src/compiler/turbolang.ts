import { T } from '../i18n';
import { CompileError } from './model';

// Lab 94: the program a visitor writes. It is JavaScript that Node runs with --allow-natives-syntax: one small function,
// calls that give the interpreter something to observe, `%OptimizeFunctionOnNextCall(f)`, and calls that run the
// optimized code; the function can be compiled again later. The function may branch, may repeat statements and may read and
// write properties of the objects it is called with. An object with a name lives on between the calls. A `builtin` block replaces one of the builtins of the interpreter; that part is made for
// this page.

export const TF_LIMITS = { code: 2000, params: 3, operators: 14, warm: 8, later: 10, compiles: 3, helpers: 2, whole: 30, branches: 6, loops: 2, steps: 400, fields: 4, properties: 8, objects: 4, text: 40, depth: 24, builtin: 60 };
export interface TfSpan { start: number; end: number }
const fail = (at: TfSpan, message: string): never => { throw new CompileError({ stage: 'turbofan', message, start: at.start, end: at.end }); };

export type TfValue = number | string | boolean | null | undefined;
/** An object written out in a call, or one with a name of its own; the order of its properties matters. */
export interface TfObject { fields: [string, TfValue][]; name?: string }
/** `const name = { … };` between the calls; `before` counts the calls that stand in front of it. */
export interface TfNamed extends TfSpan { name: string; object: TfObject; before: number }
export type TfArgument = TfValue | TfObject;
export const tfIsObject = (value: TfArgument): value is TfObject => typeof value === 'object' && value !== null;
export type TfArithmetic = '+' | '-' | '*' | '/' | '%' | '|' | '&' | '^' | '<<' | '>>' | '>>>';
export type TfEquality = '===' | '!==';
export type TfCompare = '<' | '<=' | '>' | '>=' | TfEquality;
/** `neg` is the minus sign in front of a value, `inc` and `dec` are `x++` and `x--`. */
export type TfOperator = TfArithmetic | TfCompare | 'neg' | 'inc' | 'dec';
export const tfIsUnary = (operator: TfOperator) => /^[a-z]/.test(operator);
export type TfExpr = TfSpan & (
  /** `undefined`, `null`, `true` and `false` stand only next to `===` and `!==`. */
  | { kind: 'constant'; value: TfValue }
  | { kind: 'name'; name: string }
  | { kind: 'operator'; operator: TfOperator; /** Position among the operators and reads of the function, in the order they stand. */ site: number; args: TfExpr[] }
  /** Reads of one property of one parameter note what they see in the same place, that of the first. */
  | { kind: 'load'; object: string; field: string; site: number; slot: number }
  | { kind: 'choice'; condition: TfCondition; yes: TfExpr; no: TfExpr }
  /** A call of another function of the program. For an object only its name can be handed on. */
  | { kind: 'call'; callee: string; args: TfExpr[]; site: number }
);
export type TfCondition = TfSpan & (
  | { kind: 'test'; value: TfExpr }
  | { kind: 'not'; operand: TfCondition }
  | { kind: 'and' | 'or'; left: TfCondition; right: TfCondition }
);
/** `p.x = …`; what it notes goes to the first write of that property. */
export type TfStore = TfSpan & { kind: 'store'; object: string; field: string; value: TfExpr; site: number; slot: number; /** The property is read first: `+=`, `++`. */ again?: boolean };
export type TfStmt = TfStore | TfSpan & (
  | { kind: 'assign'; name: string; value: TfExpr; /** Written as `+=`, `++` and the like. */ again?: boolean }
  | { kind: 'if'; condition: TfCondition; then: TfStmt[]; otherwise?: TfStmt[] }
  /** `while` and `for`; `step` is what a `for` does after every round. Without a condition only `break` and `return` lead out. */
  | { kind: 'loop'; loop: number; condition?: TfCondition; body: TfStmt[]; step: TfStmt[] }
  /** A call whose result nobody wants. */
  | { kind: 'run'; value: TfExpr }
  | { kind: 'break' }
  | { kind: 'continue' }
  | { kind: 'return'; value: TfExpr }
);
export interface TfFunction extends TfSpan { name: string; params: string[]; /** The parameters whose properties are read or written. */ objects: Set<string>; /** The parameters that are only compared with `null` and the like: an object will do, and so will any other value. */ either: Set<string>; body: TfStmt[]; /** The number of its first operator among those of all functions. */ first: number; /** Whether it returns the result of a comparison. */ truth: boolean; /** The operators there are once every call is replaced by what it does. */ whole: number }
export interface TfCall extends TfSpan { args: TfArgument[]; /** How many times `%OptimizeFunctionOnNextCall` stands before the call. */ round: number }
export type TfSite = (TfExpr & { kind: 'operator' | 'load' | 'call' }) | TfStore;
/** Bits of a Smi: 32 as in Node, 31 with pointer compression as in Chrome and in the book. */
export type TfSmi = 31 | 32;
/** `fn` is the function that gets compiled, the last one; `helpers` are those in front of it that are called. */
export interface TfSource { fn: TfFunction; helpers: TfFunction[]; /** Whether calls may be replaced by what the function does. */ inlining: boolean; smi: TfSmi; warm: TfCall[]; later: TfCall[]; builtins: TmBuiltinSource[]; objects: TfNamed[]; sites: TfSite[] }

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

/** Two operators have the same builtin; `===`, which gives what the builtin gives, comes last. */
export const TF_BUILTIN: Record<TfOperator, string> = {
  '+': 'Add', '-': 'Subtract', '*': 'Multiply', '/': 'Divide', '%': 'Modulus', '|': 'BitwiseOr', '&': 'BitwiseAnd', '^': 'BitwiseXor', '<<': 'ShiftLeft', '>>': 'ShiftRight', '>>>': 'ShiftRightLogical',
  '<': 'LessThan', '<=': 'LessThanOrEqual', '>': 'GreaterThan', '>=': 'GreaterThanOrEqual', '!==': 'StrictEqual', '===': 'StrictEqual', neg: 'Negate', inc: 'Increment', dec: 'Decrement',
};
const PRECEDENCE: Record<string, number> = { '|': 1, '^': 2, '&': 3, '===': 4, '!==': 4, '<': 5, '<=': 5, '>': 5, '>=': 5, '<<': 6, '>>': 6, '>>>': 6, '+': 7, '-': 7, '*': 8, '/': 8, '%': 8 };
export const tfIsEquality = (operator: string): operator is TfEquality => PRECEDENCE[operator] === 4;
export const tfIsCompare = (operator: string): operator is TfCompare => PRECEDENCE[operator] === 4 || PRECEDENCE[operator] === 5;
/** The side of a comparison such as `x === undefined` that is written out. There is only one such value, so the interpreter
 * compares words and notes nothing. */
export const tfOddSide = (args: TfExpr[]) => args.find((item): item is TfExpr & { kind: 'constant' } => item.kind === 'constant' && typeof item.value !== 'number' && typeof item.value !== 'string');

/** What JavaScript computes; the reference every other way of running the function is compared with. */
export function tfOperate(operator: TfOperator, left: TfValue, right?: TfValue): TfValue {
  // The arguments are primitive values, so the operators of the host language are those of the program.
  const [a, b] = [left as number, right as number];
  switch (operator) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return a / b;
    case '%': return a % b;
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
    case '===': return left === right;
    case '!==': return left !== right;
    case 'neg': return -a;
    case 'inc': return Number(left) + 1;
    case 'dec': return Number(left) - 1;
  }
}
export function tfText(value: TfArgument): string {
  if (tfIsObject(value) && value.name) return value.name;
  if (tfIsObject(value)) return value.fields.length ? `{ ${value.fields.map(([name, item]) => `${name}: ${tfText(item)}`).join(', ')} }` : '{}';
  return typeof value === 'string' ? JSON.stringify(value) : Object.is(value, -0) ? '-0' : String(value);
}

interface Token extends TfSpan { kind: 'name' | 'number' | 'string' | 'sign' | 'native' | 'eof'; text: string; value?: number | string }
const SIGNS = ['>>>=', '>>>', '===', '!==', '==', '!=', '/=', '%=', '/', '%', '<<=', '>>=', '<<', '>>', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '|=', '&=', '^=', '(', ')', '{', '}', ',', ';', '=', '?', ':', '.', '+', '-', '*', '|', '&', '^', '<', '>', '!'];
function scan(code: string): { tokens: Token[]; smi: TfSmi; inlining: boolean } {
  const tokens: Token[] = [];
  let smi: TfSmi = 32;
  let inlining = true;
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
      const turned = /^\/\/\s*inlining\s*:?\s*(\S+)\s*$/i.exec(comment[0]);
      if (turned) {
        if (turned[1] !== 'on' && turned[1] !== 'off') fail({ start: at, end: at + comment[0].length }, T('内联只能打开或者关掉：// inlining on 或 // inlining off。'));
        inlining = turned[1] === 'on';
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
  return { tokens, smi, inlining };
}

type Flow = Map<string, boolean>;
interface Name { how: 'param' | 'const' | 'let'; /** Whether it is compared with `null` and the like. */ asked?: boolean; /** Which values it may hold: results of comparisons, or everything else. */ truth?: boolean; /** Whether every way to this place has given it a value. */ set: boolean; /** A parameter is an object or not, depending on how it is used first. */ object?: boolean }
/** Names every object has already. */
const TAKEN = new Set(Object.getOwnPropertyNames(Object.prototype));
const WORDS = new Set(['function', 'return', 'let', 'const', 'var', 'if', 'else', 'while', 'for', 'do', 'break', 'continue', 'in', 'switch', 'case', 'default', 'builtin', 'true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'arguments', 'eval', 'this', 'new', 'typeof', 'class', 'delete', 'void', 'instanceof', 'with', 'try', 'catch', 'finally', 'throw', 'super', 'extends', 'enum', 'import', 'export', 'debugger']);
/** A comparison with one of those values. Each of them exists once in memory, so the answer needs no feedback, and the interpreter notes none down. */
export const tfIsQuiet = (site: TfSite) => site.kind === 'operator' && !!tfOddSide(site.args);
const oddOnly = () => T('undefined、null、true 和 false 在函数里只能写在 === 或 !== 的一边。');
/** Values with a name of their own. */
const ODD: Record<string, TfValue> = { undefined, null: null, true: true, false: false };
class Parser {
  private cursor = 0;
  private depth = 0;
  private functions: TfFunction[] = [];
  /** The function being read: its name, the number of its first operator, and what its returns give so far. */
  private own = { name: '', first: 0, truth: undefined as boolean | undefined, whole: 0 };
  private sites: TfSite[] = [];
  private branches = 0;
  /** Functions that return the result of a comparison on one way and something else on another, with that return. */
  private mixed = new Map<string, TfSpan>();
  private names = new Map<string, Name>();
  /** Everything declared so far, also in blocks that have ended. */
  private used = new Set<string>();
  /** Whether the statement being read can be reached. */
  private live = true;
  private count = 0;
  /** The loops around the statement being read, with which names have a value on each way out and on each way to the next round. */
  private loops: { breaks: Flow[]; continues: Flow[] }[] = [];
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

  /** The function that gets compiled: the last one, as soon as something else than a function follows. */
  private get fn(): TfFunction | undefined { return this.functions.at(-1); }
  program(smi: TfSmi): Omit<TfSource, 'inlining'> {
    const warm: TfCall[] = [];
    const later: TfCall[] = [];
    const builtins: TmBuiltinSource[] = [];
    const optimized: Token[] = [];
    const objects: TfNamed[] = [];
    while (this.peek().kind !== 'eof') {
      const token = this.peek();
      if (this.eat(';')) continue;
      if (this.is('function')) {
        if (warm.length) fail(token, T('函数都要写在第一次调用以前。'));
        if (this.functions.length > TF_LIMITS.helpers) fail(token, T('除了最后那个函数，最多再写 {#0} 个给它调用。', TF_LIMITS.helpers));
        this.function();
      } else if (this.is('const')) {
        const { start } = this.take();
        const name = this.name(T('一个变量名'));
        if (objects.some((item) => item.name === name.text) || this.functions.some((item) => item.name === name.text)) fail(name, T('名字 {#0} 用了两次。', name.text));
        this.take('=');
        if (!this.is('{')) fail(this.peek(), T('函数外面的 const 只能存一个对象，例如 {#0}。', 'const o = { x: 1 };'));
        const object = { ...this.object(), name: name.text };
        objects.push({ name: name.text, object, before: warm.length + later.length, start, end: this.previous().end });
        if (objects.length > TF_LIMITS.objects) fail(name, T('最多 {#0} 个有名字的对象。', TF_LIMITS.objects));
        this.separate();
      } else if (this.is('builtin')) {
        const made = this.builtin();
        if (builtins.some((item) => item.name === made.name)) fail(made, T('内置函数 {#0} 写了两次。', made.name));
        builtins.push(made);
      } else if (token.kind === 'native') {
        const native = this.take();
        if (native.text !== '%PrepareFunctionForOptimization' && native.text !== '%OptimizeFunctionOnNextCall') fail(native, T('只支持 %PrepareFunctionForOptimization 和 %OptimizeFunctionOnNextCall。'));
        this.take('(');
        const name = this.name(T('一个函数名'));
        if (!this.functions.some((item) => item.name === name.text)) fail(name, T('要先写好函数 {#0}，再在这里用它。', name.text));
        this.take(')');
        if (native.text === '%OptimizeFunctionOnNextCall') {
          if (name.text !== this.fn!.name) fail(name, T('这里只编译最后写的函数 {#0}；它调用的函数会放进它的代码里。', this.fn!.name));
          if (optimized.length === TF_LIMITS.compiles) fail(native, T('%OptimizeFunctionOnNextCall 最多写 {#0} 次。', TF_LIMITS.compiles));
          if (!warm.length) fail(native, T('编译之前至少要调用一次 {#0}，解释器才有东西可以记录。', name.text));
          optimized.push(native);
        }
      } else {
        const name = this.name(T('function、builtin 或对函数的调用'));
        if (!this.functions.some((item) => item.name === name.text)) fail(name, T('没有叫 {#0} 的函数。', name.text));
        if (name.text !== this.fn!.name) fail(name, T('函数外面只能调用最后写的函数 {#0}。', this.fn!.name));
        const args = this.args(objects);
        if (args.length !== this.fn!.params.length) fail({ start: name.start, end: this.previous().end }, T('{#0} 有 {#1} 个参数，这里给了 {#2} 个。', name.text, this.fn!.params.length, args.length));
        args.forEach((item, index) => {
          const param = this.fn!.params[index];
          const at = { start: name.start, end: this.previous().end };
          if (this.fn!.objects.has(param) && item != null && !tfIsObject(item)) fail(at, T('函数里用到 {#0} 的属性，这里要给它一个对象，例如 {#1}。', param, '{ x: 1 }'));
          if (!this.fn!.objects.has(param) && !this.fn!.either.has(param) && tfIsObject(item)) fail(at, T('函数里没有用到 {#0} 的属性，这里不能给它对象。', param));
          if (tfIsObject(item) && new Set([...item.fields.map(([field]) => field), ...this.sites.flatMap((site) => (site.kind === 'store' ? [site.field] : []))]).size > TF_LIMITS.properties) fail(at, T('函数再添上它写的属性，这个对象可能超过 {#0} 个属性。', TF_LIMITS.properties));
        });
        const list = optimized.length ? later : warm;
        list.push({ start: name.start, end: this.previous().end, args, round: optimized.length });
        if (warm.length > TF_LIMITS.warm) fail(name, T('编译之前最多调用 {#0} 次。', TF_LIMITS.warm));
        if (later.length > TF_LIMITS.later) fail(name, T('编译之后最多调用 {#0} 次。', TF_LIMITS.later));
        this.separate();
      }
    }
    const end = { start: Math.max(0, this.code.length - 1), end: this.code.length };
    if (!this.fn) return fail(end, T('先写一个函数，例如 function add(a, b) { return a + b; }。'));
    if (this.fn.first === this.sites.length) fail(this.fn, T('函数里要有至少一个运算，编译器才有事可做。'));
    if (!warm.length) fail(end, T('编译之前至少要调用一次 {#0}，解释器才有东西可以记录。', this.fn.name));
    if (!optimized.length) fail(end, T('还要写一行 %OptimizeFunctionOnNextCall({#0});，编译器从这里开始工作。', this.fn.name));
    if (!later.some((call) => call.round === optimized.length)) fail(optimized.at(-1)!, T('编译之后至少再调用一次 {#0}，才能运行编译出来的代码。', this.fn.name));
    const idle = this.functions.slice(0, -1).find(({ name }) => !this.sites.some((site) => site.kind === 'call' && site.callee === name));
    if (idle) fail(idle, T('没有人调用函数 {#0}。要编译的函数请写在最后。', idle.name));
    return { fn: this.fn, helpers: this.functions.slice(0, -1), smi, warm, later, builtins, objects, sites: this.sites };
  }
  /** Statements outside the function end with a semicolon or with the line. */
  private separate() {
    if (!this.eat(';') && this.peek().kind !== 'eof' && !/\n/.test(this.code.slice(this.previous().end, this.peek().start))) fail(this.peek(), T('语句之间要有分号或者换行。'));
  }
  private args(objects: TfNamed[]): TfArgument[] {
    this.take('(');
    const values: TfArgument[] = [];
    while (!this.is(')')) {
      const named = objects.find((item) => this.peek().kind === 'name' && item.name === this.peek().text);
      if (named) this.take();
      values.push(named ? named.object : this.is('{') ? this.object() : this.value());
      if (!this.eat(',')) break;
    }
    this.take(')');
    return values;
  }
  private value(): TfValue {
    const minus = this.eat('-');
    const token = this.take();
    const words: Record<string, TfValue> = { true: true, false: false, null: null, undefined, NaN, Infinity };
    if (token.kind === 'number' || (token.kind === 'name' && (token.text === 'NaN' || token.text === 'Infinity'))) { const value = token.kind === 'number' ? token.value as number : words[token.text] as number; return minus ? -value : value; }
    if (!minus && token.kind === 'string') return token.value as string;
    if (!minus && token.kind === 'name' && token.text in words) return words[token.text];
    return fail(token, T('参数只能是数字、字符串、true、false、null、undefined，或者由它们组成的对象。'));
  }
  private object(): TfObject {
    const start = this.take('{').start;
    const fields: TfObject['fields'] = [];
    while (!this.is('}')) {
      const name = this.field();
      if (fields.some(([item]) => item === name)) fail(this.previous(), T('名字 {#0} 用了两次。', name));
      this.take(':');
      const token = this.peek();
      const value = this.value();
      if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) fail(token, T('对象里请写数字、字符串、true、false 或 null：别的值要先算出来，V8 会先放一个 0 占位，隐藏类也跟着不同。'));
      fields.push([name, value]);
      if (!this.eat(',')) break;
    }
    const end = this.take('}').end;
    if (fields.length > TF_LIMITS.fields) fail({ start, end }, T('一个对象最多 {#0} 个属性。', TF_LIMITS.fields));
    return { fields };
  }
  private field(): string {
    const token = this.name(T('一个属性名'));
    if (TAKEN.has(token.text)) fail(token, T('每个对象本来就有 {#0}，请换一个名字。', token.text));
    return token.text;
  }
  private function() {
    const start = this.take('function').start;
    const token = this.name(T('一个函数名'));
    const name = token.text;
    if (this.functions.some((item) => item.name === name)) fail(token, T('名字 {#0} 用了两次。', name));
    this.own = { name, first: this.sites.length, truth: undefined, whole: 0 };
    this.names = new Map();
    this.used = new Set([name, ...this.functions.map((item) => item.name)]);
    [this.live, this.count, this.branches] = [true, 0, 0];
    this.take('(');
    const params: string[] = [];
    while (!this.is(')')) {
      const token = this.name(T('参数名'));
      this.declare(token, { how: 'param', truth: false, set: true });
      params.push(token.text);
      if (params.length > TF_LIMITS.params) fail(token, T('最多 {#0} 个参数。', TF_LIMITS.params));
      if (!this.eat(',')) break;
    }
    this.take(')');
    const known = new Map(this.names);
    const body = this.statements();
    const end = this.previous().end;
    if (this.live) fail({ start: end - 1, end }, T('有一条路走到了末尾，却没有 return。'));
    const own = this.sites.length - this.own.first;
    if (own > TF_LIMITS.operators) fail({ start, end }, T('一个函数最多 {#0} 个运算，读属性、写属性和调用也算。', TF_LIMITS.operators));
    const whole = own + this.own.whole;
    if (whole > TF_LIMITS.whole) fail({ start, end }, T('把调用都换成函数里的运算，{#0} 就有 {#1} 个运算；最多 {#2} 个。', name, whole, TF_LIMITS.whole));
    if (this.branches > TF_LIMITS.branches) fail({ start, end }, T('一个函数最多 {#0} 个条件。', TF_LIMITS.branches));
    this.functions.push({ name, params, objects: new Set(params.filter((item) => known.get(item)!.object)), either: new Set(params.filter((item) => known.get(item)!.asked && known.get(item)!.object === undefined)), body, start, end, first: this.own.first, truth: !!this.own.truth, whole });
  }
  private declare(token: Token, name: Name) {
    if (this.used.has(token.text)) fail(token, T('名字 {#0} 用了两次。', token.text));
    this.used.add(token.text);
    this.names.set(token.text, name);
  }
  /** The statements between braces; what they declare ends with them. */
  private statements(): TfStmt[] {
    return this.nested(() => {
      this.take('{');
      const outer = [...this.names.keys()];
      const list: TfStmt[] = [];
      while (!this.is('}')) {
        if (this.eat(';')) continue;
        const last = list.at(-1)?.kind;
        if (!this.live) fail(this.peek(), last === 'if' ? T('两条路都不会走到这里，后面的代码不会运行。') : last === 'loop' ? T('这个循环只会用 return 结束，后面的代码不会运行。') : T('{#0} 后面的代码不会运行。', last ?? 'return'));
        list.push(...this.step());
      }
      this.take('}');
      for (const name of [...this.names.keys()]) if (!outer.includes(name)) this.names.delete(name);
      return list;
    });
  }
  private step(): TfStmt[] {
    const token = this.peek();
    if (this.is('let') || this.is('const')) { const list = this.declaration(); this.eat(';'); return list; }
    if (this.eat('if')) {
      this.take('(');
      const condition = this.condition(0);
      this.take(')');
      const before = this.flow()!;
      const then = this.branch();
      const first = this.flow();
      this.go(before);
      const otherwise = this.eat('else') ? this.branch() : undefined;
      // A way that has left does not count.
      this.go(first, this.flow());
      return [{ kind: 'if', condition, then, otherwise, start: token.start, end: this.previous().end }];
    }
    if (this.is('while') || this.is('for')) return this.loop();
    if (this.is('do')) fail(token, T('这里不支持 do … while，请写成 while 或 for。'));
    if (this.is('break') || this.is('continue')) {
      const kind = this.take().text as 'break' | 'continue';
      const loop = this.loops.at(-1);
      if (!loop) return fail(token, T('{#0} 只能写在循环里。', kind));
      loop[`${kind}s`].push(this.flow()!);
      this.eat(';');
      this.live = false;
      return [{ kind, start: token.start, end: token.end }];
    }
    if (this.eat('return')) {
      const value = this.expression();
      this.eat(';');
      this.live = false;
      const truth = this.truth(value);
      if (this.own.truth !== undefined && this.own.truth !== truth) this.mixed.set(this.own.name, value);
      this.own.truth ??= truth;
      return [{ kind: 'return', value, start: token.start, end: value.end }];
    }
    if (token.kind === 'name' && !WORDS.has(token.text) && this.is('(', 1)) {
      this.take();
      const value = this.call(token);
      this.eat(';');
      return [{ kind: 'run', value, start: token.start, end: value.end }];
    }
    if ((token.kind === 'name' && !WORDS.has(token.text)) || this.is('++') || this.is('--')) { const item = this.assignment(); this.eat(';'); return [item]; }
    return fail(token, T('函数里只能写 let、const、赋值、if、while、for、break、continue 和 return，实际读到「{#0}」。', token.text));
  }
  /** Which names have a value on the way to this place; nothing if no way leads here. */
  private flow(): Flow | undefined { return this.live ? new Map([...this.names].map(([name, item]) => [name, item.set])) : undefined; }
  /** These ways meet: a name has a value if it has one on all of them. */
  private go(...ways: (Flow | undefined)[]) {
    const real = ways.filter((way) => way !== undefined);
    this.live = real.length > 0;
    if (this.live) for (const [name, item] of this.names) item.set = real.every((way) => way.get(name) ?? true);
  }
  private declaration(): TfStmt[] {
    const token = this.peek();
    const how = this.take().text as 'let' | 'const';
    const list: TfStmt[] = [];
    do {
      const name = this.name(T('一个变量名'));
      if (this.used.has(name.text)) fail(name, T('名字 {#0} 用了两次。', name.text));
      if (how === 'let' && !this.is('=')) { this.declare(name, { how, set: false }); continue; }
      this.take('=');
      const value = this.expression();
      this.declare(name, { how, set: true, truth: this.truth(value) });
      list.push({ kind: 'assign', name: name.text, value, start: list.length ? name.start : token.start, end: value.end });
    } while (this.eat(','));
    return list;
  }
  /** `x = …`, `x += …`, `x++` or `++x`; the same with a property such as `p.x`. */
  private assignment(): TfStmt {
    const token = this.take();
    const first = token.kind === 'sign' ? token.text : undefined;
    const target = first ? this.name(T('一个变量名')) : token;
    const { text: name } = target;
    const item = this.names.get(name);
    if (!item) return fail(target, T('没有叫 {#0} 的参数或变量。', name));
    if (this.is('.')) return this.property(token, target, first);
    if (item.how === 'const') fail(target, T('{#0} 是用 const 声明的，不能再赋值。', name));
    if (item.object) fail(target, T('{#0} 是一个对象，这里只能读它的属性，或者改它的属性。', name));
    const sign = first ? undefined : this.take();
    const own: TfExpr = { kind: 'name', name, start: target.start, end: target.end };
    let value: TfExpr;
    const word = first ?? sign!.text;
    if (sign?.kind !== 'sign' && !first) return fail(sign!, T('期望「{#0}」，实际读到「{#1}」。', '=', sign!.text));
    if (word === '=') value = this.expression();
    else {
      if (!item.set) fail(target, T('有一条路走到这里时，{#0} 还没有值。', name));
      if (item.how === 'param') item.object = false;
      if (word === '++' || word === '--') value = this.operator(word === '++' ? 'inc' : 'dec', [own], { start: token.start, end: this.previous().end });
      else if (word.length > 1 && word.endsWith('=') && word.slice(0, -1) in PRECEDENCE && !tfIsCompare(word)) { const right = this.expression(); value = this.operator(word.slice(0, -1) as TfOperator, [own, right], { start: target.start, end: right.end }); }
      else return fail(sign!, T('期望「{#0}」，实际读到「{#1}」。', '=', word));
    }
    if (item.how === 'param') item.object = false;
    const truth = this.truth(value);
    if (item.truth !== undefined && item.truth !== truth) fail(value, T('{#0} 不能有时存比较的结果，有时存别的值。', name));
    Object.assign(item, { set: true, truth });
    return { kind: 'assign', name, value, ...(word !== '=' && { again: true }), start: token.start, end: value.end };
  }
  /** Reads or writes `name.field`; both note what they see where the first of their kind does. */
  private slot(kind: 'load' | 'store', object: string, field: string): number {
    return this.sites.slice(this.own.first).find((site) => site.kind === kind && site.object === object && site.field === field)?.site ?? this.sites.length;
  }
  /** The property after the name of an object. */
  private member(token: Token): string {
    const item = this.names.get(token.text)!;
    if (item.how !== 'param' || item.object === false) fail(token, T('{#0} 不是对象。这里只能用参数的属性，而且这个参数除了和 null、undefined 比较，不能再有别的用法。', token.text));
    item.object = true;
    this.take('.');
    return this.field();
  }
  private property(token: Token, target: Token, first?: string): TfStmt {
    const { text: object } = target;
    const field = this.member(target);
    const end = this.previous().end;
    const sign = first ? undefined : this.take();
    const word = first ?? sign!.text;
    const own = (): TfExpr => { const site = this.sites.length; const made: TfSite = { kind: 'load', object, field, site, slot: this.slot('load', object, field), start: target.start, end }; this.sites.push(made); return made; };
    let value: TfExpr;
    if (word === '=') value = this.expression();
    else if (word === '++' || word === '--') value = this.operator(word === '++' ? 'inc' : 'dec', [own()], { start: token.start, end: this.previous().end });
    else if (sign?.kind === 'sign' && word.endsWith('=') && word.slice(0, -1) in PRECEDENCE && !tfIsCompare(word)) { const left = own(); const right = this.expression(); value = this.operator(word.slice(0, -1) as TfOperator, [left, right], { start: target.start, end: right.end }); }
    else return fail(sign!, T('期望「{#0}」，实际读到「{#1}」。', '=', word));
    const made: TfStore = { kind: 'store', object, field, value, site: this.sites.length, slot: this.slot('store', object, field), start: token.start, end: this.previous().end, ...(word !== '=' && { again: true }) };
    this.sites.push(made);
    return made;
  }
  private loop(): TfStmt[] {
    const token = this.take();
    const loop = ++this.count;
    if (loop > TF_LIMITS.loops) fail(token, T('一个函数最多 {#0} 个循环。', TF_LIMITS.loops));
    const outer = [...this.names.keys()];
    this.take('(');
    const before: TfStmt[] = [];
    const several = (stop: string) => { const list: TfStmt[] = []; if (!this.is(stop)) do list.push(this.assignment()); while (this.eat(',')); return list; };
    if (token.text === 'for') { before.push(...(this.is('let') || this.is('const') ? this.declaration() : several(';'))); this.take(';'); }
    let condition: TfCondition | undefined;
    if (this.is('true') && this.is(')', 1)) this.take(); else if (token.text === 'while' || !this.is(';')) condition = this.condition(0);
    const [leaves, ways] = [condition && this.flow(), { breaks: [] as Flow[], continues: [] as Flow[] }];
    // What a `for` does after every round is read once its body is known: that is the order in which it runs.
    let step = -1;
    if (token.text === 'for') {
      this.take(';');
      step = this.cursor;
      for (let depth = 0; depth || !this.is(')'); this.cursor++) { if (this.peek().kind === 'eof') this.take(')'); if (this.is('(')) depth++; if (this.is(')')) depth--; }
    }
    this.take(')');
    this.loops.push(ways);
    const body = this.branch();
    this.loops.pop();
    this.go(this.flow(), ...ways.continues);
    if (!this.live) fail(token, T('循环体的每条路都离开了循环，不会有第二轮。请写成 if。'));
    const after: TfStmt[] = [];
    if (step >= 0) {
      const back = this.cursor;
      this.cursor = step;
      after.push(...several(')'));
      if (!this.is(')')) fail(this.peek(), T('期望「{#0}」，实际读到「{#1}」。', ')', this.peek().text));
      this.cursor = back;
    }
    this.go(leaves, ...ways.breaks);
    for (const name of [...this.names.keys()]) if (!outer.includes(name)) this.names.delete(name);
    return [...before, { kind: 'loop', loop, condition, body, step: after, start: token.start, end: this.previous().end }];
  }
  private branch(): TfStmt[] {
    if (this.eat(';')) return [];
    if (this.is('{')) return this.statements();
    if (this.is('let') || this.is('const')) fail(this.peek(), T('这里声明的变量没有地方用，请加上花括号。'));
    return this.nested(() => this.step());
  }
  private truth(expr: TfExpr): boolean {
    return expr.kind === 'operator' ? tfIsCompare(expr.operator) : expr.kind === 'call' ? this.functions.find((item) => item.name === expr.callee)!.truth : expr.kind === 'choice' ? this.truth(expr.yes) : expr.kind === 'name' && !!this.names.get(expr.name)?.truth;
  }
  private condition(level: number): TfCondition {
    return this.nested(() => {
      let left = this.test();
      for (;;) {
        const power = this.is('||') ? 1 : this.is('&&') ? 2 : 0;
        if (!power || power <= level) return left;
        const kind = this.take().text === '&&' ? 'and' as const : 'or' as const;
        const right = this.condition(power);
        left = { kind, left, right, start: left.start, end: right.end };
      }
    });
  }
  private test(): TfCondition {
    const token = this.peek();
    if (this.eat('!')) {
      const operand = this.nested(() => this.test());
      return { kind: 'not', operand, start: token.start, end: operand.end };
    }
    // A bracket may hold a condition, or it may begin a value such as `(a + b) < c`.
    if (this.is('(')) {
      let depth = 0;
      let ahead = 0;
      do { if (this.is('(', ahead)) depth++; if (this.is(')', ahead)) depth--; ahead++; } while (depth && this.peek(ahead).kind !== 'eof');
      if (/^(\)|&&|\|\||\?)$/.test(this.peek(ahead).text)) {
        this.take('(');
        const inner = this.condition(0);
        const end = this.take(')').end;
        return { ...inner, start: token.start, end };
      }
    }
    const value = this.binary(0);
    if (!this.truth(value)) fail(value, T('条件要写成一个比较，例如 a < b，或者写一个存着比较结果的变量。'));
    this.branches++;
    return { kind: 'test', value, start: value.start, end: value.end };
  }
  private operator(operator: TfOperator, args: TfExpr[], at: TfSpan): TfExpr {
    for (const item of args) if (this.truth(item)) fail(item, T('比较的结果在这里只能直接返回、存进变量或者用作条件，不能再参加运算。'));
    if (tfOddSide(args) && !tfIsEquality(operator)) fail(tfOddSide(args)!, oddOnly());
    // V8 combines numbers that are written out while it parses.
    if (args.every((item) => item.kind === 'constant' && typeof item.value === 'number') && !tfIsCompare(operator)) return { ...at, kind: 'constant', value: tfOperate(operator, ...(args.map((item) => (item as { value: number }).value) as [number, number])) as number };
    if (args.every((item) => item.kind === 'constant')) fail(at, T('这个运算两边都是写死的常数，请换一个参数进来。'));
    const made: TfSite = { ...at, kind: 'operator', operator, site: this.sites.length, args };
    this.sites.push(made);
    return made;
  }
  /** A value, or `condition ? value : value`. */
  private expression(): TfExpr {
    return this.nested(() => {
      if (this.chooses()) {
        const condition = this.condition(0);
        this.take('?');
        const yes = this.expression();
        this.take(':');
        const no = this.expression();
        if (this.truth(yes) !== this.truth(no)) fail(no, T('冒号两边要么都是比较的结果，要么都不是。'));
        return { kind: 'choice', condition, yes, no, start: condition.start, end: no.end };
      }
      return this.binary(0);
    });
  }
  /** Whether a `?` follows before this value ends. */
  private chooses(): boolean {
    let depth = 0;
    for (let ahead = 0; ; ahead++) {
      const token = this.peek(ahead);
      if (token.kind === 'eof') return false;
      if (token.kind !== 'sign') { if (!depth && WORDS.has(token.text) && !Object.hasOwn(ODD, token.text)) return false; continue; }
      if (token.text === '(') depth++;
      if (token.text === ')' && !depth--) return false;
      if (depth) continue;
      if (token.text === '?') return true;
      if (/^[;{}:,=]$/.test(token.text)) return false;
    }
  }
  private binary(level: number): TfExpr {
    let left = this.unary();
    for (;;) {
      const token = this.peek();
      if (this.is('==') || this.is('!=')) fail(token, T('{#0} 会先转换类型再比较，这里不支持，请写 {#0}=。', token.text));
      const power = token.kind === 'sign' ? PRECEDENCE[token.text] : undefined;
      if (!power || power <= level) return left;
      this.take();
      const right = this.binary(power);
      left = this.operator(token.text as TfOperator, [left, right], { start: left.start, end: right.end });
    }
  }
  /** A call of a function that stands further up; its name has been read. */
  private call(token: Token): TfExpr {
    const { text: callee } = token;
    if (callee === this.own.name) fail(token, T('{#0} 不能调用自己：这里没有递归。', callee));
    const target = this.functions.find((item) => item.name === callee);
    if (!target) return fail(token, T('没有叫 {#0} 的函数。它要写在前面。', callee));
    // Whoever calls the function has to know which of the two it gets.
    const odd = this.mixed.get(callee);
    if (odd) fail(odd, T('{#0} 有时返回比较的结果，有时返回别的值；别的函数要调用它，就只能选一种。', callee));
    this.take('(');
    const args: TfExpr[] = [];
    while (!this.is(')')) {
      const param = target.params[args.length];
      if (param !== undefined && target.objects.has(param)) {
        const name = this.peek();
        const item = name.kind === 'name' ? this.names.get(name.text) : undefined;
        if (item?.how !== 'param' || item.object === false || !(this.is(',', 1) || this.is(')', 1))) fail(name, T('{#0} 用到 {#1} 的属性，这里要写一个参数的名字，而且它是对象。', callee, param));
        this.take();
        item!.object = true;
        args.push({ kind: 'name', name: name.text, start: name.start, end: name.end });
      } else if (param !== undefined && target.either.has(param) && this.names.get(this.peek().text)?.how === 'param' && (this.is(',', 1) || this.is(')', 1))) {
        const name = this.take();
        this.names.get(name.text)!.asked = true;
        args.push({ kind: 'name', name: name.text, start: name.start, end: name.end });
      } else {
        const value = this.nested(() => this.expression());
        if (this.truth(value)) fail(value, T('比较的结果在这里只能直接返回、存进变量或者用作条件，不能再参加运算。'));
        args.push(value);
      }
      if (!this.eat(',')) break;
    }
    const { end } = this.take(')');
    if (args.length !== target.params.length) fail({ start: token.start, end }, T('{#0} 有 {#1} 个参数，这里给了 {#2} 个。', callee, target.params.length, args.length));
    const made: TfSite = { kind: 'call', callee, args, site: this.sites.length, start: token.start, end };
    this.sites.push(made);
    this.own.whole += target.whole;
    return made;
  }
  /** Whether the name just taken is one side of `===` or `!==`, alone, and a value such as `null` the other. */
  private versusOdd(): boolean {
    const equals = (at: number) => { const token = this.tokens[this.cursor + at]; return token?.kind === 'sign' && tfIsEquality(token.text); };
    const odd = (at: number) => { const token = this.tokens[this.cursor + at]; return token?.kind === 'name' && Object.hasOwn(ODD, token.text); };
    const sign = (at: number) => { const token = this.tokens[this.cursor + at]; return token?.kind === 'sign' && (token.text in PRECEDENCE || /^(\+\+|--)$/.test(token.text)); };
    return (equals(0) && odd(1) && !sign(2) && !sign(-2)) || (equals(-2) && odd(-3) && !sign(-4) && !sign(0));
  }
  private unary(): TfExpr {
    const token = this.take();
    if (token.kind === 'sign' && token.text === '-') {
      const operand = this.nested(() => this.unary());
      return this.operator('neg', [operand], { start: token.start, end: operand.end });
    }
    if (token.kind === 'sign' && token.text === '(') {
      const inner = this.expression();
      const end = this.take(')').end;
      return { ...inner, start: token.start, end };
    }
    if (token.kind === 'number' || token.kind === 'string') return { kind: 'constant', value: token.value!, start: token.start, end: token.end };
    if (token.kind === 'name' && !WORDS.has(token.text) && this.is('(')) return this.call(token);
    if (token.kind === 'name' && !WORDS.has(token.text)) {
      const item = this.names.get(token.text);
      if (!item) return fail(token, T('没有叫 {#0} 的参数或变量。', token.text));
      if (this.is('.')) {
        const field = this.member(token);
        const made: TfSite = { kind: 'load', object: token.text, field, site: this.sites.length, slot: this.slot('load', token.text, field), start: token.start, end: this.previous().end };
        this.sites.push(made);
        return made;
      }
      // Whether a parameter is `null` may be asked of an object, too.
      if (item.how === 'param' && this.versusOdd()) { item.asked = true; return { kind: 'name', name: token.text, start: token.start, end: token.end }; }
      if (item.object) fail(token, T('{#0} 是一个对象，这里只能读它的属性、改它的属性，或者拿它和 null、undefined 比较。', token.text));
      if (!item.set) fail(token, T('有一条路走到这里时，{#0} 还没有值。', token.text));
      if (item.how === 'param') item.object = false;
      return { kind: 'name', name: token.text, start: token.start, end: token.end };
    }
    if (token.kind === 'name' && Object.hasOwn(ODD, token.text)) {
      const beside = [this.tokens[this.cursor - 2], this.peek()].some((item) => item?.kind === 'sign' && tfIsEquality(item.text));
      return beside ? { kind: 'constant', value: ODD[token.text], start: token.start, end: token.end } : fail(token, oddOnly());
    }
    if (token.kind === 'sign' && token.text === '!') fail(token, T('!、&& 和 || 只能用在条件里。'));
    return fail(token, T('这里要写一个值，实际读到「{#0}」。', token.text));
  }

  /* ---------------------------------------------------------------- macros */

  private builtin(): TmBuiltinSource {
    const start = this.take('builtin').start;
    const name = this.take();
    if (!Object.values(TF_BUILTIN).includes(name.text)) fail(name, T('没有这样的内置函数。可以改写的有：{#0}。', [...new Set(Object.values(TF_BUILTIN))].join(', ')));
    this.take('(');
    const params: string[] = [];
    const wanted = /^(Negate|Increment|Decrement)$/.test(name.text) ? 1 : 2;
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
  const { tokens, smi, inlining } = scan(code);
  return { ...new Parser(tokens, code).program(smi), inlining };
}
/** A builtin of this page, written in the same macros. */
export function parseBuiltin(code: string): TmBuiltinSource {
  const parser = new Parser(scan(code).tokens, code);
  return (parser as unknown as { builtin(): TmBuiltinSource }).builtin();
}
