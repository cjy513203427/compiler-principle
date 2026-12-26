import { T } from '../i18n';

/**
 * The input of the lab on contracts: whole numbers, `bool` and slices that are only read, with `requires`, `ensures`, `invariant`
 * and `measure`. The reader infers the types and lowers each function to statements in which every obligation of an
 * operator, an index or a cast stands on its own as a `check` in front of the value that needs it.
 */

export type RtSpan = { line: number; start: number; end: number };
export type RtNumber = 'u8' | 'u32' | 'usize';
export type RtType = RtNumber | 'bool' | '&[u8]' | '&[u32]';
export type RtOrder = '≡' | '≢' | '<' | '≤';
export type RtTerm =
  | { kind: 'number'; value: bigint }
  | { kind: 'truth'; value: boolean }
  | { kind: 'name'; name: string }
  | { kind: 'length'; of: RtTerm }
  | { kind: 'item'; of: RtTerm; index: RtTerm }
  | { kind: 'list'; items: bigint[] }
  /** `-` is the subtraction of a program, `∸` that of a contract, which stops at 0. `type` is what the program computes in. */
  | { kind: 'math'; op: '+' | '-' | '∸' | '*' | '/' | '%'; type?: RtNumber; left: RtTerm; right: RtTerm }
  | { kind: 'cast'; to: RtNumber; of: RtTerm }
  | { kind: 'order'; op: RtOrder; left: RtTerm; right: RtTerm }
  | { kind: 'both' | 'either' | 'implies'; left: RtTerm; right: RtTerm }
  | { kind: 'not'; of: RtTerm };
export type RtClause = RtSpan & { name?: string; prop: RtTerm; text: string };
export type RtCheck = 'overflow_add' | 'overflow_sub' | 'overflow_mul' | 'nonzero_div' | 'nonzero_rem' | 'cast' | 'in_bounds';
export type RtStatement = RtSpan & (
  | { kind: 'check'; check: RtCheck; goal: string; prop: RtTerm; /** The program only gets here if these hold (`&&`, `||`). */ guards: RtTerm[] }
  | { kind: 'set'; name: string; value: RtTerm }
  | { kind: 'call'; name: string; function: string; args: RtTerm[] }
  | { kind: 'if'; condition: RtTerm; then: RtStatement[]; otherwise: RtStatement[] }
  | { kind: 'while'; label: string; head: RtStatement[]; condition: RtTerm; invariant?: RtClause; measure?: RtClause; body: RtStatement[]; changed: string[] }
  | { kind: 'prove'; goal: string; clause: RtClause }
  | { kind: 'return'; value: RtTerm }
  | { kind: 'print'; format: string; args: RtTerm[] });
export type RtParam = { name: string; /** Its name in contracts: a `mut` parameter is `args.x` there. */ entry: string; type: RtType };
export type RtFunction = RtSpan & {
  name: string; total: boolean; params: RtParam[]; result: RtType; requires: RtClause[]; ensures: RtClause[]; size?: RtClause;
  body: RtStatement[]; /** The types of all variables, also of the ones made here. */ types: Map<string, RtType>; endLine: number;
};
export type RtProgram = { source: string; lines: string[]; functions: Map<string, RtFunction>; main: RtFunction };
export type RtIssue = { message: string; start: number; end: number };

export const RT_LIMITS = { source: 2000, nesting: 25, functions: 12, items: 40 };
export const RT_MOST: Record<RtNumber, bigint> = { u8: 255n, u32: 2n ** 32n - 1n, usize: 2n ** 64n - 1n };
/** Rust keeps every slice within `isize::MAX` bytes. */
export const RT_LONGEST: Record<'&[u8]' | '&[u32]', bigint> = { '&[u8]': 2n ** 63n - 1n, '&[u32]': 2n ** 61n - 1n };
export const isNumber = (type: RtType): type is RtNumber => type === 'u8' || type === 'u32' || type === 'usize';
export const isSlice = (type: RtType): type is '&[u8]' | '&[u32]' => type === '&[u8]' || type === '&[u32]';
export const itemType = (type: RtType): RtNumber => (type === '&[u8]' ? 'u8' : 'u32');

const KEYWORDS = ['fn', 'let', 'mut', 'if', 'else', 'while', 'return', 'true', 'false', 'as', 'requires', 'ensures', 'invariant', 'measure', 'for', 'loop', 'match', 'struct', 'enum', 'impl', 'use',
  'pub', 'const', 'static', 'break', 'continue', 'ref', 'in', 'move', 'mod', 'trait', 'type', 'where', 'unsafe', 'crate', 'self', 'Self', 'super', 'extern', 'dyn', 'async', 'await', 'ghost', 'result', 'args'];
/** Signs that some keyboards can't write, and what may stand for them. */
const SAME: Record<string, string> = { '==': '≡', '!=': '≢', '<=': '≤', '&&': '×', '||': '⊎', '->': '→' };

class Refusal extends Error {
  constructor(public issue: RtIssue) { super(issue.message); }
}
const refuse = (message: string, at: { start: number; end: number }): never => {
  throw new Refusal({ message, start: at.start, end: Math.max(at.end, at.start + 1) });
};

/* ------------------------------------------------------------------ tokens */

type Token = RtSpan & { text: string; kind: 'name' | 'number' | 'string' | 'sign' | 'end' };
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let [at, line] = [0, 1];
  while (at < source.length) {
    const rest = source.slice(at);
    const blank = /^(?:\s+|\/\/[^\n]*)/.exec(rest);
    if (blank) { line += blank[0].split('\n').length - 1; at += blank[0].length; continue; }
    const found = /^(?:[A-Za-z_]\w*|\d[\d_]*|"[^"\\\n]*"|->|\.\.|::|\+=|-=|\*=|\/=|%=|<=|>=|==|!=|&&|\|\||[-+*/%<>=!(){}[\],;:.&#≡≢≤≥×⊎→])/.exec(rest);
    if (!found) {
      const letter = String.fromCodePoint(rest.codePointAt(0)!);
      return refuse(T('这里不认得 {#0}。', letter), { start: at, end: at + letter.length });
    }
    const [text] = found;
    tokens.push({ text, kind: /^\d/.test(text) ? 'number' : text[0] === '"' ? 'string' : /^\w/.test(text) ? 'name' : 'sign', line, start: at, end: at + text.length });
    at += text.length;
  }
  tokens.push({ text: '', kind: 'end', line, start: source.length, end: source.length });
  return tokens;
}

/* ----------------------------------------------------------------- reading */

/** A type that may still be open: `let mut i = 0;` gets its type from where `i` is used. */
type Cell = { type?: RtType; same?: Cell; at: RtSpan };
type Raw = RtSpan & { cell: Cell } & (
  | { kind: 'number'; value: bigint }
  | { kind: 'truth'; value: boolean }
  | { kind: 'name'; name: string }
  | { kind: 'len'; of: string }
  | { kind: 'index'; of: string; index: Raw }
  | { kind: 'list'; items: bigint[] }
  | { kind: 'binary'; op: string; left: Raw; right: Raw }
  | { kind: 'not'; of: Raw }
  | { kind: 'cast'; of: Raw }
  | { kind: 'call'; name: string; args: Raw[] }
  | { kind: 'if'; condition: Raw; then: RawBlock; otherwise?: RawBlock });
type RawClause = RtSpan & { name?: string; tokens: Token[]; text: string };
type RawStatement = RtSpan & (
  | { kind: 'let'; name: string; mutable: boolean; type?: RtType; value: Raw }
  | { kind: 'assign'; name: string; op?: string; value: Raw; target: RtSpan }
  | { kind: 'do'; value: Raw }
  | { kind: 'while'; condition: Raw; invariant?: RawClause; measure?: RawClause; body: RawBlock }
  | { kind: 'prove'; clause: RawClause }
  | { kind: 'return'; value: Raw }
  | { kind: 'print'; format: string; args: Raw[] });
type RawBlock = { statements: RawStatement[]; value?: Raw; endLine: number; at: RtSpan };
type RawFunction = RtSpan & {
  name: string; total: boolean; params: { name: string; type: RtType; mutable: boolean; at: RtSpan }[]; result?: RtType;
  requires: RawClause[]; ensures: RawClause[]; size?: RawClause; body: RawBlock;
};
const LEVELS = [['||'], ['&&'], ['==', '!=', '<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']];

class Parser {
  private at = 0;
  private depth = 0;
  readonly functions: RawFunction[] = [];
  constructor(private tokens: Token[], private source: string) {}

  private get next() { return this.tokens[this.at]!; }
  private is(...texts: string[]) { return this.next.kind !== 'end' && this.next.kind !== 'string' && texts.includes(this.next.text); }
  private take() { return this.tokens[this.at++]!; }
  private accept(text: string) { if (!this.is(text)) return false; this.at++; return true; }
  private expect(text: string) {
    if (this.is(text)) return this.take();
    return this.next.kind === 'end' ? refuse(T('程序在这里就结束了，还缺 {#0}。', text), this.next) : refuse(T('这里要写 {#0}，现在是 {#1}。', text, this.next.text), this.next);
  }
  private name(what: string): Token {
    if (this.next.kind !== 'name' || KEYWORDS.includes(this.next.text) || this.next.text === '_') return refuse(T('这里要写{#0}的名字。', what), this.next);
    return this.take();
  }
  private span(from: RtSpan): RtSpan { return { line: from.line, start: from.start, end: this.tokens[this.at - 1]!.end }; }
  private nested<R>(read: () => R): R {
    if (++this.depth > RT_LIMITS.nesting) refuse(T('嵌套太深，请限制在 {#0} 层以内。', RT_LIMITS.nesting), this.next);
    const result = read();
    this.depth--;
    return result;
  }

  program() {
    while (this.next.kind !== 'end') {
      let total = false;
      while (this.is('#')) {
        const from = this.take();
        this.expect('[');
        const name = this.take();
        this.expect(']');
        if (name.text === 'total') total = true;
        else if (!['unconfined', 'partial'].includes(name.text)) refuse(T('这里只认得 #[total]、#[partial] 和 #[unconfined]。'), this.span(from));
      }
      if (this.is('pub')) this.take();
      if (!this.is('fn')) refuse(T('最外层只能写函数。'), this.next);
      this.function(total);
      if (this.functions.length > RT_LIMITS.functions) refuse(T('函数太多，请限制在 {#0} 个以内。', RT_LIMITS.functions), this.functions.at(-1)!);
    }
  }
  private type(): RtType {
    const from = this.next;
    if (this.accept('&')) {
      this.expect('[');
      const item = this.next.text;
      if (item !== 'u8' && item !== 'u32') refuse(T('切片里只能装 u8 或 u32。'), this.next);
      this.take();
      this.expect(']');
      return item === 'u8' ? '&[u8]' : '&[u32]';
    }
    const { text } = this.take();
    if (text !== 'u8' && text !== 'u32' && text !== 'usize' && text !== 'bool') return refuse(T('这里的类型只能是 u8、u32、usize、bool、&[u8] 或 &[u32]。'), from);
    return text;
  }
  private function(total: boolean) {
    this.expect('fn');
    const name = this.name(T('函数'));
    if (this.functions.some((one) => one.name === name.text)) refuse(T('函数 {#0} 写了两次。', name.text), name);
    this.expect('(');
    const params: RawFunction['params'] = [];
    while (!this.is(')')) {
      const mutable = this.accept('mut');
      const at = this.name(T('参数'));
      if (params.some((one) => one.name === at.text)) refuse(T('参数 {#0} 写了两次。', at.text), at);
      this.expect(':');
      const type = this.type();
      if (mutable && isSlice(type)) refuse(T('切片参数前面不用写 mut，这里只读它。'), at);
      params.push({ name: at.text, type, mutable, at });
      if (!this.accept(',')) break;
    }
    this.expect(')');
    const main = name.text === 'main';
    let result: RtType | undefined;
    if (this.accept('->')) {
      const at = this.next;
      result = this.type();
      if (isSlice(result)) refuse(T('函数不能返回切片。'), at);
    }
    if (!main && !result) refuse(T('除了 main，函数都要写返回类型，例如 -> u32。'), name);
    if (main && (result || params.length)) refuse(T('main 没有参数，也不返回值。'), name);
    if (main && total) refuse(T('main 里有 println!，要做输出，不能写 #[total]。'), name);
    const [requires, ensures]: RawClause[][] = [[], []];
    let size: RawClause | undefined;
    while (this.is('requires', 'ensures', 'measure')) {
      const kind = this.take();
      if (main) refuse(T('main 只做输出，这里不能写契约。'), kind);
      const clause = this.clause(kind.text !== 'measure');
      if (kind.text === 'requires') requires.push(clause); else if (kind.text === 'ensures') ensures.push(clause); else size = clause;
    }
    const body = this.block(main);
    this.functions.push({ ...name, name: name.text, total, params, result, requires, ensures, size, body });
  }
  /** What stands between the braces is read later, when the names are known. */
  private clause(named: boolean): RawClause {
    const from = this.next;
    const name = named && !this.is('{') ? this.name(T('契约')).text : undefined;
    const open = this.expect('{');
    const first = this.at;
    while (!this.is('}')) { if (this.next.kind === 'end' || this.is('{')) refuse(T('契约写在一对花括号里，这里还缺 {#0}。', '}'), open); this.take(); }
    const inside = this.tokens.slice(first, this.at);
    if (!inside.length) refuse(T('花括号里要写一个条件。'), open);
    const close = this.take();
    const text = this.source.slice(inside[0]!.start, inside.at(-1)!.end).replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ');
    return { ...this.span(from), name, text, tokens: [...inside, { ...close, kind: 'end', text: '' }] };
  }
  private block(main = false): RawBlock {
    return this.nested(() => {
      const at = this.expect('{');
      const statements: RawStatement[] = [];
      let value: Raw | undefined;
      while (!this.is('}')) {
        const from = this.next;
        if (this.is('println')) { statements.push(this.print(main)); continue; }
        if (main) refuse(T('main 里只写 println!。'), from);
        if (this.accept('let')) {
          const mutable = this.accept('mut');
          const name = this.name(T('变量'));
          const type = this.accept(':') ? this.type() : undefined;
          this.expect('=');
          const read = this.expression();
          this.expect(';');
          statements.push({ ...this.span(from), kind: 'let', name: name.text, mutable, type, value: read });
        } else if (this.accept('while')) {
          const condition = this.expression();
          let invariant: RawClause | undefined;
          let measure: RawClause | undefined;
          while (this.is('invariant', 'measure')) { const kind = this.take(); const clause = this.clause(false); if (kind.text === 'measure') measure = clause; else if (invariant) refuse(T('一个循环只写一条 invariant，几个条件用 × 连起来。'), clause); else invariant = clause; }
          const span = this.span(from);
          statements.push({ ...span, kind: 'while', condition, invariant, measure, body: this.block() });
        } else if (this.accept('return')) {
          const read = this.expression();
          this.expect(';');
          statements.push({ ...this.span(from), kind: 'return', value: read });
        } else if (this.is('prove')) {
          this.take();
          this.expect('!');
          const clause = this.clause(true);
          this.accept(';');
          statements.push({ ...this.span(from), kind: 'prove', clause });
        } else if (this.next.kind === 'name' && !KEYWORDS.includes(this.next.text) && ['=', '+=', '-=', '*=', '/=', '%='].includes(this.tokens[this.at + 1]!.text)) {
          const target = this.take();
          const op = this.take().text;
          const read = this.expression();
          this.expect(';');
          statements.push({ ...this.span(from), kind: 'assign', name: target.text, op: op === '=' ? undefined : op[0]!, value: read, target });
        } else {
          if (this.is('for', 'loop', 'match', 'break', 'continue')) refuse(T('这里没有 {#0}，循环请用 while。', this.next.text), from);
          const read = this.expression();
          if (this.is('}')) value = read;
          else if (read.kind === 'if') statements.push({ ...this.span(from), kind: 'do', value: read });
          else refuse(this.is(';') ? T('算出来的值没有用上。最后一行的值不写分号，其他值用 let 收下。') : T('这里要写 {#0}，现在是 {#1}。', '}', this.next.text), this.is(';') ? read : this.next);
        }
      }
      const { line: endLine } = this.take();
      return { statements, value, endLine, at };
    });
  }
  private print(main: boolean): RawStatement {
    const from = this.take();
    if (!main) refuse(T('println! 只能写在 main 里：别的函数没有说自己会做输出。'), from);
    this.expect('!');
    this.expect('(');
    if (this.next.kind !== 'string') refuse(T('println! 的第一个参数是格式文字，例如 "{}"。'), this.next);
    const format = this.take().text.slice(1, -1);
    const args: Raw[] = [];
    while (this.accept(',')) { if (this.is(')')) break; args.push(this.expression()); }
    this.expect(')');
    this.expect(';');
    const span = this.span(from);
    if (/\{(?!\})|(?<!\{)\}/.test(format)) refuse(T('格式文字里只能用 {#0}。', '{}'), span);
    const holes = format.split('{}').length - 1;
    if (holes !== args.length) refuse(T('格式文字里的 {#0} 数目和后面的值对不上。', '{}'), span);
    return { ...span, kind: 'print', format, args };
  }
  private expression(level = 0): Raw {
    if (level === LEVELS.length) return this.unary();
    let left = this.expression(level + 1);
    while (this.is(...LEVELS[level]!)) {
      const op = this.take().text;
      const right = this.expression(level + 1);
      const span = { line: left.line, start: left.start, end: right.end };
      left = { ...span, cell: { at: span }, kind: 'binary', op, left, right };
      if (level === 2 && this.is(...LEVELS[2]!)) refuse(T('比较不能连着写，请用 && 连接两个比较。'), this.next);
    }
    return left;
  }
  private unary(): Raw {
    const from = this.next;
    if (this.accept('-')) refuse(T('这里只有不带符号的整数，不能写负号。'), from);
    if (this.accept('!')) { const of = this.nested(() => this.unary()); const span = this.span(from); return { ...span, cell: { at: span, type: 'bool' }, kind: 'not', of }; }
    let value = this.primary();
    while (this.accept('as')) {
      const at = this.next;
      const type = this.type();
      if (!isNumber(type)) refuse(T('as 只能转成 u8、u32 或 usize。'), at);
      const span = this.span(from);
      value = { ...span, cell: { at: span, type }, kind: 'cast', of: value };
    }
    return value;
  }
  private primary(): Raw {
    const from = this.next;
    const make = (kind: object, type?: RtType) => { const span = this.span(from); return { ...span, cell: { at: span, type }, ...kind } as Raw; };
    if (from.kind === 'number') { this.take(); return make({ kind: 'number', value: BigInt(from.text.replace(/_/g, '')) }); }
    if (this.is('true', 'false')) { this.take(); return make({ kind: 'truth', value: from.text === 'true' }, 'bool'); }
    if (this.accept('(')) { const inside = this.nested(() => this.expression()); this.expect(')'); return { ...inside, ...this.span(from) }; }
    if (this.accept('&')) {
      this.expect('[');
      const items: bigint[] = [];
      while (!this.is(']')) {
        if (this.next.kind !== 'number') refuse(T('这里的切片只能写整数，例如 &[3, 1, 2]。'), this.next);
        items.push(BigInt(this.take().text.replace(/_/g, '')));
        if (!this.accept(',')) break;
      }
      this.expect(']');
      if (items.length > RT_LIMITS.items) refuse(T('切片太长，请限制在 {#0} 个数以内。', RT_LIMITS.items), this.span(from));
      return make({ kind: 'list', items });
    }
    if (this.is('if')) return this.condition();
    const name = this.name(T('变量或函数'));
    if (this.accept('(')) {
      const args: Raw[] = [];
      while (!this.is(')')) { args.push(this.nested(() => this.expression())); if (!this.accept(',')) break; }
      this.expect(')');
      return make({ kind: 'call', name: name.text, args });
    }
    if (this.accept('[')) { const index = this.nested(() => this.expression()); this.expect(']'); return make({ kind: 'index', of: name.text, index }); }
    if (this.accept('.')) {
      const method = this.take();
      if (method.text !== 'len') refuse(T('切片这里只有 len() 这一个方法。'), method);
      this.expect('(');
      this.expect(')');
      return make({ kind: 'len', of: name.text }, 'usize');
    }
    return make({ kind: 'name', name: name.text });
  }
  private condition(): Raw {
    return this.nested(() => {
      const from = this.expect('if');
      const condition = this.expression();
      const then = this.block();
      let otherwise: RawBlock | undefined;
      if (this.accept('else')) {
        const at = this.next;
        if (this.is('if')) { const value = this.condition(); otherwise = { statements: [], value, endLine: this.tokens[this.at - 1]!.line, at }; }
        else otherwise = this.block();
      }
      const span = this.span(from);
      return { ...span, cell: { at: span }, kind: 'if', condition, then, otherwise };
    });
  }
}

/* ------------------------------------------------------- types and lowering */

type Variable = { name: string; cell: Cell; mutable: boolean };
type Scope = Map<string, Variable>;
type Signature = { params: RtType[]; result: RtType };
const root = (cell: Cell): Cell => { let one = cell; while (one.same) one = one.same; return one; };
const number = (value: bigint | number): RtTerm => ({ kind: 'number', value: BigInt(value) });
export const order = (op: RtOrder, left: RtTerm, right: RtTerm): RtTerm => ({ kind: 'order', op, left, right });
export const allOf = (terms: RtTerm[]): RtTerm => (terms.length ? terms.reduceRight((right, left) => ({ kind: 'both', left, right })) : { kind: 'truth', value: true });

/** Finds the types of one function, then turns it into statements. */
class Lowerer {
  private readonly cells = new Map<string, Cell>();
  private readonly calls = new Map<string, number>();
  private readonly goals = new Map<string, number>();
  private readonly loops = new Map<string, number>();
  private readonly bound = new Map<Raw | RawStatement, string>();
  private result?: Cell;
  constructor(private raw: RawFunction, private signatures: Map<string, Signature>) {}

  private unify(left: Cell, right: Cell, at: RtSpan) {
    const [a, b] = [root(left), root(right)];
    if (a === b) return;
    if (a.type && b.type && a.type !== b.type) refuse(T('类型对不上：这里要 {#0}，现在是 {#1}。', a.type, b.type), at);
    if (a.type) b.same = a; else a.same = b;
  }
  private want(cell: Cell, type: RtType, at: RtSpan) { this.unify({ at, type }, cell, at); }
  private declare(scope: Scope, name: string, cell: Cell, mutable: boolean, fixed?: string): string {
    // A name that hides another one of the same function gets a number.
    let unique = fixed ?? name;
    const taken = new Set([...scope.values()].map((one) => one.name));
    for (let count = 2; taken.has(unique) || (this.cells.has(unique) && !scope.has(unique) && this.differs(unique, cell)); count++) unique = `${name}-${count}`;
    scope.set(name, { name: unique, cell, mutable });
    const old = this.cells.get(unique);
    if (old) this.unify(old, cell, cell.at); else this.cells.set(unique, cell);
    return unique;
  }
  private differs(name: string, cell: Cell) { const [a, b] = [root(this.cells.get(name)!).type, root(cell).type]; return !a || !b || a !== b; }
  private find(scope: Scope, name: string, at: RtSpan): Variable {
    return scope.get(name) ?? refuse(this.signatures.has(name) ? T('{#0} 是函数，要写成调用。', name) : T('没有叫 {#0} 的变量。', name), at);
  }

  private infer(raw: Raw, scope: Scope): Cell {
    const { cell } = raw;
    switch (raw.kind) {
      case 'number': case 'truth': case 'list': break;
      case 'name': { const found = this.find(scope, raw.name, raw); this.bound.set(raw, found.name); this.unify(found.cell, cell, raw); break; }
      case 'len': { const found = this.find(scope, raw.of, raw); this.bound.set(raw, found.name); if (!this.slice(found)) refuse(T('{#0} 不是切片，没有长度。', raw.of), raw); break; }
      case 'index': {
        const found = this.find(scope, raw.of, raw);
        this.bound.set(raw, found.name);
        const type = root(found.cell).type;
        if (!type || !isSlice(type)) refuse(T('{#0} 不是切片，不能取第几个。', raw.of), raw);
        else this.want(cell, itemType(type), raw);
        this.want(this.infer(raw.index, scope), 'usize', raw.index);
        break;
      }
      case 'not': this.want(this.infer(raw.of, scope), 'bool', raw.of); break;
      case 'cast': { const from = this.infer(raw.of, scope); if (root(from).type && !isNumber(root(from).type!)) refuse(T('这里只有整数之间能用 as。'), raw.of); break; }
      case 'binary': {
        const [left, right] = [this.infer(raw.left, scope), this.infer(raw.right, scope)];
        if (raw.op === '&&' || raw.op === '||') { this.want(left, 'bool', raw.left); this.want(right, 'bool', raw.right); this.want(cell, 'bool', raw); }
        else { this.unify(left, right, raw.right); this.scalar(left, raw.left); if (LEVELS[2]!.includes(raw.op)) this.want(cell, 'bool', raw); else { this.unify(left, cell, raw); this.integer(left, raw.left); } }
        break;
      }
      case 'call': {
        const callee = this.signatures.get(raw.name) ?? refuse(raw.name === 'main' ? T('不能调用 main。') : T('没有叫 {#0} 的函数。', raw.name), raw);
        if (callee.params.length !== raw.args.length) refuse(T('参数个数对不上：{#0}。', raw.name), raw);
        raw.args.forEach((arg, index) => {
          const type = callee.params[index]!;
          const own = this.infer(arg, scope);
          this.want(own, type, arg);
          if (arg.kind === 'list' && arg.items.some((item) => item > RT_MOST[itemType(type)])) refuse(T('这个数放不进 {#0}。', itemType(type)), arg);
        });
        this.want(cell, callee.result, raw);
        break;
      }
      case 'if': {
        this.want(this.infer(raw.condition, scope), 'bool', raw.condition);
        const then = this.inferBlock(raw.then, scope);
        const otherwise = raw.otherwise && this.inferBlock(raw.otherwise, scope);
        if (then) this.unify(cell, then, raw.then.value!);
        if (otherwise) this.unify(cell, otherwise, raw.otherwise!.value!);
        break;
      }
    }
    return cell;
  }
  private slice(found: Variable) { const type = root(found.cell).type; return type !== undefined && isSlice(type); }
  private scalar(cell: Cell, at: RtSpan) { const { type } = root(cell); if (type && isSlice(type)) refuse(T('整个切片不能拿来计算或比较。'), at); }
  private integer(cell: Cell, at: RtSpan) { if (root(cell).type === 'bool') refuse(T('bool 不能拿来做算术。'), at); }
  private inferBlock(block: RawBlock, outer: Scope): Cell | undefined {
    const scope: Scope = new Map(outer);
    for (const statement of block.statements) this.inferStatement(statement, scope);
    return block.value && this.infer(block.value, scope);
  }
  private inferStatement(raw: RawStatement, scope: Scope) {
    switch (raw.kind) {
      case 'let': {
        const cell = this.infer(raw.value, scope);
        if (raw.type) this.want(cell, raw.type, raw.value);
        if (raw.value.kind === 'list' || (root(cell).type && isSlice(root(cell).type!))) refuse(T('切片只能作为参数传进来，不能放进变量。'), raw.value);
        this.bound.set(raw, this.declare(scope, raw.name, cell, raw.mutable));
        break;
      }
      case 'assign': {
        const found = this.find(scope, raw.name, raw.target);
        if (!found.mutable) refuse(T('{#0} 没有写 mut，不能改。', raw.name), raw.target);
        this.unify(found.cell, this.infer(raw.value, scope), raw.value);
        if (raw.op) this.integer(found.cell, raw.target);
        this.bound.set(raw, found.name);
        break;
      }
      case 'do': this.infer(raw.value, scope); break;
      case 'while': this.want(this.infer(raw.condition, scope), 'bool', raw.condition); this.scopes.set(raw, scope); this.inferBlock(raw.body, scope); break;
      case 'prove': this.scopes.set(raw, new Map(scope)); break;
      case 'return': { const cell = this.infer(raw.value, scope); this.unify(this.result ?? refuse(T('main 不返回值。'), raw), cell, raw.value); break; }
      case 'print': raw.args.forEach((arg) => { this.infer(arg, scope); this.scalar(arg.cell, arg); }); break;
    }
  }
  private readonly scopes = new Map<RawStatement, Scope>();

  private typeOf(cell: Cell): RtType {
    // Nothing says which: Rust would take i32, which isn't here.
    return root(cell).type ?? refuse(T('看不出这里是哪种整数。请写明类型，例如 let mut i: u32 = 0;。'), cell.at);
  }
  private numberOf(cell: Cell): RtNumber { const type = this.typeOf(cell); return isNumber(type) ? type : refuse(type === 'bool' ? T('bool 不能拿来做算术。') : T('整个切片不能拿来计算或比较。'), cell.at); }
  private goal(name: string): string { const count = (this.goals.get(name) ?? 0) + 1; this.goals.set(name, count); return count === 1 ? name : `${name}-${count}`; }

  /** The value of an expression; what has to happen before it is added to `into`. */
  private value(raw: Raw, into: RtStatement[], target: string): RtTerm {
    const at: RtSpan = { line: raw.line, start: raw.start, end: raw.end };
    const check = (kind: RtCheck, prop: RtTerm, name = target) => into.push({ ...at, kind: 'check', check: kind, goal: this.goal(`${kind}-${name}`), prop, guards: [] });
    switch (raw.kind) {
      case 'number': { const type = this.numberOf(raw.cell); if (raw.value > RT_MOST[type]) refuse(T('这个数放不进 {#0}。', type), raw); return number(raw.value); }
      case 'truth': return { kind: 'truth', value: raw.value };
      case 'name': return { kind: 'name', name: this.bound.get(raw)! };
      case 'len': return { kind: 'length', of: { kind: 'name', name: this.bound.get(raw)! } };
      case 'list': return { kind: 'list', items: raw.items };
      case 'index': {
        const index = this.value(raw.index, into, target);
        const of: RtTerm = { kind: 'name', name: this.bound.get(raw)! };
        check('in_bounds', order('<', index, { kind: 'length', of }), raw.of);
        return { kind: 'item', of, index };
      }
      case 'not': return negate(this.value(raw.of, into, target));
      case 'cast': {
        const [of, from, to] = [this.value(raw.of, into, target), this.numberOf(raw.of.cell), this.numberOf(raw.cell)];
        if (RT_MOST[from] <= RT_MOST[to]) return of;
        check('cast', order('≤', of, number(RT_MOST[to])));
        return { kind: 'cast', to, of };
      }
      case 'call': {
        const args = raw.args.map((arg) => this.value(arg, into, target));
        const count = (this.calls.get(raw.name) ?? 0) + 1;
        this.calls.set(raw.name, count);
        const name = `${raw.name}(…)${subscript(count)}`;
        this.cells.set(name, { at, type: this.signatures.get(raw.name)!.result });
        into.push({ ...at, kind: 'call', name, function: raw.name, args });
        return { kind: 'name', name };
      }
      case 'if': {
        if (!raw.then.value || !raw.otherwise?.value) return refuse(T('拿 if 的值来用，两边都要给出一个值。'), raw);
        const name = `if${subscript(this.goalCount('if'))}`;
        this.cells.set(name, raw.cell);
        const condition = this.value(raw.condition, into, 'if');
        into.push({ ...at, kind: 'if', condition, then: this.block(raw.then, target, name), otherwise: this.block(raw.otherwise, target, name) });
        return { kind: 'name', name };
      }
      case 'binary': {
        const left = this.value(raw.left, into, target);
        if (raw.op === '&&' || raw.op === '||') {
          const inner: RtStatement[] = [];
          const right = this.value(raw.right, inner, target);
          const guard = raw.op === '&&' ? left : negate(left);
          if (inner.every((one) => one.kind === 'check')) {
            for (const one of inner) if (one.kind === 'check') into.push({ ...one, guards: [guard, ...one.guards] });
            return { kind: raw.op === '&&' ? 'both' : 'either', left, right };
          }
          // The right side does more than compute, so it becomes a branch.
          const name = `if${subscript(this.goalCount('if'))}`;
          this.cells.set(name, { at, type: 'bool' });
          into.push({ ...at, kind: 'if', condition: guard, then: [...inner, { ...at, kind: 'set', name, value: right }], otherwise: [{ ...at, kind: 'set', name, value: { kind: 'truth', value: raw.op === '||' } }] });
          return { kind: 'name', name };
        }
        const right = this.value(raw.right, into, target);
        switch (raw.op) {
          case '==': return order('≡', left, right);
          case '!=': return order('≢', left, right);
          case '<': return order('<', left, right);
          case '<=': return order('≤', left, right);
          case '>': return order('<', right, left);
          case '>=': return order('≤', right, left);
        }
        const op = raw.op as '+' | '-' | '*' | '/' | '%';
        const type = this.numberOf(raw.cell);
        this.arithmetic(op, left, right, type, check);
        return { kind: 'math', op, type, left, right };
      }
    }
  }
  private goalCount(name: string) { const count = (this.loops.get(name) ?? 0) + 1; this.loops.set(name, count); return count; }
  private arithmetic(op: '+' | '-' | '*' | '/' | '%', left: RtTerm, right: RtTerm, type: RtNumber, check: (kind: RtCheck, prop: RtTerm) => void) {
    if (op === '-') return check('overflow_sub', order('≤', right, left));
    if (op === '/' || op === '%') { if (right.kind !== 'number' || !right.value) check(op === '/' ? 'nonzero_div' : 'nonzero_rem', order('≢', right, number(0))); return undefined; }
    return check(op === '+' ? 'overflow_add' : 'overflow_mul', order('≤', { kind: 'math', op, left, right }, number(RT_MOST[type])));
  }

  /** The statements of a block. Its value goes to a variable, or out of the function. */
  private block(raw: RawBlock, target: string, to?: string): RtStatement[] {
    const into: RtStatement[] = [];
    for (const statement of raw.statements) this.statement(statement, into);
    if (raw.value) {
      if (raw.value.kind === 'if' && to === undefined && !raw.value.then.value) this.choice(raw.value, into);
      else this.end(raw.value, into, target, to);
    }
    return into;
  }
  private end(raw: Raw, into: RtStatement[], target: string, to?: string) {
    const at: RtSpan = { line: raw.line, start: raw.start, end: raw.end };
    // The value of an `if` goes straight to its place, without a name in between.
    if (raw.kind === 'if' && raw.then.value && raw.otherwise?.value) {
      const condition = this.value(raw.condition, into, 'if');
      into.push({ ...at, kind: 'if', condition, then: this.block(raw.then, target, to), otherwise: this.block(raw.otherwise, target, to) });
      return;
    }
    const value = this.value(raw, into, target);
    into.push(to === undefined ? { ...at, kind: 'return', value } : { ...at, kind: 'set', name: to, value });
  }
  private choice(raw: Raw & { kind: 'if' }, into: RtStatement[]) {
    const plain = (block: RawBlock): RtStatement[] => {
      const inside: RtStatement[] = [];
      for (const statement of block.statements) this.statement(statement, inside);
      if (block.value) { if (block.value.kind === 'if' && !block.value.then.value) this.choice(block.value, inside); else refuse(T('这个值没有用上：if 只在最后一行才给出函数的值。'), block.value); }
      return inside;
    };
    const condition = this.value(raw.condition, into, 'if');
    into.push({ line: raw.line, start: raw.start, end: raw.end, kind: 'if', condition, then: plain(raw.then), otherwise: raw.otherwise ? plain(raw.otherwise) : [] });
  }
  private statement(raw: RawStatement, into: RtStatement[]) {
    const at: RtSpan = { line: raw.line, start: raw.start, end: raw.end };
    switch (raw.kind) {
      case 'let': this.end(raw.value, into, raw.name, this.bound.get(raw)!); return;
      case 'assign': {
        const name = this.bound.get(raw)!;
        if (!raw.op) { this.end(raw.value, into, raw.name, name); return; }
        const right = this.value(raw.value, into, raw.name);
        const [left, type, op]: [RtTerm, RtNumber, '+' | '-' | '*' | '/' | '%'] = [{ kind: 'name', name }, this.numberOf(this.cells.get(name)!), raw.op as '+'];
        this.arithmetic(op, left, right, type, (kind, prop) => { into.push({ ...at, kind: 'check', check: kind, goal: this.goal(`${kind}-${raw.name}`), prop, guards: [] }); });
        into.push({ ...at, kind: 'set', name, value: { kind: 'math', op, type, left, right } });
        return;
      }
      case 'do': this.choice(raw.value as Raw & { kind: 'if' }, into); return;
      case 'while': {
        const first = firstName(raw.condition);
        const plain = first ? (scopeName(this.bound.get(first)!)) : 'while';
        const count = this.goalCount(`loop-${plain}`);
        const label = `loop-${plain}${count === 1 ? '' : `-${count}`}`;
        const head: RtStatement[] = [];
        const condition = this.value(raw.condition, head, plain);
        const scope = this.scopes.get(raw)!;
        const body: RtStatement[] = [];
        for (const statement of raw.body.statements) this.statement(statement, body);
        if (raw.body.value) { if (raw.body.value.kind === 'if' && !raw.body.value.then.value) this.choice(raw.body.value, body); else refuse(T('循环体里算出来的值没有用上。'), raw.body.value); }
        const outside = new Set([...scope.values()].map((one) => one.name));
        const changed = [...assigned(body)].filter((name) => outside.has(name));
        into.push({ ...at, kind: 'while', label, head, condition, changed, body,
          invariant: raw.invariant && this.clause(raw.invariant, scope, 'prop'), measure: raw.measure && this.clause(raw.measure, scope, 'number') });
        return;
      }
      case 'prove': into.push({ ...at, kind: 'prove', goal: this.goal(raw.clause.name ? `prove-${raw.clause.name}` : 'prove'), clause: this.clause(raw.clause, this.scopes.get(raw)!, 'prop') }); return;
      case 'return': this.end(raw.value, into, 'result'); return;
      case 'print': { const args = raw.args.map((arg) => this.value(arg, into, 'main')); into.push({ ...at, kind: 'print', format: raw.format, args }); return; }
    }
  }
  private clause(raw: RawClause, scope: Scope, want: 'prop' | 'number', more: [string, RtTerm, RtType][] = []): RtClause {
    const names = new Map<string, { term: RtTerm; type: RtType }>([...scope].map(([name, one]) => [name, { term: { kind: 'name', name: one.name }, type: this.typeOf(one.cell) }]));
    for (const { name, type, mutable } of this.raw.params) names.set(`args.${name}`, { term: { kind: 'name', name: mutable ? `args.${name}` : name }, type });
    for (const [name, term, type] of more) names.set(name, { term, type });
    return { line: raw.line, start: raw.start, end: raw.end, name: raw.name, text: raw.text, prop: new Logic(raw.tokens, names).read(want) };
  }

  lower(): RtFunction {
    const { raw } = this;
    const outer: Scope = new Map();
    const start: RtStatement[] = [];
    this.result = raw.result && { at: raw, type: raw.result };
    const params = raw.params.map(({ name, type, mutable, at }): RtParam => {
      this.declare(outer, name, { at, type }, mutable);
      const entry = mutable ? `args.${name}` : name;
      if (mutable) { this.cells.set(entry, { at, type }); start.push({ line: at.line, start: at.start, end: at.end, kind: 'set', name, value: { kind: 'name', name: entry } }); }
      return { name, entry, type };
    });
    const value = this.inferBlock(raw.body, outer);
    if (value) this.unify(this.result ?? { at: raw, type: 'bool' }, value, raw.body.value!);
    // A contract names what the caller passed in.
    const entry: Scope = new Map(params.map((one) => [one.name, { name: one.entry, cell: { at: raw, type: one.type }, mutable: false }]));
    const requires = raw.requires.map((clause) => this.clause(clause, entry, 'prop'));
    const ensures = raw.ensures.map((clause) => this.clause(clause, entry, 'prop', [['result', { kind: 'name', name: 'result' }, raw.result!]]));
    const size = raw.size && this.clause(raw.size, entry, 'number');
    const body = [...start, ...this.block(raw.body, 'result')];
    if (raw.result && !leaves(body)) refuse(T('{#0} 要返回 {#1}，这里走到头也没有给出值。', raw.name, raw.result), { start: raw.start, end: raw.end });
    const types = new Map([...this.cells].map(([name, cell]) => [name, this.typeOf(cell)]));
    if (raw.result) types.set('result', raw.result);
    return { line: raw.line, start: raw.start, end: raw.end, name: raw.name, total: raw.total, params, result: raw.result ?? 'bool', requires, ensures, size, body, types, endLine: raw.body.endLine };
  }
}
export const subscript = (count: number) => [...String(count)].map((digit) => '₀₁₂₃₄₅₆₇₈₉'[Number(digit)]!).join('');
const scopeName = (name: string) => name.replace(/-\d+$/, '');
export const negate = (term: RtTerm): RtTerm => {
  if (term.kind === 'truth') return { kind: 'truth', value: !term.value };
  if (term.kind === 'not') return term.of;
  if (term.kind !== 'order') return { kind: 'not', of: term };
  const { op, left, right } = term;
  return op === '≡' ? order('≢', left, right) : op === '≢' ? order('≡', left, right) : op === '<' ? order('≤', right, left) : order('<', right, left);
};
/** The variable that a loop is named after. */
function firstName(raw: Raw): Raw | undefined {
  if (raw.kind === 'name') return raw;
  if (raw.kind === 'index') return firstName(raw.index);
  if (raw.kind === 'not' || raw.kind === 'cast') return firstName(raw.of);
  if (raw.kind === 'binary') return firstName(raw.left) ?? firstName(raw.right);
  if (raw.kind === 'call') { for (const arg of raw.args) { const found = firstName(arg); if (found) return found; } }
  return undefined;
}
function assigned(statements: RtStatement[]): Set<string> {
  const found = new Set<string>();
  for (const one of statements) {
    if (one.kind === 'set' || one.kind === 'call') found.add(one.name);
    if (one.kind === 'if') for (const name of [...assigned(one.then), ...assigned(one.otherwise)]) found.add(name);
    if (one.kind === 'while') for (const name of [...assigned(one.head), ...assigned(one.body)]) found.add(name);
  }
  return found;
}
/** Does every way through end in a `return`? */
function leaves(statements: RtStatement[]): boolean {
  return statements.some((one) => one.kind === 'return' || (one.kind === 'if' && leaves(one.then) && leaves(one.otherwise)) || (one.kind === 'while' && one.condition.kind === 'truth' && one.condition.value));
}

/* --------------------------------------------------------------- contracts */

/** Reads what stands in the braces of a clause: a proposition about mathematical values, which never runs. */
class Logic {
  private at = 0;
  private depth = 0;
  constructor(private tokens: Token[], private names: Map<string, { term: RtTerm; type: RtType }>) {}
  private get next() { return this.tokens[this.at]!; }
  private sign() { return this.next.kind === 'sign' ? SAME[this.next.text] ?? this.next.text : ''; }
  private accept(sign: string) { if (this.sign() !== sign) return false; this.at++; return true; }

  read(want: 'prop' | 'number'): RtTerm {
    const first = this.next;
    const found = this.implies();
    if (this.next.kind !== 'end') refuse(T('契约里这里读不下去了：{#0}。', this.next.text), this.next);
    const span = { start: first.start, end: this.tokens[this.at - 1]!.end };
    if (want === 'number' && found.sort !== 'number') refuse(T('度量要是一个数，每一轮都变小。'), span);
    return want === 'prop' ? this.prop(found, span) : found.term;
  }
  private prop(found: { term: RtTerm; sort: 'prop' | 'number' | 'bool' }, at: { start: number; end: number }): RtTerm {
    if (found.sort === 'bool') refuse(T('bool 是一个值，不是一句话。请写成 … ≡ true。'), at);
    if (found.sort === 'number') refuse(T('这里要写一个条件，不是一个数。'), at);
    return found.term;
  }
  private chain(sign: string, kind: 'both' | 'either' | 'implies', inner: () => ReturnType<Logic['atom']>): ReturnType<Logic['atom']> {
    if (++this.depth > RT_LIMITS.nesting * 3) refuse(T('嵌套太深，请限制在 {#0} 层以内。', RT_LIMITS.nesting), this.next);
    const from = this.next;
    const left = inner();
    const end = this.tokens[this.at - 1] ?? from;
    if (!this.accept(sign)) { this.depth--; return left; }
    const at = this.next;
    const right = this.chain(sign, kind, inner);
    this.depth--;
    return { sort: 'prop', term: { kind, left: this.prop(left, { start: from.start, end: end.end }), right: this.prop(right, { start: at.start, end: this.tokens[this.at - 1]!.end }) } };
  }
  private implies(): ReturnType<Logic['atom']> { return this.chain('→', 'implies', () => this.chain('⊎', 'either', () => this.chain('×', 'both', () => this.compare()))); }
  private compare(): ReturnType<Logic['atom']> {
    const from = this.next;
    const left = this.sum();
    const op = this.sign();
    if (!['≡', '≢', '<', '≤', '>', '≥'].includes(op)) return left;
    this.at++;
    const right = this.sum();
    const span = { start: from.start, end: this.tokens[this.at - 1]!.end };
    if (left.sort === 'prop' || right.sort === 'prop') refuse(T('比较的两边要是值，不能是条件。'), span);
    if (left.sort !== right.sort) refuse(T('比较的两边一个是数，一个是 bool。'), span);
    if (left.sort === 'bool' && op !== '≡' && op !== '≢') refuse(T('bool 只能比较是否相等。'), span);
    if (['≡', '≢', '<', '≤', '>', '≥'].includes(this.sign())) refuse(T('契约里的比较不能连着写，请用 × 连接。'), this.next);
    return { sort: 'prop', term: op === '>' ? order('<', right.term, left.term) : op === '≥' ? order('≤', right.term, left.term) : order(op as RtOrder, left.term, right.term) };
  }
  private count(found: ReturnType<Logic['atom']>, at: Token): RtTerm { if (found.sort !== 'number') refuse(T('这里要写一个数。'), { start: at.start, end: this.tokens[this.at - 1]!.end }); return found.term; }
  private binary(ops: string[], inner: () => ReturnType<Logic['atom']>): ReturnType<Logic['atom']> {
    const from = this.next;
    let left = inner();
    while (ops.includes(this.sign())) {
      const op = this.sign();
      this.at++;
      const at = this.next;
      const right = this.count(inner(), at);
      left = { sort: 'number', term: { kind: 'math', op: (op === '-' ? '∸' : op) as '+', left: this.count(left, from), right } };
    }
    return left;
  }
  private sum() { return this.binary(['+', '-'], () => this.binary(['*', '/', '%'], () => this.atom())); }
  private atom(): { sort: 'prop' | 'number' | 'bool'; term: RtTerm } {
    const token = this.next;
    if (token.kind === 'end') return refuse(T('契约到这里就结束了，还缺一个值。'), token);
    this.at++;
    if (token.kind === 'number') return { sort: 'number', term: number(BigInt(token.text.replace(/_/g, ''))) };
    if (token.text === '(') { const inside = this.implies(); if (!this.accept(')')) refuse(T('这里要写 {#0}，现在是 {#1}。', ')', this.next.text || '}'), this.next); return inside; }
    if (token.text === 'true' || token.text === 'false') return { sort: 'bool', term: { kind: 'truth', value: token.text === 'true' } };
    // A parameter may be called length as well.
    if (token.text === 'length' && !(this.names.has('length') && this.next.kind !== 'name')) {
      const at = this.next;
      const list = this.variable();
      if (!isSlice(list.type)) refuse(T('length 后面要写切片，例如 length items.now。'), at);
      return { sort: 'number', term: { kind: 'length', of: list.term } };
    }
    if (token.kind !== 'name') return refuse(T('契约里这里读不下去了：{#0}。', token.text), token);
    this.at--;
    const { term, type } = this.variable();
    if (isSlice(type)) refuse(T('契约里的切片只能取长度，写成 length items.now。'), token);
    return { sort: type === 'bool' ? 'bool' : 'number', term };
  }
  private variable(): { term: RtTerm; type: RtType } {
    const token = this.next;
    this.at++;
    let { text } = token;
    if (text === 'args' && this.accept('.')) { text = `args.${this.next.text}`; this.at++; }
    const found = this.names.get(text);
    if (!found) return refuse(this.next.text === '(' ? T('契约里不能调用函数：契约从来不运行。') : text === 'result' ? T('result 只能写在 ensures 里。') : T('契约里没有叫 {#0} 的东西。', text), token);
    if (isSlice(found.type)) {
      if (!this.accept('.') || this.next.text !== 'now') refuse(T('切片是引用。它指着的内容写成 {#0}.now。', text), token);
      this.at++;
    }
    return found;
  }
}

/* ----------------------------------------------------------------- program */

export function readRattle(source: string): { ok: true; program: RtProgram } | { ok: false; issue: RtIssue } {
  try {
    if (source.length > RT_LIMITS.source) refuse(T('程序太长，请限制在 {#0} 个字符以内。', RT_LIMITS.source), { start: RT_LIMITS.source, end: source.length });
    const parser = new Parser(tokenize(source), source);
    parser.program();
    const raws = parser.functions;
    const main = raws.find(({ name }) => name === 'main') ?? refuse(T('还缺一个 main，里面用 println! 打印结果。'), { start: Math.max(0, source.trimEnd().length - 1), end: source.trimEnd().length });
    const signatures = new Map(raws.filter((one) => one !== main).map((raw): [string, Signature] => [raw.name, { params: raw.params.map(({ type }) => type), result: raw.result! }]));
    const functions = new Map(raws.map((raw) => [raw.name, new Lowerer(raw, signatures).lower()]));
    return { ok: true, program: { source, lines: source.replace(/\n$/, '').split('\n'), functions, main: functions.get('main')! } };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, issue: error.issue };
    throw error;
  }
}
