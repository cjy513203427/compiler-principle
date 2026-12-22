import { useState } from 'react';
import { typeText } from '../compiler/genericlang';
import {
  agrees, GEN_VERSIONS, genText, genVersionName, linesOf, shortKey, sizeText,
  type GenAnalysis, type GenCall, type GenFrame, type GenInstruction, type GenRun, type GenUnit, type GenVersionId,
} from '../compiler/generics';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-generics.css';

function phaseOf(frame: GenFrame) {
  switch (frame.kind) {
    case 'body': return T('检查函数体');
    case 'site': return T('推出类型实参');
    case 'copy': return T('单态化 · 列出要做的副本');
    case 'mono': return T('单态化 · 结果');
    case 'shape': return genVersionName('shape');
    case 'dict': return genVersionName('dict');
    case 'erase': return genVersionName('erase');
    case 'call': return T('真实执行');
    case 'careless': return genVersionName('careless');
    case 'complete': return T('五种做法的对照');
  }
}

/* ------------------------------------------------------------------- code */

/** What a line is about, so that the listing can mark it; the text says the same. */
function toneOf(inst: GenInstruction) {
  if (inst.op === 'label') return 'gen-label';
  if (inst.op === 'size' || inst.op === 'sum' || inst.op === 'dict' || (inst.op === 'method' && inst.via)) return 'gen-dict';
  if (inst.op === 'box' || inst.op === 'unbox' || inst.op === 'cast' || inst.op === 'new' || inst.op === 'get' || inst.op === 'method') return 'gen-ref';
  return inst.op === 'call' ? 'gen-call' : '';
}
function headOf(unit: GenUnit) {
  const params = unit.params.map(({ name, size }) => (size === 1 ? name : `${name}:${size}`)).join(', ');
  return `${shortKey(unit.key.replace('~bridge', ''))}(${unit.dicts.length ? `${unit.dicts.join(', ')}; ` : ''}${unit.kind === 'main' ? '' : params})`;
}
function CodeCard({ unit, open = true }: { unit: GenUnit; open?: boolean }) {
  const head = headOf(unit);
  const title = unit.kind === 'main' ? T('主程序的代码：{#0} 条', linesOf(unit)) : unit.kind === 'bridge' ? T('{#0} 的桥接方法：{#1} 条', head, linesOf(unit)) : T('{#0} 的代码：{#1} 条', head, linesOf(unit));
  // A label is a place, not an instruction, so it gets no number and the last number is the count in the heading.
  let line = 0;
  const listing = (
    <div className="code-rows loopopt-rows gen-code" role="list" aria-label={title}>
      {unit.code.map((inst, index) => (
        <div role="listitem" key={index} className={`code-row ${toneOf(inst)}`}><span>{inst.op === 'label' ? '' : ++line}</span><code>{genText(inst)}</code></div>
      ))}
    </div>
  );
  return (
    <section className="loopopt-card" aria-label={title}>
      {open ? <><h3>{title}</h3>{listing}</> : <details><summary>{title}</summary>{listing}</details>}
    </section>
  );
}
function Legend({ id }: { id: GenVersionId }) {
  return (
    <p className="figure-caption gen-legend">
      {id === 'erase' ? T('box 是装箱，unbox 是拆箱；(Point) x 是核对 x 指向的真是一个 Point；p->x 是沿着引用去取；a->before(b) 是按 a 指向的对象去找方法。')
        : id === 'dict' ? T('D#T 是 T 的字典，#T 是从里面读出来的大小，&int 是编译时排好的字典。x:#T 是搬 #T 格，p.second@#A 是从第 #A 格开始取。')
          : id === 'mono' ? T('x:2 是搬 2 格，不写就是 1 格；p.y@1 是从第 1 格开始取，格子从 0 数起。')
            : T('x:2 是搬 2 格，不写就是 1 格；p.y@1 是从第 1 格开始取；D#T 是 T 的字典，&int 是编译时排好的字典。')}
    </p>
  );
}
const unitsOf = (analysis: GenAnalysis, id: GenVersionId) => [...analysis.compilations[id].units.values()];
/** The copies made from the generic functions first, then the rest of the program folded up. */
function CodeCards({ analysis, id, limit = 3, main = true }: { analysis: GenAnalysis; id: GenVersionId; limit?: number; main?: boolean }) {
  const units = unitsOf(analysis, id);
  const generic = units.filter((unit) => unit.kind === 'generic');
  return (
    <>
      <Legend id={id} />
      <div className="gen-codes">
        {generic.map((unit, index) => <CodeCard key={unit.key} unit={unit} open={index < limit} />)}
        {main && units.filter((unit) => unit.kind !== 'generic').map((unit) => <CodeCard key={unit.key} unit={unit} open={false} />)}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ tables */

function BodyCard({ analysis, fn }: { analysis: GenAnalysis; fn: string }) {
  const { program } = analysis;
  const def = program.functions.get(fn)!;
  return (
    <section className="loopopt-card" aria-label={T('{#0} 的变量有多大', fn)}>
      <h3>{T('{#0} 的变量有多大', fn)}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('变量与大小，可横向滚动')}>
        <table className="loopopt-table">
          <thead><tr><th>{T('变量')}</th><th>{T('类型')}</th><th>{T('占几格')}</th></tr></thead>
          <tbody>
            {def.slots.map((slot) => <tr key={slot.name}><td><code>{slot.name}</code></td><td><code>{typeText(slot.type)}</code></td><td><code>{sizeText(slot.type, program)}</code></td></tr>)}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('一个整数占一格，一个列表也占一格，因为它只是引用。结构体占几格，看它的字段加起来有几格。')}</p>
    </section>
  );
}

function SiteCard({ analysis, index }: { analysis: GenAnalysis; index: number }) {
  const site = analysis.program.calls[index];
  return (
    <section className="loopopt-card" aria-label={T('这次调用的类型实参')}>
      <h3>{T('这次调用的类型实参')}</h3>
      <p><code>{site.text}</code></p>
      <div className="table-scroll" tabIndex={0} aria-label={T('形参与实参的类型，可横向滚动')}>
        <table className="loopopt-table">
          <thead><tr><th>{T('形参名')}</th><th>{T('形参的类型')}</th><th>{T('实参')}</th><th>{T('实参的类型')}</th></tr></thead>
          <tbody>
            {site.args.map((arg) => <tr key={arg.name}><td><code>{arg.name}</code></td><td><code>{typeText(arg.declared)}</code></td><td><code>{arg.text}</code></td><td><code>{typeText(arg.actual)}</code></td></tr>)}
          </tbody>
        </table>
      </div>
      <ul className="gen-found">
        {site.typeArgs.map((arg) => (
          <li key={arg.name}><code>{`${arg.name} = ${typeText(arg.type)}`}</code>
            {arg.bounds.map((trait) => <span key={trait}>{arg.type.kind === 'param' ? T('约束 {#0} 由外层函数的 {#1} 保证', trait, arg.type.name) : T('约束 {#0} 由 {#1} 保证', trait, `impl ${trait} for ${typeText(arg.type)}`)}</span>)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The list the compiler works through: what is compiled, what is waiting, and who asked for it first. */
function CopiesCard({ analysis, index }: { analysis: GenAnalysis; index: number }) {
  const { steps, blocked } = analysis.compilations.mono;
  const current = steps[index];
  const asked = new Map<string, string>();
  steps.slice(0, index + 1).forEach((step) => step.found.forEach((item) => { if (item.fresh && !asked.has(item.unit)) asked.set(item.unit, step.unit); }));
  const done = new Set(steps.slice(0, index).map((step) => step.unit));
  const never = blocked && index === steps.length - 1 ? blocked.chain.at(-1) : undefined;
  return (
    <section className="loopopt-card" aria-label={T('要做的副本')}>
      <h3>{T('要做的副本')}</h3>
      {asked.size ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('副本清单，可横向滚动')}>
          <table className="loopopt-table gen-list">
            <thead><tr><th>{T('副本')}</th><th>{T('状态')}</th><th>{T('谁先要用它')}</th></tr></thead>
            <tbody>
              {[...asked].map(([unit, by], row) => (
                <tr key={unit} className={unit === current.unit ? 'current' : undefined}>
                  <td><code>{shortKey(unit)}</code>{never && <small>{T('第 {#0} 层', row + 1)}</small>}</td>
                  <td>{unit === never ? T('不再做了') : done.has(unit) ? T('已编译') : unit === current.unit ? T('正在编译') : T('在清单上')}</td>
                  <td><code>{by === 'main' ? 'main' : shortKey(by)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>{T('还没有要做的副本。')}</p>}
    </section>
  );
}

function GroupsCard({ analysis }: { analysis: GenAnalysis }) {
  return (
    <section className="loopopt-card" aria-label={T('哪些类型合用一份')}>
      <h3>{T('哪些类型合用一份')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('布局与类型，可横向滚动')}>
        <table className="loopopt-table gen-groups">
          <thead><tr><th>{T('按布局做的副本')}</th><th>{T('单态化时的副本')}</th></tr></thead>
          <tbody>
            {analysis.groups.map(({ unit, members }) => (
              <tr key={unit}><td><code>{unit}</code></td><td>{members.map((member) => <code key={member} className="gen-cell">{shortKey(member)}</code>)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('方括号里是每个类型参数的布局，一格写一个词：int 是整数，ref 是指向列表的引用；几个类型参数之间用竖线隔开。')}</p>
    </section>
  );
}

function DictionariesCard({ analysis }: { analysis: GenAnalysis }) {
  return (
    <section className="loopopt-card" aria-label={T('编译时排好的字典')}>
      <h3>{T('编译时排好的字典')}</h3>
      {analysis.dictionaries.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('字典，可横向滚动')}>
          <table className="loopopt-table gen-groups">
            <thead><tr><th>{T('字典')}</th><th>size</th><th>{T('方法')}</th></tr></thead>
            <tbody>
              {analysis.dictionaries.map((row) => (
                <tr key={row.type}><td><code>{shortKey(`&${row.type}`)}</code></td><td>{row.size}</td><td>{row.methods.length ? row.methods.map((method) => <code key={method} className="gen-cell">{method}</code>) : '—'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>{T('没有调用带类型参数的函数，用不到字典。')}</p>}
    </section>
  );
}

const Cells = ({ cells }: { cells: string[] }) => <>{cells.map((cell, index) => <code key={index} className="gen-cell">{cell}</code>)}</>;
const SHOWN = 12;
function Passed({ call }: { call: GenCall }) {
  return (
    <ul className="gen-passed">
      {call.dicts.map((dict) => <li key={dict.name}><b>{dict.name}</b> <code className="gen-cell gen-cell-dict">{`&${shortKey(dict.type)}`}</code></li>)}
      {call.args.map((arg) => (
        <li key={arg.name}><b>{arg.name}</b> <Cells cells={arg.cells} />
          {arg.list && <span className="gen-inside">{T('里面有 {#0} 个元素：', arg.list.length)}<Cells cells={arg.list.cells.slice(0, SHOWN)} />{arg.list.cells.length > SHOWN && '…'}</span>}
        </li>
      ))}
    </ul>
  );
}
function CallCard({ analysis, index }: { analysis: GenAnalysis; index: number }) {
  const { fn } = analysis.runs.find((run) => run.id === 'dict')!.calls[index];
  const title = T('第 {#0} 次调用泛型函数：{#1}', index + 1, fn);
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('五种做法递过去的东西，可横向滚动')}>
        <table className="loopopt-table gen-calls">
          <thead><tr><th>{T('做法')}</th><th>{T('递过去的')}</th><th>{T('得到的')}</th></tr></thead>
          <tbody>
            {analysis.runs.map((run) => {
              const call = run.calls[index];
              return (
                <tr key={run.id}>
                  <th scope="row">{genVersionName(run.id)}</th>
                  <td>{call ? <Passed call={call} /> : run.blocked ? T('没有编译出来') : '—'}</td>
                  <td>{call?.result?.length ? <Cells cells={call.result} /> : call && !call.result ? T('没有返回') : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('一个方框是一格。→ 开头的是引用，括号里是它指向的对象里放着什么；list1 这样的是指向列表的引用。')}</p>
    </section>
  );
}

const outputText = (run: { output: number[] }) => run.output.join(' ') || '—';
function RunCard({ analysis, run }: { analysis: GenAnalysis; run: GenRun }) {
  const { reference } = analysis;
  const same = agrees(run, reference);
  const title = T('“{#0}”的运行结果', genVersionName(run.id));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      {run.blocked ? <p className="gen-wrong">{T('没有编译出来：{#0}', run.blocked.message)}</p> : (
        <>
          <p>{Tx('输出：{#0}', <code>{outputText(run)}</code>)}</p>
          {run.error && <p className={same ? undefined : 'gen-wrong'}>{T('报错：{#0}', run.error)}</p>}
          <p className={same ? 'loopopt-yes' : 'gen-wrong'}>{same ? T('和直接走语法树的解释器一样')
            : run.limited || reference.limited ? T('碰到了本页的上限，不能和解释器比较') : T('和直接走语法树的解释器不一样，应该是 {#0}', outputText(reference))}</p>
        </>
      )}
    </section>
  );
}

function CompareTable({ analysis }: { analysis: GenAnalysis }) {
  const rows: [string, (run: GenRun) => string | number][] = [
    [T('输出'), outputText],
    [T('运行时错误'), (run) => (run.error ? T('有') : '—')],
    [T('泛型函数的副本'), (run) => run.copies],
    [T('代码一共几条'), (run) => run.lines],
    [T('执行的指令'), (run) => run.instructions],
    [T('搬动的格子'), (run) => run.moved],
    [T('给整数装箱'), (run) => run.boxes],
    [T('在堆上建结构体'), (run) => run.objects],
    [T('核对类型'), (run) => run.casts],
    [T('间接调用'), (run) => run.indirect],
    [T('读字典'), (run) => run.dictReads],
    [T('运行时造字典'), (run) => run.dictsBuilt],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{genVersionName(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value], row) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={agrees(run, analysis.reference) ? undefined : 'lcm-wrong'}>{run.blocked ? (row ? '—' : T('编译不出来')) : value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GenericsView({ analysis, step }: { analysis: GenAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<GenVersionId>('dict');
  const run = (id: GenVersionId) => analysis.runs.find((item) => item.id === id)!;
  const { mono } = analysis.compilations;
  const unit = frame.kind === 'copy' ? mono.units.get(mono.steps[frame.index!].unit)! : undefined;
  const copies = (id: GenVersionId) => (run(id).blocked ? T('做不完') : run(id).copies);
  return (
    <div className="loopopt-view lcm-view gen-view">
      <div className="loopopt-status gen-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('泛型函数 {#0} 个 · 副本：单态化 {#1}，按布局 {#2}，传字典 {#3}，类型擦除 {#4}', analysis.generic.length, copies('mono'), copies('shape'), copies('dict'), copies('erase'))}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'body' && <BodyCard analysis={analysis} fn={frame.fn} />}
      {frame.kind === 'site' && <><SiteCard analysis={analysis} index={frame.index!} /><BodyCard analysis={analysis} fn={frame.fn} /></>}
      {frame.kind === 'copy' && <><CopiesCard analysis={analysis} index={frame.index!} /><Legend id="mono" /><CodeCard unit={unit!} /></>}
      {frame.kind === 'mono' && <>{run('mono').blocked ? <CopiesCard analysis={analysis} index={mono.steps.length - 1} /> : <CodeCards analysis={analysis} id="mono" limit={4} />}</>}
      {frame.kind === 'shape' && <>{!run('shape').blocked && <GroupsCard analysis={analysis} />}<CodeCards analysis={analysis} id="shape" limit={2} main={!run('shape').blocked} /></>}
      {frame.kind === 'dict' && <><DictionariesCard analysis={analysis} /><CodeCards analysis={analysis} id="dict" /></>}
      {frame.kind === 'erase' && <CodeCards analysis={analysis} id="erase" />}
      {frame.kind === 'call' && <CallCard analysis={analysis} index={frame.index!} />}
      {frame.kind === 'careless' && <><RunCard analysis={analysis} run={run('careless')} /><CodeCards analysis={analysis} id="careless" /></>}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种做法')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as GenVersionId)}>
              {GEN_VERSIONS.map((id) => <option key={id} value={id}>{genVersionName(id)}</option>)}
            </select>
          </label>
          <RunCard analysis={analysis} run={run(picked)} />
          {!run(picked).blocked && <CodeCards key={picked} analysis={analysis} id={picked} limit={0} />}
        </>
      )}
    </div>
  );
}
