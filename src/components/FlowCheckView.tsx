import {
  FLOW_LIMITS,
  FLOW_MODES,
  causeText,
  flowModeName,
  flowStopText,
  flowVerdictText,
  type FlowAnalysis,
  type FlowEvent,
  type FlowFrame,
  type FlowIssue,
  type FlowProgram,
  type IssueKind,
  type SnapVar,
} from '../compiler/flowcheck';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-flowcheck.css';

const list = (items: string[]) => items.join(T('、')) || '—';
const outputText = (output: string[]) => output.join(', ') || T('无');
const fnName = (program: FlowProgram, fn: number) => (fn === 0 ? T('顶层') : program.functions[fn].name);
const issueKindText = (kind: IssueKind) =>
  kind === 'unreachable' ? T('执行不到的语句') : kind === 'return' ? T('缺少 return') : kind === 'assign' ? T('读之前没赋值') : T('写错了位置');
/** A short note for the program listing. */
const issueNote = (program: FlowProgram, issue: FlowIssue) =>
  issue.kind === 'assign' ? T('{#0} 可能没赋值', program.vars[issue.var!].name) : issueKindText(issue.kind);

function phaseOf(frame: FlowFrame, program: FlowProgram) {
  if (frame.kind === 'issues') return T('本页报出的错误');
  if (frame.kind === 'compare') return T('四种做法与运行结果对照');
  const event = frame.event;
  switch (event.kind) {
    case 'begin':
      return T('开始检查 · {#0}', fnName(program, event.target));
    case 'declare':
      return T('声明 · {#0}', program.vars[event.var].name);
    case 'assign':
      return T('赋值 · {#0}', program.vars[event.var].name);
    case 'branch':
      return T('if 分成两条路 · 第 {#0} 行', event.line);
    case 'merge':
      return T('if 后面汇合 · 第 {#0} 行', event.line);
    case 'loop':
      return T('进入循环 · 第 {#0} 行', event.line);
    case 'exit':
      return T('离开循环 · 第 {#0} 行', event.line);
    case 'jump':
      return T('{#0} · 第 {#1} 行', event.jump, event.line);
    case 'issue':
      return T('错误 · 第 {#0} 行', event.line);
    case 'end':
      return T('函数末尾 · {#0}', program.functions[event.target].name);
    case 'done':
      return T('检查完成');
  }
}

const stateText = (state: SnapVar['state']) => (state === 'yes' ? T('有') : state === 'no' ? T('还没有') : T('不用管'));

/** Whether this point can be reached, and which visible variables are definitely assigned here. */
function StateCard({ program, event }: { program: FlowProgram; event: FlowEvent }) {
  return (
    <section className="loopopt-card" aria-label={T('到这一步的状态')}>
      <h3>{T('这一点能不能走到，哪些变量一定有值')}</h3>
      <p className={event.reach ? 'fc-reach' : 'fc-reach fc-cut'}>
        {event.reach
          ? event.live
            ? T('能走到这里。')
            : T('按 Java 的可达规则能走到；可条件是常量，确定赋值把这里当作永远走不到，所有变量都算有值。')
          : T('走不到这里：{#0}。', event.why ? causeText(event.why) : T('前面的语句不能正常完成'))}
      </p>
      {event.snapshot.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('到这一步的变量，可横向滚动')}>
          <table className="loopopt-table fc-table">
            <thead>
              <tr><th>{T('名字')}</th><th>{T('种类')}</th><th>{T('一定有值')}</th></tr>
            </thead>
            <tbody>
              {event.snapshot.map((row) => (
                <tr key={row.var} className={row.changed ? 'fc-changed' : undefined}>
                  <td><code>{program.vars[row.var].name}</code></td>
                  <td>{program.vars[row.var].kind === 'param' ? T('形参') : T('变量')}</td>
                  <td className={`fc-state fc-${row.state}`}>
                    {stateText(row.state)}
                    {row.changed && <small className="fc-mark">{T('有变化')}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('这一步没有看得到的变量。')}</p>
      )}
      <p className="figure-caption">{T('有：每条走到这里的路径上都赋过值。还没有：至少一条路径没赋过值，这时读它就报错。不用管：这里走不到，所有变量都算有值。')}</p>
    </section>
  );
}

function EventCard({ program, event }: { program: FlowProgram; event: FlowEvent }) {
  const reached = (reach: boolean) => (reach ? T('走到 if 后面') : T('没有走到后面'));
  const names = (ids: number[]) => list(ids.map((v) => program.vars[v].name));
  switch (event.kind) {
    case 'merge':
      return (
        <section className="loopopt-card" aria-label={T('if 后面汇合')}>
          <h3>{T('第 {#0} 行那个 if 的两条路汇合', event.at)}</h3>
          <dl className="fc-pairs">
            <dt>{T('then 那条路')}</dt><dd>{reached(event.thenReach)}</dd>
            <dt>{event.hasElse ? T('else 那条路') : T('条件不成立（没有 else）')}</dt><dd>{reached(event.elseReach)}</dd>
            <dt>{T('只在一条路上赋过值')}</dt><dd>{names(event.dropped)}</dd>
          </dl>
        </section>
      );
    case 'exit':
      return (
        <section className="loopopt-card" aria-label={T('离开循环')}>
          <h3>{T('第 {#0} 行的循环有哪些出口', event.at)}</h3>
          <dl className="fc-pairs">
            <dt>{T('条件为假时离开')}</dt><dd>{event.constant === true ? T('不会：条件是常量 true') : T('可以')}</dd>
            <dt>{T('能走到的 break')}</dt><dd>{T('{#0} 个', event.breaks)}</dd>
            <dt>{T('只在部分路径上赋过值')}</dt><dd>{names(event.dropped)}</dd>
          </dl>
        </section>
      );
    case 'issue':
      return (
        <section className="loopopt-card fc-error" aria-label={T('控制流错误')}>
          <h3>{issueKindText(event.issue.kind)}</h3>
          <p>{event.issue.message}</p>
        </section>
      );
    case 'end':
      return (
        <section className={`loopopt-card ${event.falls ? 'fc-error' : ''}`} aria-label={T('函数末尾')}>
          <h3>{T('函数 {#0} 的末尾', program.functions[event.target].name)}</h3>
          <p>{event.falls ? T('能走到：有的路径执行完函数体还没有 return。') : T('走不到：每条路径都在末尾之前离开了函数。')}</p>
        </section>
      );
    default:
      return null;
  }
}

function IssuesPanel({ analysis }: { analysis: FlowAnalysis }) {
  const { program, checks } = analysis;
  const java = checks.java;
  return (
    <section className="loopopt-card" aria-label={T('本页报出的错误')}>
      <h3>{T('本页的检查报出的错误')}</h3>
      {java.issues.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('本页报出的错误，可横向滚动')}>
          <table className="loopopt-table fc-table">
            <thead>
              <tr><th>{T('行')}</th><th>{T('属于')}</th><th>{T('种类')}</th><th>{T('说明')}</th></tr>
            </thead>
            <tbody>
              {java.issues.map((issue, index) => (
                <tr key={index}>
                  <td>{issue.line}</td>
                  <td>{fnName(program, issue.fn)}</td>
                  <td>{issueKindText(issue.kind)}</td>
                  <td>{issue.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('没有控制流错误。')}</p>
      )}
      {java.total > java.issues.length && (
        <p className="figure-caption">{T('只列出前 {#0} 个，一共 {#1} 个。', FLOW_LIMITS.issues, java.total)}</p>
      )}
      {java.ends.length > 0 && (
        <>
          <h4>{T('每个函数的末尾')}</h4>
          <div className="table-scroll" tabIndex={0} aria-label={T('每个函数的末尾能不能走到，可横向滚动')}>
            <table className="loopopt-table fc-table">
              <thead>
                <tr><th>{T('函数')}</th><th>{T('末尾能走到吗')}</th><th>{T('结论')}</th></tr>
              </thead>
              <tbody>
                {java.ends.map((end) => (
                  <tr key={end.fn} className={end.falls ? 'fc-bad' : undefined}>
                    <td><code>{program.functions[end.fn].name}</code></td>
                    <td>{end.falls ? T('能') : T('不能')}</td>
                    <td>{end.falls ? T('缺少 return') : T('每条路径都以 return 结束，或者永远出不来')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function ComparePanel({ analysis }: { analysis: FlowAnalysis }) {
  const { checks, verdicts, run } = analysis;
  return (
    <section className="loopopt-card loopopt-equivalence" aria-label={T('四种做法与运行结果对照')}>
      <h3>{T('四种做法与运行结果对照')}</h3>
      <p className="machines-meta">{T('执行一遍：输出 {#0} · {#1}', outputText(run.output), flowStopText(run.stop))}</p>
      <div className="table-scroll" tabIndex={0} aria-label={T('四种做法的检查结果，可横向滚动')}>
        <table className="loopopt-table fc-table">
          <thead>
            <tr><th>{T('做法')}</th><th>{T('检查结果')}</th><th>{T('和运行对照')}</th></tr>
          </thead>
          <tbody>
            {FLOW_MODES.map((mode) => (
              <tr key={mode} className={mode === 'java' ? 'current' : verdicts[mode] === 'missed' ? 'fc-missed' : undefined}>
                <td>{flowModeName(mode)}</td>
                <td>
                  {checks[mode].total
                    ? T('{#0} 个错误：{#1}', checks[mode].total, checks[mode].issues[0].message)
                    : T('通过')}
                </td>
                <td>{flowVerdictText(verdicts[mode])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">
        {T('提前发现：检查拒绝，运行时也出了控制流错误。拒绝，运行没出错：这次运行没走到出错的地方，或者检查比实际更严。漏掉：检查通过，运行时却出了控制流错误。运行时的类型错误、除零和算术溢出不算控制流错误。')}
      </p>
    </section>
  );
}

/** The program as written, with the errors this page has reported so far. */
function SourceListing({ program, line, issues }: { program: FlowProgram; line: number; issues: FlowIssue[] }) {
  const notes = new Map<number, string[]>();
  for (const issue of issues) notes.set(issue.line, [...(notes.get(issue.line) ?? []), issueNote(program, issue)]);
  return (
    <div className="code-rows loopopt-rows machines-rows fc-code" role="list" aria-label={T('程序')}>
      {program.source.split('\n').map((text, index) => (
        <div
          key={index}
          role="listitem"
          className={`code-row ${index + 1 === line ? 'current' : ''}`}
          aria-current={index + 1 === line ? 'true' : undefined}
        >
          <span>{index + 1}</span>
          <code>{text || ' '}</code>
          {notes.has(index + 1) && <small className="machines-note fc-note">{notes.get(index + 1)!.join(' · ')}</small>}
        </div>
      ))}
    </div>
  );
}

export function FlowCheckView({ analysis, step }: { analysis: FlowAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, summary, checks } = analysis;
  const java = checks.java;
  const shown =
    frame.kind === 'event'
      ? java.events.slice(0, frame.index + 1).flatMap((event) => (event.kind === 'issue' ? [event.issue] : []))
      : java.issues;
  const line = frame.kind === 'event' ? frame.event.line : (java.issues[0]?.line ?? 0);
  return (
    <div className="loopopt-view flowcheck-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, program)}</strong>
        <span>
          {T('{#0} 个函数 · {#1} 个变量声明时没给值 · {#2}', summary.functions, summary.unset,
            summary.issues ? T('本页报出 {#0} 个错误', summary.issues) : T('没有控制流错误'))}
        </span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'event' && <EventCard program={program} event={frame.event} />}
      {frame.kind === 'event' && <StateCard program={program} event={frame.event} />}
      {frame.kind === 'event' && java.hidden > 0 && (
        <p className="figure-caption">
          {T('回放只记录前 {#0} 个事件，后面还有 {#1} 个；错误表和对照仍按完整的检查结果。', FLOW_LIMITS.events, java.hidden)}
        </p>
      )}
      {frame.kind === 'issues' && <IssuesPanel analysis={analysis} />}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{T('程序')}</h3>
        <SourceListing program={program} line={line} issues={shown} />
      </section>
    </div>
  );
}
