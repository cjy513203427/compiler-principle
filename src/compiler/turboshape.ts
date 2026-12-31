import type { TfSmi, TfValue } from './turbolang';

// Lab 94: hidden classes (V8 calls them maps) of the objects a program writes out, and what an inline cache notes down
// about them. A map says which properties an object has, in which order, and what each of them can hold.

/** How a property is kept: a small integer, a number in a box of its own, some object, or anything. */
export type TfFieldRep = 'Smi' | 'Double' | 'HeapObject' | 'Tagged';
export interface TfMap {
  id: string;
  names: string[];
  reps: TfFieldRep[];
  /** For a property that has held only objects with one map, and that map did not change then: which one it is. */
  kinds: (string | undefined)[];
  /** Whether a property has been written since the object was made. V8 calls the others constant. */
  written: boolean[];
  /** Out of use: no new object gets this one any more. */
  dead?: boolean;
  /** An object that had another map has been given this one. */
  target?: boolean;
  /** How many properties have their place inside the object. The others are in an array of their own, the property array. */
  room: number;
  /** An object with this map has got a property more, and with it another map. V8 calls the others stable. */
  left?: boolean;
  /** The class whose constructor made the objects. */
  of?: string;
  /** The map that objects have before the last property is added, if that has happened. */
  from?: string;
}
/** How many properties V8 leaves room for in `{}`; in any other literal there is room for those written out. So `{}` starts like a literal with four properties. */
const ROOM = 4;
/** An object of a class has some room more than its constructor needs. V8 watches the first objects, and takes away what none of them has used. */
const SPARE = 8;
const WATCHED = 7;
/** What V8 expects of a class without a constructor. */
const EXPECTED = 2;
/** By how many places a property array grows. */
export const TF_GROWS = 3;
/** The places of the property array that objects with a map have. */
export const tfArraySize = ({ names, room }: Pick<TfMap, 'names' | 'room'>) => Math.max(0, Math.ceil((names.length - room) / TF_GROWS)) * TF_GROWS;
/** Whether an object with this map has a place left for one more property. */
export const tfHasRoom = (map: Pick<TfMap, 'names' | 'room'>) => map.names.length < map.room + tfArraySize(map);
/** What creating an object, or writing a property, did to a map. */
export interface TfWiden { map: string; field: string; from: TfFieldRep; to: TfFieldRep; /** The property has held only objects with this map until now. */ kind?: string; /** The property counted as constant until now. */ written?: boolean; /** Set when the map is out of use from now on. */ dead?: boolean; /** The map that the object got in its place. */ next?: string; /** Until now, no object with this map had ever got another one. Nothing is said about a property then. */ left?: boolean; /** A method of a class was replaced by this function; `map` is the prototype. */ method?: string }
/** A method of a class: the function that stands in the prototype now, and whether it was ever replaced. */
export interface TfMethodSlot { fn: string; written: boolean }
/** The prototype of a class at some moment. */
export interface TfPrototype { of: string; methods: [string, TfMethodSlot][] }
/** What a value needs of a property: `kind` is the map of an object, as long as no object has ever left it. */
export interface TfHolds { rep: TfFieldRep; kind?: string; /** The map of the object, whatever has become of others with it. */ map?: string }

/** An object at some moment: its map, and what its properties hold. */
export interface TfThing { map: string; /** Its class. */ of?: string; fields: [string, TfSlot][] }
export interface TfSlot { value: TfValue | TfThing; heap?: boolean; loose?: boolean }
export const tfIsThing = (value: TfValue | TfThing): value is TfThing => typeof value === 'object' && value !== null;

const isSmall = (value: number, smi: TfSmi) => Number.isInteger(value) && !Object.is(value, -0) && value >= -(2 ** (smi - 1)) && value < 2 ** (smi - 1);
export const tfFieldRep = (value: TfValue, smi: TfSmi): TfFieldRep => (typeof value !== 'number' ? 'HeapObject' : isSmall(value, smi) ? 'Smi' : 'Double');
/** What a property can hold once it has held both. */
const widen = (a: TfFieldRep, b: TfFieldRep): TfFieldRep => (a === b ? a : (a === 'Smi' && b === 'Double') || (a === 'Double' && b === 'Smi') ? 'Double' : 'Tagged');

/** One property behind another: the way from the empty object to a map. Maps that begin alike share these. */
interface Step { field: string; rep: TfFieldRep; kind?: string; written: boolean; next: Map<string, Step>; map?: Live }
/** The empty object that a literal, or a constructor, starts from. */
interface Root extends Step { /** How many properties have a place inside the object. */ room: number; of?: string; /** How many objects of the class there are. */ made: number }
class Live implements TfMap {
  dead?: boolean;
  constructor(readonly id: string, readonly path: Step[], /** Maps that start from different ones are never the same. */ readonly root: Root) {}
  target?: boolean;
  left?: boolean;
  from?: string;
  get room() { return this.root.room; }
  get of() { return this.root.of; }
  get names() { return this.path.map((step) => step.field); }
  get reps() { return this.path.map((step) => step.rep); }
  get kinds() { return this.path.map((step) => step.kind); }
  get written() { return this.path.map((step) => step.written); }
  get holds(): TfHolds[] { return this.path.map(({ rep, kind }) => ({ rep, kind })); }
}
const mapsFrom = (step: Step): Live[] => [...(step.map ? [step.map] : []), ...[...step.next.values()].flatMap(mapsFrom)];

export class TfMaps {
  readonly list: Live[] = [];
  /** V8 starts from another empty object for each number of properties written out, and for each class. */
  private readonly roots = new Map<number | string, Root>();
  /** The maps that are no longer stable since somebody asked. */
  private moved: Live[] = [];
  /** What accesses that have seen too many maps share: whether it is known for a map how to read or write a property, and for a write, what the property could hold then, or which map the object gets with a new property. V8 calls these tables stub caches. */
  readonly stubs = { load: new Map<string, TfFieldRep | undefined>(), store: new Map<string, TfFieldRep | undefined>(), add: new Map<string, string>() };
  private classes = new Map<string, Map<string, TfMethodSlot>>();
  /** How often the methods of a class have been replaced. What an inline cache knows about a prototype counts only as long as this stays the same. */
  private turns = new Map<string, number>();
  constructor(readonly smi: TfSmi) {}
  stub(kind: 'load' | 'store', id: string, field: string, rep?: TfFieldRep, next?: string) {
    const map = this.get(id);
    if (next) this.stubs.add.set(`${id}.${field}`, next); else this.stubs[kind].set(`${id}.${field}`, rep ?? map.reps[map.names.indexOf(field)]);
  }
  get(id: string): TfMap { return this.list.find((map) => map.id === id)!; }
  /** The map that is in use where this one was seen, if there is one that can hold as much. */
  current(id: string): TfMap | undefined {
    const map = this.get(id) as Live;
    if (!map.dead) return map;
    let at: Step | undefined = map.root;
    const path: Step[] = [];
    for (const { field, rep, kind, written } of map.path) {
      at = at?.next.get(field);
      if (at) path.push(at);
      // Where the property counts as constant, nothing that has been written fits.
      if (!at || widen(at.rep, rep) !== at.rep || (written && !at.written) || (at.kind && at.kind !== kind)) return undefined;
    }
    return at && this.at(at, path, map.root);
  }
  /** Goes from property to property; objects written out with the same names in the same order share a map, and those that get the same property next share the next one. */
  private follow(root: Root, names: string[], holds: TfHolds[], boxed: boolean, written: boolean[] = []): { map: Live; changes: TfWiden[] } {
    const { at, path, changes } = this.walk(root, names, holds, boxed, written);
    const made = this.at(at, path, root);
    for (const change of changes) if (change.dead && this.get(change.map).names.join() === names.join()) change.next = made.id;
    return { map: made, changes: [...changes, ...this.leaves()] };
  }
  private walk(root: Root, names: string[], holds: TfHolds[], boxed: boolean, written: boolean[]): { at: Step; path: Step[]; changes: TfWiden[] } {
    const changes: TfWiden[] = [];
    let at: Step = root;
    /** Behind a map that has just gone out of use: what was known there of the properties to come. An object that is there
     * already takes it over; one that is only being made starts afresh. */
    let old: Step | undefined;
    const path: Step[] = [];
    names.forEach((field, index) => {
      const { map: mine = holds[index].kind, ...own } = holds[index];
      let step = at.next.get(field);
      old = old?.next.get(field);
      const rep = old ? widen(old.rep, own.rep) : own.rep;
      const kind = !old || old.kind === own.kind ? own.kind : undefined;
      const from = step?.rep;
      // A number that already has a box of its own fits where any object fits.
      const sits = boxed && !!step && from === 'HeapObject' && !step.kind && rep === 'Double';
      const to = from === undefined || sits ? from ?? rep : widen(from, rep);
      const opened = !!written[index] || !!step?.written || !!old?.written;
      const dead = from === 'Smi' && to === 'Double';
      // A map that goes out of use at the same time keeps what it says about the property.
      if (step && opened && !step.written && !dead) {
        changes.push(...mapsFrom(step).map((map): TfWiden => ({ map: map.id, field, from: from!, to: from!, written: true })));
        step.written = true;
      }
      if (step && from !== to) {
        // A number needs a box that objects with a small integer do not have: neither this map nor the ones that go on from here can be used any longer.
        changes.push(...mapsFrom(step).map((map): TfWiden => ({ map: map.id, field, from: from!, to, ...(step!.kind && { kind: step!.kind }), ...(dead && { dead }) })));
        if (dead) { mapsFrom(step).forEach((map) => { map.dead = true; }); if (!boxed) old = step; step = undefined; } else { step.rep = to; step.kind = undefined; }
      } else if (step?.kind && step.kind !== mine) {
        // Objects with another map come in, or some that have changed theirs: from now on it can be any object.
        changes.push(...mapsFrom(step).map((map): TfWiden => ({ map: map.id, field, from: from!, to, kind: step!.kind })));
        step.kind = undefined;
      }
      if (!step) at.next.set(field, step = { field, rep: to, ...(to === 'HeapObject' && kind && { kind }), written: opened, next: new Map() });
      path.push(at = step);
    });
    return { at, path, changes };
  }
  private at(step: Step, path: Step[], root: Root): Live {
    if (!step.map) {
      this.list.push(step.map = new Live(`M${this.list.length + 1}`, path, root));
      const before = path.at(-2) ?? root;
      if (before !== step && before.map) step.map.from = before.map.id;
      // `{}` is written in so many places that objects have long left its map.
      if (!path.length && !root.of) step.map.left = true;
      // A map from which another one goes on does not count as stable, even if no object has gone that way.
      if (before !== step && before.map) this.leave(before.map);
      if ([...step.next.values()].some(({ map }) => map)) step.map.left = true;
    }
    return step.map;
  }
  private leave(map: Live) { if (!map.left) this.moved.push(map); map.left = true; }
  /** What has become of maps that were stable. */
  leaves(): TfWiden[] { return this.moved.splice(0).map(({ id }) => ({ map: id, field: '', from: 'Tagged', to: 'Tagged', left: true })); }
  /** What an object needs of the property that holds it. */
  holds(id: string): TfHolds { const map = this.get(id); return { rep: 'HeapObject', map: id, ...(!map.left && !map.dead && { kind: id }) }; }
  owner(id: string, index: number): object { return (this.get(id) as Live).path[index]; }
  private root(size: number): Root {
    if (!this.roots.has(size)) this.roots.set(size, { field: '', rep: 'Tagged', written: false, next: new Map(), room: size, made: 0 });
    return this.roots.get(size)!;
  }
  /** A literal with another one inside is made property by property: these are there already when the one inside is made. */
  begin(names: string[], holds: TfHolds[], size: number): { holds: TfHolds[]; changes: TfWiden[] } {
    const { path, changes } = this.walk(this.root(size), names, holds, true, []);
    return { holds: path.map(({ rep, kind }) => ({ rep, kind })), changes };
  }
  create(names: string[], holds: TfHolds[], of?: string): { map: TfMap; changes: TfWiden[] } {
    return this.follow(of === undefined ? this.root(names.length || ROOM) : this.another(of, names.length), names, holds, true);
  }
  private rootOf(of: string, size: number): Root {
    if (!this.roots.has(of)) this.roots.set(of, { field: '', rep: 'Tagged', written: false, next: new Map(), room: (size || EXPECTED) + SPARE, of, made: 0 });
    return this.roots.get(of)!;
  }
  /** One more object of a class; its constructor writes `size` properties. */
  private another(of: string, size: number): Root {
    const root = this.rootOf(of, size);
    if (++root.made === WATCHED) this.trim(of, size);
    return root;
  }
  /** What a new object of a class looks like before its constructor has written anything. With `counted` the interpreter makes one. */
  born(of: string, size: number, counted = true): TfMap { return this.follow(counted ? this.another(of, size) : this.rootOf(of, size), [], [], true).map; }
  /** How many properties an object of a class has a place for, going by all objects so far. */
  fitting(of: string, size: number): number { const root = this.rootOf(of, size); return Math.min(root.room, Math.max(0, ...this.list.filter((map) => map.root === root).map((map) => map.names.length))); }
  /** From now on objects of the class get no more room than that. */
  trim(of: string, size: number) { this.rootOf(of, size).room = this.fitting(of, size); }
  /** The map that an object with a map out of use gets once somebody looks at it. */
  update(id: string): TfMap {
    const map = this.get(id) as Live;
    if (!map.dead) return map;
    const { map: next } = this.follow(map.root, map.names, map.holds, false, map.written);
    next.target = true;
    return next;
  }
  /** A property gets a new value: from now on it is not constant, and it may have to hold more than before. `fits` says
   * whether the value can be stored as it is; `rep` is what would be chosen for it alone. */
  write(id: string, field: string, holds: TfHolds, fits: boolean): { map: TfMap; changes: TfWiden[] } {
    const map = this.get(id) as Live;
    const index = map.names.indexOf(field);
    if (fits && map.path[index].written) return { map, changes: [] };
    const { map: next, changes } = this.follow(map.root, map.names, map.holds.map((item, place) => (place === index ? holds : item)), false, map.written.map((item, place) => item || place === index));
    return { map: next, changes };
  }
  /** The map that objects with this one get when they get this property, if that has happened before. */
  after(id: string, field: string): TfMap | undefined {
    const map = this.get(id) as Live;
    const step = (map.path.at(-1) ?? map.root).next.get(field);
    return step && this.at(step, [...map.path, step], map.root);
  }
  /** An object gets a property it does not have, and with it another map. `holds` is what would be chosen for the value alone,
   * `fits` whether what others have stored there is enough. */
  add(id: string, field: string, holds: TfHolds, fits: (holds: TfHolds) => boolean): { map: TfMap; changes: TfWiden[] } {
    const map = this.get(id) as Live;
    const there = this.after(id, field);
    const { map: next, changes } = there && fits((there as Live).holds.at(-1)!) ? { map: there as Live, changes: [] } : this.follow(map.root, [...map.names, field], [...map.holds, holds], false, map.written);
    this.leave(map);
    return { map: next, changes: [...changes, ...this.leaves()] };
  }
  /** Puts a method into the prototype of a class, or another one in its place. */
  define(of: string, method: string, fn: string): TfWiden[] {
    const list = this.classes.get(of) ?? new Map<string, TfMethodSlot>();
    this.classes.set(of, list);
    const before = list.get(method);
    list.set(method, { fn, written: !!before });
    if (before) this.turns.set(of, this.turn(of) + 1);
    return before ? [{ map: `${of}.prototype`, field: method, from: 'HeapObject', to: 'HeapObject', method: fn, ...(!before.written && { written: true }) }] : [];
  }
  method(of: string | undefined, method: string) { return of === undefined ? undefined : this.classes.get(of)?.get(method); }
  turn(of: string) { return this.turns.get(of) ?? 0; }
  /** The methods of a class, in the order in which they stand in the prototype. */
  get prototypes(): TfPrototype[] { return [...this.classes].map(([of, list]) => ({ of, methods: [...list].map(([name, slot]) => [name, { ...slot }]) })); }
  methodsOf(of: string) { return [...(this.classes.get(of)?.keys() ?? [])]; }
  copy(): TfMap[] { return this.list.map(({ id, names, reps, kinds, written, dead, left, room, of, from }) => ({ id, names, reps, kinds, written, room, ...(dead && { dead }), ...(left && { left }), ...(of && { of }), ...(from && { from }) })); }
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
      if (!lives.has(from)) { const to = new Live(from.id, from.path.map(step), step(from.root) as Root); lives.set(from, to); Object.assign(to, { dead: from.dead, target: from.target, left: from.left, from: from.from }); }
      return lives.get(from)!;
    };
    this.roots.forEach((root, size) => made.roots.set(size, step(root) as Root));
    made.list.push(...this.list.map(live));
    this.classes.forEach((list, of) => made.classes.set(of, new Map([...list].map(([method, slot]) => [method, { ...slot }]))));
    this.turns.forEach((turn, of) => made.turns.set(of, turn));
    this.stubs.load.forEach((rep, key) => made.stubs.load.set(key, rep));
    this.stubs.store.forEach((rep, key) => made.stubs.store.set(key, rep));
    this.stubs.add.forEach((next, key) => made.stubs.add.set(key, next));
    return made;
  }
}

/** What an inline cache has seen: up to four maps, or too many to keep. */
export interface TfCache { maps: string[]; many: boolean; /** What the property could hold when each map was noted. The code kept with a map stores nothing else, and expects a number in its box where there was one, even if the property can hold more by now. */ reps?: TfFieldRep[]; /** For maps without the property: the map that an object gets with it. */ next?: Record<string, string>; /** For maps whose objects find the method in their prototype: how often that had changed when the map was noted. */ turns?: Record<string, number> }
export const TF_CACHE = 4;
/** `rep` is given when a write missed: the map may be in the list already, but its code did not take the value. `next` is given when the write has added the property. */
export function tfCacheAdd(before: TfCache | undefined, map: string, maps: TfMaps, rep?: TfFieldRep, next?: string, method = false): TfCache {
  const made = cacheAdd(before, map, maps, rep);
  if (made.many || made === before) return made;
  const { next: old, ...rest } = made;
  if (method) return { ...rest, turns: { ...before?.turns, [map]: maps.turn(maps.get(map).of!) } };
  const all = Object.fromEntries(Object.entries({ ...before?.next, ...(next && { [map]: next }) }).filter(([id]) => made.maps.includes(id) && (id !== map || next)));
  return Object.keys(all).length ? { ...rest, next: all } : rest;
}
function cacheAdd(before: TfCache | undefined, map: string, maps: TfMaps, rep?: TfFieldRep): TfCache {
  const place = before?.maps.indexOf(map) ?? -1;
  if (before && (before.many || (place >= 0 && !rep))) return before;
  // Maps that are out of use stay in the list, but do not count until there are as many of them.
  const valid = before?.maps.filter((id) => id !== map && !maps.get(id).dead).length;
  if (before && before.maps.filter((id) => maps.get(id).dead).length >= TF_CACHE) return { maps: [], many: true };
  if (!before || !valid) return { maps: [map], many: false, ...(rep && { reps: [rep] }) };
  if (place >= 0) return { ...before, reps: before.reps!.map((item, index) => (index === place ? rep! : item)) };
  return valid >= TF_CACHE ? { maps: [], many: true } : { maps: [...before.maps, map], many: false, ...(rep && { reps: [...before.reps!, rep] }) };
}
export const tfCacheText = (cache: TfCache) => (cache.many ? 'megamorphic' : cache.maps.map((id) => (cache.next?.[id] ? `${id} → ${cache.next[id]}` : id)).join(', '));

/** Maps that can be read in the same way; `index` is missing where they do not have the property. `next` is the map an object gets with a write that adds the property. */
export interface TfAccess { maps: string[]; /** How many entries of V8's list are repeated: a map that took the place of another one stands in it twice. */ twice?: number; /** Not the object has it, but the prototype of its class: a method, and whether it was ever replaced. */ method?: { of: string; fn: string; written: boolean }; index?: number; /** The property is in the property array; `index` counts there. */ apart?: boolean; next?: string; rep?: TfFieldRep; /** The property holds only objects with this map. */ kind?: string; /** It holds only objects, and there are several maps. */ kinds?: boolean; written?: boolean; /** For a constant property: tells apart those that came about in different ways. */ owner?: object }
/** The different ways of reading or writing one property, in the order V8 tries them. */
export function tfAccesses(list: string[], field: string, maps: TfMaps, writes = false): TfAccess[] {
  const ways = list.map((id): TfAccess => {
    const next = writes && !maps.get(id).names.includes(field) ? maps.after(id, field) : undefined;
    const map = next ?? maps.get(id);
    const place = map.names.indexOf(field);
    const apart = place >= map.room;
    const method = place < 0 ? maps.method(map.of, field) : undefined;
    // The prototype holds the constructor first, then the methods, all of them outside.
    if (method) return { maps: [id], method: { of: map.of!, ...method }, index: maps.methodsOf(map.of!).indexOf(field) + 1, apart: true, rep: 'HeapObject', written: method.written };
    return place < 0 ? { maps: [id] } : { maps: [id], index: apart ? place - map.room : place, ...(apart && { apart }), ...(next && { next: next.id }), rep: map.reps[place], ...(map.kinds[place] && { kind: map.kinds[place] }), written: map.written[place], owner: map.written[place] ? undefined : maps.owner(map.id, place) };
  });
  // A way joins a later one that finds the property in the same place.
  return ways.filter((item, place) => {
    const other = ways.slice(place + 1).find((next) => next.index === item.index && next.apart === item.apart && next.method?.of === item.method?.of && next.next === item.next && next.written === item.written && (!writes || next.kind === item.kind) && (next.rep === item.rep || (!writes && next.rep !== 'Double' && item.rep !== 'Double')));
    if (!other) return true;
    const fresh = item.maps.filter((map) => !other.maps.includes(map));
    const twice = (other.twice ?? 0) + (item.twice ?? 0) + item.maps.length - fresh.length;
    other.maps.push(...fresh);
    if (twice) other.twice = twice;
    if (other.rep !== item.rep) other.rep = 'Tagged';
    if (other.kind !== item.kind) { if ((other.kind || other.kinds) && (item.kind || item.kinds)) other.kinds = true; else delete other.kinds; delete other.kind; }
    return false;
  });
}
