import { useState } from 'react';
import {
  BU_VERSIONS,
  candidatesAt,
  nonterminalText,
  ruleText,
  stopText,
  verdictText,
  versionName,
  type BuFrame,
  type BursAnalysis,
  type BuVersion,
  type Label,
} from '../compiler/burs';
import { MACHINES, machineName, type MachineId } from '../compiler/burs-machines';
import { treeText, type StatementTree, type TreeNode } from '../compiler/treelang';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-burs.css';

const listText = (values: number[]) => values.join(', ') || T('无');

function phaseOf(frame: BuFrame) {
  switch (frame.kind) {
    case 'trees':
      return T('语句变成树');
    case 'rules':
      return T('机器的规则表');
    case 'version':
      return T('{#0} · {#1}', machineName[frame.machine], versionName(frame.version));
    case 'label':
      return T('从叶子往上算');
    case 'states':
      return T('把比较提前做完');
    case 'compare':
      return T('两台机器、四个版本对照');
  }
}

function nodeText(node: TreeNode): string {
  switch (node.op) {
    case 'LOAD':
      return T('读 [ ]');
    case 'STORE':
      return T('写 [ ]');
    case 'SET':
      return `${node.name} =`;
    case 'ADD':
      return '+';
    case 'SUB':
      return '−';
    case 'MUL':
      return '×';
    case 'PRINT':
      return 'print';
    default:
      return treeText(node);
  }
}

const ROW = 64;
const HALF = 15;
/** Half the width of a node's box; the monospace letters are about 7 units wide, Chinese ones 12. */
const halfOf = (node: TreeNode) => Math.max(17, [...nodeText(node)].reduce((sum, letter) => sum + (/[一-鿿]/.test(letter) ? 6 : 3.7), 9));
/** Leaves side by side, every other node above the middle of its children. */
function place(tree: StatementTree) {
  const slot = Math.max(78, 2 * Math.max(...tree.nodes.map(halfOf)) + 10);
  const at = new Map<number, { x: number; y: number; half: number }>();
  let leaves = 0;
  let depth = 0;
  const walk = (node: TreeNode, level: number): number => {
    depth = Math.max(depth, level);
    const xs = node.children.map((child) => walk(child, level + 1));
    const x = xs.length ? (xs[0] + xs.at(-1)!) / 2 : leaves++ * slot + slot / 2 + 8;
    at.set(node.id, { x, y: level * ROW + 24, half: halfOf(node) });
    return x;
  };
  walk(tree.root, 0);
  return { at, width: Math.max(leaves * slot + 16, 220), height: depth * ROW + 62 };
}

function TreeFigure({ tree, tiles, labels, active }: { tree: StatementTree; tiles?: number[]; labels?: Label[]; active?: number }) {
  const { at, width, height } = place(tree);
  const parent = new Map(tree.nodes.flatMap((node) => node.children.map((child) => [child.id, node.id] as const)));
  const done = (node: TreeNode) => active === undefined || node.id <= active;
  const count = tiles ? Math.max(0, ...tiles) : 0;
  return (
    <div className="bu-tree-scroll" tabIndex={0} aria-label={T('语句的树，可横向滚动')}>
      <svg className="bu-tree" width={width} height={height} role="img"
        aria-label={tiles ? T('「{#0}」的树，{#1} 个节点，分成 {#2} 块', treeText(tree.root), tree.nodes.length, count) : T('「{#0}」的树，{#1} 个节点', treeText(tree.root), tree.nodes.length)}>
        {tree.nodes.map((node) => {
          const up = parent.get(node.id);
          if (up === undefined) return null;
          const [from, to] = [at.get(up)!, at.get(node.id)!];
          const same = tiles && tiles[node.id] && tiles[node.id] === tiles[up];
          return <line key={node.id} className={same ? `bu-edge bu-joined bu-t${tiles[up] % 6}` : 'bu-edge'} x1={from.x} y1={from.y + HALF} x2={to.x} y2={to.y - HALF} />;
        })}
        {tree.nodes.map((node) => {
          const { x, y, half } = at.get(node.id)!;
          const tile = tiles?.[node.id];
          const top = tile && tiles![parent.get(node.id) ?? -1] !== tile;
          const label = labels && done(node) ? labels[node.id] : undefined;
          const shown = label && (['tmp', 'stmt'] as const).find((name) => label[name]);
          return (
            <g key={node.id} className={`bu-node ${tile ? `bu-t${tile % 6}` : ''} ${node.id === active ? 'current' : ''} ${done(node) ? '' : 'later'}`}>
              <rect x={x - half} y={y - HALF} width={half * 2} height={HALF * 2} rx={6} />
              <text x={x} y={y + 4} textAnchor="middle">{nodeText(node)}</text>
              {top && (
                <>
                  <circle cx={x + half} cy={y - HALF} r={8} />
                  <text className="bu-badge" x={x + half} y={y - HALF + 4} textAnchor="middle">{tile}</text>
                </>
              )}
              {shown && <text className="bu-least" x={x} y={y + HALF + 12} textAnchor="middle">{`${shown} ${label![shown]!.cost}`}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function TreesCard({ analysis }: { analysis: BursAnalysis }) {
  const { trees, focus } = analysis;
  return (
    <section className="loopopt-card" aria-label={T('每条语句的树')}>
      <h3>{T('第 {#0} 行的树', trees[focus.statement].line)}</h3>
      <TreeFigure tree={trees[focus.statement]} />
      <div className="table-scroll" tabIndex={0} aria-label={T('每条语句的树，可横向滚动')}>
        <table className="loopopt-table bu-table">
          <thead>
            <tr><th>{T('行')}</th><th>{T('树写成一行')}</th><th>{T('节点')}</th></tr>
          </thead>
          <tbody>
            {trees.map((tree) => (
              <tr key={tree.statement} className={tree.statement === focus.statement ? 'current' : undefined}>
                <td>{tree.line}</td>
                <td><code>{treeText(tree.root)}</code></td>
                <td>{tree.nodes.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('&a 是数组 a 的地址；方括号表示读或写这个地址上的内存。')}</p>
    </section>
  );
}

function RulesTable({ analysis, machine }: { analysis: BursAnalysis; machine: MachineId }) {
  const { grammar } = analysis.machines[machine];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的规则表，可横向滚动', machineName[machine])}>
      <table className="loopopt-table bu-table">
        <thead>
          <tr><th>{T('变成')}</th><th>{T('树上的一块')}</th><th>{T('指令')}</th><th>{T('代价')}</th></tr>
        </thead>
        <tbody>
          {grammar.rules.map((rule) => (
            <tr key={rule.id} className={rule.ops.length ? undefined : 'bu-quiet'}>
              <td><code>{rule.lhs}</code></td>
              <td><code>{rule.shape}</code></td>
              <td>{rule.asm ? <code>{rule.asm}</code> : rule.lhs === 'stmt' ? T('不需要指令') : T('没有，只是操作数的写法')}</td>
              <td>{grammar.cost[rule.id]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RulesCard({ analysis }: { analysis: BursAnalysis }) {
  const first = analysis.focus.machine;
  const names = [...new Set(MACHINES.flatMap((machine) => analysis.machines[machine].grammar.nonterminals))].filter((name) => nonterminalText(name) !== nonterminalText(''));
  return (
    <section className="loopopt-card" aria-label={T('机器的规则表')}>
      <h3>{T('左边的名字是什么意思')}</h3>
      <dl className="bu-names">
        {names.map((name) => (
          <div key={name}><dt><code>{name}</code></dt><dd>{nonterminalText(name)}</dd></div>
        ))}
      </dl>
      <p className="machines-meta">{T('其余的名字（例如 imm、pow、n8）都表示符合某种条件的常数。')}</p>
      {[first, ...MACHINES.filter((machine) => machine !== first)].map((machine) => (
        <details key={machine} open={machine === first}>
          <summary>{T('{#0} 的规则：{#1} 条', machineName[machine], analysis.machines[machine].grammar.rules.length)}</summary>
          <RulesTable analysis={analysis} machine={machine} />
        </details>
      ))}
      <p className="figure-caption">{T('加和乘的两边可以交换，匹配时两种次序都试。代价相同就用排在前面的规则。')}</p>
    </section>
  );
}

function CoverCard({ analysis, machine, version, statement }: { analysis: BursAnalysis; machine: MachineId; version: BuVersion; statement: number }) {
  const tree = analysis.trees[statement];
  const code = analysis.machines[machine].compiled[version].statements[statement];
  return (
    <>
      <TreeFigure tree={tree} tiles={code.tiles} />
      <div className="table-scroll" tabIndex={0} aria-label={T('第 {#0} 行的指令，可横向滚动', tree.line)}>
        <table className="loopopt-table bu-table bu-code-table">
          <thead>
            <tr><th>{T('瓦片')}</th><th>{T('指令')}</th><th>{T('代价')}</th></tr>
          </thead>
          <tbody>
            {code.instructions.map((instruction, index) => (
              <tr key={index}>
                <td>{instruction.tile ? <span className={`bu-chip bu-t${instruction.tile % 6}`}>{instruction.tile}</span> : '—'}</td>
                <td><code>{instruction.text}</code></td>
                <td>{instruction.cost}</td>
              </tr>
            ))}
            <tr className="bu-total"><td /><td>{T('合计')}</td><td>{code.cost}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('每个编号是一块瓦片：同一个编号的节点由同一条指令盖住（ARM 装入大的常数和地址要两条）。没有编号的树根不需要指令。t1、t2 是放中间结果的寄存器。')}</p>
    </>
  );
}

function VersionCard({ analysis, machine, version }: { analysis: BursAnalysis; machine: MachineId; version: BuVersion }) {
  const { reference, focus } = analysis;
  const { runs, verdicts, compiled } = analysis.machines[machine];
  const run = runs[version];
  const { spoiled } = compiled[version];
  // The wrong version is shown on the line where it goes wrong.
  const statement = spoiled ? analysis.trees.findIndex((tree) => tree.line === spoiled.line) : focus.statement;
  return (
    <>
      <section className="loopopt-card" aria-label={T('这一版怎样盖住树')}>
        <h3>{T('第 {#0} 行：「{#1}」', analysis.trees[statement].line, treeText(analysis.trees[statement].root))}</h3>
        <CoverCard analysis={analysis} machine={machine} version={version} statement={statement} />
      </section>
      <section className="loopopt-card" aria-label={T('这一版的运行结果')}>
        <h3>{T('整段程序的运行结果')}</h3>
        <dl className="bu-pairs">
          <dt>{T('代价')}</dt>
          <dd>{T('{#0}，共执行 {#1} 条指令；读内存 {#2} 次，写 {#3} 次', run.cost, run.instructions, run.reads, run.writes)}</dd>
          {spoiled && (
            <>
              <dt>{T('改错的变量')}</dt>
              <dd>{T('{#0}，第 {#1} 行的 {#2}', spoiled.variable, spoiled.line, spoiled.text)}</dd>
            </>
          )}
          <dt>{T('输出')}</dt>
          <dd>{T('{#0}；应该是 {#1}', listText(run.output), listText(reference.output))}</dd>
          <dt>{T('判定')}</dt>
          <dd className={`bu-verdict bu-${verdicts[version]}`}>{verdictText(verdicts[version])}</dd>
        </dl>
      </section>
    </>
  );
}

function LabelCard({ analysis, node }: { analysis: BursAnalysis; node: number }) {
  const { focus, trees, machines } = analysis;
  const own = machines[focus.machine];
  const tree = trees[focus.statement];
  const current = tree.nodes[node];
  const candidates = candidatesAt(own, focus.statement, current);
  return (
    <section className="loopopt-card" aria-label={T('从叶子往上算')}>
      <h3>{T('节点「{#0}」能变成什么', treeText(current))}</h3>
      <TreeFigure tree={tree} labels={own.labels[focus.statement]} active={node} />
      <div className="table-scroll" tabIndex={0} aria-label={T('这个节点试过的规则，可横向滚动')}>
        <table className="loopopt-table bu-table bu-candidates">
          <thead>
            <tr><th>{T('规则')}</th><th>{T('怎么算')}</th><th>{T('合计')}</th><th>{T('结果')}</th></tr>
          </thead>
          <tbody>
            {candidates.map((candidate, index) => (
              <tr key={index} className={candidate.kept ? 'bu-kept' : 'bu-quiet'}>
                <td><code>{ruleText(candidate.rule)}</code></td>
                <td><code>{[String(candidate.own), ...candidate.parts.map((part) => `${part.need} ${part.cost}`)].join(' + ')}</code></td>
                <td>{candidate.total}</td>
                <td>{candidate.kept ? T('留下') : T('有更省的')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('“怎么算”里，第一个数是规则自己的代价，后面是每一部分变成那个名字已经花掉的代价。树上标着变成 tmp 的最小代价。')}</p>
    </section>
  );
}

function StatesCard({ analysis }: { analysis: BursAnalysis }) {
  const { focus, trees, machines, nodes } = analysis;
  const tree = trees[focus.statement];
  const states = machines[focus.machine].table.perNode[focus.statement];
  return (
    <section className="loopopt-card" aria-label={T('把比较提前做完')}>
      <h3>{T('给节点标记要做多少事')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('两种标记办法的工作量，可横向滚动')}>
        <table className="loopopt-table bu-table bu-work">
          <thead>
            <tr><th>{T('机器')}</th><th>{T('动态规划：编译时试规则')}</th><th>{T('查表：编译时查')}</th><th>{T('提前做好的表')}</th></tr>
          </thead>
          <tbody>
            {MACHINES.map((machine) => (
              <tr key={machine}>
                <td>{machineName[machine]}</td>
                <td>{T('{#0} 次', machines[machine].tries)}</td>
                <td>{T('{#0} 次', nodes)}</td>
                <td>{T('{#0} 个状态，{#1} 格', machines[machine].table.states, machines[machine].table.entries)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4>{T('第 {#0} 行每个节点查到的状态（{#1}）', tree.line, machineName[focus.machine])}</h4>
      <div className="table-scroll" tabIndex={0} aria-label={T('每个节点的状态，可横向滚动')}>
        <table className="loopopt-table bu-table">
          <thead>
            <tr><th>{T('节点')}</th><th>{T('拿什么去查')}</th><th>{T('查到的状态')}</th></tr>
          </thead>
          <tbody>
            {tree.nodes.map((node) => (
              <tr key={node.id}>
                <td><code>{treeText(node)}</code></td>
                <td>{node.children.length ? `${nodeText(node)} ${node.children.map((child) => `#${states[child.id]}`).join(' ')}` : node.op === 'CONST' ? T('常数 {#0}', node.value!) : node.op === 'VAR' ? T('变量') : T('数组的地址')}</td>
                <td>#{states[node.id]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('状态里记着：变成每个名字，用哪条规则，比最省的那种多花多少。两个节点的状态相同，后面的选择就一样。')}</p>
    </section>
  );
}

function ComparePanel({ analysis }: { analysis: BursAnalysis }) {
  const { reference, focus, machines, trees } = analysis;
  const [machine, setMachine] = useState<MachineId>(focus.machine);
  const [version, setVersion] = useState<BuVersion>('best');
  const [statement, setStatement] = useState(focus.statement);
  return (
    <>
      <section className="loopopt-card loopopt-equivalence" aria-label={T('两台机器、四个版本对照')}>
        <h3>{T('两台机器、四个版本对照')}</h3>
        <p className="machines-meta">{T('参考执行（直接走语法树，不选指令）：输出 {#0} · {#1}', listText(reference.output), stopText(analysis))}</p>
        <div className="table-scroll" tabIndex={0} aria-label={T('各版本的代价，可横向滚动')}>
          <table className="loopopt-table bu-table bu-compare">
            <thead>
              <tr><th>{T('机器')}</th><th>{T('版本')}</th><th>{T('判定')}</th><th>{T('代价')}</th><th>{T('指令')}</th><th>{T('读内存')}</th><th>{T('写内存')}</th></tr>
            </thead>
            <tbody>
              {MACHINES.flatMap((id) =>
                BU_VERSIONS.map((name) => (
                  <tr key={`${id}-${name}`} className={machines[id].verdicts[name] === 'same' ? undefined : 'bu-bad'}>
                    <td>{machineName[id]}</td>
                    <td>{versionName(name)}</td>
                    <td>{verdictText(machines[id].verdicts[name])}</td>
                    <td>{machines[id].runs[name].cost}</td>
                    <td>{machines[id].runs[name].instructions}</td>
                    <td>{machines[id].runs[name].reads}</td>
                    <td>{machines[id].runs[name].writes}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </section>
      <section className="loopopt-card" aria-label={T('自己挑一棵树看')}>
        <h3>{T('自己挑一棵树看')}</h3>
        <div className="bu-choices">
          <label>
            {T('语句')}
            <select value={statement} onChange={(event) => setStatement(Number(event.target.value))}>
              {trees.map((tree) => <option key={tree.statement} value={tree.statement}>{T('第 {#0} 行：{#1}', tree.line, treeText(tree.root))}</option>)}
            </select>
          </label>
          <label>
            {T('机器')}
            <select value={machine} onChange={(event) => setMachine(event.target.value as MachineId)}>
              {MACHINES.map((id) => <option key={id} value={id}>{machineName[id]}</option>)}
            </select>
          </label>
          <label>
            {T('版本')}
            <select value={version} onChange={(event) => setVersion(event.target.value as BuVersion)}>
              {BU_VERSIONS.map((name) => <option key={name} value={name}>{versionName(name)}</option>)}
            </select>
          </label>
        </div>
        <CoverCard analysis={analysis} machine={machine} version={version} statement={statement} />
      </section>
    </>
  );
}

/** The program, with the instructions one version chose under each statement. */
function Listing({ analysis, machine, version, line }: { analysis: BursAnalysis; machine: MachineId; version?: BuVersion; line?: number }) {
  const code = version && analysis.machines[machine].compiled[version].statements;
  return (
    <div className="code-rows loopopt-rows machines-rows bu-code" role="list" aria-label={T('程序与选出来的指令')}>
      {analysis.program.source.split('\n').map((text, index) => {
        const own = code ? code.filter((statement) => statement.line === index + 1).flatMap((statement) => statement.instructions) : [];
        return (
          <div key={index} role="listitem" className={`code-row ${index + 1 === line ? 'current' : ''}`}>
            <span>{index + 1}</span>
            <code>{text || ' '}</code>
            {own.length > 0 && (
              <ul className="bu-lines" aria-label={T('第 {#0} 行的指令', index + 1)}>
                {own.map((instruction, at) => <li key={at}><code>{instruction.text}</code></li>)}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function BursView({ analysis, step }: { analysis: BursAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { focus, machines, trees, nodes } = analysis;
  const totals = (machine: MachineId) => T('{#0} 的代价 {#1} → {#2}', machineName[machine], machines[machine].runs.single.cost, machines[machine].runs.best.cost);
  const machine = frame.kind === 'version' ? frame.machine : focus.machine;
  const version = frame.kind === 'version' ? frame.version : frame.kind === 'compare' ? 'best' : undefined;
  return (
    <div className="loopopt-view burs-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('{#0} 棵树，{#1} 个节点 · {#2} · {#3}', trees.length, nodes, totals('x86'), totals('arm'))}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'trees' && <TreesCard analysis={analysis} />}
      {frame.kind === 'rules' && <RulesCard analysis={analysis} />}
      {frame.kind === 'version' && <VersionCard analysis={analysis} machine={frame.machine} version={frame.version} />}
      {frame.kind === 'label' && <LabelCard analysis={analysis} node={frame.node} />}
      {frame.kind === 'states' && <StatesCard analysis={analysis} />}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{version ? T('程序 · {#0}', `${machineName[machine]} · ${versionName(version)}`) : T('程序')}</h3>
        <Listing analysis={analysis} machine={machine} version={version} line={frame.kind === 'compare' ? undefined : trees[focus.statement].line} />
      </section>
    </div>
  );
}
