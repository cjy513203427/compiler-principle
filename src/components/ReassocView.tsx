import { useState } from 'react';
import type { Compilation } from '../compiler';
import { instructionText } from '../compiler/ir';
import {
  decisionText, plain, RA_VERSIONS, rangeText, rankText, raVersionName, termText, treeText,
  type RaChain, type RaFrame, type RaMark, type RaStep, type RaVersion, type RaVersionId, type ReassocAnalysis,
} from '../compiler/reassoc';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-reassoc.css';

function phaseOf(frame: RaFrame) {
  if (frame.kind === 'program') return T('照写的顺序');
  if (frame.kind === 'chains') return T('拆成一串项');
  if (frame.kind === 'rank') return T('按等级排');
  if (frame.kind === 'ranges') return T('区间分析');
  if (frame.kind === 'proof') return T('能不能改');
  if (frame.kind === 'pairs') return T('常见的一对先算');
  if (frame.kind === 'complete') return T('执行与核对');
  if (frame.version === 'clean') return T('不改顺序，只清理');
  if (frame.version === 'factor') return T('提公因数');
  if (frame.version === 'careless') return T('不证明就改');
  return T('改写以后再清理');
}
const markText = (mark: RaMark) => (mark === 'new' ? T('新顺序') : mark === 'moved' ? T('提到循环外') : T('共用'));

function Terms({ chain }: { chain: RaChain }) {
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('这条链的各项，可横向滚动')}>
      <table className="loopopt-table reassoc-terms">
        <thead><tr><th>{chain.kind === 'sum' ? T('项') : T('因数')}</th><th>{T('等级')}</th><th>{T('为什么')}</th></tr></thead>
        <tbody>
          {chain.terms.map((term, index) => (
            <tr key={index}><td><code>{termText(chain.kind, term)}</code></td><td>{term.rank}</td><td>{rankText(term)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Steps({ title, steps }: { title: string; steps: RaStep[] }) {
  return (
    <div className="reassoc-steps">
      <h4>{title}</h4>
      <ul>
        {steps.map((step, index) => (
          <li key={index} className={step.fits ? '' : 'reassoc-over'}>
            <code>{step.text}</code>
            <span>{rangeText(step.range)}</span>
            <b>{step.fits ? T('放得下') : T('可能越界')}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the chain card shows so far: its terms, then the ranges, then the verdict with both orders. */
type Detail = 'terms' | 'ranges' | 'proof' | 'version';
function ChainCard({ analysis, chain, version, detail, onPick }: { analysis: ReassocAnalysis; chain: RaChain; version: RaVersion; detail: Detail; onPick: (id: number) => void }) {
  const decision = version.decisions[chain.id];
  const variables = analysis.variables[chain.id];
  return (
    <section className="loopopt-card" aria-label={T('一条链')}>
      <label className="lcm-pick">
        <span>{T('查看哪条链')}</span>
        <select value={chain.id} onChange={(event) => onPick(Number(event.target.value))}>
          {analysis.chains.map((item) => <option key={item.id} value={item.id}>{treeText(item.tree)}</option>)}
        </select>
      </label>
      <Terms chain={chain} />
      {detail !== 'terms' && variables.length > 0 && (
        <dl className="reassoc-ranges" aria-label={T('各变量的区间')}>
          {variables.map(({ name, range }) => <div key={name}><dt><code>{plain(name)}</code></dt><dd>{rangeText(range)}</dd></div>)}
        </dl>
      )}
      {(detail === 'proof' || detail === 'version') && (
        <>
          {/* The step already says it about the chain it explains. */}
          {(detail === 'version' || chain.id !== analysis.focus) && <p>{T('“{#0}”：{#1}', raVersionName(version.id), decisionText(decision))}</p>}
          {!decision.absorbed && (
            <div className="reassoc-orders">
              <Steps title={T('原来的顺序')} steps={decision.before} />
              {(decision.changed || decision.refused) && <Steps title={decision.changed ? T('新的顺序') : T('想要的顺序')} steps={decision.after} />}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function VersionRows({ version }: { version: RaVersion }) {
  return (
    <div className="code-rows loopopt-rows lcm-rows reassoc-rows" role="list" aria-label={T('“{#0}”这一版的代码', raVersionName(version.id))}>
      {version.code.map((instruction, index) => {
        const mark = version.marks[index];
        return (
          <div key={index} role="listitem" className={`code-row${mark ? ` reassoc-${mark}` : ''}`}>
            <span>{index}</span>
            <code>{instructionText(instruction)}</code>
            {mark && <b>{markText(mark)}</b>}
          </div>
        );
      })}
    </div>
  );
}

function behaviourOf(version: RaVersion) {
  const { error, limited } = version.run.execution;
  return error ? error.message : limited ? T('达到执行上限') : T('正常结束');
}
const outcomeText = (outcome: RaVersion['outcome']) => (outcome === 'same' ? T('一致') : outcome === 'different' ? T('不一致') : T('不能判定'));

function CompareTable({ analysis }: { analysis: ReassocAnalysis }) {
  const rows: [string, (version: RaVersion) => string | number][] = [
    [T('运算次数'), (version) => version.run.operations],
    [T('代码里写了几个运算'), (version) => version.written],
    [T('输出（最后 30 项）'), (version) => version.run.execution.output.slice(-30).join(', ') || T('无')],
    [T('停止状态'), behaviourOf],
    [T('与照写执行对照'), (version) => (version.id === 'original' ? '—' : outcomeText(version.outcome))],
    [T('只留低 32 位的机器上'), (version) => (version.id === 'original' ? '—' : outcomeText(version.wrapped))],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('六个版本的执行对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead>
          <tr><th>{T('项目')}</th>{analysis.versions.map((version) => <th key={version.id}>{raVersionName(version.id)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              {analysis.versions.map((version) => <td key={version.id} className={version.outcome === 'different' ? 'lcm-wrong' : ''}>{value(version)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReassocView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.reassoc!;
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<{ owner: ReassocAnalysis; chain?: number; version?: RaVersionId }>();
  const mine = picked?.owner === analysis ? picked : undefined;
  const version = (id: RaVersionId) => analysis.versions.find((item) => item.id === id)!;
  const chain = analysis.chains[mine?.chain ?? analysis.focus];
  const framed = frame.version && version(frame.version);
  const shown = version(mine?.version ?? 'factor');
  const detail: Detail | undefined = frame.kind === 'chains' || frame.kind === 'rank' ? 'terms'
    : frame.kind === 'ranges' || frame.kind === 'proof' ? frame.kind
    : frame.version && frame.version !== 'original' && frame.version !== 'clean' ? 'version' : undefined;
  const wrong = analysis.versions.some((item) => item.outcome === 'different');
  const unknown = analysis.versions.some((item) => item.outcome === 'unknown');
  return (
    <div className="loopopt-view lcm-view reassoc-view">
      <div className="loopopt-status reassoc-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('{#0} 条链 · 改写了 {#1} 条 · 运算次数 {#2} → {#3}', analysis.chains.length, version('factor').decisions.filter((item) => item.changed || item.absorbed).length, version('original').run.operations, version('factor').run.operations)}</span>
      </div>
      {analysis.issues.length > 0 && <p className="diagnostic" role="alert">{analysis.issues.join(' ')}</p>}

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {chain && detail && <ChainCard analysis={analysis} chain={chain} version={framed || version('rank')} detail={detail} onPick={(id) => setPicked({ ...mine, owner: analysis, chain: id })} />}

      {frame.kind === 'pairs' && analysis.pairs.length > 0 && (
        <section className="loopopt-card" aria-label={T('一起出现的两项')}>
          <h3>{T('同级的两项，在几条链里一起出现')}</h3>
          <ul className="reassoc-pairs">
            {analysis.pairs.slice(0, 12).map((pair) => <li key={pair.text}><code>{pair.text}</code><b>{T('{#0} 条链', pair.count)}</b></li>)}
          </ul>
        </section>
      )}

      {framed && frame.kind !== 'complete' && (
        <section className="loopopt-card" aria-label={T('这一版的代码')}>
          <h3>{T('“{#0}”这一版：{#1} 次运算', raVersionName(framed.id), framed.run.operations)}</h3>
          <VersionRows version={framed} />
        </section>
      )}

      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('六个版本的对照')}>
            <h3>{wrong ? T('有版本与照写执行不一致') : unknown ? T('达到上限，暂不能判定行为一致') : T('各版本的输出与报错一致')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <section className="loopopt-card" aria-label={T('各版本的代码')}>
            <label className="lcm-pick">
              <span>{T('查看哪一版的代码')}</span>
              <select value={shown.id} onChange={(event) => setPicked({ ...mine, owner: analysis, version: event.target.value as RaVersionId })}>
                {RA_VERSIONS.map((id) => <option key={id} value={id}>{raVersionName(id)}</option>)}
              </select>
            </label>
            <VersionRows version={shown} />
          </section>
        </>
      )}
    </div>
  );
}
