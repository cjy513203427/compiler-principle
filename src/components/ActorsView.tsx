import { useState, type ReactNode } from 'react';
import {
  AC_WAYS, acEventText, acFunctionName, acInstructionText, acMeaning, acShown, acWay,
  type AcAnalysis, type AcCard, type AcFrame, type AcRun, type AcSlice, type AcWayId,
} from '../compiler/actors';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-actors.css';

function phaseOf(frame: AcFrame) {
  switch (frame.kind) {
    case 'code': return T('编译成字节码');
    case 'slice': return T('一段一段地执行');
    case 'complete': return T('五种做法的对照');
  }
}

/** One function in the short form of the page; the funs written inside it come along. */
function CodeCard({ analysis, index }: { analysis: AcAnalysis; index: number }) {
  const { module } = analysis;
  const code = module.codes[index];
  const parts = [code, ...module.codes.filter((item) => item.parent === `${code.name}/${code.arity}`)];
  return (
    <section className="loopopt-card" aria-label={T('{#0} 的指令', acFunctionName(code))}>
      <h3>{T('{#0} 的指令', acFunctionName(code))}</h3>
      <pre className="ac-source"><code>{module.program.source.slice(code.start, code.end)}</code></pre>
      {parts.map((part) => {
        // Instructions that only move or build values share a row.
        const rows = acShown(part).reduce<{ labels: number[]; text: string[]; meaning: string; key: number }[]>((list, i, key) => {
          const last = list.at(-1);
          if (i.op === 'label') {
            if (last && !last.text.length) last.labels.push(i.label);
            else list.push({ labels: [i.label], text: [], meaning: '', key });
            return list;
          }
          const meaning = acMeaning(i);
          const text = acInstructionText(module, i);
          if (last && !last.text.length) Object.assign(last, { text: [text], meaning });
          else if (last && !meaning && !last.meaning) last.text.push(text);
          else list.push({ labels: [], text: [text], meaning, key });
          return list;
        }, []);
        return (
          <div key={part.name + part.entry}>
            {part !== code && <h4 className="ac-fun">{acFunctionName(part)}<code>{module.program.source.slice(part.start, part.end).replace(/\s+/g, ' ')}</code></h4>}
            <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的指令，可横向滚动', acFunctionName(part))}>
              <table className="loopopt-table ac-code">
                <thead><tr><th>{T('标号')}</th><th>{T('指令')}</th><th>{T('意思')}</th></tr></thead>
                <tbody>{rows.map(({ labels, text, meaning, key }) => <tr key={key} className={meaning ? 'told' : undefined}><td>{labels.join(', ')}</td><td>{text.map((line, at) => <code key={at}>{line}</code>)}</td><td>{meaning}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
        );
      })}
      <p className="figure-caption">{T('→ 后面是结果放在哪里，⇥ 后面是不成立时去的标号。')}</p>
    </section>
  );
}

const stateOf = ({ state }: AcCard) => ({ ready: T('在排队'), waiting: T('在等信'), done: T('结束了'), crashed: T('出错停下') })[state];

/** Every actor with its mailbox and its block of memory: the heap grows from the left, the stack from the right. */
function Board({ run, slice }: { run: AcRun; slice: AcSlice }) {
  return (
    <section className="loopopt-card" aria-label={T('所有的 Actor')}>
      <h3>{T('所有的 Actor')}</h3>
      <ul className="ac-board">
        {slice.board!.map((card, index) => (
          <li key={card.name} className={[card.state, index === slice.actor ? 'now' : ''].join(' ').trim()} aria-label={card.name}>
            <h4><code>{card.name}</code><small>{stateOf(card)}{index === slice.actor ? ` · ${T('刚执行过')}` : ''}</small></h4>
            {card.size > 0 ? (
              <>
                <p>{T('信箱：')}{card.mailbox.length ? card.mailbox.map((letter, at) => <code key={at} className="ac-letter">{letter}</code>) : T('空的')}</p>
                <div className="ac-block" aria-hidden="true"><span className="heap" style={{ width: `${Math.min(100, (100 * card.heap) / card.size)}%` }} /><span className="stack" style={{ width: `${Math.min(100, (100 * card.stack) / card.size)}%` }} /></div>
                <p className="ac-words">{T('堆 {#0} · 栈 {#1} · 一共 {#2} 个字', card.heap, card.stack, card.size)}</p>
              </>
            ) : <p>{card.error ? T('原因：{#0}。内存已经还掉。', card.error) : T('内存已经还掉。')}</p>}
          </li>
        ))}
      </ul>
      {run.slices.indexOf(slice) === run.slices.length - 1 && <p className="figure-caption">{T('一个字放得下一个数或一个地址。列表的一格占 2 个字，元组占项数加 1 个字。')}</p>}
    </section>
  );
}
function Events({ slice }: { slice: AcSlice }) {
  return (
    <section className="loopopt-card" aria-label={T('这一段里发生的事')}>
      <h3>{T('这一段里发生的事')}</h3>
      {slice.events.length ? <ol className="ac-events">{slice.events.map((event, index) => <li key={index} className={event.kind}>{acEventText(event)}</li>)}</ol> : <p>{T('只是计算，没有收信，也没有写信。')}</p>}
    </section>
  );
}

function CompareTable({ runs }: { runs: AcRun[] }) {
  const rows: [string, (run: AcRun) => ReactNode][] = [
    [T('全部做完要几步'), (run) => (run.limited ? T('没做完') : run.time)],
    [T('分成几段'), (run) => run.slices.length],
    [T('最久一次排队几步'), (run) => <>{run.longest.steps}{run.longest.steps > 0 && <small>{run.actors[run.longest.actor].name}</small>}</>],
    [T('复制的字'), (run) => run.copied],
    [T('收垃圾几次'), (run) => run.collections],
    [T('一次最多搬几个字'), (run) => run.pause],
    [T('那一次停下几个 Actor'), (run) => run.stopped],
    [T('没收过垃圾就结束的'), (run) => run.spared],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare ac-compare">
        <thead><tr><th>{T('做法')}</th>{runs.map((run) => <th key={run.id}>{acWay(run.id).label()}</th>)}</tr></thead>
        <tbody>{rows.map(([name, value]) => <tr key={name}><td>{name}</td>{runs.map((run) => <td key={run.id}>{value(run)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Who runs when, drawn from the slices of one way. */
function Timeline({ analysis }: { analysis: AcAnalysis }) {
  const [way, setWay] = useState<AcWayId>('wait');
  const run = analysis.runs.find((item) => item.id === way)!;
  const place = (from: number, to: number) => ({ left: `${(100 * from) / run.time}%`, width: `${(100 * (to - from)) / run.time}%` });
  return (
    <>
      <label className="lcm-pick"><span>{T('查看哪一种做法')}</span>
        <select value={way} onChange={(event) => setWay(event.target.value as AcWayId)}>{AC_WAYS.map(({ id, label }) => <option key={id} value={id}>{label()}</option>)}</select>
      </label>
      <section className="loopopt-card" aria-label={T('谁在什么时候执行')}>
        <h3>{T('谁在什么时候执行')}</h3>
        <dl className="ac-timeline">
          {run.actors.map((actor, index) => {
            const own = run.slices.filter((slice) => slice.actor === index);
            return (
              <div key={actor.name}>
                <dt><code>{actor.name}</code></dt>
                <dd><span className="ac-track" aria-hidden="true">
                  {own.map((slice) => <span key={slice.start} className="queued" style={place(slice.start - slice.waited, slice.start)} />)}
                  {own.map((slice) => <span key={`run ${slice.start}`} className={slice.thread ? 'second' : 'first'} style={place(slice.start, slice.end)} />)}
                </span><small>{T('执行 {#0} 步，排队 {#1} 步', own.reduce((sum, slice) => sum + slice.end - slice.start, 0), own.reduce((sum, slice) => sum + slice.waited, 0))}</small></dd>
              </div>
            );
          })}
        </dl>
        <p className="figure-caption">{acWay(way).threads > 1 ? T('从左到右是时间。深色是在执行，两种颜色是两个线程；浅色是可以执行、却在排队。') : T('从左到右是时间。深色是在执行，浅色是可以执行、却在排队。')}</p>
        <h4 className="ac-output">{T('打印出来的')}</h4>
        {run.prints.length ? <ol className="ac-prints">{run.prints.map(({ by, text }, index) => <li key={index}><code>{text}</code>{by !== 'main' && <small>{by}</small>}</li>)}</ol> : <p>{T('什么也没有打印。')}</p>}
      </section>
    </>
  );
}

export function ActorsView({ analysis, step }: { analysis: AcAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const count = analysis.runs.find((run) => run.id === 'count')!;
  const slice = frame.kind === 'slice' ? count.slices[frame.slice] : undefined;
  const { program } = analysis.module;
  return (
    <div className="loopopt-view lcm-view va-view ac-view">
      <div className="loopopt-status ac-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{slice && frame.kind === 'slice' ? T('第 {#0} 段，{#1} · 第 {#2} 到 {#3} 步', frame.slice + 1, count.actors[slice.actor].name, slice.start, slice.end) : T('记满 {#0} 次就换 · 每个 Actor 开始有 {#1} 个字', program.budget, program.heap)}</span>
      </div>
      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>
      {frame.kind === 'code' && <CodeCard analysis={analysis} index={frame.code} />}
      {slice && <><Events slice={slice} /><Board run={count} slice={slice} /></>}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable runs={analysis.runs} />
            <p className="figure-caption">{T('一条指令算一步，复制一个字算一步，收垃圾时留下一个字也算一步。后两列都是数够次数就换，各改了一处。')}</p>
          </section>
          <Timeline key={program.source} analysis={analysis} />
        </>
      )}
    </div>
  );
}
