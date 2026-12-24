import { useState } from 'react';
import {
  mmBarriers, mmCellName, mmEventText, mmExtra, mmInstruction, mmKey, mmNumber, mmText, mmTouches, MM_WAYS,
  type MmAnalysis, type MmFrame, type MmMoment, type MmOutcome, type MmRun, type MmWayId,
} from '../compiler/memmodel';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-memmodel.css';

const nameOf = (id: MmWayId) => MM_WAYS.find((item) => item.id === id)!.label();
function phaseOf(frame: MmFrame) {
  switch (frame.kind) {
    case 'code': return T('编译成一次次读写');
    case 'turns': return T('轮流执行的所有结果');
    case 'replay': return T('重放一种走法');
    case 'complete': return T('五种情况的对照');
  }
}

/** The lines of one thread with the barriers that each processor needs. */
function CodeCard({ analysis, thread }: { analysis: MmAnalysis; thread: number }) {
  const code = analysis.codes[thread];
  const fenced = code.ops.some((op) => op.kind === 'fence');
  const temporary = code.ops.some((op) => 'local' in op && /^t\d+$/.test(op.local));
  return (
    <section className="loopopt-card" aria-label={T('线程 {#0} 的每一行', code.name)}>
      <h3>{T('线程 {#0} 的每一行', code.name)}</h3>
      <pre className="mm-source"><code>{analysis.program.source.slice(code.span.start, code.span.end)}</code></pre>
      <div className="table-scroll" tabIndex={0} aria-label={T('线程 {#0} 的每一行，可横向滚动', code.name)}>
        <table className="loopopt-table mm-lines">
          <thead><tr><th>{T('行')}</th><th>{T('做什么')}</th><th>{T('对共享内存')}</th>{fenced && <><th>x86</th><th>ARM</th></>}</tr></thead>
          <tbody>
            {code.ops.map((op, index) => (
              <tr key={index} className={op.kind === 'fence' ? 'mm-fence' : undefined}>
                <td>{index + 1}</td>
                <td><code>{mmText(op)}</code></td>
                <td>{mmTouches(op)}</td>
                {fenced && (['x86', 'arm'] as const).map((processor) => <td key={processor}>{op.kind === 'fence' ? <code>{mmInstruction(code.ops, index, processor) ?? T('不用')}</code> : ''}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(temporary || fenced) && (
        <p className="figure-caption">{sentences([
          ...(temporary ? [T('t1、t2 是编译时加的临时变量，每个线程各有自己的一份。')] : []),
          ...(fenced ? [T('“不用”是说处理器本来就保证这个先后，编译器自己不调换就行。')] : []),
        ])}</p>
      )}
    </section>
  );
}

function TurnsCard({ analysis }: { analysis: MmAnalysis }) {
  const [run] = analysis.runs;
  const { source } = analysis.program;
  const side = (thread: number, at: number) => {
    const { name, ops } = analysis.codes[thread];
    return <span>{ops[at].kind === 'load' ? T('{#0} 读：', name) : T('{#0} 写：', name)}<code>{source.slice(ops[at].start, ops[at].end).replace(/\s+/g, ' ')}</code></span>;
  };
  return (
    <>
      <section className="loopopt-card" aria-label={T('轮流执行的所有结果')}>
        <h3>{T('轮流执行的所有结果')}</h3>
        <ul className="mm-results">
          {run.outcomes.map((outcome) => (
            <li key={mmKey(outcome)}><code>{outcome.text}</code><small>{outcome.stuck ? T('有的走法到不了结尾') : analysis.serial.has(mmKey(outcome)) ? T('一个接一个跑完也能得到') : T('要中途插队才会出现')}</small></li>
          ))}
        </ul>
      </section>
      <section className="loopopt-card" aria-label={T('数据竞争')}>
        <h3>{T('数据竞争')}</h3>
        {run.races.length === 0 ? <p className="loopopt-yes">{T('没有：不会有两个线程同时碰同一个普通字段、其中还有一个在写。')}</p> : (
          <ul className="mm-races">
            {run.races.map(({ field, threads, ops }) => <li key={`${field} ${threads.join()} ${ops.join()}`}><b>{field}</b>{side(threads[0], ops[0])}{side(threads[1], ops[1])}</li>)}
          </ul>
        )}
      </section>
    </>
  );
}

/** Memory in the middle, one column for every thread. */
function Board({ analysis, way, moment, changed }: { analysis: MmAnalysis; way: MmWayId; moment: MmMoment; changed?: { cell?: string; thread: number; op: number } }) {
  const { machine, barriers } = MM_WAYS.find((item) => item.id === way)!;
  return (
    <section className="loopopt-card" aria-label={T('内存和线程')}>
      <h3>{T('内存和线程')}</h3>
      <dl className="mm-memory" aria-label={T('内存')}>
        {Object.entries(moment.memory).map(([cell, value]) => (
          <div key={cell} className={changed?.cell === cell ? 'changed' : undefined}><dt>{mmCellName(cell)}</dt><dd>{cell.startsWith('lock ') ? (value ? T('有人拿着') : T('没人拿')) : mmNumber(value)}</dd></div>
        ))}
      </dl>
      <div className="mm-threads">
        {moment.threads.map((thread, index) => {
          const { name, ops } = analysis.codes[index];
          const locals = Object.entries(thread.locals);
          return (
            <section key={name} aria-label={T('线程 {#0}', name)}>
              <h4>{T('线程 {#0}', name)}{thread.ended && <small>{T('结束了')}</small>}</h4>
              <ol>
                {ops.map((op, at) => {
                  if (op.kind === 'fence' && !barriers) return null;
                  const [here, early, last] = [!thread.ended && at === thread.at, thread.done.includes(at), changed?.thread === index && changed.op === at];
                  const marks = [here ? T('走到这里') : '', early ? T('提前做了') : ''].filter((text) => text);
                  return <li key={at} value={at + 1} className={[here ? 'here' : '', early ? 'early' : '', last ? 'last' : '', op.kind === 'fence' ? 'fence' : ''].join(' ').trim() || undefined}><code>{mmText(op)}</code>{marks.length > 0 && <small>{marks.join(' · ')}</small>}</li>;
                })}
              </ol>
              {locals.length > 0 && <p>{T('局部变量：')}<code>{locals.map(([local, value]) => `${local} = ${value === undefined ? '—' : mmNumber(value)}`).join(', ')}</code></p>}
              {machine === 'x86' && <p>{T('写缓冲：')}<code>{thread.buffer.length ? thread.buffer.map(({ cell, value }) => (cell.startsWith('lock ') ? T('放锁 {#0}', cell.slice(5)) : `${cell} = ${mmNumber(value)}`)).join(' → ') : T('空的')}</code></p>}
            </section>
          );
        })}
      </div>
    </section>
  );
}

/** The values of one result; a line may only break between two of them. */
function Values({ text }: { text: string }) {
  return <code className="mm-values">{text.split(', ').map((part, index, all) => <span key={part}>{part}{index < all.length - 1 ? ', ' : ''}</span>)}</code>;
}
function CompareTable({ analysis }: { analysis: MmAnalysis }) {
  const { runs, codes } = analysis;
  const outcomes = new Map<string, MmOutcome>();
  for (const run of runs) for (const outcome of run.outcomes) if (!outcomes.has(mmKey(outcome))) outcomes.set(mmKey(outcome), outcome);
  const barriers = ({ id }: MmRun) => { const way = MM_WAYS.find((item) => item.id === id)!; return way.barriers ? codes.reduce((sum, code) => sum + mmBarriers(code, way.machine as 'x86' | 'arm'), 0) : 0; };
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种情况的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare mm-compare">
        <thead><tr><th>{T('结果')}</th>{runs.map((run) => <th key={run.id}>{nameOf(run.id)}</th>)}</tr></thead>
        <tbody>
          {[...outcomes].map(([key, { text }]) => (
            <tr key={key}><td><Values text={text} /></td>
              {runs.map((run) => {
                const there = run.outcomes.some((outcome) => mmKey(outcome) === key);
                const extra = mmExtra(runs, run).some((outcome) => mmKey(outcome) === key);
                return <td key={run.id} className={extra ? 'lcm-wrong' : undefined}>{extra ? T('多出来的') : there ? T('会出现') : '—'}</td>;
              })}
            </tr>
          ))}
          <tr><td>{T('屏障指令')}</td>{runs.map((run) => <td key={run.id}>{barriers(run)}</td>)}</tr>
          <tr><td>{T('走过的状态')}</td>{runs.map((run) => <td key={run.id}>{run.limited ? T('超过 {#0}', run.states) : run.states}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

function PathPicker({ analysis }: { analysis: MmAnalysis }) {
  const [way, setWay] = useState<MmWayId>(analysis.shown.way);
  const [wanted, setWanted] = useState(mmKey(analysis.shown.outcome));
  const run = analysis.runs.find((item) => item.id === way)!;
  const outcome = run.outcomes.find((item) => mmKey(item) === wanted) ?? run.outcomes[0];
  return (
    <>
      <div className="mm-picks">
        <label className="lcm-pick"><span>{T('查看哪一种情况')}</span>
          <select value={way} onChange={(event) => setWay(event.target.value as MmWayId)}>{MM_WAYS.map(({ id, label }) => <option key={id} value={id}>{label()}</option>)}</select>
        </label>
        {outcome && (
          <label className="lcm-pick"><span>{T('查看哪一种结果')}</span>
            <select value={mmKey(outcome)} onChange={(event) => setWanted(event.target.value)}>{run.outcomes.map((item) => <option key={mmKey(item)} value={mmKey(item)}>{item.text}</option>)}</select>
          </label>
        )}
      </div>
      {outcome && (
        <section className="loopopt-card" aria-label={T('最短的一种走法')}>
          <h3>{T('最短的一种走法')}</h3>
          <ol className="mm-path">{outcome.events.map((event, index) => <li key={index} className={event.over.length ? 'early' : undefined}>{mmEventText(analysis.codes, event)}</li>)}</ol>
          <p>{outcome.stuck ? T('从这里起，不管哪个线程先走，都到不了结尾。') : T('结果：{#0}', outcome.text)}</p>
        </section>
      )}
    </>
  );
}

export function MemoryModelView({ analysis, step }: { analysis: MmAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, runs } = analysis;
  return (
    <div className="loopopt-view lcm-view va-view mm-view">
      <div className="loopopt-status mm-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{frame.kind === 'replay' ? T('情况：{#0} · 结果：{#1}', nameOf(frame.way), frame.outcome.text) : T('线程 {#0} 个 · 共享字段 {#1} 个 · volatile 字段 {#2} 个', program.threads.length, program.fields.length, program.fields.filter((field) => field.volatile).length)}</span>
      </div>
      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>
      {frame.kind === 'code' && <CodeCard analysis={analysis} thread={frame.thread} />}
      {frame.kind === 'turns' && <TurnsCard analysis={analysis} />}
      {frame.kind === 'replay' && (
        <Board analysis={analysis} way={frame.way} moment={frame.moment} changed={frame.event && { thread: frame.event.thread, op: frame.event.op, cell: ['load', 'buffer', 'refuse'].includes(frame.event.kind) ? undefined : frame.event.cell }} />
      )}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种情况的对照')}>
            <h3>{T('五种情况的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{runs.some((run) => run.limited) ? T('有的情况没有走完，空着的格子不表示不会出现。') : T('“多出来的”是轮流执行绝不会有的结果。每一格都是走遍所有先后得到的，“—”就是这台模型机器上不可能出现。')}</p>
          </section>
          <PathPicker key={program.source} analysis={analysis} />
        </>
      )}
    </div>
  );
}
