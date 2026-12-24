import { useState } from 'react';
import {
  printFunction, ruleName, SU_VERSIONS, suOutput, suVerdict, suVersionName,
  type PrintedLine, type Rewrite, type SuAnalysis, type SuFrame, type SuPlace, type SuRun, type SuVersionId,
} from '../compiler/desugar';
import { instrText, whyText } from '../compiler/desugarcode';
import { SU_MAIN } from '../compiler/sugarlang';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-desugar.css';

function phaseOf(frame: SuFrame) {
  switch (frame.kind) {
    case 'sugar': return T('找出语法糖');
    case 'rewrite': return T('改写一处');
    case 'boxing': return T('装箱和拆箱');
    case 'simplify': return T('编译时就定下来');
    case 'program': return T('改写后的程序');
    case 'bytecode': return T('生成字节码');
    case 'run': return suVersionName(frame.version!);
    case 'complete': return T('五种做法的对照');
  }
}
const verdictWord = (run: SuRun, analysis: SuAnalysis) => {
  switch (suVerdict(run, analysis.reference)) {
    case 'same': return T('和源程序一样');
    case 'wrong': return T('结果错了');
    case 'blocked': return T('编译不过');
    case 'limited': return T('碰到上限');
  }
};

/* ------------------------------------------------------------------ source */

interface Mark { line: number; text: string; bad?: boolean }
function SourceCard({ analysis, marks }: { analysis: SuAnalysis; marks: Mark[] }) {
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
/** A piece of the rewritten program; lines that the compiler changed stand out. */
function CodeCard({ title, lines, caption }: { title: string; lines: PrintedLine[]; caption?: string }) {
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows va-code su-made" role="list" aria-label={title} tabIndex={0}>
        {lines.map((line, index) => (
          <div role="listitem" key={index} className={`code-row${line.made ? ' va-marked' : ''}`}><span>{index + 1}</span><code>{line.text || ' '}</code></div>
        ))}
      </div>
      {caption && <p className="figure-caption">{caption}</p>}
    </section>
  );
}
const programOf = (run: SuRun): PrintedLine[] =>
  run.lowered.functions.flatMap((fn, index) => [...(index ? [{ text: '', made: false }] : []), ...printFunction(fn, { fresh: run.id === 'fresh' })]);
const madeCaption = () => T('标出来的行是编译器改过的。名字带 $ 的变量是编译器加的，(let … in …) 表示先做前面几句，再取后面的值，Java 里没有这种写法。');

/* --------------------------------------------------------------- rewriting */

function RewriteCards({ analysis, place }: { analysis: SuAnalysis; place: SuPlace }) {
  const { rewrite, versions } = place;
  // Versions that write the same thing share a row.
  const groups = new Map<string, SuVersionId[]>();
  for (const id of SU_VERSIONS) {
    const text = versions[id]?.after.join('\n') ?? '—';
    groups.set(text, [...(groups.get(text) ?? []), id]);
  }
  const titles = { pair: T('改写前和改写后'), temps: T('编译器加的变量'), others: T('每种做法把它改成什么') };
  return (
    <>
      <section className="loopopt-card" aria-label={titles.pair}>
        <h3>{titles.pair}</h3>
        <div className="su-pair">
          <div><h4>{T('源程序')}</h4><pre tabIndex={0} aria-label={T('改写前')}>{rewrite.before}</pre></div>
          <div><h4>{rewrite.kept ? T('原样留给字节码') : T('javac 改写成')}</h4><pre tabIndex={0} aria-label={T('改写后')}>{rewrite.after.join('\n')}</pre></div>
        </div>
      </section>
      {rewrite.temps.length > 0 && (
        <section className="loopopt-card" aria-label={titles.temps}>
          <h3>{titles.temps}</h3>
          <div className="table-scroll" tabIndex={0} aria-label={T('加了哪些变量，可横向滚动')}>
            <table className="loopopt-table su-temps">
              <thead><tr><th>{T('变量名')}</th><th>{T('类型')}</th><th>{T('先存进去的值')}</th></tr></thead>
              <tbody>{rewrite.temps.map((temp) => <tr key={temp.name}><td><code>{temp.name}</code></td><td><code>{temp.type}</code></td><td><code>{temp.text}</code></td></tr>)}</tbody>
            </table>
          </div>
        </section>
      )}
      <section className="loopopt-card" aria-label={titles.others}>
        <h3>{titles.others}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('每种做法的改写结果，可横向滚动')}>
          <table className="loopopt-table su-versions">
            <thead><tr><th>{T('做法')}</th><th>{T('改写结果')}</th></tr></thead>
            <tbody>
              {[...groups].map(([text, ids]) => (
                <tr key={text}><th scope="row">{ids.map((id) => <div key={id}>{suVersionName(id)}</div>)}</th><td><pre>{text}</pre></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <SourceCard analysis={analysis} marks={[{ line: rewrite.line, text: ruleName(rewrite.rule) }]} />
    </>
  );
}
const ROWS = 12;
function SmallCard({ title, items }: { title: string; items: Rewrite[] }) {
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('改写前后，可横向滚动')}>
        <table className="loopopt-table su-small">
          <thead><tr><th>{T('行')}</th><th>{T('做了什么')}</th><th>{T('改写前')}</th><th>{T('改写后')}</th></tr></thead>
          <tbody>
            {items.slice(0, ROWS).map((item, index) => (
              <tr key={index}><td>{item.line}</td><td>{ruleName(item.rule)}</td><td><code>{item.before}</code></td><td>{item.after[0] === ';' ? T('整句去掉') : <pre>{item.after.join('\n')}</pre>}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {items.length > ROWS && <p className="figure-caption">{T('后面还有 {#0} 处，这里不再列出。', items.length - ROWS)}</p>}
    </section>
  );
}

/* ---------------------------------------------------------------- bytecode */

function BytecodeCard({ run }: { run: SuRun }) {
  const methods = [...run.code!.values()];
  const [picked, setPicked] = useState(SU_MAIN);
  const method = run.code!.get(picked) ?? methods.at(-1)!;
  const title = T('字节码 · {#0}', suVersionName(run.id));
  const name = (id: string) => (id === SU_MAIN ? T('主程序') : id);
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      {methods.length > 1 && (
        <label className="lcm-pick">
          <span>{T('查看哪一个函数')}</span>
          <select value={method.name} onChange={(event) => setPicked(event.target.value)}>
            {[...methods].reverse().map((item) => <option key={item.name} value={item.name}>{name(item.name)}</option>)}
          </select>
        </label>
      )}
      <p>{T('{#0} 条指令，{#1} 个字节，用到 {#2} 个变量的位置。', method.code.length, method.bytes, method.locals)}</p>
      {method.slots.length > 0 && <p className="su-slots">{Tx('变量的编号：{#0}', <>{method.slots.map((slot, index) => <code key={index} className={slot.made ? 'su-own' : undefined}>{`${slot.slot} ${slot.name}`}</code>)}</>)}</p>}
      <div className="table-scroll su-code" tabIndex={0} aria-label={T('指令，可滚动')}>
        <table className="loopopt-table">
          <thead><tr><th>{T('位置')}</th><th>{T('指令')}</th><th>{T('来自第几行')}</th><th>{T('为什么选它')}</th></tr></thead>
          <tbody>
            {method.code.map((instr) => (
              <tr key={instr.pc}><td>{instr.pc}</td><td><code>{instrText(instr)}</code></td><td>{instr.line}</td><td>{instr.why ? whyText(instr.why) : ''}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('位置按字节数，和 javap -c 显示的一样；常量池的编号换成了内容。同一个编号可以先后给几个变量用。')}</p>
    </section>
  );
}

/* -------------------------------------------------------------------- runs */

function RunCards({ analysis, run }: { analysis: SuAnalysis; run: SuRun }) {
  const { reference } = analysis;
  const verdict = suVerdict(run, reference);
  const title = T('“{#0}”的结果', suVersionName(run.id));
  const { captured, clash } = run.lowered;
  const marks: Mark[] = captured.map((item) => ({ line: item.line, text: T('{#0} 指错了', item.name), bad: true }));
  if (run.result?.error) marks.push({ line: run.result.line!, text: T('停在这里'), bad: verdict !== 'same' });
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        {run.result ? (
          <>
            <p>{Tx('输出：{#0}', <code>{suOutput(run.result)}</code>)}</p>
            {run.result.error && <p className={verdict === 'same' ? undefined : 'va-wrong'}>{T('报错：{#0}', run.result.error)}</p>}
            <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和直接解释源程序一样')
              : verdict === 'limited' ? T('碰到了本页的上限，不能和解释器比较')
                : reference.error ? T('直接解释源程序，输出是 {#0}，然后报错：{#1}', suOutput(reference), reference.error) : T('和直接解释源程序不一样，应该是 {#0}', suOutput(reference))}</p>
          </>
        ) : <p className="va-wrong">{run.blocked!.message}</p>}
      </section>
      {(marks.length > 0 || clash) && <SourceCard analysis={analysis} marks={marks} />}
      <CodeCard title={T('“{#0}”改写后的程序', suVersionName(run.id))} lines={programOf(run)} caption={madeCaption()} />
    </>
  );
}
function CompareTable({ analysis }: { analysis: SuAnalysis }) {
  const rows: [string, (run: SuRun) => string | number][] = [
    [T('结果'), (run) => verdictWord(run, analysis)],
    [T('输出'), (run) => suOutput(run.result!)],
    ...(analysis.runs.some((run) => run.result?.error) ? [[T('报错'), (run) => run.result!.error ?? '—'] as [string, (run: SuRun) => string]] : []),
    [T('执行的指令'), (run) => run.result!.steps],
    [T('字节码的字节数'), (run) => run.bytes],
    [T('编译器加的变量'), (run) => run.temps],
    [T('装箱次数'), (run) => run.result!.boxed],
    [T('真的新建的 Integer'), (run) => run.result!.allocated],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{suVersionName(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value], row) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={['wrong', 'blocked'].includes(suVerdict(run, analysis.reference)) ? 'lcm-wrong' : undefined}>{!run.result && row ? '—' : value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DesugarView({ analysis, step }: { analysis: SuAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<SuVersionId>('twice');
  const run = (id: SuVersionId) => analysis.runs.find((item) => item.id === id)!;
  const javac = run('javac');
  const { places, hidden, boxing, simplified } = analysis;
  return (
    <div className="loopopt-view lcm-view va-view su-view">
      <div className="loopopt-status su-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('语法糖 {#0} 处 · 编译器加了 {#1} 个变量 · 字节码 {#2} 字节', places.length + hidden, javac.temps, javac.bytes)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'sugar' && <SourceCard analysis={analysis} marks={[...places.map((place) => place.rewrite), ...boxing, ...simplified].map((item) => ({ line: item.line, text: ruleName(item.rule) }))} />}
      {frame.kind === 'rewrite' && <RewriteCards analysis={analysis} place={places[frame.index!]} />}
      {frame.kind === 'boxing' && <SmallCard title={T('每一处装箱和拆箱')} items={boxing} />}
      {frame.kind === 'simplify' && <SmallCard title={T('编译时就有结果的地方')} items={simplified} />}
      {frame.kind === 'program' && (
        <>
          <CodeCard title={T('改写后的程序')} lines={programOf(javac)} caption={madeCaption()} />
          <SourceCard analysis={analysis} marks={[]} />
        </>
      )}
      {frame.kind === 'bytecode' && <BytecodeCard run={javac} />}
      {frame.kind === 'run' && <RunCards analysis={analysis} run={run(frame.version!)} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种做法')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as SuVersionId)}>
              {SU_VERSIONS.map((id) => <option key={id} value={id}>{suVersionName(id)}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={run(picked)} />
          {run(picked).code && <BytecodeCard key={`${picked}-code`} run={run(picked)} />}
        </>
      )}
    </div>
  );
}
