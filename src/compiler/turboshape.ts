import type { TfObject, TfSmi, TfValue } from './turbolang';

// Lab 94: hidden classes (V8 calls them maps) of the objects a program writes out, and what an inline cache notes down
// about them. A map says which properties an object has, in which order, and what each of them can hold.

/** How a property is kept: a small integer, a number in a box of its own, some object, or anything. */
export type TfFieldRep = 'Smi' | 'Double' | 'HeapObject' | 'Tagged';
export interface TfMap {
  id: string;
  names: string[];
  reps: TfFieldRep[];
  /** Out of use: no new object gets this one any more. */
  dead?: boolean;
  /** An object that had another map has been given this one. */
  target?: boolean;
}
/** What creating one object did to a map. */
export interface TfWiden { map: string; field: string; from: TfFieldRep; to: TfFieldRep; /** Set when the map is out of use from now on. */ dead?: boolean; /** The map that the object got in its place. */ next?: string }

const isSmall = (value: number, smi: TfSmi) => Number.isInteger(value) && !Object.is(value, -0) && value >= -(2 ** (smi - 1)) && value < 2 ** (smi - 1);
export const tfFieldRep = (value: TfValue, smi: TfSmi): TfFieldRep => (typeof value !== 'number' ? 'HeapObject' : isSmall(value, smi) ? 'Smi' : 'Double');
/** What a property can hold once it has held both. */
const widen = (a: TfFieldRep, b: TfFieldRep): TfFieldRep => (a === b ? a : (a === 'Smi' && b === 'Double') || (a === 'Double' && b === 'Smi') ? 'Double' : 'Tagged');

/** One property behind another: the way from the empty object to a map. Maps that begin alike share these. */
interface Step { field: string; rep: TfFieldRep; next: Map<string, Step>; map?: Live }
class Live implements TfMap {
  dead?: boolean;
  constructor(readonly id: string, readonly path: Step[]) {}
  target?: boolean;
  get names() { return this.path.map((step) => step.field); }
  get reps() { return this.path.map((step) => step.rep); }
}
const mapsFrom = (step: Step): Live[] => [...(step.map ? [step.map] : []), ...[...step.next.values()].flatMap(mapsFrom)];

export class TfMaps {
  readonly list: Live[] = [];
  /** V8 starts from another empty object for each number of properties written out. */
  private readonly roots = new Map<number, Step>();
  constructor(readonly smi: TfSmi) {}
  get(id: string): TfMap { return this.list.find((map) => map.id === id)!; }
  /** The map that is in use where this one was seen, if there is one that can hold as much. */
  current(id: string): TfMap | undefined {
    const map = this.get(id) as Live;
    if (!map.dead) return map;
    let at = this.roots.get(map.path.length);
    for (const { field, rep } of map.path) {
      at = at?.next.get(field);
      if (!at || widen(at.rep, rep) !== at.rep) return undefined;
    }
    return at?.map;
  }
  /** Goes from property to property; objects written out with the same names in the same order share a map. */
  private follow(names: string[], reps: TfFieldRep[], boxed: boolean): { map: Live; changes: TfWiden[] } {
    const changes: TfWiden[] = [];
    if (!this.roots.has(names.length)) this.roots.set(names.length, { field: '', rep: 'Tagged', next: new Map() });
    let at = this.roots.get(names.length)!;
    const path: Step[] = [];
    names.forEach((field, index) => {
      const rep = reps[index];
      let step = at.next.get(field);
      const from = step?.rep;
      // A number that already has a box of its own fits where any object fits.
      const to = from === undefined || (boxed && from === 'HeapObject' && rep === 'Double') ? from ?? rep : widen(from, rep);
      if (step && from !== to) {
        // A number needs a box that objects with a small integer do not have: neither this map nor the ones that go on from here can be used any longer.
        const dead = from === 'Smi' && to === 'Double';
        changes.push(...mapsFrom(step).map((map): TfWiden => ({ map: map.id, field, from: from!, to, ...(dead && { dead }) })));
        if (dead) { mapsFrom(step).forEach((map) => { map.dead = true; }); step = undefined; } else step.rep = to;
      }
      if (!step) at.next.set(field, step = { field, rep: to, next: new Map() });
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
    const { map: next } = this.follow(map.names, map.reps, false);
    next.target = true;
    return next;
  }
  copy(): TfMap[] { return this.list.map(({ id, names, reps, dead }) => ({ id, names, reps, ...(dead && { dead }) })); }
}

/** What an inline cache has seen: up to four maps, or too many to keep. */
export interface TfCache { maps: string[]; many: boolean }
export const TF_CACHE = 4;
export function tfCacheAdd(before: TfCache | undefined, map: string, maps: TfMaps): TfCache {
  if (!before) return { maps: [map], many: false };
  if (before.many || before.maps.includes(map)) return before;
  // Maps that are out of use stay in the list, but do not count.
  const valid = before.maps.filter((id) => !maps.get(id).dead).length;
  return valid >= TF_CACHE ? { maps: [], many: true } : { maps: valid ? [...before.maps, map] : [map], many: false };
}
export const tfCacheText = (cache: TfCache) => (cache.many ? 'megamorphic' : cache.maps.join(', '));

/** Maps that can be read in the same way; `index` is missing where they do not have the property. */
export interface TfAccess { maps: string[]; index?: number; rep?: TfFieldRep; /** Tells apart properties that came about in different ways. */ owner?: object }
/** The different ways of reading one property, in the order V8 tries them. */
export function tfAccesses(list: string[], field: string, maps: TfMaps): TfAccess[] {
  const ways = list.map((id): TfAccess => {
    const map = maps.get(id);
    const index = map.names.indexOf(field);
    return index < 0 ? { maps: [id] } : { maps: [id], index, rep: map.reps[index], owner: maps.owner(id, index) };
  });
  // A way joins a later one that finds the property in the same place.
  return ways.filter((item, place) => {
    const other = ways.slice(place + 1).find((next) => next.index === item.index && (next.rep === item.rep || (next.rep !== 'Double' && item.rep !== 'Double')));
    if (!other) return true;
    other.maps.push(...item.maps.filter((map) => !other.maps.includes(map)));
    if (other.rep !== item.rep) other.rep = 'Tagged';
    return false;
  });
}
