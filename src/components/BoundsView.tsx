import {
  RUN_KINDS,
  boundText,
  exprText,
  halfName,
  runName,
  stopText,
  verdictName,
  type BoundsAnalysis,
  type BoundsFrame,
  type BoundsRun,
  type CheckInfo,
  type LoopInfo,
  type RunKind,
} from '../compiler/bounds';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-vectorize.css';
import '../styles-bounds.css';

const SHOWN_VALUES = 24;
const valuesText = (values: number[]) =>
  values.length > SHOWN_VALUES
    ? T('{#0} …（共 {#1} 个）', values.slice(0, SHOWN_VALUES).join(', '), values.length)
    : values.length
      ? values.join(', ')
      : T('（没有元素）');

function phaseOf(frame: BoundsFrame) {
  switch (frame.phase) {
    case 'setup':
      return T('数组与循环');
    case 'checks':
      return T('循环 {#0} · 哪些检查能去掉', frame.loop);
    case 'run':
      return T('循环 {#0} · 运行', frame.loop);
    case 'complete':
      return T('对照');
  }
}

function SetupPanel({ analysis }: { analysis: BoundsAnalysis }) {
  const { program, runs } = analysis;
  const initial = runs.checked;
  return (
    <section className="loopopt-card" aria-label={T('数组与循环')}>
      <h3>{T('输入、数组和标量')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('输入、数组和标量，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>{T('名字')}</th><th>{T('是什么')}</th><th>{T('这次运行')}</th></tr>
          </thead>
          <tbody>
            {program.inputs.map((input) => (
              <tr key={input.name}>
                <td><code>{input.name}</code></td>
                <td>{T('输入，编译时不知道')}</td>
                <td><code>{input.value}</code></td>
              </tr>
            ))}
            {program.arrays.map((array) => (
              <tr key={array.name}>
                <td><code>{array.name}</code></td>
                <td>{T('int 数组，长度 {#0}，初值 {#1}', boundText(program, array.length), exprText(program, array.init))}</td>
                <td>
                  {array.name in initial.lengths
                    ? T('长度 {#0}', initial.lengths[array.name])
                    : T('没有分配')}
                </td>
              </tr>
            ))}
            {program.scalars.map((scalar) => (
              <tr key={scalar.name}>
                <td><code>{scalar.name}</code></td>
                <td>{T('int 标量，初值 {#0}', exprText(program, scalar.init))}</td>
                <td>—</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4>{T('循环')}</h4>
      {program.loops.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('循环，可横向滚动')}>
          <table className="loopopt-table">
            <thead>
              <tr><th>{T('循环')}</th><th>{T('循环头')}</th><th>{T('第几层')}</th><th>{T('读写数组')}</th></tr>
            </thead>
            <tbody>
              {analysis.loops.map((info) => (
                <tr key={info.loop.id}>
                  <td>{T('循环 {#0}（第 {#1} 行）', info.loop.id, info.loop.line)}</td>
                  <td><code>{info.loop.header}</code></td>
                  <td>{info.loop.depth}</td>
                  <td>{T('{#0} 处', new Set(info.checks.map((c) => c.access.id)).size)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('程序里没有循环。')}</p>
      )}
    </section>
  );
}

function reasonOf(check: CheckInfo) {
  const { verdict } = check;
  switch (verdict.kind) {
    case 'proved':
      return verdict.facts.length
        ? T('{#0}（用到第 {#1} 条）', verdict.chain, verdict.facts.join(T('、')))
        : verdict.chain;
    case 'unreachable':
      return T('已知的不等式互相矛盾，循环体不会执行');
    case 'split':
      return T('{#0}。拆分循环：主体满足 {#1}', verdict.why, verdict.condition);
    case 'kept':
      return verdict.why;
  }
}

const verdictClass = (check: CheckInfo) =>
  check.verdict.kind === 'proved' || check.verdict.kind === 'unreachable'
    ? 'loopopt-yes'
    : check.verdict.kind === 'split'
      ? 'bounds-split'
      : 'loopopt-no';

function ChecksPanel({ info }: { info: LoopInfo }) {
  const { loop } = info;
  return (
    <section className="loopopt-card" aria-label={T('哪些检查能去掉')}>
      <h3>{T('循环 {#0}：{#1}', loop.id, loop.header)}</h3>
      <h4>{T('已知的不等式')}</h4>
      <div className="table-scroll" tabIndex={0} aria-label={T('已知的不等式，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>#</th><th>{T('已知')}</th><th>{T('从哪里来')}</th></tr>
          </thead>
          <tbody>
            {info.facts.map((fact) => (
              <tr key={fact.id}>
                <td>{fact.id}</td>
                <td><code>{fact.text}</code></td>
                <td>{fact.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {info.infeasible && <p className="machines-meta">{T('这些不等式互相矛盾：循环体一次也不会执行。')}</p>}
      <h4>{T('边界检查与结论')}</h4>
      {info.checks.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('边界检查与结论，可横向滚动')}>
          <table className="loopopt-table bounds-checks">
            <thead>
              <tr><th>{T('读写')}</th><th>{T('检查')}</th><th>{T('结论')}</th><th>{T('依据')}</th></tr>
            </thead>
            <tbody>
              {info.checks.map((check) => (
                <tr key={check.key}>
                  <td>
                    {T('第 {#0} 行', check.access.line)} {check.access.write ? T('写') : T('读')} <code>{check.access.text}</code>
                  </td>
                  <td>
                    {halfName(check.half)} <code>{check.goal}</code>
                  </td>
                  <td><span className={verdictClass(check)}>{verdictName(check.verdict)}</span></td>
                  <td>{reasonOf(check)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('这一层没有直接读写数组。')}</p>
      )}
    </section>
  );
}

function RunPanel({ analysis, info }: { analysis: BoundsAnalysis; info: LoopInfo }) {
  const index = info.loop.id - 1;
  const split = analysis.runs.split.loops[index];
  return (
    <section className="loopopt-card" aria-label={T('运行这个循环')}>
      <h3>{T('循环 {#0}：{#1}', info.loop.id, info.loop.header)}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('这个循环在四种做法里的检查次数，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>{T('做法')}</th><th>{T('进入次数')}</th><th>{T('执行轮数')}</th><th>{T('这一层的检查')}</th><th>{T('拆分时的计算')}</th></tr>
          </thead>
          <tbody>
            {RUN_KINDS.map((kind) => {
              const run = analysis.runs[kind].loops[index];
              return (
                <tr key={kind}>
                  <td>{runName(kind)}</td>
                  <td>{run.entries}</td>
                  <td>{run.rounds}</td>
                  <td>{run.checks}</td>
                  <td>{run.computations}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {info.split.length > 0 && (
        <>
          <h4>{T('拆分循环')}</h4>
          <ul className="bounds-list">
            {info.split.map((check) => (
              <li key={check.key}>
                <code>{check.access.text}</code>{' '}
                {T('{#0}：主体满足 {#1}', halfName(check.half), check.verdict.kind === 'split' ? check.verdict.condition : '')}
              </li>
            ))}
          </ul>
          <p className="machines-meta">
            {T('前段 {#0} 轮、主体 {#1} 轮、后段 {#2} 轮；主体里不做这些检查，前段和后段照常检查。', split.pre, split.main, split.post)}
          </p>
        </>
      )}
    </section>
  );
}

function CompareTable({ analysis }: { analysis: BoundsAnalysis }) {
  const { runs, same, differences } = analysis;
  const rows: [string, (run: BoundsRun, kind: RunKind) => string | number][] = [
    [T('执行的边界检查'), (run) => run.checks],
    [T('拆分时的计算'), (run) => run.computations],
    [T('执行轮数'), (run) => run.rounds],
    [T('结束'), (run) => stopText(run.stop)],
    [T('与每次都检查对照'), (_, kind) => (kind === 'checked' ? '—' : same[kind] ? T('一致') : T('不一致：{#0}', differences[kind]!))],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('四种做法的执行对照，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('项目')}</th>{RUN_KINDS.map((kind) => <th key={kind}>{runName(kind)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              {RUN_KINDS.map((kind) => <td key={kind}>{value(runs[kind], kind)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MemoryTable({ analysis }: { analysis: BoundsAnalysis }) {
  const checked = analysis.runs.checked.memory;
  const unchecked = analysis.runs.unchecked.memory;
  const differ = !analysis.same.unchecked;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('执行以后的数组和标量，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr>
            <th>{T('名字')}</th>
            <th>{T('每次都检查')}</th>
            {differ && <th>{T('不检查')}</th>}
          </tr>
        </thead>
        <tbody>
          {Object.entries(checked.arrays).map(([name, values]) => {
            const other = unchecked.arrays[name] ?? [];
            const changed = values.some((value, k) => other[k] !== value);
            return (
              <tr key={name} className={differ && changed ? 'current' : undefined}>
                <td><code>{name}</code></td>
                <td className="vectorize-values"><code>{valuesText(values)}</code></td>
                {differ && <td className="vectorize-values"><code>{valuesText(other)}</code></td>}
              </tr>
            );
          })}
          {Object.entries(checked.scalars).map(([name, value]) => (
            <tr key={name} className={differ && unchecked.scalars[name] !== value ? 'current' : undefined}>
              <td><code>{name}</code></td>
              <td><code>{value}</code></td>
              {differ && <td><code>{unchecked.scalars[name]}</code></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SourceListing({ analysis, line }: { analysis: BoundsAnalysis; line?: number }) {
  return (
    <div className="code-rows loopopt-rows vectorize-rows" role="list" aria-label={T('程序')}>
      {analysis.source.split('\n').map((text, index) => (
        <div key={index} role="listitem" className={`code-row ${line === index + 1 ? 'current' : ''}`}>
          <span>{index + 1}</span>
          <code>{text || ' '}</code>
        </div>
      ))}
    </div>
  );
}

export function BoundsView({ analysis, step }: { analysis: BoundsAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, same } = analysis;
  const info = frame.phase === 'checks' || frame.phase === 'run' ? analysis.loops[frame.loop - 1] : undefined;
  return (
    <div className="loopopt-view bounds-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>
          {program.inputs.length
            ? T('输入：{#0}', program.inputs.map((i) => `${i.name} = ${i.value}`).join(', '))
            : T('没有输入')}
        </span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.phase === 'setup' && <SetupPanel analysis={analysis} />}
      {frame.phase === 'checks' && <ChecksPanel info={info!} />}
      {frame.phase === 'run' && <RunPanel analysis={analysis} info={info!} />}

      {frame.phase === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('四种做法的对照')}>
          <h3>{same.proved && same.split ? T('去掉检查的两种做法，结果和停下的位置都与每次都检查一致') : T('发现结果不同')}</h3>
          <CompareTable analysis={analysis} />
          <p className="figure-caption">
            {T('每次读写数组元素有下界、上界两个检查，各算 1 次；“拆分时的计算”是进入循环时算主体范围的次数，每个交给拆分的检查算 1 次。“不检查”把所有数组按声明顺序连成一整块内存，越界就落到相邻的数组上。')}
          </p>
          <h4>{T('执行以后的值')}</h4>
          <MemoryTable analysis={analysis} />
        </section>
      )}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{T('程序')}</h3>
        <SourceListing analysis={analysis} line={info?.loop.line} />
      </section>
    </div>
  );
}
