import { END, EPSILON } from '../compiler/grammar';
import { AUGMENTED, actionText, itemKey, itemText, type LrAction } from '../compiler/lr';
import {
  TABLE_KINDS,
  conflictText,
  lr1ItemText,
  originText,
  tableName,
  type LalrAnalysis,
  type ParseTable,
  type RunStep,
  type TableKind,
} from '../compiler/lalr';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-grammar.css';

export function LalrView({ analysis, step }: { analysis: LalrAnalysis; step: number }) {
  const phases = [
    { id: 'lr1', name: T('① LR(1) 项目集'), intro: T('每个项目多带一组向前看：只有下一个 Token 在里面时，才能按这个项目规约。向前看不同，就是不同的状态。') },
    { id: 'merge', name: T('② 合并'), intro: T('去掉向前看以后相同的 LR(1) 状态合成一个，向前看取并集，得到 LALR(1)。状态和实验 12 的 LR(0) 一一对应。') },
    { id: 'tables', name: T('③ 三张表'), intro: T('三张表的移进和 GOTO 来自同样的转移，区别只在规约填在哪些 Token 上。') },
    { id: 'parse', name: T('④ 同步解析'), intro: T('没有冲突的表一起解析同一段输入，一步一步对照。') },
    { id: 'complete', name: T('⑤ 对照'), intro: T('把状态数、冲突和解析结果放在一起比较。') },
  ] as const;
  const { frames } = analysis;
  const frame = frames[Math.min(step, frames.length - 1)];
  const final = step >= frames.length - 1;
  const phase = phases.find((p) => p.id === frame.phase)!;
  const activeProduction =
    frame.phase === 'parse'
      ? TABLE_KINDS.map((kind) => analysis.runs[kind]?.steps[frame.index]).find((s) => s)?.production
      : undefined;
  return (
    <div className="grammar-view lr-view lalr-view">
      <ol className="g-phases lalr-phases" aria-label={T('五个阶段')}>
        {phases.map((item) => (
          <li
            key={item.id}
            className={frame.phase === item.id ? 'current' : ''}
            aria-current={frame.phase === item.id ? 'step' : undefined}
          >
            {item.name}
          </li>
        ))}
      </ol>
      <p className="g-intro">{phase.intro}</p>
      <ol className="g-productions" aria-label={T('产生式（含增广的开始产生式）')}>
        {analysis.productions.map((p) => (
          <li key={p.id} className={p.id === activeProduction ? 'active' : ''}>
            <span>r{p.id}</span>
            <code>
              <b>{p.lhs}</b> → {p.rhs.length ? p.rhs.join(' ') : EPSILON}
            </code>
          </li>
        ))}
        <li className="g-legend">
          {T('r0 是自动加上的 {#0} → {#1}：拼出它就表示整段输入解析完。', AUGMENTED, analysis.spec.grammar.start)}
        </li>
      </ol>
      {frame.phase === 'lr1' && <Lr1Panel analysis={analysis} index={frame.index} />}
      {frame.phase === 'merge' && <MergePanel analysis={analysis} index={frame.index} />}
      {frame.phase === 'tables' && <TablesPanel analysis={analysis} kind={frame.kind} />}
      {frame.phase === 'parse' && <ParsePanel analysis={analysis} index={frame.index} />}
      {frame.phase === 'complete' && <ComparePanel analysis={analysis} />}
      {!final && <p className="g-hint">{T('回放到最后一步，可以看到三张表的对照。')}</p>}
    </div>
  );
}

function Lr1Panel({ analysis, index }: { analysis: LalrAnalysis; index: number }) {
  const { productions, lr1 } = analysis;
  const step = analysis.lr1Steps[index];
  const state = lr1[step.state];
  const known = Math.max(...analysis.lr1Steps.slice(0, index + 1).flatMap((s) => [s.state, ...s.created])) + 1;
  return (
    <section className="g-card" aria-label={T('LR(1) 项目集')}>
      <div className="g-card-head">
        <strong>{T('LR(1) 状态 {#0}', state.id)}</strong>
        <span>{T('去掉向前看是 LR(0) 状态 {#0} · 已发现 {#1} 个 LR(1) 状态', state.core, known)}</span>
      </div>
      <ul className="lr-items lalr-items" aria-label={T('LR(1) 状态 {#0} 的项目', state.id)}>
        {state.kernel.map((item) => (
          <li key={itemKey(item)}>
            <code>{lr1ItemText(productions, item)}</code>
            <small>
              {state.from ? T('由状态 {#0} 读入 {#1} 而来', state.from.state, state.from.symbol) : T('起点')}
            </small>
          </li>
        ))}
        {state.closure.map(({ item, because, origins }) => (
          <li key={itemKey(item)} className="closure">
            <code>{lr1ItemText(productions, item)}</code>
            <small>
              {T('闭包：点后面是 {#0}', because)}
              {origins.map((origin) => (
                <span key={itemKey(origin.from)} className="lalr-origin">
                  {originText(productions, because, origin)}
                </span>
              ))}
            </small>
          </li>
        ))}
      </ul>
      <h3>{T('从这个状态出发')}</h3>
      <div className="lr-transitions">
        {state.transitions.length ? (
          state.transitions.map((t) => (
            <span key={t.symbol} className={step.created.includes(t.target) ? 'new' : ''}>
              {Tx('读入 {#0} → 状态 {#1}', <code>{t.symbol}</code>, t.target)}
              {step.created.includes(t.target) && <b>{T('新')}</b>}
            </span>
          ))
        ) : (
          <span>{T('点都在末尾，没有可以读入的符号，这里只能规约。')}</span>
        )}
      </div>
      <details className="g-details">
        <summary>{T('已发现的全部 LR(1) 状态')}</summary>
        <div className="table-scroll">
          <table className="lr-state-list">
            <caption className="sr-only">{T('已发现的 LR(1) 状态')}</caption>
            <thead>
              <tr>
                <th>{T('状态')}</th>
                <th>{T('LR(0) 状态')}</th>
                <th>{T('读入以后的项目')}</th>
              </tr>
            </thead>
            <tbody>
              {lr1.slice(0, known).map((s) => (
                <tr key={s.id} className={s.id === state.id ? 'current' : ''}>
                  <td>{s.id}</td>
                  <td>{s.core}</td>
                  <td>
                    {s.kernel.map((item) => (
                      <code key={itemKey(item)}>{lr1ItemText(productions, item)}</code>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function MergePanel({ analysis, index }: { analysis: LalrAnalysis; index: number }) {
  const { productions, lr1, lalr, merges } = analysis;
  const merge = merges[index];
  if (merge.state < 0)
    return (
      <section className="g-card" aria-label={T('合并只差向前看的状态')}>
        <div className="g-card-head">
          <strong>{T('{#0} 个 LR(1) 状态 → {#1} 个 LALR(1) 状态', lr1.length, lalr.length)}</strong>
          <span>{T('LALR 状态的编号沿用实验 12 的 LR(0) 状态')}</span>
        </div>
        <div className="table-scroll">
          <table className="lalr-merge-list">
            <caption className="sr-only">{T('每个 LALR(1) 状态由哪些 LR(1) 状态合成')}</caption>
            <thead>
              <tr>
                <th>{T('LALR 状态')}</th>
                <th>{T('合成它的 LR(1) 状态')}</th>
              </tr>
            </thead>
            <tbody>
              {lalr.map((state) => (
                <tr key={state.id} className={state.members.length > 1 ? 'current' : ''}>
                  <td>{state.id}</td>
                  <td>{state.members.join(T('、'))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  const state = lalr[merge.state];
  const conflicts = analysis.tables.lalr.conflicts.filter((c) => c.state === state.id);
  const lookaheadsIn = (member: number, key: string) =>
    lr1[member].items.find((item) => itemKey(item) === key)!.lookaheads;
  return (
    <section className="g-card" aria-label={T('合并只差向前看的状态')}>
      <div className="g-card-head">
        <strong>{T('LALR 状态 {#0}', state.id)}</strong>
        <span>{T('由 LR(1) 状态 {#0} 合成', state.members.join(T('、')))}</span>
      </div>
      <div className="table-scroll">
        <table className="lalr-merge">
          <caption className="sr-only">{T('合并前后的向前看')}</caption>
          <thead>
            <tr>
              <th>{T('项目')}</th>
              {state.members.map((member) => (
                <th key={member}>{T('LR(1) 状态 {#0}', member)}</th>
              ))}
              <th>{T('合并后')}</th>
            </tr>
          </thead>
          <tbody>
            {state.items.map((item) => {
              const key = itemKey(item);
              const complete = item.dot === productions[item.production].rhs.length && item.production !== 0;
              const clash = complete && conflicts.some((c) => c.actions.some((a) => a.kind === 'reduce' && a.production === item.production));
              return (
                <tr key={key} className={clash ? 'conflict' : ''}>
                  <th>
                    <code>{itemText(productions, item)}</code>
                  </th>
                  {state.members.map((member) => (
                    <td key={member}>
                      <code>{lookaheadsIn(member, key).join(' ')}</code>
                    </td>
                  ))}
                  <td className="lalr-union">
                    <code>{item.lookaheads.join(' ')}</code>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {conflicts.length > 0 && <Conflicts analysis={analysis} table={analysis.tables.lalr} only={state.id} />}
    </section>
  );
}

function TablesPanel({ analysis, kind }: { analysis: LalrAnalysis; kind: TableKind }) {
  const table = analysis.tables[kind];
  return (
    <section className="g-card" aria-label={T('{#0} 表', tableName(kind))}>
      <div className="g-card-head">
        <strong>{T('{#0} 表', tableName(kind))}</strong>
        <span>{T('s = 移进并转到该状态 · r = 按该产生式规约 · acc = 接受')}</span>
      </div>
      <Summary analysis={analysis} current={kind} />
      <ParseTableView analysis={analysis} table={table} />
      {kind === 'slr' && (
        <p className="g-legend">{T('带虚线的格子：SLR(1) 按 FOLLOW 集合填了规约，LALR(1) 表的同一格里没有这个规约。')}</p>
      )}
      {kind === 'lr1' && <p className="g-legend">{T('状态号后面括号里是去掉向前看后的 LR(0) 状态。')}</p>}
      {table.conflicts.length ? (
        <Conflicts analysis={analysis} table={table} />
      ) : (
        <p className="g-ok">{T('每个格子最多一个动作：可以按 {#0} 表一路移进、规约。', tableName(kind))}</p>
      )}
    </section>
  );
}

function Summary({ analysis, current }: { analysis: LalrAnalysis; current?: TableKind }) {
  const runText = (kind: TableKind) => {
    const run = analysis.runs[kind];
    if (!run) return T('有冲突，不解析');
    if (run.limited) return T('超过步数上限');
    if (run.accepted) return T('接受（{#0} 步）', run.steps.length);
    return T('第 {#0} 个 Token 处报错，之前多做 {#1} 次规约', run.errorAt! + 1, run.extra);
  };
  return (
    <div className="table-scroll">
      <table className="lalr-summary">
        <caption className="sr-only">{T('三张表的对照')}</caption>
        <thead>
          <tr>
            <th>{T('表')}</th>
            <th>{T('状态数')}</th>
            <th>{T('有动作的 ACTION 格子')}</th>
            <th>{T('冲突')}</th>
            <th>{T('解析')}</th>
          </tr>
        </thead>
        <tbody>
          {TABLE_KINDS.map((kind) => {
            const table = analysis.tables[kind];
            return (
              <tr key={kind} className={kind === current ? 'current' : ''}>
                <th>{tableName(kind)}</th>
                <td>{table.states}</td>
                <td>{table.filled}</td>
                <td className={table.conflicts.length ? 'lalr-bad' : ''}>
                  {table.conflicts.length ? conflictText(table) : T('无')}
                </td>
                <td>{runText(kind)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ParseTableView({
  analysis,
  table,
  used,
}: {
  analysis: LalrAnalysis;
  table: ParseTable;
  used?: { state: number; terminal: string };
}) {
  const { grammar } = analysis.spec;
  const terminals = [...grammar.terminals, END];
  const lalr = analysis.tables.lalr;
  const extra = (state: number, terminal: string, action: LrAction) =>
    table.kind === 'slr' &&
    action.kind === 'reduce' &&
    !(lalr.action[state][terminal] || []).some((a) => a.kind === 'reduce' && a.production === action.production);
  return (
    <div className="table-scroll">
      <table className="g-table lr-table">
        <caption className="sr-only">{T('{#0} ACTION 与 GOTO 表', tableName(table.kind))}</caption>
        <thead>
          <tr>
            <th rowSpan={2}>{T('状态')}</th>
            <th colSpan={terminals.length}>{T('ACTION（遇到 Token）')}</th>
            <th colSpan={grammar.nonterminals.length}>{T('GOTO（规约出名字后）')}</th>
          </tr>
          <tr>
            {terminals.map((t) => (
              <th key={t}>
                <code>{t}</code>
              </th>
            ))}
            {grammar.nonterminals.map((n) => (
              <th key={n}>
                <code>{n}</code>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.action.map((row, state) => (
            <tr key={state}>
              <th>
                {state}
                {table.kind === 'lr1' && <small> ({analysis.lr1[state].core})</small>}
              </th>
              {terminals.map((t) => {
                const actions = row[t] || [];
                return (
                  <td
                    key={t}
                    className={[
                      actions.length > 1 ? 'conflict' : '',
                      actions.some((a) => extra(state, t, a)) ? 'lalr-extra' : '',
                      used?.state === state && used.terminal === t ? 'used' : '',
                    ].join(' ')}
                  >
                    {actions.map(actionText).join(' / ')}
                  </td>
                );
              })}
              {grammar.nonterminals.map((n) => (
                <td key={n}>{table.goto[state][n] ?? ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="g-legend">{T('r 后面的编号对应上方 r0、r1……；红色格子是冲突，同一格有两个动作。')}</p>
    </div>
  );
}

function Conflicts({ analysis, table, only }: { analysis: LalrAnalysis; table: ParseTable; only?: number }) {
  const { productions } = analysis;
  const list = table.conflicts.filter((c) => only === undefined || c.state === only);
  const describe = (a: LrAction) =>
    a.kind === 'shift'
      ? T('移进并转到状态 {#0}', a.target)
      : a.kind === 'reduce'
        ? T('按 {#0} → {#1} 规约', productions[a.production].lhs, productions[a.production].rhs.join(' ') || EPSILON)
        : T('接受');
  return (
    <div className="g-conflicts" role="status">
      <strong>{T('{#0} 表有 {#1} 处冲突', tableName(table.kind), list.length)}</strong>
      <ul>
        {list.map((c) => (
          <li key={`${c.state}-${c.terminal}`}>
            {Tx(
              '状态 {#0} 遇到 {#1} 时，可以{#2}（{#3}）。',
              c.state,
              <code>{c.terminal}</code>,
              c.actions.map(describe).join(T('，也可以')),
              c.kind === 'shift-reduce' ? T('移进/规约冲突') : T('规约/规约冲突'),
            )}
            {c.fromMerge && <b className="lalr-tag">{T('合并带来的')}</b>}
          </li>
        ))}
      </ul>
    </div>
  );
}

const stepLabel = (step: RunStep) =>
  step.kind === 'shift'
    ? T('移进')
    : step.kind === 'reduce'
      ? T('按 r{#0} 规约', step.production!)
      : step.kind === 'accept'
        ? T('接受')
        : T('语法错误');

function ParsePanel({ analysis, index }: { analysis: LalrAnalysis; index: number }) {
  const lead = TABLE_KINDS.map((kind) => analysis.runs[kind]?.steps[index]).find((s) => s)!;
  return (
    <section className="g-card" aria-label={T('同步解析')}>
      <div className="g-card-head">
        <strong>{T('第 {#0} 步', index + 1)}</strong>
        <span>{T('已读 {#0} / {#1} 个 Token', lead.position, analysis.spec.input.length)}</span>
      </div>
      <h3>{T('输入')}</h3>
      <div className="g-input" aria-label={T('输入 Token')}>
        {[...analysis.spec.input, { type: END, text: END }].map((token, at) => (
          <span key={at} className={at < lead.position ? 'read' : at === lead.position ? 'next' : ''}>
            <code>{token.text}</code>
            {token.type !== token.text && <small>{token.type}</small>}
          </span>
        ))}
      </div>
      <div className="lalr-runs">
        {TABLE_KINDS.map((kind) => {
          const run = analysis.runs[kind];
          const step = run?.steps[Math.min(index, run.steps.length - 1)];
          const stopped = run !== undefined && index >= run.steps.length;
          return (
            <section key={kind} className={`lalr-run ${step?.kind === 'error' && !stopped ? 'error' : ''}`} aria-label={tableName(kind)}>
              <h3>
                {tableName(kind)}
                <span>{!run ? T('有冲突，不解析') : stopped ? T('已经停下') : stepLabel(step!)}</span>
              </h3>
              {run && step && (
                <>
                  <p className="lalr-cell">
                    {T('查表：状态 {#0} 遇到 {#1}', step.state, step.terminal)}
                  </p>
                  <div className="lalr-stack" aria-label={T('{#0} 的栈（右端是栈顶）', tableName(kind))}>
                    {step.stack.map((state, at) => (
                      <span key={at}>
                        {at > 0 && <code>{step.symbols[at - 1]}</code>}
                        <span className="lr-state">{state}</span>
                      </span>
                    ))}
                  </div>
                </>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}

function ComparePanel({ analysis }: { analysis: LalrAnalysis }) {
  return (
    <section className="g-card" aria-label={T('三张表的对照')}>
      <div className="g-card-head">
        <strong>{T('三张表的对照')}</strong>
        <span>{T('同一个文法，同一段输入')}</span>
      </div>
      <Summary analysis={analysis} />
      {TABLE_KINDS.map((kind) => (
        <details key={kind} className="g-details">
          <summary>{T('查看 {#0} 表', tableName(kind))}</summary>
          <ParseTableView analysis={analysis} table={analysis.tables[kind]} />
        </details>
      ))}
    </section>
  );
}
