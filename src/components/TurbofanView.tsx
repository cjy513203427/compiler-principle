import { useState } from 'react';
import { tfCallText, tfHintText, tfSame, tfSiteText, type TfAnalysis, type TfCallRun, type TfFrame, type TfSeen } from '../compiler/turbofan';
import { tfLabel, tfLevel, tfSequence, tfTypeText, type TfGraph, type TfLevel, type TfNeed, type TfNode, type TfRep } from '../compiler/turbograph';
import { tfText, type TfValue } from '../compiler/turbolang';
import { tmIsFree, tmShow, TM_LIBRARY, type TmCode, type TmCount, type TmNode } from '../compiler/turbomachine';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-turbofan.css';

function phaseOf(frame: TfFrame): [string, string] {
  switch (frame.kind) {
    case 'feedback': return [T('解释执行，收集反馈'), 'Ignition'];
    case 'build': return [T('建图'), 'BytecodeGraphBuilder'];
    case 'typed': return [T('推类型，换成更具体的节点'), 'TypedLowering'];
    case 'needs': return [T('选存法'), 'SimplifiedLowering'];
    case 'lowered': return [T('降到机器层，插入转换和检查'), 'SimplifiedLowering'];
    case 'generic': return [T('调用内置函数，去掉重复'), 'GenericLowering'];
    case 'machine': return [T('展开成机器操作'), 'EffectLinearization'];
    case 'builtin': return [T('内置函数'), 'CodeStubAssembler'];
    case 'call': return [T('运行'), frame.run.deopt ? 'Deoptimizer' : frame.run.optimized ? 'TurboFan' : 'Ignition'];
    case 'complete': return [T('各层对照'), ''];
  }
}
const LEVELS: Record<TfLevel, string> = { shared: T('各层共用'), js: T('JavaScript 层'), middle: T('中间层'), machine: T('机器层') };
const REPS: Record<TfRep, string> = { tagged: T('标记值'), smi: 'Smi', pointer: T('指针'), word32: T('32 位整数'), float64: T('浮点数'), bit: T('真假') };
const NEEDS: Record<TfNeed, string> = { nothing: T('没有人用'), word32: T('只用低 32 位'), number: T('当数字用'), all: T('全部') };

/* ----------------------------------------------------------------- picture */

const [ROW, HIGH, LETTER, GAP] = [74, 40, 6.7, 22];
interface Spot { key: string; node?: TfNode; row: number; x: number; width: number; lines: string[]; above: Spot[] }
const isConstant = (node: TfNode) => /Constant$/.test(node.op);
/** What stands in a user of the node: constants are written out. */
const refer = (graph: TfGraph, id: number) => { const node = graph.nodes.get(id)!; return !isConstant(node) ? `#${id}` : typeof node.value === 'number' ? tfText(node.value) : JSON.stringify(node.value); };

/** Rows from the parameters down to the result; an edge over several rows gets a bend in each of them. */
function layOut(graph: TfGraph): { rows: Spot[][]; width: number } {
  const rows: Spot[][] = [];
  const spots = new Map<number, Spot>();
  const put = (row: number, spot: Omit<Spot, 'row' | 'x' | 'above'>): Spot => { const made = { ...spot, row, x: 0, above: [] }; (rows[row] ??= []).push(made); return made; };
  const link = (to: Spot, from: Spot) => {
    let upper = from;
    for (let row = from.row + 1; row < to.row; row++) { const bend = put(row, { key: `${from.key}-${to.key}-${row}`, width: 6, lines: [] }); bend.above.push(upper); upper = bend; }
    to.above.push(upper);
  };
  const size = (lines: string[]) => Math.max(...lines.map((line) => line.length)) * LETTER + 18;
  for (const node of tfSequence(graph)) {
    if (isConstant(node)) continue;
    const inputs = node.inputs.filter((id) => spots.has(id));
    const row = node.op === 'Parameter' ? 0 : 1 + Math.max(0, ...inputs.map((id) => spots.get(id)!.row));
    const lines = [tfLabel(node), `#${node.id}${node.inputs.length ? ` (${node.inputs.map((id) => refer(graph, id)).join(', ')})` : ''}`];
    const spot = put(row, { key: `n${node.id}`, node, width: size(lines), lines });
    spots.set(node.id, spot);
    [...new Set(inputs)].forEach((id) => link(spot, spots.get(id)!));
  }
  const last = spots.get(graph.result);
  const lines = ['Return', refer(graph, graph.result)];
  const end = put(rows.length, { key: 'return', width: size(lines), lines });
  if (last) link(end, last);

  const below = new Map<Spot, Spot[]>();
  for (const spot of rows.flat()) for (const upper of spot.above) below.set(upper, [...(below.get(upper) ?? []), spot]);
  const middle = (spot: Spot) => spot.x + spot.width / 2;
  const near = (list: Spot[], spot: Spot) => (list.length ? list.reduce((sum, item) => sum + middle(item), 0) / list.length : middle(spot));
  const pack = (row: Spot[]) => { let x = 0; for (const spot of row) { spot.x = x; x += spot.width + GAP; } };
  rows.forEach(pack);
  // Order every row by the middle of its neighbours, first from above, then from below.
  // The order with the fewest crossings is kept.
  const crossings = () => rows.reduce((sum, row) => {
    const edges = row.flatMap((spot) => spot.above.map((upper) => [middle(upper), middle(spot)]));
    return sum + edges.reduce((total, [a, b], index) => total + edges.slice(0, index).filter(([c, d]) => (a - c) * (b - d) < 0).length, 0);
  }, 0);
  let best = { count: crossings(), order: rows.map((row) => [...row]) };
  for (let turn = 0; turn < 16 && best.count; turn++) {
    for (const row of turn % 2 ? [...rows].reverse() : rows) {
      const goal = new Map(row.map((spot) => [spot, near(turn % 2 ? below.get(spot) ?? [] : spot.above, spot)]));
      row.sort((a, b) => goal.get(a)! - goal.get(b)!);
      pack(row);
    }
    const count = crossings();
    if (count < best.count) best = { count, order: rows.map((row) => [...row]) };
  }
  best.order.forEach((row, index) => { rows[index] = row; pack(row); });
  // Then move the boxes towards their neighbours without changing the order; boxes that would overlap share the difference.
  for (let turn = 0; turn < 60; turn++) for (const row of turn % 2 ? [...rows].reverse() : rows) {
    let offset = 0;
    const groups: { sum: number; count: number }[] = [];
    const offsets = row.map((spot) => { const mine = offset; offset += spot.width + GAP; return mine; });
    row.forEach((spot, index) => {
      groups.push({ sum: near([...spot.above, ...(below.get(spot) ?? [])], spot) - spot.width / 2 - offsets[index], count: 1 });
      while (groups.length > 1 && groups.at(-2)!.sum / groups.at(-2)!.count > groups.at(-1)!.sum / groups.at(-1)!.count) { const last = groups.pop()!; groups.at(-1)!.sum += last.sum; groups.at(-1)!.count += last.count; }
    });
    let index = 0;
    for (const group of groups) for (let member = 0; member < group.count; member++) { row[index].x = group.sum / group.count + offsets[index]; index++; }
  }
  const left = Math.min(...rows.flat().map((spot) => spot.x));
  rows.flat().forEach((spot) => { spot.x += 12 - left; });
  return { rows, width: Math.max(...rows.flat().map((spot) => spot.x + spot.width)) + 12 };
}
function Picture({ graph, marked }: { graph: TfGraph; marked: number[] }) {
  const { rows, width } = layOut(graph);
  const y = (row: number) => 10 + row * ROW;
  const spots = rows.flat();
  const nodes = spots.filter((spot) => spot.lines.length);
  const order = graph.order.filter((id) => graph.nodes.has(id));
  const levels = (['shared', 'js', 'middle', 'machine'] as TfLevel[]).filter((level) => nodes.some((spot) => spot.node && tfLevel(spot.node.op) === level));
  const title = T('节点图');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ul className="tf-legend">{levels.map((level) => <li key={level}><i className={level} />{LEVELS[level]}</li>)}</ul>
      <div className="tf-scroll" tabIndex={0} aria-label={T('节点图，可在图内滚动')}>
        <svg className="tf-graph" width={width} height={rows.length * ROW - ROW + HIGH + 20} role="img" aria-label={T('从参数到 Return 的 {#0} 个节点', nodes.length)}>
          <defs>
            <marker id="tf-arrow" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" /></marker>
          </defs>
          {spots.flatMap((spot) => spot.above.map((upper) => {
            const [x1, x2] = [upper.x + upper.width / 2, spot.x + spot.width / 2];
            const [y1, y2] = [y(upper.row) + HIGH, y(spot.row)];
            const half = (y2 - y1) / 2;
            // Past the boxes of a row an edge runs straight down.
            return <path key={`${upper.key}>${spot.key}`} className="tf-edge" d={`M ${x1} ${y1} C ${x1} ${y1 + half}, ${x2} ${y2 - half}, ${x2} ${y2 - (spot.lines.length ? 1 : 0)}${spot.lines.length ? '' : ` V ${y2 + HIGH}`}`} markerEnd={spot.lines.length ? 'url(#tf-arrow)' : undefined} />;
          }))}
          {nodes.map((spot) => (
            <g key={spot.key} className={`tf-box ${spot.node ? tfLevel(spot.node.op) : 'shared'}${spot.node && marked.includes(spot.node.id) ? ' marked' : ''}`}>
              <rect x={spot.x} y={y(spot.row)} width={spot.width} height={HIGH} rx={5} />
              {spot.lines.map((line, index) => <text key={index} x={spot.x + 9} y={y(spot.row) + 16 + index * 15} className={index ? 'tf-small' : undefined}>{line}</text>)}
              {spot.node && order.includes(spot.node.id) && order.length > 1 && <><circle cx={spot.x + spot.width} cy={y(spot.row)} r={8} /><text className="tf-turn" x={spot.x + spot.width} y={y(spot.row) + 3.5}>{order.indexOf(spot.node.id) + 1}</text></>}
            </g>
          ))}
        </svg>
      </div>
      <p className="figure-caption">{sentences([
        T('参数在上，结果在下，箭头从输入指向使用者；常数直接写在使用者里。'),
        order.length > 1 && T('右上角有号码的节点可能逆优化或者调用别的代码，要按这个次序执行。'),
        marked.length > 0 && T('粗边框的节点是这一步换上去的。'),
      ])}</p>
    </section>
  );
}

/* ------------------------------------------------------------------ tables */

function Table({ title, note, heads, rows }: { title: string; note?: string; heads: string[]; rows: { key: string | number; cells: React.ReactNode[]; current?: boolean }[] }) {
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
        <table className="loopopt-table tf-table">
          <thead><tr>{heads.map((head) => <th key={head}>{head}</th>)}</tr></thead>
          <tbody>{rows.map((row) => <tr key={row.key} className={row.current ? 'current' : undefined}>{row.cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {note && <p className="figure-caption">{note}</p>}
    </section>
  );
}
const held = (item?: { value: TfValue; heap: boolean }) => (item ? <><code>{tfText(item.value)}</code>{typeof item.value === 'number' && <small>{item.heap ? 'HeapNumber' : 'Smi'}</small>}</> : '—');
function SeenTable({ analysis, seen, from = 0, feedback }: { analysis: TfAnalysis; seen: TfSeen[]; from?: number; feedback: boolean }) {
  return (
    <Table title={feedback ? T('每个运算看到了什么') : T('解释器算的运算')} heads={[T('运算'), T('左'), T('右'), T('结果'), ...(feedback ? [T('这一次'), T('合起来')] : [])]}
      rows={seen.filter((item) => item.site >= from).map((item) => ({
        key: item.site, current: feedback && item.before !== item.after,
        cells: [<code key="t">{tfSiteText(analysis.source, analysis.sites[item.site])}</code>, held(item.left), held(item.right), held(item.result), ...(feedback ? [item.hint, <>{item.after}<small>{tfHintText(item.after)}</small></>] : [])],
      }))}
      note={feedback ? T('反馈只会变宽，不会变窄。编译器按最后一列决定推测什么。') : undefined} />
  );
}
function costs(rows: [string, TmCount][]) {
  return rows.map(([name, count], index) => ({ key: index, cells: [name, count.nodes, count.loads, count.allocations, count.calls] }));
}
const COST_HEADS = [T('做法'), T('机器操作'), T('读内存'), T('新建了几个对象'), T('调用次数')];

/* -------------------------------------------------------------------- code */

const refers = (code: TmCode, id: number): string => {
  const node = code.nodes.get(id)!;
  if (node.op === 'Parameter') return T('参数 {#0}', String(node.value));
  if (node.op === 'MapConstant') return 'map HeapNumber';
  return node.op === 'Constant' ? (typeof node.value === 'bigint' ? String(node.value) : tfText(node.value as TfValue)) : `m${id}`;
};
const operation = (code: TmCode, node: TmNode) => `${node.op}${node.value !== undefined ? `[${String(node.value)}]` : ''}(${node.inputs.map((id) => refers(code, id)).join(', ')})`;
function CodeCard({ title, code, run, origin }: { title: string; code: TmCode; run?: NonNullable<TfCallRun['optimized']>; origin?: (node: TmNode) => string }) {
  const stop = run && run.run.end.kind !== 'value' ? run.run.end.node : undefined;
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ol className="tf-blocks" tabIndex={0} aria-label={T('{#0}，可滚动', title)}>
        {code.blocks.map((block) => {
          const ran = !run || run.run.path.includes(block.id);
          const end = block.end!;
          let before = '';
          let stopped = false;
          return (
            <li key={block.id} className={ran ? undefined : 'tf-idle'}>
              <b>B{block.id}{!ran && <small>{T('没有执行')}</small>}</b>
              <div>
                {block.nodes.map((id) => {
                  const node = code.nodes.get(id)!;
                  const from = origin?.(node) ?? '';
                  const head = from && from !== before ? from : '';
                  before = from;
                  const value = run && ran && !stopped ? tmShow(node, run.run.values.get(id), run.heap) : '';
                  const here = id === stop;
                  if (here) stopped = true;
                  return (
                    <div key={id} className="tf-line">
                      {head && <em>{head}</em>}
                      <code className={here ? 'tf-stop' : tmIsFree(node.op) ? 'tf-free' : undefined}>{node.rep === 'none' ? '' : `m${id} = `}{operation(code, node)}{value && <span>→ {value}</span>}{here && <span>{T('在这里停下')}</span>}</code>
                    </div>
                  );
                })}
                <code className="tf-end">{end.kind === 'goto' ? `goto B${end.to}` : end.kind === 'return' ? `return ${refers(code, end.value)}` : T('如果 {#0}：B{#1}，否则：B{#2}', refers(code, end.condition), end.yes, end.no)}</code>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="figure-caption">{T('灰色的行不占指令：换个名字看同一个寄存器，或者取出结果的一半。')}</p>
    </section>
  );
}
function BuiltinCards({ analysis, name }: { analysis: TfAnalysis; name: string }) {
  const [picked, setPicked] = useState(name);
  const builtin = analysis.library.find((item) => item.name === picked) ?? analysis.library[0];
  const title = T('内置函数 {#0}', builtin.name);
  const origin = (node: TmNode) => (node.at ? builtinText(builtin.text, builtin.own ? builtin.source.start : 0, node.at) : '');
  return (
    <>
      {analysis.library.length > 1 && (
        <label className="tf-pick">
          <span>{T('查看哪个内置函数')}</span>
          <select value={builtin.name} onChange={(event) => setPicked(event.target.value)}>{analysis.library.map((item) => <option key={item.name}>{item.name}</option>)}</select>
        </label>
      )}
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        <pre className="tf-source" tabIndex={0} aria-label={T('{#0} 的源代码', builtin.name)}>{builtin.text}</pre>
        <p className="figure-caption">{builtin.own ? T('这是程序里自己写的一份，解释器和编译出来的代码都用它。') : T('这是本页自带的一份。把它抄进程序里就能改。')}</p>
      </section>
      <CodeCard key={builtin.name} title={T('{#0} 的机器操作', builtin.name)} code={builtin.code} origin={origin} />
      {builtin.own && TM_LIBRARY[builtin.name] && <details className="loopopt-card tf-details"><summary>{T('本页自带的 {#0}', builtin.name)}</summary><pre className="tf-source" tabIndex={0}>{TM_LIBRARY[builtin.name]}</pre></details>}
    </>
  );
}
const builtinText = (text: string, start: number, at: { start: number; end: number }) => { const part = text.slice(at.start - start, at.end - start).replace(/\s+/g, ' ').replaceAll('( ', '('); return part.length > 60 ? `${part.slice(0, 58)}…` : part; };

/* ------------------------------------------------------------------- calls */

function CallCards({ analysis, run }: { analysis: TfAnalysis; run: TfCallRun }) {
  const text = tfCallText(analysis.fn, run.args);
  const origin = (node: TmNode) => (node.from === undefined ? '' : `#${node.from} ${tfLabel(analysis.final.nodes.get(node.from)!)}`);
  return (
    <>
      <Table title={T('{#0} 花了多少', text)} heads={COST_HEADS} rows={costs([[run.deopt ? T('编译出来的代码，加上退回以后的解释器') : run.optimized ? T('编译出来的代码') : T('解释器'), run.count], [T('一直用内置函数'), run.plain]])}
        note={T('调用别的内置函数或者运行时只算一个操作，里面做了什么没有算；解释器取字节码、跳转和记录反馈也没有算。')} />
      {run.optimized && <CodeCard title={T('{#0} 执行的代码', text)} code={analysis.code} run={run.optimized} origin={origin} />}
      {run.interpreted && <SeenTable analysis={analysis} seen={run.interpreted.seen} from={run.deopt?.resume} feedback={false} />}
    </>
  );
}
function verdict(run: { value?: TfValue; crash?: string; expected: TfValue }) {
  const right = !run.crash && tfSame(run.value!, run.expected);
  return <span className={right ? 'loopopt-yes' : 'tf-wrong'}>{run.crash ? T('读错了内存') : right ? T('一样') : T('应该是 {#0}', tfText(run.expected))}</span>;
}
function Complete({ analysis }: { analysis: TfAnalysis }) {
  const [picked, setPicked] = useState(0);
  const names = (list: string[]) => (list.length ? <ul className="tf-names">{list.map((name, index) => <li key={index}><code>{name}</code></li>)}</ul> : T('没有了'));
  return (
    <>
      <section className="loopopt-card" aria-label={T('每个运算在各层变成什么')}>
        <h3>{T('每个运算在各层变成什么')}</h3>
        <ol className="tf-levels">
          {analysis.levels.map((item) => (
            <li key={item.site}>
              <strong><code>{tfSiteText(analysis.source, analysis.sites[item.site])}</code><small>{item.hint}</small></strong>
              <dl>
                <dt>{T('建图')}</dt><dd>{names(item.built ? [item.built] : [])}</dd>
                <dt>{T('推完类型')}</dt><dd>{names(item.typed)}</dd>
                <dt>{T('降到机器层')}</dt><dd>{names(item.lowered)}</dd>
                <dt>{T('展开以后')}</dt><dd>{T('{#0} 个机器操作', item.machine)}</dd>
              </dl>
            </li>
          ))}
        </ol>
        <p className="figure-caption">{T('“没有了”是指这个运算的结果没有人用，或者和别的节点合并了。')}</p>
      </section>
      <Table title={T('编译以后的每次调用')} heads={[T('哪次调用'), T('结果'), T('和 JavaScript'), T('谁算的'), T('机器操作'), T('一直用内置函数')]}
        rows={analysis.calls.map((run) => ({ key: run.call, cells: [<code key="t">{tfCallText(analysis.fn, run.args)}</code>, run.crash ? '—' : <code key="v">{tfText(run.value!)}</code>, verdict(run), run.deopt ? T('逆优化：{#0}', run.deopt.reason) : run.optimized ? T('编译出来的代码') : T('解释器'), run.count.nodes, run.plain.nodes] }))}
        note={T('逆优化的那一次要算两段：编译出来的代码算到一半作废，解释器再接着算。真的 V8 以后会带着新的反馈再编译一次，这一页不再编译。')} />
      {analysis.calls.length > 1 && (
        <label className="tf-pick">
          <span>{T('查看哪一次调用')}</span>
          <select value={picked} onChange={(event) => setPicked(Number(event.target.value))}>{analysis.calls.map((run) => <option key={run.call} value={run.call}>{tfCallText(analysis.fn, run.args)}</option>)}</select>
        </label>
      )}
      <CallCards key={picked} analysis={analysis} run={analysis.calls[picked]} />
    </>
  );
}

const nodeText = (graph: TfGraph, id: number) => { const node = graph.nodes.get(id); return node ? isConstant(node) ? refer(graph, id) : `#${id} ${tfLabel(node)}` : `#${id}`; };
function Merged({ graph, merged }: { graph: TfGraph; merged: { kept: number; gone: TfNode }[] }) {
  const title = T('去掉的节点');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ul className="tf-merged">{merged.map(({ kept, gone }, index) => <li key={index}><code>#{gone.id} {tfLabel(gone)}</code> → <code>{nodeText(graph, kept)}</code></li>)}</ul>
    </section>
  );
}
export function TurbofanView({ analysis, step }: { analysis: TfAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [phase, name] = phaseOf(frame);
  const siteOf = (node: TfNode) => (node.site === undefined ? '' : tfSiteText(analysis.source, analysis.sites[node.site]));
  return (
    <div className="loopopt-view tf-view">
      <div className="loopopt-status tf-status" role="status">
        <strong>{phase}</strong>
        <span>{name ? T('V8 里负责这一步的是 {#0}', name) : T('{#0} 个运算 · {#1} 次调用', analysis.sites.length, analysis.warm.length + analysis.calls.length)}</span>
      </div>
      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'feedback' && <SeenTable analysis={analysis} seen={frame.seen} feedback />}
      {(frame.kind === 'build' || frame.kind === 'typed' || frame.kind === 'lowered' || frame.kind === 'generic') && (
        <Picture graph={frame.graph} marked={frame.kind === 'typed' ? frame.rewrites.map((item) => item.node) : frame.kind === 'lowered' ? frame.changed : frame.kind === 'generic' ? frame.calls : []} />
      )}
      {frame.kind === 'typed' && frame.rewrites.length > 0 && (
        <Table title={T('换掉的节点')} heads={[T('原来'), T('换成'), T('为什么')]} rows={frame.rewrites.map((item, index) => ({ key: index, cells: [<code key="b">{item.before}</code>, <code key="a">{nodeText(frame.graph, item.node)}</code>, item.why] }))} />
      )}
      {(frame.kind === 'typed' || frame.kind === 'needs') && (
        <Table title={frame.kind === 'typed' ? T('每个值的类型') : T('每个值怎样存')} heads={frame.kind === 'typed' ? [T('节点'), T('来自'), T('可能是什么')] : [T('节点'), T('可能是什么'), T('用到多少'), T('-0 和 0'), T('存成')]}
          rows={frame.kind === 'typed'
            ? tfSequence(frame.graph).filter((node) => !isConstant(node)).map((node) => ({ key: node.id, cells: [<code key="n">{nodeText(frame.graph, node.id)}</code>, siteOf(node) ? <code key="s">{siteOf(node)}</code> : '—', tfTypeText(node.type!)] }))
            : frame.choices.filter(({ node }) => !isConstant(frame.graph.nodes.get(node)!)).map((item) => ({ key: item.node, cells: [<code key="n">{nodeText(frame.graph, item.node)}</code>, tfTypeText(item.type), NEEDS[item.need], item.need === 'nothing' ? '—' : item.zeros ? T('不分') : T('要分清'), REPS[item.rep]] }))}
          note={frame.kind === 'needs' ? T('这里的类型已经算上了检查：检查通过以后，值一定在这个范围里。') : undefined} />
      )}
      {(frame.kind === 'typed' || frame.kind === 'generic') && frame.merged.length > 0 && <Merged graph={frame.graph} merged={frame.merged} />}
      {frame.kind === 'machine' && <CodeCard title={T('编译出来的代码')} code={frame.code} origin={(node) => (node.from === undefined ? '' : `#${node.from} ${tfLabel(analysis.final.nodes.get(node.from)!)}`)} />}
      {frame.kind === 'builtin' && <BuiltinCards key={frame.name} analysis={analysis} name={frame.name} />}
      {frame.kind === 'call' && <CallCards key={frame.run.call} analysis={analysis} run={frame.run} />}
      {frame.kind === 'complete' && <Complete analysis={analysis} />}
    </div>
  );
}
