import { Fragment, type ReactNode } from 'react';
import {
  SQ_LIMITS, SQ_WAYS, sqAccessText, sqCodeText, sqFound, sqGroupHeads, sqHeads, sqMoment, sqNamed, sqNamesOf, sqNumber, sqOrderText, sqPlanParts, sqRunCost, sqRunOf, sqStatistics, sqTree, sqValueText, sqVerdict,
  type SqAnalysis, type SqFrame, type SqRewrite, type SqRow, type SqRun, type SqWayId,
} from '../compiler/sqlquery';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-sqlquery.css';

function phaseOf(frame: SqFrame) {
  switch (frame.kind) {
    case 'tree': return T('语法分析');
    case 'names': return T('查名字');
    case 'rewrite': return T('化简条件');
    case 'level': return T('选次序');
    case 'plan': return T('执行计划');
    case 'event': return T('一行一行地执行');
    case 'code': return T('编译成循环');
    case 'complete': return T('四种做法的对照');
  }
}
const Card = ({ title, children }: { title: string; children: ReactNode }) => <section className="loopopt-card" aria-label={title}><h3>{title}</h3>{children}</section>;
const Scroll = ({ label, children }: { label: string; children: ReactNode }) => <div className="table-scroll" tabIndex={0} aria-label={T('{#0}，可横向滚动', label)}>{children}</div>;
/** Lets a long name break after a dot or an opening parenthesis, not in the middle of a word. */
const Sql = ({ text }: { text: string }) => <>{text.split(/(?<=[.(])/).map((piece, index) => <Fragment key={index}>{index > 0 && <wbr />}{piece}</Fragment>)}</>;

function TreeCard({ analysis }: { analysis: SqAnalysis }) {
  return (
    <Card title={T('语法树')}>
      <div className="sq-tree" tabIndex={0} aria-label={T('{#0}，可横向滚动', T('语法树'))}>
        <ul>{sqTree(analysis).map(({ depth, label, text }, index) => <li key={index} style={{ paddingLeft: `${8 + depth * 18}px` }}><b>{label}</b>{text && <code>{text}</code>}</li>)}</ul>
      </div>
      <p className="figure-caption">{T('往右缩进的是下一层。原书里 MySQL 的树每个结点是一个 PT_ 开头的类或者一个 Item，这里只写它代表什么。')}</p>
    </Card>
  );
}

function NamesCard({ analysis, block }: { analysis: SqAnalysis; block: number }) {
  const { source, checked } = analysis;
  const names = sqNamesOf(analysis, block);
  const { start, end } = checked.script.query;
  const marked = [...names].filter((name, index) => names.findIndex((other) => other.at.start === name.at.start) === index).sort((a, b) => a.at.start - b.at.start);
  const parts: ReactNode[] = [];
  let at = start;
  marked.forEach((name) => {
    parts.push(source.slice(at, name.at.start), <mark key={name.at.start} className={name.tried.length > 1 ? 'outer' : undefined}>{source.slice(name.at.start, name.at.end)}</mark>);
    at = name.at.end;
  });
  parts.push(source.slice(at, end));
  const shown = marked.filter((name, index) => marked.findIndex((other) => other.text === name.text) === index);
  const several = checked.blocks.length > 1;
  return (
    <Card title={T('名字指的是什么')}>
      <pre className="sq-source"><code>{parts}</code></pre>
      <Scroll label={T('名字指的是什么')}>
        <table className="loopopt-table sq-names">
          <thead><tr><th>{T('名字')}</th>{several && <th>{T('找过哪些作用域')}</th>}<th>{T('找到的列')}</th><th>{T('数据字典里的记录')}</th></tr></thead>
          <tbody>{shown.map((name) => {
            const { where, about } = sqFound(checked, name);
            return <tr key={name.at.start}><td><code>{name.text}</code></td>{several && <td>{name.tried.map(sqNamed).join(' → ') || '—'}</td>}<td><code><Sql text={where} /></code></td><td>{about || '—'}</td></tr>;
          })}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}

function RewriteCard({ rewrite }: { rewrite: SqRewrite }) {
  const list = (lines: string[], marks: boolean[], sign: string, kind: string) => (
    lines.length ? <ol className="sq-conditions">{lines.map((line, index) => <li key={index} className={marks[index] ? kind : undefined}><span aria-hidden="true">{marks[index] ? sign : ''}</span><code><Sql text={line} /></code></li>)}</ol> : <p>{T('没有条件了，每一行都算。')}</p>
  );
  return (
    <Card title={T('这一步改了哪些条件')}>
      <div className="sq-two">
        <div><h4>{T('改之前')}</h4>{list(rewrite.before, rewrite.gone, '−', 'gone')}</div>
        <div><h4>{T('改之后')}</h4>{list(rewrite.after, rewrite.fresh, '+', 'fresh')}</div>
      </div>
      <p className="figure-caption">{T('每一条都要成立。减号是去掉的，加号是新的。')}</p>
    </Card>
  );
}

function LevelCards({ analysis, level }: { analysis: SqAnalysis; level: number }) {
  const { simple, plan } = analysis;
  const chosen = plan.steps.slice(0, level + 1).map((step) => step.table).join();
  return (
    <>
      {level === 0 && (
        <Card title={T('统计信息')}>
          <Scroll label={T('统计信息')}>
            <table className="loopopt-table sq-statistics">
              <thead><tr><th>{T('表')}</th><th>{T('行数')}</th><th>{T('每列有几种不同的值')}</th></tr></thead>
              <tbody>{sqStatistics(analysis).map((table) => <tr key={table.alias}><td><code>{table.alias === table.name ? table.name : `${table.name} ${table.alias}`}</code></td><td>{table.rows}</td><td>{table.columns.map((column) => <span key={column.name} className={column.indexed ? 'indexed' : undefined}><code>{column.name}</code> {column.distinct}</span>)}</td></tr>)}</tbody>
            </table>
          </Scroll>
          <p className="figure-caption">{T('加框的列有索引。真正的数据库只抽查一部分行，这里数得很准。')}</p>
        </Card>
      )}
      <Card title={T('每种组合的最好办法')}>
        <Scroll label={T('每种组合的最好办法')}>
          <table className="loopopt-table sq-levels">
            <thead><tr><th>{T('读的次序')}</th><th>{T('最后一张怎样读')}</th><th>{T('估计剩下几行')}</th><th>{T('代价')}</th></tr></thead>
            <tbody>{plan.levels[level].map((choice) => {
              const last = choice.tables.at(-1)!;
              return (
                <tr key={choice.tables.join()} className={choice.tables.join() === chosen ? 'chosen' : undefined}>
                  <td><code>{sqOrderText(simple, choice.tables)}</code>{choice.tables.join() === chosen && <small>{T('最后选中的计划用到它')}</small>}</td>
                  <td><Sql text={sqAccessText(simple, last, choice.access)} />{choice.others.length > 0 && <small>{T('没有选：')}<Sql text={choice.others.map((other) => `${sqAccessText(simple, last, other.access)} ${sqNumber(other.cost)}`).join(T('；'))} /></small>}</td>
                  <td>{sqNumber(choice.rows)}</td><td>{sqNumber(choice.cost)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </Scroll>
      </Card>
    </>
  );
}

function PlanCard({ analysis }: { analysis: SqAnalysis }) {
  const parts = sqPlanParts(analysis).filter((part) => part.steps.length || part.first.length);
  if (!parts.length) return null;
  return (
    <Card title={T('执行计划')}>
      {parts.map((part) => (
        <div key={part.block.id}>
          {analysis.checked.blocks.length > 1 && <h4>{sqNamed(part.block.id)}{part.block.id > 0 && <small>{part.once ? T('只执行一次') : T('一共执行 {#0} 次', part.runs)}</small>}</h4>}
          {part.first.length > 0 && <p>{T('开始以前先检查：{#0}', part.first.join(T('，')))}</p>}
          {part.steps.length > 0 && (
            <Scroll label={T('执行计划')}>
              <table className="loopopt-table sq-plan">
                <thead><tr><th>{T('表')}</th><th>{T('怎样读')}</th><th>{T('检查的条件')}</th><th>{T('估计剩下几行')}</th><th>{T('实际剩下几行')}</th><th>{T('代价')}</th></tr></thead>
                <tbody>{part.steps.map((step) => <tr key={step.alias}><td><code>{step.alias}</code></td><td><Sql text={step.access} /></td><td>{step.tests.length ? step.tests.map((test) => <code key={test}><Sql text={test} /></code>) : '—'}</td><td>{sqNumber(step.expected)}</td><td>{step.real}</td><td>{sqNumber(step.cost)}</td></tr>)}</tbody>
              </table>
            </Scroll>
          )}
        </div>
      ))}
      <p className="figure-caption">{T('从上往下读，上一张表每剩下一行，就到下一张里找一遍。代价是做到这一步为止的估计；执行几次的 select，行数是加在一起的。')}</p>
    </Card>
  );
}

const Rows = ({ heads, rows, label }: { heads: string[]; rows: SqRow[]; label: string }) => (
  <Scroll label={label}>
    <table className="loopopt-table sq-rows">
      <thead><tr>{heads.map((head, index) => <th key={index}><code><Sql text={head} /></code></th>)}</tr></thead>
      <tbody>{rows.slice(0, SQ_LIMITS.output).map((row, index) => <tr key={index}>{row.map((value, at) => <td key={at} className={value === null ? 'null' : undefined}><code>{sqValueText(value)}</code></td>)}</tr>)}</tbody>
    </table>
  </Scroll>
);
const More = ({ count }: { count: number }) => (count > SQ_LIMITS.output ? <p>{T('只显示前 {#0} 行，一共 {#1} 行。', SQ_LIMITS.output, count)}</p> : null);

function EventCards({ analysis, index }: { analysis: SqAnalysis; index: number }) {
  const run = sqRunOf(analysis, 'planned');
  const event = run.events[index];
  const { block } = analysis.plan;
  const heads = sqGroupHeads(block);
  const steps = sqMoment(analysis, index);
  const counters: [string, number][] = [[T('从头读的行'), event.scanned], [T('用索引取出的行'), event.fetched], [T('查索引和哈希表'), event.lookups], [T('结果'), event.output]];
  return (
    <>
      {steps.length > 0 && (
        <Card title={T('每张表现在给出的行')}>
          <ol className="sq-steps">{steps.map((step) => (
            <li key={step.alias} className={step.now ? 'now' : undefined} aria-current={step.now ? 'step' : undefined}>
              <b><code>{step.alias}</code></b><span className="sq-access">{step.access}</span>
              <span className="sq-cells">{step.row === undefined ? T('现在没有行') : <><small>{T('表里的第 {#0} 行', step.row + 1)}</small>{step.cells.map((cell) => <span key={cell.name}>{cell.name} <code>{cell.value}</code></span>)}</>}</span>
            </li>
          ))}</ol>
        </Card>
      )}
      <Card title={T('到现在为止')}>
        <dl className="sq-counters">{counters.map(([name, count]) => <div key={name}><dt>{name}</dt><dd>{count}</dd></div>)}</dl>
        {event.groups.length > 0 && (
          <Scroll label={T('分组')}>
            <table className="loopopt-table sq-rows">
              <thead><tr>{heads.keys.length > 0 && <th>{heads.keys.join(', ')}</th>}{heads.calls.map((call) => <th key={call}><code><Sql text={call} /></code></th>)}</tr></thead>
              <tbody>{event.groups.map((group) => <tr key={group.key}>{heads.keys.length > 0 && <td><code>{group.key}</code></td>}{group.values.map((value, at) => <td key={at}><code>{value}</code></td>)}</tr>)}</tbody>
            </table>
          </Scroll>
        )}
        {event.output > 0 && <><h4>{T('结果')}</h4><Rows heads={sqHeads(block)} rows={run.rows.slice(0, event.output)} label={T('结果')} /></>}
      </Card>
    </>
  );
}

function CodeCard({ analysis }: { analysis: SqAnalysis }) {
  const { code, counts } = analysis;
  const lines = code.ops.map((op, index) => ({ op, count: counts[index] })).filter(({ op }) => op.op !== 'run');
  if (!lines.length) return null;
  return (
    <Card title={T('编译出来的程序')}>
      <ol className="sq-code">{lines.map(({ op, count }, index) => <li key={index} className={op.op === 'label' ? 'label' : count ? undefined : 'never'}><code>{sqCodeText(op)}</code>{op.op !== 'label' && <small>× {count}</small>}</li>)}</ol>
      <p className="figure-caption">{T('右边是每一行执行了几次。t 是寄存器；scan 从头读，find 用索引或哈希表查，next 取下一行，没有了就跳走。')}</p>
    </Card>
  );
}

function CompareTable({ analysis }: { analysis: SqAnalysis }) {
  const { runs } = analysis;
  const verdict = (way: SqWayId) => ({ same: T('相同'), order: T('行相同，先后不同'), different: T('取到的行不同'), endless: T('超过 {#0} 步', SQ_LIMITS.steps) })[sqVerdict(analysis, way)];
  const rows: [string, (run: SqRun) => ReactNode][] = [
    [T('从头读的行'), (run) => run.scanned],
    [T('用索引取出的行'), (run) => run.fetched],
    [T('查索引和哈希表'), (run) => run.lookups],
    [T('代价'), sqRunCost],
    [T('调用几次 next()'), (run) => run.nexts],
    [T('访问条件树的结点几次'), (run) => run.nodes],
    [T('执行几条指令'), (run) => run.instructions || '—'],
    ...(analysis.checked.blocks.length > 1 ? [[T('子查询执行几次'), (run: SqRun) => [...run.runs].reduce((sum, [block, count]) => sum + (block > 0 ? count : 0), 0)] as [string, (run: SqRun) => ReactNode]] : []),
  ];
  return (
    <Scroll label={T('四种做法的对照')}>
      <table className="loopopt-table lcm-compare sq-compare">
        <thead><tr><th>{T('做法')}</th>{SQ_WAYS.map((way) => <th key={way.id}>{way.label()}</th>)}</tr></thead>
        <tbody>
          <tr><td>{T('结果')}</td>{SQ_WAYS.map((way) => <td key={way.id}>{way.id === 'planned' ? T('以它为准') : verdict(way.id)}</td>)}</tr>
          {rows.map(([name, value]) => <tr key={name}><td>{name}</td>{runs.map((run, index) => <td key={index}>{run.endless ? '—' : value(run)}</td>)}</tr>)}
        </tbody>
      </table>
    </Scroll>
  );
}

export function SqlQueryView({ analysis, step }: { analysis: SqAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const run = sqRunOf(analysis, 'planned');
  const { checked } = analysis;
  return (
    <div className="loopopt-view lcm-view va-view sq-view">
      <div className="loopopt-status sq-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{frame.kind === 'event' ? T('第 {#0} 件事，一共 {#1} 件', frame.event + 1, run.events.length + run.hidden) : T('表 {#0} · select {#1} · 结果 {#2}', checked.script.tables.length, checked.blocks.length, run.rows.length)}</span>
      </div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {frame.kind === 'tree' && <TreeCard analysis={analysis} />}
      {frame.kind === 'names' && <NamesCard analysis={analysis} block={frame.block} />}
      {frame.kind === 'rewrite' && <RewriteCard rewrite={analysis.rewrites[frame.rewrite]} />}
      {frame.kind === 'level' && <LevelCards analysis={analysis} level={frame.level} />}
      {frame.kind === 'plan' && <PlanCard analysis={analysis} />}
      {frame.kind === 'event' && <EventCards analysis={analysis} index={frame.event} />}
      {frame.kind === 'code' && <CodeCard analysis={analysis} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('四种做法的对照')}>
            <h3>{T('四种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('代价 = 从头读的行 + 3 × 用索引取出的行 + 查找的次数。调用一次 next() 或者访问一个结点，要好几条机器指令，所以它们和编译后的指令数不能直接比大小。')}</p>
          </section>
          <Card title={T('查询的结果')}>{run.rows.length ? <><Rows heads={sqHeads(analysis.block)} rows={run.rows} label={T('查询的结果')} /><More count={run.rows.length} /></> : <p>{T('一行也没有。')}</p>}</Card>
        </>
      )}
    </div>
  );
}
