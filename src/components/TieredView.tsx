import { useEffect, useRef, useState } from 'react';
import { bytecodeText, displayFunction } from '../compiler/speculate';
import {
  codeText, compilerThreads, HOTSPOT_THRESHOLDS, levelName, number, RUN_KINDS, runName, runOption, taskName, times, tuningFor, versionLabel,
  type Compiled, type Level, type TierAnalysis, type TierEvent, type TierFrame, type TierRun, type TCode,
} from '../compiler/tiered';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-tiered.css';

const LEVELS: Level[] = [0, 1, 2, 3, 4];
/** Column 5 of a slice: the program waits for a compiler. */
const partName = (part: number) => (part === 5 ? T('等待编译') : levelName(part as Level));
const percent = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '0%');
const at = (time: number, whole: number) => `${whole ? Math.min(100, (time / whole) * 100) : 0}%`;

function phaseOf(frame: TierFrame) {
  if (frame.phase === 'setup') return T('从解释器开始');
  if (frame.phase === 'complete') return T('五种做法的对照');
  const { event } = frame;
  switch (event.kind) {
    case 'request': return event.task.osr === undefined ? T('请求编译') : T('请求栈上替换的版本');
    case 'ready': return T('编译完成');
    case 'osr': return T('栈上替换');
    case 'back': return T('先回到解释器');
  }
}

/* ------------------------------------------------------------ time line */

const Swatch = ({ part }: { part: number }) => <i className={`ti-swatch l${part}`} aria-hidden="true" />;

function TimeLine({ run, now }: { run: TierRun; now: number }) {
  const { slices, time, tasks, events } = run;
  const { width, parts } = slices;
  const [picked, setPicked] = useState<number>();
  const used = [0, 1, 2, 3, 4, 5].filter((part) => parts.some((slice) => slice[part] > 0));
  const index = Math.min(picked ?? Math.floor(now / width), parts.length - 1);
  const slice = parts[index] ?? [];
  const sum = slice.reduce((a, b) => a + b, 0);
  const threads = [...new Set(tasks.filter((task) => task.started !== undefined && task.started < time).map((task) => `${task.level === 4 ? 'C2' : 'C1'}#${task.thread}`))].sort();
  const lanes = threads.map((name) => ({ name, tasks: tasks.filter((task) => task.started !== undefined && task.started < time && `${task.level === 4 ? 'C2' : 'C1'}#${task.thread}` === name) }));
  const switches = events.filter((event) => event.kind === 'osr' || event.kind === 'back');
  const pick = (box: HTMLElement, x: number) => {
    const { left, width: wide } = box.getBoundingClientRect();
    setPicked(Math.max(0, Math.min(parts.length - 1, Math.floor(((x - left) / wide) * (time / width)))));
  };
  return (
    <Card title={T('时间花在哪一级代码上')}>
      <ul className="ti-legend" aria-label={T('图例')}>{used.map((part) => <li key={part}><Swatch part={part} />{partName(part)}</li>)}</ul>
      <div className="ti-line">
        <span className="ti-side">{T('程序')}</span>
        <div className="ti-plot" onPointerMove={(event) => pick(event.currentTarget, event.clientX)} onPointerLeave={() => setPicked(undefined)}>
          {parts.map((values, at_) => {
            const whole = values.reduce((a, b) => a + b, 0);
            return (
              <div key={at_} className={at_ === index ? 'ti-slice on' : 'ti-slice'} style={{ width: `${(Math.min(width, time - at_ * width) / time) * 100}%` }}>
                {values.map((value, part) => value > 0 && <i key={part} className={`l${part}`} style={{ height: `${(value / whole) * 100}%` }} />)}
              </div>
            );
          })}
          <b className="ti-now" style={{ left: at(now, time) }} />
        </div>
        {switches.length > 0 && <span className="ti-side">{T('替换')}</span>}
        {switches.length > 0 && (
          <div className="ti-lane marks">
            {switches.map((event, key) => <i key={key} className={event.kind} style={{ left: at(event.time, time) }} title={`${number(event.time)} ${displayFunction(event.fn)}`}>{event.kind === 'osr' ? '▲' : '▼'}</i>)}
            <b className="ti-now" style={{ left: at(now, time) }} />
          </div>
        )}
        {lanes.map(({ name, tasks: own }) => (
          <Lane key={name} name={name.startsWith('C1') ? T('C1 线程 {#0}', Number(name.slice(3)) + 1) : T('C2 线程 {#0}', Number(name.slice(3)) + 1)} time={time} now={now} tasks={own} />
        ))}
        <span className="ti-side">{T('时刻')}</span>
        <div className="ti-scale"><span>0</span><span>{number(Math.round(time / 2))}</span><span>{number(time)}</span></div>
      </div>
      <label className="ti-pick">{T('看哪一段时间')}<input type="range" min={0} max={Math.max(0, parts.length - 1)} value={index} aria-valuetext={T('时刻 {#0}–{#1}', number(index * width), number(Math.min(time, (index + 1) * width)))} onChange={(event) => setPicked(Number(event.target.value))} /></label>
      <p className="ti-read">
        <span>{T('时刻 {#0}–{#1}', number(index * width), number(Math.min(time, (index + 1) * width)))}</span>
        {slice.map((value, part) => value > 0 && <span key={part}><Swatch part={part} /><strong>{percent(value, sum)}</strong> {partName(part)}</span>)}
      </p>
      <p className="ti-note">{T('虚线是当前这一步的时刻。▲ 从解释器换进编译好的代码，▼ 交还解释器。线程上的每一格是一次编译，@ 后面是循环开头的字节码。')}</p>
    </Card>
  );
}
function Lane({ name, tasks, time, now }: { name: string; tasks: TierRun['tasks']; time: number; now: number }) {
  return (
    <>
      <span className="ti-side">{name}</span>
      <div className="ti-lane">
        {tasks.map((task) => {
          const end = Math.min(time, task.finished ?? time);
          const text = task.osr === undefined ? displayFunction(task.fn) : `${displayFunction(task.fn)} @${task.osr}`;
          return (
            <span key={task.id} className={`ti-task l${task.level}`} style={{ left: at(task.started!, time), width: `${((end - task.started!) / time) * 100}%` }} title={`${text} · ${levelName(task.level)} · ${number(task.started!)}–${task.finished === undefined ? '' : number(task.finished)}`}>
              <small>{text}</small>
            </span>
          );
        })}
        <b className="ti-now" style={{ left: at(now, time) }} />
      </div>
    </>
  );
}

/* --------------------------------------------------------- what is known */

function Rules({ analysis }: { analysis: TierAnalysis }) {
  const { config, configLine, tuning } = analysis;
  const own = tuning.thresholds;
  const full = HOTSPOT_THRESHOLDS;
  const threads = compilerThreads(config.cpus, 'normal');
  const base = tuningFor(1);
  const rows: [string, string, string, string][] = [
    ['0 → 3', T('调用次数'), number(own.tier3Calls), number(full.tier3Calls)],
    ['0 → 3', T('调用次数，而且加上往回跳的次数'), `${number(own.tier3MinCalls)}, ${number(own.tier3Sum)}`, `${number(full.tier3MinCalls)}, ${number(full.tier3Sum)}`],
    ['0 → 3', T('往回跳的次数，编译栈上替换的版本'), number(own.tier3Loops), number(full.tier3Loops)],
    ['3 → 4', T('调用次数'), number(own.tier4Calls), number(full.tier4Calls)],
    ['3 → 4', T('调用次数，而且加上往回跳的次数'), `${number(own.tier4MinCalls)}, ${number(own.tier4Sum)}`, `${number(full.tier4MinCalls)}, ${number(full.tier4Sum)}`],
    ['3 → 4', T('往回跳的次数，编译栈上替换的版本'), number(own.tier4Loops), number(full.tier4Loops)],
    [T('解释器多久通知一次'), T('调用次数，往回跳的次数'), `${2 ** tuning.notify.call0}, ${2 ** tuning.notify.loop0}`, `${2 ** base.notify.call0}, ${number(2 ** base.notify.loop0)}`],
  ];
  return (
    <Card title={T('门槛')}>
      <p>{configLine
        ? T('第 {#0} 行的设置：门槛是 HotSpot 默认值的 {#1} 倍；{#2} 个处理器，C1 有 {#3} 个线程，C2 有 {#4} 个。', configLine, config.scale, config.cpus, threads.c1, threads.c2)
        : T('没有写 // jvm 设置，用默认值：门槛是 HotSpot 默认值的 {#0} 倍；{#1} 个处理器，C1 有 {#2} 个线程，C2 有 {#3} 个。', config.scale, config.cpus, threads.c1, threads.c2)}</p>
      <p>{config.inline
        ? T('编译一条字节码，C1 要 {#0} 个单位时间，C2 要 {#1} 个。C2 会内联小函数。', number(config.c1), number(config.c2))
        : T('编译一条字节码，C1 要 {#0} 个单位时间，C2 要 {#1} 个。写了 noinline，C2 不内联。', number(config.c1), number(config.c2))}</p>
      <Scroll label={T('门槛')}>
        <table className="loopopt-table ti-rules">
          <thead><tr><th>{T('从哪一级到哪一级')}</th><th>{T('看哪个计数')}</th><th>{T('这里的门槛')}</th><th>{T('HotSpot 默认')}</th></tr></thead>
          <tbody>{rows.map((row, key) => <tr key={key}><td>{row[0]}</td><td>{row[1]}</td><td><strong>{row[2]}</strong></td><td>{row[3]}</td></tr>)}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}
function Methods({ event, end, analysis }: { event?: TierEvent; end: TierRun['end']; analysis: TierAnalysis }) {
  const { methods, waiting, busy } = event ? event.state : end;
  const { tasks } = analysis.runs.tiered;
  const names = (ids: number[]) => ids.map((id) => tasks.find((task) => task.id === id)).map((task) => (task ? `${displayFunction(task.fn)}${task.osr === undefined ? '' : ` @${task.osr}`} → ${task.level}` : '…'));
  const queue = (ids: number[]) => (ids.length ? <span className="ti-queue">{names(ids).map((name, key) => <code key={key}>{name}</code>)}</span> : T('空'));
  return (
    <Card title={T('计数器和代码')}>
      <Scroll label={T('计数器和代码')}>
        <table className="loopopt-table ti-methods">
          <thead><tr><th>{T('函数')}</th><th>{T('调用次数')}</th><th>{T('往回跳')}</th><th>{T('收集信息以来')}</th><th>{T('新的调用用')}</th><th>{T('栈上替换的版本')}</th></tr></thead>
          <tbody>{methods.map(({ name, counters, level, osr }) => (
            <tr key={name} className={name === event?.fn ? 'current' : undefined}>
              <td><code>{displayFunction(name)}</code></td>
              <td>{number(counters.calls + (counters.profile?.calls ?? 0))}</td><td>{number(counters.loops + (counters.profile?.loops ?? 0))}</td>
              <td>{counters.profile ? `${number(counters.profile.calls)}, ${number(counters.profile.loops)}` : '—'}</td>
              <td><Swatch part={level} />{T('{#0} 级', level)}</td>
              <td>{osr.length ? osr.map((item, key) => <span key={key} className="ti-osr"><Swatch part={item.level} />{T('@{#0}，{#1} 级', item.head, item.level)}</span>) : '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      </Scroll>
      <dl className="ti-queues">
        <div><dt>{T('正在编译')}</dt><dd>{queue(busy)}</dd></div>
        <div><dt>{T('C1 的队列')}</dt><dd>{queue(waiting.c1)}</dd></div>
        <div><dt>{T('C2 的队列')}</dt><dd>{queue(waiting.c2)}</dd></div>
      </dl>
      <p className="ti-note">{T('“收集信息以来”的两个数是调用和往回跳的次数，4 级的门槛看它们。1 级和 4 级的代码不计数，数字就停在那里。')}</p>
    </Card>
  );
}
function Locals({ event }: { event: Extract<TierEvent, { kind: 'osr' | 'back' }> }) {
  const back = event.kind === 'back';
  return (
    <Card title={back ? T('交还解释器的局部变量') : T('搬过去的局部变量')}>
      <Scroll label={T('局部变量')}>
        <table className="loopopt-table">
          <thead><tr><th>{T('局部变量')}</th><th>{T('这时的值')}</th><th>{back ? T('放回哪里') : T('入口代码取不取')}</th></tr></thead>
          <tbody>{event.locals.map((local) => (
            <tr key={local.name} className={!back && local.loaded ? 'current' : undefined}>
              <td><code>{local.name}</code></td><td>{local.value === undefined ? T('还没有赋值') : <code>{String(local.value)}</code>}</td>
              <td>{back ? T('解释器栈帧的同一个位置') : local.loaded ? T('取，后面还要用') : T('不取，后面不再用')}</td>
            </tr>
          ))}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}

/* ----------------------------------------------------------------- code */

interface Shown { fn: string; level: Level; osr?: number }
const keyOf = ({ level, osr }: Omit<Shown, 'fn'>) => (osr === undefined ? String(level) : `${level}@${osr}`);
const shownBy = (frame: TierFrame, analysis: TierAnalysis): Shown => {
  if (frame.phase === 'event') {
    const { event } = frame;
    if (event.kind === 'request' || event.kind === 'ready') return { fn: event.fn, level: event.kind === 'request' ? 0 : event.task.level, osr: event.kind === 'request' ? undefined : event.task.osr };
    return { fn: event.fn, level: event.kind === 'osr' ? event.version.level : 0, osr: event.kind === 'osr' ? event.head : undefined };
  }
  const hot = analysis.runs.tiered.tasks.find((task) => task.level === 4 && task.osr === undefined);
  return { fn: hot?.fn ?? analysis.methods[0].name, level: frame.phase === 'setup' ? 0 : hot ? 4 : 0 };
};
const kindOf = (item: TCode) => (item.op === 'count' || item.op === 'profile' ? 'ti-count' : item.op === 'load' ? 'ti-load' : item.op === 'label' ? 'ti-label' : undefined);

function Code({ analysis, frame }: { analysis: TierAnalysis; frame: TierFrame }) {
  const wanted = shownBy(frame, analysis);
  const [choice, setChoice] = useState<Shown>();
  const shown = choice ?? wanted;
  const method = analysis.methods.find(({ name }) => name === shown.fn)!;
  const options: Omit<Shown, 'fn'>[] = [{ level: 0 }, ...LEVELS.slice(1).map((level) => ({ level })), ...method.loops.flatMap(({ head }) => LEVELS.slice(1).map((level) => ({ level, osr: head })))];
  const version = shown.level === 0 ? undefined : analysis.versions(shown.fn, shown.level, shown.osr);
  const head = frame.phase === 'event' && (frame.event.kind === 'osr' || frame.event.kind === 'back') ? frame.event.head : frame.phase === 'event' && frame.event.kind === 'request' ? frame.event.task.osr : undefined;
  return (
    <Card title={T('这个函数的代码')}>
      <div className="ti-choose">
        <label>{T('函数')}<select value={shown.fn} onChange={(event) => setChoice({ fn: event.target.value, level: shown.osr === undefined ? shown.level : 0 })}>{analysis.methods.map(({ name, label }) => <option key={name} value={name}>{label}</option>)}</select></label>
        <label>{T('哪个版本')}<select value={keyOf(shown)} onChange={(event) => { const [level, osr] = event.target.value.split('@'); setChoice({ fn: shown.fn, level: Number(level) as Level, osr: osr === undefined ? undefined : Number(osr) }); }}>{options.map((item) => <option key={keyOf(item)} value={keyOf(item)}>{versionLabel(item)}</option>)}</select></label>
      </div>
      {version ? <Compilation version={version} /> : (
        <Lines label={T('字节码')} items={method.fn.code.map((item, pc) => ({ text: bytecodeText(item, method.names), number: pc, current: pc === head, kind: undefined, note: pc === head ? T('循环开头') : undefined }))} />
      )}
    </Card>
  );
}
function Compilation({ version }: { version: Compiled }) {
  const { work, code, names, size, bytecodes, level } = version;
  let count = 0;
  const list = (items: string[]) => items.join(T('、'));
  return (
    <>
      <p>{T('字节码：{#0} 条。编译后：{#1} 条指令。', bytecodes, size)}</p>
      <Lines label={T('编译后的代码')} items={code.map((item) => ({ text: codeText(item, names), number: item.op === 'label' ? undefined : count++, kind: kindOf(item), current: false, note: item.op === 'count' || item.op === 'profile' ? T('为了 C2') : item.op === 'load' ? T('从缓冲区取') : undefined }))} />
      {level === 4 && (work.inlined.length > 0 || work.folded > 0 || work.turned > 0 || work.reused.length > 0 || work.hoisted.length > 0) && (
        <ul className="ti-work">
          {work.inlined.length > 0 && <li>{T('内联的调用：{#0}', list([...new Set(work.inlined)]))}</li>}
          {work.folded > 0 && <li>{T('编译时算出来的指令：{#0}', work.folded)}</li>}
          {work.turned > 0 && <li>{T('条件移到末尾的循环：{#0}', work.turned)}</li>}
          {work.reused.length > 0 && <li>{T('不再重算：{#0}', list(work.reused))}</li>}
          {work.hoisted.length > 0 && <li>{T('移到循环外面：{#0}', list(work.hoisted))}</li>}
        </ul>
      )}
    </>
  );
}
interface Line { text: string; number?: number; current: boolean; kind?: string; note?: string }
function Lines({ items, label }: { items: Line[]; label: string }) {
  const box = useRef<HTMLOListElement>(null);
  const now = items.findIndex(({ current }) => current);
  useEffect(() => { const row = now < 0 ? undefined : box.current?.children[now] as HTMLElement | undefined; if (box.current && row) box.current.scrollTop = row.offsetTop - box.current.clientHeight / 2; }, [now]);
  return (
    <ol className="ti-code" ref={box} tabIndex={0} aria-label={T('{#0}，可滚动', label)}>
      {items.map((item, index) => <li key={index} className={[item.kind, item.current && 'now'].filter(Boolean).join(' ') || undefined}><span>{item.number ?? ''}</span><code>{item.text}</code>{item.note && <small>{item.note}</small>}</li>)}
    </ol>
  );
}

/* ---------------------------------------------------------------- tables */

/** What has been asked for up to now. */
function Log({ run, event, now }: { run: TierRun; event?: TierEvent; now: number }) {
  const tasks = run.tasks.filter((task) => task.requested <= now);
  const current = event && (event.kind === 'request' || event.kind === 'ready') ? event.task.id : undefined;
  const moment = (time?: number) => (time === undefined || time > now ? '—' : number(time));
  return (
    <Card title={T('编译记录')}>
      {tasks.length === 0 ? <p>{T('没有请求过编译。')}</p> : (
        <Scroll label={T('编译记录')}>
          <table className="loopopt-table ti-log">
            <thead><tr><th>{T('编号')}</th><th>{T('编译什么')}</th><th>{T('级')}</th><th>{T('请求')}</th><th>{T('开始')}</th><th>{T('完成')}</th><th>{T('指令')}</th></tr></thead>
            <tbody>{tasks.map((task) => (
              <tr key={task.id} className={task.id === current ? 'current' : undefined}>
                <td>{task.id}</td><td>{taskName(task)}</td><td><Swatch part={task.level} />{task.level}</td><td>{moment(task.requested)}</td><td>{moment(task.started)}</td>
                <td>{!event && task.started !== undefined && (task.finished ?? Infinity) > run.time ? T('程序先结束') : moment(task.finished)}</td><td>{task.finished !== undefined && task.finished <= now ? (task.compiled?.size ?? '—') : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </Scroll>
      )}
      {!event && run.taskCount > run.tasks.length && <p className="ti-note">{T('没有列出来的编译：{#0}', run.taskCount - run.tasks.length)}</p>}
    </Card>
  );
}
function Compare({ analysis }: { analysis: TierAnalysis }) {
  const { runs, levels } = analysis;
  const longest = Math.max(...RUN_KINDS.map((kind) => runs[kind].time), 1);
  const base = runs.interp;
  return (
    <>
      <Card title={T('五种做法的总时间')}>
        <Scroll label={T('五种做法的总时间')}>
          <table className="loopopt-table ti-compare">
            <thead><tr><th>{T('做法')}</th><th>{T('总时间')}</th><th>{T('比只解释快几倍')}</th><th>{T('解释执行的字节码')}</th><th>{T('编译次数')}</th><th>{T('HotSpot 的选项')}</th></tr></thead>
            <tbody>{RUN_KINDS.map((kind) => {
              const run = runs[kind];
              return (
                <tr key={kind} className={kind === 'tiered' ? 'current' : undefined}>
                  <td>{runName(kind)}</td>
                  <td className="ti-bar"><span style={{ width: `${(run.time / longest) * 100}%` }} /><b>{number(run.time)}{run.limited && T('（到上限）')}</b></td>
                  <td>{run.limited || base.limited ? '—' : times(base.time / run.time)}</td><td>{number(run.steps[0])}</td><td>{run.taskCount}</td><td><code>{runOption(kind)}</code></td>
                </tr>
              );
            })}</tbody>
          </table>
        </Scroll>
      </Card>
      <Card title={T('每一级的代码有多快')}>
        <p>{T('从一开始就全用同一级的代码，编译也不花时间，做同样的事要多久：')}</p>
        <Scroll label={T('每一级的代码有多快')}>
          <table className="loopopt-table ti-compare">
            <thead><tr><th>{T('代码')}</th><th>{T('时间')}</th><th>{T('是 4 级的几倍')}</th><th>{T('执行的指令')}</th></tr></thead>
            <tbody>{levels.map(({ level, time, steps, limited }) => (
              <tr key={level}><td><Swatch part={level} />{levelName(level)}</td><td className="ti-bar"><span style={{ width: `${(time / Math.max(...levels.map((item) => item.time), 1)) * 100}%` }} /><b>{number(time)}{limited && T('（到上限）')}</b></td><td>{limited || levels[4].limited || !levels[4].time ? '—' : times(time / levels[4].time)}</td><td>{number(steps)}</td></tr>
            ))}</tbody>
          </table>
        </Scroll>
      </Card>
    </>
  );
}

export function TieredView({ analysis, step }: { analysis: TierAnalysis; step: number }) {
  const { frames, runs } = analysis;
  const at_ = Math.min(step, frames.length - 1);
  const frame = frames[at_];
  const run = runs.tiered;
  const event = frame.phase === 'event' ? frame.event : undefined;
  const now = event ? event.time : frame.phase === 'setup' ? 0 : run.time;
  const failed = frame.phase === 'complete' && run.error !== undefined;
  return (
    <div className="loopopt-view lcm-view pg-view ti-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong><span>{T('时刻 {#0}', number(now))}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {frame.phase === 'complete' && <Compare analysis={analysis} />}
      <TimeLine run={run} now={now} key={`line-${at_}`} />
      {frame.phase === 'setup' && <Rules analysis={analysis} />}
      {frame.phase !== 'setup' && <Methods event={event} end={run.end} analysis={analysis} />}
      {event && (event.kind === 'osr' || event.kind === 'back') && <Locals event={event} />}
      <Code analysis={analysis} frame={frame} key={`code-${at_}`} />
      {frame.phase !== 'setup' && <Log run={run} event={event} now={now} />}
      {frame.phase === 'complete' && (
        <Card title={T('程序的输出')}>
          {run.output.length ? <pre className="ti-output" tabIndex={0} aria-label={T('程序的输出')}>{run.output.map(String).join('\n')}</pre> : <p>{T('没有输出')}</p>}
          {run.error && <p className="ti-error">{run.error.message}</p>}
        </Card>
      )}
    </div>
  );
}
