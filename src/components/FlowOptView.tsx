import type { Compilation, Instruction } from '../compiler';
import type { FlowFrame, FlowPass, FlowRun, FlowVersion } from '../compiler/flowopt';
import { instructionText } from '../compiler/ir';
import { compareVmExecutions } from '../compiler/outssa';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-flowopt.css';

const runStatus = (run: FlowRun) =>
  run.execution.error?.message || (run.execution.limited ? T('达到上限') : T('正常结束'));
const passName = (pass: FlowVersion['pass']) =>
  pass === 'original' ? T('原始') : pass === 'unswitch' ? T('反分支') : pass === 'simplify' ? T('循环简化') : pass === 'unroll' ? T('循环展开') : T('拉直');
const codeLabel = (pass: FlowVersion['pass']) => (pass === 'original' ? T('原始三地址代码') : T('{#0}以后的代码', passName(pass)));
const PASSES: FlowPass[] = ['unswitch', 'simplify', 'unroll', 'straighten'];

function Rows({ code, marks, label, focus, mark }: { code: Instruction[]; marks: number[]; label: string; focus?: [number, number]; mark: string }) {
  const marked = new Set(marks);
  return (
    <div className="code-rows loopopt-rows" role="list" aria-label={label}>
      {code.map((instruction, index) => (
        <div
          key={index}
          role="listitem"
          className={`code-row ${marked.has(index) ? 'current' : ''} ${focus && (index < focus[0] || index > focus[1]) ? 'outside' : ''}`}
        >
          <span>{index}</span>
          <code>{instructionText(instruction)}</code>
          {marked.has(index) && <b>{mark}</b>}
        </div>
      ))}
    </div>
  );
}

function stageTitle(frame: FlowFrame, valid: boolean) {
  if (frame.kind === 'initial') return T('准备');
  if (frame.kind === 'execute' || frame.kind === 'complete') return valid ? T('执行与核对') : T('准备');
  return passName(frame.kind);
}

export function FlowOptView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.flowopt!;
  const frame = analysis.frames[step];
  const final = (frame.kind === 'execute' || frame.kind === 'complete') && analysis.valid;
  const count = (pass: FlowPass) => analysis.decisions.filter((item) => item.pass === pass && item.applied).length;
  const decision = frame.decision !== undefined ? analysis.decisions[frame.decision] : undefined;
  const earlier = decision ? analysis.decisions.slice(0, frame.decision! + 1).filter((item) => item.pass === decision.pass) : [];
  const versions = analysis.versions;
  const original = versions[0];
  const comparisons = versions.slice(1).map((version) => (original.run && version.run ? compareVmExecutions(original.run.execution, version.run.execution) : 'unknown'));
  return (
    <div className="loopopt-view flowopt-view">
      <div className="loopopt-status" role="status">
        <strong>{stageTitle(frame, analysis.valid)}</strong>
        <span>
          {T('反分支 {#0} 处 · 简化 {#1} 个循环 · 展开 {#2} 个循环 · 拉直删去 {#3} 个标签', count('unswitch'), count('simplify'), count('unroll'), analysis.straightened.labels.length)}
        </span>
      </div>
      {analysis.issues.length > 0 && <p className="diagnostic" role="alert">{analysis.issues.join(' ')}</p>}

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
        {decision && (
          <div className="table-scroll" tabIndex={0} aria-label={T('这一步已经判断过的循环，可横向滚动')}>
            <table className="loopopt-table">
              <thead>
                <tr><th>{T('循环')}</th><th>{T('结论')}</th></tr>
              </thead>
              <tbody>
                {earlier.map((item, index) => (
                  <tr key={index} className={index === earlier.length - 1 ? 'current' : ''}>
                    <td><code>{item.loop}</code></td>
                    <td className={item.applied ? 'loopopt-yes' : 'loopopt-no'}>{item.applied ? T('改写') : T('保留原样')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!final && (
        <section className="loopopt-card" aria-label={T('代码')}>
          <h3>
            {frame.kind === 'initial' || frame.kind === 'execute' || frame.kind === 'complete'
              ? T('原始三地址代码')
              : decision
                ? decision.applied
                  ? T('{#0}：改写以后', passName(frame.kind))
                  : T('{#0}：这一处保留原样', passName(frame.kind))
                : T('{#0}以后的代码', passName(frame.kind))}
          </h3>
          <p className="flowopt-meta">{T('{#0} 条指令 · {#1} 个基本块', frame.code.length, frame.blocks)}</p>
          <Rows
            code={frame.code}
            marks={frame.marks}
            focus={frame.focus}
            label={frame.kind === 'initial' || frame.kind === 'execute' || frame.kind === 'complete' ? T('原始三地址代码') : T('{#0}以后的代码', passName(frame.kind))}
            mark={frame.kind === 'straighten' ? T('并入上一块') : T('新加或改写')}
          />
        </section>
      )}

      {final && (
        <>
          <section className="loopopt-card" aria-label={T('五个版本的代码')}>
            <h3>{T('五个版本')}</h3>
            <div className="flowopt-columns">
              {[original, versions[4]].map((version) => (
                <div key={version.pass}>
                  <h4>{passName(version.pass)}</h4>
                  <p className="flowopt-meta">{T('{#0} 条指令 · {#1} 个基本块', version.code.length, version.blocks)}</p>
                  <Rows code={version.code} marks={version.marks} label={codeLabel(version.pass)} mark={version.pass === 'straighten' ? T('并入上一块') : T('新')} />
                </div>
              ))}
            </div>
            {versions.slice(1, 4).map((version) => (
              <details key={version.pass}>
                <summary>{T('{#0}以后：{#1} 条指令 · {#2} 个基本块', passName(version.pass), version.code.length, version.blocks)}</summary>
                <Rows code={version.code} marks={version.marks} label={codeLabel(version.pass)} mark={T('新')} />
              </details>
            ))}
            {PASSES.slice(0, 3).map((pass) => {
              const items = analysis.decisions.filter((item) => item.pass === pass);
              if (!items.length) return null;
              return (
                <details key={pass}>
                  <summary>{T('{#0}：改写 {#1} 处，保留 {#2} 处', passName(pass), items.filter((item) => item.applied).length, items.filter((item) => !item.applied).length)}</summary>
                  <ul>
                    {items.map((item, index) => <li key={index}>{item.reason}</li>)}
                  </ul>
                </details>
              );
            })}
          </section>

          <section className="loopopt-card loopopt-equivalence" aria-label={T('控制流优化行为核对')}>
            <h3>{comparisons.includes('unknown') ? T('达到上限，暂不能判定行为一致')
              : comparisons.every((item) => item === 'same') ? T('五个版本的输出与错误一致') : T('发现行为差异')}</h3>
            <div className="table-scroll" tabIndex={0} aria-label={T('五个版本的执行对照，可横向滚动')}>
              <table className="loopopt-table">
                <thead>
                  <tr><th>{T('版本')}</th><th>{T('指令条数')}</th><th>{T('基本块')}</th><th>{T('条件跳转次数')}</th><th>{T('无条件跳转次数')}</th><th>{T('执行的字节码')}</th><th>{T('输出（最后 30 项）')}</th><th>{T('停止状态')}</th></tr>
                </thead>
                <tbody>
                  {versions.map((version) => (
                    <tr key={version.pass}>
                      <td>{passName(version.pass)}</td>
                      <td>{version.code.length}</td>
                      <td>{version.blocks}</td>
                      <td>{version.run!.branches}</td>
                      <td>{version.run!.jumps}</td>
                      <td>{version.run!.execution.steps.length - 1}</td>
                      <td>{version.run!.execution.output.slice(-30).map(String).join(', ') || T('无')}</td>
                      <td>{runStatus(version.run!)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="figure-caption">{T('次数是 VM 这一次实际执行的统计，标签在这台 VM 上也算一条字节码。反分支和展开会让代码变长；循环一轮都不转时，挪出去的判断和展开后新循环的检查反而让条件跳转多一两次。本次一致不等于一般性的语义等价证明。')}</p>
          </section>
        </>
      )}
      {analysis.traceTruncated && <p className="figure-caption">{T('回放记录前 240 步；完成页仍展示全部结果。')}</p>}
    </div>
  );
}
