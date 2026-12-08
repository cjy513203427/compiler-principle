import { Fragment } from 'react';
import { EPSILON, type TreeNode } from '../compiler/grammar';
import {
  type ContextFreeAnalysis,
  type ContextFreeFrame,
  type DerivationStep,
  type GrammarKind,
  type RewriteKind,
} from '../compiler/contextfree';
import { ParseTree } from './GrammarView';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-grammar.css';
import '../styles-contextfree.css';

type Phase = 'notation' | 'parts' | 'class' | 'automaton' | 'derivation';

const phaseOf = (kind: ContextFreeFrame['kind']): Phase =>
  kind === 'source' || kind === 'rewrite'
    ? 'notation'
    : kind === 'parts'
      ? 'parts'
      : kind === 'classify'
        ? 'class'
        : kind === 'nfa' || kind === 'dfa'
          ? 'automaton'
          : 'derivation';

const phaseName = (phase: Phase) =>
  phase === 'notation'
    ? T('写法')
    : phase === 'parts'
      ? T('四个部分')
      : phase === 'class'
        ? T('类别')
        : phase === 'automaton'
          ? T('自动机')
          : T('推导');

const rewriteName = (kind: RewriteKind) =>
  kind === 'self'
    ? T('整条规则重复')
    : kind === 'star'
      ? T('重复零次或多次')
      : kind === 'plus'
        ? T('至少一次')
        : kind === 'optional'
          ? T('可有可无')
          : T('括号里的选择');

const grammarKindName = (kind: GrammarKind) =>
  kind === 'right-linear'
    ? T('右线性文法')
    : kind === 'left-linear'
      ? T('左线性文法')
      : kind === 'linear'
        ? T('线性文法')
        : T('上下文无关文法');

const rhsText = (rhs: string[]) => (rhs.length ? rhs.join(' ') : EPSILON);

export function ContextFreeView({ analysis, step }: { analysis: ContextFreeAnalysis; step: number }) {
  const { frames, grammar } = analysis;
  const index = Math.min(step, frames.length - 1);
  const frame = frames[index];
  const phase = phaseOf(frame.kind);
  const phases: Phase[] = analysis.automaton
    ? ['notation', 'parts', 'class', 'automaton', 'derivation']
    : ['notation', 'parts', 'class', 'derivation'];
  const production = (id: number) => {
    const p = grammar.productions[id];
    return (
      <>
        <b>{p.lhs}</b> → {rhsText(p.rhs)}
      </>
    );
  };

  return (
    <div className="grammar-view contextfree-view">
      <ol className={`g-phases cf-phases n${phases.length}`} aria-label={T('分析的几个阶段')}>
        {phases.map((item) => (
          <li key={item} className={item === phase ? 'current' : ''} aria-current={item === phase ? 'step' : undefined}>
            {phaseName(item)}
          </li>
        ))}
      </ol>

      {frame.kind === 'source' && (
        <section className="g-card" aria-label={T('写下的规则')}>
          <div className="g-card-head">
            <strong>{T('写下的规则')}</strong>
            <span>
              {T(
                '{#0} 条，其中 EBNF {#1} 条',
                analysis.rules.length,
                analysis.rules.filter((rule) => rule.notation === 'ebnf').length,
              )}
            </span>
          </div>
          <SourceRules analysis={analysis} />
          <h3>{T('要分析的输入')}</h3>
          <TokenStrip analysis={analysis} />
        </section>
      )}

      {frame.kind === 'rewrite' && <RewriteCard analysis={analysis} index={frame.index} />}

      {frame.kind === 'parts' && <PartsCard analysis={analysis} />}

      {frame.kind === 'classify' && (
        <section className="g-card" aria-label={T('每条产生式的形状')}>
          <div className="g-card-head">
            <strong>{T('每条产生式的形状')}</strong>
            <span>{Tx('这套文法：{#0}', <b>{grammarKindName(analysis.kind)}</b>)}</span>
          </div>
          <ClassTable analysis={analysis} />
          <Hierarchy kind={analysis.kind} />
        </section>
      )}

      {frame.kind === 'nfa' && analysis.automaton && (
        <section className="g-card" aria-label={T('从文法画出的 NFA')}>
          <div className="g-card-head">
            <strong>{T('从文法画出的 NFA')}</strong>
            <span>
              {Tx(
                '开始状态 {#0}，接受状态 {#1}',
                <b>{analysis.automaton.stateNames[analysis.automaton.start]}</b>,
                <b>{analysis.automaton.stateNames[analysis.automaton.accept]}</b>,
              )}
            </span>
          </div>
          <div className="table-scroll" tabIndex={0} aria-label={T('每条产生式加的边，可横向滚动')}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{T('产生式')}</th>
                  <th scope="col">{T('加的边')}</th>
                </tr>
              </thead>
              <tbody>
                {analysis.automaton.links.map((link) => (
                  <tr key={link.production}>
                    <th scope="row">
                      <code>{production(link.production)}</code>
                    </th>
                    <td>
                      {link.edges.map((edge, k) => (
                        <code key={k} className="cf-edge">
                          {`${analysis.automaton!.stateNames[edge.from]} —${edge.terminal ?? EPSILON}→ ${analysis.automaton!.stateNames[edge.to]}`}
                        </code>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {analysis.automaton.stateNames.some((name) => name.startsWith('#')) && (
            <p className="g-legend">{T('#1、#2 这样的状态是新加的中间状态：一条产生式里有几个终结符，就要一个接一个地走几条边。')}</p>
          )}
        </section>
      )}

      {frame.kind === 'dfa' && analysis.automaton && <DfaCard analysis={analysis} />}

      {(frame.kind === 'leftmost' || frame.kind === 'rightmost') && (
        <DerivationCard analysis={analysis} side={frame.kind === 'leftmost' ? 'left' : 'right'} />
      )}

      {frame.kind === 'ambiguity' && <AmbiguityCard analysis={analysis} />}

      {frame.kind === 'complete' && (
        <section className="g-card" aria-label={T('小结')}>
          <div className="g-card-head">
            <strong>{T('小结')}</strong>
          </div>
          <dl className="cf-summary">
            <dt>{T('规则')}</dt>
            <dd>
              {analysis.rewrites.length > 0
                ? T('{#0} 条规则 → {#1} 条产生式（改写了 {#2} 处 EBNF）', analysis.rules.length, grammar.productions.length, analysis.rewrites.length)
                : T('{#0} 条规则 → {#1} 条产生式', analysis.rules.length, grammar.productions.length)}
            </dd>
            <dt>{T('文法类别')}</dt>
            <dd>
              {grammarKindName(analysis.kind)}
              {(analysis.kind === 'right-linear' || analysis.kind === 'left-linear') && T('，属于正则文法')}
            </dd>
            {analysis.automaton?.dfa.complete && (
              <>
                <dt>{T('自动机')}</dt>
                <dd>
                  {T(
                    'NFA {#0} 个状态 → DFA {#1} 个状态',
                    analysis.automaton.stateNames.length,
                    analysis.automaton.dfa.states.length,
                  )}
                </dd>
              </>
            )}
            <dt>{T('解析树')}</dt>
            <dd>{analysis.trees === 2 ? T('至少 2 棵（有歧义）') : analysis.trees === 1 ? T('恰好 1 棵') : T('一棵也没有')}</dd>
          </dl>
          <h3>{T('改写后的产生式')}</h3>
          <pre className="cf-bnf" tabIndex={0} aria-label={T('改写后的产生式，可横向滚动')}>
            {analysis.bnfText}
          </pre>
        </section>
      )}
    </div>
  );
}

function SourceRules({ analysis, active }: { analysis: ContextFreeAnalysis; active?: string }) {
  return (
    <ol className="g-productions cf-rules" aria-label={T('规则')}>
      {analysis.rules.map((rule, k) => (
        <li key={k} className={rule.lhs === active ? 'active' : ''}>
          <span className={`cf-badge ${rule.notation}`}>{rule.notation === 'ebnf' ? 'EBNF' : T('产生式')}</span>
          <code>
            <b>{rule.lhs}</b> {rule.notation === 'ebnf' ? ':' : '→'} {rule.text}
          </code>
        </li>
      ))}
    </ol>
  );
}

function TokenStrip({ analysis }: { analysis: ContextFreeAnalysis }) {
  if (!analysis.tokens.length) return <p className="g-hint">{T('%% 下方没有输入：分析的是空串 ε。')}</p>;
  return (
    <ol className="cf-tokens" aria-label={T('输入的 Token')}>
      {analysis.tokens.map((token, k) => (
        <li key={k}>
          <code>{token.text}</code>
          {token.terminals.some((t) => t !== token.text) && <small>{token.terminals.join(' / ')}</small>}
        </li>
      ))}
    </ol>
  );
}

function RewriteCard({ analysis, index }: { analysis: ContextFreeAnalysis; index: number }) {
  const rewrite = analysis.rewrites[index];
  return (
    <section className="g-card" aria-label={T('改写 EBNF')}>
      <div className="g-card-head">
        <strong>{rewriteName(rewrite.kind)}</strong>
        <span>{T('第 {#0} / {#1} 处改写', index + 1, analysis.rewrites.length)}</span>
      </div>
      <SourceRules analysis={analysis} active={rewrite.rule} />
      <dl className="cf-rewrite">
        <dt>{T('EBNF 写法')}</dt>
        <dd>
          <code>{rewrite.construct}</code>
        </dd>
        <dt>{T('在 {#0} 里换成', rewrite.rule)}</dt>
        <dd>
          <code>{rewrite.kind === 'self' ? T('（不用换，{#0} 自己递归）', rewrite.rule) : rewrite.replacement}</code>
        </dd>
        <dt>{rewrite.kind === 'self' ? T('{#0} 的产生式', rewrite.name) : T('新名字 {#0} 的产生式', rewrite.name)}</dt>
        <dd>
          <ul>
            {rewrite.productions.map((p) => (
              <li key={p}>
                <code>{p}</code>
              </li>
            ))}
          </ul>
        </dd>
      </dl>
    </section>
  );
}

function PartsCard({ analysis }: { analysis: ContextFreeAnalysis }) {
  const { grammar, unreachable, nonProductive } = analysis;
  return (
    <section className="g-card" aria-label={T('文法的四个部分')}>
      <div className="g-card-head">
        <strong>{T('文法的四个部分')}</strong>
        <span>{T('非终结符、终结符、产生式、开始符号')}</span>
      </div>
      <dl className="cf-parts">
        <dt>{T('非终结符')}</dt>
        <dd>
          {grammar.nonterminals.map((name) => (
            <code key={name} className={`cf-chip nt ${unreachable.includes(name) || nonProductive.includes(name) ? 'useless' : ''}`}>
              {name}
            </code>
          ))}
        </dd>
        <dt>{T('终结符')}</dt>
        <dd>
          {grammar.terminals.length ? (
            grammar.terminals.map((name) => (
              <code key={name} className="cf-chip t">
                {name}
              </code>
            ))
          ) : (
            <span className="cf-muted">{T('（没有）')}</span>
          )}
        </dd>
        <dt>{T('开始符号')}</dt>
        <dd>
          <code className="cf-chip nt start">{grammar.start}</code>
        </dd>
        <dt>{T('产生式')}</dt>
        <dd>
          <ol className="cf-production-list">
            {grammar.productions.map((p) => (
              <li key={p.id}>
                <span>P{p.id + 1}</span>
                <code>
                  <b>{p.lhs}</b> → {rhsText(p.rhs)}
                </code>
              </li>
            ))}
          </ol>
        </dd>
      </dl>
      {(unreachable.length > 0 || nonProductive.length > 0) && (
        <p className="g-legend">{T('淡色的非终结符用不上：从开始符号推不到，或者推不出任何一串 Token。')}</p>
      )}
    </section>
  );
}

function Mark({ value }: { value: boolean }) {
  return (
    <span className={`cf-mark ${value ? 'yes' : 'no'}`}>
      <span aria-hidden="true">{value ? '✓' : '✕'}</span>
      <span className="sr-only">{value ? T('是') : T('否')}</span>
    </span>
  );
}

function ClassTable({ analysis }: { analysis: ContextFreeAnalysis }) {
  const { grammar, classes, kind } = analysis;
  const neither = classes.findIndex((c) => c.linear && !c.left && !c.right);
  const marked = new Set(
    kind === 'context-free'
      ? [analysis.firstNotLinear!]
      : kind === 'linear'
        ? neither >= 0
          ? [neither]
          : [analysis.firstNotRight!, analysis.firstNotLeft!]
        : [],
  );
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('产生式的形状，可横向滚动')}>
      <table className="cf-class-table">
        <thead>
          <tr>
            <th scope="col">{T('产生式')}</th>
            <th scope="col">{T('右边的非终结符')}</th>
            <th scope="col">{T('线性')}</th>
            <th scope="col">{T('右线性')}</th>
            <th scope="col">{T('左线性')}</th>
          </tr>
        </thead>
        <tbody>
          {grammar.productions.map((p, k) => (
            <tr key={p.id} className={marked.has(k) ? 'highlight-row' : ''}>
              <th scope="row">
                <code>
                  <b>{p.lhs}</b> → {rhsText(p.rhs)}
                </code>
              </th>
              <td>{classes[k].nonterminals}</td>
              <td>
                <Mark value={classes[k].linear} />
              </td>
              <td>
                <Mark value={classes[k].right} />
              </td>
              <td>
                <Mark value={classes[k].left} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Hierarchy({ kind }: { kind: GrammarKind }) {
  const here = <span className="cf-here">{T('这套文法在这里')}</span>;
  const regular = kind === 'right-linear' || kind === 'left-linear';
  return (
    <figure className="cf-hierarchy">
      <figcaption>{T('一类比一类宽：正则文法 ⊂ 线性文法 ⊂ 上下文无关文法')}</figcaption>
      <div className={`cf-box cf-cfg ${kind === 'context-free' ? 'current' : ''}`}>
        <span className="cf-box-name">{T('上下文无关文法')}</span>
        {kind === 'context-free' && here}
        <div className={`cf-box cf-linear ${kind === 'linear' ? 'current' : ''}`}>
          <span className="cf-box-name">{T('线性文法')}</span>
          {kind === 'linear' && here}
          <div className={`cf-box cf-regular ${regular ? 'contains' : ''}`}>
            <span className="cf-box-name">{T('正则文法')}</span>
            <div className="cf-regular-pair">
              <div className={`cf-box ${kind === 'right-linear' ? 'current' : ''}`}>
                <span className="cf-box-name">{T('右线性')}</span>
                {kind === 'right-linear' && here}
              </div>
              <div className={`cf-box ${kind === 'left-linear' ? 'current' : ''}`}>
                <span className="cf-box-name">{T('左线性')}</span>
                {kind === 'left-linear' && here}
              </div>
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}

function DfaCard({ analysis }: { analysis: ContextFreeAnalysis }) {
  const automaton = analysis.automaton!;
  const { dfa, run } = automaton;
  const last = run ? run.states.at(-1) : undefined;
  return (
    <section className="g-card" aria-label={T('子集构造得到的 DFA')}>
      <div className="g-card-head">
        <strong>{T('子集构造得到的 DFA')}</strong>
        <span>{T('{#0} 个状态', dfa.states.length)}</span>
      </div>
      <div className="table-scroll" tabIndex={0} aria-label={T('DFA 状态表，可横向滚动')}>
        <table>
          <thead>
            <tr>
              <th scope="col">DFA</th>
              <th scope="col">{T('NFA 状态集合')}</th>
              <th scope="col">{T('接受')}</th>
              <th scope="col">{T('转移')}</th>
            </tr>
          </thead>
          <tbody>
            {dfa.states.map((state) => (
              <tr key={state.id} className={state.id === last && run?.stuck === undefined ? 'highlight-row' : ''}>
                <th scope="row">D{state.id}</th>
                <td>
                  <code>{`{${automaton.dfaNames[state.id].join(', ')}}`}</code>
                </td>
                <td>{state.accept !== undefined ? <Mark value /> : '—'}</td>
                <td>
                  {dfa.edges
                    .flatMap((edge, k) => (edge.from === state.id ? [`${automaton.dfaLabels[k]} → D${edge.to}`] : []))
                    .join('   ') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {run && (
        <>
          <h3>{T('拿 DFA 读输入')}</h3>
          <ol className="cf-run" aria-label={T('每读一个 Token 后的 DFA 状态')}>
            <li className="cf-run-state">
              <span>D{run.states[0]}</span>
            </li>
            {analysis.tokens.map((token, k) =>
              k < run.states.length - 1 ? (
                <Fragment key={k}>
                  <li className="cf-run-token">
                    <code>{token.text}</code>
                  </li>
                  <li className={`cf-run-state ${k === run.states.length - 2 ? (run.accepted ? 'accepted' : 'rejected') : ''}`}>
                    <span>D{run.states[k + 1]}</span>
                  </li>
                </Fragment>
              ) : k === run.stuck ? (
                <li key={k} className="cf-run-token stuck">
                  <code>{token.text}</code>
                  <small>{T('无路可走')}</small>
                </li>
              ) : null,
            )}
          </ol>
          <p className={`cf-verdict ${run.accepted ? 'yes' : 'no'}`}>{run.accepted ? T('接受这串输入') : T('拒绝这串输入')}</p>
        </>
      )}
    </section>
  );
}

function FormLine({ step, next }: { step: DerivationStep; next?: DerivationStep }) {
  if (!step.form.length) return <span className="cf-form-empty">{EPSILON}</span>;
  return (
    <>
      {step.form.map((symbol, k) => {
        const fresh = step.at !== undefined && k >= step.at && k < step.at + step.length!;
        const expanding = next?.at === k;
        // A real space between symbols, so the line reads (and copies) as "a + b", not "a+b".
        return (
          <Fragment key={k}>
            {k > 0 && ' '}
            <span className={['cf-sym', symbol.nonterminal ? 'nt' : 't', fresh ? 'fresh' : '', expanding ? 'expanding' : ''].join(' ')}>
              {symbol.text}
            </span>
          </Fragment>
        );
      })}
    </>
  );
}

function Derivation({ analysis, steps, label }: { analysis: ContextFreeAnalysis; steps: DerivationStep[]; label: string }) {
  const { grammar } = analysis;
  return (
    <ol className="cf-derivation" tabIndex={0} aria-label={label}>
      {steps.map((step, k) => (
        <li key={k}>
          <span className="cf-step">{k === 0 ? '' : '⇒'}</span>
          <span className="cf-form">
            <FormLine step={step} next={steps[k + 1]} />
          </span>
          {step.production !== undefined && (
            <span className="cf-used">
              <span className="sr-only">{T('用了')} </span>
              {`P${step.production + 1} ${grammar.productions[step.production].lhs} → ${rhsText(grammar.productions[step.production].rhs)}`}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function TreeBox({ nodes, title }: { nodes: TreeNode[]; title: string }) {
  return (
    <div className="cf-tree">
      <h3>{title}</h3>
      <ParseTree nodes={nodes} step={0} />
    </div>
  );
}

function DerivationCard({ analysis, side }: { analysis: ContextFreeAnalysis; side: 'left' | 'right' }) {
  const steps = side === 'left' ? analysis.leftmost : analysis.rightmost;
  const title = side === 'left' ? T('最左推导') : T('最右推导');
  return (
    <section className="g-card" aria-label={title}>
      <div className="g-card-head">
        <strong>{title}</strong>
        {steps && <span>{T('{#0} 步', steps.length - 1)}</span>}
      </div>
      <TokenStrip analysis={analysis} />
      {!analysis.trees ? (
        <p className="g-hint">{T('没有解析树：这串输入不属于这套文法描述的语言。')}</p>
      ) : !steps || !analysis.tree ? (
        <p className="g-hint">{analysis.derivationNote}</p>
      ) : (
        <div className="cf-derive-grid">
          <div>
            <h3>{T('每一步的句型')}</h3>
            <Derivation analysis={analysis} steps={steps} label={T('{#0}，可滚动', title)} />
            <p className="g-legend">
              {side === 'left'
                ? T('粗体是非终结符；下划线标出下一步要展开的那个，总是最左边的；底色是刚换进来的右边。')
                : T('粗体是非终结符；下划线标出下一步要展开的那个，总是最右边的；底色是刚换进来的右边。')}
            </p>
          </div>
          <TreeBox nodes={analysis.tree} title={T('对应的解析树')} />
        </div>
      )}
    </section>
  );
}

function AmbiguityCard({ analysis }: { analysis: ContextFreeAnalysis }) {
  const { trees, tree, alternative, leftmost, alternativeLeftmost, divergeAt, grammar } = analysis;
  const used = (step: DerivationStep) =>
    step.production === undefined
      ? ''
      : `${grammar.productions[step.production].lhs} → ${rhsText(grammar.productions[step.production].rhs)}`;
  return (
    <section className="g-card" aria-label={T('解析树有几棵')}>
      <div className="g-card-head">
        <strong>{T('解析树有几棵')}</strong>
        <span className={`cf-verdict ${trees === 2 ? 'no' : 'yes'}`}>{trees === 2 ? T('有歧义') : T('没有歧义')}</span>
      </div>
      {trees === 1 && tree && <TreeBox nodes={tree} title={T('唯一的一棵解析树')} />}
      {trees === 2 && tree && alternative && (
        <>
          <div className="cf-tree-pair">
            <TreeBox nodes={tree} title={T('第一棵')} />
            <TreeBox nodes={alternative} title={T('第二棵')} />
          </div>
          {leftmost && alternativeLeftmost && divergeAt !== undefined && (
            <>
              <h3>{T('两种最左推导的前 {#0} 步', divergeAt)}</h3>
              <div className="table-scroll" tabIndex={0} aria-label={T('两种最左推导的对照，可横向滚动')}>
                <table className="cf-compare">
                  <thead>
                    <tr>
                      <th scope="col">{T('步')}</th>
                      <th scope="col">{T('第一种')}</th>
                      <th scope="col">{T('第二种')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leftmost.slice(0, divergeAt + 1).map((step, k) => {
                      const other = alternativeLeftmost[k];
                      return (
                        <tr key={k} className={k === divergeAt ? 'highlight-row' : ''}>
                          <th scope="row">{k}</th>
                          <td>
                            <span className="cf-form">
                              <FormLine step={step} />
                            </span>
                            {k > 0 && <small className="cf-used">{used(step)}</small>}
                          </td>
                          <td>
                            <span className="cf-form">
                              <FormLine step={other} />
                            </span>
                            {k > 0 && <small className="cf-used">{used(other)}</small>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
      {trees === 2 && (!tree || !alternative) && analysis.derivationNote && <p className="g-hint">{analysis.derivationNote}</p>}
    </section>
  );
}
