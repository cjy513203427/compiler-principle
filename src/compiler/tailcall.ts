import { T } from '../i18n';
import { accumulatorShape, identityOf, planAccumulator, programRanges, type AccumulatorPlan, type AccumulatorShape, type ShapeIssue } from './accumulate';
import { compileFunctions, MAIN_FUNCTION, type CallProgram } from './functions';
import { executeFunctions, MAX_CALL_DEPTH } from './functions-vm';
import { lowerProgram, pInstructionText, runProgram, type PExecution, type PFunction, type PInstruction, type PProgram } from './interproc';
import { scheduleParallelCopies, type ParallelCopy } from './outssa';
import { compareExecutions } from './regalloc';
import { CompileError, constant, type DataType, type Operand, type Value } from './model';
import {
  conditionOf, fitsImm32, imm, instructionText as machineText, MAX_SAFE, MAX_X64_BUDGET, preg, RED_ZONE, RUNTIME_FUNCTIONS, runX64,
  type Mem, type MInst, type MOp, type Reg, type Reg64, type Role, type X64Execution,
} from './codegen/x64';

/** System V AMD64 passes the first six integer arguments in these registers. */
export const ARGUMENT_REGISTERS: Reg64[] = ['rdi', 'rsi', 'rdx', 'rcx', 'r8', 'r9'];
export const START_LABEL = 'Lstart';
/** Neither a variable of the program nor a temporary of lab 23 is called this. */
export const ACCUMULATOR = 'acc';
const MAX_MACHINE = 8000;
const MAX_FRAMES = 240;
const COMPARE = new Set(['<', '<=', '>', '>=', '==', '!=']);

export const displayName = (name: string) => (name === MAIN_FUNCTION ? 'main' : name);

/** A call site: `self` is tail recursion, `sibling` a tail call to another function, `accumulate` a call of itself with only + or only * left to do. */
export type SiteKind = 'self' | 'sibling' | 'accumulate' | 'none';
export interface CallSiteInfo {
  fn: string;
  index: number;
  callee: string;
  kind: SiteKind;
  /** Index of the return that hands the call's result back, for tail calls. */
  end?: number;
  reason: string;
}
export interface Rewrite {
  fn: string;
  sites: number;
  /** The parameter copies of each rewritten site, in the order they run. */
  moves: string[][];
  temporaries: string[];
  /** The calls that needed an accumulator, and the instructions that fill it. */
  accumulator?: { sites: number; updates: string[]; returns: string[] };
}
/** What happens if the compiler changes the order without a proof. */
export interface ForcedRun { fn: string; output: Value[]; error?: string; limited: boolean; same: boolean }
export interface FunctionLayout {
  fn: string;
  label: string;
  /** Calls nothing and prints nothing, after tail recursion became a loop. */
  leaf: boolean;
  /** Variables, each in its own 8-byte stack slot. */
  slots: number;
  /** Bytes `sub rsp` reserves when the function keeps a frame. */
  frameSize: number;
  /** The optimized code keeps no frame and uses the red zone. */
  redZone: boolean;
  /** Tail calls to other functions that the optimized code turns into jumps. */
  tailJumps: number;
  /** Frame instructions one call runs: baseline, then optimized. */
  frameOps: [number, number];
  calls: string[];
  prints: boolean;
  becameLeaf: boolean;
  message: string;
}
export interface MachineVersion {
  code: MInst[];
  /** First and one-past-last index of each function in `code`. */
  ranges: Record<string, [number, number]>;
  execution: X64Execution;
}
export type RunId = 'vm' | 'ir' | 'tre' | 'x64' | 'x64opt';
export interface TailRun {
  id: RunId;
  output: Value[];
  halted: boolean;
  limited: boolean;
  error?: { message: string };
  executed: number;
  calls: number;
  maxDepth: number;
  stackBytes?: number;
  frameOps?: number;
  fault?: string;
  outcome: 'base' | 'same' | 'different' | 'unknown' | 'skipped';
}
export type TailFrame =
  | { kind: 'initial'; message: string }
  | { kind: 'site'; site: number; message: string }
  | { kind: 'prove'; plan: number; message: string }
  | { kind: 'rewrite'; fn?: string; message: string }
  | { kind: 'layout'; fn: string; message: string }
  | { kind: 'execute'; message: string }
  | { kind: 'complete'; message: string };
export interface TailCallAnalysis {
  program: CallProgram;
  lowered: PProgram;
  rewritten: PProgram;
  /** Indexes of instructions the rewrite added, per function. */
  marks: Record<string, number[]>;
  sites: CallSiteInfo[];
  /** Functions whose recursion could become a loop with an accumulator, and whether that is safe. */
  plans: AccumulatorPlan[];
  forced: ForcedRun[];
  rewrites: Rewrite[];
  layouts: FunctionLayout[];
  machine?: { baseline: MachineVersion; optimized: MachineVersion };
  machineIssue?: string;
  runs: TailRun[];
  frames: TailFrame[];
  traceTruncated: boolean;
}

type Call = Extract<PInstruction, { op: 'call' }>;
const textOf = (instruction: PInstruction) => (instruction.op === 'label' ? `${instruction.name}:` : pInstructionText(instruction));

/** Follow the call's result through plain copies; a tail call hands it straight to `return`. */
function tailEnd(code: PInstruction[], index: number): { end?: number; next?: PInstruction } {
  const call = code[index] as Call;
  if (!call.dest) return { next: code[index + 1] };
  let carried = call.dest;
  for (let at = index + 1; at < code.length; at++) {
    const item = code[at];
    if (item.op === 'move' && item.value.kind === 'ref' && item.value.name === carried) { carried = item.dest; continue; }
    if (item.op === 'return' && item.value.kind === 'ref' && item.value.name === carried) return { end: at };
    return { next: item };
  }
  return {};
}

const operandName = (operand: Operand) => (operand.kind === 'ref' ? operand.name : String(operand.value));
const termsOf = (shape: AccumulatorShape) => shape.links.map((link) => operandName(link.term)).join(T('、'));
function shapeIssueText({ why, index }: ShapeIssue, fn: PFunction): string | undefined {
  if (why === 'other') return undefined;
  const item = textOf(fn.code[index]);
  if (why === 'operator') return T('调用返回后还要执行 {#0}，不是尾调用。只有加法和乘法怎样结合、怎样换顺序都不变，这种运算不能提前做，所以也不能加累积参数。', item);
  if (why === 'mixed') return T('调用返回后既有加法又有乘法（{#0}），不是尾调用。一个累积参数只能攒一种运算，本页不改。', item);
  if (why === 'twice') return T('{#0} 不止一次用到调用的结果，不是尾调用，也不能先攒起来。', item);
  return T('{#0} 改写了一个已经当实参传出去的变量，本页不把它提到调用前面，所以不改。', item);
}

export function findCallSites(program: PProgram): CallSiteInfo[] {
  const sites: CallSiteInfo[] = [];
  for (const fn of program.values())
    fn.code.forEach((instruction, index) => {
      if (instruction.op !== 'call') return;
      const site = { fn: fn.name, index, callee: instruction.name };
      if (fn.name === MAIN_FUNCTION) {
        sites.push({ ...site, kind: 'none', reason: T('这是顶层程序里的调用：顶层程序没有调用者，返回后还要接着往下执行，不是尾调用。') });
        return;
      }
      const { end, next } = tailEnd(fn.code, index);
      if (end !== undefined) {
        sites.push(instruction.name === fn.name
          ? { ...site, kind: 'self', end, reason: T('{#0} 做的最后一件事就是调用自己，返回值原样交回：这是尾递归，可以改成循环。', fn.name) }
          : { ...site, kind: 'sibling', end, reason: T('{#0} 做的最后一件事是调用 {#1}，返回值原样交回：这是尾调用。{#0} 的栈帧之后再也用不到，可以先拆掉，再直接跳到 {#1}。', fn.name, instruction.name) });
        return;
      }
      if (instruction.name === fn.name) {
        const shape = accumulatorShape(fn.code, index);
        if ('end' in shape) {
          const left = shape.links.map((link) => textOf(fn.code[link.index])).join('; ');
          sites.push({ ...site, kind: 'accumulate', end: shape.end, reason: shape.operator === '*'
            ? T('调用返回后还要执行 {#0}，不是尾调用。不过剩下的只有乘法：如果先把 {#1} 乘进一个累积参数，调用就成了 {#2} 做的最后一件事。能不能这样改，要看后面的证明。', left, termsOf(shape), fn.name)
            : T('调用返回后还要执行 {#0}，不是尾调用。不过剩下的只有加法：如果先把 {#1} 加进一个累积参数，调用就成了 {#2} 做的最后一件事。能不能这样改，要看后面的证明。', left, termsOf(shape), fn.name) });
          return;
        }
        const issue = shapeIssueText(shape, fn);
        if (issue) { sites.push({ ...site, kind: 'none', reason: issue }); return; }
      }
      const reason = !next
        ? T('调用返回后 {#0} 还没有结束，不是尾调用。', fn.name)
        : next.op === 'label'
          ? T('调用返回后还要接着执行标签 {#0} 处的代码，不是尾调用。', next.name)
          : !instruction.dest
            ? T('调用的结果被丢掉，返回后还要执行 {#0}，不是尾调用。', textOf(next))
            : T('调用返回后还要执行 {#0}，不是尾调用：那时 {#1} 的栈帧还有用。', textOf(next), fn.name);
      sites.push({ ...site, kind: 'none', reason });
    });
  return sites;
}

/**
 * Tail recursion becomes a parallel copy of the arguments into the parameters and a jump back to the start.
 * With an accumulator, what the call leaves to do is done first, and every other return adds the accumulator.
 */
function eliminate(fn: PFunction, tails: CallSiteInfo[], plan?: AccumulatorPlan) {
  const ends = new Map(tails.map((site) => [site.index, site.end!]));
  const shapes = new Map(plan?.sites.map((site) => [site.index, site.shape]));
  let temp = 0;
  const fresh = () => `tc${temp++}`;
  const code: PInstruction[] = [];
  const marks: number[] = [];
  const add = (instruction: PInstruction) => {
    marks.push(code.length);
    code.push(instruction);
    return textOf(instruction);
  };
  const acc: Operand = { kind: 'ref', name: ACCUMULATOR };
  if (plan) add({ op: 'move', dest: ACCUMULATOR, value: constant(identityOf(plan.operator)), nodeId: 0 });
  add({ op: 'label', name: START_LABEL, nodeId: 0 });
  const moves: string[][] = [];
  const temporaries: string[] = [];
  const updates: string[] = [];
  const returns: string[] = [];
  for (let index = 0; index < fn.code.length; index++) {
    const item = fn.code[index];
    const shape = shapes.get(index);
    const end = ends.get(index) ?? shape?.end;
    if (end === undefined) {
      if (item.op !== 'return' || !plan) { code.push(item); continue; }
      const { nodeId } = item;
      if (item.value.kind === 'constant' && item.value.value === identityOf(plan.operator)) returns.push(add({ op: 'return', value: acc, nodeId }));
      else {
        const dest = `ta${temp++}`;
        returns.push(`${add({ op: 'binary', dest, operator: plan.operator, left: acc, right: item.value, nodeId })}; ${add({ op: 'return', value: { kind: 'ref', name: dest }, nodeId })}`);
      }
      continue;
    }
    const call = item as Call;
    if (shape) {
      const gone = new Set(shape.copies);
      const links = new Map(shape.links.map((link) => [link.index, link.term]));
      for (let at = index + 1; at < end; at++) {
        const term = links.get(at);
        if (term) updates.push(add({ op: 'binary', dest: ACCUMULATOR, operator: plan!.operator, left: acc, right: term, nodeId: fn.code[at].nodeId }));
        else if (!gone.has(at)) code.push(fn.code[at]);
      }
    }
    const copies: ParallelCopy[] = [];
    const constants: { dest: string; value: Value }[] = [];
    call.args.forEach((arg, position) => {
      if (arg.kind === 'ref') copies.push({ dest: fn.params[position], source: arg.name });
      else constants.push({ dest: fn.params[position], value: arg.value });
    });
    const schedule = scheduleParallelCopies(copies, fresh);
    temporaries.push(...schedule.temporaries);
    // A constant never reads a parameter, so writing constants last cannot clobber a pending read.
    moves.push([...schedule.moves.map((move) => ({ dest: move.dest, value: { kind: 'ref', name: move.source } as Operand })),
      ...constants.map((move) => ({ dest: move.dest, value: constant(move.value) }))]
      .map((move) => add({ op: 'move', dest: move.dest, value: move.value, nodeId: call.nodeId })));
    add({ op: 'jump', target: START_LABEL, nodeId: call.nodeId });
    index = end;
  }
  return { fn: { ...fn, code }, marks, moves, temporaries, updates, returns };
}

function typesOf(fn: PFunction, program: CallProgram): Map<string, DataType> {
  const source = program.functions.get(fn.name);
  const types = new Map<string, DataType>();
  for (const local of [...(source?.params ?? []), ...(source?.locals ?? [])]) types.set(local.key, local.dataType);
  const typeOf = (operand: Operand): DataType | undefined =>
    operand.kind === 'constant' ? (typeof operand.value === 'boolean' ? 'bool' : 'int') : types.get(operand.name);
  // A temporary is written before it is read, so two passes settle copies of copies.
  for (let round = 0; round < 2; round++)
    for (const instruction of fn.code) {
      if (instruction.op === 'binary') types.set(instruction.dest, COMPARE.has(instruction.operator) ? 'bool' : 'int');
      else if (instruction.op === 'call' && instruction.dest) types.set(instruction.dest, program.functions.get(instruction.name)?.returnType ?? 'int');
      else if (instruction.op === 'move' && !types.has(instruction.dest)) {
        const type = typeOf(instruction.value);
        if (type) types.set(instruction.dest, type);
      }
    }
  return types;
}

function variablesOf(fn: PFunction): string[] {
  const names = new Set(fn.params);
  for (const instruction of fn.code) {
    if ('dest' in instruction && instruction.dest) names.add(instruction.dest);
    const operands = instruction.op === 'binary' ? [instruction.left, instruction.right]
      : instruction.op === 'move' || instruction.op === 'print' || instruction.op === 'return' ? [instruction.value]
        : instruction.op === 'branch' ? [instruction.condition] : instruction.op === 'call' ? instruction.args : [];
    for (const operand of operands) if (operand.kind === 'ref') names.add(operand.name);
  }
  return [...names];
}

function functionLabels(names: string[]): Map<string, string> {
  const used = new Set<string>(RUNTIME_FUNCTIONS);
  const labels = new Map<string, string>();
  for (const name of names) {
    let label = displayName(name);
    while (used.has(label)) label = `_${label}`;
    used.add(label);
    labels.set(name, label);
  }
  return labels;
}

const align16 = (bytes: number) => Math.ceil(bytes / 16) * 16;
const framed = (size: number) => (size ? 5 : 4);

interface Emitted { code: MInst[]; ranges: Record<string, [number, number]> }
/**
 * Translate each IR instruction with a fixed template, every variable in its own stack slot, as an
 * unoptimizing compiler does. `optimize` drops the frame of leaf functions and turns tail calls into jumps.
 */
function emitProgram(program: PProgram, source: CallProgram, labels: Map<string, string>, optimize: boolean): Emitted {
  const code: MInst[] = [];
  const ranges: Record<string, [number, number]> = {};
  const order = [MAIN_FUNCTION, ...[...program.keys()].filter((name) => name !== MAIN_FUNCTION)];
  const tailSites = optimize ? findCallSites(program).filter((site) => site.kind === 'sibling') : [];
  for (const name of order) {
    const fn = program.get(name)!;
    const label = labels.get(name)!;
    const start = code.length;
    const types = typesOf(fn, source);
    const variables = variablesOf(fn);
    const slot = new Map(variables.map((variable, index) => [variable, (index + 1) * 8]));
    const leaf = !fn.code.some((instruction) => instruction.op === 'call' || instruction.op === 'print');
    const red = optimize && leaf && variables.length * 8 <= RED_ZONE;
    const size = align16(variables.length * 8);
    const tails = new Map(tailSites.filter((site) => site.fn === name).map((site) => [site.index, site]));
    const local = (target: string) => `.L${label}_${target.replace(/^L/, '')}`;
    const traps = { div: `.L${label}_div`, range: `.L${label}_range` };
    const used = { div: false, range: false };
    let origin = -1;
    const emit = (op: MOp, role: Role, note?: string) => code.push({ ...op, origin, role, ...(note ? { note } : {}) } as MInst);
    const mem = (variable: string): Mem => (red ? { kind: 'red', offset: slot.get(variable)! } : { kind: 'frame', offset: slot.get(variable)! });
    const load = (reg: Reg64, operand: Operand, role: Role = 'copy') => {
      if (operand.kind === 'ref') return emit({ op: 'load', dst: preg(reg), src: mem(operand.name) }, role);
      const value = typeof operand.value === 'boolean' ? BigInt(+operand.value) : BigInt(operand.value);
      emit(fitsImm32(value) ? { op: 'mov', dst: preg(reg), src: imm(value) } : { op: 'movabs', dst: preg(reg), imm: value }, role);
    };
    const store = (variable: string, reg: Reg64) => emit({ op: 'store', dst: mem(variable), src: preg(reg) }, 'copy');
    const epilogue = () => {
      if (red) return;
      emit({ op: 'mov', dst: preg('rsp'), src: preg('rbp') }, 'frame', T('撤销栈帧：rsp 回到保存 rbp 的位置'));
      emit({ op: 'pop', reg: preg('rbp') }, 'frame', T('取回调用者的 rbp'));
    };
    const rangeCheck = () => {
      used.range = true;
      const limit: Reg = preg('r11');
      emit({ op: 'movabs', dst: limit, imm: MAX_SAFE }, 'check');
      emit({ op: 'cmp', left: preg('rax'), right: limit }, 'check');
      emit({ op: 'j', cond: 'g', target: traps.range }, 'check');
      emit({ op: 'neg', dst: limit }, 'check');
      emit({ op: 'cmp', left: preg('rax'), right: limit }, 'check');
      emit({ op: 'j', cond: 'l', target: traps.range }, 'check');
    };

    code.push({ op: 'label', name: label, origin: -1, role: 'control' });
    if (!red) {
      emit({ op: 'push', reg: preg('rbp') }, 'frame', T('保存调用者的 rbp'));
      emit({ op: 'mov', dst: preg('rbp'), src: preg('rsp') }, 'frame', T('rbp 指向本帧'));
      if (size) emit({ op: 'subsp', amount: size }, 'frame', T('为 {#0} 个变量留出 {#1} 字节，rsp 保持 16 字节对齐', variables.length, size));
    }
    fn.params.forEach((param, index) => emit({ op: 'store', dst: mem(param), src: preg(ARGUMENT_REGISTERS[index]) }, 'abi', T('第 {#0} 个实参从 {#1} 存进栈槽', index + 1, ARGUMENT_REGISTERS[index])));
    for (let index = 0; index < fn.code.length; index++) {
      const instruction = fn.code[index];
      origin = index;
      switch (instruction.op) {
        case 'label':
          code.push({ op: 'label', name: local(instruction.name), origin, role: 'control' });
          break;
        case 'move':
          load('rax', instruction.value);
          store(instruction.dest, 'rax');
          break;
        case 'binary': {
          const { operator } = instruction;
          if (COMPARE.has(operator)) {
            load('rcx', instruction.left);
            load('rdx', instruction.right);
            emit({ op: 'zero', dst: preg('rax') }, 'compute');
            emit({ op: 'cmp', left: preg('rcx'), right: preg('rdx') }, 'compute');
            emit({ op: 'set', cond: conditionOf[operator], dst: preg('rax') }, 'compute');
          } else {
            load('rax', instruction.left);
            load('rcx', instruction.right);
            if (operator === '/') {
              used.div = true;
              emit({ op: 'test', left: preg('rcx'), right: preg('rcx') }, 'check');
              emit({ op: 'j', cond: 'e', target: traps.div }, 'check');
              emit({ op: 'cqo' }, 'compute');
              emit({ op: 'idiv', src: preg('rcx') }, 'compute');
            } else {
              emit({ op: operator === '+' ? 'add' : operator === '-' ? 'sub' : 'imul', dst: preg('rax'), src: preg('rcx') }, 'compute');
              if (operator === '*') { used.range = true; emit({ op: 'j', cond: 'o', target: traps.range }, 'check'); }
              rangeCheck();
            }
          }
          store(instruction.dest, 'rax');
          break;
        }
        case 'print': {
          const type = instruction.value.kind === 'constant' ? (typeof instruction.value.value === 'boolean' ? 'bool' : 'int') : types.get(instruction.value.name);
          load('rdi', instruction.value, 'abi');
          emit({ op: 'call', target: type === 'bool' ? '__mc_print_bool' : '__mc_print_int' }, 'abi');
          break;
        }
        case 'branch':
          load('rax', instruction.condition);
          emit({ op: 'test', left: preg('rax'), right: preg('rax') }, 'control');
          emit({ op: 'j', cond: 'e', target: local(instruction.target) }, 'control');
          break;
        case 'jump':
          emit({ op: 'jmp', target: local(instruction.target) }, 'control');
          break;
        case 'call': {
          instruction.args.forEach((arg, position) => load(ARGUMENT_REGISTERS[position], arg, 'abi'));
          const callee = labels.get(instruction.name)!;
          const tail = tails.get(index);
          if (tail) {
            epilogue();
            emit({ op: 'jmp', target: callee }, 'abi', T('尾调用：栈帧已拆掉，直接跳过去；{#0} 的 ret 会直接回到 {#1} 的调用者', callee, label));
            index = tail.end!;
            break;
          }
          emit({ op: 'call', target: callee }, 'abi');
          if (instruction.dest) store(instruction.dest, 'rax');
          break;
        }
        case 'return':
          load('rax', instruction.value, 'abi');
          epilogue();
          emit({ op: 'ret' }, 'abi');
          break;
      }
    }
    origin = -1;
    if (name === MAIN_FUNCTION) {
      epilogue();
      emit({ op: 'ret' }, 'abi');
    }
    for (const [kind, number] of [['div', 1], ['range', 2]] as const) {
      if (!used[kind]) continue;
      code.push({ op: 'label', name: traps[kind], origin: -1, role: 'check' });
      // A leaf has no frame, so rsp is 8 off the 16-byte boundary a call needs; this path never returns.
      if (red) emit({ op: 'subsp', amount: 8 }, 'check', T('只在报错出口对齐 rsp'));
      emit({ op: 'mov', dst: preg('rdi'), src: imm(BigInt(number)) }, 'check', T('错误码作为第一个参数'));
      emit({ op: 'call', target: '__mc_trap' }, 'check', T('运行时报告错误并终止，不返回'));
    }
    ranges[name] = [start, code.length];
  }
  return { code, ranges };
}

/** Why the order may change, or the first reason why it may not. */
function planMessage(plan: AccumulatorPlan, program: PProgram): string {
  const { fn, operator, checks, disturbance } = plan;
  const start = T('{#0} 要改成循环，得换一个次序来算：原来从最里层往外算，加了累积参数以后从最外层往里算。数学上结果一样，可这里的整数超出范围就报错，中间结果不同，报不报错也可能不同。', fn);
  if (plan.conflict) return start + T('{#0} 里有的调用剩下加法，有的剩下乘法，一个累积参数只能攒一种，不改。', fn);
  if (disturbance) {
    const item = textOf(program.get(disturbance.fn)!.code[disturbance.index]);
    return start + (disturbance.why === 'print'
      ? T('{#0} 里有打印（{#1}）：换了次序，溢出可能在另一次打印之前就报出来，输出会变，所以不改。', displayName(disturbance.fn), item)
      : T('{#0} 里的除法（{#1}）可能除以 0：换了次序，先报的可能是溢出，错误会变，所以不改。', displayName(disturbance.fn), item));
  }
  const bad = checks.find((check) => !check.ok);
  const least = identityOf(operator);
  if (bad) {
    const name = operandName(bad.operand);
    return start + (operator === '*'
      ? T('改之前要证明每个乘数都至少是 1，这样每个中间结果都不超过最后的积。{#0} 的范围是 {#1}，证明不了至少是 {#2}，所以不改。', name, rangeText(bad.range), least)
      : T('改之前要证明每个加数都不是负数，这样每个中间结果都不超过最后的和。{#0} 的范围是 {#1}，证明不了至少是 {#2}，所以不改。', name, rangeText(bad.range), least));
  }
  return start + (operator === '*'
    ? T('把整个程序里各变量的范围算出来，每个乘数都至少是 1：两种次序的中间结果都不超过最后的积，要溢出就都溢出，要不溢出就都不溢出。可以改。')
    : T('把整个程序里各变量的范围算出来，每个加数都不是负数：两种次序的中间结果都不超过最后的和，要溢出就都溢出，要不溢出就都不溢出。可以改。'));
}
/** The two ends of an int are written as words; nobody reads them as numbers. */
export function rangeText([low, high]: [number, number]): string {
  if (low === high) return String(low);
  return T('{#0} 到 {#1}', low === -Number.MAX_SAFE_INTEGER ? T('最小整数') : low, high === Number.MAX_SAFE_INTEGER ? T('最大整数') : high);
}

function machineRun(emitted: Emitted, labels: Map<string, string>): MachineVersion {
  const execution = runX64(emitted.code, { record: false, budget: MAX_X64_BUDGET, depthLimit: MAX_CALL_DEPTH, entries: [...labels.values()] });
  return { ...emitted, execution };
}

const chain = (values: (number | string)[]) => values.join(' → ');

export function analyzeTailCallProgram(program: CallProgram): TailCallAnalysis {
  const lowered = lowerProgram(program);
  const sites = findCallSites(lowered);
  const frames: TailFrame[] = [];
  let traceTruncated = false;
  const push = (frame: TailFrame) => {
    if (frames.length >= MAX_FRAMES - 2) { traceTruncated = true; return; }
    frames.push(frame);
  };
  push({ kind: 'initial', message: T('从实验 16 的函数程序出发，按实验 23 的办法降成三地址 IR：{#0} 个函数，{#1} 处调用。先逐个判断调用是不是函数做的最后一件事，再把尾递归改成循环，最后生成两版 x86-64 机器代码。', lowered.size - 1, sites.length) });
  sites.forEach((site, index) => push({ kind: 'site', site: index, message: site.reason }));

  // A recursion with only + or only * left to do needs an accumulator, and a proof that the order may change.
  const tailReturns = (name: string) => new Set(sites.flatMap((site) => (site.fn === name && site.kind === 'self' ? [site.end!] : [])));
  const candidates = [...lowered.keys()].filter((name) => sites.some((site) => site.fn === name && site.kind === 'accumulate'));
  const ranges = candidates.length ? programRanges(lowered, program) : undefined;
  const plans = candidates.map((name) => planAccumulator(lowered, ranges!, name, tailReturns(name))!);
  plans.forEach((plan, index) => push({ kind: 'prove', plan: index, message: planMessage(plan, lowered) }));

  // Tail recursion becomes a loop in the IR itself.
  const rewritten: PProgram = new Map();
  const marks: Record<string, number[]> = {};
  const rewrites: Rewrite[] = [];
  for (const [name, fn] of lowered) {
    const own = sites.filter((site) => site.fn === name && site.kind === 'self');
    const plan = plans.find((item) => item.fn === name && item.accepted);
    if (!own.length && !plan) { rewritten.set(name, fn); continue; }
    const result = eliminate(fn, own, plan);
    rewritten.set(name, result.fn);
    marks[name] = result.marks;
    rewrites.push({
      fn: name, sites: own.length + (plan?.sites.length ?? 0), moves: result.moves, temporaries: result.temporaries,
      ...(plan ? { accumulator: { sites: plan.sites.length, updates: result.updates, returns: result.returns } } : {}),
    });
    const copies = result.moves.map((moves) => moves.join('; ') || T('（实参就是形参本身，不用复制）')).join(T('；另一处：'));
    if (plan) {
      push({
        kind: 'rewrite', fn: name,
        message: T('{#0} 加一个累积参数 {#1}：进函数时先写 {#2}，再放标签 {#3}。{#4} 处调用自己的地方改成先算 {#5}，再把实参赋给形参（{#6}），然后 goto {#3}。别的 return 都要把 {#1} 算进去：{#7}。', name, ACCUMULATOR, `${ACCUMULATOR} = ${identityOf(plan.operator)}`, START_LABEL, plan.sites.length, result.updates.join('; '), copies, result.returns.join('; ')) +
          (own.length ? T('另有 {#0} 处本来就是尾递归，{#1} 不变，直接跳回去。', own.length, ACCUMULATOR) : ''),
      });
      continue;
    }
    push({
      kind: 'rewrite', fn: name,
      message: result.temporaries.length
        ? T('{#0} 有 {#1} 处尾递归。在开头加标签 {#2}；每处调用改成先把实参赋给形参，再 goto {#2}。实参里读到了马上要被改写的形参，像实验 15 的并行复制一样，先把旧值存进临时变量 {#3}：{#4}。', name, own.length, START_LABEL, result.temporaries.join(T('、')), copies)
        : T('{#0} 有 {#1} 处尾递归。在开头加标签 {#2}；每处调用改成先把实参赋给形参，再 goto {#2}：{#3}。形参就地更新，不再建新的栈帧。', name, own.length, START_LABEL, copies),
    });
  }
  if (!rewrites.length) push({ kind: 'rewrite', message: T('没有能改成循环的调用，IR 保持不变。') });

  // Machine code: every call keeps a frame, versus leaf functions without frames and tail calls as jumps.
  const order = [MAIN_FUNCTION, ...[...lowered.keys()].filter((name) => name !== MAIN_FUNCTION)];
  const labels = functionLabels(order);
  const wide = [...lowered.values()].find((fn) => fn.params.length > ARGUMENT_REGISTERS.length);
  let machine: TailCallAnalysis['machine'];
  let machineIssue: string | undefined;
  if (wide) machineIssue = T('{#0} 有 {#1} 个形参，超过 System V 用寄存器传递的 6 个；本页的 x86-64 只用寄存器传参，跳过两版机器代码。', wide.name, wide.params.length);
  else {
    const baseline = emitProgram(lowered, program, labels, false);
    const optimized = emitProgram(rewritten, program, labels, true);
    if (baseline.code.length > MAX_MACHINE || optimized.code.length > MAX_MACHINE)
      machineIssue = T('机器代码超过 {#0} 条，跳过两版机器代码。', MAX_MACHINE);
    else machine = { baseline: machineRun(baseline, labels), optimized: machineRun(optimized, labels) };
  }

  const tailJumps = findCallSites(rewritten).filter((site) => site.kind === 'sibling');
  const layouts: FunctionLayout[] = order.map((name) => {
    const fn = rewritten.get(name)!;
    const slots = variablesOf(fn).length;
    const frameSize = align16(slots * 8);
    const calls = [...new Set(fn.code.flatMap((instruction) => (instruction.op === 'call' ? [instruction.name] : [])))];
    const prints = fn.code.some((instruction) => instruction.op === 'print');
    const leaf = !calls.length && !prints;
    const redZone = leaf && slots * 8 <= RED_ZONE;
    const jumps = tailJumps.filter((site) => site.fn === name).length;
    const becameLeaf = leaf && lowered.get(name)!.code.some((instruction) => instruction.op === 'call');
    const shown = displayName(name);
    const does = [...calls.map((callee) => T('调用 {#0}', displayName(callee))), ...(prints ? [T('打印')] : [])].join(T('、'));
    const message = redZone
      ? (becameLeaf ? (plans.some((plan) => plan.fn === name && plan.accepted) ? T('{#0} 加上累积参数、改成循环以后，它不再调用任何函数，也不打印，成了叶子函数。', shown) : T('{#0} 的尾递归改成循环以后，它不再调用任何函数，也不打印，成了叶子函数。', shown)) : T('{#0} 不调用任何函数，也不打印，是叶子函数。', shown)) +
        T('它的 {#0} 个变量共 {#1} 字节，放得进 rsp 下方 {#2} 字节的 red zone：不用 push rbp，也不用移动 rsp，序曲和尾声都省掉，每次调用少执行 {#3} 条指令。', slots, slots * 8, RED_ZONE, framed(frameSize))
      : leaf
        ? T('{#0} 是叶子函数，可它的 {#1} 个变量要 {#2} 字节，超过 red zone 的 {#3} 字节，仍然建栈帧。', shown, slots, slots * 8, RED_ZONE)
        : T('{#0} 会{#1}，不是叶子函数：call 会把返回地址压到 rsp 下方，盖掉 red zone 里的值，所以要建栈帧：push rbp、mov rbp, rsp、sub rsp, {#2}，返回前再拆掉。', shown, does, frameSize) +
          (jumps ? T('它有 {#0} 处尾调用：先拆掉栈帧，再 jmp 到被调函数，不用 call。', jumps) : '');
    return {
      fn: name, label: labels.get(name)!, leaf, slots, frameSize, redZone, tailJumps: jumps,
      frameOps: [framed(align16(variablesOf(lowered.get(name)!).length * 8)), redZone ? 0 : framed(frameSize)],
      calls, prints, becameLeaf, message,
    };
  });
  for (const layout of layouts) push({ kind: 'layout', fn: layout.fn, message: layout.message });

  const vm = executeFunctions(program);
  // The function VM reports only a message; the position is not compared.
  const base = { output: vm.output, halted: vm.halted, limited: vm.limited, error: vm.error ? { message: vm.error, pc: 0 } : undefined };
  const fromIr = (id: RunId, execution: PExecution): TailRun => ({
    id, output: execution.output, halted: execution.halted, limited: execution.limited, error: execution.error,
    executed: execution.executed, calls: execution.calls, maxDepth: execution.maxDepth, outcome: compareExecutions(base, execution),
  });
  const fromMachine = (id: RunId, version: MachineVersion): TailRun => {
    const { execution } = version;
    return {
      id, output: execution.output, halted: execution.halted, limited: execution.limited, error: execution.error, fault: execution.fault,
      executed: execution.executed, calls: execution.userCalls, maxDepth: execution.maxDepth, stackBytes: execution.stackBytes,
      frameOps: execution.roles.frame ?? 0, outcome: execution.fault ? 'different' : compareExecutions(base, execution),
    };
  };
  const skipped = (id: RunId): TailRun => ({ id, output: [], halted: false, limited: false, executed: 0, calls: 0, maxDepth: 0, outcome: 'skipped' });
  const runs: TailRun[] = [
    { id: 'vm', ...base, executed: vm.executed, calls: vm.calls, maxDepth: vm.maxDepth, outcome: 'base' },
    fromIr('ir', runProgram(lowered)),
    fromIr('tre', runProgram(rewritten)),
    machine ? fromMachine('x64', machine.baseline) : skipped('x64'),
    machine ? fromMachine('x64opt', machine.optimized) : skipped('x64opt'),
  ];
  // Refused rewrites are carried out anyway, one function at a time, to show what the proof protects from.
  const forced: ForcedRun[] = plans.filter((plan) => !plan.accepted && !plan.conflict).map((plan) => {
    const fn = lowered.get(plan.fn)!;
    const own = sites.filter((site) => site.fn === plan.fn && site.kind === 'self');
    const execution = runProgram(new Map(rewritten).set(plan.fn, eliminate(fn, own, plan).fn));
    return { fn: plan.fn, output: execution.output, error: execution.error?.message, limited: execution.limited, same: compareExecutions(base, execution) !== 'different' };
  });
  const ran = runs.filter((run) => run.outcome !== 'skipped');
  push({
    kind: 'execute',
    message: T('{#0} 个版本都实际执行。调用：{#1} 次；最深：{#2} 层；执行：{#3} 步。', ran.length, chain(ran.map((run) => run.calls)), chain(ran.map((run) => run.maxDepth)), chain(ran.map((run) => run.executed))) +
      (machine ? T('两版机器代码里栈帧指令分别执行 {#0} 条和 {#1} 条，栈最深用到 {#2} 字节和 {#3} 字节。', machine.baseline.execution.roles.frame ?? 0, machine.optimized.execution.roles.frame ?? 0, machine.baseline.execution.stackBytes, machine.optimized.execution.stackBytes) : machineIssue ?? ''),
  });
  frames.push({
    kind: 'complete',
    message: runs.some((run) => run.outcome === 'different')
      ? T('发现行为差异，见下表。')
      : runs.some((run) => run.outcome === 'unknown')
        ? T('有版本达到步数或调用深度上限，只能对照已经产生的输出，不判定行为一致。')
        : T('每个版本的输出和错误都与实验 16 的函数字节码 VM 一致。'),
  });
  return { program, lowered, rewritten, marks, sites, plans, forced, rewrites, layouts, machine, machineIssue, runs, frames, traceTruncated };
}

export function analyzeTailCalls(source: string) {
  try {
    const program = compileFunctions(source);
    return { ok: true as const, analysis: analyzeTailCallProgram(program) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}

export { machineText, textOf as irText };
export const countSites = (analysis: Pick<TailCallAnalysis, 'sites'>, kind: SiteKind) => analysis.sites.filter((site) => site.kind === kind).length;
