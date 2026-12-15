import { sentences, T } from '../i18n';
import { CompileError, type Value } from './model';
import {
  LimitStop, ProgramStop, RUN_DEPTH, RUN_OBJECTS, arith, checkClasses, isRef, nullCall, nullRead, nullWrite, parseClasses, runReference, subtree,
  type CExpr, type CStmt, type CallSite, type ClassProgram, type ReferenceRun, type RunValue, type VarInfo,
} from './classlang';

// Lab 46: virtual calls and inlining them. Methods are lowered to instructions; a method call becomes
// three of them (read the method table from the object, read the entry, call through it). Versions then
// remove calls: class hierarchy analysis finds calls with a single implementation; a profile of the
// first calls of each site picks the classes worth testing for, and the matching bodies are inlined
// behind the tests, with the original virtual call as the way out. The last version drops that way out
// on purpose. Every version really runs, its method choices are audited against the object's class,
// and its output is compared with a reference run that searches the class chain instead of any table.

export interface DvConfig {
  /** A call site is optimized from its profile once it has run this often; only these calls are counted. */
  hot: number;
  /** Classes (or methods) tested for at one site. */
  kinds: number;
  /** Largest body that is inlined, in instructions; a larger one is called directly. */
  size: number;
}
export const DV_DEFAULTS: DvConfig = { hot: 20, kinds: 2, size: 12 };
export const DV_RANGES: Record<keyof DvConfig, [number, number]> = { hot: [1, 1000], kinds: [1, 4], size: [0, 60] };
const DV_KEYS = Object.keys(DV_DEFAULTS) as (keyof DvConfig)[];
/** How deep bodies may be inlined into each other. */
export const MAX_INLINE_DEPTH = 4;
/** No more inlining once a function has grown to this many instructions. */
export const MAX_CODE = 300;
/** Far above what a program within the reference run's limit needs, so only a wrong version can reach it. */
export const RUN_STEPS = 2_000_000;
/** Enough to show the counts when the reference run itself hit a limit. */
const LIMITED_STEPS = 100_000;
/** Call sites stepped through one by one. */
export const MAX_SITE_FRAMES = 6;

export type DvVersion = 'virtual' | 'cha' | 'mono' | 'poly' | 'method' | 'nofallback';
export const DV_VERSIONS: DvVersion[] = ['virtual', 'cha', 'mono', 'poly', 'method', 'nofallback'];
export const DV_CORRECT: DvVersion[] = ['virtual', 'cha', 'mono', 'poly', 'method'];
interface Options {
  cha: boolean;
  /** Use the profile: test for `classes` one by one, or for the method the table entry names. */
  guess?: 'class' | 'method';
  /** Test for one class only, whatever `kinds` says. */
  single?: boolean;
  fallback: boolean;
}
const OPTIONS: Record<DvVersion, Options> = {
  virtual: { cha: false, fallback: true },
  cha: { cha: true, fallback: true },
  mono: { cha: true, guess: 'class', single: true, fallback: true },
  poly: { cha: true, guess: 'class', fallback: true },
  method: { cha: true, guess: 'method', fallback: true },
  nofallback: { cha: true, guess: 'class', fallback: false },
};
export const usesProfile = (version: DvVersion) => !!OPTIONS[version].guess;

/* ------------------------------------------------------------ the setting */

export function parseDvConfig(source: string): { config: DvConfig; line?: number } {
  const config = { ...DV_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*inline\b(.*)$/);
    if (!match) return;
    const fail = (message: string): never => {
      throw new CompileError({ stage: 'devirt', message, start, end: start + raw.length });
    };
    if (found !== undefined) fail(T('内联的设置只能写一行 // inline …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([a-z]+)=(\d{1,6})$/);
      const key = pair?.[1] as keyof DvConfig | undefined;
      if (!pair || !key || !DV_KEYS.includes(key)) fail(T('内联的设置写成 // inline hot=20 kinds=2 size=12，看不懂「{#0}」。', item));
      if (seen.has(key!)) fail(T('{#0} 写了两次。', key!));
      seen.add(key!);
      const value = Number(pair![2]);
      const [low, high] = DV_RANGES[key!];
      if (value < low || value > high) fail(T('{#0} 需要在 {#1}–{#2} 之间。', key!, low, high));
      config[key!] = value;
    }
  });
  return { config, line: found };
}

/* ----------------------------------------------------------- instructions */

export type Arg = { slot: number } | { value: Value | null };
/** Classes the compiler takes the object to have here; the run checks it. */
interface Assumed {
  obj: Arg;
  classes: number[];
}
export type Ins =
  | { op: 'copy'; dst: number; src: Arg }
  | { op: 'getg'; dst: number; global: number }
  | { op: 'setg'; global: number; src: Arg }
  | { op: 'load'; dst: number; obj: Arg; owner: number; field: number }
  | { op: 'store'; obj: Arg; owner: number; field: number; src: Arg }
  | { op: 'new'; dst: number; cls: number; args: Arg[] }
  | { op: 'bin'; dst: number; operator: string; left: Arg; right: Arg }
  | { op: 'neg'; dst: number; src: Arg }
  | { op: 'print'; src: Arg }
  | { op: 'label'; label: number }
  | { op: 'jump'; to: number }
  | { op: 'branch'; test: Arg; to: number }
  | { op: 'ret'; src: Arg }
  /** A direct call: to a function, or to a method whose body is known (then `site` is set). */
  | { op: 'call'; dst: number; unit: number; args: Arg[]; site?: number; assumed?: Assumed }
  /** A method call before any version decides how to do it. */
  | { op: 'vcall'; dst: number; obj: Arg; args: Arg[]; site: number }
  /** Stops the program if the receiver is null. */
  | { op: 'check'; obj: Arg; site: number }
  /** The object's method table; stops the program if the receiver is null. */
  | { op: 'table'; dst: number; obj: Arg; site: number }
  | { op: 'entry'; dst: number; table: number; index: number }
  | { op: 'icall'; dst: number; entry: number; args: Arg[]; site: number; fallback: boolean }
  | { op: 'guard'; table: number; cls: number; to: number }
  | { op: 'guardm'; entry: number; unit: number; to: number }
  /** Marks where an inlined body starts; not an instruction. */
  | { op: 'inline'; unit: number; site: number; assumed: Assumed };
/** `from` is the unit the instruction was written in, `depth` how many inlined bodies it sits in. */
export type Located = Ins & { line: number; from: number; depth: number };
export interface DvCode {
  unit: number;
  name: string;
  slots: string[];
  code: Located[];
  size: number;
}
export const counts = (ins: Ins) => ins.op !== 'label' && ins.op !== 'inline';
const sizeOf = (code: Ins[]) => code.filter(counts).length;

interface Lowered {
  code: (Ins & { line: number })[];
  /** Variable name, or undefined for a temp. */
  slots: (string | undefined)[];
  /** Parameters the body assigns to. */
  assigned: boolean[];
  labels: number;
  size: number;
}

function lowerUnit(program: ClassProgram, id: number): Lowered {
  const unit = program.units[id];
  const code: (Ins & { line: number })[] = [];
  const slots: (string | undefined)[] = [...unit.params, ...unit.locals].map((variable) => variable.name);
  const assigned = unit.params.map(() => false);
  let labels = 0;
  let line = 0;
  const emit = (ins: Ins) => code.push({ ...ins, line });
  const temp = () => slots.push(undefined) - 1;
  const slotOf = (variable: VarInfo) => (variable.kind === 'param' ? variable.index : unit.params.length + variable.index);
  const self: Arg = { slot: 0 };
  /** Evaluates into `into` when given. A method call only does so for a new variable: its inlined body may still read the old value of an assigned one. */
  function expr(node: CExpr, into?: number, fresh = false): Arg {
    const own = program.lineOf(node.start);
    const result = (ins: (dst: number) => Ins, dst = into ?? temp()): Arg => {
      code.push({ ...ins(dst), line: own });
      return { slot: dst };
    };
    const call = (obj: Arg, list: CExpr[]) => {
      const args = list.map((arg) => expr(arg));
      return result((dst) => ({ op: 'vcall', dst, obj, args, site: program.invokes.get(node.id)! }), fresh ? into : temp());
    };
    switch (node.kind) {
      case 'literal':
        return { value: node.value };
      case 'null':
        return { value: null };
      case 'this':
        return self;
      case 'name': {
        const found = program.names.get(node.id)!;
        if (found.kind === 'field') return result((dst) => ({ op: 'load', dst, obj: self, owner: program.owners.get(node.id)!, field: found.index }));
        const { variable } = found;
        return variable.kind === 'global' ? result((dst) => ({ op: 'getg', dst, global: variable.index })) : { slot: slotOf(variable) };
      }
      case 'field': {
        const obj = expr(node.object);
        return result((dst) => ({ op: 'load', dst, obj, owner: program.owners.get(node.id)!, field: program.fields.get(node.id)! }));
      }
      case 'new': {
        const args = node.args.map((arg) => expr(arg));
        return result((dst) => ({ op: 'new', dst, cls: program.made.get(node.id)!, args }));
      }
      case 'call': {
        if (program.invokes.has(node.id)) return call(self, node.args);
        const args = node.args.map((arg) => expr(arg));
        return result((dst) => ({ op: 'call', dst, unit: program.calls.get(node.id)!, args }));
      }
      case 'invoke':
        return call(expr(node.object), node.args);
      case 'binary': {
        const left = expr(node.left);
        const right = expr(node.right);
        return result((dst) => ({ op: 'bin', dst, operator: node.operator, left, right }));
      }
      case 'neg': {
        const src = expr(node.operand);
        return result((dst) => ({ op: 'neg', dst, src }));
      }
    }
  }
  const isSlot = (arg: Arg, slot: number) => 'slot' in arg && arg.slot === slot;
  function stmt(node: CStmt): void {
    line = program.lineOf(node.start);
    switch (node.kind) {
      case 'declare':
      case 'assign': {
        const found = program.names.get(node.id)!;
        if (found.kind === 'field') {
          const src = expr(node.value);
          emit({ op: 'store', obj: self, owner: program.owners.get(node.id)!, field: found.index, src });
        } else if (found.variable.kind === 'global') emit({ op: 'setg', global: found.variable.index, src: expr(node.value) });
        else {
          const dst = slotOf(found.variable);
          if (found.variable.kind === 'param') assigned[found.variable.index] = true;
          const src = expr(node.value, dst, node.kind === 'declare');
          if (!isSlot(src, dst)) emit({ op: 'copy', dst, src });
        }
        return;
      }
      case 'store': {
        const obj = expr(node.object);
        const src = expr(node.value);
        emit({ op: 'store', obj, owner: program.owners.get(node.id)!, field: program.fields.get(node.id)!, src });
        return;
      }
      case 'print':
        emit({ op: 'print', src: expr(node.value) });
        return;
      case 'return':
        emit({ op: 'ret', src: expr(node.value) });
        return;
      case 'discard':
        expr(node.value);
        return;
      case 'block':
        node.body.forEach(stmt);
        return;
      case 'if': {
        const otherwise = labels++;
        emit({ op: 'branch', test: expr(node.condition), to: otherwise });
        stmt(node.then);
        if (!node.otherwise) {
          emit({ op: 'label', label: otherwise });
          return;
        }
        const end = labels++;
        const leaves = code.at(-1)?.op === 'ret';
        if (!leaves) emit({ op: 'jump', to: end });
        emit({ op: 'label', label: otherwise });
        stmt(node.otherwise);
        if (!leaves) emit({ op: 'label', label: end });
        return;
      }
      case 'while': {
        const head = labels++;
        const end = labels++;
        const own = line;
        emit({ op: 'label', label: head });
        emit({ op: 'branch', test: expr(node.condition), to: end });
        stmt(node.body);
        line = own;
        emit({ op: 'jump', to: head });
        emit({ op: 'label', label: end });
        return;
      }
    }
  }
  unit.def.body.forEach(stmt);
  return { code, slots, assigned, labels, size: sizeOf(code) };
}

/* -------------------------------------------------------------- versions */

export interface Target {
  unit: number;
  /** The class tested for; none when the test is on the method, or there is no test. */
  cls?: number;
  inlined: boolean;
  why?: 'size' | 'recursive' | 'budget';
}
/** What a version does with a call site, where it is written (copies inside inlined bodies may differ). */
export interface Decision {
  kind: 'virtual' | 'known' | 'guarded';
  /** Why a call stays virtual. */
  reason?: 'version' | 'many' | 'cold';
  targets: Target[];
}
export interface Compiled {
  units: DvCode[];
  decisions: Decision[];
  size: number;
}

/** Drops labels nothing jumps to and numbers the rest in the order they appear. */
function relabel(code: Located[]): Located[] {
  const used = new Set(code.flatMap((ins) => ('to' in ins ? [ins.to] : [])));
  const kept = code.filter((ins) => ins.op !== 'label' || used.has(ins.label));
  const order = new Map(kept.flatMap((ins) => (ins.op === 'label' ? [ins.label] : [])).map((label, index) => [label, index + 1]));
  return kept.map((ins) => (ins.op === 'label' ? { ...ins, label: order.get(ins.label)! } : 'to' in ins ? { ...ins, to: order.get(ins.to)! } : ins));
}

/** Implementations a call site can reach when the receiver has one of `classes`, in class order. */
export function implementations(program: ClassProgram, site: CallSite, classes = subtree(program, site.cls)): number[] {
  const declared = program.units[site.declared];
  if (declared.slot === undefined) return [declared.id];
  return [...new Set(classes.map((cls) => program.classes[cls].table[declared.slot!]))];
}

function compile(program: ClassProgram, lowered: Lowered[], config: DvConfig, sampled: Map<number, number>[], version: DvVersion): Compiled {
  const options = OPTIONS[version];
  const decisions: Decision[] = program.sites.map(() => ({ kind: 'virtual', reason: 'version', targets: [] }));

  function compileUnit(id: number): DvCode {
    const out: Located[] = [];
    const slots: string[] = [];
    let temps = 0;
    let labels = 0;
    let bodies = 0;
    let size = 0;
    const slot = (name?: string) => slots.push(name ?? `t${++temps}`) - 1;

    interface Body {
      unit: number;
      /** Classes `this` may have in this copy of the body. */
      classes: number[];
      /** Slots of the original body → slots or constants here. */
      map: Map<number, Arg>;
      labels: Map<number, number>;
      stack: number[];
      copy: number;
      /** Where an inlined body leaves its result; none for the function itself. */
      result?: { dst: number; end: number; used: boolean };
    }

    function emitBody(body: Body) {
      const source = lowered[body.unit];
      const depth = body.stack.length - 1;
      const put = (ins: Ins, line: number) => {
        out.push({ ...ins, line, from: body.unit, depth });
        if (counts(ins)) size++;
      };
      const arg = (from: Arg): Arg => {
        if ('value' in from) return from;
        const known = body.map.get(from.slot);
        if (known) return known;
        const name = source.slots[from.slot];
        const made: Arg = { slot: slot(name === undefined ? undefined : body.copy ? `${name}@${body.copy}` : name) };
        body.map.set(from.slot, made);
        return made;
      };
      const dst = (from: number) => (arg({ slot: from }) as { slot: number }).slot;
      const label = (from: number) => {
        if (!body.labels.has(from)) body.labels.set(from, labels++);
        return body.labels.get(from)!;
      };

      source.code.forEach((ins, index) => {
        switch (ins.op) {
          case 'copy':
          case 'neg': {
            const src = arg(ins.src);
            return put({ ...ins, dst: dst(ins.dst), src }, ins.line);
          }
          case 'getg':
            return put({ ...ins, dst: dst(ins.dst) }, ins.line);
          case 'setg':
          case 'print':
            return put({ ...ins, src: arg(ins.src) }, ins.line);
          case 'load':
            return put({ ...ins, obj: arg(ins.obj), dst: dst(ins.dst) }, ins.line);
          case 'store':
            return put({ ...ins, obj: arg(ins.obj), src: arg(ins.src) }, ins.line);
          case 'new':
          case 'call':
            return put({ ...ins, args: ins.args.map(arg), dst: dst(ins.dst) }, ins.line);
          case 'bin':
            return put({ ...ins, left: arg(ins.left), right: arg(ins.right), dst: dst(ins.dst) }, ins.line);
          case 'label':
            return put({ op: 'label', label: label(ins.label) }, ins.line);
          case 'jump':
            return put({ op: 'jump', to: label(ins.to) }, ins.line);
          case 'branch':
            return put({ op: 'branch', test: arg(ins.test), to: label(ins.to) }, ins.line);
          case 'ret': {
            const src = arg(ins.src);
            const { result } = body;
            if (!result) return put({ op: 'ret', src }, ins.line);
            if (!('slot' in src && src.slot === result.dst)) put({ op: 'copy', dst: result.dst, src }, ins.line);
            if (index < source.code.length - 1) {
              result.used = true;
              put({ op: 'jump', to: result.end }, ins.line);
            }
            return;
          }
          case 'vcall':
            return emitCall(body, ins, put, arg(ins.obj), ins.args.map(arg), () => dst(ins.dst));
          default:
            throw new Error(`unexpected ${ins.op} before versions are made`);
        }
      });
    }

    function emitCall(body: Body, ins: { obj: Arg; site: number; line: number }, put: (ins: Ins, line: number) => void, obj: Arg, args: Arg[], result: () => number) {
      const { line } = ins;
      const site = program.sites[ins.site];
      const declared = program.units[site.declared];
      const isThis = 'slot' in ins.obj && ins.obj.slot === 0 && program.units[body.unit].cls !== undefined;
      const classes = isThis ? body.classes : subtree(program, site.cls);
      const decide = (decision: Decision) => {
        if (body.stack.length === 1) decisions[site.id] = decision;
      };
      /** The body of a known method: a copy of its code, or a direct call. */
      const known = (unit: number, possible: number[]): Pick<Target, 'inlined' | 'why'> => {
        const callee = lowered[unit];
        const why = callee.size > config.size ? 'size' : body.stack.includes(unit) ? 'recursive' : body.stack.length > MAX_INLINE_DEPTH || size + callee.size > MAX_CODE ? 'budget' : undefined;
        const assumed: Assumed = { obj, classes: possible };
        if (why) {
          put({ op: 'call', dst: result(), unit, args: [obj, ...args], site: site.id, assumed }, line);
          return { inlined: false, why };
        }
        put({ op: 'inline', unit, site: site.id, assumed }, line);
        const inner: Body = { unit, classes: possible, map: new Map(), labels: new Map(), stack: [...body.stack, unit], copy: ++bodies, result: { dst: result(), end: labels++, used: false } };
        [obj, ...args].forEach((value, index) => {
          if (!callee.assigned[index]) inner.map.set(index, value);
          else {
            const copy = slot(`${callee.slots[index]}@${inner.copy}`);
            inner.map.set(index, { slot: copy });
            out.push({ op: 'copy', dst: copy, src: value, line, from: unit, depth: body.stack.length });
            size++;
          }
        });
        // A temp that is only returned goes straight into the result.
        for (const each of callee.code) if (each.op === 'ret' && 'slot' in each.src && callee.slots[each.src.slot] === undefined) inner.map.set(each.src.slot, { slot: result() });
        emitBody(inner);
        if (inner.result!.used) put({ op: 'label', label: inner.result!.end }, line);
        return { inlined: true };
      };

      if (declared.slot === undefined || options.cha) {
        const units = implementations(program, site, classes);
        if (units.length === 1) {
          if (!isThis) put({ op: 'check', obj, site: site.id }, line);
          if (version === 'virtual') {
            put({ op: 'call', dst: result(), unit: units[0], args: [obj, ...args], site: site.id, assumed: { obj, classes } }, line);
            decide({ kind: 'known', targets: [{ unit: units[0], inlined: false }] });
          } else decide({ kind: 'known', targets: [{ unit: units[0], ...known(units[0], classes) }] });
          return;
        }
      }
      const index = declared.slot!;
      const unitOf = (cls: number) => program.classes[cls].table[index];
      const seen = [...sampled[site.id]].filter(([cls]) => classes.includes(cls)).sort((a, b) => b[1] - a[1]);
      const total = [...sampled[site.id].values()].reduce((sum, count) => sum + count, 0);
      const virtual = (entry: number, fallback: boolean) => put({ op: 'icall', dst: result(), entry, args: [obj, ...args], site: site.id, fallback }, line);
      const readTable = () => {
        const table = slot();
        put({ op: 'table', dst: table, obj, site: site.id }, line);
        return table;
      };
      const readEntry = (table: number) => {
        const entry = slot();
        put({ op: 'entry', dst: entry, table, index }, line);
        return entry;
      };
      if (!options.guess || total < config.hot || !seen.length) {
        virtual(readEntry(readTable()), false);
        decide({ kind: 'virtual', reason: !options.cha ? 'version' : !options.guess ? 'many' : 'cold', targets: [] });
        return;
      }
      let guesses: { unit: number; cls?: number; classes: number[] }[];
      if (options.guess === 'method') {
        const byUnit = new Map<number, number>();
        for (const [cls, count] of seen) byUnit.set(unitOf(cls), (byUnit.get(unitOf(cls)) ?? 0) + count);
        guesses = [...byUnit].sort((a, b) => b[1] - a[1]).map(([unit]) => ({ unit, classes: classes.filter((cls) => unitOf(cls) === unit) }));
      } else guesses = seen.map(([cls]) => ({ unit: unitOf(cls), cls, classes: [cls] }));
      guesses = guesses.slice(0, options.single ? 1 : config.kinds);

      const end = labels++;
      const targets: Target[] = [];
      const tested = options.fallback ? guesses.length : guesses.length - 1;
      // With nothing to test, the table is not read; null must still stop the program here.
      const table = tested ? readTable() : -1;
      if (!tested) put({ op: 'check', obj, site: site.id }, line);
      const entry = options.guess === 'method' ? readEntry(table) : undefined;
      guesses.forEach((guess, position) => {
        const next = labels++;
        if (position < tested)
          put(entry === undefined ? { op: 'guard', table, cls: guess.cls!, to: next } : { op: 'guardm', entry, unit: guess.unit, to: next }, line);
        targets.push({ unit: guess.unit, cls: guess.cls, ...known(guess.unit, guess.classes) });
        if (position < tested) {
          put({ op: 'jump', to: end }, line);
          put({ op: 'label', label: next }, line);
        }
      });
      if (options.fallback) virtual(entry ?? readEntry(table), true);
      put({ op: 'label', label: end }, line);
      decide({ kind: 'guarded', targets });
    }

    const unit = program.units[id];
    const source = lowered[id];
    const map = new Map<number, Arg>();
    unit.params.forEach((param, index) => map.set(index, { slot: slot(param.name) }));
    // In the method's own code `this` can only be an object whose table leads here.
    const classes = unit.cls === undefined ? [] : subtree(program, unit.cls).filter((cls) => unit.slot === undefined || program.classes[cls].table[unit.slot] === id);
    emitBody({ unit: id, classes, map, labels: new Map(Array.from({ length: source.labels }, (_, index) => [index, labels++])), stack: [id], copy: 0 });
    return { unit: id, name: unit.name, slots, code: relabel(out), size };
  }

  const units = program.units.map((unit) => compileUnit(unit.id));
  return { units, decisions, size: units.reduce((sum, unit) => sum + unit.size, 0) };
}

/* ---------------------------------------------------------------- running */

export interface SiteRun {
  /** Through the method table, counting fallbacks. */
  indirect: number;
  /** Through the method table after every test failed. */
  fallback: number;
  direct: number;
  inlined: number;
}
export interface DvRun {
  output: Value[];
  error?: { message: string; line: number };
  /** The wrong version did something no correct program can do. */
  broken?: { message: string; line: number };
  limit?: string;
  result?: number;
  steps: number;
  /** Calls through a method table entry. */
  indirect: number;
  /** Direct calls, functions included. */
  direct: number;
  /** Reads of the object's table pointer and of table entries. */
  loads: number;
  tests: number;
  inlined: number;
  fallbacks: number;
  sites: SiteRun[];
  /** Times a method body ran on an object whose class has another one, and the first of them. */
  wrong: number;
  firstWrong?: { line: number; cls: number; unit: number };
}
class Broken extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}
type Cell = RunValue | { table: number } | { entry: number };

function execute(program: ClassProgram, compiled: Compiled, maxSteps: number): DvRun {
  const { classes, units } = program;
  const objects: { cls: number; fields: RunValue[] }[] = [];
  const globals: RunValue[] = [...program.initial];
  const run: DvRun = {
    output: [], steps: 0, indirect: 0, direct: 0, loads: 0, tests: 0, inlined: 0, fallbacks: 0, wrong: 0,
    sites: program.sites.map(() => ({ indirect: 0, fallback: 0, direct: 0, inlined: 0 })),
  };
  const labels = compiled.units.map((unit) => new Map(unit.code.flatMap((ins, pc) => (ins.op === 'label' ? [[ins.label, pc] as const] : []))));
  let depth = 0;

  function call(id: number, args: RunValue[]): RunValue {
    if (depth === RUN_DEPTH) throw new LimitStop(T('调用超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
    depth++;
    const unit = compiled.units[id];
    const cells: Cell[] = [...args];
    const value = (arg: Arg) => ('value' in arg ? arg.value : (cells[arg.slot] as RunValue));
    const audit = (assumed: Assumed, callee: number, line: number) => {
      const object = value(assumed.obj);
      if (!isRef(object) || assumed.classes.includes(objects[object.ref].cls)) return;
      run.wrong++;
      run.firstWrong ??= { line, cls: objects[object.ref].cls, unit: callee };
    };
    /** A field by its position in the layout of `owner`; only a wrong body can find something else there. */
    const field = (object: { cls: number }, owner: number, index: number, line: number) => {
      const wanted = classes[owner].fields[index];
      if (classes[object.cls].fields[index]?.type !== wanted.type)
        throw new Broken(T('把 {#0} 对象当成 {#1} 访问字段 {#2}，那个位置上没有这样的字段。', classes[object.cls].name, classes[owner].name, wanted.name), line);
    };
    for (let pc = 0; ; pc++) {
      const ins = unit.code[pc];
      if (counts(ins) && ++run.steps > maxSteps) throw new LimitStop(T('执行的指令超过 {#0} 条，停下来不再判定。', maxSteps));
      switch (ins.op) {
        case 'copy':
          cells[ins.dst] = value(ins.src);
          break;
        case 'getg':
          cells[ins.dst] = globals[ins.global];
          break;
        case 'setg':
          globals[ins.global] = value(ins.src);
          break;
        case 'load': {
          const object = value(ins.obj);
          if (!isRef(object)) throw new ProgramStop(nullRead(classes[ins.owner].fields[ins.field].name), ins.line);
          field(objects[object.ref], ins.owner, ins.field, ins.line);
          cells[ins.dst] = objects[object.ref].fields[ins.field];
          break;
        }
        case 'store': {
          const object = value(ins.obj);
          if (!isRef(object)) throw new ProgramStop(nullWrite(classes[ins.owner].fields[ins.field].name), ins.line);
          field(objects[object.ref], ins.owner, ins.field, ins.line);
          objects[object.ref].fields[ins.field] = value(ins.src);
          break;
        }
        case 'new':
          if (objects.length === RUN_OBJECTS) throw new LimitStop(T('创建的对象超过 {#0} 个，停下来不再判定。', RUN_OBJECTS));
          objects.push({ cls: ins.cls, fields: ins.args.map(value) });
          cells[ins.dst] = { ref: objects.length - 1 };
          break;
        case 'bin':
          cells[ins.dst] = arith(ins.operator, value(ins.left) as Value, value(ins.right) as Value, ins.line);
          break;
        case 'neg':
          cells[ins.dst] = arith('-', 0, value(ins.src) as Value, ins.line);
          break;
        case 'print':
          run.output.push(value(ins.src) as Value);
          break;
        case 'label':
          break;
        case 'jump':
          pc = labels[id].get(ins.to)!;
          break;
        case 'branch':
          if (!value(ins.test)) pc = labels[id].get(ins.to)!;
          break;
        case 'ret':
          depth--;
          return value(ins.src);
        case 'call':
          run.direct++;
          if (ins.site !== undefined) run.sites[ins.site].direct++;
          if (ins.assumed) audit(ins.assumed, ins.unit, ins.line);
          cells[ins.dst] = call(ins.unit, ins.args.map(value));
          break;
        case 'check':
          if (!isRef(value(ins.obj))) throw new ProgramStop(nullCall(program.sites[ins.site].method), ins.line);
          break;
        case 'table': {
          const object = value(ins.obj);
          if (!isRef(object)) throw new ProgramStop(nullCall(program.sites[ins.site].method), ins.line);
          run.loads++;
          cells[ins.dst] = { table: objects[object.ref].cls };
          break;
        }
        case 'entry': {
          const entry = classes[(cells[ins.table] as { table: number }).table].table[ins.index];
          if (entry === undefined) throw new Broken(T('方法表里没有第 {#0} 项。', ins.index), ins.line);
          run.loads++;
          cells[ins.dst] = { entry };
          break;
        }
        case 'icall':
          run.indirect++;
          run.sites[ins.site].indirect++;
          if (ins.fallback) {
            run.fallbacks++;
            run.sites[ins.site].fallback++;
          }
          cells[ins.dst] = call((cells[ins.entry] as { entry: number }).entry, ins.args.map(value));
          break;
        case 'guard':
          run.tests++;
          if ((cells[ins.table] as { table: number }).table !== ins.cls) pc = labels[id].get(ins.to)!;
          break;
        case 'guardm':
          run.tests++;
          if ((cells[ins.entry] as { entry: number }).entry !== ins.unit) pc = labels[id].get(ins.to)!;
          break;
        case 'inline':
          run.inlined++;
          run.sites[ins.site].inlined++;
          audit(ins.assumed, ins.unit, ins.line);
          break;
        case 'vcall':
          throw new Error(`${units[id].name} was not compiled`);
      }
    }
  }
  try {
    run.result = call(program.main, []) as number;
  } catch (error) {
    if (error instanceof ProgramStop) run.error = { message: error.message, line: error.line };
    else if (error instanceof Broken) run.broken = { message: error.message, line: error.line };
    else if (error instanceof LimitStop) run.limit = error.message;
    else throw error;
  }
  return run;
}

/** `same`; `lucky` when the output matches although a wrong body ran; `limit` when this page gave up on the program. */
export type DvVerdict = 'same' | 'lucky' | 'different' | 'broken' | 'limit';
function verdictOf(reference: ReferenceRun, run: DvRun): DvVerdict {
  if (reference.limit) return 'limit';
  if (run.broken || run.limit) return 'broken';
  const same =
    run.output.length === reference.output.length &&
    run.output.every((value, index) => value === reference.output[index]) &&
    run.result === reference.result &&
    run.error?.message === reference.error?.message &&
    run.error?.line === reference.error?.line;
  return same ? (run.wrong ? 'lucky' : 'same') : 'different';
}

/* ---------------------------------------------------------------- wording */

export function versionName(version: DvVersion): string {
  switch (version) {
    case 'virtual':
      return T('全部虚分派');
    case 'cha':
      return T('类层次分析');
    case 'mono':
      return T('只猜一个类');
    case 'poly':
      return T('多态内联');
    case 'method':
      return T('测试方法而不是类');
    case 'nofallback':
      return T('去掉退路（故意写错）');
  }
}
export function verdictText(verdict: DvVerdict): string {
  switch (verdict) {
    case 'same':
      return T('和参考执行一致');
    case 'lucky':
      return T('输出碰巧一致，但执行过错的方法');
    case 'different':
      return T('和参考执行不同');
    case 'broken':
      return T('出错：读到了不存在的字段，或者停不下来');
    case 'limit':
      return T('超过本页的上限，不判定');
  }
}
export function stopText(run: Pick<DvRun, 'error' | 'broken' | 'limit' | 'result'>): string {
  if (run.broken) return T('第 {#0} 行：{#1}', run.broken.line, run.broken.message);
  if (run.error) return T('第 {#0} 行报错：{#1}', run.error.line, run.error.message);
  if (run.limit) return run.limit;
  return T('正常结束，返回 {#0}', run.result ?? 0);
}
const valueText = (value: Value | null) => String(value);
export function insText(program: ClassProgram, code: DvCode, ins: Ins): string {
  const { classes, units, globals } = program;
  const s = (slot: number) => code.slots[slot];
  const a = (arg: Arg) => ('value' in arg ? valueText(arg.value) : s(arg.slot));
  const list = (args: Arg[]) => args.map(a).join(', ');
  switch (ins.op) {
    case 'copy':
      return `${s(ins.dst)} = ${a(ins.src)}`;
    case 'getg':
      return `${s(ins.dst)} = ${globals[ins.global].name}`;
    case 'setg':
      return `${globals[ins.global].name} = ${a(ins.src)}`;
    case 'load':
      return `${s(ins.dst)} = ${a(ins.obj)}.${classes[ins.owner].fields[ins.field].name}`;
    case 'store':
      return `${a(ins.obj)}.${classes[ins.owner].fields[ins.field].name} = ${a(ins.src)}`;
    case 'new':
      return `${s(ins.dst)} = new ${classes[ins.cls].name}(${list(ins.args)})`;
    case 'bin':
      return `${s(ins.dst)} = ${a(ins.left)} ${ins.operator} ${a(ins.right)}`;
    case 'neg':
      return `${s(ins.dst)} = -${a(ins.src)}`;
    case 'print':
      return `print ${a(ins.src)}`;
    case 'label':
      return `L${ins.label}:`;
    case 'jump':
      return `goto L${ins.to}`;
    case 'branch':
      return `if !${a(ins.test)} goto L${ins.to}`;
    case 'ret':
      return `return ${a(ins.src)}`;
    case 'call':
      return `${s(ins.dst)} = call ${units[ins.unit].name}(${list(ins.args)})`;
    case 'vcall':
      return `${s(ins.dst)} = ${a(ins.obj)}.${program.sites[ins.site].method}(${list(ins.args)})`;
    case 'check':
      return `check ${a(ins.obj)}`;
    case 'table':
      return `${s(ins.dst)} = table(${a(ins.obj)})`;
    case 'entry':
      return `${s(ins.dst)} = ${s(ins.table)}[${ins.index}]`;
    case 'icall':
      return `${s(ins.dst)} = call *${s(ins.entry)}(${list(ins.args)})`;
    case 'guard':
      return `if ${s(ins.table)} != ${classes[ins.cls].name} goto L${ins.to}`;
    case 'guardm':
      return `if ${s(ins.entry)} != ${units[ins.unit].name} goto L${ins.to}`;
    case 'inline':
      return T('内联 {#0}', units[ins.unit].name);
  }
}
const join = (items: string[]) => items.join(T('、'));
export function profileText(program: ClassProgram, counted: Map<number, number>): string {
  if (!counted.size) return T('没有调用');
  return join([...counted].sort((a, b) => b[1] - a[1]).map(([cls, count]) => T('{#0} {#1} 次', program.classes[cls].name, count)));
}
export const totalOf = (counted: Map<number, number>) => [...counted.values()].reduce((sum, count) => sum + count, 0);

function targetText(program: ClassProgram, target: Target): string {
  const name = program.units[target.unit].name;
  if (target.inlined) return T('内联 {#0}', name);
  switch (target.why) {
    case 'size':
      return T('直接调用 {#0}（太大，不内联）', name);
    case 'recursive':
      return T('直接调用 {#0}（递归，不再内联）', name);
    case 'budget':
      return T('直接调用 {#0}（代码已经够大，不再内联）', name);
    default:
      return T('直接调用 {#0}', name);
  }
}
export function decisionText(program: ClassProgram, version: DvVersion, decision: Decision): string {
  if (decision.kind === 'known') return targetText(program, decision.targets[0]);
  if (decision.kind === 'virtual') {
    if (decision.reason === 'many') return T('虚分派：不止一种实现');
    if (decision.reason === 'cold') return T('虚分派：不够热');
    return T('虚分派：不做分析');
  }
  const tests = decision.targets.map((target, index) => {
    const body = targetText(program, target);
    if (!OPTIONS[version].fallback && index === decision.targets.length - 1) return decision.targets.length === 1 ? T('不测试就{#0}', body) : T('否则{#0}', body);
    return target.cls === undefined ? T('是 {#0} 就{#1}', program.units[target.unit].name, body) : T('是 {#0} 就{#1}', program.classes[target.cls].name, body);
  });
  if (OPTIONS[version].fallback) tests.push(T('否则虚分派'));
  return tests.join(T('；'));
}

/* --------------------------------------------------------------- analysis */

export type DvFrame =
  | { kind: 'tables'; message: string }
  | { kind: 'version'; version: DvVersion; message: string }
  | { kind: 'profile'; message: string }
  | { kind: 'site'; site: number; message: string }
  | { kind: 'compare'; message: string };

export interface DevirtAnalysis {
  program: ClassProgram;
  config: DvConfig;
  configLine?: number;
  reference: ReferenceRun;
  compiled: Record<DvVersion, Compiled>;
  runs: Record<DvVersion, DvRun>;
  verdicts: Record<DvVersion, DvVerdict>;
  frames: DvFrame[];
}

export function analyzeDevirtProgram(source: string): DevirtAnalysis {
  const { config, line: configLine } = parseDvConfig(source);
  let program: ClassProgram;
  try {
    program = checkClasses(parseClasses(source), source);
  } catch (error) {
    if (error instanceof CompileError) throw new CompileError({ ...error.diagnostic, stage: 'devirt' });
    throw error;
  }
  const reference = runReference(program, config.hot);
  const lowered = program.units.map((unit) => lowerUnit(program, unit.id));
  const each = <R>(make: (version: DvVersion) => R) => Object.fromEntries(DV_VERSIONS.map((version) => [version, make(version)])) as Record<DvVersion, R>;
  const compiled = each((version) => compile(program, lowered, config, reference.sampled, version));
  const runs = each((version) => execute(program, compiled[version], reference.limit ? LIMITED_STEPS : RUN_STEPS));
  const verdicts = each((version) => verdictOf(reference, runs[version]));
  const analysis = { program, config, configLine, reference, compiled, runs, verdicts };
  return { ...analysis, frames: framesOf(analysis) };
}

function framesOf({ program, config, reference, compiled, runs, verdicts }: Omit<DevirtAnalysis, 'frames'>): DvFrame[] {
  const { classes, units, sites } = program;
  const entries = classes.flatMap((cls) => cls.table.map((unit) => units[unit].cls === cls.id));
  const inherited = entries.filter((own) => !own).length;
  const virtualSites = sites.filter((site) => units[site.declared].slot !== undefined);
  const privateSites = sites.length - virtualSites.length;
  const unique = virtualSites.filter((site) => compiled.cha.decisions[site.id].kind === 'known');
  const many = virtualSites.filter((site) => compiled.cha.decisions[site.id].kind === 'virtual');
  const hot = many.filter((site) => totalOf(reference.sampled[site.id]) >= config.hot);
  const { virtual, cha, mono, poly, method, nofallback } = runs;
  const frames: DvFrame[] = [
    {
      kind: 'tables',
      message: sentences([
        T('先给每个类排一张方法表：一个方法占一项，子类的表从父类抄下来，覆盖的方法换成自己的，新写的方法加在后面。这样同一个方法在整棵类层次里的序号都相同。'),
        T('{#0} 个类的方法表一共 {#1} 项，其中 {#2} 项是直接继承来的。', classes.length, entries.length, inherited),
        units.some((unit) => unit.private) && T('private 方法不会被覆盖，不占方法表。'),
      ]),
    },
    {
      kind: 'version', version: 'virtual',
      message: sentences([
        T('全部虚分派：编译器只知道对象声明的类，不知道它实际是哪个子类，所以每次方法调用都要先读对象的方法表，再按序号取出入口，最后间接调用。'),
        T('运行时间接调用 {#0} 次，为此读了 {#1} 次方法表。', virtual.indirect, virtual.loads),
        privateSites > 0 && T('private 方法在编译时就定下来了，直接调用（{#0} 处）。', privateSites),
      ]),
    },
    {
      kind: 'version', version: 'cha',
      message: sentences([
        T('类层次分析（CHA）：看声明的类和它的所有子类，如果这个方法只有一种实现，就不用查表。不超过 {#0} 条指令的方法内联进来，更大的改成直接调用。', config.size),
        unique.length
          ? T('{#0} 处虚调用里有 {#1} 处只有一种实现：{#2}。', virtualSites.length, unique.length, join(unique.map((site) => T('第 {#0} 行 {#1}', site.line, site.text))))
          : T('这段程序里一处也没有减掉：{#0} 处虚调用，每处都不止一种实现。', virtualSites.length),
        unique.length > 0 && T('间接调用从 {#0} 次变成 {#1} 次，执行的指令从 {#2} 条变成 {#3} 条。', virtual.indirect, cha.indirect, virtual.steps, cha.steps),
      ]),
    },
    {
      kind: 'profile',
      message: many.length
        ? sentences([
            T('剩下 {#0} 处虚调用，光看类层次定不下来。运行时数一数：每个调用点的前 {#1} 次调用，对象各是什么类。', many.length, config.hot),
            T('调用满 {#0} 次的算热，有 {#1} 处；不够热的照旧虚分派。', config.hot, hot.length),
          ])
        : T('没有剩下的虚调用：类层次分析已经把每一处都定下来了，后面几版和它一样。'),
    },
  ];
  for (const site of many.filter((item) => reference.met[item.id].size).slice(0, MAX_SITE_FRAMES)) {
    const sampled = reference.sampled[site.id];
    const met = reference.met[site.id];
    const later = totalOf(met) - totalOf(sampled);
    const missing = [...met.keys()].filter((cls) => !sampled.has(cls));
    const shared = [...sampled.keys()].length - new Set([...sampled.keys()].map((cls) => classes[cls].table[units[site.declared].slot!])).size;
    frames.push({
      kind: 'site', site: site.id,
      message: sentences([
        T('第 {#0} 行的 {#1}：类层次里有 {#2} 种实现。', site.line, site.text, implementations(program, site).length),
        totalOf(sampled) < config.hot
          ? T('一共只调用了 {#0} 次（{#1}），不到 {#2} 次，不按统计内联。', totalOf(met), profileText(program, met), config.hot)
          : T('前 {#0} 次遇到：{#1}。', config.hot, profileText(program, sampled)),
        totalOf(sampled) >= config.hot && shared > 0 && T('其中有的类共用同一个实现，测试方法一次就能认出它们。'),
        totalOf(sampled) >= config.hot && later > 0 && missing.length > 0 && T('之后又来了统计里没有的类：{#0}。', join(missing.map((cls) => classes[cls].name))),
      ]),
    });
  }
  const ending = (version: DvVersion) => (runs[version].error ? T('程序在第 {#0} 行报错，和参考执行一样。', runs[version].error!.line) : '');
  const same = () => T('这段程序没有够热又定不下来的调用点，和类层次分析的一版一样。');
  const tally = (run: DvRun) =>
    !run.tests
      ? T('运行时一次测试也没做：执行到的都是内联进别处的那几份，在那里对象的类已经确定。')
      : run.indirect
        ? T('运行时做了 {#0} 次测试，间接调用剩 {#1} 次，其中 {#2} 次是没猜中、退回来的。', run.tests, run.indirect, run.fallbacks)
        : T('运行时做了 {#0} 次测试，每次调用都猜中了，一次间接调用也不剩。', run.tests);
  frames.push(
    {
      kind: 'version', version: 'mono',
      message: sentences([
        T('只猜一个类：在热的调用点先测试对象是不是最常见的那个类，是就执行内联进来的方法体，不是就照旧虚分派。'),
        hot.length ? tally(mono) : same(),
        ending('mono'),
      ]),
    },
    {
      kind: 'version', version: 'poly',
      message: sentences([
        T('多态内联（Polymorphic inlining）：把最常见的几个类（最多 {#0} 个）都内联进来，开头逐个测试对象的类型；都不是，就走原来的虚分派。', config.kinds),
        hot.length ? tally(poly) : same(),
        hot.length > 0 &&
          (compiled.poly.size === compiled.mono.size
            ? T('代码和只猜一个类时一样大，{#0} 条指令。', compiled.poly.size)
            : T('代码从 {#0} 条指令变成 {#1} 条。', compiled.mono.size, compiled.poly.size)),
        ending('poly'),
      ]),
    },
    {
      kind: 'version', version: 'method',
      message: sentences([
        T('测试方法而不是类：先从方法表取出入口，比较它是不是要内联的那个方法。几个子类继承同一个实现时，一次测试就都能认出来，方法体也只要内联一份；代价是每次都要多读一次方法表。'),
        hot.length ? tally(method) : same(),
        hot.length > 0 && T('读方法表 {#0} 次（测试类的一版 {#1} 次），代码 {#2} 条指令（测试类的一版 {#3} 条）。', method.loads, poly.loads, compiled.method.size, compiled.poly.size),
        ending('method'),
      ]),
    },
    {
      kind: 'version', version: 'nofallback',
      message: sentences([
        T('去掉退路：统计里只见过这几个类，就以为只会有这几个类，最后一个不测试，也不留虚分派。'),
        nofallback.wrong > 0 && nofallback.firstWrong
          ? T('第 {#0} 行来了一个 {#1} 对象，却执行了 {#2}；这样错了 {#3} 次。', nofallback.firstWrong.line, classes[nofallback.firstWrong.cls].name, units[nofallback.firstWrong.unit].name, nofallback.wrong)
          : hot.length
            ? T('这次没有出错：后来的对象都没有超出内联的这几个类。可是编译器事先并不知道会这样。')
            : T('这段程序没有够热又定不下来的调用点，所以没有退路可去。'),
        nofallback.wrong > 0 && T('结果：{#0}。', verdictText(verdicts.nofallback)),
      ]),
    },
  );
  const correct = DV_CORRECT.filter((version) => verdicts[version] === 'same').length;
  frames.push({
    kind: 'compare',
    message: reference.limit
      ? T('这段程序超过了本页的上限，各版本的输出没有比较：{#0}', reference.limit)
      : sentences([
          T('对照：{#0} 个正确的版本里，{#1} 个和参考执行的输出相同。', DV_CORRECT.length, correct),
          T('间接调用依次是 {#0}、{#1}、{#2}、{#3}、{#4} 次；代码依次是 {#5}、{#6}、{#7}、{#8}、{#9} 条指令。', ...DV_CORRECT.map((version) => runs[version].indirect), ...DV_CORRECT.map((version) => compiled[version].size)),
          T('内联省掉的是调用，付出的是测试和更大的代码；猜不中时还有虚分派兜底，所以结果不会变。'),
        ]),
  });
  return frames;
}

export function analyzeDevirt(source: string) {
  try {
    return { ok: true as const, analysis: analyzeDevirtProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
