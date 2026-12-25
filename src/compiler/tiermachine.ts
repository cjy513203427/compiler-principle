import { T } from '../i18n';
import { MAIN_FUNCTION, type CallFunction, type CallProgram } from './functions';
import { MAX_CALL_DEPTH } from './functions-vm';
import { evaluateBinary } from './operations';
import type { Value } from './model';
import { compileMethod, type Compiled, type TCode } from './tiercode';
import {
  compilerThreads, levelForCalls, levelForLoop, passes, profiledEnough, startsProfile, thresholdFactor, tuningFor,
  type Level, type MethodFacts, type Mode, type PolicyInput, type Rule, type Tuning,
} from './tierpolicy';

/*
 * Lab 78: a machine with an interpreter and two compilers that work on threads of their own.
 * There is no clock but the one made here: an interpreted bytecode takes 5 units, a compiled instruction 1, a
 * counter 2, a call 4, a division 10, or 3 where C2 divides by a constant with a multiplication and shifts; a
 * compiler takes so many units for each bytecode it reads. Everything else is really done: the counters count,
 * the policy decides, the versions are generated and run.
 */

export type RunKind = 'tiered' | 'interp' | 'c1' | 'c2' | 'noosr';
export const RUN_KINDS: RunKind[] = ['tiered', 'interp', 'c1', 'c2', 'noosr'];
export const COST = { interpret: 5, count: 2, call: 4, divide: 10, divideByConstant: 3 };
export const TIER_LIMITS = { steps: 3_000_000, events: 60, compiles: 60, slices: 60 };

export interface TierConfig {
  /** -XX:CompileThresholdScaling. */
  scale: number;
  cpus: number;
  /** Units a compiler needs for one bytecode. */
  c1: number;
  c2: number;
  inline: boolean;
  /** -Xbatch: the program waits for the compiler. */
  batch: boolean;
}

export interface MethodState {
  name: string;
  fn: CallFunction;
  trivial: boolean;
  /** Counters of the method itself, used while there is no profile and by level 2. */
  calls: number;
  loops: number;
  profile?: { calls: number; loops: number };
  worthProfile: boolean;
  code?: Compiled;
  osr: Compiled[];
  highest: Level;
  queued: boolean;
}
export interface Counters {
  calls: number;
  loops: number;
  profile?: { calls: number; loops: number };
}
export interface CompileTask {
  id: number;
  fn: string;
  level: Level;
  osr?: number;
  requested: number;
  started?: number;
  finished?: number;
  thread?: number;
  compiled?: Compiled;
  /** Asked for at level 3, but by the time a thread was free the method had been profiled enough. */
  lowered?: boolean;
}
export interface Local {
  name: string;
  value?: Value;
  /** The compiled code reads it. */
  loaded: boolean;
}
/** Everything the view shows of the state at one moment. */
export interface Snapshot {
  methods: { name: string; counters: Counters; level: Level; osr: { head: number; level: Level }[]; queued: boolean }[];
  /** Numbers of the tasks waiting for each compiler, and of those being compiled. */
  waiting: { c1: number[]; c2: number[] };
  busy: number[];
}
interface Told {
  time: number;
  fn: string;
  counters: Counters;
  state: Snapshot;
}
export type TierEvent = Told &
  (
    | {
        kind: 'request';
        task: CompileTask;
        from: Level;
        on: 'call' | 'loop';
        rule?: Rule;
        tier: 3 | 4;
        factor: number;
        queues: [number, number];
        /** An OSR version is there already, so the method follows. */
        follows: boolean;
      }
    | { kind: 'ready'; task: CompileTask; replaced?: Level }
    | { kind: 'osr'; version: Compiled; head: number; locals: Local[]; left: Compiled }
    | { kind: 'back'; from: Level; head: number; locals: Local[]; to: Level }
  );
/** One notification, as -XX:+PrintTieredEvents prints it. */
export interface Notice {
  kind: 'call' | 'loop' | 'compile';
  fn: string;
  level: Level;
  /** Bytecode of the loop head, or -1 for the normal entry. */
  at: number;
  calls: number;
  loops: number;
  profile: { calls: number; loops: number };
  highest: Level;
  highestOsr: Level;
}
export interface TierRun {
  kind: RunKind;
  output: Value[];
  error?: { message: string; start: number; end: number };
  halted: boolean;
  limited: boolean;
  time: number;
  /** Time spent at each level, and waiting for a compiler. */
  spent: number[];
  waited: number;
  /** Instructions run at each level. */
  steps: number[];
  tasks: CompileTask[];
  taskCount: number;
  notices: number;
  events: TierEvent[];
  eventCount: number;
  /** Share of each level in equal slices of the run. */
  slices: { width: number; parts: number[][] };
  threads: { c1: number; c2: number };
  end: Snapshot;
}

/* ------------------------------------------------------------ flat code */

const enum Op { Move, Add, Sub, Mul, Other, Lt, Le, Gt, Ge, Eq, Ne, Print, Call, Return, Jump, IfTrue, IfFalse, Load, CountCall, CountLoop, Profile, End }
const OPERATORS: Record<string, Op> = { '+': Op.Add, '-': Op.Sub, '*': Op.Mul, '<': Op.Lt, '<=': Op.Le, '>': Op.Gt, '>=': Op.Ge, '==': Op.Eq, '!=': Op.Ne };
interface Flat {
  op: number[];
  d: number[];
  a: number[];
  b: number[];
  args: number[][];
  pc: number[];
  names: string[];
  operators: string[];
  /** What an instruction costs more than one unit. */
  extra: number[];
  frame: (Value | undefined)[];
  params: number[];
  /** Register of each local of the method, or -1. */
  locals: number[];
}
const flats = new WeakMap<Compiled, Flat>();
function flatten(version: Compiled, fn: CallFunction): Flat {
  const ready = flats.get(version);
  if (ready) return ready;
  const slots = new Map<string, number>();
  const constants = new Map<Value, number>();
  const frame: (Value | undefined)[] = [];
  const slot = (name: string) => {
    if (!slots.has(name)) {
      slots.set(name, frame.length);
      frame.push(undefined);
    }
    return slots.get(name)!;
  };
  const read = (operand: { kind: 'ref'; name: string } | { kind: 'constant'; value: Value }) => {
    if (operand.kind === 'ref') return slot(operand.name);
    if (!constants.has(operand.value)) {
      constants.set(operand.value, frame.length);
      frame.push(operand.value);
    }
    return constants.get(operand.value)!;
  };
  const flat: Flat = { op: [], d: [], a: [], b: [], args: [], pc: [], names: [], operators: [], extra: [], frame, params: [], locals: [] };
  const params = fn.params.map((param) => slot(param.key));
  const at = new Map<number, number>();
  const items: TCode[] = [];
  for (const item of version.code) {
    if (item.op === 'label') at.set(item.target, items.length);
    else items.push(item);
  }
  for (const item of items) {
    let op = Op.Move, d = -1, a = -1, b = -1, args: number[] = [], name = '', operator = '';
    switch (item.op) {
      case 'move': d = slot(item.dest); a = read(item.value); break;
      case 'binary': op = OPERATORS[item.operator] ?? Op.Other; operator = item.operator; d = slot(item.dest); a = read(item.left); b = read(item.right); break;
      case 'print': op = Op.Print; a = read(item.value); break;
      case 'call': op = Op.Call; d = item.dest ? slot(item.dest) : -1; args = item.args.map(read); name = item.name; break;
      case 'return': op = Op.Return; a = read(item.value); break;
      case 'jump': op = Op.Jump; d = at.get(item.target)!; break;
      case 'branch': op = item.when ? Op.IfTrue : Op.IfFalse; a = read(item.condition); d = at.get(item.target)!; break;
      case 'load': op = Op.Load; d = slot(item.dest); a = fn.locals.findIndex((local) => local.key === item.dest); break;
      case 'count': op = item.what === 'call' ? Op.CountCall : Op.CountLoop; d = item.target ?? -1; break;
      case 'profile': op = Op.Profile; break;
    }
    flat.op.push(op); flat.d.push(d); flat.a.push(a); flat.b.push(b); flat.args.push(args);
    flat.pc.push(item.pc); flat.names.push(name); flat.operators.push(operator);
    flat.extra.push(op !== Op.Other ? 0 : (version.level === 4 && item.op === 'binary' && item.right.kind === 'constant' ? COST.divideByConstant : COST.divide) - 1);
  }
  flat.op.push(Op.End); flat.pc.push(fn.code.length);
  flat.params = params;
  flat.locals = fn.locals.map((local) => slots.get(local.key) ?? -1);
  flats.set(version, flat);
  return flat;
}

const enum Byte { Push, Load, Store, Add, Sub, Mul, Other, Lt, Le, Gt, Ge, Eq, Ne, Jump, Back, BrFalse, Call, Print, Return, Drop, Halt, End }
interface FlatBytes { op: number[]; a: number[]; value: (Value | undefined)[]; name: string[] }
const byteFlats = new WeakMap<CallFunction, FlatBytes>();
function flattenBytes(fn: CallFunction): FlatBytes {
  const ready = byteFlats.get(fn);
  if (ready) return ready;
  const flat: FlatBytes = { op: [], a: [], value: [], name: [] };
  const index = new Map(fn.locals.map((local, at) => [local.key, at]));
  const binary: Record<string, Byte> = { '+': Byte.Add, '-': Byte.Sub, '*': Byte.Mul, '<': Byte.Lt, '<=': Byte.Le, '>': Byte.Gt, '>=': Byte.Ge, '==': Byte.Eq, '!=': Byte.Ne };
  fn.code.forEach((item, pc) => {
    let op = Byte.End, a = 0, value: Value | undefined, name = '';
    switch (item.op) {
      case 'PUSH': op = Byte.Push; value = item.value; break;
      case 'LOAD': op = Byte.Load; a = index.get(item.key)!; break;
      case 'STORE': op = Byte.Store; a = index.get(item.key)!; break;
      case 'BINARY': op = binary[item.operator] ?? Byte.Other; name = item.operator; break;
      case 'JUMP': op = item.target <= pc ? Byte.Back : Byte.Jump; a = item.target; break;
      case 'BR_FALSE': op = Byte.BrFalse; a = item.target; break;
      case 'CALL': op = Byte.Call; a = item.arity; name = item.name; break;
      case 'PRINT': op = Byte.Print; break;
      case 'RETURN': op = Byte.Return; break;
      case 'DROP': op = Byte.Drop; break;
      case 'HALT': op = Byte.Halt; break;
    }
    flat.op.push(op); flat.a.push(a); flat.value.push(value); flat.name.push(name);
  });
  flat.op.push(Byte.End);
  byteFlats.set(fn, flat);
  return flat;
}

/* ------------------------------------------------------------- the machine */

interface Frame {
  method: MethodState;
  version?: Compiled;
  pc: number;
  /** Interpreter: the locals. Compiled code: the registers, constants included. */
  regs: (Value | undefined)[];
  stack: Value[];
  /** Where compiled code wants the value of the call it waits for. */
  wants: number;
}
class Stop extends Error {}

const MODES: Record<RunKind, Mode> = { tiered: 'normal', interp: 'normal', c1: 'quick', c2: 'high', noosr: 'normal' };
export const isTrivial = (fn: CallFunction) => fn.code.length === 2 && fn.code[0].op === 'PUSH' && fn.code[1].op === 'RETURN';
const hasProfile = (fn: CallFunction) => fn.code.some((item) => item.op === 'JUMP' || item.op === 'BR_FALSE' || item.op === 'CALL');

export type Versions = (fn: string, level: Level, osr?: number) => Compiled;
export function versionsOf(program: CallProgram, inline: boolean): Versions {
  const made = new Map<string, Compiled>();
  return (name, level, osr) => {
    const key = `${name} ${level} ${osr ?? ''}`;
    let version = made.get(key);
    if (!version) {
      version = compileMethod(program.functions.get(name)!, program, level, inline, osr);
      made.set(key, version);
    }
    return version;
  };
}

export function runTiered(
  program: CallProgram,
  versions: Versions,
  kind: RunKind,
  config: TierConfig,
  watch: { record?: boolean; notice?: (notice: Notice) => void; steps?: number; /** All code is there from the start, at this level. */ fixed?: Level } = {},
): TierRun {
  const mode = MODES[kind];
  const tuning: Tuning = tuningFor(config.scale, mode);
  const threads = compilerThreads(config.cpus, mode);
  const compiles = kind !== 'interp' && watch.fixed === undefined;
  const useOsr = kind !== 'noosr' && compiles;
  const limit = watch.steps ?? TIER_LIMITS.steps;
  const methods = new Map<string, MethodState>();
  for (const [name, fn] of program.functions)
    methods.set(name, { name, fn, trivial: isTrivial(fn), calls: 0, loops: 0, worthProfile: true, osr: [], highest: 0, queued: false });

  if (watch.fixed)
    for (const method of methods.values()) {
      method.code = versions(method.name, watch.fixed);
      method.profile = { calls: 0, loops: 0 };
    }

  const run: TierRun = {
    kind, output: [], halted: false, limited: false, time: 0, spent: [0, 0, 0, 0, 0], waited: 0, steps: [0, 0, 0, 0, 0], tasks: [], taskCount: 0,
    notices: 0, events: [], eventCount: 0, slices: { width: 1, parts: [] }, threads, end: { methods: [], waiting: { c1: [], c2: [] }, busy: [] },
  };
  const { output } = run;
  let now = 0;
  let total = 0;

  /* time */
  const slices: number[][] = [];
  let width = 16;
  const slice = (from: number, to: number, level: number) => {
    while (to > width * TIER_LIMITS.slices) {
      for (let index = 0; index * 2 < slices.length; index++) {
        const pair = [slices[index * 2], slices[index * 2 + 1] ?? [0, 0, 0, 0, 0, 0]];
        slices[index] = pair[0].map((value, part) => value + pair[1][part]);
      }
      slices.length = Math.ceil(slices.length / 2);
      width *= 2;
    }
    for (let at = from; at < to; ) {
      const index = Math.floor(at / width);
      while (slices.length <= index) slices.push([0, 0, 0, 0, 0, 0]);
      const until = Math.min(to, (index + 1) * width);
      slices[index][level] += until - at;
      at = until;
    }
  };
  let mark = 0;
  const book = (level: Level) => {
    if (now === mark) return;
    run.spent[level] += now - mark;
    slice(mark, now, level);
    mark = now;
  };
  const wait = (units: number) => {
    run.waited += units;
    slice(now, now + units, 5);
    now += units;
    mark = now;
  };

  /* compile queues */
  const queues: Record<'c1' | 'c2', CompileTask[]> = { c1: [], c2: [] };
  const working: Record<'c1' | 'c2', (CompileTask | undefined)[]> = { c1: Array(threads.c1).fill(undefined), c2: Array(threads.c2).fill(undefined) };
  const busy: CompileTask[] = [];
  let nextDone = Infinity;
  const osrLevel = (method: MethodState) => method.osr.reduce<Level>((best, version) => Math.max(best, version.level) as Level, 0);
  const findOsr = (method: MethodState, head: number, level: Level) => {
    let best: Compiled | undefined;
    for (const version of method.osr) if (version.osr === head && (!best || version.level > best.level)) best = version;
    return best && best.level >= level ? best : undefined;
  };
  const input = (): PolicyInput => ({
    mode, tuning, load: { queue1: queues.c1.length, queue2: queues.c2.length, threads1: threads.c1, threads2: threads.c2 },
  });
  const factsOf = (method: MethodState): MethodFacts => ({
    calls: method.calls + (method.profile?.calls ?? 0),
    loops: method.loops + (method.profile?.loops ?? 0),
    profile: method.profile,
    worthProfile: method.worthProfile,
    trivial: method.trivial,
    osrLevel: osrLevel(method),
  });
  const countersOf = (method: MethodState): Counters => ({
    calls: method.calls, loops: method.loops, ...(method.profile ? { profile: { ...method.profile } } : {}),
  });
  const snapshot = (): Snapshot => ({
    methods: [...methods.values()].map((method) => ({
      name: method.name, counters: countersOf(method), level: method.code?.level ?? 0,
      osr: method.osr.map((version) => ({ head: version.osr!, level: version.level })), queued: method.queued,
    })),
    waiting: { c1: queues.c1.map((task) => task.id), c2: queues.c2.map((task) => task.id) },
    busy: busy.map((task) => task.id),
  });
  type Body<T> = T extends unknown ? Omit<T, 'fn' | 'counters' | 'state'> : never;
  const note = (method: MethodState, event: () => Body<TierEvent>) => {
    run.eventCount++;
    if (watch.record && run.events.length < TIER_LIMITS.events)
      run.events.push({ ...event(), fn: method.name, counters: countersOf(method), state: snapshot() } as TierEvent);
  };
  const tell = (what: Notice['kind'], method: MethodState, level: Level, at: number) =>
    watch.notice?.({
      kind: what, fn: method.name, level, at, calls: method.calls + (method.profile?.calls ?? 0), loops: method.loops + (method.profile?.loops ?? 0),
      profile: { calls: method.profile?.calls ?? 0, loops: method.profile?.loops ?? 0 }, highest: method.highest, highestOsr: osrLevel(method),
    });
  const cost = (task: CompileTask) => {
    task.compiled = versions(task.fn, task.level, task.osr);
    return task.compiled.bytecodes * (task.level === 4 ? config.c2 : config.c1);
  };
  const begin = (task: CompileTask) => {
    const method = methods.get(task.fn)!;
    // Every compiler but plain C1 makes sure that there is a profile to write to or to read.
    if (task.level >= 2 && !method.profile) method.profile = { calls: 0, loops: 0 };
  };
  const install = (task: CompileTask) => {
    const method = methods.get(task.fn)!;
    const version = task.compiled!;
    let replaced: Level | undefined;
    if (task.level === 2 || task.level === 3) method.worthProfile = hasProfile(method.fn);
    if (task.osr === undefined) {
      replaced = method.code?.level;
      method.code = version;
      method.highest = Math.max(method.highest, version.level) as Level;
    } else {
      const older = method.osr.find((item) => item.osr === task.osr && item.level < version.level && item.level > 1);
      replaced = older?.level;
      method.osr = [...method.osr.filter((item) => item !== older), version];
    }
    method.queued = false;
    note(method, () => ({ kind: 'ready', time: task.finished!, task: { ...task }, replaced }));
  };
  const pick = (queue: 'c1' | 'c2'): CompileTask | undefined => {
    const waiting = queues[queue];
    if (!waiting.length) return undefined;
    // The hottest first; a method that has been waiting for long goes by its counters alone.
    const weight = (task: CompileTask) => {
      const facts = factsOf(methods.get(task.fn)!);
      return (facts.calls + 1) * (facts.loops + 1);
    };
    let best = waiting[0];
    for (const task of waiting) {
      const [a, b] = [methods.get(task.fn)!, methods.get(best.fn)!];
      if (a.highest > b.highest || (a.highest === b.highest && weight(task) > weight(best))) best = task;
    }
    waiting.splice(waiting.indexOf(best), 1);
    const method = methods.get(best.fn)!;
    if (best.level === 3 && mode === 'normal' && profiledEnough(factsOf(method), tuning)) {
      best.level = 2;
      best.lowered = true;
      const there = best.osr === undefined ? method.code?.level === 2 : method.osr.some((item) => item.osr === best.osr && item.level === 2);
      if (there) {
        method.queued = false;
        return pick(queue);
      }
    }
    return best;
  };
  const start = (queue: 'c1' | 'c2', thread: number, time: number) => {
    const task = pick(queue);
    working[queue][thread] = task;
    if (!task) return;
    begin(task);
    task.thread = thread;
    task.started = time;
    task.finished = time + cost(task);
    busy.push(task);
    nextDone = Math.min(nextDone, task.finished);
  };
  /** Let the compile threads catch up with the program. */
  const catchUp = () => {
    while (nextDone <= now) {
      const task = busy.reduce((first, item) => (item.finished! < first.finished! ? item : first));
      busy.splice(busy.indexOf(task), 1);
      const queue = task.level === 4 ? 'c2' : 'c1';
      install(task);
      start(queue, task.thread!, task.finished!);
      nextDone = busy.reduce((first, item) => Math.min(first, item.finished!), Infinity);
    }
  };
  const request = (method: MethodState, level: Level, head: number | undefined, why: Pick<Extract<TierEvent, { kind: 'request' }>, 'from' | 'on'>) => {
    if (method.queued) return;
    tell('compile', method, level, head ?? -1);
    if (head === undefined ? method.code?.level === level : findOsr(method, head, level)) return;
    const task: CompileTask = { id: ++run.taskCount, fn: method.name, level, osr: head, requested: now };
    if (run.tasks.length < TIER_LIMITS.compiles) run.tasks.push(task);
    const facts = factsOf(method);
    const load = input().load;
    // The same questions the policy asked, to say which rule it was.
    const asked = (tier: 3 | 4) => {
      const counts = tier === 3 ? facts : facts.profile;
      return counts && passes(why.on, tier, counts.calls, counts.loops, tuning.thresholds, thresholdFactor(tier, load));
    };
    const tier: 3 | 4 = level === 4 && (facts.profile || mode === 'high') ? 4 : 3;
    const rule = asked(tier);
    const factor = thresholdFactor(tier, load);
    const follows = !rule && head === undefined && facts.osrLevel >= level;
    const queue = level === 4 ? 'c2' : 'c1';
    method.queued = true;
    if (!config.batch) queues[queue].push(task);
    note(method, () => ({ kind: 'request', time: now, task: { ...task }, ...why, rule, tier, factor, queues: [load.queue1, load.queue2], follows }));
    if (config.batch) {
      begin(task);
      task.thread = 0;
      task.started = now;
      task.finished = now + cost(task);
      wait(task.finished - now);
      install(task);
      return;
    }
    const free = working[queue].findIndex((item) => !item);
    if (free >= 0) start(queue, free, now);
  };

  /* the policy is told */
  const event = (method: MethodState, head: number | undefined, level: Level): Compiled | undefined => {
    book(level);
    catchUp();
    run.notices++;
    tell(head === undefined ? 'call' : 'loop', method, level, head ?? -1);
    if (startsProfile(factsOf(method), level, input()) && queues.c2.length <= 20 * threads.c2) method.profile = { calls: 0, loops: 0 };
    if (head === undefined) {
      const next = levelForCalls(factsOf(method), level, input());
      if (next !== level) request(method, next, undefined, { from: level, on: 'call' });
      return undefined;
    }
    const nextOsr = levelForLoop(factsOf(method), level, input());
    if (nextOsr !== level) request(method, nextOsr, head, { from: level, on: 'loop' });
    const current = method.code?.level ?? 0;
    const next = levelForCalls(factsOf(method), current, input());
    if (next !== current) request(method, next, undefined, { from: current, on: 'call' });
    const ready = findOsr(method, head, Math.min(4, level + 1) as Level);
    return ready && ready.level !== level ? ready : undefined;
  };
  const masks = {
    call0: 2 ** tuning.notify.call0 - 1, loop0: 2 ** tuning.notify.loop0 - 1, call2: 2 ** tuning.notify.call2 - 1,
    loop2: 2 ** tuning.notify.loop2 - 1, call3: 2 ** tuning.notify.call3 - 1, loop3: 2 ** tuning.notify.loop3 - 1,
  };

  /* calls */
  const frames: Frame[] = [];
  let runningNow: Frame;
  /** Calls in compiled code that were bound to the interpreter because the callee had no code yet. */
  const bound = new Map<Compiled, Set<number>>();
  const enter = (name: string, args: Value[], caller?: Compiled, site = 0) => {
    if (frames.length >= MAX_CALL_DEPTH) throw new Stop();
    const method = methods.get(name)!;
    if (now >= nextDone) catchUp();
    let version = method.code;
    if (caller) {
      const sites = bound.get(caller);
      if (!version) {
        if (sites) sites.add(site);
        else bound.set(caller, new Set([site]));
      } else if (sites?.delete(site)) version = undefined; // This call still goes to the interpreter, which corrects the target.
    }
    // Inlined calls count for the depth limit as well.
    if (version && version.depth + frames.length >= MAX_CALL_DEPTH) version = undefined;
    let frame: Frame;
    if (version) {
      const flat = flatten(version, method.fn);
      const regs = flat.frame.slice();
      for (let index = 0; index < args.length; index++) regs[flat.params[index]] = args[index];
      frame = { method, version, pc: 0, regs, stack: [], wants: -1 };
    } else frame = { method, pc: 0, regs: args, stack: [], wants: -1 };
    frames.push(frame);
    runningNow = frame;
    if (!version) {
      const counters = method.profile ?? method;
      counters.calls++;
      if (compiles && (counters.calls & masks.call0) === 0) event(method, undefined, 0);
    }
  };
  const named = (method: MethodState, values: (Value | undefined)[], version?: Compiled): Local[] => {
    const names = (version ?? versions(method.name, 1)).names;
    const loaded = new Set(version?.code.flatMap((item) => (item.op === 'load' ? [item.dest] : [])));
    return method.fn.locals.flatMap((local, index) =>
      values[index] === undefined ? [] : [{ name: names.get(local.key) ?? local.name, value: values[index], loaded: loaded.has(local.key) }],
    );
  };

  const leave = (value: Value): void => {
    frames.pop();
    const caller = frames[frames.length - 1];
    if (caller.version) {
      if (caller.wants >= 0) caller.regs[caller.wants] = value;
    } else caller.stack.push(value);
    runningNow = caller;
  };

  let place = { fn: program.functions.get(MAIN_FUNCTION)!, pc: 0, version: undefined as Compiled | undefined };
  const interpret = (frame: Frame) => {
    const { method } = frame;
    const { op, a, value, name } = flattenBytes(method.fn);
    const { regs, stack } = frame;
    let pc = frame.pc;
    let steps = 0;
    const settle = () => {
      run.steps[0] += steps;
      total += steps;
      steps = 0;
      frame.pc = pc;
      book(0);
    };
    try {
      for (;;) {
        if (total + steps >= limit) throw new Stop();
        steps++;
        now += COST.interpret;
        switch (op[pc]) {
          case Byte.Push: stack.push(value[pc]!); pc++; break;
          case Byte.Load: stack.push(regs[a[pc]]!); pc++; break;
          case Byte.Store: regs[a[pc]] = stack.pop()!; pc++; break;
          case Byte.Add: { const r = stack.pop() as number, l = stack.pop() as number, v = l + r; stack.push(Number.isSafeInteger(v) ? v : evaluateBinary('+', l, r)); pc++; break; }
          case Byte.Sub: { const r = stack.pop() as number, l = stack.pop() as number, v = l - r; stack.push(Number.isSafeInteger(v) ? v : evaluateBinary('-', l, r)); pc++; break; }
          case Byte.Mul: { const r = stack.pop() as number, l = stack.pop() as number, v = l * r; stack.push(v !== 0 && Number.isSafeInteger(v) ? v : evaluateBinary('*', l, r)); pc++; break; }
          case Byte.Other: { now += COST.divide - 1; const r = stack.pop()!, l = stack.pop()!; stack.push(evaluateBinary(name[pc], l, r)); pc++; break; }
          case Byte.Lt: { const r = stack.pop()!, l = stack.pop()!; stack.push(l < r); pc++; break; }
          case Byte.Le: { const r = stack.pop()!, l = stack.pop()!; stack.push(l <= r); pc++; break; }
          case Byte.Gt: { const r = stack.pop()!, l = stack.pop()!; stack.push(l > r); pc++; break; }
          case Byte.Ge: { const r = stack.pop()!, l = stack.pop()!; stack.push(l >= r); pc++; break; }
          case Byte.Eq: { const r = stack.pop()!, l = stack.pop()!; stack.push(l === r); pc++; break; }
          case Byte.Ne: { const r = stack.pop()!, l = stack.pop()!; stack.push(l !== r); pc++; break; }
          case Byte.Jump: pc = a[pc]; break;
          case Byte.BrFalse: pc = stack.pop() ? pc + 1 : a[pc]; break;
          case Byte.Back: {
            const head = a[pc];
            const counters = method.profile ?? method;
            counters.loops++;
            if (useOsr && (counters.loops & masks.loop0) === 0) {
              settle();
              const version = event(method, head, 0);
              if (version && version.depth + frames.length <= MAX_CALL_DEPTH) {
                const flat = flatten(version, method.fn);
                note(method, () => ({ kind: 'osr', time: now, version, head, locals: named(method, regs, version), left: versions(method.name, version.level) }));
                frame.version = version;
                frame.regs = flat.frame.slice();
                // The compiled code takes the locals it needs from this buffer.
                frame.stack = regs as Value[];
                frame.pc = 0;
                return;
              }
            }
            pc = head;
            break;
          }
          case Byte.Call: {
            const args = stack.splice(stack.length - a[pc], a[pc]);
            const callee = name[pc];
            pc++;
            settle();
            enter(callee, args);
            return;
          }
          case Byte.Print: output.push(stack.pop()!); pc++; break;
          case Byte.Drop: stack.pop(); pc++; break;
          case Byte.Return: { settle(); leave(stack.pop()!); return; }
          case Byte.Halt: settle(); run.halted = true; return;
          default: throw new Error(T('执行到函数末尾或无效 PC；缺少 RETURN / HALT。'));
        }
      }
    } catch (error) {
      if (frame === runningNow) {
        place = { fn: method.fn, pc, version: undefined };
        settle();
      }
      throw error;
    }
  };
  const execute = (frame: Frame) => {
    const { method } = frame;
    const version = frame.version!;
    const { level } = version;
    const flat = flatten(version, method.fn);
    const { op, d, a, b, args } = flat;
    const { regs } = frame;
    let pc = frame.pc;
    let steps = 0;
    const settle = () => {
      run.steps[level] += steps;
      total += steps;
      steps = 0;
      frame.pc = pc;
      book(level);
    };
    try {
      for (;;) {
        if (total + steps >= limit) throw new Stop();
        steps++;
        now++;
        switch (op[pc]) {
          case Op.Move: regs[d[pc]] = regs[a[pc]]; pc++; break;
          case Op.Add: { const l = regs[a[pc]] as number, r = regs[b[pc]] as number, v = l + r; regs[d[pc]] = Number.isSafeInteger(v) ? v : evaluateBinary('+', l, r); pc++; break; }
          case Op.Sub: { const l = regs[a[pc]] as number, r = regs[b[pc]] as number, v = l - r; regs[d[pc]] = Number.isSafeInteger(v) ? v : evaluateBinary('-', l, r); pc++; break; }
          case Op.Mul: { const l = regs[a[pc]] as number, r = regs[b[pc]] as number, v = l * r; regs[d[pc]] = v !== 0 && Number.isSafeInteger(v) ? v : evaluateBinary('*', l, r); pc++; break; }
          case Op.Other: now += flat.extra[pc]; regs[d[pc]] = evaluateBinary(flat.operators[pc], regs[a[pc]]!, regs[b[pc]]!); pc++; break;
          case Op.Lt: regs[d[pc]] = regs[a[pc]]! < regs[b[pc]]!; pc++; break;
          case Op.Le: regs[d[pc]] = regs[a[pc]]! <= regs[b[pc]]!; pc++; break;
          case Op.Gt: regs[d[pc]] = regs[a[pc]]! > regs[b[pc]]!; pc++; break;
          case Op.Ge: regs[d[pc]] = regs[a[pc]]! >= regs[b[pc]]!; pc++; break;
          case Op.Eq: regs[d[pc]] = regs[a[pc]] === regs[b[pc]]; pc++; break;
          case Op.Ne: regs[d[pc]] = regs[a[pc]] !== regs[b[pc]]; pc++; break;
          case Op.Print: output.push(regs[a[pc]]!); pc++; break;
          case Op.Jump: pc = d[pc]; break;
          case Op.IfTrue: pc = regs[a[pc]] ? d[pc] : pc + 1; break;
          case Op.IfFalse: pc = regs[a[pc]] ? pc + 1 : d[pc]; break;
          case Op.Load: regs[d[pc]] = frame.stack[a[pc]]; pc++; break;
          case Op.Profile: now += COST.count - 1; pc++; break;
          case Op.CountCall: {
            now += COST.count - 1;
            const counters = level === 3 ? method.profile! : method;
            counters.calls++;
            pc++;
            if (compiles && (counters.calls & (level === 3 ? masks.call3 : masks.call2)) === 0) {
              settle();
              event(method, undefined, level);
            }
            break;
          }
          case Op.CountLoop: {
            now += COST.count - 1;
            const counters = level === 3 ? method.profile! : method;
            counters.loops++;
            if (useOsr && (counters.loops & (level === 3 ? masks.loop3 : masks.loop2)) === 0) {
              settle();
              const better = event(method, d[pc], level);
              if (better) {
                // Compiled code cannot step into other compiled code: back to the interpreter, which will.
                const values = flat.locals.map((slot) => (slot < 0 ? undefined : regs[slot]));
                note(method, () => ({ kind: 'back', time: now, from: level, head: d[pc], locals: named(method, values), to: better.level }));
                frame.version = undefined;
                frame.regs = values;
                frame.stack = [];
                frame.pc = flat.pc[pc];
                return;
              }
            }
            pc++;
            break;
          }
          case Op.Call: {
            now += COST.call - 1;
            const values = args[pc].map((slot) => regs[slot]!);
            const callee = flat.names[pc];
            frame.wants = d[pc];
            pc++;
            settle();
            enter(callee, values, version, pc);
            return;
          }
          case Op.Return: { const result = regs[a[pc]]!; settle(); leave(result); return; }
          default:
            now--;
            steps--;
            if (method.name !== MAIN_FUNCTION) throw new Error(T('执行到 {#0} 末尾，缺少 return。', method.name));
            settle();
            run.halted = true;
            return;
        }
      }
    } catch (error) {
      if (frame === runningNow) {
        place = { fn: method.fn, pc: flat.pc[pc] ?? 0, version };
        settle();
      }
      throw error;
    }
  };

  try {
    enter(MAIN_FUNCTION, []);
    while (!run.halted) {
      const frame = runningNow!;
      if (frame.version) execute(frame);
      else interpret(frame);
    }
  } catch (error) {
    if (error instanceof Stop) run.limited = true;
    else {
      const from = (place.version?.origins ?? place.fn.code)[place.pc] ?? { start: 0, end: 0 };
      run.error = { message: error instanceof Error ? error.message : String(error), start: from.start, end: from.end };
    }
  }
  run.time = now;
  run.slices = { width, parts: slices };
  run.end = snapshot();
  return run;
}
