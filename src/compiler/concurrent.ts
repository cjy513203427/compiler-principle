import { sentences, T } from '../i18n';
import { CompileError, type Value } from './model';
import { evaluateBinary } from './operations';
import { RUN_DEPTH, RUN_OBJECTS, checkObjects, exprText, parseObjects, type ObjectProgram, type OExpr, type OStmt } from './escape';

// Lab 49: concurrent marking and write barriers. The object dialect of lab 34 gains `spawn f(…);`,
// which starts a thread. Every thread is lowered to instructions over its own frame slots, and a
// round-robin scheduler runs `quantum` instructions of one thread before the next one. A collector
// marks while the threads run: after every `every` instructions it does one piece of work (scan one
// thread's stack, or one grey object). Seven versions differ in their write barrier and in when the
// stacks are scanned; three of them are wrong on purpose. Before every sweep an independent
// reachability check from all roots says whether a reachable object would be reclaimed; a run that
// never collects, with the same schedule, gives the expected output.

export interface ConcConfig {
  /** Bytes in the heap. */
  size: number;
  /** A cycle starts when an allocation would bring the heap to this percent of its size. */
  trigger: number;
  /** The collector does one piece of work after every this many instructions of the program. */
  every: number;
  /** Instructions a thread runs before the next thread gets a turn. */
  quantum: number;
}
export const CONC_DEFAULTS: ConcConfig = { size: 512, trigger: 50, every: 3, quantum: 4 };
export const CONC_RANGES: Record<keyof ConcConfig, [number, number]> = { size: [64, 8192], trigger: [10, 90], every: [1, 50], quantum: [1, 50] };
const CONC_KEYS = Object.keys(CONC_DEFAULTS) as (keyof ConcConfig)[];
export const RUN_STEPS = 100_000;
/** Threads alive at once, main included. */
export const MAX_THREADS = 4;
/** Threads one run may start in all. */
export const MAX_SPAWNS = 32;
/** Replay events kept per version. */
export const MAX_EVENTS = 30;
/** Objects shown per heap snapshot. */
export const MAX_SNAPSHOT = 18;
const AUDIT_WORK = 4_000_000;
const MAX_TEXT = 22;

export type ConcVersion = 'stw' | 'none' | 'insertNoRescan' | 'insert' | 'snapshot' | 'deleteLate' | 'hybrid';
export const CONC_VERSIONS: ConcVersion[] = ['stw', 'none', 'insertNoRescan', 'insert', 'snapshot', 'deleteLate', 'hybrid'];
/** The versions that never reclaim a reachable object. */
export const SAFE_VERSIONS: ConcVersion[] = ['stw', 'insert', 'snapshot', 'hybrid'];
export const isWrongVersion = (version: ConcVersion) => !SAFE_VERSIONS.includes(version);

type Insertion = 'never' | 'always' | 'grey';
interface Options {
  concurrent: boolean;
  /** Shade the reference being written: never, always, or while the writing thread's stack is grey. */
  insertion: Insertion;
  /** Shade the reference being overwritten. */
  deletion: boolean;
  /** Scan every stack in the pause that starts a cycle; otherwise the collector scans them one by one. */
  stacksAtStart: boolean;
  /** Scan every stack again in the pause that ends marking. */
  rescan: boolean;
}
const OPTIONS: Record<ConcVersion, Options> = {
  stw: { concurrent: false, insertion: 'never', deletion: false, stacksAtStart: true, rescan: false },
  none: { concurrent: true, insertion: 'never', deletion: false, stacksAtStart: true, rescan: false },
  insertNoRescan: { concurrent: true, insertion: 'always', deletion: false, stacksAtStart: false, rescan: false },
  insert: { concurrent: true, insertion: 'always', deletion: false, stacksAtStart: false, rescan: true },
  snapshot: { concurrent: true, insertion: 'never', deletion: true, stacksAtStart: true, rescan: false },
  deleteLate: { concurrent: true, insertion: 'never', deletion: true, stacksAtStart: false, rescan: false },
  hybrid: { concurrent: true, insertion: 'grey', deletion: true, stacksAtStart: false, rescan: false },
};
export const versionOptions = (version: ConcVersion) => OPTIONS[version];
export const hasBarrier = (version: ConcVersion) => OPTIONS[version].insertion !== 'never' || OPTIONS[version].deletion;

export const WHITE = 0;
export const GREY = 1;
export const BLACK = 2;
export type Color = typeof WHITE | typeof GREY | typeof BLACK;

/* ------------------------------------------------------------ the setting */

export function parseConcConfig(source: string): { config: ConcConfig; line?: number } {
  const config = { ...CONC_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*heap\b(.*)$/);
    if (!match) return;
    const at = { start, end: start + raw.length };
    const fail = (message: string): never => {
      throw new CompileError({ stage: 'concurrent', message, ...at });
    };
    if (found !== undefined) fail(T('堆的设置只能写一行 // heap …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([a-z]+)=(\d{1,6})$/);
      const key = pair?.[1] as keyof ConcConfig | undefined;
      if (!pair || !key || !CONC_KEYS.includes(key)) fail(T('堆的设置写成 // heap size=512 trigger=50 every=3 quantum=4，看不懂「{#0}」。', item));
      if (seen.has(key!)) fail(T('{#0} 写了两次。', key!));
      seen.add(key!);
      const value = Number(pair![2]);
      const [low, high] = CONC_RANGES[key!];
      if (value < low || value > high) fail(T('{#0} 需要在 {#1}–{#2} 之间。', key!, low, high));
      config[key!] = value;
    }
  });
  return { config, line: found };
}

/* ------------------------------------------------------------ lowering */

export type SlotKind = 'ref' | 'int' | 'bool' | 'null';
export interface SlotInfo {
  kind: SlotKind;
  /** Variable name, or `t1`, `t2`, … for a temp. */
  name: string;
  /** What a temp holds: the expression it was computed from. */
  text: string;
  isVar: boolean;
}
export type Ins =
  | { op: 'const'; dst: number; value: Value | null }
  | { op: 'copy'; dst: number; src: number }
  | { op: 'getg'; dst: number; global: number }
  | { op: 'setg'; global: number; src: number; barrier: boolean }
  | { op: 'load'; dst: number; obj: number; field: number; name: string }
  | { op: 'store'; obj: number; field: number; src: number; name: string; barrier: boolean }
  /** `site` is the id of the `new` expression (lab 50 tells objects apart by where they were made). */
  | { op: 'new'; dst: number; cls: number; args: number[]; barrier: boolean; site: number }
  | { op: 'call'; dst: number; fn: number; args: number[] }
  | { op: 'spawn'; fn: number; args: number[] }
  | { op: 'bin'; dst: number; operator: string; left: number; right: number }
  | { op: 'neg'; dst: number; src: number }
  | { op: 'print'; src: number }
  | { op: 'jump'; to: number }
  | { op: 'branch'; test: number; to: number }
  | { op: 'ret'; src: number }
  /** Lab 50: enter `synchronized` block `sync`, holding the lock of the object in slot `obj`. */
  | { op: 'lock'; obj: number; sync: number }
  /** Lab 50: leave block `sync`, at its closing brace (`end`) or through a `return` inside it. */
  | { op: 'unlock'; sync: number; exit: 'end' | 'return' };
export type Located = Ins & { line: number };
export interface LFunction {
  fn: number;
  name: string;
  code: Located[];
  slots: SlotInfo[];
  /** Slots below this index are parameters and locals; the rest are temps. */
  vars: number;
}

const short = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text);

/** Lines where the compiler puts a write barrier: reference writes into objects and globals. */
export const barrierLines = (fn: LFunction) => [...new Set(fn.code.flatMap((ins) => ((ins.op === 'store' || ins.op === 'setg' || ins.op === 'new') && ins.barrier ? [ins.line] : [])))];

export function lowerThreads(program: ObjectProgram): LFunction[] {
  const kindOf = (type: string): SlotKind => (type === 'int' ? 'int' : type === 'bool' ? 'bool' : program.classByName.has(type) ? 'ref' : 'null');
  const pointer = (type: string) => program.classByName.has(type);
  return program.functions.map((info): LFunction => {
    const slots: SlotInfo[] = [];
    const varSlot = new Map<number, number>();
    for (const v of [...info.params, ...info.locals]) {
      varSlot.set(v.id, slots.length);
      slots.push({ kind: kindOf(v.type), name: v.name, text: v.name, isVar: true });
    }
    const vars = slots.length;
    const temp = (kind: SlotKind, text: string) => {
      slots.push({ kind, name: `t${slots.length - vars + 1}`, text: short(text), isVar: false });
      return slots.length - 1;
    };
    const code: Located[] = [];
    const emit = (ins: Ins, line: number) => {
      code.push({ ...ins, line } as Located);
      return code.length - 1;
    };
    const line = (at: { start: number }) => program.lineOf(at.start);
    const fieldOf = (objectId: number, field: string) => {
      const cls = program.classByName.get(program.types.get(objectId)!)!;
      const index = cls.fields.findIndex((item) => item.name === field);
      return { index, type: cls.fields[index].type };
    };
    const ev = (e: OExpr): number => {
      const at = line(e);
      switch (e.kind) {
        case 'literal': {
          const t = temp(typeof e.value === 'boolean' ? 'bool' : 'int', String(e.value));
          emit({ op: 'const', dst: t, value: e.value }, at);
          return t;
        }
        case 'null': {
          const t = temp('null', 'null');
          emit({ op: 'const', dst: t, value: null }, at);
          return t;
        }
        case 'name': {
          const v = program.refs.get(e.id)!;
          if (v.kind !== 'global') return varSlot.get(v.id)!;
          const t = temp(kindOf(v.type), v.name);
          emit({ op: 'getg', dst: t, global: v.index }, at);
          return t;
        }
        case 'field': {
          const field = fieldOf(e.object.id, e.field);
          const obj = ev(e.object);
          const t = temp(kindOf(field.type), exprText(e));
          emit({ op: 'load', dst: t, obj, field: field.index, name: e.field }, at);
          return t;
        }
        case 'new': {
          const cls = program.classByName.get(e.cls)!;
          const args = e.args.map(ev);
          const t = temp('ref', exprText(e));
          emit({ op: 'new', dst: t, cls: cls.id, args, barrier: cls.fields.some((field) => pointer(field.type)), site: e.site }, at);
          return t;
        }
        case 'call': {
          const callee = program.calls.get(e.id)!;
          const args = e.args.map(ev);
          const t = temp(kindOf(program.functions[callee].returnType), exprText(e));
          emit({ op: 'call', dst: t, fn: callee, args }, at);
          return t;
        }
        case 'binary': {
          const left = ev(e.left);
          const right = ev(e.right);
          const t = temp(['+', '-', '*', '/'].includes(e.operator) ? 'int' : 'bool', exprText(e));
          emit({ op: 'bin', dst: t, operator: e.operator, left, right }, at);
          return t;
        }
        case 'neg': {
          const src = ev(e.operand);
          const t = temp('int', exprText(e));
          emit({ op: 'neg', dst: t, src }, at);
          return t;
        }
      }
    };
    const patch = (pc: number, to: number) => {
      const ins = code[pc];
      if (ins.op === 'jump' || ins.op === 'branch') ins.to = to;
    };
    /** The `synchronized` blocks around the statement being lowered, outermost first. */
    const held: number[] = [];
    const stmt = (s: OStmt): void => {
      const at = line(s);
      switch (s.kind) {
        case 'declare':
        case 'assign': {
          const v = program.refs.get(s.id)!;
          const src = ev(s.value);
          if (v.kind === 'global') emit({ op: 'setg', global: v.index, src, barrier: pointer(v.type) }, at);
          else emit({ op: 'copy', dst: varSlot.get(v.id)!, src }, at);
          return;
        }
        case 'store': {
          const field = fieldOf(s.object.id, s.field);
          const obj = ev(s.object);
          const src = ev(s.value);
          emit({ op: 'store', obj, field: field.index, src, name: s.field, barrier: pointer(field.type) }, at);
          return;
        }
        case 'print':
          emit({ op: 'print', src: ev(s.value) }, at);
          return;
        case 'discard': {
          const call = s.value;
          if (call.kind !== 'call') {
            ev(call);
            return;
          }
          const callee = program.calls.get(call.id)!;
          const args = call.args.map(ev);
          emit(s.spawn ? { op: 'spawn', fn: callee, args } : { op: 'call', dst: -1, fn: callee, args }, at);
          return;
        }
        case 'return': {
          const src = ev(s.value);
          for (let index = held.length - 1; index >= 0; index--) emit({ op: 'unlock', sync: held[index], exit: 'return' }, at);
          emit({ op: 'ret', src }, at);
          return;
        }
        case 'block':
          if (s.lock) {
            emit({ op: 'lock', obj: ev(s.lock), sync: s.id }, at);
            held.push(s.id);
            s.body.forEach(stmt);
            held.pop();
            emit({ op: 'unlock', sync: s.id, exit: 'end' }, program.lineOf(s.end - 1));
            return;
          }
          s.body.forEach(stmt);
          return;
        case 'if': {
          const test = ev(s.condition);
          const branch = emit({ op: 'branch', test, to: -1 }, at);
          stmt(s.then);
          if (s.otherwise) {
            const jump = emit({ op: 'jump', to: -1 }, at);
            patch(branch, code.length);
            stmt(s.otherwise);
            patch(jump, code.length);
          } else patch(branch, code.length);
          return;
        }
        case 'while': {
          const head = code.length;
          const test = ev(s.condition);
          const branch = emit({ op: 'branch', test, to: -1 }, at);
          stmt(s.body);
          emit({ op: 'jump', to: head }, at);
          patch(branch, code.length);
          return;
        }
        case 'removed':
          return;
      }
    };
    info.def.body.forEach(stmt);
    return { fn: info.id, name: info.name, code, slots, vars };
  });
}

/* ------------------------------------------------------------- running */

type Ref = { ref: number };
type Val = Value | null | Ref | undefined;
const isRef = (value: Val): value is Ref => typeof value === 'object' && value !== null;

interface HeapObj {
  id: number;
  cls: number;
  bytes: number;
  fields: Val[];
  line: number;
  color: Color;
  freed: boolean;
}
interface Frame {
  fn: number;
  pc: number;
  slots: Val[];
  /** Slot of the caller that receives the return value; -1 to drop it. */
  ret: number;
}
interface Thread {
  id: number;
  name: string;
  fn: number;
  frames: Frame[];
  done: boolean;
  /** During marking: has the collector scanned this stack yet? */
  scanned: boolean;
}

export interface SnapshotObject {
  id: number;
  cls: number;
  bytes: number;
  color: Color;
  refs: { field: string; target: number }[];
}
export interface SnapshotSlot {
  name: string;
  /** For a temp, the expression it holds. */
  text: string;
  target: number;
}
export interface SnapshotThread {
  name: string;
  fn: string;
  line: number;
  done: boolean;
  /** Stack color during marking; undefined outside marking. */
  stack?: 'grey' | 'black';
  frames: { fn: string; slots: SnapshotSlot[] }[];
}
export interface Snapshot {
  marking: boolean;
  /** The objects this step is about, what the roots point to, grey objects and their neighbours first, in id order. */
  objects: SnapshotObject[];
  /** Objects left out of `objects` because the snapshot is full. */
  more: number;
  /** Names of every object the snapshot mentions, listed or not. */
  names: Record<number, string>;
  globals: { name: string; target: number }[];
  threads: SnapshotThread[];
  grey: number[];
  used: number;
}

export type ConcEventKind = 'start' | 'stack' | 'shade' | 'unshaded' | 'finish' | 'broken' | 'emergency' | 'stw' | 'oom';
export interface ConcEvent {
  kind: ConcEventKind;
  message: string;
  line: number;
  thread?: string;
  snapshot: Snapshot;
  /** Objects this event shaded, blackened or is about. */
  touched: number[];
  /** Names of the objects this event reclaimed. */
  freed: string[];
  /** Pause work, for events that stop threads. */
  work?: number;
}
export type PauseKind = 'stw' | 'start' | 'finish' | 'emergency';
export interface Pause {
  kind: PauseKind;
  work: number;
}
export interface StackPause {
  thread: string;
  work: number;
}

export interface ConcRun {
  version: ConcVersion | 'reference';
  output: Value[];
  error?: string;
  limited?: string;
  exit?: Value;
  /** The collector reclaimed an object the program could still reach; the run stopped there. */
  broken?: string;
  oom?: string;
  steps: number;
  threads: number;
  allocations: number;
  allocatedBytes: number;
  cycles: number;
  /** Pauses that stop every thread. */
  pauses: Pause[];
  /** Pauses that stop one thread while the collector scans its stack. */
  stackPauses: StackPause[];
  /** Grey objects the collector scanned while the threads kept running. */
  concurrentWork: number;
  /** Reference writes to objects and globals during marking, each one through the write barrier. */
  barrierRuns: number;
  /** Objects a barrier shaded (white → grey). */
  barrierShades: number;
  /** Times a black object or global got a white object without the barrier shading it. */
  unshaded: number;
  /** Objects that survived a cycle although nothing reached them any more. */
  floating: number;
  freed: number;
  peak: number;
  /** Disagreements with the independent reachability check; empty for a correct collector. */
  violations: string[];
  audited: boolean;
  events: ConcEvent[];
  eventsTruncated: boolean;
}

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

export const objectName = (program: ObjectProgram, cls: number, id: number) => `${program.classes[cls].name}#${id}`;

function execute(program: ObjectProgram, functions: LFunction[], config: ConcConfig, version: ConcVersion | 'reference'): ConcRun {
  const run: ConcRun = {
    version, output: [], steps: 0, threads: 1, allocations: 0, allocatedBytes: 0, cycles: 0, pauses: [], stackPauses: [], concurrentWork: 0,
    barrierRuns: 0, barrierShades: 0, unshaded: 0, floating: 0, freed: 0, peak: 0, violations: [], audited: true, events: [], eventsTruncated: false,
  };
  const collects = version !== 'reference';
  const opts = OPTIONS[version === 'reference' ? 'stw' : version];
  const barrierOn = version !== 'reference' && hasBarrier(version);
  const heap: HeapObj[] = [];
  const globals: Val[] = program.globals.map((g) => (g.initial === undefined ? null : g.initial));
  const threads: Thread[] = [];
  let used = 0;
  let marking = false;
  /** Instructions since the current cycle started; the collector works when it reaches a multiple of `every`. */
  let sinceStart = 0;
  let grey: number[] = [];
  let auditWork = 0;
  let line = 0;
  let current: Thread | undefined;

  const obj = (id: number) => heap[id - 1];
  /** Only writes of references go through the write barrier. */
  const pointer = (type: string) => program.classByName.has(type);
  const name = (id: number) => objectName(program, obj(id).cls, id);
  const threadLabel = (thread: Thread) => (thread.id === 0 ? 'main' : `T${thread.id}`);
  const slotLabel = (thread: Thread, frame: Frame, slot: number) => {
    const info = functions[frame.fn].slots[slot];
    const place = threads.length > 1 ? `${threadLabel(thread)} · ` : '';
    return info.isVar ? T('{#0}{#1} 的 {#2}', place, functions[frame.fn].name, info.name) : T('{#0}{#1} 的 {#2}（{#3}）', place, functions[frame.fn].name, info.name, info.text);
  };

  /* ---------- snapshots and events */
  const snapshot = (focus: number[] = []): Snapshot => {
    const live = heap.filter((item) => !item.freed);
    const pick = new Set<number>();
    const want = (id: number) => {
      if (pick.size < MAX_SNAPSHOT && !obj(id).freed) pick.add(id);
    };
    const refs = (values: Val[]) => values.forEach((value) => isRef(value) && want(value.ref));
    focus.forEach(want);
    refs(globals);
    for (const thread of threads) if (!thread.done) for (const frame of thread.frames) refs(frame.slots);
    grey.forEach(want);
    for (const id of [...pick]) refs(obj(id).fields);
    for (let index = live.length - 1; index >= 0 && pick.size < MAX_SNAPSHOT; index--) want(live[index].id);
    const names: Record<number, string> = {};
    const named = (id: number) => {
      names[id] ??= name(id);
      return id;
    };
    return {
      marking,
      objects: live
        .filter((item) => pick.has(item.id))
        .map((item) => ({
          id: named(item.id),
          cls: item.cls,
          bytes: item.bytes,
          color: item.color,
          refs: item.fields.flatMap((value, index) => (isRef(value) ? [{ field: program.classes[item.cls].fields[index].name, target: named(value.ref) }] : [])),
        })),
      more: live.length - pick.size,
      names,
      globals: program.globals.flatMap((g, index) => {
        const value = globals[index];
        return isRef(value) ? [{ name: g.name, target: named(value.ref) }] : [];
      }),
      threads: threads.map((thread) => {
        const top = thread.frames.at(-1);
        return {
          name: threadLabel(thread),
          fn: functions[top ? top.fn : thread.fn].name,
          line: thread.done || !top ? 0 : functions[top.fn].code[top.pc]?.line ?? 0,
          done: thread.done,
          stack: marking && !thread.done ? (thread.scanned ? 'black' : 'grey') : undefined,
          frames: thread.frames.map((frame) => ({
            fn: functions[frame.fn].name,
            slots: frame.slots.flatMap((value, slot) => {
              if (!isRef(value)) return [];
              const info = functions[frame.fn].slots[slot];
              return [{ name: info.name, text: info.isVar ? '' : info.text, target: named(value.ref) }];
            }),
          })),
        };
      }),
      grey: grey.map(named),
      used,
    };
  };
  const event = (kind: ConcEventKind, message: string, extra: Partial<ConcEvent> = {}) => {
    if (!collects) return;
    if (run.events.length >= MAX_EVENTS) {
      run.eventsTruncated = true;
      return;
    }
    run.events.push({ kind, message, line, thread: current && threads.length > 1 ? threadLabel(current) : undefined, snapshot: snapshot(extra.touched), touched: [], freed: [], ...extra });
  };

  /* ---------- roots */
  const stackRoots = (thread: Thread): { label: string; target: number }[] => {
    const list: { label: string; target: number }[] = [];
    if (thread.done) return list;
    for (const frame of thread.frames)
      frame.slots.forEach((value, slot) => {
        if (isRef(value)) list.push({ label: slotLabel(thread, frame, slot), target: value.ref });
      });
    return list;
  };
  const globalRoots = () =>
    program.globals.flatMap((g, index) => {
      const value = globals[index];
      return isRef(value) ? [{ label: T('全局变量 {#0}', g.name), target: value.ref }] : [];
    });
  const allRoots = () => [...globalRoots(), ...threads.flatMap(stackRoots)];

  /* ---------- marking */
  const shade = (id: number) => {
    const item = obj(id);
    if (item.color !== WHITE) return false;
    item.color = GREY;
    grey.push(id);
    return true;
  };
  const scanObject = (id: number) => {
    const item = obj(id);
    for (const value of item.fields) if (isRef(value)) shade(value.ref);
    item.color = BLACK;
  };
  const drain = () => {
    let work = 0;
    while (grey.length) {
      scanObject(grey.shift()!);
      work++;
    }
    return work;
  };
  const scanStack = (thread: Thread) => {
    const roots = stackRoots(thread);
    for (const root of roots) shade(root.target);
    thread.scanned = true;
    return roots.length;
  };

  /** Independent check before a sweep: is any object the program can reach about to be reclaimed? */
  const audit = (cycle: number) => {
    if (auditWork > AUDIT_WORK) {
      run.audited = false;
      return;
    }
    const via = new Map<number, string>();
    const queue: number[] = [];
    for (const root of allRoots())
      if (!via.has(root.target)) {
        via.set(root.target, root.label);
        queue.push(root.target);
      }
    while (queue.length) {
      const id = queue.shift()!;
      auditWork++;
      const item = obj(id);
      item.fields.forEach((value, index) => {
        if (!isRef(value) || via.has(value.ref)) return;
        via.set(value.ref, `${via.get(id)} → ${name(id)}.${program.classes[item.cls].fields[index].name}`);
        queue.push(value.ref);
      });
    }
    // Breadth-first order: the first lost object is the one nearest a root.
    const lost = [...via.keys()].filter((id) => obj(id).color === WHITE);
    let floating = 0;
    for (const item of heap) if (!item.freed && item.color !== WHITE && !via.has(item.id)) floating++;
    run.floating += floating;
    if (lost.length) {
      const first = lost[0];
      const message = T('第 {#0} 轮标记结束时 {#1} 还是白色，要被回收，可程序还拿得到它：{#2} → {#3}。', cycle, name(first), via.get(first)!, name(first));
      if (version !== 'reference' && SAFE_VERSIONS.includes(version)) run.violations.push(message);
      event('broken', message, { touched: lost, thread: undefined });
      throw new StopError('broken', message);
    }
  };
  /** After marking and the audit: the objects the sweep is about to reclaim. */
  const whiteObjects = () => heap.filter((item) => !item.freed && item.color === WHITE).map((item) => item.id);
  const sweep = () => {
    const freed: number[] = [];
    for (const item of heap) {
      if (item.freed) continue;
      if (item.color === WHITE) {
        item.freed = true;
        used -= item.bytes;
        freed.push(item.id);
      } else item.color = WHITE;
    }
    run.freed += freed.length;
    marking = false;
    grey = [];
    return freed;
  };

  /** Stop the world, mark everything from the roots, sweep. */
  const fullCollection = (reason: 'trigger' | 'full') => {
    run.cycles++;
    for (const item of heap) if (!item.freed) item.color = WHITE;
    grey = [];
    const roots = allRoots();
    for (const root of roots) shade(root.target);
    const work = roots.length + drain();
    run.pauses.push({ kind: 'stw', work });
    marking = true;
    audit(run.cycles);
    const doomed = whiteObjects();
    const before = snapshot(doomed);
    const freed = sweep();
    const message =
      reason === 'trigger'
        ? T('第 {#0} 轮：堆用到了设定的比例，停下所有线程，从根出发标记全部存活对象，停顿工作量 {#1}；回收 {#2} 个对象。', run.cycles, work, freed.length)
        : T('第 {#0} 轮：放不下新对象，只好停下所有线程完整地收集一次，停顿工作量 {#1}；回收 {#2} 个对象。', run.cycles, work, freed.length);
    if (run.events.length < MAX_EVENTS) run.events.push({ kind: 'stw', message, line, snapshot: before, touched: doomed, freed: freed.map(name), work });
    else run.eventsTruncated = true;
  };

  const startCycle = () => {
    run.cycles++;
    marking = true;
    sinceStart = 0;
    grey = [];
    for (const item of heap) if (!item.freed) item.color = WHITE;
    let work = 0;
    for (const root of globalRoots()) {
      shade(root.target);
      work++;
    }
    for (const thread of threads) {
      thread.scanned = thread.done;
      if (opts.stacksAtStart && !thread.done) work += scanStack(thread);
    }
    run.pauses.push({ kind: 'start', work });
    const message = sentences([
      barrierOn ? T('第 {#0} 轮开始：停下所有线程，打开写屏障，把全局变量指向的对象涂灰。', run.cycles) : T('第 {#0} 轮开始：停下所有线程，把全局变量指向的对象涂灰。', run.cycles),
      opts.stacksAtStart
        ? T('这一版在这次停顿里扫完全部 {#0} 个线程的栈，停顿工作量 {#1}。', threads.filter((thread) => !thread.done).length, work)
        : T('栈留给收集器之后一个一个扫，这次停顿工作量 {#0}。', work),
      T('之后新申请的对象直接涂黑。'),
    ]);
    event('start', message, { touched: [...grey], work, thread: undefined });
  };

  /** End marking: rescan stacks if this version must, check, sweep. */
  const finishCycle = (kind: 'finish' | 'emergency') => {
    let work = 0;
    let rescanned = 0;
    if (kind === 'emergency')
      for (const thread of threads)
        if (!thread.done && !thread.scanned) work += scanStack(thread);
    if (opts.rescan)
      for (const thread of threads)
        if (!thread.done) {
          const roots = stackRoots(thread);
          for (const root of roots) if (shade(root.target)) rescanned++;
          work += roots.length;
        }
    work += drain();
    run.pauses.push({ kind, work });
    const cycle = run.cycles;
    const floatingBefore = run.floating;
    audit(cycle);
    const doomed = whiteObjects();
    const before = snapshot(doomed);
    const freed = sweep();
    const message = sentences([
      kind === 'emergency'
        ? T('第 {#0} 轮：标记还没做完，堆已经放不下新对象，只好停下所有线程把剩下的标记一次做完，停顿工作量 {#1}。', cycle, work)
        : opts.rescan
          ? rescanned
            ? T('第 {#0} 轮标记结束：停下所有线程，把每个栈重新扫一遍，又找到 {#1} 个白色对象，连同它们指向的对象一起标完，停顿工作量 {#2}。', cycle, rescanned, work)
            : T('第 {#0} 轮标记结束：停下所有线程，把每个栈重新扫一遍，没有找到新的白色对象，停顿工作量 {#1}。', cycle, work)
          : barrierOn
            ? T('第 {#0} 轮标记结束：灰色对象处理完了，栈也都扫过，停一下关掉写屏障。', cycle)
            : T('第 {#0} 轮标记结束：灰色对象处理完了，栈也都扫过。', cycle),
      T('回收 {#0} 个白色对象。', freed.length),
      run.floating > floatingBefore && T('{#0} 个对象已经没人指着，却因为是黑色留到了下一轮：浮动垃圾。', run.floating - floatingBefore),
    ]);
    if (run.events.length < MAX_EVENTS) run.events.push({ kind: kind === 'emergency' ? 'emergency' : 'finish', message, line, snapshot: before, touched: doomed, freed: freed.map(name), work });
    else run.eventsTruncated = true;
  };

  /** One piece of work for the collector while the threads keep running. */
  const collectorTurn = () => {
    const waiting = threads.find((thread) => !thread.done && !thread.scanned);
    if (waiting) {
      const work = scanStack(waiting);
      run.stackPauses.push({ thread: threadLabel(waiting), work });
      const roots = stackRoots(waiting);
      event(
        'stack',
        threads.length > 1
          ? T('收集器扫线程 {#0} 的栈：只停下这一个线程，找到 {#1} 个引用，涂灰其中的白色对象。从现在起这个栈是黑色的。', threadLabel(waiting), work)
          : T('收集器扫栈：只停下这个线程一下，找到 {#0} 个引用，涂灰其中的白色对象。从现在起这个栈是黑色的。', work),
        { touched: roots.map((root) => root.target), work, thread: threads.length > 1 ? threadLabel(waiting) : undefined },
      );
      return;
    }
    if (grey.length) {
      const id = grey.shift()!;
      scanObject(id);
      run.concurrentWork++;
      return;
    }
    finishCycle('finish');
  };

  /* ---------- write barrier */
  /** `text` names the slot written (Box#2.next, 全局变量 head); `owner` the object or global holding it. */
  /** Events about a write wait until the instruction is done, so their snapshot shows the write. */
  let pending: (() => void)[] = [];
  const later = (kind: ConcEventKind, message: string, touched: number[]) => pending.push(() => event(kind, message, { touched }));
  const flush = () => {
    const list = pending;
    pending = [];
    for (const emit of list) emit();
  };
  const barrier = (thread: Thread, container: { black: boolean; text: string; owner: string }, old: Val, ptr: Val) => {
    if (!marking || !collects) return;
    const shaded: number[] = [];
    if (opts.insertion !== 'never' || opts.deletion) {
      run.barrierRuns++;
      if (opts.deletion && isRef(old) && shade(old.ref)) shaded.push(old.ref);
      const insert = opts.insertion === 'always' || (opts.insertion === 'grey' && !thread.scanned);
      if (insert && isRef(ptr) && shade(ptr.ref)) shaded.push(ptr.ref);
      run.barrierShades += shaded.length;
      if (shaded.length) {
        const parts = shaded.map((id) =>
          isRef(old) && id === old.ref
            ? T('删除屏障涂灰了被覆盖的 {#0}', name(id))
            : opts.insertion === 'grey'
              ? T('这个线程的栈还没扫，插入屏障也起作用，涂灰了写进去的 {#0}', name(id))
              : T('插入屏障涂灰了写进去的 {#0}', name(id)),
        );
        later('shade', T('第 {#0} 行往 {#1} 写引用：{#2}。', line, container.text, parts.join(T('；'))), shaded);
      }
    }
    // The moments a wrong version hides an object; correct versions never reach them.
    if (container.black && isRef(ptr) && obj(ptr.ref).color === WHITE && (version === 'none' || (version === 'deleteLate' && !thread.scanned))) {
      run.unshaded++;
      later(
        'unshaded',
        version === 'none'
          ? T('第 {#0} 行往 {#1} 写入白色的 {#2}：{#3} 已经标完，收集器不会再回头看它，这一版又没有屏障把 {#2} 涂灰。', line, container.text, name(ptr.ref), container.owner)
          : T('第 {#0} 行往 {#1} 写入白色的 {#2}：{#3} 已经标完，删除屏障只管被覆盖的旧值。这个线程的栈还没扫，等扫到时栈上可能已经没有 {#2} 了。', line, container.text, name(ptr.ref), container.owner),
        [ptr.ref],
      );
    }
    if ((version === 'insertNoRescan' || version === 'none') && isRef(old) && obj(old.ref).color === WHITE && threads.some((item) => !item.done && item.scanned && stackRoots(item).some((root) => root.target === old.ref))) {
      run.unshaded++;
      later('unshaded', T('第 {#0} 行：{#1} 不再指向白色的 {#2}，可已经扫过的栈上还放着它。写局部变量不经过屏障，这一版又不重扫栈；别处也不指向它的话，收集器就找不到它。', line, container.text, name(old.ref)), [old.ref]);
    }
  };

  /* ---------- allocation */
  const allocate = (cls: number) => {
    const info = program.classes[cls];
    const bytes = info.bytes;
    if (collects && !marking && used + bytes > (config.size * config.trigger) / 100) {
      if (opts.concurrent) startCycle();
      else fullCollection('trigger');
    }
    if (collects && used + bytes > config.size) {
      if (marking) finishCycle('emergency');
      if (used + bytes > config.size) fullCollection('full');
      if (used + bytes > config.size) {
        const message = T('第 {#0} 行申请 {#1} 要 {#2} 字节：收集以后活着的对象还占 {#3} 字节，堆只有 {#4} 字节。', line, info.name, bytes, used, config.size);
        event('oom', message, { thread: undefined });
        throw new StopError('oom', message);
      }
    }
    if (heap.length === RUN_OBJECTS) throw new LimitError(T('创建的对象超过 {#0} 个，停下来不再判定。', RUN_OBJECTS));
    const item: HeapObj = { id: heap.length + 1, cls, bytes, fields: [], line, color: marking ? BLACK : WHITE, freed: false };
    heap.push(item);
    used += bytes;
    run.allocations++;
    run.allocatedBytes += bytes;
    run.peak = Math.max(run.peak, used);
    return item;
  };

  /* ---------- threads */
  const startThread = (fn: number, args: Val[]) => {
    if (threads.filter((thread) => !thread.done).length === MAX_THREADS) throw new ProgramError(T('同时最多 {#0} 个线程（含 main）。', MAX_THREADS));
    if (threads.length > MAX_SPAWNS) throw new ProgramError(T('一次运行最多用 spawn 启动 {#0} 个线程。', MAX_SPAWNS));
    const lowered = functions[fn];
    const slots: Val[] = new Array(lowered.slots.length).fill(undefined);
    args.forEach((value, index) => (slots[index] = value));
    const thread: Thread = { id: threads.length, name: '', fn, frames: [{ fn, pc: 0, slots, ret: -1 }], done: false, scanned: true };
    thread.name = threadLabel(thread);
    threads.push(thread);
    if (thread.id > 0) run.threads++;
    return thread;
  };
  const check = (value: Val, what: 'load' | 'store', field: string): HeapObj => {
    if (!isRef(value)) throw new ProgramError(what === 'load' ? T('空引用：读字段 {#0} 时对象是 null。', field) : T('空引用：写字段 {#0} 时对象是 null。', field));
    const item = obj(value.ref);
    if (item.freed) {
      const message = T('第 {#0} 行用到了已经回收的 {#1}。', line, name(item.id));
      throw new StopError('broken', message);
    }
    return item;
  };

  const step = (thread: Thread) => {
    if (++run.steps > RUN_STEPS) throw new LimitError(T('执行的指令超过 {#0} 条，停下来不再判定。', RUN_STEPS));
    const frame = thread.frames.at(-1)!;
    const fn = functions[frame.fn];
    const ins = fn.code[frame.pc];
    line = ins.line;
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
      case 'setg': {
        const value = read(ins.src);
        if (ins.barrier) {
          const text = T('全局变量 {#0}', program.globals[ins.global].name);
          barrier(thread, { black: marking, text, owner: text }, globals[ins.global], value);
        }
        globals[ins.global] = value;
        break;
      }
      case 'load': {
        const item = check(read(ins.obj), 'load', ins.name);
        frame.slots[ins.dst] = item.fields[ins.field];
        break;
      }
      case 'store': {
        const item = check(read(ins.obj), 'store', ins.name);
        const value = read(ins.src);
        const field = program.classes[item.cls].fields[ins.field];
        if (ins.barrier) barrier(thread, { black: item.color === BLACK, text: `${name(item.id)}.${field.name}`, owner: name(item.id) }, item.fields[ins.field], value);
        item.fields[ins.field] = value;
        break;
      }
      case 'new': {
        const item = allocate(ins.cls);
        const values = ins.args.map(read);
        values.forEach((value, index) => {
          const field = program.classes[item.cls].fields[index];
          if (pointer(field.type)) barrier(thread, { black: item.color === BLACK, text: `${name(item.id)}.${field.name}`, owner: name(item.id) }, null, value);
          item.fields[index] = value;
        });
        frame.slots[ins.dst] = { ref: item.id };
        break;
      }
      case 'call': {
        if (thread.frames.length === RUN_DEPTH) throw new LimitError(T('调用深度超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
        const callee = functions[ins.fn];
        const slots: Val[] = new Array(callee.slots.length).fill(undefined);
        ins.args.map(read).forEach((value, index) => (slots[index] = value));
        frame.pc = next;
        thread.frames.push({ fn: ins.fn, pc: 0, slots, ret: ins.dst });
        return;
      }
      case 'spawn': {
        const values = ins.args.map(read);
        // A new thread's stack starts out scanned (Go's rule); the hybrid barrier shades what a grey stack hands over.
        if (marking && collects && opts.insertion === 'grey' && !thread.scanned)
          for (const value of values)
            if (isRef(value) && shade(value.ref)) {
              run.barrierShades++;
              later('shade', T('第 {#0} 行启动新线程：父线程的栈还没扫，交给新线程的 {#1} 先涂灰。', line, name(value.ref)), [value.ref]);
            }
        // The moment a version without that rule hides an object: only the new, already-black stack holds it.
        if (marking && collects && !opts.stacksAtStart && !opts.rescan && opts.insertion !== 'grey' && !thread.scanned)
          for (const value of values)
            if (isRef(value) && obj(value.ref).color === WHITE) {
              run.unshaded++;
              later('unshaded', T('第 {#0} 行启动新线程：父线程的栈还没扫，新线程的栈一开始就算扫过；交给新线程的白色 {#1} 没人涂灰。', line, name(value.ref)), [value.ref]);
            }
        const child = startThread(ins.fn, values);
        child.scanned = true;
        break;
      }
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
      case 'print':
        run.output.push(num(ins.src));
        break;
      case 'jump':
        next = ins.to;
        break;
      case 'branch':
        if (read(ins.test) === false) next = ins.to;
        break;
      case 'lock':
      case 'unlock':
        throw new Error('lab 49 has no synchronized blocks');
      case 'ret': {
        const value = read(ins.src);
        thread.frames.pop();
        const caller = thread.frames.at(-1);
        if (!caller) {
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

  try {
    startThread(program.main, []);
    let index = 0;
    let slice = 0;
    while (threads.some((thread) => !thread.done)) {
      let thread = threads[index];
      if (thread.done || slice >= config.quantum) {
        do index = (index + 1) % threads.length;
        while (threads[index].done);
        thread = threads[index];
        slice = 0;
      }
      current = thread;
      step(thread);
      flush();
      slice++;
      if (collects && opts.concurrent && marking && ++sinceStart % config.every === 0) collectorTurn();
    }
  } catch (error) {
    if (error instanceof ProgramError) run.error = threads.length > 1 && current ? T('线程 {#0}：{#1}', threadLabel(current), error.message) : error.message;
    else if (error instanceof LimitError) run.limited = error.message;
    else if (error instanceof StopError) {
      if (error.kind === 'broken') run.broken = error.message;
      else run.oom = error.message;
    } else throw error;
  }
  return run;
}

/* ------------------------------------------------------------- verdicts */

export type Verdict = 'same' | 'different' | 'unknown' | 'broken' | 'oom';

function sameValue(a: Value | undefined, b: Value | undefined) {
  return a === b;
}
export function compareRun(reference: ConcRun, run: ConcRun): Verdict {
  if (run.broken) return 'broken';
  if (run.oom) return 'oom';
  if (reference.limited || run.limited) return 'unknown';
  if (run.output.length !== reference.output.length || run.output.some((value, index) => value !== reference.output[index])) return 'different';
  if (run.error !== reference.error || !sameValue(run.exit, reference.exit)) return 'different';
  return 'same';
}

export const maxPause = (run: ConcRun) => run.pauses.reduce((best, pause) => Math.max(best, pause.work), 0);
export const pauseWork = (run: ConcRun) => run.pauses.reduce((sum, pause) => sum + pause.work, 0);
export const maxStackPause = (run: ConcRun) => run.stackPauses.reduce((best, pause) => Math.max(best, pause.work), 0);
export const stopText = (run: ConcRun) => run.broken ?? run.oom ?? run.limited ?? run.error ?? T('main 返回 {#0}', String(run.exit));

export function versionName(version: ConcVersion) {
  switch (version) {
    case 'stw':
      return T('停下整个世界');
    case 'none':
      return T('并发标记，不加屏障');
    case 'insertNoRescan':
      return T('插入屏障，不重扫栈');
    case 'insert':
      return T('插入屏障 + 结束时重扫栈');
    case 'snapshot':
      return T('删除屏障 + 开始时扫完全部栈');
    case 'deleteLate':
      return T('删除屏障，栈一个一个扫');
    case 'hybrid':
      return T('混合屏障');
  }
}

/* ------------------------------------------------------------- analysis */

export type ConcFrame =
  | { kind: 'threads'; message: string }
  | { kind: 'version'; version: ConcVersion; message: string }
  | { kind: 'event'; version: ConcVersion; event: number; message: string }
  | { kind: 'complete'; message: string };

export interface ConcAnalysis {
  program: ObjectProgram;
  functions: LFunction[];
  config: ConcConfig;
  configLine?: number;
  reference: ConcRun;
  runs: Record<ConcVersion, ConcRun>;
  verdicts: Record<ConcVersion, Verdict>;
  frames: ConcFrame[];
}

export function analyzeConcurrentProgram(source: string): ConcAnalysis {
  const { config, line } = parseConcConfig(source);
  let program: ObjectProgram;
  try {
    program = checkObjects(parseObjects(source, { threads: true }), source);
  } catch (error) {
    if (error instanceof CompileError) throw new CompileError({ ...error.diagnostic, stage: 'concurrent' });
    throw error;
  }
  // The smallest heap (64 bytes) holds the largest object: 16 bytes of header and 6 references.
  const functions = lowerThreads(program);
  const reference = execute(program, functions, config, 'reference');
  const runs = Object.fromEntries(CONC_VERSIONS.map((version) => [version, execute(program, functions, config, version)])) as Record<ConcVersion, ConcRun>;
  const verdicts = Object.fromEntries(CONC_VERSIONS.map((version) => [version, compareRun(reference, runs[version])])) as Record<ConcVersion, Verdict>;
  const base = { program, functions, config, configLine: line, reference, runs, verdicts };
  const frames: ConcFrame[] = [{ kind: 'threads', message: threadsSummary(base) }];
  for (const version of CONC_VERSIONS) {
    frames.push({ kind: 'version', version, message: versionSummary(base, version) });
    runs[version].events.forEach((item, index) => frames.push({ kind: 'event', version, event: index, message: item.message }));
  }
  frames.push({ kind: 'complete', message: completeSummary(base) });
  return { ...base, frames };
}

export function analyzeConcurrent(source: string) {
  try {
    return { ok: true as const, analysis: analyzeConcurrentProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}

type Base = Omit<ConcAnalysis, 'frames'>;

function threadsSummary({ reference, config, functions }: Base) {
  const instructions = functions.reduce((sum, fn) => sum + fn.code.length, 0);
  return sentences([
    T('先把每个函数降低成指令：读字段、写字段、申请对象各是一条，临时值放在栈帧里，用过一次就清掉。一共 {#0} 条指令。', instructions),
    reference.threads > 1
      ? T('这段程序一共跑了 {#0} 个线程。调度器让每个线程连续执行 {#1} 条指令，再轮到下一个，所以每次执行的先后顺序都一样。', reference.threads, config.quantum)
      : T('这段程序只有 main 一个线程。'),
    T('收集器在另一个线程里工作：一轮标记开始以后，程序每执行 {#0} 条指令，它做一份工作。堆一共 {#1} 字节，用到 {#2}% 时开始一轮标记。', config.every, config.size, config.trigger),
    T('不收集的那次执行申请了 {#0} 个对象、{#1} 字节，输出 {#2}。', reference.allocations, reference.allocatedBytes, reference.output.map(String).join(', ') || T('无')),
  ]);
}

function outcome(run: ConcRun, verdict: Verdict) {
  switch (verdict) {
    case 'broken':
      return T('这一版收错了对象：{#0}', run.broken!);
    case 'oom':
      return T('这一版内存不够：{#0}', run.oom!);
    case 'different':
      return T('这一版的输出和不收集的执行不同。');
    case 'unknown':
      return T('超出执行上限，不判定。');
    case 'same':
      return run.cycles ? T('输出、报错和返回值都和不收集的执行一致。') : T('这段程序没用到设定比例的内存，一轮也没有收集。');
  }
}

function versionSummary({ runs, verdicts }: Base, version: ConcVersion) {
  const run = runs[version];
  const intro = (() => {
    switch (version) {
      case 'stw':
        return T('停下整个世界：堆用到设定的比例时停下所有线程，从根出发一次标记完、清除完，再让程序继续。停顿只有这一种，但每次都要把全部存活对象标一遍。');
      case 'none':
        return T('并发标记，不加屏障：开始时停一下，扫全局变量和全部栈；之后收集器一边标记，程序一边改引用，什么也不拦。');
      case 'insertNoRescan':
        return T('插入屏障（Dijkstra 式）：往对象或全局变量里写引用时，把写进去的对象涂灰，黑色对象就不会指向白色对象。栈由收集器一个一个扫；写局部变量不经过屏障，这一版扫过的栈以后不再看。');
      case 'insert':
        return T('插入屏障 + 结束时重扫栈：屏障和上一版一样；标记结束时停下所有线程，把每个栈重新扫一遍，Go 1.5 到 1.7 就是这样做的。');
      case 'snapshot':
        return T('删除屏障（Yuasa 式）：写引用时把被覆盖的旧对象涂灰，开始标记时拿得到的对象就一个也丢不了。它要求一开始就停下所有线程，把全部栈扫完。');
      case 'deleteLate':
        return T('删除屏障，栈一个一个扫：屏障和上一版一样，但为了缩短开始时的停顿，栈留给收集器之后一个一个扫。');
      case 'hybrid':
        return T('混合屏障（Go 1.8 起）：写引用时总把旧对象涂灰；这个线程的栈还没扫时，也把写进去的对象涂灰。栈一个一个扫，每次只停一个线程，扫过就不用再扫。');
    }
  })();
  const pauses = run.pauses.length
    ? T('停下所有线程 {#0} 次，最长一次工作量 {#1}，合计 {#2}', run.pauses.length, maxPause(run), pauseWork(run))
    : T('一次也没有停下所有线程');
  const stacks = run.stackPauses.length ? T('只停一个线程扫栈 {#0} 次，最长一次 {#1}', run.stackPauses.length, maxStackPause(run)) : '';
  const barrier = hasBarrier(version) ? T('写屏障执行 {#0} 次，涂灰 {#1} 个对象', run.barrierRuns, run.barrierShades) : '';
  return sentences([
    intro,
    run.cycles ? T('这次运行做了 {#0} 轮：{#1}。', run.cycles, [pauses, stacks, barrier].filter(Boolean).join(T('；'))) : '',
    outcome(run, verdicts[version]),
    run.eventsTruncated && T('回放最多显示 {#0} 个事件；对照表仍按整次执行统计。', MAX_EVENTS),
  ]);
}

function completeSummary({ runs, verdicts }: Base) {
  const safe = SAFE_VERSIONS.filter((version) => verdicts[version] === 'same').length;
  const broken = CONC_VERSIONS.filter((version) => verdicts[version] === 'broken');
  return sentences([
    T('对照：{#0} 个正确的版本里，{#1} 个和不收集的执行一致。', SAFE_VERSIONS.length, safe),
    T('停下所有线程的最长一次停顿：停下整个世界 {#0}，插入屏障 + 重扫 {#1}，删除屏障 + 开始时扫栈 {#2}，混合屏障 {#3}。', maxPause(runs.stw), maxPause(runs.insert), maxPause(runs.snapshot), maxPause(runs.hybrid)),
    broken.length
      ? T('收错了对象的版本：{#0}。', broken.map(versionName).join(T('、')))
      : T('故意做错的三个版本这次都碰巧没出错；换个调度顺序或收集器的节奏，可能就会出错。'),
  ]);
}

export { exprText };
