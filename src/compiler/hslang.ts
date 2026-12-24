import { T } from '../i18n';
import { CompileError } from './model';

// The language of lab 72: a small part of Haskell with functions, patterns, guards, lists, own data types and lambdas,
// but no type classes, tuples or strings. The real GHC accepts the same programs.

export const HS_LIMITS = { source: 3_000, functions: 16, types: 6, constructors: 6, params: 6, nesting: 40, instructions: 4_000, text: 300, steps: 20_000, events: 36, prints: 12 } as const;
export interface HsSpan { start: number; end: number }
export const hsFail = (at: HsSpan, message: string): never => { throw new CompileError({ stage: 'lazyeval', message, start: at.start, end: at.end }); };

export type HsTypeExpr = HsSpan & (
  | { kind: 'variable'; name: string }
  | { kind: 'name'; name: string; args: HsTypeExpr[] }
  | { kind: 'list'; of: HsTypeExpr }
  | { kind: 'arrow'; from: HsTypeExpr; to: HsTypeExpr }
);
export type HsPattern = HsSpan & (
  | { kind: 'name'; name: string }
  | { kind: 'any' }
  | { kind: 'number'; value: number }
  | { kind: 'constructor'; name: string; args: HsPattern[] }
  | { kind: 'bang'; of: HsPattern }
  | { kind: 'as'; name: string; of: HsPattern }
);
export type HsExpr = HsSpan & (
  | { kind: 'number'; value: number }
  | { kind: 'text'; value: string }
  | { kind: 'name'; name: string }
  | { kind: 'constructor'; name: string }
  | { kind: 'apply'; callee: HsExpr; args: HsExpr[] }
  | { kind: 'lambda'; params: HsPattern[]; body: HsExpr }
  | { kind: 'let'; bindings: HsBinding[]; body: HsExpr }
  | { kind: 'if'; condition: HsExpr; then: HsExpr; otherwise: HsExpr }
  | { kind: 'case'; subject: HsExpr; alternatives: { pattern: HsPattern; right: HsRight }[] }
  | { kind: 'list'; items: HsExpr[] }
  | { kind: 'section'; operator: HsExpr; left?: HsExpr; right?: HsExpr }
);
/** What stands to the right of `=` or `->`, with its guards and its `where`. */
export interface HsRight extends HsSpan { choices: { condition?: HsExpr; body: HsExpr }[]; where: HsBinding[] }
export interface HsBinding extends HsSpan { name: string; at: HsSpan; signature?: HsTypeExpr; equations: { params: HsPattern[]; right: HsRight }[] }
export interface HsConstructor extends HsSpan { name: string; fields: HsTypeExpr[] }
export interface HsData extends HsSpan { name: string; params: string[]; constructors: HsConstructor[]; show: boolean }
export type HsStatement = HsSpan & ({ kind: 'print'; value: HsExpr } | { kind: 'let'; bindings: HsBinding[] });
export interface HsProgram { source: string; types: HsData[]; bindings: HsBinding[]; main: HsStatement[] }

interface Token extends HsSpan { kind: 'name' | 'constructor' | 'word' | 'number' | 'text' | 'mark' | 'eof'; text: string; column: number; first: boolean }
const WORDS = new Set(['case', 'class', 'data', 'default', 'deriving', 'do', 'else', 'foreign', 'if', 'import', 'in', 'infix', 'infixl', 'infixr', 'instance', 'let', 'module', 'newtype', 'of', 'then', 'type', 'where', '_']);
/** Operators with their binding strength and the side they group to. */
const FIXITY: Record<string, [number, 'left' | 'right' | 'none']> = {
  '.': [9, 'right'], '!!': [9, 'left'], '*': [7, 'left'], div: [7, 'left'], mod: [7, 'left'], '+': [6, 'left'], '-': [6, 'left'], ':': [5, 'right'], '++': [5, 'right'],
  '==': [4, 'none'], '/=': [4, 'none'], '<': [4, 'none'], '<=': [4, 'none'], '>': [4, 'none'], '>=': [4, 'none'], elem: [4, 'none'], '&&': [3, 'right'], '||': [2, 'right'], '$': [0, 'right'], '$!': [0, 'right'], seq: [0, 'right'],
};
export const HS_OPERATORS = Object.keys(FIXITY).filter((name) => !/^[a-z]/.test(name));

function scan(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  let line = 0;
  let first = true;
  const add = (kind: Token['kind'], length: number) => { tokens.push({ kind, text: source.slice(at, at + length), start: at, end: at + length, column: at - line + 1, first }); first = false; at += length; };
  while (at < source.length) {
    const rest = source.slice(at);
    if (rest[0] === '\n') { at++; line = at; first = true; continue; }
    if (rest[0] === '\t') hsFail({ start: at, end: at + 1 }, T('缩进请用空格，不要用制表符。'));
    const skip = /^( +|\r|--+(?![!#$%&*+./<=>?@\\^|~:-])[^\n]*)/.exec(rest);
    if (skip) { at += skip[0].length; continue; }
    if (rest.startsWith('{-')) {
      const end = source.indexOf('-}', at + 2);
      if (end < 0) hsFail({ start: at, end: at + 2 }, T('这段注释没有结束。'));
      const lines = source.lastIndexOf('\n', end);
      if (lines >= at) { line = lines + 1; first = true; }
      at = end + 2;
      continue;
    }
    const name = /^[a-z_][A-Za-z0-9_']*/.exec(rest)?.[0];
    if (name) { add(WORDS.has(name) ? 'word' : 'name', name.length); continue; }
    const constructor = /^[A-Z][A-Za-z0-9_']*/.exec(rest)?.[0];
    if (constructor) { if (rest[constructor.length] === '.' && /[A-Za-z]/.test(rest[constructor.length + 1] ?? '')) hsFail({ start: at, end: at + constructor.length + 1 }, T('这里没有模块，直接写名字就可以。')); add('constructor', constructor.length); continue; }
    const number = /^\d+/.exec(rest)?.[0];
    if (number) {
      if (/^\d+\.\d/.test(rest)) hsFail({ start: at, end: at + /^[\d.]+/.exec(rest)![0].length }, T('这里只有整数。'));
      if (Number(number) > 2_147_483_647) hsFail({ start: at, end: at + number.length }, T('整数要写成十进制，最大 2147483647。'));
      add('number', number.length);
      continue;
    }
    const text = /^"[^"\n\\]*"/.exec(rest)?.[0];
    if (text) { add('text', text.length); continue; }
    if (/^["']/.test(rest)) hsFail({ start: at, end: at + 1 }, T('这里没有字符；双引号的文字只能写在 trace 和 error 后面。'));
    const symbol = /^[!#$%&*+./<=>?@\\^|~:-]+/.exec(rest)?.[0];
    if (symbol) {
      // A backslash and a bang belong to what follows them, not to an operator in front.
      const length = symbol[0] === '\\' ? 1 : symbol.length;
      if (!(symbol.slice(0, length) in FIXITY) && !['\\', '=', '->', '|', '::', '..', '@', '!', '=>', '<-'].includes(symbol.slice(0, length))) hsFail({ start: at, end: at + length }, T('这里没有运算符「{#0}」。', symbol.slice(0, length)));
      add('mark', length);
      continue;
    }
    if (/^[()[\],;`{}]/.test(rest)) { add('mark', 1); continue; }
    hsFail({ start: at, end: at + 1 }, T('不认识的字符「{#0}」。', Array.from(rest)[0]));
  }
  tokens.push({ kind: 'eof', text: T('文件结尾'), start: source.length, end: source.length, column: 0, first: true });
  return tokens;
}

/** Haskell groups lines by their indentation: `;` and `}` are worked out while reading. */
class Parser {
  private cursor = 0;
  private nesting = 0;
  private readonly tokens: Token[];
  private readonly blocks: number[] = [];
  /** The token whose place at the start of a line has been dealt with. */
  private passed = -1;
  constructor(private readonly source: string) { this.tokens = scan(source); }

  private raw(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  /** What the indentation says before the next token. */
  private layout(): ';' | '}' | undefined {
    const token = this.raw();
    const top = this.blocks.at(-1);
    if (top === undefined || top < 0 || !token.first || this.passed === this.cursor) return undefined;
    return token.column === top ? ';' : token.column < top ? '}' : undefined;
  }
  private is(text: string, ahead = 0) { const token = this.raw(ahead); return token.text === text && token.kind !== 'eof' && token.kind !== 'text' && (ahead > 0 || !this.layout()); }
  private kind(ahead = 0) { return ahead === 0 && this.layout() ? 'end' : this.raw(ahead).kind; }
  private unexpected(): never {
    const token = this.raw();
    if (this.layout()) return hsFail(token, T('到这里还没写完；接着写的行要缩进得更多。'));
    return hsFail(token, T('这里不该有「{#0}」。', token.text));
  }
  private take(expected?: string): Token {
    const token = this.raw();
    if (expected && !this.is(expected)) hsFail(token, this.layout() ? T('这里还需要「{#0}」；接着写的行要缩进得更多。', expected) : T('期望「{#0}」，实际读到「{#1}」。', expected, token.text));
    this.cursor++;
    return token;
  }
  private accept(text: string) { if (!this.is(text)) return false; this.cursor++; return true; }
  private span(from: HsSpan): HsSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private nest<R>(read: () => R): R {
    if (++this.nesting > HS_LIMITS.nesting) hsFail(this.raw(), T('语法嵌套超过 {#0} 层，请缩小示例。', HS_LIMITS.nesting));
    const result = read();
    this.nesting--;
    return result;
  }
  private name(): Token {
    const token = this.raw();
    if (this.kind() !== 'name') hsFail(token, token.kind !== 'text' && /^[a-z]/.test(token.text) && !this.layout() ? T('{#0} 是关键字，不能当名字。', token.text) : T('这里需要一个小写字母开头的名字。'));
    return this.take();
  }
  /** A block of lines that start in the same column. */
  private block(item: () => void) {
    const token = this.raw();
    if (this.is('{')) {
      // Inside braces the indentation does not count.
      this.take();
      this.blocks.push(-1);
      do { if (!this.is('}') && !this.is(';')) item(); } while (this.accept(';'));
      this.take('}');
      this.blocks.pop();
      return;
    }
    if (token.kind === 'eof' || token.column <= Math.max(0, this.blocks.at(-1) ?? 0)) hsFail(token, T('这里需要至少一行，并且要缩进得更多。'));
    this.blocks.push(token.column);
    this.passed = this.cursor;
    for (;;) {
      item();
      if (this.layout() === ';') this.passed = this.cursor;
      else if (!this.is(';')) break;
      while (this.accept(';')) { /* several on one line */ }
      if (this.layout() === ';') this.passed = this.cursor;
      if (this.layout() === '}') break;
    }
    // A block on one line ends where something follows that cannot belong to it.
    if (this.layout() !== '}' && !['in', ')', ']', ',', 'then', 'else', 'of', 'where', '}'].some((text) => this.is(text))) this.unexpected();
    this.blocks.pop();
  }

  program(): HsProgram {
    const types: HsData[] = [];
    const bindings: HsBinding[] = [];
    const signatures: { name: string; type: HsTypeExpr; at: HsSpan }[] = [];
    let main: HsStatement[] | undefined;
    if (this.raw().kind === 'eof') hsFail({ start: 0, end: 1 }, T('要有 main = do，后面写要打印什么。'));
    this.blocks.push(this.raw().column);
    this.passed = 0;
    while (this.raw().kind !== 'eof') {
      if (this.layout() === ';') this.passed = this.cursor;
      else if (this.layout() === '}' || (this.cursor > 0 && this.passed !== this.cursor)) this.unexpected();
      if (['module', 'import'].some((word) => this.is(word))) hsFail(this.raw(), T('不用写 module 和 import，要用的函数直接写名字。'));
      if (this.is('type') || this.is('newtype')) hsFail(this.raw(), T('这里只有 data，没有 type 和 newtype。'));
      if (this.is('class') || this.is('instance')) hsFail(this.raw(), T('这里没有类型类；数字只有 Int。'));
      if (this.is('data')) { if (types.length === HS_LIMITS.types) hsFail(this.raw(), T('最多声明 {#0} 个类型。', HS_LIMITS.types)); types.push(this.data(types)); continue; }
      if (this.is('main') && this.raw(1).text === '=') {
        if (main) hsFail(this.raw(), T('{#0} 已经声明过了。', 'main'));
        this.take();
        this.take('=');
        main = this.statements();
        continue;
      }
      if (this.is('main') && this.raw(1).text === '::') { while (!this.layout() && this.raw().kind !== 'eof') this.cursor++; continue; }
      this.declaration(bindings, signatures);
      if (bindings.length > HS_LIMITS.functions) hsFail(bindings.at(-1)!, T('最多 {#0} 个函数。', HS_LIMITS.functions));
    }
    this.sign(bindings, signatures);
    if (!main) return hsFail({ start: 0, end: 1 }, T('要有 main = do，后面写要打印什么。'));
    return { source: this.source, types, bindings, main };
  }

  private statements(): HsStatement[] {
    const found: HsStatement[] = [];
    const statement = () => {
      const from = this.raw();
      if (this.accept('let')) { found.push({ kind: 'let', bindings: this.bindings(), ...this.span(from) }); return; }
      if (!this.is('print')) hsFail(from, T('main 里只能写 print 和 let。'));
      this.take();
      const value = this.accept('$') ? this.expression() : this.atom();
      if (!this.layout() && this.raw().kind !== 'eof' && !this.is(';')) hsFail(this.raw(), T('print 只有一个参数，请加上括号。'));
      found.push({ kind: 'print', value, ...this.span(from) });
      if (found.length > HS_LIMITS.prints) hsFail(from, T('main 里最多 {#0} 行。', HS_LIMITS.prints));
    };
    if (this.accept('do')) this.block(statement);
    else statement();
    if (found.at(-1)!.kind === 'let') hsFail(found.at(-1)!, T('最后一行要是 print。'));
    return found;
  }

  private data(known: HsData[]): HsData {
    const from = this.take('data');
    if (this.kind() !== 'constructor') hsFail(this.raw(), T('类型的名字要用大写字母开头。'));
    const name = this.take();
    if (['Int', 'Bool'].includes(name.text) || known.some((item) => item.name === name.text)) hsFail(name, T('{#0} 已经声明过了。', name.text));
    const params: string[] = [];
    while (this.kind() === 'name') params.push(this.take().text);
    this.take('=');
    const constructors: HsConstructor[] = [];
    do {
      if (this.kind() !== 'constructor') hsFail(this.raw(), T('构造器的名字要用大写字母开头。'));
      const at = this.take();
      if (['True', 'False'].includes(at.text) || [...known.flatMap((item) => item.constructors), ...constructors].some((item) => item.name === at.text)) hsFail(at, T('{#0} 已经声明过了。', at.text));
      const fields: HsTypeExpr[] = [];
      while (this.kind() === 'name' || this.kind() === 'constructor' || this.is('(') || this.is('[')) fields.push(this.typeAtom());
      if (this.is('!')) hsFail(this.raw(), T('字段前面不能写 !；可以写在函数的参数前面。'));
      if (fields.length > HS_LIMITS.params) hsFail(at, T('最多 {#0} 个参数。', HS_LIMITS.params));
      constructors.push({ name: at.text, fields, ...this.span(at) });
      if (constructors.length > HS_LIMITS.constructors) hsFail(at, T('一个类型最多 {#0} 个构造器。', HS_LIMITS.constructors));
    } while (this.accept('|'));
    let show = false;
    if (this.accept('deriving')) {
      const paren = this.accept('(');
      if (!this.is('Show')) hsFail(this.raw(), T('这里只能写 deriving Show。'));
      this.take();
      if (paren) this.take(')');
      show = true;
    }
    return { name: name.text, params, constructors, show, ...this.span(from) };
  }

  private type(): HsTypeExpr {
    return this.nest(() => {
      const from = this.raw();
      let type: HsTypeExpr;
      if (this.kind() === 'constructor') {
        const name = this.take();
        const args: HsTypeExpr[] = [];
        while (this.kind() === 'name' || this.kind() === 'constructor' || this.is('(') || this.is('[')) args.push(this.typeAtom());
        type = { kind: 'name', name: name.text, args, ...this.span(name) };
      } else type = this.typeAtom();
      if (this.is('=>')) hsFail(this.span(from), T('这里没有类型类；数字只有 Int。'));
      if (this.accept('->')) return { kind: 'arrow', from: type, to: this.type(), ...this.span(from) };
      return type;
    });
  }
  private typeAtom(): HsTypeExpr {
    const token = this.raw();
    if (this.kind() === 'name') { this.take(); return { kind: 'variable', name: token.text, start: token.start, end: token.end }; }
    if (this.kind() === 'constructor') { this.take(); return { kind: 'name', name: token.text, args: [], start: token.start, end: token.end }; }
    if (this.accept('[')) { const of = this.type(); this.take(']'); return { kind: 'list', of, ...this.span(token) }; }
    if (this.accept('(')) {
      const type = this.type();
      if (this.is(',')) hsFail(this.raw(), T('这里没有元组，可以用 data 声明一个类型。'));
      this.take(')');
      return type;
    }
    return hsFail(token, T('这里需要一个类型。'));
  }

  private bindings(): HsBinding[] {
    const bindings: HsBinding[] = [];
    const signatures: { name: string; type: HsTypeExpr; at: HsSpan }[] = [];
    this.nest(() => this.block(() => this.declaration(bindings, signatures)));
    this.sign(bindings, signatures);
    return bindings;
  }
  private sign(bindings: HsBinding[], signatures: { name: string; type: HsTypeExpr; at: HsSpan }[]) {
    for (const { name, type, at } of signatures) {
      const binding = bindings.find((item) => item.name === name);
      if (!binding) return hsFail(at, T('写了 {#0} 的类型，却没有写它的定义。', name));
      if (binding.signature) hsFail(at, T('{#0} 的类型写了两次。', name));
      binding.signature = type;
    }
  }
  private declaration(bindings: HsBinding[], signatures: { name: string; type: HsTypeExpr; at: HsSpan }[]) {
    if (['infix', 'infixl', 'infixr'].some((word) => this.is(word))) hsFail(this.raw(), T('这里不能定义新的运算符。'));
    const name = this.name();
    if (['main', 'print', 'trace', 'error', 'seq', 'undefined'].includes(name.text)) hsFail(name, T('{#0} 是自带的函数，请换一个名字。', name.text));
    if (this.accept('::')) { signatures.push({ name: name.text, type: this.type(), at: name }); return; }
    const params: HsPattern[] = [];
    while (!this.is('=') && !this.is('|')) {
      if (this.kind() === 'mark' && !['(', '[', '!'].some((text) => this.is(text)) && !this.is('@')) this.unexpected();
      if (this.kind() === 'end' || this.kind() === 'eof') this.unexpected();
      params.push(this.patternAtom());
    }
    if (params.length > HS_LIMITS.params) hsFail(name, T('最多 {#0} 个参数。', HS_LIMITS.params));
    const right = this.right('=');
    const last = bindings.at(-1);
    if (last?.name === name.text && last.equations[0].params.length) {
      if (last.equations[0].params.length !== params.length) hsFail(name, T('{#0} 的每一行要有同样多的参数。', name.text));
      last.equations.push({ params, right });
      last.end = right.end;
    } else {
      if (bindings.some((item) => item.name === name.text)) hsFail(name, T('{#0} 已经声明过了；同一个函数的几行要挨在一起。', name.text));
      bindings.push({ name: name.text, at: { start: name.start, end: name.end }, equations: [{ params, right }], start: name.start, end: right.end });
    }
  }
  private right(sign: '=' | '->'): HsRight {
    const from = this.raw();
    const choices: HsRight['choices'] = [];
    if (this.is('|')) {
      while (this.accept('|')) { const condition = this.expression(); this.take(sign); choices.push({ condition, body: this.expression() }); }
    } else { this.take(sign); choices.push({ body: this.expression() }); }
    const where = this.accept('where') ? this.bindings() : [];
    return { choices, where, ...this.span(from) };
  }

  private pattern(): HsPattern {
    return this.nest(() => {
      const from = this.raw();
      let left: HsPattern;
      if (this.kind() === 'constructor') {
        const name = this.take();
        const args: HsPattern[] = [];
        while (['name', 'constructor', 'number'].includes(this.kind()) || ['(', '[', '_', '!'].some((text) => this.is(text))) args.push(this.patternAtom());
        left = { kind: 'constructor', name: name.text, args, ...this.span(name) };
      } else if (this.is('-') && this.raw(1).kind === 'number') {
        this.take();
        left = { kind: 'number', value: -Number(this.take().text), ...this.span(from) };
      } else left = this.patternAtom();
      if (this.accept(':')) return { kind: 'constructor', name: ':', args: [left, this.pattern()], ...this.span(from) };
      return left;
    });
  }
  private patternAtom(): HsPattern {
    const token = this.raw();
    const here = { start: token.start, end: token.end };
    if (this.accept('_')) return { kind: 'any', ...here };
    if (this.accept('!')) return { kind: 'bang', of: this.patternAtom(), ...this.span(token) };
    if (this.kind() === 'name') {
      this.take();
      if (this.accept('@')) return { kind: 'as', name: token.text, of: this.patternAtom(), ...this.span(token) };
      return { kind: 'name', name: token.text, ...here };
    }
    if (this.kind() === 'number') { this.take(); return { kind: 'number', value: Number(token.text), ...here }; }
    if (this.kind() === 'constructor') { this.take(); return { kind: 'constructor', name: token.text, args: [], ...here }; }
    if (this.accept('(')) {
      const pattern = this.pattern();
      if (this.is(',')) hsFail(this.raw(), T('这里没有元组，可以用 data 声明一个类型。'));
      this.take(')');
      return { ...pattern, ...this.span(token) };
    }
    if (this.accept('[')) {
      const items: HsPattern[] = [];
      if (!this.is(']')) do items.push(this.pattern()); while (this.accept(','));
      this.take(']');
      const at = this.span(token);
      return items.reduceRight<HsPattern>((rest, item) => ({ kind: 'constructor', name: ':', args: [item, rest], ...at }), { kind: 'constructor', name: '[]', args: [], ...at });
    }
    return this.unexpected();
  }

  private expression(level = 0): HsExpr {
    if (level === 0) return this.nest(() => this.chain(0));
    return this.chain(level);
  }
  /** The operator that comes next, with a name in backquotes counted as one. */
  private operator(): { name: string; at: HsSpan; length: number } | undefined {
    if (this.kind() === 'mark' && this.raw().text in FIXITY) return { name: this.raw().text, at: this.raw(), length: 1 };
    if (this.is('`')) {
      const name = this.raw(1);
      if (name.kind !== 'name' || this.raw(2).text !== '`') hsFail(this.raw(), T('反引号里要写一个函数名，例如 `div`。'));
      return { name: name.text, at: { start: this.raw().start, end: this.raw(2).end }, length: 3 };
    }
    return undefined;
  }
  private chain(level: number): HsExpr {
    const from = this.raw();
    let left: HsExpr;
    if (this.is('-')) {
      // A minus in front binds like the one between two numbers.
      if (level > 6) hsFail(from, T('负数请加上括号，例如 (-1)。'));
      this.take();
      const value = this.chain(7);
      left = value.kind === 'number' ? { ...value, value: -value.value, ...this.span(from) } : { kind: 'apply', callee: { kind: 'name', name: 'negate', start: from.start, end: from.end }, args: [value], ...this.span(from) };
    } else left = this.operand();
    let length = 0;
    let none = -1;
    for (;;) {
      const operator = this.operator();
      if (!operator) return left;
      const [strength, side] = FIXITY[operator.name] ?? [9, 'left'];
      if (strength < level || this.raw(operator.length).text === ')') return left;
      if (strength === none) hsFail(operator.at, T('这两个比较不能连着写，请加上括号。'));
      if (++length > 40) hsFail(operator.at, T('一个算式最多接 {#0} 个运算。', 40));
      this.cursor += operator.length;
      const right = side === 'right' ? this.nest(() => this.chain(strength)) : this.chain(strength + 1);
      left = { kind: 'apply', callee: operator.name === ':' ? { kind: 'constructor', name: ':', ...{ start: operator.at.start, end: operator.at.end } } : { kind: 'name', name: operator.name, start: operator.at.start, end: operator.at.end }, args: [left, right], start: from.start, end: right.end };
      if (side === 'none') none = strength;
    }
  }
  private operand(): HsExpr {
    const from = this.raw();
    if (this.accept('\\')) {
      const params: HsPattern[] = [];
      while (!this.is('->')) { if (this.kind() === 'end' || this.kind() === 'eof') this.unexpected(); params.push(this.patternAtom()); }
      if (!params.length) this.unexpected();
      if (params.length > HS_LIMITS.params) hsFail(from, T('最多 {#0} 个参数。', HS_LIMITS.params));
      this.take('->');
      return { kind: 'lambda', params, body: this.expression(), ...this.span(from) };
    }
    if (this.accept('let')) {
      const bindings = this.bindings();
      // `in` may stand below `let`, in the same column.
      if (this.layout() === ';' && this.raw().text === 'in') this.passed = this.cursor;
      this.take('in');
      return { kind: 'let', bindings, body: this.expression(), ...this.span(from) };
    }
    if (this.accept('if')) {
      const step = (word: string) => { if (this.layout() === ';' && this.raw().text === word) this.passed = this.cursor; this.take(word); };
      const condition = this.expression();
      step('then');
      const then = this.expression();
      step('else');
      return { kind: 'if', condition, then, otherwise: this.expression(), ...this.span(from) };
    }
    if (this.accept('case')) {
      const subject = this.expression();
      this.take('of');
      const alternatives: { pattern: HsPattern; right: HsRight }[] = [];
      this.nest(() => this.block(() => { const pattern = this.pattern(); alternatives.push({ pattern, right: this.right('->') }); }));
      return { kind: 'case', subject, alternatives, ...this.span(from) };
    }
    if (this.is('do')) hsFail(from, T('do 只能写在 main 的后面。'));
    const callee = this.atom();
    const args: HsExpr[] = [];
    while (['name', 'constructor', 'number', 'text'].includes(this.kind()) || this.is('(') || this.is('[')) args.push(this.atom());
    // The last argument may be a lambda only after `$`; without it GHC wants parentheses as well.
    if (this.is('\\')) hsFail(this.raw(), T('写在参数位置上的 \\ 要加括号。'));
    return args.length ? { kind: 'apply', callee, args, ...this.span(from) } : callee;
  }
  private atom(): HsExpr {
    const token = this.raw();
    const here = { start: token.start, end: token.end };
    switch (this.kind()) {
      case 'name': this.take(); return { kind: 'name', name: token.text, ...here };
      case 'constructor': this.take(); return { kind: 'constructor', name: token.text, ...here };
      case 'number': this.take(); return { kind: 'number', value: Number(token.text), ...here };
      case 'text': this.take(); return { kind: 'text', value: token.text.slice(1, -1), ...here };
      default:
    }
    if (this.accept('(')) {
      const operator = this.operator();
      if (operator && !(operator.name === '-' && this.raw(1).text !== ')')) {
        this.cursor += operator.length;
        const at = { start: operator.at.start, end: operator.at.end };
        const named: HsExpr = operator.name === ':' ? { kind: 'constructor', name: ':', ...at } : { kind: 'name', name: operator.name, ...at };
        if (this.accept(')')) return { ...named, ...this.span(token) };
        const [strength] = FIXITY[operator.name] ?? [9];
        const right = this.nest(() => this.chain(Math.min(strength + 1, 9)));
        this.take(')');
        return { kind: 'section', operator: named, right, ...this.span(token) };
      }
      const inner = this.expression();
      const after = this.operator();
      if (after) {
        this.cursor += after.length;
        const at = { start: after.at.start, end: after.at.end };
        this.take(')');
        return { kind: 'section', operator: after.name === ':' ? { kind: 'constructor', name: ':', ...at } : { kind: 'name', name: after.name, ...at }, left: inner, ...this.span(token) };
      }
      if (this.is(',')) hsFail(this.raw(), T('这里没有元组，可以用 data 声明一个类型。'));
      this.take(')');
      return inner;
    }
    if (this.accept('[')) {
      const items: HsExpr[] = [];
      if (!this.is(']')) {
        items.push(this.expression());
        if (this.accept('..')) {
          const to = this.is(']') ? undefined : this.expression();
          this.take(']');
          const at = this.span(token);
          return { kind: 'apply', callee: { kind: 'name', name: to ? 'enumFromTo' : 'enumFrom', ...at }, args: to ? [items[0], to] : [items[0]], ...at };
        }
        if (this.is('|')) hsFail(this.raw(), T('这里没有列表推导，请用 map 和 filter。'));
        while (this.accept(',')) items.push(this.expression());
        if (this.is('..')) hsFail(this.raw(), T('这里的范围只能写 [a..b] 或 [a..]。'));
      }
      this.take(']');
      if (items.length > 40) hsFail(token, T('一个列表最多写 {#0} 项。', 40));
      return { kind: 'list', items, ...this.span(token) };
    }
    return this.unexpected();
  }
}

export function parseHs(source: string): HsProgram {
  if (source.length > HS_LIMITS.source) hsFail({ start: HS_LIMITS.source, end: source.length }, T('代码最多 {#0} 个字符。', HS_LIMITS.source));
  return new Parser(source).program();
}
