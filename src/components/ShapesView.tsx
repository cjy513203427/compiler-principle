import { useState } from 'react';
import {
  SH_CACHED, SH_VERSIONS, shCode, shLine, shObjects, shOutput, shShapeName, shStateName, shTag, shVerdict, shVersionName,
  type ShAnalysis, type ShEntry, type ShFrame, type ShRun, type ShShape, type ShVersionId, type ShWord,
} from '../compiler/shapes';
import { ShRef, type ShSite, type ShValue } from '../compiler/shapelang';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-precedence.css';
import '../styles-shapes.css';

function phaseOf(frame: ShFrame) {
  switch (frame.kind) {
    case 'sites': return T('找出读写属性的地方');
    case 'object': return T('给对象配隐藏类');
    case 'site': return T('一处代码记住了什么');
    case 'code': return T('照着记下的写代码');
    case 'run': return shVersionName(frame.version!);
    case 'complete': return T('五种做法的对照');
  }
}
const verdictWord = (run: ShRun, analysis: ShAnalysis) => ({ same: T('和 JavaScript 一样'), wrong: T('结果错了'), limited: T('碰到上限') })[shVerdict(run, analysis.reference)];
const useWord = (site: ShSite) => ({ get: T('读 {#0}', site.name), set: T('写 {#0}', site.name), delete: T('删 {#0}', site.name) })[site.kind];
const placeWord = (entry: ShEntry) => (entry.shape.dictionary ? T('到对象自己的表里找')
  : !entry.place ? T('没有这个属性')
    : entry.place.inside ? T('第 {#0} 格', entry.place.at) : T('另外那个数组的第 {#0} 格', entry.place.at));

/* ------------------------------------------------------------------ source */

interface Mark { line: number; text: string; bad?: boolean }
function SourceCard({ analysis, marks }: { analysis: ShAnalysis; marks: Mark[] }) {
  const title = T('程序，标出这一步说到的行');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows va-code" role="list" aria-label={title} tabIndex={0}>
        {analysis.program.source.trimEnd().split('\n').map((text, index) => {
          const own = marks.filter((mark) => mark.line === index + 1);
          return (
            <div role="listitem" key={index} className={`code-row${own.length ? ' va-marked' : ''}${own.some((mark) => mark.bad) ? ' va-bad' : ''}`}>
              <span>{index + 1}</span><code>{text || ' '}</code>{[...new Set(own.map((mark) => mark.text))].map((mark) => <b key={mark}>{mark}</b>)}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------- hidden classes */

const TREE_SHAPES = 40;
const STEP = 114;
const ROW = 46;
const HALF = 41;
/** Roots on the left; every added property leads one column to the right. */
function TreeFigure({ shapes, current, objects }: { shapes: ShShape[]; current: number[]; objects: Map<number, number> }) {
  const placed = new Map<number, { x: number; y: number }>();
  let row = 0;
  let deep = 0;
  const walk = (shape: ShShape, depth: number) => {
    deep = Math.max(deep, depth);
    const children = shapes.filter((item) => item.parent === shape.id);
    const top = row;
    children.forEach((child) => walk(child, depth + 1));
    if (!children.length) row++;
    placed.set(shape.id, { x: depth * STEP + HALF + 8, y: top * ROW + 24 });
  };
  shapes.filter((shape) => shape.parent === undefined).forEach((root) => walk(root, 0));
  const label = shapes.map((shape) => T('{#0}：{#1}，{#2} 个对象', shShapeName(shape), shape.names.join(' ') || T('没有属性'), objects.get(shape.id) ?? 0)).join(T('；'));
  return (
    <div className="prec-tree-scroll" tabIndex={0} aria-label={T('转换树，可横向滚动')}>
      <svg className="prec-tree" width={deep * STEP + HALF * 2 + 16} height={row * ROW + 6} role="img" aria-label={label}>
        {shapes.filter((shape) => shape.parent !== undefined).map((shape) => {
          const [from, to] = [placed.get(shape.parent!)!, placed.get(shape.id)!];
          const bend = from.x + HALF + 6;
          return (
            <g key={shape.id} className="sh-edge">
              <path d={`M${from.x + HALF} ${from.y} H${bend} V${to.y} H${to.x - HALF}`} />
              <text x={(bend + to.x - HALF) / 2} y={to.y - 5} textAnchor="middle">{`+${shape.added}`.slice(0, 9)}</text>
            </g>
          );
        })}
        {shapes.map((shape) => {
          const { x, y } = placed.get(shape.id)!;
          const count = objects.get(shape.id) ?? 0;
          return (
            <g key={shape.id} className={`sh-node${current.includes(shape.id) ? ' sh-current' : ''}${count ? '' : ' sh-unused'}`}>
              <rect x={x - HALF} y={y - 16} width={HALF * 2} height={32} rx={7} />
              <text x={x} y={y - 2} textAnchor="middle">{shShapeName(shape)}</text>
              <text x={x} y={y + 11} textAnchor="middle" className="sh-count">{T('{#0} 个对象', count)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
function TreeCard({ analysis, known, current, until }: { analysis: ShAnalysis; known: number; current: number[]; until: number }) {
  const title = T('隐藏类连成的转换树');
  const shapes = analysis.shapes.slice(0, Math.min(known, TREE_SHAPES));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <TreeFigure shapes={shapes} current={current} objects={shObjects(analysis.changes, until)} />
      <p className="figure-caption">{sentences([
        T('方框是隐藏类，线上写的是添了哪个属性。'), current.length ? T('粗框是这一步说到的。') : '', T('虚线框是现在没有对象用着的。'),
      ])}</p>
      {known > TREE_SHAPES && <p className="figure-caption">{T('还有 {#0} 个隐藏类没有画出来。', known - TREE_SHAPES)}</p>}
    </section>
  );
}
function ShapeCard({ shape }: { shape: ShShape }) {
  const title = shape.dictionary ? T('字典模式的隐藏类里写着什么') : T('隐藏类 {#0} 里写着什么', shShapeName(shape));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      {shape.dictionary ? <p>{T('只写着“这个对象用的是自己的表”，名字都在对象那边。')}</p> : (
        <>
          {!!shape.names.length && (
            <div className="table-scroll" tabIndex={0} aria-label={T('属性和位置，可横向滚动')}>
              <table className="loopopt-table">
                <thead><tr><th>{T('属性')}</th><th>{T('在哪里')}</th></tr></thead>
                <tbody>{shape.names.map((name, slot) => <tr key={name}><td><code>{name}</code></td><td>{placeWord({ shape, place: slot < shape.reserved ? { inside: true, at: slot } : { inside: false, at: slot - shape.reserved } })}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          <p className="figure-caption">{T('对象里给属性留了 {#0} 格。', shape.reserved)}</p>
        </>
      )}
    </section>
  );
}

const valueWord = (value: ShValue, analysis: ShAnalysis): string => (value === undefined ? 'undefined'
  : value instanceof ShRef ? T('第 {#0} 行造的对象', shLine(analysis.program.source, value.at.start))
    : Array.isArray(value) ? T('一个数组') : String(value));
function ObjectCard({ analysis, words, shape }: { analysis: ShAnalysis; words: ShWord[]; shape: ShShape }) {
  const title = T('这个对象在内存里');
  const row = (word: ShWord): [string, string] => {
    switch (word.what) {
      case 'shape': return [T('开头'), T('隐藏类：{#0}', shShapeName(shape))];
      case 'array': return [T('下一格'), shape.dictionary ? T('自己的表在哪里') : T('放不下的属性在哪里')];
      case 'slot': return [T('第 {#0} 格', word.at!), `${word.name} = ${valueWord(word.value, analysis)}`];
      case 'extra': return [T('另外那个数组的第 {#0} 格', word.at!), `${word.name} = ${valueWord(word.value, analysis)}`];
      case 'spare': return [T('第 {#0} 格', word.at!), T('空着')];
      case 'table': return [T('表里'), `${word.name} = ${valueWord(word.value, analysis)}`];
    }
  };
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('对象的每一格，可横向滚动')}>
        <table className="loopopt-table sh-memory">
          <thead><tr><th>{T('位置')}</th><th>{T('放着什么')}</th><th>{T('最低位')}</th></tr></thead>
          <tbody>
            {words.map((word, index) => {
              const [where, what] = row(word);
              return <tr key={index} className={`sh-${word.what}`}><td>{where}</td><td>{what}</td><td>{shTag(word) ? T('1，是地址') : T('0，是整数')}</td></tr>;
            })}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('true、false 和 undefined 在 V8 里也是固定的对象，格子里放的是它们的地址；空着的格子放的也是一个这样的地址。')}</p>
    </section>
  );
}

/* ------------------------------------------------------------------- sites */

const ROWS = 12;
function SiteCards({ analysis, site }: { analysis: ShAnalysis; site: ShSite }) {
  const cache = analysis.caches[site.index];
  const own = analysis.accesses.filter((access) => access.site === site.index);
  const table = T('{#0} 每一次碰到什么', site.text);
  const memory = T('最后记着什么');
  return (
    <>
      <SourceCard analysis={analysis} marks={[{ line: site.line, text: useWord(site) }]} />
      <section className="loopopt-card" aria-label={table}>
        <h3>{table}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('每一次读写，可横向滚动')}>
          <table className="loopopt-table sh-accesses">
            <thead><tr><th>{T('第几次')}</th><th>{T('碰到的隐藏类')}</th><th>{T('记得吗')}</th><th>{T('位置')}</th><th>{T('这一处记着')}</th><th>{T('读内存')}</th></tr></thead>
            <tbody>
              {own.slice(0, ROWS).map((access, index) => (
                <tr key={index}>
                  <td>{index + 1}</td><td>{shShapeName(access.entry.shape)}</td>
                  <td className={access.hit ? 'sh-hit' : 'sh-miss'}>{access.hit ? T('记得') : T('要去查')}</td>
                  <td>{placeWord(access.entry)}</td>
                  <td>{access.before === access.after ? shStateName(access.after) : `${shStateName(access.before)} → ${shStateName(access.after)}`}</td>
                  <td>{T('{#0} 次', access.reads)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {own.length > ROWS && <p className="figure-caption">{T('后面还有 {#0} 次，没有列出。', own.length - ROWS)}</p>}
        <p className="figure-caption">{T('这里数的是解释执行时读内存的次数，核对记下的隐藏类也算在内。')}</p>
      </section>
      <section className="loopopt-card" aria-label={memory}>
        <h3>{memory}</h3>
        {cache.state === 'many'
          ? <p>{T('隐藏类超过了 {#0} 种，这一处不再自己记，每次都到合用的表里找。', SH_CACHED)}</p>
          : <ul className="sh-entries">{cache.entries.map((entry) => (
            <li key={entry.shape.id}><code>{shShapeName(entry.shape)}</code> → {placeWord(entry)}{entry.next && T('，对象换成 {#0}', shShapeName(entry.next))}</li>
          ))}</ul>}
      </section>
    </>
  );
}
function CodeCards({ analysis }: { analysis: ShAnalysis }) {
  const title = T('为每一处写出的代码');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每一处的代码，可横向滚动')}>
        <table className="loopopt-table sh-code">
          <thead><tr><th>{T('源程序')}</th><th>{T('记着')}</th><th>{T('写出的代码')}</th></tr></thead>
          <tbody>
            {analysis.program.sites.map((site) => (
              <tr key={site.index}>
                <td>{T('第 {#0} 行', site.line)}<br /><code>{site.kind === 'set' ? `${site.text} = v` : site.kind === 'delete' ? `delete ${site.text}` : site.text}</code></td>
                <td>{site.kind === 'delete' ? '—' : shStateName(analysis.caches[site.index].state)}</td>
                <td><pre>{shCode(site, analysis.caches[site.index]).join('\n')}</pre></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('o 是对象，r 是读出的结果，v 是要写的值，o[0] 是属性的第 0 格，o.array 是放不下时另外的数组。deoptimize 表示放弃这段代码、回到解释器；还没有执行过的一处没有记录，也只能这样写。')}</p>
    </section>
  );
}

/* -------------------------------------------------------------------- runs */

function RunCards({ analysis, run }: { analysis: ShAnalysis; run: ShRun }) {
  const { reference, program } = analysis;
  const verdict = shVerdict(run, reference);
  const title = T('“{#0}”的结果', shVersionName(run.id));
  const at = run.result.at;
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        <p>{T('输出：{#0}', shOutput(run.result))}</p>
        {run.result.error && <p className={verdict === 'same' ? undefined : 'va-wrong'}>{T('报错：{#0}', run.result.error)}</p>}
        <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和 JavaScript 的结果一样')
          : verdict === 'limited' ? T('碰到了本页的上限，不能和解释器比较')
            : reference.error ? T('正确的输出是 {#0}，然后报错：{#1}', shOutput(reference), reference.error) : T('正确的输出是 {#0}', shOutput(reference))}</p>
        <p>{T('解释执行时读内存 {#0} 次，按名字查找 {#1} 次；编译以后再跑一遍，读内存 {#2} 次。', run.reads, run.searches, run.compiled)}</p>
      </section>
      {at && <SourceCard analysis={analysis} marks={[{ line: shLine(program.source, at.start), text: T('停在这里'), bad: true }]} />}
    </>
  );
}
function CompareTable({ analysis }: { analysis: ShAnalysis }) {
  const rows: [string, (run: ShRun) => string | number][] = [
    [T('结果'), (run) => verdictWord(run, analysis)],
    [T('输出'), (run) => shOutput(run.result)],
    ...(analysis.runs.some((run) => run.result.error) ? [[T('运行时错误'), (run) => run.result.error ?? '—'] as [string, (run: ShRun) => string]] : []),
    [T('按名字查找的次数'), (run) => run.searches],
    [T('读内存：解释执行'), (run) => run.reads],
    [T('读内存：编译以后'), (run) => run.compiled],
    [T('一共占多少格'), (run) => run.cells],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{shVersionName(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={shVerdict(run, analysis.reference) === 'wrong' ? 'lcm-wrong' : undefined}>{value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ShapesView({ analysis, step }: { analysis: ShAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<ShVersionId>('blind');
  const run = (id: ShVersionId) => analysis.runs.find((item) => item.id === id)!;
  const { program, shapes, changes } = analysis;
  const change = frame.kind === 'object' ? changes[frame.index!] : undefined;
  return (
    <div className="loopopt-view lcm-view va-view sh-view">
      <div className="loopopt-status sh-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('读写属性的地方 {#0} 处 · 对象 {#1} 个 · 隐藏类 {#2} 个', program.sites.length, changes.filter((item) => item.kind === 'create').length, shapes.length)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'sites' && <SourceCard analysis={analysis} marks={program.sites.map((site) => ({ line: site.line, text: useWord(site) }))} />}
      {change && (
        <>
          <SourceCard analysis={analysis} marks={[
            { line: shLine(program.source, change.at.start), text: T('新建对象') },
            ...(change.site === undefined ? [] : [{ line: program.sites[change.site].line, text: useWord(program.sites[change.site]) }]),
          ]} />
          <TreeCard analysis={analysis} known={change.known} until={frame.index! + 1} current={[change.to.id]} />
          <div className="sh-pair">
            <ObjectCard analysis={analysis} words={change.words} shape={change.to} />
            <ShapeCard shape={change.to} />
          </div>
        </>
      )}
      {frame.kind === 'site' && <SiteCards analysis={analysis} site={program.sites[frame.index!]} />}
      {frame.kind === 'code' && <CodeCards analysis={analysis} />}
      {frame.kind === 'run' && <RunCards analysis={analysis} run={run(frame.version!)} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('占多少格把对象、隐藏类和每一处记下的都算在内，一格放一个数或一个地址。')}</p>
          </section>
          <TreeCard analysis={analysis} known={shapes.length} until={changes.length} current={[]} />
          <label className="lcm-pick">
            <span>{T('查看哪一种做法')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as ShVersionId)}>
              {SH_VERSIONS.map((id) => <option key={id} value={id}>{shVersionName(id)}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={run(picked)} />
        </>
      )}
    </div>
  );
}
