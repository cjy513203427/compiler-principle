import type { Value } from '../compiler';
import {
  BLACK,
  COLLECTORS,
  GRAY,
  collectorName,
  maxPause,
  objectName,
  pauseWork,
  stopText,
  type CollectorKind,
  type Color,
  type GcEvent,
  type GcRun,
  type GenGcAnalysis,
  type GenGcFrame,
  type PauseKind,
  type Snapshot,
  type SnapshotObject,
  type Verdict,
} from '../compiler/gengc';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-gengc.css';

const list = (items: string[]) => items.join(T('、')) || '—';
const outputText = (output: Value[]) => output.map(String).join(', ') || T('无');

function phaseOf(frame: GenGcFrame) {
  if (frame.kind === 'layout') return T('内存布局');
  if (frame.kind === 'complete') return T('对照');
  return collectorName(frame.collector);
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
    case 'full':
      return T('整堆');
    case 'minor':
      return T('新生代');
    case 'major':
      return T('老年代');
    case 'start':
      return T('开始标记');
    case 'slice':
      return T('一段标记');
    case 'finish':
      return T('结束标记');
    case 'emergency':
      return T('来不及，一次做完');
    case 'stw':
      return T('整轮一次做完');
  }
}

function colorText(color: Color) {
  return color === BLACK ? T('黑') : color === GRAY ? T('灰') : T('白');
}

function collectionsText(run: GcRun, kind: CollectorKind) {
  if (kind === 'gen' || kind === 'genNoBarrier') return T('新生代 {#0} 次，老年代 {#1} 次', run.minor, run.major);
  if (kind === 'full') return T('{#0} 次', run.cycles);
  return T('{#0} 轮', run.cycles);
}

const MAX_PAUSES = 40;

function PauseList({ run }: { run: GcRun }) {
  if (!run.pauses.length) return <p className="machines-meta">{T('一次也没有停下来收集。')}</p>;
  return (
    <>
      <ol className="gengc-pauses" aria-label={T('每次停顿的工作量')}>
        {run.pauses.slice(0, MAX_PAUSES).map((pause, index) => (
          <li key={index} className={`gengc-pause gengc-pause-${pause.kind}`}>
            <span>{pauseName(pause.kind)}</span>
            <b>{pause.work}</b>
          </li>
        ))}
      </ol>
      {run.pauses.length > MAX_PAUSES && <p className="figure-caption">{T('只列出前 {#0} 次，一共停了 {#1} 次。', MAX_PAUSES, run.pauses.length)}</p>}
    </>
  );
}

function ClassTable({ analysis }: { analysis: GenGcAnalysis }) {
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每个类的对象大小，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('类')}</th><th>{T('字段')}</th><th>{T('一个对象占多少字节')}</th></tr>
        </thead>
        <tbody>
          {analysis.program.classes.map((cls) => (
            <tr key={cls.id}>
              <td><code>{cls.name}</code></td>
              <td>{list(cls.fields.map((field) => `${field.type} ${field.name}`))}</td>
              <td>{cls.bytes}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SpaceTable({ analysis }: { analysis: GenGcAnalysis }) {
  const { config, total } = analysis;
  const rows: [string, string, string][] = [
    [collectorName('full'), T('整个堆 {#0} 字节', total), T('放不下时停下程序，标记，再把每个对象看一遍')],
    [collectorName('gen'), T('新生代 2 × {#0} 字节，老年代 {#1} 字节', config.young, config.old), T('熬过 {#0} 次新生代收集就晋升', config.age)],
    [collectorName('inc'), T('整个堆 {#0} 字节', total), T('用过一半开始标记，每次申请对象处理 {#0} 个灰色对象', config.step)],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('三种做法怎样用这块内存，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('做法')}</th><th>{T('内存')}</th><th>{T('什么时候收集')}</th></tr>
        </thead>
        <tbody>
          {rows.map(([name, space, when]) => (
            <tr key={name}><td>{name}</td><td>{space}</td><td>{when}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ObjectTable({ analysis, objects, touched, incremental, label }: { analysis: GenGcAnalysis; objects: SnapshotObject[]; touched: number[]; incremental: boolean; label: string }) {
  const { program } = analysis;
  const name = (id: number, cls: number) => objectName(program, cls, id);
  const clsOf = new Map(objects.map((item) => [item.id, item.cls]));
  if (!objects.length) return <p className="machines-meta">{T('空的。')}</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={label}>
      <table className="loopopt-table gengc-objects">
        <thead>
          <tr>
            <th>{T('对象')}</th>
            <th>{T('第几行创建')}</th>
            <th>{T('字节')}</th>
            <th>{incremental ? T('颜色') : T('年龄')}</th>
            <th>{T('字段指向')}</th>
          </tr>
        </thead>
        <tbody>
          {objects.map((item) => (
            <tr key={item.id} className={touched.includes(item.id) ? 'current' : undefined}>
              <td><code>{name(item.id, item.cls)}</code></td>
              <td>{item.line}</td>
              <td>{item.bytes}</td>
              <td>{incremental ? <span className={`gengc-color gengc-color-${item.color}`}>{colorText(item.color)}</span> : item.age}</td>
              <td>{list(item.refs.map((ref) => `${ref.field} → ${clsOf.has(ref.target) ? name(ref.target, clsOf.get(ref.target)!) : `#${ref.target}`}`))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SnapshotView({ analysis, collector, event }: { analysis: GenGcAnalysis; collector: CollectorKind; event: GcEvent }) {
  const { program, config, total } = analysis;
  const snapshot: Snapshot = event.snapshot;
  const clsOf = new Map(snapshot.objects.map((item) => [item.id, item.cls]));
  const name = (id: number) => (clsOf.has(id) ? objectName(program, clsOf.get(id)!, id) : `#${id}`);
  const generational = collector === 'gen' || collector === 'genNoBarrier';
  return (
    <>
      {generational ? (
        <>
          <h4>{T('新生代（这一半用了 {#0}/{#1} 字节）', snapshot.youngUsed, config.young)}</h4>
          <ObjectTable analysis={analysis} objects={snapshot.objects.filter((item) => item.gen === 'young')} touched={event.touched} incremental={false} label={T('新生代的对象，可横向滚动')} />
          <h4>{T('老年代（用了 {#0}/{#1} 字节）', snapshot.oldUsed, config.old)}</h4>
          <ObjectTable analysis={analysis} objects={snapshot.objects.filter((item) => item.gen === 'old')} touched={event.touched} incremental={false} label={T('老年代的对象，可横向滚动')} />
          <p className="machines-meta">
            {collector === 'gen' ? T('记忆集：{#0}', list(snapshot.remembered.map(name))) : T('这一遍没有记忆集。')}
          </p>
        </>
      ) : (
        <>
          <h4>{T('堆（用了 {#0}/{#1} 字节）', snapshot.used, total)}</h4>
          <ObjectTable analysis={analysis} objects={snapshot.objects} touched={event.touched} incremental label={T('堆里的对象和颜色，可横向滚动')} />
          <p className="machines-meta">{T('灰色对象（待处理，先进先出）：{#0}', list(snapshot.gray.map(name)))}</p>
        </>
      )}
      <p className="machines-meta">{T('根：{#0}', list(snapshot.roots.map((root) => `${root.label} → ${name(root.target)}`)))}</p>
      {event.freed.length > 0 && <p className="machines-meta">{T('这一步回收：{#0}', list(event.freed))}</p>}
    </>
  );
}

function CompareTable({ analysis }: { analysis: GenGcAnalysis }) {
  const { runs, verdicts, reference } = analysis;
  const rows: [string, (kind: CollectorKind) => string | number][] = [
    [T('收集次数'), (kind) => collectionsText(runs[kind], kind)],
    [T('停顿次数'), (kind) => runs[kind].pauses.length],
    [T('最长一次停顿'), (kind) => maxPause(runs[kind])],
    [T('停顿合计'), (kind) => pauseWork(runs[kind])],
    [T('清除时看的对象（不停顿）'), (kind) => runs[kind].sweepWork],
    [T('复制 / 晋升的对象'), (kind) => `${runs[kind].copied} / ${runs[kind].promoted}`],
    [T('写屏障执行 / 起作用'), (kind) => `${runs[kind].barrierRuns} / ${runs[kind].barrierHits}`],
    [T('浮动垃圾'), (kind) => runs[kind].floating],
    [T('最多用了多少字节'), (kind) => runs[kind].peak],
    [T('输出'), (kind) => outputText(runs[kind].output)],
    [T('停止状态'), (kind) => stopText(runs[kind])],
    [T('与不收集的执行对照'), (kind) => verdictText(verdicts[kind])],
  ];
  return (
    <>
      <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的执行对照，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>{T('项目')}</th>{COLLECTORS.map((kind) => <th key={kind}>{collectorName(kind)}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}><td>{label}</td>{COLLECTORS.map((kind) => <td key={kind}>{value(kind)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">
        {T('不收集的那次执行：申请 {#0} 个对象、{#1} 字节，输出 {#2}；{#3}。停顿工作量：看一个根、看一个记忆集里的对象、标记或复制一个对象、整理时看一个对象，各算 1。分代收集每次往字段里存引用都经过写屏障，增量收集只在标记进行时经过。', reference.allocations, reference.allocatedBytes, outputText(reference.output), stopText(reference))}
      </p>
    </>
  );
}

function SourceListing({ analysis, line }: { analysis: GenGcAnalysis; line?: number }) {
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

export function GenGcView({ analysis, step }: { analysis: GenGcAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { config, runs, verdicts } = analysis;
  const event = frame.kind === 'event' ? runs[frame.collector].events[frame.event] : undefined;
  const broken = COLLECTORS.filter((kind) => verdicts[kind] === 'broken');
  const violations = COLLECTORS.flatMap((kind) => runs[kind].violations.map((item) => `${collectorName(kind)} · ${item}`));
  const different = COLLECTORS.some((kind) => verdicts[kind] === 'different');
  return (
    <div className="loopopt-view gengc-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('新生代每半 {#0} 字节 · 老年代 {#1} 字节 · 熬过 {#2} 次晋升 · 每段标记 {#3} 个', config.young, config.old, config.age, config.step)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'layout' && (
        <section className="loopopt-card" aria-label={T('内存布局')}>
          <h3>{T('同样多的内存，三种用法')}</h3>
          <SpaceTable analysis={analysis} />
          <h4>{T('对象有多大')}</h4>
          <ClassTable analysis={analysis} />
        </section>
      )}

      {frame.kind === 'collector' && (
        <section className="loopopt-card" aria-label={T('每次停顿')}>
          <h3>{T('{#0}：每次停顿的工作量', collectorName(frame.collector))}</h3>
          <PauseList run={runs[frame.collector]} />
          {runs[frame.collector].eventsTruncated && <p className="figure-caption">{T('回放最多显示 40 个事件；对照表仍按整次执行统计。')}</p>}
        </section>
      )}

      {frame.kind === 'event' && event && (
        <section className="loopopt-card" aria-label={T('这一刻的堆')}>
          <h3>{T('这一刻的堆')}</h3>
          <SnapshotView analysis={analysis} collector={frame.collector} event={event} />
        </section>
      )}

      {frame.kind === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
          <h3>
            {different
              ? T('发现行为差异')
              : broken.length
                ? T('正确的做法与不收集的执行一致；去掉屏障的做法收错了对象')
                : T('各种做法的输出、报错和返回值都与不收集的执行一致')}
          </h3>
          <CompareTable analysis={analysis} />
          <h4>{T('每种做法的每次停顿')}</h4>
          {COLLECTORS.map((kind) => (
            <div key={kind} className="gengc-pause-row">
              <h5>{collectorName(kind)}</h5>
              <PauseList run={runs[kind]} />
            </div>
          ))}
          <h4>{T('回收前的核对')}</h4>
          {violations.length ? (
            <>
              <p className="machines-meta">{T('核对发现正确的做法回收了程序还拿得到的对象，说明本页的收集器有错误。下面是核对时记录的原文：')}</p>
              <ul className="gengc-violations">
                {violations.map((item, index) => <li key={index}><code>{item}</code></li>)}
              </ul>
            </>
          ) : (
            <p className="machines-meta">
              {COLLECTORS.every((kind) => runs[kind].audited)
                ? T('每次回收对象之前，都独立地从根出发算了一遍可达性：整堆收集、分代收集和增量收集从没回收过程序还拿得到的对象。')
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
