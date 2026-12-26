import { BORROW_RULES, holdersAt, loanLines, loanName, ruleName, type BorrowFrame, type BorrowFunction, type BorrowIssue, type BorrowReport, type BorrowRule } from '../compiler/borrowck';
import { sentences, T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-ownership.css';
import '../styles-borrowck.css';

function eventName({ event, rules }: BorrowFrame) {
  switch (event) {
    case 'start': return T('开始检查');
    case 'lend': return T('借出去');
    case 'flow': return T('借用流过去');
    case 'fine': return T('不冲突');
    case 'clash': return rules?.length === 3 ? T('冲突') : T('几种规则说法不一');
    case 'over': return T('借用结束');
    case 'promise': return T('签名没有保证');
    case 'end': return T('检查完了');
    default: return T('停在这里');
  }
}
function whoUses(rule: BorrowRule) {
  return rule === 'scope' ? T('早年 Rust 的规则，用到 1.30 为止') : rule === 'points' ? T('稳定版 rustc 的规则，叫 NLL') : T('Rattle 的规则，rustc nightly 的 Polonius 也差不多');
}
/** `3–5, 7` for the lines 3, 4, 5 and 7. */
function ranges(lines: number[]) {
  const parts: [number, number][] = [];
  for (const line of lines) { const last = parts.at(-1); if (last && last[1] === line - 1) last[1] = line; else parts.push([line, line]); }
  return parts.map(([from, to]) => (from === to ? String(from) : `${from}–${to}`)).join(', ');
}
type Bars = { rule: BorrowRule; lines: Map<number, 'start' | 'out'> }[];
const barsOf = (found: BorrowFunction): Bars[] => found.loans.map(({ index }) => BORROW_RULES.map((rule) => ({ rule, lines: loanLines(found, index, rule) })));

function Source({ analysis, frame, bars }: { analysis: BorrowReport; frame: BorrowFrame; bars: Bars[] }) {
  const lines = analysis.program.lines.at(-1) === '' ? analysis.program.lines.slice(0, -1) : analysis.program.lines;
  const { fn } = analysis.functions[frame.at]!;
  /** The strictest rule that still counts the loan as out on a line. */
  const level = (loan: Bars, line: number) => (loan[2]!.lines.get(line) === 'start' ? 'start' : [...loan].reverse().find((one) => one.lines.has(line))?.rule);
  return (
    <Card title={T('每个借用活到哪一行')}>
      <div className="bk-source" tabIndex={0} aria-label={T('程序和 {#0} 里的借用，可横向滚动', fn.name)}>
        {bars.length > 0 && <div className="bk-head" aria-hidden="true"><span />{bars.map((_, loan) => <b key={loan} className={frame.loans.includes(loan) ? 'now' : undefined}>{loanName(loan)}</b>)}</div>}
        <ol className="ow-code">
          {lines.map((line, index) => (
            <li key={index} className={frame.line === index + 1 ? 'now' : undefined}>
              <span>{index + 1}</span>
              {bars.map((loan, at) => <i key={at} aria-hidden="true" className={`bk-bar ${level(loan, index + 1) ?? ''}${frame.loans.includes(at) ? ' now' : ''}`} />)}
              <code>{line || ' '}</code>
            </li>
          ))}
        </ol>
      </div>
      {bars.length > 0 && (
        <ul className="bk-legend">
          <li><i aria-hidden="true" className="bk-bar paths" />{T('三种规则都算它活着')}</li>
          <li><i aria-hidden="true" className="bk-bar points" />{T('按路径算已经结束')}</li>
          <li><i aria-hidden="true" className="bk-bar scope" />{T('只有按作用域算还活着')}</li>
        </ul>
      )}
    </Card>
  );
}

function Loans({ found, frame, bars }: { found: BorrowFunction; frame: BorrowFrame; bars: Bars[] }) {
  const title = T('{#0} 里的借用', found.fn.name);
  if (!found.loans.length) return null;
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table bk-loans">
          <thead><tr><th>{T('借用')}</th><th>{T('借了什么')}</th>{BORROW_RULES.map((rule) => <th key={rule}>{T('{#0}，活着的行', ruleName(rule))}</th>)}</tr></thead>
          <tbody>
            {found.loans.map((loan, index) => (
              <tr key={index} className={frame.loans.includes(index) ? 'now' : undefined}>
                <th scope="row">{loanName(index)}</th><td><code>{`&${loan.mutable ? 'mut ' : ''}${loan.name}`}</code></td>
                {bars[index]!.map(({ rule, lines }) => <td key={rule}>{ranges([...lines.keys()].sort((a, b) => a - b))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}

function Holders({ found, frame }: { found: BorrowFunction; frame: BorrowFrame }) {
  const title = T('走到这里，谁拿着哪些借用');
  const rows = holdersAt(found, frame.view);
  if (!rows.length) return null;
  const list = (loans: number[]) => (loans.length ? loans.map(loanName).join(', ') : '–');
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table">
          <thead><tr><th>{T('变量或生命周期')}</th><th>{T('后面还要用吗')}</th><th>{T('这里拿着')}</th><th>{T('不看先后，整个函数里')}</th></tr></thead>
          <tbody>
            {rows.map(({ name, caller, live, now, ever }) => (
              <tr key={name} className={now.some((loan) => frame.loans.includes(loan)) ? 'now' : undefined}>
                <th scope="row"><code>{name}</code></th><td>{caller ? T('调用的人要用') : live ? T('要用') : T('不用了')}</td><td>{list(now)}</td><td>{list(ever)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}

function Reason({ rule, issue, functions }: { rule: BorrowRule; issue: BorrowIssue; functions: BorrowFunction[] }) {
  const loan = issue.loan === undefined ? undefined : functions.find(({ fn }) => fn.name === issue.function)!.loans[issue.loan]!;
  if (!loan) return null;
  /** Temporaries have no name that the reader could look for. */
  const holder = issue.holder && !/^_\d/.test(issue.holder) ? issue.holder : undefined;
  const why = () => {
    if (issue.caller !== undefined) return T('它流到了 {#0}，要活到函数返回以后。', issue.caller);
    if (rule === 'scope') return holder ? T('拿着它的 {#0} 还没有离开作用域。', holder) : T('拿着它的引用还没有离开作用域。');
    if (issue.later === undefined) return T('后面还要用它。');
    return holder ? T('拿着它的 {#0} 在第 {#1} 行还要用。', holder, issue.later) : T('第 {#0} 行还要用它。', issue.later);
  };
  return <span>{sentences([...(issue.gone !== undefined ? [T('它指着的值在第 {#0} 行没了。', issue.gone)] : []), T('{#0} 从第 {#1} 行开始。', loanName(loan.index), loan.line), why()])}</span>;
}
function Verdicts({ analysis }: { analysis: BorrowReport }) {
  const { verdicts, functions, followed } = analysis;
  const loans = functions.reduce((sum, found) => sum + found.loans.length, 0);
  return (
    <Card title={T('三种规则怎么说')}>
      <div className="ow-verdicts">
        {BORROW_RULES.map((rule) => (
          <section key={rule} className={verdicts[rule].length ? 'bad' : 'good'}>
            <h4>{verdicts[rule].length ? T('{#0}：不接受', ruleName(rule)) : T('{#0}：接受', ruleName(rule))}</h4>
            <p>{whoUses(rule)}</p>
            {verdicts[rule].length > 0 && (
              <ol>{verdicts[rule].map((issue, index) => (
                <li key={index}><b>{T('第 {#0} 行', issue.line)}</b> {issue.message}{/^E\d/.test(issue.code) && <code>{issue.code}</code>}<Reason rule={rule} issue={issue} functions={functions} /></li>
              ))}</ol>
            )}
          </section>
        ))}
      </div>
      <dl className="ow-facts">
        <div><dt>{T('程序里的借用')}</dt><dd>{loans}</dd></div>
        <div><dt>{T('不看先后，一遍就能放行的')}</dt><dd>{loans - followed.length}</dd></div>
        <div><dt>{T('要沿着路再看一遍的')}</dt><dd>{followed.length}</dd></div>
      </dl>
    </Card>
  );
}

function Middle({ analysis, frame }: { analysis: BorrowReport; frame: BorrowFrame }) {
  const title = T('{#0} 的 MIR', analysis.functions[frame.at]!.fn.name);
  const statements = analysis.functions[frame.at]!.fn.blocks;
  return (
    <Card title={title}>
      <div className="ow-mir" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
        {analysis.mir[frame.at]!.map(({ lines, end }, block) => (
          <section key={block} className={block === frame.block ? 'now' : undefined}>
            <h4>{`bb${block}`}</h4>
            {lines.map(({ kind, text, index }, at) => <code key={at} className={`${kind}${block === frame.block && index === frame.index ? ' bk-now' : ''}`}>{text}</code>)}
            <code className={`end${block === frame.block && frame.index >= statements[block]!.statements.length ? ' bk-now' : ''}`}>{end}</code>
          </section>
        ))}
      </div>
    </Card>
  );
}

function Output({ analysis }: { analysis: BorrowReport }) {
  const { ending, output, verdicts } = analysis;
  if (ending === 'rejected' || !output) return null;
  const title = T('放行以后，打印出来的');
  return (
    <Card title={title}>
      <pre className="ow-output" tabIndex={0} aria-label={title}>{output.join('\n') || ' '}</pre>
      {ending !== 'done' && <p className="ow-note">{ending === 'overflow' ? T('整数超出了 i32 的范围，程序在这里崩溃。') : T('程序跑得太久，停在这里。')}</p>}
      {verdicts.points.length > 0 && <p className="ow-note">{T('稳定版的 rustc 不接受这个程序，这是按路径放行以后运行的结果。')}</p>}
    </Card>
  );
}

export function BorrowckView({ analysis, step }: { analysis: BorrowReport; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)]!;
  const found = analysis.functions[frame.at]!;
  const bars = barsOf(found);
  return (
    <div className="loopopt-view lcm-view pg-view ow-view bk-view">
      <div className={`loopopt-status pg-status${frame.event === 'promise' || frame.rules?.length === 3 || frame.event === 'limit' ? ' failed' : ''}`} role="status"><strong>{T('第 {#0} 行', frame.line)}</strong><span>{eventName(frame)}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      <Source analysis={analysis} frame={frame} bars={bars} />
      <Verdicts analysis={analysis} />
      <Loans found={found} frame={frame} bars={bars} />
      <Holders found={found} frame={frame} />
      <Middle analysis={analysis} frame={frame} />
      <Output analysis={analysis} />
    </div>
  );
}
