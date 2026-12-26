import { useState } from 'react';
import { MATCH_ORDERS, pathOf, type MatchArm, type MatchFrame, type MatchingReport, type MatchOrder, type MatchReport, type MatchRun, type MatchTree } from '../compiler/matching';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-ownership.css';
import '../styles-matching.css';

function eventName(event: MatchFrame['event']) {
  switch (event) {
    case 'start': return T('开始检查');
    case 'split': return T('分开看');
    case 'covered': return T('有分支接住');
    case 'gap': return T('漏了');
    case 'done': return T('检查完了');
    default: return T('停在这里');
  }
}
const orderName = (order: MatchOrder) => (order === 'first' ? T('决策树，先看第一行最左边') : T('决策树，先看最多行都要问的'));
const armName = (arm: number) => T('分支 {#0}', arm + 1);
/** What becomes of an arm: always useful, partly, or never. */
const state = ({ useful, dead }: MatchArm) => (!useful ? T('永远轮不到') : dead.length ? T('一部分轮不到') : undefined);

function Source({ analysis, frame }: { analysis: MatchingReport; frame: MatchFrame }) {
  const title = T('程序和分支');
  const lines = analysis.program.lines.at(-1) === '' ? analysis.program.lines.slice(0, -1) : analysis.program.lines;
  const { arms } = analysis.matches[frame.at]!;
  const left = new Set(frame.rows.map(({ arm }) => arm));
  const running = frame.event !== 'done' && frame.event !== 'limit';
  return (
    <Card title={title}>
      <ol className="ow-code mt-code" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
        {lines.map((line, index) => {
          const at = arms.findIndex((arm) => arm.line === index + 1);
          const arm = arms[at];
          const kind = !arm ? (frame.line === index + 1 ? 'now' : undefined) : running ? (frame.chosen === at ? 'now took' : left.has(at) ? 'now' : 'out') : arm.useful ? undefined : 'idle';
          const note = arm && state(arm);
          return (
            <li key={index} className={kind}>
              <span>{index + 1}</span><b>{arm ? at + 1 : ''}</b><code>{line || ' '}</code>
              {note && <em>{note}</em>}
            </li>
          );
        })}
      </ol>
      <p className="ow-note">{T('加粗的数字是分支的编号。蓝底的分支在这一步还可能接住值，灰字的已经排除。')}</p>
    </Card>
  );
}

function Matrix({ frame }: { frame: MatchFrame }) {
  if (frame.event === 'done' || frame.event === 'limit') return null;
  const { columns, rows, cases } = frame;
  const title = T('剩下的行和列');
  const split = frame.event === 'split';
  return (
    <Card title={title}>
      <p className="mt-known">{T('现在只看这样的值：')}<code>{frame.known}</code></p>
      {columns.length > 0 && rows.length > 0 && (
        <Scroll label={title}>
          <table className="loopopt-table ow-table mt-matrix">
            <thead><tr><th>{T('分支号')}</th>{columns.map((name, index) => <th key={index} className={split && !index ? 'here' : undefined}><code>{name}</code></th>)}</tr></thead>
            <tbody>
              {rows.map(({ arm, cells }, index) => (
                <tr key={index}><th scope="row">{arm + 1}</th>{cells.map(({ text, wild }, at) => <td key={at} className={`${wild ? 'wild' : ''}${split && !at ? ' here' : ''}`}><code>{text}</code></td>)}</tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
      {!columns.length && rows.length > 0 && <p>{T('没有别的要看了。能接的分支从上到下：{#0}。', [...new Set(rows.map(({ arm }) => arm + 1))].join(', '))}</p>}
      {cases.length > 0 && (
        <ul className="mt-cases">
          {cases.map(({ name, rest, missing, skipped }) => {
            const arms = [...new Set(rest)].map((arm) => arm + 1).join(', ');
            return <li key={name} className={missing ? 'missing' : skipped ? 'skipped' : undefined}><code>{name}</code><span>{arms ? T('剩下分支 {#0}', arms) : T('一个分支也不剩')}</span>{skipped && <em>{T('先跳过')}</em>}</li>;
          })}
        </ul>
      )}
    </Card>
  );
}

function Verdicts({ analysis, at }: { analysis: MatchingReport; at: number }) {
  return (
    <Card title={T('每个 match 的结论')}>
      <div className="ow-verdicts">
        {analysis.matches.map(({ function: name, line, missing, arms }, index) => {
          const idle = arms.flatMap((arm, number) => (arm.useful ? arm.dead.map(({ text }) => ({ number, text })) : [{ number, text: arm.text }]));
          return (
            <section key={index} className={`${missing.length ? 'bad' : 'good'}${index === at ? ' mt-here' : ''}`}>
              <h4>{missing.length ? T('{#0}，第 {#1} 行：漏了', name, line) : T('{#0}，第 {#1} 行：没有漏', name, line)}</h4>
              {missing.length > 0 && (
                <>
                  <p>{T('没有分支接的值，写法和 rustc 的报错一样：')}<code className="mt-code-tag">E0004</code></p>
                  <ul className="mt-missing">{missing.slice(0, 12).map((one) => <li key={one}><code>{one}</code></li>)}</ul>
                  {missing.length > 12 && <p>{T('还有 {#0} 种没有列出来。', missing.length - 12)}</p>}
                </>
              )}
              {idle.length > 0 && (
                <>
                  <p>{T('轮不到的写法，rustc 只给警告：')}</p>
                  <ul className="mt-missing idle">{idle.map(({ number, text }, key) => <li key={key}><b>{number + 1}</b><code>{text}</code></li>)}</ul>
                </>
              )}
              {!missing.length && !idle.length && <p>{T('每种值都有分支接，每个分支都用得上。')}</p>}
            </section>
          );
        })}
      </div>
    </Card>
  );
}

function Node({ node, path }: { node: MatchTree; path: Set<MatchTree> }) {
  const on = path.has(node) ? 'on' : undefined;
  if (node.kind === 'gap') return <span className="mt-end gap">{T('没有分支')}</span>;
  if (node.kind === 'arm') {
    if (!node.no) return <span className={`mt-end ${on ?? ''}`}>{armName(node.arm)}</span>;
    return (
      <>
        <span className={`mt-look ${on ?? ''}`}>{T('问分支 {#0} 的守卫', node.arm + 1)}</span>
        <ul>
          <li className={on && !path.has(node.no) ? 'on' : undefined}><i>{T('答应')}</i><span className={`mt-end ${on && !path.has(node.no) ? 'on' : ''}`}>{armName(node.arm)}</span></li>
          <li className={path.has(node.no) ? 'on' : undefined}><i>{T('不答应')}</i><Node node={node.no} path={path} /></li>
        </ul>
      </>
    );
  }
  return (
    <>
      <span className={`mt-look ${on ?? ''}`}>{T('看 {#0}', node.name)}</span>
      <ul>
        {node.cases.map(({ label, to }) => <li key={label} className={path.has(to) ? 'on' : undefined}><i><code>{label}</code></i><Node node={to} path={path} /></li>)}
        {node.other && <li className={path.has(node.other) ? 'on' : undefined}><i>{T('其余')}</i><Node node={node.other} path={path} /></li>}
      </ul>
    </>
  );
}

function Trees({ match, runs }: { match: MatchReport; runs: MatchRun[] }) {
  const [picked, pick] = useState(0);
  const run = runs[picked] ?? runs[0];
  const { first, best } = match.trees;
  const same = Boolean(first.tree && best.tree) && JSON.stringify(first.tree) === JSON.stringify(best.tree);
  const title = T('{#0} 里的 match 编译成决策树', match.function);
  const values = runs.slice(0, 40);
  return (
    <Card title={title}>
      {match.missing.length > 0 && <p>{T('有值漏了，rustc 不会生成代码。下面的树在漏掉的地方写“没有分支”。')}</p>}
      {run && (
        <label className="mt-pick">{T('看哪一个值走的路')}
          <select value={runs[picked] ? picked : 0} onChange={(event) => pick(Number(event.target.value))}>
            {values.map(({ value }, index) => <option key={index} value={index}>{`${index + 1}: ${value}`}</option>)}
          </select>
        </label>
      )}
      <div className="mt-trees">
        {MATCH_ORDERS.map((order) => {
          const { tree } = match.trees[order];
          if (same && order === 'best') return null;
          const name = same ? T('两种次序得到同一棵树') : orderName(order);
          return (
            <section key={order}>
              <h4>{name}</h4>
              {tree ? <div className="mt-tree" tabIndex={0} aria-label={T('{#0}，可横向滚动', name)}><Node node={tree} path={new Set(run ? pathOf(tree, run) : [])} /></div> : <p>{T('这棵树太大，没有画出来。')}</p>}
            </section>
          );
        })}
      </div>
    </Card>
  );
}

function Costs({ match, ran: started }: { match: MatchReport; ran: boolean }) {
  const title = T('{#0}：代码里判断几次，运行时判断几次', match.function);
  const ran = (way: number) => (match.times ? (match.looks[way] ?? '–') : '–');
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table">
          <thead><tr><th>{T('办法')}</th><th>{T('代码里的判断')}</th><th>{T('相同的子树只写一份')}</th><th>{T('最多连着判断')}</th><th>{T('这次运行一共')}</th></tr></thead>
          <tbody>
            <tr><th scope="row">{T('从上到下，一个分支一个分支试')}</th><td>{match.tests}</td><td>–</td><td>{match.tests}</td><td>{ran(0)}</td></tr>
            {MATCH_ORDERS.map((order, index) => {
              const { looks, shared, depth, tree } = match.trees[order];
              return <tr key={order}><th scope="row">{orderName(order)}</th><td>{tree ? looks : T('超过 {#0}', looks)}</td><td>{tree ? shared : '–'}</td><td>{tree ? depth : '–'}</td><td>{ran(index + 1)}</td></tr>;
            })}
          </tbody>
        </table>
      </Scroll>
      <p className="ow-note">{match.times ? T('这个 match 在这次运行里执行了 {#0} 次。', match.times) : started ? T('这个 match 在这次运行里没有执行。') : T('程序没有通过编译，所以没有运行。')}</p>
    </Card>
  );
}

function Runs({ analysis, at }: { analysis: MatchingReport; at: number }) {
  const { runs, output, ending } = analysis;
  if (!output) return null;
  const title = T('运行时，每个值走到哪个分支');
  const own = runs.filter(({ match }) => match === at);
  return (
    <Card title={title}>
      {own.length > 0 && (
        <Scroll label={title}>
          <table className="loopopt-table ow-table mt-runs">
            <thead><tr><th>{T('值')}</th><th>{T('走到')}</th><th>{T('逐个分支试')}</th><th>{T('树一')}</th><th>{T('树二')}</th></tr></thead>
            <tbody>{own.slice(0, 40).map(({ value, arm, looks }, index) => <tr key={index}><th scope="row"><code>{value}</code></th><td>{armName(arm)}</td>{looks.map((one, way) => <td key={way}>{one ?? '–'}</td>)}</tr>)}</tbody>
          </table>
        </Scroll>
      )}
      {own.length > 40 && <p className="ow-note">{T('只列出前 {#0} 次。', 40)}</p>}
      <h4 className="mt-printed">{T('打印出来的')}</h4>
      <pre className="ow-output" tabIndex={0} aria-label={T('打印出来的')}>{output.join('\n') || ' '}</pre>
      {ending !== 'done' && <p className="ow-note">{ending === 'overflow' ? T('整数超出了类型的范围，程序在这里崩溃。') : T('程序跑得太久，停在这里。')}</p>}
    </Card>
  );
}

export function MatchingView({ analysis, step }: { analysis: MatchingReport; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)]!;
  const match = analysis.matches[frame.at]!;
  const failed = frame.event === 'gap' || (frame.event === 'done' && match.missing.length > 0);
  return (
    <div className="loopopt-view lcm-view pg-view ow-view mt-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status"><strong>{T('第 {#0} 行', frame.line)}</strong><span>{eventName(frame.event)}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      <Source analysis={analysis} frame={frame} />
      <Matrix frame={frame} />
      <Verdicts analysis={analysis} at={frame.at} />
      <Trees key={frame.at} match={match} runs={analysis.runs.filter((run) => run.match === frame.at)} />
      <Costs match={match} ran={analysis.output !== undefined} />
      <Runs analysis={analysis} at={frame.at} />
    </div>
  );
}
