import { useEffect, useState } from 'react';
import { identityOf, type AccumulatorPlan } from '../compiler/accumulate';
import { MAIN_FUNCTION } from '../compiler/functions';
import type { PInstruction } from '../compiler/interproc';
import type { MInst } from '../compiler/codegen/x64';
import {
  countSites, displayName, irText, machineText, rangeText, type RunId, type SiteKind, type TailCallAnalysis, type TailFrame, type TailRun,
} from '../compiler/tailcall';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-tailcall.css';

const runName = (id: RunId) => ({
  vm: T('实验 16 的 VM'), ir: T('实验 23 的 IR'), tre: T('尾递归消除后的 IR'), x64: T('机器代码 · 每次建栈帧'), x64opt: T('机器代码 · 优化后'),
}[id]);
const kindName = (kind: SiteKind) => (kind === 'self' ? T('尾递归') : kind === 'sibling' ? T('尾调用') : kind === 'accumulate' ? T('只剩加或乘') : T('不是尾调用'));
const stageTitle = (frame: TailFrame) => ({
  initial: T('降成三地址 IR'), site: T('判断尾调用'), prove: T('能不能换次序'), rewrite: T('尾递归改成循环'), layout: T('栈帧布局'), execute: T('执行与核对'), complete: T('执行与核对'),
}[frame.kind]);
const runStatus = (run: TailRun) =>
  run.outcome === 'skipped' ? T('跳过') : run.fault || run.error?.message || (run.limited ? T('达到上限') : T('正常结束'));
const outcomeName = (run: TailRun) =>
  ({ base: T('基准'), same: T('一致'), different: T('不同'), unknown: T('超限'), skipped: T('跳过') }[run.outcome]);
const yes = (value: boolean) => (value ? T('是') : T('否'));

function IrRows({ code, marks, label, mark }: { code: PInstruction[]; marks: number[]; label: string; mark: string }) {
  const marked = new Set(marks);
  return (
    <div className="code-rows loopopt-rows" role="list" aria-label={label}>
      {code.map((instruction, index) => (
        <div key={index} role="listitem" className={`code-row ${marked.has(index) ? 'current' : ''}`}>
          <span>{index}</span>
          <code>{irText(instruction)}</code>
          {marked.has(index) && <b>{mark}</b>}
        </div>
      ))}
    </div>
  );
}

type Row = { kind: 'one'; index: number } | { kind: 'fold'; indices: number[] };
/** Fold the inline range checks; the trap stubs after a label stay visible, since they show how a leaf aligns rsp. */
function machineRows(code: MInst[], start: number, end: number, fold: boolean): Row[] {
  const rows: Row[] = [];
  for (let index = start; index < end; index++) {
    const instruction = code[index];
    const checks: number[] = [];
    if (fold && instruction.role === 'check' && instruction.op !== 'label' && code[index - 1]?.op !== 'label')
      for (let at = index; at < end && code[at].role === 'check' && code[at].op !== 'label'; at++) checks.push(at);
    if (checks.length >= 3) { rows.push({ kind: 'fold', indices: checks }); index = checks.at(-1)!; }
    else rows.push({ kind: 'one', index });
  }
  return rows;
}

function MachineRows({ code, range, fold, label }: { code: MInst[]; range: [number, number]; fold: boolean; label: string }) {
  return (
    <div className="code-rows loopopt-rows tailcall-machine" role="list" aria-label={label}>
      {machineRows(code, range[0], range[1], fold).map((row) => {
        if (row.kind === 'fold')
          return (
            <div key={`f${row.indices[0]}`} role="listitem" className="code-row fold">
              <span>{row.indices[0]}</span>
              <code>{T('⋯ {#0} 条安全检查', row.indices.length)}</code>
            </div>
          );
        const instruction = code[row.index];
        const tail = instruction.op === 'jmp' && !instruction.target.startsWith('.');
        const tag = instruction.role === 'frame' ? T('栈帧') : tail ? T('尾调用') : '';
        return (
          <div key={row.index} role="listitem" className={`code-row role-${instruction.role} ${tail ? 'current' : ''}`}>
            <span>{row.index}</span>
            <code>{instruction.op === 'label' ? `${instruction.name}:` : `  ${machineText(instruction)}`}</code>
            {tag && <b>{tag}</b>}
            {instruction.note && <small className="tailcall-note">{instruction.note}</small>}
          </div>
        );
      })}
    </div>
  );
}

function ProofTable({ analysis, plan }: { analysis: TailCallAnalysis; plan: AccumulatorPlan }) {
  const { code } = analysis.lowered.get(plan.fn)!;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('要证明的范围，可横向滚动')}>
      <table className="loopopt-table">
        <thead><tr><th>{T('要核对的值')}</th><th>{T('用在哪里')}</th><th>{T('算出的范围')}</th><th>{T('要求')}</th><th>{T('结论')}</th></tr></thead>
        <tbody>
          {plan.checks.map((check, index) => (
            <tr key={index}>
              <td><code>{check.operand.kind === 'ref' ? check.operand.name : String(check.operand.value)}</code></td>
              <td><code>{irText(code[check.index])}</code></td>
              <td>{rangeText(check.range)}</td>
              <td><code>{`≥ ${identityOf(plan.operator)}`}</code></td>
              <td className={check.ok ? 'loopopt-yes' : 'loopopt-no'}>{check.ok ? T('成立') : T('证明不了')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Pair = 'ir' | 'machine';

export function TailCallView({ analysis, step }: { analysis: TailCallAnalysis; step: number }) {
  const frame = analysis.frames[step];
  const site = frame.kind === 'site' ? analysis.sites[frame.site] : undefined;
  const focus = site?.fn ?? (frame.kind === 'prove' ? analysis.plans[frame.plan].fn : 'fn' in frame ? frame.fn : undefined);
  const late = frame.kind === 'layout' || frame.kind === 'execute' || frame.kind === 'complete';
  const [selected, setSelected] = useState(focus ?? MAIN_FUNCTION);
  const defaultPair: Pair = late && analysis.machine ? 'machine' : 'ir';
  const [pair, setPair] = useState<Pair>(defaultPair);
  const [fold, setFold] = useState(true);
  useEffect(() => { if (focus) setSelected(focus); }, [focus]);
  useEffect(() => { setPair(defaultPair); }, [defaultPair]);
  const functions = analysis.layouts.map((layout) => layout.fn);
  const fn = functions.includes(selected) ? selected : MAIN_FUNCTION;
  const shown = displayName(fn);
  const final = frame.kind === 'execute' || frame.kind === 'complete';
  const siteMarks = site && site.fn === fn ? Array.from({ length: (site.end ?? site.index) - site.index + 1 }, (_, offset) => site.index + offset) : [];
  const versions = [analysis.runs.find((run) => run.id === 'x64'), analysis.runs.find((run) => run.id === 'x64opt')];

  return (
    <div className="loopopt-view tailcall-view">
      <div className="loopopt-status" role="status">
        <strong>{stageTitle(frame)}</strong>
        <span>
          {T('尾递归 {#0} 处改成循环 · 加累积参数的函数 {#1} 个 · 尾调用 {#2} 处直接跳转 · 叶子函数 {#3} 个不建栈帧',
            countSites(analysis, 'self'), analysis.plans.filter((plan) => plan.accepted).length, countSites(analysis, 'sibling'), analysis.layouts.filter((layout) => layout.redZone).length)}
        </span>
      </div>
      {analysis.machineIssue && <p className="diagnostic" role="alert">{analysis.machineIssue}</p>}

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
        {(frame.kind === 'initial' || frame.kind === 'site') && analysis.sites.length > 0 && (
          <div className="table-scroll" tabIndex={0} aria-label={T('每一处调用的判断，可横向滚动')}>
            <table className="loopopt-table">
              <thead><tr><th>{T('所在函数')}</th><th>{T('IR 行号')}</th><th>{T('调用')}</th><th>{T('结论')}</th></tr></thead>
              <tbody>
                {analysis.sites.map((item, index) => (
                  <tr key={index} className={site === item ? 'current' : ''}>
                    <td><code>{displayName(item.fn)}</code></td>
                    <td>{item.index}</td>
                    <td><code>{displayName(item.callee)}</code></td>
                    <td className={item.kind === 'none' ? 'loopopt-no' : 'loopopt-yes'}>
                      {frame.kind === 'site' && index > frame.site ? '—' : kindName(item.kind)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {frame.kind === 'prove' && <ProofTable analysis={analysis} plan={analysis.plans[frame.plan]} />}
        {(frame.kind === 'layout' || final) && (
          <div className="table-scroll" tabIndex={0} aria-label={T('每个函数的栈帧布局，可横向滚动')}>
            <table className="loopopt-table">
              <thead>
                <tr><th>{T('函数')}</th><th>{T('叶子函数')}</th><th>{T('变量')}</th><th>{T('栈帧大小')}</th><th>{T('优化后')}</th><th>{T('尾调用跳转')}</th><th>{T('每次调用的栈帧指令')}</th></tr>
              </thead>
              <tbody>
                {analysis.layouts.map((layout) => (
                  <tr key={layout.fn} className={frame.kind === 'layout' && frame.fn === layout.fn ? 'current' : ''}>
                    <td><code>{displayName(layout.fn)}</code></td>
                    <td>{layout.becameLeaf ? T('改写后是') : yes(layout.leaf)}</td>
                    <td>{layout.slots}</td>
                    <td>{T('{#0} 字节', layout.frameSize)}</td>
                    <td className={layout.redZone ? 'loopopt-yes' : 'loopopt-no'}>{layout.redZone ? T('不建栈帧，用 red zone') : T('建栈帧')}</td>
                    <td>{layout.tailJumps}</td>
                    <td>{`${layout.frameOps[0]} → ${layout.frameOps[1]}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="loopopt-card" aria-label={T('函数代码')}>
        <h3>{T('函数代码')}</h3>
        <div className="tailcall-pickers">
          <label>
            {T('函数')}
            <select aria-label={T('查看的函数')} value={fn} onChange={(change) => setSelected(change.target.value)}>
              {functions.map((name) => <option key={name} value={name}>{displayName(name)}</option>)}
            </select>
          </label>
          <div role="radiogroup" aria-label={T('对照的代码')} className="tailcall-pair">
            <label><input type="radio" name="tailcall-pair" checked={pair === 'ir'} onChange={() => setPair('ir')} />{T('三地址 IR')}</label>
            <label><input type="radio" name="tailcall-pair" checked={pair === 'machine'} disabled={!analysis.machine} onChange={() => setPair('machine')} />{T('x86-64 机器代码')}</label>
          </div>
          {pair === 'machine' && (
            <label className="tailcall-fold"><input type="checkbox" checked={fold} onChange={(change) => setFold(change.target.checked)} />{T('折叠安全检查')}</label>
          )}
        </div>
        {pair === 'ir' || !analysis.machine ? (
          <div className="tailcall-columns">
            <div>
              <h4>{T('{#0} · 实验 23 降成的 IR', shown)}</h4>
              <IrRows code={analysis.lowered.get(fn)!.code} marks={siteMarks} label={T('{#0} 改写前的三地址 IR', shown)} mark={T('本步的调用')} />
            </div>
            <div>
              <h4>{T('{#0} · 尾递归消除以后', shown)}</h4>
              {analysis.marks[fn]
                ? <IrRows code={analysis.rewritten.get(fn)!.code} marks={analysis.marks[fn]} label={T('{#0} 改写后的三地址 IR', shown)} mark={T('新加或改写')} />
                : <p className="figure-caption">{T('{#0} 里没有能改成循环的调用，IR 不变。', shown)}</p>}
            </div>
          </div>
        ) : (
          <div className="tailcall-columns">
            {(['baseline', 'optimized'] as const).map((which, index) => {
              const version = analysis.machine![which];
              const range = version.ranges[fn];
              const frameCount = version.code.slice(range[0], range[1]).filter((instruction) => instruction.role === 'frame').length;
              return (
                <div key={which}>
                  <h4>{runName(index ? 'x64opt' : 'x64')}</h4>
                  <p className="tailcall-meta">{T('{#0} 条指令 · 其中栈帧指令 {#1} 条', range[1] - range[0], frameCount)}</p>
                  <MachineRows code={version.code} range={range} fold={fold} label={T('{#0} 的 x86-64 机器代码：{#1}', shown, runName(index ? 'x64opt' : 'x64'))} />
                </div>
              );
            })}
          </div>
        )}
        <p className="figure-caption">
          {pair === 'ir' || !analysis.machine
            ? T('第一段代码标出本步判断的调用和它交回结果的那几行；第二段标出改成循环时新加或改写的行。')
            : T('蓝色是建栈帧和拆栈帧的指令，标“尾调用”的是拆掉栈帧以后直接跳到被调函数的 jmp。灰色小字是这条指令的说明。每个变量占一个 8 字节栈槽，指令按固定模板逐条翻译，所以代码很长。')}
        </p>
      </section>

      {final && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('尾调用优化行为核对')}>
          <h3>
            {analysis.runs.some((run) => run.outcome === 'different') ? T('发现行为差异')
              : analysis.runs.some((run) => run.outcome === 'unknown') ? T('有版本达到上限，暂不能判定一致')
                : analysis.runs.some((run) => run.outcome === 'skipped') ? T('执行过的版本，输出与错误都和实验 16 的 VM 一致')
                  : T('五个版本的输出与错误都和实验 16 的 VM 一致')}
          </h3>
          <div className="table-scroll" tabIndex={0} aria-label={T('五个版本的执行对照，可横向滚动')}>
            <table className="loopopt-table">
              <thead>
                <tr>
                  <th>{T('版本')}</th><th>{T('输出（最后 30 项）')}</th><th>{T('停止状态')}</th><th>{T('调用次数')}</th><th>{T('最深层数')}</th>
                  <th>{T('栈用量')}</th><th>{T('栈帧指令')}</th><th>{T('执行步数')}</th><th>{T('核对')}</th>
                </tr>
              </thead>
              <tbody>
                {analysis.runs.map((run) => (
                  <tr key={run.id}>
                    <td>{runName(run.id)}</td>
                    <td>{run.outcome === 'skipped' ? '—' : run.output.slice(-30).map(String).join(', ') || T('无')}</td>
                    <td>{runStatus(run)}</td>
                    <td>{run.outcome === 'skipped' ? '—' : run.calls}</td>
                    <td>{run.outcome === 'skipped' ? '—' : run.maxDepth}</td>
                    <td>{run.stackBytes === undefined ? '—' : T('{#0} 字节', run.stackBytes)}</td>
                    <td>{run.frameOps ?? '—'}</td>
                    <td>{run.outcome === 'skipped' ? '—' : run.executed}</td>
                    <td>{outcomeName(run)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {versions[0] && versions[1] && versions[0].outcome !== 'skipped' && (
            <p>{T('机器代码的栈帧指令 {#0} → {#1} 条，栈用量 {#2} → {#3} 字节。', versions[0].frameOps ?? 0, versions[1].frameOps ?? 0, versions[0].stackBytes ?? 0, versions[1].stackBytes ?? 0)}</p>
          )}
          {analysis.forced.map((run) => (
            <p key={run.fn}>
              {T('{#0} 没有证明就不改。如果硬给它加上累积参数，IR 的输出是：{#1}（{#2}）。', displayName(run.fn), run.output.slice(-30).map(String).join(', ') || T('无'), run.error ? T('出错停下') : run.limited ? T('达到上限') : T('正常结束'))}
              {run.error && T('报的错误：{#0}', run.error)}
              {run.same ? T('这个程序碰巧没有差别，换一组数就不一定了。') : T('和原来的程序不一样。')}
            </p>
          ))}
          <p className="figure-caption">{T('调用次数只算程序自己的函数，不算打印；最深层数含顶层程序，上限 32 层。栈用量是机器代码运行时栈顶往下用到的字节数，含 red zone 里的变量。VM、IR 和机器代码的计步单位不同，执行步数只能在同一类里比较；本次一致不等于一般性的等价证明。')}</p>
        </section>
      )}
      {analysis.traceTruncated && <p className="figure-caption">{T('回放记录前 240 步；完成页仍展示全部结果。')}</p>}
    </div>
  );
}
