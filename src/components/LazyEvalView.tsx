import { useState, type ReactNode } from 'react';
import {
  HS_LIMITS, hsAbout, hsCodeText, hsJudged, hsListing, hsNamed, hsOwners, hsParamName, hsPieces, hsPrinted, hsRunOf, hsSourceOf, hsUnit, hsVerdict, hsWay, hsWhy,
  type HsAnalysis, type HsEvent, type HsFrame, type HsRun, type HsShown, type HsWayId,
} from '../compiler/lazyeval';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-lazyeval.css';

function phaseOf(frame: HsFrame) {
  switch (frame.kind) {
    case 'function': return T('翻译成指令');
    case 'event': return T('按需执行');
    case 'round': return T('严格性分析');
    case 'complete': return T('四种做法的对照');
  }
}

/** The code of a function; what is suspended in it follows as pieces of their own. */
function Pieces({ analysis, way, owner }: { analysis: HsAnalysis; way: HsWayId; owner: string }) {
  const unit = hsUnit(analysis, way);
  const pieces = hsPieces(unit, owner);
  if (!pieces.length) return <p>{T('这种做法用不到它。')}</p>;
  return pieces.map((code) => (
    <div key={code.id} className="hs-piece">
      <h5><code>{hsNamed(code.id)}{code.params.length > 0 && `(${code.params.join(', ')})`}{code.keep.length > 0 && ` [${code.keep.join(', ')}]`}</code>{(code.kind === 'suspend' || code.kind === 'closure') && <small>{hsCodeText(code)}</small>}</h5>
      <ol className="hs-code">{hsListing(unit, code).map(({ text, note }, index) => <li key={index} className={/^L\d+:$/.test(text) ? 'label' : undefined}><code>{text}</code>{note && <small>{note}</small>}</li>)}</ol>
    </div>
  ));
}

function FunctionCard({ analysis, name }: { analysis: HsAnalysis; name: string }) {
  return (
    <section className="loopopt-card" aria-label={T('{#0} 的指令', name)}>
      <h3>{T('{#0} 的指令', name)}</h3>
      <pre className="hs-source"><code>{hsSourceOf(analysis, name)}</code></pre>
      <Pieces analysis={analysis} way="need" owner={name} />
      <p className="figure-caption">{T('suspend 把一段代码挂起，方括号里是它带走的变量；force 要一个值：已经算过就直接拿，没有算过才去算。圆括号里是参数。')}</p>
    </section>
  );
}

const stateOf = (shown: HsShown) => ({ new: T('还没算'), busy: T('正在算'), done: T('算好了') })[shown.state];
function EventCards({ analysis, event }: { analysis: HsAnalysis; event: HsEvent }) {
  const { source } = analysis;
  const run = hsRunOf(analysis, 'need')!;
  const printed = run.log.slice(0, run.events.slice(0, run.events.indexOf(event) + 1).filter((item) => item.kind === 'print' || item.kind === 'trace').length);
  return (
    <>
      <section className="loopopt-card" aria-label={T('执行到哪里')}>
        <h3>{T('执行到哪里')}</h3>
        <pre className="hs-source"><code>{source.slice(0, event.at.start)}<mark>{source.slice(event.at.start, event.at.end)}</mark>{source.slice(event.at.end)}</code></pre>
        {printed.length > 0 && <><h4>{T('已经打印的')}</h4><ol className="hs-prints">{printed.map(({ kind, text }, index) => <li key={index} className={kind}><code>{text}</code>{kind === 'trace' && <small>trace</small>}</li>)}</ol></>}
      </section>
      <section className="loopopt-card" aria-label={T('挂起过的表达式')}>
        <h3>{T('挂起过的表达式')}</h3>
        {event.suspended.length > 0 ? (
          <ol className="hs-board">{event.suspended.map((shown) => (
            <li key={shown.number} className={[shown.state, shown.number === event.about ? 'now' : ''].join(' ').trim()} aria-current={shown.number === event.about ? 'step' : undefined}>
              <b>#{shown.number}</b><span className="hs-text"><code>{hsAbout(shown)}</code>{shown.state === 'new' && shown.kept.length > 0 && <small>{shown.kept.map((item) => `${item.name} = ${item.value}`).join(T('，'))}</small>}</span>
              <span className="hs-state">{stateOf(shown)}{shown.state === 'done' && <code>{shown.value}</code>}</span>
            </li>
          ))}</ol>
        ) : <p>{T('还没有挂起过什么。')}</p>}
        {event.waiting.length > 0 && <><h4>{T('停在半路上，等着结果的')}</h4><ol className="hs-waiting">{event.waiting.map((text, index) => <li key={index}><code>{text}</code></li>)}</ol></>}
      </section>
      {event.names.length > 0 && (
        <section className="loopopt-card" aria-label={T('名字现在的值')}>
          <h3>{T('名字现在的值')}</h3>
          <dl className="hs-names">{event.names.map(({ name, value }) => <div key={name}><dt><code>{name}</code></dt><dd><code>{value}</code></dd></div>)}</dl>
          <p className="figure-caption">{T('下划线是还没有算出来的部分。')}</p>
        </section>
      )}
    </>
  );
}

function RoundCards({ analysis, round }: { analysis: HsAnalysis; round: number }) {
  const { rounds } = analysis.strictness;
  const judged = hsJudged(analysis);
  const before = rounds[round - 1];
  const last = round === rounds.length - 1;
  return (
    <>
      <section className="loopopt-card" aria-label={T('每个参数的结论')}>
        <h3>{T('每个参数的结论')}</h3>
        <table className="loopopt-table hs-judged">
          <thead><tr><th>{T('函数')}</th><th>{T('参数')}</th></tr></thead>
          <tbody>{judged.map((item) => (
            <tr key={item.name}><td><code>{hsNamed(item.name)}</code>{item.library && <small>{T('库函数')}</small>}</td>
              <td><ul>{rounds[round].get(item.name)!.strict.map((is, index) => <li key={index} className={[is ? 'strict' : 'lazy', before && before.get(item.name)!.strict[index] !== is ? 'changed' : ''].join(' ').trim()}><b>{hsParamName(item, index)}</b>{is ? T('一定会用到') : T('不一定会用到')}</li>)}</ul></td></tr>
          ))}</tbody>
        </table>
      </section>
      {last && judged.some((item) => !item.library) && (
        <section className="loopopt-card" aria-label={T('为什么')}>
          <h3>{T('为什么')}</h3>
          {judged.filter((item) => !item.library).map((item) => (
            <div key={item.name} className="hs-why">
              <h4><code>{item.name}</code></h4>
              <ol>{hsWhy(analysis, item).map(({ depth, text, needs }, index) => <li key={index} style={{ paddingLeft: `${Math.min(depth, 4) * 16}px` }}><code>{text}</code><small>{needs === 'all' ? T('不会有结果，怎样都行') : needs.length ? T('要用：{#0}', needs.join(T('、'))) : T('哪个参数都不用')}</small></li>)}</ol>
            </div>
          ))}
          <p className="figure-caption">{T('缩进的是里面的部分。几个分支只会走一个，所以只有每个分支都要用的才算“一定会用到”；会报错的分支不会有结果，不用管它。')}</p>
        </section>
      )}
    </>
  );
}

const finished = (run: HsRun) => !(run.end && (run.end.kind === 'steps' || run.end.kind === 'text'));
function CompareTable({ analysis }: { analysis: HsAnalysis }) {
  const rows: [string, (run: HsRun) => ReactNode][] = [
    [T('一共执行几步'), (run) => run.steps],
    [T('挂起几个表达式'), (run) => run.suspended],
    [T('其中从来没有算的'), (run) => run.suspended - run.touched],
    [T('去算了几次'), (run) => run.evaluations],
    [T('直接拿到结果几次'), (run) => run.again],
    [T('栈最深几层'), (run) => run.depth],
    [T('在堆上占了几个字'), (run) => run.words],
    [T('老的对象指向新的，几次'), (run) => run.younger],
    [T('数据有没有连成环'), (run) => (run.ring ? T('有环') : T('没有环'))],
  ];
  const verdict = (way: HsWayId) => ({ same: T('相同'), order: T('相同，trace 的先后不同'), different: T('不一样'), endless: T('超过 {#0} 步', HS_LIMITS.steps), impossible: T('做不到') })[hsVerdict(analysis, way)];
  const { units, runs } = analysis;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('四种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare hs-compare">
        <thead><tr><th>{T('做法')}</th>{units.map((unit) => <th key={unit.way}>{hsWay(unit.way).label()}</th>)}</tr></thead>
        <tbody>
          <tr><td>{T('打印的结果')}</td>{units.map((unit) => <td key={unit.way}>{unit.way === 'need' ? T('以它为准') : verdict(unit.way)}</td>)}</tr>
          {rows.map(([name, value]) => <tr key={name}><td>{name}</td>{runs.map((run, index) => <td key={units[index].way}>{run && finished(run) ? value(run) : '—'}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

/** One function and the output, in all four ways next to each other. */
function Details({ analysis }: { analysis: HsAnalysis }) {
  const owners = hsOwners(analysis);
  const [owner, setOwner] = useState(owners[0]);
  const { units, runs } = analysis;
  return (
    <>
      <section className="loopopt-card" aria-label={T('同一个函数')}>
        <h3>{T('同一个函数')}</h3>
        <label className="lcm-pick"><span>{T('查看哪个函数')}</span>
          <select value={owner} onChange={(event) => setOwner(event.target.value)}>{owners.map((name) => <option key={name} value={name}>{hsNamed(name)}</option>)}</select>
        </label>
        <pre className="hs-source"><code>{hsSourceOf(analysis, owner)}</code></pre>
        <div className="hs-ways">{units.map((unit) => <div key={unit.way}><h4>{hsWay(unit.way).short()}</h4>{unit.impossible ? <p>{T('做不到：{#0}', unit.impossible)}</p> : <Pieces analysis={analysis} way={unit.way} owner={owner} />}</div>)}</div>
      </section>
      <section className="loopopt-card" aria-label={T('打印出来的')}>
        <h3>{T('打印出来的')}</h3>
        <div className="hs-ways">{units.map((unit, index) => {
          const run = runs[index];
          return (
            <div key={unit.way}><h4>{hsWay(unit.way).short()}</h4>
              {!run ? <p>{T('做不到')}</p> : <>
                {run.log.length > 0 && <ol className="hs-prints">{run.log.slice(0, 40).map(({ kind, text }, at) => <li key={at} className={kind}><code>{text}</code>{kind === 'trace' && <small>trace</small>}</li>)}</ol>}
                {!hsPrinted(run).length && !run.end && <p>{T('什么也没有打印。')}</p>}
                {run.end && <p className="hs-end">{run.end.message}</p>}
              </>}
            </div>
          );
        })}</div>
      </section>
    </>
  );
}

export function LazyEvalView({ analysis, step }: { analysis: HsAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const run = hsRunOf(analysis, 'need')!;
  return (
    <div className="loopopt-view lcm-view va-view hs-view">
      <div className="loopopt-status hs-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{frame.kind === 'event' ? T('第 {#0} 件事，一共 {#1} 件', frame.event + 1, run.events.length + run.hidden)
          : frame.kind === 'round' ? T('第 {#0} 轮，一共 {#1} 轮', frame.round + 1, analysis.strictness.rounds.length)
            : T('{#0} 个函数和常量 · 挂起 {#1} 次', analysis.checked.program.bindings.length, run.suspended)}</span>
      </div>
      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>
      {frame.kind === 'function' && <FunctionCard analysis={analysis} name={frame.name} />}
      {frame.kind === 'event' && <EventCards analysis={analysis} event={run.events[frame.event]} />}
      {frame.kind === 'round' && <RoundCards analysis={analysis} round={frame.round} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('四种做法的对照')}>
            <h3>{T('四种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('一个字放得下一个数或一个地址。挂起一个表达式占 2 个字，加上带走的变量；换名调用不用留地方放结果，少 1 个字。')}</p>
          </section>
          <Details key={analysis.source} analysis={analysis} />
        </>
      )}
    </div>
  );
}
