import { Fragment } from 'react';
import { tellReplay, type CtAnalysis, type CtFactKind, type CtFrame, type CtGoal, type CtRun, type CtStep, type CtWay } from '../compiler/contracts';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-ownership.css';
import '../styles-contracts.css';

type Verdict = CtWay['verdict'];
const SIGNS: Record<Verdict, string> = { proved: '✓', refuted: '✗', unknown: '?', missing: '✗' };
function verdictName(verdict: Verdict) {
  switch (verdict) {
    case 'proved': return T('证明了');
    case 'refuted': return T('有反例');
    case 'unknown': return T('不知道');
    default: return T('还缺东西');
  }
}
function factName(why: CtFactKind) {
  switch (why) {
    case 'requires': return T('requires 说的');
    case 'ensures': return T('调用的 ensures 说的');
    case 'condition': return T('走这条路的条件');
    case 'invariant': return T('不变式说的');
    case 'proved': return T('前面已经要求证明的');
    default: return T('类型的范围');
  }
}
function stepName(kind: CtStep['kind']) {
  switch (kind) {
    case 'set': return T('赋值：换掉名字');
    case 'forget': return T('循环：不知道走了几轮');
    case 'measure': return T('记下一轮开始时的度量');
    default: return factName(kind);
  }
}
const Mark = ({ verdict }: { verdict: Verdict }) => <i className={`ct-mark ${verdict}`} aria-hidden="true">{SIGNS[verdict]}</i>;

function Source({ analysis, frame }: { analysis: CtAnalysis; frame: CtFrame }) {
  const title = T('程序和要证明的地方');
  const way = analysis.goals[frame.goal]?.ways[frame.way];
  const on = new Set(way?.lines);
  return (
    <Card title={title}>
      <ol className="ow-code ct-code" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
        {analysis.program.lines.map((line, index) => {
          const here = analysis.goals.filter((goal) => goal.line === index + 1);
          return (
            <li key={index} className={frame.line === index + 1 ? 'now' : on.has(index + 1) ? 'way' : undefined}>
              <span>{index + 1}</span><code>{line || ' '}</code>
              {here.length > 0 && <p>{here.map(({ name, verdict }) => <em key={name} className={verdict}><Mark verdict={verdict} />{name}<b className="sr-only"> {verdictName(verdict)}</b></em>)}</p>}
            </li>
          );
        })}
      </ol>
      <p className="ow-note">{T('深蓝边的行是这一步的目标，浅蓝底的行是通到这里的路。每个标签是一个要证明的目标，名字照 Rattle 的写法。')}</p>
    </Card>
  );
}

function Walk({ goal, way }: { goal: CtGoal; way: CtWay }) {
  const title = T('从目标往回走');
  if (way.verdict === 'missing') return null;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table ct-walk">
          <thead><tr><th>{T('行')}</th><th>{T('往上走到')}</th><th>{T('要证明的变成')}</th></tr></thead>
          <tbody>
            <tr><th scope="row">{goal.line}</th><td>{T('目标')}</td><td><code>{way.start}</code></td></tr>
            {way.steps.map(({ line, kind, text, goal: after, changed }, index) => (
              <tr key={index}>
                <th scope="row">{line}</th>
                <td><span>{stepName(kind)}</span><code>{text}</code></td>
                <td>{changed ? <code>{after}</code> : <span className="ct-same">{T('不变，多知道一条')}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      {way.skipped > 0 && <p className="ow-note">{T('另有 {#0} 步和这个目标没有关系，没有列出来。', way.skipped)}</p>}
    </Card>
  );
}

function Question({ analysis, goal, way }: { analysis: CtAnalysis; goal: CtGoal; way: CtWay }) {
  if (way.verdict === 'missing') return null;
  const { facts, model, failing, verdict } = way;
  return (
    <Card title={T('交给证明器的问题')}>
      <div className="ct-question">
        <section>
          <h4>{verdict === 'proved' ? T('用到的已知') : T('已知')}</h4>
          {facts.length ? <ul>{facts.map(({ why, text }, index) => <li key={index}><code>{text}</code><span>{factName(why)}</span></li>)}</ul>
            : <p>{verdict === 'proved' ? T('只靠类型的范围就够了。') : T('没有别的已知，只有类型的范围。')}</p>}
        </section>
        <section>
          <h4>{T('要证明')}</h4>
          <p className="ct-goal"><code>{way.goal}</code></p>
          <p className={`ct-answer ${verdict}`}><Mark verdict={verdict} />{verdictName(verdict)}</p>
        </section>
        {verdict === 'refuted' && (
          <section className="ct-model">
            <h4>{T('反例')}</h4>
            {model.length > 0 && <dl>{model.map(({ name, value }) => <div key={name}><dt><code>{name}</code></dt><dd>{value}</dd></div>)}</dl>}
            <p>{T('这时不成立的是：')}{failing.map((text) => <code key={text}>{text}</code>)}</p>
            <p>{tellReplay(goal, analysis.program)}</p>
          </section>
        )}
      </div>
    </Card>
  );
}

function Goals({ analysis, at }: { analysis: CtAnalysis; at: number }) {
  const names = [...new Set(analysis.goals.map((goal) => goal.function))];
  const done = analysis.goals.filter(({ verdict }) => verdict === 'proved').length;
  return (
    <Card title={T('所有目标：{#0} 个里证明了 {#1} 个', analysis.goals.length, done)}>
      <div className="ct-goals">
        {names.map((name) => (
          <section key={name}>
            <h4><code>{name}</code></h4>
            <ul>{analysis.goals.map((goal, index) => goal.function === name && <li key={index} className={`${goal.verdict}${index === at ? ' here' : ''}`}><Mark verdict={goal.verdict} /><code>{goal.name}</code><span>{verdictName(goal.verdict)}</span></li>)}</ul>
          </section>
        ))}
      </div>
      {analysis.empty.map((one) => <p key={one.function} className="ct-warn">{T('{#0} 的 requires（第 {#1} 行）没有任何输入能满足，所以关于它的什么都证得出来，也没有人能调用它。', one.function, one.line)}</p>)}
      <p className="ow-note">{analysis.proven ? T('全部证明了。Rattle 这时才肯构建，运行时一次检查也不用做。') : T('还有目标没有证明，用 Rattle 构建会失败。')}</p>
    </Card>
  );
}

function modeName(mode: CtRun['mode']) {
  switch (mode) {
    case 'debug': return T('Rust，调试版');
    case 'release': return T('Rust，发布版');
    default: return T('全部证明以后，像 Rattle');
  }
}
function Runs({ analysis }: { analysis: CtAnalysis }) {
  const title = T('去掉契约，真的运行');
  const { runs } = analysis;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table ct-runs">
          <thead><tr><th>{T('方式')}</th><th>{T('溢出检查')}</th><th>{T('除数检查')}</th><th>{T('下标检查')}</th><th>{T('打印出来的')}</th></tr></thead>
          <tbody>
            {runs.map(({ mode, checks, printed, end }) => (
              <tr key={mode}>
                <th scope="row">{modeName(mode)}</th><td>{checks.overflow}</td><td>{checks.zero}</td><td>{checks.bounds}</td>
                <td>{printed.map((line, index) => <Fragment key={index}><code>{line}</code><br /></Fragment>)}{end && <span className="ct-end">{T('第 {#0} 行：', end.line)}<code>{end.message}</code></span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="ow-note">{T('数的是运行时真正做了几次检查，还没有算编译器自己优化掉的。发布版不检查溢出，多出来的高位直接丢掉。')}</p>
    </Card>
  );
}

export function ContractsView({ analysis, step }: { analysis: CtAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)]!;
  const goal = analysis.goals[frame.goal];
  const way = goal?.ways[frame.way];
  return (
    <div className="loopopt-view lcm-view pg-view ow-view ct-view">
      <div className={`loopopt-status pg-status${way && way.verdict !== 'proved' ? ' failed' : ''}`} role="status"><strong>{goal ? `${goal.function} · ${goal.name}` : T('没有目标')}</strong><span>{way ? verdictName(way.verdict) : ''}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      <Source analysis={analysis} frame={frame} />
      {goal && way && <Walk goal={goal} way={way} />}
      {goal && way && <Question analysis={analysis} goal={goal} way={way} />}
      {goal && <Goals analysis={analysis} at={frame.goal} />}
      <Runs analysis={analysis} />
    </div>
  );
}
