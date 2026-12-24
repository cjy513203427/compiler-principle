import { sqBlockOf, sqColumns, sqInside, sqOuter, type SqBlock, type SqColumnRef, type SqCondition, type SqCore } from './sqlcheck';
import { sqClasses, sqImpossible, sqJoins, sqKey } from './sqlsimplify';

// Chooses in which order the tables of a block are read, and how the rows of each are found. Several tables are joined one after
// another; the best way to join a set of tables is built from the best ways to join one table less (Selinger and others, 1979).

export const SQ_COST = { scan: 1, fetch: 3, lookup: 1 } as const;
export interface SqAccess { kind: 'scan' | 'index' | 'hash'; /** The column that is looked up, and what it has to be equal to. */ column?: number; key?: SqCore }
export interface SqStep {
  table: number; access: SqAccess;
  /** Tested as soon as a row of this table is there; for a hash table those in `before` are tested when it is filled. */
  before: SqCondition[]; tests: SqCondition[];
  /** Expected: rows after this step, and the cost up to here. */
  rows: number; cost: number;
}
export interface SqPlan {
  block: SqBlock; steps: SqStep[];
  /** Tested once before anything is read, because no table of this block is used in it. */
  first: SqCondition[];
  empty: boolean;
  subplans: Map<number, SqSubplan>;
  rows: number; cost: number;
}
export interface SqSubplan { plan: SqPlan; /** Does not depend on the block around it: run once, and its result is kept. */ once: boolean }
export interface SqChoice { tables: number[]; rows: number; cost: number; access: SqAccess; /** The other ways to read the last table. */ others: { access: SqAccess; cost: number; last: number }[] }
export interface SqPlanned extends SqPlan { /** The best way for every set of tables, by the number of tables. */ levels: SqChoice[][] }

const own = (block: SqBlock, core: SqCore | SqCondition) => sqColumns(core).filter((ref) => ref.block === block.id);
const uses = (block: SqBlock, core: SqCore | SqCondition) => own(block, core).reduce((set, ref) => set | (1 << ref.table), 0);

export const sqDistinct = (block: SqBlock, ref: SqColumnRef) => Math.max(1, new Set(sqBlockOf(block, ref.block).tables[ref.table].table.rows.map((row) => row[ref.column]).filter((value) => value !== null)).size);
const size = (block: SqBlock, table: number) => block.tables[table].table.rows.length;

/** The share of rows that a condition is expected to keep: guesses from the number of different values, as databases make them. */
export function sqShare(block: SqBlock, item: SqCondition): number {
  switch (item.kind) {
    case 'truth': return item.value === 'true' ? 1 : 0;
    case 'and': return item.parts.reduce((share, part) => share * sqShare(block, part), 1);
    case 'or': return item.parts.reduce((share, part) => { const other = sqShare(block, part); return share + other - share * other; }, 0);
    case 'not': return 1 - sqShare(block, item.value);
    case 'compare': {
      const column = [item.left, item.right].find((side) => side.kind === 'column' && side.block === block.id) as SqColumnRef | undefined;
      const equal = column ? 1 / sqDistinct(block, column) : 1 / 10;
      return item.op === '=' ? equal : item.op === '<>' ? 1 - equal : 1 / 3;
    }
    case 'null': {
      if (item.value.kind !== 'column' || item.value.block !== block.id) return item.not ? 9 / 10 : 1 / 10;
      const { table, column } = item.value;
      const { rows } = block.tables[table].table;
      const share = rows.length ? rows.filter((row) => row[column] === null).length / rows.length : 0;
      return item.not ? 1 - share : share;
    }
    case 'list': case 'between': return 1 / 3;
    case 'in': case 'exists': return 1 / 2;
  }
}

interface Known { classes: SqColumnRef[][]; conditions: { item: SqCondition; tables: number; heavy: boolean }[] }

/** Equalities between columns of a table and the same class, once each, that become testable when `table` joins `set`. */
function linkTests(classes: SqColumnRef[][], set: number, table: number, skip?: { column: number }): SqCondition[] {
  return classes.flatMap((group) => {
    const here = group.filter((ref) => ref.table === table);
    if (!here.length) return [];
    const before = group.find((ref) => set & (1 << ref.table));
    const tests: SqCondition[] = [];
    if (before) { if (!(skip && here.some((ref) => ref.column === skip.column))) tests.push({ kind: 'compare', op: '=', left: here[0], right: before }); }
    const start = before && skip ? here.find((ref) => ref.column === skip.column) ?? here[0] : here[0];
    for (const ref of here) if (ref !== start) tests.push({ kind: 'compare', op: '=', left: ref, right: start });
    return tests;
  });
}

function planSubqueries(block: SqBlock, make: (block: SqBlock) => SqPlan, keep: boolean): Map<number, SqSubplan> {
  const inside = [...block.where, ...(block.having ? [block.having] : []), ...block.items.map((item) => item.value), ...block.calls.flatMap((call) => (call.value ? [call.value] : [])), ...block.order.map((item) => item.value)].flatMap(sqInside);
  return new Map(inside.map((sub) => [sub.id, { plan: make(sub), once: keep && !sqOuter(sub).some((ref) => ref.block === block.id) }]));
}

/** Tables in the written order, each read from top to bottom. With `early`, conditions are tested as soon as that is possible. */
export function sqPlainPlan(block: SqBlock, early: boolean): SqPlan {
  const subplans = planSubqueries(block, (sub) => sqPlainPlan(sub, early), false);
  const last = block.tables.length - 1;
  const steps = block.tables.map((_, table): SqStep => ({ table, access: { kind: 'scan' }, before: [], tests: [], rows: 0, cost: 0 }));
  const first: SqCondition[] = [];
  const empty = early && sqImpossible(block);
  if (!empty) for (const item of block.where) {
    const at = early ? 31 - Math.clz32(uses(block, item)) : last;
    if (at < 0) first.push(item);
    else steps[at].tests.push(item);
  }
  // Those with subqueries come last, because they take longest.
  if (early) for (const step of steps) step.tests = [...step.tests.filter((item) => !sqInside(item).length), ...step.tests.filter((item) => sqInside(item).length)];
  return { block, steps, first, empty, subplans, rows: 0, cost: 0 };
}

/** With `order`, the tables of this block are joined in that order, whatever it costs. */
export function sqBestPlan(block: SqBlock, order?: number[]): SqPlanned {
  const subplans = planSubqueries(block, (sub) => sqBestPlan(sub), true);
  const once = [...subplans.values()].filter((sub) => sub.once).reduce((sum, sub) => sum + sub.plan.cost, 0);
  if (sqImpossible(block)) return { block, steps: [], first: [], empty: true, subplans, rows: 0, cost: 0, levels: [] };
  const known: Known = {
    classes: sqClasses(block),
    conditions: block.where.filter((item) => !sqJoins(item, block)).map((item) => ({ item, tables: uses(block, item), heavy: sqInside(item).length > 0 })),
  };
  const first = known.conditions.filter((item) => !item.tables).map((item) => item.item);
  const count = block.tables.length;
  /** Rows expected from a set of tables; the same whatever the order in which they were joined. */
  const rowsOf = (set: number) => {
    let rows = 1;
    for (let table = 0; table < count; table++) if (set & (1 << table)) rows *= size(block, table);
    for (const { item, tables } of known.conditions) if (tables && (tables & set) === tables) rows *= sqShare(block, item);
    for (const group of known.classes) {
      const kinds = group.filter((ref) => set & (1 << ref.table)).map((ref) => sqDistinct(block, ref)).sort((a, b) => a - b);
      for (const kind of kinds.slice(1)) rows /= kind;
    }
    return rows;
  };
  const heavyCost = (item: SqCondition) => sqInside(item).reduce((sum, sub) => { const { plan, once: kept } = subplans.get(sub.id)!; return sum + (kept ? 0 : plan.cost); }, 0);

  interface Best { rows: number; cost: number; steps: SqStep[]; choice: SqChoice }
  const best = new Map<number, Best>();
  const levels: SqChoice[][] = [];
  const start: Omit<Best, 'choice'> = { rows: 1, cost: once, steps: [] };
  for (let level = 1; level <= count; level++) {
    const choices: SqChoice[] = [];
    for (let set = 1; set < 1 << count; set++) {
      if (bits(set) !== level) continue;
      let winner: Best | undefined;
      for (let table = 0; table < count; table++) {
        if (!(set & (1 << table)) || (order && order[level - 1] !== table)) continue;
        const rest = set & ~(1 << table);
        const before = rest ? best.get(rest) : start;
        if (!before) continue;
        const ways = accesses(block, known, rest, table).map((access) => {
          const step = stepFor(block, known, rest, table, access);
          const rows = size(block, table);
          const matched = access.kind === 'scan' ? rows : rows / sqDistinct(block, { kind: 'column', block: block.id, table, column: access.column! });
          let cost = before.cost + (access.kind === 'scan' ? before.rows * rows * SQ_COST.scan : access.kind === 'index' ? before.rows * (SQ_COST.lookup + matched * SQ_COST.fetch) : rows * SQ_COST.scan + before.rows * SQ_COST.lookup);
          // What is tested with a subquery that has to run again for every row.
          let reached = before.rows * matched * step.before.reduce((share, item) => share * sqShare(block, item), 1);
          for (const item of step.tests) { cost += reached * heavyCost(item); reached *= sqShare(block, item); }
          return { access, step, cost };
        }).sort((a, b) => a.cost - b.cost);
        const [way] = ways;
        if (winner && way.cost >= winner.cost - 1e-9) continue;
        const rows = rowsOf(set);
        const steps = [...before.steps, { ...way.step, rows, cost: way.cost }];
        winner = { rows, cost: way.cost, steps, choice: { tables: steps.map((step) => step.table), rows, cost: way.cost, access: way.access, others: ways.slice(1).map((item) => ({ access: item.access, cost: item.cost, last: table })) } };
      }
      if (!winner) continue;
      best.set(set, winner);
      choices.push(winner.choice);
    }
    levels.push(choices);
  }
  const done = count ? best.get((1 << count) - 1)! : { rows: 1, cost: once, steps: [] };
  return { block, steps: done.steps, first, empty: false, subplans, rows: done.rows, cost: done.cost, levels };
}
const bits = (set: number) => { let count = 0; for (let rest = set; rest; rest &= rest - 1) count++; return count; };

/** The ways to find the rows of a table when the rows of the tables in `set` are known. */
function accesses(block: SqBlock, known: Known, set: number, table: number): SqAccess[] {
  const ways: SqAccess[] = [{ kind: 'scan' }];
  const add = (column: number, key: SqCore, depends: boolean) => {
    if (block.tables[table].table.columns[column].indexed) ways.push({ kind: 'index', column, key });
    if (depends && set) ways.push({ kind: 'hash', column, key });
  };
  for (const group of known.classes) {
    const before = group.find((ref) => set & (1 << ref.table));
    if (before) for (const ref of group) if (ref.table === table) add(ref.column, before, true);
  }
  for (const { item, heavy } of known.conditions) {
    if (item.kind !== 'compare' || item.op !== '=' || heavy) continue;
    for (const [side, key] of [[item.left, item.right], [item.right, item.left]]) {
      if (side.kind !== 'column' || side.block !== block.id || side.table !== table) continue;
      const needed = uses(block, key);
      if ((needed & set) === needed) add(side.column, key, needed !== 0);
    }
  }
  return ways;
}

function stepFor(block: SqBlock, known: Known, set: number, table: number, access: SqAccess): SqStep {
  const now = set | (1 << table);
  const looked = (item: SqCondition) => access.key !== undefined && item.kind === 'compare' && item.op === '=' && [[item.left, item.right], [item.right, item.left]].some(([side, key]) => side.kind === 'column' && side.block === block.id && side.table === table && side.column === access.column && sqKey(key) === sqKey(access.key!));
  const ready = known.conditions.filter(({ item, tables }) => tables & (1 << table) && (tables & now) === tables && !looked(item));
  const linked = access.key && known.classes.some((group) => group.some((ref) => sqKey(ref) === sqKey(access.key!)) && group.some((ref) => ref.table === table && ref.column === access.column));
  const links = linkTests(known.classes, set, table, linked ? { column: access.column! } : undefined);
  const light = [...links, ...ready.filter((item) => !item.heavy).map((item) => item.item)];
  const heavy = ready.filter((item) => item.heavy).map((item) => item.item);
  const alone = (item: SqCondition) => uses(block, item) === 1 << table;
  return access.kind === 'hash'
    ? { table, access, before: light.filter(alone), tests: [...light.filter((item) => !alone(item)), ...heavy], rows: 0, cost: 0 }
    : { table, access, before: [], tests: [...light, ...heavy], rows: 0, cost: 0 };
}
