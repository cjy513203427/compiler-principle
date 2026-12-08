import type { Compilation, Instruction } from '../compiler';
import { instructionText } from '../compiler/ir';
import { compareVmExecutions } from '../compiler/outssa';
import type { PreAnalysis, PreEdge, PreRun } from '../compiler/pre';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-loopopt.css';
import '../styles-pre.css';

const runStatus = (run: PreRun) =>
  run.execution.error?.message || (run.execution.limited ? T('达到上限') : T('正常结束'));

function Rows({ code, marks, label, mark }: { code: Instruction[]; marks: Set<number>; label: string; mark: string }) {
  return (
    <div className="code-rows loopopt-rows" role="list" aria-label={label}>
      {code.map((instruction, index) => (
        <div key={index} role="listitem" className={`code-row ${marks.has(index) ? 'current' : ''}`}>
          <span>{index}</span>
          <code>{instructionText(instruction)}</code>
          {marks.has(index) && <b>{mark}</b>}
        </div>
      ))}
    </div>
  );
}

function stageTitle(analysis: PreAnalysis, kind: string) {
  if (kind === 'cse') return T('公共子表达式消除');
  if (kind === 'candidate' || kind === 'round') return T('部分冗余消除');
  if (kind === 'gvn') return T('全局值编号');
  if ((kind === 'execute' || kind === 'complete') && analysis.valid) return T('执行与核对');
  return T('准备');
}

const placement = (edge: PreEdge, inserted: boolean) =>
  edge.available ? '—'
    : !inserted ? T('不补')
    : edge.placement === 'split' ? T('关键边上的新块')
    : edge.placement === 'before-jump' ? T('前驱末尾，跳转之前')
    : T('紧挨合流块之前');

export function PreView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.pre!;
  const frame = analysis.frames[step];
  const ir = result.ir!;
  const candidate = frame.candidate !== undefined ? analysis.candidates[frame.candidate] : undefined;
  const round = frame.round !== undefined ? analysis.rounds[frame.round] : undefined;
  // The code a round of PRE started from: lab 19's result, or what the previous round left.
  const roundStart = (number: number) => analysis.rounds.find((item) => item.round === number - 1)?.code ?? analysis.afterCse;
  const gvn = analysis.gvn;
  const final = (frame.kind === 'execute' || frame.kind === 'complete') && analysis.valid;
  const inserted = analysis.rounds.reduce((sum, item) => sum + item.edges, 0);
  const preReplaced = analysis.rounds.reduce((sum, item) => sum + item.replaced, 0);
  const runs = analysis.runs;
  const versions = runs
    ? ([[T('原始'), runs.original], [T('公共子表达式消除'), runs.cse], [T('部分冗余消除'), runs.pre], ...(runs.gvn ? [[T('全局值编号'), runs.gvn]] : [])] as [string, PreRun][])
    : [];
  const comparisons = runs ? versions.slice(1).map(([, run]) => compareVmExecutions(runs.original.execution, run.execution)) : [];
  const current = frame.kind === 'gvn' && gvn && frame.record !== undefined ? gvn.records[frame.record] : undefined;
  const highlighted = (index: number) =>
    current && (current.reuse ? index === frame.record : gvn!.records[index].block === frame.block);
  return (
    <div className="loopopt-view pre-view">
      <div className="loopopt-status pre-status" role="status">
        <strong>{stageTitle(analysis, frame.kind)}</strong>
        <span>{T('公共子表达式 {#0} 处 · 补算 {#1} 次 · 部分冗余 {#2} 处 · 值编号 {#3} 处', analysis.cseReplaced, inserted, preReplaced, gvn?.replaced ?? 0)}</span>
      </div>
      {analysis.issues.length > 0 && <p className="diagnostic" role="alert">{analysis.issues.join(' ')}</p>}

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
        {candidate && (
          <div className="table-scroll" tabIndex={0} aria-label={T('合流块 {#0} 的前驱，可横向滚动', candidate.label)}>
            <table className="loopopt-table">
              <thead>
                <tr><th>{T('前驱')}</th><th>{T('出口处算过 {#0} 吗', candidate.expression)}</th><th>{T('补算位置')}</th></tr>
              </thead>
              <tbody>
                {candidate.edges.map((edge) => (
                  <tr key={edge.from}>
                    <td><code>{edge.from}</code> {T('第 {#0}–{#1} 条', edge.lines[0], edge.lines[1])}</td>
                    <td className={edge.available ? 'loopopt-yes' : 'loopopt-no'}>{edge.available ? T('算过') : T('没算过')}</td>
                    <td>{placement(edge, candidate.inserted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {frame.kind === 'gvn' && gvn && frame.record !== undefined && (
          <div className="table-scroll" tabIndex={0} aria-label={T('值编号表，可横向滚动')}>
            <table className="loopopt-table">
              <thead>
                <tr><th>{T('块')}</th><th>{T('SSA 指令')}</th><th>{T('查表用的键')}</th><th>{T('值编号')}</th></tr>
              </thead>
              <tbody>
                {gvn.records.slice(0, frame.record + 1).map((record, index) => (
                  <tr key={index} className={highlighted(index) ? 'current' : ''}>
                    <td><code>{record.block}</code></td>
                    <td><code>{record.text}</code></td>
                    <td>{record.key ? <code>{record.key}</code> : '—'}</td>
                    <td className={record.reuse ? 'loopopt-yes' : ''}><code>{record.number}</code>{record.reuse && !record.uniform && !record.phi ? ` · ${T('复用，改为复制')}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {frame.kind === 'gvn' && <p className="figure-caption">{T('#3 表示常量 3；其他编号是第一次算出这个值的 SSA 名字。复制不新建编号，沿用来源的编号。')}</p>}
      </section>

      {!final && frame.kind !== 'gvn' && (
        <section className="loopopt-card" aria-label={T('代码')}>
          {frame.kind === 'cse' ? (
            <>
              <h3>{T('公共子表达式消除以后')}</h3>
              <Rows code={analysis.afterCse} marks={new Set(analysis.cseMarks)} label={T('公共子表达式消除以后的代码')} mark={T('新加或改写')} />
            </>
          ) : round ? (
            <>
              <h3>{T('第 {#0} 轮补算以后', round.round)}</h3>
              <Rows code={round.code} marks={new Set(round.marks)} label={T('第 {#0} 轮补算以后的代码', round.round)} mark={T('新加或改写')} />
            </>
          ) : candidate ? (
            <>
              <h3>{T('第 {#0} 轮开始时的代码 · 合流块 {#1}', candidate.round, candidate.label)}</h3>
              <Rows code={roundStart(candidate.round)} marks={new Set([candidate.line])} label={T('第 {#0} 轮开始时的代码', candidate.round)} mark={T('合流处的计算')} />
            </>
          ) : frame.kind === 'candidate' ? (
            <>
              <h3>{T('公共子表达式消除以后')}</h3>
              <Rows code={analysis.afterCse} marks={new Set()} label={T('公共子表达式消除以后的代码')} mark="" />
            </>
          ) : (
            <>
              <h3>{T('原始三地址代码')}</h3>
              <Rows code={ir} marks={new Set()} label={T('原始三地址代码')} mark="" />
            </>
          )}
        </section>
      )}

      {final && runs && (
        <>
          <section className="loopopt-card" aria-label={T('各版本的代码')}>
            <h3>{T('四个版本')}</h3>
            <div className="pre-columns">
              <div>
                <h4>{T('原始')}</h4>
                <Rows code={ir} marks={new Set()} label={T('原始三地址代码')} mark="" />
              </div>
              <div>
                <h4>{T('公共子表达式消除')}</h4>
                <Rows code={analysis.afterCse} marks={new Set(analysis.cseMarks)} label={T('公共子表达式消除以后的代码')} mark={T('新')} />
              </div>
              <div>
                <h4>{T('再做部分冗余消除')}</h4>
                <Rows code={analysis.afterPre} marks={new Set(analysis.preMarks)} label={T('部分冗余消除以后的代码')} mark={T('新')} />
              </div>
              {gvn && (
                <div>
                  <h4>{T('全局值编号（消除 φ 以后）')}</h4>
                  <Rows code={gvn.lowered} marks={new Set(gvn.marks)} label={T('全局值编号以后的代码')} mark={T('新')} />
                </div>
              )}
            </div>
            {analysis.candidates.length > 0 && (
              <details>
                <summary>{T('部分冗余消除：{#0} 个合流处的计算', analysis.candidates.length)}</summary>
                <ul>
                  {analysis.candidates.map((item, index) => <li key={index}>{Tx('{#0}：{#1}', <code>{item.text}</code>, item.reason)}</li>)}
                </ul>
              </details>
            )}
            {gvn && (
              <details>
                <summary>{T('全局值编号：{#0} 处改为复制', gvn.replaced)}</summary>
                <ul>
                  {gvn.records.filter((item) => item.reuse && !item.phi).map((item, index) => (
                    <li key={index}>{Tx('{#0}：{#1} 的键是 {#2}，复用 {#3}', item.block, <code>{item.text}</code>, <code>{item.key}</code>, <code>{item.reuse}</code>)}</li>
                  ))}
                  {gvn.replaced === 0 && <li>{T('没有哪个计算的键在支配它的位置出现过。')}</li>}
                </ul>
              </details>
            )}
          </section>

          <section className="loopopt-card loopopt-equivalence" aria-label={T('冗余消除行为核对')}>
            <h3>{comparisons.includes('unknown') ? T('达到上限，暂不能判定行为一致')
              : comparisons.every((item) => item === 'same') ? T('各版本的输出与错误一致') : T('发现行为差异')}</h3>
            <div className="table-scroll" tabIndex={0} aria-label={T('各版本的执行对照，可横向滚动')}>
              <table className="loopopt-table">
                <thead>
                  <tr><th>{T('版本')}</th><th>{T('运算次数')}</th><th>{T('执行的字节码')}</th><th>{T('输出（最后 30 项）')}</th><th>{T('停止状态')}</th></tr>
                </thead>
                <tbody>
                  {versions.map(([name, run]) => (
                    <tr key={name}>
                      <td>{name}</td><td>{run.operations}</td><td>{run.execution.steps.length - 1}</td>
                      <td>{run.execution.output.slice(-30).map(String).join(', ') || T('无')}</td>
                      <td>{runStatus(run)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="figure-caption">{T('运算次数只数算术和比较指令，复制不算。全局值编号的版本先在 SSA 上改写，再按实验 15 消除 φ，所以多了一些复制和跳转。本次一致不等于一般性的语义等价证明。')}</p>
          </section>
        </>
      )}
      {analysis.traceTruncated && <p className="figure-caption">{T('回放记录前 240 步；完成页仍展示全部结果。')}</p>}
    </div>
  );
}
