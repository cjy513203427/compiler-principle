import { useState } from 'react';
import {
  codeLines, exprText, MA_VERSIONS, maOutput, maVerdict, maVersionName, nodeCount,
  type MaAnalysis, type MaBit, type MaFrame, type MaInstance, type MaLine, type MaNode, type MaRun, type MaSite, type MaVersionId,
} from '../compiler/macro';
import { maLine } from '../compiler/macrolang';
import { T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-precedence.css';
import '../styles-macro.css';

function phaseOf(frame: MaFrame) {
  switch (frame.kind) {
    case 'macros': return T('找出宏和用到宏的地方');
    case 'site': return T('展开一处');
    case 'names': return T('分清名字是谁写的');
    case 'constant': return T('编译时就算完');
    case 'run': return maVersionName(frame.version!);
    case 'complete': return T('五种做法的对照');
  }
}
const verdictWord = (run: MaRun, analysis: MaAnalysis) => {
  switch (maVerdict(run, analysis.reference)) {
    case 'same': return T('和宏的意思一样');
    case 'wrong': return T('结果错了');
    case 'blocked': return T('编译不过');
    case 'limited': return T('碰到上限');
  }
};

/* ------------------------------------------------------------------- texts */

/** Code in which everything a macro wrote is underlined. */
function Bits({ bits }: { bits: MaBit[] }) {
  return <>{bits.map((bit, index) => (bit.mark ? <mark key={index} className="ma-own">{bit.text}</mark> : <span key={index}>{bit.text}</span>))}</>;
}
const Lines = ({ lines }: { lines: MaLine[] }) => <>{lines.map((line, index) => <div key={index}>{'  '.repeat(line.depth)}<Bits bits={line.bits} /></div>)}</>;
const Legend = () => <p className="figure-caption">{Tx('{#0} 是宏带来的，其余是程序里写的。', <mark className="ma-own">{T('画线的部分')}</mark>)}</p>;

interface Mark { line: number; text: string; bad?: boolean }
function SourceCard({ analysis, marks }: { analysis: MaAnalysis; marks: Mark[] }) {
  const title = T('程序，标出这一步说到的行');
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="code-rows loopopt-rows va-code" role="list" aria-label={title} tabIndex={0}>
        {analysis.program.source.trimEnd().split('\n').map((text, index) => {
          const own = marks.filter((mark) => mark.line === index + 1);
          return (
            <div role="listitem" key={index} className={`code-row${own.length ? ' va-marked' : ''}${own.some((mark) => mark.bad) ? ' va-bad' : ''}`}>
              <span>{index + 1}</span><code>{text || ' '}</code>{[...new Set(own.map((mark) => mark.text))].map((mark) => <b key={mark}>{mark}</b>)}
            </div>
          );
        })}
      </div>
    </section>
  );
}
function ProgramCard({ title, lines }: { title: string; lines: MaLine[] }) {
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <pre className="ma-program" tabIndex={0} aria-label={title}><Lines lines={lines} /></pre>
      <Legend />
    </section>
  );
}

/* ------------------------------------------------------------------- trees */

const ROW = 50;
const HALF = 14;
const TREE_NODES = 25;
/** Leaves side by side, every other node above the middle of its children. */
function TreeFigure({ tree, label }: { tree: MaNode; label: string }) {
  const nodes: { node: MaNode; x: number; y: number; half: number; parent?: number }[] = [];
  let edge = 8;
  let depth = 0;
  const walk = (node: MaNode, level: number, parent?: number): number => {
    depth = Math.max(depth, level);
    const half = Math.max(15, node.text.length * 4 + 7);
    const index = nodes.push({ node, x: 0, y: level * ROW + 20, half, parent }) - 1;
    const xs = node.children.map((child) => walk(child, level + 1, index));
    let x = xs.length ? (xs[0] + xs.at(-1)!) / 2 : edge + half;
    if (!xs.length) edge = x + half + 12;
    else if (x - half < 4) x = half + 4;
    nodes[index].x = x;
    return x;
  };
  walk(tree, 0);
  const width = Math.max(...nodes.map((item) => item.x + item.half)) + 8;
  return (
    <div className="prec-tree-scroll" tabIndex={0} aria-label={T('语法树，可横向滚动')}>
      <svg className="prec-tree" width={width} height={depth * ROW + 40} role="img" aria-label={label}>
        {nodes.map((item, index) => item.parent !== undefined
          && <line key={index} x1={nodes[item.parent].x} y1={nodes[item.parent].y + HALF} x2={item.x} y2={item.y - HALF} />)}
        {nodes.map(({ node, x, y, half }, index) => (
          <g key={index} className={`ma-node${node.mark ? ' ma-made' : ''}`}>
            <rect x={x - half} y={y - HALF} width={half * 2} height={HALF * 2} rx={node.children.length ? 5 : 14} />
            <text x={x} y={y + 4} textAnchor="middle">{node.text}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
/** A node as text with every bracket, to say in words which tree is drawn. */
const spelled = (node: MaNode): string => {
  if (!node.children.length) return node.text;
  const parts = node.children.map(spelled);
  if (parts.length === 2 && !node.text.endsWith('()')) return `(${parts[0]} ${node.text} ${parts[1]})`;
  return node.text === '? :' ? `(${parts[0]} ? ${parts[1]} : ${parts[2]})` : `${node.text.replace('()', '')}(${parts.join(', ')})`;
};
function TreesCard({ site }: { site: MaSite }) {
  const { readAs, grownAs } = site;
  if (!readAs || !grownAs || nodeCount(readAs) > TREE_NODES || nodeCount(grownAs) > TREE_NODES) return null;
  const [read, grown] = [spelled(readAs), spelled(grownAs)];
  const title = T('文字读出来的树和换上去的树');
  const same = read === grown;
  // With a choice in the macro the trees differ for a second reason: one half is already gone.
  const chosen = site.instances.some((item) => item.settled.length > 0);
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="ma-trees">
        <div><h4>{T('换文字，再读一遍')}</h4><TreeFigure tree={readAs} label={T('换文字得到的树：{#0}', read)} /><p><code>{read}</code></p></div>
        <div><h4>{T('直接换上子树')}</h4><TreeFigure tree={grownAs} label={T('换语法树得到的树：{#0}', grown)} /><p><code>{grown}</code></p></div>
      </div>
      <p className={same ? 'loopopt-yes' : 'va-wrong'}>{same ? T('这一处单独看，两棵树一样')
        : chosen ? T('两棵树不一样：换语法树时已经照 when 选好了一半，换文字时两半都还在') : T('两棵树不一样：换文字以后，先算的变了')}</p>
      <p className="figure-caption">{T('有底色的节点是宏带来的，白色的是实参。')}</p>
    </section>
  );
}

/* --------------------------------------------------------------- expansion */

function SiteCards({ analysis, site }: { analysis: MaAnalysis; site: MaSite }) {
  const blocked = (id: MaVersionId) => analysis.runs.find((run) => run.id === id)?.blocked?.message;
  const macro = analysis.program.macros.get(site.macro)!;
  const one = (bits?: MaBit[]): MaLine[] | undefined => bits && [{ bits, depth: 0 }];
  const rows: [MaVersionId, MaLine[] | undefined][] = [
    ['text', one(site.text)], ['paren', one(site.careful)], ['tree', site.tree], ['hygienic', site.separate], ['eval', one(site.built)],
  ];
  const [first] = site.instances;
  const titles = { pair: T('宏和实参'), rows: T('每种做法把它换成什么'), rounds: T('一次一次展开') };
  return (
    <>
      <section className="loopopt-card" aria-label={titles.pair}>
        <h3>{titles.pair}</h3>
        <p>{Tx('宏的定义：{#0}', <code>{analysis.program.source.slice(macro.start, macro.end).replace(/\s+/g, ' ')}</code>)}</p>
        <p>{Tx('用到它的地方：{#0}', <code>{site.before}</code>)}</p>
        {first && first.pasted.length > 0 && (
          <div className="table-scroll" tabIndex={0} aria-label={T('参数和实参，可横向滚动')}>
            <table className="loopopt-table">
              <thead><tr><th>{T('参数')}</th><th>{T('实参的代码')}</th><th>{T('抄了几份')}</th></tr></thead>
              <tbody>{first.pasted.map((item) => <tr key={item.param}><td><code>{item.param}</code></td><td><code>{item.text}</code></td><td>{item.times}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </section>
      <section className="loopopt-card" aria-label={titles.rows}>
        <h3>{titles.rows}</h3>
        <div className="table-scroll" tabIndex={0} aria-label={T('每种做法的展开结果，可横向滚动')}>
          <table className="loopopt-table ma-versions">
            <thead><tr><th>{T('做法')}</th><th>{T('换上去的代码')}</th></tr></thead>
            <tbody>
              {rows.map(([id, lines]) => (
                <tr key={id}><th scope="row">{maVersionName(id)}</th><td>{lines ? <pre><Lines lines={lines} /></pre> : <span className="va-wrong">{blocked(id)}</span>}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <Legend />
        {macro.value && macro.body.length > 0 && <p className="figure-caption">{T('({ … }) 是 gcc 和 clang 认识的写法：先执行里面的语句，最后一个式子就是它的值。')}</p>}
      </section>
      {!blocked('text') && <TreesCard site={site} />}
      {site.instances.length > 1 && <RoundsCard title={titles.rounds} instances={site.instances} />}
      <SourceCard analysis={analysis} marks={[{ line: site.line, text: T('用到 {#0}', site.macro) }, { line: maLine(analysis.program.source, macro.start), text: T('宏的定义') }]} />
    </>
  );
}
const ROWS = 12;
function RoundsCard({ title, instances }: { title: string; instances: MaInstance[] }) {
  return (
    <section className="loopopt-card" aria-label={title}>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每一次展开，可横向滚动')}>
        <table className="loopopt-table ma-rounds">
          <thead><tr><th>{T('第几次')}</th><th>{T('套在第几层')}</th><th>{T('换之前')}</th><th>{T('换之后')}</th></tr></thead>
          <tbody>
            {instances.slice(0, ROWS).map((item, index) => (
              <tr key={item.mark}><td>{index + 1}</td><td>{item.depth + 1}</td><td><code>{item.before}</code></td><td><code>{item.after}</code></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {instances.length > ROWS && <p className="figure-caption">{T('后面还有 {#0} 次，这里不再列出。', instances.length - ROWS)}</p>}
    </section>
  );
}

/* ----------------------------------------------------- names and constants */

function NamesCards({ analysis }: { analysis: MaAnalysis }) {
  const { renamed, captured, instances } = analysis;
  const macroOf = (mark: number) => instances.find((item) => item.mark === mark)?.macro ?? '';
  const titles = { made: T('宏带来的变量'), caught: T('只看拼写会认错的名字') };
  const seen = new Map(captured.map((item) => [`${item.name} ${item.line} ${item.mark > 0} ${item.by} ${item.instance}`, item]));
  return (
    <>
      {captured.length > 0 && (
        <section className="loopopt-card" aria-label={titles.caught}>
          <h3>{titles.caught}</h3>
          <div className="table-scroll" tabIndex={0} aria-label={T('认错的名字，可横向滚动')}>
            <table className="loopopt-table ma-names">
              <thead><tr><th>{T('名字')}</th><th>{T('谁写的')}</th><th>{T('本来指')}</th><th>{T('只看拼写会指到')}</th></tr></thead>
              <tbody>
                {[...seen.entries()].slice(0, ROWS).map(([key, item]) => (
                  <tr key={key}>
                    <td><code>{item.name}</code></td>
                    <td>{item.mark ? T('宏的定义，第 {#0} 行', item.line) : T('程序，第 {#0} 行', item.line)}</td>
                    <td>{item.mark ? T('最外面的变量 {#0}', item.name) : T('程序自己的变量 {#0}', item.name)}</td>
                    <td className="va-wrong">{item.by === 'macro' ? T('宏 {#0} 带来的变量 {#1}', macroOf(item.instance), item.name) : T('用到宏的地方的局部变量 {#0}', item.name)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {renamed.length > 0 && (
        <section className="loopopt-card" aria-label={titles.made}>
          <h3>{titles.made}</h3>
          <div className="table-scroll" tabIndex={0} aria-label={T('编号前后的名字，可横向滚动')}>
            <table className="loopopt-table">
              <thead><tr><th>{T('第几次展开')}</th><th>{T('宏')}</th><th>{T('宏里的名字')}</th><th>{T('编号以后')}</th></tr></thead>
              <tbody>{renamed.slice(0, ROWS).map((item, index) => <tr key={index}><td>{item.mark}</td><td><code>{macroOf(item.mark)}</code></td><td><code>{item.name}</code></td><td><code>{item.to}</code></td></tr>)}</tbody>
            </table>
          </div>
          {renamed.length > ROWS && <p className="figure-caption">{T('后面还有 {#0} 个，这里不再列出。', renamed.length - ROWS)}</p>}
        </section>
      )}
      <SourceCard analysis={analysis} marks={captured.map((item) => ({ line: item.line, text: T('{#0} 会认错', item.name), bad: true }))} />
    </>
  );
}
function ConstantCards({ analysis }: { analysis: MaAnalysis }) {
  const settled = analysis.instances.flatMap((item) => item.settled.map((choice) => ({ ...choice, macro: item.macro, mark: item.mark })));
  const titles = { settled: T('展开时算出的条件'), worked: T('编译完只剩一个数的地方') };
  return (
    <>
      {settled.length > 0 && (
        <section className="loopopt-card" aria-label={titles.settled}>
          <h3>{titles.settled}</h3>
          <div className="table-scroll" tabIndex={0} aria-label={T('每一次选择，可横向滚动')}>
            <table className="loopopt-table">
              <thead><tr><th>{T('第几次展开')}</th><th>{T('宏')}</th><th>{T('when 的条件')}</th><th>{T('结果')}</th></tr></thead>
              <tbody>{settled.slice(0, ROWS).map((item, index) => <tr key={index}><td>{item.mark}</td><td><code>{item.macro}</code></td><td><code>{item.condition}</code></td><td>{item.value ? T('成立') : T('不成立')}</td></tr>)}</tbody>
            </table>
          </div>
          {settled.length > ROWS && <p className="figure-caption">{T('后面还有 {#0} 次，这里不再列出。', settled.length - ROWS)}</p>}
        </section>
      )}
      {analysis.worked.length > 0 && (
        <section className="loopopt-card" aria-label={titles.worked}>
          <h3>{titles.worked}</h3>
          <div className="table-scroll" tabIndex={0} aria-label={T('编译时的结果，可横向滚动')}>
            <table className="loopopt-table">
              <thead><tr><th>{T('行')}</th><th>{T('源程序')}</th><th>{T('编译时算出')}</th></tr></thead>
              <tbody>{analysis.worked.map((item, index) => <tr key={index}><td>{item.line}</td><td><code>{item.before}</code></td><td><code>{item.value}</code></td></tr>)}</tbody>
            </table>
          </div>
        </section>
      )}
      <SourceCard analysis={analysis} marks={analysis.worked.map((item) => ({ line: item.line, text: exprText({ kind: 'literal', value: item.value, start: 0, end: 0, mark: 0 }) }))} />
    </>
  );
}

/* -------------------------------------------------------------------- runs */

function RunCards({ analysis, run }: { analysis: MaAnalysis; run: MaRun }) {
  const { reference, sites } = analysis;
  const verdict = maVerdict(run, reference);
  const name = maVersionName(run.id);
  const title = T('“{#0}”的结果', name);
  const built = T('运行时拼出来的文字');
  return (
    <>
      <section className="loopopt-card" aria-label={title}>
        <h3>{title}</h3>
        {run.result ? (
          <>
            <p>{Tx('输出：{#0}', <code>{maOutput(run.result)}</code>)}</p>
            {run.result.error && <p className={verdict === 'same' ? undefined : 'va-wrong'}>{T('报错：{#0}', run.result.error)}</p>}
            <p className={verdict === 'same' ? 'loopopt-yes' : 'va-wrong'}>{verdict === 'same' ? T('和直接照宏的意思执行一样')
              : verdict === 'limited' ? T('碰到了本页的上限，不能和解释器比较')
                : reference.error ? T('照宏的意思执行，输出是 {#0}，然后报错：{#1}', maOutput(reference), reference.error) : T('照宏的意思执行，应该是 {#0}', maOutput(reference))}</p>
          </>
        ) : (
          <>
            <p className="va-wrong">{run.blocked!.message}</p>
            <p>{T('照宏的意思执行，应该是 {#0}', maOutput(reference))}</p>
          </>
        )}
      </section>
      {run.code && <ProgramCard title={T('“{#0}”展开后，编译器读到的程序', name)} lines={codeLines(run.code)} />}
      {run.id === 'eval' && (
        <section className="loopopt-card" aria-label={built}>
          <h3>{built}</h3>
          <div className="table-scroll" tabIndex={0} aria-label={T('每一处拼出的文字，可横向滚动')}>
            <table className="loopopt-table ma-versions">
              <thead><tr><th>{T('源程序')}</th><th>{T('交给编译器的文字')}</th></tr></thead>
              <tbody>{sites.slice(0, ROWS).map((site) => <tr key={site.start}><td><code>{site.before}</code></td><td><pre><Bits bits={site.built} /></pre></td></tr>)}</tbody>
            </table>
          </div>
          <Legend />
        </section>
      )}
      {run.blocked && <SourceCard analysis={analysis} marks={[{ line: run.blocked.line, text: T('卡在这里'), bad: true }]} />}
    </>
  );
}
function CompareTable({ analysis }: { analysis: MaAnalysis }) {
  const rows: [string, (run: MaRun) => string | number][] = [
    [T('结果'), (run) => verdictWord(run, analysis)],
    [T('输出'), (run) => maOutput(run.result!)],
    ...(analysis.runs.some((run) => run.result?.error) ? [[T('运行时错误'), (run) => run.result!.error ?? '—'] as [string, (run: MaRun) => string]] : []),
    [T('留到运行时的节点数'), (run) => run.size],
    [T('执行的步数'), (run) => run.result!.steps],
    [T('调用函数的次数'), (run) => run.result!.calls],
    [T('运行时编译的次数'), (run) => run.result!.compiled],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五种做法的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare">
        <thead><tr><th>{T('项目')}</th>{analysis.runs.map((run) => <th key={run.id}>{maVersionName(run.id)}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, value], row) => (
            <tr key={label}><td>{label}</td>
              {analysis.runs.map((run) => <td key={run.id} className={['wrong', 'blocked'].includes(maVerdict(run, analysis.reference)) ? 'lcm-wrong' : undefined}>{!run.result && row ? '—' : value(run)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MacroView({ analysis, step }: { analysis: MaAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [picked, setPicked] = useState<MaVersionId>('text');
  const run = (id: MaVersionId) => analysis.runs.find((item) => item.id === id)!;
  const { program, sites, instances } = analysis;
  return (
    <div className="loopopt-view lcm-view va-view ma-view">
      <div className="loopopt-status ma-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{instances.length
          ? T('宏 {#0} 个 · 用到 {#1} 处 · 一共展开 {#2} 次', program.macros.size, sites.length, instances.length)
          : T('宏 {#0} 个 · 用到 {#1} 处 · 没有展开完', program.macros.size, sites.length)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'macros' && <SourceCard analysis={analysis} marks={[
        ...[...program.macros.values()].map((macro) => ({ line: maLine(program.source, macro.start), text: T('宏的定义') })),
        ...sites.map((site) => ({ line: site.line, text: T('用到 {#0}', site.macro) })),
      ]} />}
      {frame.kind === 'site' && <SiteCards analysis={analysis} site={sites[frame.index!]} />}
      {frame.kind === 'names' && <NamesCards analysis={analysis} />}
      {frame.kind === 'constant' && <ConstantCards analysis={analysis} />}
      {frame.kind === 'run' && <RunCards analysis={analysis} run={run(frame.version!)} />}
      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五种做法的对照')}>
            <h3>{T('五种做法的对照')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <label className="lcm-pick">
            <span>{T('查看哪一种做法')}</span>
            <select value={picked} onChange={(event) => setPicked(event.target.value as MaVersionId)}>
              {MA_VERSIONS.map((id) => <option key={id} value={id}>{maVersionName(id)}</option>)}
            </select>
          </label>
          <RunCards key={picked} analysis={analysis} run={run(picked)} />
        </>
      )}
    </div>
  );
}
