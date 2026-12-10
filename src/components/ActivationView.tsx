import { useState } from 'react';
import type { Value } from '../compiler';
import {
  RUN_BUDGET,
  STACK_FLOOR,
  STACK_TOP,
  STATIC_BASE,
  cellText,
  functionName,
  instrNote,
  instrText,
  stackRows,
  variableOf,
  type ActivationAnalysis,
  type ActivationFrame,
  type Cell,
  type Machine,
  type MachineEvent,
  type MachineRun,
  type NestedProgram,
  type Role,
  type StackRow,
  type Verdict,
} from '../compiler/activation';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-activation.css';

const machineName = (machine: Machine) => (machine === 'link' ? T('访问链接') : T('显示表'));
const verdictText = (verdict: Verdict) =>
  verdict === 'same' ? T('一致') : verdict === 'unknown' ? T('未判定') : T('不一致');
const outputText = (output: Value[]) => output.map(String).join(', ') || T('无');
const stopText = (run: MachineRun) =>
  run.error ?? (run.limited ? T('达到上限') : T('main 返回 {#0}', String(run.exit)));

function roleText(role: Role, program: NestedProgram): string {
  switch (role.kind) {
    case 'return':
      return T('返回值');
    case 'param':
      return T('参数 {#0}', variableOf(program, role.variable).name);
    case 'link':
      return T('访问链接');
    case 'saved':
      return T('d[{#0}] 的旧值', role.depth);
    case 'address':
      return T('返回地址');
    case 'control':
      return T('控制链接');
    case 'local':
      return T('局部变量 {#0}', variableOf(program, role.variable).name);
    case 'temp':
      return T('临时值');
  }
}

/** Where a stack-address cell points, named by the frame that starts there. */
function pointsTo(cell: Cell, frames: { fn: number; fp: number }[], program: NestedProgram) {
  if (cell.kind !== 'stack') return '';
  const target = frames.find((frame) => frame.fp === cell.address);
  return target ? T('{#0} 的栈帧', functionName(program, target.fn)) : '';
}

/** Addresses this event read or wrote, so the tables can mark them. */
function marked(event: MachineEvent, machine: Machine, analysis: ActivationAnalysis): Set<number> {
  const marks = new Set<number>();
  const { program } = analysis;
  const displayBase = analysis.images[machine].displayBase;
  if (event.kind === 'call') {
    marks.add(event.fp);
    marks.add(event.fp + 2);
    if (machine === 'display') marks.add(displayBase + program.functions[event.callee].depth - 1);
  } else if (event.kind === 'outer') {
    marks.add(event.address);
    if (machine === 'link') [event.snapshot.fp!, ...event.path.slice(0, -1)].forEach((frame) => marks.add(frame + 2));
    else marks.add(displayBase + program.functions[variableOf(program, event.variable).owner].depth - 1);
  } else if (event.kind === 'global') marks.add(event.address);
  return marks;
}

function StackTable({ rows, program, frames, marks, fp }: { rows: StackRow[]; program: NestedProgram; frames: { fn: number; fp: number }[]; marks: Set<number>; fp: number | null }) {
  return (
    <div className="table-scroll activation-stack" tabIndex={0} aria-label={T('栈上的每一格，可滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('地址')}</th><th>{T('内容')}</th><th>{T('含义')}</th></tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const frame = frames[row.frame];
            const owner = frame ? functionName(program, frame.fn) : T('启动代码');
            const head = row.frame >= 0 && (index === 0 || rows[index - 1].frame !== row.frame);
            const target = pointsTo(row.cell, frames, program);
            return [
              head && (
                <tr key={`head-${row.address}`} className="activation-frame-head">
                  <th colSpan={3}>{T('{#0} 的栈帧 · fp = {#1}', owner, frame.fp)}</th>
                </tr>
              ),
              <tr key={row.address} className={marks.has(row.address) ? 'current' : undefined}>
                <td>{row.address}{row.address === fp && <b className="activation-fp"> ← fp</b>}</td>
                <td><code>{cellText(row.cell)}</code></td>
                <td>{T('{#0} 的{#1}', owner, roleText(row.role, program))}{target && <small className="activation-target">{T('指向 {#0}', target)}</small>}</td>
              </tr>,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

function StaticTable({ analysis, machine, statics, frames, marks }: { analysis: ActivationAnalysis; machine: Machine; statics?: Cell[]; frames: { fn: number; fp: number }[]; marks: Set<number> }) {
  const { program } = analysis;
  const slots = analysis.images[machine].statics;
  if (!slots.length) return <p className="machines-meta">{T('静态数据区是空的：这段程序没有全局变量，也没有用到显示表。')}</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('静态数据区，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('地址')}</th><th>{T('内容')}</th><th>{T('含义')}</th></tr>
        </thead>
        <tbody>
          {slots.map((slot, index) => {
            const cell: Cell = statics?.[index] ?? (slot.kind === 'global' ? { kind: 'value', value: variableOf(program, slot.index).initial! } : { kind: 'none' });
            const target = pointsTo(cell, frames, program);
            return (
              <tr key={slot.address} className={marks.has(slot.address) ? 'current' : undefined}>
                <td>{slot.address}</td>
                <td><code>{cellText(cell)}</code></td>
                <td>
                  {slot.kind === 'global' ? T('全局变量 {#0}', variableOf(program, slot.index).name) : T('显示表 d[{#0}]', slot.index)}
                  {target && <small className="activation-target">{T('指向 {#0}', target)}</small>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CodeListing({ analysis, machine, pc, range }: { analysis: ActivationAnalysis; machine: Machine; pc?: number; range?: [number, number] }) {
  const { program } = analysis;
  const image = analysis.images[machine];
  const starts = new Map(image.entries.map((address, fn) => [address, fn]));
  return (
    <div className="code-rows loopopt-rows machines-rows activation-code" role="list" aria-label={T('{#0}的代码', machineName(machine))}>
      {image.code.map((instr, address) => {
        const inside = !range || (address >= range[0] && address < range[1]);
        const note = instrNote(instr, program, machine);
        return [
          (address === 0 || starts.has(address)) && (
            <div key={`label-${address}`} role="listitem" className="code-row activation-label">
              <span />
              <code>{address === 0 ? T('启动代码：') : `${program.functions[starts.get(address)!].name}:`}</code>
            </div>
          ),
          <div key={address} role="listitem" className={`code-row ${address === pc ? 'current' : ''} ${inside ? '' : 'outside'}`}>
            <span>{address}</span>
            <code>{instrText(instr, program)}</code>
            {address === pc && <b>{T('这一条')}</b>}
            {note && <small className="machines-note">{note}</small>}
          </div>,
        ];
      })}
    </div>
  );
}

function MemoryMap({ analysis, machine }: { analysis: ActivationAnalysis; machine: Machine }) {
  const { program } = analysis;
  const image = analysis.images[machine];
  const ranges = program.functions.map((fn) => {
    const start = image.entries[fn.id];
    const end = fn.id + 1 < program.functions.length ? image.entries[fn.id + 1] : image.code.length;
    return `${fn.name} ${start}–${end - 1}`;
  });
  const globals = program.globals.length;
  const levels = machine === 'display' ? image.levels : 0;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('内存布局，可横向滚动')}>
      <table className="loopopt-table activation-map">
        <thead>
          <tr><th>{T('区域')}</th><th>{T('地址')}</th><th>{T('放了什么')}</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>{T('代码区')}</td>
            <td>0–{image.code.length - 1}</td>
            <td>{T('启动代码 0–4；{#0}', ranges.join(T('、')))}</td>
          </tr>
          <tr>
            <td>{T('静态数据区')}</td>
            <td>{globals + levels ? `${STATIC_BASE}–${STATIC_BASE + globals + levels - 1}` : '—'}</td>
            <td>
              {T('全局变量 {#0} 个', globals)}
              {machine === 'display' && T('；显示表 d[1]–d[{#0}]', levels)}
            </td>
          </tr>
          <tr>
            <td>{T('堆')}</td>
            <td>—</td>
            <td>{T('本页的程序不用')}</td>
          </tr>
          <tr>
            <td>{T('栈')}</td>
            <td>{STACK_FLOOR}–{STACK_TOP - 1}</td>
            <td>{T('从 {#0} 往下长；这次运行最多用了 {#1} 格', STACK_TOP - 1, analysis.runs[machine].maxWords)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function FunctionTable({ analysis, selected }: { analysis: ActivationAnalysis; selected?: number }) {
  const { program, layouts, images } = analysis;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每个函数的栈帧，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr>
            <th>{T('函数')}</th><th>{T('深度')}</th><th>{T('写在哪里')}</th><th>{T('栈帧格数')}</th>
            <th>{T('入口（访问链接 / 显示表）')}</th><th>{T('用到的外层变量')}</th>
          </tr>
        </thead>
        <tbody>
          {layouts.map((layout) => {
            const fn = program.functions[layout.fn];
            return (
              <tr key={fn.id} className={fn.id === selected ? 'current' : undefined}>
                <td>{fn.name}</td>
                <td>{fn.depth}</td>
                <td>{fn.parent < 0 ? T('最外层') : T('{#0} 里面', program.functions[fn.parent].name)}</td>
                <td>{layout.size}</td>
                <td>{images.link.entries[fn.id]} / {images.display.entries[fn.id]}</td>
                <td>
                  {layout.reaches.length
                    ? layout.reaches.map(({ variable, hops }) => T('{#0}（走 {#1} 步）', variableOf(program, variable).name, hops)).join(T('、'))
                    : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FrameLayout({ analysis, fn: id, machine }: { analysis: ActivationAnalysis; fn: number; machine: Machine }) {
  const { program } = analysis;
  const fn = program.functions[id];
  const count = fn.params.length;
  const sign = (offset: number) => (offset === 0 ? 'fp' : offset > 0 ? `fp + ${offset}` : `fp − ${-offset}`);
  const rows: [number, string, string][] = [
    [3 + count, T('返回值'), T('调用者留出，RET 写入')],
    ...fn.params.map((param): [number, string, string] => [param.offset, T('参数 {#0}', param.name), T('调用者压入')]),
    [2, machine === 'link' ? T('访问链接') : T('d[{#0}] 的旧值', fn.depth), machine === 'link'
      ? fn.parent < 0 ? T('调用者压入空值：{#0} 写在最外层', fn.name) : T('调用者压入 {#0} 的栈帧', program.functions[fn.parent].name)
      : T('调用者压入，返回前用它恢复 d[{#0}]', fn.depth)],
    [1, T('返回地址'), T('CALL 压入')],
    [0, T('控制链接'), T('ENTER 压入调用者的 fp')],
    ...fn.locals.map((local): [number, string, string] => [local.offset, T('局部变量 {#0}', local.name), T('ENTER 留出')]),
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的栈帧格式，可横向滚动', fn.name)}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('位置')}</th><th>{T('放什么')}</th><th>{T('谁来写')}</th></tr>
        </thead>
        <tbody>
          {rows.map(([offset, what, who]) => (
            <tr key={offset}><td><code>{sign(offset)}</code></td><td>{what}</td><td>{who}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function eventDetail(event: MachineEvent, machine: Machine, analysis: ActivationAnalysis): string {
  const { program } = analysis;
  if (event.kind === 'outer') {
    const variable = variableOf(program, event.variable);
    const depth = program.functions[variable.owner].depth;
    return machine === 'link'
      ? T('访问链接：从 fp = {#0} 出发，依次到 {#1}，再读写地址 {#2}。', String(event.snapshot.fp), event.path.join(' → '), event.address)
      : T('显示表：读 d[{#0}] = {#1}，再读写地址 {#2}。', depth, event.path[0], event.address);
  }
  if (event.kind === 'call') {
    const callee = program.functions[event.callee];
    if (machine === 'link')
      return event.hops.length
        ? T('访问链接：调用者从自己的栈帧沿访问链接走 {#0} 步，经过 {#1}，压入它。', event.hops.length, event.hops.join(' → '))
        : callee.parent < 0
          ? T('访问链接：{#0} 写在最外层，压入空值。', callee.name)
          : T('访问链接：{#0} 就写在调用者里面，压入调用者自己的 fp。', callee.name);
    return T('显示表：d[{#0}] 的旧值 {#1} 存进新栈帧，d[{#0}] 改成 {#2}。', callee.depth, event.saved ? cellText(event.saved) : '—', event.fp);
  }
  return '';
}

function CompareTable({ analysis }: { analysis: ActivationAnalysis }) {
  const { runs, images, verdicts, reference } = analysis;
  const rows: [string, (machine: Machine) => string | number][] = [
    [T('代码条数'), (m) => images[m].code.length],
    [T('执行指令'), (m) => runs[m].executed],
    [T('调用次数'), (m) => runs[m].calls],
    [T('最多同时几个栈帧'), (m) => runs[m].maxFrames],
    [T('栈最多用了几格'), (m) => runs[m].maxWords],
    [T('读写外层变量'), (m) => runs[m].outer],
    [T('找外层栈帧时读内存'), (m) => runs[m].outerReads],
    [T('调用和返回时维护的读写'), (m) => T('{#0}（读 {#1}，写 {#2}）', runs[m].upkeepReads + runs[m].upkeepWrites, runs[m].upkeepReads, runs[m].upkeepWrites)],
    [T('读写全局变量'), (m) => runs[m].globals],
    [T('输出'), (m) => outputText(runs[m].output)],
    [T('停止状态'), (m) => stopText(runs[m])],
    [T('与直接解释语法树对照'), (m) => verdictText(verdicts[m])],
  ];
  return (
    <>
      <div className="table-scroll" tabIndex={0} aria-label={T('两种做法的执行对照，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>{T('项目')}</th><th>{T('访问链接')}</th><th>{T('显示表')}</th></tr>
          </thead>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}><td>{label}</td><td>{value('link')}</td><td>{value('display')}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">
        {T('直接解释语法树：输出 {#0}；{#1}。它不用栈帧和链接，每个花括号一个环境，函数记住定义它的环境，用来独立核对两种做法。', outputText(reference.output), reference.limited ? T('超出步数或调用深度，未判定') : reference.error ?? T('main 返回 {#0}', String(reference.exit)))}
      </p>
    </>
  );
}

function phaseOf(frame: ActivationFrame) {
  return frame.kind === 'memory' || frame.kind === 'layout' ? T('布局') : frame.kind === 'run' ? T('运行') : T('对照');
}

export function ActivationView({ analysis, step }: { analysis: ActivationAnalysis; step: number }) {
  const [machine, setMachine] = useState<Machine>('link');
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, images, runs } = analysis;
  const event = frame.kind === 'run' ? frame[machine] : undefined;
  const snapshot = event?.snapshot ?? (frame.kind === 'complete' ? runs[machine].final : undefined);
  const marks = event ? marked(event, machine, analysis) : new Set<number>();
  const detail = event ? eventDetail(event, machine, analysis) : '';
  const range: [number, number] | undefined =
    frame.kind === 'layout'
      ? [images[machine].entries[frame.fn], frame.fn + 1 < program.functions.length ? images[machine].entries[frame.fn + 1] : images[machine].code.length]
      : undefined;
  return (
    <div className="loopopt-view activation-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('代码 {#0} 条（显示表 {#1} 条） · {#2} 个函数 · {#3} 个全局变量', images.link.code.length, images.display.code.length, program.functions.length, program.globals.length)}</span>
      </div>

      <fieldset className="activation-switch">
        <legend>{T('看哪种做法的内存和代码')}</legend>
        {(['link', 'display'] as const).map((option) => (
          <label key={option}>
            <input type="radio" name="activation-machine" value={option} checked={machine === option} onChange={() => setMachine(option)} />
            {machineName(option)}
          </label>
        ))}
      </fieldset>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
        {detail && <p className="machines-meta">{detail}</p>}
        {snapshot && (
          <p className="machines-meta">
            {T('pc = {#0} · fp = {#1} · sp = {#2} · 到这里的输出：{#3}', snapshot.pc, snapshot.fp === null ? '—' : snapshot.fp, snapshot.sp, outputText(snapshot.output))}
          </p>
        )}
      </section>

      {frame.kind === 'memory' && (
        <section className="loopopt-card" aria-label={T('内存布局')}>
          <h3>{T('内存分成几块')}</h3>
          <MemoryMap analysis={analysis} machine={machine} />
          <StaticTable analysis={analysis} machine={machine} frames={[]} marks={marks} />
        </section>
      )}

      {frame.kind === 'layout' && (
        <section className="loopopt-card" aria-label={T('栈帧格式')}>
          <h3>{T('{#0} 的栈帧（从高地址往低地址）', program.functions[frame.fn].name)}</h3>
          <FrameLayout analysis={analysis} fn={frame.fn} machine={machine} />
          <h4>{T('全部函数')}</h4>
          <FunctionTable analysis={analysis} selected={frame.fn} />
        </section>
      )}

      {snapshot && (
        <div className="activation-columns">
          <section className="loopopt-card" aria-label={T('栈')}>
            <h3>{T('栈（{#0} 格，从 {#1} 往下）', snapshot.stack.length, STACK_TOP - 1)}</h3>
            <StackTable rows={stackRows(program, machine, snapshot)} program={program} frames={snapshot.frames} marks={marks} fp={snapshot.fp} />
          </section>
          <section className="loopopt-card" aria-label={T('静态数据区')}>
            <h3>{T('静态数据区（从 {#0} 开始）', STATIC_BASE)}</h3>
            <StaticTable analysis={analysis} machine={machine} statics={snapshot.statics} frames={snapshot.frames} marks={marks} />
          </section>
        </div>
      )}

      {frame.kind === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('两种做法的对照')}>
          <h3>
            {analysis.verdicts.link === 'different' || analysis.verdicts.display === 'different'
              ? T('发现行为差异')
              : analysis.verdicts.link === 'unknown' || analysis.verdicts.display === 'unknown'
                ? T('没有正常结束，暂不能判定行为一致')
                : T('两种做法的输出、报错和返回值都与直接解释语法树一致')}
          </h3>
          <CompareTable analysis={analysis} />
          <p className="figure-caption">
            {T('次数来自这一次真实执行，每种做法最多执行 {#0} 条指令。找外层栈帧时读内存：访问链接每走一步读一格，显示表每次读一格 d[i]。调用和返回时维护的读写：访问链接是压入链接那一格，以及算它时沿链接走的步数；显示表是存旧值、改 d[i]、返回前恢复。', RUN_BUDGET)}
          </p>
          <h4>{T('全部函数')}</h4>
          <FunctionTable analysis={analysis} />
        </section>
      )}

      {frame.kind !== 'memory' && (
        <section className="loopopt-card" aria-label={T('代码')}>
          <h3>{T('{#0}的代码（代码区）', machineName(machine))}</h3>
          <CodeListing analysis={analysis} machine={machine} pc={event?.pc} range={range} />
        </section>
      )}
      {analysis.framesTruncated && <p className="figure-caption">{T('回放记录前 80 个事件；对照页仍展示全部结果。')}</p>}
    </div>
  );
}
