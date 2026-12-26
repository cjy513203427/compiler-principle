import { dropNotes, dropText, mirLines, type OwnAnalysis, type OwnDrop, type OwnEvent, type OwnFrame, type OwnIssue, type OwnStatus } from '../compiler/ownership';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-ownership.css';

function eventName(event: OwnEvent) {
  switch (event) {
    case 'start': return T('开始');
    case 'create': return T('有了新的值');
    case 'move': return T('值移走了');
    case 'enter': return T('进入函数');
    case 'print': return T('打印一行');
    case 'ask': return T('分支');
    case 'drop': return T('丢弃');
    case 'skip': return T('看标志，跳过');
    case 'replace': return T('先丢弃旧值');
    case 'issue': return T('编译出错');
    case 'end': return T('程序结束');
    case 'overflow': return T('程序崩溃');
    default: return T('停在这里');
  }
}
function statusName(status: OwnStatus) {
  switch (status) {
    case 'in': return T('有值');
    case 'part': return T('少了字段');
    case 'maybe': return T('说不准');
    case 'moved': return T('移走了');
    default: return T('没有值');
  }
}
const Status = ({ status }: { status: OwnStatus }) => <span className={`ow-status ${status}`}><i aria-hidden="true" />{statusName(status)}</span>;

function Source({ analysis, frame }: { analysis: OwnAnalysis; frame: OwnFrame }) {
  const lines = analysis.program.lines.at(-1) === '' ? analysis.program.lines.slice(0, -1) : analysis.program.lines;
  const notes = dropNotes(analysis);
  return (
    <Card title={T('程序走到哪里')}>
      <ol className="ow-code" tabIndex={0} aria-label={T('程序和编译器补上的丢弃，可横向滚动')}>
        {lines.map((line, index) => (
          <li key={index} className={frame.line === index + 1 ? 'now' : undefined}>
            <span>{index + 1}</span><code>{line || ' '}</code>
            {notes.get(index + 1)?.map(({ text, gone }, at) => (gone ? <s key={at}>{text}</s> : <ins key={at}>{text}</ins>))}
          </li>
        ))}
      </ol>
      {notes.size > 0 && <p className="ow-note">{T('虚线框里的代码不是你写的，是编译器补上的。划掉的本来要写，算出那里一定没有值，就省掉了。')}</p>}
      {frame.calls.length > 0 && <p className="ow-note">{T('从这里调用进来：{#0}', frame.calls.map(({ name, line }) => T('{#0} 第 {#1} 行', name, line)).join(' → '))}</p>}
    </Card>
  );
}

function Values({ frame, rejected }: { frame: OwnFrame; rejected: boolean }) {
  const title = T('哪些变量里有值');
  if (!frame.rows.length) return null;
  const flagged = frame.rows.some(({ flag }) => flag !== undefined) && !rejected;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table">
          <thead><tr><th>{T('变量')}</th><th>{T('类型')}</th><th>{T('编译器知道的')}</th><th>{rejected ? T('沿着这条路') : T('运行到这里')}</th>{flagged && <th>{T('标志')}</th>}</tr></thead>
          <tbody>
            {frame.rows.map((row) => (
              <tr key={row.path} className={frame.focus.includes(row.name) ? 'now' : undefined}>
                <th scope="row"><code>{row.name}</code></th><td><code>{row.type}</code></td>
                <td><Status status={row.known} /></td><td><Status status={row.now} /></td>
                {flagged && <td>{row.flag === undefined ? '–' : <code>{String(row.flag)}</code>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}

function Issues({ name, issues, code }: { name: string; issues: OwnIssue[]; code: boolean }) {
  return (
    <section className={issues.length ? 'bad' : 'good'}>
      <h4>{issues.length ? T('{#0} 不接受', name) : T('{#0} 接受', name)}</h4>
      {issues.length ? <ol>{issues.map((issue, index) => (
        <li key={index}>
          <b>{T('第 {#0} 行', issue.line)}</b> {issue.message}
          {issue.moved !== undefined && <span>{T('在第 {#0} 行移走。', issue.moved)}</span>}
          {Boolean(issue.way?.length) && <span>{T('这样走就会遇到：{#0}', issue.way!.map(({ line, taken }) => T('第 {#0} 行 {#1}', line, String(taken))).join(' → '))}</span>}
          {code && /^E\d/.test(issue.code) && <code>{issue.code}</code>}
        </li>
      ))}</ol> : <p>{T('每个值都有交代。')}</p>}
    </section>
  );
}
function Verdicts({ analysis }: { analysis: OwnAnalysis }) {
  const title = T('同一个程序，两种语言怎么说');
  return (
    <Card title={title}>
      <div className="ow-verdicts">
        <Issues name="Rust" issues={analysis.rust} code />
        <Issues name="Rattle" issues={analysis.rattle} code={false} />
      </div>
      {analysis.kinds.length > 0 && (
        <Scroll label={T('每个 struct 离开作用域时')}>
          <table className="loopopt-table ow-table">
            <thead><tr><th>{T('类型')}</th><th>{T('在 Rust 里离开作用域')}</th><th>{T('在 Rattle 里离开作用域')}</th></tr></thead>
            <tbody>{analysis.kinds.map((kind) => (
              <tr key={kind.name}>
                <th scope="row"><code>{kind.name}</code></th>
                <td>{kind.rust === 'drop' ? T('自动丢弃') : T('没有事要做')}</td>
                <td>{kind.rattle === 'linear' ? T('不允许，必须用掉') : kind.rust === 'drop' ? T('自动丢弃') : T('没有事要做')}</td>
              </tr>
            ))}</tbody>
          </table>
        </Scroll>
      )}
    </Card>
  );
}

function verdictName({ verdict }: OwnDrop) {
  switch (verdict) {
    case 'plain': return T('一定有值：直接丢弃');
    case 'gone': return T('一定没有值：不用写');
    case 'flag': return T('说不准：运行时看标志');
    case 'fields': return T('字段移走过：一个一个字段丢弃');
    default: return T('没有事要做');
  }
}
function Drops({ analysis }: { analysis: OwnAnalysis }) {
  const title = T('每一处丢弃怎样决定');
  const drops = analysis.functions.flatMap((own) => own.drops.map((drop) => ({ own, drop }))).filter(({ drop }) => drop.verdict !== 'nothing').sort((a, b) => a.drop.line - b.drop.line);
  if (!drops.length) return null;
  const count = (...verdicts: OwnDrop['verdict'][]) => drops.filter(({ drop }) => verdicts.includes(drop.verdict)).length;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table ow-drops">
          <thead><tr><th>{T('行')}</th><th>{T('变量')}</th><th>{T('分析的结论')}</th><th>{T('写进程序的代码')}</th></tr></thead>
          <tbody>
            {drops.map(({ own, drop }, index) => (
              <tr key={index}>
                <th scope="row">{drop.lines.join(', ')}</th><td><code>{drop.name}</code></td><td>{verdictName(drop)}</td>
                <td>{drop.verdict === 'gone' ? '–' : <code>{dropText(own, drop)}</code>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <dl className="ow-facts">
        <div><dt>{T('编译时就定下来的')}</dt><dd>{count('plain', 'gone')}</dd></div>
        <div><dt>{T('用到的标志')}</dt><dd>{analysis.functions.reduce((sum, { flags }) => sum + flags.length, 0)}</dd></div>
        <div><dt>{T('运行时丢弃的值')}</dt><dd>{analysis.dropped}</dd></div>
      </dl>
    </Card>
  );
}

function Middle({ analysis, frame }: { analysis: OwnAnalysis; frame: OwnFrame }) {
  const own = analysis.functions.find(({ fn }) => fn.name === frame.function)!;
  const blocks = mirLines(analysis.program, own, analysis.ending !== 'rejected');
  const title = T('{#0} 的 MIR', frame.function);
  return (
    <Card title={title}>
      <div className="ow-mir" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
        {blocks.map(({ lines, end }, block) => (
          <section key={block} className={block === frame.block ? 'now' : undefined}>
            <h4>{`bb${block}`}</h4>
            {lines.map(({ kind, text }, index) => <code key={index} className={kind}>{text}</code>)}
            <code className="end">{end}</code>
          </section>
        ))}
      </div>
    </Card>
  );
}

export function OwnershipView({ analysis, step }: { analysis: OwnAnalysis; step: number }) {
  const { frames, ending } = analysis;
  const at = Math.min(step, frames.length - 1);
  const frame = frames[at]!;
  const rejected = ending === 'rejected';
  const output = analysis.output.slice(0, frame.output);
  return (
    <div className="loopopt-view lcm-view pg-view ow-view">
      <div className={`loopopt-status pg-status${['issue', 'overflow', 'limit'].includes(frame.event) ? ' failed' : ''}`} role="status"><strong>{T('第 {#0} 行', frame.line)}</strong><span>{eventName(frame.event)}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      <Source analysis={analysis} frame={frame} />
      <Values frame={frame} rejected={rejected} />
      <Verdicts analysis={analysis} />
      {!rejected && <Drops analysis={analysis} />}
      <Middle analysis={analysis} frame={frame} />
      {output.length > 0 && <Card title={T('打印出来的')}><pre className="ow-output" tabIndex={0} aria-label={T('打印出来的')}>{output.join('\n')}</pre></Card>}
    </div>
  );
}
