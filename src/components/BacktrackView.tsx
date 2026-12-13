import {
  BACKTRACK_LIMITS,
  METHODS,
  conflictList,
  methodName,
  productionText,
  rhsText,
  sameTree as sameTrees,
  stopText,
  tokenName,
  treeNodes,
  type BacktrackAnalysis,
  type BacktrackFrame,
  type FactorStep,
  type Method,
  type TraceEvent,
} from '../compiler/backtrack';
import type { Grammar } from '../compiler/grammar';
import { ParseTree } from './GrammarView';
import { T } from '../i18n';
import '../styles-grammar.css';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-backtrack.css';

function phaseOf(frame: BacktrackFrame, analysis: BacktrackAnalysis) {
  switch (frame.phase) {
    case 'grammar':
      return T('文法');
    case 'trace':
      return T('完整回溯 · 第 {#0} / {#1} 步', frame.event + 1, analysis.full.trace.length);
    case 'factor':
      return T('提取左公因子 · 第 {#0} / {#1} 次', frame.step + 1, analysis.factoring.steps.length);
    case 'factored':
      return T('提取以后');
    case 'compare':
      return T('三种做法的对照');
  }
}

/** Productions grouped by their left-hand side, with the number of each alternative. */
function Productions({
  grammar,
  active,
  fresh,
  label,
}: {
  grammar: Grammar;
  active?: number;
  fresh?: Record<string, unknown>;
  label: string;
}) {
  return (
    <ol className="bt-productions" aria-label={label}>
      {grammar.nonterminals.map((n) => {
        const own = grammar.productions.filter((p) => p.lhs === n);
        return own.map((p, k) => (
          <li key={p.id} className={p.id === active ? 'current' : undefined}>
            <span className="bt-alt">{T('第 {#0} 种', k + 1)}</span>
            <code>{productionText(p)}</code>
            {fresh?.[n] !== undefined && k === 0 && <span className="bt-new">{T('新名字')}</span>}
          </li>
        ));
      })}
    </ol>
  );
}

function Conflicts({ grammar, analysis, factored }: { grammar: Grammar; analysis: BacktrackAnalysis; factored: boolean }) {
  const conflicts = factored ? analysis.predictive.conflicts : analysis.conflicts;
  if (!conflicts.length)
    return <p className="loopopt-yes">{T('分析表每个格子最多一条产生式：这是 LL(1) 文法。')}</p>;
  return (
    <>
      <p className="machines-meta">{T('分析表里有 {#0} 个格子放了不止一条产生式：', conflicts.length)}</p>
      <ul className="bt-list">
        {conflictList(grammar, conflicts).map((c) => (
          <li key={c.key}>
            <span className="loopopt-no">{c.kind}</span> {c.text}
          </li>
        ))}
      </ul>
    </>
  );
}

function Tokens({ analysis, event }: { analysis: BacktrackAnalysis; event: TraceEvent }) {
  const { input } = analysis.spec;
  return (
    <ol className="bt-tokens" aria-label={T('输入 Token，已读入 {#0} 个', event.position)}>
      {input.map((token, index) => (
        <li
          key={index}
          className={index < event.position ? 'read' : index === event.position ? 'next' : undefined}
          aria-current={index === event.position ? 'step' : undefined}
        >
          <small>{index + 1}</small>
          <code>{token.type !== token.text ? T('{#0}「{#1}」', token.type, token.text) : token.type}</code>
        </li>
      ))}
      <li className={event.position >= input.length ? 'next' : undefined}>
        <small>{input.length + 1}</small>
        <code>$</code>
      </li>
    </ol>
  );
}

function TracePanel({ analysis, index }: { analysis: BacktrackAnalysis; index: number }) {
  const event = analysis.full.trace[index];
  const { grammar } = analysis;
  const last = index === analysis.full.trace.length - 1;
  return (
    <section className="loopopt-card" aria-label={T('回溯的这一步')}>
      <h3>{T('输入')}</h3>
      <Tokens analysis={analysis} event={event} />
      <h4>{T('正在试的写法')}</h4>
      {event.stack.length ? (
        <ol className="bt-stack" aria-label={T('正在试的写法，外层在上')}>
          {event.stack.map((frame, k) => (
            <li key={k} className={k === event.stack.length - 1 ? 'current' : undefined}>
              <code>{productionText(grammar.productions[frame.production])}</code>{' '}
              <small>{T('从第 {#0} 个 Token 起', frame.start + 1)}</small>
            </li>
          ))}
        </ol>
      ) : (
        <p className="machines-meta">{T('没有正在试的写法。')}</p>
      )}
      <p className="machines-meta">
        {T(
          '到这一步：试了 {#0} 种写法，比较了 {#1} 次 Token，对上 {#2} 次，失败 {#3} 次。',
          event.counts.tries,
          event.counts.compares,
          event.counts.matches,
          event.counts.failures,
        )}
      </p>
      {last && analysis.full.hidden > 0 && (
        <p className="machines-meta">
          {T('回放只记录前 {#0} 步，后面还有 {#1} 步只计数，没有记下来。', BACKTRACK_LIMITS.trace, analysis.full.hidden)}
        </p>
      )}
    </section>
  );
}

function FactorPanel({ step }: { step: FactorStep }) {
  const n = step.nonterminal;
  return (
    <section className="loopopt-card" aria-label={T('这一次提取')}>
      <h3>{T('提取 {#0} 的共同开头 {#1}', n, step.prefix.join(' '))}</h3>
      <h4>{T('提取以前')}</h4>
      <ul className="bt-list" aria-label={T('{#0} 原来的写法', n)}>
        {step.before.map((rhs, j) => (
          <li key={j}>
            <code>
              {n} -&gt;{' '}
              {step.members.includes(j) ? (
                <>
                  <mark>{step.prefix.join(' ')}</mark>
                  {rhs.length > step.prefix.length ? ` ${rhs.slice(step.prefix.length).join(' ')}` : ''}
                </>
              ) : (
                rhsText(rhs)
              )}
            </code>
          </li>
        ))}
      </ul>
      <h4>{T('提取以后')}</h4>
      <ul className="bt-list" aria-label={T('{#0} 和 {#1} 的写法', n, step.fresh)}>
        {step.after.map((rhs, j) => (
          <li key={`a${j}`}>
            <code>{n} -&gt; {rhsText(rhs)}</code>
          </li>
        ))}
        {step.tails.map((rhs, j) => (
          <li key={`t${j}`}>
            <code>{step.fresh} -&gt; {rhsText(rhs)}</code>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FactoredPanel({ analysis }: { analysis: BacktrackAnalysis }) {
  const { factoring } = analysis;
  return (
    <section className="loopopt-card" aria-label={T('提取以后的文法')}>
      <h3>{T('提取以后的文法')}</h3>
      <Productions grammar={factoring.grammar} fresh={factoring.origin} label={T('提取以后的产生式')} />
      <h4>{T('LL(1) 分析表')}</h4>
      <Conflicts grammar={factoring.grammar} analysis={analysis} factored />
    </section>
  );
}

function count(analysis: BacktrackAnalysis, method: Method, row: 'tries' | 'compares' | 'wasted' | 'failures') {
  if (method === 'predictive') {
    const side = analysis.predictive;
    if (!side.parse) return '—';
    return row === 'tries' ? side.expansions : row === 'compares' ? side.compares : 0;
  }
  const run = method === 'full' ? analysis.full : analysis.ordered;
  return row === 'wasted' ? run.wasted : run.counts[row];
}

function CompareTable({ analysis }: { analysis: BacktrackAnalysis }) {
  const { input } = analysis.spec;
  const rows: [string, (method: Method) => string | number][] = [
    [T('结果'), (m) => stopText(m === 'full' ? analysis.full.stop : m === 'ordered' ? analysis.ordered.stop : analysis.predictive.stop, input)],
    [T('尝试写法或展开'), (m) => count(analysis, m, 'tries')],
    [T('比较 Token'), (m) => count(analysis, m, 'compares')],
    [T('白读的 Token'), (m) => count(analysis, m, 'wasted')],
    [T('失败后退回'), (m) => count(analysis, m, 'failures')],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('三种做法的次数，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('项目')}</th>{METHODS.map((m) => <th key={m}>{methodName(m)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              {METHODS.map((m) => <td key={m}>{value(m)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ComparePanel({ analysis }: { analysis: BacktrackAnalysis }) {
  const { full, ordered, predictive: side, divergence, sameTree } = analysis;
  return (
    <section className="loopopt-card loopopt-equivalence" aria-label={T('三种做法的对照')}>
      <h3>{T('三种做法的对照')}</h3>
      <CompareTable analysis={analysis} />
      <p className="figure-caption">
        {T('两种回溯每试一种写法、每比较一次 Token 各记 1 次，合计最多 {#0} 次；对上了却不在最后的解析树里，就是白读。LL(1) 每展开一次记 1 次，查表看下一个 Token 算在展开里。', BACKTRACK_LIMITS.steps)}
      </p>
      {divergence && (
        <p>
          {T(
            '选中就不回头：在第 {#0} 个 Token 处，{#1} 的 {#2} 认到第 {#3} 个 Token 就定了下来；能读完输入的是 {#4}，认到第 {#5} 个 Token。',
            divergence.start + 1,
            divergence.nonterminal,
            productionText(divergence.committed),
            divergence.committedEnd,
            productionText(divergence.needed),
            divergence.neededEnd,
          )}
        </p>
      )}
      {full.tree && (
        <>
          <h4>{T('完整回溯找到的解析树')}</h4>
          <ParseTree nodes={treeNodes(full.tree)} step={0} label={T('完整回溯找到的解析树')} />
        </>
      )}
      {side.tree && (
        <>
          <h4>{T('提取后 LL(1) 的解析树')}</h4>
          <ParseTree nodes={treeNodes(side.tree)} step={0} label={T('提取后 LL(1) 的解析树')} />
          <p className={sameTree ? 'loopopt-yes' : 'loopopt-no'}>
            {sameTree
              ? T('把新名字的孩子接回原处以后，和完整回溯的解析树完全一样。')
              : T('把新名字接回原处以后，和完整回溯的解析树不一样。')}
          </p>
        </>
      )}
      {ordered.tree && full.tree && !sameTrees(ordered.tree, full.tree) && (
        <>
          <h4>{T('选中就不回头找到的解析树')}</h4>
          <ParseTree nodes={treeNodes(ordered.tree)} step={0} label={T('选中就不回头找到的解析树')} />
        </>
      )}
    </section>
  );
}

export function BacktrackView({ analysis, step }: { analysis: BacktrackAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const event = frame.phase === 'trace' ? analysis.full.trace[frame.event] : undefined;
  return (
    <div className="loopopt-view backtrack-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>{T('输入：{#0} 个 Token', analysis.spec.input.length)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.phase === 'grammar' && (
        <section className="loopopt-card" aria-label={T('LL(1) 分析表')}>
          <h3>{T('LL(1) 分析表')}</h3>
          <Conflicts grammar={analysis.grammar} analysis={analysis} factored={false} />
          {analysis.leftRecursion.length > 0 && (
            <p className="machines-meta">
              {T('左递归：{#0}', analysis.leftRecursion.map((l) => l.path.join(' → ')).join(T('；')))}
            </p>
          )}
        </section>
      )}
      {frame.phase === 'trace' && <TracePanel analysis={analysis} index={frame.event} />}
      {frame.phase === 'factor' && <FactorPanel step={analysis.factoring.steps[frame.step]} />}
      {frame.phase === 'factored' && <FactoredPanel analysis={analysis} />}
      {frame.phase === 'compare' && <ComparePanel analysis={analysis} />}

      <section className="loopopt-card" aria-label={T('原来的文法')}>
        <h3>{T('原来的文法')}</h3>
        <Productions grammar={analysis.grammar} active={event?.stack.at(-1)?.production} label={T('原来的产生式')} />
        <p className="machines-meta">
          {analysis.spec.input.length
            ? T('输入：{#0}', analysis.spec.input.map((_, k) => tokenName(analysis.spec.input, k)).join(' '))
            : T('输入是空的。')}
        </p>
      </section>
    </div>
  );
}
