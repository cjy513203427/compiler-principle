import { sentences, T } from '../i18n';
import { CompileError, type Value } from './model';
import { evaluateBinary } from './operations';
import { RUN_DEPTH, RUN_OBJECTS, checkObjects, exprText, parseObjects, type ObjectProgram, type OExpr, type OStmt } from './escape';

// Lab 45: safepoints and stack maps. The object dialect of lab 34 is lowered to instructions over
// frame slots: variables, temps, and field addresses (derived pointers: object address + offset).
// A copying collector moves every live object, so each place holding an address must be updated,
// and only the compiler knows which places those are. It records a stack map at every safepoint
// (allocations, calls, and the polls it inserts at loop back edges and function entries); the
// collector may only stop a thread there. Requests from other threads arrive every few instructions
// and wait until the thread reaches its next safepoint. Five versions differ in where they stop and
// what their maps list; the last one stops anywhere and misses temps and field addresses on purpose.
// Every pointer carries the collection it was valid in, so a use of an address that was not updated
// is caught at once; a run that never collects gives the expected output.

export interface SpConfig {
  /** Bytes in each half of the heap (the other half stays empty for copying). */
  size: number;
  /** Another thread asks for a collection every this many instructions; 0 for never. */
  every: number;
  /** The sparse version polls once every this many loop iterations. */
  poll: number;
}
export const SP_DEFAULTS: SpConfig = { size: 256, every: 40, poll: 8 };
export const SP_RANGES: Record<keyof SpConfig, [number, number]> = { size: [64, 8192], every: [0, 5000], poll: [2, 64] };
const SP_KEYS = Object.keys(SP_DEFAULTS) as (keyof SpConfig)[];
export const HEADER = 16;
export const WORD = 8;
export const RUN_STEPS = 100_000;
/** Collections recorded per version for the replay. */
export const MAX_EVENTS = 12;
/** Objects shown per heap snapshot. */
export const MAX_SNAPSHOT = 12;
const MAX_TEXT = 22;

export type SpVersion = 'alloc' | 'poll' | 'live' | 'sparse' | 'anywhere';
export const SP_VERSIONS: SpVersion[] = ['alloc', 'poll', 'live', 'sparse', 'anywhere'];
/** Each safe version keeps every change of the one before it. */
export const SP_LADDER: SpVersion[] = ['alloc', 'poll', 'live', 'sparse'];
interface Options {
  /** Polls at loop back edges and function entries. */
  polls: boolean;
  /** Maps list only what is read later; otherwise every reference variable in scope. */
  live: boolean;
  /** A loop polls once every `poll` iterations. */
  sparse: boolean;
  /** Stops wherever a request arrives; without a map, the collector only knows the variables. */
  anywhere: boolean;
}
const OPTIONS: Record<SpVersion, Options> = {
  alloc: { polls: false, live: false, sparse: false, anywhere: false },
  poll: { polls: true, live: false, sparse: false, anywhere: false },
  live: { polls: true, live: true, sparse: false, anywhere: false },
  sparse: { polls: true, live: true, sparse: true, anywhere: false },
  anywhere: { polls: false, live: false, sparse: false, anywhere: true },
};
export const usesLiveMaps = (version: SpVersion) => OPTIONS[version].live;
export const usesPolls = (version: SpVersion) => OPTIONS[version].polls;

/* ------------------------------------------------------------ the setting */

export function parseSpConfig(source: string): { config: SpConfig; line?: number } {
  const config = { ...SP_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*heap\b(.*)$/);
    if (!match) return;
    const at = { start, end: start + raw.length };
    const fail = (message: string): never => {
      throw new CompileError({ stage: 'safepoint', message, ...at });
    };
    if (found !== undefined) fail(T('堆的设置只能写一行 // heap …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([a-z]+)=(\d{1,6})$/);
      const key = pair?.[1] as keyof SpConfig | undefined;
      if (!pair || !key || !SP_KEYS.includes(key)) fail(T('堆的设置写成 // heap size=256 every=40 poll=8，看不懂「{#0}」。', item));
      if (seen.has(key!)) fail(T('{#0} 写了两次。', key!));
      seen.add(key!);
      const value = Number(pair![2]);
      const [low, high] = SP_RANGES[key!];
      if (value < low || value > high) fail(T('{#0} 需要在 {#1}–{#2} 之间。', key!, low, high));
      config[key!] = value;
    }
  });
  return { config, line: found };
}

/* ------------------------------------------------------------ lowering */

export type SlotKind = 'ref' | 'int' | 'bool' | 'null' | 'addr';
export interface SlotInfo {
  kind: SlotKind;
  /** Variable name, or `t1`, `t2`, … for a temp. */
  name: string;
  /** What a temp holds: the expression it was computed from. */
  text: string;
  isVar: boolean;
  /** For a field address: the slot holding the object it points into. */
  base?: number;
}
export type PollKind = 'entry' | 'loop';
export type Ins =
  | { op: 'const'; dst: number; value: Value | null }
  | { op: 'copy'; dst: number; src: number }
  | { op: 'getg'; dst: number; global: number }
  | { op: 'setg'; global: number; src: number }
  | { op: 'addr'; dst: number; base: number; field: number; name: string }
  | { op: 'load'; dst: number; addr: number; name: string }
  | { op: 'store'; addr: number; src: number; name: string }
  | { op: 'new'; dst: number; cls: number; args: number[]; point: number }
  | { op: 'call'; dst: number; fn: number; args: number[]; point: number }
  | { op: 'bin'; dst: number; operator: string; left: number; right: number }
  | { op: 'neg'; dst: number; src: number }
  | { op: 'print'; src: number }
  | { op: 'jump'; to: number }
  | { op: 'branch'; test: number; to: number }
  | { op: 'poll'; kind: PollKind; loop: number; point: number }
  | { op: 'ret'; src: number };
export type Located = Ins & { line: number; scope: number };

/** A slot in a stack map; a field address also names the slot of its object. */
export interface MapEntry {
  slot: number;
  base?: number;
}
export type PointKind = 'new' | 'call' | PollKind;
export interface SafePoint {
  id: number;
  fn: number;
  kind: PointKind;
  line: number;
  pc: number;
  text: string;
  /** Every reference variable in scope, plus the temps and field addresses still in use. */
  scope: MapEntry[];
  /** Only the slots read later (a field address keeps its object's slot too). */
  live: MapEntry[];
}
export interface LFunction {
  fn: number;
  name: string;
  code: Located[];
  slots: SlotInfo[];
  vars: number;
  /** Reference variables in scope, by scope index. */
  scopes: number[][];
  loops: number;
  liveIn: Set<number>[];
}

const short = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text);
export const fieldOffset = (index: number) => HEADER + WORD * index;
export const objectBytes = (fields: number) => HEADER + WORD * fields;

function successors(ins: Ins, pc: number): number[] {
  if (ins.op === 'jump') return [ins.to];
  if (ins.op === 'branch') return [pc + 1, ins.to];
  if (ins.op === 'ret') return [];
  return [pc + 1];
}
function uses(fn: LFunction, ins: Ins): number[] {
  const withBase = (slot: number) => (fn.slots[slot].kind === 'addr' ? [slot, fn.slots[slot].base!] : [slot]);
  switch (ins.op) {
    case 'copy':
    case 'setg':
    case 'neg':
    case 'print':
    case 'ret':
      return [ins.src];
    case 'addr':
      return [ins.base];
    case 'load':
      return withBase(ins.addr);
    case 'store':
      return [...withBase(ins.addr), ins.src];
    case 'new':
    case 'call':
      return ins.args;
    case 'bin':
      return [ins.left, ins.right];
    case 'branch':
      return [ins.test];
    default:
      return [];
  }
}
const defOf = (ins: Ins): number | undefined => ('dst' in ins ? ins.dst : undefined);

function liveness(fn: LFunction): Set<number>[] {
  const n = fn.code.length;
  const liveIn = Array.from({ length: n }, () => new Set<number>());
  for (let changed = true; changed; ) {
    changed = false;
    for (let pc = n - 1; pc >= 0; pc--) {
      const ins = fn.code[pc];
      const next = new Set<number>();
      for (const s of successors(ins, pc)) if (s < n) for (const slot of liveIn[s]) next.add(slot);
      const def = defOf(ins);
      if (def !== undefined) next.delete(def);
      for (const slot of uses(fn, ins)) next.add(slot);
      if (next.size !== liveIn[pc].size) {
        liveIn[pc] = next;
        changed = true;
      }
    }
  }
  return liveIn;
}

function lowerProgram(program: ObjectProgram): { functions: LFunction[]; points: SafePoint[] } {
  const points: SafePoint[] = [];
  const kindOf = (type: string): SlotKind => (type === 'int' ? 'int' : type === 'bool' ? 'bool' : program.classByName.has(type) ? 'ref' : 'null');
  const functions = program.functions.map((info): LFunction => {
    const slots: SlotInfo[] = [];
    const varSlot = new Map<number, number>();
    for (const v of [...info.params, ...info.locals]) {
      varSlot.set(v.id, slots.length);
      slots.push({ kind: kindOf(v.type), name: v.name, text: v.name, isVar: true });
    }
    const vars = slots.length;
    const temp = (kind: SlotKind, text: string, base?: number) => {
      slots.push({ kind, name: `t${slots.length - vars + 1}`, text: short(text), isVar: false, ...(base !== undefined ? { base } : {}) });
      return slots.length - 1;
    };
    const fn: LFunction = { fn: info.id, name: info.name, code: [], slots, vars, scopes: [], loops: 0, liveIn: [] };
    const scopeKeys = new Map<string, number>();
    const open: number[][] = [info.params.filter((p) => kindOf(p.type) === 'ref').map((p) => varSlot.get(p.id)!)];
    const emit = (ins: Ins, line: number) => {
      const set = open.flat();
      const key = set.join(',');
      let scope = scopeKeys.get(key);
      if (scope === undefined) {
        scope = fn.scopes.length;
        fn.scopes.push(set);
        scopeKeys.set(key, scope);
      }
      fn.code.push({ ...ins, line, scope } as Located);
      return fn.code.length - 1;
    };
    const point = (kind: PointKind, line: number, text: string) => {
      points.push({ id: points.length, fn: info.id, kind, line, pc: fn.code.length, text: short(text), scope: [], live: [] });
      return points.length - 1;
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
          emit({ op: 'getg', dst: t, global: v.id }, at);
          return t;
        }
        case 'field': {
          const field = fieldOf(e.object.id, e.field);
          const base = ev(e.object);
          const a = temp('addr', `&${exprText(e)}`, base);
          emit({ op: 'addr', dst: a, base, field: field.index, name: e.field }, at);
          const t = temp(kindOf(field.type), exprText(e));
          emit({ op: 'load', dst: t, addr: a, name: e.field }, at);
          return t;
        }
        case 'new': {
          const cls = program.classByName.get(e.cls)!;
          const args = e.args.map(ev);
          const t = temp('ref', exprText(e));
          emit({ op: 'new', dst: t, cls: cls.id, args, point: point('new', at, exprText(e)) }, at);
          return t;
        }
        case 'call': {
          const callee = program.calls.get(e.id)!;
          const args = e.args.map(ev);
          const t = temp(kindOf(program.functions[callee].returnType), exprText(e));
          emit({ op: 'call', dst: t, fn: callee, args, point: point('call', at, exprText(e)) }, at);
          return t;
        }
        case 'binary': {
          const left = ev(e.left);
          const right = ev(e.right);
          const t = temp(e.operator === '+' || e.operator === '-' || e.operator === '*' || e.operator === '/' ? 'int' : 'bool', exprText(e));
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
      const ins = fn.code[pc];
      if (ins.op === 'jump' || ins.op === 'branch') ins.to = to;
    };
    const stmt = (s: OStmt): void => {
      const at = line(s);
      switch (s.kind) {
        case 'declare':
        case 'assign': {
          const v = program.refs.get(s.id)!;
          const t = ev(s.value);
          if (v.kind === 'global') emit({ op: 'setg', global: v.id, src: t }, at);
          else emit({ op: 'copy', dst: varSlot.get(v.id)!, src: t }, at);
          if (s.kind === 'declare' && kindOf(v.type) === 'ref') open.at(-1)!.push(varSlot.get(v.id)!);
          return;
        }
        case 'store': {
          const field = fieldOf(s.object.id, s.field);
          const base = ev(s.object);
          const a = temp('addr', `&${exprText(s.object)}.${s.field}`, base);
          emit({ op: 'addr', dst: a, base, field: field.index, name: s.field }, at);
          const t = ev(s.value);
          emit({ op: 'store', addr: a, src: t, name: s.field }, at);
          return;
        }
        case 'print':
          emit({ op: 'print', src: ev(s.value) }, at);
          return;
        case 'discard':
          ev(s.value);
          return;
        case 'return':
          emit({ op: 'ret', src: ev(s.value) }, at);
          return;
        case 'block':
          open.push([]);
          s.body.forEach(stmt);
          open.pop();
          return;
        case 'if': {
          const test = ev(s.condition);
          const branch = emit({ op: 'branch', test, to: -1 }, at);
          stmt(s.then);
          if (s.otherwise) {
            const jump = emit({ op: 'jump', to: -1 }, at);
            patch(branch, fn.code.length);
            stmt(s.otherwise);
            patch(jump, fn.code.length);
          } else patch(branch, fn.code.length);
          return;
        }
        case 'while': {
          const head = fn.code.length;
          const test = ev(s.condition);
          const branch = emit({ op: 'branch', test, to: -1 }, at);
          stmt(s.body);
          const loop = fn.loops++;
          emit({ op: 'poll', kind: 'loop', loop, point: point('loop', at, 'while') }, at);
          emit({ op: 'jump', to: head }, at);
          patch(branch, fn.code.length);
          return;
        }
        case 'removed':
          return;
      }
    };
    emit({ op: 'poll', kind: 'entry', loop: -1, point: point('entry', program.lineOf(info.def.head.start), info.name) }, program.lineOf(info.def.head.start));
    info.def.body.forEach(stmt);
    fn.liveIn = liveness(fn);
    return fn;
  });

  // Stack maps: what each safepoint must tell the collector about its frame.
  for (const sp of points) {
    const fn = functions[sp.fn];
    const ins = fn.code[sp.pc];
    const after = new Set<number>();
    for (const s of successors(ins, sp.pc)) if (s < fn.code.length) for (const slot of fn.liveIn[s]) after.add(slot);
    if (ins.op === 'new' || ins.op === 'call') after.delete(ins.dst);
    // The arguments of an allocation are still needed while it collects: they become the fields.
    if (ins.op === 'new') for (const slot of ins.args) after.add(slot);
    const entries = (slots: Iterable<number>) => {
      const found = new Map<number, MapEntry>();
      for (const slot of slots) {
        const info = fn.slots[slot];
        if (info.kind === 'ref') found.set(slot, found.get(slot) ?? { slot });
        else if (info.kind === 'addr') {
          found.set(slot, { slot, base: info.base });
          found.set(info.base!, found.get(info.base!) ?? { slot: info.base! });
        }
      }
      return [...found.values()].sort((a, b) => a.slot - b.slot);
    };
    sp.live = entries(after);
    sp.scope = entries([...[...after].filter((slot) => !fn.slots[slot].isVar), ...fn.scopes[ins.scope]]);
  }
  return { functions, points };
}

/* ------------------------------------------------------------- running */

/** An address, and the collection it is valid in; `obj` is the object it points into (-1 for null + offset). */
interface Ptr {
  addr: number;
  epoch: number;
  obj: number;
  offset: number;
}
type Val = Value | null | Ptr;
const isPtr = (value: Val | undefined): value is Ptr => typeof value === 'object' && value !== null;

interface HeapObj {
  serial: number;
  cls: number;
  bytes: number;
  addr: number;
  fields: Val[];
  line: number;
  /** Collection that reclaimed it. */
  freedIn?: number;
}

export interface RootChange {
  name: string;
  /** What the slot held, e.g. `t3 = &p.next`. */
  text: string;
  before: number;
  after: number;
  derived: boolean;
  /** Holds an address but the collector did not know it: left pointing at the old copy. */
  missed: boolean;
}
export interface FrameRoots {
  fn: string;
  line: number;
  /** Where this frame was: its stop, or the call it is waiting in. */
  where: string;
  roots: RootChange[];
}
export interface HeapItem {
  label: string;
  addr: number;
  bytes: number;
  refs: string[];
}
export type SpEventKind = 'gc' | 'broken' | 'oom';
export interface SpEvent {
  kind: SpEventKind;
  line: number;
  message: string;
  gc?: number;
  frames: FrameRoots[];
  moved: { label: string; from: number; to: number }[];
  freed: string[];
  heap: HeapItem[];
  more: number;
  used: number;
}
export interface SpRun {
  output: Value[];
  exit?: Value;
  error?: string;
  limited?: string;
  /** An address that was not updated was used; the run stopped there. */
  broken?: string;
  oom?: string;
  /** Line of the allocation that ran out of memory. */
  oomLine?: number;
  steps: number;
  allocations: number;
  allocatedBytes: number;
  collections: number;
  /** Collections because the heap was full / because another thread asked. */
  full: number;
  requested: number;
  requests: number;
  /** Instructions each served request waited. */
  waits: number[];
  /** A request still waiting when the program ended, and for how long. */
  unserved?: number;
  maxWait: number;
  /** Poll checks executed. */
  polls: number;
  copied: number;
  copiedBytes: number;
  freed: number;
  /** Objects copied only because the map listed a variable never read again. */
  retained: number;
  /** Map slots the collector rewrote: plain references and field addresses. */
  updated: number;
  derived: number;
  /** Addresses left unupdated because the collector did not know about them. */
  missed: number;
  peak: number;
  events: SpEvent[];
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

export const spaceBase = (size: number, space: number) => (space === 0 ? 1000 : 1000 * (2 + Math.floor((size - 1) / 1000)));
export const addrText = (addr: number) => `@${addr}`;
export const objectName = (program: ObjectProgram, cls: number, serial: number) => `${program.classes[cls].name}#${serial}`;

type RunKind = SpVersion | 'reference';

function execute(
  program: ObjectProgram,
  functions: LFunction[],
  points: SafePoint[],
  config: SpConfig,
  kind: RunKind,
  record: boolean,
): SpRun {
  const run: SpRun = {
    output: [], steps: 0, allocations: 0, allocatedBytes: 0, collections: 0, full: 0, requested: 0, requests: 0, waits: [], maxWait: 0, polls: 0,
    copied: 0, copiedBytes: 0, freed: 0, retained: 0, updated: 0, derived: 0, missed: 0, peak: 0, events: [], eventsTruncated: false,
  };
  const options = kind === 'reference' ? undefined : OPTIONS[kind];
  const objects: HeapObj[] = [];
  let space = 0;
  let bump = spaceBase(config.size, 0);
  let limit = options ? bump + config.size : Infinity;
  let table = new Map<number, HeapObj>();
  let epoch = 0;
  const globals = new Map<number, Val>();
  for (const global of program.globals) globals.set(global.id, global.initial ?? null);
  interface Frame {
    fn: number;
    slots: Val[];
    pc: number;
    counters: number[];
  }
  const frames: Frame[] = [];
  let pending: number | undefined;
  let line = 0;

  const label = (item: HeapObj) => objectName(program, item.cls, item.serial);
  const mapOf = (sp: SafePoint) => (options?.live ? sp.live : sp.scope);
  const slotName = (fn: LFunction, slot: number) => fn.slots[slot].name;
  const slotText = (fn: LFunction, slot: number) => (fn.slots[slot].isVar ? fn.slots[slot].name : `${fn.slots[slot].name} = ${fn.slots[slot].text}`);

  const snapshot = (): { heap: HeapItem[]; more: number } => {
    const alive = [...table.values()].sort((a, b) => a.addr - b.addr);
    const shown = alive.slice(0, MAX_SNAPSHOT);
    return {
      heap: shown.map((item) => ({
        label: label(item), addr: item.addr, bytes: item.bytes,
        refs: item.fields.flatMap((value, index) =>
          isPtr(value) ? [`${program.classes[item.cls].fields[index].name} → ${label(objects[value.obj])}`] : []),
      })),
      more: alive.length - shown.length,
    };
  };
  const event = (item: Omit<SpEvent, 'heap' | 'more' | 'used'>) => {
    if (!record) return;
    if (run.events.length >= MAX_EVENTS) {
      run.eventsTruncated = true;
      return;
    }
    run.events.push({ ...item, ...snapshot(), used: bump - spaceBase(config.size, space) });
  };
  const stop = (kind: 'broken' | 'oom', message: string): never => {
    event({ kind, line, message, frames: [], moved: [], freed: [] });
    throw new StopError(kind, message);
  };
  /** Any use of an address that was not updated at the last collection stops the run. */
  const check = (value: Val | undefined, fn: LFunction, slot: number) => {
    if (!isPtr(value) || value.obj < 0 || value.epoch === epoch) return;
    const item = objects[value.obj];
    const where = slotText(fn, slot);
    stop(
      'broken',
      item.freedIn !== undefined
        ? T('第 {#0} 行：{#1} 还是旧地址 {#2}，可 {#3} 在第 {#4} 次收集时已经被回收。', line, where, addrText(value.addr), label(item), item.freedIn)
        : T('第 {#0} 行：{#1} 还是旧地址 {#2}，可 {#3} 早已搬走（现在在 {#4}），这里没有跟着改。', line, where, addrText(value.addr), label(item), addrText(item.addr)),
    );
  };

  /** Stops the world: rewrites every slot the maps list and copies what they reach. */
  const collect = (trigger: 'full' | 'request', top: { sp?: SafePoint }) => {
    const gc = run.collections + 1;
    const fromBase = spaceBase(config.size, space);
    const toBase = spaceBase(config.size, 1 - space);
    let toBump = toBase;
    const next = new Map<number, HeapObj>();
    const forward = new Map<number, number>();
    const moved: SpEvent['moved'] = [];
    const queue: HeapObj[] = [];
    const copy = (value: Ptr): number => {
      const done = forward.get(value.addr);
      if (done !== undefined) return done;
      const item = table.get(value.addr);
      if (!item) throw new Error(`gc: no object at ${value.addr}`);
      moved.push({ label: label(item), from: item.addr, to: toBump });
      item.addr = toBump;
      forward.set(value.addr, toBump);
      next.set(toBump, item);
      toBump += item.bytes;
      queue.push(item);
      run.copied++;
      run.copiedBytes += item.bytes;
      return item.addr;
    };
    const roots: { frame: Frame; fn: LFunction; entries: MapEntry[]; live?: MapEntry[]; where: string; known: boolean }[] = frames.map((frame, index) => {
      const fn = functions[frame.fn];
      if (index === frames.length - 1) {
        if (top.sp)
          return { frame, fn, entries: mapOf(top.sp), live: top.sp.live, where: pointWhere(top.sp), known: true };
        // Not at a safepoint: no map here, so the collector only knows the variables in scope.
        return { frame, fn, entries: fn.scopes[fn.code[frame.pc].scope].map((slot) => ({ slot })), where: T('第 {#0} 行的指令中间（不是安全点）', fn.code[frame.pc].line), known: false };
      }
      const ins = fn.code[frame.pc];
      const sp = points[(ins as { point: number }).point];
      return { frame, fn, entries: mapOf(sp), live: sp.live, where: T('调用 {#0}', sp.text), known: true };
    });
    // Objects kept only because a map listed a variable never read again (counted for the scope maps).
    if (!options?.live && roots.every((root) => root.live)) {
      const seen = new Set<number>();
      const stack: number[] = [];
      const push = (value: Val | undefined) => {
        if (isPtr(value) && value.obj >= 0 && value.offset === 0 && !seen.has(value.obj)) {
          seen.add(value.obj);
          stack.push(value.obj);
        }
      };
      for (const value of globals.values()) push(value);
      for (const root of roots) for (const entry of root.live!) if (entry.base === undefined) push(root.frame.slots[entry.slot]);
      while (stack.length) for (const value of objects[stack.pop()!].fields) push(value);
      const all = new Set<number>();
      const more: number[] = [];
      const add = (value: Val | undefined) => {
        if (isPtr(value) && value.obj >= 0 && value.offset === 0 && !all.has(value.obj)) {
          all.add(value.obj);
          more.push(value.obj);
        }
      };
      for (const value of globals.values()) add(value);
      for (const root of roots) for (const entry of root.entries) if (entry.base === undefined) add(root.frame.slots[entry.slot]);
      while (more.length) for (const value of objects[more.pop()!].fields) add(value);
      run.retained += all.size - seen.size;
    }
    // The collector reads every listed slot: an address it cannot find would be a dangling pointer.
    for (const root of roots)
      for (const entry of root.entries) {
        const value = root.frame.slots[entry.slot];
        if (isPtr(value) && value.obj >= 0 && value.epoch !== epoch)
          stop('broken', T('第 {#0} 次收集：栈图里的 {#1} 还是旧地址 {#2}，收集器找不到那里的对象。', gc, slotText(root.fn, entry.slot), addrText(value.addr)));
      }
    // Field addresses are moved with their object: remember how far into it they point.
    const deltas = roots.map((root) =>
      root.entries.map((entry) => {
        const derived = root.frame.slots[entry.slot];
        const base = entry.base === undefined ? undefined : root.frame.slots[entry.base];
        return entry.base !== undefined && isPtr(derived) && derived.obj >= 0 && isPtr(base) ? derived.addr - base.addr : undefined;
      }),
    );
    const before = roots.map((root) => root.frame.slots.map((value) => (isPtr(value) ? value.addr : undefined)));
    for (const [id, value] of globals) if (isPtr(value)) globals.set(id, { ...value, addr: copy(value), epoch: epoch + 1 });
    const frameRoots: FrameRoots[] = [];
    roots.forEach((root, index) => {
      const changes: RootChange[] = [];
      root.entries.forEach((entry) => {
        if (entry.base !== undefined) return;
        const value = root.frame.slots[entry.slot];
        if (!isPtr(value) || value.obj < 0) return;
        root.frame.slots[entry.slot] = { ...value, addr: copy(value), epoch: epoch + 1 };
        run.updated++;
      });
      root.entries.forEach((entry, position) => {
        const delta = deltas[index][position];
        if (delta === undefined) return;
        const derived = root.frame.slots[entry.slot] as Ptr;
        const base = root.frame.slots[entry.base!] as Ptr;
        root.frame.slots[entry.slot] = { ...derived, addr: base.addr + delta, epoch: epoch + 1 };
        run.updated++;
        run.derived++;
      });
      const listed = new Set(root.entries.map((entry) => entry.slot));
      for (const entry of root.entries) {
        const was = before[index][entry.slot];
        const now = root.frame.slots[entry.slot];
        if (was !== undefined && isPtr(now) && now.obj >= 0)
          changes.push({ name: slotName(root.fn, entry.slot), text: slotText(root.fn, entry.slot), before: was, after: now.addr, derived: entry.base !== undefined, missed: false });
      }
      if (!root.known) {
        // Temps and field addresses still in use: they hold addresses the collector never saw.
        const pc = root.frame.pc;
        for (const slot of root.fn.liveIn[pc] ?? []) {
          const value = root.frame.slots[slot];
          if (listed.has(slot) || !isPtr(value) || value.obj < 0) continue;
          run.missed++;
          changes.push({ name: slotName(root.fn, slot), text: slotText(root.fn, slot), before: value.addr, after: value.addr, derived: root.fn.slots[slot].kind === 'addr', missed: true });
        }
      }
      const ins = root.fn.code[root.frame.pc];
      frameRoots.push({ fn: root.fn.name, line: ins.line, where: root.where, roots: changes });
    });
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      item.fields = item.fields.map((value) => (isPtr(value) ? { ...value, addr: copy(value), epoch: epoch + 1 } : value));
    }
    const freed: string[] = [];
    for (const [addr, item] of table)
      if (!forward.has(addr)) {
        item.freedIn = gc;
        run.freed++;
        freed.push(label(item));
      }
    const used = bump - fromBase;
    epoch++;
    run.collections++;
    if (trigger === 'full') run.full++;
    else run.requested++;
    space = 1 - space;
    table = next;
    bump = toBump;
    limit = toBase + config.size;
    let wait: number | undefined;
    if (pending !== undefined) {
      wait = run.steps - pending;
      run.waits.push(wait);
      pending = undefined;
    }
    const where = top.sp ? pointWhere(top.sp) : T('第 {#0} 行的指令中间（不是安全点）', line);
    const derivedCount = frameRoots.reduce((sum, item) => sum + item.roots.filter((root) => root.derived && !root.missed).length, 0);
    const missedCount = frameRoots.reduce((sum, item) => sum + item.roots.filter((root) => root.missed).length, 0);
    event({
      kind: 'gc', line, gc, frames: frameRoots, moved, freed,
      message: sentences([
        trigger === 'full'
          ? T('第 {#0} 次收集：堆的一半用了 {#1} 字节，放不下新对象，停在{#2}。', gc, used, where)
          : T('第 {#0} 次收集：别的线程请求收集，这个线程等了 {#1} 条指令，停在{#2}。', gc, wait ?? 0, where),
        T('搬走 {#0} 个对象，回收 {#1} 个，按栈图改了 {#2} 个位置。', moved.length, freed.length, frameRoots.reduce((sum, item) => sum + item.roots.filter((root) => !root.missed).length, 0)),
        derivedCount > 0 && T('其中 {#0} 个是字段地址：按它的基址重新算出，偏移量不变。', derivedCount),
        missedCount > 0 && T('{#0} 个临时值或字段地址里也放着地址，收集器不知道，没有改。', missedCount),
      ]),
    });
  };
  function pointWhere(sp: SafePoint): string {
    switch (sp.kind) {
      case 'new':
        return T('第 {#0} 行申请对象 {#1}', sp.line, sp.text);
      case 'call':
        return T('第 {#0} 行调用 {#1}', sp.line, sp.text);
      case 'loop':
        return T('第 {#0} 行循环回边的轮询', sp.line);
      case 'entry':
        return T('进入 {#0} 时的轮询', sp.text);
    }
  }

  const enter = (fnIndex: number, args: Val[]) => {
    if (frames.length === RUN_DEPTH) throw new LimitError(T('调用深度超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
    const fn = functions[fnIndex];
    const slots: Val[] = new Array(fn.slots.length).fill(null);
    args.forEach((value, index) => (slots[index] = value));
    frames.push({ fn: fnIndex, slots, pc: 0, counters: new Array(fn.loops).fill(0) });
  };
  const tick = () => {
    if (++run.steps > RUN_STEPS) throw new LimitError(T('执行的指令超过 {#0} 条，停下来不再判定。', RUN_STEPS));
    if (options && config.every > 0 && run.steps % config.every === 0 && pending === undefined) {
      pending = run.steps;
      run.requests++;
    }
  };
  const arith = (operator: string, left: Value, right: Value): Value => {
    try {
      return evaluateBinary(operator, left, right);
    } catch (error) {
      if (error instanceof Error) throw new ProgramError(error.message);
      throw error;
    }
  };

  try {
    enter(program.main, []);
    for (;;) {
      const frame = frames.at(-1)!;
      const fn = functions[frame.fn];
      const ins = fn.code[frame.pc];
      if (!ins) throw new Error(`run: ${fn.name} ended without return`);
      line = ins.line;
      if (options?.anywhere && pending !== undefined) collect('request', {});
      const slots = frame.slots;
      switch (ins.op) {
        case 'poll': {
          frame.pc++;
          if (!options?.polls) continue;
          if (options.sparse && ins.kind === 'loop' && ++frame.counters[ins.loop] % config.poll !== 0) continue;
          run.polls++;
          if (pending !== undefined) collect('request', { sp: points[ins.point] });
          continue;
        }
        case 'const':
          slots[ins.dst] = ins.value;
          break;
        case 'copy':
          slots[ins.dst] = slots[ins.src];
          break;
        case 'getg':
          slots[ins.dst] = globals.get(ins.global)!;
          break;
        case 'setg':
          check(slots[ins.src], fn, ins.src);
          globals.set(ins.global, slots[ins.src]);
          break;
        case 'addr': {
          const base = slots[ins.base];
          const offset = fieldOffset(ins.field);
          if (isPtr(base)) {
            check(base, fn, ins.base);
            slots[ins.dst] = { addr: base.addr + offset, epoch, obj: base.obj, offset };
          } else slots[ins.dst] = { addr: offset, epoch, obj: -1, offset };
          break;
        }
        case 'load':
        case 'store': {
          const address = slots[ins.addr] as Ptr;
          if (address.obj < 0)
            throw new ProgramError(ins.op === 'load' ? T('空引用：读字段 {#0} 时对象是 null。', ins.name) : T('空引用：写字段 {#0} 时对象是 null。', ins.name));
          check(address, fn, ins.addr);
          const item = table.get(address.addr - address.offset)!;
          const index = (address.offset - HEADER) / WORD;
          if (ins.op === 'load') slots[ins.dst] = item.fields[index];
          else {
            check(slots[ins.src], fn, ins.src);
            item.fields[index] = slots[ins.src];
          }
          break;
        }
        case 'new': {
          const sp = points[ins.point];
          const cls = program.classes[ins.cls];
          const bytes = objectBytes(cls.fields.length);
          let collected = false;
          if (options && pending !== undefined && !options.anywhere) {
            collect('request', { sp });
            collected = true;
          }
          if (bump + bytes > limit) {
            if (!collected) collect('full', { sp });
            if (bump + bytes > limit) {
              run.oomLine = ins.line;
              stop('oom', T('第 {#0} 行申请 {#1} 要 {#2} 字节：收集以后活着的对象还占 {#3} 字节，堆的一半只有 {#4} 字节。', ins.line, cls.name, bytes, bump - spaceBase(config.size, space), config.size));
            }
          }
          if (objects.length === RUN_OBJECTS) throw new LimitError(T('创建的对象超过 {#0} 个，停下来不再判定。', RUN_OBJECTS));
          const values = ins.args.map((slot) => {
            check(slots[slot], fn, slot);
            return slots[slot];
          });
          const item: HeapObj = { serial: objects.length + 1, cls: ins.cls, bytes, addr: bump, fields: values, line: ins.line };
          objects.push(item);
          table.set(bump, item);
          bump += bytes;
          run.allocations++;
          run.allocatedBytes += bytes;
          run.peak = Math.max(run.peak, bump - spaceBase(config.size, space));
          slots[ins.dst] = { addr: item.addr, epoch, obj: item.serial - 1, offset: 0 };
          break;
        }
        case 'call': {
          const values = ins.args.map((slot) => {
            check(slots[slot], fn, slot);
            return slots[slot];
          });
          tick();
          enter(ins.fn, values);
          continue;
        }
        case 'bin':
          slots[ins.dst] = arith(ins.operator, slots[ins.left] as Value, slots[ins.right] as Value);
          break;
        case 'neg':
          slots[ins.dst] = arith('-', 0, slots[ins.src] as Value);
          break;
        case 'print':
          run.output.push(slots[ins.src] as Value);
          break;
        case 'jump':
          tick();
          frame.pc = ins.to;
          continue;
        case 'branch':
          tick();
          frame.pc = slots[ins.test] ? frame.pc + 1 : ins.to;
          continue;
        case 'ret': {
          const value = slots[ins.src];
          check(value, fn, ins.src);
          tick();
          frames.pop();
          if (!frames.length) {
            run.exit = value as Value;
            break;
          }
          const caller = frames.at(-1)!;
          const call = functions[caller.fn].code[caller.pc] as Extract<Located, { op: 'call' }>;
          caller.slots[call.dst] = value;
          caller.pc++;
          continue;
        }
      }
      if (ins.op === 'ret') break;
      tick();
      frame.pc++;
    }
  } catch (error) {
    if (error instanceof ProgramError) run.error = error.message;
    else if (error instanceof LimitError) run.limited = error.message;
    else if (error instanceof StopError) {
      if (error.kind === 'broken') run.broken = error.message;
      else run.oom = error.message;
    } else throw error;
  }
  if (pending !== undefined) run.unserved = run.steps - pending;
  run.maxWait = Math.max(0, ...run.waits, run.unserved ?? 0);
  return run;
}

/* ---------------------------------------------------------- comparison */

export type SpVerdict = 'same' | 'broken' | 'oom' | 'different' | 'unknown';

function verdictOf(reference: SpRun, run: SpRun): SpVerdict {
  if (run.broken) return 'broken';
  if (reference.limited || run.limited) return 'unknown';
  if (run.oom) return 'oom';
  const same =
    run.error === reference.error && run.exit === reference.exit && run.output.length === reference.output.length && run.output.every((value, index) => value === reference.output[index]);
  return same ? 'same' : 'different';
}

export function versionName(version: SpVersion): string {
  switch (version) {
    case 'alloc':
      return T('只在申请对象处停');
    case 'poll':
      return T('回边和函数入口轮询');
    case 'live':
      return T('栈图只记活着的引用');
    case 'sparse':
      return T('隔几轮才轮询');
    case 'anywhere':
      return T('随时停下');
  }
}
export function verdictText(verdict: SpVerdict): string {
  switch (verdict) {
    case 'same':
      return T('一致：输出相同，没有用到旧地址');
    case 'broken':
      return T('出错：用到了没跟着改的旧地址');
    case 'oom':
      return T('内存不够');
    case 'different':
      return T('输出不同');
    case 'unknown':
      return T('超出执行上限，不判定');
  }
}
export const stopText = (run: SpRun) => run.broken ?? run.oom ?? run.limited ?? run.error ?? T('main 返回 {#0}', String(run.exit));

export interface VersionStats {
  /** Places a thread may stop: allocations, plus the polls this version checks. */
  stops: number;
  polls: number;
  /** Safepoints with a map: stops plus call sites. */
  maps: number;
  /** Entries over all maps. */
  entries: number;
}

export function pointsOf(analysis: Pick<SafepointAnalysis, 'points'>, version: SpVersion): SafePoint[] {
  return analysis.points.filter((sp) => sp.kind === 'new' || sp.kind === 'call' || OPTIONS[version].polls);
}
export function mapOf(sp: SafePoint, version: SpVersion): MapEntry[] {
  return OPTIONS[version].live ? sp.live : sp.scope;
}

export function insText(fn: LFunction, ins: Located, program: ObjectProgram): string {
  const s = (slot: number) => fn.slots[slot].name;
  switch (ins.op) {
    case 'const':
      return `${s(ins.dst)} = ${ins.value === null ? 'null' : String(ins.value)}`;
    case 'copy':
      return `${s(ins.dst)} = ${s(ins.src)}`;
    case 'getg':
      return `${s(ins.dst)} = ${program.vars[ins.global].name}`;
    case 'setg':
      return `${program.vars[ins.global].name} = ${s(ins.src)}`;
    case 'addr':
      return `${s(ins.dst)} = ${s(ins.base)} + ${fieldOffset(ins.field)}`;
    case 'load':
      return `${s(ins.dst)} = [${s(ins.addr)}]`;
    case 'store':
      return `[${s(ins.addr)}] = ${s(ins.src)}`;
    case 'new':
      return `${s(ins.dst)} = new ${program.classes[ins.cls].name}(${ins.args.map(s).join(', ')})`;
    case 'call':
      return `${s(ins.dst)} = ${program.functions[ins.fn].name}(${ins.args.map(s).join(', ')})`;
    case 'bin':
      return `${s(ins.dst)} = ${s(ins.left)} ${ins.operator} ${s(ins.right)}`;
    case 'neg':
      return `${s(ins.dst)} = -${s(ins.src)}`;
    case 'print':
      return `print ${s(ins.src)}`;
    case 'jump':
      return `goto ${ins.to}`;
    case 'branch':
      return `if !${s(ins.test)} goto ${ins.to}`;
    case 'poll':
      return 'poll';
    case 'ret':
      return `return ${s(ins.src)}`;
  }
}
/** `p`, or `t3（&p.next，基址 p）` for a field address. */
export function entryText(fn: LFunction, entry: MapEntry): string {
  const info = fn.slots[entry.slot];
  if (info.isVar) return info.name;
  if (entry.base !== undefined) return T('{#0}（{#1}，基址 {#2}）', info.name, info.text, fn.slots[entry.base].name);
  return T('{#0}（{#1}）', info.name, info.text);
}

export type SpFrame =
  | { kind: 'code'; message: string }
  | { kind: 'version'; version: SpVersion; message: string }
  | { kind: 'event'; version: SpVersion; event: number; message: string }
  | { kind: 'compare'; message: string };

export interface SafepointAnalysis {
  program: ObjectProgram;
  config: SpConfig;
  configLine?: number;
  functions: LFunction[];
  points: SafePoint[];
  reference: SpRun;
  runs: Record<SpVersion, SpRun>;
  verdicts: Record<SpVersion, SpVerdict>;
  stats: Record<SpVersion, VersionStats>;
  /** Field addresses some live map lists: they cross a safepoint. */
  crossing: number;
  frames: SpFrame[];
}

function statsOf(points: SafePoint[], version: SpVersion): VersionStats {
  const own = pointsOf({ points }, version);
  const polls = own.filter((sp) => sp.kind === 'entry' || sp.kind === 'loop').length;
  return {
    stops: own.filter((sp) => sp.kind !== 'call').length,
    polls,
    maps: own.length,
    entries: own.reduce((sum, sp) => sum + mapOf(sp, version).length, 0),
  };
}

const waitText = (run: SpRun) =>
  run.unserved !== undefined && run.unserved >= run.maxWait
    ? T('最长一次等到程序结束也没停下（{#0} 条指令）', run.unserved)
    : T('最长等了 {#0} 条指令', run.maxWait);

export function analyzeSafepointProgram(source: string): SafepointAnalysis {
  const { config, line: configLine } = parseSpConfig(source);
  let program: ObjectProgram;
  try {
    program = checkObjects(parseObjects(source), source);
  } catch (error) {
    if (error instanceof CompileError) throw new CompileError({ ...error.diagnostic, stage: 'safepoint' });
    throw error;
  }
  const { functions, points } = lowerProgram(program);
  const reference = execute(program, functions, points, config, 'reference', false);
  const runs = Object.fromEntries(
    SP_VERSIONS.map((version) => [version, execute(program, functions, points, config, version, version === 'live' || version === 'anywhere')]),
  ) as Record<SpVersion, SpRun>;
  const verdicts = Object.fromEntries(SP_VERSIONS.map((version) => [version, verdictOf(reference, runs[version])])) as Record<SpVersion, SpVerdict>;
  const stats = Object.fromEntries(SP_VERSIONS.map((version) => [version, statsOf(points, version)])) as Record<SpVersion, VersionStats>;
  const crossing = new Set(points.flatMap((sp) => sp.live.filter((entry) => entry.base !== undefined).map((entry) => `${sp.fn}:${entry.slot}`))).size;
  const derivedSlots = functions.reduce((sum, fn) => sum + fn.slots.filter((slot) => slot.kind === 'addr').length, 0);
  const instructions = functions.reduce((sum, fn) => sum + fn.code.filter((ins) => ins.op !== 'poll').length, 0);

  const { alloc, poll, live, sparse, anywhere } = runs;
  const requests = config.every > 0;
  const collections = (run: SpRun) =>
    requests
      ? T('运行时收集 {#0} 次：堆满 {#1} 次，别的线程请求 {#2} 次。', run.collections, run.full, run.requested)
      : T('运行时收集 {#0} 次，都是因为堆满了。', run.collections);
  const ending = (run: SpRun) => (run.oom ? T('这一版内存不够：{#0}', run.oom) : run.broken ? T('这一版出错：{#0}', run.broken) : '');
  const frames: SpFrame[] = [
    {
      kind: 'code',
      message: sentences([
        T('先把程序降低成指令。读字段时先算出字段地址：对象地址加上偏移量（对象头 16 字节，之后每个字段 8 字节），再从这个地址读；写字段时先算地址，再算右边的值，最后写进去。这样算出来的地址叫派生指针。共 {#0} 条指令、{#1} 个派生指针。', instructions, derivedSlots),
        crossing > 0
          ? T('其中 {#0} 个在用完之前要经过安全点：右边申请了对象或调用了函数，收集器可能正好在这时搬走对象。', crossing)
          : T('这段程序里的派生指针都是算出来马上就用，中间不经过安全点。'),
      ]),
    },
    {
      kind: 'version', version: 'alloc',
      message: sentences([
        T('只在申请对象处停：申请对象时可能要收集，编译器在每个 new 处记一张栈图，写明这一帧哪些位置放着地址；调用处也记一张，给停在被调函数里时外面这一帧用。栈图按作用域记：作用域里的对象变量全记上，再加正在用的临时值和字段地址。共 {#0} 处可以停、{#1} 个调用点，栈图一共 {#2} 项。', stats.alloc.stops, stats.alloc.maps - stats.alloc.stops, stats.alloc.entries),
        collections(alloc),
        requests && (alloc.requests ? T('别的线程请求收集以后，要等这个线程走到下一个 new 才能开始：{#0}。', waitText(alloc)) : T('程序结束前别的线程没有请求过收集。')),
        ending(alloc),
      ]),
    },
    {
      kind: 'version', version: 'poll',
      message: sentences([
        T('回边和函数入口轮询：编译器在每轮循环跳回开头之前、每次进入函数时插入一次检查，有人请求收集就在这里停下，这些检查点也各记一张栈图。新增 {#0} 处轮询，运行时检查了 {#1} 次。', stats.poll.polls, poll.polls),
        requests && poll.requests
          ? alloc.maxWait > poll.maxWait
            ? T('最长等待从 {#0} 条指令降到 {#1} 条。', alloc.maxWait, poll.maxWait)
            : T('最长等待还是 {#0} 条指令：这段程序的循环里本来就在申请对象。', poll.maxWait)
          : '',
        ending(poll),
      ]),
    },
    {
      kind: 'version', version: 'live',
      message: sentences([
        T('栈图只记活着的引用：用活跃变量分析（实验 08），只记之后还会读到的对象变量。字段地址活着，它的基址也算活着，因为收集器要按基址重算它。栈图从 {#0} 项减到 {#1} 项。', stats.poll.entries, stats.live.entries),
        poll.retained > 0
          ? T('按作用域记的一版，收集时一共多搬了 {#0} 个对象：它们只被之后不再读的变量指着。这一版不记这些变量，对象直接回收。', poll.retained)
          : T('这段程序里按作用域记也没有多留对象：作用域里的对象变量之后都还要读。'),
        poll.oom && !live.oom && T('按作用域记的两版在第 {#0} 行内存不够，这一版没有。', poll.oomLine ?? 0),
        live.collections > 0 && T('下面逐次看这一版的收集。'),
        ending(live),
      ]),
    },
  ];
  live.events.forEach((item, index) => frames.push({ kind: 'event', version: 'live', event: index, message: item.message }));
  frames.push({
    kind: 'version', version: 'sparse',
    message: sentences([
      T('隔几轮才轮询：回边上记一个计数，每 {#0} 轮才真正检查一次，函数入口照旧每次检查。', config.poll),
      sparse.polls < live.polls
        ? T('检查从 {#0} 次降到 {#1} 次。', live.polls, sparse.polls)
        : points.some((sp) => sp.kind === 'loop')
          ? T('这段程序的循环转得不够 {#0} 轮，检查次数不变，还是 {#1} 次。', config.poll, sparse.polls)
          : T('这段程序没有循环，只有函数入口的检查，次数不变：{#0} 次。', sparse.polls),
      requests && sparse.requests
        ? sparse.maxWait > live.maxWait
          ? sparse.unserved !== undefined && sparse.unserved >= sparse.maxWait
            ? T('代价是等得更久：最长等待从 {#0} 条指令变成 {#1} 条，最长的那次是程序先结束了。', live.maxWait, sparse.maxWait)
            : T('代价是等得更久：最长等待从 {#0} 条指令变成 {#1} 条；不过每 {#2} 轮总会检查一次，等待仍有上限。', live.maxWait, sparse.maxWait, config.poll)
          : T('最长等待还是 {#0} 条指令：请求正好赶上检查的那一轮，或者先碰到了 new 和函数入口。', sparse.maxWait)
        : '',
      ending(sparse),
    ]),
  });
  frames.push({
    kind: 'version', version: 'anywhere',
    message: !requests
      ? T('随时停下：收到请求立刻停，不等安全点。这段程序没有别的线程请求收集（every=0），所以只在申请对象时停，和第一版一样。')
      : anywhere.broken
        ? sentences([
            T('随时停下：收到请求立刻停，不等安全点，也就不用轮询。可只有安全点上才有栈图，停在别处时收集器只认得作用域里的变量，不知道临时值和字段地址里也放着地址。'),
            T('这次运行出错：{#0}', anywhere.broken),
          ])
        : T('随时停下：收到请求立刻停，不等安全点，也就不用轮询。可只有安全点上才有栈图，停在别处时收集器只认得作用域里的变量。这段程序碰巧没出错：每次停下时临时值和字段地址里都没有地址。'),
  });
  anywhere.events.forEach((item, index) => {
    if (item.kind === 'broken' || item.frames.some((frame) => frame.roots.some((root) => root.missed)))
      frames.push({ kind: 'event', version: 'anywhere', event: index, message: item.message });
  });
  const safe = SP_LADDER.filter((version) => verdicts[version] === 'same').length;
  frames.push({
    kind: 'compare',
    message: sentences([
      T('对照：{#0} 个正确的版本里，{#1} 个和从不收集的执行输出相同。', SP_LADDER.length, safe),
      requests
        ? T('最长等待依次是 {#0}、{#1}、{#2}、{#3} 条指令；轮询检查依次是 {#4}、{#5}、{#6}、{#7} 次。', alloc.maxWait, poll.maxWait, live.maxWait, sparse.maxWait, alloc.polls, poll.polls, live.polls, sparse.polls)
        : T('这段程序没有别的线程请求收集，轮询只是白白检查：依次 {#0}、{#1}、{#2}、{#3} 次。', alloc.polls, poll.polls, live.polls, sparse.polls),
      T('停得越勤，别的线程等得越短，轮询本身的开销就越大；栈图记得越准，留下的死对象越少。'),
    ]),
  });
  return { program, config, configLine, functions, points, reference, runs, verdicts, stats, crossing, frames };
}

export function analyzeSafepoint(source: string) {
  try {
    return { ok: true as const, analysis: analyzeSafepointProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
