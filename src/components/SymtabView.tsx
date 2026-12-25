import {
  classPath, lineOf, MODES, modeName, typeText,
  type Lookup, type Place, type Scope, type Stop, type Sym, type SymtabAnalysis, type SymtabFrame,
} from '../compiler/symtab';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import { Card, Scroll } from './PycompileView';
import '../styles-symtab.css';

function phaseOf(frame: SymtabFrame) {
  switch (frame.stage) {
    case 'parse': return T('语法分析之后');
    case 'enter': return T('Enter 第一阶段：类的名字');
    case 'members': return T('Enter 第二阶段：继承和成员');
    case 'process': return T('注解处理');
    case 'attr': return T('Attr：查名字、查类型');
    case 'done': return T('检查完成');
  }
}

/* --------------------------------------------------------------- program */

interface Piece extends Place {
  tone: 'use' | 'found' | 'error';
}
export function Listing({ source, pieces, title }: { source: string; pieces: Piece[]; title: string }) {
  let offset = 0;
  const lines = source.trimEnd().split('\n').map((text) => { const start = offset; offset += text.length + 1; return { text, start }; });
  return (
    <ol className="sy-source" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
      {lines.map(({ text, start }, index) => {
        const own = pieces.filter((piece) => piece.start < start + text.length && piece.end > start);
        const cuts = [...new Set([0, text.length, ...own.flatMap((piece) => [piece.start - start, piece.end - start])])].filter((at) => at >= 0 && at <= text.length).sort((a, b) => a - b);
        return (
          <li key={index} className={own.length ? 'in' : undefined}>
            <code>
              {cuts.slice(0, -1).map((from, part) => {
                const word = text.slice(from, cuts[part + 1]);
                const tone = own.find((piece) => piece.start - start <= from && piece.end - start >= cuts[part + 1])?.tone;
                return tone ? <mark key={from} className={tone}>{word}</mark> : word;
              })}
            </code>
          </li>
        );
      })}
    </ol>
  );
}
function Program({ analysis, frame, step }: { analysis: SymtabAnalysis; frame: SymtabFrame; step: number }) {
  const { file, generated } = analysis;
  const overlaps = (a: Place, b: Place) => a.file === b.file && a.start < b.end && b.start < a.end;
  const pieces: Piece[] = [];
  const add = (place: Place | undefined, tone: Piece['tone']) => {
    if (place && !pieces.some((piece) => overlaps(piece, place))) pieces.push({ ...place, tone });
  };
  add(frame.error?.at ?? frame.at, frame.error ? 'error' : 'use');
  for (const { at } of frame.lookups) add(at, 'use');
  for (const { sym } of frame.lookups) add(sym?.at, 'found');
  const tones = new Set(pieces.map((piece) => piece.tone));
  return (
    <Card title={T('程序')}>
      <Listing source={file.source} pieces={pieces.filter((piece) => !piece.file)} title={T('程序')} />
      {generated.map((one, index) => one.born <= step && (
        <div key={one.name}>
          <h4>{T('生成的文件 {#0}', `${one.name}.java`)}</h4>
          <Listing source={one.source} pieces={pieces.filter((piece) => piece.file === index + 1)} title={T('生成的文件 {#0}', `${one.name}.java`)} />
        </div>
      ))}
      {tones.size > 0 && (
        <p className="sy-legend">
          {tones.has('use') && <span><mark className="use">{T('现在看到的地方')}</mark></span>}
          {tones.has('found') && <span><mark className="found">{T('找到的声明')}</mark></span>}
          {tones.has('error') && <span><mark className="error">{T('报错的地方')}</mark></span>}
        </p>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------------- lookup */

function stopText({ kind, name }: Stop) {
  switch (kind) {
    case 'block': return T('第 {#0} 行的块', name);
    case 'method': return T('方法 {#0} 的形参', name);
    case 'class': return T('类 {#0}', name);
    case 'parent': return T('父类 {#0}', name);
    case 'outer': return T('外层的类 {#0}', name);
    case 'package': return T('包');
    case 'lang': return name;
  }
}
const wantedText = ({ wanted }: Lookup) => ({ variable: T('按变量找'), type: T('按类型找'), method: T('按方法找'), member: T('按成员找') })[wanted];
function Path({ lookup }: { lookup: Lookup }) {
  return (
    <div className="sy-path">
      <p><code>{lookup.name}</code> <span>{wantedText(lookup)}</span></p>
      <ol aria-label={T('查找 {#0} 的路线', lookup.name)}>
        {lookup.stops.map((stop, index) => (
          <li key={index} className={stop.found ? 'hit' : undefined}>
            {stopText(stop)} <b>{stop.found ? T('就在这里') : T('这里没有')}</b>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------------------------------------------------------- symbol tables */

function entryText(sym: Sym) {
  switch (sym.kind) {
    case 'class': return sym.name;
    case 'method': return `${sym.name}(${sym.params.map(typeText).join(', ')}): ${typeText(sym.result)}`;
    case 'constructor': return `${sym.name}(${sym.params.map(typeText).join(', ')})`;
    default: return `${sym.name}: ${typeText(sym.type)}`;
  }
}
function Entry({ sym }: { sym: Sym }) {
  const text = <code>{sym.static ? 'static ' : ''}{entryText(sym)}</code>;
  switch (sym.kind) {
    case 'class': return Tx('类 {#0}', text);
    case 'field': return Tx('字段 {#0}', text);
    case 'method': return Tx('方法 {#0}', text);
    case 'constructor': return Tx('构造函数 {#0}', text);
    case 'param': return Tx('形参 {#0}', text);
    case 'local': return Tx('局部变量 {#0}', text);
  }
}
function scopeText(scope: Scope) {
  switch (scope.kind) {
    case 'package': return T('包');
    case 'class': return T('类 {#0}', scope.name);
    case 'method': return T('方法 {#0} 的形参', scope.name);
    case 'block': return T('第 {#0} 行的块', scope.name);
  }
}
function Table({ analysis, scope, step, current }: { analysis: SymtabAnalysis; scope: Scope; step: number; current?: number }) {
  const { scopes, symbols } = analysis;
  const entries = symbols.filter((sym) => sym.scope === scope.id && sym.born <= step);
  const inner = scopes.filter((one) => one.parent === scope.id && one.born <= step);
  const closed = scope.closed !== undefined && scope.closed <= step;
  const of = scope.kind === 'class' ? symbols.find((sym) => sym.kind === 'class' && sym.inner === scope.id) : undefined;
  const state = [scope.id === current && 'now', closed && 'closed'].filter(Boolean).join(' ');
  return (
    <section className={`sy-scope ${state}`} aria-label={scopeText(scope)}>
      <h4>
        {scopeText(scope)}
        {of?.kind === 'class' && of.parent && <small>{T('父类 {#0}', classPath(of.parent))}</small>}
        {scope.id === current && <small className="here">{T('现在在这里')}</small>}
        {closed && <small>{T('已经离开')}</small>}
      </h4>
      {entries.length > 0
        ? (
          <ul>
            {entries.map((sym) => (
              <li key={sym.id} className={sym.born === step ? 'new' : undefined}>
                <Entry sym={sym} />
                {(sym.kind === 'constructor' && sym.added) && <small> · {T('编译器补上')}</small>}
              </li>
            ))}
          </ul>
        )
        : <p>{closed ? T('这一层没有记过名字') : T('还没有名字')}</p>}
      {inner.map((one) => <Table key={one.id} analysis={analysis} scope={one} step={step} current={current} />)}
    </section>
  );
}

/* ------------------------------------------------------------ comparison */

const place = (analysis: SymtabAnalysis, at: Place) => {
  const line = lineOf(at.file ? analysis.generated[at.file - 1].source : analysis.file.source, at.start);
  return at.file ? T('{#0} 第 {#1} 行', `${analysis.generated[at.file - 1].name}.java`, line) : T('第 {#0} 行', line);
};
function Errors({ analysis, step }: { analysis: SymtabAnalysis; step: number }) {
  // A new round forgets the errors of the one before.
  const { frames } = analysis;
  const seen = frames.slice(0, step + 1).filter((frame) => frame.error && frame.round === frames[step].round);
  if (!seen.length) return null;
  return (
    <Card title={T('到这一步为止的错误')}>
      <ul className="sy-errors">
        {seen.map(({ error }, index) => <li key={index}><b>{place(analysis, error!.at)}</b> {error!.message} <small>{T('javac 的编号')} <code>{error!.key}</code></small></li>)}
      </ul>
    </Card>
  );
}
function Compare({ analysis }: { analysis: SymtabAnalysis }) {
  const { rows, summary } = analysis;
  const different = rows.filter((row) => row.differs.length);
  return (
    <Card title={T('三种做法的对照')}>
      <Scroll label={T('三种做法的对照')}>
        <table className="loopopt-table sy-summary">
          <thead><tr><th>{T('做法')}</th><th>{T('错误数')}</th><th>{T('找不到的名字')}</th><th>{T('连到了别的声明')}</th></tr></thead>
          <tbody>{summary.map(({ mode, errors, missing, other }) => <tr key={mode}><th scope="row">{modeName(mode)}</th><td>{errors}</td><td>{missing}</td><td>{mode === 'javac' ? '–' : other}</td></tr>)}</tbody>
        </table>
      </Scroll>
      {different.length > 0
        ? (
          <>
            <h4>{T('结果不同的名字')}</h4>
            <ul className="sy-different">
              {different.map((row) => (
                <li key={row.at.start}>
                  <p><code>{row.name}</code> <small>{place(analysis, row.at)}</small></p>
                  <dl>{MODES.map((mode) => <div key={mode} className={row.differs.includes(mode) ? 'other' : undefined}><dt>{modeName(mode)}</dt><dd>{row.results[mode]}</dd></div>)}</dl>
                </li>
              ))}
            </ul>
          </>
        )
        : <p>{T('这个程序里，三种做法查到的结果一样。')}</p>}
      {rows.length > 0 && (
        <details>
          <summary>{T('javac 的做法查到的全部名字')}</summary>
          <Scroll label={T('每个名字查到的结果')}>
            <table className="loopopt-table sy-names">
              <thead><tr><th>{T('名字')}</th><th>{T('位置')}</th><th>{T('查到的声明')}</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.at.start}><td><code>{row.name}</code></td><td>{place(analysis, row.at)}</td><td>{row.results.javac}</td></tr>)}</tbody>
            </table>
          </Scroll>
        </details>
      )}
    </Card>
  );
}

export function SymtabView({ analysis, step }: { analysis: SymtabAnalysis; step: number }) {
  const { frames, scopes, rounds } = analysis;
  const at = Math.min(step, frames.length - 1);
  const frame = frames[at];
  const root = scopes.find((scope) => scope.kind === 'package' && scope.round === frame.round && scope.born <= at);
  return (
    <div className="loopopt-view lcm-view pg-view sy-view">
      <div className={`loopopt-status pg-status${frame.error ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong>{rounds > 1 && <span>{T('第 {#0} 轮', frame.round)}</span>}</div>
      <Card title={T('观察这一步')}>
        <p>{frame.message}</p>
        {frame.lookups.map((lookup, index) => <Path key={index} lookup={lookup} />)}
      </Card>
      {frame.stage === 'done' && <Compare analysis={analysis} />}
      <Program analysis={analysis} frame={frame} step={at} />
      <Card title={T('符号表')}>
        {root ? <div className="sy-tables"><Table analysis={analysis} scope={root} step={at} current={frame.scope} /></div> : <p>{T('还是空的。')}</p>}
      </Card>
      <Errors analysis={analysis} step={at} />
    </div>
  );
}
