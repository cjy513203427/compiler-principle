import { useLayoutEffect, useRef, useState } from 'react';
import { tfAround, tfCallText, tfHintName, tfHintText, tfLeftRight, tfOwner, tfPlainText, tfSame, tfSiteText, tfThingText, type TfAnalysis, type TfCallRun, type TfCompile, type TfDecision, type TfFrame, type TfMade, type TfAsked, type TfReached, type TfRevival, type TfSeen } from '../compiler/turbofan';
import { TF_BARRIERS, tfInside, tfLabel, TF_LEAST, tfLevel, tfOrigin, tfPath, tfSchedule, tfSequence, tfTypeText, type TfBlock, type TfCounter, type TfFate, type TfFeedback, type TfGraph, type TfLevel, type TfNeed, type TfNode, type TfPeeled, type TfRead, type TfRep } from '../compiler/turbograph';
import { tfIsQuiet, tfText, type TfValue } from '../compiler/turbolang';
import { tfArraySize, tfHasRoom, tfIsThing, type TfAccess, type TfFieldRep, type TfMap, type TfPrototype, type TfSlot, type TfThing } from '../compiler/turboshape';
import { tmIsFree, tmShow, TM_LIBRARY, type TmCode, type TmCount, type TmHeap, type TmNode, type TmRun } from '../compiler/turbomachine';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-turbofan.css';

function phaseOf(frame: TfFrame): [string, string] {
  switch (frame.kind) {
    case 'feedback': return [T('解释执行，收集反馈'), 'Ignition'];
    case 'build': return [T('建图'), 'BytecodeGraphBuilder'];
    case 'inline': return [T('把调用换成函数本身'), 'JSInliningHeuristic'];
    case 'access': return [frame.reads.some((read) => read.writes) ? T('按隐藏类读写属性') : T('按隐藏类读属性'), 'JSNativeContextSpecialization'];
    case 'typed': return [T('推类型，换成更具体的节点'), 'TypedLowering'];
    case 'peeled': return [T('剥出循环的第一轮'), 'LoopPeeling'];
    case 'escaped': return [T('省掉没有逃逸的对象'), 'EscapeAnalysis'];
    case 'needs': return [T('选存法'), 'SimplifiedLowering'];
    case 'lowered': return [T('降到机器层，插入转换和检查'), 'SimplifiedLowering'];
    case 'generic': return [T('调用内置函数，去掉重复'), 'GenericLowering'];
    case 'machine': return [T('展开成机器操作'), 'EffectLinearization'];
    case 'kept': return [T('不用重新编译'), ''];
    case 'builtin': return [T('内置函数'), 'CodeStubAssembler'];
    case 'call': return [T('运行'), frame.run.deopt || frame.run.broken ? 'Deoptimizer' : frame.run.optimized ? 'TurboFan' : 'Ignition'];
    case 'complete': return [T('各层对照'), ''];
  }
}
const LEVELS: Record<TfLevel, string> = { shared: T('各层共用'), js: T('JavaScript 层'), middle: T('中间层'), machine: T('机器层') };
const REPS: Record<TfRep, string> = { tagged: T('标记值'), smi: 'Smi', pointer: T('指针'), word32: T('32 位整数'), float64: T('浮点数'), bit: T('真假'), none: T('没有值') };
const NEEDS: Record<TfNeed, string> = { nothing: T('没有人用'), truth: T('只问真假'), word32: T('只用低 32 位'), number: T('当数字用'), all: T('全部') };

/* ----------------------------------------------------------------- picture */

const [ROW, HIGH, LETTER, GAP] = [74, 40, 6.7, 22];
interface Spot { key: string; node?: TfNode; row: number; x: number; width: number; lines: string[]; above: Spot[] }
const isConstant = (node: TfNode) => /Constant$/.test(node.op);
/** Constants are written out where they are used, and some nodes only check or leave. */
const hasValue = (node: TfNode) => !isConstant(node) && !/^(CheckMaps|CheckIf|StoreField|Unreachable|Deoptimize|JSStackCheck|ThrowReferenceErrorIfHole)$/.test(node.op);
/** What stands in a user of the node: constants are written out. */
const refer = (graph: TfGraph, id: number) => { const node = graph.nodes.get(id)!; return !isConstant(node) ? `#${id}` : node.what ? tfLabel(node) : tfText(node.value as TfValue); };

/** Links a box with one further down; an edge over several rows gets a bend in each of them. */
function linker(rows: Spot[][]) {
  const put = (row: number, spot: Omit<Spot, 'row' | 'x' | 'above'>): Spot => { const made = { ...spot, row, x: 0, above: [] }; (rows[row] ??= []).push(made); return made; };
  const link = (to: Spot, from: Spot, name = ''): Spot[] => {
    const way = [from];
    for (let row = from.row + 1; row < to.row; row++) { const bend = put(row, { key: `${from.key}-${to.key}-${row}${name}`, width: 6, lines: [] }); bend.above.push(way.at(-1)!); way.push(bend); }
    to.above.push(way.at(-1)!);
    return [...way, to];
  };
  return { put, link };
}
const middle = (spot: Spot) => spot.x + spot.width / 2;
/** Orders the boxes of every row and moves them close to their neighbours; returns the width. */
function arrange(rows: Spot[][], gap: number): number {
  const below = new Map<Spot, Spot[]>();
  for (const spot of rows.flat()) for (const upper of spot.above) below.set(upper, [...(below.get(upper) ?? []), spot]);
  const near = (list: Spot[], spot: Spot) => (list.length ? list.reduce((sum, item) => sum + middle(item), 0) / list.length : middle(spot));
  const pack = (row: Spot[]) => { let x = 0; for (const spot of row) { spot.x = x; x += spot.width + gap; } };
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
    const offsets = row.map((spot) => { const mine = offset; offset += spot.width + gap; return mine; });
    row.forEach((spot, index) => {
      groups.push({ sum: near([...spot.above, ...(below.get(spot) ?? [])], spot) - spot.width / 2 - offsets[index], count: 1 });
      while (groups.length > 1 && groups.at(-2)!.sum / groups.at(-2)!.count > groups.at(-1)!.sum / groups.at(-1)!.count) { const last = groups.pop()!; groups.at(-1)!.sum += last.sum; groups.at(-1)!.count += last.count; }
    });
    let index = 0;
    for (const group of groups) for (let member = 0; member < group.count; member++) { row[index].x = group.sum / group.count + offsets[index]; index++; }
  }
  const left = Math.min(...rows.flat().map((spot) => spot.x));
  rows.flat().forEach((spot) => { spot.x += 12 - left; });
  return Math.max(0, ...rows.flat().map((spot) => spot.x + spot.width)) + 12;
}
/** The nodes of one block, from the parameters down to its end. */
function layOut(graph: TfGraph, block: TfBlock, nodes: TfNode[]): { rows: Spot[][]; width: number } {
  const rows: Spot[][] = [];
  const spots = new Map<number, Spot>();
  const { put, link } = linker(rows);
  const size = (lines: string[]) => Math.max(...lines.map((line) => line.length)) * LETTER + 18;
  for (const node of nodes) {
    if (isConstant(node)) continue;
    const inputs = node.op === 'Phi' ? [] : node.inputs.filter((id) => spots.has(id));
    const row = /^(Parameter|Phi)$/.test(node.op) ? 0 : 1 + Math.max(block.from.length ? -1 : 0, ...inputs.map((id) => spots.get(id)!.row));
    // A Phi says where each value comes from; both ways out of one branch can lead here.
    const origin = ({ block: from, side }: TfBlock['from'][number]) => (side && block.from.filter((edge) => edge.block === from).length > 1 ? (side === 'yes' ? T('真') : T('假')) : `B${from}`);
    const names = node.inputs.map((id, index) => `${node.op === 'Phi' ? `${origin(block.from[index])}: ` : ''}${refer(graph, id)}`);
    const lines = [tfLabel(node), `#${node.id}${names.length ? ` (${names.join(', ')})` : ''}`];
    const spot = put(row, { key: `n${node.id}`, node, width: size(lines), lines });
    spots.set(node.id, spot);
    [...new Set(inputs)].forEach((id) => link(spot, spots.get(id)!));
  }
  const { end } = block;
  if (end.kind === 'return' || end.kind === 'branch') {
    const value = end.kind === 'return' ? end.value : end.condition;
    const lines = [end.kind === 'return' ? 'Return' : 'Branch', refer(graph, value)];
    const last = put(rows.length, { key: `end${block.id}`, width: size(lines), lines });
    const from = spots.get(value);
    if (from) link(last, from);
  }
  for (let row = 0; row < rows.length; row++) rows[row] ??= [];
  return { rows: rows.filter((row) => row.length), width: rows.length ? arrange(rows, GAP) : 0 };
}
const [HEAD, SPACE, LANE] = [24, 46, 16];
interface Framed { block: TfBlock; spot: Spot; rows: Spot[][]; height: number }
/** The blocks from the start of the function down to its ends. */
function layOutBlocks(graph: TfGraph) {
  const rows: Spot[][] = [];
  const frames = new Map<number, Framed>();
  const ways: { way: Spot[]; side?: 'yes' | 'no' }[] = [];
  const backs: { from: Framed; to: Framed; lane: number }[] = [];
  const { put, link } = linker(rows);
  for (const { block, nodes } of tfSchedule(graph)) {
    const inner = layOut(graph, block, nodes);
    // The way back to the head of a loop goes up; it is drawn at the side.
    const before = block.from.filter((edge) => frames.has(edge.block));
    const row = 1 + Math.max(-1, ...before.map((edge) => frames.get(edge.block)!.spot.row));
    const spot = put(row, { key: `b${block.id}`, width: Math.max(inner.width, block.end.kind === 'branch' ? 104 : 64), lines: [`B${block.id}`] });
    frames.set(block.id, { block, spot, rows: inner.rows, height: HEAD + (inner.rows.length ? (inner.rows.length - 1) * ROW + HIGH + 14 : 6) });
    for (const { block: from, side } of before) ways.push({ way: link(spot, frames.get(from)!.spot, side), side });
  }
  const inner = arrange(rows, 30);
  const heads = [...frames.values()].filter(({ block }) => block.from.some((edge) => frames.get(edge.block)!.spot.row >= frames.get(block.id)!.spot.row));
  // The loop furthest inside gets the lane next to the blocks.
  for (const to of heads.reverse()) for (const edge of to.block.from) { const from = frames.get(edge.block)!; if (from.spot.row >= to.spot.row) backs.push({ from, to, lane: 0 }); }
  const aside = backs.length ? backs.length * LANE + 4 : 0;
  backs.forEach((back, index) => { back.lane = aside - index * LANE; });
  rows.flat().forEach((spot) => { spot.x += aside; });
  const width = inner + aside;
  const of = new Map([...frames.values()].map((frame) => [frame.spot, frame]));
  const heights = rows.map((row) => Math.max(...row.map((spot) => of.get(spot)?.height ?? 0)));
  const tops = heights.map((_, index) => (backs.some(({ to }) => !to.spot.row) ? 26 : 10) + heights.slice(0, index).reduce((sum, height) => sum + height + SPACE, 0));
  return { frames: [...frames.values()], ways, backs, width, height: tops.at(-1)! + heights.at(-1)! + 10, tops, heights };
}

/** The boxes of one block and the edges between them. */
function Boxes({ rows, order, marked, top, least }: { rows: Spot[][]; order: number[]; marked: number[]; top: number; /** From how many ordered nodes on they get numbers. */ least: number }) {
  const y = (row: number) => top + row * ROW;
  const at = new Map(rows.flatMap((row, index) => row.map((spot) => [spot, index] as const)));
  const spots = rows.flat();
  return (
    <>
      {spots.flatMap((spot) => spot.above.map((upper) => {
        const [x1, x2] = [middle(upper), middle(spot)];
        const [y1, y2] = [y(at.get(upper)!) + HIGH, y(at.get(spot)!)];
        const half = (y2 - y1) / 2;
        // Past the boxes of a row an edge runs straight down.
        return <path key={`${upper.key}>${spot.key}`} className="tf-edge" d={`M ${x1} ${y1} C ${x1} ${y1 + half}, ${x2} ${y2 - half}, ${x2} ${y2 - (spot.lines.length ? 1 : 0)}${spot.lines.length ? '' : ` V ${y2 + HIGH}`}`} markerEnd={spot.lines.length ? 'url(#tf-arrow)' : undefined} />;
      }))}
      {spots.filter((spot) => spot.lines.length).map((spot) => (
        <g key={spot.key} className={`tf-box ${spot.node ? tfLevel(spot.node.op) : 'shared'}${spot.node && marked.includes(spot.node.id) ? ' marked' : ''}`}>
          <rect x={spot.x} y={y(at.get(spot)!)} width={spot.width} height={HIGH} rx={5} />
          {spot.lines.map((line, index) => <text key={index} x={spot.x + 9} y={y(at.get(spot)!) + 16 + index * 15} className={index ? 'tf-small' : undefined}>{line}</text>)}
          {spot.node && order.includes(spot.node.id) && order.length >= least && <><circle cx={spot.x + spot.width} cy={y(at.get(spot)!)} r={8} /><text className="tf-turn" x={spot.x + spot.width} y={y(at.get(spot)!) + 3.5}>{order.indexOf(spot.node.id) + 1}</text></>}
        </g>
      ))}
    </>
  );
}
function Blocks({ graph, marked, plan: { frames, ways, backs, tops, heights } }: { graph: TfGraph; marked: number[]; plan: ReturnType<typeof layOutBlocks> }) {
  const outOf = (spot: Spot) => ways.filter(({ way }) => way[0] === spot);
  return (
    <>
      {ways.map(({ way, side }, index) => {
        const [from, ...rest] = way;
        // The two ways out of a branch start next to each other, the one that leads further to the left on the left.
        const [first, second] = outOf(from).sort((a, b) => middle(a.way[1]) - middle(b.way[1]));
        const x = middle(from) + (!second ? 0 : first.way === way ? -44 : 44);
        // The word stands on the side that the edge does not bend to.
        const right = middle(way[1]) < x;
        const { height } = frames.find((frame) => frame.spot === from)!;
        let path = `M ${x} ${tops[from.row] + height} V ${tops[from.row] + heights[from.row]}`;
        let [before, y] = [x, tops[from.row] + heights[from.row]];
        for (const spot of rest) {
          const goal = tops[spot.row];
          path += ` C ${before} ${y + SPACE / 2}, ${middle(spot)} ${goal - SPACE / 2}, ${middle(spot)} ${goal - (spot.lines.length ? 1 : 0)}`;
          [before, y] = [middle(spot), goal + heights[spot.row]];
          if (!spot.lines.length) path += ` V ${y}`;
        }
        return (
          <g key={index}>
            <path className="tf-way" d={path} markerEnd="url(#tf-tip)" />
            {side && <text className="tf-side" x={x + (right ? 5 : -5)} y={tops[from.row] + height + 14} textAnchor={right ? 'start' : 'end'}>{side === 'yes' ? T('真') : T('假')}</text>}
          </g>
        );
      })}
      {backs.map(({ from, to, lane }, index) => {
        const [start, goal] = [middle(from.spot) - 14, middle(to.spot) - 28];
        const [low, high] = [tops[from.spot.row] + heights[from.spot.row] + 7, tops[to.spot.row] - 15];
        return <path key={index} className="tf-way tf-back" d={`M ${start} ${tops[from.spot.row] + from.height} V ${low} H ${lane} V ${high} H ${goal} V ${tops[to.spot.row] - 1}`} markerEnd="url(#tf-tip)" />;
      })}
      {frames.map(({ block, spot, rows, height }) => (
        <g key={block.id} className="tf-frame" transform={`translate(${spot.x + Math.max(0, (spot.width - widthOf(rows)) / 2)} ${tops[spot.row]})`}>
          <rect x={-Math.max(0, (spot.width - widthOf(rows)) / 2)} y={0} width={spot.width} height={height} rx={6} />
          <text className="tf-name" x={8 - Math.max(0, (spot.width - widthOf(rows)) / 2)} y={16}>B{block.id}</text>
          <Boxes rows={rows} order={block.order.filter((id) => graph.nodes.has(id))} marked={marked} top={HEAD} least={1} />
        </g>
      ))}
    </>
  );
}
const widthOf = (rows: Spot[][]) => (rows.length ? Math.max(...rows.flat().map((spot) => spot.x + spot.width)) + 12 : 0);
function Picture({ graph, marked, kind }: { graph: TfGraph; marked: number[]; kind: TfFrame['kind'] }) {
  const several = graph.blocks.length > 1;
  const plan = several ? layOutBlocks(graph) : undefined;
  const one = several ? undefined : layOut(graph, graph.blocks[0], tfSequence(graph));
  const all = plan ? plan.frames.flatMap((frame) => frame.rows.flat()) : one!.rows.flat();
  const nodes = all.filter((spot) => spot.lines.length);
  const ordered = graph.blocks.some((block) => block.order.filter((id) => graph.nodes.has(id)).length > (several ? 0 : 1));
  const levels = (['shared', 'js', 'middle', 'machine'] as TfLevel[]).filter((level) => nodes.some((spot) => spot.node && tfLevel(spot.node.op) === level));
  const title = T('节点图');
  // A wide picture opens where the function starts.
  const frame = useRef<HTMLDivElement>(null);
  const start = plan ? middle(plan.frames[0].spot) : 0;
  useLayoutEffect(() => { if (frame.current) { frame.current.scrollLeft = start - frame.current.clientWidth / 2; frame.current.scrollTop = 0; } }, [graph, start]);
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ul className="tf-legend">{levels.map((level) => <li key={level}><i className={level} />{LEVELS[level]}</li>)}</ul>
      <div ref={frame} className="tf-scroll" tabIndex={0} aria-label={T('节点图，可在图内滚动')}>
        <svg className="tf-graph" width={plan?.width ?? one!.width} height={plan ? plan.height + (plan.backs.length ? 6 : 0) : one!.rows.length * ROW - ROW + HIGH + 20} role="img" aria-label={several ? T('{#0} 个基本块，一共 {#1} 个节点', graph.blocks.length, nodes.length) : T('从参数到 Return 的 {#0} 个节点', nodes.length)}>
          <defs>
            <marker id="tf-arrow" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" /></marker>
            <marker id="tf-tip" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={11} markerHeight={11} markerUnits="userSpaceOnUse" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" /></marker>
          </defs>
          {plan ? <Blocks graph={graph} marked={marked} plan={plan} /> : <Boxes rows={one!.rows} order={graph.blocks[0].order.filter((id) => graph.nodes.has(id))} marked={marked} top={10} least={2} />}
        </svg>
      </div>
      <p className="figure-caption">{sentences([
        T('参数在上，结果在下，箭头从输入指向使用者；常数直接写在使用者里。'),
        several && T('每个大框是一个基本块，框之间的粗箭头是控制流，条件为真、为假各走哪边写在旁边。别的块算出来的值只写号码，Phi 按从哪个块来选一个值。'),
        !!plan?.backs.length && T('虚线从一轮的末尾绕回循环头，下一轮从那里开始。'),
        ordered && !several && T('右上角有号码的节点可能逆优化或者调用别的代码，要按这个次序执行。'),
        ordered && several && T('右上角有号码的节点可能逆优化或者调用别的代码，在自己的块里要按这个次序执行；没有号码的，除了 Phi，都不属于哪个块，只是画在用得到它们的地方。'),
        marked.length > 0 && (kind === 'peeled' ? T('粗边框的节点是搬到前面的第一轮。') : kind === 'inline' ? T('粗边框的节点来自换进来的函数。') : kind === 'escaped' ? T('粗边框的 Phi 代替了对象里的一个属性。') : T('粗边框的节点是这一步换上去的。')),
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
const held = (item?: { value: TfValue; heap: boolean; map?: string; fn?: string }) => (item?.fn || item?.map ? <><code>{item.fn ?? item.map}</code><small>{item.fn ? T('函数') : T('对象的隐藏类')}</small></> : item ? <><code>{tfText(item.value)}</code>{typeof item.value === 'number' && <small>{item.heap ? 'HeapNumber' : 'Smi'}</small>}</> : '—');
/** The function an operator belongs to, if it is not the one that is compiled. */
function ownerOf(analysis: TfAnalysis, site: number) {
  const owner = tfOwner(analysis, site);
  return owner !== analysis.fn && <small>{T('在 {#0} 里', owner.name)}</small>;
}
/** An operator of the program; one that came in with a function names the calls around it. */
function place(analysis: TfAnalysis, graph: TfGraph, site: number) {
  const path = tfPath(graph, site);
  return <><code>{tfSiteText(analysis.source, analysis.sites[tfOrigin(site)])}</code>{path.length > 0 && <small>{T('在 {#0} 里', tfAround(analysis.sites, analysis.source, path))}</small>}</>;
}
const isMethod = (analysis: TfAnalysis, site: number) => { const item = analysis.sites[site]; return item.kind === 'call' && !!item.method; };
/** What becomes of every call. */
function DecisionTable({ analysis, decisions }: { analysis: TfAnalysis; decisions: TfDecision[] }) {
  const what = ({ what: kind, turn }: TfDecision) => (kind === 'inlined' ? turn === undefined ? T('内联，见到就换') : T('内联，排在第 {#0} 个', turn) : kind === 'rare' ? T('保留调用：次数太少') : kind === 'many' ? T('保留调用：调用过不止一个函数') : kind === 'off' ? T('保留调用：内联关掉了') : T('逆优化：从来没有执行过'));
  return (
    <Table title={T('每处调用怎么办')} heads={[T('哪处调用'), T('字节码长度'), T('平均执行几次'), T('决定'), T('换来的节点')]}
      rows={decisions.map((item) => ({ key: [...item.path, item.site, item.callee].join(), current: item.what === 'inlined', cells: [
        <><code>{tfSiteText(analysis.source, analysis.sites[item.site])}</code>{item.path.length > 0 && <small>{T('在 {#0} 里', tfAround(analysis.sites, analysis.source, item.path))}</small>}{item.what !== 'many' && isMethod(analysis, item.site) && <small>{T('函数 {#0}', item.callee)}</small>}</>,
        item.size === undefined ? '—' : T('{#0} 字节', item.size), item.often === undefined ? '—' : Number(item.often.toFixed(3)), item.asked ? <>{what(item)}<small>{item.fresh ? T('先比较是不是这个类') : T('先比较是不是这个函数')}</small></> : what(item), item.what !== 'inlined' ? '—' : item.nodes.length ? <code key="n">{item.nodes.map((id) => `#${id}`).join(', ')}</code> : T('一个也没有'),
      ] }))}
      note={T('平均执行几次，是用反馈里这处调用的次数除以外面那个函数执行的次数，再乘上外面那个函数自己平均执行几次；不到 {#0} 次就不内联。', TF_LEAST)} />
  );
}
/** The frames the interpreter needs after a deoptimization inside a function that was put in place of a call. */
function StackTable({ analysis, deopt }: { analysis: TfAnalysis; deopt: NonNullable<TfCallRun['deopt']> }) {
  const text = (site: number) => <code>{tfSiteText(analysis.source, analysis.sites[site])}</code>;
  const calls = [...deopt.path].reverse();
  return (
    <Table title={T('逆优化补出来的栈帧')} heads={[T('谁的栈帧'), T('从哪里接着算')]}
      rows={[
        { key: 'top', current: true, cells: [<code key="f">{tfOwner(analysis, deopt.resume).name}</code>, <>{text(deopt.resume)}{deopt.looks && <small>{T('先查找函数名')}</small>}</>] },
        ...calls.map((site, index) => ({ key: index, cells: [<code key="f">{tfOwner(analysis, site).name}</code>, <>{text(site)}<small>{T('拿到返回值以后')}</small></>] })),
      ]}
      note={T('最上面一行正在执行，下面的在等它返回。编译出来的代码里没有这些栈帧，只在检查旁边记着：万一不通过，该补出哪几个，每个变量的值在哪里。')} />
  );
}
/** One row for each operator; in a loop it stands for the last time, and what is noted down is that of all rounds. */
function SeenTable({ analysis, seen, asked, feedback, hints }: { analysis: TfAnalysis; seen: TfSeen[]; asked: TfAsked[]; feedback: boolean; hints?: (TfFeedback | undefined)[] }) {
  const reads = analysis.sites.some((site) => site.kind === 'load');
  const writes = analysis.sites.some((site) => site.kind === 'store');
  const rows = analysis.sites.filter(({ site }) => feedback || [...seen, ...asked].some((item) => item.site === site)).map((place) => {
    const shape = (map: string) => <><code>{map}</code><small>{T('对象的隐藏类')}</small></>;
    const again = (times: number) => times > 1 && <small>{T('执行了 {#0} 次', times)}</small>;
    const label = (times: number) => <><code>{tfSiteText(analysis.source, place)}</code>{ownerOf(analysis, place.site)}{again(times)}</>;
    if (tfIsQuiet(place)) {
      const times = asked.filter((one) => one.site === place.site);
      const item = times.at(-1);
      const side = (one?: TfAsked['left']) => (typeof one === 'string' ? shape(one) : held(one));
      return { key: place.site, cells: [label(times.length), side(item?.left), side(item?.right), held(item?.result), ...(feedback ? [item ? '—' : T('没有执行'), <>{T('不记反馈')}<small>{T('只看是不是同一个值')}</small></>] : [])] };
    }
    const times = seen.filter((one) => one.site === place.site);
    const item = times.at(-1);
    const name = label(times.length);
    const after = item?.after ?? hints?.[place.site];
    const total = after === undefined ? T('还没有反馈') : <>{tfHintName(after)}<small>{tfHintText(after)}</small></>;
    if (!item) return { key: place.site, cells: [name, '—', '—', '—', T('没有执行'), total] };
    return {
      key: place.site, current: feedback && tfHintName(times[0].before) !== tfHintName(item.after),
      cells: [name, item.map ? shape(item.map) : held(item.left), held(item.right), held(item.result), ...(feedback ? [[...new Set(times.map((one) => tfHintName(one.hint)))].join(', '), total] : [])],
    };
  });
  return (
    <Table title={feedback ? T('每个运算看到了什么') : T('解释器算的运算')} heads={[T('运算'), T('左'), T('右'), T('结果'), ...(feedback ? [T('这一次'), T('合起来')] : [])]} rows={rows}
      note={sentences([
        feedback && (writes ? T('反馈只会变宽。读写属性记下的是对象的隐藏类：见过的都留着，停用了的不再算数。写属性那一行，结果写的是存进去的值。编译器按最后一列决定推测什么。') : reads ? T('反馈只会变宽。读属性记下的是对象的隐藏类：见过的都留着，停用了的不再算数。编译器按最后一列决定推测什么。') : T('反馈只会变宽，不会变窄。编译器按最后一列决定推测什么。')),
        [seen, asked].some((list) => new Set(list.map((item) => item.site)).size < list.length) && T('执行了不止一次的运算，左、右、结果写的是最后一次。'),
      ])} />
  );
}
function MapTable({ analysis, maps, made }: { analysis: TfAnalysis; maps: TfMap[]; made: TfMade[] }) {
  if (!maps.length) return null;
  const writes = writesOf(analysis);
  const grown = maps.some((map) => map.from);
  const places = (map: TfMap) => { const free = map.room + tfArraySize(map) - map.names.length; return free ? T('空着 {#0} 个位置', free) : T('没有空着的位置'); };
  return (
    <Table title={T('隐藏类')} heads={[T('隐藏类'), T('属性和存法'), T('这次谁用它'), T('状态')]}
      rows={maps.map((map) => {
        const users = made.filter((item) => item.map === map.id).map((item) => analysis.fn.params[item.param]);
        return { key: map.id, current: users.length > 0, cells: [<div key="m"><code>{map.id}</code>{map.of && <small>{T('{#0} 的对象', map.of)}</small>}</div>, <div key="p">{map.names.length ? <ol className="tf-fields">{map.names.map((name, index) => <li key={name}><code>{name}</code> <small>{map.reps[index]}{map.kinds[index] && ` · ${T('只放过 {#0}', map.kinds[index]!)}`}{writes && ` · ${map.written[index] ? T('改过') : T('没改过')}`}{index >= map.room && ` · ${T('在属性数组里')}`}</small></li>)}</ol> : T('还没有属性')}{grown && <small>{places(map)}</small>}</div>, users.length ? <code key="u">{users.join(', ')}</code> : '—', <div key="s">{map.dead ? <span className="tf-dead">{T('已停用')}</span> : T('在用')}{map.from && <small>{T('{#0} 添加 {#1}', map.from, map.names.at(-1)!)}</small>}</div>] };
      })}
      note={sentences([
        T('Smi 只放小整数，读出来不用检查；Double 放任何数字，数字另占一个对象；HeapObject 放字符串、true 和别的对象；Tagged 什么都放。'),
        writes && T('没改过的属性，编译器当它是常量。'),
        grown && T('对象里的位置是做对象时定下的；{} 留 4 个，写出来几个属性就留几个。用完以后，新的属性放进属性数组，它一次多 3 个位置。'),
        maps.some((map) => map.of) && T('类的对象先多留几个位置，V8 看过最初几个对象，再把没有用上的收回去。'),
        maps.some((map) => map.kinds.some(Boolean)) && T('“只放过 M1”是说这个属性里一直是隐藏类为 M1 的对象，读出来就不用再查。'),
      ])} />
  );
}
/** The methods of every class, and whether the compiler may take them for constant. */
function PrototypeTable({ classes }: { classes: TfPrototype[] }) {
  if (!classes.some(({ methods }) => methods.length)) return null;
  return (
    <Table title={T('原型和方法')} heads={[T('原型'), T('方法'), T('现在是哪个函数'), T('能不能当常量')]}
      rows={classes.flatMap(({ of, methods }) => methods.map(([name, { fn, written }]) => ({ key: `${of}.${name}`, current: written, cells: [<code key="o">{of}.prototype</code>, <code key="n">{name}</code>, <code key="f">{fn}</code>, written ? T('不能：换过，要从原型里读') : T('能：从来没有换过')] })))}
      note={sentences([T('方法只有一份，放在原型上，同一个类的对象共用；对象的隐藏类记着原型是谁。'), classes.some(({ methods }) => methods.some(([, { fn }]) => fn.includes('#'))) && T('名字里的 #2 表示换上去的第二个函数。')])} />
  );
}
/** Which property it is, counted from one, and where it is kept if not inside the object. */
const nthOf = (maps: TfMap[], way: TfAccess, field: string) => { const { names } = maps.find((map) => map.id === way.maps[0])!; return (names.includes(field) ? names.indexOf(field) : names.length) + 1; };
const outside = (way: TfAccess) => way.apart && <small>{T('在属性数组里')}</small>;
function ReadTable({ analysis, graph, reads, maps }: { analysis: TfAnalysis; graph: TfGraph; reads: TfRead[]; maps: TfMap[] }) {
  if (!reads.length) return null;
  const rows = reads.flatMap((read) => {
    const name = place(analysis, graph, read.site);
    if (!read.ways.length) return [{ key: `${read.site}`, cells: [name, '—', read.lost ? T('见过的都停用了，等于没有反馈') : T('调用内置函数，每次都现查')] }];
    return read.ways.map((way, index) => ({ key: `${read.site} ${index}`, cells: [index ? '' : name, <code key="m">{way.maps.join(', ')}</code>, way.method ? <div key="h">{way.method.written ? T('从 {#0} 里读出函数', `${way.method.of}.prototype`) : T('不用读：就是函数 {#0}', way.method.fn)}<small>{way.method.written ? T('方法换过') : T('{#0} 的方法没有换过', `${way.method.of}.prototype`)}</small></div> : way.index === undefined ? T('没有这个属性，结果是 undefined') : <div key="h">{T('第 {#0} 个属性，存法是 {#1}', nthOf(maps, way, read.field), way.rep!)}{outside(way)}</div>] }));
  });
  return <Table title={T('每次读属性怎样读')} heads={[T('读什么'), T('隐藏类是'), T('怎样读')]} rows={rows} />;
}
/** What is asked about a value before it is written. */
const ASKED: Record<TfFieldRep, string> = { Smi: T('是不是 Smi'), Double: T('是不是数字'), HeapObject: T('是不是对象，也就是不是 Smi'), Tagged: T('不用检查') };
function WriteTable({ analysis, graph, writes, maps }: { analysis: TfAnalysis; graph: TfGraph; writes: TfRead[]; maps: TfMap[] }) {
  if (!writes.length) return null;
  const how = (way: TfAccess, field: string) => {
    const nth = nthOf(maps, way, field);
    if (way.next) return <div key="h">{T('添加第 {#0} 个属性，换成 {#1}', nth, way.next)}<small>{sentences([way.apart && (tfHasRoom(maps.find((map) => map.id === way.maps[0])!) ? T('放在属性数组里。') : T('先新建属性数组，放在里面。')), way.rep === 'Double' && T('数字放进新的 HeapNumber。')])}</small></div>;
    return <div key="h">{way.owner ? T('第 {#0} 个属性从来没改过：不写，逆优化', nth) : way.rep === 'Double' ? T('写进第 {#0} 个属性的 HeapNumber 里', nth) : T('写进第 {#0} 个属性', nth)}{outside(way)}</div>;
  };
  const rows = writes.flatMap((write) => {
    const name = place(analysis, graph, write.site);
    if (!write.ways.length) return [{ key: `${write.site}`, cells: [name, write.blind ? <code key="m">{write.blind}</code> : '—', '—', write.lost ? T('见过的都停用了，等于没有反馈') : write.blind ? T('不知道下一个隐藏类：调用内置函数') : T('调用内置函数，每次都现查')] }];
    return write.ways.map((way, index) => ({ key: `${write.site} ${index}`, cells: [index ? '' : name, <code key="m">{way.maps.join(', ')}</code>, way.owner && !way.next ? '—' : ASKED[way.rep!], how(way, write.field)] }));
  });
  return <Table title={T('每次写属性怎样写')} heads={[T('写什么'), T('隐藏类是'), T('先检查写的值'), T('怎样写')]} rows={rows} />;
}
/** What the garbage collector has to be told about each write. */
function BarrierTable({ graph }: { graph: TfGraph }) {
  const stores = tfSequence(graph).filter((node) => node.op === 'StoreField');
  if (!stores.length) return null;
  const why = (node: TfNode) => {
    if (node.next) return T('隐藏类也是一个会被回收的对象');
    if (node.barrier === 'pointer') return T('一定是指针：写完直接告诉垃圾回收器');
    if (node.barrier === 'full') return T('可能是指针，也可能是 Smi：先看是哪一种');
    if (node.field === 'Double') return T('改的是 HeapNumber 里的数字，不是指针');
    return node.fixed ? T('这个对象 V8 一直留着，不会移动，也不会回收') : T('一定是 Smi，不是指针');
  };
  return (
    <Table title={T('写屏障')} heads={[T('节点'), T('写进去的值'), T('用哪一种'), T('为什么')]}
      rows={stores.map((node) => ({ key: node.id, current: node.barrier !== 'none', cells: [<code key="n">#{node.id} {tfLabel(node)}</code>, <code key="v">{node.next ?? nodeText(graph, node.inputs[1])}</code>, <code key="b">{TF_BARRIERS[node.barrier!]}</code>, why(node)] }))}
      note={T('写屏障是写指针以后多做的几步：老对象开始指向新对象，或者回收器正在标记，都要记下来。实验 49 专门讲它。')} />
  );
}
const writesOf = (analysis: TfAnalysis) => analysis.sites.some((site) => site.kind === 'store');
/** The objects a call was given, before and after it. */
function ObjectTable({ analysis, made, reached }: { analysis: TfAnalysis; made: TfMade[]; reached: TfReached[] }) {
  if (!made.length || !writesOf(analysis)) return null;
  const text = ({ value }: TfSlot) => (tfIsThing(value) ? tfThingText(value) : tfText(value));
  const changed = (item: TfSlot, old?: [string, TfSlot]) => !old || text(item) !== text(old[1]) || !!item.heap !== !!old[1].heap;
  const inner = reached.filter(({ path }) => path.includes('.'));
  const fields = ({ fields: list }: TfThing, before?: TfThing) => (!list.length ? T('还没有属性') : (
    <ol className="tf-fields">{list.map(([name, item], index) => <li key={name} className={before && changed(item, before.fields[index]) ? 'tf-changed' : undefined}><code>{name}:</code> {tfIsThing(item.value) ? <code>{tfThingText(item.value)}</code> : held({ value: item.value, heap: !!item.heap })}</li>)}</ol>
  ));
  return (
    <Table title={T('对象里放着什么')} heads={[T('参数'), T('隐藏类'), T('调用以前'), T('调用以后'), T('和 JavaScript')]}
      rows={[...made.map((item) => ({ key: String(item.param), cells: [
        <><code>{analysis.fn.params[item.param]}</code><small>{item.name === undefined ? T('写在调用里') : T('对象 {#0}', item.name)}</small></>,
        <code key="m">{item.before.map === item.left!.map ? item.left!.map : `${item.before.map} → ${item.left!.map}`}</code>,
        fields(item.before), fields(item.left!, item.before), tfLeftRight([item]) ? <span className="loopopt-yes">{T('一样')}</span> : <span className="tf-wrong">{T('应该是 {#0}', tfPlainText(item.expected!))}</span>,
      ] })), ...inner.map(({ path, before, left }) => ({ key: path, cells: [
        <><code>{path}</code><small>{T('里面的对象')}</small></>,
        <code key="m">{before.map === left.map ? left.map : `${before.map} → ${left.map}`}</code>,
        fields(before), fields(left, before), '',
      ] }))]}
      note={T('有名字的对象会留到下一次调用，改过的值下一次还在。')} />
  );
}
function costs(rows: [string, TmCount][]) {
  return rows.map(([name, count], index) => ({ key: index, cells: [name, count.nodes, count.loads, count.allocations, count.calls] }));
}
const COST_HEADS = [T('做法'), T('机器操作'), T('读内存'), T('新建了几个对象'), T('调用次数')];

/** What the Phis of a loop took over each time the code came to its head. */
function TurnTables({ compiled: { code, final, peeled }, run, heap }: { compiled: TfCompile; run: TmRun; heap: TmHeap }) {
  const [most, first] = [12, 9];
  return [...new Set(run.turns.map((turn) => turn.block))].map((block) => {
    const turns = run.turns.filter((turn) => turn.block === block);
    const phis = [...turns[0].values.keys()];
    const shown = turns.map((turn, index) => ({ turn, index })).filter(({ index }) => turns.length <= most || index < first || index >= turns.length - 2);
    const text = (id: number, value: unknown) => { const node = code.nodes.get(id)!; return node.rep === 'tagged' ? tfText(heap.read(value as bigint)) : tmShow(node, value, heap); };
    return (
      <Table key={block} title={T('B{#0} 是循环头：每次走到这里，Phi 选了什么', block)} heads={[T('第几次'), T('从哪里来'), ...phis.map((id) => `m${id} · #${code.nodes.get(id)!.from}`)]}
        rows={shown.flatMap(({ turn, index }) => [
          ...(index === turns.length - 2 && turns.length > most ? [{ key: 'gap', cells: ['…', '…', ...phis.map(() => '…')] }] : []),
          { key: index, cells: [index + 1, index ? T('B{#0}，上一轮的末尾', turn.from) : T('B{#0}，循环前面', turn.from), ...phis.map((id) => <code key={id}>{text(id, turn.values.get(id))}</code>)] },
        ])}
        note={peeled.includes(final.nodes.get(code.nodes.get(phis[0])!.from!)!.block!) ? T('这个循环的第一轮搬到了前面：第 1 次走到这里时，已经转完一轮。') : undefined} />
    );
  });
}

/* -------------------------------------------------------------------- code */

const refers = (code: TmCode, id: number): string => {
  const node = code.nodes.get(id)!;
  if (node.op === 'Parameter') return T('参数 {#0}', String(node.value));
  if (node.op === 'MapConstant') return `map ${node.value}`;
  if (node.op === 'FixedConstant') return node.what === 'scope' ? `<${node.value} {…}>` : node.what === 'cell' ? T('{#0} 的记号', `${String(node.value).split(' ')[0]}.prototype`) : `<${node.value}${node.what === 'prototype' ? '.prototype' : ''}>`;
  return node.op === 'Constant' ? (typeof node.value === 'bigint' ? String(node.value) : tfText(node.value as TfValue)) : `m${id}`;
};
const operation = (code: TmCode, node: TmNode) => `${node.op}${node.value !== undefined ? `[${String(node.value)}${node.barrier ? `, ${TF_BARRIERS[node.barrier]}` : ''}]` : ''}(${node.inputs.map((id) => refers(code, id)).join(', ')})`;
function CodeCard({ title, code, run, origin }: { title: string; code: TmCode; run?: NonNullable<TfCallRun['optimized']>; origin?: (node: TmNode) => string }) {
  const stop = run && run.run.end.kind !== 'value' ? run.run.end.node : undefined;
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ol className="tf-blocks" tabIndex={0} aria-label={T('{#0}，可滚动', title)}>
        {code.blocks.map((block) => {
          const times = run ? run.run.path.filter((id) => id === block.id).length : 1;
          const ran = times > 0;
          const end = block.end!;
          let before = '';
          let stopped = false;
          return (
            <li key={block.id} className={ran ? undefined : 'tf-idle'}>
              <b>B{block.id}{!ran ? <small>{T('没有执行')}</small> : times > 1 && <small>{T('{#0} 遍', times)}</small>}</b>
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
                {end.kind !== 'stop' && <code className="tf-end">{end.kind === 'goto' ? `goto B${end.to}` : end.kind === 'return' ? `return ${refers(code, end.value)}` : T('如果 {#0}：B{#1}，否则：B{#2}', refers(code, end.condition), end.yes, end.no)}</code>}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="figure-caption">{sentences([T('灰色的行不占指令：换个名字看同一个寄存器，或者取出结果的一半。'), !!run?.run.turns.length && T('执行了几遍的块，箭头后面写的是最后一遍的值。')])}</p>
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
  const compiled = analysis.compiles[run.round];
  const origin = (node: TmNode) => (node.from === undefined ? '' : `#${node.from} ${tfLabel(compiled.final.nodes.get(node.from)!)}`);
  return (
    <>
      <Table title={T('{#0} 花了多少', text)} heads={COST_HEADS} rows={costs([[run.deopt ? T('编译出来的代码，加上退回以后的解释器') : run.optimized ? T('编译出来的代码') : T('解释器'), run.count], ...(run.apart ? [[T('编译，但是不内联'), run.apart] satisfies [string, TmCount]] : []), [T('一直用内置函数'), run.plain]])}
        note={sentences([T('调用别的内置函数或者运行时只算一个操作，里面做了什么没有算；解释器取字节码、跳转和记录反馈也没有算。'), writesOf(analysis) && T('写屏障也没有算。'), !!run.apart && T('不内联的那一行，被调用的函数由解释器执行；在 V8 里，它执行得多了也会单独编译。')])} />
      {!!run.deopt?.path.length && <StackTable analysis={analysis} deopt={run.deopt} />}
      <ObjectTable analysis={analysis} made={run.made} reached={run.reached} />
      {!!run.optimized?.run.turns.length && <TurnTables compiled={compiled} run={run.optimized.run} heap={run.optimized.heap} />}
      {run.optimized && <CodeCard title={T('{#0} 执行的代码', text)} code={compiled.code} run={run.optimized} origin={origin} />}
      {run.interpreted && <SeenTable analysis={analysis} seen={run.interpreted.seen} asked={run.interpreted.asked} feedback={false} />}
    </>
  );
}
function verdict(run: { value?: TfValue; crash?: string; expected: TfValue; made: TfMade[] }) {
  const right = !run.crash && tfSame(run.value!, run.expected);
  const left = tfLeftRight(run.made);
  return <span className={right && left ? 'loopopt-yes' : 'tf-wrong'}>{run.crash ? T('读错了内存') : !right ? T('应该是 {#0}', tfText(run.expected)) : left ? T('一样') : T('结果一样，对象里不一样')}</span>;
}
function Complete({ analysis }: { analysis: TfAnalysis }) {
  const [picked, setPicked] = useState(0);
  const several = analysis.compiles.length > 1;
  const [round, setRound] = useState(analysis.compiles.length - 1);
  const apart = analysis.calls.some((run) => run.apart);
  const who = (run: TfCallRun) => (run.stale ? T('代码没有装上，解释器来算') : run.broken ? T('代码作废，解释器来算') : run.deopt?.change ? T('写的时候隐藏类变了，逆优化') : run.deopt ? T('逆优化：{#0}', run.deopt.reason) : run.optimized ? several ? T('第 {#0} 次编译的代码', run.round + 1) : T('编译出来的代码') : T('解释器'));
  const names = (list: string[]) => (list.length ? <ul className="tf-names">{list.map((name, index) => <li key={index}><code>{name}</code></li>)}</ul> : T('没有了'));
  return (
    <>
      <section className="loopopt-card" aria-label={T('每个运算在各层变成什么')}>
        <h3>{T('每个运算在各层变成什么')}</h3>
        {several && (
          <label className="tf-pick">
            <span>{T('查看哪一次编译')}</span>
            <select value={round} onChange={(event) => setRound(Number(event.target.value))}>{analysis.compiles.map((_, index) => <option key={index} value={index}>{T('第 {#0} 次编译', index + 1)}</option>)}</select>
          </label>
        )}
        <ol className="tf-levels">
          {analysis.compiles[round].levels.map((item) => (
            <li key={item.site}>
              <strong><code>{tfSiteText(analysis.source, analysis.sites[item.site])}</code>{ownerOf(analysis, item.site)}<small>{tfIsQuiet(analysis.sites[item.site]) ? T('不记反馈') : item.hint === undefined ? T('没有反馈') : tfHintName(item.hint)}</small></strong>
              <dl>
                <dt>{T('建图')}</dt><dd>{item.built ? names([item.built]) : T('不在这份代码里')}</dd>
                {item.built && <><dt>{T('推完类型')}</dt><dd>{item.inlined && !item.typed.length ? T('换成了函数本身') : names(item.typed)}</dd>
                <dt>{T('降到机器层')}</dt><dd>{names(item.lowered)}</dd>
                <dt>{T('展开以后')}</dt><dd>{T('{#0} 个机器操作', item.machine)}</dd></>}
              </dl>
            </li>
          ))}
        </ol>
        <p className="figure-caption">{T('“没有了”是指这个运算的结果没有人用，或者和别的节点合并了；new 的那一行没有了，是对象根本不用建。')}</p>
      </section>
      <Table title={T('编译以后的每次调用')} heads={[T('哪次调用'), T('结果'), T('和 JavaScript'), T('谁算的'), T('机器操作'), ...(apart ? [T('不内联')] : []), T('一直用内置函数')]}
        rows={analysis.calls.map((run) => ({ key: run.call, cells: [<code key="t">{tfCallText(analysis.fn, run.args)}</code>, run.crash ? '—' : <code key="v">{tfText(run.value!)}</code>, verdict(run), who(run), run.count.nodes, ...(apart ? [run.apart!.nodes] : []), run.plain.nodes] }))}
        note={T('逆优化的那一次要算两段：编译出来的代码算到一半作废，解释器再接着算。要带着新的反馈再编译，就在程序里再写一次 %OptimizeFunctionOnNextCall；真的 V8 自己数着，函数又热了就再编译。')} />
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
/** Where the range of a variable that every round counts up or down comes from. */
function CounterTable({ graph, counters }: { graph: TfGraph; counters: [number, TfCounter][] }) {
  const text = (id: number) => <code>{nodeText(graph, id)}</code>;
  return (
    <Table title={T('循环变量的范围')} heads={[T('循环头的 Phi'), T('从哪里开始'), T('每一轮'), T('走到下一轮的条件'), T('可能是什么')]}
      rows={counters.map(([phi, { first, step, minus, above, below }]) => ({ key: phi, cells: [
        <code key="n">#{phi}</code>, text(first), <>{minus ? '−' : '+'} {text(step)}</>,
        above.length + below.length ? <ul className="tf-names">{[...above.map((item) => ({ ...item, sign: '<' })), ...below.map((item) => ({ ...item, sign: '>' }))].map(({ id, strict, sign }, index) => <li key={index}><code>#{phi} {sign}{strict ? '' : '='} {nodeText(graph, id)}</code></li>)}</ul> : T('没有条件管它'),
        tfTypeText(graph.nodes.get(phi)!.type!),
      ] }))}
      note={T('最后一轮加完以后，新的值可能超出条件一步，所以范围要多算一步。回边上的 TypeGuard 不做任何事，只把这个范围写在图里。')} />
  );
}
/** What became of every node of the loop: once in the first round, once in all later ones. */
function PeeledTable({ graph, peeled: { loop, copies }, merged }: { graph: TfGraph; peeled: TfPeeled; merged: { kept: number; gone: TfNode }[] }) {
  const rows = [...copies].flatMap(([id, copy]) => {
    const [first, later] = [graph.nodes.get(copy), graph.nodes.get(id)];
    if (!later && !merged.some((item) => item.gone.id === id) || first && isConstant(first) && !later) return [];
    return [{ key: id, current: !later, cells: [first ? <code key="f">{nodeText(graph, copy)}</code> : T('不用做'), later ? <code key="l">{nodeText(graph, id)}</code> : T('省掉了')] }];
  });
  return rows.length ? <Table title={T('B{#0} 的循环：第一轮和以后每一轮', loop)} heads={[T('第一轮，在循环前面'), T('以后每一轮，在循环里')]} rows={rows} /> : null;
}
/** What became of every object that the function makes, and who needs those that stay. */
function FateTable({ analysis, graph, fates }: { analysis: TfAnalysis; graph: TfGraph; fates: TfFate[] }) {
  const why = ({ node, why: reason, by }: TfFate) => {
    const user = nodeText(graph, by ?? node);
    switch (reason) {
      case undefined: return T('代码以外没有人看得到它');
      case 'phi': return T('和别的值在 {#0} 会合：后面的代码不知道拿到的是哪一个', user);
      case 'call': return T('交给了 {#0}：那里会看到它', user);
      case 'this': return T('它是内联进来的方法的 this，方法里还有 {#0}：那里可能运行别的代码，而别的代码能从调用栈看到 this', user);
      case 'stored': return T('由 {#0} 写进了别的对象：以后从那里读得到', user);
      case 'asked': return T('{#0} 要看它的隐藏类，而那时不止一种可能', user);
      case 'used': return by === node ? T('要返回它') : T('{#0} 要的是对象本身', user);
    }
  };
  return (
    <Table title={T('新建的对象怎么办')} heads={[T('在哪里新建'), T('节点'), T('决定'), T('为什么')]}
      rows={fates.map((item) => ({ key: item.node, current: !item.why, cells: [place(analysis, graph, item.site), <code key="n">#{item.node}</code>, item.why ? T('照样建') : T('不建'), why(item)] }))}
      note={T('做法见实验 34：给每个对象记一张表，写就改表，读就查表。不过 V8 对整个函数只下一个结论，不分走的是哪条路。')} />
  );
}
/** The records behind the checks: what has to be made if the interpreter takes over. */
function RevivalTable({ analysis, graph, revivals }: { analysis: TfAnalysis; graph: TfGraph; revivals: TfRevival[] }) {
  if (!revivals.length) return null;
  return (
    <Table title={T('万一逆优化，要补出哪些对象')} heads={[T('从哪里接着算'), T('哪个对象'), T('隐藏类'), T('每个属性的值在哪里')]}
      rows={revivals.flatMap(({ site, objects }) => objects.map(({ node, site: made, maps, fields }, index) => ({ key: `${site} ${node}`, cells: [
        index ? '' : place(analysis, graph, site), place(analysis, graph, made), <code key="m">{maps.join(', ')}</code>,
        fields.length ? <ol key="f" className="tf-fields">{fields.map(([name, value]) => <li key={name}><code>{name}:</code> {value === undefined ? T('在属性数组里') : <code>{objects.some((item) => item.node === value) ? T('对象 #{#0}', value) : nodeText(graph, value)}</code>}</li>)}</ol> : T('还没有属性'),
      ] })))}
      note={T('这些记录不是代码，不占运行时间；只有逆优化的时候才会查。')} />
  );
}
function Gone({ graph, gone }: { graph: TfGraph; gone: { node: TfNode; to?: number }[] }) {
  const title = T('省掉的节点');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ul className="tf-merged">{gone.map(({ node, to }) => <li key={node.id}><code>#{node.id} {tfLabel(node)}</code>{to !== undefined && <> → <code>{nodeText(graph, to)}</code></>}</li>)}</ul>
      {gone.some(({ to }) => to !== undefined) && <p className="figure-caption">{T('箭头后面是读属性时直接拿来用的值。')}</p>}
    </section>
  );
}
export function TurbofanView({ analysis, step }: { analysis: TfAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [phase, name] = phaseOf(frame);
  const round = 'round' in frame && analysis.compiles.length > 1 ? T('第 {#0} 次编译。', frame.round + 1) : '';
  const made = frame.kind === 'feedback' ? frame.made : frame.kind === 'call' ? frame.run.made : [];
  return (
    <div className="loopopt-view tf-view">
      <div className="loopopt-status tf-status" role="status">
        <strong>{phase}</strong>
        <span>{sentences([round, name ? T('V8 里负责这一步的是 {#0}', name) : frame.kind === 'complete' && T('{#0} 个运算 · {#1} 次调用', analysis.sites.length, analysis.warm.length + analysis.calls.length)])}</span>
      </div>
      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'feedback' && <SeenTable analysis={analysis} seen={frame.seen} asked={frame.asked} hints={frame.hints} feedback />}
      {frame.kind === 'feedback' && <ObjectTable analysis={analysis} made={frame.made} reached={frame.reached} />}
      {(frame.kind === 'build' || frame.kind === 'inline' || frame.kind === 'access' || frame.kind === 'typed' || frame.kind === 'peeled' || frame.kind === 'escaped' || frame.kind === 'lowered' || frame.kind === 'generic') && (
        <Picture graph={frame.graph} kind={frame.kind} marked={frame.kind === 'inline' ? [...frame.graph.nodes.values()].filter((node) => node.site !== undefined && tfInside(node.site) > 0).map((node) => node.id) : frame.kind === 'typed' ? frame.rewrites.map((item) => item.node) : frame.kind === 'peeled' ? frame.peeled.flatMap(({ copies }) => [...copies.values()]) : frame.kind === 'escaped' ? frame.chosen : frame.kind === 'lowered' ? frame.changed : frame.kind === 'generic' ? frame.calls : []} />
      )}
      {frame.kind === 'inline' && <DecisionTable analysis={analysis} decisions={frame.decisions} />}
      {frame.kind === 'access' && <ReadTable analysis={analysis} graph={frame.graph} reads={frame.reads.filter((read) => !read.writes)} maps={frame.maps} />}
      {frame.kind === 'access' && <WriteTable analysis={analysis} graph={frame.graph} writes={frame.reads.filter((read) => read.writes)} maps={frame.maps} />}
      {frame.kind === 'escaped' && <FateTable analysis={analysis} graph={frame.graph} fates={frame.fates} />}
      {frame.kind === 'escaped' && <RevivalTable analysis={analysis} graph={frame.graph} revivals={frame.revivals} />}
      {frame.kind === 'escaped' && frame.gone.length > 0 && <Gone graph={frame.graph} gone={frame.gone} />}
      {frame.kind === 'lowered' && <BarrierTable graph={frame.graph} />}
      {(frame.kind === 'feedback' || frame.kind === 'access' || frame.kind === 'call') && <MapTable analysis={analysis} maps={frame.maps} made={made} />}
      {(frame.kind === 'feedback' || frame.kind === 'access' || frame.kind === 'call') && <PrototypeTable classes={frame.classes} />}
      {(frame.kind === 'typed' || frame.kind === 'peeled') && frame.rewrites.length > 0 && (
        <Table title={T('换掉的节点')} heads={[T('原来'), T('换成'), T('为什么')]} rows={frame.rewrites.map((item, index) => ({ key: index, cells: [<code key="b">{item.before}</code>, <code key="a">{nodeText(frame.graph, item.node)}</code>, item.why] }))} />
      )}
      {frame.kind === 'typed' && frame.counters.length > 0 && <CounterTable graph={frame.graph} counters={frame.counters} />}
      {frame.kind === 'peeled' && frame.peeled.map((item) => <PeeledTable key={item.loop} graph={frame.graph} peeled={item} merged={frame.merged} />)}
      {(frame.kind === 'typed' || frame.kind === 'needs') && (
        <Table title={frame.kind === 'typed' ? T('每个值的类型') : T('每个值怎样存')} heads={frame.kind === 'typed' ? [T('节点'), T('来自'), T('可能是什么')] : [T('节点'), T('可能是什么'), T('用到多少'), T('-0 和 0'), T('存成')]}
          rows={frame.kind === 'typed'
            ? tfSequence(frame.graph).filter(hasValue).map((node) => ({ key: node.id, cells: [<code key="n">{nodeText(frame.graph, node.id)}</code>, node.site === undefined ? '—' : place(analysis, frame.graph, node.site), tfTypeText(node.type!)] }))
            : frame.choices.filter(({ node }) => hasValue(frame.graph.nodes.get(node)!)).map((item) => ({ key: item.node, cells: [<code key="n">{nodeText(frame.graph, item.node)}</code>, tfTypeText(item.type), NEEDS[item.need], item.need === 'nothing' ? '—' : item.zeros ? T('不分') : T('要分清'), REPS[item.rep]] }))}
          note={frame.kind === 'needs' ? T('这里的类型已经算上了检查：检查通过以后，值一定在这个范围里。') : undefined} />
      )}
      {(frame.kind === 'typed' || frame.kind === 'peeled' || frame.kind === 'generic') && frame.merged.length > 0 && <Merged graph={frame.graph} merged={frame.merged} />}
      {frame.kind === 'machine' && <CodeCard title={T('编译出来的代码')} code={frame.code} origin={(node) => (node.from === undefined ? '' : `#${node.from} ${tfLabel(analysis.compiles[frame.round].final.nodes.get(node.from)!)}`)} />}
      {frame.kind === 'kept' && <CodeCard title={T('编译出来的代码')} code={analysis.compiles[frame.round].code} origin={(node) => (node.from === undefined ? '' : `#${node.from} ${tfLabel(analysis.compiles[frame.round].final.nodes.get(node.from)!)}`)} />}
      {frame.kind === 'builtin' && <BuiltinCards key={frame.name} analysis={analysis} name={frame.name} />}
      {frame.kind === 'call' && <CallCards key={frame.run.call} analysis={analysis} run={frame.run} />}
      {frame.kind === 'complete' && <Complete analysis={analysis} />}
    </div>
  );
}
