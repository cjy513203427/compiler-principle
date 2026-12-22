import { sentences, T } from '../i18n';
import {
  LIMITED_STEPS, NULL_BIT, RUN_STEPS, blocksOf, counts, defined, execute, inclusionFacts, isPlace, isSlot, keyOf, sameOpd, verdictOf, withoutUnused,
  type AlRun, type AlVerdict, type Block, type Facts, type FnCode, type Located, type Opd, type Site, type Slot, type Watch,
} from './alias';
import { CompileError } from './model';
import { checkPointers, parsePointers, runReference, type Address, type PointerProgram, type ReferenceRun } from './pointerlang';

// Lab 55: Memory SSA. The pointer programs of lab 47 are lowered the same way, and the inclusion-based
// points-to sets say which variables an address may name. All of memory is then treated as one variable in
// SSA form: every store, and every call that may write, starts a new version; loads name the version they
// see; joins where versions differ get a φ. A walker follows the chain of versions upwards from a load to
// the nearest write that may change its address. Loads with equal addresses and equal answers have equal
// values, loads whose answer lies outside a loop leave it, and the same chain walked downwards finds stores
// nobody reads. Four rules for the walker are compared by running the code they produce; the last one looks
// at a single edge of a φ and is wrong. The run also checks every answer of the walker: the write that
// really changed the variable last is never newer than the version the walker found.

export type MsRule = 'version' | 'walk' | 'phi' | 'oneEdge';
export type MsVersion = 'plain' | MsRule | 'dse';
export const MS_VERSIONS: MsVersion[] = ['plain', 'version', 'walk', 'phi', 'dse', 'oneEdge'];
export const MS_CORRECT: MsVersion[] = ['plain', 'version', 'walk', 'phi', 'dse'];
const ruleOf = (version: MsVersion): MsRule | undefined => (version === 'plain' ? undefined : version === 'dse' ? 'phi' : version);

/** Rounds of value numbering and hoisting; 4000 random programs settled within 4. */
const MAX_ROUNDS = 8;

/* -------------------------------------------------------------- the graph */

/** A version of memory: 0 is memory as the function finds it; the others are numbered down the code. */
export interface Access {
  id: number;
  kind: 'entry' | 'def' | 'phi';
  block: number;
  /** The store or call, or the label the φ stands at; -1 for the entry. */
  pc: number;
  /** The version a write starts from. */
  before: number;
  /** One version per incoming edge of a φ; edges from lower blocks come first, so a loop's entry edge does. */
  args: { from: number; access: number }[];
}
/** A read of memory, naming the version it sees. */
export interface Use {
  pc: number;
  access: number;
  kind: 'load' | 'call' | 'ret';
}
export interface MemoryGraph {
  blocks: Block[];
  reachable: boolean[];
  /** Immediate dominators; -1 for the first block and for blocks nothing reaches. */
  idom: number[];
  accesses: Access[];
  uses: Use[];
  /** Version → uses, writes and φs that name it. */
  users: { uses: Use[]; accesses: number[] }[];
  /** pc of a store or call → its version. */
  at: Map<number, number>;
  /** Version at the start of each block. */
  into: number[];
}

function dominators(blocks: Block[]): { reachable: boolean[]; idom: number[]; order: number[] } {
  const reachable = blocks.map(() => false);
  const order: number[] = [];
  const visit = (index: number) => {
    reachable[index] = true;
    for (const next of blocks[index].next) if (!reachable[next]) visit(next);
    order.push(index);
  };
  visit(0);
  order.reverse();
  const rank = new Map(order.map((block, index) => [block, index]));
  const idom = blocks.map(() => -1);
  for (let changed = true; changed; ) {
    changed = false;
    for (const block of order.slice(1)) {
      let found = -1;
      for (let from of blocks[block].before) {
        if (!reachable[from] || (from !== 0 && idom[from] < 0)) continue;
        if (found < 0) found = from;
        while (found !== from) {
          if (rank.get(found)! > rank.get(from)!) found = idom[found];
          else from = idom[from];
        }
      }
      if (found === idom[block]) continue;
      idom[block] = found;
      changed = true;
    }
  }
  return { reachable, idom, order };
}

function frontiers(blocks: Block[], reachable: boolean[], idom: number[]): Set<number>[] {
  const frontier = blocks.map(() => new Set<number>());
  blocks.forEach((block, index) => {
    const before = block.before.filter((from) => reachable[from]);
    if (!reachable[index] || before.length < 2) return;
    for (let from of before) for (; from >= 0 && from !== idom[index]; from = idom[from]) frontier[from].add(index);
  });
  return frontier;
}
/** Blocks that need a φ for something written in `writers`; the first block always counts as one. */
function joins(frontier: Set<number>[], writers: Iterable<number>): Set<number> {
  const found = new Set<number>();
  const work = [0, ...writers];
  while (work.length) for (const block of frontier[work.pop()!]) if (!found.has(block)) { found.add(block); work.push(block); }
  return found;
}

const writesMemory = (ins: Located, facts: Facts) => !ins.removed && (ins.op === 'store' || (ins.op === 'call' && facts.writes[ins.fn] !== 0));

export function memoryGraph(unit: FnCode, facts: Facts, main: number): MemoryGraph {
  const { code } = unit;
  const blocks = blocksOf(code);
  const { reachable, idom, order } = dominators(blocks);
  const span = blocks.map((block) => Array.from({ length: block.end - block.start }, (_, i) => block.start + i));
  const phis = joins(frontiers(blocks, reachable, idom), blocks.flatMap((_, index) => (reachable[index] && span[index].some((pc) => writesMemory(code[pc], facts)) ? [index] : [])));
  const accesses: Access[] = [{ id: 0, kind: 'entry', block: 0, pc: -1, before: -1, args: [] }];
  const at = new Map<number, number>();
  const phiOf = new Map<number, number>();
  blocks.forEach((block, index) => {
    if (!reachable[index]) return;
    const add = (kind: 'def' | 'phi', pc: number) => accesses.push({ id: accesses.length, kind, block: index, pc, before: -1, args: [] }) - 1;
    if (phis.has(index)) phiOf.set(index, add('phi', block.start));
    for (const pc of span[index]) if (writesMemory(code[pc], facts)) at.set(pc, add('def', pc));
  });
  const uses: Use[] = [];
  const into = blocks.map(() => -1);
  const out = blocks.map(() => -1);
  // Reverse postorder puts a block after its dominator, so the version to start from is known.
  for (const index of order) {
    let current = phiOf.get(index) ?? (idom[index] < 0 ? 0 : out[idom[index]]);
    into[index] = current;
    for (const pc of span[index]) {
      const ins = code[pc];
      if (ins.removed) continue;
      if (at.has(pc)) {
        accesses[at.get(pc)!].before = current;
        current = at.get(pc)!;
      } else if (ins.op === 'load') uses.push({ pc, access: current, kind: 'load' });
      else if (ins.op === 'call' && facts.reads[ins.fn]) uses.push({ pc, access: current, kind: 'call' });
      else if (ins.op === 'ret' && unit.fn !== main) uses.push({ pc, access: current, kind: 'ret' });
    }
    out[index] = current;
  }
  for (const [index, id] of phiOf) accesses[id].args = blocks[index].before.filter((from) => reachable[from]).sort((a, b) => a - b).map((from) => ({ from, access: out[from] }));
  uses.sort((a, b) => a.pc - b.pc);
  const users: MemoryGraph['users'] = accesses.map(() => ({ uses: [], accesses: [] }));
  for (const use of uses) users[use.access].uses.push(use);
  for (const access of accesses) for (const from of new Set(access.kind === 'phi' ? access.args.map((arg) => arg.access) : access.before < 0 ? [] : [access.before])) users[from].accesses.push(access.id);
  return { blocks, reachable, idom, accesses, uses, users, at, into };
}

/* ------------------------------------------------------------- the walker */

/** What a read asks about: an address, or everything a call may read. */
interface Location {
  addr?: Opd;
  mask: number;
}
const located = (facts: Facts, ins: Located & { op: 'load' | 'store' }): Location => ({ addr: ins.addr, mask: isPlace(ins.addr) ? 1 << ins.addr.global : facts.sites[ins.site] });
const variables = (mask: number) => mask & ~NULL_BIT;
function mayMeet(a: Location, b: Location): boolean {
  if (a.addr && b.addr) {
    if (sameOpd(a.addr, b.addr)) return true;
    if (isPlace(a.addr) && isPlace(b.addr)) return false;
  }
  return variables(a.mask & b.mask) !== 0;
}
/** May this store or call change what is at `loc`? */
function clobbers(facts: Facts, ins: Located, loc: Location): boolean {
  if (ins.op === 'store') return mayMeet(located(facts, ins), loc);
  return ins.op === 'call' && variables(facts.writes[ins.fn] & loc.mask) !== 0;
}

export interface WalkStep {
  access: number;
  /** skip: this write cannot change it; stop: it may; enter: went on above a φ; join: stopped at a φ. */
  verdict: 'skip' | 'stop' | 'enter' | 'join' | 'entry';
}
export interface Walk {
  /** The version found: nothing between it and the read may have changed the variable. */
  result: number;
  steps: WalkStep[];
}

function walkUp(graph: MemoryGraph, code: Located[], facts: Facts, loc: Location, start: number, rule: MsRule): Walk {
  const { accesses } = graph;
  const steps: WalkStep[] = [];
  const seen = new Set<number>();
  const note = (access: number, verdict: WalkStep['verdict']) => {
    if (seen.has(access)) return;
    seen.add(access);
    steps.push({ access, verdict });
  };
  /** Up the chain of writes, to the nearest φ, function entry, or write that may change it. */
  const climb = (from: number): number => {
    for (let id = from; ; ) {
      const access = accesses[id];
      if (access.kind === 'phi') return id;
      if (access.kind === 'entry') note(id, 'entry');
      else if (rule === 'version' || clobbers(facts, code[access.pc], loc)) note(id, 'stop');
      else {
        note(id, 'skip');
        id = access.before;
        continue;
      }
      return id;
    }
  };
  let result = climb(start);
  if (rule === 'version' || rule === 'walk') {
    if (accesses[result].kind === 'phi') note(result, 'join');
    return { result, steps };
  }
  if (rule === 'oneEdge') {
    while (accesses[result].kind === 'phi') {
      note(result, 'enter');
      result = climb(accesses[result].args[0].access);
    }
    return { result, steps };
  }
  /** φ → where each of its edges climbs to; entry and writes lead nowhere. */
  const next = new Map<number, number[]>();
  const explore = (id: number) => {
    if (next.has(id)) return id;
    next.set(id, []);
    if (accesses[id].kind === 'phi') {
      note(id, 'enter');
      next.set(id, accesses[id].args.map((arg) => explore(climb(arg.access))));
    }
    return id;
  };
  const top = explore(result);
  // The answer is the version furthest up that every path passes: going round a loop leads back into the φs, not past it.
  for (const id of next.keys()) {
    if (id === top) continue;
    const around = new Set([top]);
    for (const from of around) for (const to of next.get(from)!) if (to !== id) around.add(to);
    if (around.has(result) && [...around].every((from) => next.get(from)!.length > 0)) result = id;
  }
  const met = steps.find((step) => step.access === result)!;
  if (met.verdict === 'enter') met.verdict = 'join';
  return { result, steps };
}

/** Instructions a search without versions looks at: backwards through the code, on every path, up to a write that may change it. */
function scanUp(graph: MemoryGraph, code: Located[], facts: Facts, loc: Location, pc: number): number {
  const { blocks, reachable } = graph;
  const seen = new Set<number>();
  const work = [{ block: blocks.findIndex((block) => pc >= block.start && pc < block.end), pc: pc - 1 }];
  while (work.length) {
    const { block, pc: from } = work.pop()!;
    let at = from;
    for (; at >= blocks[block].start; at--) {
      if (seen.has(at)) break;
      seen.add(at);
      if (writesMemory(code[at], facts) && clobbers(facts, code[at], loc)) break;
    }
    if (at < blocks[block].start) for (const before of blocks[block].before) if (reachable[before]) work.push({ block: before, pc: blocks[before].end - 1 });
  }
  return [...seen].filter((at) => counts(code[at])).length;
}

/* ----------------------------------------------------- one rule at work */

/** What became of one access in one version. */
export interface MsFate {
  kind: 'kept' | 'known' | 'hoisted' | 'removed';
  /** Line whose value is reused. */
  from?: number;
  /** For a load that stays: the write, φ or function entry its walk ended at. */
  met?: { kind: Access['kind']; line: number };
  /** For a store that stays: who may read it; 0 stands for the caller. */
  reader?: number;
  /** A store nobody reads, kept because the pointer may be null. */
  mustFail?: boolean;
}
/** One store asked “does anybody read this?”, on the code left after the loads were dealt with. */
export interface StoreCheck {
  site: number;
  steps: number;
  dead: boolean;
  /** Line that may read it; 0 for the caller. */
  reader?: number;
  /** Lines of stores to the same address that end a path. */
  over: number[];
  mayFail: boolean;
}

interface Known {
  /** Value number, and an operand that holds the value. */
  name: string;
  opd: Opd;
  line: number;
  /** pc of a store whose register may change later. */
  store?: number;
}

function optimize(program: PointerProgram, unit: FnCode, sites: Site[], facts: Facts, version: Exclude<MsVersion, 'plain'>) {
  const rule = ruleOf(version)!;
  const { globals } = program;
  const { loops } = unit;
  const slots: Slot[] = [...unit.slots];
  const fates = new Map<number, MsFate>(sites.filter((site) => site.fn === unit.fn).map((site) => [site.id, { kind: 'kept' }]));
  const named = (slot: number) => slots[slot].text === undefined;
  const mayFail = (ins: { addr: Opd; site: number }) => !isPlace(ins.addr) && (facts.sites[ins.site] & NULL_BIT) !== 0;
  let saved = 0;
  let code: Located[] = unit.code.map((ins) => {
    if ((ins.op !== 'load' && ins.op !== 'store') || !isSlot(ins.addr)) return ins;
    // One possible variable and never null: the access is that variable, whatever name it goes by.
    const only = globals.find((global) => global.length === undefined && facts.sites[ins.site] === 1 << global.id);
    return only ? { ...ins, addr: { global: only.id, index: 0 } } : ins;
  });

  /**
   * Value numbering down the dominator tree, with the version of memory as one more operand of a load:
   * equal addresses and equal versions give equal values. Returns the value number of each store's address
   * and the block each number was made in, for the search for dead stores.
   */
  function number(rewrite: boolean): { addresses: Map<number, string>; madeIn: Map<string, number>; graph: MemoryGraph } {
    const graph = memoryGraph({ ...unit, slots, code }, facts, program.main);
    const { blocks, reachable, idom } = graph;
    const frontier = frontiers(blocks, reachable, idom);
    const writers = new Map<number, Set<number>>();
    blocks.forEach((block, index) => {
      for (let pc = block.start; pc < block.end; pc++) {
        const slot = defined(code[pc]);
        if (reachable[index] && slot !== undefined) writers.set(slot, (writers.get(slot) ?? new Set()).add(index));
      }
    });
    const mixed = new Map<number, number[]>();
    for (const [slot, where] of writers) for (const block of joins(frontier, where)) mixed.set(block, [...(mixed.get(block) ?? []), slot]);
    const versions = new Map<number, number>(graph.uses.map((use) => [use.pc, use.access]));
    const addresses = new Map<number, string>();
    const madeIn = new Map<string, number>();
    const pure = new Map<string, string>();
    const next: Located[][] = code.map((ins) => [ins]);
    /** Registers whose instruction became a copy: later uses take the original. */
    const instead = new Map<number, Opd>();
    let serial = 0;
    const children = blocks.map((): number[] => []);
    idom.forEach((parent, index) => parent >= 0 && children[parent].push(index));
    const visit = (index: number, outerNames: Map<number, string>, outerKnown: Map<string, Known>) => {
      const names = new Map(outerNames);
      const known = new Map(outerKnown);
      const fresh = () => {
        const name = `n${++serial}`;
        madeIn.set(name, index);
        return name;
      };
      const nameOf = (opd: Opd): string => {
        if (!isSlot(opd)) return keyOf(opd);
        if (!names.has(opd.slot)) names.set(opd.slot, fresh());
        return names.get(opd.slot)!;
      };
      const expression = (key: string) => {
        if (!pure.has(key)) pure.set(key, fresh());
        return pure.get(key)!;
      };
      const shown = (opd: Opd): Opd => (isSlot(opd) ? (instead.get(opd.slot) ?? opd) : opd);
      /** A pointer known to hold one address is that address. */
      const placed = (opd: Opd): Opd => {
        const address = shown(opd);
        const [, global, at] = /^g(\d+)\.(\d+)$/.exec(nameOf(address)) ?? [];
        return global === undefined ? address : { global: Number(global), index: Number(at) };
      };
      const holder = (entry: Known): Opd => {
        if (!isSlot(entry.opd) || !named(entry.opd.slot) || nameOf(entry.opd) === entry.name) return entry.opd;
        // The variable has moved on since the store, so the stored value is put aside when it is stored.
        const slot = slots.push({ name: `m${++saved}`, type: slots[entry.opd.slot].type, text: '' }) - 1;
        next[entry.store!].unshift({ op: 'copy', dst: slot, src: entry.opd, line: entry.line });
        entry.opd = { slot };
        return entry.opd;
      };
      const reuse = (dst: number, entry: Known, line: number): Located => {
        const src = holder(entry);
        names.set(dst, entry.name);
        if (!isSlot(src) || !named(src.slot)) instead.set(dst, src);
        return { op: 'copy', dst, src, line };
      };
      for (const slot of mixed.get(index) ?? []) names.set(slot, fresh());
      for (let pc = blocks[index].start; pc < blocks[index].end; pc++) {
        const ins = code[pc];
        if (ins.removed || ins.op === 'known') continue;
        switch (ins.op) {
          case 'copy': {
            const src = shown(ins.src);
            names.set(ins.dst, nameOf(src));
            if (!named(ins.dst) && (!isSlot(src) || !named(src.slot))) instead.set(ins.dst, src);
            next[pc] = [{ ...ins, src }];
            break;
          }
          case 'elem': {
            const at = nameOf(shown(ins.index));
            const constant = at.startsWith('v') ? Number(at.slice(1)) : undefined;
            if (constant !== undefined && constant >= 0 && constant < globals[ins.global].length!) {
              const src = { global: ins.global, index: constant };
              names.set(ins.dst, keyOf(src));
              instead.set(ins.dst, src);
              next[pc] = [{ op: 'copy', dst: ins.dst, src, line: ins.line }];
              break;
            }
            const key = `${ins.global}[${at}]`;
            const entry = known.get(key);
            if (entry) next[pc] = [reuse(ins.dst, entry, ins.line)];
            else {
              names.set(ins.dst, expression(key));
              known.set(key, { name: names.get(ins.dst)!, opd: { slot: ins.dst }, line: ins.line });
              next[pc] = [{ ...ins, index: shown(ins.index) }];
            }
            break;
          }
          case 'load': {
            const addr = placed(ins.addr);
            const { result } = walkUp(graph, code, facts, located(facts, ins), versions.get(pc)!, rule);
            const key = `${nameOf(addr)}@${result}`;
            const entry = known.get(key);
            if (entry) {
              next[pc] = [{ op: 'known', dst: ins.dst, addr: ins.addr, value: holder(entry), site: ins.site, line: ins.line }, reuse(ins.dst, entry, ins.line)];
              if (rewrite) fates.set(ins.site, { kind: 'known', from: entry.line });
              break;
            }
            names.set(ins.dst, fresh());
            known.set(key, { name: names.get(ins.dst)!, opd: { slot: ins.dst }, line: ins.line });
            next[pc] = [{ ...ins, addr }];
            const met = graph.accesses[result];
            if (rewrite && !ins.hoisted) fates.set(ins.site, { kind: 'kept', met: { kind: met.kind, line: met.pc < 0 ? 0 : code[met.pc].line } });
            break;
          }
          case 'store': {
            const [addr, src] = [placed(ins.addr), shown(ins.src)];
            addresses.set(pc, nameOf(addr));
            known.set(`${nameOf(addr)}@${graph.at.get(pc)}`, { name: nameOf(src), opd: src, line: ins.line, store: pc });
            next[pc] = [{ ...ins, addr, src }];
            break;
          }
          case 'call':
            next[pc] = [{ ...ins, args: ins.args.map(shown) }];
            if (ins.dst !== undefined) names.set(ins.dst, fresh());
            break;
          case 'bin': {
            const [left, right] = [shown(ins.left), shown(ins.right)];
            names.set(ins.dst, expression(`${ins.operator} ${nameOf(left)} ${nameOf(right)}`));
            next[pc] = [{ ...ins, left, right }];
            break;
          }
          case 'neg': {
            const src = shown(ins.src);
            names.set(ins.dst, expression(`neg ${nameOf(src)}`));
            next[pc] = [{ ...ins, src }];
            break;
          }
          case 'print':
            next[pc] = [{ ...ins, src: shown(ins.src) }];
            break;
          case 'ret':
            if (ins.src) next[pc] = [{ ...ins, src: shown(ins.src) }];
            break;
          case 'branch':
            next[pc] = [{ ...ins, test: shown(ins.test) }];
            break;
        }
      }
      for (const child of children[index]) visit(child, names, known);
    };
    visit(0, new Map(), new Map());
    if (rewrite) code = next.flat();
    return { addresses, madeIn, graph };
  }

  const labelAt = (label: number) => code.findIndex((ins) => ins.op === 'label' && ins.label === label);

  /** Loads whose address stays the same and whose walk ends above the loop move in front of it, inner loops first. */
  function hoist() {
    for (const loop of [...loops].reverse()) {
      for (;;) {
        const [head, end] = [labelAt(loop.head), labelAt(loop.end)];
        const graph = memoryGraph({ ...unit, slots, code }, facts, program.main);
        const versions = new Map<number, number>(graph.uses.map((use) => [use.pc, use.access]));
        const changes = new Set(code.slice(head, end).map(defined));
        const found = code.findIndex((ins, pc) => {
          if (pc <= head || pc >= end || ins.op !== 'load' || ins.removed || !versions.has(pc)) return false;
          if ((isSlot(ins.addr) && changes.has(ins.addr.slot)) || mayFail(ins) || !variables(located(facts, ins).mask)) return false;
          return graph.accesses[walkUp(graph, code, facts, located(facts, ins), versions.get(pc)!, rule).result].pc < head;
        });
        if (found < 0) break;
        const ins = code[found] as Located & { op: 'load' };
        fates.set(ins.site, { kind: 'hoisted' });
        const left: Located = { op: 'known', dst: ins.dst, addr: ins.addr, value: { slot: ins.dst }, site: ins.site, line: ins.line };
        code = [...code.slice(0, head), { ...ins, hoisted: true }, ...code.slice(head, found), left, ...code.slice(found + 1)];
      }
    }
  }

  const dropUnused = () => {
    code = withoutUnused(code, mayFail, (site) => fates.set(site, { kind: 'removed' })) ?? code;
  };

  /** Walks down from a store, along everything that names its version, until each path meets a read, an overwrite or the end. */
  function check(pc: number, { addresses, madeIn, graph }: ReturnType<typeof number>): StoreCheck {
    const store = code[pc] as Located & { op: 'store' };
    const loc = located(facts, store);
    const address = addresses.get(pc)!;
    const { blocks, accesses, users } = graph;
    const ranges = loops.map((loop) => [labelAt(loop.head), labelAt(loop.end)]);
    /** Going round a loop, an address worked out inside it may have become another one. */
    const varies = (phi: Access) => ranges.some(([head, end]) => head === phi.pc && madeIn.has(address) && blocks[madeIn.get(address)!].start >= head && blocks[madeIn.get(address)!].start < end);
    const over = new Set<number>();
    const seen = new Set<string>();
    const looked = new Set<number>();
    const work = [{ id: graph.at.get(pc)!, moved: false }];
    let reader: number | undefined;
    while (work.length && reader === undefined) {
      const { id, moved } = work.pop()!;
      if (seen.has(`${id}:${moved}`)) continue;
      seen.add(`${id}:${moved}`);
      for (const use of users[id].uses) {
        looked.add(use.pc);
        const ins = code[use.pc];
        const reads = ins.op === 'load' ? mayMeet(located(facts, ins), loc) : ins.op === 'call' ? variables(facts.reads[ins.fn] & loc.mask) !== 0 : variables(loc.mask) !== 0;
        if (reads) reader ??= use.kind === 'ret' ? 0 : ins.line;
      }
      for (const user of users[id].accesses) {
        const access = accesses[user];
        looked.add(access.pc);
        if (access.kind === 'phi') {
          work.push({ id: user, moved: moved || varies(access) });
          continue;
        }
        const ins = code[access.pc];
        if (ins.op === 'call' && variables(facts.reads[ins.fn] & loc.mask)) reader ??= ins.line;
        else if (ins.op === 'store' && !moved && addresses.get(access.pc) === address) over.add(ins.line);
        else work.push({ id: user, moved });
      }
    }
    return { site: store.site, steps: looked.size, dead: reader === undefined, reader, over: [...over].sort((a, b) => a - b), mayFail: mayFail(store) };
  }

  // Addresses that became known let the next round step over more writes.
  for (let round = 0, settled = false; round < MAX_ROUNDS && !settled; round++) {
    const before = JSON.stringify(code);
    number(true);
    hoist();
    settled = JSON.stringify(code) === before;
  }
  dropUnused();
  const checks: StoreCheck[] = [];
  if (version === 'dse') {
    for (let round = 0, changed = true; changed; round++) {
      changed = false;
      // Bottom up, one at a time: a store that goes takes its version with it.
      for (let pc = code.length - 1; pc >= 0; pc--) {
        const ins = code[pc];
        if (ins.op !== 'store' || ins.removed) continue;
        const numbered = number(false);
        if (!numbered.graph.at.has(pc)) continue;
        const found = check(pc, numbered);
        if (!round) checks.push(found);
        if (found.dead && !found.mayFail) {
          code[pc] = { ...ins, removed: true };
          fates.set(ins.site, { kind: 'removed' });
          changed = true;
        } else fates.set(ins.site, { kind: 'kept', reader: found.reader, mustFail: found.dead || undefined });
      }
      dropUnused();
    }
  }
  return { unit: { ...unit, slots, code }, fates, checks: checks.reverse() };
}

/* --------------------------------------------------------------- analysis */

/** One read of the program as written, and what each rule answers. */
export interface Query {
  fn: number;
  pc: number;
  site: number;
  /** The version the read names. */
  access: number;
  walks: Record<MsRule, Walk>;
  /** Instructions a search without versions would look at. */
  scanned: number;
}
export interface MsCompiled {
  units: FnCode[];
  fates: MsFate[];
  checks: StoreCheck[];
}

/** Versions and φs when every variable is numbered on its own, instead of all of memory at once. */
export interface Split {
  defs: number;
  phis: number;
  /** Most variables one write starts new versions of. */
  widest: number;
}
function splitOf(program: PointerProgram, unit: FnCode, facts: Facts, graph: MemoryGraph): Split {
  const { blocks, reachable, idom } = graph;
  const frontier = frontiers(blocks, reachable, idom);
  const split: Split = { defs: 0, phis: 0, widest: 0 };
  const touched = new Map<number, number>();
  for (const global of program.globals) {
    const writers = new Set<number>();
    for (const [pc, id] of graph.at) {
      const ins = unit.code[pc];
      const mask = ins.op === 'call' ? facts.writes[ins.fn] : located(facts, ins as Located & { op: 'store' }).mask;
      if (!(mask & (1 << global.id))) continue;
      writers.add(graph.accesses[id].block);
      split.defs++;
      touched.set(pc, (touched.get(pc) ?? 0) + 1);
    }
    if (writers.size) split.phis += joins(frontier, writers).size;
  }
  split.widest = Math.max(0, ...touched.values());
  return split;
}

/** Checks the walker while the program runs as written: how often the last real write was newer than its answer. */
function auditor(units: FnCode[], graphs: MemoryGraph[], queries: Query[], rules: MsRule[]) {
  const answers = units.map((unit) => new Map(queries.filter((query) => query.fn === unit.fn).map((query) => [query.pc, query])));
  const phis = graphs.map((graph) => new Map(graph.accesses.filter((access) => access.kind === 'phi').map((access) => [access.pc, access.id])));
  const last = new Map<string, number>();
  const stack: { fn: number; pc: number; times: Map<number, number> }[] = [];
  const late = Object.fromEntries(rules.map((rule) => [rule, 0])) as Record<MsRule, number>;
  let clock = 0;
  let reads = 0;
  const cell = (address: Address) => `${address.global}.${address.index}`;
  const watch: Watch = {
    enter: (fn) => stack.push({ fn, pc: -1, times: new Map([[0, clock]]) }),
    leave: () => stack.pop(),
    at(pc) {
      const top = stack.at(-1)!;
      top.pc = pc;
      const phi = phis[top.fn].get(pc);
      if (phi !== undefined) top.times.set(phi, clock);
    },
    write(address) {
      const top = stack.at(-1)!;
      last.set(cell(address), ++clock);
      top.times.set(graphs[top.fn].at.get(top.pc)!, clock);
    },
    returned(pc) {
      const top = stack.at(-1)!;
      const id = graphs[top.fn].at.get(pc);
      if (id !== undefined) top.times.set(id, clock);
    },
    read(address) {
      const top = stack.at(-1)!;
      const query = answers[top.fn].get(top.pc)!;
      reads++;
      for (const rule of rules) if ((last.get(cell(address)) ?? 0) > (top.times.get(query.walks[rule].result) ?? -1)) late[rule]++;
    },
  };
  return { watch, result: () => ({ reads, late }) };
}

export type MsFrame =
  | { kind: 'accesses'; message: string }
  | { kind: 'number'; message: string }
  | { kind: 'walk'; rule: 'walk' | 'phi'; message: string }
  | { kind: 'version'; version: MsVersion; message: string }
  | { kind: 'stores'; message: string }
  | { kind: 'compare'; message: string };

export interface MemssaAnalysis {
  program: PointerProgram;
  sites: Site[];
  facts: Facts;
  units: FnCode[];
  graphs: MemoryGraph[];
  splits: Split[];
  /** Functions some chain of calls from main leads to. */
  called: boolean[];
  /** The function shown first: the one with the most reads and writes. */
  focus: number;
  queries: Query[];
  reference: ReferenceRun;
  compiled: Record<MsVersion, MsCompiled>;
  runs: Record<MsVersion, AlRun>;
  verdicts: Record<MsVersion, AlVerdict>;
  /** Reads checked while running, and how often an answer was too old. */
  audit: { reads: number; late: Record<MsRule, number> };
  frames: MsFrame[];
}

const RULES: MsRule[] = ['version', 'walk', 'phi', 'oneEdge'];

export function analyzeMemssaProgram(source: string): MemssaAnalysis {
  const program = checkPointers(parsePointers(source), source);
  const reference = runReference(program);
  const { units, sites, facts } = inclusionFacts(program);
  const graphs = units.map((unit) => memoryGraph(unit, facts, program.main));
  const splits = units.map((unit, fn) => splitOf(program, unit, facts, graphs[fn]));
  const called = units.map((unit) => unit.fn === program.main);
  for (const queue = [program.main]; queue.length; )
    for (const ins of units[queue.shift()!].code) if (ins.op === 'call' && !called[ins.fn]) { called[ins.fn] = true; queue.push(ins.fn); }
  const queries = units.flatMap((unit, fn) =>
    graphs[fn].uses.flatMap((use): Query[] => {
      const ins = unit.code[use.pc];
      if (ins.op !== 'load') return [];
      const loc = located(facts, ins);
      const walks = Object.fromEntries(RULES.map((rule) => [rule, walkUp(graphs[fn], unit.code, facts, loc, use.access, rule)])) as Query['walks'];
      return [{ fn, pc: use.pc, site: ins.site, access: use.access, walks, scanned: scanUp(graphs[fn], unit.code, facts, loc, use.pc) }];
    }),
  );
  const compile = (version: MsVersion): MsCompiled => {
    const fates: MsFate[] = sites.map(() => ({ kind: 'kept' }));
    if (version === 'plain') return { units, fates, checks: [] };
    const results = units.map((unit) => optimize(program, unit, sites, facts, version));
    for (const result of results) for (const [site, fate] of result.fates) fates[site] = fate;
    return { units: results.map((result) => result.unit), fates, checks: results.flatMap((result) => result.checks) };
  };
  const each = <R>(make: (version: MsVersion) => R) => Object.fromEntries(MS_VERSIONS.map((version) => [version, make(version)])) as Record<MsVersion, R>;
  const compiled = each(compile);
  const audit = auditor(units, graphs, queries, RULES);
  const runs = each((version) => execute(program, compiled[version].units, reference.limit ? LIMITED_STEPS : RUN_STEPS, version === 'plain' ? audit.watch : undefined));
  const verdicts = each((version) => verdictOf(reference, runs[version]));
  const busy = units.map((_, fn) => (called[fn] ? sites.filter((site) => site.fn === fn).length : -1));
  const focus = busy.indexOf(Math.max(...busy));
  const analysis = { program, sites, facts, units, graphs, splits, called, focus, queries, reference, compiled, runs, verdicts, audit: audit.result() };
  return { ...analysis, frames: framesOf(analysis) };
}

/* ---------------------------------------------------------------- wording */

const join = (items: (string | number)[]) => items.map(String).join(T('、'));

export function msVersionName(version: MsVersion): string {
  switch (version) {
    case 'plain':
      return T('照写执行');
    case 'version':
      return T('只比版本号');
    case 'walk':
      return T('跳过碰不到的写');
    case 'phi':
      return T('穿过 φ');
    case 'dse':
      return T('再删没人读的写');
    case 'oneEdge':
      return T('φ 只看一条边（故意写错）');
  }
}
/** `5 = MemoryDef(4)`, `6 = MemoryPhi(1, 5)` or `MemoryUse(5)`, as LLVM prints them. */
export const accessText = (access: Access) => (access.kind === 'phi' ? `${access.id} = MemoryPhi(${access.args.map((arg) => arg.access).join(', ')})` : access.kind === 'def' ? `${access.id} = MemoryDef(${access.before})` : '0 = liveOnEntry');
export const useText = (access: number) => `MemoryUse(${access})`;

/** Where the edges of a φ come from, by the line of the last instruction before the join. */
export function edgesText(analysis: Pick<MemssaAnalysis, 'units' | 'graphs'>, fn: number, access: Access): string {
  const { blocks } = analysis.graphs[fn];
  const back = (arg: Access['args'][number]) => blocks[arg.from].start >= access.pc;
  const loop = access.args.length === 2 && back(access.args[1]);
  return join(access.args.map((arg) =>
    back(arg) ? T('转完一圈回来是 {#0}', arg.access) : loop ? T('第一次进来是 {#0}', arg.access) : T('从第 {#0} 行过来是 {#1}', analysis.units[fn].code[blocks[arg.from].end - 1].line, arg.access),
  ));
}
/** A version as a phrase: what made it, and on which line. */
export function versionText(analysis: Pick<MemssaAnalysis, 'units' | 'graphs' | 'program'>, fn: number, id: number): string {
  const access = analysis.graphs[fn].accesses[id];
  if (access.kind === 'entry') return T('版本 0（刚进函数时的内存）');
  const ins = analysis.units[fn].code[access.pc];
  if (access.kind === 'phi') return T('版本 {#0}（第 {#1} 行的 φ）', id, ins.line);
  return ins.op === 'call' ? T('版本 {#0}（第 {#1} 行调用 {#2}）', id, ins.line, analysis.program.functions[ins.fn].name) : T('版本 {#0}（第 {#1} 行的写）', id, ins.line);
}
export function stepText(step: WalkStep, rule: MsRule): string {
  switch (step.verdict) {
    case 'skip':
      return T('改不到它，跳过');
    case 'stop':
      return rule === 'version' ? T('不问别名，就停在这里') : T('可能改到它，停下');
    case 'enter':
      return T('每条进来的边都往上找');
    case 'join':
      return rule === 'phi' ? T('几条边的答案不同，停在 φ') : T('碰到 φ 就停下');
    case 'entry':
      return T('到了函数开头');
  }
}

/** What a version does with one access, for the program listing. */
export function msFateText(site: Site, fate: MsFate): string {
  if (site.write) {
    if (fate.kind === 'removed') return T('不写了：后面没有人从内存里读它');
    if (fate.mustFail) return T('照写：没有人从内存里读它，可指针可能是 null，删掉会漏报错误');
    if (fate.reader === undefined) return T('照写');
    return fate.reader ? T('照写：第 {#0} 行可能读它', fate.reader) : T('照写：返回以后，调用者可能读它');
  }
  switch (fate.kind) {
    case 'known':
      return T('不用读：值和第 {#0} 行的一样', fate.from!);
    case 'hoisted':
      return T('提到循环外面读一次');
    case 'removed':
      return T('不用读：结果没有人用');
    default:
      if (!fate.met) return T('要读');
      if (fate.met.kind === 'phi') return T('要读：往回找，停在第 {#0} 行的 φ', fate.met.line);
      return fate.met.kind === 'def' ? T('要读：第 {#0} 行可能改过它', fate.met.line) : T('要读：进函数以后第一次读它');
  }
}

/** The read whose walk is shown first: the longest one under this rule, in the function in focus if it has any. */
export function firstQuery(analysis: Pick<MemssaAnalysis, 'queries' | 'focus' | 'called'>, rule: MsRule): Query | undefined {
  const own = analysis.queries.filter((query) => query.fn === analysis.focus);
  const pool = own.length ? own : analysis.queries.filter((query) => analysis.called[query.fn]);
  const crosses = (query: Query) => (rule === 'phi' && query.walks.phi.result !== query.walks.walk.result ? 1000 : 0);
  return pool.reduce<Query | undefined>((best, query) => (!best || crosses(query) + query.walks[rule].steps.length > crosses(best) + best.walks[rule].steps.length ? query : best), undefined);
}
/** One read followed upwards, as a sentence. */
export function walkMessage(analysis: Pick<MemssaAnalysis, 'units' | 'graphs' | 'program' | 'sites'>, query: Query, rule: MsRule): string {
  const site = analysis.sites[query.site];
  const { result, steps } = query.walks[rule];
  const passed = steps.filter((step) => step.verdict === 'skip').length;
  return sentences([
    T('第 {#0} 行读 {#1}，看到的是{#2}。', site.line, site.text, versionText(analysis, query.fn, query.access)),
    passed > 0 && T('往回走，跳过 {#0} 次碰不到它的写。', passed),
    rule === 'phi' && query.walks.walk.result !== result && T('φ 的每条边往上找，答案都一样，所以可以穿过去。'),
    T('最后停在{#0}。', versionText(analysis, query.fn, result)),
  ]);
}

type Parts = Omit<MemssaAnalysis, 'frames'>;
function framesOf(analysis: Parts): MsFrame[] {
  const { units, graphs, splits, called, queries, runs, verdicts, compiled, reference, audit, sites } = analysis;
  const live = units.filter((unit) => called[unit.fn]);
  const inUse = queries.filter((query) => called[query.fn]);
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const accesses = live.flatMap((unit) => graphs[unit.fn].accesses);
  const defs = accesses.filter((access) => access.kind === 'def').length;
  const phis = accesses.filter((access) => access.kind === 'phi').length;
  const calls = live.flatMap((unit) => unit.code.flatMap((ins) => (ins.op === 'call' ? [ins.fn] : [])));
  const { writes } = analysis.facts;
  const quiet = calls.filter((fn) => !writes[fn]).length;
  const split = live.map((unit) => splits[unit.fn]);
  const looked = (rule: MsRule) => sum(inUse.map((query) => query.walks[rule].steps.length));
  const saved = (version: MsVersion, before: MsVersion) => {
    const [now, old] = [runs[version], runs[before]];
    if (now.reads === old.reads && now.writes === old.writes) return T('读写次数没有变：读 {#0} 次，写 {#1} 次。', now.reads, now.writes);
    if (now.reads === old.reads) return T('读内存还是 {#0} 次，写内存从 {#1} 次变成 {#2} 次。', now.reads, old.writes, now.writes);
    return now.writes === old.writes
      ? T('读内存从 {#0} 次变成 {#1} 次，写内存还是 {#2} 次。', old.reads, now.reads, now.writes)
      : T('读内存从 {#0} 次变成 {#1} 次，写内存从 {#2} 次变成 {#3} 次。', old.reads, now.reads, old.writes, now.writes);
  };
  const hoisted = (version: MsVersion) => {
    const lines = [...new Set(sites.filter((site) => called[site.fn] && compiled[version].fates[site.id].kind === 'hoisted').map((site) => site.line))];
    return lines.length > 0 && T('第 {#0} 行有读操作提到了循环外面。', join(lines));
  };
  const checks = compiled.dse.checks.filter((check) => called[sites[check.site].fn]);
  const removed = sites.filter((site) => called[site.fn] && site.write && compiled.dse.fates[site.id].kind === 'removed');
  const guarded = checks.filter((check) => check.dead && check.mayFail);
  const walkFrame = (rule: 'walk' | 'phi', opening: string): MsFrame => {
    const query = firstQuery(analysis, rule);
    return { kind: 'walk', rule, message: sentences([opening, query ? walkMessage(analysis, query, rule) : T('这段程序没有读内存的指令。')]) };
  };
  const crossed = inUse.filter((query) => query.walks.phi.result !== query.walks.walk.result).length;
  const wrong = runs.oneEdge;
  return [
    {
      kind: 'accesses',
      message: sentences([
        T('全局变量放在内存里，形参、局部变量和临时值放在寄存器里。先找出哪些指令碰内存：写的 {#0} 条，读的 {#1} 条。', defs, inUse.length),
        calls.length > 0 && (quiet ? T('调用有 {#0} 处，其中 {#1} 处调用的函数不写内存，不算写。', calls.length, quiet) : T('调用有 {#0} 处，调用的函数都可能写内存，每处算一次写。', calls.length)),
      ]),
    },
    {
      kind: 'number',
      message: sentences([
        T('把整块内存当成一个变量，像实验 13 那样编版本号：每次写都产生一个新版本，读只记下自己看到的是哪个版本。'),
        phis ? T('几条路带着不同的版本汇合时，放一个 φ。这里有 {#0} 个新版本来自写，{#1} 个来自 φ。', defs, phis) : T('这里有 {#0} 个新版本来自写，没有哪个汇合处需要 φ。', defs),
        T('要是每个变量各编一份，要 {#0} 个来自写的版本和 {#1} 个 φ。', sum(split.map((item) => item.defs)), sum(split.map((item) => item.phis))),
      ]),
    },
    {
      kind: 'version', version: 'version',
      message: sentences([
        T('只比版本号：两次读的地址相同、看到的版本也相同，中间就没有任何写，值一定一样。刚写进去的值，下一次读同一个地址也可以直接用。'),
        hoisted('version'),
        saved('version', 'plain'),
      ]),
    },
    walkFrame('walk', T('版本号变了，不等于这个变量变了：新版本可能是写别的变量产生的。于是从读看到的版本往回走，每碰到一次写，就问实验 47 的别名分析：它可能改到我要读的地址吗？')),
    {
      kind: 'version', version: 'walk',
      message: sentences([T('用往回走找到的版本代替读看到的版本，再比地址和版本。'), hoisted('walk'), saved('walk', 'version')]),
    },
    walkFrame('phi', T('走到 φ，就顺着每条进来的边分别往上找；绕了一圈又回到同一个 φ 的边不算。几条边找到同一个版本，就说明这几条路上都没有改过它。')),
    {
      kind: 'version', version: 'phi',
      message: sentences([
        crossed ? T('有 {#0} 处读能穿过 φ，找到更早的版本。', crossed) : T('这段程序没有哪处读能穿过 φ。'),
        hoisted('phi'),
        saved('phi', 'walk'),
      ]),
    },
    {
      kind: 'stores',
      message: sentences([
        T('同一条链也可以往下走：从一次写出发，看谁用了它产生的版本。每条路都先碰到对同一个地址的另一次写，或者走到程序结束，都没有人读，这次写就没有用。'),
        checks.length ? T('问了 {#0} 次写，其中 {#1} 次没有人读。', checks.length, checks.filter((check) => check.dead).length) : T('这段程序没有写内存的指令。'),
        guarded.length > 0 && T('有 {#0} 次的指针可能是 null，删掉会漏报错误，所以留着。', guarded.length),
      ]),
    },
    {
      kind: 'version', version: 'dse',
      message: sentences([
        removed.length ? T('删掉了 {#0} 次写：第 {#1} 行。', removed.length, join([...new Set(removed.map((site) => site.line))])) : T('没有能删的写。'),
        saved('dse', 'phi'),
      ]),
    },
    {
      kind: 'version', version: 'oneEdge',
      message: sentences([
        T('故意写错：走到 φ 只看第一条进来的边。循环开头的第一条边是第一次进来，转完一圈回来的那条边就漏掉了，循环里的写也跟着漏掉。'),
        wrong.stale
          ? T('这样用了 {#0} 次旧值。', wrong.stale)
          : wrong.limit
            ? T('结果程序停不下来了。')
            : audit.late.oneEdge
              ? T('按这种走法，有 {#0} 次读找到的版本太旧；这次碰巧没有因此用错值。', audit.late.oneEdge)
              : T('这次没有出错：没有哪次读因此找到太旧的版本。'),
        verdicts.oneEdge !== 'limit' && T('和参考执行相比：{#0}。', verdicts.oneEdge === 'same' ? T('输出相同') : verdicts.oneEdge === 'lucky' ? T('输出碰巧相同，但用过旧值') : T('结果不同')),
      ]),
    },
    {
      kind: 'compare',
      message: reference.limit
        ? T('这段程序超过了本页的上限，各版本的输出没有比较：{#0}', reference.limit)
        : sentences([
            T('对照：{#0} 个正确的版本里，{#1} 个和参考执行的输出相同。', MS_CORRECT.length, MS_CORRECT.filter((version) => verdicts[version] === 'same').length),
            T('读内存依次是 {#0}、{#1}、{#2}、{#3}、{#4} 次，写内存依次是 {#5}、{#6}、{#7}、{#8}、{#9} 次。', ...MS_CORRECT.map((version) => runs[version].reads), ...MS_CORRECT.map((version) => runs[version].writes)),
            inUse.length > 0 && T('给 {#0} 处读找答案，沿版本链一共看 {#1} 个版本；没有版本号、一条条指令往回找，要看 {#2} 条指令。', inUse.length, looked('phi'), sum(inUse.map((query) => query.scanned))),
            audit.reads > 0 && !audit.late.phi && T('执行时还核对了 {#0} 次读：真正最后一次改它的写，没有一次比“穿过 φ”找到的版本更晚。', audit.reads),
          ]),
    },
  ];
}

export function analyzeMemssa(source: string) {
  try {
    return { ok: true as const, analysis: analyzeMemssaProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
