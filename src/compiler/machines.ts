import { sentences, T } from '../i18n';
import { evaluateBinary } from './operations';
import type { Analysis, Expr, Program, Stmt, Value } from './model';
import type { Execution } from './vm';

/** Each machine may execute as many instructions as the lab 06 VM (MAX_VM_STEPS). */
export const MACHINE_BUDGET = 2000;
/** Lua 5.0 reads an RK field below 250 as a register, so a function has at most 250 registers. */
export const REGISTER_LIMIT = 250;
/** One byte addresses a local slot or a constant in this page's stack encoding. */
export const SLOT_LIMIT = 256;
export const CONSTANT_LIMIT = 256;
const TRACE_LIMIT = 800;
const COMPILE_FRAMES = 30;
const RUN_FRAMES = 60;

export type BinaryOp = 'ADD' | 'SUB' | 'MUL' | 'DIV' | 'LT' | 'LE' | 'GT' | 'GE' | 'EQ' | 'NE';
const NAMES: Record<string, BinaryOp> = {
  '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '<': 'LT', '<=': 'LE', '>': 'GT', '>=': 'GE', '==': 'EQ', '!=': 'NE',
};
const SYMBOLS: Record<BinaryOp, string> = {
  ADD: '+', SUB: '-', MUL: '*', DIV: '/', LT: '<', LE: '<=', GT: '>', GE: '>=', EQ: '==', NE: '!=',
};
const isBinary = (op: string): op is BinaryOp => op in SYMBOLS;

/** The statement an instruction was generated for, and the AST node that produced it. */
interface Origin {
  stmt: number;
  node: number;
}
export type StackInstruction = Origin &
  (
    | { op: 'PUSH'; k: number }
    | { op: 'LOAD' | 'STORE'; slot: number }
    | { op: BinaryOp | 'NEG' | 'PRINT' | 'HALT' }
    | { op: 'JMP' | 'JF'; target: number }
  );
export type RegisterOperand = { kind: 'r'; index: number } | { kind: 'k'; index: number };
export type RegisterInstruction = Origin &
  (
    | { op: 'LOADK'; a: number; k: number }
    | { op: 'MOVE'; a: number; b: number }
    | { op: BinaryOp; a: number; b: RegisterOperand; c: RegisterOperand }
    | { op: 'NEG'; a: number; b: RegisterOperand }
    | { op: 'PRINT'; b: RegisterOperand }
    | { op: 'JMP'; target: number }
    | { op: 'JF'; a: number; target: number }
    | { op: 'HALT' }
  );
export type InstructionKind = 'move' | 'compute' | 'jump' | 'print' | 'halt';
export function instructionKind(op: string): InstructionKind {
  if (op === 'PUSH' || op === 'LOAD' || op === 'STORE' || op === 'LOADK' || op === 'MOVE') return 'move';
  if (op === 'JMP' || op === 'JF') return 'jump';
  if (op === 'PRINT') return 'print';
  if (op === 'HALT') return 'halt';
  return 'compute';
}
/** This page's encoding: stack code takes 1-3 bytes an instruction, register code a fixed 4 (as in Lua 5.0). */
export function stackBytes(instruction: StackInstruction): number {
  if (instruction.op === 'PUSH' || instruction.op === 'LOAD' || instruction.op === 'STORE') return 2;
  if (instruction.op === 'JMP' || instruction.op === 'JF') return 3;
  return 1;
}
export const REGISTER_BYTES = 4;

export interface Slot {
  key: string;
  name: string;
}
export interface MachineCode {
  constants: Value[];
  slots: Slot[];
  stack: StackInstruction[];
  register: RegisterInstruction[];
  /** Operand-stack depth before each stack instruction, as a verifier would compute it. */
  depths: number[];
  maxStack: number;
  /** Registers in the frame: one per variable, then the temporaries above them. */
  registers: number;
  stackBytes?: number;
  registerBytes?: number;
  encodingIssue?: string;
}

export function compileMachines(ast: Program, analysis: Analysis): MachineCode {
  const slots: Slot[] = analysis.symbols.map((symbol) => ({ key: symbol.key, name: symbol.name }));
  const slotOf = new Map(slots.map((slot, index) => [slot.key, index]));
  const slot = (nodeId: number) => slotOf.get(analysis.references.get(nodeId)!)!;
  const constants: Value[] = [];
  const constantIndex = new Map<string, number>();
  const constant = (value: Value) => {
    const key = `${typeof value}:${value}`;
    if (!constantIndex.has(key)) {
      constantIndex.set(key, constants.length);
      constants.push(value);
    }
    return constantIndex.get(key)!;
  };

  // Stack machine: a post-order walk of the tree. Values and variables are pushed, operators pop and push.
  const stack: StackInstruction[] = [];
  const emitStack = (instruction: StackInstruction) => stack.push(instruction) - 1;
  function stackExpression(node: Expr, stmt: number) {
    if (node.kind === 'literal') emitStack({ op: 'PUSH', k: constant(node.value), stmt, node: node.id });
    else if (node.kind === 'identifier') emitStack({ op: 'LOAD', slot: slot(node.id), stmt, node: node.id });
    else if (node.kind === 'unary') {
      stackExpression(node.operand, stmt);
      emitStack({ op: 'NEG', stmt, node: node.id });
    } else {
      stackExpression(node.left, stmt);
      stackExpression(node.right, stmt);
      emitStack({ op: NAMES[node.op], stmt, node: node.id });
    }
  }
  const patchStack = (index: number) => ((stack[index] as { target: number }).target = stack.length);
  function stackStatement(node: Stmt) {
    if (node.kind === 'block') node.body.forEach(stackStatement);
    else if (node.kind === 'if') {
      stackExpression(node.condition, node.id);
      const skip = emitStack({ op: 'JF', target: -1, stmt: node.id, node: node.id });
      stackStatement(node.then);
      if (node.otherwise) {
        const end = emitStack({ op: 'JMP', target: -1, stmt: node.id, node: node.id });
        patchStack(skip);
        stackStatement(node.otherwise);
        patchStack(end);
      } else patchStack(skip);
    } else if (node.kind === 'while') {
      const start = stack.length;
      stackExpression(node.condition, node.id);
      const exit = emitStack({ op: 'JF', target: -1, stmt: node.id, node: node.id });
      stackStatement(node.body);
      emitStack({ op: 'JMP', target: start, stmt: node.id, node: node.id });
      patchStack(exit);
    } else if (node.kind === 'print') {
      stackExpression(node.value, node.id);
      emitStack({ op: 'PRINT', stmt: node.id, node: node.id });
    } else {
      stackExpression(node.kind === 'declare' ? node.init : node.value, node.id);
      emitStack({ op: 'STORE', slot: slot(node.id), stmt: node.id, node: node.id });
    }
  }
  ast.body.forEach(stackStatement);
  emitStack({ op: 'HALT', stmt: ast.id, node: ast.id });

  // Register machine: variables live in fixed registers r0.., temporaries are taken and given back
  // like a stack above them, and values and variables are written into the instruction itself.
  const register: RegisterInstruction[] = [];
  const emitRegister = (instruction: RegisterInstruction) => register.push(instruction) - 1;
  let free = slots.length;
  let registers = slots.length;
  const take = () => {
    const index = free++;
    registers = Math.max(registers, free);
    return index;
  };
  const give = (operand: RegisterOperand) => {
    if (operand.kind !== 'r' || operand.index < slots.length) return;
    if (operand.index !== free - 1) throw new Error(T('临时寄存器没有按后进先出的顺序归还。'));
    free--;
  };
  function registerExpression(node: Expr, stmt: number, dest?: number): RegisterOperand {
    if (node.kind === 'literal') return { kind: 'k', index: constant(node.value) };
    if (node.kind === 'identifier') return { kind: 'r', index: slot(node.id) };
    if (node.kind === 'unary') {
      const b = registerExpression(node.operand, stmt);
      give(b);
      const a = dest ?? take();
      emitRegister({ op: 'NEG', a, b, stmt, node: node.id });
      return { kind: 'r', index: a };
    }
    const b = registerExpression(node.left, stmt);
    const c = registerExpression(node.right, stmt);
    give(c);
    give(b);
    const a = dest ?? take();
    emitRegister({ op: NAMES[node.op], a, b, c, stmt, node: node.id });
    return { kind: 'r', index: a };
  }
  /** A condition must sit in a register: JF names one register, as Lua's TEST does. */
  function conditionRegister(node: Expr, stmt: number) {
    const value = registerExpression(node, stmt);
    if (value.kind === 'r') return value;
    const a = take();
    emitRegister({ op: 'LOADK', a, k: value.index, stmt, node: node.id });
    return { kind: 'r', index: a } as RegisterOperand;
  }
  const patchRegister = (index: number) => ((register[index] as { target: number }).target = register.length);
  function registerStatement(node: Stmt) {
    if (node.kind === 'block') node.body.forEach(registerStatement);
    else if (node.kind === 'if') {
      const condition = conditionRegister(node.condition, node.id);
      give(condition);
      const skip = emitRegister({ op: 'JF', a: condition.index, target: -1, stmt: node.id, node: node.id });
      registerStatement(node.then);
      if (node.otherwise) {
        const end = emitRegister({ op: 'JMP', target: -1, stmt: node.id, node: node.id });
        patchRegister(skip);
        registerStatement(node.otherwise);
        patchRegister(end);
      } else patchRegister(skip);
    } else if (node.kind === 'while') {
      const start = register.length;
      const condition = conditionRegister(node.condition, node.id);
      give(condition);
      const exit = emitRegister({ op: 'JF', a: condition.index, target: -1, stmt: node.id, node: node.id });
      registerStatement(node.body);
      emitRegister({ op: 'JMP', target: start, stmt: node.id, node: node.id });
      patchRegister(exit);
    } else if (node.kind === 'print') {
      const b = registerExpression(node.value, node.id);
      give(b);
      emitRegister({ op: 'PRINT', b, stmt: node.id, node: node.id });
    } else {
      const target = slot(node.id);
      const value = node.kind === 'declare' ? node.init : node.value;
      if (value.kind === 'literal') emitRegister({ op: 'LOADK', a: target, k: constant(value.value), stmt: node.id, node: value.id });
      else if (value.kind === 'identifier') emitRegister({ op: 'MOVE', a: target, b: slot(value.id), stmt: node.id, node: value.id });
      else registerExpression(value, node.id, target);
    }
    if (free !== slots.length) throw new Error(T('语句结束时还有临时寄存器没有归还。'));
  }
  ast.body.forEach(registerStatement);
  emitRegister({ op: 'HALT', stmt: ast.id, node: ast.id });

  const { depths, max } = verifyStack(stack);
  const issues = [
    slots.length > SLOT_LIMIT ? T('局部变量超过 {#0} 个，栈机一个字节的槽位号放不下。', SLOT_LIMIT) : '',
    registers > REGISTER_LIMIT ? T('寄存器超过 {#0} 个，寄存器机的操作数字段放不下。', REGISTER_LIMIT) : '',
    constants.length > CONSTANT_LIMIT ? T('常量超过 {#0} 个，一个字节的常量编号放不下。', CONSTANT_LIMIT) : '',
  ].filter(Boolean);
  return {
    constants,
    slots,
    stack,
    register,
    depths,
    maxStack: max,
    registers,
    stackBytes: issues.length ? undefined : stack.reduce((sum, instruction) => sum + stackBytes(instruction), 0),
    registerBytes: issues.length ? undefined : register.length * REGISTER_BYTES,
    encodingIssue: issues.length ? T('本页的编码装不下这段程序：{#0} 两台机器照常执行，只是不计字节数。', issues.join(' ')) : undefined,
  };
}

const pops = (op: StackInstruction['op']) =>
  isBinary(op) ? 2 : op === 'STORE' || op === 'PRINT' || op === 'JF' || op === 'NEG' ? 1 : 0;
const pushes = (op: StackInstruction['op']) => (isBinary(op) || op === 'PUSH' || op === 'LOAD' || op === 'NEG' ? 1 : 0);

/** The operand-stack depth after an instruction that starts at the given depth. */
export const depthAfter = (instruction: StackInstruction, before: number) => before - pops(instruction.op) + pushes(instruction.op);

/** Walk every path once, as the JVM verifier does: each instruction must see one depth, never too shallow. */
export function verifyStack(code: StackInstruction[]): { depths: number[]; max: number } {
  const depths: number[] = new Array(code.length).fill(-1);
  const work: [number, number][] = [[0, 0]];
  let max = 0;
  while (work.length) {
    const [pc, depth] = work.pop()!;
    if (pc >= code.length) throw new Error(T('跳转地址越界。'));
    if (depths[pc] >= 0) {
      if (depths[pc] !== depth) throw new Error(T('PC {#0} 从两条路走到时操作数栈深度不同：{#1} 和 {#2}。', pc, depths[pc], depth));
      continue;
    }
    const instruction = code[pc];
    if (depth < pops(instruction.op)) throw new Error(T('PC {#0} 的 {#1} 要弹出 {#2} 个值，栈里只有 {#3} 个。', pc, instruction.op, pops(instruction.op), depth));
    depths[pc] = depth;
    const after = depth - pops(instruction.op) + pushes(instruction.op);
    max = Math.max(max, after);
    if (instruction.op === 'HALT') continue;
    if (instruction.op === 'JMP') work.push([instruction.target, after]);
    else {
      work.push([pc + 1, after]);
      if (instruction.op === 'JF') work.push([instruction.target, after]);
    }
  }
  return { depths, max };
}

export interface Counters {
  executed: number;
  kinds: Record<InstructionKind, number>;
  /** Reads and writes of frame slots: local variables and operand-stack cells, or registers. */
  reads: number;
  writes: number;
  /** Reads of the constant table. */
  constants: number;
}
export interface TraceEntry {
  pc: number;
  /** Stack machine: the operand stack after the instruction. */
  stack?: Value[];
  /** The slot or register the instruction wrote, with its new value. */
  write?: { index: number; value: Value };
  printed?: Value;
}
export interface MachineRun extends Counters {
  output: Value[];
  halted: boolean;
  limited: boolean;
  error?: { message: string; pc: number };
  /** The deepest the operand stack got (stack machine only). */
  deepest: number;
  trace: TraceEntry[];
  traceTruncated: boolean;
  final: (Value | undefined)[];
}
const counters = (): Counters => ({ executed: 0, kinds: { move: 0, compute: 0, jump: 0, print: 0, halt: 0 }, reads: 0, writes: 0, constants: 0 });

export function runStack(code: MachineCode, budget = MACHINE_BUDGET): MachineRun {
  const locals: (Value | undefined)[] = new Array(code.slots.length).fill(undefined);
  const stack: Value[] = [];
  const output: Value[] = [];
  const trace: TraceEntry[] = [];
  const count = counters();
  let deepest = 0;
  let pc = 0;
  const pop = () => {
    if (!stack.length) throw new Error(T('操作数栈下溢。'));
    count.reads++;
    return stack.pop()!;
  };
  const push = (value: Value) => {
    count.writes++;
    stack.push(value);
    deepest = Math.max(deepest, stack.length);
  };
  const limit = Math.max(1, Math.min(MACHINE_BUDGET, Math.floor(budget) || MACHINE_BUDGET));
  while (count.executed < limit) {
    const instruction = code.stack[pc];
    const before = trace.length < TRACE_LIMIT ? [...stack] : [];
    count.executed++;
    count.kinds[instructionKind(instruction.op)]++;
    const entry: TraceEntry = { pc };
    let next = pc + 1;
    try {
      switch (instruction.op) {
        case 'PUSH':
          count.constants++;
          push(code.constants[instruction.k]);
          break;
        case 'LOAD': {
          const value = locals[instruction.slot];
          if (value === undefined) throw new Error(T('读取未初始化变量 {#0}。', code.slots[instruction.slot].key));
          count.reads++;
          push(value);
          break;
        }
        case 'STORE': {
          const value = pop();
          count.writes++;
          locals[instruction.slot] = value;
          entry.write = { index: instruction.slot, value };
          break;
        }
        case 'PRINT':
          entry.printed = pop();
          output.push(entry.printed);
          break;
        case 'JMP':
          next = instruction.target;
          break;
        case 'JF': {
          const condition = pop();
          if (typeof condition !== 'boolean') throw new Error(T('条件跳转需要 bool 值。'));
          if (!condition) next = instruction.target;
          break;
        }
        case 'NEG':
          push(evaluateBinary('-', 0, pop()));
          break;
        case 'HALT':
          break;
        default: {
          const right = pop();
          const left = pop();
          push(evaluateBinary(SYMBOLS[instruction.op], left, right));
        }
      }
    } catch (error) {
      if (trace.length < TRACE_LIMIT) trace.push({ pc, stack: before });
      return { ...count, output, halted: false, limited: false, error: { message: error instanceof Error ? error.message : String(error), pc }, deepest, trace, traceTruncated: count.executed > trace.length, final: locals };
    }
    entry.stack = [...stack];
    if (trace.length < TRACE_LIMIT) trace.push(entry);
    if (instruction.op === 'HALT') return { ...count, output, halted: true, limited: false, deepest, trace, traceTruncated: count.executed > trace.length, final: locals };
    pc = next;
  }
  return { ...count, output, halted: false, limited: true, deepest, trace, traceTruncated: count.executed > trace.length, final: locals };
}

export function runRegister(code: MachineCode, budget = MACHINE_BUDGET): MachineRun {
  const registers: (Value | undefined)[] = new Array(code.registers).fill(undefined);
  const output: Value[] = [];
  const trace: TraceEntry[] = [];
  const count = counters();
  let pc = 0;
  const read = (operand: RegisterOperand): Value => {
    if (operand.kind === 'k') {
      count.constants++;
      return code.constants[operand.index];
    }
    const value = registers[operand.index];
    if (value === undefined)
      throw new Error(T('读取未初始化变量 {#0}。', operand.index < code.slots.length ? code.slots[operand.index].key : `r${operand.index}`));
    count.reads++;
    return value;
  };
  const write = (entry: TraceEntry, index: number, value: Value) => {
    count.writes++;
    registers[index] = value;
    entry.write = { index, value };
  };
  const limit = Math.max(1, Math.min(MACHINE_BUDGET, Math.floor(budget) || MACHINE_BUDGET));
  while (count.executed < limit) {
    const instruction = code.register[pc];
    count.executed++;
    count.kinds[instructionKind(instruction.op)]++;
    const entry: TraceEntry = { pc };
    let next = pc + 1;
    try {
      switch (instruction.op) {
        case 'LOADK':
          write(entry, instruction.a, read({ kind: 'k', index: instruction.k }));
          break;
        case 'MOVE':
          write(entry, instruction.a, read({ kind: 'r', index: instruction.b }));
          break;
        case 'NEG':
          write(entry, instruction.a, evaluateBinary('-', 0, read(instruction.b)));
          break;
        case 'PRINT':
          entry.printed = read(instruction.b);
          output.push(entry.printed);
          break;
        case 'JMP':
          next = instruction.target;
          break;
        case 'JF': {
          const condition = read({ kind: 'r', index: instruction.a });
          if (typeof condition !== 'boolean') throw new Error(T('条件跳转需要 bool 值。'));
          if (!condition) next = instruction.target;
          break;
        }
        case 'HALT':
          break;
        default: {
          const left = read(instruction.b);
          const right = read(instruction.c);
          write(entry, instruction.a, evaluateBinary(SYMBOLS[instruction.op], left, right));
        }
      }
    } catch (error) {
      if (trace.length < TRACE_LIMIT) trace.push({ pc });
      return { ...count, output, halted: false, limited: false, error: { message: error instanceof Error ? error.message : String(error), pc }, deepest: 0, trace, traceTruncated: count.executed > trace.length, final: registers };
    }
    if (trace.length < TRACE_LIMIT) trace.push(entry);
    if (instruction.op === 'HALT') return { ...count, output, halted: true, limited: false, deepest: 0, trace, traceTruncated: count.executed > trace.length, final: registers };
    pc = next;
  }
  return { ...count, output, halted: false, limited: true, deepest: 0, trace, traceTruncated: count.executed > trace.length, final: registers };
}

const valueText = (value: Value) => String(value);
export function stackText(instruction: StackInstruction, code: MachineCode): string {
  if (instruction.op === 'PUSH') return `PUSH ${valueText(code.constants[instruction.k])}`;
  if (instruction.op === 'LOAD' || instruction.op === 'STORE') return `${instruction.op} ${instruction.slot}`;
  if (instruction.op === 'JMP' || instruction.op === 'JF') return `${instruction.op} ${instruction.target}`;
  return instruction.op;
}
const operandText = (operand: RegisterOperand, code: MachineCode) =>
  operand.kind === 'r' ? `r${operand.index}` : valueText(code.constants[operand.index]);
export function registerText(instruction: RegisterInstruction, code: MachineCode): string {
  switch (instruction.op) {
    case 'LOADK':
      return `LOADK r${instruction.a}, ${valueText(code.constants[instruction.k])}`;
    case 'MOVE':
      return `MOVE r${instruction.a}, r${instruction.b}`;
    case 'NEG':
      return `NEG r${instruction.a}, ${operandText(instruction.b, code)}`;
    case 'PRINT':
      return `PRINT ${operandText(instruction.b, code)}`;
    case 'JMP':
      return `JMP ${instruction.target}`;
    case 'JF':
      return `JF r${instruction.a}, ${instruction.target}`;
    case 'HALT':
      return 'HALT';
    default:
      return `${instruction.op} r${instruction.a}, ${operandText(instruction.b, code)}, ${operandText(instruction.c, code)}`;
  }
}
/** The name a register or slot stands for: a variable, or a temporary. */
export const registerName = (index: number, code: MachineCode) => (index < code.slots.length ? code.slots[index].name : `r${index}`);
/** A reading of a register instruction with the variables' names, e.g. sum = sum + i. */
export function registerReading(instruction: RegisterInstruction, code: MachineCode): string {
  const name = (operand: RegisterOperand) => (operand.kind === 'r' ? registerName(operand.index, code) : valueText(code.constants[operand.index]));
  switch (instruction.op) {
    case 'LOADK':
      return `${registerName(instruction.a, code)} = ${valueText(code.constants[instruction.k])}`;
    case 'MOVE':
      return `${registerName(instruction.a, code)} = ${registerName(instruction.b, code)}`;
    case 'NEG':
      return `${registerName(instruction.a, code)} = -${name(instruction.b)}`;
    case 'PRINT':
      return `print ${name(instruction.b)}`;
    case 'JF':
      return `ifFalse ${registerName(instruction.a, code)}`;
    case 'JMP':
    case 'HALT':
      return '';
    default:
      return `${registerName(instruction.a, code)} = ${name(instruction.b)} ${SYMBOLS[instruction.op]} ${name(instruction.c)}`;
  }
}
export function stackReading(instruction: StackInstruction, code: MachineCode): string {
  if (instruction.op === 'LOAD' || instruction.op === 'STORE') return code.slots[instruction.slot].name;
  if (isBinary(instruction.op)) return SYMBOLS[instruction.op];
  return '';
}

export type MachineOutcome = 'same' | 'different' | 'unknown';
export function compareRun(baseline: Execution, run: MachineRun): MachineOutcome {
  if (baseline.limited || run.limited) {
    // One of them stopped early: what it printed must still agree with the other one.
    const [short, long] = baseline.output.length <= run.output.length ? [baseline.output, run.output] : [run.output, baseline.output];
    return short.every((value, index) => Object.is(value, long[index])) ? 'unknown' : 'different';
  }
  return baseline.halted === run.halted &&
    baseline.error?.message === run.error?.message &&
    baseline.output.length === run.output.length &&
    baseline.output.every((value, index) => Object.is(value, run.output[index]))
    ? 'same'
    : 'different';
}

interface StatementInfo {
  id: number;
  text: string;
  order: string[];
}
export interface RunStep {
  pc: number;
  text: string;
  reading: string;
  stack?: Value[];
  write?: { index: number; value: Value };
  printed?: Value;
}
export type MachineFrame =
  | { kind: 'compile'; stmt: number; text: string; order: string[]; stack: number[]; register: number[]; message: string }
  | {
      kind: 'run';
      segment: number;
      stmt: number;
      text: string;
      stack: RunStep[];
      register: RunStep[];
      locals: (Value | undefined)[];
      operands: Value[];
      registers: (Value | undefined)[];
      output: Value[];
      error?: string;
      message: string;
    }
  | { kind: 'complete'; message: string };

export interface MachineAnalysis {
  code: MachineCode;
  stackRun: MachineRun;
  registerRun: MachineRun;
  outcomes: { stack: MachineOutcome; register: MachineOutcome };
  statements: StatementInfo[];
  frames: MachineFrame[];
  framesTruncated: boolean;
}

function statementInfo(ast: Program, source: string): StatementInfo[] {
  const list: StatementInfo[] = [];
  const order = (node: Expr): string[] =>
    node.kind === 'literal'
      ? [String(node.value)]
      : node.kind === 'identifier'
        ? [node.name]
        : node.kind === 'unary'
          ? [...order(node.operand), T('取负')]
          : [...order(node.left), ...order(node.right), node.op];
  const slice = (node: { start: number; end: number }) => source.slice(node.start, node.end).replace(/\s+/g, ' ').trim();
  function visit(node: Stmt) {
    if (node.kind === 'block') node.body.forEach(visit);
    else if (node.kind === 'if' || node.kind === 'while') {
      list.push({ id: node.id, text: `${node.kind} (${slice(node.condition)})`, order: order(node.condition) });
      if (node.kind === 'if') {
        visit(node.then);
        if (node.otherwise) visit(node.otherwise);
      } else visit(node.body);
    } else list.push({ id: node.id, text: slice(node), order: order(node.kind === 'declare' ? node.init : node.value) });
  }
  ast.body.forEach(visit);
  list.push({ id: ast.id, text: T('程序结束'), order: [] });
  return list;
}

/** Group a trace into runs of instructions that belong to one statement. */
function segments(trace: TraceEntry[], code: { stmt: number }[]) {
  const result: { stmt: number; entries: TraceEntry[] }[] = [];
  for (const entry of trace) {
    const stmt = code[entry.pc].stmt;
    if (result.length && result.at(-1)!.stmt === stmt) result.at(-1)!.entries.push(entry);
    else result.push({ stmt, entries: [entry] });
  }
  return result;
}

export function analyzeMachines(source: string, ast: Program, analysis: Analysis, baseline: Execution): MachineAnalysis {
  const code = compileMachines(ast, analysis);
  const stackRun = runStack(code);
  const registerRun = runRegister(code);
  const outcomes = { stack: compareRun(baseline, stackRun), register: compareRun(baseline, registerRun) };
  const statements = statementInfo(ast, source);
  const info = new Map(statements.map((statement) => [statement.id, statement]));
  const frames: MachineFrame[] = [];
  const indexes = <I extends { stmt: number }>(list: I[], stmt: number) => list.flatMap((instruction, index) => (instruction.stmt === stmt ? [index] : []));
  const bytes = (list: number[], size: (index: number) => number) => list.reduce((sum, index) => sum + size(index), 0);
  for (const statement of statements.slice(0, COMPILE_FRAMES)) {
    const stack = indexes(code.stack, statement.id);
    const register = indexes(code.register, statement.id);
    const sizes = T('栈机 {#0} 条、{#1} 字节；寄存器机 {#2} 条、{#3} 字节。', stack.length, bytes(stack, (index) => stackBytes(code.stack[index])), register.length, register.length * REGISTER_BYTES);
    frames.push({
      kind: 'compile',
      stmt: statement.id,
      text: statement.text,
      order: statement.order,
      stack,
      register,
      message: statement.order.length
        ? T('编译 {#0}：后序遍历依次经过 {#1}。{#2}', statement.text, statement.order.join(' → '), sizes)
        : T('最后补一条 HALT，程序到这里结束。{#0}', sizes),
    });
  }

  const stackSegments = segments(stackRun.trace, code.stack);
  const registerSegments = segments(registerRun.trace, code.register);
  const locals: (Value | undefined)[] = new Array(code.slots.length).fill(undefined);
  const registers: (Value | undefined)[] = new Array(code.registers).fill(undefined);
  const output: Value[] = [];
  const shared = Math.min(stackSegments.length, registerSegments.length);
  let segment = 0;
  for (; segment < Math.min(shared, RUN_FRAMES); segment++) {
    const left = stackSegments[segment];
    const right = registerSegments[segment];
    if (left.stmt !== right.stmt) break;
    const stackSteps: RunStep[] = left.entries.map((entry) => {
      const instruction = code.stack[entry.pc];
      if (entry.write) locals[entry.write.index] = entry.write.value;
      if (entry.printed !== undefined) output.push(entry.printed);
      return { pc: entry.pc, text: stackText(instruction, code), reading: stackReading(instruction, code), stack: entry.stack, write: entry.write, printed: entry.printed };
    });
    const registerSteps: RunStep[] = right.entries.map((entry) => {
      const instruction = code.register[entry.pc];
      if (entry.write) registers[entry.write.index] = entry.write.value;
      return { pc: entry.pc, text: registerText(instruction, code), reading: registerReading(instruction, code), write: entry.write, printed: entry.printed };
    });
    const last = segment === stackSegments.length - 1 && segment === registerSegments.length - 1;
    const error = last && stackRun.error && registerRun.error ? stackRun.error.message : undefined;
    const text = info.get(left.stmt)?.text ?? '';
    frames.push({
      kind: 'run',
      segment,
      stmt: left.stmt,
      text,
      stack: stackSteps,
      register: registerSteps,
      locals: [...locals],
      operands: [...(stackSteps.at(-1)?.stack ?? [])],
      registers: [...registers],
      output: [...output],
      error,
      message: sentences([
        T('运行 {#0}：栈机执行 {#1} 条，寄存器机执行 {#2} 条。', text, stackSteps.length, registerSteps.length),
        error && T('两台机器都在同一个运算上停下：{#0}', error),
      ]),
    });
  }
  const framesTruncated = statements.length > COMPILE_FRAMES || segment < Math.max(stackSegments.length, registerSegments.length) || stackRun.traceTruncated || registerRun.traceTruncated;
  const saved = stackRun.executed - registerRun.executed;
  frames.push({
    kind: 'complete',
    message:
      stackRun.limited || registerRun.limited
        ? T('至少一台机器到达 {#0} 条指令的上限，执行次数不能直接比较。', MACHINE_BUDGET)
        : T('同一棵语法树：栈机执行 {#0} 条，寄存器机执行 {#1} 条，少 {#2} 条；代码 {#3} 条 → {#4} 条。', stackRun.executed, registerRun.executed, saved, code.stack.length, code.register.length),
  });
  return { code, stackRun, registerRun, outcomes, statements, frames, framesTruncated };
}
