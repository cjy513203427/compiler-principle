import { useState } from 'react';
import {
  jdHead, jdMark, jdMoreSpecific, jdPlaces, JD_VERSIONS, jdVerdict, jlCallText,
  type JdAnalysis, type JdCall, type JdFrame, type JdFunction, type JdRun, type JdVersionId, type JlType,
} from '../compiler/dispatch';
import { JL_BUILTIN } from '../compiler/julialang';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-dispatch.css';

const nameOf = (id: JdVersionId) => JD_VERSIONS.find((item) => item.id === id)!.name;
const runOf = (analysis: JdAnalysis, id: JdVersionId) => analysis.runs.find((run) => run.id === id)!;
const outputOf = (run: JdRun) => (run.output.length ? run.output.join(T('、')) : T('（没有输出）'));

function phaseOf(frame: JdFrame) {
  switch (frame.kind) {
    case 'types': return T('类型排成一棵树');
    case 'methods': return T('每个函数有哪些方法');
    case 'call': return T('选一个方法');
    case 'complete': return T('五种规则的对照');
  }
}

/* ------------------------------------------------------------------- types */

function TypeBranch({ type, all }: { type: JlType; all: JlType[] }) {
  const below = all.filter((item) => item.parent === type);
  return (
    <li>
      <span className={['jd-type', type.abstract ? 'jd-abstract' : 'jd-concrete', type.builtin ? '' : 'jd-own'].filter(Boolean).join(' ')}>{type.name}</span>
      {type.fields.length > 0 && <small>{T('字段：{#0}', type.fields.map((field) => (field.type.name === 'Any' ? field.name : `${field.name}::${field.type.name}`)).join(T('、')))}</small>}
      {below.length > 0 && <ul>{below.map((item) => <TypeBranch key={item.name} type={item} all={all} />)}</ul>}
    </li>
  );
}
function TypeCard({ analysis }: { analysis: JdAnalysis }) {
  const title = T('类型的树');
  const all = [...analysis.program.types, ...JL_BUILTIN];
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ul className="jd-tree"><TypeBranch type={JL_BUILTIN[0]} all={all} /></ul>
      <p className="figure-caption">{T('虚线框是抽象类型，只用来归类，没有直接属于它的值；实线框是具体类型，不能再有下级。绿色的是程序自己定义的。真正的 Julia 还有很多内置类型，这里只列出本页用得到的。')}</p>
    </section>
  );
}

/* ----------------------------------------------------------------- methods */

function FunctionCard({ analysis, item }: { analysis: JdAnalysis; item: JdFunction }) {
  const title = T('函数 {#0} 的方法', item.name);
  const marks = (list: string[]) => list.join(T('、')) || '—';
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('函数 {#0} 的方法和它们之间的关系，可横向滚动', item.name)}>
        <table className="loopopt-table jd-methods">
          <thead><tr><th>{T('方法')}</th><th>{T('参数的类型')}</th><th>{T('比哪些更具体')}</th><th>{T('和哪些分不出')}</th></tr></thead>
          <tbody>
            {item.methods.map((method) => (
              <tr key={method.id}>
                <td>{jdMark(method)}</td><td><code>{jdHead(analysis.program, method)}</code></td>
                <td>{marks(item.methods.filter((other) => jdMoreSpecific(method.types, other.types)).map(jdMark))}</td>
                <td className={item.ambiguous.some(({ a, b }) => a === method || b === method) ? 'jd-tied' : undefined}>
                  {marks(item.ambiguous.flatMap(({ a, b }) => (a === method ? [jdMark(b)] : b === method ? [jdMark(a)] : [])))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {item.ambiguous.length > 0 && (
        <p className="figure-caption">{sentences(item.ambiguous.map(({ a, b, both }) => T('再定义一个 {#0}，{#1} 和 {#2} 之间就分得清了。', jlCallText(item.name, both), jdMark(a), jdMark(b))))}</p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------- calls */

function SourceCard({ analysis, start, end }: { analysis: JdAnalysis; start: number; end: number }) {
  const title = T('源程序');
  let at = 0;
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows jd-code" role="list" aria-label={title} tabIndex={0}>
        {analysis.source.split('\n').map((text, index) => {
          const from = at;
          at += text.length + 1;
          const [left, right] = [Math.max(start, from) - from, Math.min(end, from + text.length) - from];
          return (
            <div role="listitem" key={index} className="code-row">
              <span>{index + 1}</span>
              <code>{left < right ? <>{text.slice(0, left)}<mark>{text.slice(left, right)}</mark>{text.slice(right)}</> : text || ' '}</code>
            </div>
          );
        })}
      </div>
    </section>
  );
}
function CallCard({ analysis, call }: { analysis: JdAnalysis; call: JdCall }) {
  const title = T('逐个检查 {#0} 的方法', call.name);
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每个方法能不能接受这些实参，可横向滚动')}>
        <table className="loopopt-table jd-call">
          <thead>
            <tr><th>{T('方法')}</th>{call.types.map((type, index) => <th key={index}><code>{call.args[index]}</code><small>{type.name}</small></th>)}</tr>
          </thead>
          <tbody>
            {call.rows.map(({ method, fits, applies }) => {
              const tied = call.tied.includes(method);
              const word = method === call.chosen ? T('最具体，执行它') : tied ? T('合适，分不出') : applies ? T('合适，不够具体') : T('不合适');
              return (
                <tr key={method.id} className={method === call.chosen ? 'jd-chosen' : tied ? 'jd-tie' : undefined} aria-current={method === call.chosen ? 'true' : undefined}>
                  <td><b>{jdMark(method)}</b> <code>{jdHead(analysis.program, method)}</code><small>{word}</small></td>
                  {fits.length === 0 && call.types.length > 0 && <td colSpan={call.types.length}>{T('参数的个数不同：{#0}', method.types.length)}</td>}
                  {fits.map((fit, index) => (
                    <td key={index} className={fit ? 'jd-fit' : 'jd-unfit'}><span aria-hidden="true">{fit ? '✓' : '✗'}</span> <code>{call.types[index].name} {fit ? '<:' : T('不属于')} {method.types[index].name}</code></td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('A <: B 读作“A 属于 B”，A 就是 B 自己时也成立。')}</p>
    </section>
  );
}

/* -------------------------------------------------------------------- runs */

function RunCards({ analysis, run }: { analysis: JdAnalysis; run: JdRun }) {
  const verdict = jdVerdict(analysis, run);
  const right = runOf(analysis, 'multi');
  const title = T('“{#0}”的结果', nameOf(run.id));
  const listed = T('“{#0}”在每个调用处选了什么', nameOf(run.id));
  const early = run.id === 'static' || run.id === 'single';
  const places = jdPlaces(analysis, run);
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        {!run.refused && <p>{T('输出：{#0}', outputOf(run))}</p>}
        {run.error && <p>{T('报错：{#0}', run.error)}</p>}
        <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和 Julia 的结果一样')
          : verdict === 'limited' ? T('碰到了本页的上限，不能比较') : verdict === 'refused' ? T('编译不通过，一句也没有执行') : T('Julia 的输出是：{#0}', outputOf(right))}</p>
      </section>
      <section className="loopopt-card" aria-label={listed}>
        <h3>{listed}</h3>
        {places.length ? (
          <div className="table-scroll" tabIndex={0} aria-label={T('每个调用处和执行的方法，可横向滚动')}>
            <table className="loopopt-table jd-places">
              <thead><tr><th>{T('行')}</th><th>{T('调用的写法')}</th>{early && <th>{T('编译时知道的类型')}</th>}<th>{T('执行了哪些方法')}</th></tr></thead>
              <tbody>
                {places.map((place, index) => (
                  <tr key={index}>
                    <td>{place.line}</td><td><code>{place.text}</code></td>{early && <td>{place.known ? `(${place.known.map((type) => type.name).join(', ')})` : '—'}</td>}
                    <td>{place.ran.map((method) => <span key={method.id} className="jd-ran"><b>{jdMark(method)}</b> <code>{jdHead(analysis.program, method)}</code></span>)}{!place.ran.length && T('没有执行到')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p>{T('没有要选方法的调用。')}</p>}
      </section>
    </>
  );
}
function CompareTable({ analysis }: { analysis: JdAnalysis }) {
  const words = { same: T('和 Julia 一样'), different: T('不同'), limited: T('碰到上限'), refused: T('编译不通过') };
  const unless = (run: JdRun, value: string | number) => (run.refused ? '—' : value);
  const rows: [string, (run: JdRun) => string | number][] = [
    [T('结果'), (run) => words[jdVerdict(analysis, run)]],
    [T('输出'), (run) => unless(run, outputOf(run))],
    [T('调用了几次'), (run) => unless(run, run.calls)],
    [T('其中运行时才选的'), (run) => unless(run, run.decided)],
    [T('运行时逐个看过的方法'), (run) => (run.id === 'single' && !run.refused ? T('查类的表') : unless(run, run.looked))],
    [T('直接用记下的结果'), (run) => (run.id === 'cached' ? run.noted : '—')],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种规则的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{nameOf(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={['different', 'refused'].includes(jdVerdict(analysis, run)) ? 'lcm-wrong' : undefined}>{value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DispatchView({ analysis, step }: { analysis: JdAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<JdVersionId>('static');
  const calls = runOf(analysis, 'multi').calls;
  return (
    <div className="loopopt-view lcm-view va-view jd-view">
      <div className="loopopt-status jd-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('函数 {#0} 个 · 方法 {#1} 个 · 调用 {#2} 次', analysis.functions.length, analysis.functions.reduce((sum, item) => sum + item.methods.length, 0), calls)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'types' && <TypeCard analysis={analysis} />}
      {frame.kind === 'methods' && analysis.functions.map((item) => <FunctionCard key={item.name} analysis={analysis} item={item} />)}
      {frame.kind === 'call' && (
        <>
          <CallCard analysis={analysis} call={frame.call} />
          <SourceCard analysis={analysis} start={frame.call.at.start} end={frame.call.at.end} />
        </>
      )}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种规则的对照')}>
            <h3>{T('五种规则的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('数的只是程序自己定义的函数和运算符方法。前两种的规则照 C++ 的普通函数和 Java 的方法，没有写类型的参数当作 Any。')}</p>
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种规则')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as JdVersionId)}>
              {JD_VERSIONS.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={runOf(analysis, picked)} />
        </>
      )}
    </div>
  );
}
