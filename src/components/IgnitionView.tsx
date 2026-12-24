import { useState } from 'react';
import {
  IG_VERSIONS, igBeside, igFunctionName, igHeld, igMnemonic, igNames, igOutput, igReading, igRegister, igValue, igVariableOf, igVerdict,
  type IgAnalysis, type IgCode, type IgFrame, type IgInstruction, type IgListing, type IgRun, type IgTrace, type IgVersionId,
} from '../compiler/ignition';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-ignition.css';

const nameOf = (id: IgVersionId) => IG_VERSIONS.find((item) => item.id === id)!.name;
const runOf = (analysis: IgAnalysis, id: IgVersionId) => analysis.runs.find((run) => run.id === id)!;
const codeOf = (analysis: IgAnalysis, id: IgVersionId, fn: number) => runOf(analysis, id).listings[fn].code as IgCode;
const hex = (byte: number) => byte.toString(16).padStart(2, '0');

function phaseOf(frame: IgFrame) {
  switch (frame.kind) {
    case 'layout': return T('栈帧里的寄存器');
    case 'code': return T('生成的字节码');
    case 'step': return T('一条一条地执行');
    case 'run': return nameOf(frame.version);
    case 'complete': return T('五种代码的对照');
  }
}

/* ------------------------------------------------------------------- frame */

interface Row { offset: number; what: string; reg?: number; kind: 'param' | 'fixed' | 'local' | 'temporary' }
/** The frame as V8 lays it out (frame-constants.h), from high addresses to low ones. */
function rowsOf({ fn, registers }: IgCode): Row[] {
  const fixed: [number, string][] = [
    [2, 'this'], [1, T('返回地址')], [0, T('调用者的帧指针')], [-1, T('上下文对象')], [-2, T('正在执行的函数')], [-3, T('实参的个数')],
    [-4, T('字节码在哪里')], [-5, T('执行到第几个字节')], [-6, T('反馈向量')],
  ];
  const names = igNames(fn);
  const params = names.filter(({ reg }) => reg < 0).reverse().map(({ reg, name }): Row => ({ offset: -7 - reg, reg, what: T('参数 {#0}', name), kind: 'param' }));
  const rest = Array.from({ length: registers }, (_, reg): Row => {
    const name = names.find((item) => item.reg === reg)?.name;
    return { offset: -7 - reg, reg, what: name ? T('变量 {#0}', name) : T('临时的中间结果'), kind: name ? 'local' : 'temporary' };
  });
  return [...params, ...fixed.map(([offset, what]): Row => ({ offset, what, kind: 'fixed' })), ...rest];
}
function LayoutCard({ code }: { code: IgCode }) {
  const title = T('栈帧的每一格');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('栈帧从上到下的每一格，可横向滚动')}>
        <table className="loopopt-table ig-frame">
          <thead><tr><th>{T('离帧指针几格')}</th><th>{T('放什么')}</th><th>{T('寄存器的名字')}</th><th>{T('指令里的字节')}</th></tr></thead>
          <tbody>
            {rowsOf(code).map((row) => (
              <tr key={row.offset} className={`ig-${row.kind}`}>
                <td>{row.offset > 0 ? `+${row.offset}` : row.offset === 0 ? '0' : `−${-row.offset}`}</td><td>{row.what}</td>
                <td>{row.reg === undefined ? '' : <code>{igRegister(row.reg)}</code>}</td><td>{row.reg === undefined ? '' : <code>{hex(row.offset & 0xff)}</code>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('每格 8 个字节，上面的地址高。累加器不在这里，它是处理器的寄存器。')}</p>
    </section>
  );
}

/* ---------------------------------------------------------------- listings */

function SourceCard({ analysis, start, end }: { analysis: IgAnalysis; start: number; end: number }) {
  const title = T('源程序');
  let at = 0;
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows ig-code" role="list" aria-label={title} tabIndex={0}>
        {analysis.source.split('\n').map((text, index) => {
          const from = at;
          at += text.length + 1;
          const [left, right] = [Math.max(start, from) - from, Math.min(end, from + text.length) - from];
          // Code of several lines is marked at its first line only.
          const marked = left < right && start >= from;
          return (
            <div role="listitem" key={index} className="code-row">
              <span>{index + 1}</span>
              <code>{marked ? <>{text.slice(0, left)}<mark>{text.slice(left, right)}</mark>{text.slice(right)}</> : text || ' '}</code>
            </div>
          );
        })}
      </div>
    </section>
  );
}
function CodeCard({ code, current }: { code: IgCode; current?: number }) {
  const title = T('字节码：{#0}', igFunctionName(code.fn));
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每条字节码的位置、内容和作用，可横向滚动')}>
        <table className="loopopt-table ig-listing">
          <thead><tr><th>{T('位置')}</th><th>{T('字节')}</th><th>{T('指令')}</th><th>{T('做什么')}</th></tr></thead>
          <tbody>
            {code.list.map((made, index) => (
              <tr key={index} className={index === current ? 'ig-now' : undefined} aria-current={index === current ? 'step' : undefined}>
                <td>{made.offset}</td><td><code>{made.bytes.map(hex).join(' ')}</code></td><td><code>{igMnemonic(made)}</code></td><td>{igReading(code, made)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('字节是十六进制的，第一个是操作码。方括号里：常数写它的值，跳转写要跳几个字节，运算最后的一个是反馈向量的格号。')}</p>
    </section>
  );
}
function BesideCard({ plain, v8 }: { plain: IgCode; v8: IgCode }) {
  const title = T('少写了哪些搬运');
  if (plain.list.length <= v8.list.length) return null;
  const cell = (list: IgInstruction[], other: IgInstruction[]) => {
    const moves = list.map((made) => ['Ldar', 'Star', 'Mov'].includes(made.op));
    return list.map((made, index) => {
      const gone = moves[index] ? !other.some((item) => igMnemonic(item) === igMnemonic(made)) : !other.length;
      return <code key={index} className={gone ? 'ig-gone' : undefined}>{igMnemonic(made)}</code>;
    });
  };
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('两种字节码并排，可横向滚动')}>
        <table className="loopopt-table ig-beside">
          <thead><tr><th>{T('每一步都搬：{#0} 条', plain.list.length)}</th><th>{T('V8 的做法：{#0} 条', v8.list.length)}</th></tr></thead>
          <tbody>
            {igBeside(plain, v8).map((row, index) => <tr key={index}><td>{cell(row.plain, row.v8)}</td><td>{cell(row.v8, row.plain)}</td></tr>)}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('底色标出的是只在一边出现的搬运。读的寄存器也可能不同：几个寄存器里是同一个值，读哪一个都行。')}</p>
    </section>
  );
}

/* ------------------------------------------------------------------- steps */

function StateCard({ item }: { item: IgTrace }) {
  const title = T('执行以后的累加器和寄存器');
  const regs = [...igNames(item.fn).filter(({ reg }) => reg < 0).map(({ reg }) => reg), ...item.registers.keys()];
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <ul className="ig-cells">
        <li className={/^(Star|Jump)/.test(item.code.list[item.index].op) || item.changed !== undefined ? 'ig-acc' : 'ig-acc ig-changed'}><span>{T('累加器')}</span><b>{igValue(item.acc)}</b></li>
        {regs.map((reg) => (
          <li key={reg} className={item.changed === reg ? 'ig-changed' : undefined}>
            <span>{igRegister(reg)}{igVariableOf(item.fn, reg) ? <em>{igVariableOf(item.fn, reg)}</em> : null}</span><b>{igHeld(item, reg)}</b>
          </li>
        ))}
      </ul>
      {item.depth > 0 && <p className="figure-caption">{T('这是第 {#0} 层调用自己的栈帧，外面几层的寄存器还在，没有画出来。', item.depth + 1)}</p>}
    </section>
  );
}

/* -------------------------------------------------------------------- runs */

function PlainListing({ listing }: { listing: IgListing }) {
  const { code } = listing;
  const rows = listing.kind === 'accumulator' ? listing.code.list.map((made) => ({ where: made.offset, text: igMnemonic(made), bytes: made.bytes.length }))
    : listing.code.list.map((made, index) => ({ where: index, text: [made.op, made.text.join(', '), made.target === undefined ? '' : `→ ${made.target}`].filter(Boolean).join(' '), bytes: made.bytes }));
  const title = igFunctionName(code.fn);
  return (
    <div className="ig-plain">
      <h4>{title}</h4>
      <div className="code-rows loopopt-rows ig-code" role="list" aria-label={title} tabIndex={0}>
        {rows.map((row, index) => <div role="listitem" key={index} className="code-row"><span>{row.where}</span><code>{row.text}</code><i>{row.bytes}</i></div>)}
      </div>
    </div>
  );
}
function RunCards({ analysis, run }: { analysis: IgAnalysis; run: IgRun }) {
  const verdict = igVerdict(run, analysis.right);
  const title = T('“{#0}”的结果', run.name);
  const listed = T('“{#0}”的代码', run.name);
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        <p>{T('输出：{#0}', igOutput(run.result))}</p>
        {run.result.error && <p>{T('报错：{#0}', run.result.error)}</p>}
        <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和 JavaScript 的结果一样')
          : verdict === 'limited' ? T('碰到了本页的上限，不能比较') : T('JavaScript 的输出是：{#0}', igOutput(analysis.right))}</p>
        <p>{sentences([
          T('执行了 {#0} 条指令，读了 {#1} 个字节的代码。', run.counts.steps, run.counts.fetched),
          T('读栈帧 {#0} 次，写 {#1} 次。', run.counts.reads, run.counts.writes),
        ])}</p>
      </section>
      <section className="loopopt-card" aria-label={listed}>
        <h3>{listed}</h3>
        <div className="ig-plains">{run.listings.map((listing, index) => <PlainListing key={index} listing={listing} />)}</div>
        <p className="figure-caption">{run.id === 'stack' || run.id === 'three' ? T('左边是第几条，右边是占几个字节，箭头后面是跳到第几条。t0、t1 是临时寄存器。') : T('左边是从第几个字节开始，右边是占几个字节。')}</p>
      </section>
    </>
  );
}
function CompareTable({ analysis }: { analysis: IgAnalysis }) {
  const words = { same: T('正确'), different: T('算错了'), limited: T('碰到上限') };
  const rows: [string, (run: IgRun) => string | number][] = [
    [T('结果'), (run) => words[igVerdict(run, analysis.right)]],
    [T('输出'), (run) => igOutput(run.result)],
    [T('代码有几条'), (run) => run.instructions],
    [T('代码有几个字节'), (run) => run.bytes],
    [T('其中反馈向量的格号'), (run) => run.feedback || '—'],
    [T('执行的指令'), (run) => run.counts.steps],
    [T('读写栈帧'), (run) => run.counts.reads + run.counts.writes],
    [T('一个栈帧最多几个格子'), (run) => run.frame],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种代码的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{run.name}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={igVerdict(run, analysis.right) === 'different' ? 'lcm-wrong' : undefined}>{value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function IgnitionView({ analysis, step }: { analysis: IgAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<IgVersionId>('stack');
  const item = frame.kind === 'step' ? analysis.trace[frame.step] : undefined;
  const at = item?.code.list[item.index].at;
  return (
    <div className="loopopt-view lcm-view va-view ig-view">
      <div className="loopopt-status ig-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('函数 {#0} 个 · V8 的字节码 {#1} 个字节', analysis.program.functions.length, runOf(analysis, 'v8').bytes)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'layout' && <LayoutCard code={codeOf(analysis, 'v8', 0)} />}
      {frame.kind === 'code' && (
        <>
          <CodeCard code={codeOf(analysis, 'v8', frame.fn)} />
          <BesideCard plain={codeOf(analysis, 'plain', frame.fn)} v8={codeOf(analysis, 'v8', frame.fn)} />
        </>
      )}
      {item && (
        <>
          <StateCard item={item} />
          <SourceCard analysis={analysis} start={at!.start} end={at!.end} />
          <CodeCard code={item.code} current={item.index} />
        </>
      )}
      {frame.kind === 'run' && <RunCards analysis={analysis} run={runOf(analysis, frame.version)} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种代码的对照')}>
            <h3>{T('五种代码的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('读写栈帧数的是一格一格的读和写，累加器和操作码都不算在内。前两种的指令格式是本页定的，后三种照 V8。')}</p>
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种代码')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as IgVersionId)}>
              {IG_VERSIONS.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={runOf(analysis, picked)} />
        </>
      )}
    </div>
  );
}
