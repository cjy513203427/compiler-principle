import type { Compilation, Value } from '../compiler';
import {
  MACHINE_BUDGET,
  REGISTER_BYTES,
  depthAfter,
  registerReading,
  registerText,
  stackBytes,
  stackReading,
  stackText,
  type MachineAnalysis,
  type MachineFrame,
  type MachineOutcome,
  type MachineRun,
  type RunStep,
} from '../compiler/machines';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';

const valueText = (value: Value | undefined) => (value === undefined ? '—' : String(value));
const bytesText = (bytes: number | undefined) => (bytes === undefined ? T('不计字节') : T('{#0} 字节', bytes));
const stopText = (run: { error?: { message: string }; limited: boolean }) =>
  run.error?.message || (run.limited ? T('达到上限') : T('正常结束'));
const outcomeText = (outcome: MachineOutcome) =>
  outcome === 'same' ? T('一致') : outcome === 'unknown' ? T('达到上限，未判定') : T('不一致');
const stackList = (values: Value[]) => (values.length ? values.map(String).join(' ') : T('空'));

function Listing({ rows, marks, label }: { rows: { text: string; note: string }[]; marks: number[]; label: string }) {
  const marked = new Set(marks);
  return (
    <div className="code-rows loopopt-rows machines-rows" role="list" aria-label={label}>
      {rows.map((row, index) => (
        <div key={index} role="listitem" className={`code-row ${marked.has(index) ? 'current' : ''}`}>
          <span>{index}</span>
          <code>{row.text}</code>
          {marked.has(index) && <b>{T('这一句')}</b>}
          {row.note && <small className="machines-note">{row.note}</small>}
        </div>
      ))}
    </div>
  );
}

function CodeColumns({ analysis, frame }: { analysis: MachineAnalysis; frame?: Extract<MachineFrame, { kind: 'compile' }> }) {
  const { code } = analysis;
  const stackRows = code.stack.map((instruction, pc) => {
    const reading = stackReading(instruction, code);
    const before = code.depths[pc];
    const after = depthAfter(instruction, before);
    const depth = after === before ? T('栈深 {#0}', before) : T('栈深 {#0} → {#1}', before, after);
    return { text: stackText(instruction, code), note: [reading, depth, T('{#0} 字节', stackBytes(instruction))].filter(Boolean).join(' · ') };
  });
  const registerRows = code.register.map((instruction) => ({
    text: registerText(instruction, code),
    note: [registerReading(instruction, code), T('{#0} 字节', REGISTER_BYTES)].filter(Boolean).join(' · '),
  }));
  const temps = code.registers - code.slots.length;
  return (
    <>
      <div className="machines-columns">
        <div>
          <h4>{T('栈机代码')}</h4>
          <p className="machines-meta">{T('{#0} 条 · {#1} · 操作数栈最深 {#2} 格', code.stack.length, bytesText(code.stackBytes), code.maxStack)}</p>
          <Listing rows={stackRows} marks={frame?.stack ?? []} label={T('栈机代码')} />
        </div>
        <div>
          <h4>{T('寄存器机代码')}</h4>
          <p className="machines-meta">{T('{#0} 条 · {#1} · {#2} 个寄存器（变量 {#3} 个，临时 {#4} 个）', code.register.length, bytesText(code.registerBytes), code.registers, code.slots.length, temps)}</p>
          <Listing rows={registerRows} marks={frame?.register ?? []} label={T('寄存器机代码')} />
        </div>
      </div>
      <p className="figure-caption">
        {code.constants.length
          ? T('常量表：{#0}。两种代码都从这张表里取数，代码里为了好读直接写出数值。', code.constants.map((value, index) => `K${index} = ${value}`).join(', '))
          : T('这段程序没有用到常量。')}
        {' '}
        {T('栈机代码里的 LOAD、STORE 后面是局部变量的编号，寄存器机代码里的 r 后面是寄存器的编号；变量 {#0}。', code.slots.map((slot, index) => `${index} = ${slot.name}`).join(', ') || T('无'))}
      </p>
    </>
  );
}

function StepTable({ steps, label, machine, analysis }: { steps: RunStep[]; label: string; machine: 'stack' | 'register'; analysis: MachineAnalysis }) {
  const { code } = analysis;
  const effect = (step: RunStep) => {
    const parts: string[] = [];
    if (machine === 'stack' && step.stack) parts.push(T('栈：{#0}', stackList(step.stack)));
    if (step.write) parts.push(machine === 'stack' ? T('局部变量 {#0}（{#1}）← {#2}', step.write.index, code.slots[step.write.index].name, String(step.write.value)) : T('r{#0}（{#1}）← {#2}', step.write.index, step.write.index < code.slots.length ? code.slots[step.write.index].name : T('临时'), String(step.write.value)));
    if (step.printed !== undefined) parts.push(T('打印 {#0}', String(step.printed)));
    return parts.join(T('；'));
  };
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('{#0}，可横向滚动', label)}>
      <table className="loopopt-table">
        <thead>
          <tr><th>PC</th><th>{T('指令')}</th><th>{T('执行以后')}</th></tr>
        </thead>
        <tbody>
          {steps.map((step, index) => (
            <tr key={index}>
              <td>{step.pc}</td>
              <td><code>{step.text}</code>{step.reading && <small className="machines-reading">{step.reading}</small>}</td>
              <td>{effect(step)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Frames({ frame, analysis }: { frame: Extract<MachineFrame, { kind: 'run' }>; analysis: MachineAnalysis }) {
  const { code } = analysis;
  return (
    <div className="machines-columns">
      <div>
        <h4>{T('栈机的栈帧')}</h4>
        <div className="table-scroll" tabIndex={0} aria-label={T('栈机的局部变量，可横向滚动')}>
          <table className="loopopt-table">
            <thead>
              <tr><th>{T('局部变量')}</th><th>{T('变量')}</th><th>{T('值')}</th></tr>
            </thead>
            <tbody>
              {code.slots.map((slot, index) => (
                <tr key={index}><td>{index}</td><td>{slot.name}</td><td>{valueText(frame.locals[index])}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="machines-meta">{T('操作数栈：{#0}（最多 {#1} 格）', stackList(frame.operands), code.maxStack)}</p>
      </div>
      <div>
        <h4>{T('寄存器机的栈帧')}</h4>
        <div className="table-scroll" tabIndex={0} aria-label={T('寄存器机的寄存器，可横向滚动')}>
          <table className="loopopt-table">
            <thead>
              <tr><th>{T('寄存器')}</th><th>{T('变量')}</th><th>{T('值')}</th></tr>
            </thead>
            <tbody>
              {frame.registers.map((value, index) => (
                <tr key={index}><td>r{index}</td><td>{index < code.slots.length ? code.slots[index].name : T('临时')}</td><td>{valueText(value)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function runRow(name: string, run: MachineRun, outcome: MachineOutcome) {
  return (
    <tr key={name}>
      <td>{name}</td>
      <td>{run.executed}</td>
      <td>{run.kinds.move}</td>
      <td>{run.kinds.compute}</td>
      <td>{run.kinds.jump}</td>
      <td>{run.reads + run.writes}</td>
      <td>{run.constants}</td>
      <td>{run.output.slice(-30).map(String).join(', ') || T('无')}</td>
      <td>{stopText(run)}</td>
      <td>{outcomeText(outcome)}</td>
    </tr>
  );
}

export function MachinesView({ result, step }: { result: Compilation; step: number }) {
  const analysis = result.machines!;
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { code, stackRun, registerRun, outcomes } = analysis;
  const baseline = result.baseline!;
  const stage = frame.kind === 'compile' ? T('编译') : frame.kind === 'run' ? T('运行') : T('对照');
  return (
    <div className="loopopt-view machines-view">
      <div className="loopopt-status" role="status">
        <strong>{stage}</strong>
        <span>{T('栈机 {#0} 条 · {#1} ｜ 寄存器机 {#2} 条 · {#3}', code.stack.length, bytesText(code.stackBytes), code.register.length, bytesText(code.registerBytes))}</span>
      </div>
      {code.encodingIssue && <p className="diagnostic" role="alert">{code.encodingIssue}</p>}

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
        {frame.kind === 'run' && (
          <p className="machines-meta">{T('到这里的输出：{#0}', frame.output.map(String).join(', ') || T('无'))}</p>
        )}
      </section>

      {frame.kind === 'compile' && (
        <section className="loopopt-card" aria-label={T('两种代码')}>
          <h3>{T('同一条语句，两种代码')}</h3>
          <CodeColumns analysis={analysis} frame={frame} />
        </section>
      )}

      {frame.kind === 'run' && (
        <>
          <section className="loopopt-card" aria-label={T('这一段的执行')}>
            <h3>{T('{#0}：两台机器各执行了什么', frame.text)}</h3>
            <div className="machines-columns">
              <div>
                <h4>{T('栈机执行 {#0} 条', frame.stack.length)}</h4>
                <StepTable steps={frame.stack} label={T('栈机这一段执行的指令')} machine="stack" analysis={analysis} />
              </div>
              <div>
                <h4>{T('寄存器机执行 {#0} 条', frame.register.length)}</h4>
                <StepTable steps={frame.register} label={T('寄存器机这一段执行的指令')} machine="register" analysis={analysis} />
              </div>
            </div>
          </section>
          <section className="loopopt-card" aria-label={T('两种栈帧')}>
            <h3>{T('执行完这一段，栈帧里的样子')}</h3>
            <Frames frame={frame} analysis={analysis} />
            <p className="figure-caption">{T('栈机的栈帧里有两样东西：按编号存放变量的局部变量和操作数栈；寄存器机只有一排寄存器，变量固定占前几个，临时值用后面的。')}</p>
          </section>
        </>
      )}

      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card" aria-label={T('两种代码')}>
            <h3>{T('两种代码')}</h3>
            <div className="table-scroll" tabIndex={0} aria-label={T('两种代码的大小，可横向滚动')}>
              <table className="loopopt-table">
                <thead>
                  <tr><th>{T('机器')}</th><th>{T('指令条数')}</th><th>{T('字节数')}</th><th>{T('栈帧里的格子')}</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{T('栈机')}</td>
                    <td>{code.stack.length}</td>
                    <td>{bytesText(code.stackBytes)}</td>
                    <td>{T('局部变量 {#0} 格 + 操作数栈 {#1} 格', code.slots.length, code.maxStack)}</td>
                  </tr>
                  <tr>
                    <td>{T('寄存器机')}</td>
                    <td>{code.register.length}</td>
                    <td>{bytesText(code.registerBytes)}</td>
                    <td>{T('寄存器 {#0} 个（临时 {#1} 个）', code.registers, code.registers - code.slots.length)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <details>
              <summary>{T('展开两种代码的完整清单')}</summary>
              <CodeColumns analysis={analysis} />
            </details>
          </section>

          <section className="loopopt-card loopopt-equivalence" aria-label={T('栈机与寄存器机行为核对')}>
            <h3>
              {outcomes.stack === 'different' || outcomes.register === 'different'
                ? T('发现行为差异')
                : outcomes.stack === 'unknown' || outcomes.register === 'unknown'
                  ? T('达到上限，暂不能判定行为一致')
                  : T('两台机器的输出与错误都和实验 06 的 VM 一致')}
            </h3>
            <div className="table-scroll" tabIndex={0} aria-label={T('两台机器的执行对照，可横向滚动')}>
              <table className="loopopt-table">
                <thead>
                  <tr>
                    <th>{T('机器')}</th><th>{T('执行条数')}</th><th>{T('其中搬运')}</th><th>{T('运算')}</th><th>{T('跳转')}</th>
                    <th>{T('帧里的读写')}</th><th>{T('常量读取')}</th><th>{T('输出（最后 30 项）')}</th><th>{T('停止状态')}</th><th>{T('与实验 06 核对')}</th>
                  </tr>
                </thead>
                <tbody>
                  {runRow(T('栈机'), stackRun, outcomes.stack)}
                  {runRow(T('寄存器机'), registerRun, outcomes.register)}
                  <tr>
                    <td>{T('实验 06 的 VM')}</td>
                    <td>{baseline.steps.length - 1}</td>
                    <td>—</td><td>—</td><td>—</td><td>—</td><td>—</td>
                    <td>{baseline.output.slice(-30).map(String).join(', ') || T('无')}</td>
                    <td>{stopText(baseline)}</td>
                    <td>{T('基准')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="figure-caption">
              {T('次数来自这一次真实执行，每台机器最多执行 {#0} 条。搬运指的是 PUSH、LOAD、STORE 和 LOADK、MOVE 这些只搬值的指令；帧里的读写数的是局部变量、操作数栈的格子或者寄存器被读写了几次，从常量表取数单独计。实验 06 的 VM 执行的是从三地址代码翻译来的字节码，标签也算一条。字节数按本页约定的编码：栈机指令 1–3 字节，寄存器机每条 4 字节，常量表两边相同，不计入。本次一致不等于一般性的语义等价证明。', MACHINE_BUDGET)}
            </p>
          </section>
        </>
      )}
      {analysis.framesTruncated && <p className="figure-caption">{T('回放前 30 条语句的编译和前 60 段执行；完成页仍展示全部结果。')}</p>}
    </div>
  );
}
