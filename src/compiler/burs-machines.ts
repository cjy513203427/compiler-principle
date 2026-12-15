import { T } from '../i18n';
import type { TreeNode, TreeOp } from './treelang';

// The two machines of lab 48, written as tree grammars. Every rule turns one operator whose operands are
// already reduced (or nothing but another nonterminal) into a nonterminal. Rules with instruction names
// emit those instructions; the others only describe how an operand may be written inside an instruction.
// The meaning of an instruction is defined separately by `step`, which never looks at the tree, so running
// the selected code really tests the rules. Costs are teaching numbers: 1 per instruction, 2 more for a
// multiplication, and `memory` more for every access.

export type MachineId = 'x86' | 'arm';
export const MACHINES: MachineId[] = ['x86', 'arm'];
export const machineName: Record<MachineId, string> = { x86: 'x86', arm: 'ARM' };

/** Base cost of each instruction, before `cost` settings. */
export const baseCosts: Record<MachineId, Record<string, number>> = {
  x86: { mov: 1, add: 1, sub: 1, neg: 1, shl: 1, lea: 1, imul: 3 },
  arm: { mov: 1, movt: 1, mvn: 1, add: 1, sub: 1, rsb: 1, mul: 3, mla: 3, mls: 3, ldr: 1, str: 1 },
};
export const MEMORY_COST = 3;
export const INSTRUCTIONS = [...new Set(MACHINES.flatMap((machine) => Object.keys(baseCosts[machine])))];
/** Without one of these some tree could not be covered any more. */
export const REQUIRED = ['mov', 'movt', 'add', 'sub', 'imul', 'mul', 'ldr', 'str'];

/* ------------------------------------------------------------ instructions */

export interface Reg {
  kind: 'reg';
  name: string;
}
export interface Memory {
  kind: 'mem';
  base?: string;
  index?: string;
  scale: number;
  symbol?: string;
  offset: number;
}
export type Operand =
  | Reg
  | { kind: 'imm'; value: number }
  /** The address of an array plus a constant. */
  | { kind: 'symbol'; symbol: string; offset: number }
  | Memory
  | { kind: 'shifted'; name: string; by: number }
  /** Two factors, only inside mla and mls. */
  | { kind: 'factors'; left: string; right: string }
  /** The lower or upper 16 bits of a constant or an address. */
  | { kind: 'half'; upper: boolean; value?: number; symbol?: string };
export interface Instruction {
  op: string;
  args: Operand[];
}

const plus = (parts: string[], offset: number) =>
  offset && parts.length ? `${parts.join(' + ')} ${offset < 0 ? '-' : '+'} ${Math.abs(offset)}` : parts.join(' + ') || String(offset);
function operandText(machine: MachineId, operand: Operand): string {
  const number = machine === 'arm' ? '#' : '';
  switch (operand.kind) {
    case 'reg':
      return operand.name;
    case 'imm':
      return `${number}${operand.value}`;
    case 'symbol':
      return `offset ${plus([operand.symbol], operand.offset)}`;
    case 'mem': {
      if (machine === 'arm') {
        const shift = Math.log2(operand.scale);
        const second = operand.index ? `, ${operand.index}${shift ? `, lsl #${shift}` : ''}` : operand.offset ? `, #${operand.offset}` : '';
        return `[${operand.base}${second}]`;
      }
      const index = operand.index && (operand.scale === 1 ? operand.index : `${operand.index}*${operand.scale}`);
      return `[${plus([operand.symbol, operand.base, index].filter((part): part is string => !!part), operand.offset)}]`;
    }
    case 'shifted':
      return `${operand.name}, lsl #${operand.by}`;
    case 'factors':
      return `${operand.left}, ${operand.right}`;
    case 'half':
      return operand.symbol ? `#${operand.upper ? 'upper16' : 'lower16'}(${operand.symbol})` : `#${half(operand.value!, operand.upper)}`;
  }
}
const half = (value: number, upper: boolean) => (upper ? value >>> 16 : value & 0xffff);
export const instructionText = (machine: MachineId, instruction: Instruction) =>
  `${instruction.op} ${instruction.args.map((operand) => operandText(machine, operand)).join(', ')}`;

const registersOf = (operand: Operand): string[] => {
  switch (operand.kind) {
    case 'reg':
    case 'shifted':
      return [operand.name];
    case 'mem':
      return [operand.base, operand.index].filter((name): name is string => !!name);
    case 'factors':
      return [operand.left, operand.right];
    default:
      return [];
  }
};
/** Instructions whose first operand is also an input. */
const reused = (instruction: Instruction) =>
  ['neg', 'shl', 'movt'].includes(instruction.op) || (['add', 'sub', 'imul'].includes(instruction.op) && instruction.args.length === 2);
export const writtenBy = (instruction: Instruction): string | undefined => {
  const [first] = instruction.args;
  return instruction.op !== 'str' && instruction.op !== 'print' && first.kind === 'reg' ? first.name : undefined;
};
export const readBy = (instruction: Instruction): string[] => {
  const all = instruction.args.map(registersOf);
  return (writtenBy(instruction) && !reused(instruction) ? all.slice(1) : all).flat();
};
export function renamed(instruction: Instruction, from: string, to: string): Instruction {
  const name = (old: string) => (old === from ? to : old);
  const maybe = (old?: string) => (old === undefined ? undefined : name(old));
  return {
    ...instruction,
    args: instruction.args.map((operand): Operand => {
      switch (operand.kind) {
        case 'reg':
        case 'shifted':
          return { ...operand, name: name(operand.name) };
        case 'mem':
          return { ...operand, base: maybe(operand.base), index: maybe(operand.index) };
        case 'factors':
          return { ...operand, left: name(operand.left), right: name(operand.right) };
        default:
          return operand;
      }
    }),
  };
}

/* --------------------------------------------------------------- execution */

export interface Cpu {
  registers: Map<string, number>;
  memory: Map<number, number>;
  symbols: Record<string, number>;
  output: number[];
  reads: number;
  writes: number;
}
/** An access outside every array: only a wrong version can do this. */
export class Fault extends Error {
  constructor(public address: number) {
    super('fault');
  }
}

/** What one instruction does. */
export function step(machine: MachineId, cpu: Cpu, { op, args }: Instruction): void {
  const register = (name: string) => cpu.registers.get(name) ?? 0;
  const addressOf = (operand: Memory) =>
    ((operand.symbol ? cpu.symbols[operand.symbol] : 0) + (operand.base ? register(operand.base) : 0) + (operand.index ? Math.imul(register(operand.index), operand.scale) : 0) + operand.offset) | 0;
  const read = (operand: Operand): number => {
    switch (operand.kind) {
      case 'reg':
        return register(operand.name);
      case 'imm':
        return operand.value | 0;
      case 'symbol':
        return (cpu.symbols[operand.symbol] + operand.offset) | 0;
      case 'shifted':
        return register(operand.name) << operand.by;
      case 'half':
        return half(operand.symbol ? cpu.symbols[operand.symbol] : operand.value!, operand.upper);
      case 'factors':
        return Math.imul(register(operand.left), register(operand.right));
      case 'mem': {
        const address = addressOf(operand);
        if (!cpu.memory.has(address)) throw new Fault(address);
        cpu.reads++;
        return cpu.memory.get(address)!;
      }
    }
  };
  const write = (operand: Operand, value: number) => {
    if (operand.kind === 'reg') {
      cpu.registers.set(operand.name, value | 0);
      return;
    }
    if (operand.kind !== 'mem') throw new Error(`cannot write to ${operand.kind}`);
    const address = addressOf(operand);
    if (!cpu.memory.has(address)) throw new Fault(address);
    cpu.writes++;
    cpu.memory.set(address, value | 0);
  };
  const [first, ...rest] = args;
  if (op === 'print') {
    cpu.output.push(read(first));
    return;
  }
  if (machine === 'x86') {
    const source = rest[0];
    switch (op) {
      case 'mov': return write(first, read(source));
      case 'add': return write(first, read(first) + read(source));
      case 'sub': return write(first, read(first) - read(source));
      case 'imul': return write(first, rest.length === 2 ? Math.imul(read(source), read(rest[1])) : Math.imul(read(first), read(source)));
      case 'shl': return write(first, read(first) << read(source));
      case 'neg': return write(first, -read(first));
      // lea works out the address and stores it, without going to memory.
      case 'lea': return write(first, addressOf(source as Memory));
    }
  } else {
    switch (op) {
      case 'mov': return write(first, read(rest[0]));
      case 'movt': return write(first, (read(first) & 0xffff) | (read(rest[0]) << 16));
      case 'mvn': return write(first, ~read(rest[0]));
      case 'add': return write(first, read(rest[0]) + read(rest[1]));
      case 'sub': return write(first, read(rest[0]) - read(rest[1]));
      case 'rsb': return write(first, read(rest[1]) - read(rest[0]));
      case 'mul': return write(first, Math.imul(read(rest[0]), read(rest[1])));
      case 'mla': return write(first, read(rest[0]) + read(rest[1]));
      case 'mls': return write(first, read(rest[1]) - read(rest[0]));
      case 'ldr': return write(first, read(rest[0]));
      case 'str': return write(rest[0], read(first));
    }
  }
  throw new Error(`unknown instruction ${op}`);
}

/* ------------------------------------------------------------------- rules */

export interface Emitter {
  temp(): Reg;
  emit(op: string, ...args: Operand[]): void;
  /** The register that holds a variable now. */
  variable(name: string): Reg;
}
export interface Rule {
  id: number;
  lhs: string;
  /** The right side as shown on the page. */
  shape: string;
  /** Operator of the tree node this rule covers; a chain rule covers none. */
  op?: TreeOp;
  args: string[];
  fits?: (value: number) => boolean;
  /** Names of the emitted instructions; none for a rule that only describes an operand. */
  ops: string[];
  /** Memory accesses of those instructions. */
  accesses: number;
  /** How the emitted instruction is written. */
  asm?: string;
  build: (operands: Operand[], node: TreeNode, emitter: Emitter) => Operand | undefined;
}
type Draft = Omit<Rule, 'id'>;
type Build = Rule['build'];

const imm = (value: number): Operand => ({ kind: 'imm', value });
const name = (operand: Operand) => (operand as Reg).name;
const value = (operand: Operand) => (operand as { value: number }).value;
const shiftOf = (constant: number) => Math.log2(constant);
const isPower = (constant: number) => constant > 1 && constant <= 2 ** 30 && Number.isInteger(Math.log2(constant));
const between = (low: number, high: number) => (constant: number) => constant >= low && constant <= high;
const pass: Build = ([operand]) => operand;
const literal: Build = (_, node) => imm(node.value!);

const chain = (lhs: string, from: string, build: Build = pass): Draft => ({ lhs, shape: from, args: [from], ops: [], accesses: 0, build });
const leaf = (lhs: string, shape: string, fits?: (constant: number) => boolean): Draft => ({ lhs, shape, op: 'CONST', args: [], fits, ops: [], accesses: 0, build: literal });
const cover = (lhs: string, shape: string, op: TreeOp, args: string[], build: Build): Draft => ({ lhs, shape, op, args, ops: [], accesses: 0, build });
const emits = (draft: Draft, ops: string[], asm: string, accesses = 0): Draft => ({ ...draft, ops, asm, accesses });
/** A new register receives the result. */
const into = (op: string, order: (operands: Operand[]) => Operand[] = (operands) => operands): Build => (operands, _, emitter) => {
  const target = emitter.temp();
  emitter.emit(op, target, ...order(operands));
  return target;
};
/** The first operand is a register this instruction may overwrite. */
const over = (op: string, order: (operands: Operand[]) => Operand[] = (operands) => operands): Build => (operands, _, emitter) => {
  const [target, ...rest] = order(operands);
  emitter.emit(op, target, ...rest);
  return target;
};

const VAR = cover('reg', T('一个变量'), 'VAR', [], (_, node, emitter) => emitter.variable(node.name!));
const ends: Draft[] = [
  cover('stmt', T('变量 = tmp'), 'SET', ['tmp'], pass),
  cover('stmt', 'print reg', 'PRINT', ['reg'], ([operand], _, emitter) => {
    emitter.emit('print', operand);
    return undefined;
  }),
];
const at = (base: Operand): Memory => ({ kind: 'mem', base: name(base), scale: 1, offset: 0 });

const x86: Draft[] = [
  VAR,
  chain('reg', 'tmp'),
  leaf('imm', T('常数')),
  leaf('pow', T('2、4、8……'), isPower),
  leaf('s248', T('2、4 或 8'), (constant) => constant === 2 || constant === 4 || constant === 8),
  leaf('s359', T('3、5 或 9'), (constant) => constant === 3 || constant === 5 || constant === 9),
  leaf('zero', '0', (constant) => constant === 0),
  cover('sym', T('数组的地址'), 'ADDR', [], (_, node) => ({ kind: 'symbol', symbol: node.name!, offset: 0 })),
  // What may stand inside the brackets of an address.
  chain('disp', 'sym'),
  chain('disp', 'imm'),
  cover('disp', 'sym + imm', 'ADD', ['sym', 'imm'], ([array, offset]) => ({ ...(array as Extract<Operand, { kind: 'symbol' }>), offset: value(offset) })),
  cover('idx', 'reg × s248', 'MUL', ['reg', 's248'], ([register, scale]) => ({ kind: 'mem', index: name(register), scale: value(scale), offset: 0 })),
  chain('part', 'reg', ([register]) => at(register)),
  chain('part', 'idx'),
  cover('part', 'reg + reg', 'ADD', ['reg', 'reg'], ([base, index]) => ({ ...at(base), index: name(index) })),
  cover('part', 'reg + idx', 'ADD', ['reg', 'idx'], ([base, index]) => ({ ...(index as Memory), base: name(base) })),
  cover('part', 'reg × s359', 'MUL', ['reg', 's359'], ([register, factor]) => ({ ...at(register), index: name(register), scale: value(factor) - 1 })),
  chain('mem', 'part'),
  chain('mem', 'disp', ([disp]) => withOffset({ kind: 'mem', scale: 1, offset: 0 }, disp)),
  cover('mem', 'part + disp', 'ADD', ['part', 'disp'], ([part, disp]) => withOffset(part as Memory, disp)),
  // The second operand of an instruction.
  chain('src', 'reg'),
  chain('src', 'imm'),
  { ...cover('src', T('读 [mem]'), 'LOAD', ['mem'], pass), accesses: 1 },
  chain('val', 'reg'),
  chain('val', 'imm'),
  // Whole instructions.
  emits(chain('tmp', 'src', into('mov')), ['mov'], 'mov tmp, src'),
  emits(cover('tmp', '0 − tmp', 'SUB', ['zero', 'tmp'], over('neg', ([, operand]) => [operand])), ['neg'], 'neg tmp'),
  emits(cover('tmp', 'tmp × pow', 'MUL', ['tmp', 'pow'], over('shl', ([target, factor]) => [target, imm(shiftOf(value(factor)))])), ['shl'], 'shl tmp, k'),
  emits(cover('tmp', 'tmp + src', 'ADD', ['tmp', 'src'], over('add')), ['add'], 'add tmp, src'),
  emits(cover('tmp', 'tmp − src', 'SUB', ['tmp', 'src'], over('sub')), ['sub'], 'sub tmp, src'),
  emits(cover('tmp', 'src × imm', 'MUL', ['src', 'imm'], into('imul')), ['imul'], 'imul tmp, src, imm'),
  emits(cover('tmp', 'tmp × src', 'MUL', ['tmp', 'src'], over('imul')), ['imul'], 'imul tmp, src'),
  emits(chain('tmp', 'mem', into('lea')), ['lea'], 'lea tmp, [mem]'),
  emits(cover('stmt', T('写 [mem] = val'), 'STORE', ['mem', 'val'], over('mov')), ['mov'], 'mov [mem], val', 1),
  ...ends,
];
function withOffset(memory: Memory, disp: Operand): Memory {
  return disp.kind === 'symbol' ? { ...memory, symbol: disp.symbol, offset: disp.offset } : { ...memory, offset: value(disp) };
}

/** A constant or an address of any size, in two instructions. */
const halves = (operand: (node: TreeNode) => { value?: number; symbol?: string }): Build => (_, node, emitter) => {
  const target = emitter.temp();
  emitter.emit('mov', target, { kind: 'half', upper: false, ...operand(node) });
  emitter.emit('movt', target, { kind: 'half', upper: true, ...operand(node) });
  return target;
};
const shifted: Build = ([register, factor]) => ({ kind: 'shifted', name: name(register), by: shiftOf(value(factor)) });
const address: Draft = emits(cover('tmp', T('数组的地址'), 'ADDR', [], halves((node) => ({ symbol: node.name }))), ['mov', 'movt'], 'mov + movt');
const wide: Draft = emits({ ...leaf('tmp', T('任意常数')), build: halves((node) => ({ value: node.value })) }, ['mov', 'movt'], 'mov + movt');
const c16: Draft = emits({ ...leaf('tmp', T('0 到 65535'), between(0, 65535)), build: (_, node, emitter) => into('mov')([imm(node.value!)], node, emitter) }, ['mov'], 'mov tmp, #n');
const arm: Draft[] = [
  VAR,
  chain('reg', 'tmp'),
  leaf('n8', T('0 到 255'), between(0, 255)),
  leaf('neg8', T('−255 到 −1'), between(-255, -1)),
  leaf('off', T('−255 到 4095'), between(-255, 4095)),
  leaf('pow', T('2、4、8……'), isPower),
  leaf('s248', T('2、4 或 8'), (constant) => constant === 2 || constant === 4 || constant === 8),
  leaf('odd', T('3、5、9、17……'), (constant) => isPower(constant - 1)),
  leaf('less', T('3、7、15……'), (constant) => constant > 1 && isPower(constant + 1)),
  // The second operand of an instruction may be shifted on the way.
  chain('op2', 'reg'),
  chain('op2', 'n8'),
  cover('op2', 'reg × pow', 'MUL', ['reg', 'pow'], shifted),
  cover('prod', 'reg × reg', 'MUL', ['reg', 'reg'], ([left, right]) => ({ kind: 'factors', left: name(left), right: name(right) })),
  cover('idx', 'reg × s248', 'MUL', ['reg', 's248'], ([register, scale]) => ({ kind: 'mem', index: name(register), scale: value(scale), offset: 0 })),
  chain('mem', 'reg', ([register]) => at(register)),
  cover('mem', 'reg + off', 'ADD', ['reg', 'off'], ([base, offset]) => ({ ...at(base), offset: value(offset) })),
  cover('mem', 'reg + reg', 'ADD', ['reg', 'reg'], ([base, index]) => ({ ...at(base), index: name(index) })),
  cover('mem', 'reg + idx', 'ADD', ['reg', 'idx'], ([base, index]) => ({ ...(index as Memory), base: name(base) })),
  // Whole instructions.
  emits(chain('tmp', 'op2', into('mov')), ['mov'], 'mov tmp, op2'),
  c16,
  emits({ ...leaf('tmp', T('−256 到 −1'), between(-256, -1)), build: (_, node, emitter) => into('mvn')([imm(~node.value!)], node, emitter) }, ['mvn'], 'mvn tmp, #n'),
  wide,
  address,
  emits(cover('tmp', 'reg + op2', 'ADD', ['reg', 'op2'], into('add')), ['add'], 'add tmp, reg, op2'),
  emits(cover('tmp', 'reg + neg8', 'ADD', ['reg', 'neg8'], into('sub', ([left, right]) => [left, imm(-value(right))])), ['sub'], 'sub tmp, reg, #n'),
  emits(cover('tmp', 'reg − op2', 'SUB', ['reg', 'op2'], into('sub')), ['sub'], 'sub tmp, reg, op2'),
  emits(cover('tmp', 'op2 − reg', 'SUB', ['op2', 'reg'], into('rsb', ([left, right]) => [right, left])), ['rsb'], 'rsb tmp, reg, op2'),
  emits(cover('tmp', 'reg × odd', 'MUL', ['reg', 'odd'], into('add', ([register, factor]) => [register, { kind: 'shifted', name: name(register), by: shiftOf(value(factor) - 1) }])), ['add'], 'add tmp, reg, reg, lsl #k'),
  emits(cover('tmp', 'reg × less', 'MUL', ['reg', 'less'], into('rsb', ([register, factor]) => [register, { kind: 'shifted', name: name(register), by: shiftOf(value(factor) + 1) }])), ['rsb'], 'rsb tmp, reg, reg, lsl #k'),
  emits(cover('tmp', 'reg × reg', 'MUL', ['reg', 'reg'], into('mul')), ['mul'], 'mul tmp, reg, reg'),
  emits(cover('tmp', 'prod + reg', 'ADD', ['prod', 'reg'], into('mla')), ['mla'], 'mla tmp, prod, reg'),
  emits(cover('tmp', 'reg − prod', 'SUB', ['reg', 'prod'], into('mls', ([from, product]) => [product, from])), ['mls'], 'mls tmp, prod, reg'),
  emits(cover('tmp', T('读 [mem]'), 'LOAD', ['mem'], into('ldr')), ['ldr'], 'ldr tmp, [mem]', 1),
  emits(cover('stmt', T('写 [mem] = reg'), 'STORE', ['mem', 'reg'], ([target, source], _, emitter) => {
    emitter.emit('str', source, target);
    return undefined;
  }), ['str'], 'str reg, [mem]', 1),
  ...ends,
];

/** One instruction per tree node: operands must be registers, addresses a single register. */
const load = (op: string): Build => ([register], node, emitter) => into(op)([at(register)], node, emitter);
const simple: Record<MachineId, Draft[]> = {
  x86: [
    VAR,
    chain('reg', 'tmp'),
    emits(chain('tmp', 'reg', into('mov')), ['mov'], 'mov tmp, reg'),
    emits({ ...leaf('tmp', T('常数')), build: (_, node, emitter) => into('mov')([imm(node.value!)], node, emitter) }, ['mov'], 'mov tmp, imm'),
    emits(cover('tmp', T('数组的地址'), 'ADDR', [], (_, node, emitter) => into('mov')([{ kind: 'symbol', symbol: node.name!, offset: 0 }], node, emitter)), ['mov'], 'mov tmp, offset'),
    emits(cover('tmp', 'tmp + reg', 'ADD', ['tmp', 'reg'], over('add')), ['add'], 'add tmp, reg'),
    emits(cover('tmp', 'tmp − reg', 'SUB', ['tmp', 'reg'], over('sub')), ['sub'], 'sub tmp, reg'),
    emits(cover('tmp', 'tmp × reg', 'MUL', ['tmp', 'reg'], over('imul')), ['imul'], 'imul tmp, reg'),
    emits(cover('tmp', T('读 [reg]'), 'LOAD', ['reg'], load('mov')), ['mov'], 'mov tmp, [reg]', 1),
    emits(cover('stmt', T('写 [reg] = reg'), 'STORE', ['reg', 'reg'], ([target, source], _, emitter) => {
      emitter.emit('mov', at(target), source);
      return undefined;
    }), ['mov'], 'mov [reg], reg', 1),
    ...ends,
  ],
  arm: [
    VAR,
    chain('reg', 'tmp'),
    emits(chain('tmp', 'reg', into('mov')), ['mov'], 'mov tmp, reg'),
    c16,
    wide,
    address,
    emits(cover('tmp', 'reg + reg', 'ADD', ['reg', 'reg'], into('add')), ['add'], 'add tmp, reg, reg'),
    emits(cover('tmp', 'reg − reg', 'SUB', ['reg', 'reg'], into('sub')), ['sub'], 'sub tmp, reg, reg'),
    emits(cover('tmp', 'reg × reg', 'MUL', ['reg', 'reg'], into('mul')), ['mul'], 'mul tmp, reg, reg'),
    emits(cover('tmp', T('读 [reg]'), 'LOAD', ['reg'], load('ldr')), ['ldr'], 'ldr tmp, [reg]', 1),
    emits(cover('stmt', T('写 [reg] = reg'), 'STORE', ['reg', 'reg'], ([target, source], _, emitter) => {
      emitter.emit('str', source, at(target));
      return undefined;
    }), ['str'], 'str reg, [reg]', 1),
    ...ends,
  ],
};

export const fullRules: Record<MachineId, Draft[]> = { x86, arm };
export const simpleRules = simple;
/** The mistake of the last version: a variable's own register is handed out as if it were free. */
export const carelessRule: Draft = chain('tmp', 'reg');
export type RuleDraft = Draft;
