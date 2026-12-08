import type { Compilation, Instruction } from '../compiler';
import { instructionText } from '../compiler/ir';
import type { LoopOptAnalysis, LoopRun } from '../compiler/loopopt';
import { compareVmExecutions } from '../compiler/outssa';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-loopopt.css';

const runStatus = (run: LoopRun) =>
  run.execution.error?.message || (run.execution.limited ? T('达到上限') : T('正常结束'));

function Rows({ code, marks, label, range, mark }: { code: Instruction[]; marks: Set<number>; label: string; range?: [number, number]; mark: string }) {
  return (
    <div className="code-rows loopopt-rows" role="list" aria-label={label}>
      {code.map((instruction, index) => (
        <div
          key={index}
          role="listitem"
          className={`code-row ${marks.has(index) ? 'current' : ''} ${range && (index < range[0] || index > range[1]) ? 'outside' : ''}`}
        >
          <span>{index}</span>
          <code>{instructionText(instruction)}</code>
          {marks.has(index) && <b>{mark}</b>}
        </div>
      ))}
    </div>
  );
}

function stageTitle(analysis: LoopOptAnalysis, kind: string) {
  if (kind === 'loop' || kind === 'variable') return T('找归纳变量');
  if (kind === 'candidate') return T('能不能削减');
  if (kind === 'reduced') return T('强度削减');
  if (kind === 'invert') return T('循环倒置');
  if ((kind === 'execute' || kind === 'complete') && analysis.valid) return T('执行与核对');
  return T('准备');
}

export function LoopOptView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.loopopt!;
  const frame = analysis.frames[step];
  const ir = result.ir!;
  const loop = frame.loop !== undefined ? analysis.loops[frame.loop] : undefined;
  const final = (frame.kind === 'execute' || frame.kind === 'complete') && analysis.valid;
  const reducedCount = analysis.loops.reduce((sum, item) => sum + item.candidates.filter((candidate) => candidate.reduced).length, 0);
  const invertedCount = analysis.loops.filter((item) => item.inversion?.inverted).length;
  const variable = loop && frame.variable !== undefined ? loop.variables[frame.variable] : undefined;
  const candidate = loop && frame.candidate !== undefined ? loop.candidates[frame.candidate] : undefined;
  const focus = candidate ? [candidate.index] : variable?.update !== undefined ? [variable.update - 1, variable.update] : [];
  const runs = analysis.runs;
  const comparisons = runs ? [runs.reduced, runs.inverted].map((run) => compareVmExecutions(runs.original.execution, run.execution)) : [];
  return (
    <div className="loopopt-view">
      <div className="loopopt-status" role="status">
        <strong>{stageTitle(analysis, frame.kind)}</strong>
        <span>{T('{#0} 处乘法削减 · {#1} 个循环倒置', reducedCount, invertedCount)}</span>
      </div>
      {analysis.issues.length > 0 && <p className="diagnostic" role="alert">{analysis.issues.join(' ')}</p>}

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
        {loop && frame.kind === 'variable' && frame.variable !== undefined && (
          <div className="table-scroll" tabIndex={0} aria-label={T('循环 {#0} 里被赋值的变量，可横向滚动', loop.label)}>
            <table className="loopopt-table">
              <thead>
                <tr><th>{T('变量')}</th><th>{T('结论')}</th><th>{T('每轮')}</th><th>{T('取值范围')}</th></tr>
              </thead>
              <tbody>
                {loop.variables.slice(0, frame.variable + 1).map((item, index) => (
                  <tr key={item.name} className={index === frame.variable ? 'current' : ''}>
                    <td><code>{item.name}</code></td>
                    <td className={item.basic ? 'loopopt-yes' : 'loopopt-no'}>{item.basic ? T('基本归纳变量') : T('不是归纳变量')}</td>
                    <td>{item.step === undefined ? '—' : item.step > 0 ? `+${item.step}` : String(item.step)}</td>
                    <td>{item.range ? `[${item.range.low}, ${item.range.high}]` : item.basic ? T('算不出') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {loop && frame.kind === 'candidate' && (
          <div className="table-scroll" tabIndex={0} aria-label={T('循环 {#0} 里的乘法，可横向滚动', loop.label)}>
            <table className="loopopt-table">
              <thead>
                <tr><th>{T('乘法')}</th><th>{T('结论')}</th><th>{T('改为读取')}</th></tr>
              </thead>
              <tbody>
                {loop.candidates.slice(0, (frame.candidate ?? -1) + 1).map((item, index) => (
                  <tr key={item.index} className={index === frame.candidate ? 'current' : ''}>
                    <td><code>#{item.index} {item.text}</code></td>
                    <td className={item.reduced ? 'loopopt-yes' : 'loopopt-no'}>{item.reduced ? T('削减') : T('保留乘法')}</td>
                    <td>{item.holder ? <code>{item.holder}</code> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!final && (
        <section className="loopopt-card" aria-label={T('代码')}>
          {frame.kind === 'reduced' ? (
            <>
              <h3>{T('强度削减以后')}</h3>
              <Rows code={analysis.reduced} marks={new Set(analysis.reducedMarks)} label={T('强度削减以后的代码')} mark={T('新加或改写')} />
            </>
          ) : frame.kind === 'invert' ? (
            <>
              <h3>{T('循环倒置以后')}</h3>
              <Rows code={analysis.inverted} marks={new Set(analysis.invertedMarks)} label={T('循环倒置以后的代码')} mark={T('新加或改写')} />
            </>
          ) : (
            <>
              <h3>{loop ? T('原始三地址代码 · 循环 {#0} 是第 {#1} 到 {#2} 条', loop.label, loop.first, loop.last) : T('原始三地址代码')}</h3>
              <Rows code={ir} marks={new Set(focus)} label={T('原始三地址代码')} range={loop ? [loop.first, loop.last] : undefined}
                mark={candidate ? T('这次判断的乘法') : T('这个变量的更新')} />
            </>
          )}
        </section>
      )}

      {final && runs && (
        <>
          <section className="loopopt-card" aria-label={T('三个版本的代码')}>
            <h3>{T('三个版本')}</h3>
            <div className="loopopt-columns">
              <div>
                <h4>{T('原始')}</h4>
                <Rows code={ir} marks={new Set()} label={T('原始三地址代码')} mark="" />
              </div>
              <div>
                <h4>{T('强度削减')}</h4>
                <Rows code={analysis.reduced} marks={new Set(analysis.reducedMarks)} label={T('强度削减以后的代码')} mark={T('新')} />
              </div>
              <div>
                <h4>{T('再倒置循环')}</h4>
                <Rows code={analysis.inverted} marks={new Set(analysis.invertedMarks)} label={T('循环倒置以后的代码')} mark={T('新')} />
              </div>
            </div>
            {analysis.loops.map((item) => (
              <details key={item.label}>
                <summary>{T('循环 {#0}：{#1} 处乘法削减，{#2}', item.label, item.candidates.filter((c) => c.reduced).length, item.inversion?.inverted ? T('已倒置') : T('未倒置'))}</summary>
                <ul>
                  {item.variables.map((entry) => <li key={entry.name}>{entry.reason}</li>)}
                  {item.candidates.map((entry) => <li key={entry.index}>{Tx('{#0}：{#1}', <code>{entry.text}</code>, entry.reason)}</li>)}
                  {item.inversion && <li>{item.inversion.reason}</li>}
                </ul>
              </details>
            ))}
          </section>

          <section className="loopopt-card loopopt-equivalence" aria-label={T('循环优化行为核对')}>
            <h3>{comparisons.includes('unknown') ? T('达到上限，暂不能判定行为一致')
              : comparisons.every((item) => item === 'same') ? T('三个版本的输出与错误一致') : T('发现行为差异')}</h3>
            <div className="table-scroll" tabIndex={0} aria-label={T('三个版本的执行对照，可横向滚动')}>
              <table className="loopopt-table">
                <thead>
                  <tr><th>{T('版本')}</th><th>{T('乘除次数')}</th><th>{T('加减次数')}</th><th>{T('无条件跳转次数')}</th><th>{T('条件跳转次数')}</th><th>{T('执行的字节码')}</th><th>{T('输出（最后 30 项）')}</th><th>{T('停止状态')}</th></tr>
                </thead>
                <tbody>
                  {([[T('原始'), runs.original], [T('强度削减'), runs.reduced], [T('再倒置循环'), runs.inverted]] as const).map(([name, run]) => (
                    <tr key={name}>
                      <td>{name}</td><td>{run.multiplications}</td><td>{run.additions}</td><td>{run.jumps}</td><td>{run.branches}</td>
                      <td>{run.execution.steps.length - 1}</td>
                      <td>{run.execution.output.slice(-30).map(String).join(', ') || T('无')}</td>
                      <td>{runStatus(run)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="figure-caption">{T('次数是 VM 这一次实际执行的统计。这台栈式 VM 上乘法和加法都只是一条指令，所以强度削减后字节码可能更多；它省下的乘法要在乘法更慢的 CPU 上才变成时间。本次一致不等于一般性的语义等价证明。')}</p>
          </section>
        </>
      )}
      {analysis.traceTruncated && <p className="figure-caption">{T('回放记录前 240 步；完成页仍展示全部结果。')}</p>}
    </div>
  );
}
