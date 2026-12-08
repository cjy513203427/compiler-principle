import type { Compilation } from '../compiler';
import { instructionText as machineText } from '../compiler/codegen/x64';
import { instructionText } from '../compiler/ir';
import type { DagBlock, IrFormsAnalysis, IrFormsFrame, LevelStatement } from '../compiler/irforms';
import { bytecodeText, type Execution } from '../compiler/vm';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import { ParseTree } from './GrammarView';
import '../styles-grammar.css';
import '../styles-loopopt.css';
import '../styles-irforms.css';

const phaseOf = (kind: IrFormsFrame['kind']) =>
  kind === 'levels' || kind === 'statement' ? 0 : kind === 'quads' || kind === 'triples' || kind === 'rpn' ? 1 : kind === 'complete' ? 3 : 2;
const phaseNames = () => [T('四个层次'), T('三种写法'), T('有向无环图'), T('小结')];
const stopText = (execution: Execution) =>
  execution.error?.message || (execution.limited ? T('达到上限') : T('正常结束'));

function Listing({ lines, label }: { lines: [number, string][]; label: string }) {
  return (
    <div className="code-rows loopopt-rows irf-listing" role="list" aria-label={label}>
      {lines.length ? lines.map(([index, text]) => (
        <div key={index} role="listitem" className="code-row">
          <span>{index}</span>
          <code>{text}</code>
        </div>
      )) : <p className="irf-empty">{T('（这一层没有对应的指令）')}</p>}
    </div>
  );
}

function LevelTable({ analysis }: { analysis: IrFormsAnalysis }) {
  const { hir, mir, pcode, lir } = analysis.facts;
  return (
    <section className="loopopt-card" aria-label={T('四个层次')}>
      <h3>{T('同一段程序的四个层次')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('四个层次的对照，可横向滚动')}>
        <table className="loopopt-table">
          <thead><tr><th>{T('层次')}</th><th>{T('本页用的')}</th><th>{T('规模')}</th><th>{T('这一层还看得到什么')}</th></tr></thead>
          <tbody>
            <tr><td>HIR</td><td>{T('语法树')}</td><td>{T('{#0} 个节点', hir.nodes)}</td>
              <td>{T('if / while {#0} 个，表达式最深 {#1} 层，声明了 {#2} 个名字', hir.structured, hir.depth, hir.names)}</td></tr>
            <tr><td>MIR</td><td>{T('三地址代码')}</td><td>{T('{#0} 条指令', mir.instructions)}</td>
              <td>{T('临时变量 {#0} 个，标签 {#1} 个，跳转 {#2} 条', mir.temps, mir.labels, mir.jumps)}</td></tr>
            <tr><td>P-code</td><td>{T('字节码')}</td><td>{T('{#0} 条指令', pcode.instructions)}</td>
              <td>{T('LOAD {#0} 条、STORE {#1} 条，操作数栈最深 {#2} 个值，运行时执行 {#3} 条', pcode.loads, pcode.stores, pcode.maxStack, pcode.executed)}</td></tr>
            {lir ? (
              <tr><td>LIR</td><td>{T('x86-64 汇编')}</td><td>{T('{#0} 条指令', lir.instructions)}</td>
                <td>{T('用到 {#0} 个寄存器、{#1} 个栈槽；检查 {#2} 条，序曲和尾声 {#3} 条，运行时执行 {#4} 条', lir.registers, lir.slots, lir.checks, lir.frame, lir.executed)}</td></tr>
            ) : (
              <tr><td>LIR</td><td>{T('x86-64 汇编')}</td><td>—</td><td>{T('这段程序没能生成 x86-64 汇编。')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function StatementTable({ analysis, current }: { analysis: IrFormsAnalysis; current?: number }) {
  const lir = Boolean(analysis.codegen);
  return (
    <section className="loopopt-card" aria-label={T('每条语句在各层的条数')}>
      <h3>{T('每条语句在各层的条数')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每条语句在各层的条数，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>{T('行')}</th><th>{T('语句')}</th><th>{T('语法树节点')}</th><th>{T('三地址代码')}</th><th>{T('字节码')}</th>{lir && <th>{T('x86-64 汇编')}</th>}</tr>
          </thead>
          <tbody>
            {analysis.statements.map((stmt, index) => (
              <tr key={stmt.nodeId} className={index === current ? 'current' : ''}>
                <td>{stmt.line}</td><td><code>{stmt.source}</code></td><td>{stmt.hirCount}</td>
                <td>{stmt.tac.length}</td><td>{stmt.bytecode.length}</td>{lir && <td>{stmt.machine.length}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Ladder({ result, analysis, stmt }: { result: Compilation; analysis: IrFormsAnalysis; stmt: LevelStatement }) {
  const ir = result.ir!, bytecode = result.baselineBytecode!, machine = analysis.codegen?.program;
  return (
    <section className="loopopt-card" aria-label={T('这条语句在各层的样子')}>
      <h3>{Tx('第 {#0} 行 {#1}', stmt.line, <code>{stmt.source}</code>)}</h3>
      <div className="irf-ladder">
        <div>
          <h4>{T('HIR · 语法树')}</h4>
          <div className="irf-tree" tabIndex={0} aria-label={T('这条语句的语法树，可横向滚动')}>
            <ParseTree nodes={stmt.hir} step={0} label={T('这条语句的语法树')} />
          </div>
        </div>
        <div>
          <h4>{T('MIR · 三地址代码')}</h4>
          <Listing lines={stmt.tac.map((index) => [index, instructionText(ir[index])])} label={T('这条语句的三地址代码')} />
        </div>
        <div>
          <h4>{T('P-code · 字节码')}</h4>
          <Listing lines={stmt.bytecode.map((index) => [index, bytecodeText(bytecode[index])])} label={T('这条语句的字节码')} />
        </div>
        <div>
          <h4>{T('LIR · x86-64 汇编')}</h4>
          {machine
            ? <Listing lines={stmt.machine.map((index) => [index, machineText(machine[index])])} label={T('这条语句的 x86-64 汇编')} />
            : <p className="irf-empty">{T('这段程序没能生成 x86-64 汇编。')}</p>}
        </div>
      </div>
      <p className="figure-caption">{T('左边的编号是指令在整段代码里的位置。x86-64 汇编里，函数开头和结尾的序曲、尾声以及报错处理不属于任何一条语句，没有列在这里。')}</p>
    </section>
  );
}

function QuadTable({ analysis }: { analysis: IrFormsAnalysis }) {
  return (
    <section className="loopopt-card" aria-label={T('四元式')}>
      <h3>{T('四元式：{#0} 行', analysis.quads.length)}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('四元式，可横向滚动')}>
        <table className="loopopt-table irf-table">
          <thead><tr><th>#</th><th>{T('运算')}</th><th>{T('输入 1')}</th><th>{T('输入 2')}</th><th>{T('结果')}</th></tr></thead>
          <tbody>
            {analysis.quads.map((row) => (
              <tr key={row.index}><td>({row.index})</td><td><code>{row.op}</code></td><td><code>{row.arg1}</code></td><td><code>{row.arg2}</code></td><td><code>{row.result}</code></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('goto 和 ifFalse 的“结果”一栏写跳转目标的行号。')}</p>
    </section>
  );
}

function TripleTable({ result, analysis }: { result: Compilation; analysis: IrFormsAnalysis }) {
  const ir = result.ir!;
  const saved = (tac: number) => {
    const instruction = ir[tac];
    return instruction.op === 'binary' && /^t\d+$/.test(instruction.dest) ? instruction.dest : '';
  };
  return (
    <section className="loopopt-card" aria-label={T('三元式')}>
      <h3>{T('三元式：{#0} 行', analysis.triples.length)}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('三元式，可横向滚动')}>
        <table className="loopopt-table irf-table">
          <thead><tr><th>#</th><th>{T('运算')}</th><th>{T('输入 1')}</th><th>{T('输入 2')}</th><th>{T('省掉的名字')}</th></tr></thead>
          <tbody>
            {analysis.triples.map((row) => (
              <tr key={row.index}>
                <td>({row.index})</td><td><code>{row.op}</code></td>
                <td><code className={row.arg1.startsWith('(') ? 'irf-ref' : ''}>{row.arg1}</code></td>
                <td><code className={row.arg2.startsWith('(') ? 'irf-ref' : ''}>{row.arg2}</code></td>
                <td>{row.op !== '=' && saved(row.tac) ? <code>{saved(row.tac)}</code> : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('带括号的 (k) 指第 k 行算出的值；goto 和 ifFalse 里的 (k) 是跳转目标。用一张执行顺序表指向三元式，挪动时只改这张表，叫间接三元式。')}</p>
    </section>
  );
}

function RpnCard({ result, analysis }: { result: Compilation; analysis: IrFormsAnalysis }) {
  const tree = analysis.treeCode, baseline = result.baseline!;
  const versions: [string, number, Execution][] = [
    [T('经三地址代码生成'), result.baselineBytecode!.length, baseline],
    [T('直接从语法树生成'), tree.code.length, tree.execution],
  ];
  return (
    <>
      <section className="loopopt-card" aria-label={T('逆波兰式')}>
        <h3>{T('逆波兰式与从树直接生成的字节码')}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('逆波兰式，可横向滚动')}>
          <table className="loopopt-table">
            <thead><tr><th>{T('行')}</th><th>{T('语句')}</th><th>{T('逆波兰式')}</th><th>{T('从树生成的字节码')}</th></tr></thead>
            <tbody>
              {analysis.statements.map((stmt) => (
                <tr key={stmt.nodeId}>
                  <td>{stmt.line}</td><td><code>{stmt.source}</code></td><td><code>{stmt.rpn}</code></td>
                  <td><code>{stmt.tree.map((index) => bytecodeText(tree.code[index])).join(T('，'))}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="figure-caption">{T('逆波兰式这一栏只写语句里的表达式；if 和 while 写的是条件，ifFalse 表示条件为假就跳走。')}</p>
      </section>
      <section className="loopopt-card loopopt-equivalence" aria-label={T('两种字节码的执行对照')}>
        <h3>{tree.outcome === 'same' ? T('两种字节码的输出与报错一致') : tree.outcome === 'unknown' ? T('达到上限，暂不能判定行为一致') : T('发现行为差异')}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('两种字节码的执行对照，可横向滚动')}>
          <table className="loopopt-table">
            <thead><tr><th>{T('生成方式')}</th><th>{T('字节码条数')}</th><th>{T('执行的字节码')}</th><th>{T('输出（最后 30 项）')}</th><th>{T('停止状态')}</th></tr></thead>
            <tbody>
              {versions.map(([name, size, execution]) => (
                <tr key={name}>
                  <td>{name}</td><td>{size}</td><td>{execution.steps.filter((item) => item.pc >= 0).length}</td>
                  <td><code>{execution.output.slice(-30).join(', ') || '—'}</code></td><td>{stopText(execution)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

const GAP = 112, ROW = 86, NODE_W = 88, NODE_H = 28;

function DagGraph({ dag, upTo }: { dag: DagBlock; upTo: number }) {
  const step = dag.steps[upTo];
  const visible = Math.max(...dag.steps.slice(0, upTo + 1).flatMap((item) => [item.node, ...item.leaves])) + 1;
  const nodes = dag.nodes.slice(0, visible);
  const labels = new Map(step.labels);
  const top = Math.max(...nodes.map((node) => node.level));
  const rows = Array.from({ length: top + 1 }, (_, level) => nodes.filter((node) => node.level === level));
  const widest = Math.max(...rows.map((row) => row.length));
  const width = Math.max(widest * GAP, 240), height = (top + 1) * ROW + 20;
  const place = new Map<number, { x: number; y: number }>();
  rows.forEach((row, level) => row.forEach((node, index) => place.set(node.id, {
    x: (width - row.length * GAP) / 2 + index * GAP + GAP / 2,
    y: (top - level) * ROW + 22,
  })));
  const marker = `irf-arrow-${dag.block}`;
  return (
    <div className="irf-dag-scroll" tabIndex={0} aria-label={T('{#0} 的 DAG，可在图内滚动', dag.block)}>
      <svg className="irf-dag" width={width} height={height} role="img"
        aria-label={T('{#0} 的 DAG：{#1} 个节点，当前是 n{#2}', dag.block, nodes.length, step.node)}>
        <defs>
          <marker id={marker} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
          </marker>
        </defs>
        {nodes.flatMap((node) => node.children.map((child, index) => {
          const from = place.get(node.id)!, to = place.get(child)!;
          const offset = node.children.length === 2 ? (index === 0 ? -14 : 14) : 0;
          return (
            <line key={`${node.id}-${index}`} className="irf-edge" x1={from.x + offset} y1={from.y + NODE_H / 2}
              x2={to.x + offset / 3} y2={to.y - NODE_H / 2} markerEnd={`url(#${marker})`} />
          );
        }))}
        {nodes.map((node) => {
          const at = place.get(node.id)!;
          const names = labels.get(node.id) ?? [];
          const fresh = (step.created && node.id === step.node) || step.leaves.includes(node.id);
          return (
            <g key={node.id} className={`irf-node ${node.kind} ${node.id === step.node ? 'current' : ''} ${fresh ? 'fresh' : ''}`}>
              <rect x={at.x - NODE_W / 2} y={at.y - NODE_H / 2} width={NODE_W} height={NODE_H} rx={6} />
              <text x={at.x} y={at.y + 4} textAnchor="middle">{`n${node.id}  ${node.text}`}</text>
              {names.length > 0 && (
                <text className="irf-names" x={at.x} y={at.y + NODE_H / 2 + 13} textAnchor="middle">
                  {names.join(', ').slice(0, 18)}
                  <title>{names.join(', ')}</title>
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function DagCard({ result, dag, upTo, summary }: { result: Compilation; dag: DagBlock; upTo: number; summary: boolean }) {
  const ir = result.ir!;
  const step = dag.steps[upTo];
  const labels = new Map(step.labels);
  const visible = Math.max(...dag.steps.slice(0, upTo + 1).flatMap((item) => [item.node, ...item.leaves])) + 1;
  const describe = (index: number) => {
    const node = dag.nodes[index];
    return node.kind === 'op' ? `n${node.children[0]} ${node.text} n${node.children[1]}` : node.text;
  };
  return (
    <section className="loopopt-card" aria-label={T('基本块 {#0} 的 DAG', dag.block)}>
      <h3>{summary ? T('{#0} 的 DAG：树 {#1} 个节点 → DAG {#2} 个节点', dag.block, dag.treeNodes, dag.nodes.length) : T('{#0} 的 DAG，第 {#1} / {#2} 步', dag.block, upTo + 1, dag.steps.length)}</h3>
      <div className="irf-dag-layout">
        <div>
          <h4>{T('这个基本块的三地址代码')}</h4>
          <div className="code-rows loopopt-rows" role="list" aria-label={T('{#0} 的三地址代码', dag.block)}>
            {ir.slice(dag.start, dag.end).map((instruction, offset) => {
              const index = dag.start + offset;
              const at = dag.steps.findIndex((item) => item.tac === index);
              const done = at >= 0 && at <= upTo;
              return (
                <div key={index} role="listitem" className={`code-row ${!summary && index === step.tac ? 'current' : ''} ${at >= 0 && !done ? 'outside' : ''}`}>
                  <span>{index}</span>
                  <code>{instructionText(instruction)}</code>
                  {done && <b>{`n${dag.steps[at].node}`}</b>}
                </div>
              );
            })}
          </div>
        </div>
        <div>
          <h4>DAG</h4>
          <DagGraph dag={dag} upTo={upTo} />
        </div>
      </div>
      <div className="table-scroll" tabIndex={0} aria-label={T('DAG 的节点，可横向滚动')}>
        <table className="loopopt-table irf-table">
          <thead><tr><th>{T('节点')}</th><th>{T('是什么')}</th><th>{T('挂着的名字')}</th>{summary && <th>{T('合并了树里几处')}</th>}</tr></thead>
          <tbody>
            {dag.nodes.slice(0, visible).map((node) => (
              <tr key={node.id} className={!summary && node.id === step.node ? 'current' : ''}>
                <td><code>n{node.id}</code></td><td><code>{describe(node.id)}</code></td>
                <td><code>{(labels.get(node.id) ?? []).join(', ') || '—'}</code></td>
                {summary && <td>{dag.merged.find((item) => item.node === node.id)?.count ?? 1}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('箭头从运算指向它的运算数；左边的运算数画在左边。名字带 ₀ 的叶子是进入这个块时变量的值。t 开头的是临时变量。')}</p>
    </section>
  );
}

function Summary({ analysis }: { analysis: IrFormsAnalysis }) {
  const { hir, mir, pcode, lir } = analysis.facts;
  const tree = analysis.treeCode;
  const treeNodes = analysis.dags.reduce((sum, dag) => sum + dag.treeNodes, 0);
  const dagNodes = analysis.dags.reduce((sum, dag) => sum + dag.nodes.length, 0);
  return (
    <section className="loopopt-card" aria-label={T('小结')}>
      <h3>{T('小结')}</h3>
      <dl className="irf-summary">
        <dt>{T('四个层次')}</dt>
        <dd>{lir ? T('语法树 {#0} 个节点 → 三地址代码 {#1} 条 → 字节码 {#2} 条 → x86-64 汇编 {#3} 条', hir.nodes, mir.instructions, pcode.instructions, lir.instructions)
          : T('语法树 {#0} 个节点 → 三地址代码 {#1} 条 → 字节码 {#2} 条', hir.nodes, mir.instructions, pcode.instructions)}</dd>
        <dt>{T('三种写法')}</dt>
        <dd>{T('四元式 {#0} 行，三元式 {#1} 行，三元式省掉了 {#2} 个临时变量的名字', analysis.quads.length, analysis.triples.length, mir.temps)}</dd>
        <dt>{T('从树直接生成')}</dt>
        <dd>{T('执行 {#0} 条字节码，经三地址代码生成的执行 {#1} 条；{#2}', tree.executed, pcode.executed,
          tree.outcome === 'same' ? T('输出与报错相同') : tree.outcome === 'different' ? T('输出或报错不同') : T('有一方达到执行上限，无法比较'))}</dd>
        <dt>{T('有向无环图')}</dt>
        <dd>{analysis.dags.length ? T('{#0} 个有运算的基本块：树共 {#1} 个节点 → DAG 共 {#2} 个节点', analysis.dags.length, treeNodes, dagNodes) : T('这段程序没有运算，不需要建 DAG。')}</dd>
      </dl>
    </section>
  );
}

export function IrFormsView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.irforms!;
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const phase = phaseOf(frame.kind);
  const { hir, mir, pcode, lir } = analysis.facts;
  return (
    <div className="loopopt-view irforms-view">
      <ol className="g-phases irf-phases" aria-label={T('这一页的几个阶段')}>
        {phaseNames().map((name, index) => (
          <li key={name} className={index === phase ? 'current' : ''} aria-current={index === phase ? 'step' : undefined}>{name}</li>
        ))}
      </ol>
      <div className="loopopt-status" role="status">
        <strong>{phaseNames()[phase]}</strong>
        <span>{lir ? T('语法树 {#0} 个节点 · 三地址代码 {#1} 条 · 字节码 {#2} 条 · x86-64 汇编 {#3} 条', hir.nodes, mir.instructions, pcode.instructions, lir.instructions)
          : T('语法树 {#0} 个节点 · 三地址代码 {#1} 条 · 字节码 {#2} 条', hir.nodes, mir.instructions, pcode.instructions)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'levels' && <LevelTable analysis={analysis} />}
      {frame.kind === 'statement' && <Ladder result={result} analysis={analysis} stmt={analysis.statements[frame.statement]} />}
      {phase === 0 && <StatementTable analysis={analysis} current={frame.kind === 'statement' ? frame.statement : undefined} />}
      {frame.kind === 'quads' && <QuadTable analysis={analysis} />}
      {frame.kind === 'triples' && <TripleTable result={result} analysis={analysis} />}
      {frame.kind === 'rpn' && <RpnCard result={result} analysis={analysis} />}
      {frame.kind === 'dag' && <DagCard result={result} dag={analysis.dags[frame.block]} upTo={frame.step} summary={false} />}
      {frame.kind === 'dag-summary' && (
        <DagCard result={result} dag={analysis.dags[frame.block]} upTo={analysis.dags[frame.block].steps.length - 1} summary />
      )}
      {frame.kind === 'complete' && (
        <>
          <Summary analysis={analysis} />
          <LevelTable analysis={analysis} />
        </>
      )}
    </div>
  );
}
