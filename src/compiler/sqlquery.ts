import { LOCALE, sentences, T } from '../i18n';
import type { AutomataIssue } from './automata';
import { CompileError } from './model';
import { checkSql, sqBlockOf, type SqBlock, type SqChecked, type SqName } from './sqlcheck';
import { compileSql, runSqlCode, type SqCode } from './sqlcode';
import { parseSql, SQ_LIMITS, type SqExpr, type SqSelect, type SqSpan } from './sqllang';
import { sqBestPlan, sqDistinct, sqPlainPlan, type SqAccess, type SqPlan, type SqPlanned } from './sqlplan';
import { runSql, sqRunCost, type SqEvent, type SqRow, type SqRun } from './sqlrun';
import { simplifySql, sqImpossible, type SqRewrite } from './sqlsimplify';
import { sqBriefText, sqCallText, sqColumnText, sqText, sqValueText } from './sqltext';

// Lab 73: from the text of a query to the loops that answer it. The same query is answered in four ways.

export { SQ_LIMITS } from './sqllang';
export { SQ_COST } from './sqlplan';
export { sqRunCost } from './sqlrun';
export { sqCodeText } from './sqlcode';
export { sqValueText } from './sqltext';
export type { SqEvent, SqRow, SqRun } from './sqlrun';
export type { SqRewrite } from './sqlsimplify';

export type SqWayId = 'written' | 'early' | 'planned' | 'compiled';
export const SQ_WAYS: { id: SqWayId; label: () => string }[] = [
  { id: 'written', label: () => T('照着写的做：全部组合起来，再挑') },
  { id: 'early', label: () => T('先化简条件，能挑就挑') },
  { id: 'planned', label: () => T('选好次序，用上索引') },
  { id: 'compiled', label: () => T('同一个计划，编译成循环') },
];

export type SqFrame = { message: string } & (
  | { kind: 'tree' } | { kind: 'names'; block: number } | { kind: 'rewrite'; rewrite: number } | { kind: 'level'; level: number }
  | { kind: 'plan' } | { kind: 'event'; event: number } | { kind: 'code' } | { kind: 'complete' }
);
export interface SqAnalysis {
  source: string; checked: SqChecked;
  /** The query as it was written, and with its conditions simplified. */
  block: SqBlock; simple: SqBlock; rewrites: SqRewrite[];
  plan: SqPlanned; code: SqCode; counts: number[];
  /** In the order of `SQ_WAYS`. */
  runs: SqRun[];
  frames: SqFrame[];
}
type Partial = Omit<SqAnalysis, 'frames'>;
export const sqRunOf = (analysis: Pick<SqAnalysis, 'runs'>, way: SqWayId) => analysis.runs[SQ_WAYS.findIndex((item) => item.id === way)];

/** At most one digit after the point; expected numbers of rows are seldom whole. */
export function sqNumber(value: number): string {
  const text = value >= 100 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
  return value > 0 && text === '0' ? `< ${LOCALE === 'de' ? '0,1' : '0.1'}` : LOCALE === 'de' ? text.replace('.', ',') : text;
}
const comma = (list: string[]) => list.join(T('、'));
/** The same way of naming a subquery as in conditions. */
export const sqNamed = (block: number) => `select #${block + 1}`;

// What the page shows ---------------------------------------------------------------------------------------------------

export interface SqTreeLine { depth: number; label: string; text?: string }
export function sqTree({ checked }: Pick<SqAnalysis, 'checked'>): SqTreeLine[] {
  const lines: SqTreeLine[] = [];
  const add = (depth: number, label: string, text?: string) => { lines.push({ depth, label, text }); };
  const list = (depth: number, label: string, parts: SqExpr[]) => { add(depth, label); parts.forEach((part) => expr(depth + 1, part)); };
  function expr(depth: number, item: SqExpr): void {
    switch (item.kind) {
      case 'name': add(depth, 'name', item.table ? `${item.table}.${item.name}` : item.name); break;
      case 'value': add(depth, item.value === null ? 'null' : typeof item.value === 'number' ? 'int' : 'text', item.value === null ? undefined : sqValueText(item.value)); break;
      case 'binary': case 'compare': list(depth, item.op, [item.left, item.right]); break;
      case 'negate': list(depth, '-', [item.value]); break;
      case 'and': case 'or': list(depth, item.kind, item.parts); break;
      case 'not': list(depth, 'not', [item.value]); break;
      case 'null': list(depth, item.not ? 'is not null' : 'is null', [item.value]); break;
      case 'list': list(depth, item.not ? 'not in' : 'in', [item.value, ...item.items]); break;
      case 'between': list(depth, item.not ? 'not between' : 'between', [item.value, item.low, item.high]); break;
      case 'in': list(depth, item.not ? 'not in' : 'in', [item.value]); select(depth + 1, item.query); break;
      case 'exists': add(depth, 'exists'); select(depth + 1, item.query); break;
      case 'query': select(depth, item.query); break;
      case 'call': add(depth, item.name, item.value ? undefined : '*'); if (item.value) expr(depth + 1, item.value); break;
    }
  }
  function select(depth: number, item: SqSelect): void {
    add(depth, item.distinct ? 'select distinct' : 'select');
    for (const one of item.items) {
      if (one.kind === 'all') { add(depth + 1, 'item', one.table ? `${one.table}.*` : '*'); continue; }
      add(depth + 1, 'item', one.alias && `as ${one.alias}`);
      expr(depth + 2, one.value);
    }
    if (item.from.length) { add(depth + 1, 'from'); for (const table of item.from) add(depth + 2, 'table', table.alias === table.table ? table.table : `${table.table} as ${table.alias}`); }
    if (item.on.length) list(depth + 1, 'on', item.on);
    if (item.where) list(depth + 1, 'where', [item.where]);
    if (item.group.length) list(depth + 1, 'group by', item.group);
    if (item.having) list(depth + 1, 'having', [item.having]);
    if (item.order.length) { add(depth + 1, 'order by'); for (const { value, down } of item.order) { if (down) { add(depth + 2, 'desc'); expr(depth + 3, value); } else expr(depth + 2, value); } }
    if (item.limit !== undefined) add(depth + 1, 'limit', String(item.limit));
  }
  select(0, checked.script.query);
  return lines;
}

export const sqNamesOf = ({ checked }: Pick<SqAnalysis, 'checked'>, block: number) => checked.names.filter((name) => name.block === block);
export function sqFound(checked: SqChecked, name: SqName): { where: string; about: string } {
  const { found } = name;
  if ('item' in found) return { where: T('select 的第 {#0} 项', found.item + 1), about: '' };
  const { alias, table } = checked.blocks[found.block].tables[found.table];
  const column = table.columns[found.column];
  return { where: `${alias}.${column.name}`, about: [column.type, column.nullable ? '' : 'not null', column.indexed === 'primary' ? T('主键') : column.indexed ? T('有索引') : ''].filter(Boolean).join(T('，')) };
}

export function sqStatistics({ simple }: Pick<SqAnalysis, 'simple'>) {
  return simple.tables.map(({ alias, table }, index) => ({
    alias, name: table.name, rows: table.rows.length,
    columns: table.columns.map((column, at) => ({ name: column.name, indexed: Boolean(column.indexed), distinct: table.rows.length ? sqDistinct(simple, { kind: 'column', block: simple.id, table: index, column: at }) : 0 })),
  }));
}

export function sqAccessText(block: SqBlock, table: number, access: SqAccess): string {
  if (access.kind === 'scan') return T('从头读到尾');
  const key = `${sqColumnText(block, { kind: 'column', block: block.id, table, column: access.column! })} = ${sqText(access.key!, block)}`;
  return access.kind === 'index' ? T('用索引查 {#0}', key) : T('先建好哈希表，再查 {#0}', key);
}
export const sqOrderText = (block: SqBlock, tables: number[]) => tables.map((table) => block.tables[table].alias).join(' → ');

export interface SqPlanPart {
  block: SqBlock; plan: SqPlan; /** How many times it ran. */ runs: number; once: boolean; first: string[];
  steps: { alias: string; access: string; tests: string[]; expected: number; real: number; cost: number }[];
}
/** The plan, and then the plans of the subqueries in it. */
export function sqPlanParts({ plan, runs }: Pick<SqAnalysis, 'plan' | 'runs'>): SqPlanPart[] {
  const run = sqRunOf({ runs }, 'planned');
  const parts: SqPlanPart[] = [];
  const visit = (at: SqPlan, once: boolean) => {
    const { block } = at;
    parts.push({
      block, plan: at, once, runs: run.runs.get(block.id) ?? 0, first: at.first.map((item) => sqBriefText(item, block)),
      steps: at.steps.map((step) => ({
        alias: block.tables[step.table].alias, access: sqAccessText(block, step.table, step.access), tests: [...step.before, ...step.tests].map((item) => sqBriefText(item, block)),
        expected: step.rows, real: run.passed.get(`${block.id}:${step.table}`) ?? 0, cost: step.cost,
      })),
    });
    for (const sub of at.subplans.values()) visit(sub.plan, sub.once);
  };
  visit(plan, true);
  return parts;
}
export const sqHeads = (block: SqBlock) => block.items.map((item) => item.name);
export const sqGroupHeads = (block: SqBlock) => ({ keys: block.keys.map((key) => sqColumnText(block, key)), calls: block.calls.map((_, index) => sqCallText(block, index)) });
/** What each table that is open gives at the moment, in the order in which the tables are read. */
export function sqMoment({ plan, runs }: Pick<SqAnalysis, 'plan' | 'runs'>, index: number) {
  const event = sqRunOf({ runs }, 'planned').events[index];
  return plan.steps.map((step) => {
    const { alias, table } = plan.block.tables[step.table];
    const row = event.current.find((item) => item.block === plan.block.id && item.table === step.table)?.row;
    return { alias, access: sqAccessText(plan.block, step.table, step.access), row, cells: row === undefined ? [] : table.columns.map((column, at) => ({ name: column.name, value: sqValueText(table.rows[row][at]) })), now: event.block === plan.block.id && event.table === step.table };
  });
}

export type SqVerdict = 'same' | 'order' | 'different' | 'endless';
/** Rows of two ways: the same, the same in another order, or others, which only `limit` without a full order allows. */
export function sqVerdict(analysis: Pick<SqAnalysis, 'runs'>, way: SqWayId): SqVerdict {
  const [run, planned] = [sqRunOf(analysis, way), sqRunOf(analysis, 'planned')];
  if (run.endless) return 'endless';
  const text = (rows: SqRow[]) => rows.map((row) => JSON.stringify(row));
  const [left, right] = [text(run.rows), text(planned.rows)];
  if (left.join('\n') === right.join('\n')) return 'same';
  return left.sort().join('\n') === right.sort().join('\n') ? 'order' : 'different';
}

// Messages --------------------------------------------------------------------------------------------------------------

function namesMessage({ checked }: Partial, block: number): string {
  const own = checked.blocks[block];
  const names = sqNamesOf({ checked }, block);
  const outside = [...new Set(names.filter((name) => name.tried.length > 1).map((name) => name.text))];
  const items = names.some((name) => 'item' in name.found);
  return sentences([
    block === 0 ? T('语法树里的名字还只是文字。现在到数据字典里查：它是哪张表的哪一列，什么类型，能不能是 null，有没有索引。')
      : T('{#0} 是子查询，它自己是一个作用域。名字先在自己 from 里的表里找，找不到才到外面一层找。', sqNamed(block)),
    ...(outside.length ? [T('{#0} 在自己的表里没有，是在外面找到的，所以这个子查询离不开外面的那一行，叫作相关子查询。', comma(outside))]
      : own.outer && !names.some((name) => name.tried.length > 1) ? [T('这里的名字在自己的表里都找得到，所以它和外面的行没有关系。')] : []),
    ...(items ? [T('order by 里的名字先看 select 后面有没有同名的一项。')] : []),
  ]);
}

function rewriteMessage({ rewrites, checked }: Partial, index: number): string {
  const { rule, what, after, block } = rewrites[index];
  const never = after.length === 1 && after[0] === 'false';
  const said: Record<SqRewrite['rule'], () => string> = {
    split: () => T('where 里用 and 连起来的条件，每一条都要成立。把它们拆开，后面就能一条一条地安排。'),
    turn: () => T('把常量都写到右边。意思不变，后面的规则就只用认一种写法。'),
    spread: () => T('between、in (…) 和 not 都换成比较，用 and 和 or 连起来，后面的规则只要认得比较就够了。'),
    fold: () => T('不看任何一行就能算出来的，现在就算好。一定成立的条件去掉；和 null 比较的结果是 unknown，不会是真，所以按不成立处理。'),
    constant: () => T('{#0} 说明这一列只能是这个常量，于是别处的这一列也换成常量，这叫常量传播。', what),
    range: () => never ? T('同一列的几个范围放在一起看：没有一个整数能同时满足，所以整个条件是 false。') : T('同一列的几个范围放在一起看，合成最窄的一个。'),
    self: () => never ? T('一列不会比自己大，也不会不等于自己，所以这一条是 false。') : T('一列总是等于自己，只有 null 例外：null = null 不是真。所以这一条只剩下“不是 null”。'),
    twice: () => T('同一条写了两遍，去掉一遍。'),
    needless: () => T('同一列还有别的比较，null 过不了那一关，所以不用再单独检查它是不是 null。'),
    implied: () => T('几列都相等，就能推出还没有写出来的等式。连接的次序和办法因此多了几种选择。'),
    subquery: () => T('有的子查询不用执行就知道有没有行，exists 和 in 的答案也就有了。'),
  };
  return sentences([
    ...(checked.blocks.length > 1 ? [T('这是 {#0} 的条件。', sqNamed(block))] : []),
    said[rule](),
    ...(never && rule !== 'range' && rule !== 'self' ? [T('最后只剩下 false，没有一行能通过。')] : []),
  ]);
}

function levelMessage({ simple, plan }: Partial, level: number): string {
  const { levels } = plan;
  const count = simple.tables.length;
  const others = levels[level].some((choice) => choice.others.length);
  return level === 0 ? sentences([
    count === 1 ? T('现在决定怎样找到要读的行。只有一张表，要选的是从头读到尾还是用索引。') : T('现在决定先读哪张表，再读哪张。先看只读一张表要多少代价。'),
    T('统计信息记着每张表有几行、每列有几种不同的值，由此估计会剩下几行。'),
    T('代价这样算：从头读，每行 1；查一次索引或哈希表 1；用索引取出一行 3，因为要在表里跳着读。'),
  ]) : sentences([
    T('再看怎样读完 {#0} 张表。每一种组合都从少一张表时的最好办法出发，再加上最后一张，只留下代价最小的。', level + 1),
    ...(others ? [T('最后加上的这一张，可以从头读、用索引查，也可以先建一个哈希表再查。')] : []),
    ...(level === count - 1 ? [T('这就是全部的表，得到的就是最好的次序。')] : []),
  ]);
}

function planMessage({ simple, plan, runs }: Partial): string {
  const count = simple.tables.length;
  if (plan.empty) return T('where 一定不成立，所以一张表也不用读，执行计划是空的。MySQL 认出这样的条件时，explain 里写的是 Impossible WHERE。');
  if (!count) return T('没有 from，不用读表，算一遍式子就行。');
  const run = sqRunOf({ runs }, 'planned');
  const written = simple.tables.map((_, index) => index);
  const chosen = plan.steps.map((step) => step.table);
  const same = chosen.every((table, index) => table === index);
  const asked = sqBestPlan(simple, written);
  const last = plan.steps.at(-1)!;
  const real = run.passed.get(`${simple.id}:${last.table}`) ?? 0;
  const parts = sqPlanParts({ plan, runs }).slice(1);
  const once = parts.filter((part) => part.once).map((part) => sqNamed(part.block.id));
  const again = parts.filter((part) => !part.once).map((part) => sqNamed(part.block.id));
  return sentences([
    count === 1 ? T('这就是执行计划，估计的代价是 {#0}。', sqNumber(plan.cost)) : T('执行计划选好了：{#0}，估计的代价是 {#1}。', sqOrderText(simple, chosen), sqNumber(plan.cost)),
    ...(count > 1 ? [same ? T('这和 from 里写的次序相同。') : T('按 from 里写的次序，代价是 {#0}。', sqNumber(asked.cost))] : []),
    ...(Math.abs(last.rows - real) >= 1.5 && (last.rows > real * 2 || real > last.rows * 2) ? [T('估计剩下 {#0} 行，实际是 {#1} 行，执行完的代价是 {#2}。估计只看统计信息，并不知道真正的结果。', sqNumber(last.rows), real, sqRunCost(run))] : []),
    ...(once.length ? [T('{#0} 不用外面的列，只执行一次，留下结果。', comma(once))] : []),
    ...(again.length ? [T('{#0} 要用外面的那一行，所以外面每来一行就重新执行。', comma(again))] : []),
  ]);
}

const eventBlocks = (plan: SqPlan): Map<number, SqPlan> => new Map([[plan.block.id, plan], ...[...plan.subplans.values()].flatMap((sub) => [...eventBlocks(sub.plan)])]);
export const sqRowText = (row: SqRow) => row.map(sqValueText).join(', ');
function eventMessage(analysis: Partial, index: number): string {
  const { plan } = analysis;
  const run = sqRunOf(analysis, 'planned');
  const event = run.events[index];
  const at = eventBlocks(plan).get(event.block)!;
  const { block } = at;
  const place = event.table === undefined ? undefined : at.steps.findIndex((step) => step.table === event.table);
  const alias = event.table === undefined ? '' : block.tables[event.table].alias;
  const step = place === undefined ? undefined : at.steps[place];
  const key = step?.access.column === undefined ? '' : sqColumnText(block, { kind: 'column', block: block.id, table: step.table, column: step.access.column });
  const said = (): string[] => {
    switch (event.kind) {
      case 'once': return [T('先执行 {#0}，读了 {#1} 行。', sqNamed(event.block), event.count), event.text ? T('留下的结果是 {#0}，以后直接用。', event.text) : T('结果一行也没有，以后直接用。')];
      case 'sub': return [T('为外面的这一行执行 {#0}，读了 {#1} 行，答案是 {#2}。', sqNamed(event.block), event.count, event.text)];
      case 'build': return [T('先把 {#0} 从头读一遍，按 {#1} 放进哈希表，一共放了 {#2} 行。', alias, key, event.count)];
      case 'lookup': return [event.kept ? T('在索引里查 {#0} = {#1}，找到 {#2} 行。', key, event.text, event.count) : T('在哈希表里查 {#0} = {#1}，找到 {#2} 行。', key, event.text, event.count)];
      case 'read': return [
        T('{#0} 给出第 {#1} 行：{#2}。', alias, event.row! + 1, sqRowText(block.tables[event.table!].table.rows[event.row!])),
        event.unknown ? T('{#0} 的结果是 unknown，不算成立。不要这一行，再要下一行。', event.text)
          : !event.kept ? T('{#0} 不成立，不要这一行，再要下一行。', event.text)
          : place! + 1 < at.steps.length ? (step!.tests.length ? T('条件成立，接着到 {#0} 里找。', block.tables[at.steps[place! + 1].table].alias) : T('没有别的条件要看，接着到 {#0} 里找。', block.tables[at.steps[place! + 1].table].alias))
            : step!.tests.length ? T('条件成立，交给上一层。') : T('没有别的条件要看，交给上一层。'),
      ];
      case 'group': return [...(block.keys.length ? [T('这一行归到 {#0} 这一组。', event.text)] : []), ...(block.calls.length ? [T('更新 {#0}。', comma(sqGroupHeads(block).calls))] : [])];
      case 'sort': return [T('要排序，就得等 {#0} 行都到齐。排好以后才能给出第一行。', event.count)];
      case 'output': return [T('得到结果的第 {#0} 行：{#1}。', event.count, event.text)];
    }
  };
  return sentences([
    ...said(),
    ...(index === run.events.length - 1 && run.hidden ? [T('后面还有 {#0} 件事，不再一件一件地显示。', run.hidden)] : []),
  ]);
}

function codeMessage({ code, plan }: Partial): string {
  if (plan.empty && !plan.block.grouped) return T('没有行可读，编译出来的程序也是空的。');
  const checks = code.ops.some((op) => op.op === 'null');
  return sentences([
    T('还是这个计划，但不再让每一步互相调用 next()，而是编译成一个程序。'),
    T('一行数据从读出来到交出去，都在这几层循环里；条件变成了比较和跳转，不用再走一遍语法树。'),
    ...(checks ? [T('可能是 null 的列要先检查一下，声明了 not null 的不用。')] : []),
  ]);
}

function completeMessage(analysis: Partial): string {
  const [written, early, planned, compiled] = analysis.runs;
  const verdicts = SQ_WAYS.map((way) => sqVerdict(analysis, way.id));
  return sentences([
    planned.rows.length ? T('结果有 {#0} 行。', planned.rows.length) : T('结果一行也没有。'),
    written.endless ? T('照着写的做，超过 {#0} 步还没有做完。', SQ_LIMITS.steps)
      : sqRunCost(written) > sqRunCost(planned) ? T('照着写的做，代价是 {#0}；先化简、能挑就挑，是 {#1}；再选好次序、用上索引，是 {#2}。', sqRunCost(written), sqRunCost(early), sqRunCost(planned)) : T('读的行都一样多，代价是 {#0}。', sqRunCost(written)),
    ...(!written.endless && written.scanned === early.scanned && early.nodes < written.nodes ? [T('但是化简以后，每一行要算的少了：访问条件树的结点从 {#0} 次降到 {#1} 次。', written.nodes, early.nodes)] : []),
    ...(!compiled.instructions ? [] : sqRunCost(compiled) === sqRunCost(planned) ? [T('编译以后读的行一样多，但是 {#0} 次 next() 和 {#1} 次访问条件树的结点，换成了 {#2} 条指令。', planned.nexts, planned.nodes, compiled.instructions)]
      : [T('编译以后，发现一边是 null 就不再执行另一边的子查询，代价从 {#0} 降到 {#1}；{#2} 次 next() 和 {#3} 次访问条件树的结点，换成了 {#4} 条指令。', sqRunCost(planned), sqRunCost(compiled), planned.nexts, planned.nodes, compiled.instructions)]),
    verdicts.includes('different') ? T('几种做法取到的行不同：写了 limit 却没有把次序定死，取到哪几行都算对。')
      : verdicts.includes('order') ? T('几种做法的行相同，先后不同：没有写 order by，先后就没有保证。') : T('几种做法的结果相同。'),
  ]);
}

export function analyzeSqlQuery(source: string): { ok: true; analysis: SqAnalysis } | { ok: false; issue: AutomataIssue } {
  try {
    const checked = checkSql(parseSql(source));
    const [block] = checked.blocks;
    const { simple, rewrites } = simplifySql(block);
    const plan = sqBestPlan(simple);
    const planned = runSql(plan, true);
    if (planned.endless) throw new CompileError({ stage: 'sqlquery', message: T('选好了计划还要超过 {#0} 步，请减少行数，或者多写一些条件。', SQ_LIMITS.steps), start: checked.script.query.start, end: checked.script.query.end });
    const code = compileSql(plan);
    const compiled = runSqlCode(code, plan);
    const runs = [runSql(sqPlainPlan(block, false), false), runSql(sqPlainPlan(simple, true), false), planned, compiled.run];
    const partial: Partial = { source, checked, block, simple, rewrites, plan, code, counts: compiled.counts, runs };
    const frames: SqFrame[] = [
      { kind: 'tree', message: sentences([
        T('先做词法分析和语法分析，得到这棵树。SQL 的语法也是一份上下文无关文法，乘法比加法先算，and 比 or 先结合。'),
        ...(checked.blocks.length > 1 ? [T('这条查询里一共有 {#0} 个 select，按出现的先后编号，记作 select #1、select #2 等。', checked.blocks.length)] : []),
      ]) },
      ...checked.blocks.filter((item) => sqNamesOf(partial, item.id).length).map((item): SqFrame => ({ kind: 'names', block: item.id, message: namesMessage(partial, item.id) })),
      ...rewrites.map((_, rewrite): SqFrame => ({ kind: 'rewrite', rewrite, message: rewriteMessage(partial, rewrite) })),
      ...plan.levels.map((_, level): SqFrame => ({ kind: 'level', level, message: levelMessage(partial, level) })),
      { kind: 'plan', message: planMessage(partial) },
      ...planned.events.map((_, event): SqFrame => ({ kind: 'event', event, message: eventMessage(partial, event) })),
      { kind: 'code', message: codeMessage(partial) },
      { kind: 'complete', message: completeMessage(partial) },
    ];
    return { ok: true, analysis: { ...partial, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: { message: error.diagnostic.message, start: error.diagnostic.start, end: error.diagnostic.end } };
    throw error;
  }
}
export { sqBlockOf, sqImpossible };
export type { SqBlock, SqName, SqSpan };
export type SqMoment = SqEvent;
