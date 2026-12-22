import { useState } from 'react';
import { counts, insText, setText, staleText, stopText, verdictText, type Located, type Site } from '../compiler/alias';
import {
  MS_VERSIONS,
  accessText,
  edgesText,
  firstQuery,
  msFateText,
  msVersionName,
  stepText,
  useText,
  versionText,
  walkMessage,
  type MemssaAnalysis,
  type MsFrame,
  type MsVersion,
  type Query,
  type StoreCheck,
  type Walk,
} from '../compiler/memssa';
import { T, sentences } from '../i18n';
import { CodeTable } from './AliasView';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-lcm.css';
import '../styles-alias.css';
import '../styles-memssa.css';

const outputText = (output: number[]) => output.join(', ') || T('无');

function phaseOf(frame: MsFrame) {
  switch (frame.kind) {
    case 'accesses':
      return T('哪些指令碰内存');
    case 'number':
      return T('给内存编版本号');
    case 'walk':
      return frame.rule === 'walk' ? T('往回走 · 跳过碰不到的写') : T('往回走 · 穿过 φ');
    case 'version':
      return T('版本 · {#0}', msVersionName(frame.version));
    case 'stores':
      return T('往下走 · 找没人读的写');
    case 'compare':
      return T('六个版本对照');
  }
}

/** What an instruction does to memory, in words. */
function effectOf({ program, facts, graphs }: MemssaAnalysis, fn: number, ins: Located, pc: number): string {
  const names = (mask: number) => setText(program.globals, mask);
  if (ins.op === 'store') return T('写');
  if (ins.op === 'load') return T('读');
  if (ins.op === 'call') {
    const [writes, reads] = [facts.writes[ins.fn], facts.reads[ins.fn]];
    if (writes) return T('调用：可能写 {#0}', names(writes));
    return reads ? T('调用：只读 {#0}', names(reads)) : T('调用：不碰全局变量');
  }
  return graphs[fn].uses.some((use) => use.pc === pc) ? T('返回：调用者之后可能读') : '';
}

/** One function with a column of versions; the walk shown above it is marked on the rows it passes. */
function GraphTable({ analysis, fn, versions, walk, from }: { analysis: MemssaAnalysis; fn: number; versions: boolean; walk?: Walk; from?: number }) {
  const { program, units, graphs } = analysis;
  const [unit, graph] = [units[fn], graphs[fn]];
  const uses = new Map(graph.uses.map((use) => [use.pc, use.access]));
  const passed = new Map(walk?.steps.map((step) => [step.access, step.verdict]));
  const mark = (access: number) => (passed.has(access) ? `ms-${access === walk!.result ? 'found' : 'passed'}` : undefined);
  let number = 0;
  return (
    <div className="al-function">
      <h4><code>{unit.name}</code> <small>{T('{#0} 条指令', unit.code.filter(counts).length)}</small></h4>
      <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的内存版本，可横向滚动', unit.name)}>
        <table className="loopopt-table al-table al-ins ms-graph">
          <thead>
            <tr><th>#</th><th>{T('行')}</th><th>{T('指令')}</th><th>{versions ? T('内存版本') : T('碰内存吗')}</th></tr>
          </thead>
          <tbody>
            {versions && (
              <tr className={mark(0)}>
                <td /><td /><td className="ms-edges">{T('刚进函数')}</td><td><code>{accessText(graph.accesses[0])}</code></td>
              </tr>
            )}
            {unit.code.flatMap((ins, pc) => {
              const phi = versions ? graph.accesses.find((access) => access.kind === 'phi' && access.pc === pc) : undefined;
              const def = graph.at.get(pc);
              const use = uses.get(pc);
              const touches = def !== undefined || use !== undefined;
              const note = versions ? def !== undefined ? accessText(graph.accesses[def]) : use !== undefined ? useText(use) : '' : effectOf(analysis, fn, ins, pc);
              return [
                <tr key={pc} className={pc === from ? 'ms-from' : (def !== undefined && mark(def)) || (touches ? 'al-access' : undefined)}>
                  <td>{counts(ins) ? ++number : ''}</td>
                  <td>{ins.op === 'label' ? '' : ins.line}</td>
                  <td><code>{insText(program, unit, ins)}</code></td>
                  <td>{versions ? <code>{note}</code> : note}</td>
                </tr>,
                phi && (
                  <tr key={`phi${pc}`} className={mark(phi.id) ?? 'al-access'}>
                    <td /><td /><td className="ms-edges">{edgesText(analysis, fn, phi)}</td><td><code>{accessText(phi)}</code></td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function GraphCard({ analysis, versions }: { analysis: MemssaAnalysis; versions: boolean }) {
  const { units, called } = analysis;
  return (
    <section className="loopopt-card" aria-label={versions ? T('内存版本') : T('碰内存的指令')}>
      <h3>{versions ? T('每条指令旁边写上内存版本') : T('翻译成指令，看哪些碰内存')}</h3>
      {units.filter((unit) => called[unit.fn]).map((unit) => <GraphTable key={unit.fn} analysis={analysis} fn={unit.fn} versions={versions} />)}
      <p className="figure-caption">
        {versions
          ? T('5 = MemoryDef(4) 表示这次写把版本 4 变成版本 5；MemoryUse(5) 表示这次读看到版本 5；MemoryPhi(1, 5) 把两条路上的版本合成一个。')
          : T('加粗的指令碰内存。t1、t2 是编译器用来放中间结果的寄存器；*t1 表示 t1 里那个地址上的变量。')}
      </p>
    </section>
  );
}

function SplitCard({ analysis }: { analysis: MemssaAnalysis }) {
  const { units, graphs, splits, called } = analysis;
  const count = (fn: number, kind: 'def' | 'phi') => graphs[fn].accesses.filter((access) => access.kind === kind).length;
  return (
    <section className="loopopt-card" aria-label={T('一份和很多份')}>
      <h3>{T('整块内存一份，还是每个变量各一份')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('两种编法的版本个数，可横向滚动')}>
        <table className="loopopt-table al-table">
          <thead>
            <tr><th>{T('函数')}</th><th>{T('只编一份：写 + φ')}</th><th>{T('各编一份：写 + φ')}</th><th>{T('一次写最多改几个变量')}</th></tr>
          </thead>
          <tbody>
            {units.filter((unit) => called[unit.fn]).map((unit) => (
              <tr key={unit.fn}>
                <td><code>{unit.name}</code></td>
                <td>{count(unit.fn, 'def')} + {count(unit.fn, 'phi')}</td>
                <td>{splits[unit.fn].defs} + {splits[unit.fn].phis}</td>
                <td>{splits[unit.fn].widest}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function WalkCard({ analysis, rule }: { analysis: MemssaAnalysis; rule: 'walk' | 'phi' }) {
  const { program, units, graphs, sites, called, queries } = analysis;
  const [picked, setPicked] = useState<number>();
  const shown = queries.filter((query) => called[query.fn]);
  const query = shown.find((item) => item.site === picked) ?? firstQuery(analysis, rule);
  if (!query) return null;
  const walk = query.walks[rule];
  const { accesses } = graphs[query.fn];
  const several = new Set(shown.map((item) => item.fn)).size > 1;
  const option = ({ fn, site, access }: Query) => (several
    ? T('{#0} 第 {#1} 行读 {#2}（看到版本 {#3}）', units[fn].name, sites[site].line, sites[site].text, access)
    : T('第 {#0} 行读 {#1}（看到版本 {#2}）', sites[site].line, sites[site].text, access));
  return (
    <section className="loopopt-card" aria-label={T('往回走')}>
      <h3>{T('从一次读往回走')}</h3>
      <label className="lcm-pick">
        <span>{T('选一处读')}</span>
        <select value={query.site} onChange={(event) => setPicked(Number(event.target.value))}>
          {shown.map((item) => <option key={item.site} value={item.site}>{option(item)}</option>)}
        </select>
      </label>
      <p role="status" className="ms-said">{picked !== undefined && walkMessage(analysis, query, rule)}</p>
      <div className="table-scroll" tabIndex={0} aria-label={T('往回走的每一步，可横向滚动')}>
        <table className="loopopt-table al-table ms-walk">
          <thead>
            <tr><th>#</th><th>{T('内存版本')}</th><th>{T('是哪条指令')}</th><th>{T('怎么办')}</th></tr>
          </thead>
          <tbody>
            {walk.steps.map((step, index) => {
              const access = accesses[step.access];
              return (
                <tr key={step.access} className={step.access === walk.result ? 'ms-found' : undefined}>
                  <td>{index + 1}</td>
                  <td><code>{accessText(access)}</code></td>
                  <td>{access.kind === 'def' ? <code>{insText(program, units[query.fn], units[query.fn].code[access.pc])}</code> : access.kind === 'phi' ? edgesText(analysis, query.fn, access) : T('刚进函数')}</td>
                  <td>{stepText(step, rule)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <GraphTable analysis={analysis} fn={query.fn} versions walk={walk} from={query.pc} />
      <p className="figure-caption">{T('蓝边是选中的读，绿底是最后停下的版本，灰底是路上看过的版本。')}</p>
    </section>
  );
}

function readerText(check: StoreCheck): string {
  if (!check.dead) return check.reader ? T('有：第 {#0} 行可能读它', check.reader) : T('有：返回以后，调用者可能读它');
  return sentences([
    check.over.length ? T('没有：每条路要么被第 {#0} 行盖掉，要么走到程序结束。', check.over.join(T('、'))) : T('没有：一直到程序结束都没有人读。'),
    check.mayFail && T('可指针可能是 null，留着。'),
  ]);
}
function StoresCard({ analysis }: { analysis: MemssaAnalysis }) {
  const { sites, called, compiled } = analysis;
  const checks = compiled.dse.checks.filter((check) => called[sites[check.site].fn]);
  if (!checks.length) return null;
  return (
    <section className="loopopt-card" aria-label={T('每次写有没有人读')}>
      <h3>{T('每次写有没有人读')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每次写有没有人读，可横向滚动')}>
        <table className="loopopt-table al-table ms-stores">
          <thead>
            <tr><th>{T('行')}</th><th>{T('写')}</th><th>{T('后面有没有人读')}</th><th>{T('看过几处')}</th></tr>
          </thead>
          <tbody>
            {checks.map((check) => (
              <tr key={check.site} className={check.dead && !check.mayFail ? 'ms-dead' : undefined}>
                <td>{sites[check.site].line}</td>
                <td><code>{sites[check.site].text}</code></td>
                <td>{readerText(check)}</td>
                <td>{check.steps}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('这时已经省掉了能省的读，所以有些写才没有人读。')}</p>
    </section>
  );
}

function VersionCard({ analysis, version }: { analysis: MemssaAnalysis; version: MsVersion }) {
  const { program, sites, called, compiled, runs, verdicts } = analysis;
  const run = runs[version];
  return (
    <>
      <section className="loopopt-card" aria-label={T('这一版的运行结果')}>
        <h3>{T('{#0}：运行结果', msVersionName(version))}</h3>
        <dl className="al-pairs">
          <dt>{T('读写内存')}</dt>
          <dd>{T('读 {#0} 次，写 {#1} 次；照写执行时读 {#2} 次，写 {#3} 次', run.reads, run.writes, runs.plain.reads, runs.plain.writes)}</dd>
          <dt>{T('指令')}</dt>
          <dd>{T('执行了 {#0} 条', run.steps)}</dd>
          <dt>{T('用过旧值')}</dt>
          <dd>{run.firstStale ? T('{#0} 次；{#1}', run.stale, staleText(program, sites, run.firstStale)) : T('没有')}</dd>
          <dt>{T('运行结果')}</dt>
          <dd>{T('输出 {#0} · {#1}', outputText(run.output), stopText(run))}</dd>
          <dt>{T('判定')}</dt>
          <dd className={`al-verdict al-${verdicts[version]}`}>{verdictText(verdicts[version])}</dd>
        </dl>
      </section>
      <section className="loopopt-card" aria-label={T('这一版的代码')}>
        <h3>{T('{#0}：生成的指令', msVersionName(version))}</h3>
        {compiled[version].units.filter((unit) => called[unit.fn]).map((unit) => <CodeTable key={unit.fn} program={program} code={unit} />)}
        <p className="figure-caption">{T('划掉的读写这一版不再执行。m1、m2 是变量后来又变了，特意留下来的旧值。')}</p>
      </section>
    </>
  );
}

function ComparePanel({ analysis }: { analysis: MemssaAnalysis }) {
  const { runs, verdicts, reference, queries, called, sites, units } = analysis;
  const shown = queries.filter((query) => called[query.fn]);
  return (
    <>
      <section className="loopopt-card loopopt-equivalence" aria-label={T('六个版本对照')}>
        <h3>{T('六个版本对照')}</h3>
        <p className="machines-meta">{T('参考执行（每次都读内存，不做任何优化）：输出 {#0} · {#1}', outputText(reference.output), stopText(reference))}</p>
        <div className="table-scroll" tabIndex={0} aria-label={T('六个版本的读写次数，可横向滚动')}>
          <table className="loopopt-table al-table al-compare">
            <thead>
              <tr><th>{T('版本')}</th><th>{T('判定')}</th><th>{T('读内存')}</th><th>{T('写内存')}</th><th>{T('执行的指令')}</th><th>{T('用过旧值')}</th></tr>
            </thead>
            <tbody>
              {MS_VERSIONS.map((version) => (
                <tr key={version} className={verdicts[version] === 'same' || verdicts[version] === 'limit' ? undefined : 'al-bad'}>
                  <td>{msVersionName(version)}</td>
                  <td>{verdictText(verdicts[version])}</td>
                  <td>{runs[version].reads}</td>
                  <td>{runs[version].writes}</td>
                  <td>{runs[version].steps}</td>
                  <td>{runs[version].stale}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {shown.length > 0 && (
        <section className="loopopt-card" aria-label={T('每次读的改写点')}>
          <h3>{T('每次读，最后停在哪个版本')}</h3>
          <div className="table-scroll" tabIndex={0} aria-label={T('每次读的改写点，可横向滚动')}>
            <table className="loopopt-table al-table al-compare ms-queries">
              <thead>
                <tr><th>{T('读')}</th><th>{T('看到的版本')}</th><th>{T('碰到 φ 就停')}</th><th>{T('穿过 φ')}</th><th>{T('φ 只看一条边')}</th><th>{T('看几个版本')}</th><th>{T('没有版本号，看几条指令')}</th></tr>
              </thead>
              <tbody>
                {shown.map((query) => (
                  <tr key={query.site} title={versionText(analysis, query.fn, query.walks.phi.result)}>
                    <td>{T('{#0} 第 {#1} 行', units[query.fn].name, sites[query.site].line)} <code>{sites[query.site].text}</code></td>
                    <td>{query.access}</td>
                    <td>{query.walks.walk.result}</td>
                    <td>{query.walks.phi.result}</td>
                    <td className={query.walks.oneEdge.result !== query.walks.phi.result ? 'ms-wrong' : undefined}>{query.walks.oneEdge.result}</td>
                    <td>{query.walks.phi.steps.length}</td>
                    <td>{query.scanned}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="figure-caption">{T('按没有优化过的程序来算。标红的答案和“穿过 φ”不同：它漏看了一条边。')}</p>
        </section>
      )}
    </>
  );
}

/** The program, with what one version does with each read and write under its line. */
function Listing({ analysis, version }: { analysis: MemssaAnalysis; version?: MsVersion }) {
  const { program, sites, called, compiled, runs } = analysis;
  const byLine = new Map<number, Site[]>();
  if (version) for (const site of sites) if (called[site.fn]) byLine.set(site.line, [...(byLine.get(site.line) ?? []), site]);
  return (
    <div className="code-rows loopopt-rows machines-rows al-code" role="list" aria-label={T('程序与读写')}>
      {program.source.split('\n').map((text, index) => {
        const own = byLine.get(index + 1) ?? [];
        return (
          <div key={index} role="listitem" className="code-row">
            <span>{index + 1}</span>
            <code>{text || ' '}</code>
            {version && own.length > 0 && (
              <ul className="al-chips" aria-label={T('第 {#0} 行的读写', index + 1)}>
                {own.map((site) => {
                  const fate = compiled[version].fates[site.id];
                  const stale = runs[version].firstStale?.site === site.id;
                  return (
                    <li key={site.id} className={`al-chip al-${stale ? 'stale' : fate.kind === 'kept' ? 'kept' : 'saved'}`}>
                      <code>{site.text}</code> <span>{msFateText(site, fate)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function MemssaView({ analysis, step }: { analysis: MemssaAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { graphs, called, runs } = analysis;
  const accesses = graphs.filter((_, fn) => called[fn]).flatMap((graph) => graph.accesses);
  const version = frame.kind === 'version' ? frame.version : frame.kind === 'compare' ? 'dse' : undefined;
  return (
    <div className="loopopt-view alias-view memssa-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('{#0} 个版本来自写，{#1} 个来自 φ · 读内存 {#2} → {#3} 次', accesses.filter((access) => access.kind === 'def').length, accesses.filter((access) => access.kind === 'phi').length, runs.plain.reads, runs.dse.reads)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'accesses' && <GraphCard analysis={analysis} versions={false} />}
      {frame.kind === 'number' && (
        <>
          <GraphCard analysis={analysis} versions />
          <SplitCard analysis={analysis} />
        </>
      )}
      {frame.kind === 'walk' && <WalkCard key={frame.rule} analysis={analysis} rule={frame.rule} />}
      {frame.kind === 'version' && <VersionCard analysis={analysis} version={frame.version} />}
      {frame.kind === 'stores' && <StoresCard analysis={analysis} />}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{version ? T('程序 · {#0}', msVersionName(version)) : T('程序')}</h3>
        <Listing analysis={analysis} version={version} />
      </section>
    </div>
  );
}
