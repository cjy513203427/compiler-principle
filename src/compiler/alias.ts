import { sentences, T } from '../i18n';
import { CompileError } from './model';
import {
  LimitStop, MAX_GLOBALS, ProgramStop, RUN_DEPTH, binary, checkPointers, isAddress, nullRead, nullWrite, outOfRange, parsePointers, runReference, sameValue,
  type Address, type Cell, type FunctionInfo, type GlobalInfo, type PExpr, type PStmt, type PTarget, type PointerProgram, type ReferenceRun, type RunValue, type Stars,
} from './pointerlang';

// Lab 47: alias analysis and what it is good for. The program is lowered to instructions in which every
// use of a global variable is a load or a store. Four points-to analyses (address taken, Steensgaard's
// unification, Andersen's inclusion, and a flow-sensitive one) say which variables an address may name.
// The same three clients then use each answer: reuse a value already in a register, move a load out of a
// loop, drop a store nobody reads. The last version assumes that different pointers never meet. Removed
// loads and stores are still replayed on a shadow memory that no version can spoil, so every value that
// was reused although memory had changed is noticed, even when the output happens to match.

/** Bit masks over the global variables; one more bit stands for null. */
export const NULL_BIT = 1 << MAX_GLOBALS;
/** Far above what a program within the reference run's limit needs, so only a wrong version can reach it. */
export const RUN_STEPS = 1_000_000;
export const LIMITED_STEPS = 100_000;
/** Passes over a function before value reuse gives up and leaves it alone; 4000 random programs needed at most 6. */
const MAX_PASSES = 60;

export type AlVersion = 'none' | 'taken' | 'steens' | 'andersen' | 'flow' | 'noalias';
export const AL_VERSIONS: AlVersion[] = ['none', 'taken', 'steens', 'andersen', 'flow', 'noalias'];
export const AL_CORRECT: AlVersion[] = ['none', 'taken', 'steens', 'andersen', 'flow'];
export const AL_ANALYSES = ['taken', 'steens', 'andersen', 'flow'] as const;

/* ----------------------------------------------------------- instructions */

export type Opd = { slot: number } | { value: number | null } | Address;
export type Ins =
  | { op: 'copy'; dst: number; src: Opd }
  /** The address of an array element; stops the program if the index is out of range. */
  | { op: 'elem'; dst: number; global: number; index: Opd }
  | { op: 'load'; dst: number; addr: Opd; site: number; hoisted?: boolean }
  | { op: 'store'; addr: Opd; src: Opd; site: number }
  | { op: 'bin'; dst: number; operator: string; left: Opd; right: Opd }
  | { op: 'neg'; dst: number; src: Opd }
  | { op: 'print'; src: Opd }
  | { op: 'label'; label: number }
  | { op: 'jump'; to: number }
  /** Jumps when the test is false. */
  | { op: 'branch'; test: Opd; to: number }
  | { op: 'ret'; src?: Opd }
  | { op: 'call'; dst?: number; fn: number; args: Opd[] }
  /** Where a load was replaced: not an instruction, but the run compares the reused value with memory. */
  | { op: 'known'; dst: number; addr: Opd; value: Opd; site: number };
/** `removed` instructions are only replayed on the shadow memory. */
export type Located = Ins & { line: number; removed?: boolean };
export const counts = (ins: Located) => !ins.removed && ins.op !== 'label' && ins.op !== 'known';

/** One place in the program that reads or writes a global variable. */
export interface Site {
  id: number;
  fn: number;
  node: number;
  line: number;
  text: string;
  write: boolean;
  /** Through a pointer, not by name. */
  pointer: boolean;
  /** Type of the value read or written. */
  type: Stars;
}
export interface Slot {
  name: string;
  /** Stars of the type; undefined for conditions. */
  type?: Stars;
  /** The source text a temp stands for; undefined for variables. */
  text?: string;
}
export interface FnCode {
  fn: number;
  name: string;
  slots: Slot[];
  code: Located[];
  loops: { head: number; end: number }[];
}

export const isSlot = (opd: Opd): opd is { slot: number } => 'slot' in opd;
export const isPlace = (opd: Opd): opd is Address => 'global' in opd;
export const keyOf = (opd: Opd) => (isSlot(opd) ? `r${opd.slot}` : isPlace(opd) ? `g${opd.global}.${opd.index}` : `v${opd.value}`);
export const sameOpd = (a: Opd, b: Opd) => keyOf(a) === keyOf(b);
export const defined = (ins: Ins): number | undefined => ('dst' in ins && ins.op !== 'known' ? ins.dst : undefined);

export function lower(program: PointerProgram): { units: FnCode[]; sites: Site[] } {
  const sites: Site[] = [];
  const lowerFn = (info: FunctionInfo): FnCode => {
    const slots: Slot[] = info.variables.map(({ name, type }) => ({ name, type }));
    const code: Located[] = [];
    const loops: FnCode['loops'] = [];
    let temps = 0;
    let labels = 0;
    const lineOf = (node: { start: number }) => program.lineOf(node.start);
    const textOf = (node: { start: number; end: number }) => program.source.slice(node.start, node.end).replace(/\s+/g, ' ');
    const emit = (at: { start: number }, ins: Ins) => code.push({ ...ins, line: lineOf(at) });
    const temp = (node: PExpr, type = program.types.get(node.id)) =>
      slots.push({ name: `t${++temps}`, type: typeof type === 'number' ? type : undefined, text: textOf(node) }) - 1;
    const result = (node: PExpr, ins: (dst: number) => Ins, type?: Stars): Opd => {
      const dst = temp(node, type);
      emit(node, ins(dst));
      return { slot: dst };
    };
    const site = (node: PExpr, write: boolean) =>
      sites.push({ id: sites.length, fn: info.id, node: node.id, line: lineOf(node), text: textOf(node), write, pointer: node.kind === 'deref', type: program.types.get(node.id) as Stars }) - 1;
    const globalOf = (node: PExpr) => {
      const found = program.names.get(node.id)!;
      return 'global' in found ? found.global : undefined;
    };
    const element = (node: PExpr, index: PExpr): Opd => {
      const global = globalOf(node)!;
      const at = expr(index);
      if ('value' in at && at.value! < global.length!) return { global: global.id, index: at.value! };
      return result(node, (dst) => ({ op: 'elem', dst, global: global.id, index: at }), 1);
    };
    /** The address of something in memory; undefined for a parameter or a local. */
    const place = (node: PTarget): Opd | undefined => {
      if (node.kind === 'deref') return expr(node.operand);
      if (node.kind === 'index') return element(node, node.index);
      const global = globalOf(node);
      return global && { global: global.id, index: 0 };
    };
    function expr(node: PExpr): Opd {
      switch (node.kind) {
        case 'literal':
          return { value: node.value };
        case 'null':
          return { value: null };
        case 'name':
        case 'index':
        case 'deref': {
          const addr = place(node);
          if (!addr) return { slot: (program.names.get(node.id) as { variable: { slot: number } }).variable.slot };
          return result(node, (dst) => ({ op: 'load', dst, addr, site: site(node, false) }));
        }
        case 'addr':
          return node.index ? element(node, node.index) : { global: globalOf(node)!.id, index: 0 };
        case 'call': {
          const args = node.args.map(expr);
          return result(node, (dst) => ({ op: 'call', dst, fn: program.calls.get(node.id)!.id, args }));
        }
        case 'binary': {
          const left = expr(node.left);
          const right = expr(node.right);
          return result(node, (dst) => ({ op: 'bin', dst, operator: node.operator, left, right }));
        }
        case 'neg': {
          const src = expr(node.operand);
          if ('value' in src) return { value: src.value ? -src.value : 0 };
          return result(node, (dst) => ({ op: 'neg', dst, src }));
        }
      }
    }
    function stmt(node: PStmt): void {
      switch (node.kind) {
        case 'declare': {
          const src = expr(node.value);
          emit(node, { op: 'copy', dst: (program.names.get(node.id) as { variable: { slot: number } }).variable.slot, src });
          return;
        }
        case 'assign': {
          const addr = place(node.target);
          const src = expr(node.value);
          if (addr) emit(node.target, { op: 'store', addr, src, site: site(node.target, true) });
          else emit(node, { op: 'copy', dst: (program.names.get(node.target.id) as { variable: { slot: number } }).variable.slot, src });
          return;
        }
        case 'print':
          emit(node, { op: 'print', src: expr(node.value) });
          return;
        case 'return': {
          const src = node.value && expr(node.value);
          emit(node, { op: 'ret', src });
          return;
        }
        case 'discard': {
          const call = node.value as Extract<PExpr, { kind: 'call' }>;
          const callee = program.calls.get(call.id)!;
          if (callee.returns !== 'void') expr(call);
          else {
            const args = call.args.map(expr);
            emit(call, { op: 'call', fn: callee.id, args });
          }
          return;
        }
        case 'block':
          node.body.forEach(stmt);
          return;
        case 'if': {
          const test = expr(node.condition);
          const otherwise = ++labels;
          emit(node, { op: 'branch', test, to: otherwise });
          stmt(node.then);
          if (!node.otherwise) {
            emit(node, { op: 'label', label: otherwise });
            return;
          }
          const end = ++labels;
          emit(node, { op: 'jump', to: end });
          emit(node, { op: 'label', label: otherwise });
          stmt(node.otherwise);
          emit(node, { op: 'label', label: end });
          return;
        }
        case 'while': {
          const head = ++labels;
          const end = ++labels;
          loops.push({ head, end });
          emit(node, { op: 'label', label: head });
          const test = expr(node.condition);
          emit(node, { op: 'branch', test, to: end });
          stmt(node.body);
          emit(node, { op: 'jump', to: head });
          emit(node, { op: 'label', label: end });
          return;
        }
      }
    }
    info.def.body.forEach(stmt);
    if (info.returns === 'void') code.push({ op: 'ret', line: program.lineOf(info.def.end - 1) });
    return { fn: info.id, name: info.name, slots, code, loops };
  };
  return { units: program.functions.map(lowerFn), sites };
}

/* ------------------------------------------------------ control-flow graph */

export interface Block {
  start: number;
  end: number;
  next: number[];
  before: number[];
}
export function blocksOf(code: Located[]): Block[] {
  const starts = code.flatMap((ins, pc) => (pc === 0 || ins.op === 'label' || ['jump', 'branch', 'ret'].includes(code[pc - 1].op) ? [pc] : []));
  const blocks: Block[] = starts.map((start, index) => ({ start, end: starts[index + 1] ?? code.length, next: [], before: [] }));
  const at = new Map(blocks.flatMap((block, index) => { const first = code[block.start]; return first.op === 'label' ? [[first.label, index] as const] : []; }));
  blocks.forEach((block, index) => {
    const last = code[block.end - 1];
    if (last.op === 'jump' || last.op === 'branch') block.next.push(at.get(last.to)!);
    if (last.op !== 'jump' && last.op !== 'ret' && index + 1 < blocks.length && !block.next.includes(index + 1)) block.next.push(index + 1);
    for (const next of block.next) blocks[next].before.push(index);
  });
  return blocks;
}

/* ------------------------------------------------------------- constraints */

/** A pointer variable: a global, a register of a function, or what a function returns. */
export interface PointerNode {
  name: string;
  temp: boolean;
}
export type Term = { node: number; deref?: boolean } | { target: number };
/** `dst = src` for one pointer assignment; `target` is a global's id, or -1 for null. */
export interface Constraint {
  dst: { node: number; deref?: boolean };
  src: Term;
  line: number;
}
export type ConstraintKind = 'address' | 'copy' | 'load' | 'store';
export const kindOf = ({ dst, src }: Constraint): ConstraintKind => (dst.deref ? 'store' : 'target' in src ? 'address' : src.deref ? 'load' : 'copy');
const bitOf = (target: number) => (target < 0 ? NULL_BIT : 1 << target);

interface System {
  nodes: PointerNode[];
  constraints: Constraint[];
  /** First node of each function's registers, and its return node. */
  base: number[];
  ret: number[];
}

function constraintsOf(program: PointerProgram, units: FnCode[]): System {
  const nodes: PointerNode[] = program.globals.map((global) => ({ name: global.name, temp: false }));
  const base: number[] = [];
  const ret: number[] = [];
  for (const unit of units) {
    base.push(nodes.length);
    for (const slot of unit.slots) nodes.push({ name: slot.text ?? `${unit.name}.${slot.name}`, temp: slot.text !== undefined });
    ret.push(nodes.push({ name: `${unit.name}()`, temp: false }) - 1);
  }
  const constraints: Constraint[] = [];
  for (const global of program.globals)
    if (global.type) constraints.push({ dst: { node: global.id }, src: { target: isAddress(global.initial[0]) ? global.initial[0].global : -1 }, line: global.line });
  units.forEach((unit, fn) => {
    const node = (slot: number) => base[fn] + slot;
    const term = (opd: Opd): Term => (isSlot(opd) ? { node: node(opd.slot) } : { target: isPlace(opd) ? opd.global : -1 });
    const pointer = (slot: number) => !!unit.slots[slot].type;
    for (const ins of unit.code) {
      const add = (dst: Constraint['dst'], src: Term) => constraints.push({ dst, src, line: ins.line });
      if (ins.op === 'copy' && pointer(ins.dst)) add({ node: node(ins.dst) }, term(ins.src));
      else if (ins.op === 'elem') add({ node: node(ins.dst) }, { target: ins.global });
      else if (ins.op === 'load' && pointer(ins.dst)) {
        add({ node: node(ins.dst) }, isSlot(ins.addr) ? { node: node(ins.addr.slot), deref: true } : { node: (ins.addr as Address).global });
      } else if (ins.op === 'store' && (isSlot(ins.addr) ? unit.slots[ins.addr.slot].type === 2 : program.globals[(ins.addr as Address).global].type > 0))
        add(isSlot(ins.addr) ? { node: node(ins.addr.slot), deref: true } : { node: (ins.addr as Address).global }, term(ins.src));
      else if (ins.op === 'call') {
        program.functions[ins.fn].params.forEach((param, index) => {
          if (param.type) add({ node: base[ins.fn] + param.slot }, term(ins.args[index]));
        });
        if (ins.dst !== undefined && pointer(ins.dst)) add({ node: node(ins.dst) }, { node: ret[ins.fn] });
      } else if (ins.op === 'ret' && ins.src && program.functions[fn].returns !== 0) add({ node: ret[fn] }, term(ins.src));
    }
  });
  return { nodes, constraints, base, ret };
}

/** The same system as a reader would write it: temps that only pass a value on are folded away. */
function readable({ nodes, constraints }: System): Constraint[] {
  let list = constraints;
  for (;;) {
    const at = (node: number) => nodes[node].temp;
    const uses = (node: number) => list.filter((item) => ('node' in item.src && item.src.node === node) || (item.dst.deref && item.dst.node === node));
    const found = list.find((item) => {
      if (item.dst.deref || !at(item.dst.node)) return false;
      const used = uses(item.dst.node);
      if (!used.length) return true;
      if ('node' in item.src && !item.src.deref) return true;
      const only = used[0];
      if (used.length > 1 || (only.dst.deref && only.dst.node === item.dst.node) || !('node' in only.src) || only.src.deref) return false;
      return !(only.dst.deref && 'node' in item.src && item.src.deref);
    });
    if (!found) return list;
    const folded = found;
    const gone = folded.dst.node;
    list = list.filter((item) => item !== folded).map((item) => {
      let { dst, src } = item;
      if ('node' in src && src.node === gone) src = src.deref ? { ...(folded.src as { node: number }), deref: true } : folded.src;
      if (dst.deref && dst.node === gone) dst = { node: (folded.src as { node: number }).node, deref: true };
      return { ...item, dst, src };
    });
  }
}

/** Andersen: each constraint says one set contains another; repeat until no set grows. */
function solveInclusion(nodes: number, constraints: Constraint[]): { sets: number[]; rounds: number[][] } {
  const sets = new Array<number>(nodes).fill(0);
  const rounds: number[][] = [];
  for (let changed = true; changed; ) {
    changed = false;
    const each = (mask: number, visit: (node: number) => void) => {
      for (let i = 0; i < MAX_GLOBALS; i++) if (mask & (1 << i)) visit(i);
    };
    for (const { dst, src } of constraints) {
      let value = 0;
      if ('target' in src) value = bitOf(src.target);
      else if (src.deref) each(sets[src.node], (target) => (value |= sets[target]));
      else value = sets[src.node];
      const grow = (node: number) => {
        if ((sets[node] | value) === sets[node]) return;
        sets[node] |= value;
        changed = true;
      };
      if (dst.deref) each(sets[dst.node], grow);
      else grow(dst.node);
    }
    if (changed) rounds.push([...sets]);
  }
  return { sets, rounds };
}

export interface Merge {
  constraint: Constraint;
  /** Variables pointed to from both sides, as they were before the merge; equal when nothing changed. */
  left: number;
  right: number;
  after: number;
}
/** Steensgaard: an assignment makes both sides point to the same group; groups only ever merge. */
function solveUnification(nodes: number, globals: number, constraints: Constraint[]): { sets: number[]; merges: Merge[] } {
  const parent: number[] = [];
  const pointee: (number | undefined)[] = [];
  const members: number[] = [];
  const fresh = (mask: number) => {
    members.push(mask);
    pointee.push(undefined);
    return parent.push(parent.length) - 1;
  };
  for (let i = 0; i < nodes; i++) fresh(i < globals ? 1 << i : 0);
  const find = (node: number): number => (parent[node] === node ? node : (parent[node] = find(parent[node])));
  const pointed = (node: number) => {
    const root = find(node);
    return find((pointee[root] ??= fresh(0)));
  };
  function join(a: number, b: number): void {
    const [x, y] = [find(a), find(b)];
    if (x === y) return;
    parent[y] = x;
    members[x] |= members[y];
    const [p, q] = [pointee[x], pointee[y]];
    if (p === undefined) pointee[x] = q;
    else if (q !== undefined) join(p, q);
  }
  const merges = constraints.map((constraint): Merge => {
    const { dst, src } = constraint;
    const into = dst.deref ? pointed(pointed(dst.node)) : pointed(dst.node);
    const from = 'target' in src ? (src.target < 0 ? fresh(NULL_BIT) : src.target) : src.deref ? pointed(pointed(src.node)) : pointed(src.node);
    const [left, right] = [members[find(into)], members[find(from)]];
    join(into, from);
    return { constraint, left, right, after: members[find(into)] };
  });
  const sets = Array.from({ length: nodes }, (_, node) => {
    const group = pointee[find(node)];
    return group === undefined ? 0 : members[find(group)];
  });
  return { sets, merges };
}

/* -------------------------------------------------------- flow sensitivity */

/**
 * One state per program point: what every global pointer and every register holds there. An assignment
 * to a single known variable replaces its set instead of adding to it. Calls join the states of all
 * callers; a pointer the callee cannot write (`modified`, from Andersen's result) keeps the caller's set.
 */
function solveFlow(program: PointerProgram, units: FnCode[], sites: number, modified: number[]): number[] {
  const globals = program.globals.length;
  const at = new Array<number>(sites).fill(0);
  type State = number[];
  const entry: (State | undefined)[] = units.map(() => undefined);
  const exit: (State | undefined)[] = units.map(() => undefined);
  const returned = units.map(() => 0);
  let changed = true;
  const merge = (into: (State | undefined)[], index: number, state: State): boolean => {
    const old = into[index];
    if (!old) {
      into[index] = [...state];
      return true;
    }
    let grown = false;
    state.forEach((mask, i) => {
      if ((old[i] | mask) === old[i]) return;
      old[i] |= mask;
      grown = true;
    });
    return grown;
  };
  const graphs = units.map((unit) => blocksOf(unit.code));
  function analyze(fn: number) {
    const unit = units[fn];
    const blocks = graphs[fn];
    const into: (State | undefined)[] = blocks.map(() => undefined);
    merge(into, 0, [...entry[fn]!, ...unit.slots.slice(program.functions[fn].params.length).map(() => 0)]);
    const work = [0];
    while (work.length) {
      const index = work.shift()!;
      const block = blocks[index];
      const state = [...into[index]!];
      const maskOf = (opd: Opd) => (isSlot(opd) ? state[globals + opd.slot] : isPlace(opd) ? 1 << opd.global : 'value' in opd && opd.value === null ? NULL_BIT : 0);
      let reachable = true;
      for (let pc = block.start; pc < block.end && reachable; pc++) {
        const ins = unit.code[pc];
        switch (ins.op) {
          case 'copy':
            state[globals + ins.dst] = maskOf(ins.src);
            break;
          case 'elem':
            state[globals + ins.dst] = 1 << ins.global;
            break;
          case 'load': {
            const mask = maskOf(ins.addr);
            at[ins.site] |= mask;
            let value = 0;
            for (let i = 0; i < globals; i++) if (mask & (1 << i)) value |= state[i];
            state[globals + ins.dst] = value;
            break;
          }
          case 'store': {
            const mask = maskOf(ins.addr);
            at[ins.site] |= mask;
            const targets = mask & ~NULL_BIT;
            const single = (targets & (targets - 1)) === 0;
            for (let i = 0; i < globals; i++) if (targets & (1 << i) && program.globals[i].type) state[i] = single ? maskOf(ins.src) : state[i] | maskOf(ins.src);
            break;
          }
          case 'call': {
            if (merge(entry, ins.fn, [...state.slice(0, globals), ...ins.args.map(maskOf)])) changed = true;
            const after = exit[ins.fn];
            if (!after) reachable = false;
            else {
              for (let i = 0; i < globals; i++) if (modified[ins.fn] & (1 << i)) state[i] = after[i];
              if (ins.dst !== undefined) state[globals + ins.dst] = returned[ins.fn];
            }
            break;
          }
          case 'ret': {
            if (merge(exit, fn, state.slice(0, globals))) changed = true;
            const value = ins.src ? maskOf(ins.src) : 0;
            if ((returned[fn] | value) !== returned[fn]) {
              returned[fn] |= value;
              changed = true;
            }
            break;
          }
        }
      }
      if (reachable) for (const next of block.next) if (merge(into, next, state) && !work.includes(next)) work.push(next);
    }
  }
  const start = program.globals.map((global) => (!global.type ? 0 : isAddress(global.initial[0]) ? 1 << global.initial[0].global : NULL_BIT));
  merge(entry, program.main, start);
  while (changed) {
    changed = false;
    units.forEach((_, fn) => {
      if (entry[fn]) analyze(fn);
    });
  }
  return at;
}

/* ------------------------------------------------- what a version believes */

/** Everything the optimizer asks about memory. */
export interface Facts {
  /** Variables the address at each access may name, with NULL_BIT when it may be null. */
  sites: number[];
  /** Variables each function may write or read, calls included. */
  writes: number[];
  reads: number[];
  /** Two different pointers are taken to point to different places. */
  restrict: boolean;
}

function effects(units: FnCode[], sites: Site[], masks: number[]): Pick<Facts, 'reads' | 'writes'> {
  const reads = units.map(() => 0);
  const writes = units.map(() => 0);
  for (const site of sites) (site.write ? writes : reads)[site.fn] |= masks[site.id] & ~NULL_BIT;
  for (let changed = true; changed; ) {
    changed = false;
    units.forEach((unit, fn) => {
      for (const ins of unit.code) {
        if (ins.op !== 'call') continue;
        const [r, w] = [reads[fn] | reads[ins.fn], writes[fn] | writes[ins.fn]];
        if (r !== reads[fn] || w !== writes[fn]) changed = true;
        [reads[fn], writes[fn]] = [r, w];
      }
    });
  }
  return { reads, writes };
}

/* --------------------------------------------------------------- optimizer */

/** What became of one access in one version. */
export interface Fate {
  kind: 'kept' | 'known' | 'hoisted' | 'removed';
  /** The address turned out to be exactly this variable, although the program goes through a pointer. */
  direct?: number;
  /** Lines of the accesses whose value is reused. */
  from?: number[];
  /** Lines that may have changed the variable since it was last known. */
  blockers?: number[];
  /** A store nobody reads, kept because the pointer may be null. */
  mustFail?: boolean;
}
export interface Compiled {
  units: FnCode[];
  fates: Fate[];
}

interface Entry {
  addr: Opd;
  mask: number;
  value: Opd;
  from: Set<number>;
}
/** What is known at a point: values in memory, registers with equal values, element addresses. */
interface Known {
  memory: Map<string, Entry>;
  copies: Map<number, Opd>;
  elements: Map<string, { slot: number; index: Opd }>;
  /** Address → lines that made its value unknown. */
  lost: Map<string, Set<number>>;
}

/** Drops instructions whose result nobody uses, unless they might stop the program; undefined when nothing went. */
export function withoutUnused(code: Located[], mayFail: (ins: { addr: Opd; site: number }) => boolean, gone: (site: number) => void): Located[] | undefined {
  let dropped = false;
  for (let changed = true; changed; ) {
    changed = false;
    const used = new Set<number>();
    const use = (opd?: Opd) => {
      if (opd && isSlot(opd)) used.add(opd.slot);
    };
    for (const ins of code) {
      if (ins.removed || ins.op === 'known') continue;
      if ('src' in ins) use(ins.src);
      if ('addr' in ins) use(ins.addr);
      if (ins.op === 'elem') use(ins.index);
      if (ins.op === 'branch') use(ins.test);
      if (ins.op === 'call') ins.args.forEach(use);
      if (ins.op === 'bin') [ins.left, ins.right].forEach(use);
    }
    code = code.map((ins) => {
      const dst = defined(ins);
      if (ins.removed || dst === undefined || used.has(dst)) return ins;
      const safe = ins.op === 'copy' || ins.op === 'neg' || (ins.op === 'load' && !mayFail(ins)) || (ins.op === 'bin' && !'+-*/'.includes(ins.operator));
      if (!safe) return ins;
      if (ins.op === 'load') gone(ins.site);
      changed = dropped = true;
      return { ...ins, removed: true };
    });
  }
  return dropped ? code : undefined;
}

function optimize(program: PointerProgram, unit: FnCode, sites: Site[], facts: Facts): { unit: FnCode; fates: Map<number, Fate> } {
  const { globals } = program;
  const all = (1 << globals.length) - 1;
  const { slots, loops } = unit;
  const elements = new Set(unit.code.flatMap((ins) => (ins.op === 'elem' ? [ins.dst] : [])));
  const fates = new Map<number, Fate>();
  const fate = (site: number) => fates.get(site) ?? fates.set(site, { kind: 'kept' }).get(site)!;
  const named = (opd: Opd) => isSlot(opd) && slots[opd.slot].text === undefined;
  const pointer = (opd: Opd) => isSlot(opd) && !elements.has(opd.slot);
  const maskOf = (ins: { addr: Opd; site: number }) => (isPlace(ins.addr) ? 1 << ins.addr.global : facts.sites[ins.site]);
  const mayFail = (ins: { addr: Opd; site: number }) => (maskOf(ins) & NULL_BIT) !== 0;
  /** May these two addresses name the same place? */
  const conflict = (a: Opd, aMask: number, b: Opd, bMask: number) => {
    if (sameOpd(a, b)) return true;
    if (isPlace(a) && isPlace(b)) return false;
    if (facts.restrict && (pointer(a) || pointer(b))) return false;
    return (aMask & bMask & all) !== 0;
  };

  let code: Located[] = unit.code.map((ins) => {
    if ((ins.op !== 'load' && ins.op !== 'store') || !isSlot(ins.addr) || facts.restrict) return { ...ins };
    // One possible variable and never null: the access is that variable, whatever name it goes by.
    const only = globals.find((global) => global.length === undefined && facts.sites[ins.site] === 1 << global.id);
    if (!only) return { ...ins };
    fate(ins.site).direct = only.id;
    return { ...ins, addr: { global: only.id, index: 0 } };
  });

  /* Reuse values: a forward analysis over all paths, then one rewriting pass. */
  function reuse() {
    const blocks = blocksOf(code);
    const out: (Known | undefined)[] = blocks.map(() => undefined);
    const meet = (index: number): Known | undefined => {
      const states = blocks[index].before.flatMap((from) => out[from] ?? []);
      if (index === 0) states.push({ memory: new Map(), copies: new Map(), elements: new Map(), lost: new Map() });
      if (!states.length) return undefined;
      const [first, ...rest] = states;
      const lost = new Map<string, Set<number>>();
      for (const state of states) for (const [key, lines] of state.lost) lost.set(key, new Set([...(lost.get(key) ?? []), ...lines]));
      const memory = new Map<string, Entry>();
      for (const [key, entry] of first.memory) {
        const others = rest.map((state) => state.memory.get(key));
        if (others.some((other) => !other || !sameOpd(other.value, entry.value))) continue;
        memory.set(key, { ...entry, mask: others.reduce((mask, other) => mask | other!.mask, entry.mask), from: new Set([entry, ...others].flatMap((item) => [...item!.from])) });
      }
      const copies = new Map([...first.copies].filter(([slot, opd]) => rest.every((state) => state.copies.has(slot) && sameOpd(state.copies.get(slot)!, opd))));
      const places = new Map([...first.elements].filter(([key, { slot }]) => rest.every((state) => state.elements.get(key)?.slot === slot)));
      return { memory, copies, elements: places, lost };
    };
    /** Updates the state and returns what the instruction becomes. */
    const step = (state: Known, ins: Located): Located[] => {
      const { memory, copies, lost } = state;
      const value = (opd: Opd): Opd => (isSlot(opd) ? (copies.get(opd.slot) ?? opd) : opd);
      // A named variable stays readable unless its value is a constant.
      const shown = (opd: Opd): Opd => (named(opd) && isSlot(value(opd)) ? opd : value(opd));
      const uses = (opd: Opd, slot: number) => isSlot(opd) && opd.slot === slot;
      const define = (slot: number) => {
        copies.delete(slot);
        for (const [key, opd] of copies) if (uses(opd, slot)) copies.delete(key);
        for (const [key, entry] of memory) if (uses(entry.addr, slot) || uses(entry.value, slot)) memory.delete(key);
        for (const [key, place] of state.elements) if (place.slot === slot || uses(place.index, slot)) state.elements.delete(key);
        lost.delete(`r${slot}`);
      };
      const copy = (dst: number, src: Opd) => {
        if (uses(src, dst)) return;
        define(dst);
        copies.set(dst, src);
      };
      const forget = (line: number, hits: (entry: Entry) => boolean) => {
        for (const [key, entry] of memory) {
          if (!hits(entry)) continue;
          memory.delete(key);
          lost.set(key, new Set([line]));
        }
        for (const lines of lost.values()) if (lines.size > 8) lines.delete([...lines][0]);
      };
      switch (ins.op) {
        case 'copy': {
          const src = shown(ins.src);
          copy(ins.dst, value(ins.src));
          return [{ ...ins, src }];
        }
        case 'elem': {
          const index = value(ins.index);
          const { length } = globals[ins.global];
          if ('value' in index && index.value! >= 0 && index.value! < length!) {
            const src = { global: ins.global, index: index.value! };
            copy(ins.dst, src);
            return [{ op: 'copy', dst: ins.dst, src, line: ins.line }];
          }
          const key = `${ins.global}:${keyOf(index)}`;
          const found = state.elements.get(key);
          if (found && found.slot !== ins.dst) {
            copy(ins.dst, { slot: found.slot });
            return [{ op: 'copy', dst: ins.dst, src: { slot: found.slot }, line: ins.line }];
          }
          const result = { ...ins, index: shown(ins.index) };
          define(ins.dst);
          state.elements.set(key, { slot: ins.dst, index });
          return [result];
        }
        case 'load': {
          const addr = value(ins.addr);
          const key = keyOf(addr);
          const entry = memory.get(key);
          const moved = { ...ins, addr: shown(ins.addr) };
          if (entry) {
            copy(ins.dst, entry.value);
            return [
              { op: 'known', dst: ins.dst, addr: ins.addr, value: entry.value, site: ins.site, line: ins.line },
              { op: 'copy', dst: ins.dst, src: entry.value, line: ins.line },
            ];
          }
          define(ins.dst);
          if (!uses(addr, ins.dst)) memory.set(key, { addr, mask: maskOf(moved), value: { slot: ins.dst }, from: new Set([ins.line]) });
          lost.delete(key);
          return [moved];
        }
        case 'store': {
          const addr = value(ins.addr);
          const key = keyOf(addr);
          const stored = { ...ins, addr: shown(ins.addr), src: shown(ins.src) };
          const mask = maskOf(stored);
          forget(ins.line, (entry) => conflict(entry.addr, entry.mask, addr, mask));
          memory.set(key, { addr, mask, value: value(ins.src), from: new Set([ins.line]) });
          lost.delete(key);
          return [stored];
        }
        case 'call': {
          const called = { ...ins, args: ins.args.map(shown) };
          forget(ins.line, (entry) => (entry.mask & facts.writes[ins.fn]) !== 0);
          if (ins.dst !== undefined) define(ins.dst);
          return [called];
        }
        case 'bin': {
          const result = { ...ins, left: shown(ins.left), right: shown(ins.right) };
          define(ins.dst);
          return [result];
        }
        case 'neg': {
          const result = { ...ins, src: shown(ins.src) };
          define(ins.dst);
          return [result];
        }
        case 'print':
          return [{ ...ins, src: shown(ins.src) }];
        case 'ret':
          return [ins.src ? { ...ins, src: shown(ins.src) } : ins];
        case 'branch':
          return [{ ...ins, test: shown(ins.test) }];
        default:
          return [ins];
      }
    };
    const text = (state: Known | undefined) =>
      state &&
      JSON.stringify([
        [...state.memory].map(([key, entry]) => [key, entry.mask, keyOf(entry.value), [...entry.from].sort()]).sort(),
        [...state.copies].map(([slot, opd]) => [slot, keyOf(opd)]).sort(),
        [...state.elements].map(([key, { slot }]) => [key, slot]).sort(),
        [...state.lost].map(([key, lines]) => [key, [...lines].sort()]).sort(),
      ]);
    let passes = 0;
    for (let changed = true; changed; ) {
      // Facts are keyed by addresses that constants may rename, so settling is not guaranteed by a simple order argument.
      if (++passes > MAX_PASSES) return;
      changed = false;
      blocks.forEach((block, index) => {
        const state = meet(index);
        if (!state) return;
        for (let pc = block.start; pc < block.end; pc++) step(state, code[pc]);
        if (text(state) === text(out[index])) return;
        out[index] = state;
        changed = true;
      });
    }
    const next: Located[] = [];
    blocks.forEach((block, index) => {
      const state = meet(index);
      for (let pc = block.start; pc < block.end; pc++) {
        const ins = code[pc];
        if (!state) {
          next.push(ins);
          continue;
        }
        if (ins.op === 'load') {
          const key = keyOf(isSlot(ins.addr) ? (state.copies.get(ins.addr.slot) ?? ins.addr) : ins.addr);
          const entry = state.memory.get(key);
          const own = fate(ins.site);
          if (entry) Object.assign(own, { kind: 'known', from: [...entry.from].sort((a, b) => a - b), blockers: undefined });
          else own.blockers = [...(state.lost.get(key) ?? [])].sort((a, b) => a - b);
        }
        next.push(...step(state, ins));
      }
    });
    code = next;
  }

  /* Move loads out of loops, inner loops first: the address and the variable do not change inside, and it cannot fail. */
  function hoist() {
    for (const loop of [...loops].reverse()) {
      for (;;) {
        const head = code.findIndex((ins) => ins.op === 'label' && ins.label === loop.head);
        const end = code.findIndex((ins) => ins.op === 'label' && ins.label === loop.end);
        const body = code.slice(head + 1, end);
        const changes = new Set(body.map(defined));
        const index = body.findIndex((ins) => {
          if (ins.op !== 'load') return false;
          if (named({ slot: ins.dst }) || (isSlot(ins.addr) && changes.has(ins.addr.slot))) return false;
          const mask = maskOf(ins);
          if (mayFail(ins) || !(mask & all)) return false;
          return !body.some((other) =>
            other.op === 'store' ? conflict(other.addr, maskOf(other), ins.addr, mask) : other.op === 'call' && (facts.writes[other.fn] & mask) !== 0);
        });
        if (index < 0) break;
        const ins = body[index] as Located & { op: 'load' };
        Object.assign(fate(ins.site), { kind: 'hoisted', blockers: undefined });
        const left: Located = { op: 'known', dst: ins.dst, addr: ins.addr, value: { slot: ins.dst }, site: ins.site, line: ins.line };
        code = [...code.slice(0, head), { ...ins, hoisted: true }, code[head], ...body.slice(0, index), left, ...body.slice(index + 1), ...code.slice(end)];
      }
    }
  }

  /* Drop stores whose value is never read: backwards, which variables may be read and which addresses are written first. */
  function dropStores(): boolean {
    const blocks = blocksOf(code);
    const masks = new Map<string, { addr: Opd; mask: number }>();
    for (const ins of code) if (ins.op === 'load' || ins.op === 'store') masks.set(keyOf(ins.addr), { addr: ins.addr, mask: (masks.get(keyOf(ins.addr))?.mask ?? 0) | maskOf(ins) });
    interface Live {
      read: number;
      over: Set<string>;
    }
    const isMain = unit.fn === program.main;
    const into: Live[] = blocks.map(() => ({ read: 0, over: new Set(masks.keys()) }));
    const back = (state: Live, ins: Located): 'dead' | 'null' | undefined => {
      if (ins.removed) return undefined;
      const dst = defined(ins);
      if (dst !== undefined) state.over.delete(`r${dst}`);
      if (ins.op === 'ret') {
        state.read = isMain ? 0 : all;
        state.over = new Set(isMain ? masks.keys() : []);
      } else if (ins.op === 'load') {
        const mask = maskOf(ins);
        state.read |= mask & all;
        for (const key of state.over) if (conflict(masks.get(key)!.addr, masks.get(key)!.mask, ins.addr, mask)) state.over.delete(key);
      } else if (ins.op === 'call') {
        state.read |= facts.reads[ins.fn];
        for (const key of state.over) if (masks.get(key)!.mask & facts.reads[ins.fn]) state.over.delete(key);
      } else if (ins.op === 'store') {
        const key = keyOf(ins.addr);
        const unread = !(maskOf(ins) & state.read) || state.over.has(key);
        if (unread && !mayFail(ins)) return 'dead';
        if (isPlace(ins.addr) && globals[ins.addr.global].length === undefined) state.read &= ~(1 << ins.addr.global);
        state.over.add(key);
        if (unread) return 'null';
      }
      return undefined;
    };
    const after = (index: number): Live => {
      const next = blocks[index].next.map((to) => into[to]);
      return { read: next.reduce((mask, state) => mask | state.read, 0), over: new Set([...masks.keys()].filter((key) => next.every((state) => state.over.has(key)))) };
    };
    for (let changed = true; changed; ) {
      changed = false;
      for (let index = blocks.length - 1; index >= 0; index--) {
        const state = after(index);
        for (let pc = blocks[index].end - 1; pc >= blocks[index].start; pc--) back(state, code[pc]);
        if (state.read === into[index].read && state.over.size === into[index].over.size) continue;
        into[index] = state;
        changed = true;
      }
    }
    let dropped = false;
    blocks.forEach((block, index) => {
      const state = after(index);
      for (let pc = block.end - 1; pc >= block.start; pc--) {
        const ins = code[pc];
        const verdict = back(state, ins);
        if (ins.op !== 'store' || ins.removed) continue;
        fate(ins.site).mustFail = verdict === 'null' || undefined;
        if (verdict !== 'dead') continue;
        code[pc] = { ...ins, removed: true };
        fate(ins.site).kind = 'removed';
        dropped = true;
      }
    });
    return dropped;
  }

  const dropUnused = (): boolean => {
    const swept = withoutUnused(code, mayFail, (site) => Object.assign(fate(site), { kind: 'removed', blockers: undefined }));
    if (!swept) return false;
    code = swept;
    return true;
  };

  for (const site of sites) if (site.fn === unit.fn) fate(site.id);
  reuse();
  hoist();
  reuse();
  while ([dropStores(), dropUnused()].some(Boolean));
  return { unit: { ...unit, code }, fates };
}

function compile(program: PointerProgram, units: FnCode[], sites: Site[], facts: Facts): Compiled {
  const fates: Fate[] = sites.map(() => ({ kind: 'kept' }));
  const compiled = units.map((unit) => {
    const result = optimize(program, unit, sites, facts);
    for (const [site, fate] of result.fates) fates[site] = fate;
    return result.unit;
  });
  return { units: compiled, fates };
}

/* --------------------------------------------------------------- execution */

export interface Stale {
  site: number;
  used: RunValue;
  memory: RunValue;
}
export interface AlRun {
  output: number[];
  error?: { message: string; line: number };
  limit?: string;
  result?: number;
  reads: number;
  writes: number;
  steps: number;
  /** Times a value was used although memory held another one by then. */
  stale: number;
  firstStale?: Stale;
}

/** Told what a run does; lab 55 checks its answers about memory against it. */
export interface Watch {
  enter(fn: number): void;
  leave(): void;
  /** About to execute this instruction, or jumping to this label. */
  at(pc: number): void;
  read(address: Address): void;
  write(address: Address): void;
  /** The call at this instruction has returned. */
  returned(pc: number): void;
}

export function execute(program: PointerProgram, units: FnCode[], maxSteps: number, watch?: Watch): AlRun {
  const fresh = () => program.globals.map((global): Cell[] => [...global.initial]);
  const memory = fresh();
  /** What memory would hold if no store had been dropped. */
  const shadow = fresh();
  const run: AlRun = { output: [], reads: 0, writes: 0, steps: 0, stale: 0 };
  const labels = units.map((unit) => new Map(unit.code.flatMap((ins, pc) => (ins.op === 'label' ? [[ins.label, pc] as const] : []))));
  let depth = 0;
  const audit = (site: number, used: RunValue, address: Address) => {
    const now = shadow[address.global][address.index];
    if (sameValue(used, now)) return;
    run.stale++;
    run.firstStale ??= { site, used, memory: now };
  };
  function call(fn: number, args: RunValue[]): RunValue | undefined {
    if (depth === RUN_DEPTH) throw new LimitStop(T('调用超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
    depth++;
    watch?.enter(fn);
    const { code } = units[fn];
    const cells: RunValue[] = [...args];
    /** Registers last written by a removed instruction: only bookkeeping may read them. */
    const ghost = new Set<number>();
    for (let pc = 0; ; pc++) {
      const ins = code[pc];
      const real = !ins.removed && ins.op !== 'known';
      const value = (opd: Opd): RunValue => {
        if (!isSlot(opd)) return isPlace(opd) ? opd : opd.value;
        if (real && ghost.has(opd.slot)) throw new Error(`${units[fn].slots[opd.slot].name} was removed but is still used`);
        return cells[opd.slot];
      };
      const set = (dst: number, result: RunValue) => {
        cells[dst] = result;
        if (real) ghost.delete(dst);
        else ghost.add(dst);
      };
      if (counts(ins) && ++run.steps > maxSteps) throw new LimitStop(T('执行的指令超过 {#0} 条，停下来不再判定。', maxSteps));
      watch?.at(pc);
      switch (ins.op) {
        case 'copy':
          set(ins.dst, value(ins.src));
          break;
        case 'elem': {
          const index = value(ins.index) as number;
          const { name, length } = program.globals[ins.global];
          if (index < 0 || index >= length!) throw new ProgramStop(outOfRange(name, index, length!), ins.line);
          set(ins.dst, { global: ins.global, index });
          break;
        }
        case 'load': {
          const address = value(ins.addr);
          if (!isAddress(address)) {
            if (real) throw new ProgramStop(nullRead(), ins.line);
            break;
          }
          if (real) {
            run.reads++;
            watch?.read(address);
            audit(ins.site, memory[address.global][address.index], address);
          }
          set(ins.dst, (real ? memory : shadow)[address.global][address.index]);
          break;
        }
        case 'store': {
          const address = value(ins.addr);
          if (!isAddress(address)) {
            if (real) throw new ProgramStop(nullWrite(), ins.line);
            break;
          }
          const stored = value(ins.src) as Cell;
          shadow[address.global][address.index] = stored;
          if (!real) break;
          run.writes++;
          watch?.write(address);
          memory[address.global][address.index] = stored;
          break;
        }
        case 'known': {
          const address = value(ins.addr);
          if (isAddress(address)) audit(ins.site, value(ins.value), address);
          break;
        }
        case 'bin':
          set(ins.dst, binary(ins.operator, value(ins.left), value(ins.right), ins.line));
          break;
        case 'neg':
          set(ins.dst, binary('-', 0, value(ins.src), ins.line));
          break;
        case 'print':
          run.output.push(value(ins.src) as number);
          break;
        case 'label':
          break;
        case 'jump':
          pc = labels[fn].get(ins.to)!;
          watch?.at(pc);
          break;
        case 'branch':
          if (value(ins.test)) break;
          pc = labels[fn].get(ins.to)!;
          watch?.at(pc);
          break;
        case 'ret':
          depth--;
          watch?.leave();
          return ins.src && value(ins.src);
        case 'call': {
          const result = call(ins.fn, ins.args.map(value));
          watch?.returned(pc);
          if (ins.dst !== undefined) set(ins.dst, result!);
          break;
        }
      }
    }
  }
  try {
    run.result = call(program.main, []) as number;
  } catch (error) {
    if (error instanceof ProgramStop) run.error = { message: error.message, line: error.line };
    else if (error instanceof LimitStop) run.limit = error.message;
    else throw error;
  }
  return run;
}

/** `lucky` when the output matches although a stale value was used; `limit` when this page gave up on the program. */
export type AlVerdict = 'same' | 'lucky' | 'different' | 'limit';
export function verdictOf(reference: ReferenceRun, run: AlRun): AlVerdict {
  if (reference.limit) return 'limit';
  const same =
    !run.limit &&
    run.output.length === reference.output.length &&
    run.output.every((value, index) => value === reference.output[index]) &&
    run.result === reference.result &&
    run.error?.message === reference.error?.message &&
    run.error?.line === reference.error?.line;
  return same ? (run.stale ? 'lucky' : 'same') : 'different';
}

/* ---------------------------------------------------------------- wording */

const join = (items: (string | number)[]) => items.map(String).join(T('、'));

export function versionName(version: AlVersion): string {
  switch (version) {
    case 'none':
      return T('不做分析');
    case 'taken':
      return T('看谁取过地址');
    case 'steens':
      return T('合并式（Steensgaard）');
    case 'andersen':
      return T('包含式（Andersen）');
    case 'flow':
      return T('按语句顺序');
    case 'noalias':
      return T('当作从不重叠（故意写错）');
  }
}
export function verdictText(verdict: AlVerdict): string {
  switch (verdict) {
    case 'same':
      return T('和参考执行一致');
    case 'lucky':
      return T('输出碰巧一致，但用过旧值');
    case 'different':
      return T('和参考执行不同');
    case 'limit':
      return T('超过本页的上限，不判定');
  }
}
export function stopText(run: Pick<AlRun, 'error' | 'limit' | 'result'>): string {
  if (run.error) return T('第 {#0} 行报错：{#1}', run.error.line, run.error.message);
  if (run.limit) return run.limit;
  return T('正常结束，返回 {#0}', run.result ?? 0);
}
export const namesOf = (globals: GlobalInfo[], mask: number) => [...globals.filter((global) => mask & (1 << global.id)).map((global) => global.name), ...(mask & NULL_BIT ? ['null'] : [])];
/** `{x, y, null}` */
export const setText = (globals: GlobalInfo[], mask: number) => `{${namesOf(globals, mask).join(', ')}}`;

export function opdText(program: PointerProgram, unit: FnCode, opd: Opd): string {
  if (isSlot(opd)) return unit.slots[opd.slot].name;
  if (!isPlace(opd)) return String(opd.value);
  const global = program.globals[opd.global];
  return global.length === undefined ? `&${global.name}` : `&${global.name}[${opd.index}]`;
}
const placeText = (program: PointerProgram, unit: FnCode, addr: Opd) => (isPlace(addr) ? opdText(program, unit, addr).slice(1) : `*${opdText(program, unit, addr)}`);
export function insText(program: PointerProgram, unit: FnCode, ins: Ins): string {
  const s = (slot: number) => unit.slots[slot].name;
  const o = (opd: Opd) => opdText(program, unit, opd);
  switch (ins.op) {
    case 'copy':
      return `${s(ins.dst)} = ${o(ins.src)}`;
    case 'elem':
      return `${s(ins.dst)} = &${program.globals[ins.global].name}[${o(ins.index)}]`;
    case 'load':
    case 'known':
      return `${s(ins.dst)} = ${placeText(program, unit, ins.addr)}`;
    case 'store':
      return `${placeText(program, unit, ins.addr)} = ${o(ins.src)}`;
    case 'bin':
      return `${s(ins.dst)} = ${o(ins.left)} ${ins.operator} ${o(ins.right)}`;
    case 'neg':
      return `${s(ins.dst)} = -${o(ins.src)}`;
    case 'print':
      return `print ${o(ins.src)}`;
    case 'label':
      return `L${ins.label}:`;
    case 'jump':
      return `goto L${ins.to}`;
    case 'branch':
      return `if !${o(ins.test)} goto L${ins.to}`;
    case 'ret':
      return ins.src ? `return ${o(ins.src)}` : 'return';
    case 'call':
      return `${ins.dst === undefined ? '' : `${s(ins.dst)} = `}call ${program.functions[ins.fn].name}(${ins.args.map(o).join(', ')})`;
  }
}
export function kindText(kind: ConstraintKind): string {
  switch (kind) {
    case 'address':
      return T('取地址');
    case 'copy':
      return T('复制指针');
    case 'load':
      return T('经过指针读出指针');
    case 'store':
      return T('经过指针写入指针');
  }
}
export function constraintText(program: PointerProgram, nodes: PointerNode[], { dst, src }: Constraint): string {
  const name = (node: number, deref?: boolean) => `${deref ? '*' : ''}${nodes[node].name}`;
  const from = 'node' in src ? name(src.node, src.deref) : src.target < 0 ? 'null' : `&${program.globals[src.target].name}${program.globals[src.target].length === undefined ? '' : '[…]'}`;
  return `${name(dst.node, dst.deref)} = ${from}`;
}
const onLines = (lines: number[]) => join(lines);

/** What a version does with one access, for the program listing. */
export function fateText(program: PointerProgram, site: Site, fate: Fate): string {
  const direct = fate.direct === undefined ? '' : T('只可能是 {#0}，直接访问它', program.globals[fate.direct].name);
  const main = (() => {
    if (site.write) {
      if (fate.kind === 'removed') return T('不写了：后面没有人从内存里读它');
      return fate.mustFail ? T('照写：没有人从内存里读它，可指针可能是 null，删掉会漏报错误') : T('照写');
    }
    switch (fate.kind) {
      case 'known':
        return T('不用读：值和第 {#0} 行的一样', onLines(fate.from ?? []));
      case 'hoisted':
        return T('提到循环外面读一次');
      case 'removed':
        return T('不用读：结果没有人用');
      default:
        return fate.blockers?.length ? T('要读：第 {#0} 行可能改过它', onLines(fate.blockers)) : T('要读');
    }
  })();
  return direct ? T('{#0}；{#1}', direct, main) : main;
}
const valueText = (globals: GlobalInfo[], value: RunValue) =>
  isAddress(value) ? `&${globals[value.global].name}${globals[value.global].length === undefined ? '' : `[${value.index}]`}` : String(value);
export function staleText(program: PointerProgram, sites: Site[], stale: Stale): string {
  const site = sites[stale.site];
  return T('第 {#0} 行的 {#1} 用了 {#2}，内存里应该是 {#3}', site.line, site.text, valueText(program.globals, stale.used), valueText(program.globals, stale.memory));
}

/* --------------------------------------------------------------- analysis */

export type AlFrame =
  | { kind: 'memory'; message: string }
  | { kind: 'version'; version: AlVersion; message: string }
  | { kind: 'constraints'; message: string }
  | { kind: 'unify'; message: string }
  | { kind: 'include'; message: string }
  | { kind: 'compare'; message: string };

export interface AliasAnalysis {
  program: PointerProgram;
  sites: Site[];
  reference: ReferenceRun;
  /** Functions some chain of calls from main leads to. */
  called: boolean[];
  nodes: PointerNode[];
  /** Pointer assignments as shown; pointers that appear in them. */
  constraints: Constraint[];
  pointers: number[];
  /** Sets of the shown pointers after each round of Andersen's analysis. */
  rounds: number[][];
  merges: Merge[];
  /** Sets by node, for the two analyses that keep one set per pointer. */
  sets: Record<'steens' | 'andersen', number[]>;
  facts: Record<AlVersion, Facts>;
  compiled: Record<AlVersion, Compiled>;
  runs: Record<AlVersion, AlRun>;
  verdicts: Record<AlVersion, AlVerdict>;
  frames: AlFrame[];
}

/** Variables an access through a pointer really reached in the reference run. */
export const reachedMask = (analysis: Pick<AliasAnalysis, 'reference'>, site: Site) => [...(analysis.reference.reached.get(site.node) ?? [])].reduce((mask, global) => mask | (1 << global), 0);

/** Asks an analysis about the address operand of every access. */
function accessMasks(units: FnCode[], sites: Site[]) {
  const address = new Map<number, { fn: number; addr: Opd }>();
  for (const unit of units) for (const ins of unit.code) if (ins.op === 'load' || ins.op === 'store') address.set(ins.site, { fn: unit.fn, addr: ins.addr });
  const direct = units.map((unit) => new Map(unit.code.flatMap((ins) => (ins.op === 'elem' ? [[ins.dst, 1 << ins.global] as const] : []))));
  return (through: (fn: number, slot: number, site: Site) => number) =>
    sites.map((site) => {
      const { fn, addr } = address.get(site.id)!;
      return isPlace(addr) ? 1 << addr.global : isSlot(addr) ? (direct[fn].get(addr.slot) ?? through(fn, addr.slot, site)) : NULL_BIT;
    });
}

/** The lowered program with the inclusion-based (Andersen) answers; lab 55 starts from here. */
export function inclusionFacts(program: PointerProgram): { units: FnCode[]; sites: Site[]; facts: Facts } {
  const { units, sites } = lower(program);
  const system = constraintsOf(program, units);
  const { sets } = solveInclusion(system.nodes.length, system.constraints);
  const masks = accessMasks(units, sites)((fn, slot) => sets[system.base[fn] + slot]);
  return { units, sites, facts: { sites: masks, ...effects(units, sites, masks), restrict: false } };
}

export function analyzeAliasProgram(source: string): AliasAnalysis {
  const program = checkPointers(parsePointers(source), source);
  const { globals } = program;
  const reference = runReference(program);
  const { units, sites } = lower(program);
  const system = constraintsOf(program, units);
  const all = (1 << globals.length) - 1;

  const called = units.map((unit) => unit.fn === program.main);
  for (const queue = [program.main]; queue.length; )
    for (const ins of units[queue.shift()!].code) if (ins.op === 'call' && !called[ins.fn]) { called[ins.fn] = true; queue.push(ins.fn); }

  const masks = accessMasks(units, sites);
  const steens = solveUnification(system.nodes.length, globals.length, system.constraints);
  const andersen = solveInclusion(system.nodes.length, system.constraints);
  const perNode = (sets: number[]) => masks((fn, slot) => sets[system.base[fn] + slot]);
  const known = (found: number[], restrict = false): Facts => ({ sites: found, ...effects(units, sites, found), restrict });
  const inclusion = known(perNode(andersen.sets));
  const facts: Record<AlVersion, Facts> = {
    none: { sites: masks(() => all | NULL_BIT), reads: units.map(() => all), writes: units.map(() => all), restrict: false },
    taken: known(masks((_, __, site) => globals.reduce((mask, global) => (global.taken && global.type === site.type ? mask | (1 << global.id) : mask), NULL_BIT))),
    steens: known(perNode(steens.sets)),
    andersen: inclusion,
    flow: known(solveFlow(program, units, sites.length, inclusion.writes)),
    noalias: { ...inclusion, restrict: true },
  };
  const each = <R>(make: (version: AlVersion) => R) => Object.fromEntries(AL_VERSIONS.map((version) => [version, make(version)])) as Record<AlVersion, R>;
  const compiled = each((version) => compile(program, units, sites, facts[version]));
  const runs = each((version) => execute(program, compiled[version].units, reference.limit ? LIMITED_STEPS : RUN_STEPS));
  const verdicts = each((version) => verdictOf(reference, runs[version]));

  const constraints = readable(system);
  const shown = solveInclusion(system.nodes.length, constraints);
  const pointers = [...new Set(constraints.flatMap(({ dst, src }) => ['node' in src ? src.node : dst.node, dst.node]))].sort((a, b) => a - b);
  const analysis = {
    program, sites, reference, called, nodes: system.nodes, constraints, pointers, rounds: shown.rounds,
    merges: solveUnification(system.nodes.length, globals.length, constraints).merges,
    sets: { steens: steens.sets, andersen: andersen.sets }, facts, compiled, runs, verdicts,
  };
  return { ...analysis, frames: framesOf(analysis) };
}

function framesOf(analysis: Omit<AliasAnalysis, 'frames'>): AlFrame[] {
  const { program, sites, reference, nodes, constraints, pointers, rounds, merges, sets, facts, compiled, runs, verdicts } = analysis;
  const { globals } = program;
  const through = sites.filter((site) => site.pointer);
  const taken = globals.filter((global) => global.taken);
  const name = (mask: number) => setText(globals, mask);
  const size = (mask: number) => namesOf(globals, mask & ~NULL_BIT).length;
  const tally = (version: AlVersion) => T('运行时读内存 {#0} 次，写内存 {#1} 次。', runs[version].reads, runs[version].writes);
  const saved = (version: AlVersion, before: AlVersion) => {
    const [now, old] = [runs[version], runs[before]];
    if (now.reads === old.reads && now.writes === old.writes) return T('读写次数没有变：读 {#0} 次，写 {#1} 次。', now.reads, now.writes);
    return now.writes === old.writes
      ? T('读内存从 {#0} 次变成 {#1} 次，写内存还是 {#2} 次。', old.reads, now.reads, now.writes)
      : T('读内存从 {#0} 次变成 {#1} 次，写内存从 {#2} 次变成 {#3} 次。', old.reads, now.reads, old.writes, now.writes);
  };
  const hoisted = (version: AlVersion) => {
    const lines = [...new Set(sites.filter((site) => compiled[version].fates[site.id].kind === 'hoisted').map((site) => site.line))];
    return lines.length > 0 && T('第 {#0} 行有读操作提到了循环外面。', onLines(lines));
  };
  const single = (version: AlVersion) => new Set(sites.filter((site) => compiled[version].fates[site.id].direct !== undefined).map((site) => `${site.line}:${site.text}`)).size;
  const kinds = constraints.map(kindOf);
  const kindCount = (kind: ConstraintKind) => kinds.filter((item) => item === kind).length;
  const merged = merges.filter((merge) => merge.left !== merge.right && size(merge.left) && size(merge.right));
  const wider = pointers.filter((node) => size(sets.steens[node]) > size(sets.andersen[node]));
  const growing = rounds.length;
  const sharper = through.filter((site) => facts.flow.sites[site.id] !== facts.andersen.sites[site.id]);
  const { noalias } = runs;
  return [
    {
      kind: 'memory',
      message: sentences([
        T('全局变量放在内存里，每个都有地址；形参和局部变量放在寄存器里，没有地址。'),
        T('{#0} 个全局变量里，有 {#1} 个被 & 取过地址。', globals.length, taken.length),
        through.length
          ? T('经过指针的读写有 {#0} 处：光看名字，看不出它们碰的是哪个变量。', through.length)
          : T('这段程序没有经过指针的读写，每次读写碰的是哪个变量都写在名字里。'),
      ]),
    },
    {
      kind: 'version', version: 'none',
      message: sentences([
        T('不做分析：一个指针可能指向任何变量，一次调用可能改掉任何变量。所以每次经过指针的写和每次调用之后，记住的值几乎都作废，要重新读。'),
        tally('none'),
      ]),
    },
    {
      kind: 'version', version: 'taken',
      message: sentences([
        T('看谁取过地址：没有被 & 取过地址的变量，指针不可能指到；类型不同的也不可能，比如 int * 指不到 int * 变量。'),
        taken.length ? T('取过地址的变量：{#0}。', join(taken.map((global) => global.name))) : T('没有变量取过地址。'),
        saved('taken', 'none'),
      ]),
    },
    {
      kind: 'constraints',
      message: sentences([
        T('要知道得更细，就看指针的值从哪里来。把每一次指针赋值都列出来，函数的实参传给形参、返回值传出来也算。'),
        constraints.length
          ? T('一共 {#0} 条：取地址 {#1} 条，复制 {#2} 条，经过指针读出 {#3} 条，经过指针写入 {#4} 条。', constraints.length, kindCount('address'), kindCount('copy'), kindCount('load'), kindCount('store'))
          : T('这段程序没有给指针赋过值。'),
      ]),
    },
    {
      kind: 'unify',
      message: sentences([
        T('合并式：看到一条指针赋值，就让左右两边指向同一组变量。每条赋值只看一遍，两组一旦合并就不再分开。'),
        merged.length
          ? T('这里有 {#0} 次把两组变量合成一组，例如第 {#1} 行把 {#2} 和 {#3} 合成了 {#4}。', merged.length, merged[0].constraint.line, name(merged[0].left), name(merged[0].right), name(merged[0].after))
          : T('这里没有哪两组变量被合在一起。'),
      ]),
    },
    {
      kind: 'version', version: 'steens',
      message: sentences([
        T('用合并式的结果做同样的优化。'),
        single('steens') > 0 && T('有 {#0} 处经过指针的读写只可能碰到一个变量，可以当作直接读写那个变量。', single('steens')),
        hoisted('steens'),
        saved('steens', 'taken'),
      ]),
    },
    {
      kind: 'include',
      message: sentences([
        T('包含式：看到一条指针赋值，只说左边的集合包含右边的集合，右边不受影响。反复检查每一条，直到没有集合变大。'),
        growing ? T('一共有 {#0} 轮让集合变大。', growing) : T('没有集合变大。'),
        wider.length
          ? T('和合并式相比，{#0} 的集合更小。', join(wider.map((node) => nodes[node].name)))
          : T('每个指针的集合都和合并式一样。'),
      ]),
    },
    {
      kind: 'version', version: 'andersen',
      message: sentences([T('用包含式的结果做同样的优化。'), hoisted('andersen'), saved('andersen', 'steens')]),
    },
    {
      kind: 'version', version: 'flow',
      message: sentences([
        T('按语句顺序：前两种方法给每个指针只算一个集合，不管赋值的先后。这里在每个位置各算一份：给指针重新赋值，原来的就不算了。'),
        sharper.length
          ? T('有 {#0} 处的集合比包含式小，例如第 {#1} 行的 {#2}：{#3} 变成 {#4}。', sharper.length, sharper[0].line, sharper[0].text, name(facts.andersen.sites[sharper[0].id]), name(facts.flow.sites[sharper[0].id]))
          : T('这段程序里每一处的集合都和包含式一样。'),
        hoisted('flow'),
        saved('flow', 'andersen'),
      ]),
    },
    {
      kind: 'version', version: 'noalias',
      message: sentences([
        T('当作从不重叠：认为两个不同的指针永远不指向同一个地方，指针也不会指到正在用名字访问的变量，好像每个指针都写了 C 的 restrict。'),
        noalias.firstStale
          ? T('{#0}；这样错了 {#1} 次。', staleText(program, sites, noalias.firstStale), noalias.stale)
          : T('这次没有出错：运行时确实没有重叠。可是编译器没有证明过这一点。'),
        noalias.stale > 0 && T('结果：{#0}。', verdictText(verdicts.noalias)),
      ]),
    },
    {
      kind: 'compare',
      message: reference.limit
        ? T('这段程序超过了本页的上限，各版本的输出没有比较：{#0}', reference.limit)
        : sentences([
            T('对照：{#0} 个正确的版本里，{#1} 个和参考执行的输出相同。', AL_CORRECT.length, AL_CORRECT.filter((version) => verdicts[version] === 'same').length),
            T('读内存依次是 {#0}、{#1}、{#2}、{#3}、{#4} 次，写内存依次是 {#5}、{#6}、{#7}、{#8}、{#9} 次。', ...AL_CORRECT.map((version) => runs[version].reads), ...AL_CORRECT.map((version) => runs[version].writes)),
            T('分析得越细，能证明不重叠的就越多，省下的读写也越多；证明不了的，就老老实实再读一遍。'),
          ]),
    },
  ];
}

export function analyzeAlias(source: string) {
  try {
    return { ok: true as const, analysis: analyzeAliasProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
