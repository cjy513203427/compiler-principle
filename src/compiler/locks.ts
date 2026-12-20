import { sentences, T } from '../i18n';
import { CompileError, type Value } from './model';
import { evaluateBinary } from './operations';
import {
  GLOBAL_ESCAPE,
  NO_ESCAPE,
  RUN_DEPTH,
  RUN_OBJECTS,
  analyzeEscape,
  checkObjects,
  exprText,
  objectLabel,
  parseObjects,
  reasonText,
  type EscapeResult,
  type FunctionGraph,
  type ObjectKey,
  type ObjectProgram,
  type OStmt,
} from './escape';
import { MAX_SPAWNS, MAX_THREADS, RUN_STEPS, lowerThreads, type LFunction } from './concurrent';

// Lab 50: lock elimination and lock coarsening. The object dialect of lab 34 gains `spawn f(…);`
// (lab 49) and `synchronized (x) { … }`. Escape analysis (lab 34) decides which locks can only ever
// be taken by one thread; those are removed. Locks that stay can still be merged: an inner block
// that locks what an outer block of the same function already holds, and two blocks right next to
// each other that lock the same variable. Six versions run on the same deterministic scheduler,
// one of them wrong on purpose. Taking or releasing a lock costs no instruction, so a correct
// version must execute exactly the same instructions in the same order as the version that keeps
// every lock; two audits check that no removed lock was ever needed.

export interface LockConfig {
  /** Instructions a thread runs before the next thread gets a turn. */
  quantum: number;
}
export const LOCK_DEFAULTS: LockConfig = { quantum: 4 };
export const LOCK_RANGES: Record<keyof LockConfig, [number, number]> = { quantum: [1, 50] };
const LOCK_KEYS = Object.keys(LOCK_DEFAULTS) as (keyof LockConfig)[];
/** Replay events kept per version. */
export const MAX_LOCK_EVENTS = 4;
/** Actions shown before and after an event. */
export const TIMELINE_BEFORE = 8;
export const TIMELINE_AFTER = 5;
/** Objects shown per snapshot. */
export const MAX_LOCK_SNAPSHOT = 8;

export type LockVersion = 'keep' | 'local' | 'escape' | 'params' | 'merge' | 'spawnCall';
export const LOCK_VERSIONS: LockVersion[] = ['keep', 'local', 'escape', 'params', 'merge', 'spawnCall'];
/** The versions that only remove locks no other thread could ever take. */
export const CORRECT_LOCK_VERSIONS: LockVersion[] = ['keep', 'local', 'escape', 'params', 'merge'];
export const isWrongLockVersion = (version: LockVersion) => !CORRECT_LOCK_VERSIONS.includes(version);

interface VersionOptions {
  /** none: keep every lock; opaque: escape analysis that does not look into callees; summary: lab 34's. */
  analysis: 'none' | 'opaque' | 'summary';
  /** Also remove locks on objects that came in through parameters when every caller passes a thread-local one. */
  params: boolean;
  /** Remove nested locks of the same variable and merge adjacent blocks. */
  merge: boolean;
  /** Wrong on purpose: `spawn f(x)` is analyzed like a plain call. */
  spawnAsCall: boolean;
}
const OPTIONS: Record<LockVersion, VersionOptions> = {
  keep: { analysis: 'none', params: false, merge: false, spawnAsCall: false },
  local: { analysis: 'opaque', params: false, merge: false, spawnAsCall: false },
  escape: { analysis: 'summary', params: false, merge: false, spawnAsCall: false },
  params: { analysis: 'summary', params: true, merge: false, spawnAsCall: false },
  merge: { analysis: 'summary', params: true, merge: true, spawnAsCall: false },
  spawnCall: { analysis: 'summary', params: true, merge: true, spawnAsCall: true },
};
export const lockVersionOptions = (version: LockVersion) => OPTIONS[version];

/* ------------------------------------------------------------ the setting */

export function parseLockConfig(source: string): { config: LockConfig; line?: number } {
  const config = { ...LOCK_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*threads\b(.*)$/);
    if (!match) return;
    const at = { start, end: start + raw.length };
    const fail = (message: string): never => {
      throw new CompileError({ stage: 'locks', message, ...at });
    };
    if (found !== undefined) fail(T('线程的设置只能写一行 // threads …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([a-z]+)=(\d{1,6})$/);
      const key = pair?.[1] as keyof LockConfig | undefined;
      if (!pair || !key || !LOCK_KEYS.includes(key)) fail(T('线程的设置写成 // threads quantum=4，看不懂「{#0}」。', item));
      if (seen.has(key!)) fail(T('{#0} 写了两次。', key!));
      seen.add(key!);
      const value = Number(pair![2]);
      const [low, high] = LOCK_RANGES[key!];
      if (value < low || value > high) fail(T('{#0} 需要在 {#1}–{#2} 之间。', key!, low, high));
      config[key!] = value;
    }
  });
  return { config, line: found };
}

/* ------------------------------------------------------- synchronized blocks */

export interface SyncBlock {
  /** Id of the block node; the lock and unlock instructions carry it. */
  id: number;
  fn: number;
  line: number;
  endLine: number;
  /** The lock expression as written. */
  text: string;
  /** The local variable or parameter the lock expression names, when it is only that. */
  variable?: number;
  /** The nearest synchronized block of the same function around this one. */
  outer?: number;
  /** The synchronized block right after this one in the same statement list. */
  next?: number;
  /** Variables assigned anywhere inside the block. */
  assigns: number[];
  /** Inside a while loop of its function. */
  loop: boolean;
}

function collectBlocks(program: ObjectProgram): SyncBlock[] {
  const blocks: SyncBlock[] = [];
  const assigned = (s: OStmt, out: Set<number>) => {
    switch (s.kind) {
      case 'declare':
      case 'assign':
        out.add(program.refs.get(s.id)!.id);
        return;
      case 'block':
        s.body.forEach((item) => assigned(item, out));
        return;
      case 'if':
        assigned(s.then, out);
        if (s.otherwise) assigned(s.otherwise, out);
        return;
      case 'while':
        assigned(s.body, out);
        return;
      default:
        return;
    }
  };
  for (const info of program.functions) {
    const walk = (s: OStmt, outer: number | undefined, loop: boolean) => {
      switch (s.kind) {
        case 'block': {
          let inner = outer;
          if (s.lock) {
            const ref = s.lock.kind === 'name' ? program.refs.get(s.lock.id) : undefined;
            const out = new Set<number>();
            s.body.forEach((item) => assigned(item, out));
            blocks.push({
              id: s.id,
              fn: info.id,
              line: program.lineOf(s.start),
              endLine: program.lineOf(s.end - 1),
              text: exprText(s.lock),
              variable: ref && ref.kind !== 'global' ? ref.id : undefined,
              outer,
              assigns: [...out],
              loop,
            });
            inner = s.id;
          }
          list(s.body, inner, loop);
          return;
        }
        case 'if':
          walk(s.then, outer, loop);
          if (s.otherwise) walk(s.otherwise, outer, loop);
          return;
        case 'while':
          walk(s.body, outer, true);
          return;
        default:
          return;
      }
    };
    const list = (body: OStmt[], outer: number | undefined, loop: boolean) =>
      body.forEach((s, index) => {
        walk(s, outer, loop);
        const after = body[index + 1];
        if (s.kind === 'block' && s.lock && after?.kind === 'block' && after.lock) blocks.find((block) => block.id === s.id)!.next = after.id;
      });
    list(info.def.body, undefined, false);
  }
  return blocks;
}

/* -------------------------------------------------------------- decisions */

export type SyncFate = 'kept' | 'local' | 'nested' | 'merged';
export interface SyncDecision {
  fate: SyncFate;
  /** Why the lock stays or may go, one line per object it may lock (or per merge). */
  reasons: string[];
  /** For a nested lock: the block outside that already holds it. */
  outer?: number;
  /** For a merged lock: every block of the run, in order. */
  chain?: number[];
  lockReal: boolean;
  endReal: boolean;
  returnReal: boolean;
}
type Plan = Map<number, SyncDecision>;
interface Decided {
  plan: Plan;
  /** Reference parameters and whether every caller passes a thread-local object (versions that look). */
  params?: Map<number, ParamInfo>;
}

export interface ParamInfo {
  /** Every caller passes a thread-local object. */
  local: boolean;
  /** …and everything reachable from its fields is thread-local too. */
  reach: boolean;
  /** Nothing calls or spawns the function: it never runs, so its parameters never hold anything. */
  uncalled: boolean;
  why?: string;
}

/** `Buffer#2（第 9 行）` for an allocation site (as in lab 34); parameters are named with their function. */
export function lockObjectLabel(program: ObjectProgram, key: ObjectKey): string {
  if (key[0] === 's' || key === 'ext') return objectLabel(program, key);
  const param = program.vars[Number(key.slice(1))];
  const fn = program.functions[param.fn].name;
  return key[0] === 'p' ? T('{#0} 的形参 {#1} 指向的对象', fn, param.name) : T('{#0} 的形参 {#1} 的字段能走到的对象', fn, param.name);
}

/** Greatest fixed point over all call sites: is what each reference parameter points to thread-local? */
function paramLocality(program: ObjectProgram, escape: EscapeResult, spawnAsCall: boolean) {
  const isRef = (type: string) => program.classByName.has(type);
  const info = new Map<number, ParamInfo>();
  for (const fn of program.functions) for (const param of fn.params) if (isRef(param.type)) info.set(param.id, { local: true, reach: true, uncalled: false });
  const byCallee = new Map<number, { caller: number; call: FunctionGraph['calls'][number] }[]>();
  for (const graph of escape.graphs)
    for (const call of graph.calls) {
      if (!byCallee.has(call.callee)) byCallee.set(call.callee, []);
      byCallee.get(call.callee)!.push({ caller: graph.fn, call });
    }
  const keyOk = (graph: FunctionGraph, key: ObjectKey): boolean => {
    const object = graph.objects.get(key);
    if (object && object.state === GLOBAL_ESCAPE) return false;
    if (key === 'ext') return false;
    if (key[0] === 's') return true;
    const param = info.get(Number(key.slice(1)));
    if (!param) return false;
    return key[0] === 'p' ? param.local : param.reach;
  };
  const reachable = (graph: FunctionGraph, keys: ObjectKey[]) => {
    const seen = new Set<ObjectKey>();
    const queue = [...keys];
    while (queue.length) {
      const key = queue.shift()!;
      const object = graph.objects.get(key);
      const next = key[0] === 's' && object ? [...object.fields.values()].flatMap((set) => [...set]) : key[0] === 'p' || key[0] === 'r' ? [`r${key.slice(1)}`] : [];
      for (const item of next)
        if (!seen.has(item)) {
          seen.add(item);
          queue.push(item);
        }
    }
    return [...seen];
  };
  for (let round = 0; ; round++) {
    if (round > 200) throw new Error('lock elimination: parameters did not settle');
    let changed = false;
    for (const fn of program.functions)
      fn.params.forEach((param, index) => {
        const state = info.get(param.id);
        if (!state || (!state.local && !state.reach)) return;
        const calls = byCallee.get(fn.id) ?? [];
        if (!calls.length) {
          if (!state.uncalled) {
            info.set(param.id, { local: true, reach: true, uncalled: true });
            changed = true;
          }
          return;
        }
        let local = true;
        let reach = true;
        let why: string | undefined;
        for (const { caller, call } of calls) {
          if (call.spawn && !spawnAsCall) {
            local = reach = false;
            why = T('第 {#0} 行用 spawn 启动 {#1}，对象来自另一个线程', call.line, fn.name);
            break;
          }
          const graph = escape.graphs[caller];
          const keys = call.args[index] ?? [];
          const bad = keys.find((key) => !keyOk(graph, key));
          if (bad !== undefined) {
            const at = [call.line, program.functions[caller].name, fn.name, lockObjectLabel(program, bad)] as const;
            const object = graph.objects.get(bad);
            why =
              bad === 'ext'
                ? T('第 {#0} 行 {#1} 调用 {#2} 时传入的是外部对象，不知道还有谁拿着它', ...at)
                : object && object.state === GLOBAL_ESCAPE
                  ? T('第 {#0} 行 {#1} 调用 {#2} 时传入 {#3}，它全局逃逸：{#4}', ...at, reasonText(program, object.reason))
                  : T('第 {#0} 行 {#1} 调用 {#2} 时传入 {#3}，它也不是线程私有的', ...at);
            local = reach = false;
            break;
          }
          if (!reachable(graph, keys).every((key) => keyOk(graph, key))) reach = false;
        }
        if (state.local !== local || state.reach !== reach) {
          info.set(param.id, { local, reach, uncalled: false, why: why ?? state.why });
          changed = true;
        }
      });
    if (!changed) break;
  }
  return info;
}

function decide(program: ObjectProgram, blocks: SyncBlock[], version: LockVersion, analyses: { opaque: EscapeResult; summary: EscapeResult; spawnCall: EscapeResult }): Decided {
  const options = OPTIONS[version];
  const plan: Plan = new Map();
  const real = (fate: SyncFate, extra: Partial<SyncDecision> = {}): SyncDecision => ({ fate, reasons: [], lockReal: fate === 'kept', endReal: fate === 'kept', returnReal: fate === 'kept', ...extra });
  if (options.analysis === 'none') {
    for (const block of blocks) plan.set(block.id, real('kept', { reasons: [T('照写：每次进出都加锁、解锁')] }));
    return { plan };
  }
  const escape = options.analysis === 'opaque' ? analyses.opaque : options.spawnAsCall ? analyses.spawnCall : analyses.summary;
  const params = options.params ? paramLocality(program, escape, options.spawnAsCall) : undefined;
  for (const block of blocks) {
    const graph = escape.graphs[block.fn];
    const keys = graph.locks.get(block.id) ?? [];
    const lines: string[] = [];
    let ok = true;
    for (const key of keys) {
      const object = graph.objects.get(key)!;
      const label = lockObjectLabel(program, key);
      if (object.kind === 'site') {
        if (object.state === GLOBAL_ESCAPE) {
          ok = false;
          lines.push(T('{#0}：全局逃逸，{#1}', label, reasonText(program, object.reason)));
        } else if (object.state === NO_ESCAPE) lines.push(T('{#0}：不逃逸，只在 {#1} 里用', label, program.functions[block.fn].name));
        else lines.push(T('{#0}：参数逃逸，只是传给别的函数用一下，没被存起来', label));
      } else if (object.kind === 'ext') {
        ok = false;
        lines.push(T('{#0}：{#1}', label, reasonText(program, { kind: 'external' })));
      } else if (object.state === GLOBAL_ESCAPE) {
        ok = false;
        lines.push(T('{#0}：全局逃逸，{#1}', label, reasonText(program, object.reason)));
      } else if (!params) {
        ok = false;
        lines.push(T('{#0}：调用者传进来的，只看这个函数不知道还有谁拿着它', label));
      } else {
        const param = params.get(object.variable!)!;
        const fine = key[0] === 'p' ? param.local : param.reach;
        if (param.uncalled) lines.push(T('{#0}：没有地方调用 {#1}，这个块不会执行', label, program.functions[block.fn].name));
        else if (fine) lines.push(T('{#0}：每个调用者传进来的都是线程私有的对象', label));
        else {
          ok = false;
          lines.push(T('{#0}：{#1}', label, param.why ?? T('调用者传进来的对象的字段可能指向线程共享的对象')));
        }
      }
    }
    if (!keys.length) lines.push(T('它只可能是 null：运行到这里会报空引用，加不加锁都一样'));
    plan.set(block.id, ok ? real('local', { reasons: lines }) : real('kept', { reasons: lines }));
  }
  if (!options.merge) return { plan, params };
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const variableName = (block: SyncBlock) => program.vars[block.variable!].name;
  // An inner lock of the same variable, unchanged inside the outer block, only re-enters a lock already held.
  for (const block of blocks) {
    if (plan.get(block.id)!.fate !== 'kept' || block.variable === undefined) continue;
    for (let id = block.outer; id !== undefined; id = byId.get(id)!.outer) {
      const outer = byId.get(id)!;
      if (outer.variable !== block.variable || outer.assigns.includes(block.variable)) continue;
      plan.set(block.id, real('nested', { outer: outer.id, reasons: [T('外面第 {#0} 行的 synchronized ({#1}) 已经拿着同一个对象的锁，{#1} 在里面没被重新赋值：再加一次只是重入', outer.line, variableName(block))] }));
      break;
    }
  }
  // Blocks right next to each other that lock the same unchanged variable: nothing runs between the unlock and the lock.
  const linked = (block: SyncBlock) => {
    if (block.next === undefined || block.variable === undefined || block.assigns.includes(block.variable)) return undefined;
    const next = byId.get(block.next)!;
    if (next.variable !== block.variable || plan.get(block.id)!.fate !== 'kept' || plan.get(next.id)!.fate !== 'kept') return undefined;
    return next;
  };
  const followers = new Set(blocks.flatMap((block) => (linked(block) ? [block.next!] : [])));
  for (const start of blocks) {
    if (followers.has(start.id) || !linked(start)) continue;
    const chain = [start];
    for (let next = linked(start); next; next = linked(next)) chain.push(next);
    const ids = chain.map((block) => block.id);
    chain.forEach((block, index) => {
      const first = index === 0;
      const last = index === chain.length - 1;
      const reason = first
        ? T('和紧接着的第 {#0} 行的块合并：这里加锁，块结束时先不解锁', chain[1].line)
        : last
          ? T('和前面第 {#0} 行的块合并：进入时不再加锁，块结束时才解锁', chain[index - 1].line)
          : T('和前后的块合并：进出都不加锁、解锁');
      plan.set(block.id, { fate: 'merged', chain: ids, reasons: [reason], lockReal: first, endReal: last, returnReal: true });
    });
  }
  return { plan, params };
}

/* ------------------------------------------------------------- running */

type Ref = { ref: number };
type Val = Value | null | Ref | undefined;
const isRef = (value: Val): value is Ref => typeof value === 'object' && value !== null;

interface HeapObj {
  id: number;
  cls: number;
  site: number;
  fields: Val[];
  /** Thread holding the monitor, -1 when free; count is the depth of re-entry. */
  owner: number;
  count: number;
  /** Threads that read or wrote a field of it, or entered a synchronized block on it. */
  users: Set<number>;
  /** Threads that entered a block on it whose lock this version removed. */
  elidedBy: Set<number>;
  /** Threads waiting for its monitor. */
  waiters: Set<number>;
}
interface Frame {
  fn: number;
  pc: number;
  slots: Val[];
  ret: number;
}
/** How a thread entered a block: took the lock, skipped it (thread-local), or already held it (nested or merged). */
export type HeldHow = 'real' | 'elided' | 'reuse';
/** A synchronized block a thread is inside, whether or not the lock was really taken. */
interface Held {
  sync: number;
  obj: number;
  line: number;
  how: HeldHow;
}
/** A field this thread read and has not written since; `by` is set once another thread writes it. */
interface Read {
  line: number;
  value: string;
  by?: number;
  written?: string;
}
interface Thread {
  id: number;
  name: string;
  /** The function it started in. */
  fn: number;
  frames: Frame[];
  done: boolean;
  /** Object whose monitor it waits for; 0 when it can run. */
  blocked: number;
  held: Held[];
  reads: Map<string, Read>;
}

export interface Action {
  thread: string;
  line: number;
  text: string;
}
export interface SnapshotThread {
  name: string;
  fn: string;
  line: number;
  state: 'running' | 'waiting' | 'done';
  waitingFor?: string;
  /** Blocks it is inside, outermost first: the object and how the thread entered. */
  held: { object: string; line: number; how: HeldHow }[];
}
export interface SnapshotObject {
  name: string;
  owner?: string;
  count: number;
  fields: string[];
  waiters: string[];
}
export interface LockSnapshot {
  threads: SnapshotThread[];
  objects: SnapshotObject[];
}
export type LockEventKind = 'wait' | 'overlap' | 'leak' | 'lost' | 'deadlock';
export interface LockEvent {
  kind: LockEventKind;
  message: string;
  line: number;
  thread: string;
  /** The object the event is about. */
  object: string;
  snapshot: LockSnapshot;
  before: Action[];
  after: Action[];
}
export interface SyncCount {
  /** Times a thread entered the block. */
  enters: number;
  /** Lock and unlock instructions really executed for it. */
  locks: number;
  unlocks: number;
}

export interface LockRun {
  version: LockVersion;
  output: Value[];
  error?: string;
  limited?: string;
  exit?: Value;
  /** Instructions executed; taking and releasing locks are not counted. */
  steps: number;
  threads: number;
  enters: number;
  locks: number;
  unlocks: number;
  /** Real lock operations on a monitor the thread already held. */
  reentrant: number;
  /** Lock and unlock operations this version skipped. */
  elided: number;
  /** Times a thread found a lock taken and had to wait. */
  waits: number;
  /** Hash over every instruction executed (thread, function, position) and the output. */
  trace: number;
  perSync: Record<number, SyncCount>;
  /** Two threads inside synchronized blocks on the same object at once. */
  overlaps: string[];
  /** A removed lock on an object another thread also used. */
  leaks: string[];
  /** A thread wrote a field that another thread had changed since this thread read it. */
  lost: string[];
  events: LockEvent[];
  eventsTruncated: boolean;
}

class ProgramError {
  /** `everyone` errors belong to no single thread (a deadlock). */
  constructor(
    readonly message: string,
    readonly everyone = false,
  ) {}
}
class LimitError {
  constructor(readonly message: string) {}
}

export const runtimeName = (program: ObjectProgram, cls: number, id: number) => `${program.classes[cls].name}@${id}`;

function execute(program: ObjectProgram, functions: LFunction[], blocks: SyncBlock[], plan: Plan, config: LockConfig, version: LockVersion): LockRun {
  const run: LockRun = {
    version, output: [], steps: 0, threads: 1, enters: 0, locks: 0, unlocks: 0, reentrant: 0, elided: 0, waits: 0, trace: 2166136261,
    perSync: Object.fromEntries(blocks.map((block) => [block.id, { enters: 0, locks: 0, unlocks: 0 }])), overlaps: [], leaks: [], lost: [], events: [], eventsTruncated: false,
  };
  const syncLine = new Map(blocks.map((block) => [block.id, block.line]));
  const heap: HeapObj[] = [];
  const globals: Val[] = program.globals.map((g) => (g.initial === undefined ? null : g.initial));
  const threads: Thread[] = [];
  let line = 0;
  let current: Thread | undefined;
  const obj = (id: number) => heap[id - 1];
  const name = (id: number) => runtimeName(program, obj(id).cls, id);
  const label = (thread: Thread) => (thread.id === 0 ? 'main' : `T${thread.id}`);
  const mix = (value: number) => {
    run.trace = Math.imul(run.trace ^ (value & 0xffff), 16777619) >>> 0;
    run.trace = Math.imul(run.trace ^ (value >>> 16), 16777619) >>> 0;
  };
  const valueText = (value: Val) => (isRef(value) ? name(value.ref) : value === undefined ? '?' : String(value));

  /* ---------- the timeline and events */
  const recent: Action[] = [];
  const waiting: LockEvent[] = [];
  const act = (thread: Thread, text: string) => {
    const action = { thread: label(thread), line, text };
    recent.push(action);
    if (recent.length > TIMELINE_BEFORE) recent.shift();
    for (const event of waiting) event.after.push(action);
    for (let index = waiting.length - 1; index >= 0; index--) if (waiting[index].after.length >= TIMELINE_AFTER) waiting.splice(index, 1);
  };
  const snapshot = (focus: number): LockSnapshot => {
    const pick: number[] = [];
    const want = (id: number) => {
      if (id && !pick.includes(id) && pick.length < MAX_LOCK_SNAPSHOT) pick.push(id);
    };
    want(focus);
    for (const thread of threads) {
      thread.held.forEach((item) => want(item.obj));
      want(thread.blocked);
    }
    for (const item of heap) if (item.owner >= 0) want(item.id);
    pick.sort((a, b) => a - b);
    return {
      threads: threads.map((thread) => {
        const top = thread.frames.at(-1);
        return {
          name: label(thread),
          fn: functions[top ? top.fn : thread.fn].name,
          line: thread.done || !top ? 0 : (functions[top.fn].code[top.pc]?.line ?? 0),
          state: thread.done ? 'done' : thread.blocked ? 'waiting' : 'running',
          waitingFor: thread.blocked ? name(thread.blocked) : undefined,
          held: thread.held.map((item) => ({ object: name(item.obj), line: syncLine.get(item.sync)!, how: item.how })),
        };
      }),
      objects: pick.map((id) => {
        const item = obj(id);
        return {
          name: name(id),
          owner: item.owner >= 0 ? label(threads[item.owner]) : undefined,
          count: item.count,
          fields: item.fields.map((value, index) => `${program.classes[item.cls].fields[index].name} = ${valueText(value)}`),
          waiters: [...item.waiters].map((id) => label(threads[id])),
        };
      }),
    };
  };
  const event = (kind: LockEventKind, message: string, thread: Thread, object: number) => {
    if (run.events.length >= MAX_LOCK_EVENTS) {
      run.eventsTruncated = true;
      return;
    }
    const item: LockEvent = { kind, message, line, thread: label(thread), object: name(object), snapshot: snapshot(object), before: [...recent], after: [] };
    run.events.push(item);
    waiting.push(item);
  };

  /* ---------- audits */
  const use = (thread: Thread, item: HeapObj) => {
    if (item.users.has(thread.id)) return;
    item.users.add(thread.id);
    const other = [...item.elidedBy].find((id) => id !== thread.id);
    if (other !== undefined) leak(item, threads[other], thread);
  };
  const leak = (item: HeapObj, elided: Thread, other: Thread) => {
    if (run.leaks.length) return;
    const message = T('{#0} 进锁 {#1} 的 synchronized 块时没有加锁，可 {#2} 也拿到过 {#1}：它不是线程私有的。', label(elided), name(item.id), label(other));
    run.leaks.push(message);
    event('leak', message, current ?? other, item.id);
  };

  /* ---------- threads */
  const startThread = (fn: number, args: Val[]) => {
    if (threads.filter((thread) => !thread.done).length === MAX_THREADS) throw new ProgramError(T('同时最多 {#0} 个线程（含 main）。', MAX_THREADS));
    if (threads.length > MAX_SPAWNS) throw new ProgramError(T('一次运行最多用 spawn 启动 {#0} 个线程。', MAX_SPAWNS));
    const slots: Val[] = new Array(functions[fn].slots.length).fill(undefined);
    args.forEach((value, index) => (slots[index] = value));
    const thread: Thread = { id: threads.length, name: '', fn, frames: [{ fn, pc: 0, slots, ret: -1 }], done: false, blocked: 0, held: [], reads: new Map() };
    thread.name = label(thread);
    threads.push(thread);
    if (thread.id > 0) run.threads++;
    return thread;
  };

  /** Enter a synchronized block; false if the thread has to wait. */
  const enter = (thread: Thread, frame: Frame, sync: number, slot: number) => {
    const value = frame.slots[slot];
    if (!isRef(value)) throw new ProgramError(T('第 {#0} 行 synchronized 的对象是 null。', line));
    const item = obj(value.ref);
    const decision = plan.get(sync)!;
    if (decision.lockReal) {
      if (item.owner >= 0 && item.owner !== thread.id) {
        if (thread.blocked !== item.id) {
          thread.blocked = item.id;
          item.waiters.add(thread.id);
          run.waits++;
          act(thread, T('等 {#0} 的锁，它在 {#1} 手里', name(item.id), label(threads[item.owner])));
          if (version === 'keep' && run.waits === 1)
            event('wait', T('{#0} 要进第 {#1} 行的 synchronized 块，可 {#2} 的锁在 {#3} 手里，只好等它解锁。', label(thread), line, name(item.id), label(threads[item.owner])), thread, item.id);
        }
        return false;
      }
      if (item.owner === thread.id) run.reentrant++;
      item.owner = thread.id;
      item.count++;
      run.locks++;
      run.perSync[sync].locks++;
      act(thread, item.count > 1 ? T('加锁 {#0}（重入，第 {#1} 层）', name(item.id), item.count) : T('加锁 {#0}', name(item.id)));
    } else {
      run.elided++;
      act(
        thread,
        decision.fate === 'local'
          ? T('进入第 {#0} 行的块，不加锁（{#1}）', syncLine.get(sync)!, name(item.id))
          : T('进入第 {#0} 行的块：{#1} 的锁已经拿着，不再加锁', syncLine.get(sync)!, name(item.id)),
      );
    }
    if (slot >= functions[frame.fn].vars) frame.slots[slot] = undefined;
    thread.blocked = 0;
    item.waiters.delete(thread.id);
    run.enters++;
    run.perSync[sync].enters++;
    // Mutual exclusion: no other thread may be inside a block on the same object.
    const inside = threads.find((other) => other !== thread && other.held.some((held) => held.obj === item.id));
    thread.held.push({ sync, obj: item.id, line, how: decision.lockReal ? 'real' : decision.fate === 'local' ? 'elided' : 'reuse' });
    if (inside && !run.overlaps.length) {
      const there = inside.held.find((held) => held.obj === item.id)!;
      const message = T('{#0} 进了第 {#1} 行锁 {#2} 的块，{#3} 还在第 {#4} 行锁 {#2} 的块里：两个线程同时在临界区里。', label(thread), line, name(item.id), label(inside), syncLine.get(there.sync)!);
      run.overlaps.push(message);
      event('overlap', message, thread, item.id);
    }
    // Only a lock removed as thread-local claims that no other thread ever has the object.
    if (decision.fate === 'local' && !item.elidedBy.has(thread.id)) {
      item.elidedBy.add(thread.id);
      const other = [...item.users].find((id) => id !== thread.id);
      if (other !== undefined) leak(item, thread, threads[other]);
    }
    use(thread, item);
    return true;
  };
  const leave = (thread: Thread, sync: number, exit: 'end' | 'return') => {
    const held = thread.held.pop();
    if (!held || held.sync !== sync) throw new Error('lock elimination: unbalanced synchronized blocks');
    const decision = plan.get(sync)!;
    const item = obj(held.obj);
    if (exit === 'end' ? decision.endReal : decision.returnReal) {
      if (item.owner !== thread.id || item.count === 0) throw new Error('lock elimination: unlocking a monitor the thread does not hold');
      item.count--;
      run.unlocks++;
      run.perSync[sync].unlocks++;
      if (item.count === 0) {
        item.owner = -1;
        // Everyone waiting tries again on their next turn; nobody is handed the lock.
        for (const id of item.waiters) threads[id].blocked = 0;
        act(thread, T('解锁 {#0}', name(item.id)));
      } else act(thread, T('解锁 {#0}（还剩 {#1} 层）', name(item.id), item.count));
    } else {
      run.elided++;
      act(
        thread,
        decision.fate === 'local'
          ? T('离开第 {#0} 行的块，不解锁（{#1}）', syncLine.get(sync)!, name(item.id))
          : T('离开第 {#0} 行的块，先不解锁（{#1}）', syncLine.get(sync)!, name(item.id)),
      );
    }
  };
  /** Take and release locks at the thread's position: they cost no instruction. False if it has to wait. */
  const settle = (thread: Thread) => {
    for (;;) {
      if (thread.done) return true;
      const frame = thread.frames.at(-1)!;
      const ins = functions[frame.fn].code[frame.pc];
      if (ins.op === 'lock') {
        line = ins.line;
        if (!enter(thread, frame, ins.sync, ins.obj)) return false;
      } else if (ins.op === 'unlock') {
        line = ins.line;
        leave(thread, ins.sync, ins.exit);
      } else return true;
      frame.pc++;
    }
  };

  const check = (value: Val, what: 'load' | 'store', field: string): HeapObj => {
    if (!isRef(value)) throw new ProgramError(what === 'load' ? T('空引用：读字段 {#0} 时对象是 null。', field) : T('空引用：写字段 {#0} 时对象是 null。', field));
    return obj(value.ref);
  };

  const step = (thread: Thread) => {
    if (++run.steps > RUN_STEPS) throw new LimitError(T('执行的指令超过 {#0} 条，停下来不再判定。', RUN_STEPS));
    const frame = thread.frames.at(-1)!;
    const fn = functions[frame.fn];
    const ins = fn.code[frame.pc];
    line = ins.line;
    mix(thread.id * 4096 + frame.fn * 64 + (frame.pc & 63));
    mix(frame.pc);
    const read = (slot: number) => {
      const value = frame.slots[slot];
      if (slot >= fn.vars) frame.slots[slot] = undefined;
      return value;
    };
    const num = (slot: number) => read(slot) as Value;
    let next = frame.pc + 1;
    switch (ins.op) {
      case 'const':
        frame.slots[ins.dst] = ins.value;
        break;
      case 'copy':
        frame.slots[ins.dst] = read(ins.src);
        break;
      case 'getg':
        frame.slots[ins.dst] = globals[ins.global];
        break;
      case 'setg':
        globals[ins.global] = read(ins.src);
        break;
      case 'load': {
        const item = check(read(ins.obj), 'load', ins.name);
        const value = item.fields[ins.field];
        frame.slots[ins.dst] = value;
        use(thread, item);
        thread.reads.set(`${item.id}.${ins.field}`, { line, value: valueText(value) });
        act(thread, T('读 {#0}.{#1}，得到 {#2}', name(item.id), ins.name, valueText(value)));
        break;
      }
      case 'store': {
        const item = check(read(ins.obj), 'store', ins.name);
        const value = read(ins.src);
        item.fields[ins.field] = value;
        use(thread, item);
        act(thread, T('写 {#0}.{#1} = {#2}', name(item.id), ins.name, valueText(value)));
        const key = `${item.id}.${ins.field}`;
        const stale = thread.reads.get(key);
        thread.reads.delete(key);
        for (const other of threads) {
          const seen = other === thread ? undefined : other.reads.get(key);
          if (seen && seen.by === undefined) {
            seen.by = thread.id;
            seen.written = valueText(value);
          }
        }
        if (stale?.by !== undefined && !run.lost.length) {
          const message = T('{#0} 在第 {#1} 行写 {#2}.{#3} = {#4}：它在第 {#5} 行读到的是 {#6}，之后 {#7} 已经把它改成 {#8}，{#7} 的这次更新被覆盖了。', label(thread), line, name(item.id), ins.name, valueText(value), stale.line, stale.value, label(threads[stale.by]), stale.written!);
          run.lost.push(message);
          if (version === 'keep' || isWrongLockVersion(version)) event('lost', message, thread, item.id);
        }
        break;
      }
      case 'new': {
        if (heap.length === RUN_OBJECTS) throw new LimitError(T('创建的对象超过 {#0} 个，停下来不再判定。', RUN_OBJECTS));
        const item: HeapObj = { id: heap.length + 1, cls: ins.cls, site: ins.site, fields: ins.args.map(read), owner: -1, count: 0, users: new Set([thread.id]), elidedBy: new Set(), waiters: new Set() };
        heap.push(item);
        frame.slots[ins.dst] = { ref: item.id };
        break;
      }
      case 'call': {
        if (thread.frames.length === RUN_DEPTH) throw new LimitError(T('调用深度超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
        const slots: Val[] = new Array(functions[ins.fn].slots.length).fill(undefined);
        ins.args.map(read).forEach((value, index) => (slots[index] = value));
        frame.pc = next;
        thread.frames.push({ fn: ins.fn, pc: 0, slots, ret: ins.dst });
        return;
      }
      case 'spawn':
        startThread(ins.fn, ins.args.map(read));
        break;
      case 'bin': {
        const left = num(ins.left);
        const right = num(ins.right);
        try {
          frame.slots[ins.dst] = evaluateBinary(ins.operator, left, right);
        } catch (error) {
          throw new ProgramError(error instanceof Error ? error.message : String(error));
        }
        break;
      }
      case 'neg': {
        const value = num(ins.src);
        try {
          frame.slots[ins.dst] = evaluateBinary('-', 0, value);
        } catch (error) {
          throw new ProgramError(error instanceof Error ? error.message : String(error));
        }
        break;
      }
      case 'print': {
        const value = num(ins.src);
        run.output.push(value);
        mix(typeof value === 'number' ? value : value ? 1 : 0);
        act(thread, T('输出 {#0}', String(value)));
        break;
      }
      case 'jump':
        next = ins.to;
        break;
      case 'branch':
        if (read(ins.test) === false) next = ins.to;
        break;
      case 'lock':
      case 'unlock':
        throw new Error('lock elimination: locks are taken by settle');
      case 'ret': {
        const value = read(ins.src);
        thread.frames.pop();
        const caller = thread.frames.at(-1);
        if (!caller) {
          if (thread.held.length) throw new Error('lock elimination: a thread ended inside a synchronized block');
          thread.done = true;
          if (thread.id === 0) run.exit = value as Value;
          return;
        }
        if (frame.ret >= 0) caller.slots[frame.ret] = value;
        return;
      }
    }
    frame.pc = next;
  };

  const deadlock = () => {
    const stuck = threads.filter((thread) => !thread.done);
    const parts = stuck.map((thread) => T('{#0} 等 {#1}（{#2} 拿着）', label(thread), name(thread.blocked), label(threads[obj(thread.blocked).owner])));
    const message = T('死锁：{#0}，谁也走不下去。', parts.join(T('、')));
    if (version === 'keep') {
      const first = stuck[0];
      const frame = first.frames.at(-1)!;
      line = functions[frame.fn].code[frame.pc].line;
      event('deadlock', message, first, first.blocked);
    }
    return new ProgramError(message, true);
  };

  try {
    current = startThread(program.main, []);
    settle(current);
    let index = 0;
    let slice = 0;
    const runnable = (thread: Thread) => !thread.done && !thread.blocked;
    while (threads.some((thread) => !thread.done)) {
      let thread = threads[index];
      if (!runnable(thread) || slice >= config.quantum) {
        let found = -1;
        for (let offset = 1; offset <= threads.length; offset++) {
          const candidate = (index + offset) % threads.length;
          if (runnable(threads[candidate])) {
            found = candidate;
            break;
          }
        }
        if (found < 0) throw deadlock();
        index = found;
        slice = 0;
        thread = threads[index];
        current = thread;
        // A thread woken by an unlock tries its lock again; it may have to wait once more.
        if (!settle(thread)) continue;
      }
      current = thread;
      step(thread);
      slice++;
      settle(thread);
    }
  } catch (error) {
    if (error instanceof ProgramError) run.error = threads.length > 1 && current && !error.everyone ? T('线程 {#0}：{#1}', label(current), error.message) : error.message;
    else if (error instanceof LimitError) run.limited = error.message;
    else throw error;
  }
  return run;
}

/* ------------------------------------------------------------- verdicts */

export type LockVerdict = 'same' | 'race' | 'different' | 'unknown';

export function compareLockRun(keep: LockRun, run: LockRun): LockVerdict {
  if (keep.limited || run.limited) return 'unknown';
  if (run.output.length !== keep.output.length || run.output.some((value, index) => value !== keep.output[index])) return 'different';
  if (run.error !== keep.error || run.exit !== keep.exit) return 'different';
  if (run.overlaps.length || run.leaks.length) return 'race';
  return 'same';
}

export const atomicOps = (run: LockRun) => run.locks + run.unlocks;
export const lockStopText = (run: LockRun) => run.limited ?? run.error ?? T('main 返回 {#0}', String(run.exit));

export function lockVersionName(version: LockVersion) {
  switch (version) {
    case 'keep':
      return T('照写加锁');
    case 'local':
      return T('只看本函数');
    case 'escape':
      return T('逃逸分析');
    case 'params':
      return T('看形参从哪里来');
    case 'merge':
      return T('再合并相邻与嵌套的锁');
    case 'spawnCall':
      return T('把 spawn 当成普通调用');
  }
}

export function fateText(fate: SyncFate) {
  switch (fate) {
    case 'kept':
      return T('加锁');
    case 'local':
      return T('消除');
    case 'nested':
      return T('重入，去掉');
    case 'merged':
      return T('合并');
  }
}

/* ------------------------------------------------------------- analysis */

export type LockFrame =
  | { kind: 'blocks'; message: string }
  | { kind: 'version'; version: LockVersion; message: string }
  | { kind: 'event'; version: LockVersion; event: number; message: string }
  | { kind: 'complete'; message: string };

export interface ParamRow {
  fn: string;
  name: string;
  local: boolean;
  uncalled: boolean;
  why?: string;
}
export interface LockAnalysis {
  program: ObjectProgram;
  functions: LFunction[];
  config: LockConfig;
  configLine?: number;
  blocks: SyncBlock[];
  /** What each block's lock expression may point to, from the escape analysis with summaries. */
  objects: Record<number, string[]>;
  plans: Record<LockVersion, Record<number, SyncDecision>>;
  /** For the versions that look at callers: each reference parameter and whether it only ever gets thread-local objects. */
  params: Partial<Record<LockVersion, ParamRow[]>>;
  runs: Record<LockVersion, LockRun>;
  verdicts: Record<LockVersion, LockVerdict>;
  /** Did the version execute the same instructions in the same order as the version that keeps every lock? */
  sameOrder: Record<LockVersion, boolean>;
  frames: LockFrame[];
}

export function analyzeLocksProgram(source: string): LockAnalysis {
  const { config, line } = parseLockConfig(source);
  let program: ObjectProgram;
  try {
    program = checkObjects(parseObjects(source, { threads: true, locks: true }), source);
  } catch (error) {
    if (error instanceof CompileError) throw new CompileError({ ...error.diagnostic, stage: 'locks' });
    throw error;
  }
  const functions = lowerThreads(program);
  const blocks = collectBlocks(program);
  const analyses = {
    opaque: analyzeEscape(program, { calls: 'opaque' }),
    summary: analyzeEscape(program),
    spawnCall: analyzeEscape(program, { spawn: 'call' }),
  };
  const decided = Object.fromEntries(LOCK_VERSIONS.map((version) => [version, decide(program, blocks, version, analyses)])) as Record<LockVersion, Decided>;
  const runs = Object.fromEntries(LOCK_VERSIONS.map((version) => [version, execute(program, functions, blocks, decided[version].plan, config, version)])) as Record<LockVersion, LockRun>;
  const verdicts = Object.fromEntries(LOCK_VERSIONS.map((version) => [version, compareLockRun(runs.keep, runs[version])])) as Record<LockVersion, LockVerdict>;
  const sameOrder = Object.fromEntries(LOCK_VERSIONS.map((version) => [version, runs[version].trace === runs.keep.trace && runs[version].steps === runs.keep.steps])) as Record<LockVersion, boolean>;
  const objects = Object.fromEntries(blocks.map((block) => [block.id, (analyses.summary.graphs[block.fn].locks.get(block.id) ?? []).map((key) => lockObjectLabel(program, key))]));
  const params: Partial<Record<LockVersion, ParamRow[]>> = {};
  for (const version of LOCK_VERSIONS) {
    const info = decided[version].params;
    if (!info) continue;
    params[version] = program.functions.flatMap((fn) =>
      fn.params.flatMap((param) => {
        const item = info.get(param.id);
        return item ? [{ fn: fn.name, name: param.name, local: item.local, uncalled: item.uncalled, why: item.local ? undefined : item.why }] : [];
      }),
    );
  }
  const base: Base = {
    program, functions, config, configLine: line, blocks, objects, runs, verdicts, sameOrder, params,
    plans: Object.fromEntries(LOCK_VERSIONS.map((version) => [version, Object.fromEntries(decided[version].plan)])) as Record<LockVersion, Record<number, SyncDecision>>,
  };
  const frames: LockFrame[] = [{ kind: 'blocks', message: blocksSummary(base) }];
  for (const version of LOCK_VERSIONS) {
    frames.push({ kind: 'version', version, message: versionSummary(base, version) });
    runs[version].events.forEach((item, index) => frames.push({ kind: 'event', version, event: index, message: item.message }));
  }
  frames.push({ kind: 'complete', message: completeSummary(base) });
  return { ...base, frames };
}

export function analyzeLocks(source: string) {
  try {
    return { ok: true as const, analysis: analyzeLocksProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}

type Base = Omit<LockAnalysis, 'frames'>;

const outputList = (output: Value[]) => output.map(String).join(', ') || T('无');
const removedBlocks = (plan: Record<number, SyncDecision>, fate: SyncFate) => Object.values(plan).filter((decision) => decision.fate === fate).length;

function blocksSummary({ blocks, runs, config }: Base) {
  const keep = runs.keep;
  return sentences([
    blocks.length
      ? T('这段程序有 {#0} 个 synchronized 块。先做实验 34 的逃逸分析，看每个块锁住的对象会不会被别的线程拿到。', blocks.length)
      : T('这段程序没有 synchronized 块，六个版本都一样。'),
    keep.threads > 1
      ? T('一共跑了 {#0} 个线程。调度器让每个线程连续执行 {#1} 条指令再轮到下一个；加锁、解锁不算指令，先后顺序每次都一样。', keep.threads, config.quantum)
      : T('这段程序只有 main 一个线程。'),
    T('照写加锁的执行进出 synchronized 块 {#0} 次，加锁、解锁一共 {#1} 次原子操作，线程等锁 {#2} 次，输出 {#3}。', keep.enters, atomicOps(keep), keep.waits, outputList(keep.output)),
  ]);
}

function outcome(base: Base, version: LockVersion) {
  const run = base.runs[version];
  switch (base.verdicts[version]) {
    case 'unknown':
      return T('超出执行上限，不判定。');
    case 'different':
      return T('输出、报错或返回值和照写加锁的执行不同。');
    case 'race':
      return T('输出碰巧和照写加锁的执行相同，可去掉的锁其实有别的线程要用，这次没出错只是运气。');
    case 'same': {
      if (version === 'keep') return '';
      const saved = atomicOps(base.runs.keep) - atomicOps(run);
      if (!base.sameOrder[version]) return T('输出、报错和返回值都和照写加锁的执行一致。');
      return saved
        ? T('每条指令执行的先后顺序都和照写加锁的执行完全相同，输出也一样；少了 {#0} 次原子操作。', saved)
        : T('每条指令执行的先后顺序和输出都和照写加锁的执行完全相同。');
    }
  }
}

function versionSummary(base: Base, version: LockVersion) {
  const run = base.runs[version];
  const plan = base.plans[version];
  const intro = (() => {
    switch (version) {
      case 'keep':
        return T('照写加锁：每进一次 synchronized 块就真的加锁一次，离开时解锁一次。每次加锁、解锁都是一次原子操作；锁在别的线程手里，只好等。这是对照的基准。');
      case 'local':
        return T('只看本函数：逃逸分析不看被调函数里面做了什么，对象只要传给了别的函数，就算全局逃逸。只有锁住的对象都是本函数自己创建、又从没交出去过，才去掉加锁和解锁。');
      case 'escape':
        return T('逃逸分析：用实验 34 的函数摘要，对象传给只是用一下的函数，还是参数逃逸。原书说参数逃逸的对象也能做锁消除，别的线程拿不到它。可锁住的是形参指向的对象时，只看这个函数，不知道调用者传进来的是什么，只好留着。');
      case 'params':
        return T('看形参从哪里来：锁住的是形参指向的对象时，去看调用这个函数的每个地方；处处传进来的都是线程私有的对象，这把锁也能去掉。用 spawn 启动的函数，形参的对象来自另一个线程，不算。');
      case 'merge':
        return T('再合并相邻与嵌套的锁：在上一版的基础上，对留下的锁再做两件事。外面已经拿着同一个变量的锁，里面再加只是重入，去掉里面这一对。两个块紧挨着、锁同一个变量，中间没有别的指令，就去掉前一个块的解锁和后一个块的加锁，这叫锁粗化。不跨过循环合并。');
      case 'spawnCall':
        return T('把 spawn 当成普通调用（故意做错）：和上一版一样，只是逃逸分析忘了 spawn 会把实参交给另一个线程，把它当成普通的函数调用。');
    }
  })();
  const removed = removedBlocks(plan, 'local');
  const nested = removedBlocks(plan, 'nested');
  const merged = removedBlocks(plan, 'merged');
  const changes = [
    removed && T('消除了 {#0} 个块的锁', removed),
    nested && T('去掉 {#0} 个重入的锁', nested),
    merged && T('把 {#0} 个块合并成几段', merged),
  ].filter(Boolean);
  return sentences([
    intro,
    version !== 'keep' && (changes.length ? T('这一版{#0}。', changes.join(T('，'))) : T('这一版一把锁也没去掉。')),
    T('执行时真正加锁 {#0} 次、解锁 {#1} 次，线程等锁 {#2} 次。', run.locks, run.unlocks, run.waits),
    outcome(base, version),
    run.overlaps[0],
    run.leaks[0],
    run.eventsTruncated && T('回放最多显示 {#0} 个事件；对照表仍按整次执行统计。', MAX_LOCK_EVENTS),
  ]);
}

function completeSummary(base: Base) {
  const { runs, verdicts } = base;
  const correct = CORRECT_LOCK_VERSIONS.filter((version) => version !== 'keep');
  const same = correct.filter((version) => verdicts[version] === 'same' && base.sameOrder[version]).length;
  const wrong = verdicts.spawnCall;
  return sentences([
    T('对照：{#0} 个正确的优化版本里，{#1} 个执行的指令和先后顺序都与照写加锁完全相同。', correct.length, same),
    T('原子操作：照写加锁 {#0} 次，只看本函数 {#1} 次，逃逸分析 {#2} 次，看形参从哪里来 {#3} 次，再合并相邻与嵌套的锁 {#4} 次。', atomicOps(runs.keep), atomicOps(runs.local), atomicOps(runs.escape), atomicOps(runs.params), atomicOps(runs.merge)),
    wrong === 'same'
      ? base.blocks.some((block) => base.plans.spawnCall[block.id].fate !== base.plans.merge[block.id].fate)
        ? T('把 spawn 当成普通调用的版本多去掉了锁，这次碰巧没出错；换个调度节奏可能就会出错。')
        : T('这段程序里，把 spawn 当成普通调用不影响哪把锁能去掉。')
      : wrong === 'race'
        ? T('把 spawn 当成普通调用的版本去掉了别的线程也要用的锁：输出碰巧一样，但互斥已经被打破。')
        : wrong === 'different'
          ? T('把 spawn 当成普通调用的版本去掉了别的线程也要用的锁，输出变了。')
          : T('把 spawn 当成普通调用的版本超出执行上限，不判定。'),
  ]);
}

export { exprText };
