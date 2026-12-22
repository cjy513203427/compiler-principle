import { useEffect, useRef, useState } from 'react';
import { coText } from '../compiler/colang';
import {
  CO_VERSIONS, coVersionName, machineText,
  type CoAnalysis, type CoEvent, type CoFrame, type CoFunctionAnalysis, type CoRun, type CoVersionId, type KeptReason, type StateMachine,
} from '../compiler/coroutine';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-coroutine.css';

function phaseOf(frame: CoFrame) {
  switch (frame.kind) {
    case 'code': return T('中间代码');
    case 'stack': return coVersionName('stack');
    case 'machine': return T('改写成状态机');
    case 'live': return frame.point ? T('挂起点 {#0} 要存什么', frame.point) : T('刚创建时要存什么');
    case 'share': return coVersionName('share');
    case 'once': return coVersionName('once');
    case 'event': return T('真实执行');
    case 'careless': return coVersionName('careless');
    case 'complete': return T('六种做法的对照');
  }
}

/** The three-address code of a gen function; one suspension point can be marked. */
function CodeCard({ item, point }: { item: CoFunctionAnalysis; point?: number }) {
  const { fn } = item;
  const title = T('{#0} 的中间代码', `${fn.name}(${fn.params.join(', ')})`);
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows co-code" role="list" aria-label={title}>
        {fn.code.map((inst, index) => (
          <div role="listitem" key={index} className={`code-row${inst.op === 'label' ? ' co-label' : ''}${inst.op === 'yield' ? ' co-yield' : ''}${inst.op === 'yield' && inst.id === point ? ' current' : ''}`}>
            <span>{index + 1}</span><code>{coText(inst)}</code>
            {inst.op === 'yield' && <b>{T('挂起点 {#0}', inst.id)}</b>}
          </div>
        ))}
      </div>
    </section>
  );
}

function reasonText(item: CoFunctionAnalysis, reason: KeptReason) {
  if (reason.use !== undefined) {
    const code = coText(item.fn.code[reason.use]);
    return reason.loops ? T('绕回循环开头以后，第 {#0} 条要读它：{#1}', reason.use + 1, code) : T('第 {#0} 条要读它：{#1}', reason.use + 1, code);
  }
  return reason.dropped === 'rewritten' ? T('读之前会重新赋值，旧的值用不上') : T('后面不再读它');
}
function LiveCard({ item, point }: { item: CoFunctionAnalysis; point: number }) {
  const { hasty } = item.points[point];
  return (
    <section className="loopopt-card" aria-label={T('每个变量要不要存')}>
      <h3>{T('每个变量要不要存')}</h3>
      {item.reasons[point].length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('变量与理由，可横向滚动')}>
          <table className="loopopt-table co-live">
            <thead><tr><th>{T('变量')}</th><th>{T('存不存')}</th><th>{T('理由')}</th></tr></thead>
            <tbody>
              {item.reasons[point].map((reason) => (
                <tr key={reason.name} className={reason.use === undefined ? 'dropped' : undefined}>
                  <td><code>{reason.name}</code></td>
                  <td>{reason.use === undefined ? T('不存') : T('存')}</td>
                  <td>{reasonText(item, reason)}{reason.use !== undefined && !hasty.includes(reason.name) && <em>{T('只扫一遍的那一版会漏掉它')}</em>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>{T('没有形参，什么都不用存。')}</p>}
    </section>
  );
}

function MachineCard({ item, version, open = true }: { item: CoFunctionAnalysis; version: Exclude<CoVersionId, 'stack'>; open?: boolean }) {
  const { code } = item.machines[version];
  const title = T('{#0} 的状态机 · {#1}', item.fn.name, coVersionName(version));
  const listing = (
    <div className="code-rows loopopt-rows co-code" role="list" aria-label={title}>
      {code.map((inst, index) => (
        <div role="listitem" key={index} className={`code-row co-${inst.op}`}>
          <span>{index + 1}</span><code>{machineText(inst, item.fn.points)}</code>
        </div>
      ))}
    </div>
  );
  return (
    <section className="loopopt-card" aria-label={title}>
      {open ? <><h3>{title}</h3>{listing}</> : <details><summary>{title}</summary>{listing}</details>}
    </section>
  );
}

/** One row per slot, one column per state: who uses the slot while the coroutine is suspended there. */
function SlotCard({ item, version }: { item: CoFunctionAnalysis; version: 'live' | 'share' }) {
  const { layout } = item.machines[version];
  const title = T('{#0} 的帧：{#1} 格 · {#2}', item.fn.name, layout.slots.length, coVersionName(version));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      {layout.slots.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('帧里的格子，可横向滚动')}>
          <table className="loopopt-table co-slots">
            <thead><tr><th>{T('格子')}</th>{item.points.map((point) => <th key={point.id}>{T('状态 {#0}', point.id)}</th>)}</tr></thead>
            <tbody>
              {layout.slots.map((names, slot) => (
                <tr key={slot}>
                  <th scope="row"><code>{`frame[${slot}]`}</code></th>
                  {item.points.map((point) => {
                    const holder = names.find((name) => point.live.includes(name));
                    return <td key={point.id} className={holder ? 'held' : undefined}>{holder ? <code>{holder}</code> : '—'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>{T('没有要存的变量，帧是空的。')}</p>}
    </section>
  );
}

function StoresCard({ item }: { item: CoFunctionAnalysis }) {
  const cell = (names: string[]) => (names.length ? <code>{names.join(' ')}</code> : '—');
  const { points } = item.machines.once;
  return (
    <section className="loopopt-card" aria-label={T('每个状态存什么、取什么')}>
      <h3>{T('每个状态存什么、取什么')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('存取，可横向滚动')}>
        <table className="loopopt-table co-stores">
          <thead><tr><th>{T('状态')}</th><th>{T('要存')}</th><th>{T('没变，不再存')}</th><th>{T('恢复时取')}</th></tr></thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.id}><td>{point.id}</td><td>{cell(point.id ? point.saved : item.machines.once.arriving)}</td><td>{cell(point.skipped)}</td><td>{cell(point.loaded)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const LANE = 92;
const STEP = 30;
const WINDOW = 12;
/** Who has control: one lane for the main program and one for every coroutine, time runs downwards. */
function TransferFigure({ run, current, states = true }: { run: CoRun; current?: number; states?: boolean }) {
  const { events } = run;
  const first = current === undefined ? 0 : Math.max(0, Math.min(current - 6, events.length - WINDOW));
  const shown = events.slice(first, first + WINDOW);
  const lanes = [0, ...new Set(shown.flatMap((event) => [event.id, event.by]).filter(Boolean))].sort((a, b) => a - b);
  const x = (id: number) => lanes.indexOf(id) * LANE + LANE / 2;
  const total = events.length + run.hidden;
  const height = shown.length * STEP + 48;
  const width = lanes.length * LANE;
  const box = useRef<HTMLDivElement>(null);
  const middle = current === undefined ? 0 : (x(events[current].id) + x(events[current].by)) / 2;
  // On a phone the lanes of nested coroutines do not all fit: keep the current arrow in sight.
  useEffect(() => {
    if (box.current) box.current.scrollLeft = middle - box.current.clientWidth / 2;
  }, [middle]);
  if (!shown.length) return null;
  return (
    <section className="loopopt-card" aria-label={T('控制权怎样来回')}>
      <h3>{T('控制权怎样来回')}</h3>
      <div className="co-scroll" ref={box} tabIndex={0} aria-label={T('时序图，可横向滚动')}>
        <svg className="co-figure" width={width} height={height} role="img"
          aria-label={T('第 {#0} 到第 {#1} 次创建、恢复、挂起或结束', first + 1, first + shown.length)}>
          <defs>
            <marker id="co-head" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" /></marker>
          </defs>
          {lanes.map((id) => (
            <g key={id}>
              <text className="co-lane" x={x(id)} y={16} textAnchor="middle">{id ? `#${id}` : 'main'}</text>
              <line className="co-lane" x1={x(id)} y1={26} x2={x(id)} y2={height - 6} />
            </g>
          ))}
          {shown.map((event, index) => {
            const y = 44 + index * STEP;
            const away = event.kind === 'create' || event.kind === 'resume';
            const [from, to] = away ? [x(event.by), x(event.id)] : [x(event.id), x(event.by)];
            const text = event.kind === 'create' ? 'new' : event.kind === 'resume' ? (states ? `S${event.state}` : '') : event.kind === 'suspend' ? String(event.value) : 'end';
            const side = Math.sign(to - from);
            return (
              <g key={index} className={`co-${event.kind}${first + index === current ? ' current' : ''}`}>
                <line x1={from + side * 3} y1={y} x2={to - side * 3} y2={y} markerEnd="url(#co-head)" />
                <text x={from + side * LANE / 2} y={y - 5} textAnchor="middle">{text}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="figure-caption">{states
        ? T('时间从上往下走。箭头上的 new 是创建，S1 这样的是恢复到那个状态，数字是给出的值，end 是结束。')
        : T('时间从上往下走。箭头上的 new 是创建，没有写字的是恢复，数字是给出的值，end 是结束。')}{total > shown.length && <> {T('一共 {#0} 次，这里画出第 {#1} 到第 {#2} 次。', total, first + 1, first + shown.length)}</>}</p>
    </section>
  );
}

function EventCard({ analysis, event }: { analysis: CoAnalysis; event: CoEvent }) {
  const traced = analysis.runs.find((run) => run.id === 'once')!;
  // A coroutine that has resumed another one is not suspended, but it is not the one with control either.
  const active = event.kind === 'resume' ? event.id : event.by;
  const machineOf = (name: string): StateMachine => analysis.functions.find((item) => item.fn.name === name)!.machines.once;
  return (
    <section className="loopopt-card" aria-label={T('每个协程的帧')}>
      <h3>{T('每个协程的帧')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('协程与帧，可横向滚动')}>
        <table className="loopopt-table co-frames">
          <thead><tr><th>{T('协程')}</th><th>{T('状态')}</th><th>{T('帧里的格子')}</th></tr></thead>
          <tbody>
            {event.coroutines.map((co) => (
              <tr key={co.id} className={co.id === event.id ? 'current' : undefined}>
                <td><code>{`#${co.id} ${co.fn}(${co.args})`}</code></td>
                <td>{co.state === undefined ? T('已结束') : co.id === active ? T('正在执行') : co.running ? T('在等下一层') : co.state}</td>
                <td>
                  {co.state === undefined ? '—' : co.frame.length === 0 ? T('空')
                    : co.frame.map((text, slot) => <code key={slot} className="co-cell" title={machineOf(co.fn).layout.slots[slot].join(' / ')}>{`[${slot}] ${text || '·'}`}</code>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>{Tx('到这一步为止的输出：{#0}', <code>{traced.output.slice(0, event.printed).join(' ') || '—'}</code>)}</p>
    </section>
  );
}

const outputText = (run: CoRun) => run.output.join(' ') || '—';
function RunCard({ analysis, run }: { analysis: CoAnalysis; run: CoRun }) {
  const good = analysis.runs[0];
  const same = run.output.join() === good.output.join() && run.error === good.error;
  const title = T('“{#0}”的运行结果', coVersionName(run.id));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <p>{Tx('输出：{#0}', <code>{outputText(run)}</code>)}</p>
      {run.error && <p className={same ? undefined : 'co-wrong'}>{T('报错：{#0}', run.error)}</p>}
      <p className={same ? 'loopopt-yes' : 'co-wrong'}>{same ? T('和各有自己的栈时一样') : T('和各有自己的栈时不一样，应该是 {#0}', outputText(good))}</p>
    </section>
  );
}

function CompareTable({ analysis }: { analysis: CoAnalysis }) {
  const { runs, functions } = analysis;
  const good = runs[0];
  const slotsOf = (item: CoFunctionAnalysis, id: CoVersionId) => (id === 'stack' ? item.fn.registers.length : item.machines[id].layout.slots.length);
  const rows: [string, (run: CoRun) => string | number][] = [
    [T('输出'), outputText],
    // The message itself is on the result card; here it would stretch the row.
    [T('运行时错误'), (run) => (run.error ? T('有') : '—')],
    ...functions.map((item): [string, (run: CoRun) => string | number] => [T('{#0} 的变量占几格', item.fn.name), (run) => slotsOf(item, run.id)]),
    [T('同时最多占几格'), (run) => run.peak],
    [T('存进帧的次数'), (run) => run.stores],
    [T('从帧里取的次数'), (run) => run.loads],
    [T('执行的指令'), (run) => run.instructions],
    [T('恢复的次数'), (run) => run.resumes],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('六种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{runs.map((run) => <th key={run.id}>{coVersionName(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>{runs.map((run) => <td key={run.id} className={run.output.join() !== good.output.join() || run.error !== good.error ? 'lcm-wrong' : undefined}>{value(run)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CoroutineView({ analysis, step }: { analysis: CoAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<CoVersionId>('once');
  const run = (id: CoVersionId) => analysis.runs.find((item) => item.id === id)!;
  const item = analysis.functions.find((entry) => entry.fn.name === frame.fn)!;
  const traced = run('once');
  return (
    <div className="loopopt-view lcm-view co-view">
      <div className="loopopt-status co-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('协程 {#0} 个 · 恢复 {#1} 次 · 存 {#2} → {#3} 次 · 最多占 {#4} → {#5} 格', run('all').created, run('all').resumes, run('all').stores, run('once').stores, run('all').peak, run('once').peak)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'code' && analysis.functions.map((entry) => <CodeCard key={entry.fn.name} item={entry} />)}
      {frame.kind === 'stack' && <><TransferFigure run={traced} states={false} /><RunCard analysis={analysis} run={run('stack')} /></>}
      {frame.kind === 'machine' && <><MachineCard item={item} version="all" /><CodeCard item={item} /></>}
      {frame.kind === 'live' && <><LiveCard item={item} point={frame.point!} /><CodeCard item={item} point={frame.point} /></>}
      {frame.kind === 'share' && <><SlotCard item={item} version="live" /><SlotCard item={item} version="share" /></>}
      {frame.kind === 'once' && <><StoresCard item={item} /><MachineCard item={item} version="once" /></>}
      {frame.kind === 'event' && <><EventCard analysis={analysis} event={traced.events[frame.event!]} /><TransferFigure run={traced} current={frame.event} /></>}
      {frame.kind === 'careless' && <><RunCard analysis={analysis} run={run('careless')} /><MachineCard item={item} version="careless" /></>}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('六种做法的对照')}>
            <h3>{T('六种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种做法')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as CoVersionId)}>
              {CO_VERSIONS.map((id) => <option key={id} value={id}>{coVersionName(id)}</option>)}
            </select>
          </label>
          <RunCard analysis={analysis} run={run(picked)} />
          {picked !== 'stack' && analysis.functions.map((entry) => <MachineCard key={entry.fn.name} item={entry} version={picked} open={false} />)}
        </>
      )}
    </div>
  );
}
