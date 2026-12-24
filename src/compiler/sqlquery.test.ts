import { describe, expect, it } from 'vitest';
import { sqlqueryLesson, sqlqueryPresets } from '../content/sqlquery';
import { sqBestPlan } from './sqlplan';
import { SQ_LIMITS, SQ_WAYS, analyzeSqlQuery, sqAccessText, sqCodeText, sqFound, sqMoment, sqNumber, sqOrderText, sqPlanParts, sqRunCost, sqRunOf, sqTree, sqVerdict, type SqAnalysis, type SqRun, type SqWayId } from './sqlquery';
import { randomSqlScript } from './sqlquery.random';
import { runSql } from './sqlrun';
import { sqConditionText } from './sqltext';

const analyze = (source: string) => { const result = analyzeSqlQuery(source); if (!result.ok) throw new Error(`${result.issue.message}\n${source}`); return result.analysis; };
const problem = (source: string) => { const result = analyzeSqlQuery(source); if (result.ok) throw new Error(`no problem in ${source}`); return `${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`; };
const preset = (id: string) => sqlqueryPresets.find((item) => item.id === id)!.code;
/** The rows of a run the way psql prints them; without `order by` their order means nothing. */
const answer = (run: SqRun, ordered: boolean) => { const rows = run.rows.map((row) => row.map((value) => (value === null ? 'NULL' : String(value))).join('|')); return (ordered ? rows : rows.sort()).join(' ; '); };
const ordered = (source: string) => / order by |\norder by /.test(source.slice(source.lastIndexOf('\nselect')));
const costs = (analysis: SqAnalysis) => SQ_WAYS.map(({ id }) => sqRunCost(sqRunOf(analysis, id)));
const order = (analysis: SqAnalysis) => sqOrderText(analysis.simple, analysis.plan.steps.map((step) => step.table));
const access = (analysis: SqAnalysis) => analysis.plan.steps.map((step) => sqAccessText(analysis.simple, step.table, step.access));
const conditions = (analysis: SqAnalysis) => analysis.simple.where.map((item) => sqConditionText(item, analysis.simple)).join(' and ');
const rules = (analysis: SqAnalysis) => analysis.rewrites.map((item) => item.rule).join(' ');
const listing = (analysis: SqAnalysis) => analysis.code.ops.map((op, index) => [analysis.counts[index], sqCodeText(op)] as const).filter(([, text]) => text);
const permutations = (list: number[]): number[][] => (list.length < 2 ? [list] : list.flatMap((item, index) => permutations(list.filter((_, at) => at !== index)).map((rest) => [item, ...rest])));

/** What PostgreSQL 16.15 and MySQL 8.0.46 both answer to the presets. */
const REAL: Record<string, string> = {
  'sq-join': '10|Jan|Sales ; 11|Kim|Sales ; 12|Lea|Sales ; 1|Ann|Sales',
  'sq-scope': 'Finance ; Research ; Service',
  'sq-constant': '12|12',
  'sq-dead': '2|3',
  'sq-never': '',
  'sq-notin': '',
  'sq-count': '3',
  'sq-group': 'Bonn|2|2|55 ; Ulm|2|2|45',
  'sq-implied': '10|1|0 ; 20|2|1 ; 30|3|2',
  'sq-skew': 'Bonn|6 ; Bonn|6 ; Bonn|7 ; Bonn|8 ; Bonn|9 ; Bonn|9',
  'sq-every': 'Ann|90 ; Dora|80 ; Finn|80',
};
/** What PostgreSQL 16.15 answers to random queries, null sorted first. */
const REAL_RANDOM: [number, string][] = [
  [50009, '0|-1 ; 3|-1'],
  [50010, 'a|3|a'],
  [50011, '4|2 ; 4|4'],
  [50012, '-1 ; -1 ; -1 ; -1'],
  [50015, '1|-2'],
  [50017, '2'],
  [50020, '8|1|4 ; 9|0|6'],
  [50025, 'NULL ; NULL ; NULL ; NULL'],
  [50041, '3|4'],
  [50043, '4'],
  [50044, '2|4|6'],
  [50047, 'd'],
  [50067, '2 ; 2 ; 2'],
  [50068, '1|0 ; 2|0 ; 3|0'],
  [50078, '2|-3 ; 2|-3'],
  [50098, '3|3|1'],
  [50124, '4|NULL ; 2|NULL ; 1|-3'],
  [50127, '2|1|1|2 ; 3|4|1|3 ; 4|2|1|4 ; 4|3|1|4'],
  [50128, '5|a|1 ; 5|d|1'],
  [50132, '-1|2|2|1 ; 1|5|2|1 ; 2|3|2|1 ; 2|4|2|1 ; 3|1|2|1 ; 3|6|2|1'],
  [50145, '0|2|3 ; 1|-2|4 ; 1|0|2 ; 3|2|1'],
  [50152, 'd|4'],
  [50158, '3|c|3'],
  [50161, 'b ; b ; c'],
  [50170, '4'],
  [50171, '3|1 ; 3|2 ; 3|3 ; 3|4 ; 3|5'],
  [50172, '4|3 ; 3|5 ; 2|6'],
  [50180, '2|2'],
  [50206, '4|4|24'],
  [50232, 'a|1|NULL'],
  [50248, '3|0 ; 4|0'],
  [50271, '0|1 ; 0|2 ; 0|4'],
  [50284, '3|1'],
  [50301, '-5 ; -7'],
  [50310, '2|3|3'],
  [50319, '3|3'],
  [50320, '-1|3 ; -1|3'],
  [50325, '1 ; 1 ; 1'],
  [50339, '2|1'],
  [50351, '3|-1 ; 3|-1'],
];

const T = 'create table t (x int, y int not null, c text);\ncreate index t_y on t (y);\ninsert into t values (1, 2, \'a\'), (null, 3, \'b\'), (4, 5, null);\n';
const U = 'create table t (a int primary key, b int, c varchar(5) not null);\ncreate table u (a int not null, d int);\ninsert into t values (1, 2, \'x\'), (2, null, \'y\');\ninsert into u values (1, 5), (1, 6);\n';

describe('the answers', () => {
  it('are those of PostgreSQL and MySQL for every preset, in all four ways', () => {
    expect(sqlqueryPresets.map((item) => item.id)).toEqual(Object.keys(REAL));
    for (const { id, code } of sqlqueryPresets) for (const way of SQ_WAYS) {
      const run = sqRunOf(analyze(code), way.id);
      expect(answer(run, ordered(code)), `${id} ${way.id}`).toBe(ordered(code) ? REAL[id] : REAL[id].split(' ; ').sort().join(' ; '));
    }
  });

  it('are those of PostgreSQL for random queries', () => {
    for (const [seed, real] of REAL_RANDOM) {
      const source = randomSqlScript(seed);
      for (const { id } of SQ_WAYS) expect(answer(sqRunOf(analyze(source), id), ordered(source)), `${seed} ${id}\n${source}`).toBe(real);
    }
  });

  it('do not depend on the way for several hundred random queries', () => {
    let rows = 0;
    for (let seed = 1; seed <= 700; seed++) {
      const source = randomSqlScript(seed);
      const analysis = analyze(source);
      const wanted = answer(sqRunOf(analysis, 'planned'), ordered(source));
      rows += sqRunOf(analysis, 'planned').rows.length;
      for (const { id } of SQ_WAYS) { const run = sqRunOf(analysis, id); if (!run.endless) expect(answer(run, ordered(source)), `${seed} ${id}\n${source}`).toBe(wanted); }
      const [planned, compiled] = [sqRunOf(analysis, 'planned'), sqRunOf(analysis, 'compiled')];
      // A null on one side saves the compiled program the subquery on the other.
      expect(sqRunCost(compiled), `${seed}`).toBeLessThanOrEqual(sqRunCost(planned));
      if (analysis.checked.blocks.length === 1) expect([compiled.scanned, compiled.fetched, compiled.lookups], `${seed}`).toEqual([planned.scanned, planned.fetched, planned.lookups]);
      expect([compiled.nexts, compiled.nodes, planned.instructions]).toEqual([0, 0, 0]);
      expect(analysis.counts.reduce((sum, count) => sum + count, 0)).toBe(compiled.instructions);
    }
    expect(rows).toBeGreaterThan(700);
  });
});

describe('simplifying conditions', () => {
  it.each([
    ['x = 12 and y = x', 'x = 12 and y = 12', 'split constant'],
    ['x = 2 and y = 3 and x < y', 'x = 2 and y = 3', 'split constant turn constant fold'],
    ['x = 5 and x = 3', 'false', 'split constant fold'],
    ['x > 5 and x < 3', 'false', 'split range'],
    ['x > 1 and x > 3 and x <= 9', 'x > 3 and x <= 9', 'split range'],
    ['x >= 3 and x <= 3', 'x = 3', 'split range'],
    ['x = x', 'x is not null', 'self'],
    ['y = y', '', 'self fold'],
    ['x <> x', 'false', 'self'],
    ['3 < x', 'x > 3', 'turn'],
    ['not (x > 1 and y < 2)', 'x <= 1 or y >= 2', 'spread'],
    ['x in (1, 2, null)', 'x = 1 or x = 2', 'spread fold'],
    ['x not in (1, 2, null)', 'false', 'spread fold'],
    ['x between 1 and 3', 'x >= 1 and x <= 3', 'spread'],
    ['x = null', 'false', 'fold'],
    ['y is null', 'false', 'fold'],
    ['x + 0 > 2 * 3', 'x + 0 > 6', 'fold'],
    ['x is not null and x > 1', 'x > 1', 'split needless'],
    ['x = 1 or 1 = 1', '', 'fold'],
    ['x not in (select x from t where 1 = 2)', '', 'fold subquery fold'],
    ['exists (select count(*) from t)', '', 'subquery fold'],
  ])('%s', (written, simple, used) => {
    const analysis = analyze(`${T}select * from t where ${written};`);
    expect(conditions(analysis)).toBe(simple);
    expect(rules(analysis)).toBe(used);
    const answers = SQ_WAYS.map(({ id }) => answer(sqRunOf(analysis, id), false));
    expect(new Set(answers).size).toBe(1);
  });

  it('shows which conditions went and which are new', () => {
    const { rewrites } = analyze(preset('sq-constant'));
    expect(rewrites[1]).toMatchObject({ rule: 'constant', before: ['x = 12', 'y = x'], gone: [false, true], after: ['x = 12', 'y = 12'], fresh: [false, true] });
  });

  it('keeps unknown apart from false', () => {
    expect(answer(sqRunOf(analyze(preset('sq-notin')), 'planned'), false)).toBe('');
    const fixed = preset('sq-notin').replace('select boss from staff)', 'select boss from staff where boss is not null)');
    expect(answer(sqRunOf(analyze(fixed), 'planned'), false)).toBe('Bob ; Carl ; Eva ; Finn');
    const exists = preset('sq-notin').replace('from staff where id not in (select boss from staff)', 'from staff a where not exists (select 1 from staff b where b.boss = a.id)');
    expect(answer(sqRunOf(analyze(exists), 'planned'), false)).toBe('Bob ; Carl ; Eva ; Finn');
  });

  it('reads nothing when where can never hold', () => {
    const analysis = analyze(preset('sq-never'));
    expect(analysis.plan.empty).toBe(true);
    expect(costs(analysis)).toEqual([7, 0, 0, 0]);
    expect(analysis.frames.some((frame) => frame.message.includes('Impossible WHERE'))).toBe(true);
  });
});

describe('the plan', () => {
  it('reads the three tables of the book in the opposite order', () => {
    const analysis = analyze(preset('sq-join'));
    expect(order(analysis)).toBe('departments → dept_emp → employees');
    expect(access(analysis)).toEqual(['从头读到尾', '用索引查 dept_emp.dept_no = departments.dept_no', '用索引查 employees.emp_no = dept_emp.emp_no']);
    expect(costs(analysis)).toEqual([1358, 318, 34, 34]);
    expect(sqNumber(analysis.plan.cost)).toBe('28.4');
    expect(sqlqueryLesson.misconception).toContain('照着写的次序做，代价是 1358；选好以后只要 34。');
    expect(sqPlanParts(analysis)[0].steps.map((step) => [step.alias, sqNumber(step.expected), step.real])).toEqual([['departments', '1', 1], ['dept_emp', '3.2', 4], ['employees', '3.2', 4]]);
  });

  it('uses an equality that nobody wrote down', () => {
    const analysis = analyze(preset('sq-implied'));
    expect(order(analysis)).toBe('a → c → b');
    expect(access(analysis)[1]).toBe('用索引查 c.k = a.k');
    expect(access(analysis)[2]).toMatch(/^先建好哈希表，再查 b\.k = /);
  });

  it('cannot tell a frequent value from a rare one, as the answer to the challenge says', () => {
    const [bonn, kiel] = [preset('sq-skew'), preset('sq-skew').replace("city = 'Bonn'", "city = 'Kiel'")].map(analyze);
    expect([order(bonn), ...access(bonn)]).toEqual([order(kiel), ...access(kiel)].map((text) => text.replace('Kiel', 'Bonn')));
    const guess = sqNumber(sqPlanParts(bonn)[0].steps[0].expected);
    expect(sqNumber(sqPlanParts(kiel)[0].steps[0].expected)).toBe(guess);
    expect([sqPlanParts(bonn)[0].steps[0].real, sqPlanParts(kiel)[0].steps[0].real]).toEqual([8, 1]);
    expect(sqlqueryLesson.answer).toContain(`还是 ${guess} 行`);
    expect(sqlqueryLesson.answer).toContain(`一个是 ${costs(bonn)[2]}，一个是 ${costs(kiel)[2]}。`);
  });

  it('weighs an index against reading everything, like the example in the text', () => {
    const table = (values: number) => `create table t (id int primary key, v int not null, w int);\ncreate index t_v on t (v);\ninsert into t values ${Array.from({ length: 50 }, (_, index) => `(${index}, ${index % values}, 0)`).join(', ')};\nselect w from t where v = 1;`;
    expect(access(analyze(table(25)))).toEqual(['用索引查 v = 1']);
    expect(access(analyze(table(2)))).toEqual(['从头读到尾']);
    const example = sqlqueryLesson.walkthrough![4].example;
    expect(example).toContain(`= ${1 + (100 / 25) * 3}`);
    expect(example).toContain(`= ${1 + (100 / 2) * 3}`);
  });

  it('is never dearer than any other order of the tables', () => {
    let tried = 0;
    for (let seed = 1; seed <= 260; seed++) {
      const { simple, plan, runs } = analyze(randomSqlScript(seed));
      if (simple.tables.length < 2 || plan.empty) continue;
      const wanted = answer(runs[2], false);
      for (const one of permutations(simple.tables.map((_, index) => index))) {
        const other = sqBestPlan(simple, one);
        expect(other.cost, `${seed} ${one}`).toBeGreaterThanOrEqual(plan.cost - 1e-6 * Math.max(1, plan.cost));
        if (!simple.limit) expect(answer(runSql(other, false), false), `${seed} ${one}`).toBe(wanted);
        tried++;
      }
    }
    expect(tried).toBeGreaterThan(400);
  });
});

describe('names, subqueries and groups', () => {
  it('finds dept_name one level further out, as in the book', () => {
    const analysis = analyze(preset('sq-scope'));
    const name = analysis.checked.names.find((item) => item.block === 1 && item.text === 'dept_name')!;
    expect(name.tried).toEqual([1, 0]);
    expect(sqFound(analysis.checked, name).where).toBe('departments.dept_name');
    expect(sqRunOf(analysis, 'planned').runs.get(1)).toBe(5);
    expect(analyze(preset('sq-notin')).runs.map((run) => run.runs.get(1))).toEqual([6, 6, 1, 1]);
    expect(sqRunOf(analyze(preset('sq-every')), 'planned').runs.get(1)).toBe(6);
  });

  it('parses 2 + 3 * 5 like the book', () => {
    const analysis = analyze('select 2 + 3 * 5;');
    expect(sqTree(analysis).slice(-5).map(({ depth, label, text }) => [depth, label, text])).toEqual([[2, '+', undefined], [3, 'int', '2'], [3, '*', undefined], [4, 'int', '3'], [4, 'int', '5']]);
    expect(answer(analysis.runs[2], false)).toBe('17');
  });

  it('gives the first row only after the last one has arrived when it has to sort', () => {
    const { events } = sqRunOf(analyze(preset('sq-group')), 'planned');
    const sort = events.findIndex((event) => event.kind === 'sort');
    expect(events[sort]).toMatchObject({ scanned: 8, output: 0 });
    expect(events.slice(sort + 1).map((event) => event.kind)).toEqual(['output', 'output']);
  });

  it.each([
    ['select b, count(*), sum(a) from t group by b', '2|1|1 ; NULL|1|2'],
    ['select count(*), sum(b), min(c) from t where a > 9', '0|NULL|NULL'],
    ['select b from t where a > 9 group by b', ''],
    ['select distinct c from t, u', 'x ; y'],
    ['select t.*, d from t join u on t.a = u.a', '1|2|x|5 ; 1|2|x|6'],
    ['select a, (select count(*) from u where u.a = t.a) as n from t', '1|2 ; 2|0'],
    ['select a from t where a = (select max(d) from u where d < 0)', ''],
    ["select 'it''s', null, -3", 'it\'s|NULL|-3'],
    ['select a from t where exists (select * from u where u.a = t.a)', '1'],
    ['select a from t where not (b = 2)', ''],
    ['select a from t limit 0', ''],
  ])('%s', (query, wanted) => {
    const analysis = analyze(`${U}${query};`);
    for (const { id } of SQ_WAYS) expect(answer(sqRunOf(analysis, id), false), id).toBe(wanted);
  });

  it('puts null first, and sorts by what the select is not showing', () => {
    expect(answer(analyze(`${U}select c from t order by b;`).runs[3], true)).toBe('y ; x');
    expect(answer(analyze(`${U}select c from t order by b desc, a;`).runs[3], true)).toBe('x ; y');
  });
});

describe('the compiled program', () => {
  it('is one loop for (x + y) > 100, with a test for the column that may be null only', () => {
    expect(listing(analyze(preset('sq-count')))).toEqual([
      [1, 't1 = 0'], [1, 'table_name = scan table_name'], [0, 'L1:'], [7, 'next table_name else goto L2'],
      [6, 't2 = table_name.x'], [6, 't3 = table_name.y'], [6, 'if t3 is null goto L1'], [5, 't4 = t2 + t3'], [5, 'if t4 <= 100 goto L1'],
      [3, 't1 = t1 + 1'], [3, 'goto L1'], [0, 'L2:'], [1, 'output t1'],
    ]);
  });
});

describe('the steps', () => {
  it('have a message and stay few', () => {
    for (const { id, code } of sqlqueryPresets) {
      const analysis = analyze(code);
      expect(analysis.frames.every((frame) => frame.message.length > 5), id).toBe(true);
      expect(analysis.frames.length, id).toBeLessThan(60);
      const { events } = sqRunOf(analysis, 'planned');
      expect(events.length, id).toBeLessThanOrEqual(SQ_LIMITS.events);
      events.forEach((event, index) => { const now = sqMoment(analysis, index).filter((step) => step.now); expect(now.length, `${id} ${index} ${event.kind}`).toBeLessThanOrEqual(1); });
    }
  });

  it('say when the ways differ in order, in rows, or do not end', () => {
    const verdicts = (source: string) => (['written', 'early', 'planned', 'compiled'] as SqWayId[]).map((way) => sqVerdict(analyze(source), way));
    expect(verdicts(preset('sq-join'))).toEqual(['order', 'order', 'same', 'same']);
    expect(verdicts(preset('sq-group'))).toEqual(['same', 'same', 'same', 'same']);
    expect(verdicts(preset('sq-join').replace("'Sales';", "'Sales' limit 1;"))[0]).toBe('different');
    const wide = `create table t (a int primary key, b int);\ninsert into t values ${Array.from({ length: 40 }, (_, index) => `(${index}, ${index})`).join(', ')};\nselect count(*) from t p, t q, t r, t s where p.a = q.a and q.a = r.a and r.a = s.a;`;
    expect(verdicts(wide)).toEqual(['endless', 'same', 'same', 'same']);
    expect(answer(sqRunOf(analyze(wide), 'planned'), false)).toBe('40');
  });
});

describe('mistakes', () => {
  it.each([
    ['select x from t', '没有叫 x 的列。 [x]'],
    ['select u.a from t', 'from 里没有叫 u 的表。 [u.a]'],
    ['select a from t, u', 'a 说不清是哪一个：t、u 里都有这一列，请写明表名。 [a]'],
    ['select t.a from t, t', 't 出现了两次，请用 as 给其中一个换个名字。 [t]'],
    ['select a from nope', '没有叫 nope 的表。 [nope]'],
    ['select a, count(*) from t', '分组以后，每一项都要是 group by 里的列，或者 count、sum、min、max。 [a]'],
    ['select count(*) from t where count(*) > 1', 'count 要等分好组才能算，不能写在 where、on 和 group by 里；挑选组请用 having。 [count(*)]'],
    ['select a from t having a > 1', 'having 用来挑选分好的组，前面要有 group by；挑选行请用 where。 [a > 1]'],
    ['select a from t where b = c', '两边的类型不同：一边是 int，一边是 text。 [b = c]'],
    ['select a + c from t', '这里需要 int，给的是 text。 [c]'],
    ['select a from t where b', '这里需要一个条件，例如 x > 1。 [b]'],
    ['select a from t where a in (select a, d from u)', 'in 后面的子查询只能有一列，这里有 2 列。 [select a, d from u]'],
    ['select a from t where a = (select a from u)', '这里的子查询要正好给出一个值：只写一项，用 count、sum、min 或 max，不写 group by 和 having。 [(select a from u)]'],
    ['select a from t order by 1', 'order by 后面请写列名或算式，不写第几列。 [1]'],
    ['select distinct a from t order by b', '写了 distinct，就只能按 select 后面有的项排序。 [b]'],
    ['select a from t left join u on t.a = u.a', '这里只有内连接：用逗号，或者 join … on。 [left]'],
    ["select 'abc", '这段文字没有结束；文字写在单引号里，中间不能换行，也不能有反斜杠。 [\']'],
    ['select a from t where a = 2147483647 * 2147483647 * 5', '这里的结果可能太大，算不准，请把数改小。 [2147483647 * 2147483647]'],
    ['delete from t; select 1', '这里只有 create table、create index、insert into 和 select。 [delete]'],
    ["insert into t values (1, 4, 'x'); select 1", '主键 a 已经有一行是 1 了。 [(1, 4, \'x\')]'],
    ['insert into t values (3, 4, null); select 1', 'c 不能是 null。 [null]'],
    ['create index i on t (nope); select 1', 't 里没有列 nope。 [nope]'],
  ])('%s', (query, wanted) => {
    expect(problem(`${U}${query};`)).toBe(wanted);
  });

  it('keeps programs small', () => {
    expect(problem(`select ${'1 + '.repeat(1100)}1;`)).toContain(`代码最多 ${SQ_LIMITS.source} 个字符`);
    expect(problem(`select ${'('.repeat(40)}1${')'.repeat(40)};`)).toContain(`语法嵌套超过 ${SQ_LIMITS.nesting} 层`);
    expect(problem(`${Array.from({ length: 7 }, (_, index) => `create table t${index} (a int);`).join('\n')}\nselect 1;`)).toContain(`最多 ${SQ_LIMITS.tables} 张表`);
    expect(problem(`create table t (a int);\ninsert into t values ${Array(61).fill('(1)').join(', ')};\nselect 1;`)).toContain(`一张表最多 ${SQ_LIMITS.rows} 行`);
    expect(problem(`create table t (a int);\nselect 1 from t a, t b, t c, t d, t e, t f;`)).toContain(`最多连接 ${SQ_LIMITS.from} 张表`);
    expect(problem(`create table t (a int);\nselect a from t where ${Array(5).fill('exists (select 1 from t)').join(' and ')};`)).toContain(`最多 ${SQ_LIMITS.blocks} 个 select`);
  });

  it('never throws, whatever is cut off', () => {
    const source = preset('sq-group');
    for (let end = 0; end < source.length; end += 3) expect(() => analyzeSqlQuery(source.slice(0, end))).not.toThrow();
    for (let at = 0; at < source.length; at += 5) expect(() => analyzeSqlQuery(source.slice(0, at) + source.slice(at + 2))).not.toThrow();
  });
});
