import { T } from '../i18n';

/** Reads the small compiler of lab 92: rules that turn an expression into x86 instructions, what each piece of code keeps, and one expression. */
export type PvSpan = { line: number; start: number; end: number };
export type PvIssue = { message: string; start: number; end: number };
export type PvUnary = '-' | '~';
export type PvBinary = '+' | '-' | '*' | '/' | '&' | '|' | '^' | '<' | '==';
export type PvExpr =
  | { kind: 'number'; value: bigint } | { kind: 'unary'; op: PvUnary; of: PvExpr }
  | { kind: 'binary'; op: PvBinary; left: PvExpr; right: PvExpr } | { kind: 'choose'; when: PvExpr; yes: PvExpr; no: PvExpr };
/** `any` stands for a whole expression, `const` for a number that the compiler sees. */
export type PvPattern =
  | { kind: 'number'; value: bigint } | { kind: 'any' | 'const'; name: string } | { kind: 'unary'; op: PvUnary; of: PvPattern }
  | { kind: 'binary'; op: PvBinary; left: PvPattern; right: PvPattern } | { kind: 'choose'; when: PvPattern; yes: PvPattern; no: PvPattern };
/** A number that the compiler works out while it compiles. */
export type PvConst = { kind: 'number'; value: bigint } | { kind: 'const'; name: string } | { kind: 'negate' | 'not'; of: PvConst } | { kind: 'math'; op: '+' | '-' | '*' | '&' | '|' | '^'; left: PvConst; right: PvConst };
export type PvReg = typeof PV_REGS[number];
export type PvOperand =
  | { kind: 'reg'; reg: PvReg; bits: 64 | 32 | 8 } | { kind: 'imm'; value: PvConst; text: string } | { kind: 'label'; name: string }
  | { kind: 'address'; base?: PvReg; index?: PvReg; scale: number; offset: PvConst; text: string };
export type PvCondition = 'e' | 'ne' | 'l' | 'le' | 'g' | 'ge';
export type PvItem = PvSpan & { text: string } & ({ kind: 'visit'; name: string } | { kind: 'label'; name: string } | { kind: 'op'; op: string; cc?: PvCondition; args: PvOperand[] });
export type PvGuard = { op: '<' | '<=' | '>' | '>=' | '==' | '!='; left: PvConst; right: PvConst };
export type PvRule = PvSpan & { endLine: number; text: string; pattern: PvPattern; guards: PvGuard[]; code: PvItem[] };
export type PvProgram = { source: string; lines: string[]; keeps: { name: 'stack' | PvReg; line: number }[]; rules: PvRule[]; run: PvExpr; runText: string; runLine: number };

export const PV_REGS = ['rax', 'rbx', 'rcx', 'rdx', 'rsi', 'rdi'] as const;
export const PV_LIMITS = { source: 2000, rules: 24, code: 24, nesting: 25, pattern: 12, run: 60 };
const SMALL: Record<string, { reg: PvReg; bits: 32 | 8 }> = {
  eax: { reg: 'rax', bits: 32 }, ebx: { reg: 'rbx', bits: 32 }, ecx: { reg: 'rcx', bits: 32 }, edx: { reg: 'rdx', bits: 32 }, esi: { reg: 'rsi', bits: 32 }, edi: { reg: 'rdi', bits: 32 },
  al: { reg: 'rax', bits: 8 }, bl: { reg: 'rbx', bits: 8 }, cl: { reg: 'rcx', bits: 8 }, dl: { reg: 'rdx', bits: 8 },
};
const CONDITIONS: PvCondition[] = ['e', 'ne', 'l', 'le', 'g', 'ge'];
/** What may stand behind each instruction: R a 64-bit register, D a 32-bit one, B an 8-bit one, I a number, M an address, L a label. */
const SHAPES: Record<string, string[]> = {
  mov: ['RR', 'RI', 'DD', 'DI'], movzx: ['RB'], push: ['R', 'I'], pop: ['R'], xchg: ['RR'],
  ...Object.fromEntries(['add', 'sub', 'and', 'or', 'xor'].map((op) => [op, ['RR', 'RI', 'DD', 'DI']])), cmp: ['RR', 'RI'], test: ['RR', 'RI'],
  imul: ['RR', 'RI', 'RRI'], neg: ['R'], not: ['R'], inc: ['R'], dec: ['R'], shl: ['RI'], shr: ['RI'], sar: ['RI'], lea: ['RM'], cqo: [''], idiv: ['R'],
  ...Object.fromEntries(CONDITIONS.flatMap((cc) => [[`j${cc}`, ['L']], [`set${cc}`, ['B']], [`cmov${cc}`, ['RR']]])), jmp: ['L'],
};
const ANY = ['a', 'b', 'c', 'd', 'e'];
const CONST = ['n', 'm', 'k'];

type Token = { text: string; kind: 'number' | 'name' | 'sign' | 'newline' | 'end'; line: number; start: number; end: number };
class Refused extends Error { constructor(readonly issue: PvIssue) { super(issue.message); } }
const refuse = (message: string, at: { start: number; end: number }): never => { throw new Refused({ message, start: at.start, end: Math.max(at.end, at.start + 1) }); };

function scan(source: string): Token[] {
  const tokens: Token[] = [];
  const word = /(\s*?\n)|([^\S\n]+|\/\/[^\n]*)|(0x[0-9a-fA-F]+|\d[\d_]*)|([A-Za-z_]\w*)|(=>|<=|>=|==|!=|&&|[-+*/&|^~<>?:()[\]{},;])/y;
  let [at, line] = [0, 1];
  while (at < source.length) {
    word.lastIndex = at;
    const found = word.exec(source);
    if (!found) { const letter = String.fromCodePoint(source.codePointAt(at)!); return refuse(T('这里不认得 {#0}。', letter), { start: at, end: at + letter.length }); }
    const [text, newline, blank, number, name] = found;
    if (newline) tokens.push({ text: '\n', kind: 'newline', line, start: at, end: at + text.length });
    else if (!blank) tokens.push({ text, kind: number ? 'number' : name ? 'name' : 'sign', line, start: at, end: at + text.length });
    line += text.split('\n').length - 1;
    at += text.length;
  }
  tokens.push({ text: '', kind: 'end', line, start: source.length, end: source.length });
  return tokens;
}

const LEVELS: string[][] = [['|'], ['^'], ['&'], ['=='], ['<'], ['+', '-'], ['*', '/']];

class Reader {
  private at = 0;
  private depth = 0;
  constructor(private source: string, private tokens: Token[]) {}
  private get next() { return this.tokens[this.at]!; }
  private is(text: string) { return this.next.text === text; }
  private accept(text: string) { if (!this.is(text)) return false; this.at++; return true; }
  private expect(text: string) { if (!this.accept(text)) refuse(T('这里要写 {#0}，现在是 {#1}。', text, this.now()), this.next); }
  private now() { return this.next.kind === 'end' || this.next.kind === 'newline' ? T('行尾') : this.next.text; }
  private span(from: Token): PvSpan { return { line: from.line, start: from.start, end: this.tokens[Math.max(this.at - 1, 0)]!.end }; }
  private words(from: Token): string { return this.source.slice(from.start, this.tokens[Math.max(this.at - 1, 0)]!.end).trim(); }
  private endOfLine() { if (this.next.kind !== 'newline' && this.next.kind !== 'end') refuse(T('这里要换行，现在是 {#0}。', this.next.text), this.next); }
  private inside<X>(read: () => X): X {
    if (++this.depth > PV_LIMITS.nesting) refuse(T('嵌套太深，请限制在 {#0} 层以内。', PV_LIMITS.nesting), this.next);
    const result = read();
    this.depth--;
    return result;
  }
  private number(): bigint {
    const token = this.next;
    const minus = this.accept('-');
    if (this.next.kind !== 'number') refuse(T('这里要写一个数。'), this.next);
    const value = BigInt(this.next.text.replace(/_/g, '')) * (minus ? -1n : 1n);
    this.at++;
    if (value < -(1n << 63n) || value >= 1n << 63n) refuse(T('这个数放不进 64 位。'), { start: token.start, end: this.tokens[this.at - 1]!.end });
    return value;
  }

  /** An expression, or a pattern where `leaf` accepts letters. */
  private tree(leaf: (token: Token) => PvPattern | undefined): PvPattern {
    const choose = (): PvPattern => this.inside(() => {
      const when = binary(0);
      if (!this.accept('?')) return when;
      const yes = choose();
      this.expect(':');
      return { kind: 'choose', when, yes, no: choose() };
    });
    const binary = (level: number): PvPattern => {
      if (level === LEVELS.length) return unary();
      let left = binary(level + 1);
      while (LEVELS[level]!.includes(this.next.text)) { const op = this.next.text as PvBinary; this.at++; left = { kind: 'binary', op, left, right: binary(level + 1) }; }
      return left;
    };
    const unary = (): PvPattern => {
      const token = this.next;
      if (this.is('-') && this.tokens[this.at + 1]!.kind !== 'number' || this.is('~')) { this.at++; return { kind: 'unary', op: token.text as PvUnary, of: this.inside(unary) }; }
      if (this.accept('(')) { const of = choose(); this.expect(')'); return of; }
      if (this.is('-') || token.kind === 'number') return { kind: 'number', value: this.number() };
      const found = leaf(token);
      if (!found) return refuse(token.kind === 'name' ? T('不认得 {#0}。', token.text) : T('这里要写一个表达式，现在是 {#0}。', this.now()), token);
      this.at++;
      return found;
    };
    return choose();
  }
  private constant(names: Set<string>, level = 0): PvConst {
    const signs = [['|'], ['^'], ['&'], ['+', '-'], ['*']];
    if (level < signs.length) {
      let left = this.constant(names, level + 1);
      while (signs[level]!.includes(this.next.text)) { const op = this.next.text as '+'; this.at++; left = { kind: 'math', op, left, right: this.constant(names, level + 1) }; }
      return left;
    }
    const token = this.next;
    if (this.is('-') && this.tokens[this.at + 1]!.kind !== 'number' || this.is('~')) { this.at++; return { kind: token.text === '-' ? 'negate' : 'not', of: this.inside(() => this.constant(names, signs.length)) }; }
    if (this.accept('(')) { const of = this.inside(() => this.constant(names)); this.expect(')'); return of; }
    if (this.is('-') || token.kind === 'number') return { kind: 'number', value: this.number() };
    if (token.kind !== 'name' || !names.has(token.text)) return refuse(ANY.includes(token.text) ? T('{#0} 是一个表达式，编译时还不知道它的值。', token.text) : T('这里要写一个编译时知道的数，现在是 {#0}。', this.now()), token);
    this.at++;
    return { kind: 'const', name: token.text };
  }

  program(): PvProgram {
    const keeps: PvProgram['keeps'] = [];
    const rules: PvRule[] = [];
    let run: { of: PvExpr; text: string; line: number } | undefined;
    for (;;) {
      while (this.next.kind === 'newline') this.at++;
      const from = this.next;
      if (from.kind === 'end') break;
      if (this.accept('keep')) {
        do {
          const { text, kind } = this.next;
          if (kind !== 'name' || (text !== 'stack' && !PV_REGS.includes(text as PvReg))) refuse(T('keep 后面写 stack 或者一个 64 位寄存器，例如 keep stack。'), this.next);
          if (text === 'rax') refuse(T('rax 要放结果，不能保持不变。'), this.next);
          if (!keeps.some(({ name }) => name === text)) keeps.push({ name: text as PvReg, line: from.line });
          this.at++;
        } while (this.accept(','));
        this.endOfLine();
      } else if (this.accept('run')) {
        if (run) refuse(T('只写一行 run。'), from);
        const start = this.next;
        const of = this.tree(() => undefined) as PvExpr;
        if (sizeOf(of) > PV_LIMITS.run) refuse(T('表达式太大，请限制在 {#0} 个数和运算以内。', PV_LIMITS.run), this.span(start));
        run = { of, text: this.words(start), line: from.line };
        this.endOfLine();
      } else {
        rules.push(this.rule());
        if (rules.length > PV_LIMITS.rules) refuse(T('规则太多，请限制在 {#0} 条以内。', PV_LIMITS.rules), rules.at(-1)!);
      }
    }
    const end = { start: Math.max(0, this.source.trimEnd().length - 1), end: this.source.trimEnd().length };
    if (!rules.length) refuse(T('还没有规则。例如 n => mov rax, n。'), end);
    if (!run) return refuse(T('还缺一行 run，后面写要编译的表达式。'), end);
    return { source: this.source, lines: this.source.replace(/\s+$/, '').split('\n'), keeps, rules, run: run.of, runText: run.text, runLine: run.line };
  }

  private rule(): PvRule {
    const from = this.next;
    const names = new Map<string, 'any' | 'const'>();
    const pattern = this.tree(({ text, kind }) => {
      if (kind !== 'name') return undefined;
      if (!ANY.includes(text) && !CONST.includes(text)) return refuse(T('这里不认得 {#0}。a 到 e 代表任何表达式，n、m、k 代表常数。', text), this.next);
      names.set(text, ANY.includes(text) ? 'any' : 'const');
      return { kind: names.get(text)!, name: text };
    });
    if (pattern.kind === 'any') refuse(T('左边要写出是哪种表达式。只写 {#0} 的话，编译永远不会变简单。', pattern.name), from);
    if (sizeOf(pattern) > PV_LIMITS.pattern) refuse(T('左边太长了，请限制在 {#0} 个数和运算以内。', PV_LIMITS.pattern), this.span(from));
    const fixed = new Set([...names].filter(([, kind]) => kind === 'const').map(([name]) => name));
    const guards: PvGuard[] = [];
    if (this.accept('if')) {
      do {
        const left = this.constant(fixed);
        const sign = this.next;
        if (!['<', '<=', '>', '>=', '==', '!='].includes(sign.text)) refuse(T('if 后面写常数的比较，例如 n < 100。'), sign);
        this.at++;
        guards.push({ op: sign.text as '<', left, right: this.constant(fixed) });
      } while (this.accept('&&'));
    }
    const text = this.words(from);
    while (this.next.kind === 'newline' && this.arrow(this.at)) this.at++;
    this.expect('=>');
    const code: PvItem[] = [];
    for (;;) {
      while (this.next.kind === 'newline') this.at++;
      if (this.next.kind === 'end' || this.starts()) break;
      const item = this.item(names, fixed);
      code.push(item);
      if (code.length > PV_LIMITS.code) refuse(T('一条规则最多写 {#0} 步。', PV_LIMITS.code), item);
      if (item.kind === 'label' ) { this.accept(';'); continue; }
      if (!this.accept(';')) this.endOfLine();
    }
    if (!code.length) refuse(T('右边还没有写代码。'), this.span(from));
    const again = pattern.kind === 'const' && code.find((item) => item.kind === 'visit');
    if (again) refuse(T('左边已经只剩 {#0}，右边再编译 {#0} 就没完没了。', pattern.name), again);
    // Jumps only go forward, so every rule ends and has finitely many ways through it.
    code.forEach((item, at) => {
      if (item.kind === 'label' && code.some((other, index) => index < at && other.kind === 'label' && other.name === item.name)) refuse(T('标号 {#0} 写了两次。', item.name), item);
      const to = item.kind === 'op' ? item.args[0] : undefined;
      if (to?.kind === 'label' && !code.some((other, index) => index > at && other.kind === 'label' && other.name === to.name)) refuse(T('后面没有标号 {#0}。这里只能往后跳，标号写成 {#1}。', to.name, `${to.name}:`), item);
    });
    return { ...this.span(from), endLine: this.tokens[this.at - 1]!.kind === 'newline' ? code.at(-1)!.line : this.span(from).line, text, pattern, guards, code };
  }
  /** Does a new entry begin here? */
  private starts(): boolean {
    if (this.is('keep') || this.is('run')) return true;
    let at = this.at;
    while (this.tokens[at]!.kind !== 'newline' && this.tokens[at]!.kind !== 'end') if (this.tokens[at++]!.text === '=>') return true;
    return this.arrow(at);
  }
  /** Does the next line that isn't empty go on with an arrow? */
  private arrow(at: number): boolean { while (this.tokens[at]!.kind === 'newline') at++; return this.tokens[at]!.text === '=>'; }

  private item(names: Map<string, 'any' | 'const'>, fixed: Set<string>): PvItem {
    const from = this.next;
    if (from.kind !== 'name') refuse(T('这里要写一条指令，或者 a 这样的字母，现在是 {#0}。', this.now()), from);
    this.at++;
    const { text } = from;
    if (this.accept(':')) return { kind: 'label', name: text, ...this.span(from), text: `${text}:` };
    const shapes = Object.hasOwn(SHAPES, text) ? SHAPES[text]! : undefined;
    if (!shapes) {
      if (names.has(text)) return { kind: 'visit', name: text, ...this.span(from), text };
      return refuse(ANY.includes(text) || CONST.includes(text) ? T('左边没有 {#0}。', text) : T('不认得指令 {#0}。', text), from);
    }
    const args: PvOperand[] = [];
    if (shapes[0] === 'L') { const label = this.next; if (label.kind !== 'name') refuse(T('{#0} 后面要写标号。', text), label); this.at++; args.push({ kind: 'label', name: label.text }); }
    else if (shapes[0] !== '') do args.push(this.operand(fixed)); while (this.accept(','));
    const shape = args.map((arg) => (arg.kind === 'reg' ? { 64: 'R', 32: 'D', 8: 'B' }[arg.bits] : arg.kind === 'imm' ? 'I' : arg.kind === 'address' ? 'M' : 'L')).join('');
    if (!shapes.includes(shape)) refuse(T('{#0} 不能这样写。这里认得的写法：{#1}。', text, shapes.map((one) => `${text} ${[...one].map((letter, at) => ({ R: at ? 'rcx' : 'rax', D: at ? 'ecx' : 'eax', B: 'al', I: '8', M: '[rax + rcx*2]', L: 'end' })[letter]!).join(', ')}`.trim()).join(T('、'))), this.span(from));
    const cc = CONDITIONS.filter((one) => [`j${one}`, `set${one}`, `cmov${one}`].includes(text))[0];
    return { kind: 'op', op: cc ? text.slice(0, -cc.length) : text, ...(cc ? { cc } : {}), args, ...this.span(from), text: this.words(from) };
  }
  private operand(fixed: Set<string>): PvOperand {
    const from = this.next;
    if (from.kind === 'name') {
      const reg = PV_REGS.includes(from.text as PvReg) ? { reg: from.text as PvReg, bits: 64 as const } : Object.hasOwn(SMALL, from.text) ? SMALL[from.text]! : undefined;
      if (reg) { this.at++; return { kind: 'reg', ...reg }; }
    }
    if (this.accept('{')) { const value = this.constant(fixed); this.expect('}'); return { kind: 'imm', value, text: this.words(from) }; }
    if (this.accept('[')) {
      const address: Extract<PvOperand, { kind: 'address' }> = { kind: 'address', scale: 1, offset: { kind: 'number', value: 0n }, text: '' };
      let sign = '+' as '+' | '-';
      do {
        const part = this.next;
        if (part.kind === 'name' && PV_REGS.includes(part.text as PvReg)) {
          if (sign === '-') refuse(T('地址里的寄存器只能相加。'), part);
          this.at++;
          const scale = this.accept('*') ? Number(this.number()) : undefined;
          if (scale !== undefined && ![1, 2, 4, 8].includes(scale)) refuse(T('地址里只能乘 1、2、4 或 8。'), part);
          if (scale === undefined && !address.base) address.base = part.text as PvReg;
          else if (!address.index) { address.index = part.text as PvReg; address.scale = scale ?? 1; }
          else refuse(T('地址里最多两个寄存器。'), part);
        } else address.offset = { kind: 'math', op: sign, left: address.offset, right: this.constant(fixed, 4) };
        sign = this.next.text as '+';
      } while (this.accept('+') || this.accept('-'));
      this.expect(']');
      return { ...address, text: this.words(from) };
    }
    return { kind: 'imm', value: this.constant(fixed, 5), text: this.words(from) };
  }
}
export function sizeOf(one: PvPattern): number {
  return one.kind === 'unary' ? 1 + sizeOf(one.of) : one.kind === 'binary' ? 1 + sizeOf(one.left) + sizeOf(one.right) : one.kind === 'choose' ? 1 + sizeOf(one.when) + sizeOf(one.yes) + sizeOf(one.no) : 1;
}

/** Writes an expression with as few parentheses as the reader needs. */
export function showExpr(one: PvPattern, around = -1): string {
  const [text, level] = ((): [string, number] => {
    switch (one.kind) {
      case 'number': return [String(one.value), 9];
      case 'any': case 'const': return [one.name, 9];
      case 'unary': return [`${one.op}${one.of.kind === 'number' ? `(${one.of.value})` : showExpr(one.of, 7)}`, 7];
      case 'choose': return [`${showExpr(one.when, 0)} ? ${showExpr(one.yes)} : ${showExpr(one.no)}`, -1];
      case 'binary': { const at = LEVELS.findIndex((signs) => signs.includes(one.op)); return [`${showExpr(one.left, at)} ${one.op} ${showExpr(one.right, at + 1)}`, at]; }
    }
  })();
  return level < around ? `(${text})` : text;
}

export function readRules(source: string): { ok: true; program: PvProgram } | { ok: false; issue: PvIssue } {
  try {
    if (source.length > PV_LIMITS.source) refuse(T('程序太长，请限制在 {#0} 个字符以内。', PV_LIMITS.source), { start: PV_LIMITS.source, end: source.length });
    return { ok: true, program: new Reader(source, scan(source)).program() };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, issue: error.issue };
    throw error;
  }
}
