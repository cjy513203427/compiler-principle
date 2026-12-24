import { SQ_LIMITS, type SqCompare, type SqTable, type SqValue } from './sqllang';
import { sqBlockOf, sqColumnOf, type SqBlock, type SqColumnRef, type SqCondition, type SqCore } from './sqlcheck';
import { sqColumnText, sqValueText } from './sqltext';
import { sqCompareValues, sqSpread } from './sqlsimplify';
import type { SqPlan, SqStep } from './sqlplan';
import { SqTooLong, sqNewRun, sqSortRows, usesOf, type SqRow, type SqRun, type SqSet } from './sqlrun';

// Turns a plan into one program: the loops over the tables stand inside each other, and a row goes through all the work that is
// to be done with it before the next one is read (Neumann, 2011). Types, and whether a column can be null, are known already.

export type SqOperand = { kind: 'reg'; index: number } | { kind: 'value'; value: SqValue };
export type SqOp =
  | { op: 'label'; name: number } | { op: 'goto'; label: number }
  | { op: 'open'; cursor: string; from: 'scan' | 'index' | 'hash' | 'groups'; table?: string; column?: string; hash?: string; key?: SqOperand }
  | { op: 'next'; cursor: string; end: number }
  | { op: 'load'; to: number; cursor: string; column: number; name: string }
  | { op: 'move'; to: number; from: SqOperand }
  | { op: 'arith'; to: number; kind: '+' | '-' | '*'; left: SqOperand; right: SqOperand }
  | { op: 'compare'; kind: SqCompare; left: SqOperand; right: SqOperand; label: number }
  | { op: 'null'; value: SqOperand; not: boolean; label: number }
  | { op: 'create'; name: string; kind: 'hash' | 'set' | 'groups' }
  | { op: 'fill'; hash: string; key: SqOperand; cursor: string }
  | { op: 'insert'; set: string; value: SqOperand } | { op: 'probe'; set: string; value: SqOperand; label: number }
  | { op: 'vacant'; set: string; label: number } | { op: 'holed'; set: string; label: number }
  | { op: 'group'; cursor: string; groups: string; keys: SqOperand[]; names: string[]; fresh: SqValue[] }
  | { op: 'store'; cursor: string; column: number; name: string; from: SqOperand }
  | { op: 'seen'; values: SqOperand[]; label: number }
  | { op: 'output'; values: SqOperand[]; keys: SqOperand[] }
  | { op: 'sort'; down: boolean[]; names: string[]; limit?: number }
  | { op: 'run'; block: number };
export interface SqCode { ops: SqOp[]; registers: number }

const flip: Record<SqCompare, SqCompare> = { '=': '<>', '<>': '=', '<': '>=', '<=': '>', '>': '<=', '>=': '<' };
const reg = (index: number): SqOperand => ({ kind: 'reg', index });
const fixed = (value: SqValue): SqOperand => ({ kind: 'value', value });
interface Around { plan: SqPlan; block: SqBlock; cursors: string[]; group?: string; sets: Map<number, { set?: string; reg?: number }>; calls?: number[] }

class Coder {
  readonly ops: SqOp[] = [];
  private registers = 0;
  private labels = 0;
  private readonly names = new Map<string, number>();
  private readonly arounds = new Map<number, Around>();

  private fresh() { return ++this.registers; }
  private label() { return ++this.labels; }
  private name(wanted: string) { const count = (this.names.get(wanted) ?? 0) + 1; this.names.set(wanted, count); return count === 1 ? wanted : `${wanted}${count}`; }
  private at(label: number) { this.ops.push({ op: 'label', name: label }); }

  program(plan: SqPlan): SqCode {
    const { block } = plan;
    if (block.limit === 0) return { ops: [], registers: 0 };
    const sorted = block.order.length > 0;
    const end = this.label();
    let left: number | undefined;
    if (block.limit !== undefined && !sorted) { left = this.fresh(); this.ops.push({ op: 'move', to: left, from: fixed(block.limit) }); }
    this.block(plan, end, (around, skip) => {
      const values = block.items.map((item) => this.plain(item.value, around));
      if (block.distinct) this.ops.push({ op: 'seen', values, label: skip });
      this.ops.push({ op: 'output', values, keys: block.order.map((item) => (item.item !== undefined ? values[item.item] : this.plain(item.value, around))) });
      if (left !== undefined) { this.ops.push({ op: 'arith', to: left, kind: '-', left: reg(left), right: fixed(1) }, { op: 'compare', kind: '=', left: reg(left), right: fixed(0), label: end }); }
    });
    this.at(end);
    if (sorted) this.ops.push({ op: 'sort', down: block.order.map((item) => item.down), names: block.order.map((item) => (item.item !== undefined ? block.items[item.item].name : sqKeyName(item.value, block))), limit: block.limit });
    return { ops: tidy(this.ops), registers: this.registers };
  }

  /** The loops of a block. `use` writes what happens to each row; after that it goes on at `skip`. Everything ends at `end`. */
  private block(plan: SqPlan, end: number, use: (around: Around, skip: number) => void) {
    const { block } = plan;
    const around: Around = { plan, block, cursors: block.tables.map(({ alias }) => this.name(alias)), sets: new Map() };
    this.arounds.set(block.id, around);
    this.ops.push({ op: 'run', block: block.id });
    const single = block.grouped && !block.keys.length;
    const results = this.label();
    if (single) { around.calls = block.calls.map((call) => { const to = this.fresh(); this.ops.push({ op: 'move', to, from: fixed(call.name === 'count' ? 0 : null) }); return to; }); }
    const groups = block.grouped && !single ? this.name('groups') : undefined;
    if (groups) this.ops.push({ op: 'create', name: groups, kind: 'groups' });
    if (!plan.empty) {
      for (const [id, sub] of plan.subplans) if (sub.once) this.once(id, sub.plan, around);
      for (const item of plan.first) this.condition(item, around, undefined, block.grouped ? results : end);
      const hashes = plan.steps.map((step) => (step.access.kind === 'hash' ? this.fill(step, around) : undefined));
      this.loops(plan, around, 0, hashes, block.grouped ? results : end, (skip) => {
        if (!block.grouped) { use(around, skip); return; }
        let cursor: string | undefined;
        if (groups) {
          cursor = this.name('g');
          const keys = block.keys.map((key) => this.plain(key, around));
          this.ops.push({ op: 'group', cursor, groups, keys, names: block.keys.map((key) => sqColumnText(block, key)), fresh: block.calls.map((call) => (call.name === 'count' ? 0 : null)) });
        }
        block.calls.forEach((_, index) => this.fold(around, index, cursor));
      });
    }
    if (block.grouped) {
      this.at(results);
      if (single) { this.having(block, around, end); use(around, end); } else {
        around.group = this.name('g');
        this.ops.push({ op: 'open', cursor: around.group, from: 'groups', hash: groups });
        const next = this.label();
        this.at(next);
        this.ops.push({ op: 'next', cursor: around.group, end });
        this.having(block, around, next);
        use(around, next);
        this.ops.push({ op: 'goto', label: next });
      }
    }
  }
  private having(block: SqBlock, around: Around, no: number) { if (block.having) this.condition(sqSpread(block.having), around, undefined, no); }

  private loops(plan: SqPlan, around: Around, depth: number, hashes: (string | undefined)[], end: number, body: (skip: number) => void) {
    const step = plan.steps[depth];
    if (!step) { body(end); return; }
    const { block } = plan;
    const { table } = block.tables[step.table];
    const cursor = around.cursors[step.table];
    const { kind, column, key } = step.access;
    if (kind === 'scan') this.ops.push({ op: 'open', cursor, from: 'scan', table: table.name }); else {
      const value = this.value(key!, around, end);
      this.ops.push({ op: 'open', cursor, from: kind, table: table.name, column: table.columns[column!].name, hash: hashes[depth], key: value });
    }
    const next = this.label();
    this.at(next);
    this.ops.push({ op: 'next', cursor, end });
    for (const item of step.tests) this.condition(item, around, undefined, next);
    if (depth + 1 < plan.steps.length) this.loops(plan, around, depth + 1, hashes, next, body); else body(next);
    this.ops.push({ op: 'goto', label: next });
  }

  private fill(step: SqStep, around: Around): string {
    const { block } = around;
    const { table } = block.tables[step.table];
    const cursor = around.cursors[step.table];
    const hash = this.name('hash');
    const [next, done] = [this.label(), this.label()];
    this.ops.push({ op: 'create', name: hash, kind: 'hash' }, { op: 'open', cursor, from: 'scan', table: table.name });
    this.at(next);
    this.ops.push({ op: 'next', cursor, end: done });
    for (const item of step.before) this.condition(item, around, undefined, next);
    const key = this.value({ kind: 'column', block: block.id, table: step.table, column: step.access.column! }, around, next);
    this.ops.push({ op: 'fill', hash, key, cursor }, { op: 'goto', label: next });
    this.at(done);
    return hash;
  }

  /** A subquery that does not depend on this block: its result is worked out before the loops. */
  private once(id: number, plan: SqPlan, around: Around) {
    const [use] = usesOf(around.block, id);
    const done = this.label();
    if (use === 'in') {
      const set = this.name('set');
      around.sets.set(id, { set });
      this.ops.push({ op: 'create', name: set, kind: 'set' });
      this.block(plan, done, (inside) => this.ops.push({ op: 'insert', set, value: this.plain(plan.block.items[0].value, inside) }));
    } else {
      const to = this.fresh();
      around.sets.set(id, { reg: to });
      if (use === 'exists') this.ops.push({ op: 'move', to, from: fixed(0) });
      this.block(plan, done, (inside) => {
        if (use === 'exists') { this.ops.push({ op: 'move', to, from: fixed(1) }, { op: 'goto', label: done }); return; }
        this.ops.push({ op: 'move', to, from: this.plain(plan.block.items[0].value, inside) });
      });
    }
    this.at(done);
  }

  private fold(around: Around, index: number, cursor?: string) {
    const { block } = around;
    const { name, value } = block.calls[index];
    const skip = this.label();
    const item = value && this.value(value, around, skip);
    const column = block.keys.length + index;
    const text = name;
    let state: SqOperand;
    if (cursor) { const to = this.fresh(); this.ops.push({ op: 'load', to, cursor, column, name: text }); state = reg(to); } else state = reg(around.calls![index]);
    const put = (from: SqOperand) => (cursor ? this.ops.push({ op: 'store', cursor, column, name: text, from }) : this.ops.push({ op: 'move', to: (state as { index: number }).index, from }));
    const add = (right: SqOperand) => { const to = cursor ? this.fresh() : (state as { index: number }).index; this.ops.push({ op: 'arith', to, kind: '+', left: state, right }); if (cursor) put(reg(to)); };
    if (name === 'count') { if (item?.kind !== 'value' || item.value !== null) add(fixed(1)); } else {
      // The first value starts the sum, the smallest or the largest.
      const later = this.label();
      this.ops.push({ op: 'null', value: state, not: true, label: later });
      put(item!);
      this.ops.push({ op: 'goto', label: skip });
      this.at(later);
      if (name === 'sum') add(item!); else { this.ops.push({ op: 'compare', kind: name === 'min' ? '>=' : '<=', left: item!, right: state, label: skip }); put(item!); }
    }
    this.at(skip);
  }

  private nullable(core: SqCore, block: SqBlock): boolean {
    switch (core.kind) {
      case 'column': return sqColumnOf(block, core).nullable;
      case 'value': return core.value === null;
      case 'negate': return this.nullable(core.value, block);
      case 'binary': return this.nullable(core.left, block) || this.nullable(core.right, block);
      case 'key': return this.nullable(block.keys[core.index], block);
      case 'call': return block.calls[core.index].name !== 'count';
      case 'query': return this.nullable(core.block.items[0].value, core.block);
    }
  }

  /** Works out a value; where it turns out to be null, the program goes on at `none`. */
  private value(core: SqCore, around: Around, none: number): SqOperand {
    const { block } = around;
    const checked = (value: SqOperand) => { if (this.nullable(core, block)) this.ops.push({ op: 'null', value, not: false, label: none }); return value; };
    switch (core.kind) {
      case 'value': if (core.value === null) this.ops.push({ op: 'goto', label: none }); return fixed(core.value);
      case 'column': return checked(this.load(core, around));
      case 'key': return checked(this.element(around, core.index, sqColumnText(block, block.keys[core.index])));
      case 'call': return checked(around.calls ? reg(around.calls[core.index]) : this.element(around, block.keys.length + core.index, block.calls[core.index].name));
      case 'negate': { const right = this.value(core.value, around, none); const to = this.fresh(); this.ops.push({ op: 'arith', to, kind: '-', left: fixed(0), right }); return reg(to); }
      case 'binary': { const [left, right] = [this.value(core.left, around, none), this.value(core.right, around, none)]; const to = this.fresh(); this.ops.push({ op: 'arith', to, kind: core.op, left, right }); return reg(to); }
      case 'query': {
        const kept = around.sets.get(core.block.id);
        if (kept) return checked(reg(kept.reg!));
        const [to, done] = [this.fresh(), this.label()];
        this.block(around.plan.subplans.get(core.block.id)!.plan, done, (inside) => this.ops.push({ op: 'move', to, from: this.plain(core.block.items[0].value, inside) }));
        this.at(done);
        return checked(reg(to));
      }
    }
  }
  private load(core: SqColumnRef, around: Around): SqOperand {
    const from = sqBlockOf(around.block, core.block);
    const to = this.fresh();
    this.ops.push({ op: 'load', to, cursor: this.arounds.get(from.id)!.cursors[core.table], column: core.column, name: from.tables[core.table].table.columns[core.column].name });
    return reg(to);
  }
  private element(around: Around, column: number, name: string): SqOperand { const to = this.fresh(); this.ops.push({ op: 'load', to, cursor: around.group!, column, name }); return reg(to); }

  /** Works out a value that may be null. */
  private plain(core: SqCore, around: Around): SqOperand {
    const { block } = around;
    if (core.kind === 'value') return fixed(core.value);
    if (core.kind === 'column') return this.load(core, around);
    if (core.kind === 'key') return this.element(around, core.index, sqColumnText(block, block.keys[core.index]));
    if (core.kind === 'call') return around.calls ? reg(around.calls[core.index]) : this.element(around, block.keys.length + core.index, block.calls[core.index].name);
    if (!this.nullable(core, block)) return this.value(core, around, 0);
    const [to, none] = [this.fresh(), this.label()];
    this.ops.push({ op: 'move', to, from: fixed(null) });
    this.ops.push({ op: 'move', to, from: this.value(core, around, none) });
    this.at(none);
    return reg(to);
  }

  /** Goes to `yes` or `no`; one of the two may be missing, which means: go on with the next line. Unknown counts as false. */
  private condition(core: SqCondition, around: Around, yes: number | undefined, no: number | undefined) {
    const { block } = around;
    const here = this.label();
    const [then, otherwise] = [yes ?? here, no ?? here];
    switch (core.kind) {
      case 'truth': this.ops.push({ op: 'goto', label: core.value === 'true' ? then : otherwise }); break;
      case 'compare': {
        const [left, right] = [this.value(core.left, around, otherwise), this.value(core.right, around, otherwise)];
        if (yes === undefined) this.ops.push({ op: 'compare', kind: flip[core.op], left, right, label: otherwise });
        else { this.ops.push({ op: 'compare', kind: core.op, left, right, label: then }); if (no !== undefined) this.ops.push({ op: 'goto', label: no }); }
        break;
      }
      case 'null': {
        const value = this.plain(core.value, around);
        if (yes === undefined) this.ops.push({ op: 'null', value, not: !core.not, label: otherwise });
        else { this.ops.push({ op: 'null', value, not: core.not, label: then }); if (no !== undefined) this.ops.push({ op: 'goto', label: no }); }
        break;
      }
      case 'and': core.parts.forEach((part, index) => this.condition(part, around, index === core.parts.length - 1 ? yes : undefined, otherwise)); break;
      case 'or': core.parts.forEach((part, index) => this.condition(part, around, then, index === core.parts.length - 1 ? no : undefined)); break;
      case 'exists': {
        const [found, none] = core.not ? [otherwise, then] : [then, otherwise];
        const kept = around.sets.get(core.block.id);
        if (kept) this.ops.push({ op: 'compare', kind: '=', left: reg(kept.reg!), right: fixed(1), label: found }, { op: 'goto', label: none });
        else { this.block(around.plan.subplans.get(core.block.id)!.plan, none, () => this.ops.push({ op: 'goto', label: found })); this.ops.push({ op: 'goto', label: none }); }
        break;
      }
      case 'in': {
        const kept = around.sets.get(core.block.id);
        if (kept) {
          const set = kept.set!;
          if (core.not) {
            this.ops.push({ op: 'vacant', set, label: then });
            const value = this.value(core.value, around, otherwise);
            this.ops.push({ op: 'holed', set, label: otherwise }, { op: 'probe', set, value, label: otherwise }, { op: 'goto', label: then });
          } else this.ops.push({ op: 'probe', set, value: this.value(core.value, around, otherwise), label: then }, { op: 'goto', label: otherwise });
          break;
        }
        const sub = around.plan.subplans.get(core.block.id)!.plan;
        const item = core.block.items[0].value;
        if (core.not) {
          // One row is enough to spoil it: an equal value, or null on either side.
          const value = this.plain(core.value, around);
          this.block(sub, then, (inside) => {
            const other = this.value(item, inside, otherwise);
            if (this.nullable(core.value, block)) this.ops.push({ op: 'null', value, not: false, label: otherwise });
            this.ops.push({ op: 'compare', kind: '=', left: value, right: other, label: otherwise });
          });
          this.ops.push({ op: 'goto', label: then });
        } else {
          const value = this.value(core.value, around, otherwise);
          this.block(sub, otherwise, (inside, skip) => { const other = this.value(item, inside, skip); this.ops.push({ op: 'compare', kind: '=', left: value, right: other, label: then }); });
          this.ops.push({ op: 'goto', label: otherwise });
        }
        break;
      }
      default: throw new Error(`${core.kind} has to be taken apart first`);
    }
    this.at(here);
  }
}
const sqKeyName = (core: SqCore, block: SqBlock) => (core.kind === 'column' ? sqColumnText(block, core) : core.kind === 'key' ? sqColumnText(block, block.keys[core.index]) : '…');

/** Leaves out jumps to the next line, code that nothing leads to, jumps to jumps, and labels that nobody uses; numbers the labels anew. */
function tidy(ops: SqOp[]): SqOp[] {
  const target = (op: SqOp) => ('label' in op ? op.label : op.op === 'next' ? op.end : undefined);
  const aim = (op: SqOp, label: number): SqOp => ('label' in op ? { ...op, label } : op.op === 'next' ? { ...op, end: label } : op);
  let now = ops;
  for (;;) {
    const places = new Map<number, number>();
    now.forEach((op, index) => { if (op.op === 'label') places.set(op.name, index); });
    /** Where a jump to a label really goes: over labels, and on through a jump that stands there. */
    const real = (label: number): number => {
      for (let hops = 0; hops < 50; hops++) {
        let at = places.get(label)!;
        while (now[at]?.op === 'label') at++;
        const op = now[at];
        if (op?.op !== 'goto') { let first = at; while (first > 0 && now[first - 1].op === 'label') first--; return (now[first] as { name: number }).name; }
        label = op.label;
      }
      return label;
    };
    let next = now.map((op) => { const label = target(op); return label === undefined || !places.has(label) ? op : aim(op, real(label)); });
    // What stands after a jump and before the next label is never reached.
    let dead = false;
    next = next.filter((op) => { if (op.op === 'label') dead = false; const keep = !dead; if (op.op === 'goto') dead = true; return keep; });
    next = next.filter((op, index) => {
      if (op.op !== 'goto') return true;
      for (let at = index + 1; next[at]?.op === 'label'; at++) if ((next[at] as { name: number }).name === op.label) return false;
      return true;
    });
    const used = new Set(next.map(target).filter((label) => label !== undefined));
    next = next.filter((op) => op.op !== 'label' || used.has(op.name));
    if (next.length === now.length) { now = next; break; }
    now = next;
  }
  const numbers = new Map<number, number>();
  for (const op of now) if (op.op === 'label') numbers.set(op.name, numbers.size + 1);
  return now.map((op) => { if (op.op === 'label') return { ...op, name: numbers.get(op.name)! }; const label = target(op); return label === undefined ? op : aim(op, numbers.get(label)!); });
}

export const compileSql = (plan: SqPlan): SqCode => { const coder = new Coder(); return coder.program(plan); };

export function sqCodeText(op: SqOp): string {
  const show = (operand: SqOperand) => (operand.kind === 'reg' ? `t${operand.index}` : sqValueText(operand.value));
  switch (op.op) {
    case 'label': return `L${op.name}:`;
    case 'goto': return `goto L${op.label}`;
    case 'open': return op.from === 'scan' ? `${op.cursor} = scan ${op.table}` : op.from === 'groups' ? `${op.cursor} = scan ${op.hash}` : op.from === 'hash' ? `${op.cursor} = find ${op.hash}[${show(op.key!)}]` : `${op.cursor} = find ${op.table}.${op.column} = ${show(op.key!)}`;
    case 'next': return `next ${op.cursor} else goto L${op.end}`;
    case 'load': return `t${op.to} = ${op.cursor}.${op.name}`;
    case 'move': return `t${op.to} = ${show(op.from)}`;
    case 'arith': return `t${op.to} = ${show(op.left)} ${op.kind} ${show(op.right)}`;
    case 'compare': return `if ${show(op.left)} ${op.kind} ${show(op.right)} goto L${op.label}`;
    case 'null': return `if ${show(op.value)} is ${op.not ? 'not ' : ''}null goto L${op.label}`;
    case 'create': return `${op.name} = new ${op.kind === 'set' ? 'set' : 'hash table'}`;
    case 'fill': return `add ${op.cursor} to ${op.hash}[${show(op.key)}]`;
    case 'insert': return `add ${show(op.value)} to ${op.set}`;
    case 'probe': return `if ${show(op.value)} in ${op.set} goto L${op.label}`;
    case 'vacant': return `if ${op.set} is empty goto L${op.label}`;
    case 'holed': return `if null in ${op.set} goto L${op.label}`;
    case 'group': return `${op.cursor} = ${op.groups}[${op.keys.map(show).join(', ')}]`;
    case 'store': return `${op.cursor}.${op.name} = ${show(op.from)}`;
    case 'seen': return `if seen (${op.values.map(show).join(', ')}) goto L${op.label}`;
    case 'output': return `output ${op.values.map(show).join(', ')}${op.keys.length ? ` by ${op.keys.map(show).join(', ')}` : ''}`;
    case 'sort': return `sort by ${op.names.map((name, index) => `${name}${op.down[index] ? ' desc' : ''}`).join(', ')}${op.limit !== undefined ? ` limit ${op.limit}` : ''}`;
    case 'run': return '';
  }
}

interface Cursor { rows: SqRow[]; index: number; row: SqRow; from: 'scan' | 'index' | 'hash' | 'groups' }
/** Executes the program; `counts` tells how often each line ran. */
export function runSqlCode(code: SqCode, plan: SqPlan): { run: SqRun; counts: number[] } {
  const run = sqNewRun();
  const counts = code.ops.map(() => 0);
  const regs: SqValue[] = [];
  const cursors = new Map<string, Cursor>();
  const hashes = new Map<string, Map<SqValue, SqRow[]>>();
  const sets = new Map<string, SqSet>();
  const groups = new Map<string, Map<string, SqRow>>();
  const seen = new Set<string>();
  const out: { row: SqRow; keys: SqRow }[] = [];
  const tables = new Map(collectTables(plan).map((table) => [table.name, table]));
  const places = new Map(code.ops.flatMap((op, index) => (op.op === 'label' ? [[op.name, index] as const] : [])));
  const get = (operand: SqOperand) => (operand.kind === 'reg' ? regs[operand.index] : operand.value);
  const set = (name: string) => sets.get(name)!;
  let at = 0;
  const jump = (label: number) => { at = places.get(label)!; };
  try {
    while (at < code.ops.length) {
      const index = at++;
      const op = code.ops[index];
      if (op.op === 'label') continue;
      if (op.op === 'run') { run.runs.set(op.block, (run.runs.get(op.block) ?? 0) + 1); continue; }
      counts[index]++;
      if (++run.instructions > SQ_LIMITS.steps) throw new SqTooLong();
      switch (op.op) {
        case 'goto': jump(op.label); break;
        case 'open': {
          let rows: SqRow[] = [];
          if (op.from === 'groups') rows = [...groups.get(op.hash!)!.values()]; else {
            const table = tables.get(op.table!)!;
            if (op.from === 'scan') rows = table.rows; else {
              run.lookups++;
              const key = get(op.key!);
              if (op.from === 'hash') rows = hashes.get(op.hash!)!.get(key) ?? []; else { const column = table.columns.findIndex((item) => item.name === op.column); rows = table.rows.filter((row) => row[column] === key); }
            }
          }
          cursors.set(op.cursor, { rows, index: 0, row: [], from: op.from });
          break;
        }
        case 'next': {
          const cursor = cursors.get(op.cursor)!;
          if (cursor.index >= cursor.rows.length) { jump(op.end); break; }
          cursor.row = cursor.rows[cursor.index++];
          if (cursor.from === 'scan') run.scanned++;
          if (cursor.from === 'index') run.fetched++;
          break;
        }
        case 'load': regs[op.to] = cursors.get(op.cursor)!.row[op.column]; break;
        case 'move': regs[op.to] = get(op.from); break;
        case 'arith': { const [left, right] = [get(op.left) as number, get(op.right) as number]; regs[op.to] = op.kind === '+' ? left + right : op.kind === '-' ? left - right : left * right + 0; break; }
        case 'compare': if (sqCompareValues(op.kind, get(op.left), get(op.right))) jump(op.label); break;
        case 'null': if ((get(op.value) === null) !== op.not) jump(op.label); break;
        case 'create': if (op.kind === 'hash') hashes.set(op.name, new Map()); else if (op.kind === 'set') sets.set(op.name, { values: new Set(), holed: false, empty: true }); else groups.set(op.name, new Map()); break;
        case 'fill': { const table = hashes.get(op.hash)!; const key = get(op.key); table.set(key, [...(table.get(key) ?? []), cursors.get(op.cursor)!.row]); break; }
        case 'insert': { const value = get(op.value); const found = set(op.set); found.empty = false; if (value === null) found.holed = true; else found.values.add(value); break; }
        case 'probe': if (set(op.set).values.has(get(op.value))) jump(op.label); break;
        case 'vacant': if (set(op.set).empty) jump(op.label); break;
        case 'holed': if (set(op.set).holed) jump(op.label); break;
        case 'group': {
          const table = groups.get(op.groups)!;
          const keys = op.keys.map(get);
          const text = JSON.stringify(keys);
          if (!table.has(text)) table.set(text, [...keys, ...op.fresh]);
          cursors.set(op.cursor, { rows: [], index: 0, row: table.get(text)!, from: 'groups' });
          break;
        }
        case 'store': cursors.get(op.cursor)!.row[op.column] = get(op.from); break;
        case 'seen': { const key = JSON.stringify(op.values.map(get)); if (seen.has(key)) jump(op.label); else seen.add(key); break; }
        case 'output': out.push({ row: op.values.map(get), keys: op.keys.map(get) }); break;
        case 'sort': sqSortRows(out, op.down); if (op.limit !== undefined) out.length = Math.min(out.length, op.limit); break;
      }
    }
  } catch (error) {
    if (!(error instanceof SqTooLong)) throw error;
    run.endless = true;
  }
  run.rows = out.map((item) => item.row);
  return { run, counts };
}
function collectTables(plan: SqPlan): SqTable[] {
  return [...new Set([...plan.block.tables.map((item) => item.table), ...[...plan.subplans.values()].flatMap((sub) => collectTables(sub.plan))])];
}
