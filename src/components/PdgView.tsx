import type { Compilation } from '../compiler';
import { instructionText } from '../compiler/ir';
import type { ControlEdge } from '../compiler/cfg';
import type { PdgAnalysis, PdgFrame, ProgramSlice, SliceReason } from '../compiler/pdg';
import type { Execution } from '../compiler/vm';
import type { Value } from '../compiler/model';
import { T } from '../i18n';
import '../styles-grammar.css';
import '../styles-loopopt.css';
import '../styles-pdg.css';

const phaseOf = (kind: PdgFrame['kind']) =>
  kind === 'cfg' || kind === 'postdom' || kind === 'postdom-done' ? 0
    : kind === 'control' || kind === 'control-done' ? 1
    : kind === 'data' || kind === 'pdg' ? 2
    : kind === 'slice' ? 3 : 4;
const phaseNames = () => [T('后支配'), T('控制依赖'), T('依赖图'), T('切片'), T('小结')];
const stopText = (execution: Execution) =>
  execution.error?.message || (execution.limited ? T('达到上限') : T('正常结束'));
const executedCount = (execution: Execution) => execution.steps.filter((step) => step.pc >= 0).length;
const sets = (items: string[]) => items.join(T('、')) || '—';
const kindName = (kind: ControlEdge['kind']) => (kind === 'true' || kind === 'false' ? kind : T('无条件'));

/** Postdominator sets after the first `upTo` recorded visits, replayed from the recorded steps. */
function setsAfter(analysis: PdgAnalysis, upTo: number) {
  const ids = analysis.graph.blocks.map((block) => block.id);
  const state: Record<string, string[]> = Object.fromEntries(ids.map((id) => [id, id === 'Exit' ? ['Exit'] : ids]));
  for (const step of analysis.postdomSteps.slice(0, upTo)) state[step.block] = step.current;
  return state;
}

function BlockTable({ analysis, state, current, final }: { analysis: PdgAnalysis; state: Record<string, string[]>; current?: string; final: boolean }) {
  return (
    <section className="loopopt-card" aria-label={T('基本块与后支配集合')}>
      <h3>{final ? T('后支配集合与直接后支配者') : T('基本块与后支配集合')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('基本块与后支配集合，可横向滚动')}>
        <table className="loopopt-table pdg-table">
          <thead>
            <tr><th>{T('块')}</th><th>{T('指令')}</th><th>{T('后继')}</th><th>{T('后支配集合')}</th>{final && <th>{T('直接后支配者')}</th>}</tr>
          </thead>
          <tbody>
            {analysis.graph.blocks.map((block) => (
              <tr key={block.id} className={block.id === current ? 'current' : ''}>
                <td><code>{block.id}</code></td>
                <td><code className="pdg-code">{block.instructions.map(instructionText).join('; ') || '—'}</code></td>
                <td><code>{sets(analysis.successors[block.id])}</code>{analysis.virtual.includes(block.id) && <small>{T('（含虚拟边）')}</small>}</td>
                <td><code>{sets(state[block.id])}</code></td>
                {final && <td><code>{analysis.immediate[block.id] ?? '—'}</code></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PostdomStepCard({ analysis, index }: { analysis: PdgAnalysis; index: number }) {
  const step = analysis.postdomSteps[index];
  return (
    <section className="loopopt-card" aria-label={T('这一次处理')}>
      <h3>{T('第 {#0} 轮处理 {#1}', step.pass, step.block)}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('后继的后支配集合，可横向滚动')}>
        <table className="loopopt-table pdg-table">
          <thead><tr><th>{T('后继')}</th><th>{T('它的后支配集合')}</th></tr></thead>
          <tbody>
            {step.successors.map((item) => (
              <tr key={item.block}><td><code>{item.block}</code></td><td><code>{sets(item.postdominators)}</code></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="pdg-facts">
        <dt>{T('处理前')}</dt><dd><code>{sets(step.previous)}</code></dd>
        <dt>{T('交集再加上自己')}</dt><dd><code>{sets(step.current)}</code></dd>
        <dt>{T('去掉的')}</dt><dd><code>{sets(step.removed)}</code></dd>
      </dl>
    </section>
  );
}

function controlAfter(analysis: PdgAnalysis, upTo: number) {
  const control: Record<string, string[]> = Object.fromEntries(analysis.graph.blocks.map((block) => [block.id, []]));
  for (const walk of analysis.walks.slice(0, upTo))
    for (const block of walk.visited) control[block].push(T('{#0} 的 {#1} 边', walk.from, kindName(walk.kind)));
  return control;
}

function WalkCard({ analysis, index }: { analysis: PdgAnalysis; index: number }) {
  const walk = analysis.walks[index];
  const control = controlAfter(analysis, index + 1);
  return (
    <section className="loopopt-card" aria-label={T('沿后支配树往上走')}>
      <h3>{T('边 {#0} → {#1}（{#2}）', walk.from, walk.to, kindName(walk.kind))}</h3>
      <ol className="pdg-walk" aria-label={T('从 {#0} 沿后支配树往上走', walk.to)}>
        {walk.visited.map((block) => <li key={block}><code>{block}</code></li>)}
        <li className="stop"><code>{walk.stop ?? 'Exit'}</code> {T('（{#0} 的直接后支配者，停）', walk.from)}</li>
      </ol>
      <div className="table-scroll" tabIndex={0} aria-label={T('各块的控制依赖，可横向滚动')}>
        <table className="loopopt-table pdg-table">
          <thead><tr><th>{T('块')}</th><th>{T('控制依赖于')}</th></tr></thead>
          <tbody>
            {analysis.graph.blocks.filter((block) => block.id !== 'Exit').map((block) => (
              <tr key={block.id} className={walk.visited.includes(block.id) ? 'current' : ''}>
                <td><code>{block.id}</code></td><td>{control[block.id].join(T('、')) || T('入口（Entry）')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function StatementTable({ analysis, slice }: { analysis: PdgAnalysis; slice?: ProgramSlice }) {
  const line = (index: number) => analysis.statements[index].line;
  return (
    <section className="loopopt-card" aria-label={T('依赖图的节点')}>
      <h3>{T('依赖图的节点：每条语句一个')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('依赖图的节点，可横向滚动')}>
        <table className="loopopt-table pdg-table">
          <thead><tr><th>{T('行')}</th><th>{T('语句')}</th><th>{T('所在块')}</th><th>{T('控制依赖于')}</th><th>{T('读到的值来自')}</th></tr></thead>
          <tbody>
            {analysis.statements.map((stmt, index) => {
              const incoming = analysis.data.filter((item) => item.to === index);
              const names = [...new Set(incoming.map((item) => item.variable))];
              return (
                <tr key={stmt.nodeId} className={slice ? (slice.statements.includes(index) ? 'pdg-kept' : 'pdg-dropped') : ''}>
                  <td>{stmt.line}</td><td><code>{stmt.source}</code></td><td><code>{stmt.block}</code></td>
                  <td>{stmt.control.map((item) => T('第 {#0} 行的 {#1} 边', line(item.statement), kindName(item.kind))).join(T('、')) || T('入口（Entry）')}</td>
                  <td>{names.map((name) => T('{#0} ← 第 {#1} 行', name, incoming.filter((item) => item.variable === name).map((item) => line(item.from)).join(T('、')))).join(T('；')) || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DataTable({ analysis }: { analysis: PdgAnalysis }) {
  const stmt = (index: number) => analysis.statements[index];
  return (
    <section className="loopopt-card" aria-label={T('数据依赖')}>
      <h3>{T('数据依赖：{#0} 条', analysis.data.length)}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('数据依赖，可横向滚动')}>
        <table className="loopopt-table pdg-table">
          <thead><tr><th>{T('定义所在的语句')}</th><th>{T('变量')}</th><th>{T('读它的语句')}</th><th>{T('经回边')}</th></tr></thead>
          <tbody>
            {analysis.data.map((item) => (
              <tr key={`${item.from}-${item.to}-${item.variable}`}>
                <td>{T('第 {#0} 行', stmt(item.from).line)} <code>{stmt(item.from).source}</code></td>
                <td><code>{item.variable}</code></td>
                <td>{T('第 {#0} 行', stmt(item.to).line)} <code>{stmt(item.to).source}</code></td>
                <td>{item.backward ? T('是') : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const ROW = 34, BOX_H = 24, INDENT = 22, LEFT = 28, RIGHT = 330, LANE = 13;

type Arc = { from: number; to: number; lo: number; hi: number; lane: number };

/** One vertical lane per data arc: shorter arcs go first, so an arc that spans another sits outside it. */
function laneArcs(data: PdgAnalysis['data']) {
  const arcs = new Map<string, Arc>();
  for (const item of data)
    arcs.set(`${item.from}-${item.to}`, { from: item.from, to: item.to, lo: Math.min(item.from, item.to), hi: Math.max(item.from, item.to), lane: 1 });
  const placed: Arc[] = [];
  for (const arc of [...arcs.values()].sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.lo - b.lo)) {
    for (const other of placed) if (arc.lo <= other.hi && other.lo <= arc.hi) arc.lane = Math.max(arc.lane, other.lane + 1);
    placed.push(arc);
  }
  return placed;
}

function PdgGraph({ analysis, slice }: { analysis: PdgAnalysis; slice?: ProgramSlice }) {
  const statements = analysis.statements;
  const kept = new Set(slice?.statements ?? statements.map((_, index) => index));
  const y = (row: number) => 14 + row * ROW + BOX_H / 2;
  const left = (index: number) => LEFT + (index < 0 ? 0 : statements[index].depth + 1) * INDENT;
  const on = (...indices: number[]) => !slice || indices.every((index) => index < 0 || kept.has(index));
  // Faded arcs first, so the arcs of a slice are drawn on top where they share a stretch.
  const arcs = laneArcs(analysis.data).sort((a, b) => Number(on(a.from, a.to)) - Number(on(b.from, b.to)));
  // Each statement writes one variable; it is written once at the end of its box instead of on every arc.
  const writes = new Map<number, string[]>();
  for (const item of analysis.data) {
    const names = writes.get(item.from) ?? [];
    if (!names.includes(item.variable)) names.push(item.variable);
    writes.set(item.from, names);
  }
  const width = RIGHT + 24 + Math.max(1, ...arcs.map((arc) => arc.lane)) * LANE;
  const height = y(statements.length) + BOX_H / 2 + 14;
  const tag = (index: number) => writes.get(index)?.join(', ') ?? '';
  const chars = (index: number) => Math.max(6, Math.floor((RIGHT - left(index) - 14) / 7) - (tag(index) ? tag(index).length + 1 : 0));
  const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
  const controls = statements.flatMap((stmt, index) =>
    (stmt.control.length ? stmt.control : [{ statement: -1, kind: 'next' as const }]).map((parent) => ({ index, ...parent })));
  const marker = 'pdg-arrow', dataMarker = 'pdg-arrow-data';
  return (
    <div className="pdg-graph-scroll" tabIndex={0} aria-label={T('程序依赖图，可在图内滚动')}>
      <svg className="pdg-graph" width={width} height={height} role="img"
        aria-label={T('程序依赖图：{#0} 个语句节点和入口，控制依赖边 {#1} 条，数据依赖边 {#2} 条', statements.length, controls.length, analysis.data.length)}>
        <defs>
          <marker id={marker} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
          </marker>
          <marker id={dataMarker} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
          </marker>
        </defs>
        {controls.map(({ index, statement, kind }) => {
          const cy = y(index + 1), cx = left(index);
          const active = on(index, statement);
          if (statement === index) {
            return (
              <g key={`c-${index}-self`} className={`pdg-control ${active ? '' : 'off'}`}>
                <path d={`M ${cx} ${cy - 6} C ${cx - 14} ${cy - 16}, ${cx - 14} ${cy + 16}, ${cx} ${cy + 6}`} markerEnd={`url(#${marker})`} />
                <text x={cx - 17} y={cy + 3} textAnchor="end">T</text>
              </g>
            );
          }
          const px = left(statement) + 10, py = y(statement + 1) + BOX_H / 2;
          return (
            <g key={`c-${index}-${statement}-${kind}`} className={`pdg-control ${active ? '' : 'off'}`}>
              <path d={`M ${px} ${py} V ${cy} H ${cx}`} markerEnd={`url(#${marker})`} />
              {(kind === 'true' || kind === 'false') && <text x={px + 4} y={cy - 4}>{kind === 'true' ? 'T' : 'F'}</text>}
            </g>
          );
        })}
        {arcs.map((arc) => {
          // Leave the definition just below the middle of its box, enter the reader just above.
          const y1 = y(arc.from + 1) + 4, y2 = y(arc.to + 1) - 4, x = RIGHT + 8 + arc.lane * LANE;
          const dir = y2 > y1 ? 1 : -1, r = 4;
          const path = `M ${RIGHT} ${y1} H ${x - r} Q ${x} ${y1} ${x} ${y1 + dir * r} V ${y2 - dir * r} Q ${x} ${y2} ${x - r} ${y2} H ${RIGHT + 1}`;
          return (
            <g key={`d-${arc.from}-${arc.to}`} className={`pdg-data ${on(arc.from, arc.to) ? '' : 'off'}`}>
              <path d={path} markerEnd={`url(#${dataMarker})`} />
            </g>
          );
        })}
        <g className="pdg-node entry">
          <rect x={left(-1)} y={y(0) - BOX_H / 2} width={70} height={BOX_H} rx={6} />
          <text x={left(-1) + 8} y={y(0) + 4}>Entry</text>
        </g>
        {statements.map((stmt, index) => {
          const x = left(index), cy = y(index + 1);
          const state = !slice ? '' : index === slice.criterion ? 'criterion' : kept.has(index) ? 'kept' : 'off';
          return (
            <g key={stmt.nodeId} className={`pdg-node ${stmt.kind} ${state}`}>
              <rect x={x} y={cy - BOX_H / 2} width={RIGHT - x} height={BOX_H} rx={6} />
              <text x={x + 7} y={cy + 4}>
                {clip(`${stmt.line}  ${stmt.source}`, chars(index))}
                <title>{T('第 {#0} 行 {#1}', stmt.line, stmt.source)}</title>
              </text>
              {tag(index) && <text className="pdg-writes" x={RIGHT - 7} y={cy + 4} textAnchor="end">{tag(index)}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function GraphCard({ analysis, slice }: { analysis: PdgAnalysis; slice?: ProgramSlice }) {
  return (
    <section className="loopopt-card" aria-label={T('程序依赖图')}>
      <h3>{slice ? T('程序依赖图上的切片') : T('程序依赖图')}</h3>
      <PdgGraph analysis={analysis} slice={slice} />
      <p className="figure-caption">{T('左边的折线是控制依赖：从入口、if 或 while 指向受它控制的语句，T 和 F 表示条件为真、为假的那条边。右边的虚线是数据依赖：从定义所在的语句指向读它的语句，每条各占一道，跨得越远的越靠外；语句框右端的橙色名字是它写的变量。')}</p>
      {slice && <p className="figure-caption">{T('切片里的语句加深显示，准则描了粗边，删掉的语句和与它们相连的边变淡。')}</p>}
    </section>
  );
}

function reasonText(analysis: PdgAnalysis, reason: SliceReason) {
  const line = (index: number) => analysis.statements[index].line;
  return reason.why === 'criterion' ? T('准则')
    : reason.why === 'data' ? T('第 {#0} 行读它写的 {#1}', line(reason.reader), reason.variable)
    : T('第 {#0} 行控制依赖于它的 {#1} 边', line(reason.dependent), kindName(reason.kind));
}

function SliceCard({ result, analysis, slice }: { result: Compilation; analysis: PdgAnalysis; slice: ProgramSlice }) {
  const criterion = analysis.statements[slice.criterion];
  const baseline = result.baseline!;
  const rows: [string, number, Value[], string][] = [
    [T('原程序（只看这条 print）'), executedCount(baseline), slice.expected, stopText(baseline)],
    [T('切片'), slice.executed, slice.execution.output, stopText(slice.execution)],
  ];
  return (
    <>
      <section className="loopopt-card" aria-label={T('切片')}>
        <h3>{T('以第 {#0} 行的 {#1} 为准则：留下 {#2} / {#3} 条语句', criterion.line, criterion.source, slice.statements.length, analysis.statements.length)}</h3>
        <div className="pdg-slice-layout">
          <div>
            <h4>{T('为什么进入切片（按倒着走的顺序）')}</h4>
            <div className="table-scroll" tabIndex={0} aria-label={T('进入切片的原因，可横向滚动')}>
              <table className="loopopt-table pdg-table">
                <thead><tr><th>{T('行')}</th><th>{T('语句')}</th><th>{T('原因')}</th></tr></thead>
                <tbody>
                  {slice.reasons.map((reason) => (
                    <tr key={reason.statement}>
                      <td>{analysis.statements[reason.statement].line}</td>
                      <td><code>{analysis.statements[reason.statement].source}</code></td>
                      <td className="pdg-wrap">{reasonText(analysis, reason)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <h4>{T('切片的三地址代码')}</h4>
            <div className="code-rows loopopt-rows pdg-listing" role="list" aria-label={T('切片的三地址代码')}>
              {slice.ir.map((instruction, at) => (
                <div key={at} role="listitem" className="code-row">
                  <span>{slice.origin[at]}</span>
                  <code>{instructionText(instruction)}</code>
                </div>
              ))}
            </div>
            <p className="figure-caption">{T('左边的编号是指令在原来三地址代码里的位置。删掉的 if 或 while 连同它的标签和跳转一起删掉。')}</p>
          </div>
        </div>
      </section>
      <section className="loopopt-card loopopt-equivalence" aria-label={T('切片的执行对照')}>
        <h3>{slice.outcome === 'same' ? T('切片的输出和原程序里这条 print 一致')
          : slice.outcome === 'unknown' ? T('原程序没有正常结束，只能并排列出') : T('发现行为差异')}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('切片的执行对照，可横向滚动')}>
          <table className="loopopt-table">
            <thead><tr><th>{T('程序')}</th><th>{T('执行的字节码')}</th><th>{T('这条 print 的输出（最后 30 项）')}</th><th>{T('停止状态')}</th></tr></thead>
            <tbody>
              {rows.map(([name, executed, output, stop]) => (
                <tr key={name}><td>{name}</td><td>{executed}</td><td><code>{output.slice(-30).join(', ') || '—'}</code></td><td>{stop}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Summary({ analysis }: { analysis: PdgAnalysis }) {
  const dependent = analysis.statements.filter((stmt) => stmt.control.length).length;
  return (
    <section className="loopopt-card" aria-label={T('小结')}>
      <h3>{T('小结')}</h3>
      <dl className="pdg-summary">
        <dt>{T('后支配')}</dt>
        <dd>{T('{#0} 个基本块加 Exit，{#1} 轮后不再变化', analysis.graph.blocks.length - 1, analysis.passes)}</dd>
        <dt>{T('控制依赖')}</dt>
        <dd>{T('{#0} 条边决定了别的块会不会执行；{#1} 条语句受 if 或 while 控制，{#2} 条只依赖入口', analysis.walks.length, dependent, analysis.statements.length - dependent)}</dd>
        <dt>{T('数据依赖')}</dt>
        <dd>{T('{#0} 条，其中 {#1} 条经回边', analysis.data.length, analysis.data.filter((item) => item.backward).length)}</dd>
        <dt>{T('切片')}</dt>
        <dd>
          {analysis.slices.length ? (
            <ul>
              {analysis.slices.map((slice) => {
                const stmt = analysis.statements[slice.criterion];
                return (
                  <li key={slice.criterion}>
                    {T('第 {#0} 行 {#1}：留下 {#2} / {#3} 条语句，{#4}', stmt.line, stmt.source, slice.statements.length, analysis.statements.length,
                      slice.outcome === 'same' ? T('输出一致') : slice.outcome === 'unknown' ? T('原程序没有正常结束，无法核对') : T('输出不同'))}
                  </li>
                );
              })}
            </ul>
          ) : T('这段程序没有 print。')}
        </dd>
      </dl>
    </section>
  );
}

export function PdgView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.pdg!;
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const phase = phaseOf(frame.kind);
  const slice = frame.kind === 'slice' ? analysis.slices[frame.slice] : undefined;
  const final = setsAfter(analysis, analysis.postdomSteps.length);
  return (
    <div className="loopopt-view pdg-view">
      <ol className="g-phases pdg-phases" aria-label={T('这一页的几个阶段')}>
        {phaseNames().map((name, index) => (
          <li key={name} className={index === phase ? 'current' : ''} aria-current={index === phase ? 'step' : undefined}>{name}</li>
        ))}
      </ol>
      <div className="loopopt-status" role="status">
        <strong>{phaseNames()[phase]}</strong>
        <span>{T('{#0} 个基本块 · {#1} 条语句 · 数据依赖 {#2} 条 · {#3} 条 print', analysis.graph.blocks.length - 1, analysis.statements.length, analysis.data.length, analysis.prints.length)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'postdom' && <PostdomStepCard analysis={analysis} index={frame.step} />}
      {(frame.kind === 'cfg' || frame.kind === 'postdom') && (
        <BlockTable analysis={analysis} state={setsAfter(analysis, frame.kind === 'cfg' ? 0 : frame.step + 1)}
          current={frame.kind === 'postdom' ? analysis.postdomSteps[frame.step].block : undefined} final={false} />
      )}
      {frame.kind === 'postdom-done' && <BlockTable analysis={analysis} state={final} final />}
      {frame.kind === 'control' && <WalkCard analysis={analysis} index={frame.walk} />}
      {frame.kind === 'control' && <BlockTable analysis={analysis} state={final} final />}
      {frame.kind === 'control-done' && <StatementTable analysis={analysis} />}
      {frame.kind === 'data' && <DataTable analysis={analysis} />}
      {frame.kind === 'pdg' && (
        <>
          <GraphCard analysis={analysis} />
          <StatementTable analysis={analysis} />
        </>
      )}
      {slice && (
        <>
          <GraphCard analysis={analysis} slice={slice} />
          <SliceCard result={result} analysis={analysis} slice={slice} />
        </>
      )}
      {frame.kind === 'complete' && (
        <>
          <Summary analysis={analysis} />
          <GraphCard analysis={analysis} />
        </>
      )}
    </div>
  );
}
