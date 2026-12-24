import { T } from '../i18n';
import { sqFail, type SqCompare, type SqExpr, type SqFunction, type SqScript, type SqSelect, type SqSpan, type SqTable, type SqType, type SqValue } from './sqllang';

// Looks up every name against the tables, checks types, and builds the tree that the later steps work on.

export interface SqColumnRef { kind: 'column'; block: number; table: number; column: number }
export type SqCore =
  | SqColumnRef
  | { kind: 'value'; value: SqValue }
  | { kind: 'binary'; op: '+' | '-' | '*'; left: SqCore; right: SqCore }
  | { kind: 'negate'; value: SqCore }
  /** A subquery with exactly one row and one column. */
  | { kind: 'query'; block: SqBlock }
  /** After grouping: what the rows of a group have in common, and what was computed for them. */
  | { kind: 'key'; index: number }
  | { kind: 'call'; index: number };
export type SqCondition =
  | { kind: 'compare'; op: SqCompare; left: SqCore; right: SqCore }
  | { kind: 'and' | 'or'; parts: SqCondition[] }
  | { kind: 'not'; value: SqCondition }
  | { kind: 'null'; value: SqCore; not: boolean }
  | { kind: 'list'; value: SqCore; items: SqCore[]; not: boolean }
  | { kind: 'between'; value: SqCore; low: SqCore; high: SqCore; not: boolean }
  | { kind: 'in'; value: SqCore; block: SqBlock; not: boolean }
  | { kind: 'exists'; block: SqBlock; not: boolean }
  | { kind: 'truth'; value: 'true' | 'false' | 'unknown' };
export interface SqBlockTable { alias: string; table: SqTable }
export interface SqBlock {
  id: number; outer?: SqBlock; at: SqSpan;
  tables: SqBlockTable[];
  /** The conditions after `on` and `where`; all of them have to hold. */
  where: SqCondition[];
  /** Whether rows are put into groups; without `keys` all rows are one group. */
  grouped: boolean; keys: SqColumnRef[]; calls: { name: SqFunction; value?: SqCore }[];
  having?: SqCondition;
  items: { name: string; value: SqCore }[]; distinct: boolean;
  /** Sorting goes by a value, or by an item of the result. */
  order: { value: SqCore; item?: number; down: boolean }[]; limit?: number;
}
/** What became of a name: the blocks whose tables were searched, and where it was found. */
export interface SqName { at: SqSpan; text: string; block: number; tried: number[]; found: { block: number; table: number; column: number } | { item: number } }
export interface SqChecked { script: SqScript; blocks: SqBlock[]; names: SqName[] }

const TOO_LARGE = Number.MAX_SAFE_INTEGER;
interface Typed { core: SqCore; type?: SqType; /** The largest absolute value that can come out. */ bound: number }

export const sqTables = (block: SqBlock): SqBlockTable[] => block.tables;
/** The block in which a column belongs, seen from one that is inside it. */
export function sqBlockOf(from: SqBlock, id: number): SqBlock {
  let block: SqBlock | undefined = from;
  while (block && block.id !== id) block = block.outer;
  return block!;
}
export const sqColumnOf = (from: SqBlock, ref: SqColumnRef) => sqBlockOf(from, ref.block).tables[ref.table].table.columns[ref.column];

class Checker {
  readonly blocks: SqBlock[] = [];
  readonly names: SqName[] = [];
  private readonly tables: Map<string, SqTable>;
  constructor(private readonly script: SqScript) { this.tables = new Map(script.tables.map((table) => [table.name, table])); }

  run(): SqChecked {
    this.block(this.script.query);
    return { script: this.script, blocks: this.blocks, names: this.names };
  }

  private block(select: SqSelect, outer?: SqBlock): SqBlock {
    const block: SqBlock = { id: this.blocks.length, outer, at: select, tables: select.from.map((item) => ({ alias: item.alias, table: this.tables.get(item.table)! })), where: [], grouped: false, keys: [], calls: [], items: [], distinct: select.distinct, order: [], limit: select.limit };
    this.blocks.push(block);
    if (outer) {
      if (select.limit !== undefined) sqFail(select, T('子查询里不能写 limit。'));
      if (select.order.length) sqFail(select.order[0].value, T('子查询里的顺序没有用，不写 order by。'));
    }
    block.where = [...select.on.map((item, index) => this.condition(item, block, { until: select.from.length - select.on.length + index + 1 })), ...(select.where ? [this.condition(select.where, block, {})] : [])];
    block.keys = select.group.map((item) => {
      const { core } = this.value(item, block, {});
      if (core.kind !== 'column' || core.block !== block.id) return sqFail(item, T('group by 后面要写这个 select 自己的列。'));
      return core;
    });
    const calls = (expr: SqExpr): boolean => {
      switch (expr.kind) {
        case 'call': return true;
        case 'binary': case 'compare': return calls(expr.left) || calls(expr.right);
        case 'negate': case 'not': case 'null': case 'in': return calls(expr.value);
        case 'and': case 'or': return expr.parts.some(calls);
        case 'list': return calls(expr.value) || expr.items.some(calls);
        case 'between': return calls(expr.value) || calls(expr.low) || calls(expr.high);
        default: return false;
      }
    };
    block.grouped = select.group.length > 0 || select.items.some((item) => item.kind === 'one' && calls(item.value)) || Boolean(select.having && calls(select.having)) || select.order.some((item) => calls(item.value));
    if (select.having && !block.grouped) sqFail(select.having, T('having 用来挑选分好的组，前面要有 group by；挑选行请用 where。'));
    const after = { after: block.grouped };
    if (select.having) block.having = this.condition(select.having, block, after);
    for (const item of select.items) {
      if (item.kind === 'all') {
        if (!block.tables.length) sqFail(item, T('没有 from，* 不知道是哪些列。'));
        if (block.grouped) sqFail(item, T('分组以后，每一项都要是 group by 里的列，或者 count、sum、min、max。'));
        const wanted = block.tables.map((table, index) => ({ table, index })).filter(({ table }) => !item.table || table.alias === item.table);
        if (!wanted.length) sqFail(item, T('from 里没有叫 {#0} 的表。', item.table!));
        for (const { table, index } of wanted) table.table.columns.forEach((column, at) => block.items.push({ name: column.name, value: { kind: 'column', block: block.id, table: index, column: at } }));
      } else block.items.push({ name: item.alias ?? (item.value.kind === 'name' ? item.value.name : this.script.source.slice(item.value.start, item.value.end).replace(/\s+/g, ' ')), value: this.value(item.value, block, after).core });
    }
    for (const { value, down } of select.order) {
      // A name alone means an item of the result, if there is one of that name.
      const named = value.kind === 'name' && !value.table ? select.items.findIndex((item) => item.kind === 'one' && (item.alias ?? (item.value.kind === 'name' ? item.value.name : undefined)) === value.name) : -1;
      if (named >= 0) {
        const index = select.items.slice(0, named).reduce((sum, item) => sum + (item.kind === 'one' ? 1 : block.tables.filter((table) => !item.table || table.alias === item.table).reduce((count, table) => count + table.table.columns.length, 0)), 0);
        this.names.push({ at: value, text: (value as { name: string }).name, block: block.id, tried: [], found: { item: index } });
        block.order.push({ value: block.items[index].value, item: index, down });
        continue;
      }
      const { core } = this.value(value, block, after);
      const same = block.items.findIndex((item) => JSON.stringify(strip(item.value)) === JSON.stringify(strip(core)));
      if (block.distinct && same < 0) sqFail(value, T('写了 distinct，就只能按 select 后面有的项排序。'));
      block.order.push({ value: core, item: same >= 0 ? same : undefined, down });
    }
    return block;
  }

  /** `after`: after grouping; `until`: only the first tables can be used, as after `on`. */
  private find(expr: SqExpr & { kind: 'name' }, block: SqBlock, where: Where): SqColumnRef {
    const text = expr.table ? `${expr.table}.${expr.name}` : expr.name;
    const tried: number[] = [];
    for (let at: SqBlock | undefined = block; at; at = at.outer) {
      const here = at;
      tried.push(here.id);
      const found = here.tables.flatMap(({ alias, table }, index) => {
        if (expr.table && alias !== expr.table) return [];
        if (here === block && where.until !== undefined && index >= where.until) return [];
        const column = table.columns.findIndex((item) => item.name === expr.name);
        return column < 0 ? [] : [{ kind: 'column' as const, block: here.id, table: index, column }];
      });
      if (found.length > 1) sqFail(expr, T('{#0} 说不清是哪一个：{#1} 里都有这一列，请写明表名。', text, found.map((item) => here.tables[item.table].alias).join(T('、'))));
      if (found.length === 1) { this.names.push({ at: expr, text, block: block.id, tried, found: found[0] }); return found[0]; }
      // A table of this name without such a column ends the search, as it does in MySQL.
      if (expr.table && here.tables.some(({ alias }) => alias === expr.table)) sqFail(expr, T('{#0} 里没有列 {#1}。', expr.table, expr.name));
    }
    if (expr.table) return sqFail(expr, T('from 里没有叫 {#0} 的表。', expr.table));
    return sqFail(expr, block.outer ? T('没有叫 {#0} 的列，这个 select 的表里没有，外面的也没有。', expr.name) : T('没有叫 {#0} 的列。', expr.name));
  }

  private int(expr: SqExpr, block: SqBlock, where: Where): Typed {
    const typed = this.value(expr, block, where);
    if (typed.type === 'text') sqFail(expr, T('这里需要 int，给的是 text。'));
    return typed;
  }

  private value(expr: SqExpr, block: SqBlock, where: Where): Typed {
    switch (expr.kind) {
      case 'value': return { core: { kind: 'value', value: expr.value }, type: expr.value === null ? undefined : typeof expr.value === 'number' ? 'int' : 'text', bound: typeof expr.value === 'number' ? Math.abs(expr.value) : 0 };
      case 'name': {
        const core = this.find(expr, block, where);
        const { table } = sqBlockOf(block, core.block).tables[core.table];
        const { type } = table.columns[core.column];
        const bound = type === 'int' ? Math.max(0, ...table.rows.map((row) => Math.abs((row[core.column] as number | null) ?? 0))) : 0;
        if (where.after && core.block === block.id) {
          const index = block.keys.findIndex((key) => key.table === core.table && key.column === core.column);
          if (index < 0) sqFail(expr, T('分组以后，每一项都要是 group by 里的列，或者 count、sum、min、max。'));
          return { core: { kind: 'key', index }, type, bound };
        }
        if (where.inner) where.inner.found ||= core.block === where.inner.block;
        return { core, type, bound };
      }
      case 'binary': {
        const [left, right] = [this.int(expr.left, block, where), this.int(expr.right, block, where)];
        const bound = expr.op === '*' ? left.bound * right.bound : left.bound + right.bound;
        if (bound > TOO_LARGE) sqFail(expr, T('这里的结果可能太大，算不准，请把数改小。'));
        return { core: { kind: 'binary', op: expr.op, left: left.core, right: right.core }, type: 'int', bound };
      }
      case 'negate': { const inside = this.int(expr.value, block, where); return { ...inside, type: 'int', core: { kind: 'negate', value: inside.core } }; }
      case 'call': {
        if (!where.after) sqFail(expr, where.inner ? T('{#0} 里面不能再写 {#1}。', where.inner.name, expr.name) : T('{#0} 要等分好组才能算，不能写在 where、on 和 group by 里；挑选组请用 having。', expr.name));
        const inner = { block: block.id, name: expr.name, found: false };
        const value = expr.value && this.value(expr.value, block, { inner });
        if (value && expr.name === 'sum' && value.type === 'text') sqFail(expr.value!, T('这里需要 int，给的是 text。'));
        if (value && !inner.found && value.core.kind !== 'value') sqFail(expr, T('{#0} 里要用到这个 select 自己的列。', expr.name));
        const rows = block.tables.reduce((product, { table }) => product * Math.max(1, table.rows.length), 1);
        const bound = expr.name === 'count' ? rows : expr.name === 'sum' ? rows * value!.bound : value!.bound;
        if (bound > TOO_LARGE) sqFail(expr, T('这里的结果可能太大，算不准，请把数改小。'));
        const call = { name: expr.name, value: value?.core };
        let index = block.calls.findIndex((item) => JSON.stringify(strip(item)) === JSON.stringify(strip(call)));
        if (index < 0) index = block.calls.push(call) - 1;
        return { core: { kind: 'call', index }, type: expr.name === 'count' || expr.name === 'sum' ? 'int' : value!.type, bound };
      }
      case 'query': {
        const before = this.names.length;
        const inside = this.block(expr.query, block);
        if (inside.items.length !== 1 || !inside.grouped || inside.keys.length || inside.having) sqFail(expr, T('这里的子查询要正好给出一个值：只写一项，用 count、sum、min 或 max，不写 group by 和 having。'));
        this.outerNames(block, where, before);
        const call = inside.items[0].value;
        const type = this.typeOf(call, inside);
        return { core: { kind: 'query', block: inside }, type, bound: this.boundOf(call, inside) };
      }
      default: return sqFail(expr, T('这里需要一个值，给的是一个条件。'));
    }
  }

  /** Subqueries after grouping may not look at single rows of the block that was grouped. */
  private outerNames(block: SqBlock, where: Where, from: number) {
    for (const name of this.names.slice(from)) if ('block' in name.found && name.found.block === block.id && name.block !== block.id) {
      if (where.after) sqFail(name.at, T('分好组以后，子查询里不能再用 {#0} 的一行。', name.text));
      if (where.inner) where.inner.found = true;
      if (where.until !== undefined && name.found.table >= where.until) sqFail(name.at, T('没有叫 {#0} 的列。', name.text));
    }
  }

  private typeOf(core: SqCore, block: SqBlock): SqType | undefined {
    switch (core.kind) {
      case 'column': return sqColumnOf(block, core).type;
      case 'value': return core.value === null ? undefined : typeof core.value === 'number' ? 'int' : 'text';
      case 'key': return this.typeOf(block.keys[core.index], block);
      case 'call': { const call = block.calls[core.index]; return call.name === 'count' || call.name === 'sum' ? 'int' : this.typeOf(call.value!, block); }
      case 'query': return this.typeOf(core.block.items[0].value, core.block);
      default: return 'int';
    }
  }
  private boundOf(core: SqCore, block: SqBlock): number {
    switch (core.kind) {
      case 'column': return Math.max(0, ...sqBlockOf(block, core.block).tables[core.table].table.rows.map((row) => (typeof row[core.column] === 'number' ? Math.abs(row[core.column] as number) : 0)));
      case 'value': return typeof core.value === 'number' ? Math.abs(core.value) : 0;
      case 'key': return this.boundOf(block.keys[core.index], block);
      case 'call': { const call = block.calls[core.index]; const rows = block.tables.reduce((product, { table }) => product * Math.max(1, table.rows.length), 1); return call.name === 'count' ? rows : (call.name === 'sum' ? rows : 1) * this.boundOf(call.value!, block); }
      case 'query': return this.boundOf(core.block.items[0].value, core.block);
      case 'negate': return this.boundOf(core.value, block);
      case 'binary': { const [left, right] = [this.boundOf(core.left, block), this.boundOf(core.right, block)]; return core.op === '*' ? left * right : left + right; }
    }
  }

  private same(left: { type?: SqType }, right: { type?: SqType }, at: SqSpan) {
    if (left.type && right.type && left.type !== right.type) sqFail(at, T('两边的类型不同：一边是 {#0}，一边是 {#1}。', left.type, right.type));
  }

  private condition(expr: SqExpr, block: SqBlock, where: Where): SqCondition {
    switch (expr.kind) {
      case 'compare': {
        const [left, right] = [this.value(expr.left, block, where), this.value(expr.right, block, where)];
        this.same(left, right, expr);
        return { kind: 'compare', op: expr.op, left: left.core, right: right.core };
      }
      case 'and': case 'or': return { kind: expr.kind, parts: expr.parts.map((part) => this.condition(part, block, where)) };
      case 'not': return { kind: 'not', value: this.condition(expr.value, block, where) };
      case 'null': return { kind: 'null', value: this.value(expr.value, block, where).core, not: expr.not };
      case 'list': {
        const value = this.value(expr.value, block, where);
        const items = expr.items.map((item) => { const typed = this.value(item, block, where); this.same(value, typed, item); return typed.core; });
        return { kind: 'list', value: value.core, items, not: expr.not };
      }
      case 'between': {
        const [value, low, high] = [expr.value, expr.low, expr.high].map((item) => this.value(item, block, where));
        this.same(value, low, expr.low);
        this.same(value, high, expr.high);
        return { kind: 'between', value: value.core, low: low.core, high: high.core, not: expr.not };
      }
      case 'in': {
        const value = this.value(expr.value, block, where);
        const before = this.names.length;
        const inside = this.block(expr.query, block);
        if (inside.items.length !== 1) sqFail(expr.query, T('in 后面的子查询只能有一列，这里有 {#0} 列。', inside.items.length));
        this.outerNames(block, where, before);
        this.same(value, { type: this.typeOf(inside.items[0].value, inside) }, expr);
        return { kind: 'in', value: value.core, block: inside, not: expr.not };
      }
      case 'exists': {
        const before = this.names.length;
        const inside = this.block(expr.query, block);
        this.outerNames(block, where, before);
        return { kind: 'exists', block: inside, not: false };
      }
      default: return sqFail(expr, T('这里需要一个条件，例如 {#0}。', 'x > 1'));
    }
  }
}
interface Where { after?: boolean; until?: number; inner?: { block: number; name: SqFunction; found: boolean } }

/** Without the links from inside to outside, which would make a ring. */
export const strip = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, item) => (key === 'outer' ? undefined : key === 'table' && item && typeof item === 'object' ? (item as SqTable).name : item)));

export const checkSql = (script: SqScript): SqChecked => new Checker(script).run();

/** Every block inside a condition or value, not counting those inside them. */
export function sqInside(core: SqCore | SqCondition): SqBlock[] {
  switch (core.kind) {
    case 'query': case 'exists': return [core.block];
    case 'in': return [...sqInside(core.value), core.block];
    case 'binary': case 'compare': return [...sqInside(core.left), ...sqInside(core.right)];
    case 'negate': case 'not': case 'null': return sqInside(core.value);
    case 'and': case 'or': return core.parts.flatMap(sqInside);
    case 'list': return [core.value, ...core.items].flatMap(sqInside);
    case 'between': return [core.value, core.low, core.high].flatMap(sqInside);
    default: return [];
  }
}
/** The columns that a condition or value uses, also deep inside subqueries. */
export function sqColumns(core: SqCore | SqCondition): SqColumnRef[] {
  switch (core.kind) {
    case 'column': return [core];
    case 'binary': case 'compare': return [...sqColumns(core.left), ...sqColumns(core.right)];
    case 'negate': case 'not': case 'null': return sqColumns(core.value);
    case 'and': case 'or': return core.parts.flatMap(sqColumns);
    case 'list': return [core.value, ...core.items].flatMap(sqColumns);
    case 'between': return [core.value, core.low, core.high].flatMap(sqColumns);
    case 'in': return [...sqColumns(core.value), ...sqBlockColumns(core.block)];
    case 'query': case 'exists': return sqBlockColumns(core.block);
    default: return [];
  }
}
export const sqBlockColumns = (block: SqBlock): SqColumnRef[] => [
  ...block.where.flatMap(sqColumns), ...block.keys, ...block.calls.flatMap((call) => (call.value ? sqColumns(call.value) : [])),
  ...(block.having ? sqColumns(block.having) : []), ...block.items.flatMap((item) => sqColumns(item.value)), ...block.order.flatMap((item) => sqColumns(item.value)),
];
/** The columns of blocks outside this one that it uses. */
export function sqOuter(block: SqBlock): SqColumnRef[] {
  const inside = new Set<number>();
  const visit = (at: SqBlock) => { inside.add(at.id); [...at.where, ...(at.having ? [at.having] : []), ...at.items.map((item) => item.value), ...at.calls.flatMap((call) => (call.value ? [call.value] : [])), ...at.order.map((item) => item.value)].flatMap(sqInside).forEach(visit); };
  visit(block);
  return sqBlockColumns(block).filter((column) => !inside.has(column.block));
}
