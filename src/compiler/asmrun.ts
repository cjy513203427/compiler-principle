import type { Linked } from './asmlink';
import { LK_LIMITS } from './asmlang';

// Lab 83, part 4: what the system does when a program starts, and a small x86-64 machine that reads the linked bytes.
// It never looks at the text of the program: wrong bytes give a wrong run, as on the real machine.

export interface Region { readonly name: 'code' | 'constants' | 'variables' | 'stack'; readonly start: number; readonly end: number; readonly write: boolean; readonly execute: boolean }
export type Signal = 'SIGSEGV' | 'SIGILL' | 'SIGFPE';
export type AsmEnd =
  | { readonly kind: 'exit'; readonly code: number }
  | { readonly kind: 'signal'; readonly signal: Signal; readonly why: 'read' | 'write' | 'execute' | 'privileged' | 'illegal' | 'divide'; readonly address: bigint }
  /** Things that a real machine and system can do and this small one cannot. */
  | { readonly kind: 'syscall'; readonly number: bigint } | { readonly kind: 'byte'; readonly byte: number; readonly address: number }
  | { readonly kind: 'steps' } | { readonly kind: 'output' };
export interface AsmStep {
  readonly address: number; readonly length: number; readonly next: number;
  readonly flow: 'next' | 'jump' | 'call' | 'return' | 'syscall';
  /** The registers after this instruction. */
  readonly registers: readonly bigint[];
  /** How many bytes have been written out so far. */
  readonly output: number;
  readonly stored?: { readonly address: number; readonly size: number; readonly value: bigint };
}
export interface StackRow { readonly address: number; readonly value: bigint; readonly what: 'argc' | 'argv' | 'env' | 'end'; readonly text?: string }
export interface AsmStart { readonly pointer: number; readonly rows: readonly StackRow[] }
export interface AsmRun { readonly regions: readonly Region[]; readonly start: AsmStart; readonly steps: readonly AsmStep[]; readonly output: Uint8Array; readonly end: AsmEnd }

export const PROGRAM = './a.out';
export const ENVIRONMENT = ['LANG=C'];
const PAGE = 4096;
const STACK_TOP = 0x7ffffffff000;
const STACK_SIZE = 8 << 20;
const mask = (size: number) => (1n << BigInt(8 * size)) - 1n;
const u64 = (value: bigint) => BigInt.asUintN(64, value);

class Trap { constructor(readonly end: AsmEnd) {} }
const signal = (name: Signal, why: (AsmEnd & { kind: 'signal' })['why'], address: bigint | number): never => { throw new Trap({ kind: 'signal', signal: name, why, address: BigInt(address) }); };

class Memory {
  private readonly pages = new Map<number, Uint8Array>();
  constructor(readonly regions: readonly Region[]) {}
  private page(address: number): Uint8Array {
    const number = Math.floor(address / PAGE);
    let page = this.pages.get(number);
    if (!page) this.pages.set(number, page = new Uint8Array(PAGE));
    return page;
  }
  private allowed(address: number, why: 'read' | 'write' | 'execute'): Uint8Array {
    const region = this.regions.find((one) => address >= one.start && address < one.end);
    if (!region || (why === 'write' && !region.write) || (why === 'execute' && !region.execute)) return signal('SIGSEGV', why, address);
    return this.page(address);
  }
  byte(address: number, why: 'read' | 'execute' = 'read'): number { return this.allowed(address, why)[address % PAGE]!; }
  /** The upper half of the 64-bit addresses belongs to the system. */
  read(at: bigint, size: number): bigint {
    if (at >= 1n << 47n) return signal('SIGSEGV', 'read', at);
    let value = 0n;
    for (let index = 0; index < size; index++) value |= BigInt(this.byte(Number(at) + index)) << BigInt(8 * index);
    return value;
  }
  write(at: bigint, size: number, value: bigint) {
    if (at >= 1n << 47n) return signal('SIGSEGV', 'write', at);
    const address = Number(at);
    // Nothing is written when a part of the place is out of bounds.
    this.allowed(address, 'write');
    this.allowed(address + size - 1, 'write');
    for (let index = 0; index < size; index++) this.page(address + index)[(address + index) % PAGE] = Number((value >> BigInt(8 * index)) & 0xffn);
  }
  fill(address: number, bytes: Uint8Array) { bytes.forEach((value, index) => { this.page(address + index)[(address + index) % PAGE] = value; }); }
  readable(address: number): boolean { return this.regions.some((one) => address >= one.start && address < one.end); }
}

type Place = { readonly register: number } | { readonly address: bigint };
interface Taken { readonly length: number; readonly flow: AsmStep['flow'] }

class Machine {
  readonly registers = new Array<bigint>(16).fill(0n);
  private carry = false;
  private zero = false;
  private sign = false;
  private overflow = false;
  readonly output: number[] = [];
  stored?: { address: number; size: number; value: bigint };
  constructor(readonly memory: Memory, public pc: number) {}

  private get(place: Place, size: number): bigint { return 'register' in place ? this.registers[place.register]! & mask(size) : this.memory.read(place.address, size); }
  private set(place: Place, size: number, value: bigint) {
    const cut = value & mask(size);
    if ('address' in place) { this.memory.write(place.address, size, cut); this.stored = { address: Number(place.address), size, value: cut }; return; }
    // Writing 32 bits clears the upper half of a register; writing 8 bits leaves the rest alone.
    this.registers[place.register] = size >= 4 ? cut : (this.registers[place.register]! & ~mask(size)) | cut;
  }
  private push(value: bigint) { const address = u64(this.registers[4]! - 8n); this.set({ address }, 8, value); this.registers[4] = address; }
  private pop(): bigint { const value = this.memory.read(this.registers[4]!, 8); this.registers[4] = u64(this.registers[4]! + 8n); return value; }

  private result(value: bigint, size: number) { this.zero = (value & mask(size)) === 0n; this.sign = !!((value >> BigInt(8 * size - 1)) & 1n); }
  /** add, or, and, sub, xor and cmp, numbered as in the bytes; cmp has no result. */
  private arithmetic(kind: number, a: bigint, b: bigint, size: number): bigint | undefined {
    const top = BigInt(8 * size - 1);
    let value: bigint;
    if (kind === 0) { value = (a + b) & mask(size); this.carry = a + b > mask(size); this.overflow = !!(((a ^ value) & (b ^ value)) >> top); }
    else if (kind === 5 || kind === 7) { value = (a - b) & mask(size); this.carry = a < b; this.overflow = !!(((a ^ b) & (a ^ value)) >> top); }
    else { value = kind === 1 ? a | b : kind === 4 ? a & b : a ^ b; this.carry = false; this.overflow = false; }
    this.result(value, size);
    return kind === 7 ? undefined : value;
  }
  private condition(code: number): boolean {
    const { carry, zero, sign, overflow } = this;
    const value = [overflow, carry, zero, carry || zero, sign, false, sign !== overflow, zero || sign !== overflow][code >> 1]!;
    return value !== !!(code & 1);
  }
  private multiply(register: number, a: bigint, b: bigint, size: number) {
    const exact = BigInt.asIntN(8 * size, a) * BigInt.asIntN(8 * size, b);
    this.carry = this.overflow = exact !== BigInt.asIntN(8 * size, exact);
    this.set({ register }, size, exact);
  }
  private shift(kind: number, place: Place, count: number, size: number) {
    const by = count & (size === 8 ? 63 : 31);
    const old = this.get(place, size);
    if (!by) return;
    const bits = 8 * size;
    const top = (value: bigint) => !!((value >> BigInt(bits - 1)) & 1n);
    let value: bigint;
    if (kind === 4) { const wide = old << BigInt(by); value = wide & mask(size); this.carry = !!((wide >> BigInt(bits)) & 1n); this.overflow = top(value) !== this.carry; }
    else if (kind === 5) { value = old >> BigInt(by); this.carry = !!((old >> BigInt(by - 1)) & 1n); this.overflow = top(old); }
    else { const signed = BigInt.asIntN(bits, old); value = (signed >> BigInt(by)) & mask(size); this.carry = !!((signed >> BigInt(by - 1)) & 1n); this.overflow = false; }
    this.result(value, size);
    this.set(place, size, value);
  }
  /** The product and the dividend take two registers, or one half as wide when only bytes are used. */
  private pair(size: number): bigint { return size === 1 ? this.registers[0]! & 0xffffn : ((this.registers[2]! & mask(size)) << BigInt(8 * size)) | (this.registers[0]! & mask(size)); }
  private setPair(size: number, low: bigint, high: bigint) {
    if (size === 1) { this.registers[0] = (this.registers[0]! & ~0xffffn) | (low & 0xffn) | ((high & 0xffn) << 8n); return; }
    this.set({ register: 0 }, size, low);
    this.set({ register: 2 }, size, high);
  }
  private divide(signed: boolean, by: bigint, size: number, at: number) {
    const bits = 8 * size;
    const whole = signed ? BigInt.asIntN(2 * bits, this.pair(size)) : this.pair(size);
    const divisor = signed ? BigInt.asIntN(bits, by) : by;
    if (!divisor) return signal('SIGFPE', 'divide', at);
    const quotient = whole / divisor;
    if (quotient !== (signed ? BigInt.asIntN(bits, quotient) : BigInt.asUintN(bits, quotient))) return signal('SIGFPE', 'divide', at);
    this.setPair(size, quotient, whole % divisor);
  }
  private system() {
    const [number, target, address, count] = [0, 7, 6, 2].map((register) => this.registers[register]!) as [bigint, bigint, bigint, bigint];
    if (number === 60n || number === 231n) throw new Trap({ kind: 'exit', code: Number(target & 0xffn) });
    if (number !== 1n) throw new Trap({ kind: 'syscall', number });
    let answer = 0n;
    const file = target & 0xffffffffn;
    if (file !== 1n && file !== 2n) answer = -9n;
    else if (count && (address >= 1n << 47n || !this.memory.readable(Number(address)))) answer = -14n;
    else for (; answer < count && this.memory.readable(Number(address + answer)); answer++) {
      if (this.output.length >= LK_LIMITS.output) throw new Trap({ kind: 'output' });
      this.output.push(this.memory.byte(Number(address + answer)));
    }
    this.registers[0] = u64(answer);
    // The instruction itself keeps the way back in %rcx and the flags in %r11.
    this.registers[1] = BigInt(this.pc);
    this.registers[11] = 0x202n | (this.carry ? 1n : 0n) | (this.zero ? 0x40n : 0n) | (this.sign ? 0x80n : 0n) | (this.overflow ? 0x800n : 0n);
  }

  step(): Taken {
    const start = this.pc;
    this.stored = undefined;
    const fetch = () => this.memory.byte(this.pc++, 'execute');
    const immediate = (size: number) => { let value = 0n; for (let at = 0; at < size; at++) value |= BigInt(fetch()) << BigInt(8 * at); return BigInt.asIntN(8 * size, value); };
    let rex = 0;
    let opcode = fetch();
    if ((opcode & 0xf0) === 0x40) { rex = opcode; opcode = fetch(); }
    const unknown = (): never => { throw new Trap({ kind: 'byte', byte: opcode, address: start }); };
    const full = rex & 8 ? 8 : 4;
    const size = opcode & 1 ? full : 1;
    const low = (opcode & 7) | (rex & 1 ? 8 : 0);
    // Without a prefix the byte registers 4 to 7 would be %ah to %bh, which this lab does not have.
    const known = <P extends Place>(place: P, bytes: number): P => ('register' in place && bytes === 1 && !rex && place.register >= 4 && place.register < 8 ? unknown() : place);
    /** ModRM, SIB and displacement. An address counted from %rip starts at the end of the instruction, `after` bytes on. */
    const operand = (after: number): { field: number; place: Place } => {
      const modrm = fetch();
      const mod = modrm >> 6;
      const field = ((modrm >> 3) & 7) | (rex & 4 ? 8 : 0);
      const base = (modrm & 7) | (rex & 1 ? 8 : 0);
      if (mod === 3) return { field, place: { register: base } };
      let address = 0n;
      let far = mod === 2;
      let relative = false;
      if ((modrm & 7) === 4) {
        const sib = fetch();
        const index = ((sib >> 3) & 7) | (rex & 2 ? 8 : 0);
        if (index !== 4) address += this.registers[index]! << BigInt(sib >> 6);
        if ((sib & 7) === 5 && !mod) far = true;
        else address += this.registers[(sib & 7) | (rex & 1 ? 8 : 0)]!;
      } else if ((modrm & 7) === 5 && !mod) { far = true; relative = true; }
      else address += this.registers[base]!;
      if (mod === 1) address += immediate(1);
      else if (far) address += immediate(4);
      if (relative) address += BigInt(this.pc + after);
      return { field, place: { address: u64(address) } };
    };
    const done = (flow: AsmStep['flow'] = 'next'): Taken => ({ length: this.pc - start, flow });
    const branch = (taken: boolean, distance: bigint): Taken => { const length = this.pc - start; if (taken) this.pc += Number(distance); return { length, flow: 'jump' }; };
    const go = (address: bigint, length: number, flow: 'jump' | 'call' | 'return'): Taken => { if (address >= 1n << 47n) return signal('SIGSEGV', 'execute', address); this.pc = Number(address); return { length, flow }; };

    if (opcode === 0x0f) {
      const second = fetch();
      if (second === 0x05) { this.system(); return done('syscall'); }
      if (second === 0x0b) return signal('SIGILL', 'illegal', start);
      if ((second & 0xf0) === 0x80) { const distance = immediate(4); return branch(this.condition(second & 15), distance); }
      if ((second & 0xf0) === 0x90) { this.set(known(operand(0).place, 1), 1, this.condition(second & 15) ? 1n : 0n); return done(); }
      if (second === 0xb6 || second === 0xbe) { const { field, place } = operand(0); const value = this.get(known(place, 1), 1); this.set({ register: field }, full, second === 0xb6 ? value : BigInt.asIntN(8, value)); return done(); }
      if (second === 0xaf) { const { field, place } = operand(0); this.multiply(field, this.registers[field]!, this.get(place, full), full); return done(); }
      return unknown();
    }
    // The basic operations come in the same six forms.
    if (opcode < 0x40 && (opcode & 7) < 6) {
      const kind = opcode >> 3;
      if (kind === 2 || kind === 3) return unknown();
      let to: Place = { register: 0 };
      let value: bigint;
      if (opcode & 4) value = immediate(size === 1 ? 1 : 4) & mask(size);
      else {
        const { field, place } = operand(0);
        const [own, other] = [known({ register: field }, size), known(place, size)];
        to = opcode & 2 ? own : other;
        value = this.get(opcode & 2 ? other : own, size);
      }
      const result = this.arithmetic(kind, this.get(to, size), value, size);
      if (result !== undefined) this.set(to, size, result);
      return done();
    }
    if ((opcode & 0xf8) === 0x50) { this.push(this.registers[low]!); return done(); }
    if ((opcode & 0xf8) === 0x58) { this.registers[low] = this.pop(); return done(); }
    if ((opcode & 0xf0) === 0x70) { const distance = immediate(1); return branch(this.condition(opcode & 15), distance); }
    if ((opcode & 0xf0) === 0xb0) { if (opcode < 0xb8) this.set(known({ register: low }, 1), 1, immediate(1)); else this.set({ register: low }, full, immediate(full)); return done(); }
    switch (opcode) {
      case 0x63: { const { field, place } = operand(0); this.set({ register: field }, full, BigInt.asIntN(32, this.get(place, 4))); return done(); }
      case 0x68: this.push(immediate(4)); return done();
      case 0x6a: this.push(immediate(1)); return done();
      case 0x69: case 0x6b: { const bytes = opcode === 0x6b ? 1 : 4; const { field, place } = operand(bytes); const by = immediate(bytes); this.multiply(field, this.get(place, full), by, full); return done(); }
      case 0x80: case 0x81: case 0x83: {
        const bytes = opcode === 0x81 ? 4 : 1;
        const { field, place } = operand(bytes);
        if ((field & 7) === 2 || (field & 7) === 3) return unknown();
        const value = immediate(bytes) & mask(size);
        const result = this.arithmetic(field & 7, this.get(known(place, size), size), value, size);
        if (result !== undefined) this.set(place, size, result);
        return done();
      }
      case 0x84: case 0x85: { const { field, place } = operand(0); this.arithmetic(4, this.get(known(place, size), size), this.get(known({ register: field }, size), size), size); return done(); }
      case 0x88: case 0x89: { const { field, place } = operand(0); this.set(known(place, size), size, this.get(known({ register: field }, size), size)); return done(); }
      case 0x8a: case 0x8b: { const { field, place } = operand(0); this.set(known({ register: field }, size), size, this.get(known(place, size), size)); return done(); }
      case 0x8d: { const { field, place } = operand(0); if (!('address' in place)) return unknown(); this.set({ register: field }, full, place.address); return done(); }
      // The place is worked out after %rsp has moved.
      case 0x8f: { const value = this.pop(); const { field, place } = operand(0); if (field & 7) return unknown(); this.set(place, 8, value); return done(); }
      case 0x90: return rex & 1 ? unknown() : done();
      case 0x98: if (full !== 8) return unknown(); this.registers[0] = u64(BigInt.asIntN(32, this.registers[0]!)); return done();
      case 0x99: this.set({ register: 2 }, full, (this.registers[0]! >> BigInt(8 * full - 1)) & 1n ? -1n : 0n); return done();
      case 0xa8: case 0xa9: { const value = immediate(size === 1 ? 1 : 4) & mask(size); this.arithmetic(4, this.registers[0]! & mask(size), value, size); return done(); }
      case 0xc0: case 0xc1: case 0xd0: case 0xd1: case 0xd2: case 0xd3: {
        const { field, place } = operand(opcode < 0xd0 ? 1 : 0);
        if (![4, 5, 7].includes(field & 7)) return unknown();
        const count = opcode < 0xd0 ? Number(immediate(1) & 0xffn) : opcode < 0xd2 ? 1 : Number(this.registers[1]! & 0xffn);
        this.shift(field & 7, known(place, size), count, size);
        return done();
      }
      case 0xc3: { const length = this.pc - start; return go(this.pop(), length, 'return'); }
      case 0xc6: case 0xc7: { const bytes = size === 1 ? 1 : 4; const { field, place } = operand(bytes); if (field & 7) return unknown(); this.set(known(place, size), size, immediate(bytes)); return done(); }
      case 0xc9: { this.registers[4] = this.registers[5]!; this.registers[5] = this.pop(); return done(); }
      case 0xe8: { const distance = immediate(4); const length = this.pc - start; this.push(BigInt(this.pc)); return go(u64(BigInt(this.pc) + distance), length, 'call'); }
      case 0xe9: return branch(true, immediate(4));
      case 0xeb: return branch(true, immediate(1));
      case 0xf4: return signal('SIGSEGV', 'privileged', start);
      case 0xf6: case 0xf7: {
        // Only the test in this group carries a constant, so its field has to be known first.
        const peek = (this.memory.byte(this.pc, 'execute') >> 3) & 7;
        const bytes = peek === 0 ? (size === 1 ? 1 : 4) : 0;
        const { place } = operand(bytes);
        const old = this.get(known(place, size), size);
        switch (peek) {
          case 0: this.arithmetic(4, old, immediate(bytes) & mask(size), size); break;
          case 2: this.set(place, size, ~old); break;
          case 3: this.set(place, size, this.arithmetic(5, 0n, old, size)!); break;
          case 4: { const all = (this.registers[0]! & mask(size)) * old; const high = all >> BigInt(8 * size); this.carry = this.overflow = high !== 0n; this.setPair(size, all, high); break; }
          case 5: { const all = BigInt.asIntN(8 * size, this.registers[0]!) * BigInt.asIntN(8 * size, old); this.carry = this.overflow = all !== BigInt.asIntN(8 * size, all); this.setPair(size, all, all >> BigInt(8 * size)); break; }
          case 6: case 7: this.divide(peek === 7, old, size, start); break;
          default: return unknown();
        }
        return done();
      }
      case 0xfe: case 0xff: {
        const { field, place } = operand(0);
        const kind = field & 7;
        if (kind < 2) { const { carry } = this; const value = this.arithmetic(kind ? 5 : 0, this.get(known(place, size), size), 1n, size)!; this.carry = carry; this.set(place, size, value); return done(); }
        if (opcode === 0xfe) return unknown();
        if (kind === 6) { this.push(this.get(place, 8)); return done(); }
        if ((kind !== 2 && kind !== 4) || !('register' in place)) return unknown();
        const length = this.pc - start;
        const target = this.registers[place.register]!;
        if (kind === 2) this.push(BigInt(this.pc));
        return go(target, length, kind === 2 ? 'call' : 'jump');
      }
      default: return unknown();
    }
  }
}

/** Lays the linked sections and the arguments out in memory and starts at the entry. */
export function runLinked(linked: Linked, args: readonly string[]): AsmRun {
  const down = (value: number) => Math.floor(value / PAGE) * PAGE;
  const up = (value: number) => Math.ceil(value / PAGE) * PAGE;
  const regions: Region[] = [];
  for (const section of linked.sections) {
    const [start, end] = [down(section.address), up(section.address + section.size)];
    const name = section.name === '.text' ? 'code' : section.name === '.rodata' ? 'constants' : 'variables';
    const same = regions.findIndex((one) => one.name === name);
    if (same >= 0) regions[same] = { ...regions[same]!, end };
    else regions.push({ name, start, end, write: name === 'variables', execute: name === 'code' });
  }
  regions.push({ name: 'stack', start: STACK_TOP - STACK_SIZE, end: STACK_TOP, write: true, execute: false });
  const memory = new Memory(regions);
  for (const section of linked.sections) memory.fill(section.address, section.bytes);

  // From the top down: the texts, then the two lists that end with 0, and the number of arguments right at %rsp.
  let top = STACK_TOP - 8;
  const texts = (all: readonly string[]) => [...all].reverse().map((text) => { const bytes = new TextEncoder().encode(`${text}\0`); top -= bytes.length; memory.fill(top, bytes); return { value: BigInt(top), text }; }).reverse();
  const env = texts(ENVIRONMENT);
  const argv = texts([PROGRAM, ...args]);
  const values: Omit<StackRow, 'address'>[] = [
    { what: 'argc', value: BigInt(argv.length) },
    ...argv.map((one) => ({ what: 'argv' as const, ...one })), { what: 'end', value: 0n },
    ...env.map((one) => ({ what: 'env' as const, ...one })), { what: 'end', value: 0n },
  ];
  const pointer = Math.floor((top - 8 * values.length) / 16) * 16;
  const rows = values.map((one, index) => ({ address: pointer + 8 * index, ...one }));
  for (const row of rows) memory.write(BigInt(row.address), 8, row.value);

  const machine = new Machine(memory, linked.entry);
  machine.registers[4] = BigInt(pointer);
  const steps: AsmStep[] = [];
  let end: AsmEnd = { kind: 'steps' };
  try {
    while (steps.length < LK_LIMITS.steps) {
      const address = machine.pc;
      const { length, flow } = machine.step();
      steps.push({ address, length, next: machine.pc, flow, registers: [...machine.registers], output: machine.output.length, stored: machine.stored });
    }
  } catch (error) {
    if (!(error instanceof Trap)) throw error;
    end = error.end;
  }
  return { regions, start: { pointer, rows }, steps, output: Uint8Array.from(machine.output), end };
}
