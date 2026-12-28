import type { TfObject, TfSmi, TfValue } from './turbolang';

// Lab 94: hidden classes (V8 calls them maps) of the objects a program writes out, and what an inline cache notes down
// about them. A map says which properties an object has, in which order, and what each of them can hold.

/** How a property is kept: a small integer, a number in a box of its own, some object, or anything. */
export type TfFieldRep = 'Smi' | 'Double' | 'HeapObject' | 'Tagged';
export interface TfMap {
  id: string;
  names: string[];
  reps: TfFieldRep[];
  /** Whether a property has been written since the object was made. V8 calls the others constant. */
  written: boolean[];
  /** Out of use: no new object gets this one any more. */
  dead?: boolean;
  /** An object that had another map has been given this one. */
  target?: boolean;
}
/** What creating an object, or writing a property, did to a map. */
export interface TfWiden { map: string; field: string; from: TfFieldRep; to: TfFieldRep; /** The property counted as constant until now. */ written?: boolean; /** Set when the map is out of use from now on. */ dead?: boolean; /** The map that the object got in its place. */ next?: string }

/** An object at some moment: its map, and what its properties hold. */
export interface TfThing { map: string; fields: [string, { value: TfValue; heap?: boolean }][] }

const isSmall = (value: number, smi: TfSmi) => Number.isInteger(value) && !Object.is(value, -0) && value >= -(2 ** (smi - 1)) && value < 2 ** (smi - 1);
export const tfFieldRep = (value: TfValue, smi: TfSmi): TfFieldRep => (typeof value !== 'number' ? 'HeapObject' : isSmall(value, smi) ? 'Smi' : 'Double');
/** What a property can hold once it has held both. */
const widen = (a: TfFieldRep, b: TfFieldRep): TfFieldRep => (a === b ? a : (a === 'Smi' && b === 'Double') || (a === 'Double' && b === 'Smi') ? 'Double' : 'Tagged');

/** One property behind another: the way from the empty object to a map. Maps that begin alike share these. */
interface Step { field: string; rep: TfFieldRep; written: boolean; next: Map<string, Step>; map?: Live }
class Live implements TfMap {
  dead?: boolean;
  constructor(readonly id: string, readonly path: Step[]) {}
  target?: boolean;
  get names() { return this.path.map((step) => step.field); }
  get reps() { return this.path.map((step) => step.rep); }
  get written() { return this.path.map((step) => step.written); }
}
const mapsFrom = (step: Step): Live[] => [...(step.map ? [step.map] : []), ...[...step.next.values()].flatMap(mapsFrom)];

export class TfMaps {
  readonly list: Live[] = [];
  /** V8 starts from another empty object for each number of properties written out. */
  private readonly roots = new Map<number, Step>();
  /** What accesses that have seen too many maps share: whether it is known for a map how to read or write a property, and for a write, what the property could hold then. V8 calls these tables stub caches. */
  readonly stubs = { load: new Map<string, TfFieldRep | undefined>(), store: new Map<string, TfFieldRep | undefined>() };
  constructor(readonly smi: TfSmi) {}
  stub(kind: 'load' | 'store', id: string, field: string, rep?: TfFieldRep) { const map = this.get(id); this.stubs[kind].set(`${id}.${field}`, rep ?? map.reps[map.names.indexOf(field)]); }
  get(id: string): TfMap { return this.list.find((map) => map.id === id)!; }
  /** The map that is in use where this one was seen, if there is one that can hold as much. */
  current(id: string): TfMap | undefined {
    const map = this.get(id) as Live;
    if (!map.dead) return map;
    let at = this.roots.get(map.path.length);
    for (const { field, rep, written } of map.path) {
      at = at?.next.get(field);
      // Where the property counts as constant, nothing that has been written fits.
      if (!at || widen(at.rep, rep) !== at.rep || (written && !at.written)) return undefined;
    }
    return at?.map;
  }
  /** Goes from property to property; objects written out with the same names in the same order share a map. */
  private follow(names: string[], reps: TfFieldRep[], boxed: boolean, written: boolean[] = []): { map: Live; changes: TfWiden[] } {
    const changes: TfWiden[] = [];
    if (!this.roots.has(names.length)) this.roots.set(names.length, { field: '', rep: 'Tagged', written: false, next: new Map() });
    let at = this.roots.get(names.length)!;
    const path: Step[] = [];
    names.forEach((field, index) => {
      const rep = reps[index];
      let step = at.next.get(field);
      const from = step?.rep;
      // A number that already has a box of its own fits where any object fits.
      const to = from === undefined || (boxed && from === 'HeapObject' && rep === 'Double') ? from ?? rep : widen(from, rep);
      const opened = !!written[index] || !!step?.written;
      const dead = from === 'Smi' && to === 'Double';
      // A map that goes out of use at the same time keeps what it says about the property.
      if (step && opened && !step.written && !dead) {
        changes.push(...mapsFrom(step).map((map): TfWiden => ({ map: map.id, field, from: from!, to: from!, written: true })));
        step.written = true;
      }
      if (step && from !== to) {
        // A number needs a box that objects with a small integer do not have: neither this map nor the ones that go on from here can be used any longer.
        changes.push(...mapsFrom(step).map((map): TfWiden => ({ map: map.id, field, from: from!, to, ...(dead && { dead }) })));
        if (dead) { mapsFrom(step).forEach((map) => { map.dead = true; }); step = undefined; } else step.rep = to;
      }
      if (!step) at.next.set(field, step = { field, rep: to, written: opened, next: new Map() });
      path.push(at = step);
    });
    if (!at.map) this.list.push(at.map = new Live(`M${this.list.length + 1}`, path));
    const made = at.map;
    for (const change of changes) if (change.dead && this.get(change.map).names.join() === names.join()) change.next = made.id;
    return { map: made, changes };
  }
  owner(id: string, index: number): object { return (this.get(id) as Live).path[index]; }
  create({ fields }: TfObject): { map: TfMap; changes: TfWiden[] } { return this.follow(fields.map(([name]) => name), fields.map(([, value]) => tfFieldRep(value, this.smi)), true); }
  /** The map that an object with a map out of use gets once somebody looks at it. */
  update(id: string): TfMap {
    const map = this.get(id);
    if (!map.dead) return map;
    const { map: next } = this.follow(map.names, map.reps, false, map.written);
    next.target = true;
    return next;
  }
  /** A property gets a new value: from now on it is not constant, and it may have to hold more than before. `fits` says
   * whether the value can be stored as it is; `rep` is what would be chosen for it alone. */
  write(id: string, field: string, rep: TfFieldRep, fits: boolean): { map: TfMap; changes: TfWiden[] } {
    const map = this.get(id) as Live;
    const index = map.names.indexOf(field);
    if (fits && map.path[index].written) return { map, changes: [] };
    const { map: next, changes } = this.follow(map.names, map.reps.map((item, place) => (place === index ? rep : item)), false, map.written.map((item, place) => item || place === index));
    return { map: next, changes };
  }
  copy(): TfMap[] { return this.list.map(({ id, names, reps, written, dead }) => ({ id, names, reps, written, ...(dead && { dead }) })); }
  /** The same maps once more, to try something out. */
  twin(): TfMaps {
    const made = new TfMaps(this.smi);
    const lives = new Map<Live, Live>();
    const steps = new Map<Step, Step>();
    const step = (from: Step): Step => {
      if (steps.has(from)) return steps.get(from)!;
      const to: Step = { ...from, next: new Map(), map: undefined };
      steps.set(from, to);
      from.next.forEach((next, field) => to.next.set(field, step(next)));
      if (from.map) to.map = live(from.map);
      return to;
    };
    const live = (from: Live): Live => {
      if (!lives.has(from)) { const to = new Live(from.id, from.path.map(step)); lives.set(from, to); Object.assign(to, { dead: from.dead, target: from.target }); }
      return lives.get(from)!;
    };
    this.roots.forEach((root, size) => made.roots.set(size, step(root)));
    made.list.push(...this.list.map(live));
    this.stubs.load.forEach((rep, key) => made.stubs.load.set(key, rep));
    this.stubs.store.forEach((rep, key) => made.stubs.store.set(key, rep));
    return made;
  }
}

/** What an inline cache has seen: up to four maps, or too many to keep. */
export interface TfCache { maps: string[]; many: boolean; /** What the property could hold when each map was noted. The code kept with a map stores nothing else, and expects a number in its box where there was one, even if the property can hold more by now. */ reps?: TfFieldRep[] }
export const TF_CACHE = 4;
/** `rep` is given when a write missed: the map may be in the list already, but its code did not take the value. */
export function tfCacheAdd(before: TfCache | undefined, map: string, maps: TfMaps, rep?: TfFieldRep): TfCache {
  const place = before?.maps.indexOf(map) ?? -1;
  if (before && (before.many || (place >= 0 && !rep))) return before;
  // Maps that are out of use stay in the list, but do not count until there are as many of them.
  const valid = before?.maps.filter((id) => id !== map && !maps.get(id).dead).length;
  if (before && before.maps.filter((id) => maps.get(id).dead).length >= TF_CACHE) return { maps: [], many: true };
  if (!before || !valid) return { maps: [map], many: false, ...(rep && { reps: [rep] }) };
  if (place >= 0) return { ...before, reps: before.reps!.map((item, index) => (index === place ? rep! : item)) };
  return valid >= TF_CACHE ? { maps: [], many: true } : { maps: [...before.maps, map], many: false, ...(rep && { reps: [...before.reps!, rep] }) };
}
export const tfCacheText = (cache: TfCache) => (cache.many ? 'megamorphic' : cache.maps.join(', '));

/** Maps that can be read in the same way; `index` is missing where they do not have the property. */
export interface TfAccess { maps: string[]; index?: number; rep?: TfFieldRep; written?: boolean; /** For a constant property: tells apart those that came about in different ways. */ owner?: object }
/** The different ways of reading or writing one property, in the order V8 tries them. */
export function tfAccesses(list: string[], field: string, maps: TfMaps, writes = false): TfAccess[] {
  const ways = list.map((id): TfAccess => {
    const map = maps.get(id);
    const index = map.names.indexOf(field);
    return index < 0 ? { maps: [id] } : { maps: [id], index, rep: map.reps[index], written: map.written[index], owner: map.written[index] ? undefined : maps.owner(id, index) };
  });
  // A way joins a later one that finds the property in the same place.
  return ways.filter((item, place) => {
    const other = ways.slice(place + 1).find((next) => next.index === item.index && next.written === item.written && (next.rep === item.rep || (!writes && next.rep !== 'Double' && item.rep !== 'Double')));
    if (!other) return true;
    other.maps.push(...item.maps.filter((map) => !other.maps.includes(map)));
    if (other.rep !== item.rep) other.rep = 'Tagged';
    return false;
  });
}
