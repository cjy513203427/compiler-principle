import { SQ_LIMITS, type SqValue } from './sqllang';
import type { SqBlock, SqCondition, SqCore } from './sqlcheck';
import { sqBriefText, sqValueText } from './sqltext';
import { sqCompareValues } from './sqlsimplify';
import { SQ_COST, type SqPlan, type SqStep } from './sqlplan';

// Runs a plan the way most databases do: every operation is an object that hands out one row for each call of next(), and
// conditions are trees that are walked again for every row.

export type SqRow = SqValue[];
export interface SqEvent {
  kind: 'once' | 'sub' | 'build' | 'lookup' | 'read' | 'output' | 'group' | 'sort';
  block: number; /** Table of the block. */ table?: number; row?: number;
  /** What was looked up, was not true, was put out, or came out of a subquery; `count` also tells how many rows a subquery read. */
  text: string; count: number; kept: boolean; /** Not false, but unknown. */ unknown?: boolean;
  current: { block: number; table: number; row: number }[];
  scanned: number; fetched: number; lookups: number; output: number; groups: { key: string; values: string[] }[];
}
export interface SqRun {
  rows: SqRow[];
  /** Rows read from top to bottom, rows fetched through an index, and lookups in an index or hash table. */
  scanned: number; fetched: number; lookups: number;
  /** Calls of next(), nodes of expression trees that were visited, instructions of the compiled code. */
  nexts: number; nodes: number; instructions: number;
  /** How many times each subquery ran, and how many rows came through the tests of each step (`block:table`). */
  runs: Map<number, number>; passed: Map<string, number>;
  events: SqEvent[]; hidden: number;
  /** It did not finish in time. */
  endless: boolean;
}
export const sqRunCost = (run: SqRun) => run.scanned * SQ_COST.scan + run.fetched * SQ_COST.fetch + run.lookups * SQ_COST.lookup;
export const sqRunSteps = (run: SqRun) => run.nexts + run.nodes + run.instructions;
export const sqNewRun = (): SqRun => ({ rows: [], scanned: 0, fetched: 0, lookups: 0, nexts: 0, nodes: 0, instructions: 0, runs: new Map(), passed: new Map(), events: [], hidden: 0, endless: false });
export class SqTooLong extends Error {}

/** Null comes first, as in MySQL and SQLite. */
export const sqOrder = (left: SqValue, right: SqValue): number => (left === right ? 0 : left === null ? -1 : right === null ? 1 : left < right ? -1 : 1);
export function sqSortRows(rows: { row: SqRow; keys: SqRow }[], down: boolean[]): void {
  rows.sort((a, b) => { for (const [index, less] of down.entries()) { const order = sqOrder(a.keys[index], b.keys[index]); if (order) return less ? -order : order; } return 0; });
}

export interface SqSet { values: Set<SqValue>; holed: boolean; empty: boolean }
export interface SqState { value: SqValue }
export function sqFoldInto(kind: string, state: SqValue, value: SqValue): SqValue {
  if (kind === 'count') return value === null ? state : (state as number) + 1;
  if (value === null) return state;
  if (state === null) return value;
  if (kind === 'sum') return (state as number) + (value as number);
  return (kind === 'min' ? sqOrder(value, state) < 0 : sqOrder(value, state) > 0) ? value : state;
}

interface Source { next(): boolean }
interface Kept { value?: SqValue; found?: boolean; set?: SqSet }
interface Frame { rows: SqRow[]; at: number[]; kept: Map<number, Kept>; keys: SqRow; calls: SqRow; hashes: Map<SqStep, Map<SqValue, number[]>> }

class Runner {
  readonly run = sqNewRun();
  private readonly frames = new Map<number, Frame>();
  /** Inside subqueries nothing is noted; when one is done, a single event sums it up. */
  private quiet = 0;
  private groups: SqEvent['groups'] = [];
  constructor(private readonly watch: boolean) {}

  main(plan: SqPlan): SqRun {
    try {
      const { block } = plan;
      // With `limit 0` there is nothing to look for.
      if (block.limit === 0) return this.run;
      const rows = this.open(plan);
      const down = block.order.map((item) => item.down);
      const found: { row: SqRow; keys: SqRow }[] = [];
      const seen = new Set<string>();
      const sorted = down.length > 0;
      while (sorted || block.limit === undefined || found.length < block.limit) {
        const next = rows();
        if (!next) break;
        if (block.distinct) { const key = JSON.stringify(next.row); if (seen.has(key)) continue; seen.add(key); }
        found.push(next);
        if (!sorted) { this.run.rows.push(next.row); this.output(block, next.row); }
        else if (found.length > 5_000) throw new SqTooLong();
      }
      if (sorted) {
        sqSortRows(found, down);
        this.note({ kind: 'sort', block: block.id, text: '', count: found.length, kept: true });
        for (const { row } of found.slice(0, block.limit)) { this.run.rows.push(row); this.output(block, row); }
      }
    } catch (error) {
      if (!(error instanceof SqTooLong)) throw error;
      this.run.endless = true;
    }
    return this.run;
  }

  private output(block: SqBlock, row: SqRow) { this.note({ kind: 'output', block: block.id, text: row.map(sqValueText).join(', '), count: this.run.rows.length, kept: true }); }
  private note(event: Omit<SqEvent, 'current' | 'scanned' | 'fetched' | 'lookups' | 'output' | 'groups'>) {
    if (!this.watch || this.quiet) return;
    if (this.run.events.length >= SQ_LIMITS.events) { this.run.hidden++; return; }
    const { scanned, fetched, lookups } = this.run;
    const current = [...this.frames].flatMap(([block, frame]) => frame.at.flatMap((row, table) => (row >= 0 ? [{ block, table, row }] : [])));
    this.run.events.push({ ...event, current, scanned, fetched, lookups, output: this.run.rows.length, groups: this.groups.map((group) => ({ key: group.key, values: [...group.values] })) });
  }
  private tick() { if (sqRunSteps(this.run) > SQ_LIMITS.steps) throw new SqTooLong(); }

  /** Starts a block and gives its rows one at a time, with the values it is sorted by. */
  private open(plan: SqPlan): () => { row: SqRow; keys: SqRow } | undefined {
    const { block } = plan;
    this.run.runs.set(block.id, (this.run.runs.get(block.id) ?? 0) + 1);
    const frame: Frame = { rows: [], at: block.tables.map(() => -1), kept: new Map(), keys: [], calls: [], hashes: new Map() };
    this.frames.set(block.id, frame);
    let ready = !plan.empty;
    if (ready) for (const [id, sub] of plan.subplans) if (sub.once) frame.kept.set(id, this.keep(sub.plan, block));
    if (ready && plan.first.length) ready = plan.first.every((item) => this.condition(item, block) === true);
    let source: Source = { next: () => false };
    if (ready) {
      for (const step of plan.steps) if (step.access.kind === 'hash') frame.hashes.set(step, this.build(step, block, frame));
      source = plan.steps.length ? this.pipeline(plan, frame) : single();
    }
    const give = () => ({ row: block.items.map((item) => this.value(item.value, block)), keys: block.order.map((item) => this.value(item.value, block)) });
    if (!block.grouped) return () => (source.next() ? give() : undefined);

    // Grouping has to see every row before it can give the first one.
    const groups = new Map<string, { keys: SqRow; calls: SqRow }>();
    const fresh = (): SqRow => block.calls.map((call) => (call.name === 'count' ? 0 : null));
    if (!block.keys.length) groups.set('[]', { keys: [], calls: fresh() });
    while (source.next()) {
      const keys = block.keys.map((key) => this.value(key, block));
      const text = JSON.stringify(keys);
      let group = groups.get(text);
      if (!group) { group = { keys, calls: fresh() }; groups.set(text, group); }
      block.calls.forEach((call, index) => { group.calls[index] = sqFoldInto(call.name, group.calls[index], call.value ? this.value(call.value, block) : 1); });
      if (this.watch && !this.quiet) {
        this.groups = [...groups.values()].map((item) => ({ key: item.keys.map(sqValueText).join(', '), values: item.calls.map(sqValueText) }));
        this.note({ kind: 'group', block: block.id, text: keys.map(sqValueText).join(', '), count: groups.size, kept: true });
      }
    }
    frame.at.fill(-1);
    const list = [...groups.values()];
    let index = 0;
    return () => {
      for (;;) {
        this.run.nexts++;
        this.tick();
        const group = list[index++];
        if (!group) return undefined;
        frame.keys = group.keys;
        frame.calls = group.calls;
        if (block.having && this.condition(block.having, block) !== true) continue;
        return give();
      }
    };
  }

  private pipeline(plan: SqPlan, frame: Frame): Source {
    const { block } = plan;
    let source: Source | undefined;
    for (const step of plan.steps) {
      const access = this.access(step, block, frame);
      const outer = source;
      if (!outer) { access.open(); source = access; } else {
        let started = false;
        source = { next: () => {
          this.run.nexts++;
          for (;;) {
            if (!started) { if (!outer.next()) return false; access.open(); started = true; }
            if (access.next()) return true;
            started = false;
          }
        } };
      }
      const child = source;
      if (step.tests.length) source = { next: () => {
        this.run.nexts++;
        while (child.next()) {
          let unknown = false;
          const failed = step.tests.find((item) => { const result = this.condition(item, block); unknown = result === null; return result !== true; });
          this.note({ kind: 'read', block: block.id, table: step.table, row: frame.at[step.table], text: failed ? sqBriefText(failed, block) : '', count: 0, kept: !failed, unknown });
          if (!failed) { this.pass(block, step); return true; }
        }
        frame.at[step.table] = -1;
        return false;
      } };
      else source = { next: () => { const more = child.next(); if (more) { this.pass(block, step); this.note({ kind: 'read', block: block.id, table: step.table, row: frame.at[step.table], text: '', count: 0, kept: true }); } else frame.at[step.table] = -1; return more; } };
    }
    return source!;
  }

  private pass(block: SqBlock, step: SqStep) { const key = `${block.id}:${step.table}`; this.run.passed.set(key, (this.run.passed.get(key) ?? 0) + 1); }

  private access(step: SqStep, block: SqBlock, frame: Frame): Source & { open(): void } {
    const { rows } = block.tables[step.table].table;
    const { kind, column, key } = step.access;
    let list: number[] = [];
    let index = 0;
    return {
      open: () => {
        index = 0;
        if (kind === 'scan') { list = rows.map((_, at) => at); return; }
        const wanted = this.value(key!, block);
        if (wanted === null) { list = []; return; }
        this.run.lookups++;
        list = kind === 'hash' ? frame.hashes.get(step)!.get(wanted) ?? [] : rows.flatMap((row, at) => (row[column!] === wanted ? [at] : []));
        this.note({ kind: 'lookup', block: block.id, table: step.table, text: sqValueText(wanted), count: list.length, kept: kind === 'index' });
      },
      next: () => {
        this.run.nexts++;
        this.tick();
        if (index >= list.length) return false;
        if (kind === 'scan') this.run.scanned++;
        if (kind === 'index') this.run.fetched++;
        frame.at[step.table] = list[index];
        frame.rows[step.table] = rows[list[index++]];
        return true;
      },
    };
  }

  private build(step: SqStep, block: SqBlock, frame: Frame): Map<SqValue, number[]> {
    const { rows } = block.tables[step.table].table;
    const table = new Map<SqValue, number[]>();
    let count = 0;
    rows.forEach((row, at) => {
      this.run.nexts++;
      this.run.scanned++;
      this.tick();
      frame.rows[step.table] = row;
      if (step.before.some((item) => this.condition(item, block) !== true)) return;
      const key = row[step.access.column!];
      if (key === null) return;
      count++;
      table.set(key, [...(table.get(key) ?? []), at]);
    });
    this.note({ kind: 'build', block: block.id, table: step.table, text: '', count, kept: true });
    return table;
  }

  /** Runs a subquery that does not depend on the block around it, and keeps what is needed of the result. */
  private keep(plan: SqPlan, around: SqBlock): Kept {
    const { block } = plan;
    const before = this.read();
    this.quiet++;
    const rows = this.open(plan);
    const [use] = usesOf(around, block.id);
    let kept: Kept;
    if (use === 'exists') kept = { found: Boolean(rows()) };
    else if (use === 'query') kept = { value: rows()!.row[0] };
    else {
      const set: SqSet = { values: new Set(), holed: false, empty: true };
      for (let next = rows(); next; next = rows()) { set.empty = false; if (next.row[0] === null) set.holed = true; else set.values.add(next.row[0]); }
      kept = { set };
    }
    this.quiet--;
    this.frames.delete(block.id);
    this.note({ kind: 'once', block: block.id, text: kept.set ? [...[...kept.set.values].map(sqValueText), ...(kept.set.holed ? ['null'] : [])].join(', ') : kept.found === undefined ? sqValueText(kept.value!) : String(kept.found), count: this.read() - before, kept: true });
    return kept;
  }

  private read() { return this.run.scanned + this.run.fetched; }
  /** Runs a subquery for the current row of the block around it. */
  private again<R>(id: number, use: (rows: () => { row: SqRow } | undefined) => R, show: (result: R) => string): R {
    const before = this.read();
    this.quiet++;
    const result = use(this.open(this.plans.get(id)!));
    this.quiet--;
    this.frames.delete(id);
    this.note({ kind: 'sub', block: id, text: show(result), count: this.read() - before, kept: true });
    return result;
  }

  value(core: SqCore, block: SqBlock): SqValue {
    this.run.nodes++;
    switch (core.kind) {
      case 'column': return this.frames.get(core.block)!.rows[core.table][core.column];
      case 'value': return core.value;
      case 'key': return this.frames.get(block.id)!.keys[core.index];
      case 'call': return this.frames.get(block.id)!.calls[core.index];
      case 'negate': { const value = this.value(core.value, block) as number | null; return value === null ? null : 0 - value; }
      case 'binary': {
        const [left, right] = [this.value(core.left, block) as number | null, this.value(core.right, block) as number | null];
        if (left === null || right === null) return null;
        return core.op === '+' ? left + right : core.op === '-' ? left - right : (left * right) + 0;
      }
      case 'query': {
        const kept = this.frames.get(block.id)!.kept.get(core.block.id);
        return kept ? kept.value! : this.again(core.block.id, (rows) => rows()!.row[0], sqValueText);
      }
    }
  }

  private readonly plans = new Map<number, SqPlan>();
  register(plan: SqPlan) { for (const [id, sub] of plan.subplans) { this.plans.set(id, sub.plan); this.register(sub.plan); } }

  /** True, false, or null for unknown. */
  condition(core: SqCondition, block: SqBlock): boolean | null {
    this.run.nodes++;
    switch (core.kind) {
      case 'truth': return core.value === 'unknown' ? null : core.value === 'true';
      case 'compare': return sqCompareValues(core.op, this.value(core.left, block), this.value(core.right, block));
      case 'and': { let result: boolean | null = true; for (const part of core.parts) { const value = this.condition(part, block); if (value === false) return false; if (value === null) result = null; } return result; }
      case 'or': { let result: boolean | null = false; for (const part of core.parts) { const value = this.condition(part, block); if (value === true) return true; if (value === null) result = null; } return result; }
      case 'not': { const value = this.condition(core.value, block); return value === null ? null : !value; }
      case 'null': return (this.value(core.value, block) === null) !== core.not;
      case 'list': {
        const value = this.value(core.value, block);
        let result: boolean | null = false;
        for (const item of core.items) { const equal = sqCompareValues('=', value, this.value(item, block)); if (equal) { result = true; break; } if (equal === null) result = null; }
        return result === null ? null : result !== core.not;
      }
      case 'between': {
        const [value, low, high] = [core.value, core.low, core.high].map((item) => this.value(item, block));
        const [above, below] = [sqCompareValues('>=', value, low), sqCompareValues('<=', value, high)];
        const result = above === false || below === false ? false : above === null || below === null ? null : true;
        return result === null ? null : result !== core.not;
      }
      case 'exists': {
        const kept = this.frames.get(block.id)!.kept.get(core.block.id);
        const found = kept ? kept.found! : this.again(core.block.id, (rows) => Boolean(rows()), String);
        return found !== core.not;
      }
      case 'in': {
        const value = this.value(core.value, block);
        const kept = this.frames.get(block.id)!.kept.get(core.block.id);
        let result: boolean | null = false;
        if (kept) { const set = kept.set!; result = set.empty ? false : value === null ? null : set.values.has(value) ? true : set.holed ? null : false; } else {
          result = this.again(core.block.id, (rows) => {
            let holed = false;
            for (let next = rows(); next; next = rows()) { const equal = sqCompareValues('=', value, next.row[0]); if (equal) return true; if (equal === null) holed = true; }
            return holed ? null : false;
          }, (found) => (found === null ? 'unknown' : String(found)));
        }
        return result === null ? null : result !== core.not;
      }
    }
  }
}
const single = (): Source => { let given = false; return { next: () => { if (given) return false; given = true; return true; } }; };

/** In what way a subquery is used by the block around it. */
export function usesOf(around: SqBlock, id: number): ('in' | 'exists' | 'query')[] {
  const go = (core: SqCore | SqCondition): ('in' | 'exists' | 'query')[] => {
    switch (core.kind) {
      case 'in': return [...go(core.value), ...(core.block.id === id ? ['in' as const] : [])];
      case 'exists': case 'query': return core.block.id === id ? [core.kind] : [];
      case 'binary': case 'compare': return [...go(core.left), ...go(core.right)];
      case 'negate': case 'not': case 'null': return go(core.value);
      case 'and': case 'or': return core.parts.flatMap(go);
      case 'list': return [core.value, ...core.items].flatMap(go);
      case 'between': return [core.value, core.low, core.high].flatMap(go);
      default: return [];
    }
  };
  return [...around.where, ...(around.having ? [around.having] : []), ...around.items.map((item) => item.value), ...around.calls.flatMap((call) => (call.value ? [call.value] : [])), ...around.order.map((item) => item.value)].flatMap(go);
}

export function runSql(plan: SqPlan, watch: boolean): SqRun {
  const runner = new Runner(watch);
  runner.register(plan);
  return runner.main(plan);
}
