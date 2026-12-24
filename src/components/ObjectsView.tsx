import { useState, type ReactNode } from 'react';
import {
  cpAddress, cpBindingText, cpCallCode, cpCellValue, cpGaps, cpMade, cpPartName, cpTableBytes, cpWay,
  type CpAnalysis, type CpEvent, type CpFrame, type CpPlaced, type CpRun,
} from '../compiler/cppobjects';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-objects.css';

function phaseOf(frame: CpFrame) {
  switch (frame.kind) {
    case 'class': return T('类的布局');
    case 'event': return T('执行 main');
    case 'complete': return T('三种做法的对照');
  }
}
interface Badge { offset: number; text: string }

/** An object, 8 bytes to a row. Every cell is as wide as it is long, so gaps show. */
function ObjectMap({ analysis, type, size, cells, label, badges = [], value }: { analysis: CpAnalysis; type: string; size: number; cells: CpPlaced[]; label: string; badges?: Badge[]; value?: (cell: CpPlaced) => string }) {
  const { world } = analysis.checked;
  // Pointers that carry their table are two words.
  const words = cells.flatMap((cell) => (cell.size === 16 ? [{ ...cell, size: 8 }, { ...cell, size: 8, offset: cell.offset + 8, name: T('{#0} 的表', cell.name) }] : [cell]));
  const parts = [...new Map(words.map((cell) => [cell.path.join('.'), cell.path])).values()];
  // The same part has the same color in all three ways.
  const color = (path: number[]) => `p${world.subobjects(type).findIndex((part) => part.path.join('.') === path.join('.')) % 6}`;
  const all: { offset: number; size: number; cell?: CpPlaced }[] = [
    ...words.map((cell) => ({ offset: cell.offset, size: cell.size, cell })),
    // A gap never runs over the end of its row.
    ...cpGaps(size, words).flatMap((gap) => { const rows = []; for (let at = gap.offset; at < gap.offset + gap.size;) { const end = Math.min(gap.offset + gap.size, 8 * (Math.floor(at / 8) + 1)); rows.push({ offset: at, size: end - at }); at = end; } return rows; }),
  ].sort((left, right) => left.offset - right.offset);
  return (
    <div className="ob-object">
      <ol className="ob-map" aria-label={label}>
        {all.map(({ offset, size: length, cell }) => (
          <li key={offset} className={cell ? `${color(cell.path)}${cell.kind === 'pointer' ? ' pointer' : ''}` : 'gap'} style={{ gridColumn: `${(offset % 8) + 1} / span ${length}` }}>
            <small>{offset}</small>
            {cell ? <><code>{cell.name}</code>{value && <span>{value(cell)}</span>}</> : <span className="ob-empty">{length > 1 ? T('空字节') : ''}</span>}
            {badges.filter((badge) => badge.offset === offset).map((badge) => <b key={badge.text}>{badge.text}</b>)}
          </li>
        ))}
      </ol>
      <ul className="ob-parts">{parts.map((path) => <li key={path.join('.')} className={color(path)}>{path.length ? T('来自 {#0}', cpPartName(world, type, path)) : T('{#0} 自己的', type)}</li>)}</ul>
    </div>
  );
}

function ClassCard({ analysis, name }: { analysis: CpAnalysis; name: string }) {
  const { world } = analysis.checked;
  const item = world.class(name);
  const tables = world.tables(name);
  const { size } = world.layout(name);
  return (
    <>
      <section className="loopopt-card" aria-label={T('{#0} 的对象', name)}>
        <h3>{T('{#0} 的对象', name)}</h3>
        <pre className="ob-source"><code>{analysis.source.slice(item.start, item.end)}</code></pre>
        <ObjectMap analysis={analysis} type={name} size={size} cells={world.cells(name)} label={T('一个 {#0} 的 {#1} 个字节', name, size)} />
        <p className="figure-caption">{T('一行 8 个字节，格子越宽，占的字节越多。小数字是从开头数起第几个字节。')}</p>
      </section>
      {tables.length > 0 && (
        <section className="loopopt-card" aria-label={T('{#0} 的方法表', name)}>
          <h3>{T('{#0} 的方法表', name)}</h3>
          {tables.map((table) => {
            const title = table.path.length ? T('{#0} 里 {#1} 的表', name, cpPartName(world, name, table.path)) : T('{#0} 的表', name);
            return (
              <div key={title} className="ob-table">
                <h4>{title}<small>{T('对象的第 {#0} 个字节指向它', table.offset)}</small></h4>
                <table className="loopopt-table">
                  <thead><tr><th>{T('第几项')}</th><th>{T('方法')}</th><th>{T('去哪里')}</th></tr></thead>
                  <tbody>{table.entries.map(({ signature, method, adjust }, index) => (
                    <tr key={signature} className={adjust && !method.pure ? 'told' : undefined}><td>{index + 1}</td><td><code>{signature}</code></td>
                      <td>{method.pure ? T('还没有方法体') : <>{adjust !== 0 && <><code>{adjust < 0 ? `this − ${-adjust}` : `this + ${adjust}`}</code>{T('，再去 ')}</>}<code>{method.owner}::{method.name}</code></>}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            );
          })}
          <p className="figure-caption">{T('每张表的前面还有两项：离对象开头多远，和这个类的说明。dynamic_cast 要用它们，这一页用不到。')}</p>
        </section>
      )}
    </>
  );
}

/** What the pointers of this event point to. */
function badgesOf({ analysis, event }: { analysis: CpAnalysis; event: CpEvent }): { address: number; text: string }[] {
  const { detail } = event;
  if (detail.kind === 'create') return [];
  if (detail.kind === 'convert') return detail.before ? [{ address: detail.after, text: `${detail.mark.to}*` }, ...(detail.before === detail.after ? [] : [{ address: detail.before, text: `${detail.mark.from}*` }])] : [];
  const { from } = analysis.checked.sites[detail.site];
  const self = detail.self + detail.adjust;
  return [{ address: self, text: 'this' }, ...(detail.before === self ? [] : [{ address: detail.before, text: `${from}*` }])];
}
function EventCards({ analysis, event }: { analysis: CpAnalysis; event: CpEvent }) {
  const { world, sites } = analysis.checked;
  const badges = badgesOf({ analysis, event });
  const { detail } = event;
  const alive = event.objects.filter((item) => item.alive);
  return (
    <>
      <section className="loopopt-card" aria-label={T('执行到的代码')}>
        <h3>{T('执行到的代码')}</h3>
        <pre className="ob-source"><code>{analysis.source.slice(event.at.start, event.at.end)}</code></pre>
        {detail.kind === 'method' && <p className="ob-binding">{cpBindingText(sites[detail.site].binding)}</p>}
        {badges.length > 0 && <ul className="ob-pointers">{[...badges].reverse().map(({ address, text }) => <li key={text}><code>{text}</code> → <code>{cpAddress(event.objects, address)}</code></li>)}</ul>}
      </section>
      <section className="loopopt-card" aria-label={T('现在有的对象')}>
        <h3>{T('现在有的对象')}</h3>
        <div className="ob-board">{alive.map((object) => (
          <div key={object.address}>
            <h4><code>{object.name}</code>{!object.heap && <small>{object.type}</small>}</h4>
            <ObjectMap analysis={analysis} type={object.type} size={object.size} cells={world.cells(object.type)} label={T('{#0} 的 {#1} 个字节', object.name, object.size)}
              badges={badges.map(({ address, text }) => ({ offset: address - object.address, text }))} value={(cell) => cpCellValue(analysis, event, object, cell)} />
          </div>
        ))}</div>
      </section>
    </>
  );
}

function CompareTable({ analysis }: { analysis: CpAnalysis }) {
  const { units, runs } = analysis;
  const rows: [string, (run: CpRun, index: number) => ReactNode][] = [
    ...cpMade(analysis).map((name): [string, (run: CpRun, index: number) => ReactNode] => [T('一个 {#0} 占几个字节', name), (_, index) => units[index].size(name)]),
    [T('一个指针占几个字节'), (_, index) => (units[index].way === 'fat' ? T('16，没有虚方法的类是 8') : 8)],
    [T('方法表一共几个字节'), (_, index) => cpTableBytes(units[index])],
    [T('为了找到方法读几次内存'), (run) => run.reads],
    [T('一次调用最多读几次'), (run) => run.most],
    [T('比较几次'), (run) => run.tests],
    [T('进方法前先改 this 几次'), (run) => run.adjusted],
    [T('一共执行几条指令'), (run) => run.steps],
    [T('其中读内存几条'), (run) => run.loads],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('三种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare ob-compare">
        <thead><tr><th>{T('做法')}</th>{units.map((unit) => <th key={unit.way}>{cpWay(unit.way).label()}</th>)}</tr></thead>
        <tbody>{rows.map(([name, value]) => <tr key={name}><td>{name}</td>{runs.map((run, index) => <td key={units[index].way}>{run ? value(run, index) : T('做不到')}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** One call and one object, in all three ways next to each other. */
function Details({ analysis }: { analysis: CpAnalysis }) {
  const { units, checked, source } = analysis;
  const made = cpMade(analysis);
  const [type, setType] = useState(made.reduce((best, name) => (units[0].size(name) >= units[0].size(best) ? name : best), made[0]));
  const [site, setSite] = useState(Math.max(0, checked.sites.findIndex((item) => item.binding === 'virtual')));
  return (
    <>
      {checked.sites.length > 0 && (
        <section className="loopopt-card" aria-label={T('同一次调用')}>
          <h3>{T('同一次调用')}</h3>
          <label className="lcm-pick"><span>{T('查看哪一次调用')}</span>
            <select value={site} onChange={(event) => setSite(Number(event.target.value))}>{checked.sites.map((item, index) => <option key={index} value={index}>{`${item.routine} · ${source.slice(item.start, item.end).replace(/\s+/g, ' ')}`}</option>)}</select>
          </label>
          <p>{cpBindingText(checked.sites[site].binding)}</p>
          <div className="ob-ways">{units.map((unit) => (
            <div key={unit.way}><h4>{cpWay(unit.way).short()}</h4>
              {unit.impossible ? <p>{T('做不到：{#0}', unit.impossible)}</p> : <ol className="ob-code">{cpCallCode(analysis, unit, site).map(({ text, note }, index) => <li key={index}><code>{text}</code>{note && <small>{note}</small>}</li>)}</ol>}
            </div>
          ))}</div>
          <p className="figure-caption">{T('方括号是读内存：[p + 8] 是 p 后面第 8 个字节开始的内容。')}</p>
        </section>
      )}
      {made.length > 0 && (
        <section className="loopopt-card" aria-label={T('同一个对象')}>
          <h3>{T('同一个对象')}</h3>
          <label className="lcm-pick"><span>{T('查看哪个类')}</span>
            <select value={type} onChange={(event) => setType(event.target.value)}>{made.map((name) => <option key={name}>{name}</option>)}</select>
          </label>
          <div className="ob-ways">{units.map((unit) => (
            <div key={unit.way}><h4>{cpWay(unit.way).short()}</h4>
              {unit.impossible ? <p>{T('做不到：{#0}', unit.impossible)}</p> : <ObjectMap analysis={analysis} type={type} size={unit.size(type)} cells={unit.cells(type)} label={T('{#0}：一个 {#1} 的 {#2} 个字节', cpWay(unit.way).short(), type, unit.size(type))} />}
            </div>
          ))}</div>
        </section>
      )}
      <section className="loopopt-card" aria-label={T('打印出来的')}>
        <h3>{T('打印出来的')}</h3>
        {analysis.runs[0]!.prints.length ? <ol className="ob-prints">{analysis.runs[0]!.prints.map((text, index) => <li key={index}><code>{text}</code></li>)}</ol> : <p>{T('什么也没有打印。')}</p>}
      </section>
    </>
  );
}

export function ObjectsView({ analysis, step }: { analysis: CpAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { classes } = analysis.checked.world.program;
  const { events } = analysis.runs[0]!;
  return (
    <div className="loopopt-view lcm-view va-view ob-view">
      <div className="loopopt-status ob-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{frame.kind === 'event' ? T('第 {#0} 件事，一共 {#1} 件', frame.event + 1, events.length + analysis.runs[0]!.hidden) : T('{#0} 个类 · {#1} 处方法调用', classes.length, analysis.checked.sites.length)}</span>
      </div>
      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>
      {frame.kind === 'class' && <ClassCard analysis={analysis} name={frame.name} />}
      {frame.kind === 'event' && <EventCards analysis={analysis} event={events[frame.event]} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('三种做法的对照')}>
            <h3>{T('三种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('后两列借用了 Java、Go 和 Rust 的办法，执行的还是同一段 C++ 程序。真正的 Java 对象头是 12 或 16 个字节，这里只算指向类的 8 个。')}</p>
          </section>
          <Details key={analysis.source} analysis={analysis} />
        </>
      )}
    </div>
  );
}
