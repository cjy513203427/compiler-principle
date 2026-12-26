import { T } from '../i18n';

/**
 * The input of the labs on ownership and borrowing: a small Rust. Structs, `impl Drop`, functions, places such as `p.a` and
 * `*r`, borrows, `if`, `while`, `loop`. The reader turns each function into a small MIR (middle IR), the form in which rustc
 * and Rattle check moves and borrows: basic blocks, one place written at a time, and a `drop` wherever a variable goes out of
 * scope. A panic aborts in Rattle, so calls have no second exit for unwinding here and don't end a block.
 */

export type RsType =
  | { kind: 'int' | 'bool' | 'str' | 'unit' | 'never' }
  | { kind: 'struct'; name: string; regions: string[] }
  /** `region` is empty where the program leaves the lifetime out. */
  | { kind: 'ref'; mutable: boolean; region: string; to: RsType };
export type RsSpan = { line: number; start: number; end: number };
export type RsStruct = RsSpan & {
  name: string; tuple: boolean; regions: string[]; fields: { name: string; type: RsType }[];
  /** `#[derive(Drop)]` is Rattle's; in Rust every struct behaves as if it had one. */
  derives: boolean; hasDrop: boolean;
};
/** A step is the number of a field, or `*` for what a reference points to. */
export type RsPlace = { local: number; path: (number | '*')[] };
export type RsValue = number | boolean | string | null;
export type RsOperand = RsSpan & ({ kind: 'copy' | 'move'; place: RsPlace; /** A `&T` that is lent on: only what it points to is read. */ lent?: boolean } | { kind: 'const'; value: RsValue; type: RsType });
export type RsRvalue =
  | { kind: 'use'; of: RsOperand }
  | { kind: 'ref'; mutable: boolean; of: RsPlace; /** Written by the compiler, as for an argument `p` of type `&mut T`. */ implicit?: boolean; /** Lent to an argument like that, a `&mut` counts as lent for reading until the call. */ reserved?: boolean }
  | { kind: 'struct'; name: string; fields: RsOperand[] }
  | { kind: 'binary'; op: string; left: RsOperand; right: RsOperand }
  | { kind: 'not' | 'negate'; of: RsOperand };
export type RsDropReason = 'scope' | 'assign' | 'discard';
export type RsStatement = RsSpan & (
  | { kind: 'assign'; to: RsPlace; value: RsRvalue }
  | { kind: 'call'; name: string; args: RsOperand[]; to: RsPlace }
  | { kind: 'drop'; place: RsPlace; why: RsDropReason; id: number; /** On the way out of a loop or a function; several exits may share it. */ exit?: boolean }
  | { kind: 'print'; format: string; args: RsOperand[] }
  /** A pattern that names every field takes the struct apart. In Rattle that uses the struct up. */
  | { kind: 'unpack'; place: RsPlace }
  | { kind: 'live'; local: number }
  /** After `let x = if .. { .. } else { .. }` the value has to be good, even if nothing uses it. */
  | { kind: 'seen'; local: number }
  | { kind: 'dead'; local: number; exit?: boolean });
export type RsEnd = RsSpan & (
  | { kind: 'goto'; to: number; /** Written for `return`, `break` or `continue`. */ exit?: boolean }
  | { kind: 'branch'; test: RsOperand; yes: number; no: number }
  | { kind: 'return' }
  | { kind: 'stop' });
export type RsBlock = { statements: RsStatement[]; end: RsEnd };
export type RsLocal = RsSpan & { name: string; label: string; type: RsType; mutable: boolean; role: 'result' | 'parameter' | 'variable' | 'temporary'; /** Its lifetimes are written in the program. */ declared?: boolean; /** A constant that is lent lives in the data of the program. */ fixed?: boolean; /** A temporary that `let r = &mut f();` keeps as long as r: the number of r. */ keeper?: number };
/** What is wrong whatever the paths look like. */
export type RsFault = RsSpan & { local: number; code: 'E0505' | 'E0507' | 'E0509' | 'E0594' | 'E0596'; place: string; type?: string };
export type RsFunction = RsSpan & {
  name: string; regions: string[]; outlives: [string, string][]; params: { name: string; type: RsType }[]; result: RsType;
  locals: RsLocal[]; blocks: RsBlock[]; faults: RsFault[];
};
export type RsProgram = { source: string; lines: string[]; structs: Map<string, RsStruct>; functions: Map<string, RsFunction>; answers: boolean[] };
export type RsIssue = { message: string; start: number; end: number };

export const RS_LIMITS = { source: 2000, integer: 1_000_000, nesting: 30, blocks: 200, answers: 20 };
const KEYWORDS = ['struct', 'impl', 'for', 'fn', 'let', 'mut', 'if', 'else', 'while', 'loop', 'break', 'continue', 'return', 'true', 'false', 'match', 'enum',
  'trait', 'type', 'use', 'pub', 'mod', 'const', 'static', 'ref', 'move', 'async', 'await', 'unsafe', 'where', 'in', 'as', 'dyn', 'crate', 'super', 'extern'];
const BUILTIN = ['ask', 'drop', 'println'];

class Refusal extends Error {
  constructor(public issue: RsIssue) { super(issue.message); }
}
const refuse = (message: string, at: { start: number; end: number }): never => {
  throw new Refusal({ message, start: at.start, end: Math.max(at.end, at.start + 1) });
};

/* ------------------------------------------------------------------ tokens */

type Token = RsSpan & { text: string; kind: 'name' | 'number' | 'string' | 'lifetime' | 'sign' | 'end' };
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  let line = 1;
  while (at < source.length) {
    const rest = source.slice(at);
    const blank = /^(?:\s+|\/\/[^\n]*)/.exec(rest);
    if (blank) { line += blank[0].split('\n').length - 1; at += blank[0].length; continue; }
    const found = /^(?:[A-Za-z_]\w*|\d+|"[^"\\\n]*"|'[a-z_]\w*|->|::|\.\.|<=|>=|==|!=|&&|\|\||\+=|-=|\*=|[-+*<>=!(){}[\],;:.&#])/.exec(rest);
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

/* -------------------------------------------------------------------- tree */

type Expr = RsSpan & (
  | { kind: 'const'; value: RsValue; type: RsType }
  | { kind: 'name'; name: string }
  | { kind: 'field'; of: Expr; name: string }
  | { kind: 'deref'; of: Expr }
  | { kind: 'borrow'; mutable: boolean; of: Expr }
  | { kind: 'call'; name: string; args: Expr[] }
  | { kind: 'struct'; name: string; fields: { name: string; value: Expr; at: RsSpan }[] }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'not' | 'negate'; of: Expr }
  | { kind: 'if'; test: Expr; yes: Block; no?: Block }
  | { kind: 'block'; body: Block });
type Pattern = RsSpan & (
  | { kind: 'name'; name: string; mutable: boolean }
  | { kind: 'any' }
  | { kind: 'struct'; name: string; fields: { name: string; of: Pattern }[]; rest: boolean });
type Statement = RsSpan & (
  | { kind: 'let'; pattern: Pattern; type?: RsType; value?: Expr }
  | { kind: 'assign'; to: Expr; op: string; value: Expr }
  | { kind: 'expression'; value: Expr }
  | { kind: 'print'; format: string; args: Expr[] }
  | { kind: 'while'; test: Expr; body: Block }
  | { kind: 'loop'; body: Block }
  | { kind: 'return'; value?: Expr }
  | { kind: 'break' | 'continue' });
type Block = RsSpan & { statements: Statement[]; tail?: Expr };
type Item = RsSpan & { name: string; at: RsSpan; regions: string[]; outlives: [string, string][]; params: { name: string; mutable: boolean; type: RsType; at: RsSpan }[]; result: RsType; body: Block; owner?: string };

const INT: RsType = { kind: 'int' };
const BOOL: RsType = { kind: 'bool' };
const STR: RsType = { kind: 'str' };
const UNIT: RsType = { kind: 'unit' };
const NEVER: RsType = { kind: 'never' };
const LEVELS = [['||'], ['&&'], ['==', '!=', '<', '<=', '>', '>='], ['+', '-'], ['*']];

class Parser {
  private at = 0;
  private depth = 0;
  readonly structs = new Map<string, RsStruct>();
  readonly items: Item[] = [];
  private written: { name: string; at: RsSpan; regions: number }[] = [];
  private lifetimes: { name: string; at: RsSpan }[] = [];
  constructor(private tokens: Token[]) {}

  private get next() { return this.tokens[this.at]!; }
  private is(...texts: string[]) { return this.next.kind !== 'end' && this.next.kind !== 'string' && texts.includes(this.next.text); }
  private take() { return this.tokens[this.at++]!; }
  private accept(text: string) { if (!this.is(text)) return false; this.at++; return true; }
  private show(token: Token) { return token.kind === 'end' ? T('程序的结尾') : token.text; }
  private expect(text: string) {
    if (!this.is(text)) refuse(T('这里要写 {#0}，现在是 {#1}。', text, this.show(this.next)), this.next);
    return this.take();
  }
  private name(what: string) {
    const token = this.next;
    if (token.kind !== 'name' || KEYWORDS.includes(token.text)) refuse(T('这里要写{#0}，现在是 {#1}。', what, this.show(token)), token);
    return this.take();
  }
  private span(from: RsSpan): RsSpan { return { line: from.line, start: from.start, end: this.tokens[this.at - 1]!.end }; }
  private nested<X>(inside: () => X): X {
    if (++this.depth > RS_LIMITS.nesting) refuse(T('花括号和圆括号套得太深。'), this.next);
    const result = inside();
    this.depth--;
    return result;
  }
  private list<X>(close: string, one: () => X): X[] {
    const all: X[] = [];
    while (!this.is(close)) { all.push(one()); if (!this.accept(',')) break; }
    this.expect(close);
    return all;
  }

  program() {
    while (this.next.kind !== 'end') this.item();
    for (const { name, at, regions } of this.written) {
      const found = this.structs.get(name);
      if (!found) refuse(T('没有叫 {#0} 的类型。这里能写 i32、bool、&\'static str、引用和自己声明的 struct。', name), at);
      else if (regions && regions !== found.regions.length) refuse(T('{#0} 的生命周期参数个数不对。', name), at);
    }
    for (const struct of this.structs.values()) for (const { name, type } of struct.fields) if (positions(this.structs, type).includes('')) refuse(T('字段 {#0} 里的引用要写出生命周期，例如 struct {#1}<\'a>。', name, struct.name), struct);
    for (const { name, params, result, at } of this.items) {
      const lent = params.flatMap(({ type }) => positions(this.structs, type));
      if (positions(this.structs, result).includes('') && lent.length !== 1) refuse(T('{#0} 返回的引用从哪里借来？参数里不是正好有一个生命周期，要写出来。', name), at);
    }
  }

  private item() {
    const from = this.next;
    let derives = false;
    if (this.accept('#')) {
      this.expect('[');
      const name = this.name(T('属性的名字'));
      this.expect('(');
      const what = this.list(')', () => this.name(T('属性的名字')));
      if (name.text !== 'derive' || what.some(({ text }) => text !== 'Drop')) refuse(T('属性只认得 #[derive(Drop)]。'), { start: from.start, end: this.tokens[this.at - 1]!.end });
      this.expect(']');
      derives = true;
      if (!this.is('struct')) refuse(T('#[derive(Drop)] 后面要跟一个 struct。'), this.next);
    }
    if (this.is('struct')) this.struct(from, derives);
    else if (this.is('impl')) this.impl();
    else if (this.is('fn')) this.function();
    else refuse(T('这里要写 struct、impl 或 fn，现在是 {#0}。', this.show(this.next)), this.next);
  }
  private regions(): { regions: string[]; outlives: [string, string][] } {
    const regions: string[] = [];
    const outlives: [string, string][] = [];
    if (this.accept('<')) this.list('>', () => {
      const token = this.next;
      if (token.kind !== 'lifetime' || ["'static", "'_"].includes(token.text)) refuse(T('尖括号里只能写生命周期，例如 \'a。'), token);
      this.take();
      regions.push(token.text);
      if (this.accept(':')) do { const longer = this.next; if (longer.kind !== 'lifetime') refuse(T('尖括号里只能写生命周期，例如 \'a。'), longer); outlives.push([token.text, this.take().text]); } while (this.accept('+'));
    });
    return { regions, outlives };
  }
  private struct(from: RsSpan, derives: boolean) {
    this.take();
    const name = this.name(T('类型的名字'));
    if (this.structs.has(name.text)) refuse(T('{#0} 声明了两次。', name.text), name);
    const { regions } = this.regions();
    const fields: RsStruct['fields'] = [];
    const tuple = !this.is('{');
    if (this.accept('{')) this.list('}', () => {
      const field = this.name(T('字段的名字'));
      if (fields.some((other) => other.name === field.text)) refuse(T('{#0} 声明了两次。', field.text), field);
      this.expect(':');
      fields.push({ name: field.text, type: this.type() });
    });
    else {
      if (this.accept('(')) this.list(')', () => { fields.push({ name: String(fields.length), type: this.type() }); });
      this.expect(';');
    }
    this.known(regions);
    this.structs.set(name.text, { ...this.span(from), name: name.text, tuple, regions, fields, derives, hasDrop: false });
  }
  private impl() {
    const from = this.take();
    this.regions();
    const trait = this.next;
    if (trait.text !== 'Drop') refuse(T('这里只能写 impl Drop for 类型。'), trait);
    this.take();
    this.expect('for');
    const token = this.name(T('类型的名字'));
    if (this.accept('<')) this.list('>', () => this.take());
    const type = this.structs.get(token.text);
    if (!type) return refuse(T('{#0} 要先用 struct 声明，再写 impl Drop。', token.text), token);
    if (type.hasDrop || type.derives) refuse(T('{#0} 已经有 Drop 了。', token.text), token);
    this.expect('{');
    this.expect('fn');
    const method = this.next;
    if (method.text !== 'drop') refuse(T('impl Drop 里只有一个函数：fn drop(&mut self)。'), method);
    this.take();
    this.expect('('); this.expect('&'); this.expect('mut');
    const self = this.expect('self');
    this.expect(')');
    const body = this.block();
    this.expect('}');
    type.hasDrop = true;
    this.known(type.regions);
    this.items.push({ ...this.span(from), at: token, name: `${token.text}::drop`, regions: [], outlives: [], result: UNIT, body, owner: token.text,
      params: [{ name: 'self', mutable: false, at: self, type: { kind: 'ref', mutable: true, region: '', to: { kind: 'struct', name: token.text, regions: type.regions.map(() => '') } } }] });
  }
  private function() {
    const from = this.take();
    const name = this.name(T('函数的名字'));
    if (BUILTIN.includes(name.text)) refuse(T('{#0} 是已经有的函数，换一个名字。', name.text), name);
    if (this.items.some((item) => item.name === name.text)) refuse(T('{#0} 声明了两次。', name.text), name);
    const { regions, outlives } = this.regions();
    this.expect('(');
    const params: Item['params'] = [];
    this.list(')', () => {
      const mutable = this.accept('mut');
      const at = this.name(T('参数的名字'));
      if (params.some((other) => other.name === at.text && at.text !== '_')) refuse(T('{#0} 声明了两次。', at.text), at);
      this.expect(':');
      params.push({ name: at.text, mutable, at, type: this.type() });
    });
    const result = this.accept('->') ? this.type() : UNIT;
    const body = this.block();
    this.known(regions);
    this.items.push({ ...this.span(from), at: name, name: name.text, regions, outlives, params, result, body });
  }
  /** Every lifetime that was written since the last call has to be declared, or be 'static. */
  private known(regions: string[]) {
    for (const { name, at } of this.lifetimes) if (name !== "'static" && !regions.includes(name)) refuse(T('没有声明生命周期 {#0}。', name), at);
    this.lifetimes = [];
  }
  /** A lifetime in a type. `'_` is the same as leaving it out. */
  private lifetime(): string {
    const token = this.take();
    if (token.text === "'_") return '';
    this.lifetimes.push({ name: token.text, at: token });
    return token.text;
  }
  private type(): RsType {
    this.apart();
    const token = this.next;
    if (this.accept('(')) { this.expect(')'); return UNIT; }
    if (this.accept('&')) {
      const region = this.next.kind === 'lifetime' ? this.lifetime() : '';
      const mutable = this.accept('mut');
      if (!mutable && this.is('str')) { this.take(); if (region !== "'static") refuse(T('字符串的类型要写成 &\'static str。'), token); return STR; }
      return this.nested((): RsType => ({ kind: 'ref', mutable, region, to: this.type() }));
    }
    const name = this.name(T('类型'));
    if (name.text === 'i32') return INT;
    if (name.text === 'bool') return BOOL;
    const regions: string[] = [];
    if (this.accept('<')) this.list('>', () => { if (this.next.kind !== 'lifetime') refuse(T('尖括号里只能写生命周期，例如 \'a。'), this.next); regions.push(this.lifetime()); });
    this.written.push({ name: name.text, at: name, regions: regions.length });
    return { kind: 'struct', name: name.text, regions };
  }

  /* ----------------------------------------------------------- statements */

  private block(): Block {
    const from = this.expect('{');
    return this.nested(() => {
      const statements: Statement[] = [];
      let tail: Expr | undefined;
      while (!this.is('}')) {
        if (this.next.kind === 'end') refuse(T('这里要写 {#0}，现在是 {#1}。', '}', this.show(this.next)), this.next);
        if (this.accept(';')) continue;
        const found = this.statement();
        if ('tail' in found) { tail = found.tail; break; }
        statements.push(found);
      }
      this.expect('}');
      return { ...this.span(from), statements, ...(tail && { tail }) };
    });
  }
  private statement(): Statement | { tail: Expr } {
    const from = this.next;
    if (this.accept('let')) {
      const pattern = this.pattern();
      const type = this.accept(':') ? this.type() : undefined;
      const value = this.accept('=') ? this.wide() : undefined;
      if (!value && pattern.kind !== 'name') refuse(T('这样的 let 要给出右边的值。'), pattern);
      this.expect(';');
      return { ...this.span(from), kind: 'let', pattern, ...(type && { type }), ...(value && { value }) };
    }
    if (this.accept('while')) {
      const test = this.binary(0, false);
      const body = this.block();
      return { ...this.span(from), kind: 'while', test, body };
    }
    if (this.accept('loop')) { const body = this.block(); return { ...this.span(from), kind: 'loop', body }; }
    if (this.accept('return')) {
      const value = this.is(';', '}') ? undefined : this.wide();
      if (!this.is('}')) this.expect(';');
      return { ...this.span(from), kind: 'return', ...(value && { value }) };
    }
    if (this.is('break', 'continue')) {
      const kind = this.take().text as 'break' | 'continue';
      if (!this.is('}')) this.expect(';');
      return { ...this.span(from), kind };
    }
    if (this.is('println') && this.tokens[this.at + 1]?.text === '!') {
      this.take(); this.take(); this.expect('(');
      const format = this.next;
      if (format.kind !== 'string') refuse(T('println! 的第一项要是字符串。'), format);
      this.take();
      const args = this.accept(',') ? this.list(')', () => this.binary(0)) : (this.expect(')'), []);
      const text = format.text.slice(1, -1);
      const holes = text.split('{}').length - 1;
      if (/[{}]/.test(text.replaceAll('{}', ''))) refuse(T('字符串里只认得 {}，不能在花括号里写名字。'), format);
      if (holes !== args.length) refuse(T('字符串里 {} 的个数和后面的值对不上。'), format);
      if (!this.is('}')) this.expect(';');
      return { ...this.span(from), kind: 'print', format: text, args };
    }
    const value = this.wide();
    if (this.is('=', '+=', '-=', '*=')) {
      const op = this.take().text;
      const right = this.wide();
      this.expect(';');
      return { ...this.span(from), kind: 'assign', to: value, op, value: right };
    }
    if (this.accept(';')) return { ...this.span(from), kind: 'expression', value };
    if (this.is('}')) return { tail: value };
    if (value.kind === 'if' || value.kind === 'block') return { ...this.span(from), kind: 'expression', value };
    return refuse(T('一条语句到这里应该结束了，现在是 {#0}。', this.show(this.next)), this.next);
  }
  private pattern(): Pattern {
    const from = this.next;
    const mutable = this.accept('mut');
    const name = this.name(T('变量的名字'));
    if (name.text === '_' && !mutable) return { ...this.span(from), kind: 'any' };
    if (mutable || !this.is('{', '(')) return { ...this.span(from), kind: 'name', name: name.text, mutable };
    const type = this.structs.get(name.text);
    const fields: { name: string; of: Pattern }[] = [];
    let rest = false;
    const inner = (): Pattern => {
      const found = this.pattern();
      if (found.kind === 'struct') refuse(T('模式只能拆一层。'), found);
      return found;
    };
    const tuple = this.is('(');
    this.take();
    this.list(tuple ? ')' : '}', () => {
      if (this.accept('..')) { rest = true; return; }
      if (tuple) { fields.push({ name: String(fields.length), of: inner() }); return; }
      const short = this.accept('mut');
      const field = this.name(T('字段的名字'));
      fields.push({ name: field.text, of: !short && this.accept(':') ? inner() : { ...this.span(field), kind: 'name', name: field.text, mutable: short } });
    });
    const at = this.span(from);
    if (!type) refuse(T('没有叫 {#0} 的类型。这里能写 i32、bool、&\'static str、引用和自己声明的 struct。', name.text), name);
    return { ...at, kind: 'struct', name: name.text, fields, rest };
  }

  /* ---------------------------------------------------------- expressions */

  /** Where a whole value is asked for, `if` and a block may stand too. */
  private wide(): Expr {
    const from = this.next;
    if (this.is('if')) return this.condition();
    if (this.is('{')) { const body = this.block(); return { ...this.span(from), kind: 'block', body }; }
    return this.binary(0);
  }
  private condition(): Expr {
    const from = this.expect('if');
    const test = this.binary(0, false);
    const yes = this.block();
    let no: Block | undefined;
    if (this.accept('else')) {
      if (this.is('if')) { const inner = this.nested(() => this.condition()); no = { line: inner.line, start: inner.start, end: inner.end, statements: [], tail: inner }; }
      else no = this.block();
    }
    return { ...this.span(from), kind: 'if', test, yes, ...(no && { no }) };
  }
  /** `if p { … }` would be read as a struct otherwise. */
  private binary(level: number, structs = true): Expr {
    if (level === LEVELS.length) return this.unary(structs);
    const from = this.next;
    let left = this.binary(level + 1, structs);
    while (this.is(...LEVELS[level]!)) {
      const op = this.take().text;
      const right = this.binary(level + 1, structs);
      if (level === 2 && this.is(...LEVELS[2]!)) refuse(T('比较不能连着写，请加括号。'), this.next);
      left = { ...this.span(from), kind: 'binary', op, left, right };
    }
    return left;
  }
  /** `&&x` borrows twice, though it is read as one sign. */
  private apart() {
    if (!this.is('&&')) return;
    const { line, start, end } = this.next;
    this.tokens.splice(this.at, 1, { line, start, end: start + 1, text: '&', kind: 'sign' }, { line, start: start + 1, end, text: '&', kind: 'sign' });
  }
  private unary(structs: boolean): Expr {
    const from = this.next;
    return this.nested((): Expr => {
      this.apart();
      if (this.accept('&')) { const mutable = this.accept('mut'); const of = this.unary(structs); return { ...this.span(from), kind: 'borrow', mutable, of }; }
      if (this.accept('*')) { const of = this.unary(structs); return { ...this.span(from), kind: 'deref', of }; }
      if (this.accept('!')) { const of = this.unary(structs); return { ...this.span(from), kind: 'not', of }; }
      if (this.accept('-')) { const of = this.unary(structs); return { ...this.span(from), kind: 'negate', of }; }
      return this.suffix(structs);
    });
  }
  private suffix(structs: boolean): Expr {
    const from = this.next;
    let value = this.primary(structs);
    while (this.accept('.')) {
      const field = this.next;
      if (field.kind !== 'number' && field.kind !== 'name') refuse(T('这里要写{#0}，现在是 {#1}。', T('字段的名字'), this.show(field)), field);
      this.take();
      if (this.is('(')) refuse(T('这里不能调用方法，请写成普通函数，例如 {#0}(&x)。', field.text), field);
      value = { ...this.span(from), kind: 'field', of: value, name: field.text };
    }
    return value;
  }
  private primary(structs: boolean): Expr {
    const token = this.next;
    if (token.kind === 'number') {
      if (Number(token.text) > RS_LIMITS.integer) refuse(T('整数最大写到 {#0}。', String(RS_LIMITS.integer)), token);
      this.take();
      return { ...this.span(token), kind: 'const', value: Number(token.text), type: INT };
    }
    if (token.kind === 'string') { this.take(); return { ...this.span(token), kind: 'const', value: token.text.slice(1, -1), type: STR }; }
    if (this.is('true', 'false')) { this.take(); return { ...this.span(token), kind: 'const', value: token.text === 'true', type: BOOL }; }
    if (this.accept('(')) {
      if (this.accept(')')) return { ...this.span(token), kind: 'const', value: null, type: UNIT };
      const inside = this.nested(() => this.binary(0));
      this.expect(')');
      return inside;
    }
    if (this.is('if', 'match', 'loop')) refuse(T('{#0} 只能写在 let 和等号右边、return 后面和一块代码的末尾。', token.text), token);
    const name = this.name(T('一个值'));
    if (this.accept('(')) { const args = this.nested(() => this.list(')', () => (this.is('{') ? this.wide() : this.binary(0)))); return { ...this.span(token), kind: 'call', name: name.text, args }; }
    if (structs && this.is('{') && /^[A-Z]/.test(name.text)) {
      this.take();
      const fields = this.nested(() => this.list('}', () => {
        const field = this.name(T('字段的名字'));
        const at: RsSpan = { line: field.line, start: field.start, end: field.end };
        return { name: field.text, at, value: this.accept(':') ? this.binary(0) : { ...at, kind: 'name', name: field.text } satisfies Expr };
      }));
      return { ...this.span(token), kind: 'struct', name: name.text, fields };
    }
    return { ...this.span(token), kind: 'name', name: name.text };
  }
}

/* ------------------------------------------------------------------- types */

export function sameType(a: RsType, b: RsType): boolean {
  if (a.kind === 'ref' && b.kind === 'ref') return a.mutable === b.mutable && sameType(a.to, b.to);
  if (a.kind === 'struct' && b.kind === 'struct') return a.name === b.name;
  return a.kind === b.kind;
}
export function typeName(type: RsType): string {
  switch (type.kind) {
    case 'int': return 'i32';
    case 'bool': return 'bool';
    case 'str': return "&'static str";
    case 'unit': return '()';
    case 'never': return '!';
    case 'struct': return type.regions.some(Boolean) ? `${type.name}<${type.regions.join(', ')}>` : type.name;
    default: return `&${type.region && `${type.region} `}${type.mutable ? 'mut ' : ''}${typeName(type.to)}`;
  }
}
/** `memcpy` makes a second value of these, so reading one never moves it. */
export const isCopy = (type: RsType) => type.kind !== 'struct' && !(type.kind === 'ref' && type.mutable);

/** Whether anything happens when a value of this type is dropped. */
export function needsDrop(structs: Map<string, RsStruct>, type: RsType): boolean {
  if (type.kind !== 'struct') return false;
  const struct = structs.get(type.name)!;
  return struct.hasDrop || struct.fields.some((field) => needsDrop(structs, field.type));
}

/** The program with its answers for `ask()` taken from a first line such as `// ask = 1 0 1`. */
function answersOf(source: string): boolean[] {
  const found = /^\s*\/\/\s*ask\s*=\s*([01 ]*)/.exec(source);
  return found ? [...found[1]!.replaceAll(' ', '')].slice(0, RS_LIMITS.answers).map((digit) => digit === '1') : [];
}

/** Every place in a type where a lifetime belongs, with its name or '' where it is left out. */
export function positions(structs: Map<string, RsStruct>, type: RsType): string[] {
  if (type.kind === 'ref') return [type.region, ...positions(structs, type.to)];
  if (type.kind !== 'struct') return [];
  return type.regions.length ? type.regions : structs.get(type.name)!.regions.map(() => '');
}
/** The type without the names of its lifetimes, which mean nothing in another function. */
function bare(type: RsType): RsType {
  if (type.kind === 'ref') return { ...type, region: '', to: bare(type.to) };
  return type.kind === 'struct' ? { ...type, regions: [] } : type;
}

export const placeKey = (place: RsPlace) => [place.local, ...place.path].join('.');
/** The type of a place, by the steps that lead to it. */
export function placeType(structs: Map<string, RsStruct>, locals: RsLocal[], place: RsPlace): RsType {
  return place.path.reduce((type, step) => {
    if (step === '*') return type.kind === 'ref' ? type.to : type;
    return type.kind === 'struct' ? structs.get(type.name)!.fields[step]!.type : type;
  }, locals[place.local]!.type);
}
export function placeName(structs: Map<string, RsStruct>, locals: RsLocal[], place: RsPlace): string {
  let text = locals[place.local]!.label;
  let type = locals[place.local]!.type;
  place.path.forEach((step, index) => {
    if (step === '*') { const last = index === place.path.length - 1; text = last ? `*${text}` : text; if (type.kind === 'ref') type = type.to; return; }
    if (type.kind !== 'struct') return;
    const field = structs.get(type.name)!.fields[step]!;
    text += `.${field.name}`;
    type = field.type;
  });
  return text;
}

/* -------------------------------------------------------------------- MIR */

type Scheduled = { local: number; what: 'value' | 'storage'; id: number };
type Scope = { names: Map<string, number>; drops: Scheduled[] };
/** Exits to one place share the drops that they have in common, as in rustc. */
type Target = { depth: number; block: number; nodes: Map<string, number>; used: boolean };
type Room = { statements: RsStatement[]; end?: RsEnd };

class Builder {
  private locals: RsLocal[] = [];
  private rooms: Room[] = [];
  private now = 0;
  private scopes: Scope[] = [];
  private loops: { out: Target; again: Target }[] = [];
  private leave!: Target;
  private dead = false;
  private drops = 0;
  private faults: RsFault[] = [];
  /** What the arguments that are already worked out have borrowed. */
  private held: RsPlace[] = [];
  /** Temporaries that last until a scope around their statement ends. */
  private longer = new Map<Expr, { scope: Scope; owner: number }>();
  constructor(private item: Item, private structs: Map<string, RsStruct>, private items: Map<string, Item>) {}

  build(): RsFunction {
    const { item } = this;
    this.locals.push({ ...at(item), name: '', label: T('返回值'), type: item.result, mutable: true, role: 'result', declared: true });
    this.rooms.push({ statements: [] });
    const exit = this.room();
    this.leave = { depth: 0, block: exit, nodes: new Map(), used: false };
    this.scoped(item.body, () => {
      for (const param of item.params) {
        const local = this.local(param.name === '_' ? '' : param.name, param.type, param.mutable, 'parameter', param.at);
        if (param.name !== '_') this.scopes.at(-1)!.names.set(param.name, local);
        this.schedule(local, 'value');
      }
      const type = this.block(item.body, { local: 0, path: [] }, item.result);
      if (type.kind !== 'never' && !sameType(type, item.result)) {
        refuse(T('函数 {#0} 要返回 {#1}，最后一行给的是 {#2}。', item.name, typeName(item.result), typeName(type)), item.body.tail ?? { start: item.body.end - 1, end: item.body.end });
      }
    });
    const end: RsSpan = { line: item.line + this.lineOf(item.body), start: item.body.end - 1, end: item.body.end };
    this.finish({ ...end, kind: 'goto', to: exit });
    this.now = exit;
    this.finish({ ...end, kind: 'return' });
    return { ...at(item), name: item.name, regions: item.regions, outlives: item.outlives, params: item.params.map(({ name, type }) => ({ name, type })), result: item.result, locals: this.locals, faults: this.faults, blocks: tidy(this.rooms) };
  }
  private lineOf(body: Block) { return this.lines.slice(this.item.start, body.end).split('\n').length - 1; }
  lines = '';

  private room() { if (this.rooms.length >= RS_LIMITS.blocks * 2) refuse(T('这个函数的分支太多。'), this.item); return this.rooms.push({ statements: [] }) - 1; }
  private emitted: RsStatement[] = [];
  private emit(statement: RsStatement) { this.rooms[this.now]!.statements.push(statement); this.emitted.push(statement); }
  private finish(end: RsEnd) { this.rooms[this.now]!.end ??= end; }
  private local(name: string, type: RsType, mutable: boolean, role: RsLocal['role'], span: RsSpan) {
    const same = this.locals.filter((other) => other.name === name && name).length;
    const number = this.locals.length;
    return this.locals.push({ ...at(span), name, label: name ? (same ? `${name}#${same + 1}` : name) : `_${number}`, type, mutable, role, ...(role === 'parameter' && { declared: true }) }) - 1;
  }
  private type(place: RsPlace) { return placeType(this.structs, this.locals, place); }
  private settle(local: number, type: RsType) { this.locals[local]!.type = bare(type); }
  private fault(code: RsFault['code'], place: RsPlace, span: RsSpan, type?: string) {
    if (this.faults.some((other) => other.code === code && other.start === span.start && other.end === span.end)) return;
    this.faults.push({ ...at(span), local: place.local, code, place: placeName(this.structs, this.locals, place), ...(type && { type }) });
  }

  /* ------------------------------------------------------------- scopes */

  private schedule(local: number, what: Scheduled['what'], scope = this.scopes.at(-1)!) {
    if (what === 'value' && this.locals[local]!.type.kind !== 'struct') return;
    scope.drops.push({ local, what, id: this.drops++ });
  }
  private release({ local, what, id }: Scheduled, span: RsSpan, exit = false) {
    if (what === 'storage') this.emit({ ...span, kind: 'dead', local, ...(exit && { exit }) });
    else if (this.locals[local]!.type.kind === 'struct') this.emit({ ...span, kind: 'drop', place: { local, path: [] }, why: this.locals[local]!.role === 'temporary' ? 'discard' : 'scope', id, ...(exit && { exit }) });
  }
  private scoped<X>(span: RsSpan & { end: number }, inside: () => X): X {
    this.scopes.push({ names: new Map(), drops: [] });
    const result = inside();
    const closing = this.closing(span);
    const { drops } = this.scopes.pop()!;
    if (!this.dead) for (const drop of [...drops].reverse()) this.release(drop, closing);
    return result;
  }
  /** Values are dropped at the closing brace or the semicolon. */
  private closing(span: RsSpan): RsSpan {
    const line = this.lines.slice(0, span.end - 1).split('\n').length;
    return { line, start: span.end - 1, end: span.end };
  }
  private exit(target: Target, span: RsSpan) {
    const drops = this.scopes.slice(target.depth).flatMap((scope) => scope.drops);
    let block = target.block;
    let key = '';
    const from = this.now;
    for (const drop of drops) {
      key += `${drop.id} `;
      let node = target.nodes.get(key);
      if (node === undefined) {
        node = this.room();
        target.nodes.set(key, node);
        this.now = node;
        this.release(drop, at(span), true);
        this.finish({ ...at(span), kind: 'goto', to: block });
      }
      block = node;
    }
    this.now = from;
    target.used = true;
    this.finish({ ...at(span), kind: 'goto', to: block, exit: true });
    this.now = this.room();
    this.dead = true;
  }

  /* --------------------------------------------------------- statements */

  private block(block: Block, to: RsPlace | undefined, want?: RsType): RsType {
    return this.scoped(block, () => {
      for (const statement of block.statements) this.statement(statement);
      const { tail } = block;
      if (!tail) return this.dead ? NEVER : UNIT;
      return this.scoped(tail, () => (to ? this.into(to, tail, want) : this.discard(tail)));
    });
  }
  private statement(statement: Statement) {
    switch (statement.kind) {
      case 'let': return this.let(statement);
      case 'assign': return this.assign(statement);
      case 'expression': {
        this.scoped(statement, () => {
          const type = this.discard(statement.value);
          if (statement.value.kind === 'if' && !['unit', 'never'].includes(type.kind) && this.lines[statement.end - 1] !== ';') refuse(T('这里的 {#0} 没有人接，请在后面加分号。', typeName(type)), statement);
        });
        return;
      }
      case 'print': {
        this.scoped(statement, () => {
          const args = statement.args.map((arg) => {
            let operand = this.look(arg);
            while (operand.kind !== 'const' && this.type(operand.place).kind === 'ref') operand = { ...operand, place: { local: operand.place.local, path: [...operand.place.path, '*'] } };
            const type = this.operandType(operand);
            if (!['int', 'bool', 'str'].includes(type.kind)) refuse(T('println! 只能打印整数、布尔值和字符串，这里是 {#0}。', typeName(type)), arg);
            return operand;
          });
          this.emit({ ...at(statement), kind: 'print', format: statement.format, args });
        });
        return;
      }
      case 'return': {
        this.scoped(statement, () => {
          if (statement.value) this.demand(this.into({ local: 0, path: [] }, statement.value, this.item.result), this.item.result, statement.value);
          else if (this.item.result.kind !== 'unit') refuse(T('这个函数要返回 {#0}，return 后面不能空着。', typeName(this.item.result)), statement);
        });
        this.exit(this.leave, statement);
        return;
      }
      case 'break': case 'continue': {
        const loop = this.loops.at(-1);
        if (!loop) return refuse(T('{#0} 只能写在循环里。', statement.kind), statement);
        this.exit(statement.kind === 'break' ? loop.out : loop.again, statement);
        return;
      }
      default: this.loop(statement);
    }
  }
  private loop(statement: Statement & { kind: 'while' | 'loop' }) {
    const top = this.room();
    const out = this.room();
    const span = at(statement);
    const wasDead = this.dead;
    this.finish({ ...span, kind: 'goto', to: top });
    this.now = top;
    const depth = this.scopes.length;
    const targets = { out: { depth, block: out, nodes: new Map(), used: false }, again: { depth, block: top, nodes: new Map(), used: false } };
    if (statement.kind === 'while') {
      const body = this.room();
      const test = this.scoped(statement.test, () => this.test(statement.test));
      this.finish({ ...at(statement.test), kind: 'branch', test, yes: body, no: out });
      this.now = body;
      targets.out.used = true;
    }
    this.loops.push(targets);
    const type = this.block(statement.body, undefined);
    this.loops.pop();
    if (!['unit', 'never'].includes(type.kind)) refuse(T('循环的最后一行不能有值，请加分号。'), statement.body.tail!);
    this.finish({ ...span, kind: 'goto', to: top });
    this.now = out;
    this.dead = wasDead || !targets.out.used;
  }
  private let(statement: Statement & { kind: 'let' }) {
    const { pattern, type, value } = statement;
    this.keep(value, { scope: this.scopes.at(-1)!, owner: this.locals.length });
    const declare = (name: string, mutable: boolean, of: RsType, span: RsSpan) => {
      const local = this.local(name, of, mutable, 'variable', span);
      this.emit({ ...at(statement), kind: 'live', local });
      return local;
    };
    if (pattern.kind === 'name') {
      const local = declare(pattern.name, pattern.mutable, type ?? NEVER, pattern);
      if (type) this.locals[local]!.declared = true;
      const scope = this.scopes.at(-1)!;
      scope.drops.push({ local, what: 'storage', id: this.drops++ });
      if (value) {
        this.scoped(statement, () => {
          const found = this.into({ local, path: [] }, value, type);
          if (type) this.demand(found, type, value);
          else if (found.kind === 'never') refuse(T('这里算不出一个值。'), value);
          else this.settle(local, found);
          if (value.kind === 'if' || value.kind === 'block') this.emit({ ...at(statement), kind: 'seen', local });
        });
        this.schedule(local, 'value');
      } else scope.drops.push({ local, what: 'value', id: this.drops++ });
      scope.names.set(pattern.name, local);
      return;
    }
    const names: [string, number][] = [];
    const locals: number[] = [];
    this.scoped(statement, () => {
      let place = this.place(value!);
      if (!place) {
        const temporary = this.temporary(value!);
        place = { local: temporary, path: [] };
        const found = this.into(place, value!, type);
        this.settle(temporary, found);
        this.lasting(temporary);
      }
      const whole = this.type(place);
      if (type) this.demand(whole, type, value!);
      if (pattern.kind === 'any') return;
      if (whole.kind !== 'struct' || whole.name !== pattern.name) return refuse(T('左边是 {#0}，右边的值是 {#1}。', pattern.name, typeName(whole)), pattern);
      const struct = this.structs.get(pattern.name)!;
      for (const [index, field] of pattern.fields.entries()) {
        if (!struct.fields.some(({ name }) => name === field.name)) refuse(T('{#0} 没有字段 {#1}。', struct.name, field.name), field.of);
        if (pattern.fields.findIndex(({ name }) => name === field.name) !== index) refuse(T('{#0} 写了两次。', field.name), field.of);
      }
      if (!pattern.rest && pattern.fields.length !== struct.fields.length) refuse(T('{#0} 有 {#1} 个字段，模式里要写全，或者在末尾写 ..。', struct.name, String(struct.fields.length)), pattern);
      if (!pattern.rest) this.emit({ ...at(statement), kind: 'unpack', place });
      for (const { name, of } of pattern.fields) {
        if (of.kind !== 'name') continue;
        const index = struct.fields.findIndex((field) => field.name === name);
        const from: RsPlace = { local: place.local, path: [...place.path, index] };
        const local = declare(of.name, of.mutable, bare(this.type(from)), of);
        this.emit({ ...at(statement), kind: 'assign', to: { local, path: [] }, value: { kind: 'use', of: this.read(from, of) } });
        if (names.some(([other]) => other === of.name)) refuse(T('{#0} 声明了两次。', of.name), of);
        names.push([of.name, local]);
        locals.push(local);
      }
    });
    const scope = this.scopes.at(-1)!;
    for (const local of locals) { scope.drops.push({ local, what: 'storage', id: this.drops++ }); this.schedule(local, 'value'); }
    for (const [name, local] of names) scope.names.set(name, local);
  }
  private assign(statement: Statement & { kind: 'assign' }) {
    const { to, op, value } = statement;
    this.scoped(statement, () => {
      const place = this.place(to);
      if (!place) return refuse(T('等号左边要是变量、字段或 *引用。'), to);
      const known = this.type(place);
      const fresh = known.kind === 'never' && !place.path.length;
      if (op !== '=') {
        if (known.kind !== 'int') refuse(T('{#0} 只能用在 i32 上。', op), statement);
        let right = this.operand(value, INT);
        this.demand(this.operandType(right), INT, value);
        this.writable(place, statement);
        // Numbers read the right side first, also where that goes through a reference.
        if (right.kind !== 'const' && right.place.path.includes('*')) {
          const read = this.temporary(value, INT);
          this.emit({ ...at(value), kind: 'assign', to: { local: read, path: [] }, value: { kind: 'use', of: right } });
          right = { ...at(value), kind: 'copy', place: { local: read, path: [] } };
        }
        this.emit({ ...at(statement), kind: 'assign', to: place, value: { kind: 'binary', op: op[0]!, left: { ...at(statement), kind: 'copy', place }, right } });
        return;
      }
      if (isCopy(known) && !fresh && value.kind !== 'if' && value.kind !== 'block') {
        const earlier = this.emitted.length;
        const found = this.into(place, value, known, () => this.writable(place, statement));
        for (const written of this.emitted.slice(earlier)) if ((written.kind === 'assign' || written.kind === 'call') && written.to === place) Object.assign(written, at(statement));
        this.demand(found, known, value);
        return;
      }
      const temporary = this.temporary(value);
      const found = this.into({ local: temporary, path: [] }, value, fresh ? undefined : known);
      if (fresh) { if (found.kind === 'never') refuse(T('这里算不出一个值。'), value); this.settle(place.local, found); } else this.demand(found, known, value);
      this.settle(temporary, found.kind === 'never' ? known : found);
      this.writable(place, statement);
      const target = this.type(place);
      if (target.kind === 'struct') this.emit({ ...at(statement), kind: 'drop', place, why: 'assign', id: this.drops++ });
      this.emit({ ...at(statement), kind: 'assign', to: place, value: { kind: 'use', of: { ...at(value), kind: isCopy(target) ? 'copy' : 'move', place: { local: temporary, path: [] } } } });
    });
  }
  /** Fields of a variable without `mut`, and what `&T` points to, can't be written. */
  private writable(place: RsPlace, span: RsSpan) { if (place.path.length && !this.mutable(place)) this.fault('E0594', place, span); }
  private mutable(place: RsPlace): boolean {
    // Behind a `&T` nothing can be written, not even through a `&mut` that lies there.
    const through = place.path.flatMap((step, index) => { const type = step === '*' ? this.type({ local: place.local, path: place.path.slice(0, index) }) : undefined; return type?.kind === 'ref' ? [type.mutable] : []; });
    return through.length ? through.every(Boolean) : this.locals[place.local]!.mutable || this.locals[place.local]!.role === 'temporary';
  }

  /* -------------------------------------------------------- expressions */

  private demand(found: RsType, want: RsType, span: { start: number; end: number }) {
    if (found.kind === 'never' || sameType(found, want)) return;
    if (found.kind === 'ref' && want.kind === 'ref' && found.mutable && !want.mutable && sameType(found.to, want.to)) return;
    refuse(T('这里要的是 {#0}，给的是 {#1}。', typeName(want), typeName(found)), span);
  }
  private temporary(span: RsSpan, type: RsType = NEVER) { return this.local('', type, true, 'temporary', span); }
  private operandType(operand: RsOperand) { return operand.kind === 'const' ? operand.type : this.type(operand.place); }
  private find(name: string) {
    for (let index = this.scopes.length - 1; index >= 0; index--) { const found = this.scopes[index]!.names.get(name); if (found !== undefined) return found; }
    return undefined;
  }
  /** Names, fields of places and what references point to are places; everything else is a new value. */
  private place(expr: Expr): RsPlace | undefined {
    if (expr.kind === 'name') {
      const local = this.find(expr.name);
      if (local !== undefined) return { local, path: [] };
      const struct = this.structs.get(expr.name);
      if (struct?.tuple && !struct.fields.length) return undefined;
      return refuse(T('没有叫 {#0} 的变量。', expr.name), expr);
    }
    if (expr.kind === 'deref') {
      const of = this.place(expr.of) ?? this.spill(expr.of);
      if (this.type(of).kind !== 'ref') refuse(T('* 只能用在引用上，这里是 {#0}。', typeName(this.type(of))), expr);
      return { local: of.local, path: [...of.path, '*'] };
    }
    if (expr.kind === 'field') {
      let of = this.place(expr.of) ?? this.spill(expr.of);
      let type = this.type(of);
      while (type.kind === 'ref') { of = { local: of.local, path: [...of.path, '*'] }; type = type.to; }
      if (type.kind === 'never') refuse(T('这里还不知道它的类型，请在 let 里写出来。'), expr.of);
      const index = type.kind === 'struct' ? this.structs.get(type.name)!.fields.findIndex(({ name }) => name === expr.name) : -1;
      if (index < 0) refuse(T('{#0} 没有字段 {#1}。', typeName(type), expr.name), expr);
      return { local: of.local, path: [...of.path, index] };
    }
    return undefined;
  }
  /** Gives a new value a place of its own until the end of the statement. */
  private spill(expr: Expr, mutable = false): RsPlace {
    const local = this.temporary(expr);
    this.settle(local, this.into({ local, path: [] }, expr));
    if (!mutable && this.constant(expr) && !needsDrop(this.structs, this.locals[local]!.type)) this.locals[local]!.fixed = true;
    else { const longer = this.longer.get(expr); this.lasting(local, longer?.scope); if (longer) this.locals[local]!.keeper = longer.owner; }
    return { local, path: [] };
  }
  /** Both the value and its memory go at the end of the scope. */
  private lasting(local: number, scope = this.scopes.at(-1)!) {
    scope.drops.push({ local, what: 'storage', id: this.drops++ });
    this.schedule(local, 'value', scope);
  }
  private constant(expr: Expr): boolean {
    switch (expr.kind) {
      case 'const': return true;
      case 'negate': case 'not': return this.constant(expr.of);
      case 'binary': return this.constant(expr.left) && this.constant(expr.right);
      case 'struct': return expr.fields.every(({ value }) => this.constant(value));
      case 'call': return this.structs.has(expr.name) && expr.args.every((arg) => this.constant(arg));
      case 'borrow': return !expr.mutable && this.constant(expr.of);
      case 'name': return this.find(expr.name) === undefined;
      default: return false;
    }
  }
  /** `let r = &f();` keeps the value of f() as long as r. */
  private keep(expr: Expr | undefined, scope: { scope: Scope; owner: number }) {
    if (!expr) return;
    if (expr.kind === 'borrow') {
      let of = expr.of;
      for (;;) {
        this.longer.set(of, scope);
        if (of.kind === 'borrow') { this.keep(of, scope); break; }
        if (of.kind !== 'field' && of.kind !== 'deref') { this.keep(of, scope); break; }
        of = of.of;
      }
    } else if (expr.kind === 'struct') for (const { value } of expr.fields) this.keep(value, scope);
    else if (expr.kind === 'call' && this.structs.has(expr.name)) for (const arg of expr.args) this.keep(arg, scope);
    else if (expr.kind === 'block') this.keep(expr.body.tail, scope);
    else if (expr.kind === 'if') { this.keep(expr.yes.tail, scope); this.keep(expr.no?.tail, scope); }
  }
  /** Reads a place: a copy if its type allows that, a move otherwise. */
  private read(place: RsPlace, span: RsSpan): RsOperand {
    const type = this.type(place);
    if (type.kind === 'never') refuse(T('这里还不知道它的类型，请在 let 里写出来。'), span);
    if (isCopy(type)) return { ...at(span), kind: 'copy', place };
    // What may not be moved stays where it is.
    return { ...at(span), kind: this.movable(place, span) ? 'move' : 'copy', place };
  }
  private movable(place: RsPlace, span: RsSpan): boolean {
    if (this.held.some((other) => overlaps(other, place))) this.fault('E0505', place, span);
    for (let length = place.path.length - 1; length >= 0; length--) {
      const outer: RsPlace = { local: place.local, path: place.path.slice(0, length) };
      if (place.path[length] === '*') { this.fault('E0507', place, span); return false; }
      const type = this.type(outer);
      if (type.kind === 'struct' && this.structs.get(type.name)!.hasDrop) { this.fault('E0509', place, span, type.name); return false; }
    }
    return true;
  }
  /** Reads a value that is only looked at, as `println!` does. */
  private look(expr: Expr): RsOperand {
    const place = this.place(expr);
    return place ? { ...at(expr), kind: 'copy', place } : this.operand(expr);
  }
  private test(expr: Expr): RsOperand {
    const found = this.operand(expr, BOOL);
    this.demand(this.operandType(found), BOOL, expr);
    return found;
  }
  /** `keep` asks for a copy of its own, since something after it could change the place. */
  private operand(expr: Expr, want?: RsType, keep = false): RsOperand {
    if (expr.kind === 'const') return { ...at(expr), kind: 'const', value: expr.value, type: expr.type };
    const place = this.place(expr);
    if (place && !keep && !(want?.kind === 'ref' && this.type(place).kind === 'ref')) return this.read(place, expr);
    const local = this.temporary(expr);
    const to: RsPlace = { local, path: [] };
    const type = this.into(to, expr, want);
    this.settle(local, type);
    return { ...at(expr), kind: isCopy(type) ? 'copy' : 'move', place: to };
  }
  private discard(expr: Expr): RsType {
    const local = this.temporary(expr);
    const type = this.into({ local, path: [] }, expr);
    this.settle(local, type);
    this.schedule(local, 'value');
    return type;
  }
  /** Works a value out into a place. `before` runs just before the place is written. */
  private into(to: RsPlace, expr: Expr, want?: RsType, before?: () => void): RsType {
    const write = (value: RsRvalue, type: RsType) => { before?.(); this.emit({ ...at(expr), kind: 'assign', to, value }); return type; };
    const use = (of: RsOperand) => write({ kind: 'use', of }, this.operandType(of));
    const place = this.place(expr);
    if (place) {
      const type = this.type(place);
      // Where a type is asked for, a `&mut` is lent on instead of moved.
      if (type.kind === 'ref' && want?.kind === 'ref' && type.mutable) return write({ kind: 'ref', mutable: want.mutable, of: { local: place.local, path: [...place.path, '*'] }, implicit: true }, { ...type, mutable: want.mutable });
      const read = this.read(place, expr);
      return use(type.kind === 'ref' && want?.kind === 'ref' && !before && read.kind !== 'const' ? { ...read, lent: true } : read);
    }
    switch (expr.kind) {
      case 'const': return use({ ...at(expr), kind: 'const', value: expr.value, type: expr.type });
      case 'name': return write({ kind: 'struct', name: expr.name, fields: [] }, { kind: 'struct', name: expr.name, regions: [] });
      case 'borrow': {
        const of = this.place(expr.of) ?? this.spill(expr.of, expr.mutable);
        const type = this.type(of);
        if (type.kind === 'never') refuse(T('这里还不知道它的类型，请在 let 里写出来。'), expr.of);
        if (expr.mutable && !this.mutable(of)) this.fault('E0596', of, expr);
        return write({ kind: 'ref', mutable: expr.mutable, of }, { kind: 'ref', mutable: expr.mutable, region: '', to: type });
      }
      case 'not': { const of = this.test(expr.of); return write({ kind: 'not', of }, BOOL); }
      case 'negate': { const of = this.operand(expr.of, INT); this.demand(this.operandType(of), INT, expr.of); return write({ kind: 'negate', of }, INT); }
      case 'binary': return this.binary(to, expr, write);
      case 'struct': return this.construct(expr, expr.name, expr.fields, write);
      case 'call': return this.call(to, expr, before);
      case 'block': return this.lentOn(to, expr, () => this.block(expr.body, to, want));
      case 'if': return this.lentOn(to, expr, () => this.branches(to, expr, want));
      default: return refuse(T('这里算不出一个值。'), expr);
    }
  }
  /** A `&mut` that comes out of a block is lent on when the block has ended and its temporaries are gone. */
  private lentOn(to: RsPlace, expr: Expr, lower: () => RsType): RsType {
    const earlier = this.emitted.length;
    const type = lower();
    if (type.kind !== 'ref' || !type.mutable) return type;
    const local = this.temporary(expr);
    this.settle(local, type);
    for (const statement of this.emitted.slice(earlier)) if ((statement.kind === 'assign' || statement.kind === 'call') && statement.to === to) statement.to = { local, path: [] };
    this.emit({ ...at(expr), kind: 'assign', to, value: { kind: 'ref', mutable: true, of: { local, path: ['*'] }, implicit: true } });
    return type;
  }
  private binary(to: RsPlace, expr: Expr & { kind: 'binary' }, write: (value: RsRvalue, type: RsType) => RsType): RsType {
    const { op } = expr;
    if (op === '&&' || op === '||') {
      const [more, short, join] = [this.room(), this.room(), this.room()];
      const left = this.test(expr.left);
      this.finish({ ...at(expr), kind: 'branch', test: left, yes: op === '&&' ? more : short, no: op === '&&' ? short : more });
      this.now = short;
      write({ kind: 'use', of: { ...at(expr), kind: 'const', value: op === '||', type: BOOL } }, BOOL);
      this.finish({ ...at(expr), kind: 'goto', to: join });
      this.now = more;
      write({ kind: 'use', of: this.test(expr.right) }, BOOL);
      this.finish({ ...at(expr), kind: 'goto', to: join });
      this.now = join;
      void to;
      return BOOL;
    }
    const left = this.operand(expr.left, undefined, changes(expr.right));
    const right = this.operand(expr.right);
    const type = this.operandType(left);
    if (type.kind !== 'int' && !(type.kind === 'bool' && ['==', '!='].includes(op))) refuse(T('{#0} 不能用在 {#1} 上。', op, typeName(type)), expr.left);
    this.demand(this.operandType(right), type, expr.right);
    return write({ kind: 'binary', op, left, right }, ['+', '-', '*'].includes(op) ? INT : BOOL);
  }
  /** Borrows made for one argument last until the call. */
  private operands(args: Expr[], wants: RsType[], reserve: boolean): RsOperand[] {
    const before = this.held.length;
    const found = args.map((arg, index) => {
      const later = args.slice(index + 1).some((other, more) => { const want = wants[index + 1 + more]!; return changes(other) || (want.kind === 'ref' && want.mutable); });
      const operand = this.operand(arg, wants[index], later);
      this.demand(this.operandType(operand), wants[index]!, arg);
      const lent = this.rooms[this.now]!.statements.at(-1);
      if (reserve && lent?.kind === 'assign' && operand.kind !== 'const' && lent.to.local === operand.place.local && lent.value.kind === 'ref' && lent.value.implicit && lent.value.mutable) lent.value.reserved = true;
      if (arg.kind === 'borrow') { const last = this.rooms[this.now]!.statements.at(-1); if (last?.kind === 'assign' && last.value.kind === 'ref') this.held.push(last.value.of); }
      return operand;
    });
    this.held.length = before;
    return found;
  }
  private construct(expr: Expr, name: string, given: { name: string; value: Expr; at: RsSpan }[], write: (value: RsRvalue, type: RsType) => RsType): RsType {
    const struct = this.structs.get(name);
    if (!struct || struct.tuple !== (expr.kind === 'call')) return refuse(T('没有能这样写的 struct：{#0}。', name), expr);
    given.forEach((field, index) => {
      if (!struct.fields.some((other) => other.name === field.name)) refuse(T('{#0} 没有字段 {#1}。', name, field.name), field.at);
      if (given.findIndex((other) => other.name === field.name) !== index) refuse(T('{#0} 写了两次。', field.name), field.at);
    });
    if (given.length !== struct.fields.length) refuse(T('{#0} 有 {#1} 个字段，这里给了 {#2} 个。', name, String(struct.fields.length), String(given.length)), expr);
    const values = this.operands(given.map(({ value }) => value), given.map((field) => struct.fields.find((other) => other.name === field.name)!.type), expr.kind === 'call');
    return write({ kind: 'struct', name, fields: struct.fields.map((field) => values[given.findIndex((other) => other.name === field.name)]!) }, { kind: 'struct', name, regions: [] });
  }
  private call(to: RsPlace, expr: Expr & { kind: 'call' }, before?: () => void): RsType {
    const { name, args } = expr;
    if (this.structs.has(name)) return this.construct(expr, name, args.map((value, index) => ({ name: String(index), value, at: at(value) })), (value, type) => { before?.(); this.emit({ ...at(expr), kind: 'assign', to, value }); return type; });
    if (name === 'ask' || name === 'drop') {
      if (args.length !== (name === 'ask' ? 0 : 1)) refuse(T('{#0} 要 {#1} 个参数，这里给了 {#2} 个。', name, name === 'ask' ? '0' : '1', String(args.length)), expr);
      const values = args.map((arg) => this.operand(arg));
      before?.();
      this.emit({ ...at(expr), kind: 'call', name, args: values, to });
      return name === 'ask' ? BOOL : UNIT;
    }
    const item = this.items.get(name);
    if (!item || item.owner) return refuse(T('没有叫 {#0} 的函数。', name), expr);
    if (args.length !== item.params.length) refuse(T('{#0} 要 {#1} 个参数，这里给了 {#2} 个。', name, String(item.params.length), String(args.length)), expr);
    const values = this.operands(args, item.params.map(({ type }) => type), true);
    before?.();
    this.emit({ ...at(expr), kind: 'call', name, args: values, to });
    return item.result;
  }
  private branches(to: RsPlace, expr: Expr & { kind: 'if' }, want?: RsType): RsType {
    const [yes, no, join] = [this.room(), this.room(), this.room()];
    const test = this.scoped(expr.test, () => this.test(expr.test));
    this.finish({ ...at(expr.test), kind: 'branch', test, yes, no });
    const wasDead = this.dead;
    this.now = yes;
    const first = this.block(expr.yes, to, want);
    const firstDead = this.dead;
    this.finish({ ...at(expr), kind: 'goto', to: join });
    this.now = no;
    this.dead = wasDead;
    if (first.kind !== 'never' && this.locals[to.local]!.type.kind === 'never' && !to.path.length) this.settle(to.local, first);
    const second = expr.no ? this.block(expr.no, to, want) : UNIT;
    this.finish({ ...at(expr), kind: 'goto', to: join });
    this.now = join;
    this.dead = firstDead && this.dead;
    if (first.kind === 'never') { if (!expr.no) return UNIT; return second; }
    if (!expr.no && first.kind !== 'unit') refuse(T('没有 else 的 if 不能有值，这里是 {#0}。', typeName(first)), expr.yes.tail!);
    if (second.kind !== 'never' && !sameType(first, second) && !(first.kind === 'ref' && second.kind === 'ref' && !first.mutable && sameType(first.to, second.to))) refuse(T('两边的类型要一样：一边是 {#0}，另一边是 {#1}。', typeName(first), typeName(second)), expr.no?.tail ?? expr);
    return first;
  }
}
const at = ({ line, start, end }: RsSpan): RsSpan => ({ line, start, end });
/** Whether working the value out can write to a variable. */
function changes(expr: Expr): boolean {
  switch (expr.kind) {
    case 'call': case 'block': case 'if': return true;
    case 'borrow': return expr.mutable || changes(expr.of);
    case 'binary': return changes(expr.left) || changes(expr.right);
    case 'struct': return expr.fields.some(({ value }) => changes(value));
    case 'field': case 'deref': case 'not': case 'negate': return changes(expr.of);
    default: return false;
  }
}
/** Two places overlap if one lies within the other. */
export function overlaps(a: RsPlace, b: RsPlace) {
  return a.local === b.local && a.path.slice(0, Math.min(a.path.length, b.path.length)).every((step, index) => step === b.path[index]);
}

/** Leaves out blocks that nothing reaches, joins chains, and numbers the rest from top to bottom. */
function tidy(rooms: Room[]): RsBlock[] {
  const exits = ({ end }: Room) => (end?.kind === 'goto' ? [end.to] : end?.kind === 'branch' ? [end.yes, end.no] : []);
  const past = (index: number): number => {
    const seen = new Set<number>();
    let now = index;
    while (!seen.has(now) && !rooms[now]!.statements.length) { const { end } = rooms[now]!; if (end?.kind !== 'goto' || end.exit) break; seen.add(now); now = end.to; }
    return now;
  };
  for (const { end } of rooms) { if (end?.kind === 'goto') end.to = past(end.to); else if (end?.kind === 'branch') { end.yes = past(end.yes); end.no = past(end.no); } }
  const start = past(0);
  const entries = new Map<number, number>([[start, 1]]);
  const reached = [start];
  for (const index of reached) for (const next of exits(rooms[index]!)) { if (!entries.has(next)) reached.push(next); entries.set(next, (entries.get(next) ?? 0) + 1); }
  const order: number[] = [];
  const seen = new Set<number>();
  const visit = (index: number) => {
    if (seen.has(index)) return;
    seen.add(index);
    let room = rooms[index]!;
    while (room.end?.kind === 'goto' && entries.get(room.end.to) === 1 && !seen.has(room.end.to)) {
      seen.add(room.end.to);
      const next = rooms[room.end.to]!;
      room.statements.push(...next.statements);
      room.end = next.end!;
      room = rooms[index]!;
    }
    for (const next of exits(room).reverse()) visit(next);
    order.push(index);
  };
  visit(start);
  order.reverse();
  const number = new Map(order.map((index, position) => [index, position]));
  return order.map((index) => {
    const { statements, end } = rooms[index]!;
    if (end!.kind === 'goto') return { statements, end: { ...end!, to: number.get(end!.to)! } };
    if (end!.kind === 'branch') return { statements, end: { ...end!, yes: number.get(end!.yes)!, no: number.get(end!.no)! } };
    return { statements, end: end! };
  });
}

export function readRust(source: string): { ok: true; program: RsProgram } | { ok: false; issue: RsIssue } {
  try {
    if (source.length > RS_LIMITS.source) refuse(T('程序太长，请限制在 {#0} 个字符以内。', String(RS_LIMITS.source)), { start: RS_LIMITS.source, end: source.length });
    const parser = new Parser(tokenize(source));
    parser.program();
    const { structs, items } = parser;
    for (const struct of structs.values()) if (holds(structs, struct.name, struct.name, new Set())) refuse(T('{#0} 里面又装着自己，算不出大小。', struct.name), struct);
    const main = items.find(({ name }) => name === 'main');
    if (!main) return { ok: false, issue: { message: T('程序要有一个 main 函数。'), start: 0, end: Math.min(1, source.length) } };
    if (main.params.length || main.result.kind !== 'unit') refuse(T('main 没有参数，也不返回值。'), main);
    const byName = new Map(items.map((item) => [item.name, item]));
    const functions = new Map(items.map((item) => {
      const builder = new Builder(item, structs, byName);
      builder.lines = source;
      return [item.name, builder.build()];
    }));
    return { ok: true, program: { source, lines: source.split('\n'), structs, functions, answers: answersOf(source) } };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, issue: error.issue };
    throw error;
  }
}
function holds(structs: Map<string, RsStruct>, inside: string, wanted: string, seen: Set<string>): boolean {
  if (seen.has(inside)) return false;
  seen.add(inside);
  return structs.get(inside)!.fields.some(({ type }) => type.kind === 'struct' && (type.name === wanted || holds(structs, type.name, wanted, seen)));
}
