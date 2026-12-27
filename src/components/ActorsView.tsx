import { useState, type ReactNode } from 'react';
import {
  AC_WAYS, acBytes, acEventText, acFunctionName, acInstructionText, acMeaning, acShown, acWay, acWired,
  type AcAnalysis, type AcCard, type AcFrame, type AcLetter, type AcRun, type AcSlice, type AcWayId,
} from '../compiler/actors';
import { sentences, T } from '../i18n';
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

const stateOf = ({ state, error }: AcCard) => ({ ready: T('在排队'), running: T('正在执行'), waiting: T('在等信'), done: T('结束了'), crashed: T('出错停下'), stopped: T('停下了'), gone: error ? T('没启动成') : T('跟着机器没了') })[state];

function Card({ card, now, at }: { card: AcCard; now: boolean; at: number }) {
  return (
    <li className={[card.state, now ? 'now' : ''].join(' ').trim()} aria-label={card.name}>
      <h4><code>{card.name}</code><small>{stateOf(card)}{card.limit !== undefined && ` · ${T('最多再等 {#0} 步', Math.max(0, card.limit - at))}`}{now ? ` · ${T('刚执行过')}` : ''}</small></h4>
      {card.alias && <p className="ac-alias">{card.ended === undefined ? T('名字：') : T('以前的名字：')}<code>{card.alias}</code></p>}
      {card.size > 0 ? (
        <>
          <p>{T('信箱：')}{card.mailbox.length ? card.mailbox.map((letter, at) => <code key={at} className="ac-letter">{letter}</code>) : T('空的')}</p>
          <div className="ac-block" aria-hidden="true"><span className="heap" style={{ width: `${Math.min(100, (100 * card.heap) / card.size)}%` }} /><span className="stack" style={{ width: `${Math.min(100, (100 * card.stack) / card.size)}%` }} /></div>
          <p className="ac-words">{T('堆 {#0} · 栈 {#1} · 一共 {#2} 个字', card.heap, card.stack, card.size)}</p>
        </>
      ) : <p>{card.state === 'gone' ? (card.error ? T('那台机器连不上，这个地址没有用。') : T('信箱和内存都没了。')) : card.error ? T('原因：{#0}。内存已经还掉。', card.error) : T('内存已经还掉。')}</p>}
    </li>
  );
}

/** Which actor a letter comes from or goes to; the request to start one goes to a machine. */
const ends = (run: AcRun, letter: AcLetter): [string, string] => [
  letter.kind === 'answer' ? run.machines[letter.machines[0]].name : run.actors[letter.from].name,
  letter.kind === 'start' || letter.to === undefined ? run.machines[letter.machines[1]]?.name ?? T('连不上的机器') : run.actors[letter.to].name,
];
const letterText = (letter: AcLetter) => (letter.kind === 'signal' ? T('信号：{#0}', letter.text) : letter.kind === 'start' ? T('请启动 {#0}', letter.text) : letter.kind === 'answer' ? T('答复：{#0}', letter.text) : letter.text);

/** Every actor with its mailbox and its block of memory: the heap grows from the left, the stack from the right. */
function Board({ run, slice }: { run: AcRun; slice: AcSlice }) {
  const cards = slice.board!;
  const travelling = run.letters.filter((letter) => letter.sent <= slice.end && slice.end < letter.arrives);
  return (
    <section className="loopopt-card" aria-label={T('所有的 Actor')}>
      <h3>{T('所有的 Actor')}</h3>
      {run.machines.map((machine, at) => {
        const own = <ul className="ac-board">{cards.map((card, index) => card.machine === at && <Card key={card.name} card={card} now={index === slice.actor} at={slice.end} />)}</ul>;
        if (run.machines.length === 1) return <div key={machine.name}>{own}</div>;
        const down = machine.down !== undefined && machine.down <= slice.end;
        return (
          <section key={machine.name} className={down ? 'ac-machine down' : 'ac-machine'} aria-label={T('机器 {#0}', machine.name)}>
            <h4><code>{machine.name}</code><small>{down ? T('关了') : T('开着')}</small></h4>
            {cards.some((card) => card.machine === at) ? own : <p>{T('还没有 Actor。')}</p>}
          </section>
        );
      })}
      {run.machines.length > 1 && (
        <section className="ac-road" aria-label={T('还在路上的')}>
          <h4>{T('还在路上的')}</h4>
          {travelling.length ? <ul>{travelling.map((letter, index) => { const [from, to] = ends(run, letter); return <li key={index}><code>{from} → {to}</code><span className="ac-letter">{letterText(letter)}</span><small>{T('还要 {#0} 步', letter.arrives - slice.end)}</small></li>; })}</ul> : <p>{T('没有。')}</p>}
        </section>
      )}
      {run.slices.indexOf(slice) === run.slices.length - 1 && <p className="figure-caption">{T('一个字放得下一个数或一个地址。列表的一格占 2 个字，元组占项数加 1 个字。')}</p>}
    </section>
  );
}
const fallen = ({ state }: AcCard) => state === 'crashed' || state === 'stopped';

/** Who started whom, and who is tied to whom. In the middle of a run only what matters now; at the end everybody. */
function Tree({ run, slice }: { run: AcRun; slice?: AcSlice }) {
  const cards = slice?.board ?? run.actors;
  const children = (parent?: number) => cards.flatMap((card, index) => (card.parent === parent ? [index] : []));
  const shown = (index: number): boolean => { const { ended } = cards[index]; return !slice || ended === undefined || ended >= slice.start || children(index).some(shown); };
  const branch = (parent?: number): ReactNode => {
    const own = children(parent).filter(shown);
    if (!own.length) return null;
    return (
      <ul>
        {own.map((index) => {
          const card = cards[index];
          const others = card.links.filter((id) => id !== card.parent && cards[id].parent !== index).map((id) => cards[id].name);
          const tied = card.tie ?? 'none';
          return (
            <li key={index} className={tied}>
              <div className={[card.state, slice && index === slice.actor ? 'now' : ''].join(' ').trim()}>
                <strong><code>{card.name}</code>{card.alias && <> · <code>{card.alias}</code></>}</strong>
                <span>{stateOf(card)}{card.error && card.state !== 'gone' && <>{T('：')}<code>{card.error}</code></>}</span>
                {card.traps && <span className="trap">{T('退出信号变成信')}</span>}
                {card.tie === 'monitor' && <span>{T('只是看着')}</span>}
                {parent !== undefined && !card.tie && <span>{T('没有连着')}</span>}
                {others.length > 0 && <span>{T('还连着 {#0}', others.join(', '))}</span>}
                {!slice && <small>{card.ended === undefined ? T('第 {#0} 步启动', card.born) : T('第 {#0} 步启动，第 {#1} 步停下', card.born, card.ended)}</small>}
              </div>
              {branch(index)}
            </li>
          );
        })}
      </ul>
    );
  };
  return (
    <section className="loopopt-card ac-tree" aria-label={T('谁启动了谁，谁和谁连着')}>
      <h3>{T('谁启动了谁，谁和谁连着')}</h3>
      {branch()}
      <p className="figure-caption">{sentences([T('实线是连在一起，虚线是没有连着。'), slice && T('早就停下的不再画。')])}</p>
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

/** The bytes of everything that this slice sent to another machine. */
function Bytes({ slice }: { slice: AcSlice }) {
  const sent = slice.events.flatMap((event) => (event.kind === 'mail' || event.kind === 'start' ? [event] : []));
  if (!sent.length) return null;
  return (
    <section className="loopopt-card" aria-label={T('写成字节')}>
      <h3>{T('写成字节')}</h3>
      {sent.map((event, index) => (
        <details key={index} className="ac-wire" open={index === 0}>
          <summary><code>{event.kind === 'mail' ? event.letter.text : event.name}</code><small>{T('{#0} 个字节', event.letter.wire!.size)}</small></summary>
          <ol>{event.letter.wire!.parts.map(({ bytes, means }, at) => <li key={at}><code>{bytes.join(' ')}</code><span>{means}</span></li>)}</ol>
        </details>
      ))}
      <p className="figure-caption">{T('每一段的第一个字节说明后面是什么：97 和 98 是整数，104 是元组，119 是原子，88 是地址。')}</p>
    </section>
  );
}

function CompareTable({ runs }: { runs: AcRun[] }) {
  const far = runs[0].machines.length > 1;
  const rows: [string, (run: AcRun) => ReactNode][] = [
    [T('全部做完要几步'), (run) => (run.limited ? T('没做完') : run.time)],
    [T('分成几段'), (run) => run.slices.length],
    [T('最久一次排队几步'), (run) => <>{run.longest.steps}{run.longest.steps > 0 && <small>{run.actors[run.longest.actor].name}</small>}</>],
    ...(far ? [[T('走网络几次'), (run) => acWired(run).length], [T('写成几个字节'), acBytes]] as [string, (run: AcRun) => ReactNode][] : []),
    [T('复制的字'), (run) => run.copied],
    [T('收垃圾几次'), (run) => run.collections],
    [T('一次最多搬几个字'), (run) => run.pause],
    [T('那一次停下几个 Actor'), (run) => run.stopped],
    [T('没收过垃圾就结束的'), (run) => run.spared],
    ...(runs.some((run) => run.timeouts > 0) ? [[T('几次等到时间用完'), (run) => run.timeouts]] as [string, (run: AcRun) => ReactNode][] : []),
    ...(runs.some((run) => run.linked > 0) ? [[T('一共启动过几个 Actor'), (run) => run.actors.length]] as [string, (run: AcRun) => ReactNode][] : []),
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

const ROW = 30;
const LEFT = 86;
const WIDE = 720;

/** Time runs to the right, every actor has a row, and each letter between two machines is a slanted line. */
function SpaceTime({ run }: { run: AcRun }) {
  const threads = acWay(run.id).threads;
  const end = Math.max(run.time, ...run.letters.map((letter) => letter.arrives));
  const x = (at: number) => LEFT + ((WIDE - LEFT - 12) * at) / end;
  const rows: { machine?: number; actor?: number }[] = run.machines.flatMap((_, machine) => [{ machine }, ...run.actors.flatMap((actor, index) => (actor.machine === machine ? [{ actor: index }] : []))]);
  const top = (index: number) => 8 + index * ROW;
  const line = (actor: number) => top(rows.findIndex((row) => row.actor === actor)) + ROW / 2;
  const machineLine = (machine: number) => top(rows.findIndex((row) => row.machine === machine)) + ROW / 2;
  const height = top(rows.length) + 26;
  const marks = [0, 1, 2, 3, 4].map((part) => Math.round((end * part) / 4));
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('时间和信，可横向滚动')}>
      <svg className="ac-space" viewBox={`0 0 ${WIDE} ${height}`} role="img" aria-label={T('每个 Actor 一行，斜线是两台机器之间的信。下面的表列出了每一封。')}>
        {rows.map((row, index) => (row.machine !== undefined ? (
          <g key={index}>
            <rect className="machine" x={0} y={top(index) + 4} width={WIDE} height={ROW - 8} rx={4} />
            <text className="name" x={6} y={top(index) + ROW / 2 + 4}>{run.machines[row.machine].name}</text>
          </g>
        ) : (
          <g key={index}>
            <text x={6} y={top(index) + ROW / 2 + 4}>{run.actors[row.actor!].name}</text>
            <line className="axis" x1={x(run.actors[row.actor!].born)} x2={x(run.actors[row.actor!].ended ?? end)} y1={top(index) + ROW / 2} y2={top(index) + ROW / 2} />
          </g>
        )))}
        {run.letters.map((letter, index) => {
          const from = letter.kind === 'answer' && letter.from === letter.to ? undefined : line(letter.from);
          const to = letter.kind === 'start' && letter.lost ? undefined : letter.to === undefined ? machineLine(letter.machines[1]) : line(letter.to);
          // The machine that a request never reached has no row.
          if (from === undefined || to === undefined) return null;
          const [x1, x2] = [x(letter.sent), x(letter.arrives)];
          return (
            <g key={index} className={`${letter.kind}${letter.lost ? ' lost' : ''}`}>
              <line x1={x1} x2={x2} y1={from} y2={to} />
              {letter.lost ? <path d={`M${x2 - 4} ${to - 4}l8 8m0 -8l-8 8`} /> : <circle cx={x2} cy={to} r={3} />}
            </g>
          );
        })}
        {run.slices.map((slice, index) => <rect key={index} className={slice.thread % threads ? 'second' : 'first'} x={x(slice.start)} y={line(slice.actor) - 6} width={Math.max(1.5, x(slice.end) - x(slice.start))} height={12} rx={1.5} />)}
        {run.actors.map((actor, index) => fallen(actor) && <path key={index} className="fallen" d={`M${x(actor.ended!) - 1} ${line(index) - 7}l8 14m0 -14l-8 14`} />)}
        {run.machines.map(({ down }, machine) => down !== undefined && (
          <g key={machine} className="off">
            <line x1={x(down)} x2={x(down)} y1={machineLine(machine) - ROW / 2 + 4} y2={machineLine(machine) + ROW * (0.5 + run.actors.filter((actor) => actor.machine === machine).length)} />
            <text x={x(down) + 6} y={machineLine(machine) + 4}>{T('关了')}</text>
          </g>
        ))}
        {marks.map((mark) => <text key={mark} className="mark" x={x(mark)} y={height - 8} textAnchor={mark === 0 ? 'start' : mark === end ? 'end' : 'middle'}>{mark}</text>)}
      </svg>
    </div>
  );
}

const SHOWN = 30;

function Letters({ run }: { run: AcRun }) {
  return (
    <>
      <div className="table-scroll" tabIndex={0} aria-label={T('两台机器之间的信，可横向滚动')}>
        <table className="loopopt-table ac-mail">
          <thead><tr><th>{T('从哪里到哪里')}</th><th>{T('写的是什么')}</th><th>{T('字节')}</th><th>{T('寄出')}</th><th>{T('收到')}</th></tr></thead>
          <tbody>{run.letters.slice(0, SHOWN).map((letter, index) => { const [from, to] = ends(run, letter); return <tr key={index} className={letter.lost ? 'lost' : undefined}><td><code>{from} → {to}</code></td><td>{letter.kind === 'cut' ? <>{T('连接断了：')}<code>{letter.text}</code></> : letter.kind === 'signal' ? <>{T('信号：')}<code>{letter.text}</code></> : letter.kind === 'letter' ? <code>{letter.text}</code> : letterText(letter)}</td><td>{letter.wire?.size ?? '—'}</td><td>{letter.sent}</td><td>{letter.lost ? T('丢了') : letter.arrives}</td></tr>; })}</tbody>
        </table>
      </div>
      {run.letters.length > SHOWN && <p className="figure-caption">{T('后面还有 {#0} 封。', run.letters.length - SHOWN)}</p>}
    </>
  );
}

/** Who runs when, drawn from the slices of one way. */
function Timeline({ analysis }: { analysis: AcAnalysis }) {
  const [way, setWay] = useState<AcWayId>('wait');
  const run = analysis.runs.find((item) => item.id === way)!;
  const far = run.machines.length > 1;
  const place = (from: number, to: number) => ({ left: `${(100 * from) / run.time}%`, width: `${(100 * (to - from)) / run.time}%` });
  return (
    <>
      <label className="lcm-pick"><span>{T('查看哪一种做法')}</span>
        <select value={way} onChange={(event) => setWay(event.target.value as AcWayId)}>{AC_WAYS.map(({ id, label }) => <option key={id} value={id}>{label()}</option>)}</select>
      </label>
      <section className="loopopt-card" aria-label={T('谁在什么时候执行')}>
        <h3>{T('谁在什么时候执行')}</h3>
        {far ? <SpaceTime run={run} /> : <dl className="ac-timeline">
          {run.actors.map((actor, index) => {
            const own = run.slices.filter((slice) => slice.actor === index);
            return (
              <div key={actor.name}>
                <dt><code>{actor.name}</code></dt>
                <dd><span className="ac-track" aria-hidden="true">
                  {run.linked > 0 && <span className="life" style={place(actor.born, actor.ended ?? run.time)} />}
                  {own.map((slice) => <span key={slice.start} className="queued" style={place(slice.start - slice.waited, slice.start)} />)}
                  {own.map((slice) => <span key={`run ${slice.start}`} className={slice.thread ? 'second' : 'first'} style={place(slice.start, slice.end)} />)}
                  {fallen(actor) && <span className="fallen" style={{ left: `${(100 * actor.ended!) / run.time}%` }} />}
                </span><small>{T('执行 {#0} 步，排队 {#1} 步', own.reduce((sum, slice) => sum + slice.end - slice.start, 0), own.reduce((sum, slice) => sum + slice.waited, 0))}{fallen(actor) && <> · {stateOf(actor)}{T('：')}<code>{actor.error}</code></>}</small></dd>
              </div>
            );
          })}
        </dl>}
        <p className="figure-caption">{sentences([
          far ? (acWay(way).threads > 1 ? T('从左到右是时间。色块是在执行，两种颜色是两个线程；斜线是走网络的信，虚线是请别的机器启动 Actor 和它的答复，叉是丢了的。') : T('从左到右是时间。色块是在执行；斜线是走网络的信，虚线是请别的机器启动 Actor 和它的答复，叉是丢了的。')) : acWay(way).threads > 1 ? T('从左到右是时间。深色是在执行，两种颜色是两个线程；浅色是可以执行、却在排队。') : T('从左到右是时间。深色是在执行，浅色是可以执行、却在排队。'),
          run.actors.some(fallen) && (far ? T('紫色的虚线是链接和退出信号；行上的红叉是出错，或者被带着停下。') : T('红线是出错，或者被带着停下。')),
        ])}</p>
        <h4 className="ac-output">{T('打印出来的')}</h4>
        {run.prints.length ? <ol className="ac-prints">{run.prints.map(({ by, text }, index) => <li key={index}><code>{text}</code>{by !== 'main' && <small>{by}</small>}</li>)}</ol> : <p>{T('什么也没有打印。')}</p>}
        {far && <><h4 className="ac-output">{T('两台机器之间的信')}</h4><Letters run={run} /></>}
      </section>
      {run.linked > 0 && <Tree run={run} />}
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
        <span>{slice && frame.kind === 'slice' ? T('第 {#0} 段，{#1} · 第 {#2} 到 {#3} 步', frame.slice + 1, count.actors[slice.actor].name, slice.start, slice.end) : T('记满 {#0} 次就换 · 每个 Actor 开始有 {#1} 个字', program.budget, program.heap)}{!slice && program.nodes.length > 1 && ` · ${T('{#0} 台机器', program.nodes.length)}`}</span>
      </div>
      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>
      {frame.kind === 'code' && <CodeCard analysis={analysis} index={frame.code} />}
      {slice && <><Events slice={slice} /><Bytes slice={slice} />{count.linked > 0 && <Tree run={count} slice={slice} />}<Board run={count} slice={slice} /></>}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable runs={analysis.runs} />
            <p className="figure-caption">{sentences([T('一条指令算一步，复制一个字算一步，收垃圾时留下一个字也算一步。后两列都是数够次数就换，各改了一处。'), program.nodes.length > 1 && T('写 8 个字节算一步，读 8 个字节也算一步，信在路上的时间写在程序的第一行。')])}</p>
          </section>
          <Timeline key={program.source} analysis={analysis} />
        </>
      )}
    </div>
  );
}
