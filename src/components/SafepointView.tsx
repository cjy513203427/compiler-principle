import {
  MAX_EVENTS,
  SP_VERSIONS,
  addrText,
  entryText,
  insText,
  mapOf,
  pointsOf,
  stopText,
  verdictText,
  versionName,
  type SafePoint,
  type SafepointAnalysis,
  type SpEvent,
  type SpFrame,
  type SpVersion,
} from '../compiler/safepoint';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-safepoint.css';

const outputText = (output: (number | boolean)[]) => output.map(String).join(', ') || T('无');

function phaseOf(frame: SpFrame, analysis: SafepointAnalysis) {
  if (frame.kind === 'code') return T('降低以后的指令');
  if (frame.kind === 'compare') return T('五个版本对照');
  if (frame.kind === 'version') return T('版本 · {#0}', versionName(frame.version));
  const event = analysis.runs[frame.version].events[frame.event];
  return event.gc !== undefined
    ? T('{#0} · 第 {#1} 次收集', versionName(frame.version), event.gc)
    : T('{#0} · 第 {#1} 行', versionName(frame.version), event.line);
}

function kindText(sp: SafePoint) {
  switch (sp.kind) {
    case 'new':
      return T('申请对象 {#0}', sp.text);
    case 'call':
      return T('调用 {#0}', sp.text);
    case 'loop':
      return T('回边轮询');
    case 'entry':
      return T('入口轮询');
  }
}

function mapText(analysis: SafepointAnalysis, sp: SafePoint, version: SpVersion) {
  const fn = analysis.functions[sp.fn];
  const entries = mapOf(sp, version);
  return entries.length ? entries.map((entry) => entryText(fn, entry)).join(T('、')) : T('空');
}

/** The program with the safepoints of one version, and their stack maps, under each line. */
function Listing({ analysis, version, line }: { analysis: SafepointAnalysis; version: SpVersion; line: number }) {
  const byLine = new Map<number, SafePoint[]>();
  for (const sp of pointsOf(analysis, version)) byLine.set(sp.line, [...(byLine.get(sp.line) ?? []), sp]);
  return (
    <div className="code-rows loopopt-rows machines-rows sp-code" role="list" aria-label={T('程序与安全点')}>
      {analysis.program.source.split('\n').map((text, index) => {
        const own = byLine.get(index + 1) ?? [];
        return (
          <div
            key={index}
            role="listitem"
            className={`code-row ${index + 1 === line ? 'current' : ''}`}
            aria-current={index + 1 === line ? 'true' : undefined}
          >
            <span>{index + 1}</span>
            <code>{text || ' '}</code>
            {own.length > 0 && (
              <ul className="sp-chips" aria-label={T('第 {#0} 行的安全点', index + 1)}>
                {own.map((sp) => (
                  <li key={sp.id} className={`sp-chip sp-${sp.kind}`}>
                    <span className="sp-kind">{kindText(sp)}</span>
                    <small className="sp-map">{T('栈图：{#0}', mapText(analysis, sp, version))}</small>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CodeCard({ analysis }: { analysis: SafepointAnalysis }) {
  const { functions, points, program } = analysis;
  return (
    <section className="loopopt-card" aria-label={T('降低以后的指令')}>
      <h3>{T('降低以后的指令与每个安全点的栈图')}</h3>
      {functions.map((fn) => (
        <div key={fn.fn} className="sp-function">
          <h4><code>{fn.name}</code></h4>
          <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的指令，可横向滚动', fn.name)}>
            <table className="loopopt-table sp-table sp-ins">
              <thead>
                <tr><th>#</th><th>{T('行')}</th><th>{T('指令')}</th><th>{T('安全点')}</th><th>{T('栈图（按作用域）')}</th><th>{T('栈图（只记活着的）')}</th></tr>
              </thead>
              <tbody>
                {fn.code.map((ins, pc) => {
                  const sp = 'point' in ins ? points[ins.point] : undefined;
                  return (
                    <tr key={pc} className={sp ? 'sp-point' : ins.op === 'addr' ? 'sp-addr' : undefined}>
                      <td>{pc}</td>
                      <td>{ins.line}</td>
                      <td><code>{insText(fn, ins, program)}</code></td>
                      <td>{sp ? kindText(sp) : ''}</td>
                      <td>{sp ? mapText(analysis, sp, 'poll') : ''}</td>
                      <td>{sp ? mapText(analysis, sp, 'live') : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <p className="figure-caption">
        {T('t1、t2… 是临时值；t = p + 24 这样的指令算出字段地址。轮询只在第二版起生效，第一版和“随时停下”只在申请对象处停；调用处的栈图给停在被调函数里时外面这一帧用。')}
      </p>
    </section>
  );
}

function VersionCard({ analysis, version }: { analysis: SafepointAnalysis; version: SpVersion }) {
  const run = analysis.runs[version];
  const stats = analysis.stats[version];
  const requests = analysis.config.every > 0;
  return (
    <section className="loopopt-card" aria-label={T('这一版的安全点')}>
      <h3>{T('{#0}：安全点和执行结果', versionName(version))}</h3>
      <dl className="sp-pairs">
        <dt>{T('可以停的地方')}</dt>
        <dd>
          {version === 'anywhere'
            ? T('任何一条指令；只有申请对象和调用处有栈图')
            : T('{#0} 处：{#1} 处申请对象，{#2} 处轮询', stats.stops, stats.stops - stats.polls, stats.polls)}
        </dd>
        <dt>{T('栈图')}</dt>
        <dd>{T('{#0} 张（含 {#1} 个调用点），一共 {#2} 项', stats.maps, stats.maps - stats.stops, stats.entries)}</dd>
        <dt>{T('收集')}</dt>
        <dd>{T('{#0} 次：堆满 {#1} 次，别的线程请求 {#2} 次', run.collections, run.full, run.requested)}</dd>
        <dt>{T('等待')}</dt>
        <dd>
          {!requests
            ? T('没有别的线程请求收集')
            : run.unserved !== undefined && run.unserved >= run.maxWait
              ? T('最长 {#0} 条指令（到程序结束也没停下），轮询检查 {#1} 次', run.maxWait, run.polls)
              : T('最长 {#0} 条指令，轮询检查 {#1} 次', run.maxWait, run.polls)}
        </dd>
        <dt>{T('搬动')}</dt>
        <dd>{T('搬动 {#0} 次对象，回收 {#1} 个，改了 {#2} 个位置（字段地址 {#3} 个）', run.copied, run.freed, run.updated, run.derived)}</dd>
        <dt>{T('运行结果')}</dt>
        <dd>{T('输出 {#0} · {#1}', outputText(run.output), stopText(run))}</dd>
        <dt>{T('判定')}</dt>
        <dd className={`sp-verdict sp-${analysis.verdicts[version]}`}>{verdictText(analysis.verdicts[version])}</dd>
      </dl>
    </section>
  );
}

function HeapTable({ event }: { event: SpEvent }) {
  return (
    <>
      {event.heap.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('堆里的对象，可横向滚动')}>
          <table className="loopopt-table sp-table">
            <thead>
              <tr><th>{T('对象')}</th><th>{T('地址')}</th><th>{T('字节')}</th><th>{T('字段指向')}</th></tr>
            </thead>
            <tbody>
              {event.heap.map((item) => (
                <tr key={item.label}>
                  <td><code>{item.label}</code></td>
                  <td><code>{addrText(item.addr)}</code></td>
                  <td>{item.bytes}</td>
                  <td>{item.refs.join(T('、')) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('堆里没有对象。')}</p>
      )}
      {event.more > 0 && <p className="figure-caption">{T('另有 {#0} 个对象没有列出。', event.more)}</p>}
      <p className="figure-caption">{T('堆的这一半已用 {#0} 字节。', event.used)}</p>
    </>
  );
}

function EventCard({ event }: { event: SpEvent }) {
  if (event.kind !== 'gc')
    return (
      <section className="loopopt-card" aria-label={T('这时的堆')}>
        <h3>{T('这时的堆')}</h3>
        <HeapTable event={event} />
      </section>
    );
  return (
    <>
      <section className="loopopt-card" aria-label={T('每一帧的栈图')}>
        <h3>{T('每一帧按栈图改了哪些位置')}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('每一帧的栈图，可横向滚动')}>
          <table className="loopopt-table sp-table sp-roots">
            <thead>
              <tr><th>{T('帧')}</th><th>{T('停在')}</th><th>{T('位置')}</th><th>{T('收集前')}</th><th>{T('收集后')}</th></tr>
            </thead>
            <tbody>
              {event.frames.flatMap((frame, depth) =>
                frame.roots.length
                  ? frame.roots.map((root, index) => (
                      <tr key={`${depth}:${index}`} className={root.missed ? 'sp-missed' : root.derived ? 'sp-derived' : undefined}>
                        <td>{index === 0 ? <code>{frame.fn}</code> : ''}</td>
                        <td>{index === 0 ? frame.where : ''}</td>
                        <td><code>{root.text}</code></td>
                        <td><code>{addrText(root.before)}</code></td>
                        <td>{root.missed ? T('没改：收集器不知道') : <code>{addrText(root.after)}</code>}</td>
                      </tr>
                    ))
                  : [
                      <tr key={`${depth}:none`}>
                        <td><code>{frame.fn}</code></td>
                        <td>{frame.where}</td>
                        <td colSpan={3}>{T('栈图里没有放着地址的位置')}</td>
                      </tr>,
                    ],
              )}
            </tbody>
          </table>
        </div>
        <p className="figure-caption">{T('最上面一行是最外层的 main，最下面是停下来的那一帧。全局变量也是根，每次都会改，这里没有列出。')}</p>
      </section>
      <section className="loopopt-card" aria-label={T('搬动和回收')}>
        <h3>{T('搬动和回收')}</h3>
        {event.moved.length > 0 && (
          <ul className="sp-list" aria-label={T('搬走的对象')}>
            {event.moved.map((item) => (
              <li key={item.label}><code>{item.label}</code> {addrText(item.from)} → {addrText(item.to)}</li>
            ))}
          </ul>
        )}
        <p className="machines-meta">{event.freed.length ? T('回收：{#0}', event.freed.join(T('、'))) : T('这次没有回收对象。')}</p>
        <HeapTable event={event} />
      </section>
    </>
  );
}

function ComparePanel({ analysis }: { analysis: SafepointAnalysis }) {
  const { runs, verdicts, reference, stats } = analysis;
  return (
    <section className="loopopt-card loopopt-equivalence" aria-label={T('五个版本对照')}>
      <h3>{T('五个版本对照')}</h3>
      <p className="machines-meta">{T('从不收集、堆不限大小执行一遍：输出 {#0} · {#1}', outputText(reference.output), stopText(reference))}</p>
      <div className="table-scroll" tabIndex={0} aria-label={T('五个版本的安全点与收集，可横向滚动')}>
        <table className="loopopt-table sp-table sp-compare">
          <thead>
            <tr>
              <th>{T('版本')}</th><th>{T('可以停的地方')}</th><th>{T('栈图项数')}</th><th>{T('轮询检查')}</th><th>{T('收集')}</th><th>{T('搬动对象')}</th><th>{T('最长等待')}</th><th>{T('判定')}</th>
            </tr>
          </thead>
          <tbody>
            {SP_VERSIONS.map((version) => (
              <tr key={version} className={verdicts[version] === 'broken' || verdicts[version] === 'different' || verdicts[version] === 'oom' ? 'sp-bad' : undefined}>
                <td>{versionName(version)}</td>
                <td>{version === 'anywhere' ? T('每条指令') : stats[version].stops}</td>
                <td>{stats[version].entries}</td>
                <td>{runs[version].polls}</td>
                <td>{runs[version].collections}</td>
                <td>{runs[version].copied}</td>
                <td>{analysis.config.every > 0 ? runs[version].maxWait : '—'}</td>
                <td>{verdictText(verdicts[version])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">
        {T('等待按指令条数算：从别的线程请求收集，到这个线程停下；轮询本身不算指令。搬动对象把每次收集搬的个数加起来。')}
      </p>
    </section>
  );
}

export function SafepointView({ analysis, step }: { analysis: SafepointAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, runs, config } = analysis;
  const event = frame.kind === 'event' ? runs[frame.version].events[frame.event] : undefined;
  const version: SpVersion = frame.kind === 'compare' || frame.kind === 'code' ? 'live' : frame.version;
  const truncated = frame.kind === 'event' && runs[frame.version].eventsTruncated && frame.event === runs[frame.version].events.length - 1;
  return (
    <div className="loopopt-view safepoint-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>
          {config.every > 0
            ? T('{#0} 个函数 · 堆的一半 {#1} 字节 · 最长等待 {#2} → {#3} 条指令', program.functions.length, config.size, runs.alloc.maxWait, runs.live.maxWait)
            : T('{#0} 个函数 · 堆的一半 {#1} 字节 · 没有别的线程请求收集', program.functions.length, config.size)}
        </span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'code' && <CodeCard analysis={analysis} />}
      {frame.kind === 'version' && <VersionCard analysis={analysis} version={frame.version} />}
      {event && <EventCard event={event} />}
      {truncated && <p className="figure-caption">{T('回放只记录这一版的前 {#0} 次收集；对照表仍按完整的执行。', MAX_EVENTS)}</p>}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}

      {frame.kind !== 'code' && (
        <section className="loopopt-card" aria-label={T('程序')}>
          <h3>{frame.kind === 'compare' ? T('程序 · 栈图只记活着的引用') : T('程序 · {#0}', versionName(version))}</h3>
          <Listing analysis={analysis} version={version} line={event?.line ?? 0} />
        </section>
      )}
    </div>
  );
}
