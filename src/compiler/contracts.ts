import { T, sentences } from '../i18n';
import { ARITH_LIMITS, constant, constantOf, evaluate, multiply, plus, polyKey, solve, variable, type Fact, type Formula, type Model, type Poly } from './arith';
import {
  RT_LONGEST, RT_MOST, allOf, isNumber, isSlice, itemType, negate, order, readRattle, subscript,
  type RtFunction, type RtIssue, type RtProgram, type RtSpan, type RtStatement, type RtTerm, type RtType,
} from './minirattle';

/**
 * What has to be proven before a program with contracts may be built, as in Rattle: each obligation is followed backwards along
 * every way that leads to it. An assignment replaces a name in the goal, a branch adds what is known, and a loop leaves only
 * its invariant. What remains is a question about whole numbers, and a search either shows that no numbers break it or
 * finds some. Those are then tried out by running the program.
 */

export type CtGoalKind = 'overflow_add' | 'overflow_sub' | 'overflow_mul' | 'nonzero_div' | 'nonzero_rem' | 'cast' | 'in_bounds'
  | 'requires' | 'ends' | 'smaller' | 'init' | 'preserved' | 'prove' | 'returns';
export type CtFactKind = 'requires' | 'ensures' | 'condition' | 'invariant' | 'proved' | 'range';
type Event = { line: number } & (
  | { kind: 'given'; why: CtFactKind; term: RtTerm }
  | { kind: 'set'; name: string; value: RtTerm; /** The measure at the start of a turn. */ measure?: boolean }
  | { kind: 'forget'; names: string[]; loop: number });
export type CtFact = { line: number; why: CtFactKind; term: RtTerm; text: string; /** Needed for the proof. */ used: boolean };
/** One line on the way back from the goal. `goal` is what has to be proven once that line is passed. */
export type CtStep = { line: number; kind: 'set' | 'measure' | 'forget' | CtFactKind; text: string; goal: string; changed: boolean };
export type CtValue = { name: string; value: string };
export type CtReplay =
  | { kind: 'fails'; inputs: CtValue[]; tried: number }
  | { kind: 'other'; inputs: CtValue[]; goal: string }
  | { kind: 'never' | 'large'; tried: number };
export type CtWay = {
  /** The goal where it stands in the program. */ start: string;
  steps: CtStep[]; skipped: number; facts: CtFact[]; goal: string; verdict: 'proved' | 'refuted' | 'unknown' | 'missing';
  /** Numbers for which everything known holds and the goal doesn't. */
  model: CtValue[]; failing: string[]; lines: number[];
};
export type CtGoal = RtSpan & { function: string; name: string; kind: CtGoalKind; asks: string; ways: CtWay[]; verdict: CtWay['verdict']; replay?: CtReplay };
export type CtRun = { mode: 'debug' | 'release' | 'proven'; printed: string[]; checks: { overflow: number; zero: number; bounds: number }; operations: number; end?: { line: number; message: string }; /** The first contract that did not hold. */ broken?: { goal: string; function: string; line: number } };
export type CtFrame = { line: number; goal: number; way: number; message: string };
export type CtAnalysis = { program: RtProgram; goals: CtGoal[]; /** One for each way to each goal. */ frames: CtFrame[]; empty: { function: string; line: number; of: 'requires' | 'invariant' }[]; proven: boolean; runs: CtRun[] };

export const CT_LIMITS = { ways: 160, wide: 48, steps: 100_000, depth: 400, tries: 400, trial: 20_000, trials: 400_000, work: 200_000 };

/* ----------------------------------------------------------------- writing */

const LEVEL: Record<string, number> = { implies: 1, either: 2, both: 3, order: 5, '+': 6, '-': 6, '∸': 6, '*': 7, '/': 7, '%': 7 };
const levelOf = (term: RtTerm) => (term.kind === 'math' ? LEVEL[term.op]! : LEVEL[term.kind] ?? 9);
/** As a contract would write it. */
export function show(term: RtTerm): string {
  const side = (one: RtTerm, least: number) => (levelOf(one) < least ? `(${show(one)})` : show(one));
  switch (term.kind) {
    case 'number': return String(term.value);
    case 'truth': return String(term.value);
    case 'name': return term.name;
    case 'length': return term.of.kind === 'name' ? `length ${term.of.name}.now` : show(term.of);
    case 'item': return `${side(term.of, 9)}[${show(term.index)}]`;
    case 'list': return `[${term.items.join(', ')}]`;
    case 'math': { const level = LEVEL[term.op]!; return `${side(term.left, level)} ${term.op === '∸' ? '-' : term.op} ${side(term.right, level + 1)}`; }
    case 'cast': return show(term.of);
    case 'order': return `${side(term.left, 6)} ${term.op} ${side(term.right, 6)}`;
    case 'both': return `${side(term.left, 4)} × ${side(term.right, 3)}`;
    case 'either': return `${side(term.left, 3)} ⊎ ${side(term.right, 2)}`;
    case 'implies': return `${side(term.left, 2)} → ${side(term.right, 1)}`;
    case 'not': return `¬(${show(term.of)})`;
  }
}
const num = (value: bigint): RtTerm => ({ kind: 'number', value });
/** Does the sums and comparisons that hold no names. */
function tidy(term: RtTerm): RtTerm {
  switch (term.kind) {
    case 'length': { const of = tidy(term.of); return of.kind === 'list' ? num(BigInt(of.items.length)) : { kind: 'length', of }; }
    case 'item': { const [of, index] = [tidy(term.of), tidy(term.index)]; return of.kind === 'list' && index.kind === 'number' && index.value < BigInt(of.items.length) ? num(of.items[Number(index.value)]!) : { kind: 'item', of, index }; }
    case 'cast': return tidy(term.of);
    case 'math': {
      const [left, right] = [tidy(term.left), tidy(term.right)];
      const { op } = term;
      if (left.kind === 'number' && right.kind === 'number') {
        const value = math(op, left.value, right.value);
        if (value >= 0n) return num(value);
      }
      if (right.kind === 'number' && right.value === 0n && (op === '+' || op === '-' || op === '∸')) return left;
      if (left.kind === 'number' && left.value === 0n && op === '+') return right;
      if (op === '*' && ((left.kind === 'number' && left.value === 1n) || (right.kind === 'number' && right.value === 0n))) return right;
      if (op === '*' && ((right.kind === 'number' && right.value === 1n) || (left.kind === 'number' && left.value === 0n))) return left;
      if (op === '/' && right.kind === 'number' && right.value === 1n) return left;
      // (i + 1) + 1 reads better as i + 2.
      if (op === '+' && right.kind === 'number' && left.kind === 'math' && left.op === '+' && left.right.kind === 'number') return { ...left, right: num(left.right.value + right.value) };
      return { kind: 'math', op, type: term.type, left, right };
    }
    case 'order': {
      const [left, right] = [tidy(term.left), tidy(term.right)];
      if (left.kind === 'number' && right.kind === 'number') return { kind: 'truth', value: compare(term.op, left.value, right.value) };
      if (left.kind === 'truth' && right.kind === 'truth') return { kind: 'truth', value: (left.value === right.value) === (term.op === '≡') };
      // A condition that was stored in a bool: `(i < n) ≡ true` is `i < n`.
      if (right.kind === 'truth' && (left.kind === 'order' || left.kind === 'both' || left.kind === 'either' || left.kind === 'not')) return right.value === (term.op === '≡') ? left : negate(left);
      return { kind: 'order', op: term.op, left, right };
    }
    case 'both': case 'either': case 'implies': {
      const [left, right] = [tidy(term.left), tidy(term.right)];
      if (left.kind === 'truth') return term.kind === 'both' ? (left.value ? right : left) : term.kind === 'either' ? (left.value ? left : right) : left.value ? right : { kind: 'truth', value: true };
      if (right.kind === 'truth') return right.value ? (term.kind === 'both' ? left : right) : term.kind === 'both' ? right : term.kind === 'either' ? left : negate(left);
      return { kind: term.kind, left, right };
    }
    case 'not': return negate(tidy(term.of));
    default: return term;
  }
}
/** Replaces names; those that are not in the map stay. */
function put(term: RtTerm, by: Map<string, RtTerm>): RtTerm {
  switch (term.kind) {
    case 'name': return by.get(term.name) ?? term;
    case 'length': return { ...term, of: put(term.of, by) };
    case 'item': return { ...term, of: put(term.of, by), index: put(term.index, by) };
    case 'cast': case 'not': return { ...term, of: put(term.of, by) } as RtTerm;
    case 'math': case 'order': case 'both': case 'either': case 'implies': return { ...term, left: put(term.left, by), right: put(term.right, by) } as RtTerm;
    default: return term;
  }
}
function namesIn(term: RtTerm, into = new Set<string>()): Set<string> {
  switch (term.kind) {
    case 'name': into.add(term.name); break;
    case 'length': case 'cast': case 'not': namesIn(term.of, into); break;
    case 'item': namesIn(term.of, into); namesIn(term.index, into); break;
    case 'math': case 'order': case 'both': case 'either': case 'implies': namesIn(term.left, into); namesIn(term.right, into); break;
    default: break;
  }
  return into;
}
const parts = (term: RtTerm): RtTerm[] => (term.kind === 'both' ? [...parts(term.left), ...parts(term.right)] : [term]);
function math(op: string, left: bigint, right: bigint): bigint {
  switch (op) {
    case '+': return left + right;
    case '-': return left - right;
    case '∸': return left > right ? left - right : 0n;
    case '*': return left * right;
    // As in AnTT (and Lean): n / 0 is 0, and n % 0 is n.
    case '/': return right ? left / right : 0n;
    default: return right ? left % right : left;
  }
}
const compare = (op: string, left: bigint, right: bigint) => (op === '≡' ? left === right : op === '≢' ? left !== right : op === '<' ? left < right : left <= right);

/* ------------------------------------------------- from terms to equations */

/** Turns facts into sums over unknowns. Division, items and the subtraction that stops at 0 get unknowns of their own. */
class Translator {
  readonly beside: Formula[] = [];
  readonly items = new Map<string, { of: string; index: Poly; indexTerm: RtTerm; name: string }>();
  readonly known = new Map<string, Poly>();
  private readonly short = new Map<string, string>();
  constructor(private types: Map<string, RtType>) {}
  private fact(op: Fact['op'], poly: Poly): Formula { return { kind: 'fact', fact: { op, poly } }; }
  private atLeast(left: Poly, right: Poly) { return this.fact('ge', plus(left, right, -1n)); }
  private range(name: string, most: bigint) { this.beside.push(this.fact('ge', variable(name)), this.atLeast(constant(most), variable(name))); }
  /** A name without signs in it for an unknown that stands for a whole term. */
  private brief(kind: string, key: string): string { const full = `${kind} ${key}`; const old = this.short.get(full); if (old) return old; const name = `${kind} ${this.short.size}`; this.short.set(full, name); return name; }
  private name(name: string): Poly {
    const old = this.known.get(name);
    if (old) return old;
    const type = this.types.get(name)!;
    this.known.set(name, variable(name));
    this.range(name, type === 'bool' ? 1n : isNumber(type) ? RT_MOST[type] : 0n);
    return variable(name);
  }
  /** `below`: nothing but an earlier goal says that both are at least 0, and where a condition cuts the way short not even that. */
  private quotient(left: Poly, right: Poly, below: boolean): { q: Poly; r: Poly } {
    const key = `${polyKey(left)} / ${polyKey(right)}`;
    const [q, r] = [this.brief('quotient', key), this.brief('remainder', key)];
    if (!this.known.has(q)) {
      this.known.set(q, variable(q));
      this.beside.push(this.fact('ge', variable(q)), this.fact('ge', variable(r)));
      const exact: Formula[] = [this.atLeast(plus(right, constant(-1n)), variable(r)), this.fact('eq', plus(plus(multiply(right, variable(q)), variable(r)), left, -1n))];
      const by = constantOf(right);
      // By zero, a quotient is 0 and a remainder is what was divided.
      const zero: Formula[] = [this.fact('eq', right), this.fact('eq', variable(q)), this.fact('eq', plus(variable(r), left, -1n))];
      const cases: Formula[] = by !== undefined ? [{ kind: 'and', of: by ? exact : zero }] : [{ kind: 'and', of: exact }, { kind: 'and', of: zero }];
      const negative = (one: Poly) => this.fact('ge', plus(plus(new Map(), one, -1n), constant(-1n)));
      if (below) cases.push(negative(left), negative(right));
      this.beside.push(...(cases.length > 1 ? [{ kind: 'or' as const, of: cases }] : by ? exact : zero));
    }
    return { q: variable(q), r: variable(r) };
  }
  sum(term: RtTerm): Poly {
    switch (term.kind) {
      case 'number': return constant(term.value);
      case 'truth': return constant(term.value ? 1n : 0n);
      case 'name': return this.name(term.name);
      case 'cast': return this.sum(term.of);
      case 'length': {
        if (term.of.kind === 'list') return constant(BigInt(term.of.items.length));
        const of = (term.of as { name: string }).name;
        const name = `length ${of}`;
        if (!this.known.has(name)) { this.known.set(name, variable(name)); this.range(name, RT_LONGEST[this.types.get(of) as '&[u8]']); }
        return variable(name);
      }
      case 'item': {
        const index = this.sum(term.index);
        const of = term.of.kind === 'name' ? term.of.name : show(term.of);
        const key = this.brief('item', `${of}[${polyKey(index)}]`);
        if (!this.items.has(key)) {
          this.range(key, RT_MOST[term.of.kind === 'name' ? itemType(this.types.get(term.of.name)!) : 'u32']);
          // The same place holds the same number.
          for (const other of this.items.values()) if (other.of === of) {
            const gap = plus(index, other.index, -1n);
            this.beside.push({ kind: 'or', of: [this.fact('eq', plus(variable(key), variable(other.name), -1n)), this.fact('ge', plus(gap, constant(-1n))), this.fact('ge', plus(plus(new Map(), gap, -1n), constant(-1n)))] });
          }
          this.items.set(key, { of, index, indexTerm: term.index, name: key });
        }
        return variable(key);
      }
      case 'math': {
        const [left, right] = [this.sum(term.left), this.sum(term.right)];
        if (term.op === '+') return plus(left, right);
        if (term.op === '-') return plus(left, right, -1n);
        if (term.op === '*') return multiply(left, right);
        if (term.op !== '∸') { const { q, r } = this.quotient(left, right, dips(term.left) || dips(term.right)); return term.op === '/' ? q : r; }
        const gap = plus(left, right, -1n);
        const name = this.brief('rest', polyKey(gap));
        if (!this.known.has(name)) {
          this.known.set(name, variable(name));
          const all = (...of: Formula[]): Formula => ({ kind: 'and', of });
          this.beside.push({ kind: 'or', of: [all(this.fact('ge', gap), this.fact('eq', plus(variable(name), gap, -1n))), all(this.fact('ge', plus(plus(new Map(), gap, -1n), constant(-1n))), this.fact('eq', variable(name)))] });
        }
        return variable(name);
      }
      default: throw new Error(`not a number: ${term.kind}`);
    }
  }
  truth(term: RtTerm, wanted: boolean): Formula {
    switch (term.kind) {
      case 'truth': return this.fact('ge', constant(term.value === wanted ? 0n : -1n));
      case 'name': return wanted ? this.fact('ge', plus(this.name(term.name), constant(-1n))) : this.fact('eq', this.name(term.name));
      case 'not': return this.truth(term.of, !wanted);
      case 'both': return { kind: wanted ? 'and' : 'or', of: [this.truth(term.left, wanted), this.truth(term.right, wanted)] };
      case 'either': return { kind: wanted ? 'or' : 'and', of: [this.truth(term.left, wanted), this.truth(term.right, wanted)] };
      case 'implies': return { kind: wanted ? 'or' : 'and', of: [this.truth(term.left, !wanted), this.truth(term.right, wanted)] };
      case 'order': {
        const { op, left, right } = wanted ? term : (negate(term) as typeof term);
        const plain = (one: RtTerm) => one.kind !== 'order' && one.kind !== 'both' && one.kind !== 'either' && one.kind !== 'not' && one.kind !== 'implies';
        if (!plain(left) || !plain(right)) {
          const [a, b] = op === '≡' ? [true, false] : [false, true];
          return { kind: 'or', of: [{ kind: 'and', of: [this.truth(left, true), this.truth(right, a)] }, { kind: 'and', of: [this.truth(left, false), this.truth(right, b)] }] };
        }
        const gap = plus(this.sum(right), this.sum(left), -1n);
        if (op === '≡') return this.fact('eq', gap);
        if (op === '≤') return this.fact('ge', gap);
        if (op === '<') return this.fact('ge', plus(gap, constant(-1n)));
        return { kind: 'or', of: [this.fact('ge', plus(gap, constant(-1n))), this.fact('ge', plus(plus(new Map(), gap, -1n), constant(-1n)))] };
      }
      default: throw new Error(`not a condition: ${term.kind}`);
    }
  }
}
/** Could this term be less than 0 if the subtractions in it were never checked? */
const dips = (term: RtTerm): boolean => (term.kind === 'math' ? term.op === '-' || ((term.op === '+' || term.op === '*') && (dips(term.left) || dips(term.right))) : term.kind === 'cast' && dips(term.of));
type Question = { answer: ReturnType<typeof solve>; translator: Translator };
/** What one press of the button may cost, in facts looked at. The later goals of an endless question go without an answer. */
type Purse = { left: number; /** Steps of the machine for trying out inputs. */ steps: number };
function ask(facts: RtTerm[], goal: RtTerm | undefined, types: Map<string, RtType>, purse: Purse, most: number = ARITH_LIMITS.work): Question {
  const translator = new Translator(types);
  const formulas = facts.map((fact) => translator.truth(fact, true));
  if (goal) formulas.push(translator.truth(goal, false));
  const answer = solve([...formulas, ...translator.beside], Math.min(most, purse.left));
  purse.left = Math.max(0, purse.left - answer.work);
  return { answer, translator };
}

/* -------------------------------------------------------- the ways to a goal */

type Way = { events: Event[]; prop: RtTerm; missing?: boolean };
type Open = RtSpan & { function: string; name: string; kind: CtGoalKind; asks: string; ways: Way[] };
class TooWide extends Error {}

function collect(program: RtProgram, fn: RtFunction): Open[] {
  const goals = new Map<string, Open>();
  let loops = 0;
  let all = 0;
  const want = (at: RtSpan, name: string, kind: CtGoalKind, asks: string, prop: RtTerm, paths: Event[][], missing = false) => {
    let goal = goals.get(name);
    if (!goal) goals.set(name, (goal = { line: at.line, start: at.start, end: at.end, function: fn.name, name, kind, asks, ways: [] }));
    for (const events of paths) { if (++all > CT_LIMITS.ways) throw new TooWide(); goal.ways.push({ events, prop, missing }); }
  };
  const onward = (paths: Event[][], ...events: Event[]) => paths.map((path) => [...path, ...events]);
  const given = (line: number, why: CtFactKind, term: RtTerm): Event => ({ kind: 'given', line, why, term });
  const through = (statements: RtStatement[], from: Event[][]): Event[][] => {
    let paths = from;
    for (const one of statements) {
      if (!paths.length) return paths;
      if (paths.length > CT_LIMITS.wide) throw new TooWide();
      const { line } = one;
      switch (one.kind) {
        case 'check': {
          want(one, one.goal, one.check, show(one.prop), one.prop, onward(paths, ...one.guards.map((guard) => given(line, 'condition', guard))));
          paths = onward(paths, given(line, 'proved', one.guards.length ? { kind: 'implies', left: allOf(one.guards), right: one.prop } : one.prop));
          break;
        }
        case 'set': paths = onward(paths, { kind: 'set', line, name: one.name, value: one.value }); break;
        case 'call': {
          const callee = program.functions.get(one.function)!;
          const by = new Map(callee.params.map((param, index) => [param.entry, one.args[index]!]));
          callee.requires.forEach((clause) => {
            const prop = put(clause.prop, by);
            want(one, `${one.name}-requires${clause.name ? `-${clause.name}` : callee.requires.length > 1 ? `-${callee.requires.indexOf(clause) + 1}` : ''}`, 'requires', clause.text, prop, paths);
          });
          if (fn.total && !callee.total) want(one, `${one.name}-ends`, 'ends', `#[total] ${callee.name}`, { kind: 'truth', value: false }, paths, true);
          // All that is known about a call that comes back here is the contract, so it has to be about something smaller.
          if (fn.total && callee.total && reaches(program, one.function, fn.name)) {
            const [from, to] = [fn.size, callee.size];
            want(one, `${one.name}-smaller`, 'smaller', from && to ? to.text : T('没有写 measure'), from && to ? order('<', put(to.prop, by), from.prop) : { kind: 'truth', value: false }, paths, !from || !to);
          }
          by.set('result', { kind: 'name', name: one.name });
          paths = onward(paths, ...callee.ensures.map((clause) => given(line, 'ensures', put(clause.prop, by))));
          break;
        }
        case 'if': paths = [...through(one.then, onward(paths, given(line, 'condition', one.condition))), ...through(one.otherwise, onward(paths, given(line, 'condition', negate(one.condition))))]; break;
        case 'while': {
          const loop = ++loops;
          const { invariant, measure, label } = one;
          if (invariant) want(invariant, `${label}-init`, 'init', invariant.text, invariant.prop, paths);
          const again = onward(paths, { kind: 'forget', line, names: one.changed, loop }, ...(invariant ? [given(invariant.line, 'invariant', invariant.prop)] : []));
          const mark = `${label}-measure`;
          const marked = fn.total && measure ? onward(again, { kind: 'set', line: measure.line, name: mark, value: measure.prop, measure: true }) : again;
          const heads = through(one.head, marked);
          const turned = through(one.body, onward(heads, given(line, 'condition', one.condition)));
          if (invariant) want(invariant, `${label}-preserved`, 'preserved', invariant.text, invariant.prop, turned);
          if (fn.total) want(measure ?? one, `${label}-smaller`, 'smaller', measure ? measure.text : T('没有写 measure'), measure ? order('<', measure.prop, { kind: 'name', name: mark }) : { kind: 'truth', value: false }, turned, !measure);
          paths = onward(heads, given(line, 'condition', negate(one.condition)));
          break;
        }
        case 'prove': want(one, one.goal, 'prove', one.clause.text, one.clause.prop, paths); paths = onward(paths, given(line, 'proved', one.clause.prop)); break;
        case 'return': {
          const done = onward(paths, { kind: 'set', line, name: 'result', value: one.value });
          for (const clause of fn.ensures) want(clause, clause.name ? `returns-clause-${clause.name}` : fn.ensures.length > 1 ? `returns-${fn.ensures.indexOf(clause) + 1}` : 'returns', 'returns', clause.text, clause.prop, done);
          return [];
        }
        case 'print': break;
      }
    }
    return paths;
  };
  through(fn.body, [fn.requires.map((clause) => given(clause.line, 'requires', clause.prop))]);
  return [...goals.values()];
}
function reaches(program: RtProgram, from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const calls = (statements: RtStatement[]): string[] => statements.flatMap((one) => (one.kind === 'call' ? [one.function] : one.kind === 'if' ? [...calls(one.then), ...calls(one.otherwise)] : one.kind === 'while' ? [...calls(one.head), ...calls(one.body)] : []));
  return calls(program.functions.get(from)!.body).some((next) => reaches(program, next, to, seen));
}

/** Walks from the goal back to the start of the function. */
function backwards(fn: RtFunction, way: Way, purse: Purse): CtWay {
  const types = new Map(fn.types);
  for (const { kind, ...event } of way.events) if (kind === 'set' && 'measure' in event && event.measure) types.set((event as { name: string }).name, 'usize');
  let goal = way.prop;
  let facts: (CtFact & { from: number })[] = [];
  type Row = { line: number; kind: CtStep['kind']; before: RtTerm; after: RtTerm; text: string; fact?: number };
  const rows: Row[] = [];
  let made = 0;
  for (let index = way.events.length - 1; index >= 0; index--) {
    const event = way.events[index]!;
    const before = goal;
    if (event.kind === 'given') {
      const from = made++;
      facts = [{ line: event.line, why: event.why, term: event.term, text: '', used: false, from }, ...facts];
      rows.push({ line: event.line, kind: event.why, before, after: before, text: show(tidy(event.term)), fact: from });
      continue;
    }
    const by = new Map<string, RtTerm>();
    if (event.kind === 'set') by.set(event.name, event.value);
    else for (const name of event.names) { const fresh = `${name}${subscript(event.loop)}`; types.set(fresh, types.get(name)!); by.set(name, { kind: 'name', name: fresh }); }
    goal = put(goal, by);
    facts = facts.map((fact) => ({ ...fact, term: put(fact.term, by) }));
    rows.push({ line: event.line, kind: event.kind === 'set' && event.measure ? 'measure' : event.kind, before, after: goal, text: event.kind === 'set' ? `${event.name} = ${show(tidy(event.value))}` : event.names.map((name) => `${name} → ${name}${subscript(event.loop)}`).join(', ') });
  }
  // `0 < 0` says more than `false`.
  const bare = goal;
  goal = tidy(goal);
  const final = goal.kind === 'truth' ? show(bare) : show(goal);
  const base = facts.map((fact) => ({ ...fact, term: tidy(fact.term) }));
  const terms = () => base.map(({ term }) => term);
  const { answer, translator } = way.missing ? { answer: { kind: 'unknown' as const, work: 0 }, translator: undefined } : ask(terms(), goal, types, purse);
  let verdict: CtWay['verdict'] = way.missing ? 'missing' : answer.kind === 'none' ? 'proved' : answer.kind === 'model' ? 'refuted' : 'unknown';
  if (verdict === 'proved') {
    // Which facts does the proof need? Leave out one after the other, first those that say least.
    const weight: Record<CtFactKind, number> = { range: 0, proved: 1, ensures: 2, invariant: 3, condition: 3, requires: 4 };
    const order = base.map((_, index) => index).sort((a, b) => weight[base[a]!.why] - weight[base[b]!.why] || a - b);
    const most = Math.max(1000, 3 * answer.work);
    let left = new Set(order);
    for (const index of order) {
      const fewer = new Set(left);
      fewer.delete(index);
      if (ask([...fewer].map((one) => base[one]!.term), goal, types, purse, most).answer.kind === 'none') left = fewer;
    }
    left.forEach((index) => { base[index]!.used = true; });
  }
  const model = answer.kind === 'model' ? answer.model : undefined;
  const value = (name: string): bigint => (model && translator ? evaluate(translator.known.get(name) ?? new Map(), model) : 0n);
  // What the goal speaks of, and everything that is tied to it by a fact.
  const near = namesIn(goal);
  for (let size = -1; size !== near.size;) { size = near.size; for (const { term } of base) { const own = namesIn(term); if ([...own].some((name) => near.has(name))) own.forEach((name) => near.add(name)); } }
  const kept = new Set(base.filter(({ term, used }) => (verdict === 'proved' ? used : term.kind !== 'truth' && [...namesIn(term)].some((name) => near.has(name)))).map(({ from }) => from));
  const shown = rows.filter((row) => (row.fact !== undefined ? kept.has(row.fact) : show(tidy(row.before)) !== show(tidy(row.after)) || row.kind === 'forget'));
  const steps: CtStep[] = shown.map((row) => ({ line: row.line, kind: row.kind, text: row.text, goal: show(tidy(row.after)), changed: show(tidy(row.before)) !== show(tidy(row.after)) }));
  const values: CtValue[] = [];
  if (model && translator) {
    for (const name of near) {
      const type = types.get(name)!;
      if (isSlice(type)) { if (translator.known.has(`length ${name}`)) values.push({ name: `length ${name}.now`, value: String(model.get(`length ${name}`) ?? 0n) }); }
      else if (translator.known.has(name)) values.push({ name, value: type === 'bool' ? String(value(name) === 1n) : String(value(name)) });
    }
    for (const { of, index, indexTerm, name } of translator.items.values()) if (near.has(of)) {
      const label = `${of}[${evaluate(index, model)}]`;
      if (!values.some((one) => one.name === label)) values.push({ name: label, value: String(model.get(name) ?? 0n) });
      void indexTerm;
    }
  }
  const failing = model && translator ? parts(goal).filter((part) => { const again = new Translator(types); const formula = again.truth(part, true); return !satisfied(formula, model); }).map((part) => (part.kind === 'truth' ? final : show(part))) : [];
  if (verdict === 'refuted' && !model) verdict = 'unknown';
  return {
    start: show(way.prop), steps, skipped: rows.length - shown.length, goal: final, verdict, model: values, failing,
    facts: base.map(({ from: _, ...fact }) => ({ ...fact, text: show(fact.term) })).filter((fact, index, list) => (verdict === 'proved' ? fact.used : kept.has(base[index]!.from)) && list.findIndex(({ text }) => text === fact.text) === index),
    lines: [...new Set(way.events.map(({ line }) => line))],
    ...(model ? { inputs: inputsOf(fn, model, translator!) } : {}),
  } as CtWay;
}
const satisfied = (formula: Formula, model: Model): boolean => (formula.kind === 'fact'
  ? (formula.fact.op === 'ge' ? evaluate(formula.fact.poly, model) >= 0n : evaluate(formula.fact.poly, model) === 0n)
  : formula.kind === 'and' ? formula.of.every((one) => satisfied(one, model)) : formula.of.some((one) => satisfied(one, model)));

/** The arguments that belong to a set of numbers; undefined if a slice would be too long to build. */
function inputsOf(fn: RtFunction, model: Model, translator: Translator): Value[] | undefined {
  const inputs: Value[] = [];
  for (const { entry, type } of fn.params) {
    if (!isSlice(type)) { const value = model.get(entry) ?? 0n; inputs.push(type === 'bool' ? value === 1n : value); continue; }
    const length = model.get(`length ${entry}`) ?? 0n;
    if (length > 2000n) return undefined;
    const items = Array.from({ length: Number(length) }, () => 0n);
    for (const { of, index, name } of translator.items.values()) if (of === entry) { const at = evaluate(index, model); if (at >= 0n && at < length) items[Number(at)] = model.get(name) ?? 0n; }
    inputs.push(items);
  }
  return inputs;
}

/* ----------------------------------------------------------------- running */

type Value = bigint | boolean | bigint[];
class Stop extends Error { constructor(public line: number, message: string) { super(message); } }
class Broken extends Error { constructor(public goal: string, public fn: string, public line: number) { super(goal); } }

/** Runs the program. `watch` also computes the contracts, which no real program does, and stops at the first that is broken. */
class Machine {
  steps = 0;
  operations = 0;
  readonly checks = { overflow: 0, zero: 0, bounds: 0 };
  readonly printed: string[] = [];
  private depth = 0;
  constructor(private program: RtProgram, private mode: CtRun['mode'], private watch = false, private most = CT_LIMITS.steps) {}

  term(term: RtTerm, names: Map<string, Value>): Value {
    switch (term.kind) {
      case 'number': return term.value;
      case 'truth': return term.value;
      case 'name': return names.get(term.name)!;
      case 'list': return term.items;
      case 'length': return BigInt((this.term(term.of, names) as bigint[]).length);
      case 'item': return (this.term(term.of, names) as bigint[])[Number(this.term(term.index, names))]!;
      case 'cast': { const value = this.term(term.of, names) as bigint; return value & RT_MOST[term.to]; }
      case 'math': {
        const [left, right] = [this.term(term.left, names) as bigint, this.term(term.right, names) as bigint];
        if (term.type) this.operations++;
        const value = math(term.op, left, right);
        return term.type ? BigInt.asUintN(term.type === 'u8' ? 8 : term.type === 'u32' ? 32 : 64, value) : value;
      }
      case 'order': {
        const [left, right] = [this.term(term.left, names), this.term(term.right, names)];
        return typeof left === 'boolean' ? (left === right) === (term.op === '≡') : compare(term.op, left as bigint, right as bigint);
      }
      case 'both': return this.term(term.left, names) === true && this.term(term.right, names) === true;
      case 'either': return this.term(term.left, names) === true || this.term(term.right, names) === true;
      case 'implies': return this.term(term.left, names) !== true || this.term(term.right, names) === true;
      case 'not': return this.term(term.of, names) !== true;
    }
  }
  /** Without the limits of the machine's numbers, as a contract sees it. */
  private exact(term: RtTerm, names: Map<string, Value>): Value { const { operations } = this; const value = this.term(strip(term), names); this.operations = operations; return value; }
  private insist(goal: string, fn: string, prop: RtTerm, names: Map<string, Value>, line: number) { if (this.watch && this.exact(prop, names) !== true) throw new Broken(goal, fn, line); }

  call(fn: RtFunction, args: Value[]): Value {
    if (++this.depth > CT_LIMITS.depth) throw new Stop(fn.line, T('调用太深，停在这里。'));
    const names = new Map<string, Value>(fn.params.map((param, index) => [param.entry, args[index]!]));
    const result = this.run(fn, fn.body, names);
    this.depth--;
    if (this.watch && result !== undefined) {
      const after = new Map<string, Value>([...fn.params.map((param, index): [string, Value] => [param.entry, args[index]!]), ['result', result]]);
      for (const clause of fn.ensures) this.insist(clause.name ? `returns-clause-${clause.name}` : fn.ensures.length > 1 ? `returns-${fn.ensures.indexOf(clause) + 1}` : 'returns', fn.name, clause.prop, after, clause.line);
    }
    return result ?? false;
  }
  private run(fn: RtFunction, statements: RtStatement[], names: Map<string, Value>): Value | undefined {
    for (const one of statements) {
      if (++this.steps > this.most) throw new Stop(one.line, T('走了太多步还没有结束，停在这里。'));
      switch (one.kind) {
        case 'check': {
          if (!one.guards.every((guard) => this.exact(guard, names) === true)) break;
          const good = this.exact(one.prop, names) === true;
          if (this.watch && !good) throw new Broken(one.goal, fn.name, one.line);
          if (this.mode === 'proven' || one.check === 'cast') break;
          const kind = one.check === 'in_bounds' ? 'bounds' : one.check === 'nonzero_div' || one.check === 'nonzero_rem' ? 'zero' : 'overflow';
          if (kind === 'overflow' && this.mode === 'release') break;
          this.checks[kind]++;
          if (!good) throw new Stop(one.line, message(one, (term) => this.exact(term, names)));
          break;
        }
        case 'set': names.set(one.name, this.term(one.value, names)); break;
        case 'call': {
          const callee = this.program.functions.get(one.function)!;
          const args = one.args.map((arg) => this.term(arg, names));
          if (this.watch) {
            const inner = new Map<string, Value>(callee.params.map((param, index) => [param.entry, args[index]!]));
            for (const clause of callee.requires) this.insist(`${one.name}-requires${clause.name ? `-${clause.name}` : callee.requires.length > 1 ? `-${callee.requires.indexOf(clause) + 1}` : ''}`, fn.name, clause.prop, inner, one.line);
            if (fn.total && callee.size && fn.size && reaches(this.program, callee.name, fn.name) && !((this.exact(callee.size.prop, inner) as bigint) < (this.exact(fn.size.prop, names) as bigint))) throw new Broken(`${one.name}-smaller`, fn.name, one.line);
          }
          names.set(one.name, this.call(callee, args));
          break;
        }
        case 'if': { const done = this.run(fn, this.term(one.condition, names) === true ? one.then : one.otherwise, names); if (done !== undefined) return done; break; }
        case 'while': {
          if (one.invariant) this.insist(`${one.label}-init`, fn.name, one.invariant.prop, names, one.invariant.line);
          for (;;) {
            if (++this.steps > this.most) throw new Stop(one.line, T('走了太多步还没有结束，停在这里。'));
            const measure = this.watch && fn.total && one.measure ? (this.exact(one.measure.prop, names) as bigint) : 0n;
            this.run(fn, one.head, names);
            if (this.term(one.condition, names) !== true) break;
            const done = this.run(fn, one.body, names);
            if (done !== undefined) return done;
            if (one.invariant) this.insist(`${one.label}-preserved`, fn.name, one.invariant.prop, names, one.invariant.line);
            if (this.watch && fn.total && one.measure && !((this.exact(one.measure.prop, names) as bigint) < measure)) throw new Broken(`${one.label}-smaller`, fn.name, one.measure.line);
          }
          break;
        }
        case 'prove': this.insist(one.goal, fn.name, one.clause.prop, names, one.line); break;
        case 'return': return this.term(one.value, names);
        case 'print': {
          const values = one.args.map((arg) => String(this.term(arg, names)));
          this.printed.push(one.format.split('{}').reduce((text, piece, index) => text + values[index - 1]! + piece));
          break;
        }
      }
    }
    return undefined;
  }
}
/** The same term computed with unlimited numbers. */
function strip(term: RtTerm): RtTerm {
  switch (term.kind) {
    case 'math': return { kind: 'math', op: term.op, left: strip(term.left), right: strip(term.right) };
    case 'cast': return strip(term.of);
    case 'item': return { ...term, index: strip(term.index) };
    case 'not': return { kind: 'not', of: strip(term.of) };
    case 'order': return { ...term, left: strip(term.left), right: strip(term.right) };
    case 'both': case 'either': case 'implies': return { kind: term.kind, left: strip(term.left), right: strip(term.right) };
    default: return term;
  }
}
/** The words of Rust's panics. */
function message(check: RtStatement & { kind: 'check' }, value: (term: RtTerm) => Value): string {
  switch (check.check) {
    case 'overflow_add': return 'attempt to add with overflow';
    case 'overflow_sub': return 'attempt to subtract with overflow';
    case 'overflow_mul': return 'attempt to multiply with overflow';
    case 'nonzero_div': return 'attempt to divide by zero';
    case 'nonzero_rem': return 'attempt to calculate the remainder with a divisor of zero';
    default: { const { left, right } = check.prop as RtTerm & { kind: 'order' }; return `index out of bounds: the len is ${String(value(right))} but the index is ${String(value(left))}`; }
  }
}
function run(program: RtProgram, mode: CtRun['mode'], watch = false): CtRun {
  const machine = new Machine(program, mode, watch);
  const done = (more: Partial<CtRun> = {}): CtRun => ({ mode, printed: machine.printed, checks: machine.checks, operations: machine.operations, ...more });
  try { machine.call(program.main, []); return done(); } catch (error) {
    if (error instanceof Stop) return done({ end: { line: error.line, message: error.message } });
    if (error instanceof Broken) return done({ broken: { goal: error.goal, function: error.fn, line: error.line } });
    throw error;
  }
}
export const runMain = (source: string, mode: CtRun['mode'], watch = false): CtRun => { const read = readRattle(source); if (!read.ok) throw new Error(read.issue.message); return run(read.program, mode, watch); };

/** Runs one function with the contracts computed along the way. The first goal that is broken, if any. */
export function trial(program: RtProgram, fn: RtFunction, inputs: Value[]): { broken?: { goal: string; function: string }; fits: boolean; ended: boolean; steps: number } {
  const machine = new Machine(program, 'proven', true, CT_LIMITS.trial);
  const names = new Map<string, Value>(fn.params.map((param, index) => [param.entry, inputs[index]!]));
  if (!fn.requires.every((clause) => machine.term(strip(clause.prop), names) === true)) return { fits: false, ended: true, steps: 1 };
  try { machine.call(fn, inputs); return { fits: true, ended: true, steps: machine.steps }; } catch (error) {
    if (error instanceof Broken) return { fits: true, ended: true, steps: machine.steps, broken: { goal: error.goal, function: error.fn } };
    if (error instanceof Stop) return { fits: true, ended: false, steps: machine.steps };
    throw error;
  }
}
const written = (fn: RtFunction, inputs: Value[]): CtValue[] => fn.params.map(({ name }, index) => { const value = inputs[index]!; return { name, value: Array.isArray(value) ? `[${value.length > 12 ? `${value.slice(0, 12).join(', ')}, …` : value.join(', ')}]` : String(value) }; });
/** Small and large numbers for every parameter, one after the other. */
export function* guesses(fn: RtFunction): Generator<Value[]> {
  const pool = (type: RtType): Value[] => {
    if (type === 'bool') return [false, true];
    if (isNumber(type)) return [0n, 1n, 2n, 3n, 5n, 7n, 10n, 100n, RT_MOST[type], RT_MOST[type] - 1n];
    const most = RT_MOST[itemType(type)];
    return [[], [0n], [1n], [most], [1n, 2n], [2n, 1n], [3n, 3n, 3n], [1n, 2n, 3n, 4n], [most, most, most], [5n, 0n, most, 1n, 2n]];
  };
  const pools = fn.params.map(({ type }) => pool(type));
  const total = pools.reduce((all, one) => all * one.length, 1);
  // Steps that share no factor with the total reach all combinations, but mix the parameters early.
  let step = 7;
  while (total % step === 0 || gcd(total, step) !== 1) step += 2;
  for (let count = 0, at = 0; count < Math.min(total, CT_LIMITS.tries); count++, at = (at + step) % total) { let rest = at; yield pools.map((one) => { const value = one[rest % one.length]!; rest = Math.floor(rest / one.length); return value; }); }
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

function replay(program: RtProgram, goal: Open, ways: (CtWay & { inputs?: Value[] })[], purse: Purse): CtReplay {
  const fn = program.functions.get(goal.function)!;
  if (fn === program.main) return { kind: 'fails', inputs: [], tried: 1 };
  let other: CtReplay | undefined;
  let tried = 0;
  const look = (inputs: Value[]): CtReplay | undefined => {
    const result = trial(program, fn, inputs);
    purse.steps -= result.steps;
    if (!result.fits) return undefined;
    tried++;
    if (!result.broken) return undefined;
    if (result.broken.goal === goal.name && result.broken.function === fn.name) return { kind: 'fails', inputs: written(fn, inputs), tried };
    other ??= { kind: 'other', inputs: written(fn, inputs), goal: result.broken.function === fn.name ? result.broken.goal : `${result.broken.function}: ${result.broken.goal}` };
    return undefined;
  };
  const own = ways.filter(({ verdict }) => verdict === 'refuted');
  for (const { inputs } of own) if (inputs) { const found = look(inputs); if (found) return found; }
  for (const inputs of guesses(fn)) { if (purse.steps <= 0) break; const found = look(inputs); if (found) return found; }
  return other ?? { kind: own.some(({ inputs }) => inputs) ? 'never' : 'large', tried };
}

/* ------------------------------------------------------------------- lesson */

/** What a goal of each kind asks for. */
export function asksFor(kind: CtGoalKind): string {
  switch (kind) {
    case 'overflow_add': case 'overflow_mul': return T('算出来的数要放得进它的类型，否则就溢出。');
    case 'overflow_sub': return T('减出来不能比 0 小，这里没有负数。');
    case 'nonzero_div': case 'nonzero_rem': return T('除数不能是 0。');
    case 'cast': return T('转成更小的类型，数要放得下。');
    case 'in_bounds': return T('下标要小于切片的长度。');
    case 'requires': return T('调用别人以前，要证明对方的 requires。');
    case 'ends': return T('写了 #[total] 的函数，只能调用也写了 #[total] 的函数。');
    case 'smaller': return T('度量每一轮都要变小，循环或递归才一定会停。');
    case 'init': return T('第一次走到循环时，不变式已经成立。');
    case 'preserved': return T('假设一轮开始时不变式成立，走完这一轮还要成立。');
    case 'prove': return T('prove! 里的话要证明，以后的目标可以拿来用。');
    case 'returns': return T('函数返回时，ensures 要成立。');
  }
}
const list = (values: CtValue[]) => values.map(({ name, value }) => `${name} = ${value}`).join(', ');
export function tellReplay(goal: CtGoal, program: RtProgram): string {
  const { replay } = goal;
  if (!replay) return '';
  if (replay.kind === 'fails') return goal.function === program.main.name ? T('main 里写的就是这些数，运行到这里就错了。') : replay.inputs.length ? T('用 {#0} 真的运行一次，就在这里出错。', list(replay.inputs)) : T('真的运行一次，就在这里出错。');
  if (replay.kind === 'other') return T('用 {#0} 真的运行一次，先在另一个目标出错：{#1}。', list(replay.inputs), replay.goal);
  if (replay.kind === 'large') return T('反例里的切片太长，这里放不下，没有运行。');
  return T('可是换着输入试了 {#0} 次，没有一次在这里出错。多半不是程序错了，是已知的事实不够：不变式或契约写得太弱。', replay.tried);
}
function tell(goal: CtGoal, way: CtWay): string {
  const verdict = way.verdict === 'proved' ? T('倒着走回函数开头，剩下的问题找不到反例：证明了。')
    : way.verdict === 'refuted' ? T('倒着走回函数开头，剩下的问题有反例：证不出来。')
    : way.verdict === 'unknown' ? T('证明器找不到反例，也说不出为什么没有：它不知道。')
    : goal.kind === 'ends' ? T('被调用的函数没有写 #[total]，不能保证它会结束。') : T('这里没有写 measure，不能证明它会停。');
  return sentences([asksFor(goal.kind), goal.ways.length > 1 ? T('有 {#0} 条路通到这里，这是第 {#1} 条。', goal.ways.length, goal.ways.indexOf(way) + 1) : '', verdict].filter(Boolean));
}

export function analyzeContracts(source: string): { ok: true; analysis: CtAnalysis } | { ok: false; issue: RtIssue } {
  const read = readRattle(source);
  if (!read.ok) return read;
  const { program } = read;
  const purse: Purse = { left: CT_LIMITS.work, steps: CT_LIMITS.trials };
  try {
    const goals = [...program.functions.values()].flatMap((fn) => collect(program, fn).map((open): CtGoal => {
      const ways = open.ways.map((way) => backwards(fn, way, purse));
      const verdict = (['missing', 'refuted', 'unknown'] as const).find((one) => ways.some((way) => way.verdict === one)) ?? 'proved';
      const { ways: _, ...rest } = open;
      return { ...rest, ways, verdict, replay: verdict === 'refuted' ? replay(program, open, ways, purse) : undefined };
    }));
    const empty: CtAnalysis['empty'] = [];
    for (const fn of program.functions.values()) if (fn.requires.length && ask(fn.requires.map(({ prop }) => prop), undefined, fn.types, purse).answer.kind === 'none') empty.push({ function: fn.name, line: fn.requires[0]!.line, of: 'requires' });
    const proven = goals.every(({ verdict }) => verdict === 'proved');
    const runs = (['debug', 'release', ...(proven ? ['proven' as const] : [])] as const).map((mode) => run(program, mode));
    const frames = goals.flatMap((goal, index) => goal.ways.map((way, at): CtFrame => ({ line: goal.line, goal: index, way: at, message: tell(goal, way) })));
    if (!frames.length) frames.push({ line: 1, goal: -1, way: -1, message: T('这个程序没有要证明的地方。') });
    return { ok: true, analysis: { program, goals, frames, empty, proven, runs } };
  } catch (error) {
    if (error instanceof TooWide) return { ok: false, issue: { message: T('通往各个目标的路太多。请减少连续的 if，或者把函数拆小。'), start: 0, end: 1 } };
    throw error;
  }
}
