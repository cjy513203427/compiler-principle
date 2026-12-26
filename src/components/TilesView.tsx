import { useLayoutEffect, useRef } from 'react';
import { methodName, nodeName, nodeText, patternText, type TiAnalysis, type TiCover, type TiFrame, type TiMethod, type TiNode, type TiTry } from '../compiler/tiles';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-tiles.css';

const METHODS: TiMethod[] = ['small', 'munch', 'best'];
function phaseOf(frame: TiFrame) {
  switch (frame.phase) {
    case 'tree': return T('准备');
    case 'small': return T('办法一');
    case 'munch': return T('办法二');
    case 'sum': return T('回头看');
    default: return T('办法三');
  }
}

/* ------------------------------------------------------------------ the tree */

const HALF = 13;
const halfOf = (node: TiNode) => Math.max(13, [...nodeName(node)].reduce((sum, letter) => sum + (/[一-鿿]/.test(letter) ? 6 : 3.7), 6));
/** Leaves side by side, every other node above the middle of its children. */
function place(nodes: TiNode[]) {
  const root = nodes.at(-1)!;
  const slot = Math.max(32, 2 * Math.max(...nodes.filter(({ children }) => !children.length).map(halfOf)) + 8);
  const at = new Map<number, { x: number; y: number; half: number }>();
  let leaves = 0;
  let depth = 0;
  const walk = (node: TiNode, level: number): number => {
    depth = Math.max(depth, level);
    const xs = node.children.map((child) => walk(child, level + 1));
    const x = xs.length ? (xs[0]! + xs.at(-1)!) / 2 : leaves++ * slot + slot / 2 + 10;
    at.set(node.id, { x, y: level, half: halfOf(node) });
    return x;
  };
  walk(root, 0);
  // Rows move closer together in a deep tree.
  const row = depth > 8 ? 42 : 50;
  for (const spot of at.values()) spot.y = spot.y * row + 22;
  // A short statement on a wide root still needs room for its box.
  const right = Math.max(...[...at.values()].map(({ x, half }) => x + half));
  return { at, width: Math.max(leaves * slot + 20, right + 12), height: depth * row + 54 };
}

/** `tiles`: the nodes covered by each instruction. `costs`: the least cost per node, null where nothing fits. */
function Tree({ analysis, tiles, costs, now }: { analysis: TiAnalysis; tiles?: number[][]; costs?: Map<number, number | null>; now?: TiNode[] }) {
  const { nodes, root } = analysis.program;
  const { at, width, height } = place(nodes);
  const parent = new Map(nodes.flatMap((node) => node.children.map((child) => [child.id, node.id] as const)));
  const tileOf = new Map((tiles ?? []).flatMap((covered, index) => covered.map((id) => [id, index + 1] as const)));
  const title = T('语句的树');
  // On a narrow screen the tree scrolls; keep the node being looked at in the middle.
  const box = useRef<HTMLDivElement>(null);
  const middle = at.get((now?.[0] ?? root).id)!.x;
  useLayoutEffect(() => { const view = box.current; if (view) view.scrollLeft = middle - view.clientWidth / 2; }, [middle, root]);
  return (
    <Card title={title}>
      <div ref={box} className="tl-scroll" tabIndex={0} aria-label={T('语句的树，可横向滚动')}>
        <svg className="tl-tree" width={width} height={height} role="img" aria-label={T('「{#0}」的树，{#1} 个节点', nodeText(root), nodes.length)}>
          {nodes.map(({ id }) => {
            const up = parent.get(id);
            if (up === undefined) return null;
            const [from, to] = [at.get(up)!, at.get(id)!];
            const tile = tileOf.get(id);
            const same = tile !== undefined && tile === tileOf.get(up);
            return <line key={id} className={same ? `joined t${tile % 6}` : undefined} x1={from.x} y1={from.y + HALF} x2={to.x} y2={to.y - HALF} />;
          })}
          {nodes.map((node) => {
            const { x, y, half } = at.get(node.id)!;
            const tile = tileOf.get(node.id);
            const top = tile !== undefined && tileOf.get(parent.get(node.id) ?? -1) !== tile;
            const cost = costs?.get(node.id);
            return (
              <g key={node.id} className={`${tile === undefined ? '' : `t${tile % 6}`}${now?.includes(node) ? ' now' : ''}`}>
                <rect x={x - half} y={y - HALF} width={half * 2} height={HALF * 2} rx={5} />
                <text x={x} y={y + 4} textAnchor="middle">{nodeName(node)}</text>
                {top && <><circle cx={x + half} cy={y - HALF + 1} r={7} /><text className="badge" x={x + half} y={y - HALF + 4.5} textAnchor="middle">{tile}</text></>}
                {cost !== undefined && <text className="cost" x={x} y={y + HALF + 11} textAnchor="middle">{cost ?? '–'}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      {tiles && tiles.length > 0 && <p className="tl-note">{T('颜色和编号相同的节点，由同一条指令盖住。')}</p>}
      {root.op === 'store' && !tiles && !costs && <p className="tl-note">{T('等号左边那一支算出地址，右边那一支算出要写的值。')}</p>}
      {costs && <p className="tl-note">{T('节点下面是把它放进寄存器的最低代价，横线表示做不到。')}</p>}
    </Card>
  );
}

/* ------------------------------------------------------- the table of machine */

function Table({ analysis }: { analysis: TiAnalysis }) {
  const title = T('指令表');
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table tl-table">
          <thead><tr><th>{T('指令')}</th><th>{T('代价')}</th><th>{T('模式')}</th><th>{T('节点数')}</th></tr></thead>
          <tbody>{analysis.program.rules.map((rule) => <tr key={rule.index}><td><code>{rule.name}</code></td><td>{rule.cost}</td><td><code className="pattern">{patternText(rule)}</code></td><td>{rule.size}</td></tr>)}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}
function Choices({ frame }: { frame: Extract<TiFrame, { phase: 'munch' }> }) {
  const title = T('从这里能盖的指令');
  if (!frame.tries.length) return null;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table tl-table">
          <thead><tr><th>{T('指令')}</th><th>{T('模式')}</th><th>{T('节点数')}</th><th>{T('代价')}</th></tr></thead>
          <tbody>
            {frame.tries.map(({ rule }) => (
              <tr key={rule.index} className={rule === frame.chosen ? 'chosen' : undefined}><td><code>{rule.name}</code></td><td><code className="pattern">{patternText(rule)}</code></td><td>{rule.size}</td><td>{rule.cost}</td></tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}
/** 4 + f(+) 10 + f(b) 3 */
const sumText = ({ rule, holes, costs }: TiTry) => [String(rule.cost), ...holes.map((hole, index) => `f(${nodeName(hole)}) ${costs[index] ?? '–'}`)].join(' + ');
function Labels({ analysis, at }: { analysis: TiAnalysis; at: TiNode[] }) {
  const title = T('每种盖法要花多少');
  const labels = analysis.labels.filter(({ node }) => at.includes(node));
  // Equal leaves need to be listed only once.
  const rows = labels.filter(({ node }, index) => labels.findIndex((one) => nodeName(one.node) === nodeName(node)) === index);
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table tl-table">
          <thead><tr><th>{T('节点')}</th><th>{T('指令')}</th><th>{T('指令的代价 + 操作数的代价')}</th><th>{T('合计')}</th></tr></thead>
          <tbody>
            {rows.flatMap(({ node, tries, best }) => (tries.length ? tries.map((one, index) => (
              <tr key={`${node.id}-${one.rule.index}`} className={one === best ? 'chosen' : undefined}>
                <td><code>{index ? '' : nodeName(node)}</code></td><td><code>{one.rule.name}</code></td><td>{sumText(one)}</td><td>{one.total ?? T('走不通')}</td>
              </tr>
            )) : [<tr key={node.id}><td><code>{nodeName(node)}</code></td><td colSpan={2}>{T('没有能用的指令')}</td><td>–</td></tr>]))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}

/* ----------------------------------------------------------- the instructions */

function CodeList({ cover }: { cover: TiCover }) {
  return (
    <ol className="tl-code" tabIndex={0} aria-label={T('{#0}写出的指令，可横向滚动', methodName(cover.method))}>
      {cover.code.map(({ text, rule }, index) => <li key={index}><code>{text}</code><span>{rule.cost}</span></li>)}
      <li className="total"><span>{T('合计')}</span><span>{cover.cost}</span></li>
    </ol>
  );
}
const Code = ({ cover }: { cover: TiCover }) => (cover.stuck ? null : <Card title={T('写出的指令和代价')}><CodeList cover={cover} /></Card>);

function Sum({ analysis }: { analysis: TiAnalysis }) {
  const { covers, ways, attempts, values, expected } = analysis;
  const title = T('三种办法并排看');
  const done = METHODS.filter((method) => !covers[method].stuck);
  return (
    <>
      <Card title={title}>
        <Scroll label={title}>
          <table className="loopopt-table tl-table">
            <thead><tr><th>{T('办法')}</th><th>{T('指令')}</th><th>{T('代价')}</th><th>{T('寄存器数')}</th><th>{T('执行的结果')}</th></tr></thead>
            <tbody>
              {METHODS.map((method) => {
                const { stuck, tiles, cost, registers, outcome } = covers[method];
                return <tr key={method}><th scope="row">{methodName(method)}</th>{stuck ? <td colSpan={4}>{T('铺不满')}</td> : <><td>{tiles.length}</td><td>{cost}</td><td>{registers}</td><td className="outcome">{outcome}</td></>}</tr>;
              })}
            </tbody>
          </table>
        </Scroll>
        <dl className="tl-facts">
          <div><dt>{T('铺法一共有')}</dt><dd>{String(ways)}</dd></div>
          <div><dt>{T('动态规划试的次数')}</dt><dd>{attempts}</dd></div>
          {values.length > 0 && <div><dt>{T('执行时假设')}</dt><dd>{values.map(([name, value]) => `${name} = ${value}`).join(', ')}</dd></div>}
          <div><dt>{T('直接算这条语句')}</dt><dd>{expected}</dd></div>
        </dl>
      </Card>
      {done.length > 0 && <Card title={T('写出的指令和代价')}><div className="tl-codes">{done.map((method) => <section key={method}><h4>{methodName(method)}</h4><CodeList cover={covers[method]} /></section>)}</div></Card>}
    </>
  );
}

export function TilesView({ analysis, step }: { analysis: TiAnalysis; step: number }) {
  const { frames, covers, labels, program } = analysis;
  const at = Math.min(step, frames.length - 1);
  const frame = frames[at]!;
  const laid = (cover: TiCover) => cover.tiles.map(({ covered }) => covered);
  const failed = (frame.phase === 'small' && covers.small.stuck) || (frame.phase === 'munch' && !frame.chosen) || (covers.best.stuck && (frame.phase === 'sum' || (frame.phase === 'label' && frame.at[0] === program.root)));
  const inner = labels.filter(({ node }) => node.children.length).map(({ node }) => node.id);
  const known = frame.phase !== 'label' ? undefined : new Map(labels.filter(({ node }) => !node.children.length || inner.indexOf(node.id) < frame.done).map(({ node, best }) => [node.id, best?.total ?? null]));
  const last = frame.phase === 'munch' && frames[at + 1]?.phase !== 'munch';
  return (
    <div className="loopopt-view lcm-view pg-view tl-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong><span>{frame.title}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {frame.phase === 'sum' ? <Sum analysis={analysis} /> : frame.phase === 'munch' ? <Tree analysis={analysis} tiles={frame.laid} now={[frame.at]} />
        : frame.phase === 'label' ? <Tree analysis={analysis} costs={known!} now={frame.at.length > 1 ? undefined : frame.at} />
        : <Tree analysis={analysis} tiles={frame.phase === 'tree' ? undefined : laid(covers[frame.phase === 'small' ? 'small' : 'best'])} />}
      {frame.phase === 'tree' && <Table analysis={analysis} />}
      {frame.phase === 'munch' && <Choices frame={frame} />}
      {frame.phase === 'label' && <Labels analysis={analysis} at={frame.at} />}
      {frame.phase === 'small' && <Code cover={covers.small} />}
      {last && <Code cover={covers.munch} />}
      {frame.phase === 'emit' && <Code cover={covers.best} />}
    </div>
  );
}
