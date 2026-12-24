import { T } from '../i18n';
import { CompileError, type Stage } from './model';

// The small Julia of labs 66 and 67: abstract types and structs, functions with several methods, whole numbers of 64
// bits, floating-point numbers, strings, if, while and return. Newlines end a statement, as in Julia itself. Everything
// the page does not know is refused with a message rather than read differently from Julia.

export const JL_LIMITS = { source: 2000, types: 12, methods: 20, params: 4, fields: 4, variables: 24, calls: 60, prints: 100, steps: 20_000 };
export interface JlSpan { start: number; end: number }
/** The lab whose program is being read; parsing is one synchronous step. */
let reading: Stage = 'dispatch';
const fail = (at: JlSpan, message: string): never => { throw new CompileError({ stage: reading, message, start: at.start, end: at.end }); };

/* ------------------------------------------------------------------- types */

export interface JlType {
  name: string;
  parent?: JlType;
  abstract: boolean;
  builtin: boolean;
  fields: { name: string; type: JlType }[];
  at?: JlSpan;
}
const builtin = (name: string, parent?: JlType, abstract = false): JlType => ({ name, parent, abstract, builtin: true, fields: [] });
export const ANY = builtin('Any', undefined, true);
const NUMBER = builtin('Number', ANY, true);
const REAL = builtin('Real', NUMBER, true);
const ABSTRACT_FLOAT = builtin('AbstractFloat', REAL, true);
const INTEGER = builtin('Integer', REAL, true);
const SIGNED = builtin('Signed', INTEGER, true);
const ABSTRACT_STRING = builtin('AbstractString', ANY, true);
export const FLOAT = builtin('Float64', ABSTRACT_FLOAT);
export const INT = builtin('Int64', SIGNED);
export const BOOL = builtin('Bool', INTEGER);
export const STRING = builtin('String', ABSTRACT_STRING);
export const NOTHING = builtin('Nothing', ANY);
const DATATYPE = builtin('DataType', ANY);
export const JL_BUILTIN: JlType[] = [ANY, NUMBER, REAL, ABSTRACT_FLOAT, FLOAT, INTEGER, SIGNED, INT, BOOL, ABSTRACT_STRING, STRING, NOTHING];
const known = new Map([...JL_BUILTIN.map((type): [string, JlType] => [type.name, type]), ['Int', INT]]);

/** The type and everything above it, up to Any. */
export function jlLine(type: JlType): JlType[] {
  const line = [type];
  while (line[line.length - 1].parent) line.push(line[line.length - 1].parent!);
  return line;
}
export const jlIsA = (type: JlType, above: JlType) => jlLine(type).includes(above);
/** The nearest type both belong to. */
export const jlJoin = (a: JlType, b: JlType) => jlLine(a).find((type) => jlIsA(b, type))!;

/* -------------------------------------------------------------------- tree */

export type JlArith = '+' | '-' | '*' | '/' | '%';
export type JlOperator = JlArith | '==' | '!=' | '<' | '<=' | '>' | '>=' | '!';
export const JL_EXTENDABLE = ['+', '-', '*', '/'];
export type JlLibrary = 'println' | 'string' | 'typeof' | 'div' | 'abs' | 'sqrt' | 'Float64';
const LIBRARY: Record<JlLibrary, number | undefined> = { println: undefined, string: undefined, typeof: 1, div: 2, abs: 1, sqrt: 1, Float64: 1 };

export interface JlVariable extends JlSpan { name: string; param: boolean; index: number; type?: JlType }
export type JlExpr = JlSpan & (
  | { kind: 'literal'; value: JlValue }
  | { kind: 'name'; variable: JlVariable }
  /** An operator is a function whose name is the operator. */
  | { kind: 'operator'; operator: JlOperator; args: JlExpr[] }
  | { kind: 'both' | 'either'; left: JlExpr; right: JlExpr }
  | { kind: 'choose'; condition: JlExpr; then: JlExpr; otherwise: JlExpr }
  | { kind: 'field'; object: JlExpr; field: string }
  | { kind: 'isa'; value: JlExpr; type: JlType }
  | { kind: 'library'; name: JlLibrary; args: JlExpr[] }
  | { kind: 'make'; type: JlType; args: JlExpr[] }
  | { kind: 'call'; name: string; args: JlExpr[]; id: number }
);
export type JlStmt = JlSpan & (
  | { kind: 'assign'; variable: JlVariable; value: JlExpr }
  | { kind: 'if'; condition: JlExpr; then: JlStmt[]; otherwise?: JlStmt[] }
  | { kind: 'while'; condition: JlExpr; body: JlStmt[]; locals: JlVariable[] }
  | { kind: 'return'; value?: JlExpr }
  | { kind: 'run'; value: JlExpr }
);
export interface JlMethod extends JlSpan {
  /** The number shown on the page, in the order of the program. */
  id: number;
  name: string;
  params: JlVariable[];
  /** The declared types of the parameters; Any where none is written. */
  types: JlType[];
  variables: JlVariable[];
  body: JlStmt[];
  /** From the name to the closing parenthesis. */
  head: JlSpan;
}
export type JlTop = { kind: 'type'; type: JlType } | { kind: 'method'; method: JlMethod } | { kind: 'stmt'; stmt: JlStmt };
export interface JlProgram {
  source: string;
  types: JlType[];
  methods: JlMethod[];
  tops: JlTop[];
  /** The variables outside all functions. */
  variables: JlVariable[];
  calls: number;
}

/* ----------------------------------------------------------------- scanner */

type Kind = 'name' | 'integer' | 'float' | 'string' | 'symbol' | 'newline' | 'eof';
interface Token extends JlSpan { kind: Kind; text: string; spaced: boolean }
const SYMBOLS = ['===', '!==', '...', '&&', '||', '::', '<:', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '->', '=>', '+', '-', '*', '/', '%', '<', '>', '=', '(', ')', ',', '.', '?', ':', ';', '!', '[', ']', '{', '}', '@', '$', '&', '|', '^', "'"];
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', '"': '"', '\\': '\\', $: '$' };

function scan(source: string): Token[] {
  if (source.length > JL_LIMITS.source) fail({ start: JL_LIMITS.source, end: source.length }, T('程序最多 {#0} 个字符。', JL_LIMITS.source));
  const tokens: Token[] = [];
  let at = 0;
  let spaced = false;
  const push = (kind: Kind, text: string, end: number) => {
    tokens.push({ kind, text, start: at, end, spaced });
    at = end;
    spaced = false;
  };
  while (at < source.length) {
    const rest = source.slice(at);
    const blank = /^[ \t\r]+/.exec(rest);
    if (blank) {
      at += blank[0].length;
      spaced = true;
      continue;
    }
    if (rest.startsWith('#=')) {
      const close = source.indexOf('=#', at);
      if (close < 0) fail({ start: at, end: at + 2 }, T('注释没有结束。'));
      at = close + 2;
      spaced = true;
      continue;
    }
    if (rest[0] === '#') {
      at += /^[^\n]*/.exec(rest)![0].length;
      continue;
    }
    if (rest[0] === '\n') {
      push('newline', '\n', at + 1);
      continue;
    }
    const number = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(rest);
    if (number) {
      const end = at + number[0].length;
      const after = source.slice(end, end + 1);
      if (/[A-Za-z_\d(]/.test(after)) fail({ start: at, end: end + 1 }, T('数后面直接跟着名字或括号，在 Julia 里是相乘；本页请写出 *。'));
      if (after === '.') fail({ start: at, end: end + 1 }, T('小数点后面要有数字。'));
      const whole = !number[1] && !number[2];
      if (whole && BigInt(number[0]) > 2n ** 63n - 1n) fail({ start: at, end }, T('整数字面量超出 64 位有符号整数范围。'));
      push(whole ? 'integer' : 'float', number[0], end);
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*!?/.exec(rest);
    if (name) {
      const text = name[0].endsWith('!') && source[at + name[0].length] === '=' ? name[0].slice(0, -1) : name[0];
      push('name', text, at + text.length);
      continue;
    }
    if (rest[0] === '"') {
      let end = at + 1;
      let text = '';
      while (source[end] !== '"') {
        if (end >= source.length || source[end] === '\n') fail({ start: at, end }, T('字符串没有结束。'));
        if (source[end] === '$') fail({ start: end, end: end + 1 }, T('本页的字符串里不能用 $ 插入值，请用 println(a, b) 或 string(a, b)。'));
        if (source[end] === '\\') {
          const escaped = ESCAPES[source[end + 1]];
          if (escaped === undefined) fail({ start: end, end: end + 2 }, T('本页不认识这个转义：{#0}。', source.slice(end, end + 2)));
          text += escaped;
          end += 2;
        } else {
          text += source[end++];
        }
      }
      push('string', text, end + 1);
      continue;
    }
    const symbol = SYMBOLS.find((item) => rest.startsWith(item));
    if (!symbol) {
      const strange = String.fromCodePoint(source.codePointAt(at)!);
      return fail({ start: at, end: at + strange.length }, T('不认识的字符：{#0}', strange));
    }
    push('symbol', symbol, at + symbol.length);
  }
  push('newline', '\n', at);
  push('eof', '', at);
  return tokens;
}

/* ------------------------------------------------------------------ parser */

const WORDS = new Set(['abstract', 'baremodule', 'begin', 'break', 'catch', 'const', 'continue', 'do', 'else', 'elseif', 'end', 'export', 'false', 'finally', 'for', 'function', 'global', 'if', 'import', 'let', 'local', 'macro', 'module', 'mutable', 'nothing', 'quote', 'return', 'struct', 'true', 'try', 'using', 'while', 'where']);
const TAKEN = new Set(['Base', 'Core', 'Main', 'isa', 'missing', 'Inf', 'NaN', 'pi', 'Union', 'Type', 'Vector', 'Array', 'Tuple', 'Function', 'DataType']);
const PRECEDENCE: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 3, '<=': 3, '>': 3, '>=': 3, '+': 4, '-': 4, '*': 5, '/': 5, '%': 5 };
const UPDATE = new Set(['+=', '-=', '*=', '/=']);

interface Scope { names: Map<string, JlVariable>; parent?: Scope }

class Parser {
  private cursor = 0;
  private nesting = 0;
  /** Inside parentheses a newline is only a blank. */
  private inside = 0;
  private types = new Map<string, JlType>();
  private own: JlType[] = [];
  private methods: JlMethod[] = [];
  private imported = new Set<string>();
  private scope?: Scope;
  private outermost = new Map<string, JlVariable>();
  private variables: JlVariable[] = [];
  private method = false;
  private calls: { token: Token; call: Extract<JlExpr, { kind: 'call' }> }[] = [];
  private loops: { name: Token }[] = [];
  /** Types and functions of the whole program, found before the rest is read. */
  private functions = new Set<string>();
  constructor(private tokens: Token[], private source: string) {}

  private skip() { while (this.inside && this.tokens[this.cursor].kind === 'newline') this.cursor++; }
  private peek(ahead = 0): Token {
    this.skip();
    return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)];
  }
  private is(text: string, ahead = 0) {
    const token = this.peek(ahead);
    return token.text === text && token.kind !== 'string' && token.kind !== 'eof' && token.kind !== 'newline';
  }
  private shown(token: Token) { return token.kind === 'newline' || token.kind === 'eof' ? T('行尾') : token.text; }
  private take(expected?: string): Token {
    const token = this.peek();
    if (expected && !this.is(expected)) fail(token, T('期望「{#0}」，实际读到「{#1}」。', expected, this.shown(token)));
    this.cursor++;
    return token;
  }
  private lines() { while (this.peek().kind === 'newline' || this.is(';')) this.cursor++; }
  private finish() {
    const token = this.peek();
    if (token.kind === 'newline' || token.kind === 'eof' || ['end', 'else', 'elseif', ';'].some((word) => this.is(word))) return;
    if (this.is('=')) fail(token, T('等号左边只能是一个变量。'));
    fail(token, T('这一句到这里应该结束了，后面却还有「{#0}」。', this.shown(token)));
  }
  private span(from: JlSpan): JlSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private nest<R>(read: () => R): R {
    if (++this.nesting > 48) fail(this.peek(), T('语法嵌套超过 {#0} 层，请缩小示例。', 48));
    const result = read();
    this.nesting--;
    return result;
  }
  private parens<R>(read: () => R): R {
    this.take('(');
    this.inside++;
    const result = read();
    this.skip();
    this.take(')');
    this.inside--;
    return result;
  }
  private name(): Token {
    const token = this.peek();
    if (token.kind === 'name' && WORDS.has(token.text)) fail(token, T('{#0} 是关键字，不能当名字。', token.text));
    if (token.kind === 'name' && (TAKEN.has(token.text) || known.has(token.text) || token.text in LIBRARY)) fail(token, T('{#0} 在本页另有用处，请换一个名字。', token.text));
    if (token.kind !== 'name') fail(token, T('这里需要 ASCII 标识符。'));
    return this.take();
  }
  private type(): JlType {
    const token = this.peek();
    if (token.kind !== 'name') fail(token, T('这里要写一个类型的名字。'));
    this.cursor++;
    const type = known.get(token.text) ?? this.types.get(token.text);
    if (this.is('{')) fail(token, T('本页没有带参数的类型，也没有 Union。'));
    if (!type) return fail(token, this.own.length || /^[A-Z]/.test(token.text) ? T('还没有定义类型 {#0}；Julia 要求类型先定义、后使用。', token.text) : T('没有叫 {#0} 的类型。', token.text));
    return type;
  }

  /* program */

  program(): JlProgram {
    this.tokens.forEach((token, index) => {
      const before = this.tokens[index - 1];
      const first = !before || before.kind === 'newline' || before.text === ';';
      if (token.kind !== 'name' || this.tokens[index + 1]?.text !== '(') return;
      if (before?.text === 'function' || (first && this.closes(index + 1) !== undefined && this.tokens[this.closes(index + 1)! + 1]?.text === '=')) this.functions.add(token.text);
    });
    const tops: JlTop[] = [];
    for (this.lines(); this.peek().kind !== 'eof'; this.lines()) {
      const made = this.top();
      if (made) tops.push(made);
      this.finish();
    }
    for (const { token, call } of this.calls) {
      const type = this.types.get(token.text);
      if (type) Object.assign(call, this.make(token, type, call.args, call));
      else if (!this.functions.has(token.text)) fail(token, T('没有叫 {#0} 的函数。', token.text));
    }
    let id = 0;
    for (const { call } of this.calls) if (call.kind === 'call') call.id = id++;
    return { source: this.source, types: this.own, methods: this.methods, tops, variables: [...this.outermost.values()], calls: id };
  }
  /** The place of the parenthesis that closes the one at `index`. */
  private closes(index: number): number | undefined {
    let open = 0;
    for (let at = index; at < this.tokens.length; at++) {
      if (this.tokens[at].kind === 'string') continue;
      if (this.tokens[at].text === '(') open++;
      if (this.tokens[at].text === ')' && --open === 0) return at;
    }
    return undefined;
  }
  private top(): JlTop | undefined {
    const start = this.peek();
    if (this.is('abstract') || this.is('struct')) return { kind: 'type', type: this.typeDefinition() };
    if (this.is('mutable')) fail(start, T('本页的结构体都不能改变，请去掉 mutable。'));
    if (this.is('import')) {
      this.import();
      return undefined;
    }
    if (this.is('function')) return { kind: 'method', method: this.definition() };
    // A short definition: f(x) = …, +(a::T, b) = … after an import, or Base.:+(a::T, b) = ….
    let open = this.is('(', 1) ? this.cursor + 1 : undefined;
    if (this.is('Base')) {
      open = this.cursor;
      while (this.tokens[open].text !== '(' || this.tokens[open - 1].text === ':') {
        if (this.tokens[open].kind === 'newline') fail(start, T('这里只认识 Base.:+(…) 这样的写法，用来给运算符加方法。'));
        open++;
      }
    }
    const close = open === undefined ? undefined : this.closes(open);
    if (close !== undefined && this.tokens[close + 1].text === '=' ) return { kind: 'method', method: this.definition() };
    if (close !== undefined && this.tokens[close + 1].text === '::') fail(this.tokens[close + 1], T('本页不写返回值的类型。'));
    if (this.is('if') || this.is('while')) fail(start, T('{#0} 请写在函数里。', start.text));
    if (this.is('return')) fail(start, T('return 只能写在函数里。'));
    return { kind: 'stmt', stmt: this.statement() };
  }
  private import() {
    this.take('import');
    this.take('Base');
    this.take(':');
    for (;;) {
      const token = this.take();
      if (!JL_EXTENDABLE.includes(token.text)) fail(token, T('本页只能给 {#0} 加方法。', JL_EXTENDABLE.join(' ')));
      this.imported.add(token.text);
      if (!this.is(',')) return;
      this.take();
    }
  }
  private typeDefinition(): JlType {
    const start = this.take();
    const abstract = start.text === 'abstract';
    if (abstract) this.take('type');
    const name = this.name();
    if (this.is('{')) fail(this.peek(), T('本页没有带参数的类型，也没有 Union。'));
    if (this.types.has(name.text)) fail(name, T('类型 {#0} 已经定义过了。', name.text));
    if (this.functions.has(name.text)) fail(name, T('{#0} 既是类型又是函数，本页不支持。', name.text));
    if (this.own.length === JL_LIMITS.types) fail(name, T('最多定义 {#0} 个类型。', JL_LIMITS.types));
    let parent = ANY;
    if (this.is('<:')) {
      this.take();
      const token = this.peek();
      parent = this.type();
      if (!parent.abstract) fail(token, T('{#0} 是具体类型，不能再有子类型；Julia 只允许抽象类型有子类型。', parent.name));
      if (jlIsA(parent, NUMBER) || parent === ABSTRACT_STRING) fail(token, T('本页自己定义的类型不能归到 {#0} 下面。', parent.name));
    }
    const type: JlType = { name: name.text, parent, abstract, builtin: false, fields: [], at: { start: start.start, end: name.end } };
    if (!abstract) {
      for (this.lines(); !this.is('end'); this.lines()) {
        const field = this.name();
        if (this.is('(')) fail(field, T('本页不能自己写构造函数。'));
        if (type.fields.some((item) => item.name === field.text)) fail(field, T('字段 {#0} 写了两次。', field.text));
        if (type.fields.length === JL_LIMITS.fields) fail(field, T('一个结构体最多 {#0} 个字段。', JL_LIMITS.fields));
        let of = ANY;
        if (this.is('::')) {
          this.take();
          of = this.is(name.text) ? fail(this.peek(), T('字段的类型不能是结构体自己。')) : this.type();
        }
        type.fields.push({ name: field.text, type: of });
        this.finish();
      }
    }
    this.take('end');
    this.types.set(name.text, type);
    this.own.push(type);
    return type;
  }
  /** The name of the function a definition adds a method to. */
  private target(): string {
    const token = this.peek();
    if (this.is('Base')) {
      this.take();
      this.take('.');
      this.take(':');
      const wrapped = this.is('(');
      if (wrapped) this.take();
      const operator = this.take();
      if (wrapped) this.take(')');
      if (!JL_EXTENDABLE.includes(operator.text)) fail(operator, T('本页只能给 {#0} 加方法。', JL_EXTENDABLE.join(' ')));
      return operator.text;
    }
    if (token.kind === 'symbol') {
      if (!JL_EXTENDABLE.includes(token.text)) fail(token, T('本页只能给 {#0} 加方法。', JL_EXTENDABLE.join(' ')));
      if (!this.imported.has(token.text)) fail(token, T('要给 {#0} 加方法，先写一行 import Base: {#0}，或者写成 Base.:{#0}(…)。', token.text));
      return this.take().text;
    }
    return this.name().text;
  }
  private definition(): JlMethod {
    const start = this.peek();
    const long = this.is('function');
    if (long) this.take();
    const first = this.peek();
    const name = this.target();
    if (this.outermost.has(name)) fail(first, T('变量和函数不能同名，请给 {#0} 换一个名字。', name));
    if (this.methods.length === JL_LIMITS.methods) fail(first, T('最多写 {#0} 个方法。', JL_LIMITS.methods));
    this.scope = { names: new Map() };
    this.variables = [];
    this.method = true;
    const params: JlVariable[] = [];
    this.parens(() => {
      while (!this.is(')')) {
        if (params.length === JL_LIMITS.params) fail(this.peek(), T('一个函数最多 {#0} 个参数。', JL_LIMITS.params));
        const token = this.name();
        if (this.scope!.names.has(token.text)) fail(token, T('参数 {#0} 写了两次。', token.text));
        const param = this.declare(token, true);
        if (this.is('::')) {
          this.take();
          param.type = this.type();
          param.end = this.tokens[this.cursor - 1].end;
        }
        if (this.is('...') || this.is('=')) fail(this.peek(), T('本页的参数个数是固定的，也没有默认值。'));
        params.push(param);
        if (!this.is(')')) this.take(',');
      }
    });
    if (JL_EXTENDABLE.includes(name)) {
      if (!params.length || params.length > 2) fail(first, T('运算符 {#0} 的方法要有一个或两个参数。', name));
      if (!params.some((param) => param.type && !param.type.builtin)) fail(first, T('给 {#0} 加的方法里，至少要有一个参数是你自己定义的类型，不然会改掉内置的运算。', name));
    }
    const head = this.span(first);
    if (this.is('::')) fail(this.peek(), T('本页不写返回值的类型。'));
    if (this.is('where')) fail(this.peek(), T('本页没有带参数的类型，也没有 Union。'));
    let body: JlStmt[];
    if (long) {
      this.assigned(this.scope, this.cursor);
      body = this.block();
      this.take('end');
    } else {
      this.take('=');
      while (this.peek().kind === 'newline') this.cursor++;
      const value = this.expression();
      body = [{ kind: 'run', value, start: value.start, end: value.end }];
    }
    const method: JlMethod = {
      id: this.methods.length + 1, name, params, types: params.map((param) => param.type ?? ANY), variables: this.variables, body, head, ...this.span(start),
    };
    this.methods.push(method);
    this.scope = undefined;
    this.method = false;
    return method;
  }

  /* names */

  private declare(token: Token, param = false): JlVariable {
    if (!param && this.functions.has(token.text)) fail(token, T('变量和函数不能同名，请给 {#0} 换一个名字。', token.text));
    if (this.variables.length >= JL_LIMITS.variables) fail(token, T('一个函数最多 {#0} 个变量。', JL_LIMITS.variables));
    const variable: JlVariable = { name: token.text, param, index: this.variables.length, start: token.start, end: token.end };
    this.variables.push(variable);
    this.scope!.names.set(token.text, variable);
    return variable;
  }
  /** A name assigned anywhere in a scope belongs to it, except inside its loops, which are scopes of their own. */
  private assigned(scope: Scope, from: number): JlVariable[] {
    const made: JlVariable[] = [];
    const opened: string[] = [];
    let open = 0;
    for (let at = from; at < this.tokens.length; at++) {
      const token = this.tokens[at];
      if (token.kind === 'string') continue;
      if (token.text === '(') open++;
      if (token.text === ')') open--;
      if (token.kind !== 'name') continue;
      if (token.text === 'if' || token.text === 'while') opened.push(token.text);
      if (token.text === 'end' && opened.pop() === undefined) break;
      const next = this.tokens[at + 1];
      if (open || opened.includes('while') || WORDS.has(token.text) || !(next.text === '=' || UPDATE.has(next.text)) || next.kind === 'string') continue;
      let found: Scope | undefined = scope;
      while (found && !found.names.has(token.text)) found = found.parent;
      if (!found) {
        const before = this.scope;
        this.scope = scope;
        made.push(this.declare(token));
        this.scope = before;
      }
    }
    return made;
  }
  private use(token: Token): JlVariable {
    for (let scope = this.scope; scope; scope = scope.parent) {
      const found = scope.names.get(token.text);
      if (found) return found;
    }
    if (!this.method) {
      const found = this.outermost.get(token.text);
      if (found) return found;
    }
    if (this.functions.has(token.text)) fail(token, T('{#0} 是函数，本页只能调用它。', token.text));
    if (this.types.has(token.text) || known.has(token.text)) fail(token, T('{#0} 是类型，本页不能把类型当值用。', token.text));
    if (this.method && this.outermost.has(token.text)) fail(token, T('函数里不能用最外层的变量 {#0}，请当作参数传进来。', token.text));
    if (this.method && this.loops.some((item) => item.name.text === token.text)) fail(token, T('{#0} 是在循环里第一次赋值的，出了循环就没有了；Julia 要求先在循环外面给它一个值。', token.text));
    return fail(token, T('{#0} 没有赋过值。', token.text));
  }

  /* statements */

  private block(): JlStmt[] {
    return this.nest(() => {
      const list: JlStmt[] = [];
      for (this.lines(); !['end', 'else', 'elseif'].some((word) => this.is(word)); this.lines()) {
        if (this.peek().kind === 'eof') fail(this.peek(), T('少了一个 end。'));
        list.push(this.statement());
        this.finish();
      }
      return list;
    });
  }
  private statement(): JlStmt {
    const start = this.peek();
    if (this.is('if')) return this.branch();
    if (this.is('while')) {
      this.take();
      const condition = this.expression();
      this.finish();
      const scope: Scope = { names: new Map(), parent: this.scope };
      const locals = this.assigned(scope, this.cursor);
      this.scope = scope;
      const body = this.block();
      this.scope = scope.parent;
      this.take('end');
      this.loops.push(...locals.map((variable) => ({ name: { text: variable.name } as Token })));
      return { kind: 'while', condition, body, locals, ...this.span(start) };
    }
    if (this.is('return')) {
      this.take();
      const value = this.peek().kind === 'newline' || this.is(';') ? undefined : this.expression();
      return { kind: 'return', value, ...this.span(start) };
    }
    if (['for', 'let', 'begin', 'try', 'local', 'global', 'const', 'break', 'continue', 'macro', 'module', 'using', 'quote', 'do'].some((word) => this.is(word)) || this.is('@')) {
      fail(start, T('本页的方言没有 {#0}，请换一种写法。', start.text));
    }
    if (['function', 'struct', 'abstract', 'mutable', 'import'].some((word) => this.is(word))) fail(start, T('{#0} 只能写在最外层。', start.text));
    const next = this.peek(1);
    if (start.kind === 'name' && next.text === '::') fail(next, T('本页只给参数和字段写类型。'));
    if (start.kind === 'name' && next.kind === 'symbol' && (next.text === '=' || UPDATE.has(next.text))) {
      const name = this.name();
      this.take();
      const before = UPDATE.has(next.text) ? this.use(name) : undefined;
      let value = this.expression();
      if (before) value = { kind: 'operator', operator: next.text[0] as JlArith, args: [{ kind: 'name', variable: before, start: name.start, end: name.end }, value], ...this.span(start) };
      let variable = before;
      if (!variable && this.scope) variable = this.use(name);
      if (!variable) {
        if (this.functions.has(name.text) || this.types.has(name.text)) fail(name, T('变量和函数不能同名，请给 {#0} 换一个名字。', name.text));
        variable = this.outermost.get(name.text) ?? { name: name.text, param: false, index: this.outermost.size, start: name.start, end: name.end };
        this.outermost.set(name.text, variable);
      }
      return { kind: 'assign', variable, value, ...this.span(start) };
    }
    const value = this.expression();
    if (this.is('=') && value.kind === 'field') fail(this.peek(), T('结构体造好以后不能改变，不能给字段赋值。'));
    return { kind: 'run', value, ...this.span(start) };
  }
  private branch(): JlStmt {
    const start = this.take();
    const condition = this.expression();
    this.finish();
    const then = this.block();
    let otherwise: JlStmt[] | undefined;
    if (this.is('elseif')) otherwise = [this.nest(() => this.branch())];
    else {
      if (this.is('else')) {
        this.take();
        otherwise = this.block();
        if (!this.is('end')) fail(this.peek(), T('期望「{#0}」，实际读到「{#1}」。', 'end', this.peek().text));
      }
      this.take('end');
    }
    return { kind: 'if', condition, then, otherwise, ...this.span(start) };
  }

  /* expressions */

  private expression(): JlExpr {
    return this.nest(() => {
      const start = this.peek();
      const condition = this.operators(1);
      if (!this.is('?')) return condition;
      const mark = this.take();
      if (!mark.spaced || !this.peek().spaced && this.peek().kind !== 'newline') fail(mark, T('Julia 要求 ? 和 : 的两边都有空格。'));
      while (this.peek().kind === 'newline') this.cursor++;
      const then = this.expression();
      const colon = this.take(':');
      if (!colon.spaced || !this.peek().spaced && this.peek().kind !== 'newline') fail(colon, T('Julia 要求 ? 和 : 的两边都有空格。'));
      while (this.peek().kind === 'newline') this.cursor++;
      const otherwise = this.expression();
      return { kind: 'choose', condition, then, otherwise, ...this.span(start) };
    });
  }
  private operators(level: number): JlExpr {
    const start = this.peek();
    let left = this.unary();
    for (;;) {
      const token = this.peek();
      if (token.kind === 'name' && token.text === 'isa' && level <= 3) {
        this.take();
        left = { kind: 'isa', value: left, type: this.type(), ...this.span(start) };
        this.unchained();
        continue;
      }
      if (token.kind !== 'symbol') return left;
      if (['===', '!==', '&', '|', '^', '->', '=>', "'", '['].includes(token.text)) fail(token, T('本页的方言没有 {#0}，请换一种写法。', token.text));
      const strength = PRECEDENCE[token.text] ?? 0;
      if (strength < level || !strength) return left;
      this.take();
      while (this.peek().kind === 'newline') this.cursor++;
      const logical = token.text === '&&' || token.text === '||';
      // && and || group to the right, everything else to the left.
      const right = this.nest(() => this.operators(logical ? strength : strength + 1));
      const at = this.span(start);
      if (logical) left = { kind: token.text === '&&' ? 'both' : 'either', left, right, ...at };
      else left = { kind: 'operator', operator: token.text as JlOperator, args: [left, right], ...at };
      if (strength === 3) this.unchained();
    }
  }
  private unchained() {
    const token = this.peek();
    if ((token.kind === 'symbol' && PRECEDENCE[token.text] === 3) || (token.kind === 'name' && token.text === 'isa')) fail(token, T('连着写的比较本页不支持，请用 && 连接两个比较。'));
  }
  private unary(): JlExpr {
    const start = this.peek();
    if (this.is('-') || this.is('!') || this.is('+')) {
      const operator = this.take().text as '-' | '!' | '+';
      if (operator === '+') fail(start, T('本页的方言没有 {#0}，请换一种写法。', '+x'));
      const next = this.peek();
      if (operator === '-' && !next.spaced && (next.kind === 'integer' || next.kind === 'float') && !this.is('.', 1)) {
        this.take();
        const value = next.kind === 'integer' ? -BigInt(next.text) : -Number(next.text);
        return { kind: 'literal', value, ...this.span(start) };
      }
      const operand = this.nest(() => this.unary());
      return { kind: 'operator', operator, args: [operand], ...this.span(start) };
    }
    return this.postfix();
  }
  private postfix(): JlExpr {
    const start = this.peek();
    let value = this.primary();
    while (this.is('.') || this.is('(') || this.is('[')) {
      const token = this.peek();
      if (token.text === '[') fail(token, T('本页的方言没有 {#0}，请换一种写法。', '[ ]'));
      if (token.text === '(') fail(token, token.spaced ? T('Julia 不允许在函数名和括号之间留空格，这里也不是一次调用。') : T('这里不能当函数来调用。'));
      this.take();
      const field = this.name();
      value = { kind: 'field', object: value, field: field.text, ...this.span(start) };
    }
    return value;
  }
  private args(): JlExpr[] {
    const list: JlExpr[] = [];
    this.parens(() => {
      while (!this.is(')')) {
        list.push(this.expression());
        if (this.is('=')) fail(this.peek(), T('本页没有按名字传的参数。'));
        if (!this.is(')')) this.take(',');
      }
    });
    return list;
  }
  private primary(): JlExpr {
    const token = this.peek();
    if (this.is('(')) {
      const inner = this.parens(() => {
        const value = this.expression();
        if (this.is(',')) fail(this.peek(), T('本页的方言没有 {#0}，请换一种写法。', '(a, b)'));
        return value;
      });
      return inner;
    }
    if (token.kind === 'integer' || token.kind === 'float' || token.kind === 'string') {
      this.take();
      const value = token.kind === 'integer' ? BigInt(token.text) : token.kind === 'float' ? Number(token.text) : token.text;
      return { kind: 'literal', value, ...this.span(token) };
    }
    if (this.is('true') || this.is('false') || this.is('nothing')) {
      this.take();
      return { kind: 'literal', value: token.text === 'nothing' ? undefined : token.text === 'true', ...this.span(token) };
    }
    if (this.is('[')) fail(token, T('本页的方言没有 {#0}，请换一种写法。', '[ ]'));
    if (token.kind === 'name' && token.text === 'function') fail(token, T('{#0} 只能写在最外层。', token.text));
    if (token.kind !== 'name' || WORDS.has(token.text)) fail(token, T('这里缺一个值，读到的是「{#0}」。', this.shown(token)));
    const called = this.is('(', 1) && !this.peek(1).spaced;
    if (called && token.text === 'isa') {
      this.take();
      return this.parens(() => {
        const value = this.expression();
        this.take(',');
        const type = this.type();
        return { kind: 'isa' as const, value, type, start: token.start, end: this.peek().end };
      });
    }
    if (called && (token.text in LIBRARY || token.text === 'print')) {
      this.take();
      if (token.text === 'print') fail(token, T('本页用 println 输出，它会在末尾换行。'));
      const name = token.text as JlLibrary;
      const args = this.args();
      const at = this.span(token);
      if (LIBRARY[name] !== undefined && args.length !== LIBRARY[name]) fail(at, T('函数 {#0} 要 {#1} 个实参，这里写了 {#2} 个。', name, LIBRARY[name], args.length));
      return { kind: 'library', name, args, ...at };
    }
    if (called && known.has(token.text)) fail(token, T('本页不能用 {#0} 转换类型，只有 Float64(x) 可以。', token.text));
    if (!called && known.has(token.text)) fail(token, T('{#0} 是类型，本页不能把类型当值用。', token.text));
    const name = this.name();
    if (!called) return { kind: 'name', variable: this.use(name), ...this.span(name) };
    if (this.scope?.names.has(name.text) || (!this.method && this.outermost.has(name.text))) fail(name, T('{#0} 是变量，不能当函数来调用。', name.text));
    const args = this.args();
    if (args.length > JL_LIMITS.params) fail(name, T('一次调用最多写 {#0} 个实参。', JL_LIMITS.params));
    const call = { kind: 'call' as const, name: name.text, args, id: 0, ...this.span(name) };
    this.calls.push({ token: name, call });
    return call;
  }
  private make(token: Token, type: JlType, args: JlExpr[], at: JlSpan): JlExpr {
    if (type.abstract) fail(token, T('{#0} 是抽象类型，不能造出它的值。', type.name));
    if (args.length !== type.fields.length) fail(at, T('{#0} 有 {#1} 个字段，这里给了 {#2} 个值。', type.name, type.fields.length, args.length));
    return { kind: 'make', type, args, start: at.start, end: at.end };
  }
}

export function parseJulia(source: string, stage: Stage): JlProgram {
  reading = stage;
  return new Parser(scan(source), source).program();
}

/* ------------------------------------------------------------------ values */

export interface JlObject { type: JlType; values: JlValue[] }
/** Int64, Float64, Bool, String, nothing, a struct or a type. */
export type JlValue = bigint | number | boolean | string | undefined | JlObject | { shown: JlType };
export function jlTypeOf(value: JlValue): JlType {
  switch (typeof value) {
    case 'bigint': return INT;
    case 'number': return FLOAT;
    case 'boolean': return BOOL;
    case 'string': return STRING;
    case 'undefined': return NOTHING;
    default: return 'shown' in value ? DATATYPE : value.type;
  }
}
/** Shortest digits that give the number back, written the way Julia writes them. */
export function jlFloat(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? 'Inf' : '-Inf';
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';
  const [digits, power] = Math.abs(value).toExponential().split('e');
  const plain = digits.replace('.', '');
  const point = Number(power) + 1;
  const sign = value < 0 ? '-' : '';
  if (point > 6 || point < -3) return `${sign}${plain[0]}.${plain.slice(1) || '0'}e${point - 1}`;
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${plain}`;
  if (plain.length <= point) return `${sign}${plain.padEnd(point, '0')}.0`;
  return `${sign}${plain.slice(0, point)}.${plain.slice(point)}`;
}
const quoted = (text: string) => `"${text.replace(/[\\"$]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
/** What the REPL shows; println writes strings without the quotes. */
export function jlShow(value: JlValue): string {
  switch (typeof value) {
    case 'bigint':
    case 'boolean': return String(value);
    case 'number': return jlFloat(value);
    case 'string': return quoted(value);
    case 'undefined': return 'nothing';
    default: return 'shown' in value ? value.shown.name : `${value.type.name}(${value.values.map(jlShow).join(', ')})`;
  }
}
export const jlPrint = (value: JlValue) => (typeof value === 'string' ? value : jlShow(value));

/** The program stopped: by an error of its own, or because it reached a limit of the page. */
export class JlStop extends Error {
  constructor(message: string, readonly limited = false, readonly at?: JlSpan) { super(message); }
}
const wrap = (value: bigint) => BigInt.asIntN(64, value);
const signature = (types: JlType[]) => `(${types.map((type) => `::${type.name}`).join(', ')})`;
export const jlCallText = (name: string, types: JlType[]) => `${name}${signature(types)}`;
const noMethod = (name: string, args: JlValue[]): never => { throw new JlStop(T('没有合适的方法：{#0}。', jlCallText(name, args.map(jlTypeOf)))); };
const divided = (): never => { throw new JlStop(T('整数除以 0。')); };
type JlNumber = bigint | number | boolean;
const isNumber = (value: JlValue): value is JlNumber => ['bigint', 'number', 'boolean'].includes(typeof value);
/** Bool counts as a whole number, except where two of them stay Bool. */
const whole = (value: JlNumber) => (typeof value === 'boolean' ? BigInt(value) : value);

/** === of Julia: the same type and the same bits, field by field. */
export function jlSame(a: JlValue, b: JlValue): boolean {
  if (typeof a === 'object' && typeof b === 'object') {
    if ('shown' in a || 'shown' in b) return 'shown' in a && 'shown' in b && a.shown === b.shown;
    return a.type === b.type && a.values.every((value, index) => jlSame(value, b.values[index]));
  }
  return Object.is(a, b);
}
const codes = (text: string) => [...text].map((char) => char.codePointAt(0)!);
function before(a: string, b: string): boolean {
  const [left, right] = [codes(a), codes(b)];
  const at = left.findIndex((code, index) => code !== right[index]);
  return at < 0 ? left.length < right.length : right[at] !== undefined && left[at] < right[at];
}

/** The operators of Julia for the built-in types. */
export function jlOperate(operator: JlOperator, args: JlValue[]): JlValue {
  const [a, b] = args;
  if (operator === '!') return typeof a === 'boolean' ? !a : noMethod('!', args);
  if (args.length === 1) {
    if (operator !== '-' || !isNumber(a)) return noMethod(operator, args);
    const value = whole(a);
    return typeof value === 'bigint' ? wrap(-value) : -value;
  }
  if (operator === '==' || operator === '!=') {
    const equal = isNumber(a) && isNumber(b) ? whole(a) == whole(b) : jlSame(a, b);
    return equal === (operator === '==');
  }
  if (['<', '<=', '>', '>='].includes(operator)) {
    if (typeof a === 'string' && typeof b === 'string') return operator === '<' ? before(a, b) : operator === '>' ? before(b, a) : operator === '<=' ? !before(b, a) : !before(a, b);
    if (!isNumber(a) || !isNumber(b)) return noMethod(operator, args);
    const [left, right] = [whole(a), whole(b)];
    return operator === '<' ? left < right : operator === '<=' ? left <= right : operator === '>' ? left > right : left >= right;
  }
  if (operator === '*' && typeof a === 'string' && typeof b === 'string') return a + b;
  if (!isNumber(a) || !isNumber(b)) return noMethod(operator, args);
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    if (operator === '*') return a && b;
    if (operator === '%') return b ? false : divided();
  }
  if (operator === '*' && typeof b === 'number' && typeof a === 'boolean') return a ? b : Object.is(Math.sign(b), -0) || b < 0 ? -0 : 0;
  if (operator === '*' && typeof a === 'number' && typeof b === 'boolean') return b ? a : Object.is(Math.sign(a), -0) || a < 0 ? -0 : 0;
  // false + x is x itself, so that -0.0 keeps its sign.
  if (operator === '+' && a === false && typeof b === 'number') return b;
  if (operator === '+' && b === false && typeof a === 'number') return a;
  const [left, right] = [whole(a), whole(b)];
  if (typeof left === 'bigint' && typeof right === 'bigint' && operator !== '/') {
    if (operator === '%') return right === 0n ? divided() : left % right;
    return wrap(operator === '+' ? left + right : operator === '-' ? left - right : left * right);
  }
  const [x, y] = [Number(left), Number(right)];
  switch (operator) {
    case '+': return x + y;
    case '-': return x - y;
    case '*': return x * y;
    case '/': return x / y;
    default: return x % y;
  }
}
export function jlLibrary(name: Exclude<JlLibrary, 'println'>, args: JlValue[]): JlValue {
  const [a, b] = args;
  switch (name) {
    case 'string': return args.map(jlPrint).join('');
    case 'typeof': return { shown: jlTypeOf(a) };
    case 'div': {
      if (!isNumber(a) || !isNumber(b)) return noMethod(name, args);
      const [left, right] = [whole(a), whole(b)];
      if (typeof left === 'bigint' && typeof right === 'bigint') {
        if (typeof a === 'boolean' && typeof b === 'boolean') return b ? a : divided();
        if (right === 0n || (right === -1n && left === -(2n ** 63n))) return divided();
        return left / right;
      }
      const [x, y] = [Number(left), Number(right)];
      // Julia rounds (x - rem(x, y)) / y, which is x / y cut off even where the quotient itself was rounded up.
      return Math.trunc(roundEven((x - (x % y)) / y));
    }
    case 'abs': return typeof a === 'bigint' ? wrap(a < 0n ? -a : a) : typeof a === 'number' ? Math.abs(a) : typeof a === 'boolean' ? a : noMethod(name, args);
    case 'sqrt': {
      if (!isNumber(a)) return noMethod(name, args);
      const value = Number(whole(a));
      if (value < 0) throw new JlStop(T('sqrt 不能用于负数 {#0}。', jlShow(value)));
      return Math.sqrt(value);
    }
    case 'Float64': return isNumber(a) ? Number(whole(a)) : noMethod(name, args);
  }
}
function roundEven(value: number): number {
  const down = Math.floor(value);
  const rest = value - down;
  return rest > 0.5 || (rest === 0.5 && down % 2 !== 0) ? down + 1 : down;
}
/** A field keeps its declared type: 1 becomes 1.0 in a Float64 field, and 1.5 does not fit an Int64 field. */
export function jlConvert(value: JlValue, type: JlType): JlValue {
  if (jlIsA(jlTypeOf(value), type)) return value;
  if (isNumber(value)) {
    if (type === FLOAT || type === ABSTRACT_FLOAT) return Number(whole(value));
    if (type === INT || type === SIGNED) {
      if (typeof value !== 'number') return whole(value);
      if (Number.isInteger(value) && value >= -(2 ** 63) && value < 2 ** 63) return BigInt(value);
      throw new JlStop(T('{#0} 不能准确地变成 {#1}。', jlShow(value), type.name));
    }
    if (type === BOOL || type === INTEGER) {
      if (type === BOOL && (Number(value) === 0 || Number(value) === 1)) return Number(value) === 1;
      if (type === INTEGER && Number.isInteger(value) && Math.abs(Number(value)) < 2 ** 63) return BigInt(value);
      throw new JlStop(T('{#0} 不能准确地变成 {#1}。', jlShow(value), type.name));
    }
  }
  throw new JlStop(T('{#0} 不能变成 {#1}。', jlShow(value), type.name));
}
export const jlMake = (type: JlType, args: JlValue[]): JlObject => ({ type, values: args.map((value, index) => jlConvert(value, type.fields[index].type)) });
export function jlField(object: JlValue, field: string): JlValue {
  const index = typeof object === 'object' && 'type' in object ? object.type.fields.findIndex((item) => item.name === field) : -1;
  if (index < 0) throw new JlStop(T('{#0} 没有叫 {#1} 的字段。', jlTypeOf(object).name, field));
  return (object as JlObject).values[index];
}
export const jlTruth = (value: JlValue): boolean => (typeof value === 'boolean' ? value : (() => { throw new JlStop(T('条件要是 true 或 false，得到的却是 {#0}。', jlShow(value))); })());
