import type { Value } from '../compiler';
import {
  RUN_KINDS,
  bytecodeText,
  decisionText,
  displayFunction,
  frameStateText,
  jirText,
  runName,
  type BranchSite,
  type CompileEvent,
  type CompiledVersion,
  type DeoptEvent,
  type FunctionInfo,
  type RunKind,
  type SpecAnalysis,
  type SpecFrame,
  type SpecRun,
} from '../compiler/speculate';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-speculate.css';

const list = (items: string[]) => items.join(T('、')) || '—';
const outputText = (output: Value[]) => output.map(String).join(', ') || T('无');
const siteText = (site: BranchSite) => T('第 {#0} 行 {#1} 的条件 {#2}', site.line, site.kind, site.condition);

function phaseOf(frame: SpecFrame) {
  switch (frame.phase) {
    case 'setup':
      return T('解释与剖析');
    case 'compile':
      return T('编译 {#0} 第 {#1} 版', displayFunction(frame.event.fn), frame.event.version);
    case 'deopt':
      return T('逆优化');
    case 'complete':
      return T('对照');
  }
}

function stopText(run: SpecRun) {
  if (run.error) return run.error.message;
  if (run.limited) return T('达到执行上限，停下');
  return run.halted ? T('正常结束') : '—';
}

function signature(info: FunctionInfo) {
  return `${info.name}(${info.fn.params.map((param) => param.name).join(', ')})`;
}

function BytecodeListing({ info, resume, label }: { info: FunctionInfo; resume?: number; label: string }) {
  const sites = new Map(info.sites.map((site) => [site.pc, site]));
  return (
    <div className="code-rows loopopt-rows speculate-rows" role="list" aria-label={label}>
      {info.fn.code.map((instruction, pc) => {
        const site = sites.get(pc);
        return (
          <div key={pc} role="listitem" className={`code-row ${pc === resume ? 'current' : ''}`}>
            <span>{pc}</span>
            <code>{bytecodeText(instruction, info.names)}</code>
            {site && <b>{T('第 {#0} 行 {#1}', site.line, site.kind)}</b>}
            {pc === resume && <b>{T('从这里接着执行')}</b>}
          </div>
        );
      })}
    </div>
  );
}

function JirListing({ version, names, label }: { version: CompiledVersion; names: Map<string, string>; label: string }) {
  let index = 0;
  return (
    <div className="code-rows loopopt-rows speculate-rows" role="list" aria-label={label}>
      {version.code.map((instruction, at) => {
        const isLabel = instruction.op === 'label';
        const number = isLabel ? '' : String(index++);
        const bet = instruction.op === 'guard' || instruction.op === 'deopt';
        return (
          <div key={at} role="listitem" className={`code-row ${bet ? 'current' : ''} ${isLabel ? 'speculate-label' : ''}`}>
            <span>{number}</span>
            <code>{jirText(instruction, names)}</code>
            {instruction.op === 'guard' && <b>{T('守卫')}</b>}
            {instruction.op === 'deopt' && <b>{T('一定逆优化')}</b>}
          </div>
        );
      })}
    </div>
  );
}

function SetupPanel({ analysis }: { analysis: SpecAnalysis }) {
  const { functions, config, configLine } = analysis;
  return (
    <section className="loopopt-card" aria-label={T('函数与字节码')}>
      <h3>{T('解释器执行的字节码')}</h3>
      <p className="machines-meta">
        {configLine
          ? T('第 {#0} 行的设置：解释执行满 {#1} 次就编译；某一边走过的次数不超过 {#2}% 就当作冷的一边。', configLine, config.hot, config.rare)
          : T('没有写 // jit 设置，用默认值：解释执行满 {#0} 次就编译；某一边一次也没走过才当作冷的一边。', config.hot)}
      </p>
      {functions.length === 0 && <p className="machines-meta">{T('程序里没有函数。')}</p>}
      {functions.map((info) => (
        <div key={info.name} className="speculate-function">
          <h4><code>{signature(info)}</code></h4>
          <BytecodeListing info={info} label={T('{#0} 的字节码', info.name)} />
          {info.sites.length ? (
            <p className="machines-meta">
              {T('剖析记录的条件跳转：{#0}', list(info.sites.map((site) => T('{#0}（BR_FALSE {#1}）', siteText(site), site.pc))))}
            </p>
          ) : (
            <p className="machines-meta">{T('没有 if / while，编译时没有可以推测的地方。')}</p>
          )}
        </div>
      ))}
    </section>
  );
}

function ProfileTable({ event }: { event: CompileEvent }) {
  if (!event.profile.length) return <p className="machines-meta">{T('这个函数没有 if / while。')}</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('编译时的剖析信息，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('条件')}</th><th>{T('为真')}</th><th>{T('为假')}</th><th>{T('编译时的决定')}</th></tr>
        </thead>
        <tbody>
          {event.profile.map((entry) => (
            <tr key={entry.site.pc} className={entry.decision === 'true' || entry.decision === 'false' ? 'current' : undefined}>
              <td>{siteText(entry.site)}</td>
              <td>{entry.counts[0]}</td>
              <td>{entry.counts[1]}</td>
              <td>{decisionText(entry.decision)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CompilePanel({ event, info }: { event: CompileEvent; info: FunctionInfo }) {
  const { compiled, plain } = event;
  const { stats } = compiled;
  // Each entry is `pc:name`, one per use; list every name once.
  const substituted = [...new Set(stats.substituted.map((use) => use.slice(use.indexOf(':') + 1)))];
  return (
    <section className="loopopt-card" aria-label={T('推测编译')}>
      <h3>{T('第 {#0} 次调用 {#1} 之前编译第 {#2} 版', event.call, info.name, event.version)}</h3>
      <h4>{T('剖析信息')}</h4>
      <ProfileTable event={event} />
      <div className="speculate-columns">
        <div>
          <h4>{compiled.speculative ? T('这一版（推测）') : T('这一版（没有推测）')}</h4>
          <JirListing version={compiled} names={info.names} label={T('{#0} 第 {#1} 版的编译代码', info.name, event.version)} />
        </div>
        <div>
          <h4>{T('不推测时')}</h4>
          <JirListing version={plain} names={info.names} label={T('{#0} 不推测时的编译代码', info.name)} />
        </div>
      </div>
      <p className="machines-meta">
        {T('字节码 {#0} 条；不推测的编译结果 {#1} 条，这一版 {#2} 条（标签不算）。', info.fn.code.length, plain.size, compiled.size)}
      </p>
      {stats.unreachable > 0 && <p className="machines-meta">{T('去掉冷的一边以后，有 {#0} 条三地址指令没有路径能走到，没有生成。', stats.unreachable)}</p>}
      {substituted.length > 0 && <p className="machines-meta">{T('换成常量的局部变量：{#0}', list(substituted))}</p>}
      {stats.folded.length > 0 && <p className="machines-meta">{T('折叠：{#0}', list(stats.folded))}</p>}
      {stats.removed.length > 0 && <p className="machines-meta">{T('没人读、删掉的指令：{#0}', list(stats.removed))}</p>}
      <h4>{T('帧状态')}</h4>
      {compiled.states.length ? (
        <ul className="speculate-states">
          {compiled.states.map((state) => (
            <li key={state.id}>
              <code>{frameStateText(state, info.names)}</code>
              <span>{T('守卫失败时，从字节码 {#0} 接着执行；局部变量按这里取值。', state.resume)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="machines-meta">{T('这一版没有守卫，也就没有帧状态。')}</p>
      )}
    </section>
  );
}

function DeoptPanel({ event, info }: { event: DeoptEvent; info: FunctionInfo }) {
  const { state } = event;
  return (
    <section className="loopopt-card" aria-label={T('逆优化')}>
      <h3>{T('第 {#0} 次调用 {#1}：第 {#2} 版的守卫失败', event.call, info.name, event.version)}</h3>
      <p>{T('{#0} 推测是 {#1}，这次是 {#2}。', siteText(event.site), String(event.expect), String(event.actual))}</p>
      <h4>{T('按帧状态交还解释器')}</h4>
      <p className="machines-meta"><code>{frameStateText(state, info.names)}</code></p>
      <div className="table-scroll" tabIndex={0} aria-label={T('交还解释器的局部变量，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr><th>{T('局部变量')}</th><th>{T('从哪里取')}</th><th>{T('值')}</th><th>{T('逆优化时漏掉常量')}</th></tr>
          </thead>
          <tbody>
            {event.restored.map((entry) => (
              <tr key={entry.key}>
                <td><code>{entry.name}</code></td>
                <td>
                  {entry.from.kind === 'constant'
                    ? T('帧状态记下的常量 {#0}', String(entry.from.value))
                    : T('编译代码里的变量 {#0}', info.names.get(entry.from.name) ?? entry.from.name)}
                </td>
                <td>{entry.value === undefined ? T('还没有值') : String(entry.value)}</td>
                <td>{entry.from.kind === 'constant' ? <span className="loopopt-no">{T('交不回去')}</span> : T('照样交还')}</td>
              </tr>
            ))}
            {event.restored.length === 0 && (
              <tr><td colSpan={4}>{T('没有局部变量。')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <h4>{T('解释器从哪里接着执行')}</h4>
      <BytecodeListing info={info} resume={state.resume} label={T('{#0} 的字节码', info.name)} />
      <h4>{T('逆优化以后的调用栈')}</h4>
      <ol className="speculate-stack" aria-label={T('逆优化以后的调用栈，最外层在前')}>
        {event.stack.map((frame, index) => (
          <li key={index}>
            <code>{displayFunction(frame.fn)}</code> · {frame.compiled ? T('编译代码') : T('解释器')}
          </li>
        ))}
      </ol>
    </section>
  );
}

function CompareTable({ analysis }: { analysis: SpecAnalysis }) {
  const { runs, same } = analysis;
  const rows: [string, (run: SpecRun, kind: RunKind) => string | number][] = [
    [T('输出'), (run) => outputText(run.output)],
    [T('停止状态'), (run) => stopText(run)],
    [T('解释器执行的字节码'), (run) => run.interpreted],
    [T('编译代码执行的指令'), (run) => run.compiledSteps],
    [T('其中守卫'), (run) => run.guards],
    [T('编译次数'), (run) => run.compiles],
    [T('逆优化次数'), (run) => run.deopts],
    [T('生成的指令合计'), (run) => run.generated],
    [T('函数调用（走编译代码的）'), (run) => `${run.calls} (${run.compiledCalls})`],
    [T('与只解释对照'), (_, kind) => (kind === 'interp' ? '—' : same[kind] ? T('一致') : T('不一致'))],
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

function SourceListing({ analysis, line }: { analysis: SpecAnalysis; line?: number }) {
  return (
    <div className="code-rows loopopt-rows speculate-rows" role="list" aria-label={T('程序')}>
      {analysis.source.split('\n').map((text, index) => (
        <div key={index} role="listitem" className={`code-row ${line === index + 1 ? 'current' : ''}`}>
          <span>{index + 1}</span>
          <code>{text || ' '}</code>
        </div>
      ))}
    </div>
  );
}

export function SpeculateView({ analysis, step }: { analysis: SpecAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { config, same, runs } = analysis;
  const info = (fn: string) => analysis.functions.find((item) => item.name === fn)!;
  const correct = same.plain && same.spec;
  const line =
    frame.phase === 'deopt'
      ? frame.event.site.line
      : frame.phase === 'compile'
        ? frame.event.profile.find((entry) => entry.decision === 'true' || entry.decision === 'false')?.site.line
        : undefined;
  return (
    <div className="loopopt-view speculate-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{T('解释满 {#0} 次就编译 · 冷的一边最多占 {#1}%', config.hot, config.rare)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.phase === 'setup' && <SetupPanel analysis={analysis} />}
      {frame.phase === 'compile' && <CompilePanel event={frame.event} info={info(frame.event.fn)} />}
      {frame.phase === 'deopt' && <DeoptPanel event={frame.event} info={info(frame.event.fn)} />}

      {frame.phase === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('四种做法的对照')}>
          <h3>{correct ? T('三种正确的做法，输出和报错都与只解释的执行一致') : T('发现行为差异')}</h3>
          <CompareTable analysis={analysis} />
          <p className="figure-caption">
            {T('只数条数：解释器执行的字节码和编译代码执行的三地址指令，不是真实的耗时。“编译但不推测”两边都编译，从不逆优化；“逆优化时漏掉常量”故意只交还帧状态里的变量，不交还常量。')}
          </p>
          {!same.lossy && runs.lossy.error && (
            <p className="machines-meta">{T('漏掉常量的那一遍：{#0}', runs.lossy.error.message)}</p>
          )}
        </section>
      )}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{T('程序')}</h3>
        <SourceListing analysis={analysis} line={line} />
      </section>
    </div>
  );
}
