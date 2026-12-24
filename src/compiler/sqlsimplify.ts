import type { SqCompare, SqValue } from './sqllang';
import { sqColumnOf, sqColumns, strip, type SqBlock, type SqColumnRef, type SqCondition, type SqCore } from './sqlcheck';
import { sqConditionText } from './sqltext';

// Rewrites the conditions of `where` before anything is read. A row counts only if its condition is true; "unknown", which null
// brings in, is as good as false there. Every rule below keeps the rows for which all the conditions are true.

export type SqRule = 'split' | 'turn' | 'spread' | 'fold' | 'constant' | 'range' | 'self' | 'twice' | 'needless' | 'implied' | 'subquery';
export interface SqRewrite { block: number; rule: SqRule; before: string[]; after: string[]; /** The lines of `after` that are new. */ fresh: boolean[]; /** The lines of `before` that are gone. */ gone: boolean[]; what: string }
export interface SqSimple { block: SqBlock; rewrites: SqRewrite[]; /** The same block, simplified; subqueries in it as well. */ simple: SqBlock }

const FLIP: Record<SqCompare, SqCompare> = { '=': '=', '<>': '<>', '<': '>', '<=': '>=', '>': '<', '>=': '<=' };
const OPPOSITE: Record<SqCompare, SqCompare> = { '=': '<>', '<>': '=', '<': '>=', '<=': '>', '>': '<=', '>=': '<' };
const TRUE: SqCondition = { kind: 'truth', value: 'true' };
const FALSE: SqCondition = { kind: 'truth', value: 'false' };
export const sqKey = (core: SqCore | SqCondition) => JSON.stringify(strip(core));
const both = (left: SqCondition, right: SqCondition): SqCondition => ({ kind: 'and', parts: [left, right] });

export function sqCompareValues(op: SqCompare, left: SqValue, right: SqValue): boolean | null {
  if (left === null || right === null) return null;
  switch (op) {
    case '=': return left === right;
    case '<>': return left !== right;
    case '<': return left < right;
    case '<=': return left <= right;
    case '>': return left > right;
    case '>=': return left >= right;
  }
}

/** Takes `not`, `between` and lists apart, so that only comparisons, null tests and subqueries under `and` and `or` remain. */
export function sqSpread(core: SqCondition, not = false): SqCondition {
  switch (core.kind) {
    case 'not': return sqSpread(core.value, !not);
    case 'compare': return not ? { ...core, op: OPPOSITE[core.op] } : core;
    case 'null': case 'in': case 'exists': return not ? { ...core, not: !core.not } : core;
    case 'truth': return not && core.value !== 'unknown' ? (core.value === 'true' ? FALSE : TRUE) : core;
    case 'and': case 'or': return flat({ kind: (core.kind === 'and') !== not ? 'and' : 'or', parts: core.parts.map((part) => sqSpread(part, not)) });
    case 'between': {
      const away = core.not !== not;
      return away ? { kind: 'or', parts: [{ kind: 'compare', op: '<', left: core.value, right: core.low }, { kind: 'compare', op: '>', left: core.value, right: core.high }] }
        : both({ kind: 'compare', op: '>=', left: core.value, right: core.low }, { kind: 'compare', op: '<=', left: core.value, right: core.high });
    }
    case 'list': {
      const away = core.not !== not;
      const parts: SqCondition[] = core.items.map((item) => ({ kind: 'compare', op: away ? '<>' : '=', left: core.value, right: item }));
      return parts.length === 1 ? parts[0] : { kind: away ? 'and' : 'or', parts };
    }
  }
}
function flat(core: SqCondition & { kind: 'and' | 'or' }): SqCondition {
  return { kind: core.kind, parts: core.parts.flatMap((part) => (part.kind === core.kind ? (flat(part as SqCondition & { kind: 'and' | 'or' }) as { parts: SqCondition[] }).parts : [part])) };
}
const listed = (core: SqCondition): SqCondition[] => (core.kind === 'and' ? core.parts : [core]);

/** The value, if it does not depend on any row. */
export function sqFoldValue(core: SqCore): SqCore {
  if (core.kind === 'negate') { const value = sqFoldValue(core.value); return value.kind === 'value' ? { kind: 'value', value: value.value === null ? null : 0 - (value.value as number) } : value === core.value ? core : { ...core, value }; }
  if (core.kind !== 'binary') return core;
  const [left, right] = [sqFoldValue(core.left), sqFoldValue(core.right)];
  if ((left.kind === 'value' && left.value === null) || (right.kind === 'value' && right.value === null)) return { kind: 'value', value: null };
  if (left.kind === 'value' && right.kind === 'value') { const [a, b] = [left.value as number, right.value as number]; return { kind: 'value', value: core.op === '+' ? a + b : core.op === '-' ? a - b : a * b }; }
  return left === core.left && right === core.right ? core : { ...core, left, right };
}

/** Puts the constant on the right, so that the other rules need to know only one way of writing. */
function turn(core: SqCondition): SqCondition {
  if (core.kind === 'compare') return core.left.kind === 'value' && core.right.kind !== 'value' ? { kind: 'compare', op: FLIP[core.op], left: core.right, right: core.left } : core;
  if (core.kind !== 'and' && core.kind !== 'or') return core;
  const parts = core.parts.map(turn);
  return parts.every((part, index) => part === core.parts[index]) ? core : { ...core, parts };
}

/** Works out what can be known without any row. Under `and` and `or` without `not`, unknown is the same as false. */
function fold(core: SqCondition, block: SqBlock): SqCondition {
  switch (core.kind) {
    case 'compare': {
      const { op } = core;
      const [left, right] = [sqFoldValue(core.left), sqFoldValue(core.right)];
      if ([left, right].some((side) => side.kind === 'value' && side.value === null)) return FALSE;
      if (left.kind === 'value' && right.kind === 'value') return sqCompareValues(op, left.value, right.value) ? TRUE : FALSE;
      return left === core.left && right === core.right ? core : { kind: 'compare', op, left, right };
    }
    case 'null': {
      const value = sqFoldValue(core.value);
      if (value.kind === 'value') return (value.value === null) !== core.not ? TRUE : FALSE;
      if (value.kind === 'column' && !sqColumnOf(block, value).nullable) return core.not ? TRUE : FALSE;
      return value === core.value ? core : { ...core, value };
    }
    case 'truth': return core.value === 'unknown' ? FALSE : core;
    case 'and': case 'or': {
      const stop = core.kind === 'and' ? 'false' : 'true';
      const parts = core.parts.map((part) => fold(part, block)).filter((part, index, all) => all.findIndex((other) => sqKey(other) === sqKey(part)) === index);
      if (parts.some((part) => part.kind === 'truth' && part.value === stop)) return stop === 'true' ? TRUE : FALSE;
      const rest = parts.filter((part) => part.kind !== 'truth');
      if (!rest.length) return core.kind === 'and' ? TRUE : FALSE;
      if (rest.length === 1) return rest[0];
      return rest.length === core.parts.length && rest.every((part, index) => part === core.parts[index]) ? core : flat({ kind: core.kind, parts: rest });
    }
    default: return core;
  }
}

/** Puts something else in the place of a column, also inside subqueries. */
export function sqReplace<X extends SqCore | SqCondition>(core: X, change: (ref: SqColumnRef) => SqCore): X {
  const go = (item: SqCore | SqCondition): SqCore | SqCondition => {
    switch (item.kind) {
      case 'column': return change(item);
      case 'binary': case 'compare': return { ...item, left: go(item.left) as SqCore, right: go(item.right) as SqCore };
      case 'negate': return { ...item, value: go(item.value) as SqCore };
      case 'null': return { ...item, value: go(item.value) as SqCore };
      case 'not': return { ...item, value: go(item.value) as SqCondition };
      case 'and': case 'or': return { ...item, parts: item.parts.map((part) => go(part) as SqCondition) };
      case 'list': return { ...item, value: go(item.value) as SqCore, items: item.items.map((part) => go(part) as SqCore) };
      case 'between': return { ...item, value: go(item.value) as SqCore, low: go(item.low) as SqCore, high: go(item.high) as SqCore };
      case 'in': return { ...item, value: go(item.value) as SqCore, block: sqReplaceBlock(item.block, change) };
      case 'exists': case 'query': return { ...item, block: sqReplaceBlock(item.block, change) };
      default: return item;
    }
  };
  return go(core) as X;
}
export function sqReplaceBlock(block: SqBlock, change: (ref: SqColumnRef) => SqCore, outer = block.outer): SqBlock {
  const copy: SqBlock = { ...block, outer };
  const go = <X extends SqCore | SqCondition>(core: X): X => relink(sqReplace(core, change), copy);
  copy.where = block.where.map(go);
  copy.calls = block.calls.map((call) => ({ ...call, value: call.value && go(call.value) }));
  copy.having = block.having && go(block.having);
  copy.items = block.items.map((item) => ({ ...item, value: go(item.value) }));
  copy.order = block.order.map((item) => ({ ...item, value: go(item.value) }));
  return copy;
}
/** Subqueries know the block around them; after a copy they have to know the copy. */
function relink<X extends SqCore | SqCondition>(core: X, outer: SqBlock): X {
  return sqWithBlocks(core, (block) => (block.outer === outer ? block : sqReplaceBlock(block, (ref) => ref, outer)));
}
/** Puts other blocks in the place of the subqueries of a condition or value. */
export function sqWithBlocks<X extends SqCore | SqCondition>(core: X, change: (block: SqBlock) => SqBlock): X {
  const go = (item: SqCore | SqCondition): SqCore | SqCondition => {
    switch (item.kind) {
      case 'query': case 'exists': return { ...item, block: change(item.block) };
      case 'in': return { ...item, value: go(item.value) as SqCore, block: change(item.block) };
      case 'binary': case 'compare': return { ...item, left: go(item.left) as SqCore, right: go(item.right) as SqCore };
      case 'negate': case 'null': return { ...item, value: go(item.value) as SqCore } as SqCore | SqCondition;
      case 'not': return { ...item, value: go(item.value) as SqCondition };
      case 'and': case 'or': return { ...item, parts: item.parts.map((part) => go(part) as SqCondition) };
      case 'list': return { ...item, value: go(item.value) as SqCore, items: item.items.map((part) => go(part) as SqCore) };
      case 'between': return { ...item, value: go(item.value) as SqCore, low: go(item.low) as SqCore, high: go(item.high) as SqCore };
      default: return item;
    }
  };
  return go(core) as X;
}

const own = (core: SqCore, block: SqBlock): core is SqColumnRef => core.kind === 'column' && core.block === block.id;
/** Conditions that no row meets. */
export const sqImpossible = (block: SqBlock) => block.where.some((item) => item.kind === 'truth' && item.value === 'false');

/** One rule on the whole list of conditions; undefined if there is nothing to do. */
function constants(where: SqCondition[], block: SqBlock): { where: SqCondition[]; what: string } | undefined {
  for (const [index, item] of where.entries()) {
    if (item.kind !== 'compare' || item.op !== '=' || !own(item.left, block) || item.right.kind !== 'value') continue;
    const { left, right } = item;
    if (!where.some((other, at) => at !== index && sqColumns(other).some((ref) => sqKey(ref) === sqKey(left)))) continue;
    return { where: where.map((other, at) => (at === index ? other : sqReplace(other, (ref) => (sqKey(ref) === sqKey(left) ? right : ref)))), what: sqConditionText(item, block) };
  }
  return undefined;
}

/** Several bounds for the same whole number become at most two, and those that leave nothing become false. */
function ranges(where: SqCondition[], block: SqBlock): SqCondition[] | undefined {
  const groups = new Map<string, { column: SqColumnRef; at: number[] }>();
  where.forEach((item, at) => {
    if (item.kind !== 'compare' || item.op === '<>' || !own(item.left, block) || item.right.kind !== 'value' || typeof item.right.value !== 'number') return;
    const key = sqKey(item.left);
    groups.set(key, { column: item.left, at: [...(groups.get(key)?.at ?? []), at] });
  });
  for (const { column, at } of groups.values()) {
    if (at.length < 2) continue;
    let [low, high] = [-Infinity, Infinity];
    for (const index of at) {
      const { op, right } = where[index] as SqCondition & { kind: 'compare' };
      const value = (right as { value: number }).value;
      if (op === '>' || op === '>=' || op === '=') low = Math.max(low, op === '>' ? value + 1 : value);
      if (op === '<' || op === '<=' || op === '=') high = Math.min(high, op === '<' ? value - 1 : value);
    }
    const compare = (op: SqCompare, value: number): SqCondition => ({ kind: 'compare', op, left: column, right: { kind: 'value', value } });
    if (low > high) return [...where.filter((_, index) => !at.includes(index)), FALSE];
    const wanted = low === high ? [compare('=', low)] : [...(low > -Infinity ? [compare('>=', low)] : []), ...(high < Infinity ? [compare('<=', high)] : [])];
    if (wanted.length >= at.length) continue;
    // Keep the way in which a bound was written where it is one of those that were there.
    const kept = wanted.map((item) => at.map((index) => where[index]).find((other) => sqSameBound(other, item)) ?? item);
    return where.flatMap((item, index) => (index === at[0] ? kept : at.includes(index) ? [] : [item]));
  }
  return undefined;
}
function sqSameBound(a: SqCondition, b: SqCondition): boolean {
  const edge = (item: SqCondition) => { const { op, right } = item as SqCondition & { kind: 'compare' }; const value = (right as { value: number }).value; return op === '>' ? `>=${value + 1}` : op === '<' ? `<=${value - 1}` : `${op}${value}`; };
  return edge(a) === edge(b);
}

/** x = x only leaves out null, and a test for null is not needed next to a comparison that null fails anyway. */
function trivial(where: SqCondition[], block: SqBlock): { rule: SqRule; where: SqCondition[] } | undefined {
  const same = where.findIndex((item) => item.kind === 'compare' && own(item.left, block) && sqKey(item.left) === sqKey(item.right));
  if (same >= 0) {
    const { op, left } = where[same] as SqCondition & { kind: 'compare' };
    return { rule: 'self', where: where.map((item, index) => (index !== same ? item : ['=', '<=', '>='].includes(op) ? { kind: 'null', value: left, not: true } : FALSE)) };
  }
  const twice = where.findIndex((item, index) => where.findIndex((other) => sqKey(other) === sqKey(item)) < index);
  if (twice >= 0) return { rule: 'twice', where: where.filter((_, index) => index !== twice) };
  const needless = where.findIndex((item) => item.kind === 'null' && item.not && own(item.value, block)
    && where.some((other) => other.kind === 'compare' && [other.left, other.right].some((side) => sqKey(side) === sqKey(item.value))));
  return needless >= 0 ? { rule: 'needless', where: where.filter((_, index) => index !== needless) } : undefined;
}

/** Subqueries that cannot find anything, or always give a row. */
function subqueries(where: SqCondition[]): SqCondition[] | undefined {
  const go = (core: SqCondition): SqCondition => {
    if (core.kind === 'and' || core.kind === 'or') { const parts = core.parts.map(go); return parts.every((part, index) => part === core.parts[index]) ? core : { ...core, parts }; }
    if (core.kind !== 'in' && core.kind !== 'exists') return core;
    const { block } = core;
    const single = block.grouped && !block.keys.length;
    if (core.kind === 'exists' && single && !block.having) return core.not ? FALSE : TRUE;
    return sqImpossible(block) && !single ? (core.not ? TRUE : FALSE) : core;
  };
  const next = where.map(go);
  return next.every((item, index) => item === where[index]) ? undefined : next;
}

/** Simplifies a block and the subqueries in it. */
export function simplifySql(block: SqBlock): { simple: SqBlock; rewrites: SqRewrite[] } {
  const rewrites: SqRewrite[] = [];
  const simple: SqBlock = { ...block };
  const lines = (where: SqCondition[]) => where.map((item) => sqConditionText(item, simple, where.length > 1 ? 2 : 0));
  const step = (rule: SqRule, where: SqCondition[], what = '') => {
    const [before, after] = [lines(simple.where), lines(where)];
    simple.where = where;
    if (JSON.stringify(before) !== JSON.stringify(after)) rewrites.push({ block: block.id, rule, before, after, fresh: after.map((line) => !before.includes(line)), gone: before.map((line) => !after.includes(line)), what });
  };
  const inside = <X extends SqCore | SqCondition>(core: X): X => sqWithBlocks(core, (item) => { const done = simplifySql(item.outer === simple ? item : { ...item, outer: simple }); rewrites.push(...done.rewrites); return done.simple; });

  /** Everything that can be done without looking into subqueries. */
  const settle = () => {
    for (let round = 0; round < 60; round++) {
      const folded = simple.where.flatMap((item) => listed(fold(item, simple))).filter((item) => !(item.kind === 'truth' && item.value === 'true'));
      if (folded.length !== simple.where.length || folded.some((item, index) => item !== simple.where[index])) { step('fold', folded.some((item) => item.kind === 'truth') ? [FALSE] : folded); continue; }
      const turned = simple.where.map(turn);
      if (turned.some((item, index) => item !== simple.where[index])) { step('turn', turned); continue; }
      const known = constants(simple.where, simple);
      if (known) { step('constant', known.where, known.what); continue; }
      const bounds = ranges(simple.where, simple);
      if (bounds) { step('range', bounds); continue; }
      const less = trivial(simple.where, simple);
      if (less) { step(less.rule, less.where); continue; }
      return;
    }
  };
  const only = block.where.flatMap((item) => listed(item));
  const spread = block.where.flatMap((item) => listed(sqSpread(item)));
  const kept = (core: SqCondition): boolean => (core.kind === 'and' || core.kind === 'or' ? core.parts.every(kept) : !['not', 'between', 'list'].includes(core.kind));
  step('split', only.flatMap((item) => (kept(item) ? listed(sqSpread(item)) : [item])));
  step('spread', spread);
  settle();
  simple.where = simple.where.map(inside);
  const without = subqueries(simple.where);
  if (without) { step('subquery', without); settle(); }
  simple.having = simple.having && inside(sqSpread(simple.having));
  simple.calls = simple.calls.map((call) => ({ ...call, value: call.value && inside(call.value) }));
  simple.items = simple.items.map((item) => ({ ...item, value: inside(item.value) }));
  simple.order = simple.order.map((item) => ({ ...item, value: item.item !== undefined ? simple.items[item.item].value : inside(item.value) }));
  const classes = sqClasses(simple);
  const linked = classes.filter((group) => group.length > 2 && new Set(group.map((ref) => ref.table)).size > 2);
  if (linked.length) {
    const now = lines(simple.where);
    const more = linked.flatMap((group) => group.flatMap((left, index) => group.slice(index + 1).map((right): SqCondition => ({ kind: 'compare', op: '=', left, right }))))
      .filter((item) => !simple.where.some((other) => other.kind === 'compare' && other.op === '=' && [sqKey(other.left), sqKey(other.right)].sort().join() === [sqKey((item as { left: SqCore }).left), sqKey((item as { right: SqCore }).right)].sort().join()));
    if (more.length) rewrites.push({ block: block.id, rule: 'implied', before: now, after: [...now, ...lines([...more, TRUE]).slice(0, -1)], fresh: [...now.map(() => false), ...more.map(() => true)], gone: now.map(() => false), what: '' });
  }
  return { simple, rewrites };
}

/** Columns of this block that are equal to each other in every row that counts. */
export function sqClasses(block: SqBlock): SqColumnRef[][] {
  let classes: SqColumnRef[][] = [];
  for (const item of block.where) {
    if (!sqJoins(item, block)) continue;
    const pair = [item.left as SqColumnRef, item.right as SqColumnRef];
    const met = classes.filter((group) => group.some((ref) => pair.some((side) => sqKey(side) === sqKey(ref))));
    const merged = [...met.flat(), ...pair].filter((ref, index, all) => all.findIndex((other) => sqKey(other) === sqKey(ref)) === index);
    classes = [...classes.filter((group) => !met.includes(group)), merged];
  }
  return classes;
}
export const sqJoins = (item: SqCondition, block: SqBlock): item is SqCondition & { kind: 'compare' } => item.kind === 'compare' && item.op === '=' && own(item.left, block) && own(item.right, block);
