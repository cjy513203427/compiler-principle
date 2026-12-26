import { useState, type ReactNode } from 'react';
import { taskName, type GoAnalysis, type GoEvent, type GoFrame, type GoRun, type GoSegment, type GoState, type GoWay } from '../compiler/gosched';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-gosched.css';

const STATES: GoState[] = ['run', 'syscall', 'fetch', 'ready', 'blocked'];
function stateName(state: GoState) {
  switch (state) {
    case 'run': return T('在计算');
    case 'syscall': return T('在系统调用里');
    case 'fetch': return T('等网络');
    case 'ready': return T('能运行，在排队');
    default: return T('等通道');
  }
}
function wayName(way: GoWay) {
  switch (way) {
    case 'go': return T('Go 的调度器');
    case 'threads': return T('一个任务一个线程');
    default: return T('单线程的协程库');
  }
}
function eventName(event: GoEvent) {
  switch (event) {
    case 'start': return T('程序开始');
    case 'go': return T('开一个 goroutine');
    case 'pick': return T('取下一个来运行');
    case 'steal': return T('偷别人的活');
    case 'work': return T('开始计算');
    case 'fetch': return T('等网络');
    case 'syscall': return T('系统调用');
    case 'back': return T('等到了');
    case 'send': return T('送进通道');
    case 'receive': return T('从通道收');
    case 'close': return T('关通道');
    case 'print': return T('打印一行');
    case 'yield': return T('主动让出');
    case 'preempt': return T('时间片用完');
    case 'exit': return T('goroutine 结束');
    case 'end': return T('整个程序结束');
    case 'deadlock': return T('死锁');
    case 'panic': return T('程序崩溃');
    default: return T('停在这里');
  }
}
const Task = ({ id, on }: { id: number; on?: boolean }) => <code className={`gr-task${on ? ' on' : ''}`}>{taskName(id)}</code>;
const Tasks = ({ list }: { list: number[] }) => (list.length ? <span className="gr-tasks">{list.map((id) => <Task key={id} id={id} />)}</span> : <span className="gr-none">{T('空')}</span>);

/* --------------------------------------------------------------- the program */

function Source({ analysis, frame }: { analysis: GoAnalysis; frame: GoFrame }) {
  const title = T('程序走到哪里');
  const { lines } = analysis.program;
  const used = lines.at(-1) === '' ? lines.slice(0, -1) : lines;
  const now = frame.lines.find(({ task }) => task === frame.task)?.line;
  return (
    <Card title={title}>
      <ol className="gr-code" tabIndex={0} aria-label={T('程序和每个 goroutine 所在的行，可横向滚动')}>
        {used.map((line, index) => {
          const here = frame.lines.filter((one) => one.line === index + 1);
          return (
            <li key={index} className={now === index + 1 ? 'now' : undefined}>
              <span>{index + 1}</span><code>{line || ' '}</code>
              {here.length > 0 && <span className="gr-tasks">{here.map(({ task }) => <Task key={task} id={task} on={task === frame.task} />)}</span>}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/* ------------------------------------------------------------- the scheduler */

const Row = ({ name, children }: { name: string; children: ReactNode }) => <div><dt>{name}</dt><dd>{children}</dd></div>;
function Scheduler({ frame }: { frame: GoFrame }) {
  const { procs, global, waiting, idleThreads, threads } = frame;
  const title = T('谁在运行，谁在排队');
  const away = waiting.filter(({ state }) => state === 'fetch' || state === 'syscall');
  return (
    <Card title={title}>
      <div className="gr-procs">
        {procs.map((proc) => (
          <section key={proc.id} className={proc.id === frame.proc ? 'now' : undefined}>
            <h4>{`P${proc.id}`}<span>{proc.thread === undefined ? T('没有线程') : T('线程 M{#0}', proc.thread)}</span></h4>
            <dl className="gr-rows">
              <Row name={T('正在运行')}>{proc.running === undefined ? <span className="gr-none">{T('空')}</span> : <Task id={proc.running} on />}</Row>
              <Row name="runnext"><Tasks list={proc.next === undefined ? [] : [proc.next]} /></Row>
              <Row name={T('自己的队列')}><Tasks list={proc.queue} /></Row>
              <Row name={T('时间片还剩')}>{proc.slice}</Row>
            </dl>
          </section>
        ))}
      </div>
      <dl className="gr-rows gr-shared">
        <Row name={T('全局队列')}><Tasks list={global} /></Row>
        <Row name={T('不占 P，在外面等')}>
          {away.length ? <ul className="gr-away">{away.map(({ task, state, until, thread }) => (
            <li key={task}><Task id={task} /> {state === 'fetch' ? T('等网络，到时刻 {#0}', until!) : T('系统调用，占着线程 M{#0}，到时刻 {#1}', thread!, until!)}</li>
          ))}</ul> : <span className="gr-none">{T('空')}</span>}
        </Row>
        <Row name={T('休息的线程')}>{idleThreads.length ? idleThreads.map((id) => `M${id}`).join(' ') : <span className="gr-none">{T('空')}</span>}</Row>
        <Row name={T('建过的线程')}>{threads}</Row>
      </dl>
    </Card>
  );
}
function Channels({ frame }: { frame: GoFrame }) {
  const title = T('通道里有什么');
  if (!frame.channels.length) return null;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table gr-table">
          <thead><tr><th>{T('通道')}</th><th>{T('缓冲')}</th><th>{T('等着送的')}</th><th>{T('等着收的')}</th></tr></thead>
          <tbody>
            {frame.channels.map(({ name, size, items, closed, receivers, senders }) => (
              <tr key={name}>
                <th scope="row"><code>{name}</code>{closed && <small>{T('已关')}</small>}</th>
                <td>{size ? <span className="gr-cells">{Array.from({ length: size }, (_, index) => <i key={index} className={items[index] === undefined ? undefined : 'full'}>{items[index] ?? ''}</i>)}</span> : <span className="gr-none">{T('没有缓冲')}</span>}</td>
                <td>{senders.length ? <span className="gr-tasks">{senders.map(({ task, value }) => <span key={task}><Task id={task} /> {value}</span>)}</span> : '–'}</td>
                <td>{receivers.length ? <Tasks list={receivers} /> : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}

/* -------------------------------------------------------------- the time line */

const place = (way: GoWay, proc?: number) => proc === undefined || way === 'library' ? '' : way === 'go' ? `P${proc}` : `CPU ${proc}`;
function Lines({ run, now, scale }: { run: GoRun; now: number; scale: number }) {
  const step = [1, 2, 5, 10, 20, 50, 100].find((one) => scale / one <= 10) ?? 100;
  const at = (time: number) => `${(time / scale) * 100}%`;
  const words = ({ state, from, to, proc }: GoSegment) => [T('时刻 {#0} 到 {#1}', from, to), stateName(state), place(run.way, proc)].filter(Boolean).join(' · ');
  return (
    <div className="gr-lines">
      {run.tasks.filter(({ born }) => born <= now).map(({ id, label, segments, died }) => {
        const seen = segments.filter(({ from }) => from < now).map((one) => ({ ...one, to: Math.min(one.to, now) }));
        return (
          <div key={id} className="gr-line">
            <span className="gr-label"><b>{taskName(id)}</b> {label}</span>
            <div className="gr-lane" role="img" aria-label={`${taskName(id)}: ${seen.length ? seen.map(words).join('; ') : '–'}`}>
              {seen.map((one) => (
                <i key={one.from} className={`gr-seg ${one.state}`} style={{ left: at(one.from), width: at(one.to - one.from) }} title={words(one)}>
                  {one.state === 'run' && <b>{place(run.way, one.proc)}</b>}
                </i>
              ))}
              {died !== undefined && died <= now && died > 0 && <i className="gr-end" style={{ left: at(died) }} />}
            </div>
          </div>
        );
      })}
      <div className="gr-line gr-axis" aria-hidden="true">
        <span className="gr-label">{T('时刻')}</span>
        <div className="gr-lane">{Array.from({ length: Math.floor(scale / step) + 1 }, (_, index) => <span key={index} style={{ left: at(index * step) }}>{index * step}</span>)}</div>
      </div>
    </div>
  );
}
function Timeline({ analysis, frame, whole }: { analysis: GoAnalysis; frame: GoFrame; whole: boolean }) {
  const [chosen, setChosen] = useState<GoWay>('go');
  const runs = [analysis.run, ...analysis.others];
  const run = whole ? runs.find(({ way }) => way === chosen)! : analysis.run;
  // The three ways share one scale, so that their lengths can be compared.
  const scale = whole ? Math.max(...runs.map(({ time }) => time)) : analysis.run.time;
  return (
    <Card title={T('每个 goroutine 一行')}>
      {whole && scale > 0 && (
        <fieldset className="gr-ways"><legend>{T('换一种办法运行同一个程序')}</legend>
          {runs.map(({ way }) => <label key={way}><input type="radio" name="gr-way" checked={way === chosen} onChange={() => setChosen(way)} />{wayName(way)}</label>)}
        </fieldset>
      )}
      {scale > 0 ? <>
        <ul className="gr-legend">{STATES.map((state) => <li key={state}><i className={`gr-seg ${state}`} />{stateName(state)}</li>)}</ul>
        <Lines run={run} now={whole ? run.time : frame.time} scale={scale} />
      </> : <p className="gr-note">{T('这个程序没有要花时间的语句，所有事情都发生在时刻 0，所以没有时间图。看上面的队列和通道。')}</p>}
    </Card>
  );
}

/* --------------------------------------------------------------- three ways */

const LONG = 16;
function Compare({ analysis }: { analysis: GoAnalysis }) {
  const runs = [analysis.run, ...analysis.others];
  const title = T('同一个程序，三种办法');
  const ending = ({ outcome, reason }: GoRun) => outcome === 'done' ? T('正常结束') : outcome === 'limit' ? T('没有跑完') : reason!;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table gr-table">
          <thead><tr><th>{T('办法')}</th><th>{T('用的时间')}</th><th>{T('线程数')}</th><th>{T('换了几次')}</th><th>{T('怎样结束')}</th><th>{T('打印的内容')}</th></tr></thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.way}>
                <th scope="row">{wayName(run.way)}</th><td>{run.time}</td><td>{run.threads}</td><td>{run.switches}</td><td>{ending(run)}</td>
                <td><code>{run.output.slice(0, LONG).join(' ') || '–'}{run.output.length > LONG ? ' …' : ''}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <dl className="gr-facts">
        <div><dt>{T('同时活着的 goroutine 最多')}</dt><dd>{analysis.run.peak}</dd></div>
        <div><dt>{T('偷活的次数')}</dt><dd>{analysis.steals}</dd></div>
        <div><dt>{T('算得太久被叫停的次数')}</dt><dd>{analysis.preemptions}</dd></div>
      </dl>
      <p className="gr-note">{T('换了几次，指一个处理器从一个任务转到另一个任务的次数。Go 和协程库在程序里自己换，不经过操作系统；线程要靠操作系统换。')}</p>
    </Card>
  );
}

export function GoschedView({ analysis, step }: { analysis: GoAnalysis; step: number }) {
  const { frames } = analysis;
  const at = Math.min(step, frames.length - 1);
  const frame = frames[at]!;
  const last = at === frames.length - 1;
  const failed = ['deadlock', 'panic', 'limit'].includes(frame.event);
  return (
    <div className="loopopt-view lcm-view pg-view gr-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status"><strong>{T('时刻 {#0}', frame.time)}</strong><span>{eventName(frame.event)}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {last && <Compare analysis={analysis} />}
      <Scheduler frame={frame} />
      <Channels frame={frame} />
      <Timeline analysis={analysis} frame={frame} whole={last} />
      <Source analysis={analysis} frame={frame} />
      {frame.output.length > 0 && <Card title={T('打印出来的')}><pre className="gr-output" tabIndex={0} aria-label={T('打印出来的')}>{frame.output.join('\n')}</pre></Card>}
    </div>
  );
}
