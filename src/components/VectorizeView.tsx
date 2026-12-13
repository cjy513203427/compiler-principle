import {
  RUN_KINDS,
  SIMD_WIDTHS,
  codeCost,
  depKindName,
  depVerdict,
  exprText,
  runName,
  scalarKindName,
  type CodeLine,
  type LoopAnalysis,
  type LoopMode,
  type RunKind,
  type VectorAnalysis,
  type VectorFrame,
  type VectorRun,
} from '../compiler/vectorize';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-vectorize.css';

const SHOWN_VALUES = 24;
const valuesText = (values: number[]) =>
  values.length > SHOWN_VALUES
    ? T('{#0} …（共 {#1} 个）', values.slice(0, SHOWN_VALUES).join(', '), values.length)
    : values.join(', ');
const statementName = (id: number) => `S${id}`;

function phaseOf(frame: VectorFrame) {
  switch (frame.phase) {
    case 'setup':
      return T('数组与循环');
    case 'deps':
      return T('循环 {#0} · 依赖分析', frame.loop);
    case 'code':
      return T('循环 {#0} · 向量代码', frame.loop);
    case 'complete':
      return T('对照');
  }
}

const modeText = (mode: LoopMode) =>
  mode === 'vector'
    ? T('向量版本')
    : mode === 'fallback'
      ? T('检查发现重叠，走标量版本')
      : mode === 'short'
        ? T('凑不满一组，走标量循环')
        : T('标量循环');

function Listing({ lines, label, current }: { lines: CodeLine[]; label: string; current?: boolean }) {
  return (
    <div className="code-rows loopopt-rows vectorize-rows" role="list" aria-label={label}>
      {lines.map((line, index) => (
        <div key={index} role="listitem" className={`code-row ${current ? 'current' : ''}`}>
          <span>{line.stmt ? statementName(line.stmt) : ''}</span>
          <code>{line.text}</code>
          {line.cost > 1 && <b>{T('{#0} 条', line.cost)}</b>}
        </div>
      ))}
      {!lines.length && (
        <div role="listitem" className="code-row">
          <span />
          <code>{T('（没有）')}</code>
        </div>
      )}
    </div>
  );
}

function loopHeader(info: LoopAnalysis) {
  const { loop } = info;
  return `for (${loop.variable} = ${loop.lo}; ${loop.variable} < ${loop.hi}; ${loop.variable}++)`;
}

function SetupPanel({ analysis }: { analysis: VectorAnalysis }) {
  const { program, initial, config, configLine } = analysis;
  return (
    <section className="loopopt-card" aria-label={T('数组与循环')}>
      <h3>{T('数组、指针和标量的初值')}</h3>
      <p className="machines-meta">
        {configLine
          ? T('第 {#0} 行的设置：宽度 {#1}。', configLine, config.width)
          : T('没有写 // simd 设置，用默认宽度 {#0}。', config.width)}
      </p>
      <div className="table-scroll" tabIndex={0} aria-label={T('数组、指针和标量，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>{T('名字')}</th><th>{T('是什么')}</th><th>{T('初值')}</th></tr>
          </thead>
          <tbody>
            {program.arrays.map((array) => (
              <tr key={array.name}>
                <td><code>{array.name}</code></td>
                <td>{T('int 数组，{#0} 个元素，初值 {#1}', array.length, exprText(array.init, 'i'))}</td>
                <td className="vectorize-values"><code>{valuesText(initial.arrays[array.name])}</code></td>
              </tr>
            ))}
            {program.pointers.map((pointer) => (
              <tr key={pointer.name}>
                <td><code>{pointer.name}</code></td>
                <td>{T('指针，指向 {#0} + {#1}', pointer.base, pointer.offset)}</td>
                <td>{T('{#0}[k] 就是 {#1}[k + {#2}]', pointer.name, pointer.base, pointer.offset)}</td>
              </tr>
            ))}
            {program.scalars.map((scalar) => (
              <tr key={scalar.name}>
                <td><code>{scalar.name}</code></td>
                <td>{T('int 标量')}</td>
                <td><code>{scalar.value}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4>{T('循环')}</h4>
      {analysis.loops.length ? (
        <ul className="speculate-states">
          {analysis.loops.map((info) => (
            <li key={info.loop.id}>
              <code>{loopHeader(info)}</code>
              <span>{T('循环 {#0}（第 {#1} 行），{#2} 条语句', info.loop.id, info.loop.line, info.loop.body.length)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="machines-meta">{T('程序里没有循环。')}</p>
      )}
    </section>
  );
}

function Statements({ info }: { info: LoopAnalysis }) {
  return (
    <div className="code-rows loopopt-rows vectorize-rows" role="list" aria-label={T('循环 {#0} 的语句', info.loop.id)}>
      {info.loop.body.map((s) => (
        <div key={s.id} role="listitem" className="code-row">
          <span>{statementName(s.id)}</span>
          <code>{s.text}</code>
        </div>
      ))}
    </div>
  );
}

function DepsPanel({ info, width }: { info: LoopAnalysis; width: number }) {
  const deps = info.deps;
  return (
    <section className="loopopt-card" aria-label={T('依赖分析')}>
      <h3>{T('循环 {#0}：{#1}', info.loop.id, loopHeader(info))}</h3>
      <Statements info={info} />
      <h4>{T('数组依赖')}</h4>
      {deps.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('数组依赖，可横向滚动')}>
          <table className="loopopt-table">
            <thead>
              <tr>
                <th>{T('先访问')}</th>
                <th>{T('后访问')}</th>
                <th>{T('种类')}</th>
                <th>{T('距离')}</th>
                <th>{T('宽度 {#0} 下', width)}</th>
              </tr>
            </thead>
            <tbody>
              {deps.map((dep, index) => {
                const blocks = dep.occurs && dep.distance > 0 && dep.distance < width && (dep.source.stmt > dep.sink.stmt || (dep.source.stmt === dep.sink.stmt && dep.kind === 'flow'));
                return (
                  <tr key={index} className={blocks ? 'current' : undefined}>
                    <td>
                      {statementName(dep.source.stmt)} {dep.source.write ? T('写') : T('读')} <code>{dep.source.text}</code>
                    </td>
                    <td>
                      {statementName(dep.sink.stmt)} {dep.sink.write ? T('写') : T('读')} <code>{dep.sink.text}</code>
                    </td>
                    <td>{depKindName(dep.kind)}{dep.alias ? T('（经过指针）') : ''}</td>
                    <td>{dep.distance}</td>
                    <td>{depVerdict(dep, width)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('没有两次访问会碰到同一个元素（至少一次是写）。')}</p>
      )}
      {info.scalars.length > 0 && (
        <>
          <h4>{T('标量')}</h4>
          <div className="table-scroll" tabIndex={0} aria-label={T('循环里的标量，可横向滚动')}>
            <table className="loopopt-table">
              <thead>
                <tr><th>{T('标量')}</th><th>{T('类别')}</th><th>{T('出现在')}</th></tr>
              </thead>
              <tbody>
                {info.scalars.map((s) => (
                  <tr key={s.name} className={s.kind === 'carried' ? 'current' : undefined}>
                    <td><code>{s.name}</code></td>
                    <td>{scalarKindName(s.kind)}{s.op ? ` (${s.op})` : ''}</td>
                    <td>{s.statements.map(statementName).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h4>{T('每种宽度能不能向量化')}</h4>
      <div className="table-scroll" tabIndex={0} aria-label={T('每种宽度的结论，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>{T('宽度')}</th><th>{T('结论')}</th></tr>
          </thead>
          <tbody>
            {info.widths.map((w) => (
              <tr key={w.width} className={w.width === width ? 'current' : undefined}>
                <td>{w.width}</td>
                <td>
                  {w.ok ? (
                    <span className="loopopt-yes">
                      {w.reordered ? T('可以，语句排成 {#0}', w.order.map(statementName).join(' → ')) : T('可以')}
                    </span>
                  ) : (
                    <span className="loopopt-no">{T('不行')}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="machines-meta">
        {info.maxWidth > 1 ? T('最大的安全宽度：{#0}。', info.maxWidth) : T('试过的宽度（{#0}）都不行。', SIMD_WIDTHS.join(' / '))}
      </p>
    </section>
  );
}

function LoopRuns({ analysis, info }: { analysis: VectorAnalysis; info: LoopAnalysis }) {
  const index = info.loop.id - 1;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('这个循环在四种做法里怎么执行，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('做法')}</th><th>{T('走的版本')}</th><th>{T('向量循环组数')}</th><th>{T('标量循环轮数')}</th><th>{T('执行的指令')}</th></tr>
        </thead>
        <tbody>
          {RUN_KINDS.map((kind) => {
            const run = analysis.runs[kind].loops[index];
            return (
              <tr key={kind}>
                <td>{runName(kind)}</td>
                <td>{modeText(run.mode)}</td>
                <td>{run.groups}</td>
                <td>{run.scalarIterations}</td>
                <td>{run.instructions}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CodePanel({ analysis, info }: { analysis: VectorAnalysis; info: LoopAnalysis }) {
  const width = analysis.config.width;
  const plan = info.plans.vector.mode === 'vector' ? info.plans.vector : info.plans.checked.mode === 'vector' ? info.plans.checked : undefined;
  const shown = plan ?? info.plans.forced;
  const { code } = shown as Extract<typeof shown, { mode: 'vector' }>;
  const heading = plan
    ? plan === info.plans.vector
      ? T('向量代码（依赖分析 + 别名分析）')
      : T('向量代码（不做别名分析，先检查重叠）')
    : T('向量代码（不检查依赖时才会这样生成）');
  return (
    <section className="loopopt-card" aria-label={T('向量代码')}>
      <h3>{T('循环 {#0}：{#1}', info.loop.id, loopHeader(info))}</h3>
      <div className="vectorize-columns">
        <div>
          <h4>{T('标量循环：每轮 {#0} 条', codeCost(info.scalarCode))}</h4>
          <Listing lines={info.scalarCode} label={T('循环 {#0} 的标量代码', info.loop.id)} />
        </div>
        <div>
          <h4>{heading}</h4>
          {code.checks.length > 0 && (
            <>
              <p className="vectorize-section">{T('运行时检查：重叠就整个走标量循环')}</p>
              <Listing lines={code.checks} label={T('运行时检查')} />
            </>
          )}
          <p className="vectorize-section">{T('循环前')}</p>
          <Listing lines={code.prelude} label={T('循环前执行的向量代码')} />
          <p className="vectorize-section">{T('每组执行一次（{#0} 每次加 {#1}），每组 {#2} 条', info.loop.variable, width, codeCost(code.body))}</p>
          <Listing lines={code.body} label={T('每组执行的向量代码')} current />
          <p className="vectorize-section">{T('循环后')}</p>
          <Listing lines={code.postlude} label={T('循环后执行的向量代码')} />
          <p className="vectorize-section">{T('收尾循环：凑不满一组的轮数，用标量循环的代码执行')}</p>
        </div>
      </div>
      {info.verdict.reordered && (
        <p className="machines-meta">{T('向量代码里语句的顺序：{#0}。', info.verdict.order.map(statementName).join(' → '))}</p>
      )}
      <h4>{T('四种做法怎么执行这个循环')}</h4>
      <LoopRuns analysis={analysis} info={info} />
    </section>
  );
}

function CompareTable({ analysis }: { analysis: VectorAnalysis }) {
  const { runs, same, differences } = analysis;
  const rows: [string, (run: VectorRun, kind: RunKind) => string | number][] = [
    [T('向量化的循环'), (run) => run.vectorized],
    [T('向量循环组数'), (run) => run.groups],
    [T('标量循环轮数'), (run) => run.scalarIterations],
    [T('执行的指令'), (run) => run.instructions],
    [T('与只用标量对照'), (_, kind) => (kind === 'scalar' ? '—' : same[kind] ? T('一致') : T('不一致：{#0}', differences[kind]!))],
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

function MemoryTable({ analysis }: { analysis: VectorAnalysis }) {
  const memory = analysis.runs.scalar.memory;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('只用标量执行以后的数组和标量，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('名字')}</th><th>{T('最后的值')}</th></tr>
        </thead>
        <tbody>
          {Object.entries(memory.arrays).map(([name, values]) => (
            <tr key={name}>
              <td><code>{name}</code></td>
              <td className="vectorize-values"><code>{valuesText(values)}</code></td>
            </tr>
          ))}
          {Object.entries(memory.scalars).map(([name, value]) => (
            <tr key={name}>
              <td><code>{name}</code></td>
              <td><code>{value}</code></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SourceListing({ analysis, line }: { analysis: VectorAnalysis; line?: number }) {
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

export function VectorizeView({ analysis, step }: { analysis: VectorAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { config, same } = analysis;
  const info = frame.phase === 'deps' || frame.phase === 'code' ? analysis.loops[frame.loop - 1] : undefined;
  return (
    <div className="loopopt-view vectorize-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('宽度 {#0} · 一条向量指令算 {#0} 个 int', config.width)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.phase === 'setup' && <SetupPanel analysis={analysis} />}
      {frame.phase === 'deps' && <DepsPanel info={info!} width={config.width} />}
      {frame.phase === 'code' && <CodePanel analysis={analysis} info={info!} />}

      {frame.phase === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('四种做法的对照')}>
          <h3>{same.vector && same.checked ? T('两种检查过依赖的做法，结果都与只用标量一致') : T('发现结果不同')}</h3>
          <CompareTable analysis={analysis} />
          <p className="figure-caption">
            {T('只数指令条数：标量的读数组、运算、写入各算 1 条，一条向量指令也只算 1 条；循环控制不算，也不是真实的耗时。“不做别名分析”时，经过指针的访问先检查是否重叠；“不检查依赖”按原来的语句顺序直接向量化每个循环。')}
          </p>
          <h4>{T('只用标量执行以后的值')}</h4>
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
