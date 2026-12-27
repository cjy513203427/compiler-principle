import {
  con, mapType, showRef, showType, substitute, substituteRef, TL_INTS, visit, type TlImpl, type TlProgram, type TlRef, type TlSubst, type TlType,
} from './traitlang';

/**
 * Finding the impl for a goal such as `Vec<i32>: Show`, the way rustc does: collect what could fit, throw out what can't,
 * and only go on if exactly one is left. Unknown types are variables, which unification fills in.
 */

export type TrFact = { ref: TlRef; items: { name: string; to: TlType }[]; text: string; line: number };
/** What a goal may rest on: an impl, a bound of the function that is being checked, or a rule of the language. */
export type TrSource = { kind: 'impl'; impl: TlImpl } | { kind: 'fact'; fact: TrFact } | { kind: 'rule'; needs: TlRef[] };
export type TrAnswer = 'yes' | 'maybe' | 'no';
/** One candidate and what became of it. `clash` holds the two parts of the headers that differ. */
export type TrAttempt = { source: TrSource; clash?: [string, string]; /** It was dropped since this goal fails. */ fails?: string; /** A bound of the function goes first. */ behind?: boolean };
export type TrNeed = { ref: TlRef; /** `ref::name` has to be `to`. */ equal?: { name: string; to: TlType } };
export type TrChoice = { kind: 'one'; source: TrSource } | { kind: 'none' } | { kind: 'many' } | { kind: 'open' };

/** What an associated type turned out to be. */
export type TrFound = { kind: 'type'; type: TlType; needs: TrNeed[]; source: TrSource } | { kind: 'rigid'; source: TrSource } | { kind: 'open'; attempts: TrAttempt[] } | { kind: 'none'; attempts: TrAttempt[] };
export const TR_DEPTH = 128;
const WORK = 40_000;
export const ERROR = con('{error}');
export class Overflow extends Error { constructor(public ref: TlRef) { super(); } }

/** `Boxed<Boxed<Boxed<…>>>` instead of a hundred of them. */
export const shorten = (type: TlType, depth = 0): TlType => (type.kind === 'con' && type.args.length ? (depth > 4 ? con('…') : { ...type, args: type.args.map((arg) => shorten(arg, depth + 1)) }) : type);
/** The unknown types of one function. */
export class Infer {
  private cells: { int: boolean; to?: TlType; origin: string; line: number }[] = [];
  private trail: number[] = [];
  private names = new Map<number, number>();
  fresh(origin = '', line = 0, int = false): TlType { this.cells.push({ int, origin, line }); return { kind: 'var', id: this.cells.length - 1 }; }
  isInt(type: TlType) { return type.kind === 'var' && this.cells[type.id]!.int; }
  shallow(type: TlType): TlType {
    let at = type;
    while (at.kind === 'var' && this.cells[at.id]!.to) at = this.cells[at.id]!.to!;
    return at;
  }
  resolve(type: TlType): TlType { return mapType(type, (part) => { if (part.kind !== 'var') return undefined; const at = this.shallow(part); return at.kind === 'var' ? at : this.resolve(at); }); }
  resolveRef(ref: TlRef): TlRef { return { trait: ref.trait, args: ref.args.map((arg) => this.resolve(arg)) }; }
  /** Does something and forgets what it learned. */
  probe<R>(work: () => R): R {
    const [cells, trail] = [this.cells.length, this.trail.length];
    try { return work(); } finally { this.undo(trail); this.cells.length = cells; }
  }
  private undo(to: number) { while (this.trail.length > to) { const cell = this.cells[this.trail.pop()!]; if (cell) delete cell.to; } }
  private set(id: number, to: TlType) { this.cells[id]!.to = to; this.trail.push(id); }
  /** Makes two types equal. If that can't be, nothing changes and the parts that differ come back. */
  unify(left: TlType, right: TlType): [TlType, TlType] | undefined {
    const mark = this.trail.length;
    const clash = this.join(left, right);
    if (clash) this.undo(mark);
    return clash;
  }
  unifyRefs(left: TlRef, right: TlRef): [TlType, TlType] | undefined {
    const mark = this.trail.length;
    for (const [index, arg] of left.args.entries()) { const clash = this.join(arg, right.args[index]!); if (clash) { const shown: [TlType, TlType] = [this.brief(clash[0]), this.brief(clash[1])]; this.undo(mark); return shown; } }
    return undefined;
  }
  /** Whether an unknown stands somewhere in a type, which would then have to contain itself. */
  private occurs(id: number, type: TlType): boolean {
    const at = this.shallow(type);
    if (at.kind === 'var') return at.id === id;
    return (at.kind === 'con' ? at.args : at.kind === 'proj' ? at.of.args : []).some((arg) => this.occurs(id, arg));
  }
  private join(left: TlType, right: TlType): [TlType, TlType] | undefined {
    const [a, b] = [this.shallow(left), this.shallow(right)];
    if (a === ERROR || b === ERROR) return undefined;
    if (a.kind === 'var' && b.kind === 'var') {
      if (a.id === b.id) return undefined;
      if (this.isInt(a)) this.set(b.id, a); else this.set(a.id, b);
      return undefined;
    }
    if (a.kind === 'var' || b.kind === 'var') {
      const [open, to] = a.kind === 'var' ? [a, b] : [b as TlType & { kind: 'var' }, a];
      if (this.isInt(open) && !(to.kind === 'con' && TL_INTS.includes(to.name))) return [a, b];
      if (this.occurs(open.id, to)) return [a, b];
      this.set(open.id, to);
      return undefined;
    }
    if (a.kind === 'param' || b.kind === 'param' || a.kind === 'hole' || b.kind === 'hole') return a.kind === 'param' && b.kind === 'param' && a.name === b.name ? undefined : [a, b];
    if (a.kind === 'proj' || b.kind === 'proj') {
      if (a.kind !== 'proj' || b.kind !== 'proj' || a.name !== b.name || a.of.trait !== b.of.trait) return [a, b];
      for (const [index, arg] of a.of.args.entries()) if (this.join(arg, b.of.args[index]!)) return [a, b];
      return undefined;
    }
    if (a.name !== b.name || a.args.length !== b.args.length) return [a, b];
    for (const [index, arg] of a.args.entries()) { const clash = this.join(arg, b.args[index]!); if (clash) return clash; }
    return undefined;
  }
  /** A name such as `?1` for an unknown that is shown. */
  name = (id: number): string => { if (!this.names.has(id)) this.names.set(id, this.names.size + 1); return `?${this.names.get(id)}`; };
  show(type: TlType) { return showType(this.brief(type), this.name); }
  showRef(ref: TlRef) { return showRef({ trait: ref.trait, args: ref.args.map((arg) => this.brief(arg)) }, this.name); }
  /** What is known of a type, only as deep as it is shown. */
  private brief(type: TlType, depth = 0): TlType {
    const at = this.shallow(type);
    if (at.kind === 'proj') return { ...at, of: { trait: at.of.trait, args: at.of.args.map((arg) => this.brief(arg, depth + 1)) } };
    if (at.kind !== 'con' || !at.args.length) return at;
    return depth > 4 ? con('…') : { ...at, args: at.args.map((arg) => this.brief(arg, depth + 1)) };
  }
  /** The shown unknowns that are still unknown. */
  open(): number[] { return [...this.names.keys()].filter((id) => id < this.cells.length && this.cells[id]!.origin && !this.cells[id]!.to); }
  /** The unknowns that have been shown, with what is known of them now. */
  known() {
    return [...this.names].filter(([id]) => id < this.cells.length && this.cells[id]!.origin).map(([id, index]) => {
      const cell = this.cells[id]!;
      const to = this.shallow({ kind: 'var', id });
      return { name: `?${index}`, origin: cell.origin, line: cell.line, int: cell.int, ...(to.kind === 'var' && to.id === id ? {} : { to: this.show(to) }) };
    });
  }
  openInts(): number[] { return this.cells.flatMap((cell, id) => (cell.int && !cell.to ? [id] : [])); }
  settle(id: number, to: TlType) { this.set(id, to); }
}

/* ------------------------------------------------------- impls of the library */

const param = (name: string): TlType => ({ kind: 'param', name });
const library = (trait: string, self: TlType, params: string[] = [], needs = params): TlImpl => ({
  id: -1, params, ref: { trait, args: [self] }, items: new Map(), methods: new Map(), line: 0, start: 0, end: 0, foreign: true,
  bounds: needs.map((name) => ({ ref: { trait, args: [param(name)] }, items: [], text: trait, line: 0, start: 0, end: 0 })),
  text: `impl${params.length ? `<${params.map((name) => (needs.includes(name) ? `${name}: ${trait}` : name)).join(', ')}>` : ''} ${trait} for ${showType(self)}`,
});
const LIBRARY = [
  ...['i32', 'i64', 'u8', 'bool', 'str', 'String'].flatMap((name) => [library('Default', con(name)), library('Display', con(name))]),
  library('Default', con('Vec', param('T')), ['T'], []), library('Default', con('Option', param('T')), ['T'], []), library('Default', con('Rc', param('T')), ['T']), library('Display', con('Rc', param('T')), ['T']),
];
const tuple = (size: number) => { const names = Array.from({ length: size }, (_, index) => String.fromCharCode(65 + index)); return library('Default', con('(,)', ...names.map(param)), names); };
/** The library's impls of its own traits, as far as this lab knows its types. */
export function libraryImpls(ref: TlRef, self: TlType): TlImpl[] {
  const found = LIBRARY.filter((one) => one.ref.trait === ref.trait);
  return ref.trait === 'Default' && self.kind === 'con' && self.name === '(,)' ? [...found, tuple(self.args.length)] : found;
}

/* ----------------------------------------------------------------- solving */

export const isAuto = (trait: string) => trait === 'Send';

export class Solver {
  private work = 0;
  private depth = 0;
  private sure = new Map<string, TrAnswer>();
  /** Goals that this crate can't rule out, since another crate might add an impl. Only filled while impls are compared. */
  unsure: TlRef[] = [];
  /** Two impls count as overlapping if the search has no end, so that is decided early. */
  private deepest: number;
  constructor(private program: TlProgram, private infer: Infer, private facts: TrFact[], private everywhere = false) { this.deepest = everywhere ? 32 : TR_DEPTH; }

  /** The same goal gets the same text, whatever its unknowns are called. */
  key(ref: TlRef): string { const names = new Map<number, number>(); return showRef(this.infer.resolveRef(ref), (id) => { if (!names.has(id)) names.set(id, names.size); return `?${this.infer.isInt({ kind: 'var', id }) ? 'i' : ''}${names.get(id)}`; }); }

  /** Bounds in scope: those of the function, and those that a trait puts on its associated type. */
  private factsFor(ref: TlRef): TrFact[] {
    const self = this.infer.shallow(ref.args[0]!);
    const own = this.facts.filter((one) => one.ref.trait === ref.trait);
    return self.kind === 'proj' ? [...own, ...this.itemFacts(self).filter((one) => one.ref.trait === ref.trait)] : own;
  }
  /** What `type Item: Show;` says about `T::Item`. */
  private itemFacts(self: TlType & { kind: 'proj' }): TrFact[] {
    const trait = this.program.traits.get(self.of.trait)!;
    const by = this.arguments(self.of);
    return elaborate(this.program, trait.items.find((one) => one.name === self.name)!.bounds.map((one) => ({ ref: substituteRef(one.ref, by), items: one.items.map((item) => ({ name: item.name, to: substitute(item.to, by) })), text: `${trait.name}::${self.name}: ${one.text}`, line: one.line })));
  }
  arguments(ref: TlRef): TlSubst { return new Map([['Self', ref.args[0]!], ...this.program.traits.get(ref.trait)!.params.map((name, index): [string, TlType] => [name, ref.args[index + 1]!])]); }

  /** Whether another crate may add an impl that would meet this goal without breaking anything. */
  private mayAppear(ref: TlRef): boolean {
    const args = ref.args.map((arg) => this.infer.shallow(arg));
    if (args.some((arg) => arg.kind === 'var')) return true;
    if (!this.program.traits.get(ref.trait)!.foreign) return false;
    return !(args[0]!.kind === 'con' && this.program.structs.has(args[0]!.name));
  }

  /** Every candidate whose header fits, and why the others don't. */
  assemble(ref: TlRef): { open: boolean; fits: TrSource[]; attempts: TrAttempt[] } {
    const { infer } = this;
    if (++this.work > (this.everywhere ? WORK / 20 : WORK)) throw new Overflow(ref);
    const self = infer.shallow(ref.args[0]!);
    if (self === ERROR) return { open: false, fits: [{ kind: 'rule', needs: [] }], attempts: [] };
    if (self.kind === 'var' && !infer.isInt(self)) return { open: true, fits: [], attempts: [] };
    const attempts: TrAttempt[] = [];
    const seen = new Set<string>();
    for (const fact of this.factsFor(ref)) {
      const key = this.key(fact.ref);
      if (seen.has(key)) continue;
      seen.add(key);
      const clash = infer.probe(() => { const parts = infer.unifyRefs(fact.ref, ref); return parts && this.tell(parts); });
      attempts.push({ source: { kind: 'fact', fact }, ...(clash ? { clash } : {}) });
    }
    if (isAuto(ref.trait)) {
      const needs = this.parts(self);
      if (needs) attempts.push({ source: { kind: 'rule', needs: needs.map((part) => ({ trait: ref.trait, args: [part] })) } });
    } else for (const impl of [...this.program.impls.filter((one) => one.ref.trait === ref.trait), ...libraryImpls(ref, self)]) {
      const clash = infer.probe(() => { const parts = this.fit(impl, ref).clash; return parts && this.tell(parts); });
      attempts.push({ source: { kind: 'impl', impl }, ...(clash ? { clash } : {}) });
    }
    return { open: false, fits: attempts.filter((one) => !one.clash).map((one) => one.source), attempts };
  }
  private tell(parts: [TlType, TlType]): [string, string] { return [showType(shorten(parts[0]), () => '_'), showType(shorten(parts[1]), () => '_')]; }
  /** What a type is made of, for `Send`. An `Rc` never is `Send`; of a parameter only the bounds know. */
  private parts(self: TlType): TlType[] | undefined {
    if (self.kind === 'var') return [];
    if (self.kind !== 'con' || self.name === 'Rc') return undefined;
    const own = this.program.structs.get(self.name);
    if (!own) return self.args;
    const by: TlSubst = new Map(own.params.map((name, index) => [name, self.args[index]!]));
    return own.fields.map((field) => substitute(field.type, by));
  }
  /** Fits an impl's header to a goal: its parameters become unknowns of their own. */
  private fit(impl: TlImpl, ref: TlRef): { clash?: [TlType, TlType]; by: TlSubst; later: TrNeed[] } {
    const by: TlSubst = new Map(impl.params.map((name) => [name, this.infer.fresh(name, impl.line)]));
    const later: TrNeed[] = [];
    // An associated type in a header may be anything until it is known.
    const header = { trait: impl.ref.trait, args: impl.ref.args.map((arg) => mapType(substitute(arg, by), (part) => { if (part.kind !== 'proj') return undefined; const to = this.infer.fresh(); later.push({ ref: part.of, equal: { name: part.name, to } }); return to; })) };
    const clash = this.infer.unifyRefs(header, ref);
    return { ...(clash ? { clash } : {}), by, later };
  }

  /** Uses a candidate: learns what its header says and returns what it needs in turn. */
  confirm(ref: TlRef, source: TrSource): { needs: TrNeed[]; by: TlSubst } {
    if (source.kind === 'rule') return { needs: source.needs.map((need) => ({ ref: need })), by: new Map() };
    if (source.kind === 'fact') { this.infer.unifyRefs(source.fact.ref, ref); return { needs: [], by: new Map() }; }
    const { by, later } = this.fit(source.impl, ref);
    return { by, needs: [...later, ...source.impl.bounds.flatMap((bound): TrNeed[] => { const need = substituteRef(bound.ref, by); return [{ ref: need }, ...bound.items.map((item) => ({ ref: need, equal: { name: item.name, to: substitute(item.to, by) } }))]; })] };
  }

  /** Chooses the one candidate for a goal, if there is just one. `attempts` tells what became of each. */
  select(ref: TlRef, stack: string[] = []): { choice: TrChoice; attempts: TrAttempt[] } {
    const { open, fits, attempts } = this.assemble(ref);
    if (open) return { choice: { kind: 'open' }, attempts };
    if (!fits.length) return { choice: { kind: 'none' }, attempts };
    // A single candidate is taken as it is. If its own conditions fail, the error is about them.
    if (fits.length === 1) return { choice: { kind: 'one', source: fits[0]! }, attempts };
    let left: TrSource[] = [];
    for (const source of fits) {
      const fails = this.failing(ref, source, stack);
      if (fails) attempts.find((one) => one.source === source)!.fails = fails; else left.push(source);
    }
    const facts = left.filter((one) => one.kind === 'fact' && !this.isGlobal(one.fact.ref));
    if (facts.length) {
      for (const one of attempts) if (left.includes(one.source) && one.source.kind !== 'fact') one.behind = true;
      left = facts;
    } else if (left.some((one) => one.kind !== 'fact')) left = left.filter((one) => one.kind !== 'fact');
    if (!left.length) return { choice: { kind: 'none' }, attempts };
    return { choice: left.length === 1 ? { kind: 'one', source: left[0]! } : { kind: 'many' }, attempts };
  }
  private isGlobal(ref: TlRef) { let global = true; for (const arg of ref.args) visit(this.infer.resolve(arg), (part) => { if (part.kind !== 'con') global = false; }); return global; }

  /** The first condition of a candidate that can't hold, if there is one. */
  private failing(ref: TlRef, source: TrSource, stack: string[]): string | undefined {
    if (source.kind === 'fact') return undefined;
    return this.infer.probe(() => { const { needs } = this.confirm(ref, source); return this.sweep(needs, [...stack, this.key(ref)]).fails; });
  }
  /**
   * Goes over conditions until nothing new is learned. While impls are compared, a condition with only one candidate also
   * settles unknown types, as in the new solver of rustc.
   */
  sweep(needs: TrNeed[], stack: string[] = []): { answer: TrAnswer; fails?: string } {
    let left = needs;
    const used = new Set<string>();
    for (let round = 0; round < (this.everywhere ? 40 : 8); round++) {
      const again: TrNeed[] = [];
      let learned = false;
      // What plainly has no candidate settles the matter, however long the rest would take.
      if (this.everywhere) for (const { ref } of left) if (!ref.args.some((arg) => arg.kind === 'proj') && !this.mayAppear(ref)) { const { open, fits } = this.assemble(ref); if (!open && !fits.length) return { answer: 'no', fails: showRef(this.infer.resolveRef(ref), () => '_') }; }
      for (const raw of left) try {
        const need = { ...raw, ref: { trait: raw.ref.trait, args: raw.ref.args.map((arg) => this.reduce(arg, again, stack)) } };
        if (!need.equal) {
          const answer = this.evaluate(need.ref, stack);
          if (answer === 'no') return { answer: 'no', fails: showRef(this.infer.resolveRef(need.ref), () => '_') };
          const key = this.key(need.ref);
          if (answer === 'yes' && !(this.everywhere && key.includes('?'))) continue;
          if (this.everywhere && !this.mayAppear(need.ref) && !used.has(key) && !stack.includes(key)) {
            const { choice } = this.select(need.ref, stack);
            if (choice.kind === 'one') { used.add(key); again.push(...this.confirm(need.ref, choice.source).needs); learned = true; continue; }
          }
          if (answer === 'maybe') again.push(need);
          continue;
        }
        const found = this.project(need.ref, need.equal.name, stack);
        if (found.kind === 'open') { again.push(need); continue; }
        if (found.kind === 'none') return { answer: 'no', fails: showRef(this.infer.resolveRef(need.ref), () => '_') };
        const to = found.kind === 'rigid' ? { kind: 'proj' as const, of: need.ref, name: need.equal.name } : found.type;
        const clash = this.infer.unify(this.reduce(to, again, stack), need.equal.to);
        if (clash) return { answer: 'no', fails: `${showType({ kind: 'proj', of: this.infer.resolveRef(need.ref), name: need.equal.name }, () => '_')} == ${showType(this.infer.resolve(need.equal.to), () => '_')}` };
        if (found.kind === 'type') again.push(...found.needs);
        learned = true;
      } catch (error) {
        // Whoever compares impls takes an endless condition as one that may hold.
        if (!this.everywhere || !(error instanceof Overflow)) throw error;
        // Something here has no end; what is left only needs a short look.
        this.deepest = 6;
        again.push(raw);
      }
      if (!again.length) return { answer: 'yes' };
      left = again;
      if (!learned || this.deepest === 6) return { answer: 'maybe' };
    }
    return { answer: 'maybe' };
  }
  /** Puts an unknown in place of every associated type that is still to be looked up. */
  reduce(type: TlType, later: TrNeed[], stack: string[] = []): TlType {
    return mapType(type, (part) => {
      if (part.kind !== 'proj') return undefined;
      const of = { trait: part.of.trait, args: part.of.args.map((arg) => this.reduce(arg, later, stack)) };
      const found = this.project(of, part.name, stack);
      if (found.kind === 'rigid') return { kind: 'proj', of, name: part.name };
      if (found.kind === 'type') {
        later.push(...found.needs);
        if (++this.depth > this.deepest) { this.depth = 0; throw new Overflow(this.infer.resolveRef(of)); }
        const type = this.reduce(found.type, later, stack);
        this.depth--;
        return type;
      }
      const to = this.infer.fresh();
      later.push({ ref: of, equal: { name: part.name, to } });
      return to;
    });
  }

  /** Whether a goal holds, without learning anything from it. */
  evaluate(ref: TlRef, stack: string[] = []): TrAnswer {
    const key = this.key(ref);
    if (stack.length > this.deepest) throw new Overflow(this.infer.resolveRef(ref));
    const known = this.sure.get(key);
    if (known) return known;
    const at = stack.indexOf(key);
    // A circle is fine if all of it is about `Send`: nothing in it speaks against that. Otherwise nobody has shown anything.
    if (at >= 0) return stack.slice(at).every((one) => isAuto(one.split(': ').at(-1)!)) ? 'yes' : 'maybe';
    if (this.everywhere && this.mayAppear(ref)) { if (this.infer.shallow(ref.args[0]!).kind !== 'var') this.unsure.push(this.infer.resolveRef(ref)); return 'maybe'; }
    const answer = this.infer.probe((): TrAnswer => {
      const { choice } = this.select(ref, stack);
      if (choice.kind === 'none') return 'no';
      if (choice.kind !== 'one') return 'maybe';
      return this.sweep(this.confirm(ref, choice.source).needs, [...stack, key]).answer;
    });
    if (!key.includes('?') && (answer === 'no' || (answer === 'yes' && (!isAuto(ref.trait) || !stack.length)))) this.sure.set(key, answer);
    return answer;
  }

  /** What `ref::name` is. It stays as it is (`rigid`) if only a bound says that there is one. */
  project(ref: TlRef, name: string, stack: string[] = []): TrFound {
    if (++this.depth > this.deepest) { this.depth = 0; throw new Overflow(this.infer.resolveRef(ref)); }
    const found = this.lookUp(ref, name, stack);
    this.depth--;
    return found;
  }
  private lookUp(ref: TlRef, name: string, stack: string[]): TrFound {
    const { infer } = this;
    const self = infer.shallow(ref.args[0]!);
    if (self === ERROR) return { kind: 'type', type: ERROR, needs: [], source: { kind: 'rule', needs: [] } };
    // Who asks for this while it is being answered gets no answer.
    if ((self.kind === 'var' && !infer.isInt(self)) || stack.includes(this.key(ref))) return { kind: 'open', attempts: [] };
    const told = this.factsFor(ref).filter((fact) => fact.items.some((item) => item.name === name) && !infer.probe(() => infer.unifyRefs(fact.ref, ref)));
    if (new Set(told.map((fact) => this.key(fact.ref))).size > 1) return { kind: 'open', attempts: told.map((fact) => ({ source: { kind: 'fact', fact } })) };
    if (told.length) { const fact = told[0]!; infer.unifyRefs(fact.ref, ref); return { kind: 'type', type: fact.items.find((item) => item.name === name)!.to, needs: [], source: { kind: 'fact', fact } }; }
    const { choice, attempts } = this.select(ref, stack);
    if (choice.kind === 'none') return { kind: 'none', attempts };
    if (choice.kind !== 'one') return { kind: 'open', attempts };
    if (choice.source.kind !== 'impl') { this.confirm(ref, choice.source); return { kind: 'rigid', source: choice.source }; }
    const { needs, by } = this.confirm(ref, choice.source);
    return { kind: 'type', type: substitute(choice.source.impl.items.get(name)!.type, by), needs, source: choice.source };
  }
}

/** Bounds with everything that follows from them: `T: Order` also says `T: Same` if `Same` is a supertrait. */
export function elaborate(program: TlProgram, bounds: TrFact[]): TrFact[] {
  const found: TrFact[] = [];
  const seen = new Set<string>();
  const add = (fact: TrFact) => {
    const key = `${showRef(fact.ref)} ${fact.items.map((item) => item.name)}`;
    if (seen.has(key) || found.length > 60) return;
    seen.add(key);
    found.push(fact);
    const trait = program.traits.get(fact.ref.trait)!;
    const by: TlSubst = new Map([['Self', fact.ref.args[0]!], ...trait.params.map((name, index): [string, TlType] => [name, fact.ref.args[index + 1]!])]);
    for (const one of trait.supers) add({ ref: substituteRef(one.ref, by), items: one.items.map((item) => ({ name: item.name, to: substitute(item.to, by) })), text: `trait ${trait.name}: ${one.text}`, line: one.line });
  };
  bounds.forEach(add);
  return found;
}
