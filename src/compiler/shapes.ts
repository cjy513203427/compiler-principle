import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { parseShapes, referenceHeap, runShapes, SH_LIMITS, ShMemoryError, ShRef, type ShHeap, type ShProgram, type ShResult, type ShSite, type ShSpan, type ShValue } from './shapelang';

// Lab 63: five ways of finding a property. The first keeps a table in every object. The others move the names into a
// hidden class (V8: Map) that objects of the same build share; they differ in what a place in the program remembers
// about the last search: nothing, one hidden class, up to four and then a table for all places (V8's rules), or
// a slot without the hidden class it belongs to, which is wrong on purpose.
// Hidden classes and the states of the places follow V8: a literal starts from a root for its number of properties
// ({} counts as four), and deleting a property turns the object into a table.

export type ShVersionId = 'table' | 'search' | 'one' | 'v8' | 'blind';
export const SH_VERSIONS: ShVersionId[] = ['table', 'search', 'one', 'v8', 'blind'];
export const shVersionName = (id: ShVersionId): string => ({
  table: T('每个对象一张表'),
  search: T('每次都查隐藏类'),
  one: T('记住一种'),
  v8: T('最多记四种'),
  blind: T('记住位置却不核对'),
})[id];
/** V8: max_valid_polymorphic_map_count. */
export const SH_CACHED = 4;
/** V8: an empty literal has room for four properties inside the object. */
export const SH_EMPTY = 4;

/* ------------------------------------------------------------------ memory */

/** Before the first name of a table can be read: where the table is, and how large it is. */
const TABLE_READS = 2;
/** The same for the names of a hidden class. */
const LIST_READS = 2;
/** A table with open addressing: names and values side by side, at most three quarters full. */
class Table {
  private names: (string | null | undefined)[];
  private values: ShValue[];
  private used = 0;
  constructor(size: number) {
    let capacity = 4;
    while (capacity * 3 < size * 4) capacity *= 2;
    this.names = Array<undefined>(capacity).fill(undefined);
    this.values = Array<undefined>(capacity).fill(undefined);
  }
  get cells() { return this.names.length * 2; }
  get entries(): [string, ShValue][] { return this.names.flatMap((name, index) => (name ? [[name, this.values[index]] as [string, ShValue]] : [])); }
  /** Where the name is, or the first free cell, and how many names were read on the way. */
  private probe(name: string): { at: number; found: boolean; reads: number } {
    let hash = 0;
    for (const letter of name) hash = (hash * 31 + letter.charCodeAt(0)) % 65_521;
    for (let reads = 1; ; reads++) {
      const at = (hash + reads - 1) % this.names.length;
      if (this.names[at] === undefined) return { at, found: false, reads };
      if (this.names[at] === name) return { at, found: true, reads };
    }
  }
  get(name: string): { value: ShValue; reads: number } {
    const { at, found, reads } = this.probe(name);
    return found ? { value: this.values[at], reads: reads + 1 } : { value: undefined, reads };
  }
  set(name: string, value: ShValue): number {
    const { at, found, reads } = this.probe(name);
    if (!found && (this.used + 1) * 4 > this.names.length * 3) {
      const entries = this.entries;
      const larger = new Table(entries.length * 2 + 1);
      for (const [key, item] of entries) larger.set(key, item);
      [this.names, this.values, this.used] = [larger.names, larger.values, larger.used];
      return reads + this.set(name, value);
    }
    if (!found) this.used++;
    this.names[at] = name;
    this.values[at] = value;
    return reads;
  }
  remove(name: string): number {
    const { at, found, reads } = this.probe(name);
    // The cell stays taken, or the search for a name behind it would stop too early.
    if (found) [this.names[at], this.values[at]] = [null, undefined];
    return reads;
  }
}

export interface ShShape {
  id: number;
  /** All names, in the order they were added; the position is the slot. */
  names: string[];
  /** How many slots are inside the object; the rest go into an array of their own. */
  reserved: number;
  parent?: number;
  added?: string;
  /** Objects whose names are kept in a table of their own share this one. */
  dictionary?: boolean;
}
export const shShapeName = (shape: Pick<ShShape, 'id' | 'dictionary'>) => (shape.dictionary ? T('字典') : `S${shape.id}`);
export interface ShPlace {
  inside: boolean;
  at: number;
}
const slotOf = (shape: ShShape, place: ShPlace) => (place.inside ? place.at : shape.reserved + place.at);
const placeOf = (shape: ShShape, slot: number): ShPlace => (slot < shape.reserved ? { inside: true, at: slot } : { inside: false, at: slot - shape.reserved });

/** What a place in the program remembers about one hidden class. */
export interface ShEntry {
  shape: ShShape;
  /** The slot; without one the property is not there, or the object is a table. */
  place?: ShPlace;
  /** Writing a new property also gives the object its next hidden class. */
  next?: ShShape;
}
/**
 * Where the names of a hidden class are and how many, then names until the right one is found and its slot;
 * for a new property all names, then the way to the next class.
 */
const searchReads = ({ shape, place, next }: ShEntry) => (
  shape.dictionary ? 0 : LIST_READS + (place && !next ? slotOf(shape, place) + 2 : shape.names.length + (next ? 1 : 0))
);
export type ShState = 'empty' | 'one' | 'several' | 'many';
/** One time a property was read or written, with what the place in the program knew before and after. */
export interface ShAccess {
  site: number;
  object: number;
  entry: ShEntry;
  hit: boolean;
  before: ShState;
  after: ShState;
  /** All cells of memory read, and those of them that fetched the value once it was clear where it is. */
  reads: number;
  fetch: number;
}
export interface ShWord {
  what: 'shape' | 'array' | 'slot' | 'extra' | 'spare' | 'table';
  at?: number;
  name?: string;
  value?: ShValue;
}
/** An object was built or changed its hidden class. */
export interface ShChange {
  kind: 'create' | 'add' | 'delete';
  object: number;
  /** Where the object was built, and the place in the program that changed it. */
  at: ShSpan;
  site?: number;
  name?: string;
  from?: ShShape;
  to: ShShape;
  /** Whether this hidden class was made just now. */
  fresh: boolean;
  /** How many hidden classes there are after this step. */
  known: number;
  words: ShWord[];
}

class TableHeap implements ShHeap {
  private tables = new Map<number, Table>();
  reads = 0;
  searches = 0;
  /** Nothing is remembered, so compiling saves no reading. */
  get compiled() { return this.reads; }
  get cells() { return [...this.tables.values()].reduce((sum, table) => sum + 2 + table.cells, 0); }
  create(ref: ShRef, names: string[], values: ShValue[]) {
    const table = new Table(names.length);
    names.forEach((name, index) => table.set(name, values[index]));
    this.tables.set(ref.id, table);
  }
  get(ref: ShRef, name: string) {
    const { value, reads } = this.tables.get(ref.id)!.get(name);
    this.reads += TABLE_READS + reads;
    this.searches++;
    return value;
  }
  set(ref: ShRef, name: string, value: ShValue) {
    this.reads += TABLE_READS + this.tables.get(ref.id)!.set(name, value);
    this.searches++;
  }
  remove(ref: ShRef, name: string) {
    this.reads += TABLE_READS + this.tables.get(ref.id)!.remove(name);
    this.searches++;
  }
}

interface Cell {
  shape: ShShape;
  inside: ShValue[];
  extra: ShValue[];
  table?: Table;
}
class ShapeHeap implements ShHeap {
  readonly shapes: ShShape[] = [];
  readonly changes: ShChange[] = [];
  readonly accesses: ShAccess[] = [];
  reads = 0;
  /** How often the names of a hidden class or of a table were searched. */
  searches = 0;
  private removing = 0;
  private objects = new Map<number, Cell>();
  private roots = new Map<number, ShShape>();
  private steps = new Map<string, ShShape>();
  private dictionary?: ShShape;
  readonly caches: { state: ShState; entries: ShEntry[] }[];
  /** For places that have seen too many hidden classes: one table for all of them. */
  readonly shared = new Map<string, ShEntry>();
  constructor(program: ShProgram, private policy: Exclude<ShVersionId, 'table'>) {
    this.caches = program.sites.map(() => ({ state: 'empty', entries: [] }));
  }
  get cells() {
    let sum = 0;
    for (const { inside, extra, table } of this.objects.values()) sum += 2 + inside.length + extra.length + (table ? 1 + table.cells : 0);
    // One line per hidden class: the name that was added, its slot, and the hidden class before it.
    sum += this.shapes.filter((shape) => shape.added).length * 3;
    if (this.policy !== 'search') sum += this.caches.reduce((all, { entries }) => all + entries.length * 2, 0) + this.shared.size * 3;
    return sum;
  }
  private make(shape: Omit<ShShape, 'id'>): ShShape {
    const made = { id: this.shapes.length, ...shape };
    this.shapes.push(made);
    return made;
  }
  private step(from: ShShape, name: string): ShShape {
    const key = `${from.id} ${name}`;
    const known = this.steps.get(key);
    if (known) return known;
    const made = this.make({ names: [...from.names, name], reserved: from.reserved, parent: from.id, added: name });
    this.steps.set(key, made);
    return made;
  }
  private words({ shape, inside, extra, table }: Cell): ShWord[] {
    if (table) return [{ what: 'shape' }, { what: 'array' }, ...table.entries.map(([name, value]): ShWord => ({ what: 'table', name, value }))];
    return [
      { what: 'shape' }, { what: 'array' },
      ...inside.map((value, at): ShWord => (at < shape.names.length ? { what: 'slot', at, name: shape.names[at], value } : { what: 'spare', at })),
      ...extra.map((value, at): ShWord => ({ what: 'extra', at, name: shape.names[shape.reserved + at], value })),
    ];
  }
  private changed(change: Omit<ShChange, 'known' | 'words' | 'fresh'>, before: number) {
    this.changes.push({ ...change, fresh: this.shapes.length > before, known: this.shapes.length, words: this.words(this.objects.get(change.object)!) });
  }
  create(ref: ShRef, names: string[], values: ShValue[]) {
    const before = this.shapes.length;
    const reserved = names.length || SH_EMPTY;
    let shape = this.roots.get(reserved);
    if (!shape) this.roots.set(reserved, shape = this.make({ names: [], reserved }));
    for (const name of names) shape = this.step(shape, name);
    this.objects.set(ref.id, { shape, inside: Array.from({ length: reserved }, (_, index) => values[index]), extra: [] });
    this.changed({ kind: 'create', object: ref.id, at: ref.at, to: shape }, before);
  }

  /** What the program would read if it ran once more, with every place compiled from what it remembers now. */
  get compiled(): number {
    return this.accesses.reduce((sum, { site, entry, fetch, reads }) => {
      if (this.policy === 'search') return sum + reads;
      if (this.policy === 'blind') return sum + fetch;
      // The hidden class of the object is read; the one to compare with is a constant in the code, and so is the slot.
      const { state, entries } = this.caches[site];
      if (state === 'many') return sum + 1 + 3 + fetch;
      const known = entries.some((item) => item.shape === entry.shape);
      return sum + 1 + fetch + (known ? 0 : searchReads(entry));
    }, 0) + this.removing;
  }

  /** The long way: read the names of the hidden class one after another. */
  private search(shape: ShShape, name: string, writing: boolean): ShEntry {
    this.searches++;
    if (shape.dictionary) return { shape };
    const slot = shape.names.indexOf(name);
    let entry: ShEntry = { shape };
    if (slot >= 0) entry = { shape, place: placeOf(shape, slot) };
    else if (writing) {
      const next = this.step(shape, name);
      entry = { shape, place: placeOf(next, next.names.length - 1), next };
    }
    this.reads += searchReads(entry);
    return entry;
  }
  /** What to do with this object, from memory if the place in the program has seen its hidden class. */
  private entry(site: number, cell: Cell, name: string, writing: boolean): { entry: ShEntry; hit: boolean } {
    const cache = this.caches[site];
    const { shape } = cell;
    if (this.policy === 'blind') {
      if (cache.entries.length) {
        this.reads++;
        return { entry: cache.entries[0], hit: true };
      }
      this.reads++;
      const entry = this.search(shape, name, writing);
      Object.assign(cache, { state: 'one', entries: [entry] });
      return { entry, hit: false };
    }
    this.reads++;
    if (this.policy === 'search') return { entry: this.search(shape, name, writing), hit: false };
    if (cache.state === 'many') {
      const key = `${shape.id} ${name} ${writing}`;
      const known = this.shared.get(key);
      this.reads += known ? 3 : 2;
      const entry = known ?? this.search(shape, name, writing);
      if (!known) this.shared.set(key, entry);
      return { entry, hit: !!known };
    }
    const at = cache.entries.findIndex((item) => item.shape === shape);
    this.reads += at < 0 ? cache.entries.length : at + 1;
    if (at >= 0) {
      this.reads++;
      return { entry: cache.entries[at], hit: true };
    }
    const entry = this.search(shape, name, writing);
    if (this.policy === 'one' || !cache.entries.length) Object.assign(cache, { state: 'one', entries: [entry] });
    else if (cache.entries.length < SH_CACHED) Object.assign(cache, { state: 'several', entries: [...cache.entries, entry] });
    else {
      for (const item of [...cache.entries, entry]) this.shared.set(`${item.shape.id} ${name} ${writing}`, item);
      Object.assign(cache, { state: 'many', entries: [] });
    }
    return { entry, hit: false };
  }
  private noted<R>(site: number, ref: ShRef, name: string, writing: boolean, act: (cell: Cell, entry: ShEntry) => R): R {
    const cell = this.objects.get(ref.id)!;
    const [start, before] = [this.reads, this.caches[site].state];
    const { entry, hit } = this.entry(site, cell, name, writing);
    const found = this.reads;
    const result = act(cell, entry);
    this.accesses.push({ site, object: ref.id, entry, hit, before, after: this.caches[site].state, reads: this.reads - start, fetch: this.reads - found });
    return result;
  }
  get(ref: ShRef, name: string, site: number) {
    return this.noted(site, ref, name, false, (cell, { shape, place }): ShValue => {
      if (shape.dictionary) {
        if (!cell.table) throw new ShMemoryError(T('这个对象没有自己的表，却到表里去查了。'));
        const { value, reads } = cell.table.get(name);
        this.reads += TABLE_READS + reads;
        return value;
      }
      if (!place) return undefined;
      const row = place.inside ? cell.inside : cell.extra;
      this.reads += place.inside ? 1 : 2;
      if (place.at >= row.length) throw new ShMemoryError(T('读到对象外面去了：这里只有 {#0} 格，却要读第 {#1} 格。', row.length, place.at));
      return row[place.at];
    });
  }
  set(ref: ShRef, name: string, value: ShValue, site: number) {
    const before = this.shapes.length;
    this.noted(site, ref, name, true, (cell, { shape, place, next }) => {
      if (shape.dictionary) {
        if (!cell.table) throw new ShMemoryError(T('这个对象没有自己的表，却到表里去查了。'));
        this.reads += TABLE_READS + cell.table.set(name, value);
        return;
      }
      const row = place!.inside ? cell.inside : cell.extra;
      if (!place!.inside) this.reads++;
      if (place!.at >= row.length + (next && !place!.inside ? 1 : 0)) throw new ShMemoryError(T('写到对象外面去了：这里只有 {#0} 格，却要写第 {#1} 格。', row.length, place!.at));
      row[place!.at] = value;
      if (!next) return;
      const from = cell.shape;
      cell.shape = next;
      this.changed({ kind: 'add', object: ref.id, at: ref.at, site, name, from, to: next }, before);
    });
  }
  remove(ref: ShRef, name: string, site: number) {
    const start = this.reads;
    this.take(ref, name, site);
    this.removing += this.reads - start;
  }
  private take(ref: ShRef, name: string, site: number) {
    const cell = this.objects.get(ref.id)!;
    const before = this.shapes.length;
    this.reads++;
    this.searches++;
    if (cell.table) {
      this.reads += TABLE_READS + cell.table.remove(name);
      return;
    }
    const from = cell.shape;
    const slot = from.names.indexOf(name);
    this.reads += LIST_READS + (slot < 0 ? from.names.length : slot + 1);
    if (slot < 0) return;
    const table = new Table(from.names.length);
    from.names.forEach((item, index) => {
      const place = placeOf(from, index);
      if (index !== slot) table.set(item, (place.inside ? cell.inside : cell.extra)[place.at]);
    });
    this.dictionary ??= this.make({ names: [], reserved: 0, dictionary: true });
    Object.assign(cell, { shape: this.dictionary, inside: [], extra: [], table });
    this.changed({ kind: 'delete', object: ref.id, at: ref.at, site, name, from, to: this.dictionary }, before);
  }
}

/* ---------------------------------------------------------------- analysis */

export interface ShRun {
  id: ShVersionId;
  result: ShResult;
  /** Cells of memory read to find properties and to fetch their values, and the same with compiled code. */
  reads: number;
  compiled: number;
  searches: number;
  /** Cells taken by objects, hidden classes and what the places remember. */
  cells: number;
}
export type ShVerdict = 'same' | 'wrong' | 'limited';
export function shVerdict(run: ShRun, reference: ShResult): ShVerdict {
  if (run.result.limited || reference.limited) return 'limited';
  return run.result.error === reference.error && run.result.output.join('\n') === reference.output.join('\n') ? 'same' : 'wrong';
}
export const shOutput = (result: ShResult) => result.output.join(' ') || T('（没有输出）');

export interface ShFrame {
  kind: 'sites' | 'object' | 'site' | 'code' | 'run' | 'complete';
  /** Which change of an object, or which place in the program. */
  index?: number;
  version?: ShVersionId;
  message: string;
}
export interface ShAnalysis {
  program: ShProgram;
  reference: ShResult;
  runs: ShRun[];
  /** The rest comes from the run that follows V8's rules. */
  shapes: ShShape[];
  changes: ShChange[];
  accesses: ShAccess[];
  caches: { state: ShState; entries: ShEntry[] }[];
  /** The changes and places that have a step of their own. */
  shown: { changes: number[]; sites: number[] };
  hidden: { changes: number; sites: number };
  frames: ShFrame[];
}
const CHANGES = 12;
const SITES = 10;
export const shStateName = (state: ShState) => ({ empty: T('空的'), one: T('一种'), several: T('几种'), many: T('太多') })[state];

/** How many objects have each hidden class after the first changes. */
export function shObjects(changes: ShChange[], count: number): Map<number, number> {
  const current = new Map<number, number>();
  for (const change of changes.slice(0, count)) current.set(change.object, change.to.id);
  const sum = new Map<number, number>();
  for (const id of current.values()) sum.set(id, (sum.get(id) ?? 0) + 1);
  return sum;
}
/** V8 marks addresses with a 1 in the lowest bit; true, false and undefined are objects with an address of their own. */
export const shTag = (word: ShWord): 0 | 1 => (['slot', 'extra', 'table'].includes(word.what) && typeof word.value === 'number' ? 0 : 1);

export function analyzeShapes(source: string): { ok: true; analysis: ShAnalysis } | { ok: false; issue: Diagnostic } {
  try {
    const program = parseShapes(source);
    if (!program.sites.length) throw new CompileError({ stage: 'shapes', message: T('程序里还没有读写属性：先新建一个对象，例如 const p = {x: 1};，再读它的 p.x。'), start: 0, end: source.length });
    const reference = runShapes(program, referenceHeap());
    let followed!: ShapeHeap;
    const runs = SH_VERSIONS.map((id): ShRun => {
      const heap = id === 'table' ? new TableHeap() : new ShapeHeap(program, id);
      const result = runShapes(program, heap);
      if (id === 'v8') followed = heap as ShapeHeap;
      return { id, result, reads: heap.reads, compiled: heap.compiled, searches: heap.searches, cells: heap.cells };
    });
    const { shapes, changes, accesses, caches } = followed;
    // A loop builds the same object again and again: one step for each new combination of hidden classes.
    const seen = new Set<string>();
    const fresh = changes.flatMap((change, index) => {
      const key = `${change.kind} ${change.site ?? `at ${change.at.start}`} ${change.from?.id} ${change.to.id}`;
      return seen.has(key) ? [] : (seen.add(key), [index]);
    });
    const used = program.sites.filter((site) => accesses.some((access) => access.site === site.index)).map((site) => site.index);
    const shown = { changes: fresh.slice(0, CHANGES), sites: used.slice(0, SITES) };
    const analysis: ShAnalysis = {
      program, reference, runs, shapes, changes, accesses, caches, shown,
      hidden: { changes: fresh.length - shown.changes.length, sites: used.length - shown.sites.length }, frames: [],
    };
    analysis.frames = framesOf(analysis);
    return { ok: true, analysis };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}

/** The code an optimizing compiler would write for a place, from what the place has seen. */
export function shCode(site: ShSite, cache: { state: ShState; entries: ShEntry[] }): string[] {
  if (site.kind === 'delete') return [`call delete(o, "${site.name}")`];
  const writing = site.kind === 'set';
  const load = (entry: ShEntry) => {
    if (entry.shape.dictionary) return writing ? `o.table["${site.name}"] = v` : `r = o.table["${site.name}"]`;
    if (!entry.place) return 'r = undefined';
    const cell = `${entry.place.inside ? 'o' : 'o.array'}[${entry.place.at}]`;
    return writing ? `${cell} = v${entry.next ? `; o.shape = ${codeName(entry.next)}` : ''}` : `r = ${cell}`;
  };
  if (cache.state === 'empty') return ['deoptimize'];
  if (cache.state === 'many') return [writing ? `call store(o, "${site.name}", v)` : `r = call load(o, "${site.name}")`];
  if (cache.entries.length === 1) return [`if (o.shape != ${codeName(cache.entries[0].shape)}) deoptimize`, load(cache.entries[0])];
  return [
    ...cache.entries.map((entry, index) => `${index ? 'else ' : ''}if (o.shape == ${codeName(entry.shape)}) ${entry.next ? `{ ${load(entry)} }` : load(entry)}`),
    'else deoptimize',
  ];
}
const codeName = (shape: ShShape) => (shape.dictionary ? 'dictionary' : `S${shape.id}`);

export const shLine = (source: string, at: number) => source.slice(0, at).split('\n').length;
const nameList = (names: string[]) => names.join(T('、'));

function framesOf(analysis: Omit<ShAnalysis, 'frames'>): ShFrame[] {
  const { program, reference, runs, changes, shapes, shown, hidden, accesses, caches } = analysis;
  const frames: ShFrame[] = [{
    kind: 'sites',
    message: T('程序里有 {#0} 处读写属性。写程序时不用说明对象里有什么，所以只看这一行，编译器不知道属性放在第几格。', program.sites.length),
  }];
  shown.changes.forEach((index, place) => {
    const more = hidden.changes && place === shown.changes.length - 1 ? T('后面还有 {#0} 种变化，这里不再列出。', hidden.changes) : '';
    frames.push({ kind: 'object', index, message: sentences([changeMessage(changes[index], program), more]) });
  });
  shown.sites.forEach((index, place) => {
    const more = hidden.sites && place === shown.sites.length - 1 ? T('后面还有 {#0} 处，这里不再列出。', hidden.sites) : '';
    frames.push({ kind: 'site', index, message: sentences([siteMessage(program.sites[index], accesses, caches[index].state), more]) });
  });
  const count = (state: ShState) => program.sites.filter((site) => site.kind !== 'delete' && caches[site.index].state === state).length;
  const [single, several, many] = [count('one'), count('several'), count('many')];
  frames.push({
    kind: 'code',
    message: sentences([
      T('跑热以后，优化编译器照着每一处记下的隐藏类写代码，隐藏类和第几格都成了代码里的常数。'),
      single ? T('只见过一种的有 {#0} 处，核对一次就直接读写。', single) : '',
      several ? T('见过几种的有 {#0} 处，要依次核对。', several) : '',
      many ? T('见过太多种的有 {#0} 处，只好每次调用查找的函数。', many) : '',
    ]),
  });
  for (const run of runs) frames.push({ kind: 'run', version: run.id, message: runMessage(run, reference) });
  const wrong = runs.filter((run) => shVerdict(run, reference) === 'wrong');
  const [table, search, , v8] = runs;
  frames.push({
    kind: 'complete',
    message: reference.limited ? T('程序碰到了本页的上限，五种做法不能互相比较。') : sentences([
      T('编译以后再跑一遍，最多记四种的一版读 {#0} 次内存；每次都查隐藏类要 {#1} 次，每个对象一张表要 {#2} 次。', v8.compiled, search.compiled, table.compiled),
      v8.compiled > table.compiled ? T('有的地方碰到的隐藏类太多，每次都要去查合用的表，这一次反而比每个对象一张表读得多。') : '',
      T('一共用到 {#0} 个隐藏类。', shapes.length),
      wrong.length ? T('结果错了的是“{#0}”。', nameList(wrong.map((run) => shVersionName(run.id)))) : T('这一次不核对也没有出错，因为每一处只碰到一种位置；换一个程序就不一定了。'),
    ]),
  });
  return frames;
}
function changeMessage(change: ShChange, program: ShProgram): string {
  const to = shShapeName(change.to);
  if (change.kind === 'delete') {
    return T('第 {#0} 行删掉了 {#1}。V8 不为删除另做隐藏类，而是让这个对象改用一张自己的表，叫字典模式；所有这样的对象合用一个隐藏类。', program.sites[change.site!].line, change.name!);
  }
  if (change.kind === 'add') {
    const { line } = program.sites[change.site!];
    return change.fresh
      ? T('第 {#0} 行给对象添上 {#1}。从 {#2} 出发还没有走过这一步，于是新做一个隐藏类 {#3}，对象改指到它。', line, change.name!, shShapeName(change.from!), to)
      : T('第 {#0} 行给对象添上 {#1}。从 {#2} 走这一步已经有现成的 {#3}，对象直接改指到它。', line, change.name!, shShapeName(change.from!), to);
  }
  const line = shLine(program.source, change.at.start);
  if (!change.to.names.length) return T('第 {#0} 行新建一个空对象，隐藏类是 {#1}。V8 先给它留 {#2} 格。', line, to, SH_EMPTY);
  return change.fresh
    ? T('第 {#0} 行新建一个对象，属性依次是 {#1}。没有现成的隐藏类，于是一步一步做出 {#2}。', line, nameList(change.to.names), to)
    : T('第 {#0} 行新建一个对象，属性依次是 {#1}。名字和次序都和前面的一样，直接用现成的 {#2}。', line, nameList(change.to.names), to);
}
function siteMessage(site: ShSite, accesses: ShAccess[], state: ShState): string {
  const own = accesses.filter((access) => access.site === site.index);
  const hits = own.filter((access) => access.hit).length;
  const start = site.kind === 'set'
    ? T('第 {#0} 行的 {#1} 一共写了 {#2} 次，其中 {#3} 次用上了记下的位置。', site.line, site.text, own.length, hits)
    : T('第 {#0} 行的 {#1} 一共读了 {#2} 次，其中 {#3} 次用上了记下的位置。', site.line, site.text, own.length, hits);
  const end = {
    empty: '',
    one: T('这里只碰到一种隐藏类，核对一次就知道在第几格。'),
    several: T('这里碰到了几种隐藏类，要一个一个核对。'),
    many: T('这里碰到的隐藏类超过 {#0} 种，V8 不再为它单独记，改用所有地方合用的一张表。', SH_CACHED),
  }[state];
  return sentences([start, end]);
}
function runMessage(run: ShRun, reference: ShResult): string {
  const verdict = shVerdict(run, reference);
  if (verdict === 'limited') return T('程序碰到了本页的上限，没有执行完。');
  switch (run.id) {
    case 'table': return T('名字和值都放在对象自己的表里。每次先读到表在哪里、有多大，再按名字算出位置去找，可能要多看几格；每个对象都要存一遍名字。编译也省不掉这些。');
    case 'search': return T('名字放到隐藏类里，同样的对象合用一份，省了地方。可是每次都要在隐藏类里把名字一个一个比过去，反而更慢。');
    case 'one': return T('每一处记住上一次的隐藏类和位置。下一次先核对隐藏类，相同就直接去那一格；来了另一种，就重新查，再把原来的盖掉。');
    case 'v8': return T('V8 的做法：每一处最多记 {#0} 种，都对不上才去查；超过以后改用所有地方合用的一张表。解释执行时，核对也要读内存；编译以后隐藏类成了代码里的常数，只要读对象的隐藏类和那一格。', SH_CACHED);
    default: return verdict === 'same'
      ? T('只记位置，不核对隐藏类。这一次每一处碰到的位置都一样，侥幸没有出错。')
      : T('只记位置，不核对隐藏类，读得最少。可是来了另一种对象，照旧去读那一格，拿到的就是别的属性。');
  }
}
export { SH_LIMITS };
