import { useState } from 'react';
import {
  LZ_CHARS, LZ_VERSIONS, lzFunction, lzLine, lzLineReads, lzOutput, lzPieces, lzVerdict, lzVersionName,
  type LzAnalysis, type LzEvent, type LzFrame, type LzRun, type LzState, type LzVersionId, type LzWord,
} from '../compiler/lazy';
import { JS_CONTEXTUAL } from '../compiler/lazylang';
import { sentences, T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-lazy.css';

function phaseOf(frame: LzFrame, analysis: LzAnalysis) {
  switch (frame.kind) {
    case 'chars': return T('扫描：查表认字符');
    case 'words': return T('扫描：找出关键字');
    case 'event': return ({ look: T('先看一遍'), jump: T('照记录跳过'), braces: T('数花括号'), tree: T('完整地解析') })[v8Of(analysis).events[frame.index!].kind];
    case 'error': return T('发现先期错误');
    case 'run': return lzVersionName(frame.version!);
    case 'complete': return T('五种做法的对照');
  }
}
const v8Of = (analysis: LzAnalysis) => analysis.runs.find((run) => run.id === 'v8')!;
const verdictWord = (run: LzRun, analysis: LzAnalysis) => ({
  same: T('和 JavaScript 一样'), late: T('错误报得太晚'), missed: T('没有发现错误'), limited: T('碰到上限'),
})[lzVerdict(run, analysis)];

/* ----------------------------------------------------------------- scanner */

const charClass = (code: number) => (LZ_CHARS[code].start ? (LZ_CHARS[code].keyword ? 'lz-key' : 'lz-start') : LZ_CHARS[code].part ? 'lz-part' : 'lz-none');
const charName = (code: number) => (code < 33 || code === 127 ? '' : String.fromCharCode(code));
const charMeaning = (code: number) => ({
  'lz-key': T('能开头，关键字里也有'), 'lz-start': T('能开头，关键字里没有'), 'lz-part': T('只能放在后面'), 'lz-none': T('不能用在名字里'),
})[charClass(code)];
function CharCard() {
  const title = T('128 格的表');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每个 ASCII 字符一格，可横向滚动')}>
        <table className="lz-chars">
          <tbody>
            {Array.from({ length: 8 }, (_, row) => (
              <tr key={row}>
                <th scope="row">{row * 16}</th>
                {Array.from({ length: 16 }, (_, column) => {
                  const code = row * 16 + column;
                  return <td key={code} className={charClass(code)} title={`${code} ${charMeaning(code)}`}>{charName(code)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="lz-legend">
        {[97, 65, 48, 43].map((code) => <li key={code}><i className={charClass(code)} aria-hidden="true" />{charMeaning(code)}</li>)}
      </ul>
      <p className="figure-caption">{T('左边的数是这一行第一个字符的编号。小写字母用一串比较要比 4 次才知道结果，数字放在后面要比 6 次；查表都是一次。')}</p>
    </section>
  );
}
const cellWord = (word: LzWord) => (word.odd ? T('不用算：含有 {#0}', word.odd) : !word.sum ? T('不用算：只有一个字母')
  : `${word.sum.length} + ${word.sum.first} + ${word.sum.second} = ${word.sum.cell}`);
function resultWord({ text, candidate, keyword }: LzWord) {
  if (keyword) return JS_CONTEXTUAL.has(text) ? T('相同，是关键字；这里当名字用') : T('相同，是关键字');
  if (candidate === undefined) return T('是名字');
  return candidate.length === text.length ? T('字母不同，是名字') : T('长度不同，是名字');
}
function WordCard({ words }: { words: LzWord[] }) {
  const title = T('每个名字算到哪一格');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('名字、格号和比较结果，可横向滚动')}>
        <table className="loopopt-table lz-words">
          <thead><tr><th>{T('名字')}</th><th>{T('格号')}</th><th>{T('那一格里')}</th><th>{T('比较的结果')}</th><th>{T('逐个比要比几次')}</th></tr></thead>
          <tbody>
            {words.map((word) => (
              <tr key={word.text}>
                <td><code>{word.text}</code></td><td>{cellWord(word)}</td><td>{word.candidate ? <code>{word.candidate}</code> : word.sum ? T('空的') : '—'}</td>
                <td className={word.keyword ? 'lz-yes' : undefined}>{resultWord(word)}</td><td>{word.listed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('格号 = 长度 + 第一个字母的数 + 第二个字母的数。这些数是本页挑出来的，51 个关键字算出的格号各不相同；V8 用同样的公式，挑的数不同。')}</p>
    </section>
  );
}

/* ------------------------------------------------------------------ source */

const stateWord = (state: LzState) => ({ tree: T('建了树'), look: T('只看过'), skip: T('跳过没看'), unread: T('还没有读到') })[state];
/** The program, coloured by what is known of each part after one event. */
function StateCard({ analysis, index }: { analysis: LzAnalysis; index: number }) {
  const { source } = analysis;
  const title = T('读到这一步，每一段怎么样了');
  const pieces = lzPieces(source, v8Of(analysis).events, index);
  const states = [...new Set(pieces.map((piece) => piece.state))];
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows lz-code" role="list" aria-label={title} tabIndex={0}>
        {source.split('\n').map((text, line, all) => {
          const start = all.slice(0, line).reduce((sum, item) => sum + item.length + 1, 0);
          const own = pieces.filter((piece) => piece.start >= start && piece.start < start + text.length);
          return (
            <div role="listitem" key={line} className="code-row">
              <span>{line + 1}</span>
              <code>{own.length ? own.map((piece) => (
                <span key={piece.start} className={`lz-${piece.state}${piece.current ? ' lz-now' : ''}`}>{source.slice(piece.start, Math.min(piece.end, start + text.length))}</span>
              )) : ' '}</code>
            </div>
          );
        })}
      </div>
      <ul className="lz-legend">
        {states.map((state) => <li key={state}><i className={`lz-${state}`} aria-hidden="true" />{stateWord(state)}</li>)}
      </ul>
      {pieces.some((piece) => piece.current) && <p className="figure-caption">{T('有下划线的是这一步读的函数，从参数开始。')}</p>}
    </section>
  );
}
/** The program with one marked line, and with `reads` how often each line was read. */
function MarkedCard({ analysis, title, wrong, reads }: { analysis: LzAnalysis; title: string; wrong?: { line: number; text: string }; reads?: Map<number, number> }) {
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className={`code-rows loopopt-rows va-code${reads ? ' lz-counted' : ''}`} role="list" aria-label={title} tabIndex={0}>
        {analysis.source.split('\n').map((text, index) => {
          const bad = wrong?.line === index + 1;
          const count = reads?.get(index + 1);
          return (
            <div role="listitem" key={index} className={`code-row${bad ? ' va-marked va-bad' : ''}`}>
              <span>{index + 1}</span>
              {reads && <i className={`lz-times lz-times-${Math.min(count ?? 0, 3)}`}>{count === undefined ? '' : T('{#0} 遍', count)}</i>}
              <code>{text || ' '}</code>{bad && <b>{wrong.text}</b>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** What the notes say about the functions looked at so far. */
function NoteCard({ analysis, index }: { analysis: LzAnalysis; index: number }) {
  const title = T('看过一遍以后留下的记录');
  const notes = new Map<number, LzEvent>();
  v8Of(analysis).events.slice(0, index + 1).forEach((event) => { if (event.kind === 'look') notes.set(event.head!.id, event); });
  if (!notes.size) return null;
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每个函数的记录，可横向滚动')}>
        <table className="loopopt-table">
          <thead><tr><th>{T('哪个函数')}</th><th>{T('到第几行结束')}</th><th>{T('用到外面的')}</th></tr></thead>
          <tbody>
            {[...notes.values()].map((event) => (
              <tr key={event.head!.id}><td>{lzFunction(analysis.source, event.head)}</td><td>{lzLine(analysis.source, event.end - 1)}</td><td>{event.outside.length ? <code>{event.outside.join(' ')}</code> : T('没有')}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------- runs */

function RunCards({ analysis, run }: { analysis: LzAnalysis; run: LzRun }) {
  const verdict = lzVerdict(run, analysis);
  const { result } = run;
  const right = analysis.runs[0].result;
  const title = T('“{#0}”的结果', lzVersionName(run.id));
  const reads = lzLineReads(analysis, run);
  const wrongLine = result.at && lzLine(analysis.source, result.at.start);
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        <p>{T('输出：{#0}', lzOutput(result))}</p>
        {result.error && <p className={verdict === 'same' ? undefined : 'va-wrong'}>{T('报错：{#0}', result.error)}</p>}
        <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和 JavaScript 的结果一样')
          : verdict === 'limited' ? T('碰到了本页的上限，不能比较')
            : T('JavaScript 一行也不执行，直接报错：{#0}', right.error!)}</p>
        <p>{sentences([
          run.trees ? T('建了树的函数有 {#0} 个，其中 {#1} 个调用过。', run.trees, run.called) : T('没有给任何函数建树。'),
          run.variables ? T('这些函数里的 {#0} 个变量，有 {#1} 个放到堆上。', run.variables, run.heap) : '',
          run.id === 'braces' && run.heap ? T('里面的函数用了什么没有看过，只好把外层函数的变量都放到堆上。') : '',
        ])}</p>
      </section>
      <MarkedCard analysis={analysis} title={T('每一行读了几遍')} reads={reads} wrong={wrongLine ? { line: wrongLine, text: T('停在这里') } : undefined} />
    </>
  );
}
function CompareTable({ analysis }: { analysis: LzAnalysis }) {
  const rows: [string, (run: LzRun) => string | number][] = [
    [T('结果'), (run) => verdictWord(run, analysis)],
    [T('输出'), (run) => lzOutput(run.result)],
    ...(analysis.runs.some((run) => run.result.error) ? [[T('报的错误'), (run) => run.result.error ?? '—'] as [string, (run: LzRun) => string]] : []),
    [T('开始执行以前读的 Token'), (run) => run.before.reads],
    [T('一共读的 Token'), (run) => run.reads],
    [T('同一个 Token 最多读几遍'), (run) => Math.max(...run.seen)],
    [T('一共建的节点'), (run) => run.nodes],
    [T('建了树的函数'), (run) => run.trees],
    [T('其中调用过的'), (run) => run.called],
    [T('放到堆上的变量'), (run) => run.heap],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{lzVersionName(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={['late', 'missed'].includes(lzVerdict(run, analysis)) ? 'lcm-wrong' : undefined}>{value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LazyView({ analysis, step }: { analysis: LzAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<LzVersionId>('braces');
  const run = (id: LzVersionId) => analysis.runs.find((item) => item.id === id)!;
  const v8 = v8Of(analysis);
  return (
    <div className="loopopt-view lcm-view va-view lz-view">
      <div className="loopopt-status lz-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>{T('Token {#0} 个 · 函数 {#1} 个', analysis.tokens.length - 1, analysis.tokens.filter((token) => token.text === 'function').length)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'chars' && <CharCard />}
      {frame.kind === 'words' && <WordCard words={analysis.words} />}
      {frame.kind === 'event' && (
        <>
          <StateCard analysis={analysis} index={frame.index!} />
          <NoteCard analysis={analysis} index={frame.index!} />
        </>
      )}
      {frame.kind === 'error' && <MarkedCard analysis={analysis} title={T('错误在哪一行')} wrong={{ line: lzLine(analysis.source, v8.result.at!.start), text: T('这里有错') }} />}
      {frame.kind === 'run' && <RunCards analysis={analysis} run={run(frame.version!)} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
            <p className="figure-caption">{T('这里数的是 Token 和节点，不是时间。看一遍只检查、不建树，也不生成字节码，所以比完整地解析快。放到堆上的变量只数建了树的函数，最外层的名字别的脚本也看得到，一律在堆上，没有算进去。')}</p>
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种做法')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as LzVersionId)}>
              {LZ_VERSIONS.map((id) => <option key={id} value={id}>{lzVersionName(id)}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={run(picked)} />
        </>
      )}
    </div>
  );
}
