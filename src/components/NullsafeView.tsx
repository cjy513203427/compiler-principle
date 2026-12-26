import {
  cut, levelText, lineOf, messageText, typeText,
  type Known, type NsAnalysis, type NsFrame, type NsPlaceKind,
} from '../compiler/nullsafe';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import { Listing } from './SymtabView';
import '../styles-nullsafe.css';

function phaseOf(frame: NsFrame) {
  switch (frame.phase) {
    case 'types': return T('第一步：读出类型');
    case 'flow': return T('第二步：顺着程序走，记下知道了什么');
    case 'places': return T('第三步：看每一处要不要检查');
    case 'run': return T('第四步：执行');
    case 'sum': return T('第五步：数一数');
  }
}

/* ---------------------------------------------------------- declarations */

function Declarations({ analysis }: { analysis: NsAnalysis }) {
  const { classes, functions } = analysis.program;
  const rows = [
    ...classes.flatMap((one) => one.properties.map((property) => ({ key: `${one.name.text}.${property.name.text}`, what: property.fixed ? T('只读属性（val）') : T('可以改的属性（var）'), type: property.type.type }))),
    ...functions.flatMap((one) => [
      ...one.params.map((param) => ({ key: `${one.name.text}(${param.name.text})`, what: T('参数'), type: param.type.type })),
      ...(one.result ? [{ key: `${one.name.text}()`, what: T('返回值'), type: one.result.type }] : []),
    ]),
  ];
  return (
    <Card title={T('声明里的类型')}>
      {rows.length === 0 ? <p>{T('没有参数、返回值和属性。')}</p> : (
        <Scroll label={T('声明里的类型')}>
          <table className="loopopt-table">
            <thead><tr><th>{T('名字')}</th><th>{T('是什么')}</th><th>{T('类型')}</th><th>{T('能不能是 null')}</th></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.key}><td><code>{row.key}</code></td><td>{row.what}</td><td><code>{typeText(row.type)}</code></td><td className={row.type.nullable ? 'open' : undefined}>{row.type.nullable ? T('能') : T('不能')}</td></tr>)}</tbody>
          </table>
        </Scroll>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ flow */

const nowText = (known: Known) => (known.now.name === 'Nothing' ? T('一定是 null') : known.now.nullable ? T('还不知道') : T('一定不是 null'));
const nowTone = (known: Known) => (known.now.name === 'Nothing' ? 'none' : known.now.nullable ? 'open' : 'some');
function Knowledge({ analysis, frame }: { analysis: NsAnalysis; frame: NsFrame }) {
  const { event } = frame;
  if (!event) return null;
  return (
    <Card title={T('走到这里，知道了什么')}>
      {event.known.length === 0 ? <p>{T('这里没有可能是 null 的变量。')}</p> : (
        <Scroll label={T('走到这里，知道了什么')}>
          <table className="loopopt-table ns-known">
            <thead><tr><th>{T('变量或属性')}</th><th>{T('声明的类型')}</th><th>{T('现在')}</th><th>{T('依据')}</th></tr></thead>
            <tbody>
              {event.known.map((known) => (
                <tr key={known.text} className={nowTone(known)}>
                  <td><code>{known.text}</code></td>
                  <td><code>{typeText(known.declared)}</code></td>
                  <td>{nowText(known)}{!known.stable && T('（查过也不算数，随时可能被改）')}</td>
                  <td>{known.because ? <>{T('第 {#0} 行', lineOf(analysis.source, known.because.start))} <code>{cut(analysis.source, known.because)}</code></> : known.now.nullable && known.now.name !== 'Nothing' ? '–' : T('来自赋的值，或者几条路都这样')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
    </Card>
  );
}
function Messages({ analysis, frame }: { analysis: NsAnalysis; frame: NsFrame }) {
  const seen = analysis.typed.messages.slice(0, frame.messages);
  if (!seen.length) return null;
  return (
    <Card title={T('编译器到这一步说过的话')}>
      <ul className="sy-errors ns-messages">
        {seen.map((message, index) => (
          <li key={index} className={message.warning ? 'warning' : undefined}>
            <b>{T('第 {#0} 行', lineOf(analysis.source, message.at.start))}</b> {levelText(message)} <code>{message.code}</code>
            <span>{messageText(message)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------------------------------------------------------------- places */

const kindName = (kind: NsPlaceKind) => ({
  declared: T('点号，类型没有问号'), checked: T('点号，前面查过'), safe: '?.', elvis: '?:', assert: '!!', unsafe: T('点号，可能是 null'),
})[kind];
const kindResult = (kind: NsPlaceKind) => ({
  declared: T('不用查'), checked: T('不用再查'), safe: T('查一次，是 null 就跳过'), elvis: T('查一次，是 null 就用右边'), assert: T('查一次，是 null 就抛出异常'), unsafe: T('报错，不许编译'),
})[kind];
function Places({ analysis, frame }: { analysis: NsAnalysis; frame: NsFrame }) {
  const { places, run, source } = analysis;
  if (!places.length) return <Card title={T('每一处变成什么')}><p>{T('这个程序没有取过属性，也没有用过 ?.、?: 和 !!。')}</p></Card>;
  return (
    <Card title={T('每一处变成什么')}>
      <Scroll label={T('每一处变成什么')}>
        <table className="loopopt-table ns-places">
          <thead><tr><th>{T('第几行')}</th><th>{T('写法')}</th><th>{T('怎样处理')}</th><th>{T('相当于 Java 里写')}</th>{frame.phase === 'sum' && run && <th>{T('查了几次，几次是 null')}</th>}</tr></thead>
          <tbody>
            {places.map((place, index) => {
              const count = run?.counts.get(place.mark.start);
              return (
                <tr key={index} className={[place.kind === frame.kind && 'now', place.kind === 'unsafe' && 'bad'].filter(Boolean).join(' ') || undefined}>
                  <td>{lineOf(source, place.mark.start)}</td>
                  <td><code>{place.text}</code></td>
                  <td>{kindResult(place.kind)}{place.because && place.kind === 'checked' && T('（第 {#0} 行查过）', lineOf(source, place.because.start))}</td>
                  <td><code>{place.becomes}</code></td>
                  {frame.phase === 'sum' && run && <td>{place.kind === 'safe' || place.kind === 'elvis' || place.kind === 'assert' ? T('{#0} 次，{#1} 次是 null', count?.times ?? 0, count?.nulls ?? 0) : '–'}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}
function Sums({ analysis }: { analysis: NsAnalysis }) {
  const { sums, run } = analysis;
  const of = (kind: NsPlaceKind) => sums.find((one) => one.kind === kind)!.places;
  const all = of('declared') + of('checked') + of('safe') + of('unsafe');
  return (
    <Card title={T('哪些地方还会抛出空指针异常')}>
      <Scroll label={T('哪些地方还会抛出空指针异常')}>
        <table className="loopopt-table sy-summary">
          <thead><tr><th>{T('写法')}</th><th>{T('有几处')}</th><th>{T('怎样处理')}</th>{run && <><th>{T('运行时查了几次')}</th><th>{T('其中是 null')}</th></>}</tr></thead>
          <tbody>
            {sums.map((sum) => {
              const counted = sum.kind === 'safe' || sum.kind === 'elvis' || sum.kind === 'assert';
              return (
                <tr key={sum.kind} className={sum.kind === 'unsafe' && sum.places ? 'bad' : undefined}>
                  <th scope="row">{kindName(sum.kind)}</th><td>{sum.places}</td><td>{kindResult(sum.kind)}</td>
                  {run && <><td>{counted ? sum.times : '–'}</td><td>{counted ? sum.nulls : '–'}</td></>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
      <p>{T('如果类型不区分能不能是 null，像 Java 那样，所有取属性的地方都可能抛出空指针异常，这里是 {#0} 处。按 Kotlin 的规则，这样的小程序只要能通过编译，就只剩写了 !! 的地方，这里是 {#1} 处。', all, of('assert'))}</p>
    </Card>
  );
}

/* ------------------------------------------------------------------- run */

function Machine({ analysis, frame }: { analysis: NsAnalysis; frame: NsFrame }) {
  const { run } = analysis;
  if (!run || (frame.phase !== 'run' && frame.phase !== 'sum')) return null;
  const event = frame.run;
  const output = event ? run.output.slice(0, event.output) : run.output;
  return (
    <Card title={T('执行的情况')}>
      <div className="ns-machine">
        {event && (
          <div>
            <h4>{T('函数 {#0} 的变量', event.function)}</h4>
            {event.variables.length
              ? <dl className="ns-variables">{event.variables.map((one) => <div key={one.name} className={one.value === 'null' ? 'none' : undefined}><dt>{one.name}</dt><dd>{one.value}</dd></div>)}</dl>
              : <p>{T('没有变量')}</p>}
          </div>
        )}
        <div>
          <h4>{T('输出')}</h4>
          <pre className="ns-output">{output.length ? output.join('\n') : T('还没有输出')}</pre>
        </div>
      </div>
      {analysis.refused && <p>{T('这个程序过不了 Kotlin 的编译。这里照样执行一遍，看没有这种检查的语言会怎样。')}</p>}
    </Card>
  );
}

export function NullsafeView({ analysis, step }: { analysis: NsAnalysis; step: number }) {
  const { frames, places, source } = analysis;
  const frame = frames[Math.min(step, frames.length - 1)];
  const bad = (frame.event?.kind === 'message' && !frame.event.message.warning) || (frame.phase === 'sum' && !!frame.span);
  const pieces = frame.kind
    ? places.filter((place) => place.kind === frame.kind).map((place) => ({ ...place.at, file: 0, tone: frame.kind === 'unsafe' ? 'error' as const : 'use' as const }))
    : frame.span ? [{ ...frame.span, file: 0, tone: bad ? 'error' as const : 'use' as const }] : [];
  const because = frame.event?.kind === 'use' ? frame.event.because : undefined;
  return (
    <div className="loopopt-view lcm-view pg-view sy-view ns-view">
      <div className={`loopopt-status pg-status${bad ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      <Card title={T('程序')}>
        <Listing source={source} pieces={because ? [...pieces, { ...because, file: 0, tone: 'found' as const }] : pieces} title={T('程序')} />
        {because && <p className="sy-legend"><span><mark className="use">{T('现在看到的地方')}</mark></span><span><mark className="found">{T('依据的那次检查')}</mark></span></p>}
      </Card>
      {frame.phase === 'types' && <Declarations analysis={analysis} />}
      <Knowledge analysis={analysis} frame={frame} />
      <Machine analysis={analysis} frame={frame} />
      {frame.phase === 'sum' && <Sums analysis={analysis} />}
      {(frame.phase === 'places' || frame.phase === 'sum') && <Places analysis={analysis} frame={frame} />}
      <Messages analysis={analysis} frame={frame} />
    </div>
  );
}
