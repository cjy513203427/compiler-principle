import type { TrAnalysis, TrFrame, TrOption, TrPair, TrRow, TrState } from '../compiler/traits';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-ownership.css';
import '../styles-contracts.css';
import '../styles-traits.css';

const Mark = ({ kind, sign }: { kind: string; sign: string }) => <i className={`ct-mark ${kind}`} aria-hidden="true">{sign}</i>;
const STATES: Record<TrState, [string, string]> = { done: ['proved', '✓'], failed: ['refuted', '✗'], now: ['unknown', '?'], open: ['part', '…'], wait: ['wait', ''] };
function stateName(state: TrState) {
  switch (state) {
    case 'done': return T('完成');
    case 'failed': return T('不成立');
    case 'now': return T('定不下来');
    case 'open': return T('选好了，等下面的');
    default: return T('还没有看');
  }
}
const VERDICTS: Record<TrOption['verdict'], [string, string]> = { fits: ['proved', '✓'], clash: ['never', '–'], fails: ['refuted', '✗'], behind: ['never', '–'] };
const PAIRS: Record<TrPair['verdict'], [string, string]> = { apart: ['proved', '✓'], kept: ['proved', '✓'], both: ['refuted', '✗'] };
function answer(goal: NonNullable<TrFrame['goal']>) {
  switch (goal.verdict) {
    case 'one': return T('选定了一条');
    case 'none': return T('没有一条能用');
    case 'many': return T('不止一条，先等');
    case 'open': return T('类型还不知道，先等');
    case 'circle': return T('绕回来了');
    default: return T('没有尽头');
  }
}

function Program({ analysis, frame }: { analysis: TrAnalysis; frame: TrFrame }) {
  const title = T('程序');
  const wrong = new Set(analysis.errors.slice(0, frame.errors).map(({ line }) => line));
  return (
    <Card title={title}>
      <ol className="ow-code ct-code tr-code" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
        {analysis.program.lines.map((line, index) => (
          <li key={index} className={frame.line === index + 1 ? 'now' : frame.impl === index + 1 ? 'way' : undefined}>
            <span>{index + 1}</span><code>{line || ' '}</code>
            {wrong.has(index + 1) && <em className="refuted"><Mark kind="refuted" sign="✗" /><b className="sr-only">{T('这里有错误')}</b></em>}
          </li>
        ))}
      </ol>
      <p className="ow-note">{T('深蓝边的是这一步在看的行，浅蓝底的是选中的 impl。')}</p>
    </Card>
  );
}

/** Every impl read as “if …, then …”. */
function Rules({ analysis }: { analysis: TrAnalysis }) {
  const title = T('每条 impl 都是一条规则');
  const named = analysis.impls.some(({ items }) => items.length > 0);
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table tr-table tr-rules">
          <thead><tr><th>{T('行')}</th><th>{T('有了这个实现')}</th><th>{T('只要这些成立')}</th>{named && <th>{T('关联类型')}</th>}</tr></thead>
          <tbody>{analysis.impls.map(({ line, goal, needs, items }) => (
            <tr key={line}><th scope="row">{line}</th><td><code>{goal}</code></td><td>{needs.length ? needs.map((need, index) => <code key={index}>{need}</code>) : T('总是成立')}</td>{named && <td>{items.length ? items.map((item) => <code key={item}>{item}</code>) : '–'}</td>}</tr>
          ))}</tbody>
        </table>
      </Scroll>
      <p className="ow-note">{T('A、T 这样单个的字母代表任何类型。以后的每一步都在这张表里找。')}</p>
    </Card>
  );
}

function Pairs({ analysis, frame }: { analysis: TrAnalysis; frame: TrFrame }) {
  const title = T('任意两条 impl 都不能同时对得上');
  const pairs = analysis.pairs.slice(0, frame.pairs);
  if (!pairs.length) return null;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table tr-table tr-pairs">
          <thead><tr><th>trait</th><th>{T('两条 impl')}</th><th>{T('结果')}</th></tr></thead>
          <tbody>{pairs.map(({ trait, left, right, verdict, why }, index) => (
            <tr key={index} className={frame.pair === index ? 'now' : undefined}>
              <th scope="row"><code>{trait}</code></th><td>{T('第 {#0} 行和第 {#1} 行', left.line, right.line)}</td>
              <td><span className="tr-verdict"><Mark kind={PAIRS[verdict][0]} sign={PAIRS[verdict][1]} /><span><b>{verdict === 'both' ? T('重叠') : T('不会撞上')}</b>{T('：')}{why}</span></span></td>
            </tr>
          ))}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}

function Goal({ goal }: { goal: NonNullable<TrFrame['goal']> }) {
  const title = T('谁能满足它');
  return (
    <Card title={title}>
      <p className="ct-goal tr-goal"><code>{goal.text}</code></p>
      {goal.options.length > 0 && (
        <Scroll label={title}>
          <table className="loopopt-table ow-table tr-table tr-options">
            <thead><tr><th>{T('行')}</th><th>{T('候选')}</th><th>{T('结果')}</th></tr></thead>
            <tbody>{goal.options.map(({ line, head, verdict, why }, index) => (
              <tr key={index} className={verdict === 'fits' ? 'now' : undefined}>
                <th scope="row">{line || '–'}</th><td><code>{head}</code></td>
                <td><span className="tr-verdict"><Mark kind={VERDICTS[verdict][0]} sign={VERDICTS[verdict][1]} /><span>{why}</span></span></td>
              </tr>
            ))}</tbody>
          </table>
        </Scroll>
      )}
    </Card>
  );
}

function Tree({ rows, run }: { rows: TrRow[]; run: boolean }) {
  const title = T('证明树');
  if (!rows.length) return null;
  return (
    <Card title={title}>
      <ul className="tr-tree" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
        {rows.map(({ depth, goal, state, by }, index) => (
          <li key={index} style={{ paddingLeft: `${depth * 22}px` }}>
            <Mark kind={STATES[state][0]} sign={STATES[state][1]} /><b className="sr-only">{T('第 {#0} 层，{#1}：', depth + 1, stateName(state))}</b><code>{goal}</code>{by && <small>{by}</small>}
          </li>
        ))}
      </ul>
      <p className="ow-note">{run ? T('这棵树就是要运行哪份代码的全部依据。类型都知道了，所以没有别的选择。') : T('缩进的是上面那个目标的条件。右边是选中的理由。')}</p>
    </Card>
  );
}

function Unknowns({ frame }: { frame: TrFrame }) {
  const title = T('还放着的目标和还不知道的类型');
  const { unknowns, waiting } = frame;
  if (!unknowns.length && !waiting.length) return null;
  return (
    <Card title={title}>
      {waiting.length > 0 && <p className="tr-waiting">{T('还放着：')}{waiting.map((text, index) => <code key={index}>{text}</code>)}</p>}
      {unknowns.length > 0 && (
        <Scroll label={title}>
          <table className="loopopt-table ow-table tr-table">
            <thead><tr><th>{T('记号')}</th><th>{T('是谁的类型')}</th><th>{T('现在知道')}</th></tr></thead>
            <tbody>{unknowns.map(({ name, origin, line, int, to }) => (
              <tr key={name}><th scope="row"><code>{name}</code></th><td>{T('第 {#0} 行：{#1}', line, origin)}</td><td>{to ? <code>{to}</code> : int ? T('是整数，还不知道哪一种') : T('还不知道')}</td></tr>
            ))}</tbody>
          </table>
        </Scroll>
      )}
    </Card>
  );
}

function Errors({ analysis, frame }: { analysis: TrAnalysis; frame: TrFrame }) {
  const errors = analysis.errors.slice(0, frame.errors);
  if (!errors.length) return null;
  return (
    <Card title={T('报出的错误')}>
      <ul className="tr-errors">{errors.map(({ code, message, line, chain }, index) => (
        <li key={index}>
          <p><Mark kind="refuted" sign="✗" />{code && <b>{code}</b>}<span>{T('第 {#0} 行：', line)}{message}</span></p>
          {chain.map((text) => <small key={text}>{T('因为要满足 ')}<code>{text}</code></small>)}
        </li>
      ))}</ul>
      <p className="ow-note">{T('编号和 rustc 的一样，可以用 rustc --explain 查看说明。')}</p>
    </Card>
  );
}

function Calls({ analysis, frame }: { analysis: TrAnalysis; frame: TrFrame }) {
  const title = T('运行时每次用的是哪一份');
  const calls = analysis.calls.slice(0, frame.calls);
  const end = frame.stage === 'end';
  if (!calls.length && !end) return null;
  return (
    <Card title={title}>
      {calls.length > 0 && (
        <Scroll label={title}>
          <table className="loopopt-table ow-table tr-table tr-calls">
            <thead><tr><th>{T('行')}</th><th>{T('调用')}</th><th>{T('这一次的类型')}</th><th>{T('用的 impl')}</th></tr></thead>
            <tbody>{calls.map(({ line, goal, by, from }, index) => (
              <tr key={index} className={frame.call === index ? 'now' : undefined}><th scope="row">{line}</th><td><code>{goal}</code></td><td>{from ? <code>{from}</code> : '–'}</td><td>{by}</td></tr>
            ))}</tbody>
          </table>
        </Scroll>
      )}
      {end && <><p className="tr-out">{T('输出：')}</p><pre className="tr-output" tabIndex={0} aria-label={T('{#0}，可横向滚动', T('输出'))}>{analysis.output.join('\n') || T('（没有输出）')}</pre>{analysis.stopped && <p className="ct-warn">{analysis.stopped}</p>}</>}
    </Card>
  );
}

function stageName(frame: TrFrame) {
  switch (frame.stage) {
    case 'rules': return T('收集规则');
    case 'pair': return T('比较两条 impl');
    case 'goal': return frame.goal ? answer(frame.goal) : '';
    case 'default': return T('整数定为 i32');
    case 'left': return T('类型没有写够');
    case 'call': return T('正在运行');
    default: return frame.errors ? T('有错误') : T('检查通过');
  }
}

export function TraitsView({ analysis, step }: { analysis: TrAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)]!;
  const { stage, goal, where } = frame;
  const bad = goal ? goal.verdict === 'none' || goal.verdict === 'endless' || (goal.verdict === 'circle' && frame.tree.some((row) => row.state === 'failed' && row.goal === goal.text)) : stage === 'left' || (stage === 'end' && frame.errors > 0) || (frame.pair !== undefined && analysis.pairs[frame.pair]!.verdict === 'both');
  return (
    <div className="loopopt-view lcm-view pg-view ow-view ct-view tr-view">
      <div className={`loopopt-status pg-status${bad ? ' failed' : ''}`} role="status"><strong><code>{goal?.text ?? where ?? (frame.call !== undefined ? analysis.calls[frame.call]!.goal : 'main')}</code></strong><span>{stageName(frame)}</span></div>
      <Card title={T('观察这一步')}>
        {where && <p className="tr-where">{T('正在检查 ')}<code>{where}</code></p>}
        <p>{frame.message}</p>
        {stage === 'end' && analysis.cut && <p className="ct-warn">{T('步骤太多，中间只列出前面的一部分。')}</p>}
      </Card>
      <Program analysis={analysis} frame={frame} />
      {goal && goal.options.length > 0 && <Goal goal={goal} />}
      <Tree rows={frame.tree} run={stage === 'call'} />
      <Unknowns frame={frame} />
      <Errors analysis={analysis} frame={frame} />
      {(stage === 'pair' || stage === 'end') && <Pairs analysis={analysis} frame={frame} />}
      {(stage === 'call' || (stage === 'end' && !frame.errors)) && <Calls analysis={analysis} frame={frame} />}
      {(stage === 'rules' || stage === 'pair') && <Rules analysis={analysis} />}
    </div>
  );
}
