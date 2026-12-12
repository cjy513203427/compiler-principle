import { T } from '../i18n';
import { CompileError, type Value } from './model';
import { evaluateBinary } from './operations';
import {
  RUN_DEPTH,
  RUN_OBJECTS,
  RUN_STATEMENTS,
  checkObjects,
  parseObjects,
  type ObjectProgram,
  type OExpr,
  type OStmt,
  type RValue,
} from './escape';

// Lab 35: generational and incremental garbage collection. The object dialect of lab 34 runs on an
// interpreter whose heap has a fixed size; every allocation is a safepoint where a collector may
// run. Five collectors run the same program: a stop-the-world full collector, a generational one
// (copying young generation, mark-compact old generation, remembered set kept by a write barrier),
// an incremental tri-color marker (Dijkstra-style barrier, root rescan at the end), and the last two
// without their barrier. A run without any collection gives the expected behavior, and every
// collection is checked against an independent reachability computation.

export interface HeapConfig {
  /** Bytes in each half of the young generation (the other half stays empty for copying). */
  young: number;
  old: number;
  /** Young collections an object must survive to be promoted. */
  age: number;
  /** Gray objects the incremental marker processes at each allocation. */
  step: number;
}
export const HEAP_DEFAULTS: HeapConfig = { young: 192, old: 384, age: 2, step: 2 };
export const HEAP_RANGES: Record<keyof HeapConfig, [number, number]> = { young: [32, 2048], old: [32, 8192], age: [1, 8], step: [1, 16] };
const HEAP_KEYS = Object.keys(HEAP_DEFAULTS) as (keyof HeapConfig)[];
/** Replay events kept per collector. */
export const MAX_EVENTS = 40;
const AUDIT_WORK = 4_000_000;

export type CollectorKind = 'full' | 'gen' | 'genNoBarrier' | 'inc' | 'incNoBarrier';
export const COLLECTORS: CollectorKind[] = ['full', 'gen', 'genNoBarrier', 'inc', 'incNoBarrier'];
type RunKind = CollectorKind | 'none';

export const WHITE = 0;
export const GRAY = 1;
export const BLACK = 2;
export type Color = typeof WHITE | typeof GRAY | typeof BLACK;

type Ref = { ref: number };
const isRef = (value: RValue): value is Ref => typeof value === 'object' && value !== null;

interface HeapObject {
  id: number;
  cls: number;
  fields: RValue[];
  bytes: number;
  line: number;
  gen: 'young' | 'old';
  age: number;
  color: Color;
  freed: boolean;
}

export interface SnapshotObject {
  id: number;
  cls: number;
  bytes: number;
  line: number;
  gen: 'young' | 'old';
  age: number;
  color: Color;
  refs: { field: string; target: number }[];
}
export interface Snapshot {
  objects: SnapshotObject[];
  roots: { label: string; target: number }[];
  remembered: number[];
  gray: number[];
  used: number;
  youngUsed: number;
  oldUsed: number;
}

export type PauseKind = 'full' | 'minor' | 'major' | 'start' | 'slice' | 'finish' | 'emergency' | 'stw';
export interface Pause {
  kind: PauseKind;
  work: number;
}

export type GcEventKind = 'minor' | 'major' | 'remember' | 'lost' | 'start' | 'slice' | 'shade' | 'unshaded' | 'finish' | 'emergency' | 'stw' | 'oom';
export interface GcEvent {
  kind: GcEventKind;
  message: string;
  line: number;
  snapshot: Snapshot;
  /** Objects this event copied, promoted, shaded or blackened. */
  touched: number[];
  /** Names of the objects this event reclaimed (no longer in the snapshot). */
  freed: string[];
  /** Pause work, for events that stop the program. */
  work?: number;
}

export interface GcRun {
  kind: RunKind;
  output: Value[];
  error?: string;
  limited?: string;
  exit?: Value;
  /** The collector reclaimed an object the program could still reach; the run stopped there. */
  broken?: string;
  oom?: string;
  statements: number;
  allocations: number;
  allocatedBytes: number;
  minor: number;
  major: number;
  /** Full collections, or incremental marking cycles. */
  cycles: number;
  pauses: Pause[];
  copied: number;
  promoted: number;
  promotedBytes: number;
  /** Reference stores that went through the write barrier. */
  barrierRuns: number;
  /** Barrier runs that recorded an old object or shaded a white one. */
  barrierHits: number;
  /** Black objects that died during marking and lived on until the next cycle. */
  floating: number;
  /** Times a black object was given a white one without a barrier. */
  invariantBreaks: number;
  /** Objects visited outside pauses (lazy sweeping). */
  sweepWork: number;
  peak: number;
  /** Disagreements with the independent reachability check; empty for a correct collector. */
  violations: string[];
  audited: boolean;
  events: GcEvent[];
  eventsTruncated: boolean;
}

export type Verdict = 'same' | 'different' | 'unknown' | 'broken' | 'oom';

export type GenGcFrame =
  | { kind: 'layout'; message: string }
  | { kind: 'collector'; collector: CollectorKind; message: string }
  | { kind: 'event'; collector: CollectorKind; event: number; message: string }
  | { kind: 'complete'; message: string };

export interface GenGcAnalysis {
  program: ObjectProgram;
  config: HeapConfig;
  /** Line of the `// heap` setting, if the program has one. */
  configLine?: number;
  /** Bytes the whole-heap collectors get: both young halves plus the old generation. */
  total: number;
  reference: GcRun;
  runs: Record<CollectorKind, GcRun>;
  verdicts: Record<CollectorKind, Verdict>;
  frames: GenGcFrame[];
}

/* ------------------------------------------------------------ the setting */

export function parseHeapConfig(source: string): { config: HeapConfig; line?: number } {
  const config = { ...HEAP_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*heap\b(.*)$/);
    if (!match) return;
    const at = { start, end: start + raw.length };
    const fail = (message: string): never => {
      throw new CompileError({ stage: 'gengc', message, ...at });
    };
    if (found !== undefined) fail(T('堆的设置只能写一行 // heap …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([a-z]+)=(\d{1,6})$/);
      const key = pair?.[1] as keyof HeapConfig | undefined;
      if (!pair || !key || !HEAP_KEYS.includes(key)) fail(T('堆的设置写成 // heap young=192 old=384 age=2 step=2，看不懂「{#0}」。', item));
      if (seen.has(key!)) fail(T('{#0} 写了两次。', key!));
      seen.add(key!);
      const value = Number(pair![2]);
      const [low, high] = HEAP_RANGES[key!];
      if (value < low || value > high) fail(T('{#0} 需要在 {#1}–{#2} 之间。', key!, low, high));
      config[key!] = value;
    }
  });
  return { config, line: found };
}

/* --------------------------------------------------------------- the runs */

class ProgramError {
  constructor(readonly message: string) {}
}
class LimitError {
  constructor(readonly message: string) {}
}
class StopError {
  constructor(
    readonly kind: 'broken' | 'oom',
    readonly message: string,
  ) {}
}
class ReturnSignal {
  constructor(readonly value: RValue) {}
}

export const objectName = (program: ObjectProgram, cls: number, id: number) => `${program.classes[cls].name}#${id}`;

function runGc(program: ObjectProgram, config: HeapConfig, kind: RunKind): GcRun {
  const run: GcRun = {
    kind, output: [], statements: 0, allocations: 0, allocatedBytes: 0, minor: 0, major: 0, cycles: 0, pauses: [], copied: 0, promoted: 0,
    promotedBytes: 0, barrierRuns: 0, barrierHits: 0, floating: 0, invariantBreaks: 0, sweepWork: 0, peak: 0, violations: [], audited: true,
    events: [], eventsTruncated: false,
  };
  const generational = kind === 'gen' || kind === 'genNoBarrier';
  const incremental = kind === 'inc' || kind === 'incNoBarrier';
  const total = config.young * 2 + config.old;
  const heap: HeapObject[] = [];
  const live = new Set<number>();
  const globals = new Map<string, RValue>();
  for (const global of program.globals) globals.set(global.name, global.initial ?? null);
  const frames: { fn: number; scopes: Map<string, RValue>[] }[] = [];
  /** Values the interpreter holds in the middle of an expression: roots too. */
  const temps: RValue[] = [];
  const fieldIndex = program.classes.map((cls) => new Map(cls.fields.map((field, index) => [field.name, index])));
  let used = 0;
  let youngUsed = 0;
  let oldUsed = 0;
  let remembered = new Set<number>();
  let marking = false;
  let gray: number[] = [];
  let line = 0;
  let auditWork = 0;

  const name = (id: number) => objectName(program, heap[id - 1].cls, id);
  const obj = (id: number) => heap[id - 1];
  const names = (ids: number[]) => ids.map(name).join(T('、'));

  const rootRefs = (): number[] => {
    const list: number[] = [];
    const add = (value: RValue | undefined) => {
      if (value !== undefined && isRef(value)) list.push(value.ref);
    };
    globals.forEach(add);
    for (const frame of frames) for (const scope of frame.scopes) scope.forEach(add);
    temps.forEach(add);
    return list;
  };
  const rootEntries = () => {
    const list: { label: string; target: number }[] = [];
    for (const [variable, value] of globals) if (isRef(value)) list.push({ label: T('{#0}（全局）', variable), target: value.ref });
    for (const frame of frames) {
      const fn = program.functions[frame.fn].name;
      for (const scope of frame.scopes) for (const [variable, value] of scope) if (isRef(value)) list.push({ label: T('{#0}（{#1}）', variable, fn), target: value.ref });
    }
    for (const value of temps) if (isRef(value)) list.push({ label: T('算到一半的值'), target: value.ref });
    return list;
  };
  /** Independent reachability over the whole heap, freed objects included. */
  const reachable = (): Set<number> => {
    const seen = new Set<number>();
    const stack = rootRefs();
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      auditWork++;
      for (const value of obj(id).fields) if (isRef(value) && !seen.has(value.ref)) stack.push(value.ref);
    }
    return seen;
  };
  /** Who still points at an object: a root or a field of a live object. */
  const holder = (id: number, reach: Set<number>) => {
    for (const other of [...live].filter((item) => reach.has(item)))
      if (other !== id) {
        const target = obj(other);
        const index = target.fields.findIndex((value) => isRef(value) && value.ref === id);
        if (index >= 0) {
          const field = program.classes[target.cls].fields[index].name;
          if (!generational) return T('{#0} 的字段 {#1}', name(other), field);
          return target.gen === 'old' ? T('老年代 {#0} 的字段 {#1}', name(other), field) : T('新生代 {#0} 的字段 {#1}', name(other), field);
        }
      }
    const root = rootEntries().find((entry) => entry.target === id);
    return root ? T('根 {#0}', root.label) : T('别的对象');
  };
  const violation = (text: string) => {
    if (run.violations.length < 20 && !run.violations.includes(text)) run.violations.push(text);
  };

  const snapshot = (): Snapshot => ({
    objects: [...live]
      .sort((a, b) => a - b)
      .map((id) => {
        const item = obj(id);
        const fields = program.classes[item.cls].fields;
        return {
          id, cls: item.cls, bytes: item.bytes, line: item.line, gen: item.gen, age: item.age, color: item.color,
          refs: item.fields.flatMap((value, index) => (isRef(value) ? [{ field: fields[index].name, target: value.ref }] : [])),
        };
      }),
    roots: rootEntries(),
    remembered: [...remembered].sort((a, b) => a - b),
    gray: [...gray],
    used, youngUsed, oldUsed,
  });
  const event = (kind: GcEventKind, message: string, touched: number[] = [], freed: number[] = [], work?: number) => {
    if (run.events.length >= MAX_EVENTS) {
      run.eventsTruncated = true;
      return;
    }
    run.events.push({ kind, message, line, snapshot: snapshot(), touched, freed: freed.map(name), work });
  };
  const recording = kind !== 'none' && kind !== 'full';
  const pause = (pauseKind: PauseKind, work: number) => run.pauses.push({ kind: pauseKind, work });

  const free = (id: number) => {
    const item = obj(id);
    item.freed = true;
    live.delete(id);
    used -= item.bytes;
    if (item.gen === 'young') youngUsed -= item.bytes;
    else oldUsed -= item.bytes;
  };
  /** Before reclaiming `dying`, make sure the program cannot reach any of them. */
  const checkDying = (dying: number[], broken: boolean, describe: (id: number, reach: Set<number>) => string, known?: Set<number>) => {
    if (!dying.length) return;
    if (!known && auditWork > AUDIT_WORK) {
      run.audited = false;
      return;
    }
    const reach = known ?? reachable();
    const lost = dying.find((id) => reach.has(id));
    if (lost === undefined) return;
    const message = describe(lost, reach);
    if (broken) {
      if (recording) event('lost', message, [lost]);
      throw new StopError('broken', message);
    }
    violation(`${name(lost)} reclaimed while reachable`);
  };

  /* --- the full collector: stop, mark everything reachable, look at every object */
  const collectFull = () => {
    const roots = rootRefs().length;
    const marked = reachable();
    const scanned = live.size;
    const dying = [...live].filter((id) => !marked.has(id));
    dying.forEach(free);
    run.cycles++;
    pause('full', roots + marked.size + scanned);
  };

  /* --- the generational collector */
  const rebuildRemembered = (candidates: Iterable<number>) => {
    if (kind !== 'gen') return;
    const next = new Set<number>();
    for (const id of candidates) {
      const item = obj(id);
      if (!item.freed && item.gen === 'old' && item.fields.some((value) => isRef(value) && obj(value.ref).gen === 'young')) next.add(id);
    }
    remembered = next;
  };
  const youngCollection = (wanted: string, bytes: number): boolean => {
    const entries = kind === 'gen' ? [...remembered].filter((id) => !obj(id).freed) : [];
    const roots = rootRefs();
    const queue = roots.filter((id) => obj(id).gen === 'young');
    for (const id of entries) for (const value of obj(id).fields) if (isRef(value) && obj(value.ref).gen === 'young') queue.push(value.ref);
    const copied: number[] = [];
    const seen = new Set<number>();
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      copied.push(id);
      for (const value of obj(id).fields) if (isRef(value) && obj(value.ref).gen === 'young' && !seen.has(value.ref)) queue.push(value.ref);
    }
    const promote = copied.filter((id) => obj(id).age + 1 >= config.age);
    // Survivors that would leave no room for the object being allocated are promoted early, oldest first.
    const stay = copied.filter((id) => !promote.includes(id)).sort((x, y) => x - y);
    let stayBytes = stay.reduce((sum, id) => sum + obj(id).bytes, 0);
    let early = 0;
    while (stay.length && stayBytes + bytes > config.young) {
      const id = stay.shift()!;
      stayBytes -= obj(id).bytes;
      promote.push(id);
      early++;
    }
    const promoteBytes = promote.reduce((sum, id) => sum + obj(id).bytes, 0);
    if (oldUsed + promoteBytes > config.old) return false;
    const dying = [...live].filter((id) => obj(id).gen === 'young' && !seen.has(id));
    checkDying(dying, kind === 'genNoBarrier', (id, reach) =>
      T('去掉记忆集：第 {#0} 次新生代收集只从根出发，没有看老年代对象的字段，回收了仍可达的 {#1}（{#2} 指向它）。程序再用它就会读到已经回收的内存，这里停下。', run.minor + 1, name(id), holder(id, reach)),
    );
    dying.forEach(free);
    for (const id of copied) {
      const item = obj(id);
      item.age++;
      if (promote.includes(id)) {
        item.gen = 'old';
        youngUsed -= item.bytes;
        oldUsed += item.bytes;
        run.promoted++;
        run.promotedBytes += item.bytes;
      }
    }
    run.copied += copied.length;
    run.minor++;
    rebuildRemembered([...entries, ...promote]);
    const work = roots.length + entries.length + copied.length;
    pause('minor', work);
    if (kind === 'gen')
      event(
        'minor',
        !copied.length
          ? T('第 {#0} 次新生代收集（新生代放不下 {#1}）：看 {#2} 个根和记忆集里的 {#3} 个老年代对象，新生代里没有存活对象，{#4} 个对象全部回收，一个也不用看，这半边整块空出来。停顿工作量 {#5}。', run.minor, wanted, roots.length, entries.length, dying.length, work)
          : early
          ? T('第 {#0} 次新生代收集（新生代放不下 {#1}）：看 {#2} 个根和记忆集里的 {#3} 个老年代对象，复制 {#4} 个存活对象；其中 {#5} 个熬过 {#6} 次收集、晋升到老年代，另有 {#7} 个是因为留在新生代就放不下新对象，提前晋升。{#8} 个死去的对象一个也不用看，这半边整块空出来。停顿工作量 {#9}。', run.minor, wanted, roots.length, entries.length, copied.length, promote.length - early, config.age, early, dying.length, work)
          : T('第 {#0} 次新生代收集（新生代放不下 {#1}）：看 {#2} 个根和记忆集里的 {#3} 个老年代对象，复制 {#4} 个存活对象，其中 {#5} 个熬过 {#6} 次收集、晋升到老年代。{#7} 个死去的对象一个也不用看，这半边整块空出来。停顿工作量 {#8}。', run.minor, wanted, roots.length, entries.length, copied.length, promote.length, config.age, dying.length, work),
        copied, dying, work,
      );
    return true;
  };
  const oldCollection = (reason: string) => {
    const roots = rootRefs().length;
    const marked = reachable();
    const scanned = live.size;
    const dying = [...live].filter((id) => !marked.has(id));
    dying.forEach(free);
    const promoted: number[] = [];
    for (const id of [...live].sort((a, b) => a - b)) {
      const item = obj(id);
      if (item.gen === 'young' && oldUsed + item.bytes <= config.old) {
        item.gen = 'old';
        youngUsed -= item.bytes;
        oldUsed += item.bytes;
        promoted.push(id);
        run.promoted++;
        run.promotedBytes += item.bytes;
      }
    }
    run.major++;
    rebuildRemembered(live);
    const work = roots + marked.size + scanned;
    pause('major', work);
    if (kind === 'gen')
      event(
        'major',
        T('第 {#0} 次老年代收集（{#1}）：停下程序，从 {#2} 个根出发标记整个堆里 {#3} 个存活对象，再把 {#4} 个对象逐个看一遍，回收 {#5} 个、整理老年代；新生代里存活的 {#6} 个对象晋升。停顿工作量 {#7}。', run.major, reason, roots, marked.size, scanned, dying.length, promoted.length, work),
        promoted, dying, work,
      );
  };
  const allocGenerational = (bytes: number, wanted: string) => {
    if (youngUsed + bytes <= config.young) return;
    if (!youngCollection(wanted, bytes)) oldCollection(T('晋升的对象老年代放不下'));
    else if (youngUsed + bytes > config.young) oldCollection(T('新生代收集后仍放不下 {#0}', wanted));
  };

  /* --- the incremental collector */
  const shade = (id: number) => {
    const item = obj(id);
    if (item.color !== WHITE) return false;
    item.color = GRAY;
    gray.push(id);
    return true;
  };
  const scanGray = (limit: number) => {
    const done: number[] = [];
    while (gray.length && done.length < limit) {
      const id = gray.shift()!;
      const item = obj(id);
      for (const value of item.fields) if (isRef(value)) shade(value.ref);
      item.color = BLACK;
      done.push(id);
    }
    return done;
  };
  const startCycle = () => {
    for (const id of live) obj(id).color = WHITE;
    gray = [];
    marking = true;
    run.cycles++;
    const roots = rootRefs();
    roots.forEach(shade);
    return roots.length;
  };
  /** Rescans the roots, drains the gray objects and sweeps the white ones. */
  const finishCycle = (pauseKind: 'finish' | 'emergency' | 'stw', wanted: string) => {
    const roots = rootRefs();
    roots.forEach(shade);
    const done = scanGray(Infinity);
    const work = roots.length + done.length;
    const dying = [...live].filter((id) => obj(id).color === WHITE);
    const reach = auditWork <= AUDIT_WORK ? reachable() : undefined;
    if (!reach) run.audited = false;
    else
      checkDying(dying, kind === 'incNoBarrier', (id, known) =>
        T('去掉写屏障：第 {#0} 轮标记结束时 {#1} 还是白色，被当成垃圾回收，可它仍然可达（{#2} 指向它）。程序再用它就会读到已经回收的内存，这里停下。', run.cycles, name(id), holder(id, known)),
      reach);
    const floating = reach ? [...live].filter((id) => obj(id).color === BLACK && !reach.has(id)) : [];
    run.floating += floating.length;
    run.sweepWork += live.size;
    dying.forEach(free);
    marking = false;
    gray = [];
    pause(pauseKind, work);
    const message =
      pauseKind === 'finish'
        ? T('第 {#0} 轮：灰色对象处理完了。再停一下，重新扫描 {#1} 个根，处理新涂灰的对象（共 {#2} 个）。剩下 {#3} 个白色对象是垃圾，不用停下程序就能清除；{#4} 个对象在标记期间已经死去，可已经标黑，要等下一轮才回收（浮动垃圾）。停顿工作量 {#5}。', run.cycles, roots.length, done.length, dying.length, floating.length, work)
        : pauseKind === 'emergency'
          ? T('第 {#0} 轮标记还没做完，堆已经放不下 {#1}：只好停下程序，重新扫描根，把剩下的 {#2} 个灰色对象一次处理完，回收 {#3} 个白色对象。停顿工作量 {#4}。', run.cycles, wanted, done.length, dying.length, work)
          : T('第 {#0} 轮：堆放不下 {#1}，又没有在做增量标记，只好停下程序，一次做完整轮标记（{#2} 个对象），回收 {#3} 个。停顿工作量 {#4}。', run.cycles, wanted, done.length, dying.length, work);
    if (kind === 'inc') event(pauseKind, message, done, dying, work);
    for (const id of live) obj(id).color = WHITE;
  };
  const allocIncremental = (bytes: number, wanted: string) => {
    if (marking) {
      const done = scanGray(config.step);
      if (done.length) {
        pause('slice', done.length);
        if (kind === 'inc')
          event('slice', T('申请 {#0} 之前先做一段标记：从灰色对象里取出 {#1}，把它们指向的白色对象涂灰，再把取出的对象标黑。还剩 {#2} 个灰色对象。停顿工作量 {#3}。', wanted, names(done), gray.length, done.length), done, [], done.length);
      }
      if (!gray.length) finishCycle('finish', wanted);
    } else if (used + bytes > total / 2) {
      const work = startCycle();
      pause('start', work);
      if (kind === 'inc')
        event('start', T('第 {#0} 轮增量收集开始：申请 {#1} 后堆就用过一半（{#2}/{#3} 字节）。短暂停下，看一遍 {#4} 个根，把它们直接指向的对象涂灰。之后程序每申请一次对象，收集器先处理 {#5} 个灰色对象。停顿工作量 {#4}。', run.cycles, wanted, used + bytes, total, work, config.step), [...gray], [], work);
    }
    if (used + bytes <= total) return;
    if (marking) finishCycle('emergency', wanted);
    else {
      startCycle();
      finishCycle('stw', wanted);
    }
  };

  /** Every store of a reference into a field goes through here. */
  const writeBarrier = (target: HeapObject, field: string, value: RValue, initializing: boolean) => {
    if (!isRef(value)) return;
    const stored = obj(value.ref);
    if (kind === 'gen' && !initializing) {
      run.barrierRuns++;
      if (target.gen === 'old' && stored.gen === 'young' && !remembered.has(target.id)) {
        remembered.add(target.id);
        run.barrierHits++;
        event('remember', T('写屏障：第 {#0} 行把新生代的 {#1} 存进老年代 {#2} 的字段 {#3}，把 {#2} 记进记忆集。下次新生代收集把它当作额外的根。', line, name(stored.id), name(target.id), field), [target.id]);
      }
    } else if (incremental && marking) {
      if (kind === 'inc') run.barrierRuns++;
      if (target.color === BLACK && stored.color === WHITE) {
        if (kind === 'inc') {
          shade(stored.id);
          run.barrierHits++;
          event('shade', T('写屏障：第 {#0} 行把白色的 {#1} 存进黑色 {#2} 的字段 {#3}，把 {#1} 涂灰。黑色对象仍然不指向白色对象。', line, name(stored.id), name(target.id), field), [stored.id]);
        } else {
          run.invariantBreaks++;
          if (run.invariantBreaks <= 3)
            event('unshaded', T('去掉写屏障：第 {#0} 行把白色的 {#1} 存进黑色 {#2} 的字段 {#3}，没有涂灰。{#2} 已经处理过，收集器不会再回头看它；若别处不再指向 {#1}，它就会被当成垃圾。', line, name(stored.id), name(target.id), field), [stored.id]);
        }
      }
    }
  };

  const allocate = (clsId: number, values: RValue[]): Ref => {
    const cls = program.classes[clsId];
    if (run.allocations === RUN_OBJECTS) throw new LimitError(T('创建的对象超过 {#0} 个，停下来不再判定。', RUN_OBJECTS));
    const id = heap.length + 1;
    const wanted = `${cls.name}#${id}`;
    if (generational) allocGenerational(cls.bytes, wanted);
    else if (incremental) allocIncremental(cls.bytes, wanted);
    else if (kind === 'full' && used + cls.bytes > total) collectFull();
    const space = generational ? config.young - youngUsed : kind === 'none' ? Infinity : total - used;
    if (cls.bytes > space) {
      const message = T('内存不够：收集之后存活的对象仍然占满了空间，申请 {#0}（{#1} 字节）失败。', wanted, cls.bytes);
      if (recording) event('oom', message);
      throw new StopError('oom', message);
    }
    const item: HeapObject = { id, cls: clsId, fields: values, bytes: cls.bytes, line, gen: 'young', age: 0, color: marking ? BLACK : WHITE, freed: false };
    heap.push(item);
    live.add(id);
    used += cls.bytes;
    if (generational) youngUsed += cls.bytes;
    run.peak = Math.max(run.peak, used);
    run.allocations++;
    run.allocatedBytes += cls.bytes;
    if (marking) values.forEach((value, index) => writeBarrier(item, cls.fields[index].name, value, true));
    return { ref: id };
  };

  const read = (variable: string): RValue => {
    const frame = frames.at(-1)!;
    for (let i = frame.scopes.length - 1; i >= 0; i--) if (frame.scopes[i].has(variable)) return frame.scopes[i].get(variable)!;
    if (globals.has(variable)) return globals.get(variable)!;
    throw new Error(`run: ${variable} is not defined`);
  };
  const write = (variable: string, value: RValue) => {
    const frame = frames.at(-1)!;
    for (let i = frame.scopes.length - 1; i >= 0; i--)
      if (frame.scopes[i].has(variable)) {
        frame.scopes[i].set(variable, value);
        return;
      }
    if (globals.has(variable)) globals.set(variable, value);
    else throw new Error(`run: ${variable} is not defined`);
  };
  const target = (value: RValue, field: string, writing: boolean) => {
    if (!isRef(value)) throw new ProgramError(writing ? T('空引用：写字段 {#0} 时对象是 null。', field) : T('空引用：读字段 {#0} 时对象是 null。', field));
    const item = obj(value.ref);
    if (item.freed) {
      violation(`${name(item.id)} used after it was reclaimed`);
      throw new StopError('broken', T('{#0} 已经被回收，程序却还在用它。', name(item.id)));
    }
    return item;
  };
  const arith = (operator: string, left: Value, right: Value): Value => {
    try {
      return evaluateBinary(operator, left, right);
    } catch (error) {
      if (error instanceof Error) throw new ProgramError(error.message);
      throw error;
    }
  };
  /** Evaluates `list` left to right, keeping each value as a root until all are done. */
  const pinned = (list: OExpr[]) => {
    const values: RValue[] = [];
    for (const item of list) {
      const value = expr(item);
      values.push(value);
      temps.push(value);
    }
    return values;
  };
  const unpin = (count: number) => temps.splice(temps.length - count, count);

  function expr(e: OExpr): RValue {
    switch (e.kind) {
      case 'literal':
        return e.value;
      case 'null':
        return null;
      case 'name':
        return read(e.name);
      case 'field': {
        const item = target(expr(e.object), e.field, false);
        return item.fields[fieldIndex[item.cls].get(e.field)!];
      }
      case 'new': {
        const values = pinned(e.args);
        const saved = line;
        line = program.lineOf(e.start);
        try {
          return allocate(program.classByName.get(e.cls)!.id, values);
        } finally {
          line = saved;
          unpin(values.length);
        }
      }
      case 'call': {
        const values = pinned(e.args);
        unpin(values.length);
        const callee = program.calls.get(e.id) ?? program.functions.findIndex((fn) => fn.name === e.name);
        return call(callee, values);
      }
      case 'binary': {
        const left = expr(e.left);
        const right = expr(e.right);
        return arith(e.operator, left as Value, right as Value);
      }
      case 'neg':
        return arith('-', 0, expr(e.operand) as Value);
    }
  }
  function stmt(s: OStmt): void {
    if (s.kind === 'removed') return;
    if (++run.statements > RUN_STATEMENTS) throw new LimitError(T('执行的语句超过 {#0} 条，停下来不再判定。', RUN_STATEMENTS));
    line = program.lineOf(s.start);
    switch (s.kind) {
      case 'declare':
        frames.at(-1)!.scopes.at(-1)!.set(s.name, expr(s.value));
        return;
      case 'assign':
        write(s.name, expr(s.value));
        return;
      case 'store': {
        const base = expr(s.object);
        temps.push(base);
        let value: RValue;
        try {
          value = expr(s.value);
        } finally {
          temps.pop();
        }
        line = program.lineOf(s.start);
        const item = target(base, s.field, true);
        writeBarrier(item, s.field, value, false);
        item.fields[fieldIndex[item.cls].get(s.field)!] = value;
        return;
      }
      case 'print':
        run.output.push(expr(s.value) as Value);
        return;
      case 'return':
        throw new ReturnSignal(expr(s.value));
      case 'discard':
        expr(s.value);
        return;
      case 'block': {
        const scopes = frames.at(-1)!.scopes;
        scopes.push(new Map());
        try {
          s.body.forEach(stmt);
        } finally {
          scopes.pop();
        }
        return;
      }
      case 'if':
        if (expr(s.condition)) stmt(s.then);
        else if (s.otherwise) stmt(s.otherwise);
        return;
      case 'while':
        while (expr(s.condition)) stmt(s.body);
        return;
    }
  }
  function call(fn: number, values: RValue[]): RValue {
    if (frames.length === RUN_DEPTH) throw new LimitError(T('调用深度超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
    const info = program.functions[fn];
    frames.push({ fn, scopes: [new Map(info.params.map((param, index) => [param.name, values[index]]))] });
    try {
      info.def.body.forEach(stmt);
      throw new Error(`run: ${info.name} ended without return`);
    } catch (signal) {
      if (!(signal instanceof ReturnSignal)) throw signal;
      return signal.value;
    } finally {
      frames.pop();
    }
  }

  try {
    run.exit = call(program.main, []) as Value;
  } catch (error) {
    if (error instanceof ProgramError) run.error = error.message;
    else if (error instanceof LimitError) run.limited = error.message;
    else if (error instanceof StopError) run[error.kind] = error.message;
    else throw error;
  }
  return run;
}

/* ------------------------------------------------------------ comparison */

export const maxPause = (run: GcRun) => Math.max(0, ...run.pauses.map((item) => item.work));
export const pauseWork = (run: GcRun) => run.pauses.reduce((sum, item) => sum + item.work, 0);

export function compareRun(reference: GcRun, run: GcRun): Verdict {
  if (run.broken) return 'broken';
  if (run.oom) return 'oom';
  if (reference.limited || run.limited) return 'unknown';
  const same =
    reference.output.length === run.output.length &&
    reference.output.every((value, index) => value === run.output[index]) &&
    reference.error === run.error &&
    reference.exit === run.exit;
  return same ? 'same' : 'different';
}

export function collectorName(kind: CollectorKind) {
  switch (kind) {
    case 'full':
      return T('整堆收集');
    case 'gen':
      return T('分代收集');
    case 'genNoBarrier':
      return T('分代，没有记忆集');
    case 'inc':
      return T('增量收集');
    case 'incNoBarrier':
      return T('增量，没有写屏障');
  }
}

export const stopText = (run: GcRun) => run.broken ?? run.oom ?? run.limited ?? run.error ?? T('main 返回 {#0}', String(run.exit));

function collectorSummary(analysis: Omit<GenGcAnalysis, 'frames'>, kind: CollectorKind): string {
  const { runs, config, total } = analysis;
  const run = runs[kind];
  const longest = maxPause(run);
  switch (kind) {
    case 'gen':
      return run.minor || run.major
        ? T('分代收集：新生代每半 {#0} 字节，对象先放在新生代；新生代满了就只收集新生代，把存活的对象复制到另一半，熬过 {#1} 次的晋升到 {#2} 字节的老年代；老年代放不下时才收集整个堆。往对象字段里存引用都要经过写屏障，老年代对象指向新生代对象时记进记忆集。这次一共 {#3} 次新生代收集、{#4} 次老年代收集，最长一次停顿工作量 {#5}。', config.young, config.age, config.old, run.minor, run.major, longest)
        : T('分代收集：新生代每半 {#0} 字节，老年代 {#1} 字节。这段程序申请的对象新生代就放得下，一次也没有收集。', config.young, config.old);
    case 'genNoBarrier':
      return run.broken
        ? T('再跑一遍分代收集，但不用写屏障，也就没有记忆集：新生代收集只从根出发。')
        : T('再跑一遍分代收集，但不用写屏障，也就没有记忆集：这段程序没有出现只被老年代对象指着的新生代对象，碰巧没出错。');
    case 'inc':
      return run.cycles
        ? T('增量收集：整个堆 {#0} 字节，不分代。用过一半时开始一轮三色标记，之后程序每申请一次对象，收集器就处理 {#1} 个灰色对象；标记期间新申请的对象直接标黑，往黑色对象里存白色对象时由写屏障涂灰。这次一共 {#2} 轮，最长一次停顿工作量 {#3}。', total, config.step, run.cycles, longest)
        : T('增量收集：整个堆 {#0} 字节。这段程序用的内存一直没过一半，一轮标记也没有开始。', total);
    case 'incNoBarrier':
      return run.broken
        ? T('再跑一遍增量收集，但不用写屏障：黑色对象可能指向白色对象。')
        : run.invariantBreaks
          ? T('再跑一遍增量收集，但不用写屏障：黑色对象指向过白色对象 {#0} 次，但每次都还有别的路能找到那个白色对象，碰巧没出错。', run.invariantBreaks)
          : T('再跑一遍增量收集，但不用写屏障：标记期间没有往黑色对象里存白色对象，碰巧没出错。');
    case 'full':
      return run.cycles
        ? T('整堆收集：整个堆 {#0} 字节，放不下时停下程序，标记全部存活对象，再把堆里每个对象看一遍。一共 {#1} 次，最长一次停顿工作量 {#2}。', total, run.cycles, longest)
        : T('整堆收集：整个堆 {#0} 字节，这段程序一次也没有收集。', total);
  }
}

export function analyzeGenGcProgram(source: string): GenGcAnalysis {
  const { config, line } = parseHeapConfig(source);
  let program: ObjectProgram;
  try {
    program = checkObjects(parseObjects(source), source);
  } catch (error) {
    if (error instanceof CompileError) throw new CompileError({ ...error.diagnostic, stage: 'gengc' });
    throw error;
  }
  const largest = program.classes.reduce<{ name: string; bytes: number } | undefined>((best, cls) => (!best || cls.bytes > best.bytes ? cls : best), undefined);
  if (largest && (largest.bytes > config.young || largest.bytes > config.old))
    throw new CompileError({ stage: 'gengc', message: T('新生代每半和老年代都要放得下最大的对象 {#0}（{#1} 字节）。', largest.name, largest.bytes), start: 0, end: 0 });
  const total = config.young * 2 + config.old;
  const reference = runGc(program, config, 'none');
  const runs = Object.fromEntries(COLLECTORS.map((kind) => [kind, runGc(program, config, kind)])) as Record<CollectorKind, GcRun>;
  const verdicts = Object.fromEntries(COLLECTORS.map((kind) => [kind, compareRun(reference, runs[kind])])) as Record<CollectorKind, Verdict>;
  const base = { program, config, configLine: line, total, reference, runs, verdicts };
  const frames: GenGcFrame[] = [
    {
      kind: 'layout',
      message: T('先看内存：每个对象 16 字节对象头加字段，按 8 字节对齐。分代收集给新生代两半、每半 {#0} 字节（一半用来申请对象，另一半空着留给复制），老年代 {#1} 字节；整堆收集和增量收集不分代，用同样多的 {#2} 字节。只在申请对象时收集，申请对象的地方就是安全点。这段程序一共申请 {#3} 个对象、{#4} 字节。', config.young, config.old, total, reference.allocations, reference.allocatedBytes),
    },
  ];
  for (const kind of ['gen', 'genNoBarrier', 'inc', 'incNoBarrier', 'full'] as CollectorKind[]) {
    frames.push({ kind: 'collector', collector: kind, message: collectorSummary(base, kind) });
    runs[kind].events.forEach((item, index) => frames.push({ kind: 'event', collector: kind, event: index, message: item.message }));
  }
  const { full, gen, inc } = runs;
  frames.push({
    kind: 'complete',
    message: T('对照：最长一次停顿的工作量，整堆收集 {#0}、分代收集 {#1}、增量收集 {#2}；停顿合计 {#3}、{#4}、{#5}。', maxPause(full), maxPause(gen), maxPause(inc), pauseWork(full), pauseWork(gen), pauseWork(inc)),
  });
  return { ...base, frames };
}

export function analyzeGenGcSource(source: string) {
  try {
    return { ok: true as const, analysis: analyzeGenGcProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
