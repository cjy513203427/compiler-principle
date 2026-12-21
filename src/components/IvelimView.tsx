import { useState } from 'react';
import type { Compilation } from '../compiler';
import { IVELIM_VERSIONS, ivelimLine, ivelimVersionName, type IvelimAnalysis, type IvelimFrame, type IvelimLoop, type IvelimStatus, type IvelimVersion, type IvelimVersionId } from '../compiler/ivelim';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-ivelim.css';

function phaseOf(frame: IvelimFrame) {
  if (frame.kind === 'program') return T('强度削减以后');
  if (frame.kind === 'test') return T('线性函数测试替换');
  if (frame.kind === 'exit') return T('出口值替换');
  if (frame.kind === 'liveness') return T('只按活跃性删');
  if (frame.kind === 'mark') return T('积极的无用代码删除');
  if (frame.kind === 'adce') return T('归纳变量消除');
  if (frame.kind === 'unsigned') return T('不看乘数正负');
  return T('执行与核对');
}

function statusLabel(status: IvelimStatus) {
  if (status === 'root') return T('一定有用的起点');
  if (status === 'marked') return T('标记到');
  return T('没标记，删掉');
}

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

function LoopFacts({ loop }: { loop: IvelimLoop }) {
  return (
    <dl className="ivelim-facts">
      <dt>{T('循环')}</dt>
      <dd><code>{loop.label}</code></dd>
      <dt>{T('检查用的归纳变量')}</dt>
      <dd>{loop.variable ? <code>{T('{#0}，从 {#1} 开始，每次 {#2}', loop.variable, loop.range!.start, signed(loop.step!))}</code> : '—'}</dd>
      <dt>{T('保存变量')}</dt>
      <dd>{loop.holder ? <code>{`${loop.holder} = ${loop.variable} * ${loop.factor}`}</code> : '—'}</dd>
      <dt>{T('换掉前')}</dt>
      <dd>{loop.before ? <code>{loop.before}</code> : '—'}</dd>
      <dt>{T('换掉后')}</dt>
      <dd>{loop.after ? <code>{loop.after}</code> : '—'}</dd>
      {loop.replaced && (
        <>
          <dt>{T('出循环时的值')}</dt>
          <dd>{loop.usedAfter ? T('更新 {#0} 次后是 {#1}；循环之后还读，补上出口值', loop.trips, loop.final) : T('更新 {#0} 次后是 {#1}；循环之后不再读', loop.trips, loop.final)}</dd>
          <dt>{T('循环里别的用处')}</dt>
          <dd>{loop.otherUses.length ? <code>{loop.otherUses.join(T('；'))}</code> : T('没有')}</dd>
        </>
      )}
    </dl>
  );
}

function VersionRows({ version, live }: { version: IvelimVersion; live?: string[][] }) {
  return (
    <div className="code-rows loopopt-rows lcm-rows ivelim-rows" role="list" aria-label={T('“{#0}”这一版的代码', ivelimVersionName(version.id))}>
      {version.code.map((instruction, index) => {
        const fresh = version.origins[index] === 'new';
        const names = live?.[index] ?? [];
        return (
          <div key={index} role="listitem" className={`code-row${fresh ? ' ivelim-new' : ''}`}>
            <span>{index}</span>
            <code>{ivelimLine(instruction)}</code>
            {fresh && <b>{version.id === 'reduced' ? T('强度削减改写') : T('新')}</b>}
            {names.length > 0 && <small className="lcm-live" title={T('这一行之后还活着的归纳变量')}>{T('活着：{#0}', names.join(', '))}</small>}
          </div>
        );
      })}
    </div>
  );
}

function MarkRows({ analysis }: { analysis: IvelimAnalysis }) {
  return (
    <div className="code-rows loopopt-rows lcm-rows ivelim-rows" role="list" aria-label={T('从起点出发的标记')}>
      {analysis.prepared.map((instruction, index) => {
        const status = analysis.status[index];
        return (
          <div key={index} role="listitem" className={`code-row ivelim-${status}`}>
            <span>{index}</span>
            <code>{ivelimLine(instruction)}</code>
            <b>{statusLabel(status)}</b>
          </div>
        );
      })}
    </div>
  );
}

function Removed({ version }: { version: IvelimVersion }) {
  if (!version.removed.length) return null;
  return (
    <p className="figure-caption">
      {version.id === 'reduced'
        ? T('原始代码里被换掉的指令：{#0}', version.removed.join(T('；')))
        : T('强度削减那一版里、这一版没有的指令：{#0}', version.removed.join(T('；')))}
    </p>
  );
}

function behaviourOf(version: IvelimVersion) {
  const execution = version.run.execution;
  return execution.error ? execution.error.message : execution.limited ? T('达到执行上限') : T('正常结束');
}

function outcomeText(version: IvelimVersion) {
  if (version.id === 'original') return '—';
  return version.outcome === 'same' ? T('一致') : version.outcome === 'different' ? T('不一致') : T('不能判定');
}

function CompareTable({ analysis }: { analysis: IvelimAnalysis }) {
  const rows: [string, (version: IvelimVersion) => string | number][] = [
    [T('执行的字节码'), (version) => version.executed],
    [T('加减'), (version) => version.run.additions],
    [T('乘除'), (version) => version.run.multiplications],
    [T('无条件跳转（goto）'), (version) => version.run.jumps],
    [T('指令条数（不算标签）'), (version) => version.length],
    [T('循环里同时活着最多'), (version) => version.pressure],
    [T('输出（最后 30 项）'), (version) => version.run.execution.output.slice(-30).join(', ') || T('无')],
    [T('停止状态'), behaviourOf],
    [T('与原始代码对照'), outcomeText],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('六个版本的执行对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead>
          <tr><th>{T('项目')}</th>{analysis.versions.map((version) => <th key={version.id}>{ivelimVersionName(version.id)}</th>)}</tr>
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

export function IvelimView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.ivelim!;
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [shown, setShown] = useState<{ owner: IvelimAnalysis; id: IvelimVersionId }>();
  const version = (id: IvelimVersionId) => analysis.versions.find((item) => item.id === id);
  const original = version('original')!;
  const chosen = shown && shown.owner === analysis ? shown.id : 'adce';
  const picked = version(chosen) ?? original;
  const framed = frame.version ? version(frame.version) : undefined;
  const loop = frame.loop === undefined ? undefined : analysis.loops[frame.loop];
  const different = analysis.versions.filter((item) => item.outcome === 'different');
  const unknown = analysis.versions.some((item) => item.outcome === 'unknown');
  return (
    <div className="loopopt-view lcm-view ivelim-view">
      <div className="loopopt-status ivelim-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('{#0} 个循环 · {#1} 个换掉了检查 · 原始代码执行 {#2} 条字节码', analysis.loops.length, analysis.loops.filter((item) => item.replaced).length, original.executed)}</span>
      </div>
      {analysis.issues.length > 0 && <p className="diagnostic" role="alert">{analysis.issues.join(' ')}</p>}

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {loop && (
        <section className="loopopt-card" aria-label={T('循环 {#0} 的归纳变量', loop.label)}>
          <h3>{T('循环 {#0} 的归纳变量', loop.label)}</h3>
          <LoopFacts loop={loop} />
        </section>
      )}

      {frame.kind === 'mark' && (
        <section className="loopopt-card" aria-label={T('从起点出发的标记')}>
          <h3>{T('从起点出发的标记：{#0} 条起点，{#1} 条删掉', analysis.marking.roots, analysis.marking.removed.length)}</h3>
          <MarkRows analysis={analysis} />
          <p className="figure-caption">{T('代码是换掉检查、补上出口值以后的样子。“起点”是 print、跳转与标签和可能报错的运算；“标记到”是起点读到的值所来自的赋值，一层层往回找。')}</p>
        </section>
      )}

      {framed && frame.kind !== 'complete' && (
        <section className="loopopt-card" aria-label={T('这一版的代码')}>
          <h3>{T('“{#0}”这一版：执行 {#1} 条字节码，循环里同时活着最多 {#2} 个变量', ivelimVersionName(framed.id), framed.executed, framed.pressure)}</h3>
          <VersionRows version={framed} live={framed.id === 'liveness' ? analysis.ivLive : undefined} />
          <Removed version={framed} />
          {framed.id === 'liveness' && analysis.ivLive.some((names) => names.length) && <p className="figure-caption">{T('“活着”列出这一行之后还要用到的、换过检查的归纳变量。')}</p>}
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
              <select value={picked.id} onChange={(event) => setShown({ owner: analysis, id: event.target.value as IvelimVersionId })}>
                {IVELIM_VERSIONS.filter((id) => version(id)).map((id) => <option key={id} value={id}>{ivelimVersionName(id)}</option>)}
              </select>
            </label>
            <VersionRows version={picked} />
            <Removed version={picked} />
          </section>
        </>
      )}
    </div>
  );
}
