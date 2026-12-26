import { T } from '../i18n';
import { CompileError } from './model';

// Lab 83, part 1: reads assembly in the AT&T syntax that GCC writes and that the book shows in lectures 1 and 31.
// Several files stand in one input, each behind a line `%% name.s`; `%% lib.a: name.s` is a member of an archive.

export const LK_LIMITS = { source: 2000, files: 8, statements: 160, operands: 3, zero: 65536, arguments: 6, steps: 5000, output: 4000, frames: 240 };

export interface Span { readonly start: number; readonly end: number }
export type RegSize = 1 | 4 | 8;
export interface Register { readonly number: number; readonly size: RegSize; readonly name: string }
/** `symbol - minus + add`; the symbol `.` stands for the place where it is written. */
export interface AsmExpr { readonly symbol?: string; readonly minus?: string; readonly add: bigint }
export type AsmOperand =
  | { readonly kind: 'reg'; readonly reg: Register }
  | { readonly kind: 'imm'; readonly value: AsmExpr }
  | { readonly kind: 'mem'; readonly value: AsmExpr; readonly base?: Register | 'rip'; readonly index?: Register; readonly scale: 1 | 2 | 4 | 8 }
  /** `call *%rax` */
  | { readonly kind: 'star'; readonly reg: Register };
export type SectionName = '.text' | '.rodata' | '.data' | '.bss';
export const SECTIONS: readonly SectionName[] = ['.text', '.rodata', '.data', '.bss'];
export type AsmWhat =
  | { readonly kind: 'label'; readonly name: string }
  | { readonly kind: 'instr'; readonly name: string; readonly operands: readonly AsmOperand[] }
  | { readonly kind: 'data'; readonly size: 1 | 4 | 8; readonly values: readonly AsmExpr[] }
  | { readonly kind: 'text'; readonly bytes: readonly number[] }
  | { readonly kind: 'zero'; readonly count: number }
  | { readonly kind: 'align'; readonly to: number }
  | { readonly kind: 'section'; readonly name: SectionName }
  | { readonly kind: 'global'; readonly names: readonly string[] }
  | { readonly kind: 'set'; readonly name: string; readonly value: AsmExpr };
export type AsmStatement = AsmWhat & Span;
export interface AsmFile extends Span { readonly name: string; readonly archive?: string; readonly head: Span; readonly statements: readonly AsmStatement[] }
export interface AsmInput { readonly source: string; readonly files: readonly AsmFile[]; readonly args: readonly string[] }

export const fail = (at: Span, message: string): never => { throw new CompileError({ stage: 'linking', message, start: at.start, end: Math.max(at.end, at.start + 1) }); };

const WIDE = ['rax', 'rcx', 'rdx', 'rbx', 'rsp', 'rbp', 'rsi', 'rdi', 'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15'];
const HALF = ['eax', 'ecx', 'edx', 'ebx', 'esp', 'ebp', 'esi', 'edi', 'r8d', 'r9d', 'r10d', 'r11d', 'r12d', 'r13d', 'r14d', 'r15d'];
const BYTE = ['al', 'cl', 'dl', 'bl', 'spl', 'bpl', 'sil', 'dil', 'r8b', 'r9b', 'r10b', 'r11b', 'r12b', 'r13b', 'r14b', 'r15b'];
const REGISTERS = new Map<string, Register>([[WIDE, 8], [HALF, 4], [BYTE, 1]].flatMap(([names, size]) => (names as string[]).map((name, number) => [name, { name, number, size: size as RegSize }] as const)));
export const registerName = (number: number, size: RegSize = 8) => (size === 8 ? WIDE : size === 4 ? HALF : BYTE)[number]!;

/** Directives that GCC writes and that change nothing here. */
const IGNORED = /^\.(type|size|file|ident|cfi_\w+)$/;
const NAME = /^[A-Za-z_.$][\w.$]*/;

class Line {
  at = 0;
  constructor(readonly text: string, readonly start: number) {}
  span(from = this.at, to = this.text.length): Span { return { start: this.start + from, end: this.start + to }; }
  skip() { while (this.text[this.at] === ' ' || this.text[this.at] === '\t') this.at++; }
  peek(what: string) { this.skip(); return this.text.startsWith(what, this.at); }
  take(what: string) { if (!this.peek(what)) return false; this.at += what.length; return true; }
  expect(what: string) { if (!this.take(what)) fail(this.span(), T('这里要写 {#0}。', what)); }
  match(pattern: RegExp) { this.skip(); const found = pattern.exec(this.text.slice(this.at)); if (found) this.at += found[0].length; return found?.[0]; }
  get done() { this.skip(); return this.at >= this.text.length; }
  end() { if (!this.done) fail(this.span(), T('这一行后面多出了“{#0}”。', this.text.slice(this.at))); }
}

function number(line: Line): bigint | undefined {
  const from = line.at;
  if (line.take("'")) {
    const char = line.text[line.at];
    if (char === undefined || char === '\\' || char > '~') return fail(line.span(from), T('单引号后面写一个普通的 ASCII 字符，例如 {#0}。', "$'A"));
    line.at++;
    line.take("'");
    return BigInt(char.charCodeAt(0));
  }
  const word = line.match(/^(0x[0-9a-fA-F]+|\d+)(?![\w.$])/);
  if (word === undefined) return undefined;
  if (/^0\d/.test(word)) fail(line.span(from), T('0 开头的数在汇编里是八进制，这里不支持，请写成十进制或 0x 开头的十六进制。'));
  const value = BigInt(word);
  if (value >= 1n << 64n) fail(line.span(from), T('这个数超过了 64 位。'));
  return value;
}

/** Terms joined by + and -; at most one symbol is added and at most one subtracted. */
function expression(line: Line): AsmExpr {
  let symbol: string | undefined;
  let minus: string | undefined;
  let add = 0n;
  const from = (line.skip(), line.at);
  let sign = line.take('-') ? -1n : 1n;
  for (;;) {
    const value = number(line);
    if (value !== undefined) add += sign * value;
    else {
      const name = line.match(/^\.(?![\w.$])/) ?? line.match(NAME);
      if (name === undefined) return fail(line.span(), T('这里要写数或名字。'));
      if (sign > 0n) { if (symbol !== undefined) fail(line.span(from), T('一个式子里最多加一个名字。')); symbol = name; }
      else { if (minus !== undefined) fail(line.span(from), T('一个式子里最多减一个名字。')); minus = name; }
    }
    if (line.take('+')) sign = 1n;
    else if (line.take('-')) sign = -1n;
    else break;
  }
  if (minus !== undefined && symbol === undefined) fail(line.span(from, line.at), T('只能算两个名字的距离，例如 {#0}。', '. - msg'));
  return { symbol, minus, add };
}

function register(line: Line): Register {
  const from = line.at;
  const name = line.match(/^\w+/) ?? '';
  return REGISTERS.get(name) ?? fail(line.span(Math.max(0, from - 1), line.at), T('不认识寄存器 %{#0}。这里有 64 位、32 位和 8 位的通用寄存器。', name));
}

function operand(line: Line): AsmOperand {
  const from = (line.skip(), line.at);
  if (line.take('*')) { line.expect('%'); const reg = register(line); if (reg.size !== 8) fail(line.span(from, line.at), T('跳到寄存器里的地址，要用 64 位的寄存器。')); return { kind: 'star', reg }; }
  if (line.take('$')) return { kind: 'imm', value: expression(line) };
  if (line.take('%')) return { kind: 'reg', reg: register(line) };
  const value = line.peek('(') ? { add: 0n } : expression(line);
  let base: Register | 'rip' | undefined;
  let index: Register | undefined;
  let scale: 1 | 2 | 4 | 8 = 1;
  if (line.take('(')) {
    if (line.take('%')) base = line.match(/^rip(?!\w)/) ? 'rip' : register(line);
    if (line.take(',')) {
      line.expect('%');
      index = register(line);
      if (line.take(',')) { const size = Number(number(line) ?? 0n); if (![1, 2, 4, 8].includes(size)) fail(line.span(from, line.at), T('倍数只能是 1、2、4 或 8。')); scale = size as 1; }
    }
    line.expect(')');
    if (!base && !index) fail(line.span(from, line.at), T('括号里要写寄存器。'));
    for (const reg of [base, index]) if (reg && reg !== 'rip' && reg.size !== 8) fail(line.span(from, line.at), T('地址要用 64 位的寄存器来算。'));
    if (index?.number === 4) fail(line.span(from, line.at), T('%rsp 不能当下标，指令里没有这种写法的编码。'));
    if (base === 'rip' && index) fail(line.span(from, line.at), T('%rip 不能和别的寄存器一起算地址。'));
  }
  return { kind: 'mem', value, base, index, scale };
}

function text(line: Line, zero: boolean): number[] {
  const bytes: number[] = [];
  do {
    const from = (line.skip(), line.at);
    line.expect('"');
    for (;;) {
      const char = line.text[line.at];
      if (char === undefined) return fail(line.span(from), T('字符串没有结束，要在同一行里写第二个双引号。'));
      line.at++;
      if (char === '"') break;
      if (char !== '\\') { const code = line.text.codePointAt(line.at - 1)!; if (code > 0xffff) line.at++; bytes.push(...new TextEncoder().encode(String.fromCodePoint(code))); continue; }
      const octal = /^[0-7]{1,3}/.exec(line.text.slice(line.at))?.[0];
      if (octal) { bytes.push(parseInt(octal, 8) & 255); line.at += octal.length; continue; }
      const escaped = 'nrtbf\\"'.indexOf(line.text[line.at] ?? '-');
      if (escaped < 0) fail(line.span(line.at - 1, line.at + 1), T('字符串里的反斜杠后面只能写 n、r、t、b、f、反斜杠、双引号或八进制数。'));
      bytes.push([10, 13, 9, 8, 12, 92, 34][escaped]!);
      line.at++;
    }
    if (zero) bytes.push(0);
  } while (line.take(','));
  return bytes;
}

function names(line: Line): string[] {
  const list: string[] = [];
  do list.push(line.match(NAME) ?? fail(line.span(), T('这里要写名字。'))); while (line.take(','));
  return list;
}

function directive(line: Line, name: string, from: number): AsmWhat | undefined {
  const count = (most: number) => { const value = number(line) ?? fail(line.span(), T('这里要写一个数。')); if (value > BigInt(most)) fail(line.span(from), T('这个数太大，最多 {#0}。', most)); return Number(value); };
  switch (name) {
    case '.text': case '.data': case '.bss': return { kind: 'section', name };
    case '.section': {
      const section = line.match(NAME) ?? '';
      if (section === '.note.GNU-stack') { line.at = line.text.length; return undefined; }
      if (!SECTIONS.includes(section as SectionName)) fail(line.span(from), T('这里只有 .text、.rodata、.data 和 .bss 四个段。'));
      line.at = line.text.length;
      return { kind: 'section', name: section as SectionName };
    }
    case '.globl': case '.global': return { kind: 'global', names: names(line) };
    case '.byte': case '.long': case '.int': case '.quad': {
      const values: AsmExpr[] = [];
      do values.push(expression(line)); while (line.take(','));
      return { kind: 'data', size: name === '.byte' ? 1 : name === '.quad' ? 8 : 4, values };
    }
    case '.ascii': return { kind: 'text', bytes: text(line, false) };
    case '.asciz': case '.string': return { kind: 'text', bytes: text(line, true) };
    case '.zero': case '.skip': case '.space': return { kind: 'zero', count: count(LK_LIMITS.zero) };
    case '.align': case '.balign': { const to = count(4096); if (!to || to & (to - 1)) fail(line.span(from), T('对齐要写 2 的幂，例如 8。')); return { kind: 'align', to }; }
    case '.set': case '.equ': { const target = line.match(NAME) ?? fail(line.span(), T('这里要写名字。')); line.expect(','); return { kind: 'set', name: target, value: expression(line) }; }
  }
  if (IGNORED.test(name)) { line.at = line.text.length; return undefined; }
  return fail(line.span(from, from + name.length), T('这里没有 {#0} 这条伪指令。', name));
}

/** The comment starts with # outside of a string. */
function bare(text: string): string {
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '\\' && quoted) at++;
    else if (text[at] === '"') quoted = !quoted;
    else if (text[at] === '#' && !quoted) return text.slice(0, at).trimEnd();
  }
  return text.trimEnd();
}

export function parseAssembly(source: string): AsmInput {
  if (source.length > LK_LIMITS.source) fail({ start: LK_LIMITS.source, end: source.length }, T('输入太长，最多 {#0} 个字符。', LK_LIMITS.source));
  const files: { name: string; archive?: string; start: number; end: number; head: Span; statements: AsmStatement[] }[] = [];
  let args: string[] | undefined;
  let offset = 0;
  let count = 0;
  for (const raw of source.split('\n')) {
    const start = offset;
    offset += raw.length + 1;
    const here = { start, end: start + raw.length };
    if (raw.startsWith('%%')) {
      if (args) fail(here, T('写参数的那一行要放在最后。'));
      const run = /^%%\s*run(?:\s+(.*))?$/.exec(raw);
      if (run) {
        args = (run[1] ?? '').split(/\s+/).filter(Boolean);
        if (args.length > LK_LIMITS.arguments) fail(here, T('参数太多，最多 {#0} 个。', LK_LIMITS.arguments));
        continue;
      }
      const head = /^%%\s*(?:([\w.-]+\.a):\s*)?([\w-]+)\.s\s*(?:#.*)?$/.exec(raw) ?? fail(here, T('文件的开头写成 {#0}、{#1} 或者 {#2}。', '%% main.s', '%% libc.a: exit.s', '%% run'));
      const [, archive, stem] = head;
      if (files.some((file) => file.name === stem)) fail(here, T('文件 {#0} 写了两次。', `${stem}.s`));
      if (archive && files.some((file) => file.archive === archive) && files.at(-1)!.archive !== archive) fail(here, T('同一个库 {#0} 的文件要写在一起。', archive));
      if (files.length === LK_LIMITS.files) fail(here, T('文件太多，最多 {#0} 个。', LK_LIMITS.files));
      files.push({ name: stem!, archive, start: offset, end: offset, head: here, statements: [] });
      continue;
    }
    if (args && raw.trim()) fail(here, T('写参数的那一行要放在最后。'));
    const line = new Line(bare(raw), start);
    if (line.done) { if (files.length) files.at(-1)!.end = here.end; continue; }
    if (!files.length) files.push({ name: 'main', start, end: start, head: here, statements: [] });
    const file = files.at(-1)!;
    file.end = here.end;
    while (!line.done) {
      const from = line.at;
      const word = line.match(NAME) ?? fail(line.span(), T('这里要写指令、伪指令或标号。'));
      let what: AsmWhat | undefined;
      if (line.take(':')) what = { kind: 'label', name: word };
      else if (line.take('=')) what = { kind: 'set', name: word, value: expression(line) };
      else if (word.startsWith('.')) what = directive(line, word, from);
      else {
        const operands: AsmOperand[] = [];
        if (!line.done && !line.peek(';')) do operands.push(operand(line)); while (line.take(','));
        what = { kind: 'instr', name: word, operands };
      }
      if (what) {
        if (++count > LK_LIMITS.statements) fail(here, T('程序太长，最多 {#0} 条指令和伪指令。', LK_LIMITS.statements));
        file.statements.push({ ...what, start: start + from, end: start + line.at });
        if (what.kind === 'label') continue;
      }
      if (!line.take(';')) line.end();
    }
  }
  if (!files.some((file) => file.statements.length)) fail({ start: 0, end: 1 }, T('至少要写一个文件。'));
  return { source, files, args: args ?? [] };
}
