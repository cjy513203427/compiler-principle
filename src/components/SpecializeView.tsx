import { useState } from 'react';
import {
  spCallName, spChanged, spEndText, spMade, spName, spOutput, spSettled, spText, spVerdict, SP_SHOWN, SP_VERSIONS,
  type JlVariable, type SpAnalysis, type SpBlock, type SpCompiled, type SpFrame, type SpKnown, type SpRun, type SpVersionId, type SpVisit,
} from '../compiler/specialize';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-specialize.css';

const nameOf = (id: SpVersionId) => SP_VERSIONS.find((item) => item.id === id)!.name;
const runOf = (analysis: SpAnalysis, id: SpVersionId) => analysis.runs.find((run) => run.id === id)!;
const sizeOf = (run: SpRun) => run.compiled.reduce((sum, code) => sum + code.size, 0);

function phaseOf(frame: SpFrame) {
  switch (frame.kind) {
    case 'lowered': return T('降低成跳转');
    case 'visit': return T('推断类型');
    case 'version': return T('一份编译好的代码');
    case 'complete': return T('五种做法的对照');
  }
}
/** A type; more than one possibility stands out. */
function Kind({ known }: { known?: SpKnown }) {
  if (!known) return <>—</>;
  return <code className={spSettled(known) ? 'sp-sure' : known.types.length ? 'sp-unsure' : 'sp-never'}>{spName(known)}</code>;
}

/* ----------------------------------------------------------------- lowered */

function LoweredCard({ title, blocks }: { title: string; blocks: SpBlock[] }) {
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ol className="sp-blocks">
        {blocks.map((block) => (
          <li key={block.id}>
            <b>#{block.id + 1}</b>
            <div>
              {block.lines.map((line) => <code key={line.id}><span>%{line.id}</span>{spText(line)}</code>)}
              <code className="sp-jump">{spEndText(block.end)}</code>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* --------------------------------------------------------------- inference */

function SourceCard({ analysis, spans }: { analysis: SpAnalysis; spans: { start: number; end: number }[] }) {
  const title = T('源程序');
  let at = 0;
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows sp-code" role="list" aria-label={title} tabIndex={0}>
        {analysis.source.split('\n').map((text, index) => {
          const from = at;
          at += text.length + 1;
          const marked = Array.from(text, (_, place) => spans.some((span) => from + place >= span.start && from + place < span.end));
          const parts: { on: boolean; text: string }[] = [];
          Array.from(text).forEach((letter, place) => {
            const last = parts[parts.length - 1];
            if (last?.on === marked[place]) last.text += letter;
            else parts.push({ on: marked[place], text: letter });
          });
          return (
            <div role="listitem" key={index} className="code-row">
              <span>{index + 1}</span>
              <code>{parts.length ? parts.map((part, place) => (part.on ? <mark key={place}>{part.text}</mark> : part.text)) : ' '}</code>
            </div>
          );
        })}
      </div>
    </section>
  );
}
function VisitCard({ visit }: { visit: SpVisit }) {
  const title = T('变量在块 {#0} 里的类型', visit.block + 1);
  const changed = spChanged(visit);
  const variables = visit.instance.code.variables.filter((variable) => visit.before.has(variable) || visit.after.has(variable));
  const block = visit.instance.code.blocks[visit.block];
  const seen = new Map(visit.lines.map(({ line, typed }) => [line.id, typed]));
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('进入和离开这一块时变量的类型，可横向滚动')}>
          <table className="loopopt-table sp-types">
            <thead><tr><th>{T('变量')}</th><th>{T('进入时')}</th><th>{T('离开时')}</th></tr></thead>
            <tbody>
              {variables.map((variable: JlVariable) => (
                <tr key={variable.name} className={changed.includes(variable) ? 'sp-changed' : undefined}>
                  <td><code>{variable.name}</code></td><td><Kind known={visit.before.get(variable)} />{changed.includes(variable) && <small>{T('和上次不同')}</small>}</td><td><Kind known={visit.after.get(variable)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="loopopt-card" aria-label={T('这一块的每一行')}>
        <h3>{T('这一块的每一行')}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('这一块的每一行和它的类型，可横向滚动')}>
          <table className="loopopt-table sp-lines">
            <thead><tr><th>{T('编号')}</th><th>{T('操作')}</th><th>{T('结果的类型')}</th></tr></thead>
            <tbody>
              {block.lines.map((line) => <tr key={line.id}><td>%{line.id}</td><td><code>{spText(line)}</code></td><td>{seen.has(line.id) ? <Kind known={seen.get(line.id)!.result} /> : T('没有看到')}</td></tr>)}
              <tr><td>→</td><td><code>{spEndText(block.end)}</code></td><td>{visit.returned ? <Kind known={visit.returned} /> : '—'}</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/* ---------------------------------------------------------------- versions */

function VersionCard({ code }: { code: SpCompiled }) {
  const title = spCallName(code.instance);
  const rows = code.blocks.flatMap((block) => [
    ...block.lines.map((line, index) => ({ block, line, first: index === 0 })),
    { block, line: undefined, first: block.lines.length === 0 },
  ]);
  return (
    <section className="loopopt-card" aria-label={T('{#0} 编译成的代码', title)}>
      <h3><code>{title}</code> → <Kind known={code.instance.result} /></h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的每一行编译成什么，可横向滚动', title)}>
        <table className="loopopt-table sp-made">
          <thead><tr><th>{T('块')}</th><th>{T('操作')}</th><th>{T('类型')}</th><th>{T('编译成')}</th></tr></thead>
          <tbody>
            {rows.map(({ block, line, first }) => {
              const typed = line && code.lines.get(line.id);
              const how = typed && (typed.how === 'dynamic' ? 'sp-dynamic' : typed.how === 'split' ? 'sp-split' : undefined);
              return (
                <tr key={`${block.id}/${line?.id ?? 'end'}`} className={how}>
                  <td>{first ? `#${block.id + 1}` : ''}</td>
                  <td><code>{line ? <><span>%{line.id}</span> {spText(line)}</> : spEndText(block.end)}</code></td>
                  <td>{typed ? <Kind known={typed.result} /> : '—'}</td>
                  <td>{line ? typed ? spMade(line, typed) : T('走不到') : block.end.kind === 'return' ? T('返回') : T('跳转')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{sentences([
        T('指令 {#0} 条，跳转和返回也算在内。', code.size),
        ...(code.copied.length ? [T('内联进来的函数：{#0}。名字里带点的变量是从那里来的。', code.copied.join(T('、')))] : []),
      ])}</p>
    </section>
  );
}

/* ----------------------------------------------------------------- compare */

function CompareTable({ analysis }: { analysis: SpAnalysis }) {
  const words = { same: T('正确'), different: T('算错了'), limited: T('碰到上限') };
  const compiled = (run: SpRun, value: string | number) => (run.id === 'interpret' ? '—' : value);
  const rows: [string, (run: SpRun) => string | number][] = [
    [T('结果'), (run) => words[spVerdict(analysis, run)]],
    [T('输出'), spOutput],
    [T('编译了几份代码'), (run) => compiled(run, run.compiled.length)],
    [T('其中扔掉的'), (run) => compiled(run, run.dropped)],
    [T('一共多少条指令'), (run) => compiled(run, sizeOf(run))],
    [T('执行了几次调用'), (run) => run.calls],
    [T('运行时看了几次类型'), (run) => run.checks],
    [T('运行时查了几次方法'), (run) => run.lookups],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{nameOf(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={spVerdict(analysis, run) === 'different' ? 'lcm-wrong' : undefined}>{value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function RunCards({ analysis, run }: { analysis: SpAnalysis; run: SpRun }) {
  const title = T('“{#0}”的结果', nameOf(run.id));
  const verdict = spVerdict(analysis, run);
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        <p>{T('输出：{#0}', spOutput(run))}</p>
        {run.error && <p>{T('报错：{#0}', run.error)}</p>}
        <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和逐句解释的结果一样') : verdict === 'limited' ? T('碰到了本页的上限，不能比较') : T('正确的输出是：{#0}', spOutput(analysis.runs[0]))}</p>
        {run.id === 'interpret' && <p>{T('它不生成代码，每次都重新看降低后的每一行。')}</p>}
        {run.compiled.length > SP_SHOWN.versions && <p>{T('一共编译了 {#0} 份，下面只列前 {#1} 份。', run.compiled.length, SP_SHOWN.versions)}</p>}
      </section>
      {run.compiled.slice(0, SP_SHOWN.versions).map((code, index) => <VersionCard key={index} code={code} />)}
    </>
  );
}

export function SpecializeView({ analysis, step }: { analysis: SpAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<SpVersionId>('careless');
  const types = runOf(analysis, 'types');
  return (
    <div className="loopopt-view lcm-view va-view sp-view">
      <div className="loopopt-status sp-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('函数 {#0} 个 · 编译了 {#1} 份 · 看类型 {#2} 次', analysis.functions.length, types.compiled.length, types.checks)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'lowered' && analysis.functions.map(({ method, code }) => (
        <LoweredCard key={method.id} title={T('{#0} 降低以后', `${method.name}(${method.params.map((param) => param.name).join(', ')})`)} blocks={code.blocks} />
      ))}
      {frame.kind === 'visit' && (
        <>
          <VisitCard visit={frame.visit} />
          <SourceCard analysis={analysis} spans={frame.visit.instance.code.blocks[frame.visit.block].lines} />
        </>
      )}
      {frame.kind === 'version' && <VersionCard code={frame.code} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('最外层的语句总是逐句解释，不计入看类型的次数；从那里调用函数，每次都要查一次方法。')}</p>
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种做法')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as SpVersionId)}>
              {SP_VERSIONS.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={runOf(analysis, picked)} />
        </>
      )}
    </div>
  );
}
