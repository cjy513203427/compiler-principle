import {
  AL_ANALYSES,
  AL_VERSIONS,
  constraintText,
  counts,
  fateText,
  insText,
  kindOf,
  kindText,
  namesOf,
  opdText,
  reachedMask,
  setText,
  staleText,
  stopText,
  verdictText,
  versionName,
  type AlFrame,
  type AlVersion,
  type AliasAnalysis,
  type FnCode,
  type Located,
  type Site,
} from '../compiler/alias';
import { typeText, type Cell, type PointerProgram } from '../compiler/pointerlang';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-alias.css';

const outputText = (output: number[]) => output.join(', ') || T('无');

function phaseOf(frame: AlFrame) {
  switch (frame.kind) {
    case 'memory':
      return T('内存与地址');
    case 'version':
      return T('版本 · {#0}', versionName(frame.version));
    case 'constraints':
      return T('指针赋值');
    case 'unify':
      return T('合并式 · 合成一组');
    case 'include':
      return T('包含式 · 反复传');
    case 'compare':
      return T('六个版本对照');
  }
}

function MemoryCard({ analysis }: { analysis: AliasAnalysis }) {
  const { globals } = analysis.program;
  const cell = (value: Cell) => (typeof value === 'object' && value ? `&${globals[value.global].name}${globals[value.global].length === undefined ? '' : `[${value.index}]`}` : String(value));
  return (
    <section className="loopopt-card" aria-label={T('内存里的变量')}>
      <h3>{T('内存里的变量')}</h3>
      {globals.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('内存里的变量，可横向滚动')}>
          <table className="loopopt-table al-table al-memory">
            <thead>
              <tr><th>{T('变量')}</th><th>{T('类型')}</th><th>{T('初值')}</th><th>{T('取过地址')}</th></tr>
            </thead>
            <tbody>
              {globals.map((global) => (
                <tr key={global.id}>
                  <td><code>{global.name}</code></td>
                  <td><code>{typeText(global.type)}{global.length === undefined ? '' : `[${global.length}]`}</code></td>
                  <td><code>{global.length === undefined ? cell(global.initial[0]) : `{${global.initial.slice(0, 8).map(cell).join(', ')}${global.length > 8 ? ', …' : ''}}`}</code></td>
                  <td>{global.taken ? T('是') : T('否')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('这段程序没有全局变量。')}</p>
      )}
    </section>
  );
}

/** Accesses through a pointer: what they really reached, and what the analyses say. */
function SetsTable({ analysis, versions }: { analysis: AliasAnalysis; versions: readonly (typeof AL_ANALYSES)[number][] }) {
  const { program, sites, facts } = analysis;
  const through = sites.filter((site) => site.pointer);
  if (!through.length) return <p className="machines-meta">{T('这段程序没有经过指针的读写。')}</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每处经过指针的读写可能碰到谁，可横向滚动')}>
      <table className="loopopt-table al-table al-sets">
        <thead>
          <tr>
            <th>{T('行')}</th><th>{T('读写')}</th><th>{T('运行时碰到过')}</th>
            {versions.map((version) => <th key={version}>{versionName(version)}</th>)}
          </tr>
        </thead>
        <tbody>
          {through.map((site) => {
            const reached = reachedMask(analysis, site);
            return (
              <tr key={site.id}>
                <td>{site.line}</td>
                <td>{site.write ? T('写') : T('读')} <code>{site.text}</code></td>
                <td>{reached ? <code>{setText(program.globals, reached)}</code> : T('没有执行到')}</td>
                {versions.map((version) => {
                  const mask = facts[version].sites[site.id];
                  return <td key={version} className={namesOf(program.globals, mask).length === 1 ? 'al-single' : undefined}><code>{setText(program.globals, mask)}</code></td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ConstraintsCard({ analysis }: { analysis: AliasAnalysis }) {
  const { program, nodes, constraints } = analysis;
  if (!constraints.length) return null;
  return (
    <section className="loopopt-card" aria-label={T('指针赋值')}>
      <h3>{T('指针的值从哪里来')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('指针赋值，可横向滚动')}>
        <table className="loopopt-table al-table">
          <thead>
            <tr><th>{T('行')}</th><th>{T('赋值')}</th><th>{T('写法')}</th></tr>
          </thead>
          <tbody>
            {constraints.map((constraint, index) => (
              <tr key={index}>
                <td>{constraint.line}</td>
                <td><code>{constraintText(program, nodes, constraint)}</code></td>
                <td>{kindText(kindOf(constraint))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('main.t 是函数 main 里的 t，f() 是函数 f 的返回值。实参传给形参记在调用的那一行。')}</p>
    </section>
  );
}

function UnifyCard({ analysis }: { analysis: AliasAnalysis }) {
  const { program, nodes, merges, pointers, sets } = analysis;
  if (!merges.length) return null;
  const text = (mask: number) => setText(program.globals, mask);
  return (
    <section className="loopopt-card" aria-label={T('合并式的过程')}>
      <h3>{T('每条赋值看一遍')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('合并式的过程，可横向滚动')}>
        <table className="loopopt-table al-table">
          <thead>
            <tr><th>{T('行')}</th><th>{T('赋值')}</th><th>{T('左边指向')}</th><th>{T('右边指向')}</th><th>{T('合成以后')}</th></tr>
          </thead>
          <tbody>
            {merges.map(({ constraint, left, right, after }, index) => (
              <tr key={index} className={left && right && left !== right ? 'al-merged' : undefined}>
                <td>{constraint.line}</td>
                <td><code>{constraintText(program, nodes, constraint)}</code></td>
                <td><code>{text(left)}</code></td>
                <td><code>{text(right)}</code></td>
                <td><code>{text(after)}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4>{T('最后，每个指针的集合')}</h4>
      <ul className="al-list">
        {pointers.map((node) => <li key={node}><code>{nodes[node].name} → {text(sets.steens[node])}</code></li>)}
      </ul>
    </section>
  );
}

const MAX_ROUNDS = 6;
function IncludeCard({ analysis }: { analysis: AliasAnalysis }) {
  const { program, nodes, pointers, rounds, sets } = analysis;
  if (!rounds.length) return null;
  const shown = rounds.length > MAX_ROUNDS ? [...rounds.slice(0, MAX_ROUNDS - 1), rounds.at(-1)!] : rounds;
  const numbers = rounds.length > MAX_ROUNDS ? [...shown.slice(0, -1).map((_, index) => index + 1), rounds.length] : shown.map((_, index) => index + 1);
  const text = (mask: number) => setText(program.globals, mask);
  return (
    <section className="loopopt-card" aria-label={T('包含式的过程')}>
      <h3>{T('每一轮以后的集合')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('包含式的过程，可横向滚动')}>
        <table className="loopopt-table al-table al-rounds">
          <thead>
            <tr><th>{T('指针')}</th>{numbers.map((number) => <th key={number}>{T('第 {#0} 轮', number)}</th>)}<th>{T('合并式的结果')}</th></tr>
          </thead>
          <tbody>
            {pointers.map((node) => (
              <tr key={node}>
                <td><code>{nodes[node].name}</code></td>
                {shown.map((round, index) => (
                  <td key={index} className={round[node] !== (shown[index - 1]?.[node] ?? 0) ? 'al-grown' : undefined}><code>{text(round[node])}</code></td>
                ))}
                <td className={sets.steens[node] !== sets.andersen[node] ? 'al-wide' : undefined}><code>{text(sets.steens[node])}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('加粗的是这一轮变大的集合；最后一列标红的，是合并式多算进来的。')}</p>
    </section>
  );
}

/** Removed instructions that are worth showing: memory accesses the version saved. */
const shownRow = (ins: Located) => !ins.removed || ins.op === 'store' || ins.op === 'load';
/** The instructions of one version; lab 55 shows its versions the same way. */
export function CodeTable({ program, code }: { program: PointerProgram; code: FnCode }) {
  const role = (ins: Located) => {
    if (ins.op === 'known') return T('省掉：值就是 {#0}', opdText(program, code, ins.value));
    if (ins.op === 'store') return ins.removed ? T('删掉：没有人从内存里读它') : T('写一次内存');
    if (ins.op !== 'load') return '';
    return ins.removed ? T('省掉：结果没有人用') : ins.hoisted ? T('读一次内存，从循环里提出来的') : T('读一次内存');
  };
  let number = 0;
  return (
    <div className="al-function">
      <h4><code>{code.name}</code> <small>{T('{#0} 条指令', code.code.filter(counts).length)}</small></h4>
      <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的指令，可横向滚动', code.name)}>
        <table className="loopopt-table al-table al-ins">
          <thead>
            <tr><th>#</th><th>{T('行')}</th><th>{T('指令')}</th><th>{T('说明')}</th></tr>
          </thead>
          <tbody>
            {code.code.filter(shownRow).map((ins, pc) => {
              const gone = ins.removed || ins.op === 'known';
              const text = <code>{insText(program, code, ins)}</code>;
              return (
                <tr key={pc} className={gone ? 'al-gone' : ins.op === 'load' || ins.op === 'store' ? 'al-access' : undefined}>
                  <td>{counts(ins) ? ++number : ''}</td>
                  <td>{ins.op === 'label' ? '' : ins.line}</td>
                  <td>{gone ? <s>{text}</s> : text}</td>
                  <td>{role(ins)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const isAnalysis = (version: AlVersion): version is (typeof AL_ANALYSES)[number] => (AL_ANALYSES as readonly string[]).includes(version);

function VersionCard({ analysis, version }: { analysis: AliasAnalysis; version: AlVersion }) {
  const { program, sites, called, compiled, runs, verdicts, facts } = analysis;
  const run = runs[version];
  const shown = compiled[version].units.filter((code) => called[code.fn]);
  const callees = program.functions.filter((fn) => fn.id !== program.main && called[fn.id]);
  return (
    <>
      <section className="loopopt-card" aria-label={T('这一版的运行结果')}>
        <h3>{T('{#0}：运行结果', versionName(version))}</h3>
        <dl className="al-pairs">
          <dt>{T('读写内存')}</dt>
          <dd>{T('读 {#0} 次，写 {#1} 次；不做分析时读 {#2} 次，写 {#3} 次', run.reads, run.writes, runs.none.reads, runs.none.writes)}</dd>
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
      {isAnalysis(version) && (
        <section className="loopopt-card" aria-label={T('指向集合')}>
          <h3>{T('经过指针的读写，可能碰到谁')}</h3>
          <SetsTable analysis={analysis} versions={[version]} />
          {callees.length > 0 && (
            <>
              <h4>{T('调用一次，可能改掉和读到哪些变量')}</h4>
              <ul className="al-list">
                {callees.map((fn) => (
                  <li key={fn.id}>
                    <code>{fn.name}</code> {T('可能写 {#0}，可能读 {#1}', setText(program.globals, facts[version].writes[fn.id]), setText(program.globals, facts[version].reads[fn.id]))}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      <section className="loopopt-card" aria-label={T('这一版的代码')}>
        <h3>{T('{#0}：生成的指令', versionName(version))}</h3>
        {shown.map((code) => <CodeTable key={code.fn} program={program} code={code} />)}
        <p className="figure-caption">{T('划掉的读写这一版不再执行。t1、t2 是编译器用来放中间结果的寄存器；*t1 表示 t1 里那个地址上的变量。')}</p>
      </section>
    </>
  );
}

function ComparePanel({ analysis }: { analysis: AliasAnalysis }) {
  const { runs, verdicts, reference } = analysis;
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
              {AL_VERSIONS.map((version) => (
                <tr key={version} className={verdicts[version] === 'same' || verdicts[version] === 'limit' ? undefined : 'al-bad'}>
                  <td>{versionName(version)}</td>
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
      <section className="loopopt-card" aria-label={T('指向集合')}>
        <h3>{T('经过指针的读写，可能碰到谁')}</h3>
        <SetsTable analysis={analysis} versions={AL_ANALYSES} />
        <p className="figure-caption">{T('从左到右越来越细，但都要包含运行时真的碰到过的变量。加粗的集合里只有一个变量，这次访问就可以当作直接读写它。')}</p>
      </section>
    </>
  );
}

/** The program, with what one version does with each read and write under its line. */
function Listing({ analysis, version }: { analysis: AliasAnalysis; version?: AlVersion }) {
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
                      <code>{site.text}</code> <span>{fateText(program, site, fate)}</span>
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

export function AliasView({ analysis, step }: { analysis: AliasAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { sites, runs } = analysis;
  const version = frame.kind === 'version' ? frame.version : frame.kind === 'compare' ? 'flow' : undefined;
  return (
    <div className="loopopt-view alias-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('{#0} 处读写内存，{#1} 处经过指针 · 读内存 {#2} → {#3} 次', sites.length, sites.filter((site) => site.pointer).length, runs.none.reads, runs.flow.reads)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'memory' && <MemoryCard analysis={analysis} />}
      {frame.kind === 'version' && <VersionCard analysis={analysis} version={frame.version} />}
      {frame.kind === 'constraints' && <ConstraintsCard analysis={analysis} />}
      {frame.kind === 'unify' && <UnifyCard analysis={analysis} />}
      {frame.kind === 'include' && <IncludeCard analysis={analysis} />}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{version ? T('程序 · {#0}', versionName(version)) : T('程序')}</h3>
        <Listing analysis={analysis} version={version} />
      </section>
    </div>
  );
}
