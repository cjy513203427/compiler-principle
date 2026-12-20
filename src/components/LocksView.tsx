import type { Value } from '../compiler';
import {
  LOCK_VERSIONS,
  MAX_LOCK_EVENTS,
  atomicOps,
  fateText,
  isWrongLockVersion,
  lockStopText,
  lockVersionName,
  lockVersionOptions,
  type Action,
  type HeldHow,
  type LockAnalysis,
  type LockEvent,
  type LockEventKind,
  type LockFrame,
  type LockVerdict,
  type LockVersion,
  type SyncFate,
} from '../compiler/locks';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-locks.css';

const list = (items: string[]) => items.join(T('、')) || '—';
const outputText = (output: Value[]) => output.map(String).join(', ') || T('无');

function eventName(kind: LockEventKind) {
  switch (kind) {
    case 'wait':
      return T('等锁');
    case 'overlap':
      return T('两个线程同时在临界区里');
    case 'leak':
      return T('去错了锁');
    case 'lost':
      return T('丢失更新');
    case 'deadlock':
      return T('死锁');
  }
}

function phaseOf(frame: LockFrame, analysis: LockAnalysis) {
  if (frame.kind === 'blocks') return T('synchronized 块');
  if (frame.kind === 'complete') return T('对照');
  if (frame.kind === 'version') return lockVersionName(frame.version);
  return `${lockVersionName(frame.version)} · ${eventName(analysis.runs[frame.version].events[frame.event].kind)}`;
}

function verdictText(verdict: LockVerdict) {
  switch (verdict) {
    case 'same':
      return T('一致');
    case 'race':
      return T('输出一致，但互斥被打破');
    case 'different':
      return T('不一致');
    case 'unknown':
      return T('未判定');
  }
}

function analysisText(version: LockVersion) {
  const options = lockVersionOptions(version);
  if (options.analysis === 'none') return T('不分析，每个块都加锁');
  if (options.analysis === 'opaque') return T('逃逸分析，不看被调函数');
  if (options.spawnAsCall) return T('逃逸分析，把 spawn 当成普通调用');
  return T('实验 34 的逃逸分析，用函数摘要');
}

function heldText(how: HeldHow) {
  switch (how) {
    case 'real':
      return T('加了锁');
    case 'elided':
      return T('锁已去掉');
    case 'reuse':
      return T('沿用外面的锁');
  }
}

function VersionTable() {
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('六个版本怎样决定去掉哪些锁，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('版本')}</th><th>{T('看对象会不会被别的线程拿到')}</th><th>{T('形参指向的对象')}</th><th>{T('嵌套与相邻的块')}</th><th>{T('对不对')}</th></tr>
        </thead>
        <tbody>
          {LOCK_VERSIONS.map((version) => {
            const options = lockVersionOptions(version);
            return (
              <tr key={version}>
                <td>{lockVersionName(version)}</td>
                <td>{analysisText(version)}</td>
                <td>{options.analysis === 'none' ? '—' : options.params ? T('去看每个调用者') : T('留着锁')}</td>
                <td>{options.merge ? T('去掉重入，合并相邻') : '—'}</td>
                <td>{isWrongLockVersion(version) ? T('故意做错') : T('正确')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FateBadge({ fate }: { fate: SyncFate }) {
  return <span className={`locks-fate locks-fate-${fate}`}>{fateText(fate)}</span>;
}

/** Every block, what it may lock, and what each version does with it. */
function BlockTable({ analysis }: { analysis: LockAnalysis }) {
  const { program, blocks, objects, plans } = analysis;
  if (!blocks.length) return <p className="machines-meta">{T('没有 synchronized 块。')}</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每个 synchronized 块在六个版本里的处理，可横向滚动')}>
      <table className="loopopt-table locks-blocks">
        <thead>
          <tr>
            <th>{T('块')}</th>
            <th>{T('可能锁住的对象')}</th>
            {LOCK_VERSIONS.map((version) => <th key={version}>{lockVersionName(version)}</th>)}
          </tr>
        </thead>
        <tbody>
          {blocks.map((block) => (
            <tr key={block.id}>
              <td>
                <code>synchronized ({block.text})</code>
                <span className="locks-where">{T('{#0}，第 {#1}–{#2} 行', program.functions[block.fn].name, block.line, block.endLine)}</span>
              </td>
              <td>{list(objects[block.id] ?? [])}</td>
              {LOCK_VERSIONS.map((version) => <td key={version}><FateBadge fate={plans[version][block.id].fate} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One version: why each block keeps or loses its lock, and how often it ran. */
function DecisionTable({ analysis, version }: { analysis: LockAnalysis; version: LockVersion }) {
  const { program, blocks, plans, runs } = analysis;
  if (!blocks.length) return <p className="machines-meta">{T('没有 synchronized 块。')}</p>;
  const counts = runs[version].perSync;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('{#0}：每个块的处理和理由，可横向滚动', lockVersionName(version))}>
      <table className="loopopt-table locks-decisions">
        <thead>
          <tr><th>{T('块')}</th><th>{T('处理')}</th><th>{T('理由')}</th><th>{T('进入 / 加锁 / 解锁')}</th></tr>
        </thead>
        <tbody>
          {blocks.map((block) => {
            const decision = plans[version][block.id];
            const count = counts[block.id];
            return (
              <tr key={block.id}>
                <td>
                  <code>synchronized ({block.text})</code>
                  <span className="locks-where">{T('{#0}，第 {#1} 行', program.functions[block.fn].name, block.line)}</span>
                </td>
                <td><FateBadge fate={decision.fate} /></td>
                <td>
                  {decision.reasons.length > 1 ? (
                    <ul className="locks-reasons">{decision.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
                  ) : (
                    decision.reasons[0]
                  )}
                </td>
                <td>{count ? `${count.enters} / ${count.locks} / ${count.unlocks}` : '0 / 0 / 0'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ParamTable({ analysis, version }: { analysis: LockAnalysis; version: LockVersion }) {
  const rows = analysis.params[version];
  if (!rows?.length) return null;
  return (
    <>
      <h4>{T('形参指向的对象从哪里来')}</h4>
      <div className="table-scroll" tabIndex={0} aria-label={T('每个引用形参收到的对象是不是线程私有的，可横向滚动')}>
        <table className="loopopt-table locks-params">
          <thead>
            <tr><th>{T('形参')}</th><th>{T('线程私有？')}</th><th>{T('理由')}</th></tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.fn}.${row.name}`}>
                <td><code>{row.fn}({row.name})</code></td>
                <td>{row.uncalled ? T('没人调用') : row.local ? T('是') : T('不是')}</td>
                <td>{row.uncalled ? T('没有地方调用 {#0}', row.fn) : row.local ? T('每个调用者传进来的都是线程私有的对象') : row.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Timeline({ event }: { event: LockEvent }) {
  const row = (action: Action, index: number, className: string) => (
    <li key={`${className}-${index}`} className={className}>
      <code>{action.thread}</code>
      <span>{T('第 {#0} 行', action.line)}</span>
      <span>{action.text}</span>
    </li>
  );
  return (
    <>
      <h4>{T('这一刻前后')}</h4>
      <ol className="locks-timeline" aria-label={T('这一刻前后各线程做的事')}>
        {event.before.map((action, index) => row(action, index, event.before.length - 1 === index ? 'locks-now' : ''))}
        {event.after.map((action, index) => row(action, index, 'locks-after'))}
      </ol>
      {!event.before.length && !event.after.length && <p className="machines-meta">{T('还没有执行任何指令。')}</p>}
    </>
  );
}

function SnapshotView({ event }: { event: LockEvent }) {
  const { threads, objects } = event.snapshot;
  return (
    <>
      <div className="table-scroll" tabIndex={0} aria-label={T('每个线程在哪里、拿着哪些锁，可横向滚动')}>
        <table className="loopopt-table locks-threads">
          <thead>
            <tr><th>{T('线程')}</th><th>{T('执行到')}</th><th>{T('状态')}</th><th>{T('在哪些 synchronized 块里')}</th></tr>
          </thead>
          <tbody>
            {threads.map((thread) => (
              <tr key={thread.name} className={event.thread === thread.name ? 'current' : undefined}>
                <td><code>{thread.name}</code></td>
                <td>{thread.state === 'done' ? '—' : T('{#0}，第 {#1} 行', thread.fn, thread.line)}</td>
                <td>{thread.state === 'done' ? T('已经结束') : thread.state === 'waiting' ? T('等 {#0} 的锁', thread.waitingFor ?? '—') : T('运行中')}</td>
                <td>{list(thread.held.map((held) => T('{#0}（第 {#1} 行，{#2}）', held.object, held.line, heldText(held.how))))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {objects.length > 0 && (
        <div className="table-scroll" tabIndex={0} aria-label={T('对象的锁和字段，可横向滚动')}>
          <table className="loopopt-table locks-objects">
            <thead>
              <tr><th>{T('对象')}</th><th>{T('锁在谁手里')}</th><th>{T('字段')}</th><th>{T('等这把锁的线程')}</th></tr>
            </thead>
            <tbody>
              {objects.map((item) => (
                <tr key={item.name} className={event.object === item.name ? 'current' : undefined}>
                  <td><code>{item.name}</code></td>
                  <td>{item.owner ? (item.count > 1 ? T('{#0}（重入 {#1} 层）', item.owner, item.count) : item.owner) : T('没人拿着')}</td>
                  <td>{list(item.fields)}</td>
                  <td>{list(item.waiters)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function CompareTable({ analysis }: { analysis: LockAnalysis }) {
  const { runs, verdicts, sameOrder } = analysis;
  const rows: [string, (version: LockVersion) => string | number][] = [
    [T('进出 synchronized 块'), (version) => runs[version].enters],
    [T('加锁次数'), (version) => runs[version].locks],
    [T('解锁次数'), (version) => runs[version].unlocks],
    [T('其中重入'), (version) => runs[version].reentrant],
    [T('原子操作合计'), (version) => atomicOps(runs[version])],
    [T('省掉的加锁、解锁'), (version) => runs[version].elided],
    [T('线程等锁'), (version) => runs[version].waits],
    [T('执行的指令'), (version) => runs[version].steps],
    [T('指令的先后顺序'), (version) => (version === 'keep' ? '—' : sameOrder[version] ? T('相同') : T('不同'))],
    [T('同时在临界区里'), (version) => runs[version].overlaps.length],
    [T('丢失更新'), (version) => runs[version].lost.length],
    [T('输出'), (version) => outputText(runs[version].output)],
    [T('停止状态'), (version) => lockStopText(runs[version])],
    [T('与照写加锁对照'), (version) => (version === 'keep' ? '—' : verdictText(verdicts[version]))],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('六个版本的执行对照，可横向滚动')}>
      <table className="loopopt-table locks-compare">
        <thead>
          <tr><th>{T('项目')}</th>{LOCK_VERSIONS.map((version) => <th key={version}>{lockVersionName(version)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>{LOCK_VERSIONS.map((version) => <td key={version}>{value(version)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The program; in a version, each synchronized line says what that version does with the lock. */
function SourceListing({ analysis, version, line }: { analysis: LockAnalysis; version?: LockVersion; line?: number }) {
  const byLine = new Map<number, string[]>();
  if (version) {
    for (const block of analysis.blocks) byLine.set(block.line, [...(byLine.get(block.line) ?? []), fateText(analysis.plans[version][block.id].fate)]);
  }
  return (
    <div className="code-rows loopopt-rows machines-rows locks-code" role="list" aria-label={version ? T('{#0}版本的程序', lockVersionName(version)) : T('程序')}>
      {analysis.program.source.split('\n').map((text, index) => {
        const notes = byLine.get(index + 1);
        return (
          <div key={index} role="listitem" className={`code-row ${line === index + 1 ? 'current' : ''}`} aria-current={line === index + 1 ? 'true' : undefined}>
            <span>{index + 1}</span>
            <code>{text || ' '}</code>
            {notes && <small className="machines-note">{T('这一版：{#0}', notes.join(' · '))}</small>}
          </div>
        );
      })}
    </div>
  );
}

export function LocksView({ analysis, step }: { analysis: LockAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { config, runs, verdicts } = analysis;
  const version = frame.kind === 'version' || frame.kind === 'event' ? frame.version : undefined;
  const event = frame.kind === 'event' ? runs[frame.version].events[frame.event] : undefined;
  // A lost update the version that keeps every lock also has is the program's own race; list it once.
  const ownRace = runs.keep.lost[0];
  const findings = LOCK_VERSIONS.flatMap((item) => {
    const run = runs[item];
    const lost = item !== 'keep' && run.lost[0] === ownRace ? [] : run.lost;
    return [...run.overlaps, ...run.leaks, ...lost].map((text) => `${lockVersionName(item)} · ${text}`);
  });
  const wrong = verdicts.spawnCall !== 'same' && verdicts.spawnCall !== 'unknown';
  return (
    <div className="loopopt-view locks-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>{T('{#0} 个 synchronized 块 · {#1} 个线程 · 每个线程连续执行 {#2} 条指令', analysis.blocks.length, runs.keep.threads, config.quantum)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'blocks' && (
        <section className="loopopt-card" aria-label={T('synchronized 块')}>
          <h3>{T('六个版本')}</h3>
          <VersionTable />
          <h4>{T('每个块在各版本里的处理')}</h4>
          <BlockTable analysis={analysis} />
          <p className="figure-caption">{T('「可能锁住的对象」来自实验 34 的逃逸分析：对象用它在哪一行 new 出来称呼；形参指向的对象，要看调用者传进来什么。')}</p>
        </section>
      )}

      {frame.kind === 'version' && (
        <section className="loopopt-card" aria-label={T('每个块的处理')}>
          <h3>{T('{#0}：每个块的处理', lockVersionName(frame.version))}</h3>
          <DecisionTable analysis={analysis} version={frame.version} />
          <ParamTable analysis={analysis} version={frame.version} />
          {runs[frame.version].eventsTruncated && <p className="figure-caption">{T('回放最多显示 {#0} 个事件；对照表仍按整次执行统计。', MAX_LOCK_EVENTS)}</p>}
        </section>
      )}

      {frame.kind === 'event' && event && (
        <section className="loopopt-card" aria-label={T('这一刻的线程和锁')}>
          <h3>{T('这一刻的线程和锁')}</h3>
          <SnapshotView event={event} />
          <Timeline event={event} />
        </section>
      )}

      {frame.kind === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('六个版本的对照')}>
          <h3>
            {correctFailed(analysis)
              ? T('发现行为差异')
              : wrong
                ? T('正确的版本与照写加锁的执行一致；故意做错的版本打破了互斥')
                : T('各个版本的输出、报错和返回值都与照写加锁的执行一致')}
          </h3>
          <CompareTable analysis={analysis} />
          <h4>{T('每个块在各版本里的处理')}</h4>
          <BlockTable analysis={analysis} />
          <h4>{T('互斥的核对')}</h4>
          {findings.length ? (
            <ul className="locks-findings">
              {findings.map((item, index) => <li key={index}>{item}</li>)}
            </ul>
          ) : (
            <p className="machines-meta">{T('执行时一直记着每个线程在哪些块里、读写了哪些字段：没有两个线程同时在同一个对象的临界区里，也没有更新被覆盖。')}</p>
          )}
          {ownRace && <p className="figure-caption">{T('照写加锁的执行也丢了更新：程序在 synchronized 块外面读写了别的线程也在改的字段，这是程序本身的数据竞争，和去不去锁无关。')}</p>}
        </section>
      )}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{version ? T('{#0}版本的程序', lockVersionName(version)) : T('程序')}</h3>
        <SourceListing analysis={analysis} version={version} line={event?.line || undefined} />
      </section>
    </div>
  );
}

/** A correct version behaving differently would mean the page itself is wrong. */
function correctFailed(analysis: LockAnalysis) {
  return LOCK_VERSIONS.some((version) => !isWrongLockVersion(version) && analysis.verdicts[version] !== 'same' && analysis.verdicts[version] !== 'unknown');
}
