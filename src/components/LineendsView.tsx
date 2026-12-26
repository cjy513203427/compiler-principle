import type { ReactNode } from 'react';
import { LE_LANGUAGES, languageName, type LeAnalysis, type LeChoice, type LeFrame, type LeResult } from '../compiler/lineends';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-lineends.css';

function phaseOf(frame: LeFrame) {
  switch (frame.phase) {
    case 'lines': return T('找出换行');
    case 'choice': return T('一处换行');
    case 'results': return T('读出的语句');
    case 'sum': return T('回头看');
  }
}
function Verdict({ choice }: { choice: LeChoice }) {
  switch (choice.verdict) {
    case 'end': return <span className="le-verdict end"><b aria-hidden="true">;</b>{T('语句结束')}</span>;
    case 'join': return <span className="le-verdict join"><b aria-hidden="true">↩</b>{T('接着往下读')}</span>;
    case 'none': return <span className="le-verdict"><b aria-hidden="true">·</b>{T('没有要结束的语句')}</span>;
    case 'comment': return <span className="le-verdict"><b aria-hidden="true">·</b>{T('这一行是注释')}</span>;
    case 'unread': return <span className="le-verdict"><b aria-hidden="true">·</b>{T('没有读到这里')}</span>;
  }
}

/* --------------------------------------------------------------- the source */

const SIGNS: Partial<Record<LeChoice['verdict'], string>> = { end: ';', join: '↩' };
/** The program line by line, with the decisions made so far behind each line end. */
function Source({ analysis, step }: { analysis: LeAnalysis; step: number }) {
  const { source, frames } = analysis;
  const frame = frames[step]!;
  const seen = new Map(frames.slice(0, step + 1).flatMap(({ line, choices }) => (line === undefined || !choices ? [] : [[line, choices] as const])));
  const open = new Set(frames.flatMap(({ line }) => (line === undefined ? [] : [line])));
  const marks = (frame.choices ?? []).flatMap(({ looked, side }) => (looked && side ? [{ ...looked, side }] : []));
  let start = 0;
  const rows = source.split('\n').map((text) => { const from = start; start += text.length + 1; return { text, from }; });
  const title = T('程序和换行的地方');
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="le-source">
          <thead><tr><th><span className="sr-only">{T('行')}</span></th><th><span className="sr-only">{T('程序')}</span></th>{LE_LANGUAGES.map((language) => <th key={language} className="mark">{language === 'js' ? 'JS' : languageName(language)}</th>)}</tr></thead>
          <tbody>
            {rows.map(({ text, from }, line) => {
              const cuts = [...new Set([0, text.length, ...marks.flatMap(({ start: a, end: b }) => [a - from, b - from]).filter((cut) => cut > 0 && cut < text.length)])].sort((a, b) => a - b);
              const pieces: ReactNode[] = cuts.slice(0, -1).map((cut, index) => {
                const mark = marks.find(({ start: a, end: b }) => a <= from + cut && from + cut < b);
                const part = text.slice(cut, cuts[index + 1]);
                return mark ? <mark key={cut} className={mark.side}>{part}</mark> : part;
              });
              const choices = seen.get(line);
              return (
                <tr key={line} className={line === frame.line ? 'now' : undefined}>
                  <td>{line + 1}</td>
                  <td><code>{pieces}{open.has(line) && <i aria-hidden="true">⏎</i>}</code></td>
                  {LE_LANGUAGES.map((language, index) => <td key={language} className={`mark ${choices?.[index]?.verdict ?? ''}`}>{choices ? SIGNS[choices[index]!.verdict] ?? '·' : ''}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
      <ul className="le-legend">
        <li><i>⏎</i>{T('两边都有 Token 的换行')}</li>
        {seen.size > 0 && <li><b>;</b>{T('语句结束')}</li>}
        {seen.size > 0 && <li><b>↩</b>{T('接着往下读')}</li>}
        {marks.some(({ side }) => side === 'before') && <li><mark className="before">x</mark>{T('看换行前面的 Token')}</li>}
        {marks.some(({ side }) => side === 'after') && <li><mark className="after">x</mark>{T('看换行后面的 Token')}</li>}
      </ul>
    </Card>
  );
}

/* -------------------------------------------------------------- one line end */

function Choices({ choices }: { choices: LeChoice[] }) {
  return (
    <Card title={T('三种语言各怎么决定')}>
      <ul className="le-choices">
        {choices.map((choice) => (
          <li key={choice.language} className={choice.failed ? 'failed' : undefined}>
            <div><strong>{languageName(choice.language)}</strong><Verdict choice={choice} /></div>
            <p>{choice.why}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* --------------------------------------------------------------- the results */

function Result({ result }: { result: LeResult }) {
  const { language, lines, error } = result;
  return (
    <section aria-label={languageName(language)}>
      <h4>{languageName(language)}</h4>
      <ol className="le-lines" tabIndex={0} aria-label={T('{#0} 读出的语句，可横向滚动', languageName(language))}>
        {lines.map(({ indent, text, unused }, index) => <li key={index} style={{ paddingLeft: `${indent * 1.2}em` }}><code className={unused ? 'unused' : undefined}>{text}</code></li>)}
        {error && <li className="error">{error.message}</li>}
      </ol>
    </section>
  );
}
function Results({ analysis }: { analysis: LeAnalysis }) {
  const { results, advice } = analysis;
  return (
    <>
      <Card title={T('三种语言读出的语句')}>
        <div className="le-results">{results.map((result) => <Result key={result.language} result={result} />)}</div>
        <ul className="le-legend">
          {results.some(({ lines }) => lines.some(({ unused }) => unused)) && <li><code className="unused">x</code>{T('算出来的值没有用到')}</li>}
          <li>{T('分号和圆括号是分析器理解的结果，不是原来写的。')}</li>
        </ul>
      </Card>
      {advice !== undefined && <Card title={T('把运算符挪到行尾以后')}><pre className="le-advice" tabIndex={0} aria-label={T('程序，可横向滚动')}><code>{advice}</code></pre></Card>}
    </>
  );
}

/* --------------------------------------------------------------- the summary */

function Sums({ analysis }: { analysis: LeAnalysis }) {
  const { sums } = analysis;
  const title = T('三种规则并排看');
  const rows: [string, (string | number)[]][] = [
    [T('由谁决定'), [T('词法分析器'), T('语法分析器'), T('语法分析器')]],
    [T('什么时候决定'), [T('切出一行的最后一个 Token 时'), T('语句已经完整时'), T('接不下去时')]],
    [T('主要看哪个 Token'), [T('换行前面的'), T('换行后面的'), T('换行后面的')]],
    [T('在换行处结束语句'), sums.map(({ ends }) => ends)],
    [T('越过换行接着读'), sums.map(({ joins }) => joins)],
    [T('读出的语句'), sums.map(({ statements }) => statements)],
    [T('没有用到的值'), sums.map(({ unused }) => unused)],
    [T('语法分析的结果'), sums.map(({ error }) => (error ? T('语法错误') : T('没有语法错误')))],
  ];
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table le-sums">
          <thead><tr><th /><th>Go</th><th>Kotlin</th><th>JavaScript</th></tr></thead>
          <tbody>{rows.map(([label, cells]) => <tr key={label}><th scope="row">{label}</th>{cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}

export function LineendsView({ analysis, step }: { analysis: LeAnalysis; step: number }) {
  const { frames } = analysis;
  const at = Math.min(step, frames.length - 1);
  const frame = frames[at]!;
  const failed = frame.choices?.some((choice) => choice.failed);
  return (
    <div className="loopopt-view lcm-view pg-view le-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong><span>{frame.title}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {frame.phase === 'results' ? <Results analysis={analysis} /> : frame.phase === 'sum' ? <Sums analysis={analysis} /> : <Source analysis={analysis} step={at} />}
      {frame.choices && <Choices choices={frame.choices} />}
    </div>
  );
}
