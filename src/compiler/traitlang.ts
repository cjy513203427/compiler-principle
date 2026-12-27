import { T } from '../i18n';

/**
 * The input of the lab on traits: a small piece of real Rust with structs, traits, impls, generic functions and a `main`.
 * The reader resolves all names, so that every type is a constructor with its arguments, a parameter, or an associated
 * type of a trait. What needs an impl is left to `traits.ts`.
 */

export type TlSpan = { line: number; start: number; end: number };
export type TlType =
  /** `(,)` stands for tuples, `str` for `&'static str`. */
  | { kind: 'con'; name: string; args: TlType[] }
  | { kind: 'param'; name: string }
  | { kind: 'var'; id: number }
  /** `<Self as Trait<…>>::Name`. */
  | { kind: 'proj'; of: TlRef; name: string }
  /** `_` in a type that the program writes. */
  | { kind: 'hole' };
/** A trait with its arguments; the first one is `Self`. */
export type TlRef = { trait: string; args: TlType[] };
export type TlBound = TlSpan & { ref: TlRef; /** `Item = i32` */ items: { name: string; to: TlType }[]; text: string };
export type TlStruct = TlSpan & { name: string; params: string[]; tuple: boolean; fields: { name: string; type: TlType }[] };
export type TlSignature = TlSpan & { name: string; self: boolean; params: { name: string; type: TlType }[]; result: TlType };
export type TlTrait = TlSpan & { name: string; params: string[]; supers: TlBound[]; items: (TlSpan & { name: string; bounds: TlBound[] })[]; methods: TlSignature[]; foreign?: boolean };
export type TlImpl = TlSpan & {
  id: number; params: string[]; bounds: TlBound[]; ref: TlRef; items: Map<string, TlSpan & { type: TlType }>; methods: Map<string, TlFunction>;
  /** Its header. */ text: string; foreign?: boolean;
};
export type TlFunction = TlSignature & { generics: string[]; bounds: TlBound[]; body: TlBlock; endLine: number; owner?: TlImpl };
export type TlBlock = TlSpan & { statements: TlStatement[]; value?: TlExpr };
export type TlStatement = TlSpan & ({ kind: 'let'; name: string; type?: TlType; value: TlExpr } | { kind: 'value'; value: TlExpr });
export type TlCallee =
  | { kind: 'function'; name: string; types: TlType[] }
  /** `T::make()`, `Make::make()` or `<T as Make>::make()`. */
  | { kind: 'member'; self: TlType; ref?: TlRef; name: string }
  | { kind: 'make'; of: 'Some' | 'Rc' };
export type TlExpr = TlSpan & (
  | { kind: 'number'; value: bigint; suffix?: string }
  | { kind: 'truth'; value: boolean }
  | { kind: 'text'; value: string }
  | { kind: 'name'; name: string }
  | { kind: 'tuple'; items: TlExpr[] }
  | { kind: 'struct'; name: string; types: TlType[]; fields: { name: string; value: TlExpr }[] }
  | { kind: 'list'; items: TlExpr[]; types: TlType[] }
  | { kind: 'none'; types: TlType[] }
  | { kind: 'call'; callee: TlCallee; args: TlExpr[] }
  | { kind: 'method'; of: TlExpr; name: string; at: TlSpan; args: TlExpr[] }
  | { kind: 'field'; of: TlExpr; name: string; at: TlSpan }
  | { kind: 'binary'; op: string; left: TlExpr; right: TlExpr }
  | { kind: 'unary'; op: '-' | '!'; of: TlExpr }
  | { kind: 'if'; condition: TlExpr; then: TlBlock; otherwise?: TlBlock }
  | { kind: 'format'; print: boolean; pieces: string[]; args: TlExpr[] }
  | { kind: 'block'; block: TlBlock });
export type TlProgram = { source: string; lines: string[]; structs: Map<string, TlStruct>; traits: Map<string, TlTrait>; impls: TlImpl[]; functions: Map<string, TlFunction>; main: TlFunction };
export type TlIssue = { message: string; start: number; end: number };

export const TL_LIMITS = { source: 2000, nesting: 25, items: 30, impls: 16 };
export const TL_INTS = ['i32', 'i64', 'u8'];
/** Types of the standard library and how many arguments they take. */
export const TL_TYPES: Record<string, number> = { i32: 0, i64: 0, u8: 0, bool: 0, str: 0, String: 0, Vec: 1, Option: 1, Rc: 1 };
/** Traits of the standard library. */
export const TL_FOREIGN = ['Default', 'Display', 'Send'];
export const con = (name: string, ...args: TlType[]): TlType => ({ kind: 'con', name, args });
export const UNIT = con('(,)');

const KEYWORDS = ['fn', 'let', 'mut', 'if', 'else', 'while', 'return', 'true', 'false', 'as', 'for', 'loop', 'match', 'struct', 'enum', 'impl', 'use', 'pub', 'const', 'static', 'break', 'continue', 'ref', 'in', 'move', 'mod',
  'trait', 'type', 'where', 'unsafe', 'crate', 'self', 'Self', 'super', 'extern', 'dyn', 'async', 'await'];

class Refusal extends Error {
  constructor(public issue: TlIssue) { super(issue.message); }
}
const refuse = (message: string, at: { start: number; end: number }): never => { throw new Refusal({ message, start: at.start, end: Math.max(at.end, at.start + 1) }); };

/* ------------------------------------------------------------------ showing */

export function showType(type: TlType, name: (id: number) => string = (id) => `?${id}`): string {
  switch (type.kind) {
    case 'param': return type.name;
    case 'hole': return '_';
    case 'var': return name(type.id);
    case 'proj': return type.of.args[0]!.kind === 'param' && type.of.args.length === 1 ? `${showType(type.of.args[0]!, name)}::${type.name}` : `<${showType(type.of.args[0]!, name)} as ${showTrait(type.of, name)}>::${type.name}`;
    default: {
      const args = type.args.map((arg) => showType(arg, name));
      if (type.name === '(,)') return `(${args.join(', ')}${args.length === 1 ? ',' : ''})`;
      return `${type.name === 'str' ? '&str' : type.name}${args.length ? `<${args.join(', ')}>` : ''}`;
    }
  }
}
export const showTrait = (ref: TlRef, name?: (id: number) => string): string => `${ref.trait}${ref.args.length > 1 ? `<${ref.args.slice(1).map((arg) => showType(arg, name)).join(', ')}>` : ''}`;
export const showRef = (ref: TlRef, name?: (id: number) => string): string => `${showType(ref.args[0]!, name)}: ${showTrait(ref, name)}`;

export function mapType(type: TlType, change: (part: TlType) => TlType | undefined): TlType {
  const changed = change(type);
  if (changed) return changed;
  if (type.kind === 'con') return type.args.length ? { ...type, args: type.args.map((arg) => mapType(arg, change)) } : type;
  if (type.kind === 'proj') return { ...type, of: { ...type.of, args: type.of.args.map((arg) => mapType(arg, change)) } };
  return type;
}
export type TlSubst = Map<string, TlType>;
export const substitute = (type: TlType, by: TlSubst): TlType => mapType(type, (part) => (part.kind === 'param' ? by.get(part.name) ?? part : undefined));
export const substituteRef = (ref: TlRef, by: TlSubst): TlRef => ({ trait: ref.trait, args: ref.args.map((arg) => substitute(arg, by)) });
/** Everything that a type mentions, itself included. */
export function visit(type: TlType, see: (part: TlType) => void) {
  see(type);
  for (const arg of type.kind === 'con' ? type.args : type.kind === 'proj' ? type.of.args : []) visit(arg, see);
}

/* ------------------------------------------------------------------- tokens */

type Token = TlSpan & { text: string; kind: 'name' | 'number' | 'string' | 'sign' | 'end' };
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let [at, line] = [0, 1];
  while (at < source.length) {
    const rest = source.slice(at);
    const blank = /^(?:\s+|\/\/[^\n]*)/.exec(rest);
    if (blank) { line += blank[0].split('\n').length - 1; at += blank[0].length; continue; }
    const found = /^(?:&(?:'static\s+)?str\b|[A-Za-z_]\w*!?(?!=)|[A-Za-z_]\w*|\d[\d_]*(?:i32|i64|u8)?|"[^"\\\n]*"|->|::|==|!=|<=|>=|&&|\|\||[-+*<>=!(){}[\],;:.&])/.exec(rest);
    if (!found) {
      const letter = String.fromCodePoint(rest.codePointAt(0)!);
      return refuse(T('这里不认得 {#0}。', letter), { start: at, end: at + letter.length });
    }
    const [text] = found;
    tokens.push({ text: text.startsWith('&') && text !== '&' && text !== '&&' ? '&str' : text, kind: /^\d/.test(text) ? 'number' : text[0] === '"' ? 'string' : /^[A-Za-z_&]/.test(text) && text !== '&' && text !== '&&' ? 'name' : 'sign', line, start: at, end: at + text.length });
    at += text.length;
  }
  tokens.push({ text: '', kind: 'end', line, start: source.length, end: source.length });
  return tokens;
}

/* --------------------------------------------------------------- raw syntax */

type RawType = TlSpan & (
  | { kind: 'path'; name: string; args: RawType[] }
  | { kind: 'tuple'; items: RawType[] }
  | { kind: 'member'; of: RawType; name: string }
  | { kind: 'as'; of: RawType; trait: RawBound; name: string }
  | { kind: 'hole' });
type RawBound = TlSpan & { name: string; args: RawType[]; items: { name: string; to: RawType }[]; text: string };
type RawWhere = { of: RawType; bound: RawBound };
type RawGenerics = { params: Token[]; where: RawWhere[] };
type RawSignature = TlSpan & { name: string; self: boolean; params: { name: string; type: RawType }[]; result?: RawType };
/** What an expression says about types is resolved while its function is lowered. */
type Lower = (scope: Scope) => TlExpr;
type LowerBlock = (scope: Scope) => TlBlock;
type RawFunction = RawSignature & { generics: RawGenerics; body: LowerBlock; endLine: number };
type RawItem =
  | (TlSpan & { kind: 'struct'; name: string; generics: RawGenerics; tuple: boolean; fields: { name: string; type: RawType }[] })
  | (TlSpan & { kind: 'trait'; name: string; generics: RawGenerics; supers: RawBound[]; items: (TlSpan & { name: string; bounds: RawBound[] })[]; methods: RawSignature[] })
  | (TlSpan & { kind: 'impl'; generics: RawGenerics; trait: RawBound; of: RawType; items: (TlSpan & { name: string; type: RawType })[]; methods: RawFunction[]; text: string })
  | (TlSpan & { kind: 'fn'; fn: RawFunction });
type Scope = {
  params: Set<string>; bounds: { of: TlType; ref: TlRef }[]; self?: TlType; /** The trait whose associated types `Self::Name` means. */ trait?: TlRef;
  type(raw: RawType, open?: boolean): TlType; bound(raw: RawBound, self: TlType): TlBound; knows(name: string): boolean;
};

/* ------------------------------------------------------------------ parsing */

class Parser {
  private at = 0;
  private depth = 0;
  constructor(private source: string, private tokens: Token[], private items: Map<string, 'struct' | 'trait' | 'fn'>) {}
  private get now(): Token { return this.tokens[this.at]!; }
  private next() { return this.tokens[Math.min(this.at + 1, this.tokens.length - 1)]!; }
  private take() { return this.tokens[this.at++]!; }
  private get done(): boolean { return this.now.kind === 'end'; }
  private is(text: string) { return this.now.text === text && this.now.kind !== 'string'; }
  private eat(text: string) { if (!this.is(text)) return false; this.at++; return true; }
  private expect(text: string) {
    if (!this.is(text)) refuse(this.now.kind === 'end' ? T('程序在这里结束了，还缺 {#0}。', text) : T('这里要写 {#0}，不是 {#1}。', text, this.now.text), this.now);
    return this.take();
  }
  private word(what: string) {
    if (this.now.kind !== 'name' || KEYWORDS.includes(this.now.text) || this.now.text.endsWith('!') || this.now.text === '&str') refuse(T('这里要写{#0}。', what), this.now);
    return this.take();
  }
  private span(from: TlSpan): TlSpan { return { line: from.line, start: from.start, end: this.tokens[Math.max(this.at - 1, 0)]!.end }; }
  private nest<R>(work: () => R): R {
    if (++this.depth > TL_LIMITS.nesting) refuse(T('嵌套太深，最多 {#0} 层。', TL_LIMITS.nesting), this.now);
    const result = work();
    this.depth--;
    return result;
  }
  private list<R>(end: string, one: () => R): R[] {
    const found: R[] = [];
    while (!this.is(end)) { found.push(one()); if (!this.eat(',')) break; }
    this.expect(end);
    return found;
  }

  program(): RawItem[] {
    const found: RawItem[] = [];
    while (this.now.kind !== 'end') {
      if (this.eat('use')) {
        const from = this.now;
        while (!this.is(';') && !this.done) this.take();
        const path = this.source.slice(from.start, this.now.start).replace(/\s/g, '');
        if (!['std::fmt::Display', 'std::rc::Rc'].includes(path)) refuse(T('这里只能 use std::fmt::Display 和 std::rc::Rc。'), this.span(from));
        this.expect(';');
        continue;
      }
      const from = this.now;
      if (this.is('struct')) found.push(this.struct());
      else if (this.is('trait')) found.push(this.trait());
      else if (this.is('impl')) found.push(this.impl());
      else if (this.is('fn')) { const fn = this.fn(); found.push({ kind: 'fn', fn, ...this.span(from) }); }
      else refuse(['pub', 'enum', 'mod', 'const', 'static', 'type', 'unsafe', 'extern', 'async'].includes(from.text) ? T('这里没有 {#0}。能写的是 struct、trait、impl 和 fn。', from.text) : T('这里要写 struct、trait、impl 或 fn。'), from);
      if (found.length > TL_LIMITS.items) refuse(T('最多写 {#0} 项。', TL_LIMITS.items), from);
    }
    return found;
  }
  private generics(): RawGenerics {
    const params: Token[] = [];
    const where: RawWhere[] = [];
    if (this.eat('<')) this.list('>', () => {
      const name = this.word(T('类型参数的名字'));
      if (params.some((one) => one.text === name.text)) refuse(T('类型参数 {#0} 写了两次。', name.text), name);
      params.push(name);
      if (this.eat(':')) for (const bound of this.bounds()) where.push({ of: { kind: 'path', name: name.text, args: [], line: name.line, start: name.start, end: name.end }, bound });
    });
    return { params, where };
  }
  private where(into: RawGenerics) {
    if (!this.eat('where')) return;
    while (!this.is('{') && !this.is(';') && this.now.kind !== 'end') {
      const of = this.type();
      this.expect(':');
      for (const bound of this.bounds()) into.where.push({ of, bound });
      if (!this.eat(',')) break;
    }
  }
  private bounds(): RawBound[] {
    const found: RawBound[] = [];
    do found.push(this.bound()); while (this.eat('+'));
    return found;
  }
  private bound(): RawBound {
    const name = this.word(T('trait 的名字'));
    const args: RawType[] = [];
    const items: RawBound['items'] = [];
    if (this.eat('<')) this.list('>', () => {
      if (this.now.kind === 'name' && this.next().text === '=') { const item = this.take().text; this.take(); items.push({ name: item, to: this.type() }); }
      else args.push(this.type());
    });
    const span = this.span(name);
    return { name: name.text, args, items, text: this.source.slice(span.start, span.end), ...span };
  }
  private type(): RawType {
    return this.nest(() => {
      const from = this.now;
      let found: RawType;
      if (this.eat('(')) {
        const items: RawType[] = [];
        let comma = false;
        while (!this.is(')')) { items.push(this.type()); comma = this.eat(','); if (!comma) break; }
        this.expect(')');
        found = items.length === 1 && !comma ? items[0]! : { kind: 'tuple', items, ...this.span(from) };
      } else if (this.eat('<')) {
        const of = this.type();
        this.expect('as');
        const trait = this.bound();
        this.expect('>'); this.expect('::');
        const name = this.word(T('关联类型的名字')).text;
        found = { kind: 'as', of, trait, name, ...this.span(from) };
      } else if (this.eat('&str')) found = { kind: 'path', name: 'str', args: [], ...this.span(from) };
      else if (this.is('&') || this.is('[')) return refuse(T('这里的类型没有引用和数组，只有 &str 例外。'), from);
      else if (this.is('_')) { this.take(); found = { kind: 'hole', ...this.span(from) }; }
      else {
        if (!this.is('Self') && (this.now.kind !== 'name' || KEYWORDS.includes(this.now.text))) refuse(T('这里要写类型。'), this.now);
        const name = this.take().text;
        const args = this.eat('<') ? this.list('>', () => this.type()) : [];
        found = { kind: 'path', name, args, ...this.span(from) };
      }
      while (this.is('::') && this.next().kind === 'name') { this.take(); const name = this.word(T('关联类型的名字')).text; found = { kind: 'member', of: found, name, ...this.span(from) }; }
      return found;
    });
  }
  private struct(): RawItem {
    const from = this.take();
    const name = this.word(T('结构体的名字')).text;
    const generics = this.generics();
    if (generics.where.length) refuse(T('结构体的类型参数在这里不能带条件。'), generics.where[0]!.bound);
    const fields: { name: string; type: RawType }[] = [];
    let tuple = true;
    if (this.eat('{')) { tuple = false; this.list('}', () => { const field = this.word(T('字段的名字')); this.expect(':'); if (fields.some((one) => one.name === field.text)) refuse(T('字段 {#0} 写了两次。', field.text), field); fields.push({ name: field.text, type: this.type() }); }); }
    else { if (this.eat('(')) this.list(')', () => fields.push({ name: String(fields.length), type: this.type() })); this.expect(';'); }
    return { kind: 'struct', name, generics, tuple, fields, ...this.span(from) };
  }
  private signature(): { signature: RawSignature; generics: RawGenerics } {
    const from = this.expect('fn');
    const name = this.word(T('函数的名字')).text;
    const generics = this.generics();
    this.expect('(');
    let self = false;
    if (this.is('&') && this.next().text === 'self') refuse(T('这里的方法都写 self，不写 &self。'), this.now);
    if (this.eat('self')) { self = true; if (!this.is(')')) this.expect(','); }
    const params = this.list(')', () => { const param = this.word(T('参数的名字')); this.expect(':'); return { name: param.text, type: this.type() }; });
    const result = this.eat('->') ? this.type() : undefined;
    this.where(generics);
    return { signature: { name, self, params, ...(result ? { result } : {}), ...this.span(from) }, generics };
  }
  private trait(): RawItem {
    const from = this.take();
    const name = this.word(T('trait 的名字')).text;
    const generics = this.generics();
    const supers = this.eat(':') ? this.bounds() : [];
    this.where(generics);
    if (generics.where.length) refuse(T('trait 的类型参数在这里不能带条件，父 trait 写在冒号后面。'), generics.where[0]!.bound);
    this.expect('{');
    const items: (TlSpan & { name: string; bounds: RawBound[] })[] = [];
    const methods: RawSignature[] = [];
    while (!this.eat('}')) {
      const start = this.now;
      if (this.eat('type')) {
        const item = this.word(T('关联类型的名字')).text;
        const bounds = this.eat(':') ? this.bounds() : [];
        this.expect(';');
        items.push({ name: item, bounds, ...this.span(start) });
      } else {
        const { signature, generics: own } = this.signature();
        if (own.params.length || own.where.length) refuse(T('trait 的方法在这里不能再带类型参数。'), signature);
        if (this.is('{')) refuse(T('trait 里的方法在这里只写签名，后面用分号结束。'), this.now);
        this.expect(';');
        methods.push(signature);
      }
      const names = [...items, ...methods].map((one) => one.name);
      if (new Set(names).size < names.length) refuse(T('trait {#0} 里有两个同名的成员。', name), this.span(start));
    }
    return { kind: 'trait', name, generics, supers, items, methods, ...this.span(from) };
  }
  private impl(): RawItem {
    const from = this.take();
    const generics = this.generics();
    if (this.is('!')) refuse(T('这里不能写 impl !Trait。'), this.now);
    const trait = this.bound();
    if (this.is('{')) refuse(T('这里只有 impl Trait for 类型，没有类型自己的 impl。'), this.span(from));
    this.expect('for');
    const of = this.type();
    this.where(generics);
    const text = this.source.slice(from.start, this.now.start).replace(/\s+/g, ' ').trim();
    this.expect('{');
    const items: (TlSpan & { name: string; type: RawType })[] = [];
    const methods: RawFunction[] = [];
    while (!this.eat('}')) {
      const start = this.now;
      if (this.eat('type')) { const item = this.word(T('关联类型的名字')).text; this.expect('='); const type = this.type(); this.expect(';'); items.push({ name: item, type, ...this.span(start) }); }
      else methods.push(this.fn());
    }
    return { kind: 'impl', generics, trait, of, items, methods, text, ...this.span(from) };
  }
  private fn(): RawFunction {
    const { signature, generics } = this.signature();
    const body = this.block();
    return { ...signature, generics, body, endLine: this.tokens[this.at - 1]!.line };
  }

  private block(): LowerBlock {
    return this.nest(() => {
      const from = this.expect('{');
      const statements: ((scope: Scope) => TlStatement)[] = [];
      let value: Lower | undefined;
      while (!this.is('}')) {
        const start = this.now;
        if (this.eat('let')) {
          if (this.is('mut')) refuse(T('这里的变量都不能改，所以没有 mut。'), this.now);
          const name = this.word(T('变量的名字')).text;
          const type = this.eat(':') ? this.type() : undefined;
          this.expect('=');
          const of = this.expression();
          this.expect(';');
          const span = this.span(start);
          statements.push((scope) => ({ kind: 'let', name, ...(type ? { type: scope.type(type) } : {}), value: of(scope), ...span }));
          continue;
        }
        const bare = this.is('if') || this.is('{');
        const of = this.expression();
        if (this.is('}')) { value = of; break; }
        if (!this.eat(';') && !bare) this.expect(';');
        const span = this.span(start);
        statements.push((scope) => ({ kind: 'value', value: of(scope), ...span }));
      }
      this.expect('}');
      const span = this.span(from);
      return (scope) => ({ statements: statements.map((one) => one(scope)), ...(value ? { value: value(scope) } : {}), ...span });
    });
  }
  private expression(level = 0): Lower {
    const LEVELS = [['||'], ['&&'], ['==', '!=', '<', '>', '<=', '>='], ['+', '-'], ['*']];
    if (level === LEVELS.length) return this.unary();
    const from = this.now;
    let left = this.expression(level + 1);
    while (this.now.kind === 'sign' && LEVELS[level]!.includes(this.now.text)) {
      const op = this.take().text;
      const right = this.expression(level + 1);
      const [before, span] = [left, this.span(from)];
      left = (scope) => ({ kind: 'binary', op, left: before(scope), right: right(scope), ...span });
      if (level === 2 && LEVELS[2]!.includes(this.now.text)) refuse(T('比较不能连着写。'), this.now);
    }
    return left;
  }
  private unary(): Lower {
    return this.nest(() => {
      const from = this.now;
      if (this.is('&')) refuse(T('这里没有引用。'), from);
      if (this.is('-') || this.is('!')) { const op = this.take().text as '-' | '!'; const of = this.unary(); const span = this.span(from); return (scope) => ({ kind: 'unary', op, of: of(scope), ...span }); }
      let found = this.primary();
      while (this.is('.')) {
        this.take();
        const at = this.now;
        // `x.0.1` arrives as one number after the first dot only if it has no second dot, since numbers have no fraction here.
        if (at.kind !== 'number' && at.kind !== 'name') refuse(T('点后面要写字段或方法。'), at);
        this.take();
        const [of, span] = [found, this.span(from)];
        const place: TlSpan = { line: at.line, start: at.start, end: at.end };
        if (this.is('::')) refuse(T('方法在这里不能带类型实参。'), this.now);
        if (at.kind === 'name' && this.eat('(')) {
          const args = this.list(')', () => this.expression());
          const all = this.span(from);
          found = (scope) => ({ kind: 'method', of: of(scope), name: at.text, at: place, args: args.map((one) => one(scope)), ...all });
        } else found = (scope) => ({ kind: 'field', of: of(scope), name: at.text, at: place, ...span });
      }
      return found;
    });
  }
  private types(): RawType[] { return this.is('::') && this.next().text === '<' ? (this.take(), this.take(), this.list('>', () => this.type())) : []; }
  private primary(): Lower {
    const from = this.now;
    if (from.kind === 'number') {
      this.take();
      const [, digits, suffix] = /^([\d_]+?)_?(i32|i64|u8)?$/.exec(from.text)!;
      const value = BigInt(digits!.replaceAll('_', ''));
      if (value > 2n ** 63n) refuse(T('这个数太大。'), from);
      const span = this.span(from);
      return () => ({ kind: 'number', value, ...(suffix ? { suffix } : {}), ...span });
    }
    if (from.kind === 'string') { this.take(); const span = this.span(from); return () => ({ kind: 'text', value: from.text.slice(1, -1), ...span }); }
    if (this.is('true') || this.is('false')) { this.take(); const span = this.span(from); return () => ({ kind: 'truth', value: from.text === 'true', ...span }); }
    if (this.eat('(')) {
      const items: Lower[] = [];
      let comma = false;
      while (!this.is(')')) { items.push(this.expression()); comma = this.eat(','); if (!comma) break; }
      this.expect(')');
      const span = this.span(from);
      if (items.length === 1 && !comma) return items[0]!;
      return (scope) => ({ kind: 'tuple', items: items.map((one) => one(scope)), ...span });
    }
    if (this.is('{')) { const block = this.block(); const span = this.span(from); return (scope) => ({ kind: 'block', block: block(scope), ...span }); }
    if (this.eat('if')) {
      const condition = this.expression();
      const then = this.block();
      let otherwise: LowerBlock | undefined;
      if (this.eat('else')) {
        if (this.is('if')) { const inner = this.nest(() => this.primary()); const span = this.span(from); otherwise = (scope) => ({ statements: [], value: inner(scope), ...span }); } else otherwise = this.block();
      }
      const span = this.span(from);
      return (scope) => ({ kind: 'if', condition: condition(scope), then: then(scope), ...(otherwise ? { otherwise: otherwise(scope) } : {}), ...span });
    }
    if (this.is('vec!')) {
      this.take(); this.expect('[');
      const items = this.list(']', () => this.expression());
      const span = this.span(from);
      return (scope) => ({ kind: 'list', items: items.map((one) => one(scope)), types: [], ...span });
    }
    if (this.is('format!') || this.is('println!')) {
      const print = this.take().text === 'println!';
      this.expect('(');
      if (print && this.eat(')')) { const span = this.span(from); return () => ({ kind: 'format', print, pieces: [''], args: [], ...span }); }
      const text = this.now;
      if (text.kind !== 'string') refuse(T('这里要写一段文字，例如 "{}"。'), text);
      this.take();
      const rest: Lower[] = [];
      while (this.eat(',') && !this.is(')')) rest.push(this.expression());
      this.expect(')');
      const span = this.span(from);
      const pieces: string[] = [''];
      const args: Lower[] = [];
      let used = 0;
      for (const [part, name] of text.text.slice(1, -1).matchAll(/\{\{|\}\}|\{([A-Za-z_]\w*)?\}|[{}]|[^{}]+/g)) {
        if (part === '{{' || part === '}}') pieces.push(pieces.pop()! + part[0]);
        else if (part[0] !== '{' && part[0] !== '}') pieces.push(pieces.pop()! + part);
        else if (part.length === 1) refuse(T('格式里只能用 {} 或 {名字}。'), text);
        else { pieces.push(''); const one = name ? ((): Lower => () => ({ kind: 'name', name, line: text.line, start: text.start, end: text.end }))() : rest[used++]; if (!one) return refuse(T('{} 比后面的值多。'), text); args.push(one); }
      }
      if (used < rest.length) refuse(T('后面的值比 {} 多。'), text);
      return (scope) => ({ kind: 'format', print, pieces, args: args.map((one) => one(scope)), ...span });
    }
    if (this.is('<')) {
      const raw = this.type();
      if (raw.kind !== 'as') return refuse(T('这里要写 <类型 as Trait>::函数。'), raw);
      return this.callMember(from, (scope) => { const self = scope.type(raw.of); return { self, ref: scope.bound(raw.trait, self).ref }; }, raw.name);
    }
    if (from.kind !== 'name' || (KEYWORDS.includes(from.text) && from.text !== 'self' && from.text !== 'Self')) return refuse((from.kind as string) === 'end' ? T('程序在这里结束了，还缺一个表达式。') : T('这里要写一个表达式。'), from);
    if (from.text.endsWith('!')) refuse(T('这里没有宏 {#0}，只有 println!、format! 和 vec!。', from.text), from);
    // A path: a variable, a function, a constructor, or a type or trait followed by `::name`.
    this.take();
    const named = this.items.get(from.text);
    if (named === 'fn' || from.text === 'Some' || from.text === 'None') {
      const types = this.types();
      if (from.text === 'None') { const span = this.span(from); return (scope) => ({ kind: 'none', types: types.map((one) => scope.type(one)), ...span }); }
      if (!this.is('(')) refuse(T('这里要写括号来调用 {#0}。', from.text), this.now);
      const args = this.args();
      const span = this.span(from);
      return (scope) => ({ kind: 'call', callee: named === 'fn' ? { kind: 'function', name: from.text, types: types.map((one) => scope.type(one)) } : { kind: 'make', of: 'Some' }, args: args.map((one) => one(scope)), ...span });
    }
    const isType = named === 'struct' || from.text in TL_TYPES || from.text === 'Self' || from.text === '&str';
    const isTrait = named === 'trait' || TL_FOREIGN.includes(from.text);
    if (!isType && !isTrait && !this.is('::')) {
      if (this.is('(')) refuse(T('没有叫 {#0} 的函数。', from.text), from);
      const span = this.span(from);
      return () => ({ kind: 'name', name: from.text, ...span });
    }
    if (isTrait) {
      const args: RawType[] = this.types();
      if (!this.is('::')) refuse(T('这里要写 {#0}::函数。', from.text), from);
      const raw: RawBound = { name: from.text, args, items: [], text: from.text, ...this.span(from) };
      this.expect('::');
      const name = this.word(T('函数的名字')).text;
      return this.callMember(from, (scope) => ({ self: { kind: 'hole' }, ref: scope.bound(raw, { kind: 'hole' }).ref }), name);
    }
    const args = this.types();
    const raw: RawType = { kind: 'path', name: from.text === '&str' ? 'str' : from.text, args, ...this.span(from) };
    if (this.is('::')) {
      this.take();
      const name = this.word(T('函数的名字')).text;
      if (name === 'new' && (from.text === 'Vec' || from.text === 'Rc')) {
        const values = this.args();
        const span = this.span(from);
        if (values.length !== (from.text === 'Vec' ? 0 : 1)) refuse(T('参数的个数不对。'), span);
        if (from.text === 'Vec') return (scope) => ({ kind: 'list', items: [], types: args.map((one) => scope.type(one)), ...span });
        return (scope) => ({ kind: 'call', callee: { kind: 'make', of: 'Rc' }, args: values.map((one) => one(scope)), ...span });
      }
      // `Vec::default()` leaves the arguments open.
      return this.callMember(from, (scope) => ({ self: !args.length && TL_TYPES[raw.name === 'Self' ? '' : raw.name] === 1 ? con(raw.name, { kind: 'hole' }) : scope.type(raw, true) }), name);
    }
    if (named !== 'struct') refuse(from.text === 'Self' ? T('这里不能用 Self 造一个值，请写出结构体的名字。') : T('这里要写 {#0}::函数。', from.text), from);
    if (this.is('{')) {
      this.take();
      const fields = this.list('}', () => { const field = this.word(T('字段的名字')); if (!this.eat(':')) { const at = { line: field.line, start: field.start, end: field.end }; return { name: field.text, at, value: (): TlExpr => ({ kind: 'name', name: field.text, ...at }) }; } return { name: field.text, at: field, value: this.expression() as Lower }; });
      const span = this.span(from);
      return (scope) => ({ kind: 'struct', name: from.text, types: args.map((one) => scope.type(one)), fields: fields.map((one) => ({ name: one.name, value: one.value(scope) })), ...span });
    }
    const values = this.is('(') ? this.args() : [];
    const span = this.span(from);
    return (scope) => ({ kind: 'struct', name: from.text, types: args.map((one) => scope.type(one)), fields: values.map((one, index) => ({ name: String(index), value: one(scope) })), ...span });
  }
  private args() { this.expect('('); return this.list(')', () => this.expression()); }
  private callMember(from: TlSpan, of: (scope: Scope) => { self: TlType; ref?: TlRef }, name: string): Lower {
    if (!this.is('(')) refuse(T('这里要写括号来调用 {#0}。', name), this.now);
    const args = this.args();
    const span = this.span(from);
    return (scope) => ({ kind: 'call', callee: { kind: 'member', ...of(scope), name }, args: args.map((one) => one(scope)), ...span });
  }
}

/* ---------------------------------------------------------------- resolving */

const foreign = { line: 0, start: 0, end: 0, foreign: true };
export const FOREIGN_TRAITS: TlTrait[] = [
  { name: 'Default', params: [], supers: [], items: [], methods: [{ name: 'default', self: false, params: [], result: { kind: 'param', name: 'Self' }, line: 0, start: 0, end: 0 }], ...foreign },
  { name: 'Display', params: [], supers: [], items: [], methods: [], ...foreign },
  { name: 'Send', params: [], supers: [], items: [], methods: [], ...foreign },
];

export function readTraits(source: string): { ok: true; program: TlProgram } | { ok: false; issue: TlIssue } {
  try {
    if (source.length > TL_LIMITS.source) refuse(T('程序太长，最多 {#0} 个字符。', TL_LIMITS.source), { start: TL_LIMITS.source, end: source.length });
    const tokens = tokenize(source);
    const names = new Map<string, 'struct' | 'trait' | 'fn'>();
    tokens.forEach((token, index) => {
      const next = tokens[index + 1];
      // Methods are not names of their own.
      const inside = tokens.slice(0, index).reduce((depth, one) => depth + (one.kind !== 'sign' ? 0 : one.text === '{' ? 1 : one.text === '}' ? -1 : 0), 0) > 0;
      if (token.kind !== 'name' || inside || !['struct', 'trait', 'fn'].includes(token.text) || next?.kind !== 'name') return;
      if (next.text in TL_TYPES || TL_FOREIGN.includes(next.text) || ['Some', 'None', 'Sized', 'Self'].includes(next.text)) refuse(T('{#0} 是标准库的名字，请换一个。', next.text), next);
      if (names.has(next.text)) refuse(T('{#0} 定义了两次。', next.text), next);
      names.set(next.text, token.text as 'fn');
    });
    const raw = new Parser(source, tokens, names).program();
    return { ok: true, program: resolve(source, raw) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, issue: error.issue };
    throw error;
  }
}

function resolve(source: string, raw: RawItem[]): TlProgram {
  const structs = new Map<string, TlStruct>();
  const traits = new Map<string, TlTrait>(FOREIGN_TRAITS.map((one) => [one.name, one]));
  const heads = new Map<string, Extract<RawItem, { kind: 'struct' | 'trait' }>>();
  for (const item of raw) if (item.kind === 'struct' || item.kind === 'trait') heads.set(item.name, item);
  const arity = (name: string) => { const own = heads.get(name); return own?.kind === 'struct' ? own.generics.params.length : TL_TYPES[name]; };
  /** The associated types of a trait, by name, before the traits themselves are resolved. */
  const itemsOf = (name: string) => { const own = heads.get(name); return own?.kind === 'trait' ? own.items.map((one) => one.name) : []; };
  const supersOf = (name: string): RawBound[] => { const own = heads.get(name); return own?.kind === 'trait' ? own.supers : []; };

  function scope(params: string[], self?: TlType, trait?: TlRef): Scope {
    const made: Scope = {
      params: new Set(params), bounds: [], ...(self ? { self } : {}), ...(trait ? { trait } : {}), knows: (name) => made.params.has(name),
      type(one: RawType, open?: boolean): TlType {
        if (one.kind === 'hole') return { kind: 'hole' };
        if (one.kind === 'tuple') return con('(,)', ...one.items.map((item) => made.type(item)));
        if (one.kind === 'as') {
          const of = made.type(one.of);
          const { ref } = made.bound(one.trait, of);
          if (!itemsOf(ref.trait).includes(one.name)) refuse(T('trait {#0} 里没有关联类型 {#1}。', ref.trait, one.name), one);
          return { kind: 'proj', of: ref, name: one.name };
        }
        if (one.kind === 'member') {
          const of = made.type(one.of);
          const found = member(of, one.name, one.of.kind === 'path' && one.of.name === 'Self');
          if (!found) return refuse(T('不知道 {#0}::{#1} 是哪个 trait 的关联类型。可以写成 <{#0} as Trait>::{#1}。', showType(of), one.name), one);
          return { kind: 'proj', of: found, name: one.name };
        }
        if (one.name === 'Self') { if (!made.self) refuse(T('这里没有 Self。'), one); return made.self!; }
        if (made.params.has(one.name)) { if (one.args.length) refuse(T('类型参数 {#0} 后面不能再带类型。', one.name), one); return { kind: 'param', name: one.name }; }
        const count = arity(one.name);
        if (count === undefined) return refuse(heads.has(one.name) || TL_FOREIGN.includes(one.name) ? T('{#0} 是 trait，不是类型。', one.name) : T('没有类型 {#0}。', one.name), one);
        if (open && !one.args.length && count) return con(one.name, ...Array.from({ length: count }, (): TlType => ({ kind: 'hole' })));
        if (one.args.length !== count) refuse(T('{#0} 要带 {#1} 个类型。', one.name === 'str' ? '&str' : one.name, count), one);
        return con(one.name, ...one.args.map((arg) => made.type(arg)));
      },
      bound(one: RawBound, of: TlType): TlBound {
        const own = heads.get(one.name);
        if (own?.kind !== 'trait' && !TL_FOREIGN.includes(one.name)) refuse(own || one.name in TL_TYPES || made.params.has(one.name) ? T('{#0} 是类型，不是 trait。', one.name) : T('没有 trait {#0}。', one.name), one);
        const count = own?.kind === 'trait' ? own.generics.params.length : 0;
        // `To::to(x)` leaves the arguments open.
        const args = !one.args.length && of.kind === 'hole' ? Array.from({ length: count }, (): TlType => ({ kind: 'hole' })) : one.args.map((arg) => made.type(arg));
        if (args.length !== count) refuse(T('{#0} 要带 {#1} 个类型。', one.name, count), one);
        for (const item of one.items) if (!itemsOf(one.name).includes(item.name)) refuse(T('trait {#0} 里没有关联类型 {#1}。', one.name, item.name), one);
        return { ref: { trait: one.name, args: [of, ...args] }, items: one.items.map((item) => ({ name: item.name, to: made.type(item.to) })), text: one.text.replace(/\s+/g, ' '), line: one.line, start: one.start, end: one.end };
      },
    } as Scope;
    /** The trait that gives `of::name`, from the bounds in scope and their supertraits. */
    function member(of: TlType, name: string, isSelf: boolean): TlRef | undefined {
      const key = showType(of);
      const seen = new Set<string>();
      const search = (ref: TlRef): TlRef | undefined => {
        if (seen.has(showRef(ref))) return undefined;
        seen.add(showRef(ref));
        if (itemsOf(ref.trait).includes(name)) return ref;
        const own = heads.get(ref.trait);
        if (own?.kind !== 'trait') return undefined;
        const inner = scope(own.generics.params.map((one) => one.text), { kind: 'param', name: 'Self' });
        const by: TlSubst = new Map([['Self', ref.args[0]!], ...own.generics.params.map((one, index): [string, TlType] => [one.text, ref.args[index + 1]!])]);
        for (const one of supersOf(ref.trait)) { const found = search(substituteRef(inner.bound({ ...one, items: [] }, { kind: 'param', name: 'Self' }).ref, by)); if (found) return found; }
        return undefined;
      };
      if (isSelf && made.trait) { const found = search(made.trait); if (found) return found; }
      for (const bound of made.bounds) if (showType(bound.of) === key) { const found = search(bound.ref); if (found) return found; }
      return undefined;
    }
    return made;
  }
  /** Bounds may use each other's associated types, so the traits are known before the types that follow `=`. */
  function lowerWhere(where: RawWhere[], into: Scope): TlBound[] {
    for (const one of where) if (one.of.kind === 'path') { const of = into.type(one.of); into.bounds.push({ of, ref: into.bound({ ...one.bound, items: [], args: one.bound.args.map((arg): RawType => (arg.kind === 'member' ? { ...arg, kind: 'hole' } as RawType : arg)) }, of).ref }); }
    const found = where.map((one) => { const of = into.type(one.of); return into.bound(one.bound, of); });
    into.bounds = found.map((one) => ({ of: one.ref.args[0]!, ref: one.ref }));
    return found;
  }
  const noHoles = (type: TlType, at: TlSpan) => { visit(type, (part) => { if (part.kind === 'hole') refuse(T('签名里的类型要写清楚，不能用 _。'), at); }); return type; };
  const signature = (one: RawSignature, into: Scope): TlSignature => ({
    name: one.name, self: one.self, params: one.params.map((param) => ({ name: param.name, type: noHoles(into.type(param.type), param.type) })), result: one.result ? noHoles(into.type(one.result), one.result) : UNIT, line: one.line, start: one.start, end: one.end,
  });

  for (const item of raw) {
    if (item.kind !== 'struct') continue;
    const params = item.generics.params.map((one) => one.text);
    const into = scope(params);
    const fields = item.fields.map((field) => ({ name: field.name, type: noHoles(into.type(field.type), field.type) }));
    const used = new Set<string>();
    for (const field of fields) visit(field.type, (part) => { if (part.kind === 'param') used.add(part.name); });
    const idle = item.generics.params.find((one) => !used.has(one.text));
    if (idle) refuse(T('结构体 {#0} 的字段没有用到类型参数 {#1}，Rust 不允许这样（E0392）。', item.name, idle.text), idle);
    structs.set(item.name, { name: item.name, params, tuple: item.tuple, fields, line: item.line, start: item.start, end: item.end });
  }
  // A struct must not hold itself without a `Vec` or an `Rc` in between.
  for (const start of structs.values()) {
    const seen = new Set<string>();
    const holds = (type: TlType): boolean => {
      if (type.kind !== 'con' || type.name === 'Vec' || type.name === 'Rc') return false;
      if (type.name === start.name) return true;
      const own = structs.get(type.name);
      if (own && !seen.has(own.name)) { seen.add(own.name); if (own.fields.some((field) => holds(field.type))) return true; }
      return type.args.some(holds);
    };
    if (start.fields.some((field) => holds(field.type))) refuse(T('结构体 {#0} 里面直接装着它自己，大小没有尽头（E0072）。中间放一个 Vec 就行。', start.name), start);
  }
  for (const item of raw) {
    if (item.kind !== 'trait') continue;
    const params = item.generics.params.map((one) => one.text);
    const self: TlType = { kind: 'param', name: 'Self' };
    const ref: TlRef = { trait: item.name, args: [self, ...params.map((name): TlType => ({ kind: 'param', name }))] };
    const into = scope(params, self, ref);
    traits.set(item.name, {
      name: item.name, params, supers: item.supers.map((one) => into.bound(one, self)), line: item.line, start: item.start, end: item.end,
      items: item.items.map((one) => ({ name: one.name, bounds: one.bounds.map((bound) => into.bound(bound, { kind: 'proj', of: ref, name: one.name })), line: one.line, start: one.start, end: one.end })),
      methods: item.methods.map((one) => signature(one, into)),
    });
  }
  // A trait must not be its own supertrait.
  for (const start of traits.values()) {
    const seen = new Set<string>();
    const reaches = (name: string): boolean => traits.get(name)!.supers.some((one) => one.ref.trait === start.name || (!seen.has(one.ref.trait) && (seen.add(one.ref.trait), reaches(one.ref.trait))));
    if (reaches(start.name)) refuse(T('trait {#0} 绕了一圈，成了自己的父 trait（E0391）。', start.name), start);
  }
  const lowerFunction = (one: RawFunction, outer: string[], bounds: { of: TlType; ref: TlRef }[], self?: TlType, trait?: TlRef): TlFunction => {
    const params = one.generics.params.map((param) => param.text);
    const taken = one.generics.params.find((param) => outer.includes(param.text));
    if (taken) refuse(T('类型参数 {#0} 写了两次。', taken.text), taken);
    const into = scope([...outer, ...params], self, trait);
    into.bounds = [...bounds];
    const own = lowerWhere(one.generics.where, into);
    into.bounds = [...bounds, ...into.bounds];
    if (new Set(one.params.map((param) => param.name)).size < one.params.length) refuse(T('有两个参数同名。'), one);
    return { ...signature(one, into), generics: params, bounds: own, body: one.body(into), endLine: one.endLine };
  };
  const impls: TlImpl[] = [];
  const functions = new Map<string, TlFunction>();
  for (const item of raw) {
    if (item.kind === 'fn') {
      if (item.fn.self) refuse(T('只有 trait 的方法才有 self。'), item);
      functions.set(item.fn.name, lowerFunction(item.fn, [], []));
    }
    if (item.kind !== 'impl') continue;
    if (item.trait.name === 'Send' || item.trait.name === 'Display') refuse(item.trait.name === 'Send' ? T('Send 由编译器自己判断，这里不能写它的 impl。') : T('这里不能写 Display 的 impl，只能把它用作条件。'), item.trait);
    const params = item.generics.params.map((one) => one.text);
    const into = scope(params);
    const early = into.type(item.of);
    into.self = early;
    const bounds = lowerWhere(item.generics.where, into);
    const self = noHoles(into.type(item.of), item.of);
    if (item.trait.items.length) refuse(T('关联类型写在花括号里面：type 名字 = 类型;。'), item.trait);
    const { ref } = into.bound(item.trait, self);
    ref.args.forEach((arg) => noHoles(arg, item.trait));
    const trait = traits.get(ref.trait)!;
    into.trait = ref;
    const items = new Map<string, TlSpan & { type: TlType }>();
    for (const one of item.items) {
      if (!trait.items.some((other) => other.name === one.name)) refuse(T('trait {#0} 里没有关联类型 {#1}。', trait.name, one.name), one);
      if (items.has(one.name)) refuse(T('{#0} 定义了两次。', one.name), one);
      items.set(one.name, { type: noHoles(into.type(one.type), one.type), line: one.line, start: one.start, end: one.end });
    }
    const made: TlImpl = { id: impls.length, params, bounds, ref, items, methods: new Map(), text: item.text, line: item.line, start: item.start, end: item.end };
    for (const one of item.methods) {
      const like = trait.methods.find((other) => other.name === one.name);
      if (!like) refuse(T('trait {#0} 里没有方法 {#1}。', trait.name, one.name), one);
      if (one.generics.params.length || one.generics.where.length) refuse(T('trait 的方法在这里不能再带类型参数。'), one);
      if (made.methods.has(one.name)) refuse(T('{#0} 定义了两次。', one.name), one);
      if (like!.self !== one.self || like!.params.length !== one.params.length) refuse(T('方法 {#0} 的参数和 trait 里写的不一样。', one.name), one);
      made.methods.set(one.name, { ...lowerFunction(one, params, into.bounds, self, ref), owner: made });
    }
    const missing = [...trait.items.map((one) => one.name), ...trait.methods.map((one) => one.name)].filter((name) => !items.has(name) && !made.methods.has(name));
    if (missing.length) refuse(T('这个 impl 还缺 {#0}（E0046）。', missing.join(', ')), item);
    impls.push(made);
    if (impls.length > TL_LIMITS.impls) refuse(T('最多写 {#0} 个 impl。', TL_LIMITS.impls), item);
  }
  const main = functions.get('main');
  if (!main) return refuse(T('还缺 fn main() { … }。'), { start: source.length, end: source.length });
  if (main.generics.length || main.params.length || showType(main.result) !== '()') refuse(T('main 没有参数，也没有返回值。'), main);
  return { source, lines: source.replace(/\n$/, '').split('\n'), structs, traits, impls, functions, main };
}
