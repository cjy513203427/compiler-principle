import { T } from '../i18n';

/**
 * The input of the lab on pattern matching: a small Rust of enums and functions whose bodies are one expression, mostly a
 * `match`. The reader checks the types and leaves patterns in a form with only four kinds: a wildcard, a constructor with
 * its fields, alternatives, and `name @`. A reference is a constructor with one field, so that `&` and the dereferences that
 * Rust writes by itself (default binding modes) look the same to the analysis.
 */

export type EnSpan = { line: number; start: number; end: number };
export type EnType =
  | { kind: 'i32' | 'u8' | 'bool' }
  | { kind: 'enum'; name: string }
  | { kind: 'tuple'; of: EnType[] }
  | { kind: 'ref'; to: EnType };
export type EnEnum = EnSpan & { name: string; variants: { name: string; fields: EnType[] }[] };
/** What a value looks like from outside. A range stands for whole numbers from low to high. */
export type EnHead =
  | { kind: 'variant'; index: number }
  | { kind: 'bool'; value: boolean }
  | { kind: 'range'; low: number; high: number }
  | { kind: 'tuple' }
  | { kind: 'ref' };
export type EnPattern = EnSpan & (
  | { kind: 'any'; name?: string }
  | { kind: 'case'; head: EnHead; fields: EnPattern[]; /** A dereference that nobody wrote. */ implicit?: boolean }
  | { kind: 'or'; of: EnPattern[] }
  | { kind: 'named'; name: string; of: EnPattern });
export type EnArm = EnSpan & { pattern: EnPattern; guard?: EnExpr; body: EnExpr; /** As written, on one line. */ text: string };
export type EnMatch = EnSpan & {
  number: number; function: string; type: EnType; of: EnExpr; arms: EnArm[]; endLine: number;
  /** How the parts of the value are called: the variables of `match (a, b)`, otherwise the text itself. */
  name: string; names?: string[];
  /** Behind a pointer a value isn't known to be valid, so even a variant that can't exist needs an arm. */
  valid: boolean;
};
export type EnExpr = EnSpan & { type: EnType } & (
  | { kind: 'const'; value: number | boolean }
  | { kind: 'name'; name: string }
  | { kind: 'variant'; name: string; index: number; args: EnExpr[] }
  | { kind: 'tuple'; of: EnExpr[] }
  | { kind: 'borrow' | 'deref' | 'negate' | 'not' | 'cast'; of: EnExpr }
  | { kind: 'binary'; op: string; left: EnExpr; right: EnExpr }
  | { kind: 'call'; name: string; args: EnExpr[] }
  | { kind: 'match'; match: EnMatch });
export type EnFunction = EnSpan & { name: string; params: { name: string; type: EnType }[]; result: EnType; body: EnExpr };
export type EnPrint = EnSpan & { format: string; args: EnExpr[]; text: string };
export type EnProgram = { source: string; lines: string[]; enums: Map<string, EnEnum>; functions: Map<string, EnFunction>; matches: EnMatch[]; prints: EnPrint[] };
export type EnIssue = { message: string; start: number; end: number };
/** An enum value has the number of its variant. A reference is the value that it points to. */
export type EnValue = number | boolean | { index: number; fields: EnValue[] } | EnValue[];

export const EN_LIMITS = { source: 2000, nesting: 30, matches: 8, arms: 24, columns: 8, variants: 24 };
const KEYWORDS = ['enum', 'fn', 'match', 'if', 'else', 'let', 'use', 'true', 'false', 'as', 'struct', 'impl', 'mut', 'ref', 'for', 'while', 'loop', 'return', 'pub', 'const',
  'static', 'trait', 'type', 'mod', 'where', 'move', 'break', 'continue', 'in', 'dyn', 'unsafe', 'crate', 'super', 'extern', 'async', 'await', 'self', 'Self'];
const RANGES = { i32: [-(2 ** 31), 2 ** 31 - 1], u8: [0, 255] } as const;
export const numberRange = (type: EnType): readonly [number, number] | undefined => (type.kind === 'i32' || type.kind === 'u8' ? RANGES[type.kind] : undefined);

class Refusal extends Error {
  constructor(public issue: EnIssue) { super(issue.message); }
}
const refuse = (message: string, at: { start: number; end: number }): never => {
  throw new Refusal({ message, start: at.start, end: Math.max(at.end, at.start + 1) });
};

/* ------------------------------------------------------------------ tokens */

type Token = EnSpan & { text: string; kind: 'name' | 'number' | 'string' | 'lifetime' | 'sign' | 'end' };
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  let line = 1;
  while (at < source.length) {
    const rest = source.slice(at);
    const blank = /^(?:\s+|\/\/[^\n]*)/.exec(rest);
    if (blank) { line += blank[0].split('\n').length - 1; at += blank[0].length; continue; }
    const found = /^(?:[A-Za-z_]\w*|\d+|"[^"\\\n]*"|'[a-z_]\w*|->|=>|::|\.\.=|\.\.|<=|>=|==|!=|&&|\|\||[-+*<>=!(){}[\],;:.&#|@])/.exec(rest);
    if (!found) {
      const letter = String.fromCodePoint(rest.codePointAt(0)!);
      return refuse(T('这里不认得 {#0}。', letter), { start: at, end: at + letter.length });
    }
    const [text] = found;
    const kind = /^\d/.test(text) ? 'number' : text[0] === '"' ? 'string' : text[0] === "'" ? 'lifetime' : /^\w/.test(text) ? 'name' : 'sign';
    tokens.push({ text, kind, line, start: at, end: at + text.length });
    at += text.length;
  }
  tokens.push({ text: '', kind: 'end', line, start: source.length, end: source.length });
  return tokens;
}

/* ----------------------------------------------------------------- reading */

type Raw = EnSpan & (
  | { kind: 'const'; value: number | boolean }
  | { kind: 'name'; name: string }
  | { kind: 'path'; owner: string; name: string }
  | { kind: 'call'; of: Raw; args: Raw[] }
  | { kind: 'tuple'; of: Raw[] }
  | { kind: 'borrow' | 'deref' | 'negate' | 'not'; of: Raw }
  | { kind: 'cast'; of: Raw; to: EnType }
  | { kind: 'binary'; op: string; left: Raw; right: Raw }
  | { kind: 'match'; of: Raw; arms: { pattern: RawPattern; guard?: Raw; body: Raw; text: string }[]; endLine: number });
type RawPattern = EnSpan & (
  | { kind: 'any' }
  | { kind: 'const'; value: number | boolean }
  | { kind: 'range'; low?: number; high?: number; inclusive: boolean }
  | { kind: 'name'; name: string; of?: RawPattern }
  | { kind: 'path'; owner?: string; name: string; fields?: RawPattern[] }
  | { kind: 'tuple'; of: RawPattern[] }
  | { kind: 'borrow'; of: RawPattern }
  | { kind: 'or'; of: RawPattern[] });
type RawFunction = EnSpan & { name: string; params: { name: string; type: EnType; at: EnSpan }[]; result: EnType; body: Raw };
const LEVELS = [['||'], ['&&'], ['==', '!=', '<', '<=', '>', '>='], ['+', '-'], ['*']];

class Parser {
  private at = 0;
  private depth = 0;
  readonly enums = new Map<string, EnEnum>();
  readonly functions: RawFunction[] = [];
  readonly imports = new Map<string, string>();
  prints?: (EnSpan & { format: string; args: Raw[]; text: string })[];
  private written: { name: string; at: EnSpan }[] = [];
  constructor(private tokens: Token[], private source: string) {}

  private get next() { return this.tokens[this.at]!; }
  private is(...texts: string[]) { return this.next.kind !== 'end' && this.next.kind !== 'string' && texts.includes(this.next.text); }
  private take() { return this.tokens[this.at++]!; }
  private accept(text: string) { if (!this.is(text)) return false; this.at++; return true; }
  /** `&&` in front of something is two references. */
  private ampersand() {
    if (this.is('&&')) { this.tokens[this.at] = { ...this.next, text: '&', start: this.next.start + 1 }; return true; }
    return this.accept('&');
  }
  private expect(text: string) {
    if (this.is(text)) return this.take();
    return this.next.kind === 'end' ? refuse(T('程序在这里就结束了，还缺 {#0}。', text), this.next) : refuse(T('这里要写 {#0}，现在是 {#1}。', text, this.next.text), this.next);
  }
  private name(what: string): Token {
    if (this.next.kind !== 'name' || KEYWORDS.includes(this.next.text) || this.next.text === '_') return refuse(T('这里要写{#0}的名字。', what), this.next);
    return this.take();
  }
  private span(from: EnSpan): EnSpan { return { line: from.line, start: from.start, end: this.tokens[Math.max(0, this.at - 1)]!.end }; }
  private deeper<X>(inside: () => X): X {
    if (++this.depth > EN_LIMITS.nesting) refuse(T('嵌套得太深了，最多 {#0} 层。', EN_LIMITS.nesting), this.next);
    const result = inside();
    this.depth--;
    return result;
  }

  program() {
    while (this.next.kind !== 'end') this.item();
    for (const { name, at } of this.written) if (!this.enums.has(name)) refuse(T('没有叫 {#0} 的类型。', name), at);
    for (const [name, owner] of this.imports) if (!this.enums.has(owner)) refuse(T('没有叫 {#0} 的类型。', owner), this.tokens.find(({ text }) => text === name)!);
    if (!this.prints) refuse(T('程序要有一个 main 函数。'), { start: 0, end: 1 });
  }
  private item() {
    const from = this.next;
    if (this.accept('use')) {
      const owner = this.name(T('枚举')).text;
      this.expect('::'); this.expect('*'); this.expect(';');
      this.imports.set(owner, owner);
      return;
    }
    if (this.is('#') || this.is('enum')) {
      const derived: string[] = [];
      while (this.accept('#')) {
        this.expect('['); this.expect('derive'); this.expect('(');
        while (!this.is(')')) { derived.push(this.take().text); if (!this.accept(',')) break; }
        this.expect(')'); this.expect(']');
      }
      const keyword = this.expect('enum');
      if (!derived.includes('Clone') || !derived.includes('Copy')) refuse(T('请在 enum 前面加一行 #[derive(Clone, Copy)]。这一页不管值归谁。'), keyword);
      const { text: name, ...at } = this.name(T('枚举'));
      if (this.enums.has(name)) refuse(T('{#0} 已经声明过了。', name), at);
      this.expect('{');
      const variants: EnEnum['variants'] = [];
      while (!this.is('}')) {
        const variant = this.name(T('变体'));
        if (variants.some((other) => other.name === variant.text)) refuse(T('{#0} 已经声明过了。', variant.text), variant);
        const fields: EnType[] = [];
        if (this.accept('(')) { while (!this.is(')')) { fields.push(this.type()); if (!this.accept(',')) break; } this.expect(')'); }
        variants.push({ name: variant.text, fields });
        if (variants.length > EN_LIMITS.variants) refuse(T('一个枚举最多写 {#0} 种变体。', EN_LIMITS.variants), variant);
        if (!this.accept(',')) break;
      }
      this.expect('}');
      this.enums.set(name, { ...this.span(from), name, variants });
      return;
    }
    if (!this.accept('fn')) refuse(T('这里只能写 enum、use 或 fn。'), this.next);
    const { text: name, ...at } = this.name(T('函数'));
    if (name === 'println' || this.functions.some((other) => other.name === name) || (name === 'main' && this.prints)) refuse(T('{#0} 已经声明过了。', name), at);
    this.expect('(');
    const params: RawFunction['params'] = [];
    while (!this.is(')')) {
      const param = this.name(T('参数'));
      if (params.some((other) => other.name === param.text)) refuse(T('{#0} 已经声明过了。', param.text), param);
      this.expect(':');
      params.push({ name: param.text, type: this.type(), at: param });
      if (!this.accept(',')) break;
    }
    this.expect(')');
    if (name === 'main') {
      if (params.length) refuse(T('main 没有参数。'), at);
      this.expect('{');
      this.prints = [];
      while (!this.accept('}')) this.prints.push(this.print());
      return;
    }
    this.expect('->');
    const result = this.type();
    this.expect('{');
    const body = this.expression();
    this.expect('}');
    this.functions.push({ ...at, end: this.span(from).end, name, params, result, body });
  }
  private print() {
    const from = this.next;
    if (!this.accept('println')) return refuse(T('main 里只能写 println!。'), from);
    this.expect('!'); this.expect('(');
    const { text, kind } = this.next;
    if (kind !== 'string') return refuse(T('println! 的第一个参数要写成带引号的格式。'), this.next);
    const format = text.slice(1, -1);
    const at = this.take();
    const args: Raw[] = [];
    while (this.accept(',')) { if (this.is(')')) break; args.push(this.expression()); }
    this.expect(')'); this.expect(';');
    const holes = format.split('{}').length - 1;
    if (/[{}]/.test(format.replaceAll('{}', ''))) refuse(T('格式里只支持写成 {} 的空位。'), at);
    if (holes !== args.length) refuse(T('格式里的空位有 {#0} 个，后面的值有 {#1} 个。', holes, args.length), at);
    const span = this.span(from);
    return { ...span, format, args, text: this.source.slice(span.start, span.end) };
  }
  private type(): EnType {
    return this.deeper(() => {
      if (this.ampersand()) {
        const region = this.next;
        if (region.kind !== 'lifetime' || region.text !== "'static") return refuse(T("引用类型请写成 &'static T。这一页的引用都指着常量。"), region);
        this.at++;
        return { kind: 'ref', to: this.type() };
      }
      if (this.accept('(')) {
        const of: EnType[] = [];
        while (!this.is(')')) { of.push(this.type()); if (!this.accept(',')) break; }
        const close = this.expect(')');
        if (of.length < 2) refuse(T('元组至少要有两个值。'), close);
        return { kind: 'tuple', of };
      }
      const token = this.name(T('类型'));
      if (token.text === 'i32' || token.text === 'u8' || token.text === 'bool') return { kind: token.text };
      this.written.push({ name: token.text, at: token });
      return { kind: 'enum', name: token.text };
    });
  }

  /* ------------------------------------------------------- expressions */

  private expression(level = 0): Raw {
    if (level === LEVELS.length) return this.cast();
    const from = this.next;
    let left = this.expression(level + 1);
    while (this.is(...LEVELS[level]!)) {
      const op = this.take();
      if (level === 2 && left.kind === 'binary' && LEVELS[2]!.includes(left.op) && this.tokens[this.at - 2]!.text !== ')') refuse(T('比较不能连着写。'), op);
      left = { kind: 'binary', op: op.text, left, right: this.expression(level + 1), ...this.span(from) };
      left = { ...left, ...this.span(from) };
    }
    return left;
  }
  private cast(): Raw {
    const from = this.next;
    let of = this.unary();
    while (this.accept('as')) {
      const at = this.next;
      const to = this.type();
      if (!numberRange(to)) refuse(T('as 后面只能写 i32 或 u8。'), at);
      of = { kind: 'cast', of, to, ...this.span(from) };
    }
    return of;
  }
  private unary(): Raw {
    const from = this.next;
    if (this.ampersand()) return this.deeper(() => { const of = this.unary(); return { kind: 'borrow', of, ...this.span(from) }; });
    const kind = ({ '*': 'deref', '-': 'negate', '!': 'not' } as const)[from.text as '*'];
    if (kind && from.kind === 'sign') return this.deeper(() => { this.at++; const of = this.unary(); return { kind, of, ...this.span(from) }; });
    return this.atom();
  }
  private atom(): Raw {
    const from = this.next;
    return this.deeper(() => {
      if (from.kind === 'number') { this.at++; return { kind: 'const', value: this.integer(from), ...this.span(from) }; }
      if (this.is('true', 'false')) { this.at++; return { kind: 'const', value: from.text === 'true', ...this.span(from) }; }
      if (this.accept('match')) return this.match(from);
      if (this.accept('{')) { const inside = this.expression(); this.expect('}'); return inside; }
      if (this.accept('(')) {
        const of = [this.expression()];
        let comma = false;
        while (this.accept(',')) { comma = true; if (this.is(')')) break; of.push(this.expression()); }
        this.expect(')');
        if (comma && of.length === 1) refuse(T('元组至少要有两个值。'), this.span(from));
        return of.length === 1 ? { ...of[0]!, ...this.span(from) } : { kind: 'tuple', of, ...this.span(from) };
      }
      const token = this.name(T('变量或函数'));
      let found: Raw = { kind: 'name', name: token.text, ...this.span(from) };
      if (this.accept('::')) found = { kind: 'path', owner: token.text, name: this.name(T('变体')).text, ...this.span(from) };
      if (this.accept('(')) {
        const args: Raw[] = [];
        while (!this.is(')')) { args.push(this.expression()); if (!this.accept(',')) break; }
        this.expect(')');
        found = { kind: 'call', of: found, args, ...this.span(from) };
      }
      return found;
    });
  }
  private integer(token: Token): number {
    const value = Number(token.text);
    if (value > 2 ** 31) refuse(T('整数 {#0} 太大了。', token.text), token);
    return value;
  }
  private match(from: Token): Raw {
    const of = this.expression();
    this.expect('{');
    const arms: (Raw & { kind: 'match' })['arms'] = [];
    while (!this.is('}')) {
      const start = this.next;
      this.accept('|');
      const pattern = this.pattern();
      const guard = this.accept('if') ? this.expression() : undefined;
      const text = this.source.slice(start.start, this.tokens[this.at - 1]!.end).replace(/\s+/g, ' ');
      this.expect('=>');
      const braces = this.is('{');
      const body = this.expression();
      arms.push({ pattern, ...(guard && { guard }), body, text });
      if (arms.length > EN_LIMITS.arms) refuse(T('一个 match 最多写 {#0} 个分支。', EN_LIMITS.arms), start);
      if (!this.accept(',') && !braces && !this.is('}')) refuse(T('两个分支之间要用逗号隔开。'), this.next);
    }
    const { line } = this.expect('}');
    return { kind: 'match', of, arms, endLine: line, ...this.span(from) };
  }

  /* ---------------------------------------------------------- patterns */

  private pattern(): RawPattern {
    const from = this.next;
    const of = [this.single()];
    while (this.accept('|')) of.push(this.single());
    return of.length === 1 ? of[0]! : { kind: 'or', of, ...this.span(from) };
  }
  private bound(): number {
    const minus = this.accept('-');
    const token = this.next;
    if (token.kind !== 'number') return refuse(T('这里要写一个整数。'), token);
    this.at++;
    return minus ? -this.integer(token) : this.integer(token);
  }
  private single(): RawPattern {
    const from = this.next;
    return this.deeper((): RawPattern => {
      if (this.ampersand()) return { kind: 'borrow', of: this.single(), ...this.span(from) };
      if (this.is('true', 'false')) { this.at++; return { kind: 'const', value: from.text === 'true', ...this.span(from) }; }
      if (this.accept('..=')) return { kind: 'range', high: this.bound(), inclusive: true, ...this.span(from) };
      if (this.accept('..')) return { kind: 'range', high: this.bound(), inclusive: false, ...this.span(from) };
      if (from.kind === 'number' || this.is('-')) {
        const low = this.bound();
        if (this.accept('..=')) return { kind: 'range', low, high: this.bound(), inclusive: true, ...this.span(from) };
        if (!this.accept('..')) return { kind: 'const', value: low, ...this.span(from) };
        return this.next.kind === 'number' || this.is('-') ? { kind: 'range', low, high: this.bound(), inclusive: false, ...this.span(from) } : { kind: 'range', low, inclusive: true, ...this.span(from) };
      }
      if (this.accept('(')) {
        const of = [this.pattern()];
        let comma = false;
        while (this.accept(',')) { comma = true; if (this.is(')')) break; of.push(this.pattern()); }
        this.expect(')');
        if (comma && of.length === 1) refuse(T('元组至少要有两个值。'), this.span(from));
        return of.length === 1 ? { ...of[0]!, ...this.span(from) } : { kind: 'tuple', of, ...this.span(from) };
      }
      if (this.is('_')) { this.at++; return { kind: 'any', ...this.span(from) }; }
      const token = this.name(T('变量或变体'));
      if (this.accept('@')) return { kind: 'name', name: token.text, of: this.single(), ...this.span(from) };
      const owner = this.accept('::') ? token.text : undefined;
      const name = owner ? this.name(T('变体')).text : token.text;
      if (this.accept('(')) {
        const fields: RawPattern[] = [];
        while (!this.is(')')) { fields.push(this.pattern()); if (!this.accept(',')) break; }
        this.expect(')');
        return { kind: 'path', ...(owner && { owner }), name, fields, ...this.span(from) };
      }
      return owner ? { kind: 'path', owner, name, ...this.span(from) } : { kind: 'name', name, ...this.span(from) };
    });
  }
}

/* ------------------------------------------------------------------- types */

const INT: EnType = { kind: 'i32' };
const BOOL: EnType = { kind: 'bool' };
export const typeName = (type: EnType): string => type.kind === 'enum' ? type.name : type.kind === 'tuple' ? `(${type.of.map(typeName).join(', ')})` : type.kind === 'ref' ? `&'static ${typeName(type.to)}` : type.kind;
export const sameType = (left: EnType, right: EnType): boolean => typeName(left) === typeName(right);
const at = ({ line, start, end }: EnSpan): EnSpan => ({ line, start, end });
type Names = Map<string, EnType>;

class Checker {
  readonly matches: EnMatch[] = [];
  private inside = '';
  constructor(private parser: Parser, private source: string) {}

  function(raw: RawFunction): EnFunction {
    this.inside = raw.name;
    const names: Names = new Map(raw.params.map(({ name, type }) => [name, type]));
    return { ...at(raw), name: raw.name, params: raw.params.map(({ name, type }) => ({ name, type })), result: raw.result, body: this.expression(raw.body, names, raw.result) };
  }
  print(raw: EnSpan & { format: string; args: Raw[]; text: string }): EnPrint {
    this.inside = 'main';
    const args = raw.args.map((arg) => {
      const found = this.expression(arg, new Map());
      let { type } = found;
      while (type.kind === 'ref') type = type.to;
      if (!numberRange(type) && type.kind !== 'bool') refuse(T('{#0} 不能直接打印，这里只能打印整数和 bool。', typeName(found.type)), arg);
      return found;
    });
    return { ...at(raw), format: raw.format, args, text: raw.text };
  }

  private variant(name: string, owner: string | undefined, span: EnSpan): { name: string; index: number } | undefined {
    if (owner) {
      const found = this.parser.enums.get(owner);
      if (!found) return refuse(T('没有叫 {#0} 的类型。', owner), span);
      const index = found.variants.findIndex((one) => one.name === name);
      return index < 0 ? refuse(T('{#0} 没有变体 {#1}。', owner, name), span) : { name: owner, index };
    }
    for (const imported of this.parser.imports.keys()) {
      const index = this.parser.enums.get(imported)!.variants.findIndex((one) => one.name === name);
      if (index >= 0) return { name: imported, index };
    }
    return undefined;
  }

  /** `want` guides the types of numbers. `&&T` is passed where `&T` is asked for, as Rust does. */
  private expression(raw: Raw, names: Names, want?: EnType): EnExpr {
    let found = this.untold(raw, names, want);
    if (want && !sameType(found.type, want)) {
      const start = found.type;
      while (found.type.kind === 'ref' && found.type.to.kind === 'ref' && !sameType(found.type, want)) found = { ...at(raw), kind: 'deref', of: found, type: found.type.to };
      if (!sameType(found.type, want)) refuse(T('这里要一个 {#0}，写的是 {#1}。', typeName(want), typeName(start)), raw);
    }
    return found;
  }
  private untold(raw: Raw, names: Names, want?: EnType): EnExpr {
    const span = at(raw);
    switch (raw.kind) {
      case 'const': {
        if (typeof raw.value === 'boolean') return { ...span, kind: 'const', value: raw.value, type: BOOL };
        return this.number(raw.value, want, span);
      }
      case 'name': {
        const type = names.get(raw.name);
        if (type) return { ...span, kind: 'name', name: raw.name, type };
        const variant = this.variant(raw.name, undefined, span);
        return variant ? this.construct(variant, [], names, span) : refuse(T('没有叫 {#0} 的变量。', raw.name), raw);
      }
      case 'path': return this.construct(this.variant(raw.name, raw.owner, span)!, [], names, span);
      case 'call': {
        const { of } = raw;
        const variant = of.kind === 'path' ? this.variant(of.name, of.owner, of) : of.kind === 'name' ? this.variant(of.name, undefined, of) : undefined;
        if (variant) return this.construct(variant, raw.args, names, span);
        const called = of.kind === 'name' ? this.parser.functions.find(({ name }) => name === of.name) : undefined;
        if (!called) return refuse(T('没有叫 {#0} 的函数。', of.kind === 'name' ? of.name : ''), of);
        if (called.params.length !== raw.args.length) refuse(T('{#0} 要 {#1} 个参数，这里给了 {#2} 个。', called.name, called.params.length, raw.args.length), raw);
        return { ...span, kind: 'call', name: called.name, args: raw.args.map((arg, index) => this.expression(arg, names, called.params[index]!.type)), type: called.result };
      }
      case 'tuple': {
        const wanted = want?.kind === 'tuple' && want.of.length === raw.of.length ? want.of : undefined;
        const of = raw.of.map((one, index) => this.expression(one, names, wanted?.[index]));
        return { ...span, kind: 'tuple', of, type: { kind: 'tuple', of: of.map(({ type }) => type) } };
      }
      case 'borrow': {
        const of = this.expression(raw.of, names, want?.kind === 'ref' ? want.to : undefined);
        if (!this.constant(raw.of)) refuse(T('& 后面只能写常量：离开这个函数以后，临时算出来的值就没了，引用不能指着它。'), raw);
        return { ...span, kind: 'borrow', of, type: { kind: 'ref', to: of.type } };
      }
      case 'deref': {
        const of = this.expression(raw.of, names);
        return of.type.kind === 'ref' ? { ...span, kind: 'deref', of, type: of.type.to } : refuse(T('{#0} 不是引用，不能在前面写 *。', typeName(of.type)), raw);
      }
      case 'negate': {
        if (raw.of.kind === 'const' && typeof raw.of.value === 'number') return this.number(-raw.of.value, want, span);
        const of = this.expression(raw.of, names, INT);
        return { ...span, kind: 'negate', of, type: INT };
      }
      case 'not': return { ...span, kind: 'not', of: this.expression(raw.of, names, BOOL), type: BOOL };
      case 'cast': {
        const of = this.expression(raw.of, names);
        if (!numberRange(of.type) && of.type.kind !== 'bool') refuse(T('{#0} 不能用 as 变成整数。', typeName(of.type)), raw.of);
        return { ...span, kind: 'cast', of, type: raw.to };
      }
      case 'binary': {
        if (raw.op === '&&' || raw.op === '||') return { ...span, kind: 'binary', op: raw.op, left: this.expression(raw.left, names, BOOL), right: this.expression(raw.right, names, BOOL), type: BOOL };
        const arithmetic = ['+', '-', '*'].includes(raw.op);
        // A bare number takes the type of the other side.
        const bare = (one: Raw): boolean => (one.kind === 'const' && typeof one.value === 'number') || (one.kind === 'negate' && bare(one.of)) || (one.kind === 'binary' && ['+', '-', '*'].includes(one.op) && bare(one.left) && bare(one.right));
        const hint = arithmetic && want && numberRange(want) ? want : undefined;
        const first = bare(raw.left) ? this.expression(raw.right, names, hint) : this.expression(raw.left, names, hint);
        const [left, right] = bare(raw.left) ? [this.expression(raw.left, names, first.type), first] : [first, this.expression(raw.right, names, first.type)];
        if (!numberRange(left.type) && (arithmetic || left.type.kind !== 'bool')) refuse(T('{#0} 不能用 {#1} 运算。', typeName(left.type), raw.op), raw);
        return { ...span, kind: 'binary', op: raw.op, left, right, type: arithmetic ? left.type : BOOL };
      }
      case 'match': return this.match(raw, names, want);
    }
  }
  private number(value: number, want: EnType | undefined, span: EnSpan): EnExpr {
    const type = want && numberRange(want) ? want : INT;
    this.fits(value, type, span);
    return { ...span, kind: 'const', value, type };
  }
  private fits(value: number, type: EnType, span: EnSpan) {
    const [low, high] = numberRange(type)!;
    if (value < low || value > high) refuse(T('{#0} 装不下 {#1}。', typeName(type), value), span);
  }
  private constant(raw: Raw): boolean {
    switch (raw.kind) {
      case 'const': return true;
      case 'negate': return raw.of.kind === 'const';
      case 'borrow': return this.constant(raw.of);
      case 'path': return true;
      case 'name': return this.variant(raw.name, undefined, raw) !== undefined;
      case 'tuple': return raw.of.every((one) => this.constant(one));
      case 'call': return (raw.of.kind === 'path' || (raw.of.kind === 'name' && this.variant(raw.of.name, undefined, raw.of) !== undefined)) && raw.args.every((arg) => this.constant(arg));
      default: return false;
    }
  }
  private construct({ name, index }: { name: string; index: number }, args: Raw[], names: Names, span: EnSpan): EnExpr {
    const { fields, name: called } = this.parser.enums.get(name)!.variants[index]!;
    if (fields.length !== args.length) refuse(T('{#0} 要 {#1} 个值，这里给了 {#2} 个。', called, fields.length, args.length), span);
    return { ...span, kind: 'variant', name, index, args: args.map((arg, number) => this.expression(arg, names, fields[number]!)), type: { kind: 'enum', name } };
  }

  private match(raw: Raw & { kind: 'match' }, names: Names, want?: EnType): EnExpr {
    const of = this.expression(raw.of, names);
    const text = (one: EnSpan) => this.source.slice(one.start, one.end).replace(/\s+/g, ' ');
    const found: EnMatch = {
      ...at(raw), number: this.matches.length + 1, function: this.inside, type: of.type, of, arms: [], endLine: raw.endLine, valid: of.kind !== 'deref',
      name: text(raw.of), ...(raw.of.kind === 'tuple' && { names: raw.of.of.map(text) }),
    };
    if (this.matches.length >= EN_LIMITS.matches) refuse(T('最多写 {#0} 个 match。', EN_LIMITS.matches), raw);
    this.matches.push(found);
    let type = want;
    for (const arm of raw.arms) {
      const bound: Names = new Map();
      const pattern = this.pattern(arm.pattern, of.type, false, bound);
      const inner: Names = new Map([...names, ...bound]);
      const guard = arm.guard && this.expression(arm.guard, inner, BOOL);
      const body = this.expression(arm.body, inner, type);
      type ??= body.type;
      found.arms.push({ line: arm.pattern.line, start: arm.pattern.start, end: arm.pattern.end, pattern, ...(guard && { guard }), body, text: arm.text });
    }
    if (!type) return refuse(T('没有分支的 match 算不出类型，请把它写成函数的返回值。'), raw);
    return { ...at(raw), kind: 'match', match: found, type };
  }

  /** `through`: a dereference that nobody wrote came before, so names are references to the parts. */
  private pattern(raw: RawPattern, type: EnType, through: boolean, bound: Names): EnPattern {
    const span = at(raw);
    const bind = (name: string) => {
      if (bound.has(name)) refuse(T('{#0} 在一个模式里写了两次。', name), raw);
      bound.set(name, through ? { kind: 'ref', to: type } : type);
    };
    if (raw.kind === 'any') return { ...span, kind: 'any' };
    if (raw.kind === 'or') {
      const before = new Map(bound);
      let first: Names | undefined;
      const of = raw.of.map((one) => {
        const own: Names = new Map(before);
        const pattern = this.pattern(one, type, through, own);
        if (first) {
          for (const name of new Set([...first.keys(), ...own.keys()])) {
            const [left, right] = [first.get(name), own.get(name)];
            if (!left || !right) refuse(T('用 | 隔开的每一种写法都要有变量 {#0}。', name), one);
            else if (!sameType(left, right)) refuse(T('{#0} 在 | 两边的类型不同。', name), one);
          }
        }
        first ??= own;
        return pattern;
      });
      for (const [name, one] of first!) bound.set(name, one);
      return { ...span, kind: 'or', of };
    }
    if (raw.kind === 'name') {
      const variant = raw.of ? undefined : this.variant(raw.name, undefined, span);
      if (!variant) {
        let inner = type;
        while (inner.kind === 'ref') inner = inner.to;
        // rustc: E0170, an error by default.
        if (!raw.of && inner.kind === 'enum' && this.parser.enums.get(inner.name)!.variants.some(({ name, fields }) => name === raw.name && !fields.length)) {
          refuse(T('这里的 {#0} 是一个新变量，什么都能匹配。要指变体，请写 {#1}::{#0}，或者在前面加 use {#1}::*;', raw.name, inner.name), raw);
        }
        bind(raw.name);
        return raw.of ? { ...span, kind: 'named', name: raw.name, of: this.pattern(raw.of, type, through, bound) } : { ...span, kind: 'any', name: raw.name };
      }
    }
    if (raw.kind === 'borrow') {
      if (through) return refuse(T('外面已经自动解过一次引用，这里不用再写 &。'), raw);
      if (type.kind !== 'ref') return refuse(T('这个模式和 {#0} 对不上。', typeName(type)), raw);
      return { ...span, kind: 'case', head: { kind: 'ref' }, fields: [this.pattern(raw.of, type.to, false, bound)] };
    }
    if (type.kind === 'ref') return { ...span, kind: 'case', head: { kind: 'ref' }, fields: [this.pattern(raw, type.to, true, bound)], implicit: true };
    const wrong = () => refuse(T('这个模式和 {#0} 对不上。', typeName(type)), raw);
    if (raw.kind === 'const') {
      if (typeof raw.value === 'boolean') return type.kind === 'bool' ? { ...span, kind: 'case', head: { kind: 'bool', value: raw.value }, fields: [] } : wrong();
      if (!numberRange(type)) return wrong();
      this.fits(raw.value, type, span);
      return { ...span, kind: 'case', head: { kind: 'range', low: raw.value, high: raw.value }, fields: [] };
    }
    if (raw.kind === 'range') {
      const limits = numberRange(type);
      if (!limits) return wrong();
      const low = raw.low ?? limits[0];
      const high = raw.high === undefined ? limits[1] : raw.inclusive ? raw.high : raw.high - 1;
      if (raw.low !== undefined) this.fits(raw.low, type, span);
      if (raw.high !== undefined) this.fits(raw.high, type, span);
      if (low > high) refuse(T('这个范围是空的。'), raw);
      return { ...span, kind: 'case', head: { kind: 'range', low, high }, fields: [] };
    }
    if (raw.kind === 'tuple') {
      if (type.kind !== 'tuple' || type.of.length !== raw.of.length) return wrong();
      return { ...span, kind: 'case', head: { kind: 'tuple' }, fields: raw.of.map((one, index) => this.pattern(one, type.of[index]!, through, bound)) };
    }
    const [name, owner, given] = raw.kind === 'path' ? [raw.name, raw.owner, raw.fields ?? []] : [raw.name, undefined, []];
    const variant = this.variant(name, owner, span) ?? refuse(T('没有叫 {#0} 的变体。', name), raw);
    if (type.kind !== 'enum' || type.name !== variant.name) return wrong();
    const { fields } = this.parser.enums.get(type.name)!.variants[variant.index]!;
    if (fields.length !== given.length) refuse(T('{#0} 要 {#1} 个值，这里给了 {#2} 个。', name, fields.length, given.length), raw);
    return { ...span, kind: 'case', head: { kind: 'variant', index: variant.index }, fields: given.map((one, index) => this.pattern(one, fields[index]!, through, bound)) };
  }
}

/** An enum that holds itself without a reference would need endless memory. */
function endless(enums: Map<string, EnEnum>): EnEnum | undefined {
  const reaches = (type: EnType, target: string, seen: Set<string>): boolean => {
    if (type.kind === 'tuple') return type.of.some((one) => reaches(one, target, seen));
    if (type.kind !== 'enum') return false;
    if (type.name === target) return true;
    if (seen.has(type.name)) return false;
    seen.add(type.name);
    return enums.get(type.name)!.variants.some(({ fields }) => fields.some((field) => reaches(field, target, seen)));
  };
  return [...enums.values()].find(({ name, variants }) => variants.some(({ fields }) => fields.some((field) => reaches(field, name, new Set()))));
}

export function readEnums(source: string): { ok: true; program: EnProgram } | { ok: false; issue: EnIssue } {
  try {
    if (source.length > EN_LIMITS.source) refuse(T('程序太长，请限制在 {#0} 个字符以内。', EN_LIMITS.source), { start: EN_LIMITS.source, end: source.length });
    const parser = new Parser(tokenize(source), source);
    parser.program();
    const round = endless(parser.enums);
    if (round) refuse(T("{#0} 直接装着自己，要无限大的内存。请在中间加一层 &'static。", round.name), round);
    const checker = new Checker(parser, source);
    const functions = new Map(parser.functions.map((raw) => [raw.name, checker.function(raw)]));
    const prints = parser.prints!.map((raw) => checker.print(raw));
    return { ok: true, program: { source, lines: source.replace(/\n$/, '').split('\n'), enums: parser.enums, functions, matches: checker.matches, prints } };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, issue: error.issue };
    throw error;
  }
}
