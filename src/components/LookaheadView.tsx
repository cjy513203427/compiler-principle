import type { ReactNode } from 'react';
import { kindName, readingName, wantedText, type LaAnalysis, type LaDecision, type LaFrame, type LaNode, type LaToken } from '../compiler/lookahead';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-lookahead.css';

function phaseOf(frame: LaFrame) {
  switch (frame.phase) {
    case 'tokens': return T('词法分析');
    case 'decision': return T('选一种读法');
    case 'tree': return T('一条语句完成');
    case 'error': return T('分析停下');
    case 'sum': return T('回头看');
  }
}
/** The empty text of the last Token stands for the end of the input. */
const Sign = ({ text }: { text: string }) => (text ? <code>{text}</code> : <span>{T('程序的结尾')}</span>);

/* --------------------------------------------------------------- the source */

type Mark = { start: number; end: number; kind: 'now' | 'looked' | 'last' | 'stop' | 'whole'; offset?: number };
function marksOf(frame: LaFrame, tokens: LaToken[]): Mark[] {
  if (frame.stop !== undefined) return [{ ...tokens[frame.stop], kind: 'stop' }];
  const { decision, span } = frame;
  if (span) return [{ ...span, kind: 'whole' }];
  if (!decision) return [];
  const last = decision.looks.at(-1);
  return [
    { start: decision.start, end: decision.end, kind: 'now' },
    ...decision.looks.filter(({ offset }) => offset > 0).map((look): Mark => ({ start: look.start, end: look.end, kind: look === last ? 'last' : 'looked', offset: look.offset })),
  ];
}
function Source({ analysis, frame }: { analysis: LaAnalysis; frame: LaFrame }) {
  const { source, tokens } = analysis;
  const marks = marksOf(frame, tokens).filter((mark) => mark.end > mark.start);
  // Everything in front of the present Token has been used up.
  const used = frame.decision?.start ?? frame.span?.start ?? (frame.stop === undefined ? undefined : tokens[frame.stop].start);
  const cuts = [...new Set([0, source.length, ...(used === undefined ? [] : [used]), ...marks.flatMap((mark) => [mark.start, mark.end]), ...[...source].flatMap((letter, at) => (letter === '\n' ? [at, at + 1] : []))])].sort((a, b) => a - b);
  const pieces: ReactNode[] = [];
  cuts.slice(0, -1).forEach((from, index) => {
    const text = source.slice(from, cuts[index + 1]);
    const mark = marks.find(({ start, end }) => start <= from && from < end);
    pieces.push(mark ? <mark key={from} className={mark.kind} data-offset={mark.offset}>{text}</mark> : used !== undefined && from < used ? <span key={from} className="used">{text}</span> : <span key={from}>{text}</span>);
  });
  const kinds = new Set(marks.map(({ kind }) => kind));
  return (
    <Card title={T('程序')}>
      <pre className="la-source" tabIndex={0} aria-label={T('程序，可横向滚动')}><code>{pieces}</code></pre>
      {kinds.size > 0 && (
        <ul className="la-legend">
          {kinds.has('now') && <li><mark className="now">x</mark>{T('当前的 Token')}</li>}
          {kinds.has('looked') && <li><mark className="looked">x</mark>{T('往后看过的 Token')}</li>}
          {kinds.has('last') && <li><mark className="last">x</mark>{T('看到它就定下来了')}</li>}
          {kinds.has('whole') && <li><mark className="whole">x</mark>{T('刚读完的语句')}</li>}
          {kinds.has('stop') && <li><mark className="stop">x</mark>{T('在这里停下')}</li>}
          {used !== undefined && used > 0 && <li><span className="used">x</span>{T('已经用掉的 Token')}</li>}
        </ul>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------ one decision */

function Looks({ decision }: { decision: LaDecision }) {
  const { kind, looks, readings } = decision;
  const title = T('一个一个看，哪种读法还走得通');
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table la-looks">
          <thead><tr><th className="at">{T('第几个')}</th><th>Token</th>{readings.map((reading) => <th key={reading}>{readingName(kind, reading)}</th>)}</tr></thead>
          <tbody>
            {looks.map((look, index) => {
              const before = index ? looks[index - 1].left : readings;
              return (
                <tr key={look.offset} className={look.out.length ? 'out' : undefined}>
                  <td>{look.offset || T('当前')}</td>
                  <td><Sign text={look.text} /></td>
                  {readings.map((reading) => {
                    const gone = look.out.find((one) => one.reading === reading);
                    return (
                      <td key={reading} className={gone ? 'gone' : before.includes(reading) ? 'open' : 'closed'}>
                        {gone ? <><b>✗</b> {T('这里要的是：{#0}', wantedText(gone.wanted))}</> : before.includes(reading) ? <><b>✓</b><span className="sr-only">{T('还走得通')}</span></> : <span className="sr-only">{T('已经排除')}</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}
function Decisions({ decisions }: { decisions: LaDecision[] }) {
  const title = T('这条语句里的决定');
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table la-list">
          <thead><tr><th>Token</th><th>{T('问题')}</th><th>{T('往后看了')}</th><th>{T('选了')}</th></tr></thead>
          <tbody>
            {decisions.map((decision, index) => (
              <tr key={index}><td><Sign text={decision.text} /></td><td>{kindName(decision.kind)}</td><td>{decision.ahead}</td><td>{readingName(decision.kind, decision.answer)}</td></tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}

/* ---------------------------------------------------------------- the tree */

function Branch({ node, root, decisions }: { node: LaNode; root?: boolean; decisions?: LaDecision[] }) {
  const marked = root || (decisions && node.decision !== undefined && decisions[node.decision].kind !== 'keyword');
  return (
    <li>
      <span className={marked ? 'la-node now' : 'la-node'}><b>{node.kind}</b>{node.text && <code>{node.text}</code>}</span>
      {node.children.length > 0 && <ul>{node.children.map((child, index) => <Branch key={index} node={child} decisions={decisions} />)}</ul>}
    </li>
  );
}
function Tree({ title, node, decisions, note }: { title: string; node: LaNode; decisions?: LaDecision[]; note: string }) {
  return <Card title={title}><Scroll label={title}><ul className="la-tree"><Branch node={node} root={!decisions} decisions={decisions} /></ul></Scroll><p>{note}</p></Card>;
}

/* ------------------------------------------------------------- the summary */

function Sums({ analysis }: { analysis: LaAnalysis }) {
  const title = T('每种问题要看多远');
  const most = Math.max(...analysis.spread.map(({ count }) => count));
  return (
    <>
      <Card title={title}>
        <Scroll label={title}>
          <table className="loopopt-table la-sums">
            <thead><tr><th>{T('问题')}</th><th>{T('问了几次')}</th><th>{T('最多往后看')}</th><th>{T('挨个试会白读')}</th></tr></thead>
            <tbody>{analysis.sums.map(({ kind, count, ahead, wasted }) => <tr key={kind}><td>{kindName(kind)}</td><td>{count}</td><td>{ahead}</td><td>{wasted}</td></tr>)}</tbody>
          </table>
        </Scroll>
      </Card>
      <Card title={T('往后看几个，各有多少次')}>
        <table className="loopopt-table la-spread">
          <thead><tr><th>{T('往后看')}</th><th>{T('次数')}</th></tr></thead>
          <tbody>{analysis.spread.map(({ ahead, count }) => <tr key={ahead}><td>{ahead}</td><td><i style={{ width: `${(count / most) * 100}%` }} aria-hidden="true" /><span>{count}</span></td></tr>)}</tbody>
        </table>
      </Card>
    </>
  );
}
function Kinds({ tokens }: { tokens: LaToken[] }) {
  const groups: [LaToken['kind'], string][] = [['keyword', T('关键字')], ['name', T('名字')], ['literal', T('常量')], ['sign', T('符号')]];
  return (
    <Card title={T('四类 Token')}>
      <dl className="la-kinds">
        {groups.map(([kind, label]) => {
          const list = [...new Set(tokens.filter((token) => token.kind === kind).map(({ text }) => text))];
          return list.length > 0 && <div key={kind}><dt>{label}</dt><dd>{list.map((text) => <code key={text}>{text}</code>)}</dd></div>;
        })}
      </dl>
    </Card>
  );
}

export function LookaheadView({ analysis, step }: { analysis: LaAnalysis; step: number }) {
  const { frames, decisions, tokens, statements } = analysis;
  const frame = frames[Math.min(step, frames.length - 1)];
  const { phase, decision, result, statement } = frame;
  const index = phase === 'error' ? statements.length : statement ? statements.indexOf(statement) : -1;
  const mine = decisions.filter((one) => one.statement === index);
  return (
    <div className="loopopt-view lcm-view pg-view la-view">
      <div className={`loopopt-status pg-status${phase === 'error' ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong><span>{frame.title}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {phase === 'sum' ? <Sums analysis={analysis} /> : <Source analysis={analysis} frame={frame} />}
      {phase === 'tokens' && <Kinds tokens={tokens} />}
      {decision && decision.looks.length > 0 && <Looks decision={decision} />}
      {decision && result && <Tree title={T('选好以后造出来的结点')} node={result} note={T('结点的名字就是 javac 语法树 API 里的名字。')} />}
      {statement && <Tree title={T('这条语句的语法树')} node={statement} decisions={decisions} note={T('有底色的结点，是在几种读法里选出来的。')} />}
      {mine.length > 0 && (phase === 'tree' || phase === 'error') && <Decisions decisions={mine} />}
    </div>
  );
}
