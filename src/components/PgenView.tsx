import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  pgArcCount, pgAstCount, pgAstHeight, pgCount, pgHeight, pgIsKeyword, pgLabelText, pgLogLine, pgMessage, pgOpen, pgPicture, pgRuleOf, pgSingles, pgStopped, pgTokenText, pgTreeAt,
  type PgAction, type PgAnalysis, type PgAst, type PgDfaState, type PgFrame, type PgLabel, type PgMove, type PgNfaState, type PgNode,
} from '../compiler/pgen';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-pgen.css';

function phaseOf(frame: PgFrame) {
  switch (frame.kind) {
    case 'rules': return T('① 读文法');
    case 'nfa': return T('② 规则 → NFA');
    case 'subset': return T('③ NFA → DFA');
    case 'merged': return T('④ 合并状态');
    case 'first': return T('⑤ FIRST 集合');
    case 'tokens': return T('⑥ 切 Token');
    case 'move': return T('⑦ 分析');
    case 'concrete': return T('⑧ 具体语法树');
    case 'abstract': return T('⑨ 抽象语法树');
    case 'complete': return T('结果');
  }
}
const actionText = (action: PgAction) => ({ fold: T('运算符当节点，从左边起两个两个合并'), chain: T('全部放进一个节点，运算符另记'), unary: T('前面的符号当节点'), inner: T('去掉外面的括号') })[action];
const Card = ({ title, children }: { title: string; children: ReactNode }) => <section className="loopopt-card" aria-label={title}><h3>{title}</h3>{children}</section>;
const Scroll = ({ label, children }: { label: string; children: ReactNode }) => <div className="table-scroll" tabIndex={0} aria-label={T('{#0}，可横向滚动', label)}>{children}</div>;
const Label = ({ label }: { label: PgLabel }) => <code className={label[0] !== "'" ? undefined : pgIsKeyword(label) ? 'keyword' : 'sign'}>{pgLabelText(label)}</code>;
const Labels = ({ labels }: { labels: PgLabel[] }) => <span className="pg-labels">{labels.map((label) => <Label key={label} label={label} />)}</span>;

const CHAR = 7.4;
const LANE = 26;
const R = 13;
interface Mark { state?: number; arc?: { from: number; to: number } }
/** States in one row; arcs that skip states run above it, arcs back below it. */
function Automaton({ states, finals, label, mark }: { states: (PgNfaState | PgDfaState)[]; finals: (state: number) => boolean; label: string; mark?: Mark }) {
  const { arcs, above, below } = pgPicture(states);
  const width = (labels: string[]) => labels.join('  ').length * CHAR;
  const gaps = states.map(() => 26);
  for (const { from, to, labels, lane } of [...arcs].sort((a, b) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from))) {
    const [low, high] = [Math.min(from, to), Math.max(from, to)];
    const need = width(labels) + (lane ? 14 : 20);
    if (low === high) { for (const at of [low - 1, low]) if (at >= 0 && at < states.length - 1) gaps[at] = Math.max(gaps[at], need / 2 + 4); continue; }
    const have = gaps.slice(low, high).reduce((sum, gap) => sum + gap, 0) + (high - low - 1) * 2 * R;
    if (have < need) for (let at = low; at < high; at++) gaps[at] += (need - have) / (high - low);
  }
  const loop = arcs.filter((arc) => arc.from === arc.to);
  const edge = (at: number) => Math.max(34, ...loop.filter((arc) => arc.from === at).map((arc) => width(arc.labels) / 2 + 10));
  const xs = [edge(0)];
  for (let at = 1; at < states.length; at++) xs.push(xs[at - 1] + 2 * R + gaps[at - 1]);
  const total = xs[xs.length - 1] + edge(states.length - 1);
  const y = above * LANE + R + 10;
  /** Lines first, then the words, so that no line runs through a label. */
  const drawn = arcs.map(({ from, to, labels, lane }) => {
    const now = mark?.arc?.from === from && mark.arc.to === to ? 'now' : undefined;
    const text = labels.join('  ');
    if (!lane) return {
      x: (xs[from] + xs[to]) / 2 - 2, y: y - 6, text, now, key: `${from} ${to}`,
      lines: <><path d={`M${xs[from] + R},${y} H${xs[to] - R - 6}`} /><path className="tip" d={`M${xs[to] - R - 1},${y} l-7,-4 v8 z`} /></>,
    };
    const up = lane > 0 ? -1 : 1;
    const level = y + up * (R + Math.abs(lane) * LANE - 12);
    const [out, into] = from === to ? [xs[from] + 6, xs[to] - 6] : [xs[from] + 6 * Math.sign(to - from), xs[to] - 6 * Math.sign(to - from)];
    const turn = Math.sign(into - out) * Math.min(6, Math.abs(into - out) / 2);
    const near = y + up * (R - 1);
    return {
      x: (out + into) / 2, y: up < 0 ? level - 4 : level + 13, text, now, key: `${from} ${to}`,
      lines: <>
        <path d={`M${out},${near} V${level - up * 6} Q${out},${level} ${out + turn},${level} H${into - turn} Q${into},${level} ${into},${level - up * 6} V${near + up * 5}`} />
        <path className="tip" d={`M${into},${near} l-4,${up * 7} h8 z`} />
      </>,
    };
  });
  return (
    <div className="pg-picture" tabIndex={0} aria-label={T('{#0}，可横向滚动', label)}>
      <svg width={total} height={y + below * LANE + R + (below ? 18 : 10)} role="img" aria-label={label}>
        <path className="start" d={`M${xs[0] - R - 16},${y} H${xs[0] - R - 2}`} />
        <path className="tip" d={`M${xs[0] - R - 1},${y} l-7,-4 v8 z`} />
        {drawn.map(({ key, now, lines }) => <g key={key} className={now}>{lines}</g>)}
        {drawn.map(({ key, now, x, y: base, text }) => <text key={key} className={now ? 'label now' : 'label'} x={x} y={base} textAnchor="middle">{text}</text>)}
        {states.map((_, at) => (
          <g key={at} className={`state${mark?.state === at ? ' now' : ''}`}>
            <circle cx={xs[at]} cy={y} r={R} />{finals(at) && <circle className="inner" cx={xs[at]} cy={y} r={R - 3.5} />}
            <text x={xs[at]} y={y + 4} textAnchor="middle">{at}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function RulesCard({ analysis: { grammar, actions } }: { analysis: PgAnalysis }) {
  return (
    <>
      <Card title={T('文法的规则')}>
        <Scroll label={T('文法的规则')}>
          <table className="loopopt-table pg-rules">
            <thead><tr><th>{T('规则')}</th><th>{T('右边')}</th></tr></thead>
            <tbody>{grammar.rules.map(({ name, text }) => <tr key={name}><td><code>{name}</code></td><td><code>{text}</code></td></tr>)}</tbody>
          </table>
        </Scroll>
        <p>{T('方括号里的可有可无，* 表示重复零次或多次，+ 表示至少一次，| 表示任选一个。大写的 NAME、NUMBER 等是词法分析器给的种类。')}</p>
      </Card>
      {actions.size > 0 && (
        <Card title={T('树怎么变')}>
          <Scroll label={T('树怎么变')}>
            <table className="loopopt-table pg-rules">
              <thead><tr><th>{T('规则')}</th><th>{T('写法')}</th><th>{T('意思')}</th></tr></thead>
              <tbody>{[...actions].map(([name, action]) => <tr key={name}><td><code>{name}</code></td><td><code>{action}</code></td><td>{actionText(action)}</td></tr>)}</tbody>
            </table>
          </Scroll>
        </Card>
      )}
    </>
  );
}

function StateTable({ states, became, title }: { states: PgDfaState[]; became?: number[]; title: string }) {
  return (
    <Scroll label={title}>
      <table className="loopopt-table pg-states">
        <thead><tr><th>{T('状态')}</th><th>{T('由 NFA 的哪些状态组成')}</th><th>{T('出边')}</th><th>{T('可以结束')}</th>{became && <th>{T('合并后')}</th>}</tr></thead>
        <tbody>{states.map((state, at) => (
          <tr key={at} className={became && became.indexOf(became[at]) !== at ? 'gone' : undefined}>
            <td>{at}</td><td>{state.from.join(' ')}</td>
            <td><span className="pg-labels">{state.arcs.map(({ label, to }) => <span key={label}><Label label={label} /> → {to}</span>)}{!state.arcs.length && '—'}</span></td>
            <td>{state.final ? T('是') : T('否')}</td>{became && <td>{became[at]}</td>}
          </tr>
        ))}</tbody>
      </table>
    </Scroll>
  );
}

function AutomatonCards({ analysis, index, kind }: { analysis: PgAnalysis; index: number; kind: 'nfa' | 'subset' | 'merged' }) {
  const { grammar } = analysis;
  const rule = grammar.rules[index];
  const title = kind === 'nfa' ? T('{#0} 的 NFA', rule.name) : kind === 'subset' ? T('{#0} 的 DFA', rule.name) : T('{#0} 合并后的 DFA', rule.name);
  const shown = kind === 'merged' ? rule.dfa : rule.wide;
  return (
    <>
      <Card title={title}>
        <p><code>{rule.name}: {rule.text}</code></p>
        {kind === 'nfa'
          ? <Automaton states={rule.nfa.states} finals={(at) => at === rule.nfa.final} label={title} />
          : <Automaton states={shown} finals={(at) => shown[at].final} label={title} />}
        {kind !== 'nfa' && <StateTable title={T('{#0} 的状态', rule.name)} states={rule.wide} became={kind === 'merged' ? rule.became : undefined} />}
      </Card>
      {kind === 'merged' && (
        <Card title={T('每条规则一个自动机')}>
          <Scroll label={T('每条规则一个自动机')}>
            <table className="loopopt-table">
              <thead><tr><th>{T('规则')}</th><th>{T('NFA 状态')}</th><th>{T('DFA 状态')}</th><th>{T('合并后')}</th><th>{T('边')}</th></tr></thead>
              <tbody>{grammar.rules.map((item) => <tr key={item.name} className={item === rule ? 'current' : undefined}><td><code>{item.name}</code></td><td>{item.nfa.states.length}</td><td>{item.wide.length}</td><td>{item.dfa.length}</td><td>{pgArcCount(item.dfa)}</td></tr>)}</tbody>
            </table>
          </Scroll>
        </Card>
      )}
    </>
  );
}

function FirstCard({ analysis: { grammar } }: { analysis: PgAnalysis }) {
  const { problem, first } = grammar;
  return (
    <Card title={T('每条规则可以怎样开头')}>
      <Scroll label={T('FIRST 集合')}>
        <table className="loopopt-table pg-first">
          <thead><tr><th>{T('规则')}</th><th>{T('开头的边')}</th><th>FIRST</th></tr></thead>
          <tbody>{grammar.rules.map(({ name, dfa }) => {
            const set = first.get(name);
            const broken = problem?.kind === 'recursion' ? problem.cycle.includes(name) : problem?.rule === name;
            return (
              <tr key={name} className={broken ? 'broken' : undefined}>
                <td><code>{name}</code></td><td><Labels labels={dfa[0].arcs.map(({ label }) => label)} /></td>
                <td>{set ? <Labels labels={set} /> : broken ? T('算不出来') : T('没有算到')}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}

function TokenCard({ analysis }: { analysis: PgAnalysis }) {
  const parse = analysis.parse!;
  return (
    <Card title={T('词法分析器给的，和分析程序查到的')}>
      <Scroll label={T('Token 表')}>
        <table className="loopopt-table pg-tokens">
          <thead><tr><th>{T('文本')}</th><th>{T('词法分析器给的种类')}</th><th>{T('在分析表里用的标签')}</th></tr></thead>
          <tbody>{parse.tokens.map((token, at) => (
            <tr key={at} className={pgIsKeyword(parse.labels[at]) ? 'keyword' : undefined}>
              <td><code>{pgTokenText(token)}</code></td><td><code>{token.type}</code></td>
              <td>{parse.labels[at][0] === "'" ? <Label label={parse.labels[at]} /> : <code>{parse.labels[at]}</code>}</td>
            </tr>
          ))}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}

function TokenStrip({ analysis, at, bad }: { analysis: PgAnalysis; at: number; bad?: boolean }) {
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const strip = box.current;
    const now = strip?.children[at] as HTMLElement | undefined;
    if (strip && now) strip.scrollLeft = now.offsetLeft - strip.clientWidth / 2;
  }, [at]);
  return (
    <ol className="pg-strip" ref={box} tabIndex={0} aria-label={T('Token，可横向滚动')}>
      {analysis.parse!.tokens.map((token, index) => (
        <li key={index} className={index < at ? 'done' : index === at ? (bad ? 'bad' : 'now') : undefined} aria-current={index === at ? 'step' : undefined}>
          <code>{pgTokenText(token)}</code>
        </li>
      ))}
    </ol>
  );
}

interface Drawn { text: string; note?: string; kind: 'rule' | 'token' | 'operator'; children: Drawn[]; now?: boolean; hidden?: boolean }
const drawConcrete = (node: PgNode, open: Set<PgNode> = new Set(), step = Infinity): Drawn => ({
  text: node.token ? pgTokenText(node.token) : node.label, kind: node.token ? 'token' : 'rule', now: open.has(node), hidden: node.born > step,
  children: node.children.map((child) => drawConcrete(child, open, step)),
});
const drawAbstract = (node: PgAst): Drawn => ({ text: node.label, note: node.signs, kind: node.leaf ? 'token' : /[\p{L}_]{3}/u.test(node.label) && node.label !== 'not' ? 'rule' : 'operator', children: node.children.map(drawAbstract) });
const leafCount = (tree: Drawn): number => (tree.children.length ? tree.children.reduce((sum, child) => sum + leafCount(child), 0) : 1);
const flat = (tree: Drawn, depth = 0): { tree: Drawn; depth: number }[] => (tree.hidden ? [] : [{ tree, depth }, ...tree.children.flatMap((child) => flat(child, depth + 1))]);

const ROW = 46;
const HALF = 12;
/** A picture while the tree is small, an indented list when it is not. */
function Tree({ tree, label }: { tree: Drawn; label: string }) {
  const list = useRef<HTMLDivElement>(null);
  const rows = flat(tree);
  useEffect(() => { if (rows.some((row) => row.tree.now)) list.current?.scrollTo({ top: list.current.scrollHeight }); }, [rows]);
  if (leafCount(tree) > 14) return (
    <div className="pg-tree-list" ref={list} tabIndex={0} aria-label={T('{#0}，可滚动', label)}>
      <ul>{rows.map(({ tree: node, depth }, index) => <li key={index} className={`${node.kind}${node.now ? ' now' : ''}`} style={{ paddingLeft: `${8 + depth * 16}px` }}><code>{node.text}</code>{node.note && <small>{node.note}</small>}</li>)}</ul>
    </div>
  );
  const nodes: { node: Drawn; x: number; y: number; half: number; parent?: number }[] = [];
  let edge = 6;
  let depth = 0;
  const walk = (node: Drawn, level: number, parent?: number): number => {
    depth = Math.max(depth, level);
    const half = Math.max(13, Math.max(node.text.length, node.note?.length ?? 0) * 3.8 + 7);
    const index = nodes.push({ node, x: 0, y: level * ROW + HALF + 4, half, parent }) - 1;
    const from = edge;
    const xs = node.children.map((child) => walk(child, level + 1, index));
    let x = xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : edge + half;
    if (x - half < from) x = from + half;
    edge = Math.max(edge, x + half + 10);
    nodes[index].x = x;
    return x;
  };
  walk(tree, 0);
  return (
    <div className="pg-picture" tabIndex={0} aria-label={T('{#0}，可横向滚动', label)}>
      <svg className="tree" width={edge} height={depth * ROW + 2 * HALF + 8 + (nodes.some((item) => item.node.note) ? 14 : 0)} role="img" aria-label={label}>
        {nodes.map(({ node, x, y, parent }, index) => parent !== undefined && !node.hidden && <line key={index} x1={nodes[parent].x} y1={nodes[parent].y + HALF} x2={x} y2={y - HALF} />)}
        {nodes.map(({ node, x, y, half }, index) => !node.hidden && (
          <g key={index} className={`${node.kind}${node.now ? ' now' : ''}`}>
            <rect x={x - half} y={y - HALF} width={half * 2} height={HALF * 2} rx={node.kind === 'token' ? 12 : 4} />
            <text x={x} y={y + 4} textAnchor="middle">{node.text}</text>
            {node.note && <text className="note" x={x} y={y + HALF + 12} textAnchor="middle">{node.note}</text>}
          </g>
        ))}
      </svg>
    </div>
  );
}

const ruleOfMove = (move: PgMove) => (move.kind === 'push' ? move.into : move.kind === 'accept' ? undefined : move.rule);
function MoveCards({ analysis, index }: { analysis: PgAnalysis; index: number }) {
  const { grammar } = analysis;
  const parse = analysis.parse!;
  const { move, token, stack } = parse.steps[index];
  const name = ruleOfMove(move);
  const rule = name === undefined ? undefined : pgRuleOf(grammar, name);
  const mark: Mark = move.kind === 'push' || move.kind === 'shift' ? { arc: { from: move.from, to: move.to }, state: move.to } : move.kind === 'accept' ? {} : { state: move.state };
  const root = move.kind === 'error' ? parse.root : pgTreeAt(parse, index + 1);
  const shown = drawConcrete(parse.root, new Set(pgOpen(parse.root, stack, index + 1)), index + 1);
  const title = rule && T('{#0} 的 DFA', rule.name);
  return (
    <>
      <Card title={T('Token')}>
        <TokenStrip analysis={analysis} at={token} bad={move.kind === 'error'} />
        <p className="pg-log">{Tx('调试版的 python -d 会打印：{#0}', <code>{pgLogLine(parse, index).trim()}</code>)}</p>
      </Card>
      <div className="pg-two">
        <Card title={T('DFA 的栈')}>
          <Scroll label={T('DFA 的栈')}>
            <table className="loopopt-table pg-stack">
              <thead><tr><th>{T('规则')}</th><th>{T('状态')}</th><th>{T('接下来可以是')}</th><th>{T('可以结束')}</th></tr></thead>
              <tbody>
                {[...stack].reverse().map((entry, at) => {
                  const state = pgRuleOf(grammar, entry.rule)!.dfa[entry.state];
                  return <tr key={stack.length - at} className={at === 0 ? 'current' : undefined}><td><code>{entry.rule}</code></td><td>{entry.state}</td><td>{state.arcs.length ? <Labels labels={state.arcs.map(({ label }) => label)} /> : '—'}</td><td>{state.final ? T('是') : T('否')}</td></tr>;
                })}
                {!stack.length && <tr><td colSpan={4}>{T('栈是空的')}</td></tr>}
              </tbody>
            </table>
          </Scroll>
        </Card>
        {rule && (
          <Card title={title!}>
            <p><code>{rule.name}: {rule.text}</code></p>
            <Automaton states={rule.dfa} finals={(at) => rule.dfa[at].final} label={title!} mark={mark} />
          </Card>
        )}
      </div>
      <Card title={T('到这一步为止的具体语法树')}>
        <Tree tree={shown} label={T('具体语法树')} />
        <p>{T('节点 {#0}。深色的节点还在栈里。', pgCount(root))}</p>
      </Card>
    </>
  );
}

function ResultCards({ analysis }: { analysis: PgAnalysis }) {
  const { grammar, parse, ast } = analysis;
  if (!parse) return <FirstCard analysis={analysis} />;
  const stopped = pgStopped(parse);
  return (
    <>
      {stopped !== undefined && <Card title={T('停在哪里')}><TokenStrip analysis={analysis} at={stopped} bad /></Card>}
      {ast && (
        <Card title={T('两种树的大小')}>
          <Scroll label={T('两种树的大小')}>
            <table className="loopopt-table">
              <thead><tr><th>{T('树')}</th><th>{T('节点')}</th><th>{T('最深几层')}</th><th>{T('只有一个孩子的节点')}</th></tr></thead>
              <tbody>
                <tr><td>{T('具体语法树')}</td><td>{pgCount(parse.root)}</td><td>{pgHeight(parse.root)}</td><td>{pgSingles(parse.root)}</td></tr>
                <tr><td>{T('抽象语法树')}</td><td>{pgAstCount(ast)}</td><td>{pgAstHeight(ast)}</td><td>{oneChild(ast)}</td></tr>
              </tbody>
            </table>
          </Scroll>
        </Card>
      )}
      <Card title={T('生成出来的分析表')}>
        <Scroll label={T('生成出来的分析表')}>
          <table className="loopopt-table pg-table">
            <thead><tr><th>{T('规则')}</th><th>{T('状态')}</th><th>{T('出边')}</th><th>{T('可以结束')}</th></tr></thead>
            {grammar.rules.map((rule) => (
              <tbody key={rule.name}>{rule.dfa.map((state, at) => (
                <tr key={at}>{at === 0 && <th rowSpan={rule.dfa.length} scope="rowgroup"><code>{rule.name}</code></th>}<td>{at}</td>
                  <td><span className="pg-labels">{state.arcs.map(({ label, to }) => <span key={label}><Label label={label} /> → {to}</span>)}{!state.arcs.length && '—'}</span></td><td>{state.final ? T('是') : T('否')}</td></tr>
              ))}</tbody>
            ))}
          </table>
        </Scroll>
      </Card>
      <Card title={T('分析的全过程')}>
        <ol className="pg-trace" tabIndex={0} aria-label={T('分析的全过程，可滚动')}>{parse.steps.map((_, index) => <li key={index}><code>{pgLogLine(parse, index)}</code></li>)}</ol>
      </Card>
    </>
  );
}
const oneChild = (node: PgAst): number => (node.children.length === 1 ? 1 : 0) + node.children.reduce((sum, child) => sum + oneChild(child), 0);

export function PgenView({ analysis, step }: { analysis: PgAnalysis; step: number }) {
  const { grammar, frames, parse, ast } = analysis;
  const [index, setIndex] = useState(analysis.focus);
  const frame = frames[Math.min(step, frames.length - 1)];
  const { kind } = frame;
  const failed = (kind === 'first' && !!grammar.problem) || (kind === 'complete' && !ast) || (kind === 'move' && parse!.steps[frame.index].move.kind === 'error');
  return (
    <div className="loopopt-view lcm-view va-view pg-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{kind === 'move' ? T('第 {#0} / {#1} 个动作', frame.index + 1, parse!.steps.length) : T('规则：{#0}', grammar.rules.length)}</span>
      </div>
      {(kind === 'nfa' || kind === 'subset' || kind === 'merged') && (
        <>
          <label className="lcm-pick">{T('规则')}
            <select value={index} onChange={(event) => setIndex(Number(event.target.value))}>{grammar.rules.map(({ name }, at) => <option key={name} value={at}>{name}</option>)}</select>
          </label>
          <Card title={T('观察这一步')}><p>{pgMessage(analysis, frame, index)}</p></Card>
          <AutomatonCards analysis={analysis} index={index} kind={kind} />
        </>
      )}
      {kind !== 'nfa' && kind !== 'subset' && kind !== 'merged' && <Card title={T('观察这一步')}><p>{frame.message}</p></Card>}
      {kind === 'rules' && <RulesCard analysis={analysis} />}
      {kind === 'first' && <FirstCard analysis={analysis} />}
      {kind === 'tokens' && <TokenCard analysis={analysis} />}
      {kind === 'move' && <MoveCards analysis={analysis} index={frame.index} />}
      {(kind === 'concrete' || kind === 'abstract') && (
        <div className="pg-two">
          <Card title={T('具体语法树')}><Tree tree={drawConcrete(parse!.root)} label={T('具体语法树')} /></Card>
          {kind === 'abstract' && <Card title={T('抽象语法树')}><Tree tree={drawAbstract(ast!)} label={T('抽象语法树')} /></Card>}
        </div>
      )}
      {kind === 'complete' && <ResultCards analysis={analysis} />}
    </div>
  );
}
