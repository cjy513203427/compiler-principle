/**
 * Whole-number arithmetic for the proof obligations of lab 91: does a set of facts about integers have a solution? Linear facts
 * are decided with the Omega test (William Pugh, 1991): equalities are solved away, then one variable after the other is
 * eliminated. A product of variables is an unknown of its own, helped only by multiplying facts with each other.
 */

/** A sum of products: `x*y` is stored under the key `x*y`, the constant under the empty key. */
export type Poly = Map<string, bigint>;
export type Fact = { op: 'ge' | 'eq'; poly: Poly };
export type Formula =
  | { kind: 'fact'; fact: Fact }
  | { kind: 'and' | 'or'; of: Formula[] };
export type Model = Map<string, bigint>;
/** `work` counts the facts looked at. The same question always costs the same. */
export type Answer = ({ kind: 'none' } | { kind: 'model'; model: Model } | { kind: 'unknown' }) & { work: number };

export const ARITH_LIMITS = { cases: 400, facts: 1500, work: 30_000, products: 90 };

const SEPARATOR = '*';
export const constant = (value: bigint): Poly => (value ? new Map([['', value]]) : new Map());
export const variable = (name: string): Poly => new Map([[name, 1n]]);
export function plus(left: Poly, right: Poly, times = 1n): Poly {
  const sum = new Map(left);
  for (const [key, value] of right) { const next = (sum.get(key) ?? 0n) + value * times; if (next) sum.set(key, next); else sum.delete(key); }
  return sum;
}
export const scale = (poly: Poly, by: bigint): Poly => (by ? new Map([...poly].map(([key, value]) => [key, value * by])) : new Map());
export function multiply(left: Poly, right: Poly): Poly {
  let sum: Poly = new Map();
  for (const [a, x] of left) for (const [b, y] of right) {
    const key = [...(a ? a.split(SEPARATOR) : []), ...(b ? b.split(SEPARATOR) : [])].sort().join(SEPARATOR);
    sum = plus(sum, new Map([[key, x * y]]));
  }
  return sum;
}
export const constantOf = (poly: Poly): bigint | undefined => (poly.size === 0 ? 0n : poly.size === 1 && poly.has('') ? poly.get('') : undefined);
export const polyKey = (poly: Poly): string => [...poly].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => `${value}${key && SEPARATOR}${key}`).join('+') || '0';
export const evaluate = (poly: Poly, model: Model): bigint =>
  [...poly].reduce((sum, [key, value]) => sum + value * (key ? key.split(SEPARATOR).reduce((all, name) => all * (model.get(name) ?? 0n), 1n) : 1n), 0n);
export const holds = ({ op, poly }: Fact, model: Model) => (op === 'ge' ? evaluate(poly, model) >= 0n : evaluate(poly, model) === 0n);

const abs = (value: bigint) => (value < 0n ? -value : value);
const gcd = (a: bigint, b: bigint): bigint => { let [x, y] = [abs(a), abs(b)]; while (y) [x, y] = [y, x % y]; return x; };
/** Rounded down, also for negative numbers. */
const floor = (a: bigint, b: bigint) => { const q = a / b; return a % b !== 0n && (a < 0n) !== (b < 0n) ? q - 1n : q; };
const ceil = (a: bigint, b: bigint) => -floor(-a, b);

class TooMuch extends Error {}
type Budget = { work: number };

/** The same fact with small numbers; undefined if it always holds, false if it never does. */
function tidy({ op, poly }: Fact): Fact | undefined | false {
  let divisor = 0n;
  for (const [key, value] of poly) if (key) divisor = gcd(divisor, value);
  const rest = poly.get('') ?? 0n;
  if (!divisor) return (op === 'ge' ? rest >= 0n : rest === 0n) ? undefined : false;
  if (divisor === 1n) return { op, poly };
  if (op === 'eq' && rest % divisor) return false;
  const smaller: Poly = new Map();
  for (const [key, value] of poly) { const next = key ? value / divisor : floor(rest, divisor); if (next) smaller.set(key, next); }
  return { op, poly: smaller };
}
/** Replaces one name; every key counts as a name here, products too. */
const put = (poly: Poly, name: string, by: Poly): Poly => { const times = poly.get(name); if (!times) return poly; const rest = new Map(poly); rest.delete(name); return plus(rest, by, times); };
const valueAt = (poly: Poly, model: Model) => [...poly].reduce((sum, [key, value]) => sum + value * (key ? (model.get(key) ?? 0n) : 1n), 0n);

/** A solution of linear facts, in which each product is a name like any other. */
function omega(facts: Fact[], budget: Budget, fresh = 0): Model | undefined {
  budget.work -= facts.length + 1;
  if (budget.work < 0) throw new TooMuch();
  // Equalities first.
  const kept = new Map<string, Fact>();
  for (const fact of facts) {
    const one = tidy(fact);
    if (one === false) return undefined;
    if (!one) continue;
    const shape = `${one.op}${polyKey(new Map([...one.poly].filter(([key]) => key)))}`;
    const old = kept.get(shape);
    if (!old) kept.set(shape, one);
    else if (one.op === 'eq') { if ((old.poly.get('') ?? 0n) !== (one.poly.get('') ?? 0n)) return undefined; }
    else if ((one.poly.get('') ?? 0n) < (old.poly.get('') ?? 0n)) kept.set(shape, one);
  }
  const list = [...kept.values()];
  if (!list.length) return new Map();
  if (list.length > ARITH_LIMITS.facts) throw new TooMuch();
  const equality = list.filter(({ op }) => op === 'eq').sort((a, b) => a.poly.size - b.poly.size)[0];
  if (equality) {
    const rest = list.filter((fact) => fact !== equality);
    const names = [...equality.poly].filter(([key]) => key).sort(([a, x], [b, y]) => { const by = abs(x) - abs(y); return by < 0n ? -1 : by > 0n ? 1 : a < b ? -1 : 1; });
    const [name, times] = names[0]!;
    if (abs(times) === 1n) {
      const others = new Map(equality.poly);
      others.delete(name);
      const by = scale(others, -times);
      const model = omega(rest.map(({ op, poly }) => ({ op, poly: put(poly, name, by) })), budget, fresh);
      return model && model.set(name, valueAt(by, model));
    }
    // No name stands alone: a new unknown makes the numbers smaller.
    const modulus = abs(times) + 1n;
    const hat = (value: bigint) => value - modulus * floor(2n * value + modulus, 2n * modulus);
    const extra = `\u0000${fresh}`;
    const sum: Poly = new Map([[extra, -modulus]]);
    for (const [key, value] of equality.poly) { const next = hat(value); if (next) sum.set(key, next); }
    // hat(times) is 1 or -1, so this equality gives the name.
    const sign = hat(times);
    const others = new Map(sum);
    others.delete(name);
    const by = scale(others, -sign);
    const model = omega(list.map(({ op, poly }) => ({ op, poly: put(poly, name, by) })), budget, fresh + 1);
    if (!model) return undefined;
    model.set(name, valueAt(by, model));
    model.delete(extra);
    return model;
  }
  // Two facts that leave no room between them.
  for (const [shape, one] of kept) {
    const other = kept.get(`ge${polyKey(new Map([...one.poly].filter(([key]) => key).map(([key, value]) => [key, -value])))}`);
    if (other && shape !== undefined && (one.poly.get('') ?? 0n) + (other.poly.get('') ?? 0n) < 0n) return undefined;
  }
  // The name whose elimination is exact, or else costs the least.
  const names = [...new Set(list.flatMap(({ poly }) => [...poly.keys()].filter(Boolean)))].sort();
  const cost = (name: string) => {
    let [low, high, exactLow, exactHigh] = [0, 0, true, true];
    for (const { poly } of list) { const times = poly.get(name); if (!times) continue; if (times > 0n) { low++; if (times !== 1n) exactLow = false; } else { high++; if (times !== -1n) exactHigh = false; } }
    return { name, exact: exactLow || exactHigh || !low || !high, size: low * high - low - high };
  };
  const [best] = names.map(cost).sort((a, b) => Number(b.exact) - Number(a.exact) || a.size - b.size);
  const { name, exact } = best!;
  const without = list.filter(({ poly }) => !poly.has(name));
  const bounds = list.filter(({ poly }) => poly.has(name)).map(({ poly }) => { const times = poly.get(name)!; const rest = new Map(poly); rest.delete(name); return { times: abs(times), rest, low: times > 0n }; });
  const [lows, highs] = [bounds.filter(({ low }) => low), bounds.filter(({ low }) => !low)];
  /** Between the bounds, the value next to zero. */
  const choose = (model: Model) => {
    const from = lows.map(({ times, rest }) => ceil(-valueAt(rest, model), times));
    const to = highs.map(({ times, rest }) => floor(valueAt(rest, model), times));
    const low = from.length ? from.reduce((a, b) => (a > b ? a : b)) : undefined;
    const high = to.length ? to.reduce((a, b) => (a < b ? a : b)) : undefined;
    if (low !== undefined && high !== undefined && low > high) return undefined;
    return model.set(name, low !== undefined && low > 0n ? low : high !== undefined && high < 0n ? high : 0n);
  };
  const shadow = (dark: boolean): Fact[] => [...without, ...lows.flatMap((low) => highs.map((high): Fact => {
    const poly = plus(scale(low.rest, high.times), high.rest, low.times);
    return { op: 'ge', poly: dark ? plus(poly, constant(-(low.times - 1n) * (high.times - 1n))) : poly };
  }))];
  if (exact) { const model = omega(shadow(false), budget, fresh); return model && choose(model); }
  if (!omega(shadow(false), budget, fresh)) return undefined;
  const dark = omega(shadow(true), budget, fresh);
  if (dark) return choose(dark);
  // Solutions close to a lower bound may still be left.
  const most = highs.reduce((all, { times }) => (times > all ? times : all), 0n);
  for (const { times, rest } of lows) {
    const last = (most * times - most - times) / most;
    for (let step = 0n; step <= last; step++) {
      const model = omega([...list, { op: 'eq', poly: plus(plus(rest, constant(-step)), new Map([[name, times]])) }], budget, fresh);
      if (model) return model;
    }
  }
  return undefined;
}

/** Puts a sum in place of a name everywhere, inside products too. */
const insert = (poly: Poly, name: string, by: Poly): Poly => {
  if (![...poly.keys()].some((key) => key.split(SEPARATOR).includes(name))) return poly;
  let sum: Poly = new Map();
  for (const [key, value] of poly) sum = plus(sum, (key ? key.split(SEPARATOR) : []).reduce((all, one) => multiply(all, one === name ? by : variable(one)), constant(value)));
  return sum;
};
/** With products around, equal names have to become one name first: `i <= n` and `n <= i` make `i*i` and `n*n` the same. */
function merge(facts: Fact[]): { facts: Fact[]; undo: (model: Model) => Model } {
  let rest = facts;
  const done: { name: string; by: Poly }[] = [];
  while (rest.some(({ poly }) => degree(poly) > 1)) {
    const linear = rest.filter(({ poly }) => degree(poly) === 1);
    const seen = new Set(linear.map(({ op, poly }) => op + polyKey(poly)));
    let found: { name: string; by: Poly } | undefined;
    for (const { op, poly } of linear) {
      if (op !== 'eq' && !seen.has(`ge${polyKey(scale(poly, -1n))}`)) continue;
      const alone = [...poly].find(([key, value]) => key && abs(value) === 1n);
      if (!alone) continue;
      const others = new Map(poly);
      others.delete(alone[0]);
      found = { name: alone[0], by: scale(others, -alone[1]) };
      break;
    }
    if (!found) break;
    const { name, by } = found;
    done.push(found);
    rest = rest.map(({ op, poly }) => ({ op, poly: insert(poly, name, by) }));
  }
  return { facts: rest, undo: (model) => { for (const { name, by } of [...done].reverse()) model.set(name, evaluate(by, model)); return model; } };
}

const names = (poly: Poly) => new Set([...poly.keys()].flatMap((key) => (key ? key.split(SEPARATOR) : [])));
const degree = (poly: Poly) => Math.max(0, ...[...poly.keys()].map((key) => (key ? key.split(SEPARATOR).length : 0)));
/** Facts that follow by multiplying two others: from `a >= 0` and `b >= 0`, `a*b >= 0`. */
function products(facts: Fact[]): Fact[] {
  const wanted = new Set(facts.flatMap(({ poly }) => [...poly.keys()].filter((key) => key.includes(SEPARATOR))));
  if (!wanted.size) return [];
  const inside = new Set([...wanted].flatMap((key) => key.split(SEPARATOR)));
  const linear = facts.filter(({ poly }) => degree(poly) === 1 && [...names(poly)].every((name) => inside.has(name)));
  const found: Fact[] = [];
  linear.forEach((left, index) => linear.slice(index).forEach((right) => {
    const poly = multiply(left.poly, right.poly);
    // A product that was never mentioned brings only new unknowns.
    if (![...poly.keys()].every((key) => !key.includes(SEPARATOR) || wanted.has(key))) return;
    found.push({ op: left.op === 'eq' || right.op === 'eq' ? 'eq' : 'ge', poly });
  }));
  return found.slice(0, ARITH_LIMITS.products);
}

/** Looks for whole numbers that make all formulas true. Gives up once `most` facts were looked at. */
export function solve(formulas: Formula[], most = ARITH_LIMITS.work): Answer {
  const budget: Budget = { work: most };
  let cases = 0;
  let unsure = false;
  const search = (waiting: Formula[], facts: Fact[], open: Formula[][]): Model | undefined => {
    if (++cases > ARITH_LIMITS.cases) throw new TooMuch();
    const stack = [...waiting];
    const known = [...facts];
    const choices = [...open];
    for (let next = stack.pop(); next; next = stack.pop()) {
      if (next.kind === 'fact') known.push(next.fact);
      else if (next.kind === 'and') stack.push(...next.of);
      else if (next.of.length === 1) stack.push(next.of[0]!);
      else choices.push(next.of);
    }
    const { facts: merged, undo } = merge(known);
    budget.work -= known.length;
    let model = omega(merged, budget);
    if (!model) return undefined;
    if (choices.length) {
      const [first, ...later] = [...choices].sort((a, b) => a.length - b.length);
      for (const one of first!) { const found = search([one], known, later); if (found) return found; }
      return undefined;
    }
    const real = (one: Model): Model | undefined => {
      const base: Model = undo(new Map([...new Set(known.flatMap(({ poly }) => [...names(poly)]))].map((name) => [name, one.get(name) ?? 0n])));
      return known.every((fact) => holds(fact, base)) ? base : undefined;
    };
    const good = real(model);
    if (good) return good;
    model = omega([...merged, ...products(merged)], budget);
    if (!model) return undefined;
    const better = real(model);
    if (!better) unsure = true;
    return better;
  };
  try {
    const model = search([{ kind: 'and', of: formulas }], [], []);
    const work = most - budget.work;
    return model ? { kind: 'model', model, work } : { kind: unsure ? 'unknown' : 'none', work };
  } catch (error) {
    if (error instanceof TooMuch || error instanceof RangeError) return { kind: 'unknown', work: most - budget.work };
    throw error;
  }
}
