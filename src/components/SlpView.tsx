import { useState } from 'react';
import {
  CORRECT_SLP_VERSIONS,
  SLP_VERSIONS,
  chainText,
  costText,
  decisionText,
  gatherText,
  instructionText,
  isVectorNode,
  isWrongSlpVersion,
  laneLabel,
  nodeText,
  rangeText,
  signedText,
  slpVersionName,
  slpVersionOptions,
  type MachineLine,
  type SlpAnalysis,
  type SlpFrame,
  type SlpVersion,
  type TreeAttempt,
} from '../compiler/slp';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-vectorize.css';
import '../styles-slp.css';

type Planned = Exclude<SlpVersion, 'scalar'>;

/** Source lines, with runs of three or more written as a range: 5–8, 11. */
function linesText(lines: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < lines.length; ) {
    let j = i;
    while (j + 1 < lines.length && lines[j + 1] === lines[j] + 1) j++;
    if (j - i >= 2) parts.push(`${lines[i]}–${lines[j]}`);
    else for (let k = i; k <= j; k++) parts.push(String(lines[k]));
    i = j + 1;
  }
  return parts.join(T('、'));
}

const attemptRange = (attempt: TreeAttempt) => rangeText(attempt.array, attempt.first, attempt.width);

function phaseOf(frame: SlpFrame) {
  switch (frame.kind) {
    case 'program':
      return T('程序与种子');
    case 'trees':
      return T('{#0} · 建树', slpVersionName(frame.version));
    case 'code':
      return T('{#0} · 代码', slpVersionName(frame.version));
    case 'complete':
      return T('对照');
  }
}

function shortDecision(attempt: TreeAttempt) {
  switch (attempt.decision) {
    case 'vectorized':
      return T('代价 {#0}，向量化', signedText(attempt.cost));
    case 'forced':
      return T('代价 {#0}，照样向量化', signedText(attempt.cost, true));
    case 'unprofitable':
      return T('代价 {#0}，不划算', signedText(attempt.cost, true));
    case 'blocked':
      return T('不能放在一起执行');
  }
}

function VersionTable({ width }: { width: number }) {
  const narrower: number[] = [];
  for (let w = width; w >= 2; w /= 2) narrower.push(w);
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('六个版本怎样向量化，可横向滚动')}>
      <table className="loopopt-table slp-versions">
        <thead>
          <tr><th>{T('版本')}</th><th>{T('一组几条写')}</th><th>{T('调换 + 和 * 的操作数')}</th><th>{T('代价')}</th><th>{T('读写同一个元素的先后')}</th><th>{T('对不对')}</th></tr>
        </thead>
        <tbody>
          {SLP_VERSIONS.map((version) => {
            if (version === 'scalar')
              return (
                <tr key={version}>
                  <td>{slpVersionName(version)}</td>
                  <td colSpan={4}>{T('不向量化，一条一条执行')}</td>
                  <td>{T('对照的基准')}</td>
                </tr>
              );
            const options = slpVersionOptions(version);
            return (
              <tr key={version}>
                <td>{slpVersionName(version)}</td>
                <td>{options.halve ? narrower.join(T('、')) : String(width)}</td>
                <td>{options.reorder ? T('调换') : '—'}</td>
                <td>{options.cost ? T('小于 0 才向量化') : T('不看')}</td>
                <td>{options.memory ? T('检查') : T('不检查')}</td>
                <td>{isWrongSlpVersion(version) ? T('故意做错') : T('正确')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CodeListing({ lines, label }: { lines: MachineLine[]; label: string }) {
  return (
    <div className="code-rows loopopt-rows vectorize-rows slp-code" role="list" aria-label={label}>
      {lines.map((line, index) => (
        <div key={index} role="listitem" className={`code-row slp-line-${line.kind}`}>
          <span>{linesText(line.lines)}</span>
          <code>{line.text}</code>
          {line.cost > 1 && <b>{T('{#0} 条', line.cost)}</b>}
        </div>
      ))}
      {!lines.length && (
        <div role="listitem" className="code-row">
          <span />
          <code>{T('（没有）')}</code>
        </div>
      )}
    </div>
  );
}

/** One tree: a row per node, a column per lane. */
function TreeTable({ analysis, attempt }: { analysis: SlpAnalysis; attempt: TreeAttempt }) {
  const { lowered } = analysis;
  const lanes = Array.from({ length: attempt.width }, (_, lane) => lane);
  const extractCost = attempt.extracts.length;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的树，可横向滚动', attemptRange(attempt))}>
      <table className="loopopt-table slp-tree">
        <thead>
          <tr>
            <th>#</th>
            <th>{T('做法')}</th>
            {lanes.map((lane) => <th key={lane}>{T('通道 {#0}', lane)}</th>)}
            <th>{T('代价')}</th>
            <th>{T('说明')}</th>
          </tr>
        </thead>
        <tbody>
          {attempt.nodes.map((node) => (
            <tr key={node.id} className={isVectorNode(node.kind) ? 'slp-vector' : 'slp-build'}>
              <td>{node.id + 1}</td>
              <td className="slp-what" style={{ paddingLeft: `${8 + Math.min(node.depth, 12) * 14}px` }}>{nodeText(attempt, node, lowered)}</td>
              {node.lanes.map((id, lane) => (
                <td key={lane}>
                  <code>{laneLabel(lowered, id)}</code>
                  {node.swapped?.[lane] && <span className="slp-swapped">{T('（两边换过）')}</span>}
                </td>
              ))}
              <td className="slp-cost">{costText(node)}</td>
              <td>{node.why ? gatherText(lowered, node.why) : ''}</td>
            </tr>
          ))}
          {extractCost > 0 && (
            <tr className="slp-build">
              <td />
              <td>{T('从向量里取出 {#0} 个值', extractCost)}</td>
              {lanes.map((lane) => <td key={lane}>{attempt.extracts.some((item) => item.lane === lane) ? T('取出') : ''}</td>)}
              <td className="slp-cost">{signedText(extractCost, true)}</td>
              <td />
            </tr>
          )}
          <tr className="slp-total">
            <td />
            <td>{T('合计')}</td>
            {lanes.map((lane) => <td key={lane} />)}
            <td className="slp-cost">{signedText(attempt.cost, true)}</td>
            <td />
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function TreesPanel({ analysis, version, selected, onSelect }: { analysis: SlpAnalysis; version: Planned; selected: number; onSelect: (index: number) => void }) {
  const plan = analysis.plans[version];
  if (!plan.attempts.length) return <p className="machines-meta">{T('没有种子，这一版什么也没试。')}</p>;
  const index = Math.min(selected, plan.attempts.length - 1);
  const attempt = plan.attempts[index];
  const { lowered } = analysis;
  return (
    <>
      <label className="slp-pick">
        <span>{T('这一版试的 {#0} 组写', plan.attempts.length)}</span>
        <select value={index} onChange={(event) => onSelect(Number(event.target.value))}>
          {plan.attempts.map((item, at) => (
            <option key={at} value={at}>{T('第 {#0} 组：{#1}，{#2}', at + 1, attemptRange(item), shortDecision(item))}</option>
          ))}
        </select>
      </label>
      <p className={`slp-decision slp-decision-${attempt.decision}`}>{decisionText(attempt, lowered)}</p>
      {attempt.nodes.length > 0 && <TreeTable analysis={analysis} attempt={attempt} />}
      {attempt.nodes.some((node) => node.swapped) && <p className="figure-caption">{T('“两边换过”：这条通道的两个操作数换了位置，下面的结点按换过的顺序排。')}</p>}
      {attempt.extracts.length > 0 && (
        <>
          <h4>{T('树外还要用的值')}</h4>
          <ul className="slp-extracts">
            {attempt.extracts.map((item) => (
              <li key={item.value}>
                {T('{#0}（#{#1} 的通道 {#2}），给{#3} 用', laneLabel(lowered, item.value), item.node + 1, item.lane, item.users.map((user) => instructionText(lowered, user)).join(T('、')))}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function CompareTable({ analysis }: { analysis: SlpAnalysis }) {
  const { runs, plans } = analysis;
  const planned = (version: SlpVersion, value: (version: Planned) => string | number) => (version === 'scalar' ? '—' : value(version));
  const rows: [string, (version: SlpVersion) => string | number][] = [
    [T('执行的指令'), (version) => runs[version].counts.total],
    [T('其中标量指令'), (version) => runs[version].counts.scalar],
    [T('向量指令'), (version) => runs[version].counts.vector],
    [T('拼起来、广播、常数向量'), (version) => runs[version].counts.build],
    [T('从向量里取出'), (version) => runs[version].counts.extract],
    [T('试了几组'), (version) => planned(version, (item) => plans[item].attempts.length)],
    [T('向量化的组'), (version) => planned(version, (item) => plans[item].trees.map((index) => attemptRange(plans[item].attempts[index])).join(T('、')) || '—')],
    [T('代价模型算出省下'), (version) => planned(version, (item) => plans[item].predicted)],
    [T('输出'), (version) => runs[version].output.join(', ') || T('无')],
    [T('与标量执行对照'), (version) => (version === 'scalar' ? '—' : runs[version].difference ? T('不一致') : T('一致'))],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('六个版本的执行对照，可横向滚动')}>
      <table className="loopopt-table slp-compare">
        <thead>
          <tr><th>{T('项目')}</th>{SLP_VERSIONS.map((version) => <th key={version}>{slpVersionName(version)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>{SLP_VERSIONS.map((version) => <td key={version}>{value(version)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The program; in a version, the lines whose stores became one vector store say so. */
function SourceListing({ analysis, version, attempt }: { analysis: SlpAnalysis; version?: Planned; attempt?: TreeAttempt }) {
  const { lowered } = analysis;
  const lineOf = (id: number) => (lowered.values[id] as { line: number }).line;
  const notes = new Map<number, string[]>();
  if (version) {
    const plan = analysis.plans[version];
    for (const index of plan.trees) {
      const tree = plan.attempts[index];
      for (const store of tree.stores) notes.set(lineOf(store), [...(notes.get(lineOf(store)) ?? []), T('向量写 {#0}', attemptRange(tree))]);
    }
  }
  const current = new Set(attempt?.stores.map(lineOf));
  return (
    <div className="code-rows loopopt-rows machines-rows slp-source" role="list" aria-label={version ? T('{#0}版本的程序', slpVersionName(version)) : T('程序')}>
      {analysis.source.split('\n').map((text, index) => {
        const note = notes.get(index + 1);
        const here = current.has(index + 1);
        return (
          <div key={index} role="listitem" className={`code-row ${here ? 'current' : ''}`} aria-current={here ? 'true' : undefined}>
            <span>{index + 1}</span>
            <code>{text || ' '}</code>
            {note && <small className="machines-note">{T('这一版：{#0}', note.join(' · '))}</small>}
          </div>
        );
      })}
    </div>
  );
}

export function SlpView({ analysis, step }: { analysis: SlpAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const focusOf = (item: SlpFrame) => (item.kind === 'trees' ? analysis.focus[item.version] : 0);
  const [selected, setSelected] = useState(focusOf(frame));
  const [seenStep, setSeenStep] = useState(step);
  // Each version's replay opens on the group it decides differently; the reader may pick another.
  if (seenStep !== step) {
    setSeenStep(step);
    setSelected(focusOf(frame));
  }
  const { config, configLine, chains, runs } = analysis;
  const version = frame.kind === 'trees' || frame.kind === 'code' ? frame.version : undefined;
  const plan = frame.kind === 'trees' ? analysis.plans[frame.version] : undefined;
  const attempt = plan?.attempts[Math.min(selected, plan.attempts.length - 1)];
  const correctFailed = CORRECT_SLP_VERSIONS.some((item) => runs[item].difference);
  return (
    <div className="loopopt-view slp-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('{#0} 条标量指令 · {#1} 串种子 · 向量宽度 {#2}', runs.scalar.counts.total, chains.length, config.width)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'program' && (
        <section className="loopopt-card" aria-label={T('程序与种子')}>
          <h3>{T('六个版本')}</h3>
          <p className="machines-meta">
            {configLine ? T('第 {#0} 行的设置：宽度 {#1}。', configLine, config.width) : T('没有写 // simd 设置，用默认宽度 {#0}。', config.width)}
          </p>
          <VersionTable width={config.width} />
          <h4>{T('种子：写相邻元素的语句')}</h4>
          {chains.length ? (
            <ul className="slp-seeds">
              {chains.map((chain) => <li key={chain.stores.join(',')}>{chainText(analysis.lowered, chain)}</li>)}
            </ul>
          ) : (
            <p className="machines-meta">{T('没有种子。')}</p>
          )}
          <h4>{T('标量代码（{#0} 条）', runs.scalar.counts.total)}</h4>
          <CodeListing lines={runs.scalar.code} label={T('标量代码')} />
          <p className="figure-caption">{T('左边一列是这条指令来自程序的第几行。')}</p>
        </section>
      )}

      {frame.kind === 'trees' && (
        <section className="loopopt-card" aria-label={T('建树')}>
          <h3>{T('{#0}：一组一组地建树', slpVersionName(frame.version))}</h3>
          <TreesPanel analysis={analysis} version={frame.version} selected={selected} onSelect={setSelected} />
        </section>
      )}

      {frame.kind === 'code' && (
        <section className="loopopt-card" aria-label={T('生成的代码')}>
          <h3>{T('{#0}：生成的代码', slpVersionName(frame.version))}</h3>
          <div className="vectorize-columns">
            <div>
              <p className="vectorize-section">{T('标量（{#0} 条）', runs.scalar.counts.total)}</p>
              <CodeListing lines={runs.scalar.code} label={T('标量代码')} />
            </div>
            <div>
              <p className="vectorize-section">{T('{#0}（{#1} 条）', slpVersionName(frame.version), runs[frame.version].counts.total)}</p>
              <CodeListing lines={runs[frame.version].code} label={T('{#0}的代码', slpVersionName(frame.version))} />
            </div>
          </div>
          <p className="figure-caption">{T('拼起来的一行按通道数算条数，其余每行 1 条。t 开头的是标量，v 开头的是向量；v1[2] 是从 v1 里取出通道 2。')}</p>
        </section>
      )}

      {frame.kind === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('六个版本的对照')}>
          <h3>
            {correctFailed
              ? T('发现行为差异')
              : runs.nomem.difference
                ? T('正确的版本与标量执行一致；故意做错的版本算错了')
                : T('各个版本的输出和数组都与标量执行一致')}
          </h3>
          <CompareTable analysis={analysis} />
        </section>
      )}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{version ? T('{#0}版本的程序', slpVersionName(version)) : T('程序')}</h3>
        <SourceListing analysis={analysis} version={version} attempt={attempt} />
      </section>
    </div>
  );
}
