import { T, sentences } from '../i18n';
import { CompileError } from './model';
import {
  CO_LIMITS, CO_MAIN, CoStop, NO_VALUE, TOO_DEEP, TOO_LONG, TOO_MANY, TOO_MUCH_OUTPUT,
  coArithmetic, coText, defOf, lowerCoroutines, parseCoroutines, runReference, usesOf,
  type CoFunction, type CoInstruction, type CoOp, type CoOperand, type CoOutcome, type CoProgram,
} from './colang';

// Lab 58: what happens to the variables of a function that stops halfway. The same three-address code
// runs six times: with a stack of its own per coroutine, and as a state machine whose frame holds all
// registers, only the live ones, the live ones in shared slots, and the live ones without storing a
// value twice. The sixth version computes liveness in a single backward pass and forgets the loop.

export const CO_VERSIONS = ['stack', 'all', 'live', 'share', 'once', 'careless'] as const;
export type CoVersionId = (typeof CO_VERSIONS)[number];
export function coVersionName(id: CoVersionId): string {
  switch (id) {
    case 'stack': return T('各有自己的栈');
    case 'all': return T('整帧搬走');
    case 'live': return T('只存还要用的');
    case 'share': return T('合用格子');
    case 'once': return T('没变就不再存');
    case 'careless': return T('活跃性只扫一遍（故意写错）');
  }
}

/* ---------------------------------------------------------------- liveness */

const isLabel = (inst: CoOp) => inst.op === 'label';
/** Where control can go after each instruction. */
export function successors(code: CoInstruction[]): number[][] {
  const labels = new Map(code.flatMap((inst, index) => (inst.op === 'label' ? [[inst.name, index] as const] : [])));
  return code.map((inst, index) => {
    if (inst.op === 'finish') return [];
    if (inst.op === 'goto') return [labels.get(inst.target)!];
    return inst.op === 'unless' ? [index + 1, labels.get(inst.target)!] : [index + 1];
  });
}
/** Registers whose value is still needed before each instruction, and how many passes that took. */
export function liveBefore(code: CoInstruction[], once = false): { before: Set<string>[]; passes: number } {
  const next = successors(code);
  const before = code.map(() => new Set<string>());
  let passes = 0;
  for (let changed = true; changed; ) {
    changed = false;
    passes++;
    for (let index = code.length - 1; index >= 0; index--) {
      const live = new Set(next[index].flatMap((target) => [...before[target]]));
      const defined = defOf(code[index]);
      if (defined) live.delete(defined);
      usesOf(code[index]).forEach((name) => live.add(name));
      if (live.size !== before[index].size) {
        before[index] = live;
        changed = true;
      }
    }
    if (once) break;
  }
  return { before, passes };
}

/** One place where the coroutine can be left. Point 0 is the start, before the first instruction. */
export interface SuspensionPoint {
  id: number;
  /** Index of the `yield`; −1 for the start. */
  index: number;
  live: string[];
  /** What the version with a single pass keeps. */
  hasty: string[];
}
export interface KeptReason {
  name: string;
  /** Instruction that reads the value, for a register that has to be kept. */
  use?: number;
  /** The way to that instruction goes back to the head of a loop. */
  loops?: boolean;
  /** For a register that is dropped: it is written before it is read again, or never read again. */
  dropped?: 'rewritten' | 'unused';
}

function pointsOf(fn: CoFunction): SuspensionPoint[] {
  const exact = liveBefore(fn.code).before;
  const hasty = liveBefore(fn.code, true).before;
  const kept = (before: Set<string>[], index: number) => {
    if (index < 0) return fn.params.filter((name) => before[0].has(name));
    // What the caller sends arrives after the coroutine wakes up, so it is not kept.
    const received = defOf(fn.code[index]);
    return fn.registers.filter((name) => name !== received && before[index + 1].has(name));
  };
  const places = [-1, ...fn.code.flatMap((inst, index) => (inst.op === 'yield' ? [index] : []))];
  return places
    .map((index) => ({ id: index < 0 ? 0 : (fn.code[index] as Extract<CoOp, { op: 'yield' }>).id, index, live: kept(exact, index), hasty: kept(hasty, index) }))
    .sort((a, b) => a.id - b.id);
}
/** Follows the code from a suspension point to the nearest instruction that reads or writes the register. */
export function reasonFor(fn: CoFunction, point: SuspensionPoint, name: string): KeptReason {
  const next = successors(fn.code);
  const first = point.index < 0 ? 0 : point.index + 1;
  if (point.index >= 0 && defOf(fn.code[point.index]) === name) return { name, dropped: 'rewritten' };
  const seen = new Set([first]);
  const queue: { at: number; loops: boolean }[] = [{ at: first, loops: false }];
  let rewritten = false;
  let use: KeptReason | undefined;
  for (let item = queue.shift(); item && !use; item = queue.shift()) {
    const inst = fn.code[item.at];
    if (usesOf(inst).includes(name)) use = { name, use: item.at, loops: item.loops };
    else if (defOf(inst) === name) rewritten = true;
    else {
      for (const target of next[item.at]) {
        if (seen.has(target)) continue;
        seen.add(target);
        queue.push({ at: target, loops: item.loops || target <= item.at });
      }
    }
  }
  return use ?? { name, dropped: rewritten ? 'rewritten' : 'unused' };
}

/* ------------------------------------------------------------------- slots */

export interface FrameLayout {
  /** Slot of every register that is ever kept. */
  slotOf: Map<string, number>;
  /** Registers that use each slot. */
  slots: string[][];
}
function ownSlots(names: string[]): FrameLayout {
  return { slotOf: new Map(names.map((name, slot) => [name, slot])), slots: names.map((name) => [name]) };
}
/** Two registers clash when both have to survive the same suspension; the rest may share a slot. */
function sharedSlots(names: string[], points: SuspensionPoint[]): FrameLayout {
  const slotOf = new Map<string, number>();
  const slots: string[][] = [];
  for (const name of names) {
    const clash = new Set(points.filter((point) => point.live.includes(name)).flatMap((point) => point.live));
    let slot = slots.findIndex((users) => !users.some((user) => clash.has(user)));
    if (slot < 0) slot = slots.push([]) - 1;
    slots[slot].push(name);
    slotOf.set(name, slot);
  }
  return { slotOf, slots };
}

/* ----------------------------------------------------------- state machine */

export type MachineOp =
  | CoOp
  | { op: 'dispatch' }
  | { op: 'load'; to: string; slot: number }
  | { op: 'save'; slot: number; from: string }
  | { op: 'state'; id: number }
  | { op: 'suspend'; from: CoOperand; id: number }
  | { op: 'receive'; to: string };
export type MachineInstruction = MachineOp & { start: number; end: number };
export interface StateMachine {
  code: MachineInstruction[];
  layout: FrameLayout;
  /** Parameters written into the frame when the coroutine is created. */
  arriving: string[];
  /** Registers each suspension point stores and loads again. */
  points: { id: number; saved: string[]; skipped: string[]; loaded: string[] }[];
}
const entryLabel = (id: number) => `S${id}`;
export function machineText(inst: MachineOp, points = 0): string {
  switch (inst.op) {
    case 'dispatch': return `switch state { ${Array.from({ length: points + 1 }, (_, id) => `${id} → ${entryLabel(id)}`).join(', ')} }`;
    case 'load': return `${inst.to} = frame[${inst.slot}]`;
    case 'save': return `frame[${inst.slot}] = ${inst.from}`;
    case 'state': return `state = ${inst.id}`;
    case 'suspend': return `return ${inst.from}`;
    case 'receive': return `${inst.to} = sent`;
    default: return coText(inst);
  }
}

/**
 * Registers whose slot already holds their value, before each instruction: true on every path. After a
 * suspension these are exactly the registers it kept, so a slot that changed hands is never trusted.
 */
function alreadyStored(fn: CoFunction, points: SuspensionPoint[]): Set<string>[] {
  const next = successors(fn.code);
  const before: (Set<string> | undefined)[] = fn.code.map(() => undefined);
  before[0] = new Set(points[0].live);
  for (let changed = true; changed; ) {
    changed = false;
    fn.code.forEach((inst, index) => {
      const facts = before[index];
      if (!facts) return;
      let after: Set<string>;
      if (inst.op === 'yield') after = new Set(points[inst.id].live); // stored or skipped, then loaded again
      else {
        after = new Set(facts);
        const defined = defOf(inst);
        if (defined) after.delete(defined);
      }
      for (const target of next[index]) {
        const known = before[target];
        const merged = known ? new Set([...known].filter((name) => after.has(name))) : after;
        if (!known || merged.size !== known.size) {
          before[target] = merged;
          changed = true;
        }
      }
    });
  }
  return before.map((facts) => facts ?? new Set());
}

export function buildMachine(fn: CoFunction, points: SuspensionPoint[], version: Exclude<CoVersionId, 'stack'>): StateMachine {
  const kept = (point: SuspensionPoint) =>
    version === 'all' ? (point.id ? fn.registers : fn.params) : version === 'careless' ? point.hasty : point.live;
  const everKept = fn.registers.filter((name) => points.some((point) => kept(point).includes(name)));
  const layout = version === 'share' || version === 'once' ? sharedSlots(everKept, points) : ownSlots(everKept);
  const stored = version === 'once' ? alreadyStored(fn, points) : undefined;
  const code: MachineInstruction[] = [];
  const summary: StateMachine['points'] = [{ id: 0, saved: [], skipped: [], loaded: kept(points[0]) }];
  const at0 = { start: fn.code[0].start, end: fn.code[0].start };
  const push = (at: { start: number; end: number }, op: MachineOp) => code.push({ ...op, start: at.start, end: at.end });
  const enter = (at: { start: number; end: number }, id: number, loaded: string[]) => {
    push(at, { op: 'label', name: entryLabel(id) });
    loaded.forEach((name) => push(at, { op: 'load', to: name, slot: layout.slotOf.get(name)! }));
  };
  push(at0, { op: 'dispatch' });
  enter(at0, 0, kept(points[0]));
  fn.code.forEach((inst, index) => {
    if (inst.op !== 'yield') {
      push(inst, inst);
      return;
    }
    const names = kept(points[inst.id]);
    const skipped = stored ? names.filter((name) => stored[index].has(name)) : [];
    const saved = names.filter((name) => !skipped.includes(name));
    saved.forEach((name) => push(inst, { op: 'save', slot: layout.slotOf.get(name)!, from: name }));
    push(inst, { op: 'state', id: inst.id });
    push(inst, { op: 'suspend', from: inst.from, id: inst.id });
    enter(inst, inst.id, names);
    if (inst.to) push(inst, { op: 'receive', to: inst.to });
    summary.push({ id: inst.id, saved, skipped, loaded: names });
  });
  return { code, layout, arriving: kept(points[0]), points: summary.sort((a, b) => a.id - b.id) };
}

/* --------------------------------------------------------------- execution */

interface Coroutine {
  id: number;
  fn: string;
  args: string;
  /** Resumption point; undefined once it has finished. */
  state?: number;
  running: boolean;
  /** Who resumed it last: 0 is the main program. */
  by: number;
  /** Only the version with its own stack keeps these between two resumptions. */
  registers: Map<string, Cell>;
  frame: (Cell | undefined)[];
  value?: number;
}
type Cell = number | Coroutine;
export const cellText = (cell: Cell | undefined): string => (cell === undefined ? '' : typeof cell === 'number' ? String(cell) : `#${cell.id}`);

export interface CoSnapshot {
  id: number;
  fn: string;
  args: string;
  state?: number;
  running: boolean;
  frame: string[];
}
export interface CoEvent {
  kind: 'create' | 'resume' | 'suspend' | 'finish';
  id: number;
  /** Who resumes it: 0 is the main program. */
  by: number;
  state: number;
  /** Registers loaded from, or stored into, the frame, with their values. */
  moved: { name: string; text: string }[];
  skipped: string[];
  sent?: number;
  value?: number;
  coroutines: CoSnapshot[];
  /** Items printed so far. */
  printed: number;
}
export interface CoRun extends CoOutcome {
  id: CoVersionId;
  /** Instructions executed, including what the state machine adds. */
  instructions: number;
  stores: number;
  loads: number;
  resumes: number;
  /** Resumptions made by the main program itself. */
  fromMain: number;
  created: number;
  /** Most frame slots held by unfinished coroutines at the same time. */
  peak: number;
  /** A register that was read although nobody had kept it. */
  lost?: { name: string; fn: string };
  events: CoEvent[];
  /** Events that did not fit into the trace. */
  hidden: number;
}
export const TRACE_LIMIT = 40;

function execute(program: CoProgram, machines: Map<string, StateMachine> | undefined, id: CoVersionId, trace = false): CoRun {
  const run: CoRun = { id, output: [], instructions: 0, stores: 0, loads: 0, resumes: 0, fromMain: 0, created: 0, peak: 0, events: [], hidden: 0 };
  const alive: Coroutine[] = [];
  let work = 0;
  let depth = 0;
  let held = 0;
  const jumps = new Map<string, Map<string, number>>();
  const codeOf = (name: string): MachineInstruction[] =>
    name === CO_MAIN ? program.main.code : machines ? machines.get(name)!.code : program.functions.get(name)!.code;
  const labelsOf = (name: string) => {
    let labels = jumps.get(name);
    if (!labels) jumps.set(name, (labels = new Map(codeOf(name).flatMap((inst, index) => (inst.op === 'label' ? [[inst.name, index] as const] : [])))));
    return labels;
  };
  const slotsOf = (name: string) => (machines ? machines.get(name)!.layout.slots.length : program.functions.get(name)!.registers.length);
  const record = (event: Omit<CoEvent, 'coroutines' | 'printed'>) => {
    if (!trace) return;
    if (run.events.length === TRACE_LIMIT) {
      run.hidden++;
      return;
    }
    run.events.push({
      ...event, printed: run.output.length,
      coroutines: alive.map((co) => ({ id: co.id, fn: co.fn, args: co.args, state: co.state, running: co.running, frame: co.frame.map(cellText) })),
    });
  };

  /** Runs one activation until it yields (true) or ends (false). `resumeAt` is only used with own stacks. */
  function activation(name: string, registers: Map<string, Cell>, co?: Coroutine, sent = 0, resumeAt = 0): boolean {
    const code = codeOf(name);
    const labels = labelsOf(name);
    let saved: CoEvent['moved'] = [];
    const read = (inst: MachineInstruction, operand: CoOperand): Cell => {
      if (typeof operand === 'number') return operand;
      const cell = registers.get(operand);
      if (cell !== undefined) return cell;
      run.lost = { name: operand, fn: name };
      throw new CoStop(T('{#0} 恢复以后读 {#1}，可是挂起时没有存它。', name, operand), inst);
    };
    const integer = (inst: MachineInstruction, operand: CoOperand) => read(inst, operand) as number;
    for (let pc = resumeAt; ; pc++) {
      const inst = code[pc];
      if (inst.op === 'label') continue;
      run.instructions++;
      // Only what the source program asks for counts against the limit, so every version stops at the same place.
      if (inst.op !== 'dispatch' && inst.op !== 'load' && inst.op !== 'save' && inst.op !== 'state' && inst.op !== 'receive' && ++work > CO_LIMITS.work)
        throw new CoStop(TOO_LONG(), inst, true);
      switch (inst.op) {
        case 'copy': registers.set(inst.to, read(inst, inst.from)); break;
        case 'binary': {
          const a = integer(inst, inst.a);
          const b = integer(inst, inst.b);
          try {
            registers.set(inst.to, coArithmetic(inst.operator, a, b));
          } catch (error) {
            throw new CoStop((error as Error).message, inst);
          }
          break;
        }
        case 'create': {
          const args = inst.args.map((arg) => read(inst, arg));
          if (run.created === CO_LIMITS.coroutines) throw new CoStop(TOO_MANY(), inst, true);
          const callee = program.functions.get(inst.callee)!;
          const made: Coroutine = { id: ++run.created, fn: inst.callee, args: args.map(cellText).join(', '), state: 0, running: false, by: 0, registers: new Map(), frame: [] };
          if (machines) {
            const { arriving, layout } = machines.get(inst.callee)!;
            made.frame = layout.slots.map(() => undefined);
            for (const param of arriving) made.frame[layout.slotOf.get(param)!] = args[callee.params.indexOf(param)];
            run.stores += arriving.length;
          } else callee.params.forEach((param, index) => made.registers.set(param, args[index]));
          alive.push(made);
          held += slotsOf(inst.callee);
          run.peak = Math.max(run.peak, held);
          registers.set(inst.to, made);
          record({
            kind: 'create', id: made.id, by: co?.id ?? 0, state: 0, skipped: [],
            moved: machines ? machines.get(inst.callee)!.arriving.map((param) => ({ name: param, text: cellText(args[callee.params.indexOf(param)]) })) : [],
          });
          break;
        }
        case 'resume': {
          const target = read(inst, inst.gen) as Coroutine;
          const given = inst.sent === undefined ? 0 : integer(inst, inst.sent);
          run.resumes++;
          if (!co) run.fromMain++;
          let more = false;
          if (target.state !== undefined) {
            if (++depth > CO_LIMITS.depth) throw new CoStop(TOO_DEEP(), inst, true);
            target.running = true;
            target.by = co?.id ?? 0;
            target.value = undefined;
            const start = machines || !target.state ? 0 : program.functions.get(target.fn)!.code.findIndex((item) => item.op === 'yield' && item.id === target.state);
            more = activation(target.fn, machines ? new Map() : target.registers, target, given, start);
            depth--;
          }
          if (inst.to) registers.set(inst.to, more ? 1 : 0);
          break;
        }
        case 'value': {
          const { value } = read(inst, inst.gen) as Coroutine;
          if (value === undefined) throw new CoStop(NO_VALUE(), inst);
          registers.set(inst.to, value);
          break;
        }
        case 'print':
          if (run.output.length === CO_LIMITS.prints) throw new CoStop(TOO_MUCH_OUTPUT(), inst, true);
          run.output.push(integer(inst, inst.from));
          break;
        case 'goto': pc = labels.get(inst.target)!; break;
        case 'unless': if (!integer(inst, inst.from)) pc = labels.get(inst.target)!; break;
        case 'finish':
          if (co) {
            co.state = undefined;
            co.running = false;
            co.registers.clear();
            co.frame = [];
            held -= slotsOf(name);
            record({ kind: 'finish', id: co.id, by: co.by, state: 0, moved: [], skipped: [] });
          }
          return false;

        /* A coroutine with its own stack: the registers simply stay where they are. */
        case 'yield':
          if (co!.state === inst.id && resumeAt === pc) {
            // Waking up at the very `yield` it stopped at: only the sent value is new, and this is not a second execution.
            resumeAt = -1;
            run.instructions--;
            work--;
            if (inst.to) registers.set(inst.to, sent);
            break;
          }
          co!.value = integer(inst, inst.from);
          co!.state = inst.id;
          co!.running = false;
          return true;

        /* The state machine: a fresh set of registers every time, so everything has to come from the frame. */
        case 'dispatch':
          pc = labels.get(entryLabel(co!.state!))!;
          record({
            kind: 'resume', id: co!.id, by: co!.by, state: co!.state!, skipped: [], sent,
            moved: machines!.get(name)!.points[co!.state!].loaded.map((item) => ({ name: item, text: cellText(co!.frame[machines!.get(name)!.layout.slotOf.get(item)!]) })),
          });
          break;
        case 'load': {
          run.loads++;
          const cell = co!.frame[inst.slot];
          if (cell !== undefined) registers.set(inst.to, cell);
          break;
        }
        case 'save':
          run.stores++;
          co!.frame[inst.slot] = registers.get(inst.from);
          saved.push({ name: inst.from, text: cellText(registers.get(inst.from)) });
          break;
        case 'state': co!.state = inst.id; break;
        case 'suspend':
          co!.value = integer(inst, inst.from);
          co!.running = false;
          record({ kind: 'suspend', id: co!.id, by: co!.by, state: inst.id, moved: saved, skipped: machines!.get(name)!.points[inst.id].skipped, value: co!.value });
          saved = [];
          return true;
        case 'receive': registers.set(inst.to, sent); break;
      }
    }
  }
  try {
    activation(CO_MAIN, new Map());
  } catch (error) {
    if (!(error instanceof CoStop)) throw error;
    run.error = error.message;
    if (error.limit) run.limited = true;
  }
  return run;
}

/* ---------------------------------------------------------------- analysis */

export interface CoFunctionAnalysis {
  fn: CoFunction;
  points: SuspensionPoint[];
  /** For every point, what happens to each register, in the order of `fn.registers`. */
  reasons: KeptReason[][];
  /** Backward passes until liveness stops changing; the last one only confirms it. */
  passes: number;
  machines: Record<Exclude<CoVersionId, 'stack'>, StateMachine>;
  /** Most registers that have to survive the same suspension: no layout can have fewer slots. */
  most: number;
}
export type CoFrameKind = 'code' | 'stack' | 'machine' | 'live' | 'share' | 'once' | 'event' | 'careless' | 'complete';
export interface CoFrame {
  kind: CoFrameKind;
  /** Name of the gen function this step is about. */
  fn: string;
  point?: number;
  event?: number;
  message: string;
}
export interface CoAnalysis {
  program: CoProgram;
  functions: CoFunctionAnalysis[];
  runs: CoRun[];
  reference: ReturnType<typeof runReference>;
  frames: CoFrame[];
}

const list = (names: string[]) => names.join(T('、'));
export const actorName = (id: number) => (id ? `#${id}` : T('主程序'));

function analyzeFunction(fn: CoFunction): CoFunctionAnalysis {
  const points = pointsOf(fn);
  const machine = (version: Exclude<CoVersionId, 'stack'>) => buildMachine(fn, points, version);
  return {
    fn, points,
    reasons: points.map((point) => (point.id ? fn.registers : fn.params).map((name) => reasonFor(fn, point, name))),
    passes: liveBefore(fn.code).passes,
    machines: { all: machine('all'), live: machine('live'), share: machine('share'), once: machine('once'), careless: machine('careless') },
    most: Math.max(...points.map((point) => point.live.length)),
  };
}

function eventMessage(event: CoEvent, analysis: CoFunctionAnalysis): string {
  const moved = list(event.moved.map(({ name, text }) => `${name} = ${text}`));
  const { fn, args } = event.coroutines.find((co) => co.id === event.id)!;
  switch (event.kind) {
    case 'create':
      return sentences([
        T('{#0}创建协程 #{#1}：{#2}。', actorName(event.by), event.id, `${fn}(${args})`),
        moved ? T('函数体一条也没执行，只把 {#0} 存进帧里，状态是 0。', moved) : T('函数体一条也没执行，也没有要存的形参，状态是 0。'),
      ]);
    case 'resume': {
      const wakes = event.state ? analysis.fn.code[analysis.points[event.state].index] : undefined;
      return sentences([
        T('{#0}恢复 #{#1}：状态是 {#2}，跳到 S{#2}。', actorName(event.by), event.id, event.state),
        moved ? T('从帧里取回 {#0}。', moved) : T('没有要取回的变量。'),
        wakes && defOf(wakes) ? T('yield 得到送进来的值 {#0}。', event.sent!) : '',
      ]);
    }
    case 'suspend':
      return sentences([
        T('#{#0} 给出 {#1}，状态记成 {#2}，然后返回。', event.id, event.value!, event.state),
        moved ? T('存进帧里：{#0}。', moved) : '',
        event.skipped.length ? T('{#0} 从上次取回以后没有改过，不用再存。', list(event.skipped)) : '',
        !moved && !event.skipped.length ? T('没有要存的变量。') : '',
      ]);
    case 'finish':
      return T('#{#0} 执行完了，这次恢复得到 0，它的帧可以释放。', event.id);
  }
}

function buildFrames(functions: CoFunctionAnalysis[], runs: CoRun[]): CoFrame[] {
  const run = (id: CoVersionId) => runs.find((item) => item.id === id)!;
  const first = functions[0].fn;
  const base = run('stack');
  const frames: CoFrame[] = [{
    kind: 'code', fn: first.name,
    message: sentences([
      T('gen 函数共 {#0} 个。{#1} 编译成 {#2} 条中间代码，有 {#3} 个 yield。', functions.length, first.name, first.code.filter((inst) => !isLabel(inst)).length, first.points),
      T('执行到 yield，函数停在半路，把控制权和一个值交回去；下次恢复时，要从这一条的后面接着执行，好像没有停过。'),
      T('难处在于停下来的时候，变量放在哪里。'),
    ]),
  }, {
    kind: 'stack', fn: first.name,
    message: sentences([
      T('最直接的做法是每个协程有一个自己的栈：挂起时换到恢复它的那个栈上，变量留在原处，一次也不用存。'),
      T('这段程序创建的协程有 {#0} 个，一共恢复 {#1} 次，其中主程序恢复 {#2} 次。', base.created, base.resumes, base.fromMain),
      T('代价是协程没结束，整个栈就要一直占着。'),
    ]),
  }];
  for (const { fn, machines } of functions) {
    frames.push({
      kind: 'machine', fn: fn.name,
      message: sentences([
        T('另一种做法不要单独的栈，把 {#0} 改写成一个状态机：挂起就是从函数里返回，栈帧和寄存器都不留。', fn.name),
        T('所以返回之前先把变量存进堆上的一块地方，也就是协程帧，再记下状态号；恢复时按状态号跳到对应的标签，把变量取回来。'),
        T('这一版不挑，寄存器有几个就存几个，帧有 {#0} 格。', machines.all.layout.slots.length),
      ]),
    });
  }
  for (const { fn, points, reasons } of functions) {
    for (const point of points) {
      const all = reasons[point.id].filter((reason) => reason.use === undefined).map((reason) => reason.name);
      const dropped = all.filter((name) => !fn.temporaries.includes(name));
      const around = reasons[point.id].filter((reason) => reason.loops).map((reason) => reason.name);
      frames.push({
        kind: 'live', fn: fn.name, point: point.id,
        message: sentences([
          point.id ? T('{#0} 的挂起点 {#1}：从 yield 的后面往下走，看每个变量会不会先读到旧的值。', fn.name, point.id)
            : T('{#0} 的状态 0 是刚创建、还没开始执行的时候，变量只有形参。', fn.name),
          point.live.length ? T('会读到的要存：{#0}。', list(point.live)) : T('一个也不会读到，什么都不用存。'),
          dropped.length ? T('不用存的：{#0}。', list(dropped)) : '',
          all.length > dropped.length ? T('不用存的临时变量还有 {#0} 个。', all.length - dropped.length) : '',
          around.length ? T('其中 {#0} 要绕回循环开头才会读到。', list(around)) : '',
        ]),
      });
    }
  }
  for (const { fn, machines, most } of functions) {
    const separate = machines.live.layout.slots.length;
    const together = machines.share.layout.slots.length;
    frames.push({
      kind: 'share', fn: fn.name,
      message: sentences([
        T('两个变量只要没有在同一个挂起点上都要存，就可以轮流用同一格，和实验 17 给变量分寄存器是同一个问题。'),
        together < separate ? T('{#0} 从 {#1} 格减到 {#2} 格。', fn.name, separate, together) : T('{#0} 没有可以合用的，还是 {#1} 格。', fn.name, separate),
        T('同一个挂起点上最多要存 {#0} 个，帧不可能比这更小。', most),
      ]),
    });
  }
  for (const { fn, machines } of functions) {
    const skipped = machines.once.points.reduce((sum, point) => sum + point.skipped.length, 0);
    frames.push({
      kind: 'once', fn: fn.name,
      message: sentences([
        T('取回来以后没有重新赋值，帧里那一份就还是对的，再挂起时不用再存一次。这要在走到挂起点的每一条路上都成立。'),
        skipped ? T('{#0} 的代码里因此少了 {#1} 条存的指令。', fn.name, skipped) : T('{#0} 里每个要存的变量都可能改过，一条也省不了。', fn.name),
      ]),
    });
  }
  const traced = run('once');
  traced.events.forEach((event, index) => {
    const { fn } = event.coroutines.find((co) => co.id === event.id)!;
    frames.push({
      kind: 'event', fn, event: index,
      message: sentences([
        eventMessage(event, functions.find((item) => item.fn.name === fn)!),
        index === traced.events.length - 1 && traced.hidden ? T('后面还有 {#0} 步，这里不再列出。', traced.hidden) : '',
      ]),
    });
  });
  const careless = run('careless');
  const missed = functions.flatMap(({ points }) => points.flatMap((point) => point.live.filter((name) => !point.hasty.includes(name))));
  frames.push({
    kind: 'careless', fn: careless.lost?.fn ?? first.name,
    message: sentences([
      T('故意写错的一版，算活跃性时从后往前只扫一遍。扫到循环末尾那条跳转的时候，循环开头还没有算过，就当作绕回去以后什么也不读。'),
      careless.lost ? T('于是漏存了 {#0}，{#1} 恢复以后读它的时候就出错了。', careless.lost.name, careless.lost.fn)
        : missed.length ? T('有变量漏存了，不过这次运行没有读到它。') : T('这段程序里没有变量要绕过循环才读到，所以碰巧没有出错。'),
    ]),
  });
  const correct = runs.filter((item) => item.id !== 'careless');
  const once = run('once');
  frames.push({
    kind: 'complete', fn: first.name,
    message: sentences([
      correct.every((item) => item.output.join() === base.output.join() && item.error === base.error)
        ? T('前五种做法的结果都相同，和直接走语法树的解释器也一致。') : T('前五种做法的结果不一致，这是本页的错误。'),
      T('整帧搬走要存 {#0} 次、取 {#1} 次；只存还要用的、没变就不再存以后，存 {#2} 次、取 {#3} 次。', run('all').stores, run('all').loads, once.stores, once.loads),
    ]),
  });
  return frames;
}

export function analyzeCoroutines(source: string): { ok: true; analysis: CoAnalysis } | { ok: false; issue: CompileError['diagnostic'] } {
  try {
    const parsed = parseCoroutines(source);
    const program = lowerCoroutines(parsed);
    const functions = [...program.functions.values()].map(analyzeFunction);
    const runs = CO_VERSIONS.map((id) =>
      execute(program, id === 'stack' ? undefined : new Map(functions.map((item) => [item.fn.name, item.machines[id]])), id, id === 'once'));
    return { ok: true, analysis: { program, functions, runs, reference: runReference(parsed), frames: buildFrames(functions, runs) } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
