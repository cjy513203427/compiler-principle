import { T } from '../i18n';
import { CompileError } from './model';

// Lab 94: the program a visitor writes. It is JavaScript that Node runs with --allow-natives-syntax: one small function,
// calls that give the interpreter something to observe, `%OptimizeFunctionOnNextCall(f)`, and calls that run the
// optimized code; the function can be compiled again later. The function may branch, may repeat statements, may read and
// write properties of objects, also of objects inside objects, and may call other functions and methods. An object with a
// name lives on between the calls. A `builtin` block replaces one of the builtins of the interpreter; that part is made
// for this page.

export const TF_LIMITS = { code: 2000, params: 3, operators: 14, warm: 8, later: 10, compiles: 3, helpers: 2, whole: 30, branches: 6, loops: 2, steps: 400, fields: 4, properties: 8, objects: 4, things: 12, classes: 3, methods: 3, patches: 3, text: 40, depth: 24, builtin: 60 };
export interface TfSpan { start: number; end: number }
const fail = (at: TfSpan, message: string): never => { throw new CompileError({ stage: 'turbofan', message, start: at.start, end: at.end }); };

export type TfValue = number | string | boolean | null | undefined;
/** An object written out in a call, or one with a name of its own; the order of its properties matters. `of` is its class, and `args` are what the constructor gets. */
export interface TfObject { fields: [string, TfArgument][]; name?: string; of?: string; args?: TfArgument[] }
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
  /** Reads of one property of one variable note what they see in the same place, that of the first. */
  | { kind: 'load'; object: TfExpr; field: string; site: number; slot: number; /** It is a method, and a call follows. */ method?: boolean }
  | { kind: 'choice'; condition: TfCondition; yes: TfExpr; no: TfExpr }
  /** A call of another function of the program. For a method `callee` is only its name: which function that is depends on the object. */
  | { kind: 'call'; callee: string; args: TfExpr[]; site: number; method?: TfMethod; /** `new C(…)`: the function is the constructor of the class `callee`, and the result is the object. */ fresh?: boolean }
  /** In `p.a.x += 1` the object `p.a` is found once; the read in the value takes it from there. */
  | { kind: 'held' }
);
/** The read of the method in front of the brackets of `p.a.f()`. */
export type TfMethod = TfExpr & { kind: 'load' };
export type TfCondition = TfSpan & (
  | { kind: 'test'; value: TfExpr }
  | { kind: 'not'; operand: TfCondition }
  | { kind: 'and' | 'or'; left: TfCondition; right: TfCondition }
);
/** `p.x = …`; what it notes goes to the first write of that property. */
export type TfStore = TfSpan & { kind: 'store'; object: TfExpr; field: string; value: TfExpr; site: number; slot: number; /** The property is read first: `+=`, `++`. */ again?: boolean };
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
export interface TfFunction extends TfSpan { /** For a method with the name of its class in front, and with a number behind if it has taken the place of another one. */ name: string; /** A method has `this` as its first parameter. */ params: string[]; body: TfStmt[]; /** The number of its first operator among those of all functions, and the one behind its last. */ first: number; last: number; /** Whether it returns the result of a comparison. */ truth: boolean; /** The operators there are once every call is replaced by what it does. */ whole: number; /** For a method: its class, and its name without the class. */ of?: string; method?: string; /** It is the constructor of the class `of`. */ maker?: boolean; /** It stands inside its class. There the name of the class itself is nearer than the names of others. */ inner?: boolean }
/** A class: what its constructor puts into a new object, and its methods. They stand in one object, the prototype, that all objects of the class share. */
export interface TfClass extends TfSpan { name: string; params: string[]; sets: { field: string; /** The number of a parameter, or a value written out. */ param?: number; value?: TfValue; /** Where the whole assignment stands, `this` in it, and what is on the right. */ at: TfSpan; own: TfSpan; right: TfSpan }[]; methods: TfFunction[]; /** Where the constructor stands, if there is one. */ maker?: TfSpan }
/** `C.prototype.f = function (…) { … };` between the calls. */
export interface TfPatch extends TfSpan { of: string; method: string; fn: TfFunction; before: number }
export interface TfCall extends TfSpan { args: TfArgument[]; /** How many times `%OptimizeFunctionOnNextCall` stands before the call. */ round: number }
export type TfSite = (TfExpr & { kind: 'operator' | 'load' | 'call' }) | TfStore;
/** Bits of a Smi: 32 as in Node, 31 with pointer compression as in Chrome and in the book. */
export type TfSmi = 31 | 32;
/** `fn` is the function that gets compiled, the last one; `helpers` are those in front of it that are called. */
export interface TfSource { fn: TfFunction; helpers: TfFunction[]; /** Whether calls may be replaced by what the function does. */ inlining: boolean; smi: TfSmi; warm: TfCall[]; later: TfCall[]; builtins: TmBuiltinSource[]; objects: TfNamed[]; classes: TfClass[]; patches: TfPatch[]; sites: TfSite[] }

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
  if (tfIsObject(value) && value.of) return `new ${value.of}(${value.args!.map(tfText).join(', ')})`;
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
interface Scope { names: string[]; inner: Scope[] }
interface Name { how: 'param' | 'const' | 'let'; /** Which values it may hold: results of comparisons, or everything else. */ truth?: boolean; /** Whether every way to this place has given it a value. */ set: boolean }
/** Names every object has already. */
const TAKEN = new Set(Object.getOwnPropertyNames(Object.prototype));
const WORDS = new Set(['function', 'return', 'let', 'const', 'var', 'if', 'else', 'while', 'for', 'do', 'break', 'continue', 'in', 'switch', 'case', 'default', 'builtin', 'true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'arguments', 'eval', 'this', 'new', 'typeof', 'class', 'delete', 'void', 'instanceof', 'with', 'try', 'catch', 'finally', 'throw', 'super', 'extends', 'enum', 'import', 'export', 'debugger']);
/** A comparison with one of those values. Each of them exists once in memory, so the answer needs no feedback, and the interpreter notes none down. */
export const tfIsQuiet = (site: TfSite) => site.kind === 'operator' && !!tfOddSide(site.args);
const oddOnly = (value: TfValue) => (value == null ? T('undefined 和 null 可以存起来、传给函数、返回，或者写在 === 或 !== 的一边，不能参加别的运算。') : T('true 和 false 在函数里只能写在 === 或 !== 的一边。'));
/** Values with a name of their own. */
const ODD: Record<string, TfValue> = { undefined, null: null, true: true, false: false };
class Parser {
  private cursor = 0;
  private depth = 0;
  /** All functions and methods, in the order in which they are written. */
  private functions: TfFunction[] = [];
  private classes: TfClass[] = [];
  private patches: TfPatch[] = [];
  /** The class being read; its methods may already make objects of it. */
  private building?: TfClass;
  /** The classes of the objects that functions make. */
  private made = new Set<string>();
  /** The functions with a name of their own; the last one gets compiled. */
  private get plain() { return this.functions.filter((item) => item.of === undefined); }
  /** The objects with a name so far. */
  private objects: TfNamed[] = [];
  /** Properties that are read, written or part of an object, with one place each: none of them may be the name of a method. */
  private fields = new Map<string, TfSpan>();
  /** The function being read: its name, the number of its first operator, and what its returns give so far. */
  /** The variables of the function by the blocks they are declared in. */
  private scope: Scope = { names: [], inner: [] };
  private own = { name: '', method: false, first: 0, truth: undefined as boolean | undefined };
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
  private get fn(): TfFunction | undefined { return this.plain.at(-1); }
  program(smi: TfSmi): Omit<TfSource, 'inlining'> {
    const warm: TfCall[] = [];
    const later: TfCall[] = [];
    const builtins: TmBuiltinSource[] = [];
    const optimized: Token[] = [];
    const { objects } = this;
    while (this.peek().kind !== 'eof') {
      const token = this.peek();
      if (this.eat(';')) continue;
      if (this.is('function')) {
        if (warm.length) fail(token, T('函数都要写在第一次调用以前。'));
        if (this.plain.length > TF_LIMITS.helpers) fail(token, T('除了最后那个函数，最多再写 {#0} 个给它调用。', TF_LIMITS.helpers));
        this.function();
      } else if (this.is('class')) {
        if (warm.length) fail(token, T('类都要写在第一次调用以前。'));
        if (this.classes.length === TF_LIMITS.classes) fail(token, T('最多写 {#0} 个类。', TF_LIMITS.classes));
        this.class();
      } else if (this.classes.some((item) => this.is(item.name)) && this.is('.', 1)) {
        this.patch(warm.length + later.length);
      } else if (this.is('const')) {
        const { start } = this.take();
        const name = this.name(T('一个变量名'));
        this.unused(name);
        this.take('=');
        if (!this.is('{') && !this.is('new')) fail(this.peek(), T('函数外面的 const 只能存一个对象，例如 {#0}。', 'const o = { x: 1 };'));
        const object = { ...this.thing(), name: name.text };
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
        const made = this.classes.find((item) => item.name === name.text);
        if (made) {
          if (native.text === '%OptimizeFunctionOnNextCall') fail(name, T('这里只编译最后写的函数 {#0}；它调用的函数会放进它的代码里。', this.fn?.name ?? '…'));
          if (this.eat(')')) { this.eat(';'); continue; }
          this.take('.'); this.take('prototype'); this.take('.');
          const method = this.name(T('一个方法名'));
          if (!made.methods.some((item) => item.method === method.text)) fail(method, T('类 {#0} 没有方法 {#1}。', made.name, method.text));
          this.take(')');
          this.eat(';');
          continue;
        }
        if (!this.plain.some((item) => item.name === name.text)) fail(name, T('要先写好函数 {#0}，再在这里用它。', name.text));
        this.take(')');
        if (native.text === '%OptimizeFunctionOnNextCall') {
          if (name.text !== this.fn!.name) fail(name, T('这里只编译最后写的函数 {#0}；它调用的函数会放进它的代码里。', this.fn!.name));
          if (optimized.length === TF_LIMITS.compiles) fail(native, T('%OptimizeFunctionOnNextCall 最多写 {#0} 次。', TF_LIMITS.compiles));
          if (!warm.length) fail(native, T('编译之前至少要调用一次 {#0}，解释器才有东西可以记录。', name.text));
          optimized.push(native);
        }
      } else {
        const name = this.name(T('function、builtin 或对函数的调用'));
        if (!this.plain.some((item) => item.name === name.text)) fail(name, T('没有叫 {#0} 的函数。', name.text));
        if (name.text !== this.fn!.name) fail(name, T('函数外面只能调用最后写的函数 {#0}。', this.fn!.name));
        const args = this.args();
        if (args.length !== this.fn!.params.length) fail({ start: name.start, end: this.previous().end }, T('{#0} 有 {#1} 个参数，这里给了 {#2} 个。', name.text, this.fn!.params.length, args.length));
        const list = optimized.length ? later : warm;
        list.push({ start: name.start, end: this.previous().end, args, round: optimized.length });
        if (warm.length > TF_LIMITS.warm) fail(name, T('编译之前最多调用 {#0} 次。', TF_LIMITS.warm));
        if (later.length > TF_LIMITS.later) fail(name, T('编译之后最多调用 {#0} 次。', TF_LIMITS.later));
        this.separate();
      }
    }
    const end = { start: Math.max(0, this.code.length - 1), end: this.code.length };
    if (!this.fn) return fail(end, T('先写一个函数，例如 function add(a, b) { return a + b; }。'));
    if (this.fn.first === this.fn.last) fail(this.fn, T('函数里要有至少一个运算，编译器才有事可做。'));
    if (!warm.length) fail(end, T('编译之前至少要调用一次 {#0}，解释器才有东西可以记录。', this.fn.name));
    if (!optimized.length) fail(end, T('还要写一行 %OptimizeFunctionOnNextCall({#0});，编译器从这里开始工作。', this.fn.name));
    if (!later.some((call) => call.round === optimized.length)) fail(optimized.at(-1)!, T('编译之后至少再调用一次 {#0}，才能运行编译出来的代码。', this.fn.name));
    const idle = this.plain.slice(0, -1).find(({ name }) => !this.sites.some((site) => site.kind === 'call' && !site.method && site.callee === name));
    if (idle) fail(idle, T('没有人调用函数 {#0}。要编译的函数请写在最后。', idle.name));
    this.makers();
    this.measure();
    this.compare([...warm, ...later]);
    const { fn } = this;
    return { fn, helpers: this.functions.filter((item) => item !== fn), smi, warm, later, builtins, objects, classes: this.classes, patches: this.patches, sites: this.sites };
  }
  /** Whoever is called by this call: for a method, whatever has its name. */
  private targets({ method, callee }: TfExpr & { kind: 'call' }) { return this.functions.filter((item) => (method ? item.method === callee : item.name === callee)); }
  /** Where functions make objects, the constructor is code like any other: every assignment in it is a write that notes what it sees. */
  private makers() {
    for (const { name, params, sets, maker, start, end } of this.classes) {
      if (!this.made.has(name)) continue;
      const first = this.sites.length;
      const body = sets.map(({ field, param, value, at, own, right }): TfStmt => {
        if (param === undefined && typeof value === 'number' && !Number.isFinite(value)) fail(right, T('函数里会新建这个类的对象，它的构造函数里就不能写 NaN 和 Infinity：JavaScript 把它们当全局变量，要先去找。'));
        const made: TfStore = { kind: 'store', object: { kind: 'name', name: 'this', ...own }, field, value: param === undefined ? { kind: 'constant', value, ...right } : { kind: 'name', name: params[param], ...right }, site: this.sites.length, slot: this.sites.length, ...at };
        this.sites.push(made);
        return made;
      });
      const span = maker ?? { start, end };
      body.push({ kind: 'return', value: { kind: 'constant', value: undefined, start: span.end - 1, end: span.end }, start: span.end - 1, end: span.end });
      this.functions.push({ name, params: ['this', ...params], body, ...span, first, last: this.sites.length, truth: false, whole: 0, of: name, maker: true });
    }
  }
  /** How large each function gets if every call is replaced by what it does. None may lead back to itself. */
  private measure() {
    const [sizes, open] = [new Map<TfFunction, number>(), new Set<TfFunction>()];
    const visit = (fn: TfFunction): number => {
      if (sizes.has(fn)) return sizes.get(fn)!;
      open.add(fn);
      const calls = this.sites.slice(fn.first, fn.last).flatMap((site) => (site.kind === 'call' ? [site] : []));
      for (const site of calls) for (const target of this.targets(site)) if (open.has(target)) fail(site, T('{#0} 会绕回来调用自己：这里没有递归。', fn.name));
      const whole = fn.last - fn.first + calls.flatMap((site) => this.targets(site)).reduce((sum, target) => sum + visit(target), 0);
      open.delete(fn);
      sizes.set(fn, whole);
      if (whole > TF_LIMITS.whole) fail({ start: fn.start, end: fn.end }, T('把调用都换成函数里的运算，{#0} 就有 {#1} 个运算；最多 {#2} 个。', fn.name, whole, TF_LIMITS.whole));
      return whole;
    };
    for (const fn of this.functions) fn.whole = visit(fn);
  }
  /** What can be said about the objects only when the whole program is known. */
  private compare(calls: TfCall[]) {
    const methods = new Set(this.functions.flatMap((item) => item.method ?? []));
    for (const [field, at] of this.fields) if (methods.has(field)) fail(at, T('{#0} 是方法的名字，不能再当属性用；方法只能直接调用，例如 {#1}。', field, `p.${field}()`));
    const makers = this.functions.filter((item) => item.maker);
    const written = this.sites.flatMap((site) => (site.kind === 'store' && !makers.some(({ first, last }) => site.site >= first && site.site < last) ? [site.field] : []));
    for (const { name, sets, start, end } of this.classes) if (this.made.has(name) && new Set([...sets.map(({ field }) => field), ...written]).size > TF_LIMITS.properties) fail({ start, end }, T('函数再添上它写的属性，这个对象可能超过 {#0} 个属性。', TF_LIMITS.properties));
    const check = (value: TfArgument, at: TfSpan, seen = new Set<TfObject>()): number => {
      if (!tfIsObject(value) || seen.has(value)) return 0;
      seen.add(value);
      if (new Set([...value.fields.map(([field]) => field), ...written]).size > TF_LIMITS.properties) fail(at, T('函数再添上它写的属性，这个对象可能超过 {#0} 个属性。', TF_LIMITS.properties));
      const count = value.fields.reduce((sum, [, item]) => sum + check(item, at, seen), 1);
      if (count > TF_LIMITS.things) fail(at, T('这里连着的对象超过 {#0} 个。', TF_LIMITS.things));
      return count;
    };
    for (const { object, start, end } of this.objects) check(object, { start, end });
    for (const { args, start, end } of calls) for (const item of args) check(item, { start, end });
  }
  private unused(name: Token) { if ([...this.objects, ...this.functions, ...this.classes].some((item) => item.name === name.text)) fail(name, T('名字 {#0} 用了两次。', name.text)); }
  /** Statements outside the function end with a semicolon or with the line. */
  private separate(end?: string) {
    if (!this.eat(';') && this.peek().kind !== 'eof' && !(end && this.is(end)) && !/\n/.test(this.code.slice(this.previous().end, this.peek().start))) fail(this.peek(), T('语句之间要有分号或者换行。'));
  }
  private args(): TfArgument[] {
    this.take('(');
    const values: TfArgument[] = [];
    while (!this.is(')')) {
      values.push(this.argument());
      if (!this.eat(',')) break;
    }
    this.take(')');
    return values;
  }
  /** What a call gets, or a constructor. */
  private argument(): TfArgument {
    const token = this.peek();
    const named = this.objects.find((item) => token.kind === 'name' && item.name === token.text);
    if (named) { this.take(); return named.object; }
    return this.is('{') || this.is('new') ? this.nested(() => this.thing()) : this.value();
  }
  /** An object that is made here: written out, or by a class. */
  private thing(): TfObject {
    if (!this.is('new')) return this.object();
    const { start } = this.take();
    const name = this.name(T('一个类名'));
    const made = this.classes.find((item) => item.name === name.text);
    if (!made) return fail(name, T('没有叫 {#0} 的类。', name.text));
    const args = this.args();
    if (args.length !== made.params.length) fail({ start, end: this.previous().end }, T('{#0} 的构造函数有 {#1} 个参数，这里给了 {#2} 个。', made.name, made.params.length, args.length));
    return { of: made.name, args, fields: made.sets.map(({ field, param, value }) => [field, param === undefined ? value : args[param]]) };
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
      if (this.is('new') || this.objects.some((item) => this.is(item.name))) fail(token, T('写在花括号里的对象，属性只能是数字、字符串、true、false、null 或另一对花括号：别的值要先算出来，V8 会先放一个 0 占位，隐藏类也跟着不同。要放已经有的对象，请用类：构造函数的参数可以是对象。'));
      const value = this.is('{') ? this.nested(() => this.object()) : this.value();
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
    if (!this.is('(') && !this.fields.has(token.text)) this.fields.set(token.text, token);
    return token.text;
  }
  private function() {
    const start = this.take('function').start;
    const token = this.name(T('一个函数名'));
    this.unused(token);
    this.functions.push(this.define(start, token.text));
  }
  /** Parameters and statements of a function; `method` is set for one that belongs to a class. */
  private define(start: number, name: string, method?: { of: string; method: string; inner?: true }): TfFunction {
    this.own = { name, method: !!method, first: this.sites.length, truth: undefined };
    this.names = new Map(method ? [['this', { how: 'const', truth: false, set: true }]] : []);
    this.used = new Set([name, ...this.functions.map((item) => item.name)]);
    [this.live, this.count, this.branches, this.scope] = [true, 0, 0, { names: [], inner: [] }];
    this.take('(');
    const params: string[] = method ? ['this'] : [];
    while (!this.is(')')) {
      const token = this.name(T('参数名'));
      this.declare(token, { how: 'param', truth: false, set: true });
      params.push(token.text);
      if (params.length > TF_LIMITS.params + (method ? 1 : 0)) fail(token, T('最多 {#0} 个参数。', TF_LIMITS.params));
      if (!this.eat(',')) break;
    }
    this.take(')');
    const body = this.statements();
    const end = this.previous().end;
    // Whoever comes to the end returns undefined.
    if (this.live) body.push(this.returning({ kind: 'constant', value: undefined, start: end - 1, end }, end - 1));
    const { first } = this.own;
    this.share(params);
    if (this.sites.length - first > TF_LIMITS.operators) fail({ start, end }, T('一个函数最多 {#0} 个运算，读属性、写属性和调用也算。', TF_LIMITS.operators));
    if (this.branches > TF_LIMITS.branches) fail({ start, end }, T('一个函数最多 {#0} 个条件。', TF_LIMITS.branches));
    return { name, params, body, start, end, first, last: this.sites.length, truth: !!this.own.truth, whole: 0, ...method };
  }
  /** A method that is already there under this name, in any class. Whoever calls it has to know whether it answers with true or false. */
  private likewise(token: Token, made: TfFunction) {
    const other = this.functions.find((item) => item.method === made.method);
    if (other && (other.truth !== made.truth || this.mixed.has(made.name))) fail(token, T('{#0} 和 {#1} 同名，要么都返回比较的结果，要么都不是。', made.name, other.name));
  }
  private class() {
    const { start } = this.take('class');
    const token = this.name(T('一个类名'));
    this.unused(token);
    if (this.is('extends')) fail(this.peek(), T('这里不支持 extends：每个类的原型只有一层。'));
    const made: TfClass = { name: token.text, params: [], sets: [], methods: [], start, end: start };
    this.building = made;
    this.take('{');
    while (!this.is('}')) {
      if (this.eat(';')) continue;
      const name = this.name(T('一个方法名'));
      if (/^(static|get|set|async)$/.test(name.text) && !this.is('(')) fail(name, T('类里只能写构造函数和普通的方法。'));
      if (!this.is('(')) fail(this.peek(), T('类里只能写构造函数和普通的方法。'));
      if (name.text === 'constructor') { if (made.params.length || made.sets.length || made.methods.length) fail(name, T('构造函数只能有一个，写在方法前面。')); this.construct(made, name.start); continue; }
      if (TAKEN.has(name.text)) fail(name, T('每个对象本来就有 {#0}，请换一个名字。', name.text));
      if (made.methods.some((item) => item.method === name.text)) fail(name, T('名字 {#0} 用了两次。', name.text));
      if (made.methods.length === TF_LIMITS.methods) fail(name, T('一个类最多 {#0} 个方法。', TF_LIMITS.methods));
      const method = this.define(name.start, `${made.name}.${name.text}`, { of: made.name, method: name.text, inner: true });
      this.likewise(name, method);
      made.methods.push(method);
      this.functions.push(method);
    }
    made.end = this.take('}').end;
    this.classes.push(made);
    this.building = undefined;
  }
  /** The constructor only puts its parameters, or values written out, into the new object. */
  private construct(made: TfClass, start: number) {
    this.take('(');
    while (!this.is(')')) {
      const token = this.name(T('参数名'));
      if (made.params.includes(token.text)) fail(token, T('名字 {#0} 用了两次。', token.text));
      made.params.push(token.text);
      if (!this.eat(',')) break;
    }
    this.take(')');
    this.take('{');
    while (!this.is('}')) {
      if (this.eat(';')) continue;
      const token = this.peek();
      if (!this.is('this')) fail(token, T('构造函数里只能写 {#0} 这样的赋值，右边是参数或者写死的值。', 'this.x = x;'));
      const { start: from, end: to } = this.take();
      this.take('.');
      const field = this.field();
      if (made.sets.some((item) => item.field === field)) fail(this.previous(), T('名字 {#0} 用了两次。', field));
      this.take('=');
      const { kind, text, start: behind } = this.peek();
      const param = kind === 'name' ? made.params.indexOf(text) : -1;
      const value = param >= 0 ? void this.take() : this.value();
      const { end } = this.previous();
      made.sets.push({ field, ...(param >= 0 ? { param } : { value }), at: { start: from, end }, own: { start: from, end: to }, right: { start: behind, end } });
      if (made.sets.length > TF_LIMITS.fields) fail(token, T('一个对象最多 {#0} 个属性。', TF_LIMITS.fields));
      this.separate('}');
    }
    made.maker = { start, end: this.take('}').end };
  }
  /** `C.prototype.f = function (…) { … };` */
  private patch(before: number) {
    const token = this.take();
    const made = this.classes.find((item) => item.name === token.text)!;
    this.take('.');
    if (!this.is('prototype')) fail(this.peek(), T('这里只能换掉原型上的方法：{#0}。', `${made.name}.prototype.f = function () { … };`));
    this.take();
    this.take('.');
    const name = this.name(T('一个方法名'));
    const { length } = this.functions.filter((item) => item.of === made.name && item.method === name.text);
    if (!length) fail(name, T('类 {#0} 没有方法 {#1}；这里只能换掉已经有的方法。', made.name, name.text));
    if (this.patches.length === TF_LIMITS.patches) fail(token, T('最多换 {#0} 次方法。', TF_LIMITS.patches));
    this.take('=');
    const { start } = this.take('function');
    if (!this.is('(')) fail(this.peek(), T('这个函数不用写名字。'));
    const fn = this.define(start, `${made.name}.${name.text}#${length + 1}`, { of: made.name, method: name.text });
    this.likewise(name, fn);
    this.functions.push(fn);
    this.patches.push({ of: made.name, method: name.text, fn, before, start: token.start, end: this.previous().end });
    this.separate();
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
      const value: TfExpr = this.is(';') || this.is('}') ? { kind: 'constant', value: undefined, start: token.start, end: token.end } : this.expression();
      this.eat(';');
      return [this.returning(value, token.start)];
    }
    if (this.is('this') || this.is('new') || (token.kind === 'name' && !WORDS.has(token.text)) || this.is('++') || this.is('--')) { const item = this.assignment(true); this.eat(';'); return [item]; }
    return fail(token, T('函数里只能写 let、const、赋值、if、while、for、break、continue 和 return，实际读到「{#0}」。', token.text));
  }
  /** Which names have a value on the way to this place; nothing if no way leads here. */
  private returning(value: TfExpr, start: number): TfStmt {
    this.live = false;
    const truth = this.truth(value);
    if (this.own.truth !== undefined && this.own.truth !== truth) this.mixed.set(this.own.name, value);
    this.own.truth ??= truth;
    return { kind: 'return', value, start, end: value.end };
  }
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
      this.scope.names.push(name.text);
      if (how === 'let' && !this.is('=')) { this.declare(name, { how, set: false }); continue; }
      this.take('=');
      const value = this.expression();
      this.declare(name, { how, set: true, truth: this.truth(value) });
      list.push({ kind: 'assign', name: name.text, value, start: list.length ? name.start : token.start, end: value.end });
    } while (this.eat(','));
    return list;
  }
  /** `x = …`, `x += …`, `x++` or `++x`; the same with a property such as `p.x`. With `calls` also a call whose result nobody wants. */
  private assignment(calls = false): TfStmt {
    const token = this.peek();
    const first = this.eat('++') ? '++' : this.eat('--') ? '--' : undefined;
    const start = this.peek();
    const target = this.chain(true);
    if (calls && !first && target.kind === 'call') return { kind: 'run', value: target, start: target.start, end: target.end };
    if (target.kind === 'property') return this.property(token, target, first);
    if (target.kind !== 'name' || target.name === 'this') return fail(start, T('等号左边只能是一个变量，或者一个对象的属性。'));
    const { name } = target;
    const item = this.names.get(name)!;
    if (item.how === 'const') fail(target, T('{#0} 是用 const 声明的，不能再赋值。', name));
    const sign = first ? undefined : this.take();
    const own: TfExpr = { kind: 'name', name, start: target.start, end: target.end };
    let value: TfExpr;
    const word = first ?? sign!.text;
    if (sign?.kind !== 'sign' && !first) return fail(sign!, T('期望「{#0}」，实际读到「{#1}」。', '=', sign!.text));
    if (word === '=') value = this.expression();
    else {
      if (!item.set) fail(target, T('有一条路走到这里时，{#0} 还没有值。', name));
      if (word === '++' || word === '--') value = this.operator(word === '++' ? 'inc' : 'dec', [own], { start: token.start, end: this.previous().end });
      else if (word.length > 1 && word.endsWith('=') && word.slice(0, -1) in PRECEDENCE && !tfIsCompare(word)) { const right = this.expression(); value = this.operator(word.slice(0, -1) as TfOperator, [own, right], { start: target.start, end: right.end }); }
      else return fail(sign!, T('期望「{#0}」，实际读到「{#1}」。', '=', word));
    }
    const truth = this.truth(value);
    if (item.truth !== undefined && item.truth !== truth) fail(value, T('{#0} 不能有时存比较的结果，有时存别的值。', name));
    Object.assign(item, { set: true, truth });
    return { kind: 'assign', name, value, ...(word !== '=' && { again: true }), start: token.start, end: value.end };
  }
  /** Reads of a property of one variable note what they see where the first of them does, and so do writes. V8 tells the
   * variables apart by their numbers alone, and it counts parameters and other variables each from 0: the second
   * parameter shares its places with the second variable. */
  private share(params: string[]) {
    const numbers = new Map(params.filter((name) => name !== 'this').map((name, index) => [name, index]));
    let next = 0;
    // Of the blocks inside, the last one comes first.
    const count = ({ names, inner }: Scope) => { for (const name of names) numbers.set(name, next++); inner.reverse().forEach(count); };
    count(this.scope);
    const places = new Map<string, number>();
    for (const site of this.sites.slice(this.own.first)) {
      if ((site.kind !== 'load' && site.kind !== 'store') || site.object.kind !== 'name' || site.object.name === 'this') continue;
      const key = `${site.kind} ${numbers.get(site.object.name)} ${site.field}`;
      if (!places.has(key)) places.set(key, site.site);
      site.slot = places.get(key)!;
    }
  }
  private load(object: TfExpr, field: string, at: TfSpan, method = false): TfMethod {
    if (this.truth(object)) fail(object, T('{#0} 是比较的结果，没有属性可用。', this.code.slice(object.start, object.end)));
    const made: TfMethod = { kind: 'load', object, field, site: this.sites.length, slot: this.sites.length, start: at.start, end: at.end, ...(method && { method }) };
    this.sites.push(made as TfSite);
    return made;
  }
  /** A name, a call or something in brackets, and everything with a dot behind it: `p.a.f(1).x`. With `target`, the last
   * property is what an assignment is about, if one follows: it is not read. */
  private chain(target = false): TfExpr | (TfSpan & { kind: 'property'; object: TfExpr; field: string }) {
    const token = this.take();
    const { start } = token;
    let expr: TfExpr;
    if (token.kind === 'name' && token.text === 'new') expr = this.fresh(token);
    else if (token.kind === 'sign' && token.text === '(') {
      const inner = this.expression();
      expr = { ...inner, start, end: this.take(')').end };
    } else if (token.kind === 'name' && token.text === 'this') {
      if (!this.own.method) fail(token, T('this 只能写在方法里。'));
      if (!this.is('.') && this.is('=')) fail(token, T('{#0} 是用 const 声明的，不能再赋值。', 'this'));
      expr = { kind: 'name', name: 'this', start, end: token.end };
    } else if (token.kind !== 'name' || WORDS.has(token.text)) return fail(token, T('这里要写一个值，实际读到「{#0}」。', token.text));
    else if (this.is('(')) expr = this.call(token);
    else {
      const item = this.names.get(token.text);
      if (!item) return fail(token, T('没有叫 {#0} 的参数或变量。', token.text));
      // A variable that gets its first value here has none yet.
      if (!item.set && !(target && !this.is('.'))) fail(token, T('有一条路走到这里时，{#0} 还没有值。', token.text));
      expr = { kind: 'name', name: token.text, start, end: token.end };
    }
    while (this.eat('.')) {
      const field = this.field();
      const at = { start, end: this.previous().end };
      if (this.is('(')) { expr = this.invoke(this.load(expr, field, at, true)); continue; }
      if (target && (this.peek().kind === 'sign' && /^(=|\+\+|--|(\+|-|\*|\/|%|\||&|\^|<<|>>|>>>)=)$/.test(this.peek().text) || !this.is('.'))) return { kind: 'property', object: expr, field, ...at };
      expr = this.load(expr, field, at);
    }
    return expr;
  }
  private property(token: Token, { object, field, start, end }: TfSpan & { object: TfExpr; field: string }, first?: string): TfStmt {
    if (this.truth(object)) fail(object, T('{#0} 是比较的结果，没有属性可用。', this.code.slice(object.start, object.end)));
    const sign = first ? undefined : this.take();
    const word = first ?? sign!.text;
    // What stands in front of the dot is found once, for the read and for the write.
    const own = (): TfExpr => this.load(object.kind === 'name' ? object : { kind: 'held', start: object.start, end: object.end }, field, { start, end });
    let value: TfExpr;
    if (word === '=') value = this.expression();
    else if (word === '++' || word === '--') value = this.operator(word === '++' ? 'inc' : 'dec', [own()], { start: token.start, end: this.previous().end });
    else if (sign?.kind === 'sign' && word.endsWith('=') && word.slice(0, -1) in PRECEDENCE && !tfIsCompare(word)) { const left = own(); const right = this.expression(); value = this.operator(word.slice(0, -1) as TfOperator, [left, right], { start, end: right.end }); }
    else return fail(sign!, T('期望「{#0}」，实际读到「{#1}」。', '=', word));
    const made: TfStore = { kind: 'store', object, field, value, site: this.sites.length, slot: this.sites.length, start: token.start, end: this.previous().end, ...(word !== '=' && { again: true }) };
    this.sites.push(made);
    return made;
  }
  /** Whatever is declared meanwhile belongs to a block of its own. */
  private inside<Result>(run: () => Result): Result {
    const outer = this.scope;
    outer.inner.push(this.scope = { names: [], inner: [] });
    const made = run();
    this.scope = outer;
    return made;
  }
  private loop(): TfStmt[] { return this.inside(() => this.repeat()); }
  private repeat(): TfStmt[] {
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
    if (this.is('{')) return this.inside(() => this.statements());
    if (this.is('let') || this.is('const')) fail(this.peek(), T('这里声明的变量没有地方用，请加上花括号。'));
    return this.nested(() => this.step());
  }
  private truth(expr: TfExpr): boolean {
    return expr.kind === 'operator' ? tfIsCompare(expr.operator) : expr.kind === 'call' ? !expr.fresh && this.targets(expr)[0].truth : expr.kind === 'choice' ? this.truth(expr.yes) : expr.kind === 'name' && !!this.names.get(expr.name)?.truth;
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
    if (tfOddSide(args) && !tfIsEquality(operator)) fail(tfOddSide(args)!, oddOnly(tfOddSide(args)!.value));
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
      if (token.kind !== 'sign') { if (!depth && WORDS.has(token.text) && !Object.hasOwn(ODD, token.text) && !/^(this|new)$/.test(token.text)) return false; continue; }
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
    const target = this.plain.find((item) => item.name === callee);
    if (!target) return fail(token, T('没有叫 {#0} 的函数。它要写在前面。', callee));
    return this.ring(token, { callee, targets: [target] });
  }
  /** `new C(…)`; the first word has been read. */
  private fresh(token: Token): TfExpr {
    const name = this.name(T('一个类名'));
    const made = [...this.classes, ...(this.building ? [this.building] : [])].find((item) => item.name === name.text);
    if (!made) return fail(name, T('没有叫 {#0} 的类。它要写在前面。', name.text));
    this.made.add(made.name);
    return this.ring({ start: token.start, end: name.end }, { callee: made.name, targets: [{ name: made.name, params: made.params }], fresh: true });
  }
  /** A call of a method; the object and the name have been read. */
  private invoke(method: TfMethod): TfExpr {
    const { field: callee } = method;
    const targets = this.functions.filter((item) => item.method === callee);
    if (!targets.length) return fail(this.previous(), T('没有叫 {#0} 的方法。它要写在前面的类里。', callee));
    return this.ring(method, { callee, targets, method });
  }
  private ring(at: TfSpan, { callee, targets, method, fresh }: { callee: string; targets: Pick<TfFunction, 'name' | 'params'>[]; method?: TfMethod; fresh?: boolean }): TfExpr {
    // Whoever calls the function has to know which of the two it gets.
    const odd = targets.map((item) => this.mixed.get(item.name)).find(Boolean);
    if (odd) fail(odd, T('{#0} 有时返回比较的结果，有时返回别的值；别的函数要调用它，就只能选一种。', callee));
    this.take('(');
    const args: TfExpr[] = [];
    while (!this.is(')')) {
      const value = this.nested(() => this.expression());
      if (this.truth(value)) fail(value, T('比较的结果在这里只能直接返回、存进变量或者用作条件，不能再参加运算。'));
      args.push(value);
      if (!this.eat(',')) break;
    }
    const { end } = this.take(')');
    for (const { params, name } of targets) { const wanted = params.length - (method ? 1 : 0); if (args.length !== wanted) fail({ start: at.start, end }, fresh ? T('{#0} 的构造函数有 {#1} 个参数，这里给了 {#2} 个。', name, wanted, args.length) : T('{#0} 有 {#1} 个参数，这里给了 {#2} 个。', name, wanted, args.length)); }
    const made: TfSite = { kind: 'call', callee, args, site: this.sites.length, start: at.start, end, ...(method && { method }), ...(fresh && { fresh }) };
    this.sites.push(made);
    return made;
  }
  private unary(): TfExpr {
    const token = this.take();
    if (token.kind === 'sign' && token.text === '-') {
      const operand = this.nested(() => this.unary());
      return this.operator('neg', [operand], { start: token.start, end: operand.end });
    }
    if (token.kind === 'number' || token.kind === 'string') return { kind: 'constant', value: token.value!, start: token.start, end: token.end };
    if ((token.kind === 'sign' && token.text === '(') || (token.kind === 'name' && (token.text === 'this' || token.text === 'new' || !WORDS.has(token.text)))) { this.cursor--; return this.chain() as TfExpr; }
    if (token.kind === 'name' && Object.hasOwn(ODD, token.text)) {
      const beside = [this.tokens[this.cursor - 2], this.peek()].some((item) => item?.kind === 'sign' && tfIsEquality(item.text));
      return beside || ODD[token.text] == null ? { kind: 'constant', value: ODD[token.text], start: token.start, end: token.end } : fail(token, oddOnly(ODD[token.text]));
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
