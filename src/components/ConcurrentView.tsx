import type { Value } from '../compiler';
import {
  BLACK,
  CONC_VERSIONS,
  GREY,
  MAX_EVENTS,
  barrierLines,
  hasBarrier,
  isWrongVersion,
  maxPause,
  maxStackPause,
  pauseWork,
  stopText,
  versionName,
  versionOptions,
  type Color,
  type ConcAnalysis,
  type ConcEvent,
  type ConcEventKind,
  type ConcFrame,
  type ConcRun,
  type ConcVersion,
  type PauseKind,
  type Verdict,
} from '../compiler/concurrent';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-gengc.css';
import '../styles-concurrent.css';

const list = (items: string[]) => items.join(T('、')) || '—';
const outputText = (output: Value[]) => output.map(String).join(', ') || T('无');

function eventName(kind: ConcEventKind) {
  switch (kind) {
    case 'start':
      return T('开始标记');
    case 'stack':
      return T('扫一个栈');
    case 'shade':
      return T('写屏障');
    case 'unshaded':
      return T('没被涂灰');
    case 'finish':
      return T('结束标记');
    case 'broken':
      return T('收错了对象');
    case 'emergency':
      return T('来不及，一次做完');
    case 'stw':
      return T('整轮一次做完');
    case 'oom':
      return T('内存不够');
  }
}

function phaseOf(frame: ConcFrame, analysis: ConcAnalysis) {
  if (frame.kind === 'threads') return T('线程与指令');
  if (frame.kind === 'complete') return T('对照');
  if (frame.kind === 'version') return versionName(frame.version);
  return `${versionName(frame.version)} · ${eventName(analysis.runs[frame.version].events[frame.event].kind)}`;
}

function verdictText(verdict: Verdict) {
  switch (verdict) {
    case 'same':
      return T('一致');
    case 'different':
      return T('不一致');
    case 'unknown':
      return T('未判定');
    case 'broken':
      return T('收错了对象');
    case 'oom':
      return T('内存不够');
  }
}

function pauseName(kind: PauseKind) {
  switch (kind) {
    case 'stw':
      return T('整轮一次做完');
    case 'start':
      return T('开始标记');
    case 'finish':
      return T('结束标记');
    case 'emergency':
      return T('来不及，一次做完');
  }
}

function colorText(color: Color) {
  return color === BLACK ? T('黑') : color === GREY ? T('灰') : T('白');
}

function barrierText(version: ConcVersion) {
  const { insertion, deletion } = versionOptions(version);
  if (insertion === 'grey') return T('删除屏障；栈还没扫时也做插入屏障');
  if (insertion === 'always') return T('插入屏障：涂灰写进去的对象');
  if (deletion) return T('删除屏障：涂灰被覆盖的对象');
  return T('没有');
}

function stackText(version: ConcVersion) {
  const options = versionOptions(version);
  if (!options.concurrent) return T('停下所有线程，和堆一起标记');
  if (options.stacksAtStart) return T('开始的停顿里扫完全部栈');
  return options.rescan ? T('一个一个扫，结束时停下所有线程重扫') : T('一个一个扫，每次只停一个线程');
}

const MAX_PAUSES = 40;

function PauseList({ run }: { run: ConcRun }) {
  if (!run.pauses.length && !run.stackPauses.length) return <p className="machines-meta">{T('一次也没有停下来收集。')}</p>;
  return (
    <>
      {run.pauses.length > 0 && (
        <ol className="gengc-pauses" aria-label={T('停下所有线程的每次停顿')}>
          {run.pauses.slice(0, MAX_PAUSES).map((pause, index) => (
            <li key={index} className={`gengc-pause gengc-pause-${pause.kind}`}>
              <span>{pauseName(pause.kind)}</span>
              <b>{pause.work}</b>
            </li>
          ))}
        </ol>
      )}
      {run.pauses.length > MAX_PAUSES && <p className="figure-caption">{T('只列出前 {#0} 次，一共停了 {#1} 次。', MAX_PAUSES, run.pauses.length)}</p>}
      {run.stackPauses.length > 0 && (
        <ol className="gengc-pauses" aria-label={T('只停一个线程扫栈的每次停顿')}>
          {run.stackPauses.slice(0, MAX_PAUSES).map((pause, index) => (
            <li key={index} className="gengc-pause concurrent-pause-stack">
              <span>{T('扫 {#0} 的栈', pause.thread)}</span>
              <b>{pause.work}</b>
            </li>
          ))}
        </ol>
      )}
      {run.stackPauses.length > MAX_PAUSES && <p className="figure-caption">{T('只列出前 {#0} 次扫栈，一共扫了 {#1} 次。', MAX_PAUSES, run.stackPauses.length)}</p>}
    </>
  );
}

function VersionTable() {
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('七个版本的写屏障和扫栈方式，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('版本')}</th><th>{T('写屏障')}</th><th>{T('栈怎样扫')}</th><th>{T('对不对')}</th></tr>
        </thead>
        <tbody>
          {CONC_VERSIONS.map((version) => (
            <tr key={version}>
              <td>{versionName(version)}</td>
              <td>{barrierText(version)}</td>
              <td>{stackText(version)}</td>
              <td>{isWrongVersion(version) ? T('故意做错') : T('正确')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FunctionTable({ analysis }: { analysis: ConcAnalysis }) {
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每个函数降低以后的指令，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('函数')}</th><th>{T('指令')}</th><th>{T('栈帧里的格子')}</th><th>{T('要加写屏障的行')}</th></tr>
        </thead>
        <tbody>
          {analysis.functions.map((fn) => (
            <tr key={fn.fn}>
              <td><code>{fn.name}</code></td>
              <td>{fn.code.length}</td>
              <td>{T('{#0} 个变量 + {#1} 个临时值', fn.vars, fn.slots.length - fn.vars)}</td>
              <td>{list(barrierLines(fn).map(String))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SnapshotView({ analysis, event }: { analysis: ConcAnalysis; event: ConcEvent }) {
  const { config } = analysis;
  const snapshot = event.snapshot;
  const name = (id: number) => snapshot.names[id] ?? `#${id}`;
  const live = snapshot.threads.filter((thread) => !thread.done);
  return (
    <>
      <h4>{T('线程和它们的栈')}</h4>
      <div className="table-scroll" tabIndex={0} aria-label={T('每个线程的栈和栈上的引用，可横向滚动')}>
        <table className="loopopt-table concurrent-threads">
          <thead>
            <tr><th>{T('线程')}</th><th>{T('执行到')}</th><th>{T('栈')}</th><th>{T('栈上的引用')}</th></tr>
          </thead>
          <tbody>
            {snapshot.threads.map((thread) => (
              <tr key={thread.name} className={event.thread === thread.name ? 'current' : undefined}>
                <td><code>{thread.name}</code></td>
                <td>{thread.done ? T('已经结束') : T('{#0}，第 {#1} 行', thread.fn, thread.line)}</td>
                <td>
                  {thread.stack ? (
                    <span className={`gengc-color gengc-color-${thread.stack === 'black' ? BLACK : GREY}`}>{thread.stack === 'black' ? T('已扫') : T('没扫')}</span>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {thread.done
                    ? '—'
                    : list(
                        thread.frames.flatMap((frame) =>
                          frame.slots.map((slot) => `${slot.text ? T('{#0}.{#1}（{#2}）', frame.fn, slot.name, slot.text) : `${frame.fn}.${slot.name}`} → ${name(slot.target)}`),
                        ),
                      )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!live.length && <p className="machines-meta">{T('所有线程都结束了。')}</p>}
      <h4>{T('堆（用了 {#0}/{#1} 字节）', snapshot.used, config.size)}</h4>
      {snapshot.objects.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('堆里的对象和颜色，可横向滚动')}>
          <table className="loopopt-table gengc-objects">
            <thead>
              <tr><th>{T('对象')}</th><th>{T('字节')}</th><th>{T('颜色')}</th><th>{T('字段指向')}</th></tr>
            </thead>
            <tbody>
              {snapshot.objects.map((item) => (
                <tr key={item.id} className={event.touched.includes(item.id) ? 'current' : undefined}>
                  <td><code>{name(item.id)}</code></td>
                  <td>{item.bytes}</td>
                  <td><span className={`gengc-color gengc-color-${item.color}`}>{colorText(item.color)}</span></td>
                  <td>{list(item.refs.map((ref) => `${ref.field} → ${name(ref.target)}`))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('空的。')}</p>
      )}
      {snapshot.more > 0 && <p className="figure-caption">{T('还有 {#0} 个对象没有列出。', snapshot.more)}</p>}
      <p className="machines-meta">{T('全局变量：{#0}', list(snapshot.globals.map((item) => `${item.name} → ${name(item.target)}`)))}</p>
      {snapshot.marking && <p className="machines-meta">{T('灰色对象（待处理，先进先出）：{#0}', list(snapshot.grey.map(name)))}</p>}
      {event.freed.length > 0 && <p className="machines-meta">{T('这一步回收：{#0}', list(event.freed))}</p>}
    </>
  );
}

function CompareTable({ analysis }: { analysis: ConcAnalysis }) {
  const { runs, verdicts, reference } = analysis;
  const rows: [string, (version: ConcVersion) => string | number][] = [
    [T('收集轮数'), (version) => runs[version].cycles],
    [T('停下所有线程'), (version) => runs[version].pauses.length],
    [T('最长一次停顿'), (version) => maxPause(runs[version])],
    [T('停顿合计'), (version) => pauseWork(runs[version])],
    [T('只停一个线程扫栈'), (version) => (runs[version].stackPauses.length ? T('{#0} 次，最长 {#1}', runs[version].stackPauses.length, maxStackPause(runs[version])) : '—')],
    [T('线程运行时处理的灰色对象'), (version) => runs[version].concurrentWork],
    [T('写屏障执行 / 涂灰'), (version) => (hasBarrier(version) ? `${runs[version].barrierRuns} / ${runs[version].barrierShades}` : '—')],
    [T('没被涂灰的危险写入'), (version) => runs[version].unshaded],
    [T('浮动垃圾'), (version) => runs[version].floating],
    [T('最多用了多少字节'), (version) => runs[version].peak],
    [T('输出'), (version) => outputText(runs[version].output)],
    [T('停止状态'), (version) => stopText(runs[version])],
    [T('与不收集的执行对照'), (version) => verdictText(verdicts[version])],
  ];
  return (
    <>
      <div className="table-scroll" tabIndex={0} aria-label={T('七个版本的执行对照，可横向滚动')}>
        <table className="loopopt-table concurrent-compare">
          <thead>
            <tr><th>{T('项目')}</th>{CONC_VERSIONS.map((version) => <th key={version}>{versionName(version)}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}><td>{label}</td>{CONC_VERSIONS.map((version) => <td key={version}>{value(version)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">
        {T('不收集的那次执行：{#0} 个线程，申请 {#1} 个对象、{#2} 字节，输出 {#3}；{#4}。停下所有线程时，看一个全局变量或栈上的一个引用、处理一个灰色对象，各算 1 份；只停一个线程扫栈另外列出。', reference.threads, reference.allocations, reference.allocatedBytes, outputText(reference.output), stopText(reference))}
      </p>
    </>
  );
}

function SourceListing({ analysis, line }: { analysis: ConcAnalysis; line?: number }) {
  return (
    <div className="code-rows loopopt-rows machines-rows gengc-code" role="list" aria-label={T('程序')}>
      {analysis.program.source.split('\n').map((text, index) => (
        <div key={index} role="listitem" className={`code-row ${line === index + 1 ? 'current' : ''}`}>
          <span>{index + 1}</span>
          <code>{text || ' '}</code>
        </div>
      ))}
    </div>
  );
}

export function ConcurrentView({ analysis, step }: { analysis: ConcAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { config, runs, verdicts } = analysis;
  const event = frame.kind === 'event' ? runs[frame.version].events[frame.event] : undefined;
  const broken = CONC_VERSIONS.filter((version) => verdicts[version] === 'broken');
  const violations = CONC_VERSIONS.flatMap((version) => runs[version].violations.map((item) => `${versionName(version)} · ${item}`));
  const different = CONC_VERSIONS.some((version) => verdicts[version] === 'different');
  return (
    <div className="loopopt-view concurrent-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>{T('堆 {#0} 字节 · 用到 {#1}% 开始标记 · 每 {#2} 条指令收集器做一份工作 · 每个线程连续执行 {#3} 条', config.size, config.trigger, config.every, config.quantum)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'threads' && (
        <section className="loopopt-card" aria-label={T('线程与指令')}>
          <h3>{T('七个版本')}</h3>
          <VersionTable />
          <h4>{T('降低成指令')}</h4>
          <FunctionTable analysis={analysis} />
        </section>
      )}

      {frame.kind === 'version' && (
        <section className="loopopt-card" aria-label={T('每次停顿')}>
          <h3>{T('{#0}：每次停顿的工作量', versionName(frame.version))}</h3>
          <p className="machines-meta">{T('写屏障：{#0}。栈：{#1}。', barrierText(frame.version), stackText(frame.version))}</p>
          <PauseList run={runs[frame.version]} />
          {runs[frame.version].eventsTruncated && <p className="figure-caption">{T('回放最多显示 {#0} 个事件；对照表仍按整次执行统计。', MAX_EVENTS)}</p>}
        </section>
      )}

      {frame.kind === 'event' && event && (
        <section className="loopopt-card" aria-label={T('这一刻的线程和堆')}>
          <h3>{T('这一刻的线程和堆')}</h3>
          <SnapshotView analysis={analysis} event={event} />
        </section>
      )}

      {frame.kind === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('七个版本的对照')}>
          <h3>
            {different
              ? T('发现行为差异')
              : broken.length
                ? T('正确的版本与不收集的执行一致；故意做错的版本收错了对象')
                : T('各个版本的输出、报错和返回值都与不收集的执行一致')}
          </h3>
          <CompareTable analysis={analysis} />
          <h4>{T('每个版本的每次停顿')}</h4>
          {CONC_VERSIONS.map((version) => (
            <div key={version} className="gengc-pause-row">
              <h5>{versionName(version)}</h5>
              <PauseList run={runs[version]} />
            </div>
          ))}
          <h4>{T('回收前的核对')}</h4>
          {violations.length ? (
            <>
              <p className="machines-meta">{T('核对发现正确的版本回收了程序还拿得到的对象，说明本页的收集器有错误。下面是核对时记录的原文：')}</p>
              <ul className="gengc-violations">
                {violations.map((item, index) => <li key={index}><code>{item}</code></li>)}
              </ul>
            </>
          ) : (
            <p className="machines-meta">
              {CONC_VERSIONS.every((version) => runs[version].audited)
                ? T('每轮清除之前，都独立地从全局变量和所有线程的栈出发算了一遍可达性：四个正确的版本从没回收过程序还拿得到的对象。')
                : T('程序太大，只核对了一部分回收。')}
            </p>
          )}
        </section>
      )}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{T('程序')}</h3>
        <SourceListing analysis={analysis} line={event?.line || undefined} />
      </section>
    </div>
  );
}
