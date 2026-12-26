import { T } from '../i18n';
import { fail, type AsmExpr, type AsmFile, type AsmOperand, type AsmStatement, type Register, type RegSize, type SectionName, type Span } from './asmlang';

// Lab 83, part 2: the assembler. It turns each instruction into the bytes that GNU as chooses, remembers the places that
// need an address, makes the jumps inside a file as short as possible and leaves the rest to the linker.

export type RelocType = 'R_X86_64_64' | 'R_X86_64_32' | 'R_X86_64_32S' | 'R_X86_64_PC32' | 'R_X86_64_PLT32' | 'R_X86_64_PC64' | 'R_X86_64_8' | 'R_X86_64_PC8';
/** A place in the bytes of one instruction that waits for the value of a name. */
interface Fix { readonly at: number; readonly size: 1 | 4 | 8; readonly value: AsmExpr; readonly type: RelocType; readonly relative: boolean }
export interface AsmReloc { readonly offset: number; readonly type: RelocType; readonly symbol: string; readonly addend: bigint; readonly statement: AsmStatement }
export interface AsmSymbol {
  readonly name: string;
  /** Missing for a name that another file has to define; 'number' for `name = 5`. */
  readonly section?: SectionName | 'number';
  readonly value: bigint;
  readonly global: boolean;
  readonly at: Span;
}
/** What one statement has put into its section. */
export interface AsmPiece { readonly statement: AsmStatement; readonly section: SectionName; readonly offset: number; readonly bytes: Uint8Array; readonly relocs: readonly AsmReloc[]; readonly names: readonly AsmPatch[]; readonly jump?: { readonly long: boolean; readonly target: string; readonly local: boolean } }
/** A name whose value the assembler could fill in by itself. */
export interface AsmPatch { readonly name: string; readonly value: bigint; readonly offset: number; readonly size: number }
export interface AsmSection { readonly name: SectionName; readonly size: number; readonly align: number; readonly bytes: Uint8Array }
export interface AsmObject {
  readonly name: string; readonly archive?: string; readonly file: AsmFile;
  readonly sections: ReadonlyMap<SectionName, AsmSection>;
  readonly symbols: ReadonlyMap<string, AsmSymbol>;
  readonly relocs: ReadonlyMap<SectionName, readonly AsmReloc[]>;
  readonly pieces: readonly AsmPiece[];
  /** How often the sizes of the jumps had to be looked at. */
  readonly rounds: number;
}

/* ------------------------------------------------------------ instructions */

const CONDITIONS = new Map<string, number>([['o', 0], ['no', 1], ['b', 2], ['c', 2], ['nae', 2], ['ae', 3], ['nb', 3], ['nc', 3], ['e', 4], ['z', 4], ['ne', 5], ['nz', 5], ['be', 6], ['na', 6], ['a', 7], ['nbe', 7], ['s', 8], ['ns', 9], ['l', 12], ['nge', 12], ['ge', 13], ['nl', 13], ['le', 14], ['ng', 14], ['g', 15], ['nle', 15]]);
const ARITHMETIC = ['add', 'or', '', '', 'and', 'sub', 'xor', 'cmp'];
const SHIFTS = ['', '', '', '', 'shl', 'shr', '', 'sar'];
const GROUP = ['', '', 'not', 'neg', 'mul', 'imul', 'div', 'idiv'];
const PLAIN = new Map<string, number[]>([['ret', [0xc3]], ['retq', [0xc3]], ['leave', [0xc9]], ['leaveq', [0xc9]], ['syscall', [0x0f, 0x05]], ['nop', [0x90]], ['hlt', [0xf4]], ['ud2', [0x0f, 0x0b]], ['cqto', [0x48, 0x99]], ['cltd', [0x99]], ['cltq', [0x48, 0x98]]]);
const SUFFIX: Record<string, RegSize> = { b: 1, l: 4, q: 8 };

interface Encoded { readonly bytes: number[]; readonly fixes: Fix[]; readonly jump?: { readonly condition?: number; readonly target: AsmExpr; readonly long: boolean } }
type Constants = (name: string) => bigint | undefined;

const little = (value: bigint, size: number) => Array.from({ length: size }, (_, at) => Number((BigInt.asUintN(64, value) >> BigInt(8 * at)) & 0xffn));
const isNumber = (value: AsmExpr) => value.symbol === undefined;
const signed = (value: bigint, bits: number) => value >= -(1n << BigInt(bits - 1)) && value < 1n << BigInt(bits - 1);

class Encoder {
  readonly fixes: Fix[] = [];
  constructor(readonly statement: AsmStatement & { kind: 'instr' }, readonly constant: Constants, readonly long: boolean) {}

  /** A name that already stands for a number counts as that number. */
  known(value: AsmExpr): AsmExpr {
    if (value.symbol === undefined || value.minus !== undefined) return value;
    const found = this.constant(value.symbol);
    return found === undefined ? value : { add: value.add + found };
  }
  wrong(message: string): never { return fail(this.statement, message); }
  usage(): never { return this.wrong(T('{#0} 不能这样写，操作数的种类或个数不对。', this.statement.name)); }

  /** Prefix, opcode, ModRM, SIB and displacement. */
  modrm(size: RegSize, opcode: number[], field: number | Register, target: AsmOperand, wide = size === 8): number[] {
    const reg = typeof field === 'number' ? field : field.number;
    let rex = (wide ? 8 : 0) | (reg > 7 ? 4 : 0);
    let force = typeof field !== 'number' && field.size === 1 && field.number >= 4;
    const out: number[] = [];
    const low = (reg & 7) << 3;
    if (target.kind === 'reg') {
      if (target.reg.number > 7) rex |= 1;
      if (target.reg.size === 1 && target.reg.number >= 4) force = true;
      out.push(0xc0 | low | (target.reg.number & 7));
    } else if (target.kind === 'mem') {
      const { base, index, scale } = target;
      const value = this.known(target.value);
      // leal cuts the address to 32 bits, everything else widens the number with its sign.
      const absolute: RelocType = opcode[0] === 0x8d && size === 4 ? 'R_X86_64_32' : 'R_X86_64_32S';
      const displacement = (size4: boolean, type: RelocType, relative: boolean) => {
        if (!isNumber(value)) { this.fixes.push({ at: -out.length, size: 4, value, type, relative }); out.push(0, 0, 0, 0); return; }
        if (!signed(value.add, 32)) this.wrong(T('地址里的数 {#0} 放不进 32 位。', String(value.add)));
        out.push(...little(value.add, size4 ? 4 : 1));
      };
      if (base === 'rip') { out.push(low | 5); displacement(true, 'R_X86_64_PC32', true); }
      else if (!base && !index) { out.push(low | 4, 0x25); displacement(true, absolute, false); }
      else {
        const small = isNumber(value) && signed(value.add, 8);
        const mod = !base ? 0 : isNumber(value) && !value.add && (base.number & 7) !== 5 ? 0 : small ? 1 : 2;
        if (index || (base!.number & 7) === 4) {
          if (index && index.number > 7) rex |= 2;
          if (base && base.number > 7) rex |= 1;
          out.push((mod << 6) | low | 4, (Math.log2(scale) << 6) | ((index ? index.number & 7 : 4) << 3) | (base ? base.number & 7 : 5));
        } else { if (base!.number > 7) rex |= 1; out.push((mod << 6) | low | (base!.number & 7)); }
        if (!base || mod === 2) displacement(true, absolute, false);
        else if (mod === 1) displacement(false, 'R_X86_64_32S', false);
      }
    } else return this.usage();
    const head = [...(rex || force ? [0x40 | rex] : []), ...opcode];
    // Positions were counted from the ModRM byte.
    this.fixes.forEach((fix, index) => { if (fix.at < 0) this.fixes[index] = { ...fix, at: head.length - fix.at }; });
    return [...head, ...out];
  }

  immediate(bytes: number[], value: AsmExpr, size: 1 | 4 | 8, type: RelocType): number[] {
    if (isNumber(value)) return [...bytes, ...little(value.add, size)];
    this.fixes.push({ at: bytes.length, size, value, type, relative: false });
    return [...bytes, ...new Array<number>(size).fill(0)];
  }
  /** The number as the instruction will use it, or a complaint. */
  fits(value: AsmExpr, size: RegSize): AsmExpr {
    if (!isNumber(value)) return value;
    const bits = size === 8 ? 32 : size * 8;
    const ok = signed(value.add, bits) || (size !== 8 && value.add >= 0n && value.add < 1n << BigInt(bits)) || (size === 8 && value.add >= (1n << 64n) - (1n << 31n) && value.add < 1n << 64n);
    if (!ok) this.wrong(size === 8 ? T('{#0} 只能带 32 位的常数，更大的数先用 movabs 放进寄存器。', this.statement.name) : T('常数 {#0} 放不进 {#1} 位。', String(value.add), bits));
    return { add: BigInt.asIntN(bits, value.add) };
  }

  encode(): Encoded {
    const { name, operands } = this.statement;
    const done = (bytes: number[], jump?: Encoded['jump']): Encoded => ({ bytes, fixes: this.fixes, jump });
    const [first, second, third] = operands;
    const plain = PLAIN.get(name);
    if (plain) return operands.length ? this.usage() : done(plain);

    const branch = /^(jmp|call)q?$/.exec(name)?.[1];
    if (branch || (name[0] === 'j' && CONDITIONS.has(name.slice(1)))) {
      if (operands.length !== 1) return this.usage();
      if (first!.kind === 'star') { if (!branch) return this.usage(); const { number } = first!.reg; return done([...(number > 7 ? [0x41] : []), 0xff, (branch === 'call' ? 0xd0 : 0xe0) | (number & 7)]); }
      if (first!.kind !== 'mem' || first!.base || first!.index || isNumber(first!.value) || first!.value.minus !== undefined) return this.wrong(T('跳转和调用后面写标号，或者写 {#0}。', '*%rax'));
      const target = first!.value;
      if (branch === 'call') { this.fixes.push({ at: 1, size: 4, value: target, type: 'R_X86_64_PLT32', relative: true }); return done([0xe8, 0, 0, 0, 0]); }
      const condition = branch ? undefined : CONDITIONS.get(name.slice(1))!;
      const opcode = this.long ? (condition === undefined ? [0xe9] : [0x0f, 0x80 | condition]) : [condition === undefined ? 0xeb : 0x70 | condition];
      this.fixes.push({ at: opcode.length, size: this.long ? 4 : 1, value: target, type: this.long ? 'R_X86_64_PLT32' : 'R_X86_64_PC8', relative: true });
      return done([...opcode, ...new Array<number>(this.long ? 4 : 1).fill(0)], { condition, target, long: this.long });
    }
    if (name.startsWith('set') && CONDITIONS.has(name.slice(3))) {
      if (operands.length !== 1 || (first!.kind === 'reg' && first!.reg.size !== 1)) return this.usage();
      return done(this.modrm(1, [0x0f, 0x90 | CONDITIONS.get(name.slice(3))!], 0, first!));
    }
    const widen = /^mov([sz])(b|l)([lq])$/.exec(name);
    if (widen && !(widen[2] === 'l' && (widen[1] === 'z' || widen[3] === 'l'))) {
      const [, kind, from, to] = widen;
      const [size, wide] = [SUFFIX[from!]!, SUFFIX[to!]!];
      if (operands.length !== 2 || second!.kind !== 'reg' || second!.reg.size !== wide || (first!.kind === 'reg' ? first!.reg.size !== size : first!.kind !== 'mem')) return this.usage();
      return done(this.modrm(size, from === 'l' ? [0x63] : [0x0f, kind === 'z' ? 0xb6 : 0xbe], second!.reg, first!, wide === 8));
    }

    // The rest may carry its size as a suffix, otherwise the registers tell it.
    const known = new Set(['mov', 'movabs', 'lea', 'test', 'push', 'pop', 'inc', 'dec', 'imul', ...ARITHMETIC, ...SHIFTS, ...GROUP].filter(Boolean));
    let stem = name;
    let size: RegSize | undefined;
    if (!known.has(name) && SUFFIX[name.at(-1)!] && known.has(name.slice(0, -1))) { stem = name.slice(0, -1); size = SUFFIX[name.at(-1)!]; }
    if (stem === 'movabsq') stem = 'movabs';
    if (!known.has(stem)) return this.wrong(T('这里没有 {#0} 这条指令。', name));
    const shift = SHIFTS.indexOf(stem);
    for (const [index, one] of operands.entries()) {
      if (one.kind !== 'reg' || (shift > 0 && index === 0 && operands.length === 2)) continue;
      if (size !== undefined && size !== one.reg.size) return this.wrong(T('{#0} 的两个操作数大小不一样。', name));
      size = one.reg.size;
    }
    if (stem === 'push' || stem === 'pop') {
      if (operands.length !== 1 || (size !== undefined && size !== 8)) return this.usage();
      if (first!.kind === 'reg') return done([...(first!.reg.number > 7 ? [0x41] : []), (stem === 'push' ? 0x50 : 0x58) | (first!.reg.number & 7)]);
      if (first!.kind === 'mem') return done(stem === 'push' ? this.modrm(8, [0xff], 6, first!, false) : this.modrm(8, [0x8f], 0, first!, false));
      if (stem === 'pop' || first!.kind !== 'imm') return this.usage();
      const value = this.fits(this.known(first!.value), 8);
      return done(isNumber(value) && signed(value.add, 8) ? [0x6a, ...little(value.add, 1)] : this.immediate([0x68], value, 4, 'R_X86_64_32S'));
    }
    if (size === undefined) return this.wrong(T('看不出 {#0} 要处理几个字节，请写成 {#1}、{#2} 或 {#3}。', name, `${stem}b`, `${stem}l`, `${stem}q`));
    const byte = size === 1 ? 0 : 1;
    const type: RelocType = size === 8 ? 'R_X86_64_32S' : size === 4 ? 'R_X86_64_32' : 'R_X86_64_8';
    const full = size === 1 ? 1 : 4;
    const rexed = (reg: Register) => { const rex = (size === 8 ? 8 : 0) | (reg.number > 7 ? 1 : 0); return rex || (reg.size === 1 && reg.number >= 4) ? [0x40 | rex] : []; };

    if (stem === 'mov' || stem === 'movabs') {
      if (operands.length !== 2 || second!.kind === 'imm' || second!.kind === 'star' || first!.kind === 'star') return this.usage();
      if (first!.kind === 'imm') {
        const value = this.known(first!.value);
        const target = second!;
        if (target.kind === 'reg') {
          const { number } = target.reg;
          const wide = stem === 'movabs' || (size === 8 && isNumber(value) && !signed(value.add, 32) && !(value.add >= (1n << 64n) - (1n << 31n)));
          if (wide) { if (size !== 8) return this.usage(); return done(this.immediate([...rexed(target.reg), 0xb8 | (number & 7)], value, 8, 'R_X86_64_64')); }
          if (size !== 8) return done(this.immediate([...rexed(target.reg), (size === 1 ? 0xb0 : 0xb8) | (number & 7)], this.fits(value, size), full, type));
        }
        if (stem === 'movabs') return this.usage();
        const fitted = this.fits(value, size);
        return done(this.immediate(this.modrm(size, [0xc6 | byte], 0, target), fitted, full, type));
      }
      if (stem === 'movabs') return this.wrong(T('{#0} 在这里只用来把 64 位的常数放进寄存器。', 'movabs'));
      if (first!.kind === 'reg') return done(this.modrm(size, [0x88 | byte], first!.reg, second!));
      return second!.kind === 'reg' ? done(this.modrm(size, [0x8a | byte], second!.reg, first!)) : this.usage();
    }
    if (stem === 'lea') return operands.length === 2 && first!.kind === 'mem' && second!.kind === 'reg' && size !== 1 ? done(this.modrm(size, [0x8d], second!.reg, first!)) : this.usage();
    if (stem === 'test') {
      if (operands.length !== 2 || second!.kind === 'imm') return this.usage();
      if (first!.kind === 'imm') {
        const value = this.fits(this.known(first!.value), size);
        if (second!.kind === 'reg' && second!.reg.number === 0) return done(this.immediate([...rexed(second!.reg), 0xa8 | byte], value, full, type));
        return done(this.immediate(this.modrm(size, [0xf6 | byte], 0, second!), value, full, type));
      }
      const [reg, other] = first!.kind === 'reg' ? [first!.reg, second!] : second!.kind === 'reg' ? [second!.reg, first!] : this.usage();
      return done(this.modrm(size, [0x84 | byte], reg, other));
    }
    const arithmetic = ARITHMETIC.indexOf(stem);
    if (arithmetic >= 0) {
      if (operands.length !== 2 || second!.kind === 'imm') return this.usage();
      if (first!.kind === 'imm') {
        const value = this.fits(this.known(first!.value), size);
        const target = second!;
        if (size !== 1 && isNumber(value) && signed(value.add, 8)) return done(this.immediate(this.modrm(size, [0x83], arithmetic, target), value, 1, type));
        if (target.kind === 'reg' && target.reg.number === 0) return done(this.immediate([...rexed(target.reg), (arithmetic << 3) | 4 | byte], value, full, type));
        return done(this.immediate(this.modrm(size, [0x80 | byte], arithmetic, target), value, full, type));
      }
      if (first!.kind === 'reg') return done(this.modrm(size, [(arithmetic << 3) | byte], first!.reg, second!));
      return second!.kind === 'reg' ? done(this.modrm(size, [(arithmetic << 3) | 2 | byte], second!.reg, first!)) : this.usage();
    }
    if (shift > 0) {
      if (operands.length === 1) return done(this.modrm(size, [0xd0 | byte], shift, first!));
      if (operands.length !== 2) return this.usage();
      if (first!.kind === 'reg') return first!.reg.name === 'cl' ? done(this.modrm(size, [0xd2 | byte], shift, second!)) : this.wrong(T('移位的位数只能写成常数，或者放在 {#0} 里。', '%cl'));
      if (first!.kind !== 'imm') return this.usage();
      const value = this.known(first!.value);
      if (!isNumber(value) || value.add < 0n || value.add > 255n) return this.wrong(T('移位的位数要是 0 到 255 的常数。'));
      return done(value.add === 1n ? this.modrm(size, [0xd0 | byte], shift, second!) : this.immediate(this.modrm(size, [0xc0 | byte], shift, second!), value, 1, type));
    }
    if (stem === 'inc' || stem === 'dec') return operands.length === 1 ? done(this.modrm(size, [0xfe | byte], stem === 'inc' ? 0 : 1, first!)) : this.usage();
    if (stem === 'imul' && operands.length > 1) {
      if (size === 1) return this.usage();
      const target = operands.at(-1)!;
      if (target.kind !== 'reg') return this.usage();
      if (first!.kind !== 'imm') return operands.length === 2 ? done(this.modrm(size, [0x0f, 0xaf], target.reg, first!)) : this.usage();
      const value = this.fits(this.known(first!.value), size);
      const from = operands.length === 3 ? second! : target;
      if (isNumber(value) && signed(value.add, 8)) return done(this.immediate(this.modrm(size, [0x6b], target.reg, from), value, 1, type));
      return done(this.immediate(this.modrm(size, [0x69], target.reg, from), value, 4, type));
    }
    if (third || operands.length !== 1) return this.usage();
    return done(this.modrm(size, [0xf6 | byte], GROUP.indexOf(stem), first!));
  }
}

/* --------------------------------------------------------------- one file */

interface Spot { section: SectionName; offset: number }

export function assemble(file: AsmFile): AsmObject {
  const sizes = new Map<SectionName, number>();
  const align = new Map<SectionName, number>();
  const globals = new Set(file.statements.flatMap((one) => (one.kind === 'global' ? one.names : [])));
  const labels = new Map<string, Spot & { at: AsmStatement }>();
  const numbers = new Map<string, { value: bigint; at: AsmStatement }>();
  const long = new Set<AsmStatement>();
  /** The numbers that are already known when a statement is read; GNU as reads the text once and then uses the short forms. */
  const early = new Map<AsmStatement, Map<string, bigint>>();
  const owner = new Map<AsmStatement, SectionName>();

  // One pass over the text: sections, names that are written twice, and what may stand where.
  let section: SectionName = '.text';
  const defined = new Map<string, AsmStatement>();
  for (const one of file.statements) {
    if (one.kind === 'section') { section = one.name; continue; }
    owner.set(one, section);
    if (one.kind === 'label' || one.kind === 'set') {
      if (one.name === '.' || defined.has(one.name)) fail(one, T('名字 {#0} 在这个文件里定义了两次。', one.name));
      defined.set(one.name, one);
    }
    if (one.kind === 'instr' && section !== '.text') fail(one, T('指令要写在 .text 段里，现在是 {#0}。', section));
    if (one.kind === 'align' && section === '.text') fail(one, T('这里只能对齐数据。对齐代码要填进特殊的空指令，这一页没有做。'));
    if (section === '.bss' && (one.kind === 'data' || one.kind === 'text')) fail(one, T('.bss 只记大小，不存内容，里面只能写标号、.zero 和 .align。'));
  }

  const spotOf = (name: string, here?: Spot): Spot | undefined => (name === '.' ? here : labels.get(name));
  /** The value of an expression that does not depend on where the program ends up. */
  const value = (one: AsmExpr, here?: Spot): bigint | undefined => {
    if (one.symbol === undefined) return one.add;
    if (one.minus === undefined) { const found = numbers.get(one.symbol); return found && found.value + one.add; }
    const [a, b] = [spotOf(one.symbol, here), spotOf(one.minus, here)];
    return a && b && a.section === b.section ? BigInt(a.offset - b.offset) + one.add : undefined;
  };
  const encode = (one: AsmStatement & { kind: 'instr' }) => new Encoder(one, (name) => early.get(one)?.get(name), long.has(one)).encode();
  const sizeOf = (one: AsmStatement, offset: number): number => {
    switch (one.kind) {
      case 'instr': return encode(one).bytes.length;
      case 'data': return one.size * one.values.length;
      case 'text': return one.bytes.length;
      case 'zero': return one.count;
      case 'align': return (one.to - (offset % one.to)) % one.to;
      default: return 0;
    }
  };
  const layout = () => {
    sizes.clear(); labels.clear(); numbers.clear();
    const offsets = new Map<AsmStatement, number>();
    for (const one of file.statements) {
      const where = owner.get(one);
      if (!where) { if (one.kind === 'section') sizes.set(one.name, sizes.get(one.name) ?? 0); continue; }
      const offset = sizes.get(where) ?? 0;
      offsets.set(one, offset);
      if (one.kind === 'label') labels.set(one.name, { section: where, offset, at: one });
      if (one.kind === 'align') align.set(where, Math.max(align.get(where) ?? 1, one.to));
      sizes.set(where, offset + sizeOf(one, offset));
    }
    for (const one of file.statements) if (one.kind === 'set') {
      const found = value(one.value, { section: owner.get(one)!, offset: offsets.get(one)! });
      if (found === undefined) fail(one, T('等号右边只能是数，或者这个文件的同一个段里两个位置的距离。'));
      numbers.set(one.name, { value: found!, at: one });
    }
    return offsets;
  };

  // Which numbers are fixed at the moment they are written: nothing between the two places may still change its size.
  const known = new Map<string, bigint>();
  const running = new Map<SectionName, { offset: number; part: number }>();
  const places = new Map<string, { section: SectionName; offset: number; part: number }>();
  for (const one of file.statements) {
    const where = owner.get(one);
    if (!where) continue;
    const now = running.get(where) ?? { offset: 0, part: 0 };
    if (one.kind === 'label') places.set(one.name, { section: where, ...now });
    if (one.kind === 'set') {
      const { symbol, minus, add } = one.value;
      const [a, b] = [symbol, minus].map((name) => (name === '.' ? { section: where, ...now } : name === undefined ? undefined : places.get(name)));
      if (symbol === undefined) known.set(one.name, add);
      else if (minus === undefined) { const other = known.get(symbol); if (other !== undefined) known.set(one.name, other + add); }
      else if (a && b && a.section === b.section && a.part === b.part) known.set(one.name, BigInt(a.offset - b.offset) + add);
    }
    if (one.kind === 'instr') early.set(one, new Map(known));
    const changes = one.kind === 'align' || (one.kind === 'instr' && /^j/.test(one.name) && one.operands[0]?.kind !== 'star');
    running.set(where, changes ? { offset: 0, part: now.part + 1 } : { offset: now.offset + sizeOf(one, now.offset), part: now.part });
  }

  // Jumps start short and grow until every one of them reaches its target.
  let offsets = layout();
  let rounds = 0;
  for (let changed = true; changed;) {
    changed = false;
    rounds++;
    for (const one of file.statements) if (one.kind === 'instr' && !long.has(one)) {
      const code = encode(one);
      if (!code.jump || code.jump.long) continue;
      const target = labels.get(code.jump.target.symbol!);
      const distance = target && target.section === owner.get(one) ? target.offset + Number(code.jump.target.add) - offsets.get(one)! - code.bytes.length : undefined;
      if (distance === undefined || distance < -128 || distance > 127) { long.add(one); changed = true; }
    }
    if (changed) offsets = layout();
  }

  const pieces: AsmPiece[] = [];
  for (const one of file.statements) {
    const where = owner.get(one);
    if (!where || one.kind === 'set' || one.kind === 'global') continue;
    const offset = offsets.get(one)!;
    let bytes: number[] = [];
    let fixes: readonly Fix[] = [];
    let jump: AsmPiece['jump'];
    if (one.kind === 'instr') {
      const code = encode(one);
      ({ bytes, fixes } = code);
      if (code.jump) jump = { long: code.jump.long, target: code.jump.target.symbol!, local: labels.has(code.jump.target.symbol!) && !globals.has(code.jump.target.symbol!) };
    } else if (one.kind === 'data') {
      bytes = new Array<number>(one.size * one.values.length).fill(0);
      fixes = one.values.map((expr, index) => ({ at: index * one.size, size: one.size, value: expr, type: one.size === 1 ? 'R_X86_64_8' : one.size === 4 ? 'R_X86_64_32' : 'R_X86_64_64', relative: false }));
    } else if (one.kind === 'text') bytes = [...one.bytes];
    else bytes = new Array<number>(sizeOf(one, offset)).fill(0);

    const relocs: AsmReloc[] = [];
    const names: AsmPatch[] = [];
    for (const fix of fixes) {
      const place = offset + fix.at;
      const here = { section: where, offset: place };
      const write = (number: bigint) => bytes.splice(fix.at, fix.size, ...little(number, fix.size));
      const absolute = fix.relative ? undefined : value(fix.value, here);
      if (absolute !== undefined) {
        const bits = fix.size * 8;
        if (fix.size < 8 && !signed(absolute, bits) && !(absolute >= 0n && absolute < 1n << BigInt(bits) && fix.type !== 'R_X86_64_32S')) fail(one, T('常数 {#0} 放不进 {#1} 位。', String(absolute), bits));
        write(absolute);
        if (fix.value.symbol !== undefined) names.push({ name: fix.value.minus === undefined ? fix.value.symbol : `${fix.value.symbol} - ${fix.value.minus}`, value: absolute, offset: fix.at, size: fix.size });
        continue;
      }
      let { symbol, add } = fix.value as { symbol: string; add: bigint };
      let { type } = fix;
      let relative = fix.relative;
      if (fix.value.minus !== undefined) {
        const minus = spotOf(fix.value.minus, here);
        if (minus?.section !== where || relative || fix.size === 1) fail(one, T('两个位置的距离要在这个文件的同一个段里才算得出来。'));
        add += BigInt(place - minus!.offset);
        type = fix.size === 8 ? 'R_X86_64_PC64' : 'R_X86_64_PC32';
        relative = true;
      } else if (relative) add -= BigInt(bytes.length - fix.at);
      if (symbol === '.') { symbol = where; add += BigInt(place); }
      const target = labels.get(symbol);
      if (relative && target?.section === where && (!globals.has(symbol) || jump)) {
        const distance = BigInt(target.offset - place) + add;
        write(distance);
        names.push({ name: symbol, value: distance, offset: fix.at, size: fix.size });
        continue;
      }
      if (fix.size === 1) fail(one, T('地址放不进一个字节。'));
      if (type === 'R_X86_64_PLT32' && ((target && !globals.has(symbol)) || (!jump && fix.value.add))) type = 'R_X86_64_PC32';
      // A name that no other file can see is written as its section plus a distance.
      relocs.push(target && !globals.has(symbol) ? { offset: place, type, symbol: target.section, addend: add + BigInt(target.offset), statement: one } : { offset: place, type, symbol, addend: add, statement: one });
    }
    pieces.push({ statement: one, section: where, offset, bytes: Uint8Array.from(bytes), relocs, names, jump });
  }

  const symbols = new Map<string, AsmSymbol>();
  for (const [name, spot] of labels) symbols.set(name, { name, section: spot.section, value: BigInt(spot.offset), global: globals.has(name), at: spot.at });
  for (const [name, one] of numbers) symbols.set(name, { name, section: 'number', value: one.value, global: globals.has(name), at: one.at });
  for (const { relocs } of pieces) for (const one of relocs) if (!one.symbol.startsWith('.') && !symbols.has(one.symbol)) symbols.set(one.symbol, { name: one.symbol, value: 0n, global: true, at: one.statement });
  for (const one of file.statements) if (one.kind === 'global') for (const name of one.names) if (!symbols.has(name)) symbols.set(name, { name, value: 0n, global: true, at: one });
  const sections = new Map([...sizes].map(([name, size]) => {
    const bytes = new Uint8Array(name === '.bss' ? 0 : size);
    if (name !== '.bss') for (const piece of pieces) if (piece.section === name) bytes.set(piece.bytes, piece.offset);
    return [name, { name, size, align: align.get(name) ?? 1, bytes }] as const;
  }));
  const relocs = new Map([...sizes.keys()].map((name) => [name, pieces.flatMap((piece) => (piece.section === name ? piece.relocs : []))] as const));
  return { name: file.name, archive: file.archive, file, sections, symbols, relocs, pieces, rounds };
}
