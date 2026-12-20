import { useState } from 'react';
import type { Compilation } from '../compiler';
import { LCM_VERSIONS, lcmLine, lcmVersionName, type LcmAnalysis, type LcmEdgeMark, type LcmExpression, type LcmFrame, type LcmHoist, type LcmOrigin, type LcmVersion, type LcmVersionId } from '../compiler/lcm';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';

type Column = 'anticipated' | 'available' | 'earliest' | 'later';
const COLUMNS: Record<string, Column[]> = {
  anticipated: ['anticipated'],
  available: ['anticipated', 'available'],
  earliest: ['anticipated', 'available', 'earliest'],
  later: ['anticipated', 'available', 'earliest', 'later'],
};

function phaseOf(frame: LcmFrame) {
  if (frame.kind === 'program') return T('原始代码');
  if (frame.kind === 'anticipated' || frame.kind === 'available') return T('预期与可用');
  if (frame.kind === 'hoist') return T('代码提升');
  if (frame.kind === 'earliest' || frame.kind === 'busy') return T('最早放置');
  if (frame.kind === 'later' || frame.kind === 'lazy') return T('最晚放置');
  if (frame.kind === 'pre') return T('合流处补算（实验 26）');
  if (frame.kind === 'speculate') return T('一边要算就提前');
  return T('执行与核对');
}

function originLabel(origin: LcmOrigin) {
  if (origin === 'insert') return T('新算');
  if (origin === 'copy') return T('改成复制');
  if (origin === 'kept') return T('留下，存进新变量');
  if (origin === 'label') return T('新块');
  if (origin === 'skip') return T('跳过新块');
  if (origin === 'changed') return T('实验 26 改写');
  return '';
}

function edgeText(mark: LcmEdgeMark) {
  const from = mark.from < 0 ? T('入口') : mark.kind === 'jump' ? T('从第 {#0} 行跳来', mark.from) : T('从第 {#0} 行落下', mark.from);
  if (mark.placement === 'split') return T('{#0}，新建一块', from);
  if (mark.placement === 'after') return T('{#0}，放在标签之后', from);
  if (mark.kind === 'jump') return T('{#0}，放在跳转之前', from);
  return from;
}

const yes = (value: boolean) => <td className={value ? 'loopopt-yes' : 'loopopt-no'}>{value ? T('是') : '—'}</td>;

function FactsTable({ analysis, expression, columns }: { analysis: LcmAnalysis; expression: LcmExpression; columns: Column[] }) {
  const show = (column: Column) => columns.includes(column);
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 在每条指令之前的事实，可横向滚动', expression.text)}>
      <table className="loopopt-table lcm-facts">
        <thead>
          <tr>
            <th>{T('行')}</th><th>{T('指令')}</th>
            {show('anticipated') && <th>{T('预期')}</th>}
            {show('available') && <th>{T('可用')}</th>}
            {show('earliest') && <th>{T('最早插在这条之前')}</th>}
            {show('later') && <><th>{T('可推迟')}</th><th>{T('最晚插在这条之前')}</th><th>{T('这一处计算')}</th></>}
          </tr>
        </thead>
        <tbody>
          {analysis.code.map((instruction, index) => {
            const instance = expression.instances.includes(index);
            return (
              <tr key={index} className={instance ? 'lcm-instance' : ''}>
                <td>{index}</td>
                <td><code>{lcmLine(instruction)}</code></td>
                {show('anticipated') && yes(expression.anticipated[index])}
                {show('available') && yes(expression.available[index])}
                {show('earliest') && <td>{expression.earliest[index].map(edgeText).join(T('；')) || ''}</td>}
                {show('later') && (
                  <>
                    {yes(expression.postponable[index])}
                    <td>{expression.inserted[index].map(edgeText).join(T('；')) || ''}</td>
                    <td>{instance ? (expression.deleted[index] ? T('改成复制') : T('留在原地，存进新变量')) : ''}</td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function VersionRows({ version }: { version: LcmVersion }) {
  return (
    <div className="code-rows loopopt-rows lcm-rows" role="list" aria-label={T('“{#0}”这一版的代码', lcmVersionName(version.id))}>
      {version.code.map((instruction, index) => {
        const origin = version.origins[index];
        const live = version.live[index];
        return (
          <div key={index} role="listitem" className={`code-row lcm-${origin}`}>
            <span>{index}</span>
            <code>{lcmLine(instruction)}</code>
            {origin !== 'same' && <b>{originLabel(origin)}</b>}
            {live.length > 0 && <small className="lcm-live" title={T('这一行之后还活着的新变量')}>{T('活着：{#0}', live.join(', '))}</small>}
          </div>
        );
      })}
    </div>
  );
}

function HoistList({ hoists, speculative }: { hoists: LcmHoist[]; speculative: boolean }) {
  if (!hoists.length) return null;
  return (
    <ul className="lcm-hoists">
      {hoists.map((item, index) => (
        <li key={index} className={speculative && item.lacking > 0 ? 'lcm-lacking' : ''}>
          {sentences([
            T('{#0} 提到第 {#1} 行的分支之前，存进 {#2}；第 {#3} 行改成复制。', item.expression, item.branch, item.temp, item.copies.join(T('、'))),
            speculative && (item.lacking > 0 ? T('分支后有 {#0} 条路本来不算它。', item.lacking) : T('分支后每条路都要算它。')),
          ])}
        </li>
      ))}
    </ul>
  );
}

function behaviourOf(version: LcmVersion) {
  const execution = version.run.execution;
  return execution.error ? execution.error.message : execution.limited ? T('达到执行上限') : T('正常结束');
}

function outcomeText(version: LcmVersion) {
  if (version.id === 'original') return '—';
  return version.outcome === 'same' ? T('一致') : version.outcome === 'different' ? T('不一致') : T('不能判定');
}

function CompareTable({ analysis }: { analysis: LcmAnalysis }) {
  const rows: [string, (version: LcmVersion) => string | number][] = [
    [T('执行的运算'), (version) => version.run.operations],
    [T('代码里写着的运算'), (version) => version.written],
    [T('指令条数（不算标签）'), (version) => version.length],
    [T('新变量活的指令数'), (version) => version.lifetime],
    [T('同时活着最多'), (version) => version.pressure],
    [T('输出（最后 30 项）'), (version) => version.run.execution.output.slice(-30).join(', ') || T('无')],
    [T('停止状态'), behaviourOf],
    [T('与原始代码对照'), outcomeText],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('六个版本的执行对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead>
          <tr><th>{T('项目')}</th>{analysis.versions.map((version) => <th key={version.id}>{lcmVersionName(version.id)}</th>)}</tr>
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

export function LcmView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.lcm!;
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  // A new program starts on its own focus expression; the reader may pick another one.
  const [picked, setPicked] = useState<{ owner: LcmAnalysis; index: number }>();
  const [shown, setShown] = useState<{ owner: LcmAnalysis; id: LcmVersionId }>();
  const index = picked && picked.owner === analysis ? picked.index : analysis.focus;
  const expression = index >= 0 ? analysis.expressions[index] : undefined;
  const chosen = shown && shown.owner === analysis ? shown.id : 'lazy';
  const version = (id: LcmVersionId) => analysis.versions.find((item) => item.id === id)!;
  const original = version('original');
  const columns = COLUMNS[frame.kind];
  const different = analysis.versions.filter((item) => item.outcome === 'different');
  const unknown = analysis.versions.some((item) => item.outcome === 'unknown');
  return (
    <div className="loopopt-view lcm-view">
      <div className="loopopt-status lcm-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('{#0} 条指令 · {#1} 个表达式 · 原始代码执行 {#2} 次运算', analysis.code.length, analysis.expressions.length, original.run.operations)}</span>
      </div>
      {analysis.issues.length > 0 && <p className="diagnostic" role="alert">{analysis.issues.join(' ')}</p>}

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {columns && (
        <section className="loopopt-card" aria-label={T('逐条指令的事实')}>
          <h3>{T('逐条指令的事实')}</h3>
          {expression ? (
            <>
              <label className="lcm-pick">
                <span>{T('表达式')}</span>
                <select value={index} onChange={(event) => setPicked({ owner: analysis, index: Number(event.target.value) })}>
                  {analysis.expressions.map((item, at) => (
                    <option key={item.key} value={at}>{T('{#0}（{#1} 处{#2}）', item.text, item.instances.length, item.trap ? T('，可能报错') : '')}</option>
                  ))}
                </select>
              </label>
              <FactsTable analysis={analysis} expression={expression} columns={columns} />
              <p className="figure-caption">{T('“预期”“可用”“可推迟”都指这条指令执行之前。插入点在边上：“从第 n 行落下”是顺序执行进来的边，“跳来”是 goto 或 ifFalse 跳到这个标签的边。')}</p>
            </>
          ) : (
            <p>{T('这个程序里没有二元运算。')}</p>
          )}
        </section>
      )}

      {frame.kind === 'program' && (
        <section className="loopopt-card" aria-label={T('原始三地址代码')}>
          <h3>{T('原始三地址代码')}</h3>
          <VersionRows version={original} />
        </section>
      )}

      {frame.version && (
        <section className="loopopt-card" aria-label={T('这一版的代码')}>
          <h3>{T('“{#0}”这一版：执行 {#1} 次运算，代码里写着 {#2} 条运算', lcmVersionName(frame.version), version(frame.version).run.operations, version(frame.version).written)}</h3>
          {frame.kind === 'hoist' && <HoistList hoists={analysis.hoists} speculative={false} />}
          {frame.kind === 'speculate' && <HoistList hoists={analysis.speculations} speculative />}
          <VersionRows version={version(frame.version)} />
          <p className="figure-caption">{T('“活着”列出这一行之后还要用到的新变量。')}</p>
        </section>
      )}

      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('六个版本的对照')}>
            <h3>{different.length ? T('有版本与原始代码不一致') : unknown ? T('达到上限，暂不能判定行为一致') : T('各版本的输出与报错一致')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <section className="loopopt-card" aria-label={T('各版本的代码')}>
            <label className="lcm-pick">
              <span>{T('查看哪一版的代码')}</span>
              <select value={chosen} onChange={(event) => setShown({ owner: analysis, id: event.target.value as LcmVersionId })}>
                {LCM_VERSIONS.map((id) => <option key={id} value={id}>{lcmVersionName(id)}</option>)}
              </select>
            </label>
            <VersionRows version={version(chosen)} />
          </section>
        </>
      )}
    </div>
  );
}
