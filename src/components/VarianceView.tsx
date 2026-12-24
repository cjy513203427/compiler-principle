import { useState } from 'react';
import {
  judgementText, outputText, partName, roleText, RULE_SETS, ruleSetName, turnText, VA_VERSIONS, varianceName, vaVersionName, verdictName, verdictOf,
  type Place, type VaAnalysis, type VaEvent, type VaFrame, type VaRun, type VaVersionId,
} from '../compiler/variance';
import { allFields, typeText, varianceKey, type Judgement } from '../compiler/variancelang';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';

function phaseOf(frame: VaFrame) {
  switch (frame.kind) {
    case 'classes': return T('类和子类型');
    case 'position': return T('类型参数能怎样换');
    case 'flow': return T('检查一处');
    case 'run': return vaVersionName(frame.version!);
    case 'complete': return T('五种规则的对照');
  }
}

/* ------------------------------------------------------------------ source */

interface Mark { line: number; text: string; bad?: boolean }
/** The program with its line numbers; every message on this page names lines. */
function SourceCard({ analysis, marks }: { analysis: VaAnalysis; marks: Mark[] }) {
  const title = T('程序，标出这一步说到的行');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows va-code" role="list" aria-label={title} tabIndex={0}>
        {analysis.program.source.trimEnd().split('\n').map((text, index) => {
          const own = marks.filter((mark) => mark.line === index + 1);
          return (
            <div role="listitem" key={index} className={`code-row${own.length ? ' va-marked' : ''}${own.some((mark) => mark.bad) ? ' va-bad' : ''}`}>
              <span>{index + 1}</span><code>{text || ' '}</code>{own.map((mark) => <b key={mark.text}>{mark.text}</b>)}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- classes */

function ClassesCard({ analysis }: { analysis: VaAnalysis }) {
  const { classes } = analysis.program;
  return (
    <section className="loopopt-card" aria-label={T('每个类的对象里有什么')}>
      <h3>{T('每个类的对象里有什么')}</h3>
      {classes.size ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('类与字段，可横向滚动')}>
          <table className="loopopt-table va-classes">
            <thead><tr><th>{T('类')}</th><th>{T('父类')}</th><th>{T('一格一个字段，从第 0 格数起')}</th></tr></thead>
            <tbody>
              {[...classes.values()].map((def) => (
                <tr key={def.name}>
                  <td><code>{def.typeParams.length ? `${def.name}<${def.typeParams.join(', ')}>` : def.name}</code></td>
                  <td>{def.parent ? <code>{typeText(def.parent)}</code> : '—'}</td>
                  <td>{allFields(def.name, classes).map((field) => <code key={field.name} className={`va-cell${field.owner === def.name ? '' : ' va-inherited'}`}>{`${field.slot} ${field.mutable ? 'var ' : ''}${field.name}: ${typeText(field.type)}`}</code>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>{T('这段程序没有写类。')}</p>}
      <p className="figure-caption">{T('虚线框是从父类继承来的字段，格子的编号和父类里一样。')}</p>
    </section>
  );
}

/* --------------------------------------------------------------- positions */

function PositionCard({ analysis, index }: { analysis: VaAnalysis; index: number }) {
  const item = analysis.table.params[index];
  const title = T('{#0} 的 {#1} 出现在哪里', item.owner, item.param);
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('出现的位置，可横向滚动')}>
        <table className="loopopt-table va-positions">
          <thead><tr><th>{T('字段名')}</th><th>{T('类型')}</th><th>{T('从外往里一路经过')}</th><th>{T('合起来')}</th></tr></thead>
          <tbody>
            {item.occurrences.map((found, row) => (
              <tr key={row}>
                <td>{found.field ? <code>{found.field}</code> : <code>extends</code>}</td>
                <td><code>{typeText(found.type)}</code></td>
                <td><ol className="va-turns">{found.turns.map((turn, at) => <li key={at}>{T('{#0}：{#1}', turnText(turn), varianceName(turn.sign))}</li>)}</ol></td>
                <td><b className={`va-sign va-${found.sign}`}>{varianceName(found.sign)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="va-answer">{Tx('{#0} 对 {#1}：{#2}', <code>{item.owner}</code>, <code>{item.param}</code>, <b className={`va-sign va-${item.variance}`}>{varianceName(item.variance)}</b>)}</p>
      <p className="figure-caption">{T('一路上遇到一次逆变就反过来，遇到两次又正回来；遇到不变，后面怎样都是不变。几处合在一起，方向相同就照旧，方向相反就是不变。')}</p>
    </section>
  );
}
function RoundsCard({ analysis }: { analysis: VaAnalysis }) {
  const { params, rounds } = analysis.table;
  return (
    <section className="loopopt-card" aria-label={T('反复算到不再变化')}>
      <h3>{T('反复算到不再变化')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每一轮的结果，可横向滚动')}>
        <table className="loopopt-table va-rounds">
          <thead><tr><th>{T('类型参数')}</th>{rounds.map((_, round) => <th key={round}>{round ? T('第 {#0} 轮', round) : T('开始')}</th>)}</tr></thead>
          <tbody>
            {params.map(({ owner, param }) => (
              <tr key={varianceKey(owner, param)}><td><code>{`${owner}<${param}>`}</code></td>{rounds.map((round, at) => <td key={at}>{varianceName(round.get(varianceKey(owner, param))!)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- flows */

function JudgementTree({ judgement, name }: { judgement: Judgement; name?: string }) {
  return (
    <li>
      {name && <span className="va-part">{name}</span>}
      <code>{`${typeText(judgement.left)} ${judgement.relation} ${typeText(judgement.right)}`}</code>
      <b className={judgement.ok ? 'loopopt-yes' : 'va-no'}>{judgement.ok ? T('成立') : T('不成立')}</b>
      <span className="va-why">{judgementText(judgement)}</span>
      {judgement.parts.length > 0 && <ul>{judgement.parts.map((part, index) => <JudgementTree key={index} judgement={part} name={partName(part)} />)}</ul>}
    </li>
  );
}
function FlowCards({ analysis, place }: { analysis: VaAnalysis; place: Place }) {
  const { flow, verdicts } = place;
  const title = T('能不能顶替，一层一层问下去');
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        <ul className="va-tree"><JudgementTree judgement={flow.judgement} /></ul>
        <p className="figure-caption">{T('A <: B 读作“A 是 B 的子类型”，也就是要 B 的地方可以用 A。')}</p>
      </section>
      <section className="loopopt-card" aria-label={T('三套规则怎样看这一处')}>
        <h3>{T('三套规则怎样看这一处')}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('三套规则的结论，可横向滚动')}>
          <table className="loopopt-table va-rules">
            <thead><tr><th>{T('规则')}</th><th>{T('值的类型')}</th><th>{T('要求的类型')}</th><th>{T('结论')}</th></tr></thead>
            <tbody>
              {RULE_SETS.map((rules) => {
                const verdict = verdicts[rules];
                return (
                  <tr key={rules}><th scope="row">{ruleSetName(rules)}</th>
                    <td>{verdict ? <code>{typeText(verdict.from)}</code> : '—'}</td><td>{verdict ? <code>{typeText(verdict.to)}</code> : '—'}</td>
                    <td>{verdict ? <b className={verdict.ok ? 'loopopt-yes' : 'va-no'}>{verdict.ok ? T('放过') : T('不让过')}</b> : T('前面已经出错')}</td></tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="figure-caption">{T('只有按型变检查认识 out 和 in，另外两套规则当作没有写。')}</p>
      </section>
      <SourceCard analysis={analysis} marks={[{ line: flow.line, text: roleText(flow.role), bad: !flow.judgement.ok }]} />
    </>
  );
}

/* -------------------------------------------------------------------- runs */

function actionText(event: VaEvent) {
  switch (event.action) {
    case 'store': return T('改列表的一格');
    case 'push': return T('往列表末尾添');
    case 'put': return T('改字段');
    case 'index': return T('从列表读出');
    case 'field': return T('从字段读出');
    case 'call': return T('递进函数');
  }
}
function verdictText(event: VaEvent) {
  switch (event.verdict) {
    case 'fine': return T('没有问题');
    case 'mixed': return T('放错了，没有发现');
    case 'stopped': return T('核对不过，停下');
    case 'misread': return T('当成别的类型用了');
  }
}
function EventsCard({ run }: { run: VaRun }) {
  return (
    <section className="loopopt-card" aria-label={T('真正的类型和写着的类型不同时')}>
      <h3>{T('真正的类型和写着的类型不同时')}</h3>
      {run.events.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('运行时的事件，可横向滚动')}>
          <table className="loopopt-table va-events">
            <thead><tr><th>{T('行')}</th><th>{T('动作')}</th><th>{T('写着的类型')}</th><th>{T('真正的类型')}</th><th>{T('值')}</th><th>{T('结果')}</th></tr></thead>
            <tbody>
              {run.events.map((event, index) => (
                <tr key={index}><td>{event.line}</td><td>{actionText(event)}</td><td><code>{event.seen}</code></td><td><code>{event.real}</code></td><td><code>{event.value}</code></td>
                  <td className={event.verdict === 'fine' ? undefined : 'va-wrong'}>{verdictText(event)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>{T('没有遇到这样的情况。')}</p>}
      {run.hidden > 0 && <p className="figure-caption">{T('后面还有 {#0} 次，这里不再列出。', run.hidden)}</p>}
    </section>
  );
}
function RunCards({ analysis, run }: { analysis: VaAnalysis; run: VaRun }) {
  const { reference } = analysis;
  const verdict = verdictOf(run, reference);
  const title = T('“{#0}”的结果', vaVersionName(run.id));
  const marks: Mark[] = [];
  if (run.blocked) marks.push({ line: run.blocked.line, text: T('编译不过'), bad: true });
  else {
    if (run.misreadLine) marks.push({ line: run.misreadLine, text: T('读错了'), bad: true });
    if (run.line && run.line !== run.misreadLine) marks.push({ line: run.line, text: T('停在这里'), bad: verdict !== 'same' });
  }
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        {run.blocked ? <p className="va-wrong">{T('没有编译出来，第 {#0} 行：{#1}', run.blocked.line, run.blocked.message)}</p> : (
          <>
            <p>{Tx('输出：{#0}', <code>{outputText(run)}</code>)}</p>
            {run.error && <p className={verdict === 'same' ? undefined : 'va-wrong'}>{T('报错：{#0}', run.error)}</p>}
            <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和不看类型的解释器一样')
              : verdict === 'limited' ? T('碰到了本页的上限，不能和解释器比较')
                : verdict === 'caught' ? T('核对时发现类型不对，没有继续算下去')
                  : reference.error ? T('不看类型的解释器在这里会报错：{#0}', reference.error) : T('和不看类型的解释器不一样，应该是 {#0}', outputText(reference))}</p>
          </>
        )}
      </section>
      {!run.blocked && <EventsCard run={run} />}
      {marks.length > 0 && <SourceCard analysis={analysis} marks={marks} />}
    </>
  );
}

function CompareTable({ analysis }: { analysis: VaAnalysis }) {
  const rows: [string, (run: VaRun) => string | number][] = [
    [T('结果'), (run) => verdictName(run, analysis.reference)],
    [T('输出'), (run) => outputText(run)],
    [T('运行时核对'), (run) => run.checks],
    [T('放错地方的值'), (run) => run.mixed],
    [T('当成别的类型用'), (run) => run.misread],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种规则的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{vaVersionName(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value], row) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={verdictOf(run, analysis.reference) === 'wrong' ? 'lcm-wrong' : undefined}>{run.blocked && row ? '—' : value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function VarianceView({ analysis, step }: { analysis: VaAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<VaVersionId>('store');
  const run = (id: VaVersionId) => analysis.runs.find((item) => item.id === id)!;
  return (
    <div className="loopopt-view lcm-view va-view">
      <div className="loopopt-status va-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('类 {#0} 个 · 类型参数 {#1} 个 · 五种规则里有 {#2} 种放它通过编译', analysis.program.classes.size, analysis.table.params.length, analysis.runs.filter((item) => !item.blocked).length)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'classes' && <ClassesCard analysis={analysis} />}
      {frame.kind === 'position' && <><PositionCard analysis={analysis} index={frame.index!} /><RoundsCard analysis={analysis} /></>}
      {frame.kind === 'flow' && <FlowCards analysis={analysis} place={analysis.places[frame.index!]} />}
      {frame.kind === 'run' && <RunCards analysis={analysis} run={run(frame.version!)} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种规则的对照')}>
            <h3>{T('五种规则的对照')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种规则')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as VaVersionId)}>
              {VA_VERSIONS.map((id) => <option key={id} value={id}>{vaVersionName(id)}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={run(picked)} />
        </>
      )}
    </div>
  );
}
