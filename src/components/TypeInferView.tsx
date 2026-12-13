import { fnName, stopText, type ClosureProgram, type VarKind } from '../compiler/closure';
import {
  INFER_MODES,
  TYPE_LIMITS,
  modeName,
  verdictText,
  type SnapType,
  type TypeEvent,
  type TypeFrame,
  type TypeInferAnalysis,
} from '../compiler/typeinfer';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-typeinfer.css';

const list = (items: string[]) => items.join(T('、')) || '—';
const outputText = (output: string[]) => output.join(', ') || T('无');
const kindText = (kind: VarKind) => (kind === 'param' ? T('形参') : kind === 'function' ? T('函数') : T('变量'));

function phaseOf(frame: TypeFrame, analysis: TypeInferAnalysis) {
  const { program } = analysis;
  if (frame.kind === 'types') return T('推断出的类型');
  if (frame.kind === 'compare') return T('四种做法与运行结果对照');
  const event = frame.event;
  switch (event.kind) {
    case 'begin':
      return T('开始推断 · {#0}', program.functions[event.target].name);
    case 'declare':
      return T('声明 · {#0}', program.vars[event.var].name);
    case 'instantiate':
      return T('实例化 · {#0}', program.vars[event.var].name);
    case 'unify':
      return T('合一 · 第 {#0} 行', event.line);
    case 'generalize':
      return T('泛化 · {#0}', program.functions[event.target].name);
    case 'defer':
      return T('print 先记下 · 第 {#0} 行', event.line);
    case 'error':
      return T('类型错误 · 第 {#0} 行', event.line);
    case 'done':
      return T('推断完成');
  }
}

/** The names in scope at this step and their types so far; rows that just changed are marked. */
function SnapshotTable({ program, snapshot }: { program: ClosureProgram; snapshot: SnapType[] }) {
  if (!snapshot.length) return <p className="machines-meta">{T('这一步没有看得到的名字。')}</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('到这一步的类型，可横向滚动')}>
      <table className="loopopt-table ti-table">
        <thead>
          <tr><th>{T('名字')}</th><th>{T('属于')}</th><th>{T('到这一步的类型')}</th></tr>
        </thead>
        <tbody>
          {snapshot.map((row) => (
            <tr key={row.var} className={row.changed ? 'ti-changed' : undefined}>
              <td><code>{program.vars[row.var].name}</code></td>
              <td>{fnName(program, program.vars[row.var].owner)}</td>
              <td><code className="ti-type">{row.text}</code>{row.changed && <small className="ti-mark">{T('有变化')}</small>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EventCard({ analysis, event }: { analysis: TypeInferAnalysis; event: TypeEvent }) {
  const { program } = analysis;
  switch (event.kind) {
    case 'unify':
      return (
        <section className="loopopt-card" aria-label={T('合一')}>
          <h3>{T('合一：{#0}', event.why)}</h3>
          <dl className="ti-pairs">
            <dt>{T('要求')}</dt><dd><code className="ti-type">{event.expected}</code></dd>
            <dt>{T('这里是')}</dt><dd><code className="ti-type">{event.actual}</code></dd>
            <dt>{T('定下来的类型变量')}</dt><dd><code className="ti-type">{list(event.bindings)}</code></dd>
          </dl>
        </section>
      );
    case 'instantiate':
      return (
        <section className="loopopt-card" aria-label={T('实例化')}>
          <h3>{T('实例化 {#0}', program.vars[event.var].name)}</h3>
          <dl className="ti-pairs">
            <dt>{T('泛化后的类型')}</dt><dd><code className="ti-type">{event.scheme}</code></dd>
            <dt>{T('换成新的类型变量')}</dt>
            <dd><code className="ti-type">{list(event.from.map((name, i) => `${name} → ${event.to[i]}`))}</code></dd>
            <dt>{T('这一处用的类型')}</dt><dd><code className="ti-type">{event.type}</code></dd>
          </dl>
        </section>
      );
    case 'generalize':
      return (
        <section className="loopopt-card" aria-label={T('泛化')}>
          <h3>{T('泛化 {#0}', program.functions[event.target].name)}</h3>
          <dl className="ti-pairs">
            <dt>{T('函数体推断完的类型')}</dt><dd><code className="ti-type">{event.type}</code></dd>
            <dt>{T('可以泛化')}</dt><dd><code className="ti-type">{list(event.quantified)}</code></dd>
            <dt>{T('不能泛化')}</dt>
            <dd>{event.kept.length ? list(event.kept.map((k) => T('{#0}（在 {#1} 的类型里）', k.var, list(k.holders)))) : '—'}</dd>
            <dt>{T('以后用到时的类型')}</dt><dd><code className="ti-type">{event.scheme}</code></dd>
          </dl>
        </section>
      );
    case 'error':
      return (
        <section className="loopopt-card ti-error" aria-label={T('类型错误')}>
          <h3>{T('类型错误')}</h3>
          <p>{event.issue.message}</p>
        </section>
      );
    default:
      return null;
  }
}

function TypesTable({ analysis }: { analysis: TypeInferAnalysis }) {
  const { program, runs } = analysis;
  const poly = new Set(runs.hm.polymorphic);
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每个名字推断出的类型，可横向滚动')}>
      <table className="loopopt-table ti-table">
        <thead>
          <tr><th>{T('名字')}</th><th>{T('属于')}</th><th>{T('种类')}</th><th>{T('类型')}</th></tr>
        </thead>
        <tbody>
          {program.vars.map((v) => (
            <tr key={v.id} className={poly.has(v.id) ? 'ti-poly' : undefined}>
              <td><code>{v.name}</code></td>
              <td>{fnName(program, v.owner)}</td>
              <td>{kindText(v.kind)}</td>
              <td>{runs.hm.types[v.id] ? <code className="ti-type">{runs.hm.types[v.id]}</code> : T('没走到')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ComparePanel({ analysis }: { analysis: TypeInferAnalysis }) {
  const { runs, verdicts, reference, audit } = analysis;
  return (
    <section className="loopopt-card loopopt-equivalence" aria-label={T('四种做法与运行结果对照')}>
      <h3>{T('四种做法与运行结果对照')}</h3>
      <p className="machines-meta">
        {T('参考解释器：输出 {#0} · {#1}', outputText(reference.output), stopText(reference.stop))}
      </p>
      <div className="table-scroll" tabIndex={0} aria-label={T('四种做法的推断结果，可横向滚动')}>
        <table className="loopopt-table ti-table">
          <thead>
            <tr>
              <th>{T('做法')}</th><th>{T('推断结果')}</th><th>{T('和运行对照')}</th>
              <th>{T('合一')}</th><th>{T('实例化')}</th><th>{T('泛化')}</th>
            </tr>
          </thead>
          <tbody>
            {INFER_MODES.map((mode) => (
              <tr key={mode} className={mode === 'hm' ? 'current' : verdicts[mode] === 'missed' ? 'ti-missed' : undefined}>
                <td>{modeName(mode)}</td>
                <td>{runs[mode].issue ? runs[mode].issue!.message : T('通过')}</td>
                <td>{verdictText(verdicts[mode])}</td>
                <td>{runs[mode].counts.unify}</td>
                <td>{runs[mode].counts.instantiate}</td>
                <td>{runs[mode].counts.generalize}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">
        {T('提前发现：推断拒绝，运行时也出了类型错误。拒绝，运行没出错：这次运行没走到出错的地方，或者推断比实际更严。漏掉：推断通过，运行时却出了类型错误。除零和整数超出范围不算类型错误。')}
      </p>
      <h4>{T('执行时核对推断')}</h4>
      {runs.hm.issue ? (
        <p className="machines-meta">{T('本页的推断拒绝了这个程序，不核对。运行时检查值的种类 {#0} 次。', audit.checks)}</p>
      ) : audit.violations.length ? (
        <>
          <p className="machines-meta">{T('执行时发现值和推断的类型不符，说明推断有错误：')}</p>
          <ul className="ti-violations">
            {audit.violations.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        </>
      ) : (
        <p className="machines-meta">
          {T('变量的值、读到的值和函数的返回值共核对 {#0} 次，都符合推断的类型；运行时检查值的种类 {#1} 次，一次也没有失败。', audit.values, audit.checks)}
        </p>
      )}
    </section>
  );
}

/** The program as written; each declaration carries its type at this step. */
function SourceListing({ program, line, rows }: { program: ClosureProgram; line: number; rows: { var: number; text: string }[] }) {
  const notes = new Map<number, string[]>();
  for (const row of rows) {
    if (!row.text) continue;
    const at = program.vars[row.var].line;
    notes.set(at, [...(notes.get(at) ?? []), `${program.vars[row.var].name} : ${row.text}`]);
  }
  return (
    <div className="code-rows loopopt-rows machines-rows ti-code" role="list" aria-label={T('程序')}>
      {program.source.split('\n').map((text, index) => (
        <div
          key={index}
          role="listitem"
          className={`code-row ${index + 1 === line ? 'current' : ''}`}
          aria-current={index + 1 === line ? 'true' : undefined}
        >
          <span>{index + 1}</span>
          <code>{text || ' '}</code>
          {notes.has(index + 1) && <small className="machines-note">{notes.get(index + 1)!.join(' · ')}</small>}
        </div>
      ))}
    </div>
  );
}

export function TypeInferView({ analysis, step }: { analysis: TypeInferAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, summary, runs } = analysis;
  const finalRows = program.vars.map((v) => ({ var: v.id, text: runs.hm.types[v.id] }));
  const line = frame.kind === 'event' ? frame.event.line : summary.issueLine;
  return (
    <div className="loopopt-view typeinfer-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>
          {T('{#0} 个函数，{#1} 个泛化成带 ∀ 的类型 · 合一 {#2} 次 · {#3}', summary.functions, summary.polymorphic, summary.unify,
            summary.issueLine ? T('第 {#0} 行有类型错误', summary.issueLine) : T('没有类型错误'))}
        </span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'event' && <EventCard analysis={analysis} event={frame.event} />}
      {frame.kind === 'event' && (
        <section className="loopopt-card" aria-label={T('到这一步的类型')}>
          <h3>{T('看得到的名字和它们的类型')}</h3>
          <SnapshotTable program={program} snapshot={frame.event.snapshot} />
          <p className="figure-caption">{T("'a、'b 是类型变量，表示还没定下来的类型；∀ 后面的类型变量每次用到都换成新的。")}</p>
        </section>
      )}
      {frame.kind === 'event' && runs.hm.hidden > 0 && (
        <p className="figure-caption">
          {T('回放只记录前 {#0} 个事件，后面还有 {#1} 个；类型表和对照仍按完整的推断结果。', TYPE_LIMITS.events, runs.hm.hidden)}
        </p>
      )}
      {frame.kind === 'types' && (
        <section className="loopopt-card" aria-label={T('推断出的类型')}>
          <h3>{T('每个名字推断出的类型')}</h3>
          {runs.hm.issue && <p className="ti-error-text">{runs.hm.issue.message}</p>}
          <TypesTable analysis={analysis} />
        </section>
      )}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{T('程序')}</h3>
        <SourceListing program={program} line={line} rows={frame.kind === 'event' ? frame.event.snapshot : finalRows} />
      </section>
    </div>
  );
}
