import type { Span } from './nulllang';

// What the compiler knows at one place of the program, built like the data flow analysis of Kotlin's K2 compiler:
// facts about variables, facts that hold once a condition is known ("if v3 is true, x is not null"), and names that
// stand for the same value.

/** The four things that can be known about a value. */
export type Outcome = 'true' | 'false' | 'null' | 'some';
/** Something learned about a variable or a property. Both at once can only happen in code that never runs. */
export interface Fact { readonly some: boolean; readonly none: boolean; /** Where it was learned. */ readonly because?: Span }
interface Effect { readonly on: string; readonly is: Outcome; readonly because?: Span; /** Nothing more follows from it. */ readonly last?: boolean }
interface Implication { readonly when: Outcome; readonly then: Effect }

/** Does `given` decide whether the condition `asked` holds? */
function decides(asked: Outcome, given: Outcome): boolean | undefined {
  if (asked === given) return true;
  if (asked === 'some') return given !== 'null';
  if (given === 'some') return asked === 'null' ? false : undefined;
  return false;
}

/**
 * The key of a variable is a number, the key of a property its owner's key and the name: `3`, `3.teacher`. Keys of
 * intermediate results start with `#`; nothing is stored about them except implications.
 */
export class Facts {
  private constructor(private facts: Map<string, Fact>, private implications: Map<string, readonly Implication[]>, private aliases: Map<string, string>, private changes: Map<string, number>) {}
  static readonly start = () => new Facts(new Map(), new Map(), new Map(), new Map());
  fork() { return new Facts(new Map(this.facts), new Map(this.implications), new Map(this.aliases), new Map(this.changes)); }

  /** The key under which facts about this value are kept: aliases are followed, for the owner of a property too. */
  key(name: string): string {
    const dot = name.lastIndexOf('.');
    const own = dot < 0 ? name : `${this.key(name.slice(0, dot))}.${name.slice(dot + 1)}`;
    return this.aliases.get(own) ?? own;
  }
  get(name: string): Fact | undefined { return this.facts.get(this.key(name)); }
  /** All facts, by key. */
  all(): ReadonlyMap<string, Fact> { return this.facts; }
  aliasesOf(key: string): string[] { return [...this.aliases].filter(([, to]) => to === key).map(([from]) => from); }

  private add(key: string, some: boolean, none: boolean, because?: Span) {
    const old = this.facts.get(key);
    if (old && (old.some || !some) && (old.none || !none)) return;
    this.facts.set(key, { some: some || !!old?.some, none: none || !!old?.none, because });
  }
  /** The value `name` turned out to be `is`; everything that follows from it is added too. */
  learn(name: string, is: Outcome, because?: Span): void {
    for (const effect of this.consequences(name, is, because)) {
      if (effect.is === 'some' || effect.is === 'null') this.add(effect.on, effect.is === 'some', effect.is === 'null', effect.because);
      // An "if ..., then ..." whose first part is decided now has done its work.
      const list = effect.last ? undefined : this.implications.get(effect.on);
      if (list) this.implications.set(effect.on, list.filter((one) => decides(one.when, effect.is) === undefined));
    }
  }
  /** What would be known about variables and properties, if `name` turned out to be `is`. */
  consequences(name: string, is: Outcome, because?: Span): Effect[] {
    const queue: Effect[] = [{ on: name.startsWith('#') ? name : this.key(name), is, because }];
    const seen = new Set<string>();
    const result: Effect[] = [];
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (!next.on.startsWith('#')) result.push(next);
      if (next.last || seen.has(`${next.on} ${next.is}`)) continue;
      seen.add(`${next.on} ${next.is}`);
      for (const one of this.implications.get(next.on) ?? []) if (decides(one.when, next.is)) queue.push({ ...one.then, because: one.then.because ?? because });
    }
    return result;
  }
  /** From now on: if `name` turns out to be `when`, then `on` is `is`. */
  imply(name: string, when: Outcome, on: string, is: Outcome, because?: Span, last = false): void {
    const key = name.startsWith('#') ? name : this.key(name);
    const target = on.startsWith('#') ? on : this.key(on);
    this.implications.set(key, [...(this.implications.get(key) ?? []), { when, then: { on: target, is, because, last } }]);
  }
  /** Does anything follow from this value? */
  implies(name: string): boolean { return !!this.implications.get(name.startsWith('#') ? name : this.key(name))?.length; }
  /** If `name` turns out to be `when`, everything holds that `other` knows. */
  implyAll(name: string, when: Outcome, other: Iterable<readonly [string, Fact]>): void {
    for (const [key, fact] of other) {
      if (fact.some) this.imply(name, when, key, 'some', fact.because, true);
      if (fact.none) this.imply(name, when, key, 'null', fact.because, true);
    }
  }
  /** `to` is a new name for a condition that was just worked out: `val ok = x != null`. */
  move(from: string, to: string): void {
    const key = from.startsWith('#') ? from : this.key(from);
    const list = this.implications.get(key);
    if (list?.length) this.implications.set(this.key(to), list);
  }
  alias(name: string, of: string): void {
    const to = this.key(of);
    if (to !== name) this.aliases.set(name, to);
  }

  /** The variable or property gets a new value: what was known about the old one no longer belongs to it. */
  assigned(name: string, change: number): void {
    this.changes.set(name, change);
    this.replace(name);
  }
  private replace(name: string, by?: string): void {
    const original = this.aliases.get(name);
    if (original !== undefined) this.aliases.delete(name);
    else {
      const others = this.aliasesOf(name);
      const next = by ?? others[0];
      const fact = this.facts.get(name);
      this.facts.delete(name);
      if (fact && next !== undefined) this.facts.set(next, fact);
      const own = this.implications.get(name);
      this.implications.delete(name);
      if (own && next !== undefined) this.implications.set(next, own);
      for (const [key, list] of this.implications) {
        if (!list.some((one) => one.then.on === name)) continue;
        this.implications.set(key, list.flatMap((one) => one.then.on !== name ? [one] : next === undefined ? [] : [{ ...one, then: { ...one.then, on: next } }]));
      }
      for (const other of others) if (other === next) this.aliases.delete(other); else this.aliases.set(other, next!);
      // Properties of the old value move along with it.
      const inner = new Set([...this.facts.keys(), ...this.implications.keys(), ...this.aliases.keys(), ...this.aliases.values(), ...[...this.implications.values()].flat().map((one) => one.then.on)].filter((key) => key.startsWith(`${name}.`) && !key.slice(name.length + 1).includes('.')));
      for (const key of inner) this.replace(key, next === undefined ? undefined : `${next}${key.slice(name.length)}`);
    }
  }

  /** Where several ways meet, only that remains which holds on each of them. `base` is the place where they parted. */
  static join(base: Facts, ways: readonly Facts[]): Facts {
    if (ways.length === 1) return ways[0]!.fork();
    const result = base.fork();
    const changed = new Map<string, number>();
    for (const way of ways) for (const [name, change] of way.changes) if (base.changes.get(name) !== change) changed.set(name, Math.max(change, changed.get(name) ?? 0));
    for (const [name, change] of changed) result.assigned(name, change);
    for (const [from, to] of ways[0]!.aliases) if (!result.aliases.has(from) && ways.every((way) => way.key(from) === to)) result.aliases.set(from, to);
    const known = new Set(ways.flatMap((way) => [...way.facts.keys(), ...way.aliases.keys()]));
    for (const name of known) {
      if (result.aliases.has(name)) continue;
      const all = ways.map((way) => way.get(name));
      if (all.some((fact) => !fact)) continue;
      const some = all.every((fact) => fact!.some);
      const none = all.every((fact) => fact!.none && fact!.some === some);
      if (some || none) result.facts.set(name, { some, none, because: all.every((fact) => fact!.because === all[0]!.because) ? all[0]!.because : undefined });
    }
    return result;
  }
}
