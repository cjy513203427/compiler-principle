import { useState } from 'react';
import {
  snBlockName, snFloats, snName, snNext, snOutput, snText, snVerdict, snVisible, SN_VERSIONS,
  type SnAnalysis, type SnBlock, type SnCode, type SnFrame, type SnGraph, type SnNode, type SnPlace, type SnRun, type SnVersionId,
} from '../compiler/seanodes';
import type { SnSpan } from '../compiler/seanodeslang';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-seanodes.css';

const nameOf = (id: SnVersionId) => SN_VERSIONS.find((item) => item.id === id)!.name;
function phaseOf(frame: SnFrame) {
  switch (frame.kind) {
    case 'build': return T('建图');
    case 'float': return T('让读内存浮动');
    case 'change': return T('规范化');
    case 'clean': return T('化简完的图');
    case 'place': return T('放回基本块');
    case 'code': return T('排好的代码');
    case 'complete': return T('五种做法的对照');
  }
}
/** What stands on the control flow and is not a node of its own in the code. */
function endText(graph: SnGraph, block: SnBlock): string {
  const { end } = block;
  return end.kind === 'goto' ? `goto ${snBlockName(end.to)}` : end.kind === 'return' ? `return ${snName(graph, end.value)}` : T('如果 {#0}：{#1}，否则：{#2}', snName(graph, end.condition), snBlockName(end.yes), snBlockName(end.no));
}

/* ----------------------------------------------------------------- picture */

/** Columns to the right of the control flow; deeper inputs stand below their user in the last one. */
const DEEPEST = 2;
const [ROW, COLUMN, WIDE, HIGH, LEFT, LANE] = [34, 162, 146, 24, 20, 10];
interface Box { key: string; row: number; column: number; text: string; kind: string; node?: number; marked: boolean }
interface Line { from: Box; to: Box; kind: 'data' | 'memory' }

/** Lays the control flow out in the first column; every other node stands to the right of its first user, or below it. */
function layOut({ graph, marked, ...frame }: SnFrame) {
  const until = frame.kind === 'build' ? frame.until : Infinity;
  const ends = new Set(frame.kind === 'build' ? frame.ends : graph.blocks.map((block) => block.id));
  const whole = ends.size === graph.blocks.filter((block) => block.end.kind !== 'goto').length || frame.kind !== 'build';
  const begun = (block: SnBlock) => whole || block === graph.blocks[0] || ends.has(block.id) || [...graph.nodes.values()].some((node) => node.home === block.id && node.id < until && node.op !== 'const');
  const boxes: Box[] = [];
  const placed = new Map<number, Box>();
  const lines: Line[] = [];
  const pending: (() => void)[] = [];
  const visible = new Set(snVisible(graph).filter((node) => node.id < until).map((node) => node.id));
  let row = 0;
  const box = (key: string, column: number, text: string, kind: string, node?: number): Box => {
    const made = { key, row, column, text, kind, node, marked: node !== undefined && marked.includes(node) };
    boxes.push(made);
    if (node !== undefined) placed.set(node, made);
    return made;
  };
  const label = (node: SnNode) => (node.op === 'store' || node.op === 'print' ? snText(graph, node) : `v${node.id} = ${snText(graph, node)}`);
  /** Draws the inputs of a box, beginning in its own row; `row` ends in the last row that was used. */
  const inputs = (user: Box, ids: number[], column: number) => {
    let first = true;
    for (const id of ids) {
      const node = graph.nodes.get(id)!;
      if (node.op === 'const' || !visible.has(id)) continue;
      const link = () => lines.push({ from: user, to: placed.get(id)!, kind: 'data' });
      if (placed.has(id) || !(snFloats(node) || node.op === 'param')) { pending.push(link); continue; }
      if (!first || column === user.column) row++;
      first = false;
      const made = box(`n${id}`, column, label(node), node.op === 'param' ? 'param' : 'floating', id);
      link();
      if (node.op === 'load') pending.push(() => { const state = placed.get(node.memory!); if (state) lines.push({ from: made, to: state, kind: 'memory' }); });
      inputs(made, node.inputs, Math.min(column + 1, DEEPEST));
    }
  };
  const spine: { block: SnBlock; head: Box; last: Box }[] = [];
  for (const block of graph.blocks) {
    if (!begun(block)) continue;
    const head = box(`b${block.id}`, 0, block.id === graph.blocks[0].id ? T('开始') : block.from.some((id) => id >= block.id) ? T('{#0}：循环开头', snBlockName(block.id)) : block.from.length > 1 ? T('{#0}：会合', snBlockName(block.id)) : snBlockName(block.id), 'block', block.id === graph.blocks[0].id ? 0 : undefined);
    const item = { block, head, last: head };
    spine.push(item);
    const phis = [...graph.nodes.values()].filter((node) => (node.op === 'phi' || node.op === 'memory') && node.home === block.id && visible.has(node.id));
    phis.forEach((node, index) => {
      if (index) row++;
      const made = box(`n${node.id}`, 1, label(node), node.op === 'phi' ? 'phi' : 'state', node.id);
      if (node.op === 'phi') inputs(made, node.inputs, 2);
      else node.inputs.forEach((id) => pending.push(() => { const state = placed.get(id); if (state && id !== node.id) lines.push({ from: made, to: state, kind: 'memory' }); }));
    });
    row++;
    for (const id of block.fixed) {
      if (!visible.has(id)) continue;
      const node = graph.nodes.get(id)!;
      item.last = box(`n${id}`, 0, label(node), 'fixed', id);
      const user = item.last;
      if (node.op === 'load') pending.push(() => { const state = placed.get(node.memory!); if (state && state.column) lines.push({ from: user, to: state, kind: 'memory' }); });
      inputs(user, node.inputs, 1);
      row++;
    }
    if (block.end.kind !== 'goto' && ends.has(block.id)) {
      const { end } = block;
      const value = end.kind === 'if' ? end.condition : end.value;
      item.last = box(`e${block.id}`, 0, end.kind === 'if' ? T('If {#0}', snName(graph, value)) : `Return ${snName(graph, value)}`, 'fixed');
      inputs(item.last, [value], 1);
      row++;
    }
  }
  // Nodes nobody uses yet, and parameters without a user.
  for (const id of visible) if (!placed.has(id) && id !== 0) {
    const node = graph.nodes.get(id)!;
    const made = box(`n${id}`, 1, label(node), node.op === 'param' ? 'param' : 'floating', id);
    if (node.op !== 'param') inputs(made, node.inputs, 2);
    row++;
  }
  pending.forEach((draw) => draw());
  return { boxes, lines, spine, rows: row };
}
function Picture({ frame }: { frame: SnFrame }) {
  const { boxes, lines, spine, rows } = layOut(frame);
  const jumps = spine.flatMap(({ block, last }) => snNext(block).flatMap((to) => { const target = spine.find((item) => item.block.id === to); return target ? [{ from: last, to: target.head }] : []; }));
  const near = (jump: { from: Box; to: Box }) => boxes.every((box) => box.column || box.row <= jump.from.row || box.row >= jump.to.row) && jump.to.row > jump.from.row;
  const far = jumps.filter((jump) => !near(jump)).map((jump) => ({ ...jump, low: Math.min(jump.from.row, jump.to.row), high: Math.max(jump.from.row, jump.to.row), lane: 1 })).sort((a, b) => a.high - a.low - (b.high - b.low));
  far.forEach((jump, index) => far.slice(0, index).forEach((other) => { if (jump.low <= other.high && other.low <= jump.high) jump.lane = Math.max(jump.lane, other.lane + 1); }));
  const left = LEFT + Math.max(0, ...far.map((jump) => jump.lane)) * LANE;
  const x = (box: Box) => left + box.column * COLUMN;
  const y = (box: Box) => 12 + box.row * ROW + HIGH / 2;
  const width = left + Math.max(...boxes.map((box) => box.column)) * COLUMN + WIDE + 24;
  const height = Math.max(rows, 1) * ROW + 12;
  const clip = (text: string) => (Array.from(text).reduce((sum, letter) => sum + (letter.charCodeAt(0) > 0x2e80 ? 11 : 6.65), 0) > WIDE - 12 ? `${text.slice(0, 18)}…` : text);
  const inner = spine.flatMap(({ head, last }) => { const own = boxes.filter((box) => !box.column && box.row >= head.row && box.row <= last.row); return own.slice(1).map((box, index) => ({ from: own[index], to: box })); });
  return (
    <div className="sn-scroll" tabIndex={0} aria-label={T('节点图，可在图内滚动')}>
      <svg className="sn-graph" width={width} height={height} role="img" aria-label={T('节点图：控制流上 {#0} 个，其余节点 {#1} 个', boxes.filter((box) => !box.column).length, boxes.filter((box) => box.column).length)}>
        <defs>
          <marker id="sn-arrow" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" /></marker>
        </defs>
        {[...inner, ...jumps.filter(near)].map(({ from, to }) => <path key={`${from.key}-${to.key}`} className="sn-control" d={`M ${x(from) + 20} ${y(from) + HIGH / 2} V ${y(to) - HIGH / 2 - 1}`} markerEnd="url(#sn-arrow)" />)}
        {far.map(({ from, to, lane }) => <path key={`${from.key}-${to.key}`} className="sn-control" d={`M ${x(from)} ${y(from) + 5} H ${left - lane * LANE} V ${y(to) - 5} H ${x(to) - 1}`} markerEnd="url(#sn-arrow)" />)}
        {lines.map(({ from, to, kind }, index) => {
          const [y1, y2] = [y(from), y(to)];
          const path = to.column > from.column ? `M ${x(from) + WIDE} ${y1} C ${x(from) + WIDE + 16} ${y1}, ${x(to) - 16} ${y2}, ${x(to) - 1} ${y2}`
            : to.column < from.column ? `M ${x(from)} ${y1 + 5} C ${x(from) - 22} ${y1 + 5}, ${x(to) + WIDE + 22} ${y2 + 5}, ${x(to) + WIDE + 1} ${y2 + 5}`
              : `M ${x(from) + WIDE} ${y1 - 5} C ${x(from) + WIDE + 22} ${y1 - 5}, ${x(to) + WIDE + 22} ${y2 + 5}, ${x(to) + WIDE + 1} ${y2 + 5}`;
          return <path key={index} className={kind === 'memory' ? 'sn-memory' : 'sn-data'} d={path} markerEnd="url(#sn-arrow)" />;
        })}
        {boxes.map((box) => (
          <g key={box.key} className={`sn-box ${box.kind}${box.marked ? ' marked' : ''}`}>
            <rect x={x(box)} y={y(box) - HIGH / 2} width={WIDE} height={HIGH} rx={box.column && box.kind !== 'phi' && box.kind !== 'state' ? 12 : 4} />
            <text x={x(box) + 8} y={y(box) + 4}>{clip(box.text)}<title>{box.text}</title></text>
          </g>
        ))}
      </svg>
    </div>
  );
}
function PictureCard({ frame }: { frame: SnFrame }) {
  const title = T('节点图');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <Picture frame={frame} />
      <p className="figure-caption">{sentences([
        T('左边一列接在控制流上，红线是控制边，按执行的方向画。圆角的是浮动节点，蓝线从使用者指向它的输入；常数直接写在使用者里。'),
        ...(snVisible(frame.graph).some((node) => node.op === 'load') ? [T('绿色虚线是内存边，指向最后写这个字段的节点。')] : []),
      ])}</p>
    </section>
  );
}

/* ------------------------------------------------------------------ tables */

function NodeTable({ frame, places }: { frame: SnFrame; places?: Map<number, SnPlace> }) {
  const { graph, marked } = frame;
  const until = frame.kind === 'build' ? frame.until : Infinity;
  const title = places ? T('每个浮动节点放在哪里') : T('每个节点');
  const nodes = snVisible(graph).filter((node) => node.id < until && node.op !== 'start' && (!places || places.has(node.id)));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      {!nodes.length ? <p>{T('还没有节点。')}</p> : (
        <div className="table-scroll" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
          <table className="loopopt-table sn-nodes">
            <thead><tr><th>{T('节点')}</th><th>{T('做什么')}</th>{places ? <><th>{T('最早')}</th><th>{T('最晚')}</th><th>{T('放在')}</th></> : <><th>{T('变量')}</th><th>{T('位置')}</th></>}</tr></thead>
            <tbody>
              {nodes.map((node) => {
                const place = places?.get(node.id);
                return (
                  <tr key={node.id} className={marked.includes(node.id) ? 'current' : undefined}>
                    <td><code>v{node.id}</code></td>
                    <td><code>{snText(graph, node)}</code></td>
                    {place ? <><td>{snBlockName(place.early)}</td><td>{snBlockName(place.late)}</td><td className={place.early === place.late ? undefined : 'sn-chosen'}>{snBlockName(place.place)}</td></>
                      : <><td><code>{node.names.join(', ') || '—'}</code></td><td>{node.op === 'param' ? T('开始') : snFloats(node) ? T('浮动') : node.op === 'memory' ? T('{#0} 的 {#1}', snBlockName(node.home), node.field!) : snBlockName(node.home)}</td></>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
/** The blocks between the earliest and the latest place, from the outside in. */
function PathCard({ graph, place, above }: { graph: SnGraph; place: SnPlace; above: Map<number, number> }) {
  const path = [place.late];
  while (path[0] !== place.early) path.unshift(above.get(path[0])!);
  const title = T('{#0} 可以放的块', snName(graph, place.node));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ol className="sn-path">
        {path.map((id) => (
          <li key={id} className={id === place.place ? 'chosen' : undefined}>
            <strong>{snBlockName(id)}</strong>
            <span>{T('外面有 {#0} 层循环', graph.blocks.find((block) => block.id === id)!.depth)}</span>
            <small>{[...(id === place.early ? [T('最早')] : []), ...(id === place.late ? [T('最晚')] : []), ...(id === place.place ? [T('放在这里')] : [])].join(' · ')}</small>
          </li>
        ))}
      </ol>
      <p className="figure-caption">{T('从最晚的块沿支配树往上走，可以一直走到最早的块；其他块不能放，要么输入还没有算好，要么有的使用者拿不到结果。')}</p>
    </section>
  );
}
function SourceCard({ analysis, spans }: { analysis: SnAnalysis; spans: SnSpan[] }) {
  const title = T('源程序');
  const lines = analysis.source.split('\n');
  const starts = lines.map((_, index) => lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows sn-source" role="list" aria-label={title} tabIndex={0}>
        {lines.map((text, index) => {
          const [left, right] = [Math.max(0, spans[0].start - starts[index]), Math.min(text.length, spans[0].end - starts[index])];
          return (
            <div role="listitem" key={index} className="code-row">
              <span>{index + 1}</span>
              <code>{left < right ? <>{text.slice(0, left)}<mark>{text.slice(left, right)}</mark>{text.slice(right)}</> : text || ' '}</code>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------- code */

function CodeCard({ title, code, moved }: { title: string; code: SnCode; moved?: Set<number> }) {
  const { graph } = code;
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ol className="sn-blocks">
        {code.blocks.map(({ block, phis, lines }) => (
          <li key={block.id}>
            <b>{snBlockName(block.id)}{block.depth > 0 && <small>{T('循环 {#0} 层', block.depth)}</small>}</b>
            <div>
              {phis.map((id) => <code key={id}>v{id} = {snText(graph, graph.nodes.get(id)!)}</code>)}
              {lines.map((id) => { const node = graph.nodes.get(id)!; return <code key={id} className={moved?.has(id) ? 'sn-moved' : undefined}>{node.op === 'store' || node.op === 'print' ? snText(graph, node) : `v${id} = ${snText(graph, node)}`}</code>; })}
              <code className="sn-end">{endText(graph, block)}</code>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
function CompareTable({ analysis }: { analysis: SnAnalysis }) {
  const words = { same: T('正确'), different: T('算错了'), limited: T('碰到上限') };
  const rows: [string, (run: SnRun) => string | number][] = [
    [T('结果'), (run) => words[snVerdict(analysis, run)]],
    [T('算了几次'), (run) => run.operations],
    [T('读了几次内存'), (run) => run.loads],
    [T('最多同时留着几个值'), (run) => run.pressure],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{nameOf(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={snVerdict(analysis, run) === 'different' ? 'lcm-wrong' : undefined}>{value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function RunCards({ analysis, run }: { analysis: SnAnalysis; run: SnRun }) {
  const title = T('“{#0}”的结果', nameOf(run.id));
  const verdict = snVerdict(analysis, run);
  const fields = (of: SnRun) => of.fields.map(({ name, value }) => `${name} = ${value}`).join(T('、'));
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        <ul className="sn-results">{run.results.map((result, index) => <li key={index}>{snOutput(result)}</li>)}</ul>
        {run.fields.length > 0 && <p>{T('最后的字段：{#0}', fields(run))}</p>}
        {run.error && <p>{T('报错：{#0}', run.error)}</p>}
        <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和照源程序的位置执行一样') : verdict === 'limited' ? T('碰到了本页的上限，不能比较') : T('正确的结果是：{#0}', [...analysis.runs[0].results.map(snOutput), ...(run.fields.length ? [T('字段 {#0}', fields(analysis.runs[0]))] : []), ...(analysis.runs[0].error ? [analysis.runs[0].error] : [])].join(' · '))}</p>
      </section>
      <CodeCard title={T('“{#0}”的代码', nameOf(run.id))} code={run.code} moved={moves(analysis, run)} />
    </>
  );
}
/** Nodes that ended up in another block than the statement they come from. */
const moves = (analysis: SnAnalysis, run: SnRun) => new Set([...run.places.values()].filter(({ node, place }) => (analysis.raw.nodes.get(node)?.home ?? place) !== place).map(({ node }) => node));

export function SeaNodesView({ analysis, step }: { analysis: SnAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const careless = analysis.runs.find((run) => run.id === 'careless')!;
  const [picked, setPicked] = useState<SnVersionId>(snVerdict(analysis, careless) === 'different' ? 'careless' : 'middle');
  const runOf = (id: SnVersionId) => analysis.runs.find((run) => run.id === id)!;
  const floating = [...analysis.graph.nodes.values()].filter(snFloats).length;
  const moved = moves(analysis, runOf('middle'));
  return (
    <div className="loopopt-view lcm-view va-view sn-view">
      <div className="loopopt-status sn-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('基本块 {#0} 个 · 固定节点 {#1} 个 · 浮动节点 {#2} 个', analysis.graph.blocks.length, analysis.graph.blocks.reduce((sum, block) => sum + block.fixed.length + (block.end.kind === 'goto' ? 0 : 1), 0), floating)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'place' && <PathCard graph={frame.graph} place={frame.place} above={analysis.above} />}
      {frame.kind !== 'code' && frame.kind !== 'complete' && <PictureCard frame={frame} />}
      {frame.kind === 'build' && frame.spans.length > 0 && <SourceCard analysis={analysis} spans={frame.spans} />}
      {(frame.kind === 'build' || frame.kind === 'float' || frame.kind === 'change' || frame.kind === 'clean') && <NodeTable frame={frame} />}
      {(frame.kind === 'place' || frame.kind === 'code') && frame.places.size > 0 && <NodeTable frame={frame} places={frame.places} />}
      {frame.kind === 'code' && (
        <>
          <CodeCard title={T('排好的代码')} code={runOf('middle').code} moved={moved} />
          {moved.size > 0 && <p className="figure-caption">{T('画线的行，和源程序里不在同一个块。')}</p>}
        </>
      )}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('比较也算一次运算。同时留着的值越多，需要的寄存器就越多；常数不算。')}</p>
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种做法')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as SnVersionId)}>
              {SN_VERSIONS.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={runOf(picked)} />
        </>
      )}
    </div>
  );
}
