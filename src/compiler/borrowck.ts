import { sentences, T } from '../i18n';
import { needsDrop, placeName, placeType, positions, readRust, type RsEnd, type RsFunction, type RsIssue, type RsOperand, type RsPlace, type RsProgram, type RsSpan, type RsStatement, type RsStruct, type RsType } from './minirust';
import { Checker, IN, mirLines, operandsOf, Runner, type OwnCode, type OwnLine } from './ownership';

/**
 * Lab 89: whether a place is disturbed while it is lent. Every lifetime in the type of a variable becomes an origin, every
 * assignment makes loans flow from one origin to another, and a loan is alive where an origin that it reaches is live. Three
 * rules answer when that is: by scope, by the points at which a value is still used (rustc's NLL), and path by path (Rattle,
 * and Polonius in rustc). The accesses and what they conflict with are the same for all three.
 */

export type BorrowRule = 'scope' | 'points' | 'paths';
export const BORROW_RULES: BorrowRule[] = ['scope', 'points', 'paths'];
/** A type with the numbers of its origins in place of the names of its lifetimes. */
type Held = { kind: 'plain' } | { kind: 'ref'; mutable: boolean; origin: number; to: Held } | { kind: 'struct'; name: string; origins: number[] };
export type Origin = { index: number; name: string; /** The lifetime of the caller that it stands for. */ caller?: string; local?: number; /** Behind a `&mut` it can't change. */ fixed: boolean };
export type FlowReason = 'return' | 'argument' | 'written' | 'assign' | 'other';
/** Loans of `from` may be in `to` as well: what `from` stands for lasts at least as long. */
export type Flow = RsSpan & { from: number; to: number; /** Everywhere if left out, as for a type that is written in the program. */ point?: number; why: FlowReason };
export type Loan = RsSpan & { index: number; place: RsPlace; name: string; mutable: boolean; origin: number; point: number; implicit: boolean; temporary: boolean; /** The call at which a reserved `&mut` starts to count, and the points before it that may still read. */ counts?: number; waits?: Set<number> };
export type BorrowPoint = { block: number; index: number; line: number; next: number[]; /** The operand that is read here, before the statement does its work. */ reads?: number; /** Where a panic at this point would go: drop the variables, then leave the function. */ panic?: number; /** On such a way: the variable that is dropped here. */ drops?: number };
export type Access = RsSpan & { place: RsPlace; deep: 'all' | 'shallow' | 'drop'; way: 'copy' | 'share' | 'lend' | 'reserve' | 'write' | 'move' | 'leave'; /** The loan that starts to count here. */ starts?: number };
export type BorrowCode = OwnCode | 'E0499' | 'E0502' | 'E0503' | 'E0506' | 'E0515' | 'E0597' | 'E0713' | 'E0716' | 'lifetime';
export type BorrowIssue = RsSpan & { code: BorrowCode; message: string; function: string; point?: number; loan?: number; /** Where the value that holds the loan is used again, or which lifetime of the caller it has to last for. */ later?: number; caller?: string; holder?: string; /** Where the lent value goes, if that is the mistake. */ gone?: number };
export type BorrowFunction = {
  fn: RsFunction; points: BorrowPoint[]; /** How many of the points are not on the way out of a panic. */ normal: number; origins: Origin[]; flows: Flow[]; loans: Loan[]; accesses: Access[][];
  /** By rule and loan: the points at whose start the loan is out. */
  out: Record<BorrowRule, Uint8Array[]>;
  /** By rule: the origins that have to be valid at a point. */
  live: Record<BorrowRule, Uint8Array[]>;
  /** By loan: the origins that hold it at a point, path by path. */
  holds: Uint8Array[][];
  /** By loan: the origins that it gets to if every flow holds everywhere. */
  ever: number[][];
  issues: Record<BorrowRule, BorrowIssue[]>;
};
export const BORROW_LIMITS = { points: 3000, frames: 300 };

const plain: Held = { kind: 'plain' };
const originsOf = (type: Held): number[] => (type.kind === 'ref' ? [type.origin, ...originsOf(type.to)] : type.kind === 'struct' ? type.origins : []);

/* --------------------------------------------------- what structs promise */

/** Whether a lifetime of a struct stands behind a `&mut`, and which of them have to outlive which. */
export type StructLives = { fixed: boolean[]; outlives: [number, number][]; used: boolean[] };
export function structLives(structs: Map<string, RsStruct>): Map<string, StructLives> {
  const all = new Map([...structs].map(([name, { regions }]) => [name, { fixed: regions.map(() => false), used: regions.map(() => false), outlives: [] as [number, number][] }]));
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, struct] of structs) {
      const own = all.get(name)!;
      const at = (region: string) => struct.regions.indexOf(region);
      const visit = (type: RsType, behind: boolean, around: string[]) => {
        const mark = (region: string, fixed: boolean) => {
          const index = at(region);
          if (index < 0) return;
          if (!own.used[index]) { own.used[index] = true; changed = true; }
          if (fixed && !own.fixed[index]) { own.fixed[index] = true; changed = true; }
          for (const outer of around) if (at(outer) >= 0 && outer !== region && !own.outlives.some(([a, b]) => a === index && b === at(outer))) { own.outlives.push([index, at(outer)]); changed = true; }
        };
        if (type.kind === 'ref') { mark(type.region, behind); visit(type.to, behind || type.mutable, [...around, type.region]); }
        if (type.kind !== 'struct') return;
        const inner = all.get(type.name)!;
        type.regions.forEach((region, index) => { if (inner.used[index]) mark(region, behind || inner.fixed[index]!); });
        for (const [longer, shorter] of inner.outlives) {
          const [a, b] = [at(type.regions[longer]!), at(type.regions[shorter]!)];
          if (a >= 0 && b >= 0 && a !== b && !own.outlives.some(([x, y]) => x === a && y === b)) { own.outlives.push([a, b]); changed = true; }
        }
      };
      for (const { type } of struct.fields) visit(type, false, []);
    }
  }
  return all;
}

/* ---------------------------------------------------------- conflicts */

const same = (a: RsPlace, b: RsPlace, steps: number) => a.local === b.local && a.path.slice(0, steps).every((step, index) => step === b.path[index]);
/** Whether an access touches what is lent. Writing a reference doesn't touch what it points to. */
/** `old`, the kind of access: before NLL a `&mut` could not be set anew while what it leads to was lent, but nobody noticed that a `Drop` takes a lent value along. */
export function touches(structs: Map<string, RsStruct>, fn: RsFunction, lent: RsPlace, place: RsPlace, deep: Access['deep'], old?: Access['way']): boolean {
  if (!same(lent, place, Math.min(lent.path.length, place.path.length))) return false;
  for (let index = place.path.length; index < lent.path.length; index++) {
    const type = placeType(structs, fn.locals, { local: lent.local, path: lent.path.slice(0, index) });
    if (lent.path[index] === '*') { if (deep !== 'all' && !(old === 'write' && type.kind === 'ref' && type.mutable)) return false; continue; }
    if (deep === 'drop' && !old && type.kind === 'struct' && structs.get(type.name)!.hasDrop) return true;
  }
  return true;
}

/* ------------------------------------------------------------- one function */

class Reader {
  readonly points: BorrowPoint[] = [];
  readonly origins: Origin[] = [];
  readonly flows: Flow[] = [];
  readonly loans: Loan[] = [];
  readonly accesses: Access[][] = [];
  readonly types: Held[] = [];
  readonly first: number[] = [];
  /** How many points the function has without the ways that a panic takes. */
  readonly normal: number;
  private named = new Map<string, number>();
  /** Which lifetimes of the caller last at least as long as which. */
  readonly known = new Set<string>();
  private lives: Map<string, StructLives>;
  constructor(private program: RsProgram, readonly fn: RsFunction, lives: Map<string, StructLives>, private filled: (block: number, index: number, local: number) => boolean) {
    this.lives = lives;
    const { structs } = program;
    const last: number[] = [];
    fn.blocks.forEach(({ statements, end }, block) => {
      this.first.push(this.points.length);
      [...statements, end].forEach((statement, index) => {
        const { line } = statement;
        // Operands are read one after the other. That matters if one of them only looks through a reference.
        const operands = statement.kind === 'assign' || statement.kind === 'call' ? operandsOf(statement) : [];
        const through = operands.some((operand) => operand.kind !== 'const' && operand.place.path.length > 0 && positions(structs, fn.locals[operand.place.local]!.type).length > 0 && !positions(structs, placeType(structs, fn.locals, operand.place)).length);
        if (through) operands.forEach((_, reads) => { this.points.push({ block, index, line, reads, next: [this.points.length + 1] }); });
        this.points.push({ block, index, line, next: index < statements.length ? [this.points.length + 1] : [] });
      });
      last.push(this.points.length - 1);
    });
    fn.blocks.forEach(({ end }, block) => { this.points[last[block]!]!.next = end.kind === 'goto' ? [this.first[end.to]!] : end.kind === 'branch' ? [...new Set([this.first[end.yes]!, this.first[end.no]!])] : []; });
    this.normal = this.points.length;
    this.caller("'static");
    for (const region of fn.regions) this.caller(region);
    let unnamed = 0;
    const signature = (region: string) => (region ? this.caller(region) : this.caller(`'${++unnamed}`));
    const lent = fn.params.flatMap(({ type }) => positions(structs, type));
    this.types.length = fn.locals.length;
    fn.params.forEach(({ type }, index) => { this.types[index + 1] = this.read(type, signature); });
    // A result without a written lifetime has the only one of the parameters.
    const only = fn.params.flatMap((_, index) => originsOf(this.types[index + 1]!));
    this.types[0] = this.read(fn.result, (region) => (region ? this.caller(region) : only[0] ?? this.caller("'static")));
    void lent;
    for (const [longer, shorter] of fn.outlives) this.known.add(`${this.caller(longer)} ${this.caller(shorter)}`);
    for (let index = 0; index <= fn.params.length; index++) for (const [longer, shorter] of this.implied(this.types[index]!)) this.known.add(`${longer} ${shorter}`);
    this.close();
    fn.locals.forEach((local, index) => {
      if (index <= fn.params.length) return;
      this.types[index] = this.read(local.type, (region) => (region ? this.caller(region) : this.fresh(index)));
      if (local.declared) for (const [from, to] of this.implied(this.types[index]!)) this.flow(from, to, local, 'written');
    });
    this.statements();
  }

  private caller(name: string) {
    const found = this.named.get(name);
    if (found !== undefined) return found;
    const index = this.origins.push({ index: this.origins.length, name, caller: name, fixed: false }) - 1;
    this.named.set(name, index);
    return index;
  }
  private fresh(local?: number) { return this.origins.push({ index: this.origins.length, name: '', fixed: false, ...(local !== undefined && { local }) }) - 1; }
  private read(type: RsType, origin: (region: string) => number, fixed = false): Held {
    const mark = (index: number, held: boolean) => { if (held && this.origins[index]!.caller === undefined) this.origins[index]!.fixed = true; return index; };
    if (type.kind === 'ref') { const index = mark(origin(type.region), fixed); return { kind: 'ref', mutable: type.mutable, origin: index, to: this.read(type.to, origin, fixed || type.mutable) }; }
    if (type.kind !== 'struct') return plain;
    const lives = this.lives.get(type.name)!;
    const { regions } = this.program.structs.get(type.name)!;
    return { kind: 'struct', name: type.name, origins: regions.map((_, index) => mark(origin(type.regions[index] ?? ''), fixed || lives.fixed[index]!)) };
  }
  /** What has to outlive what for a type to make sense: all that `&'a T` leads to lasts for 'a. */
  private implied(type: Held): [number, number][] {
    if (type.kind === 'ref') return [...originsOf(type.to).map((inner): [number, number] => [inner, type.origin]), ...this.implied(type.to)];
    if (type.kind === 'struct') return this.lives.get(type.name)!.outlives.map(([longer, shorter]) => [type.origins[longer]!, type.origins[shorter]!]);
    return [];
  }
  private close() {
    const callers = this.origins.filter(({ caller }) => caller !== undefined).map(({ index }) => index);
    for (const index of callers) { this.known.add(`${index} ${index}`); this.known.add(`0 ${index}`); }
    for (const middle of callers) for (const longer of callers) if (this.known.has(`${longer} ${middle}`)) for (const shorter of callers) if (this.known.has(`${middle} ${shorter}`)) this.known.add(`${longer} ${shorter}`);
  }

  private flow(from: number, to: number, { line, start, end }: RsSpan, why: FlowReason, point?: number) {
    if (from !== to) this.flows.push({ from, to, line, start, end, why, ...(point !== undefined && { point }) });
  }
  /** A value of the first type goes to a place of the second. */
  private relate(from: Held, to: Held, span: RsSpan, why: FlowReason, point: number, both = false) {
    const pair = (a: number, b: number, fixed: boolean) => { this.flow(a, b, span, why, point); if (fixed) this.flow(b, a, span, why, point); };
    if (from.kind === 'ref' && to.kind === 'ref') { pair(from.origin, to.origin, both); this.relate(from.to, to.to, span, why, point, both || to.mutable); }
    else if (from.kind === 'struct' && to.kind === 'struct') from.origins.forEach((origin, index) => pair(origin, to.origins[index]!, both || this.lives.get(from.name)!.fixed[index]!));
  }
  /** The type of a place with its origins. */
  private at(place: RsPlace): Held {
    return place.path.reduce((type: Held, step): Held => {
      if (step === '*') return type.kind === 'ref' ? type.to : type;
      if (type.kind !== 'struct') return type;
      const struct = this.program.structs.get(type.name)!;
      return this.read(struct.fields[step]!.type, (region) => (region === "'static" ? 0 : type.origins[struct.regions.indexOf(region)] ?? 0));
    }, this.types[place.local]!);
  }

  private statements() {
    const { structs, functions } = this.program;
    const { fn } = this;
    this.points.forEach(({ block, index, reads }, point) => {
      {
        const { statements, end } = fn.blocks[block]!;
        const statement: RsStatement | RsEnd = index < statements.length ? statements[index]! : end;
        const accesses: Access[] = [];
        this.accesses[point] = accesses;
        const apart = this.points[point - 1]?.reads !== undefined;
        const add = (place: RsPlace, way: Access['way'], deep: Access['deep'] = 'all', { line, start, end: stop }: RsSpan = statement) => { accesses.push({ place, way, deep, line, start, end: stop }); };
        const consume = (operand: RsOperand, way: 'copy' | 'share' = 'copy') => { if (operand.kind !== 'const' && (!apart || reads !== undefined)) add(operand.lent ? { ...operand.place, path: [...operand.place.path, '*'] } : operand.place, operand.kind === 'move' ? 'move' : operand.lent ? 'share' : way, 'all', operand); };
        const typed = (operand: RsOperand) => (operand.kind === 'const' ? plain : this.at(operand.place));
        if (reads !== undefined) { consume(operandsOf(statement as RsStatement)[reads]!); return; }
        switch (statement.kind) {
          case 'assign': {
            const { to, value } = statement;
            const why: FlowReason = to.local === 0 ? 'return' : 'assign';
            const target = this.at(to);
            if (value.kind === 'ref') {
              add(value.of, value.mutable ? (value.reserved ? 'reserve' : 'lend') : 'share');
              const origin = this.fresh();
              this.lend(value.of, origin, statement, value, point);
              this.relate({ kind: 'ref', mutable: value.mutable, origin, to: this.at(value.of) }, target, statement, why, point);
            } else if (value.kind === 'struct') {
              const struct = structs.get(value.name)!;
              for (const field of value.fields) consume(field);
              const made: Held = { kind: 'struct', name: value.name, origins: struct.regions.map(() => this.fresh()) };
              value.fields.forEach((field, number) => this.relate(typed(field), this.read(struct.fields[number]!.type, (region) => (region === "'static" ? 0 : made.origins[struct.regions.indexOf(region)]!)), field, 'argument', point));
              for (const [from, into] of this.implied(made)) this.flow(from, into, statement, 'other', point);
              this.relate(made, target, statement, why, point);
            } else {
              for (const operand of operandsOf(statement)) consume(operand);
              if (value.kind === 'use') this.relate(typed(value.of), target, statement, why, point);
            }
            add(to, 'write', 'shallow');
            return;
          }
          case 'call': {
            for (const arg of statement.args) consume(arg);
            add(statement.to, 'write');
            const callee = functions.get(statement.name);
            if (!callee) return;
            const names = new Map<string, number>();
            const named = (region: string) => { if (region === "'static") return 0; if (!region) return this.fresh(); if (!names.has(region)) names.set(region, this.fresh()); return names.get(region)!; };
            for (const region of callee.regions) named(region);
            const wants = callee.params.map(({ type }) => this.read(type, named));
            const only = wants.flatMap(originsOf)[0];
            const result = this.read(callee.result, (region) => (region ? named(region) : only ?? 0));
            statement.args.forEach((arg, number) => this.relate(typed(arg), wants[number]!, arg, 'argument', point));
            for (const [longer, shorter] of callee.outlives) this.flow(named(longer), named(shorter), statement, 'other', point);
            for (const type of [...wants, result]) for (const [from, into] of this.implied(type)) this.flow(from, into, statement, 'other', point);
            this.relate(result, this.at(statement.to), statement, statement.to.local === 0 ? 'return' : 'assign', point);
            return;
          }
          case 'drop': if (needsDrop(structs, placeType(structs, fn.locals, statement.place))) add(statement.place, statement.why === 'assign' ? 'write' : 'leave', 'drop'); return;
          case 'print': for (const arg of statement.args) consume(arg, 'share'); return;
          case 'dead': add({ local: statement.local, path: [] }, 'leave', 'shallow'); return;
          case 'branch': consume(statement.test); return;
          case 'return': fn.locals.forEach(({ role }, local) => { if (role === 'parameter') add({ local, path: [] }, 'leave', 'shallow'); }); return;
          default:
        }
      }
    });
    this.panics();
    // A reserved `&mut` starts to count at the call that uses it.
    for (const loan of this.loans) {
      if (loan.counts === undefined) continue;
      const { place } = loan;
      this.accesses[loan.counts]!.unshift({ place, way: 'lend', deep: 'all', line: loan.line, start: loan.start, end: loan.end, starts: loan.index });
    }
  }
  /** rustc checks the way out of a panic as well, also when it compiles panics to an abort. Rattle has no such way. */
  private panics() {
    const { fn, normal } = this;
    const { structs } = this.program;
    const own = fn.locals.flatMap(({ type }, local) => (needsDrop(structs, type) ? [local] : [])).reverse();
    /** A loop could be left by a panic each time it starts again. */
    const tops = new Set(this.points.slice(0, normal).flatMap(({ next }, point) => next.filter((to) => to <= point)));
    for (let point = 0; point < normal; point++) {
      const { block, index, line, reads } = this.points[point]!;
      if (reads !== undefined && !tops.has(point)) continue;
      const statement = fn.blocks[block]!.statements[index];
      const may = statement && (statement.kind === 'call' || statement.kind === 'print' || (statement.kind === 'drop' && this.accesses[point]!.length > 0)
        || (statement.kind === 'assign' && (statement.value.kind === 'negate' || (statement.value.kind === 'binary' && ['+', '-', '*'].includes(statement.value.op)))));
      if (!may && !tops.has(point)) continue;
      const gone = new Set([...(statement ? operandsOf(statement).flatMap((operand) => (operand.kind === 'move' && !operand.place.path.length ? [operand.place.local] : [])) : []), ...(statement?.kind === 'drop' ? [statement.place.local] : [])]);
      const left = own.filter((local) => !gone.has(local) && this.filled(block, index, local));
      this.points[point]!.panic = this.points.length;
      const start = this.points.length;
      const span = statement ?? fn.blocks[block]!.end;
      const leave = (local: number, deep: Access['deep']): Access => ({ place: { local, path: [] }, way: 'leave', deep, line: span.line, start: span.start, end: span.end });
      left.forEach((local, number) => { this.points.push({ block, index, line, next: [start + number + 1], drops: local }); this.accesses.push([leave(local, 'drop')]); });
      this.points.push({ block, index, line, next: [] });
      this.accesses.push(fn.locals.map((_, local) => leave(local, 'shallow')));
    }
  }
  /** What is reached through a `&mut` is lent on: the first loan has to last as long as the second. */
  private lend(place: RsPlace, origin: number, statement: RsSpan & { to?: RsPlace }, value: { mutable: boolean; implicit?: boolean; reserved?: boolean }, point: number) {
    let watched = true;
    for (let index = place.path.length - 1; index >= 0; index--) {
      if (place.path[index] !== '*') continue;
      const type = this.at({ local: place.local, path: place.path.slice(0, index) });
      if (type.kind !== 'ref') continue;
      this.flow(type.origin, origin, statement, 'other', point);
      if (!type.mutable) { watched = false; break; }
    }
    const local = this.fn.locals[place.local]!;
    // What a `&T` leads to can't be written anyway, and constants stay for ever.
    if (!watched || local.fixed) return;
    const { line, start, end } = statement;
    this.loans.push({ index: this.loans.length, place, name: placeName(this.program.structs, this.fn.locals, place), mutable: value.mutable, origin, point, line, start, end, implicit: Boolean(value.implicit), temporary: local.role === 'temporary',
      ...(value.reserved && this.used(point, statement.to!.local)) });
  }
  private used(from: number, local: number): { counts: number; waits: Set<number> } {
    const seen = new Set<number>();
    const work = [...this.points[from]!.next];
    while (work.length) {
      const point = work.shift()!;
      if (seen.has(point)) continue;
      seen.add(point);
      const { block, index, reads } = this.points[point]!;
      const statement = reads === undefined ? this.fn.blocks[block]!.statements[index] : undefined;
      if (statement && operandsOf(statement).some((operand) => operand.kind !== 'const' && operand.place.local === local)) return { counts: point, waits: seen };
      work.push(...this.points[point]!.next);
    }
    return { counts: from, waits: seen };
  }

  /* ----------------------------------------------------------- liveness */

  /** What a statement does to a variable: `use` needs all its loans, `drop` only those that its `Drop` may look at. */
  effects(point: number): { local: number; what: 'use' | 'drop' | 'set' }[] {
    const { block, index, drops, reads } = this.points[point]!;
    if (point >= this.normal) return drops === undefined ? [] : [{ local: drops, what: 'drop' }];
    const { statements, end } = this.fn.blocks[block]!;
    const statement = statements[index];
    const found: { local: number; what: 'use' | 'drop' | 'set' }[] = [];
    const use = (operand: RsOperand) => { if (operand.kind !== 'const') found.push({ local: operand.place.local, what: 'use' }); };
    const place = ({ local, path }: RsPlace) => found.push({ local, what: path.length ? 'use' : 'set' });
    if (!statement) { if (end.kind === 'branch') use(end.test); if (end.kind === 'return') found.push({ local: 0, what: 'use' }); return found; }
    if (reads !== undefined) { use(operandsOf(statement)[reads]!); return found; }
    const apart = this.points[point - 1]?.reads !== undefined;
    // What was read before holds loans until the statement is done, if it is or has a reference.
    for (const operand of operandsOf(statement)) if (!apart || (operand.kind !== 'const' && positions(this.program.structs, placeType(this.program.structs, this.fn.locals, operand.place)).length)) use(operand);
    if (statement.kind === 'assign' && statement.value.kind === 'ref') found.push({ local: statement.value.of.local, what: 'use' });
    if (statement.kind === 'assign' || statement.kind === 'call') place(statement.to);
    if (statement.kind === 'seen') found.push({ local: statement.local, what: 'use' });
    if (statement.kind === 'live' || statement.kind === 'dead') found.push({ local: statement.local, what: 'set' });
    if (statement.kind === 'drop') found.push({ local: statement.place.local, what: statement.place.path.length ? 'use' : 'drop' });
    return found;
  }
  /** The origins that running the `Drop` of a value may look at. */
  private dropped(type: Held): number[] {
    if (type.kind !== 'struct') return [];
    const struct = this.program.structs.get(type.name)!;
    if (struct.hasDrop) return type.origins;
    return struct.fields.flatMap((field) => this.dropped(this.read(field.type, (region) => (region === "'static" ? 0 : type.origins[struct.regions.indexOf(region)]!))));
  }
  /** Whether the scope of a variable ends here. What `let r = &mut f();` keeps for r stays until then, and goes after it. */
  private over(point: number, variable: number): boolean {
    const { block, index } = this.points[point]!;
    const statement = this.fn.blocks[block]!.statements[index];
    if (statement?.kind === 'drop') return this.fn.locals[statement.place.local]!.keeper === variable;
    return statement?.kind === 'dead' && (statement.local === variable || this.fn.locals[statement.local]!.keeper === variable);
  }
  /** By point: the origins that must be valid on entry. */
  liveness(byScope: boolean, panics: boolean): Uint8Array[] {
    const live = this.points.map(() => new Uint8Array(this.origins.length));
    const before = this.points.map((): number[] => []);
    this.points.forEach(({ next, panic }, point) => { for (const one of next) before[one]!.push(point); if (panics && panic !== undefined) before[panic]!.push(point); });
    const filled = (point: number, local: number) => point >= this.normal || this.filled(this.points[point]!.block, this.points[point]!.index, local);
    const effects = this.points.map((_, point) => this.effects(point));
    for (const { index, caller } of this.origins) if (caller !== undefined) for (const row of live) row[index] = 1;
    this.fn.locals.forEach((local, number) => {
      const type = this.types[number]!;
      const all = originsOf(type).filter((origin) => this.origins[origin]!.caller === undefined);
      if (!all.length) return;
      const spread = (starts: number[], origins: number[], stop: (point: number) => boolean, enter: (point: number) => boolean) => {
        const seen = new Uint8Array(this.points.length);
        const work = [...starts];
        while (work.length) {
          const point = work.pop()!;
          if (seen[point]) continue;
          seen[point] = 1;
          for (const origin of origins) live[point]![origin] = 1;
          // A panic happens before the statement has written anything.
          for (const earlier of before[point]!) if ((this.points[earlier]!.panic === point || !stop(earlier)) && enter(earlier)) work.push(earlier);
        }
      };
      const having = (what: 'use' | 'drop') => this.points.flatMap((_, point) => (effects[point]!.some((one) => one.local === number && one.what === what) ? [point] : []));
      const sets = (point: number) => effects[point]!.some((one) => one.local === number && one.what === 'set');
      if (byScope && local.role !== 'temporary') {
        // From its declaration to the end of its scope, used or not.
        const begins = this.points.flatMap((_, point) => { const { block, index } = this.points[point]!; const statement = this.fn.blocks[block]!.statements[index]; return statement?.kind === 'live' && point < this.normal && statement.local === number ? this.points[point]!.next : []; });
        const seen = new Set<number>();
        const work = [...begins];
        while (work.length) {
          const point = work.pop()!;
          if (seen.has(point) || this.over(point, number)) continue;
          seen.add(point);
          for (const origin of all) live[point]![origin] = 1;
          work.push(...this.points[point]!.next);
        }
        return;
      }
      spread(having('use'), all, sets, () => true);
      const inside = this.dropped(type).filter((origin) => all.includes(origin));
      if (inside.length) spread(having('drop').filter((point) => filled(point, number) && (panics || point < this.normal)), inside, sets, (point) => filled(point, number));
    });
    return live;
  }

  /* -------------------------------------------------------------- loans */

  kills(point: number, loan: Loan, old = false): boolean {
    if (point >= this.normal) return false;
    const { block, index, reads } = this.points[point]!;
    if (reads !== undefined) return false;
    const statement = this.fn.blocks[block]!.statements[index];
    if (statement?.kind === 'dead') return loan.place.local === statement.local;
    if (old || statement?.kind !== 'assign' && statement?.kind !== 'call') return false;
    const { to } = statement;
    return to.path.length <= loan.place.path.length && same(loan.place, to, to.path.length) || to.path.length > loan.place.path.length && same(to, loan.place, loan.place.path.length);
  }
  /** Follows a loan from its borrow for as long as it is alive and its path still leads to what was lent. */
  private follow(loan: Loan, panics: boolean, alive: (point: number) => boolean, old = false): Uint8Array {
    const out = new Uint8Array(this.points.length);
    const work = [loan.point];
    const seen = new Set<number>();
    while (work.length) {
      const point = work.pop()!;
      if (seen.has(point)) continue;
      seen.add(point);
      const { panic } = this.points[point]!;
      if (panics && panic !== undefined && point !== loan.point && alive(panic)) { out[panic] = 1; work.push(panic); }
      if (this.kills(point, loan, old)) continue;
      for (const next of this.points[point]!.next) if (alive(next)) { out[next] = 1; work.push(next); }
    }
    return out;
  }
  /** As if every flow held at every point: the loan's own origin has to cover the points of all that it flows to. */
  everywhere(live: Uint8Array[], panics: boolean, old = false): Uint8Array[] {
    const cover = new Map<number, Uint8Array>();
    return this.loans.map((loan) => {
      if (!cover.has(loan.origin)) {
        const reached = [...this.reach(loan.origin).keys()];
        cover.set(loan.origin, Uint8Array.from(live, (row) => (reached.some((origin) => row[origin]) ? 1 : 0)));
      }
      const covered = cover.get(loan.origin)!;
      return this.follow(loan, panics, (point) => covered[point] === 1, old);
    });
  }
  /** Whether all that a variable holds has to last for the caller anyway. Then its own uses explain nothing. */
  bound(local: number | undefined): boolean {
    return local !== undefined && originsOf(this.types[local]!).every((origin) => [...this.reach(origin).keys()].some((to) => this.origins[to]!.caller !== undefined));
  }
  private byOrigin?: Flow[][];
  /** Every origin that a loan of this one can get to, each with the flow that led there. */
  reach(from: number): Map<number, Flow | undefined> {
    if (!this.byOrigin) { this.byOrigin = this.origins.map(() => []); for (const flow of this.flows) this.byOrigin[flow.from]!.push(flow); }
    const found = new Map<number, Flow | undefined>([[from, undefined]]);
    const work = [from];
    while (work.length) for (const flow of this.byOrigin[work.shift()!]!) if (!found.has(flow.to)) { found.set(flow.to, flow); work.push(flow.to); }
    return found;
  }
  /** Path by path: which origins hold each loan at each point. */
  byPath(live: Uint8Array[], polonius: boolean): { out: Uint8Array[]; holds: Uint8Array[][] } {
    const before = this.points.map((): number[] => []);
    this.points.forEach(({ next, panic }, point) => { for (const one of next) before[one]!.push(point); if (polonius && panic !== undefined) before[panic]!.push(point); });
    const at = this.points.map((): Flow[] => []);
    const always: Flow[] = [];
    for (const flow of this.flows) if (flow.point === undefined) always.push(flow); else at[flow.point]!.push(flow);
    const holds: Uint8Array[][] = [];
    const out = this.loans.map((loan) => {
      const held = this.points.map(() => new Uint8Array(this.origins.length));
      const work: [number, number][] = [];
      const give = (origin: number, point: number) => { if (!held[point]![origin]) { held[point]![origin] = 1; work.push([origin, point]); } };
      /** On entry to the borrow itself the loan isn't there yet, so what holds it there got it from an earlier turn. */
      give(loan.origin, loan.point);
      while (work.length) {
        const [origin, point] = work.pop()!;
        for (const flow of [...at[point]!, ...always]) if (flow.from === origin) give(flow.to, point);
        const { next: normal, panic } = this.points[point]!;
        // In Polonius a loan whose path was overwritten goes no further. Rattle's rule looks at that only where the loan is out.
        const on = polonius && this.kills(point, loan) ? [] : normal;
        for (const next of polonius && panic !== undefined ? [...on, panic] : on) if (live[next]![origin]) give(origin, next);
        if (this.origins[origin]!.fixed && live[point]![origin]) for (const earlier of before[point]!) give(origin, earlier);
      }
      holds.push(held);
      return this.follow(loan, polonius, (point) => held[point]!.some((one, origin) => one && live[point]![origin]));
    });
    return { out, holds };
  }
}

/* ------------------------------------------------------------- complaints */

/** What the access does to the place that is lent. */
function codeOf(structs: Map<string, RsStruct>, fn: RsFunction, access: Access, loan: Loan, returned: boolean): BorrowCode {
  switch (access.way) {
    case 'copy': return 'E0503';
    case 'share': return 'E0502';
    case 'reserve': case 'lend': return loan.mutable ? 'E0499' : 'E0502';
    case 'write': return 'E0506';
    case 'move': return 'E0505';
    default: {
      const inside = loan.place.path.some((_, index) => { const type = placeType(structs, fn.locals, { local: loan.place.local, path: loan.place.path.slice(0, index) }); return type.kind === 'struct' && structs.get(type.name)!.hasDrop; });
      if (inside && loan.place.path.length > access.place.path.length) return 'E0713';
      return returned ? 'E0515' : loan.temporary ? 'E0716' : 'E0597';
    }
  }
}

export type BorrowAnalysis = { program: RsProgram; functions: BorrowFunction[]; /** Mistakes that have nothing to do with loans: moves, missing values, missing `mut`. */ moves: BorrowIssue[] };

function checkFunction(program: RsProgram, fn: RsFunction, lives: Map<string, StructLives>, all: boolean, polonius: boolean): { found: BorrowFunction; moves: BorrowIssue[] } {
  const { structs } = program;
  const checker = new Checker(program, fn, all);
  const filled = (block: number, index: number, local: number) => {
    const path = checker.paths.nearest({ local, path: [] }).path;
    return checker.paths.within(path).some((one) => checker.before[block]![index]![one]! & IN);
  };
  const reader = new Reader(program, fn, lives, filled);
  const { points, origins, flows, loans, accesses } = reader;
  const live: BorrowFunction['live'] = { scope: reader.liveness(true, false), points: reader.liveness(false, true), paths: reader.liveness(false, polonius) };
  const { out: paths, holds } = reader.byPath(live.paths, polonius);
  const out: BorrowFunction['out'] = { scope: reader.everywhere(live.scope, false, true), points: reader.everywhere(live.points, true), paths };

  // One lifetime of the caller flows into another, though the signature doesn't promise that it lasts as long.
  const wrong: BorrowIssue[] = [];
  for (const { index, caller } of origins) {
    if (caller === undefined) continue;
    const reached = reader.reach(index);
    const bad = [...reached.keys()].find((to) => origins[to]!.caller !== undefined && !reader.known.has(`${index} ${to}`));
    if (bad === undefined) continue;
    const way: Flow[] = [];
    for (let flow = reached.get(bad); flow; flow = reached.get(flow.from)) way.unshift(flow);
    const at = (['return', 'written', 'argument', 'assign', 'other'] as const).flatMap((why) => way.filter((flow) => flow.why === why))[0]!;
    wrong.push({ line: at.line, start: at.start, end: at.end, function: fn.name, code: 'lifetime', message: T('这里要求 {#0} 至少和 {#1} 一样长，函数的签名没有这样保证。', caller, origins[bad]!.caller!), caller: origins[bad]!.caller!, ...(at.point !== undefined && { point: at.point }) });
  }

  const issues = (rule: BorrowRule): BorrowIssue[] => {
    const list = [...wrong];
    const told = new Set<string>();
    accesses.forEach((row, point) => {
      for (const access of row) {
        const loan = loans.find((one) => clashes(program, { fn, out }, access, one, point).includes(rule));
        if (!loan) continue;
        const key = access.way === 'leave' ? `${loan.index} ${access.place.local}` : `${access.start} ${access.end} ${access.place.local}.${access.place.path.join('.')}`;
        if (told.has(key)) continue;
        told.add(key);
        const reason = why(reader, rule, live[rule], holds[loan.index]!, loan, point);
        const code = codeOf(structs, fn, access, loan, Boolean(reason.returned));
        // What goes too early is blamed on the borrow, or on the value that is returned.
        const span = access.way !== 'leave' ? access : code === 'E0515' ? reason.returned! : loan;
        list.push({ line: span.line, start: span.start, end: span.end, ...(access.way === 'leave' && { gone: access.line }), function: fn.name, code, message: complaint(structs, fn, code, access, loan), point, loan: loan.index, ...(reason.later !== undefined && { later: reason.later }), ...(reason.caller && { caller: reason.caller }), ...(reason.holder && { holder: reason.holder }) });
      }
    });
    return list.sort((a, b) => a.start - b.start || a.end - b.end);
  };
  const moves = checker.check().rust.filter(({ code }) => code !== 'E0505').map(({ line, start, end, code, message }): BorrowIssue => ({ line, start, end, code, message, function: fn.name }));
  return { found: { fn, points, normal: reader.normal, origins, flows, loans, accesses, out, live, holds, ever: loans.map((loan) => [...reader.reach(loan.origin).keys()]), issues: { scope: issues('scope'), points: issues('points'), paths: issues('paths') } }, moves };
}

/** Why a loan is still alive: the next use of a value that holds it, or a lifetime of the caller. */
function why(reader: Reader, rule: BorrowRule, live: Uint8Array[], holds: Uint8Array[], loan: Loan, point: number): { later?: number; caller?: string; holder?: string; returned?: RsSpan } {
  const { origins, points, fn } = reader;
  const reached = reader.reach(loan.origin);
  // The nearest one explains it best.
  const outer = [...reached.keys()].find((origin) => live[point]![origin] && (rule !== 'paths' || holds[point]![origin]) && !reader.bound(origins[origin]!.local));
  if (outer === undefined) return {};
  const { local: holder } = origins[outer]!;
  if (holder !== undefined) {
    const seen = new Set([point]);
    const work = [point];
    while (work.length) {
      const now = work.shift()!;
      if (reader.effects(now).some(({ local, what }) => local === holder && what !== 'set' && (now !== point || what === 'use'))) return { later: points[now]!.line, holder: fn.locals[holder]!.label };
      for (const next of points[now]!.next) if (!seen.has(next) && live[next]![outer]) { seen.add(next); work.push(next); }
    }
    return { holder: fn.locals[holder]!.label };
  }
  const way: Flow[] = [];
  for (let flow = reached.get(outer); flow; flow = reached.get(flow.from)) way.unshift(flow);
  const returned = way.find((flow) => flow.why === 'return');
  return { caller: origins[outer]!.caller!, ...(returned && { returned }) };
}

function complaint(structs: Map<string, RsStruct>, fn: RsFunction, code: BorrowCode, access: Access, loan: Loan): string {
  const name = placeName(structs, fn.locals, access.place);
  const lent = loan.name;
  switch (code) {
    case 'E0499': return T('{#0} 已经可变地借出去了，不能再可变地借一次。', name);
    case 'E0502': return access.way === 'share' ? T('{#0} 可变地借出去了，这时不能再借来读。', name) : T('{#0} 借出去了，这时不能再可变地借一次。', name);
    case 'E0503': return T('{#0} 可变地借出去了，这时不能读它。', name);
    case 'E0505': return T('{#0} 借出去了，不能移走。', name);
    case 'E0506': return T('{#0} 借出去了，不能改写。', name);
    case 'E0515': return loan.temporary ? T('返回的引用指向一个临时的值，函数结束时它就没了。') : T('返回的引用指向 {#0}，函数结束时它就没了。', lent);
    case 'E0713': return T('{#0} 还借着，它外面的值却要运行 Drop。', lent);
    case 'E0716': return T('这个临时的值在语句末尾就没了，还有引用指着它。');
    default: return T('{#0} 活得不够长：它没了以后还有引用指着它。', lent);
  }
}

/** `polonius` turns the third rule into that of rustc's Polonius, which looks at the ways out of a panic too. The tests compare the two. */
export function checkBorrows(source: string, { all = false, polonius = false } = {}): { ok: true; analysis: BorrowAnalysis } | { ok: false; issue: RsIssue } {
  const read = readRust(source);
  if (!read.ok) return read;
  const { program } = read;
  const lives = structLives(program.structs);
  for (const struct of program.structs.values()) {
    const idle = struct.regions.find((_, index) => !lives.get(struct.name)!.used[index]);
    if (idle) return { ok: false, issue: { message: T('{#0} 声明了 {#1}，字段里却没有用到。', struct.name, idle), start: struct.start, end: struct.end } };
  }
  const checked = [...program.functions.values()].map((fn) => checkFunction(program, fn, lives, all, polonius));
  return { ok: true, analysis: { program, functions: checked.map(({ found }) => found), moves: checked.flatMap(({ moves }) => moves) } };
}

/* ---------------------------------------------------------- what to show */

export type BorrowEvent = 'start' | 'lend' | 'flow' | 'fine' | 'clash' | 'over' | 'promise' | 'end' | 'limit';
export type BorrowFrame = { event: BorrowEvent; message: string; /** The function by number, and the point in it. */ at: number; point: number; line: number; block: number; index: number; /** The loans that the step is about. */ loans: number[]; /** For a clash: the rules that see it. */ rules?: BorrowRule[]; /** The point whose holders fit the step: after a borrow or a flow, before a clash. */ view: number };
export type BorrowReport = BorrowAnalysis & {
  frames: BorrowFrame[]; mir: { lines: OwnLine[]; end: string }[][];
  /** By rule: how the whole program ends up. */
  verdicts: Record<BorrowRule, BorrowIssue[]>;
  /** The loans that the quick check of a whole function can't clear, so that they are followed path by path. */
  followed: { at: number; loan: number }[];
  /** What the program prints, if the third rule accepts it. */
  output?: string[]; ending: 'done' | 'rejected' | 'overflow' | 'limit';
};
export const loanName = (index: number) => `L${index + 1}`;
const reads = ({ way }: Access) => way === 'copy' || way === 'share';

/** The rules under which an access clashes with a loan. */
export function clashes(program: RsProgram, { fn, out }: Pick<BorrowFunction, 'fn' | 'out'>, access: Access, loan: Loan, point: number): BorrowRule[] {
  if (access.starts === loan.index) return [];
  return BORROW_RULES.filter((rule) => {
    const old = rule === 'scope';
    // `p = &mut *p` lends what p leads to, then sets p.
    if (!out[rule][loan.index]![point] && !(old && access.way === 'write' && loan.point === point && loan.mutable)) return false;
    if (!touches(program.structs, fn, loan.place, access.place, access.deep, old ? access.way : undefined)) return false;
    if ((reads(access) || access.way === 'reserve' && !old) && !loan.mutable) return false;
    return old || !(reads(access) && loan.waits?.has(point));
  });
}
export type BorrowHolder = { name: string; caller: boolean; /** Whether something still needs it here. */ live: boolean; /** The loans it holds here, and all that it ever holds. */ now: number[]; ever: number[] };
/** The variables that can hold a loan, and the lifetimes of the caller that a loan gets to. */
export function holdersAt({ fn, origins, live, holds, ever }: BorrowFunction, point: number): BorrowHolder[] {
  const groups = new Map<string, { caller: boolean; origins: number[] }>();
  for (const { index, caller, local } of origins) {
    if (caller === undefined && (local === undefined || fn.locals[local]!.role !== 'variable')) continue;
    const name = caller ?? fn.locals[local!]!.label;
    groups.set(name, { caller: caller !== undefined, origins: [...(groups.get(name)?.origins ?? []), index] });
  }
  return [...groups].map(([name, { caller, origins: own }]): BorrowHolder => ({
    name, caller, live: caller || own.some((origin) => live.points[point]![origin]),
    now: ever.flatMap((_, loan) => (own.some((origin) => holds[loan]![point]![origin]) ? [loan] : [])),
    ever: ever.flatMap((reached, loan) => (own.some((origin) => reached.includes(origin)) ? [loan] : [])),
  })).filter((holder) => holder.ever.length > 0);
}
/** Whether something still needs a loan here. rustc forgets a loan once what it borrowed was overwritten or is gone, for an error comes up there anyway; the picture goes on. */
const needed = ({ loans, holds, live }: BorrowFunction, loan: number, point: number) => !loans[loan]!.place.path.includes('*') && holds[loan]![point]!.some((held, origin) => held && live.points[point]![origin]);
/** By line: whether a loan starts there or is out there. */
export function loanLines(found: BorrowFunction, loan: number, rule: BorrowRule): Map<number, 'start' | 'out'> {
  const lines = new Map<number, 'start' | 'out'>();
  found.points.forEach(({ line }, point) => { if (point < found.normal && (found.out[rule][loan]![point] || needed(found, loan, point))) lines.set(line, 'out'); });
  lines.set(found.loans[loan]!.line, 'start');
  return lines;
}

const say = (loans: number[]) => loans.map(loanName).join(', ');
function wayText(way: Access['way'], name: string): string {
  switch (way) {
    case 'copy': case 'share': return T('这里要读 {#0}。', name);
    case 'lend': case 'reserve': return T('这里要可变地借 {#0}。', name);
    case 'write': return T('这里要改写 {#0}。', name);
    case 'move': return T('这里要移走 {#0}。', name);
    default: return T('{#0} 到这里就没了。', name);
  }
}
function clashText(rules: BorrowRule[], loan: string, waits: boolean): string {
  if (rules.length === 3) return T('{#0} 还活着，三种规则都算冲突。', loan);
  if (rules.length === 1 && waits) return T('{#0} 是留给这次调用的可变借用，调用开始才算数，现在还可以读。早年的 Rust 没有这条规矩，所以按作用域算冲突。', loan);
  if (rules.length === 1 && rules[0] === 'scope') return T('只有按作用域算 {#0} 还活着：拿着它的变量还在，后面却不再用它，另外两种规则都放行。', loan);
  if (!rules.includes('paths')) return T('按程序点算，借用只要在一处流给了要活得更久的引用，就处处算流过去了，所以 {#0} 在这里也活着。沿着走到这里的路看，已经没有人需要它，按路径算不冲突。', loan);
  return T('按这几种规则算 {#0} 还活着：{#1}', loan, rules.map(ruleName).join(', '));
}
export function ruleName(rule: BorrowRule): string { return rule === 'scope' ? T('按作用域') : rule === 'points' ? T('按程序点') : T('按路径'); }

/** Where the reference made at a point goes: through temporaries to a variable, the result, or a call. */
function takerOf({ fn, points }: BorrowFunction, from: number): { local: RsFunction['locals'][number]; call?: string; point: number } {
  let point = from;
  const statementAt = (at: number) => { const { block, index } = points[at]!; return fn.blocks[block]!.statements[index]; };
  let made = statementAt(from);
  for (;;) {
    if (made?.kind === 'call' && point !== from) return { local: fn.locals[made.to.local]!, call: made.name, point };
    const target = (made as RsStatement & { to: RsPlace }).to.local;
    const next = fn.locals[target]!.role === 'temporary' ? points.findIndex(({ block, reads: operand }, at) => at > point && block === points[from]!.block && operand === undefined && (() => { const statement = statementAt(at); return statement && operandsOf(statement).some((one) => one.kind !== 'const' && one.place.local === target && !one.place.path.length); })()) : -1;
    if (next < 0) return { local: fn.locals[target]!, point };
    point = next;
    made = statementAt(point);
    if (made?.kind !== 'assign' && made?.kind !== 'call') return { local: fn.locals[target]!, point };
  }
}
function walk(program: RsProgram, functions: BorrowFunction[]): BorrowFrame[] {
  const frames: BorrowFrame[] = [];
  functions.forEach((found, at) => {
    const { fn, points, loans, accesses, holds, origins, flows, issues } = found;
    if (!loans.length && !issues.scope.length) return;
    const show = (event: BorrowEvent, message: string, point: number, about: number[] = [], rules?: BorrowRule[]) => {
      const from = event === 'lend' ? takerOf(found, loans[about[0]!]!.point) : { point, call: undefined };
      const view = ['lend', 'flow', 'over'].includes(event) && !from.call ? points[from.point]!.next[0] ?? point : from.point;
      const { line, block, index } = points[point]!; if (frames.length < BORROW_LIMITS.frames) frames.push({ event, message, at, point, line, block, index, loans: about, view, ...(rules && { rules }) });
    };
    const name = (place: RsPlace) => placeName(program.structs, fn.locals, place);
    show('start', T('检查函数 {#0}。只看这个函数的代码和它调用的函数的签名。', fn.name), 0);
    /** Where a new loan reaches the variable that was already named when it was made. */
    const takerLoans = new Map(loans.flatMap((loan) => { const { point, call } = takerOf(found, loan.point); return call ? [] : [[point, loan.index] as const]; }));
    /** Points that can come after a borrow. */
    const after = loans.map((loan) => { const seen = new Set<number>(); const work = [...points[loan.point]!.next]; while (work.length) { const point = work.pop()!; if (seen.has(point)) continue; seen.add(point); work.push(...points[point]!.next); } return seen; });
    /** The loans of variables that nothing needs any more after a point, on all ways or on one. */
    const over = (point: number) => {
      const { next } = points[point]!;
      for (const loan of loans) {
        const { local, call } = takerOf(found, loan.point);
        if (local.role !== 'variable' || call || !(loan.point === point || found.out.paths[loan.index]![point]) || accesses[point]!.some(({ way, place }) => way === 'leave' && place.local === loan.place.local)) continue;
        const free = next.filter((then) => !found.out.paths[loan.index]![then]);
        if (!free.length) continue;
        const known = loanName(loan.index);
        const still = free.some((then) => found.out.points[loan.index]![then]);
        const statement = fn.blocks[points[point]!.block]!.statements[points[point]!.index];
        if (statement?.kind === 'drop') { show('over', T('丢弃 {#0} 的时候还要用到 {#1}，它活到这里才结束。', fn.locals[statement.place.local]!.label, known), point, [loan.index]); continue; }
        const where = free.length < next.length ? T('走到 bb{#0} 的那条路上，没有人再需要 {#1}。', points[free[0]!]!.block, known) : T('后面没有人再需要 {#0}。', known);
        show('over', sentences([where, still ? T('按路径算，它到这里结束；按程序点算还没有。') : T('它到这里结束，不用等变量离开作用域。')]), point, [loan.index]);
      }
    };
    let reading = '';
    points.forEach(({ block, index, drops, reads: operand, next }, point) => {
      if (drops !== undefined || (point > 0 && !next.length && point !== points.findIndex((one) => one.block === block && one.index === index && one.reads === undefined))) return;
      const statement: RsStatement | undefined = fn.blocks[block]!.statements[index];
      const told = new Set<string>();
      for (const access of accesses[point]!) {
        // `n += 1` reads and writes: one step is enough.
        if (reads(access) && accesses[point]!.some((other) => other.way === 'write' && other.start === access.start && other.end === access.end && name(other.place) === name(access.place))) continue;
        const near = loans.filter((loan) => after[loan.index]!.has(point) && touches(program.structs, fn, loan.place, access.place, access.deep) && access.starts !== loan.index);
        const hit = near.map((loan) => ({ loan, rules: clashes(program, found, access, loan, point) })).filter(({ rules }) => rules.length);
        const what = access.way === 'leave' && !hit.length ? '' : wayText(access.way, name(access.place));
        if (!what || told.has(what)) continue;
        told.add(what);
        // `*p += 1` reads in a step of its own: the write that follows clashes with the same loan.
        const before = frames.at(-1);
        if (access.way === 'write' && hit.length && before?.event === 'clash' && before.at === at && before.block === block && before.index === index && reading === name(access.place)) continue;
        if (reads(access)) reading = name(access.place);
        if (hit.length) { const worst = [...hit].sort((a, b) => b.rules.length - a.rules.length)[0]!; const again = worst.loan.point >= point; show('clash', sentences([what, again ? T('{#0} 是上一轮循环借出去的。', loanName(worst.loan.index)) : '', clashText(worst.rules, loanName(worst.loan.index), Boolean(worst.loan.waits?.has(point)))].filter(Boolean)), point, [worst.loan.index], worst.rules); continue; }
        const idle = near.filter((loan) => loan.point < point && !needed(found, loan.index, point) && !BORROW_RULES.some((rule) => found.out[rule][loan.index]![point]));
        const shared = near.filter((loan) => !loan.mutable && found.out.points[loan.index]![point]);
        if (reads(access) && shared.length) show('fine', sentences([what, T('{#0} 只借来读，一起读没有关系。', say([shared[0]!.index]))]), point, [shared[0]!.index]);
        else if (idle.length) show('fine', sentences([what, T('借过它的 {#0} 已经结束了，不冲突。', say([idle.at(-1)!.index]))]), point, [idle.at(-1)!.index]);
        else if (near.some((loan) => loan.waits?.has(point)) && reads(access)) { const [waiting] = near.filter((loan) => loan.waits?.has(point)); show('fine', sentences([what, T('{#0} 是留给这次调用的可变借用，调用开始才算数，之前还可以读。', loanName(waiting!.index))]), point, [waiting!.index]); }
      }
      if (operand !== undefined) return;
      const issued = loans.filter((loan) => loan.point === point);
      const to = !statement ? undefined : statement.kind === 'assign' || statement.kind === 'call' ? fn.locals[statement.to.local]! : undefined;
      for (const loan of issued) {
        const { local, call } = takerOf(found, point);
        const holder = call ? T('它交给 {#0}。', call) : local.role === 'variable' ? T('拿着它的是 {#0}。', local.label) : local.role === 'result' ? T('拿着它的是返回值。') : T('拿着它的是一个临时的引用。');
        const what = loan.implicit ? T('编译器把 {#0} 接着借出去，记作 {#1}。', loan.name, loanName(loan.index)) : loan.mutable ? T('{#0} 可变地借出去，记作 {#1}。', loan.name, loanName(loan.index)) : T('{#0} 借出去读，记作 {#1}。', loan.name, loanName(loan.index));
        show('lend', sentences([what, holder]), point, [loan.index]);
      }
      const broken = issues.points.find((issue) => issue.code === 'lifetime' && issue.point === point);
      if (broken) show('promise', broken.message, point);
      if (statement?.kind === 'call') {
        const passed = loans.filter((loan) => { const { call, point: when } = takerOf(found, loan.point); return call && when === point; });
        for (const local of fn.locals) {
          if (local.role !== 'variable' || local === to || next[0] === undefined) continue;
          const kept = passed.filter((loan) => origins.some(({ index: origin, local: owner }) => owner !== undefined && fn.locals[owner] === local && holds[loan.index]![next[0]!]![origin])).map((loan) => loan.index);
          if (kept.length) show('flow', T('{#0} 的签名允许它把 {#1} 存进 {#2}，检查时就当作存了。', statement.name, say(kept), local.label), point, kept);
        }
      }
      over(point);
      if (!to || (to.role !== 'variable' && to.role !== 'result')) return;
      const own = origins.filter(({ local, caller }) => (to.role === 'result' ? caller !== undefined : local !== undefined && fn.locals[local] === to)).map(({ index: origin }) => origin);
      const got = loans.filter((loan) => !issued.includes(loan) && takerLoans.get(point) !== loan.index && flows.some((flow) => flow.point === point && own.includes(flow.to) && holds[loan.index]![point]![flow.from])).map((loan) => loan.index);
      if (got.length) show('flow', to.role === 'result' ? T('返回值带走了 {#0}：调用的人还要用它，它在这条路上不会结束。', say(got)) : T('{#0} 流到 {#1}：{#1} 还要用，它就活着。', say(got), to.label), point, got);
    });
    const last = points.findIndex(({ block }) => fn.blocks[block]!.end.kind === 'return');
    const bad = BORROW_RULES.filter((rule) => issues[rule].length);
    const end = last < 0 ? 0 : last + fn.blocks[points[last]!.block]!.statements.length;
    show('end', !bad.length ? T('{#0} 检查完了，三种规则都接受。', fn.name) : bad.length === 3 ? T('{#0} 检查完了，三种规则都不接受。', fn.name) : T('{#0} 检查完了。不接受它的规则：{#1}', fn.name, bad.map(ruleName).join(', ')), Math.min(end, points.length - 1));
  });
  if (!frames.length) frames.push({ event: 'end', message: T('这个程序里没有借用，没有东西要检查。'), at: functions.length - 1, point: 0, line: 1, block: 0, index: 0, loans: [], view: 0 });
  if (frames.length >= BORROW_LIMITS.frames) frames.push({ ...frames.pop()!, event: 'limit', message: T('步骤太多，后面的不再显示。结论仍然包括整个程序。') });
  return frames;
}

export function analyzeBorrows(source: string): { ok: true; analysis: BorrowReport } | { ok: false; issue: RsIssue } {
  const result = checkBorrows(source);
  if (!result.ok) return result;
  const { program, functions, moves } = result.analysis;
  const order = (a: BorrowIssue, b: BorrowIssue) => a.start - b.start || a.end - b.end;
  const verdict = (rule: BorrowRule) => [...moves, ...functions.flatMap(({ issues }) => issues[rule])].sort(order);
  const verdicts = { scope: verdict('scope'), points: verdict('points'), paths: verdict('paths') };
  const checked = new Map([...program.functions].map(([name, fn]) => { const checker = new Checker(program, fn); return [name, { checker, own: checker.settle() }]; }));
  const followed = functions.flatMap(({ issues }, at) => [...new Set(issues.points.flatMap(({ loan }) => loan ?? []))].map((loan) => ({ at, loan })));
  const runner = verdicts.paths.length ? undefined : new Runner(program, checked);
  const ending = runner ? runner.run() : 'rejected';
  return { ok: true, analysis: { program, functions, moves, verdicts, followed, frames: walk(program, functions), mir: [...checked.values()].map(({ own }) => mirLines(program, own, false).map(({ lines, end }, block) => ({ end, lines: lines.filter(({ kind, index }) => kind !== 'drop' || own.drops.find((one) => one.block === block && one.index === index)!.verdict !== 'nothing') }))), ending, ...(runner && { output: runner.output }) } };
}
