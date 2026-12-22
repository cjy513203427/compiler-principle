import { useState } from 'react';
import {
  exprText, powers, precVersionName, PREC_VERSIONS, valueOf,
  type Decision, type ExprNode, type Fixity, type PrecAnalysis, type PrecFrame, type PrecRun, type PrecVersionId,
} from '../compiler/precedence';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-precedence.css';

function phaseOf(frame: PrecFrame) {
  if (frame.kind === 'tokens') return T('有几种读法');
  if (frame.kind === 'power') return T('绑定力的表');
  if (frame.kind === 'complete') return T('五种做法的对照');
  return precVersionName(frame.kind);
}
function fixityText(fixity: Fixity) {
  if (fixity === 'left') return T('左结合');
  if (fixity === 'right') return T('右结合');
  if (fixity === 'nonassoc') return T('不可结合');
  return fixity === 'prefix' ? T('前缀') : T('后缀');
}
const decisionText = (decision: Decision) => (decision === 'shift' ? T('移进') : decision === 'reduce' ? T('规约') : T('错误'));

/** The tokens already read, and the one that is looked at next. */
function TokenStrip({ analysis, position }: { analysis: PrecAnalysis; position?: number }) {
  const { tokens } = analysis.spec;
  const cells = [...tokens.map((token) => token.text), T('结束')];
  return (
    <ol className="prec-tokens" aria-label={T('表达式的 Token')}>
      {cells.map((text, index) => (
        <li key={index} className={position === undefined ? undefined : index < position ? 'read' : index === position ? 'current' : undefined}
          aria-current={index === position ? 'step' : undefined}>
          <small>{index < tokens.length ? index + 1 : '·'}</small><code>{text}</code>
        </li>
      ))}
    </ol>
  );
}

const ROW = 54;
const HALF = 14;
/** Leaves side by side, every other node above the middle of its children. */
function TreeFigure({ tree, label }: { tree: ExprNode; label: string }) {
  const halfOf = (node: ExprNode) => Math.max(15, node.text.length * 4 + 7);
  const nodes: { node: ExprNode; x: number; y: number; half: number; parent?: number }[] = [];
  let edge = 8;
  let depth = 0;
  const walk = (node: ExprNode, level: number, parent?: number): number => {
    depth = Math.max(depth, level);
    const half = halfOf(node);
    const index = nodes.push({ node, x: 0, y: level * ROW + 20, half, parent }) - 1;
    const xs = node.children.map((child) => walk(child, level + 1, index));
    const leftmost = edge + half;
    let x = xs.length ? (xs[0] + xs.at(-1)!) / 2 : leftmost;
    if (!xs.length) edge = leftmost + half + 12;
    // A long operator above one short operand would stick out of the figure.
    else if (x - half < 4) x = half + 4;
    nodes[index].x = x;
    return x;
  };
  walk(tree, 0);
  const width = Math.max(...nodes.map((item) => item.x + item.half)) + 8;
  return (
    <div className="prec-tree-scroll" tabIndex={0} aria-label={T('语法树，可横向滚动')}>
      <svg className="prec-tree" width={width} height={depth * ROW + 40} role="img" aria-label={label}>
        {nodes.map((item, index) => item.parent !== undefined
          && <line key={index} x1={nodes[item.parent].x} y1={nodes[item.parent].y + HALF} x2={item.x} y2={item.y - HALF} />)}
        {nodes.map(({ node, x, y, half }, index) => (
          <g key={index} className={`prec-node prec-${node.kind}${node.grouped ? ' prec-grouped' : ''}`}>
            <rect x={x - half} y={y - HALF} width={half * 2} height={HALF * 2} rx={node.kind === 'atom' ? 14 : 5} />
            <text x={x} y={y + 4} textAnchor="middle">{node.text}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function valueText(run: PrecRun) {
  if (!run.tree) return '—';
  const value = valueOf(run.tree);
  return !value ? T('不算') : 'error' in value ? value.error : String(value.value);
}
/** What a version made of the input: the tree with its value, or where it stopped. */
function RunCard({ run }: { run: PrecRun }) {
  const name = precVersionName(run.id);
  return (
    <section className="loopopt-card" aria-label={T('“{#0}”得到的树', name)}>
      <h3>{T('“{#0}”得到的树', name)}</h3>
      {run.tree ? (
        <>
          <TreeFigure tree={run.tree} label={T('{#0} 的语法树', exprText(run.tree))} />
          <p><code>{exprText(run.tree)}</code></p>
          <p className={run.outcome === 'breaks' ? 'prec-breaks' : 'loopopt-yes'}>{run.outcome === 'breaks' ? T('不符合运算符表') : T('符合运算符表')}</p>
        </>
      ) : <p className="prec-breaks">{T('停在第 {#0} 个 Token：{#1}', run.error!.position + 1, run.error!.message)}</p>}
    </section>
  );
}

function ReadingsCard({ analysis }: { analysis: PrecAnalysis }) {
  const { count, many, shown } = analysis.readings;
  if (!count) return null;
  return (
    <section className="loopopt-card" aria-label={T('全部读法')}>
      <h3>{many ? T('一万亿种以上的读法') : T('{#0} 种读法', count)}</h3>
      {shown.length > 0 ? (
        <ul className="prec-readings">
          {shown.map((item) => (
            <li key={item.text} className={item.follows ? 'follows' : undefined}><code>{item.text}</code><b>{item.follows ? T('符合表') : T('不符合')}</b></li>
          ))}
        </ul>
      ) : <p>{T('太多了，不一一列出。')}</p>}
      {shown.length > 0 && shown.length < count && <p>{T('这里列出 {#0} 种。', shown.length)}</p>}
    </section>
  );
}

function LayersCard({ analysis }: { analysis: PrecAnalysis }) {
  return (
    <section className="loopopt-card" aria-label={T('一级一个函数的文法')}>
      <h3>{T('一级一个函数的文法')}</h3>
      <p className="prec-hint">{T('花括号里的可以重复，方括号里的可以没有。')}</p>
      <div className="table-scroll" tabIndex={0} aria-label={T('分层文法，可横向滚动')}>
        <table className="loopopt-table prec-layers">
          <thead><tr><th>{T('函数')}</th><th>{T('规则')}</th><th>{T('调用次数')}</th></tr></thead>
          <tbody>
            {analysis.layers.map((layer) => <tr key={layer.name}><td><code>{layer.name}</code></td><td><code>{layer.rule}</code></td><td>{layer.calls}</td></tr>)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PowerCard({ analysis, operator }: { analysis: PrecAnalysis; operator?: string }) {
  return (
    <section className="loopopt-card" aria-label={T('每一级的绑定力')}>
      <h3>{T('每一级的绑定力')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('绑定力，可横向滚动')}>
        <table className="loopopt-table prec-powers">
          <thead><tr><th>{T('级')}</th><th>{T('运算符')}</th><th>{T('左')}</th><th>{T('右')}</th><th>{T('写法')}</th></tr></thead>
          <tbody>
            {analysis.spec.levels.map((level) => {
              const { left, right } = powers(level);
              return (
                <tr key={level.id} className={operator && level.operators.includes(operator) ? 'current' : undefined}>
                  <td>{level.id}</td><td><code>{level.operators.join(' ')}</code></td><td>{left || '—'}</td><td>{right || '—'}</td><td>{fixityText(level.fixity)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ClimbCard({ analysis, event }: { analysis: PrecAnalysis; event: number }) {
  const { calls, position } = analysis.climb[event];
  return (
    <section className="loopopt-card" aria-label={T('还没返回的调用')}>
      <TokenStrip analysis={analysis} position={position} />
      <h3>{T('还没返回的调用（最外层在上）')}</h3>
      <ol className="prec-calls">
        {calls.map((call, index) => (
          <li key={index} className={index === calls.length - 1 ? 'current' : undefined} style={{ marginInlineStart: `${Math.min(index, 8) * 14}px` }}>
            <code>{`parse(${call.min})`}</code>
            {call.left !== undefined && <span>{T('左边：')}<code>{call.left}</code></span>}
            {call.waiting !== undefined && <span>{T('等着：')}<code>{call.waiting}</code></span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function StacksCard({ analysis, event }: { analysis: PrecAnalysis; event: number }) {
  const { operands, operators, position } = analysis.stacks[event];
  const stack = (label: string, items: string[]) => (
    <div>
      <h4>{label}</h4>
      <ol className="prec-stack" aria-label={label}>
        {items.length ? items.map((item, index) => <li key={index} className={index === items.length - 1 ? 'current' : undefined}><code>{item}</code></li>) : <li className="empty">{T('空')}</li>}
      </ol>
    </div>
  );
  return (
    <section className="loopopt-card" aria-label={T('两个栈')}>
      <TokenStrip analysis={analysis} position={position} />
      <div className="prec-stacks">
        {stack(T('运算数栈（栈底在左）'), operands)}
        {stack(T('运算符栈（栈底在左）'), operators)}
      </div>
    </section>
  );
}

function TableCard({ analysis }: { analysis: PrecAnalysis }) {
  const { table } = analysis;
  return (
    <>
      <section className="loopopt-card" aria-label={T('写给 Bison 的文法')}>
        <h3>{T('写给 Bison 的文法')}</h3>
        <pre className="prec-bison" tabIndex={0} aria-label={T('文法与优先级声明，可横向滚动')}><code>{table.bison}</code></pre>
      </section>
      <section className="loopopt-card" aria-label={T('冲突时的选择')}>
        <h3>{T('{#0} 个状态，{#1} 处冲突：每一处选什么', table.states, table.conflicts)}</h3>
        <p className="prec-hint">{T('每一行是已经完整的产生式，每一列是下一个 Token。同一级的运算符选法都一样，合成一格。')}</p>
        <div className="table-scroll" tabIndex={0} aria-label={T('冲突时的选择，可横向滚动')}>
          <table className="loopopt-table prec-matrix">
            <thead><tr><th>{T('产生式')}</th>{table.columns.map((column) => <th key={column[0]}><code>{column.join(' ')}</code></th>)}</tr></thead>
            <tbody>
              {table.rows.map((row, index) => (
                <tr key={index}>
                  <th scope="row">{row.rules.map((rule) => <code key={rule}>{rule}</code>)}</th>
                  {row.cells.map((cell, column) => <td key={column} className={`prec-${cell}`}>{decisionText(cell)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function CompareTable({ analysis }: { analysis: PrecAnalysis }) {
  const { runs, table, layers } = analysis;
  const rows: [string, (run: PrecRun) => string | number][] = [
    [T('语法树'), (run) => (run.tree ? exprText(run.tree) : T('停在第 {#0} 个 Token', run.error!.position + 1))],
    [T('按定义核对'), (run) => (run.outcome === 'stopped' ? '—' : run.outcome === 'follows' ? T('符合') : T('不符合'))],
    [T('值'), valueText],
    [T('解析表达式的函数'), (run) => (run.id === 'layers' ? layers.length : 1)],
    [T('函数调用次数'), (run) => run.calls],
    [T('最深时'), (run) => (run.id === 'stacks' || run.id === 'table' ? T('栈里 {#0} 项', run.depth) : T('{#0} 层调用', run.depth))],
    [T('分析表的状态数'), (run) => (run.id === 'table' ? table.states : '—')],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{runs.map((run) => <th key={run.id}>{precVersionName(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>{runs.map((run) => <td key={run.id} className={run.outcome === 'breaks' ? 'lcm-wrong' : undefined}>{value(run)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PrecedenceView({ analysis, step }: { analysis: PrecAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<PrecVersionId>('climb');
  const run = (id: PrecVersionId) => analysis.runs.find((item) => item.id === id)!;
  const { count, many } = analysis.readings;
  const next = frame.kind === 'climb' ? analysis.spec.tokens[analysis.climb[frame.event!].position] : undefined;
  return (
    <div className="loopopt-view lcm-view prec-view">
      <div className="loopopt-status prec-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('{#0} 级运算符 · {#1} 个 Token · 读法：{#2} · 函数调用 {#3} → {#4}', analysis.spec.levels.length, analysis.spec.tokens.length, many ? T('一万亿以上') : count, run('layers').calls, run('climb').calls)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'tokens' && (
        <>
          <section className="loopopt-card" aria-label={T('表达式')}><h3>{T('表达式')}</h3><TokenStrip analysis={analysis} /></section>
          <ReadingsCard analysis={analysis} />
        </>
      )}
      {frame.kind === 'layers' && <><LayersCard analysis={analysis} /><RunCard run={run('layers')} /></>}
      {frame.kind === 'power' && <PowerCard analysis={analysis} />}
      {frame.kind === 'climb' && <><ClimbCard analysis={analysis} event={frame.event!} /><PowerCard analysis={analysis} operator={next?.kind === 'operator' ? next.text : undefined} /></>}
      {frame.kind === 'stacks' && <StacksCard analysis={analysis} event={frame.event!} />}
      {frame.kind === 'table' && <TableCard analysis={analysis} />}
      {frame.kind === 'careless' && <><RunCard run={run('careless')} /><RunCard run={run('climb')} /></>}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种做法的树')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as PrecVersionId)}>
              {PREC_VERSIONS.map((id) => <option key={id} value={id}>{precVersionName(id)}</option>)}
            </select>
          </label>
          <RunCard run={run(picked)} />
        </>
      )}
    </div>
  );
}
