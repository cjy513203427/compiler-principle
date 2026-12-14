import {
  MAX_EVENTS,
  RC_VERSIONS,
  operations,
  stopText,
  verdictText,
  versionName,
  type RcAnalysis,
  type RcChip,
  type RcEvent,
  type RcFrame,
  type RcVersion,
} from '../compiler/refcount';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-refcount.css';

const outputText = (output: (number | boolean)[]) => output.map(String).join(', ') || T('无');

function phaseOf(frame: RcFrame, analysis: RcAnalysis) {
  if (frame.kind === 'compare') return T('五个版本对照');
  if (frame.kind === 'version') return T('版本 · {#0}', versionName(frame.version));
  const event = analysis.runs[frame.version].events[frame.event];
  return T('{#0} · 第 {#1} 行', versionName(frame.version), event.line);
}

function chipLabel(chip: RcChip, removed: boolean) {
  const parts = [chip.text];
  if (chip.state === 'removed' && chip.by) parts.push(T('（{#0}删掉）', versionName(chip.by)));
  if (chip.state === 'added' && chip.by) parts.push(T('（{#0}新增）', versionName(chip.by)));
  if (chip.count) parts.push(removed ? T('原来执行 {#0} 次', chip.count) : T('执行 {#0} 次', chip.count));
  return parts.join(' ');
}

/** The program with the counts of one version under each line. */
function Listing({ analysis, version, line, active }: { analysis: RcAnalysis; version: RcVersion; line: number; active?: string }) {
  const chips = analysis.listings[version];
  return (
    <div className="code-rows loopopt-rows machines-rows rc-code" role="list" aria-label={T('程序与插入的加减')}>
      {analysis.program.source.split('\n').map((text, index) => {
        const own = chips.get(index + 1) ?? [];
        return (
          <div
            key={index}
            role="listitem"
            className={`code-row ${index + 1 === line ? 'current' : ''}`}
            aria-current={index + 1 === line ? 'true' : undefined}
          >
            <span>{index + 1}</span>
            <code>{text || ' '}</code>
            {own.length > 0 && (
              <ul className="rc-chips" aria-label={T('第 {#0} 行的加减', index + 1)}>
                {own.map((chip) => {
                  const removed = chip.state === 'removed';
                  const className = `rc-chip ${chip.retain ? 'rc-plus' : 'rc-minus'} rc-${chip.state}${chip.key === active ? ' rc-active' : ''}`;
                  return (
                    <li key={chip.key} className={className} title={chipLabel(chip, removed)}>
                      {removed ? <del>{chip.text}</del> : chip.text}
                      {chip.state !== 'kept' && chip.by && (
                        <small className="rc-by">{removed ? T('{#0}删掉', versionName(chip.by)) : T('{#0}新增', versionName(chip.by))}</small>
                      )}
                      {chip.count > 0 && <small className="rc-count">×{chip.count}</small>}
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

function VersionCard({ analysis, version }: { analysis: RcAnalysis; version: RcVersion }) {
  const run = analysis.runs[version];
  const ops = analysis.lowered[version].ops;
  return (
    <section className="loopopt-card" aria-label={T('这一版的加减')}>
      <h3>{T('{#0}：代码里的加减和执行结果', versionName(version))}</h3>
      <dl className="rc-pairs">
        <dt>{T('代码里')}</dt>
        <dd>{T('{#0} 处 +1、{#1} 处 −1', ops.filter((op) => op.retain).length, ops.filter((op) => !op.retain).length)}</dd>
        <dt>{T('执行了')}</dt>
        <dd>{T('{#0} 次 +1、{#1} 次 −1，其中 {#2} 次要加锁', run.retains, run.releases, run.atomic)}</dd>
        <dt>{T('回收对象')}</dt>
        <dd>{T('{#0} 个，同时活着的最多 {#1} 个', run.freed, run.peak)}</dd>
        <dt>{T('运行结果')}</dt>
        <dd>{T('输出 {#0} · {#1}', outputText(run.output), stopText(run))}</dd>
        <dt>{T('判定')}</dt>
        <dd className={`rc-verdict rc-${analysis.verdicts[version]}`}>{verdictText(analysis.verdicts[version])}</dd>
      </dl>
    </section>
  );
}

function ParamsCard({ analysis }: { analysis: RcAnalysis }) {
  const { program, params } = analysis;
  if (!params.length) return null;
  return (
    <section className="loopopt-card" aria-label={T('对象形参')}>
      <h3>{T('对象形参：借用还是自己拿着')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('对象形参，可横向滚动')}>
        <table className="loopopt-table rc-table">
          <thead>
            <tr><th>{T('函数')}</th><th>{T('形参')}</th><th>{T('做法')}</th><th>{T('原因')}</th></tr>
          </thead>
          <tbody>
            {params.map((param) => (
              <tr key={param.var}>
                <td><code>{program.functions[param.fn].name}</code></td>
                <td><code>{program.vars[param.var].name}</code></td>
                <td>{param.reassigned === undefined ? T('借用') : T('自己拿着')}</td>
                <td>
                  {param.reassigned === undefined
                    ? T('函数里没有给它重新赋值，调用期间由调用者拿着')
                    : T('第 {#0} 行给它重新赋值', param.reassigned)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MovesCard({ analysis }: { analysis: RcAnalysis }) {
  const { program, lowered, earlier } = analysis;
  const moves = lowered.move.moves;
  if (!moves.length) return null;
  return (
    <section className="loopopt-card" aria-label={T('转交')}>
      <h3>{T('在哪里转交')}</h3>
      <ul className="rc-list">
        {moves.map((move) => (
          <li key={move.key}>{T('第 {#0} 行：{#1} 以后不再读，把它那一份直接交出去', move.line, program.vars[move.var].name)}</li>
        ))}
      </ul>
      {earlier.move > 0 && <p className="machines-meta">{T('{#0} 个对象比朴素插入更早回收。', earlier.move)}</p>}
    </section>
  );
}

function HeapCard({ event }: { event: RcEvent }) {
  const { snapshot } = event;
  return (
    <section className="loopopt-card" aria-label={T('这一步的对象')}>
      <h3>{T('活着的对象和它们的计数')}</h3>
      {snapshot.objects.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('活着的对象，可横向滚动')}>
          <table className="loopopt-table rc-table">
            <thead>
              <tr><th>{T('对象')}</th><th>{T('计数')}</th><th>{T('指着它的变量和字段')}</th></tr>
            </thead>
            <tbody>
              {snapshot.objects.map((item) => (
                <tr key={item.id} className={item.id === event.object ? 'rc-touched' : undefined}>
                  <td><code>{item.label}</code></td>
                  <td>{item.rc}</td>
                  <td>{item.holders.join(T('、')) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('这时没有活着的对象。')}</p>
      )}
      {snapshot.more > 0 && <p className="figure-caption">{T('另有 {#0} 个活着的对象没有列出。', snapshot.more)}</p>}
      <p className="figure-caption">
        {T('计数里还包括算到一半、暂存着的值，所以可能比列出的变量和字段多；借用的形参指着对象却不计数，所以也可能比它们少。')}
      </p>
    </section>
  );
}

function ComparePanel({ analysis }: { analysis: RcAnalysis }) {
  const { runs, verdicts, plain, earlier, later } = analysis;
  return (
    <section className="loopopt-card loopopt-equivalence" aria-label={T('五个版本对照')}>
      <h3>{T('五个版本对照')}</h3>
      <p className="machines-meta">{T('不做任何计数执行一遍：输出 {#0} · {#1}', outputText(plain.output), stopText(plain))}</p>
      <div className="table-scroll" tabIndex={0} aria-label={T('五个版本的加减次数，可横向滚动')}>
        <table className="loopopt-table rc-table rc-compare">
          <thead>
            <tr>
              <th>{T('版本')}</th><th>{T('计数加减次数')}</th><th>{T('要加锁')}</th><th>{T('回收 / 同时最多')}</th><th>{T('回收时间')}</th><th>{T('判定')}</th>
            </tr>
          </thead>
          <tbody>
            {RC_VERSIONS.map((version) => (
              <tr key={version} className={verdicts[version] === 'broken' || verdicts[version] === 'leak' ? 'rc-bad' : undefined}>
                <td>{versionName(version)}</td>
                <td>{operations(runs[version])}</td>
                <td>{runs[version].atomic}</td>
                <td>{runs[version].freed} / {runs[version].peak}</td>
                <td>
                  {version === 'naive' || runs[version].broken
                    ? '—'
                    : later[version]
                      ? T('{#0} 个更晚', later[version])
                      : earlier[version]
                        ? T('{#0} 个更早', earlier[version])
                        : T('相同')}
                </td>
                <td>{verdictText(verdicts[version])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">
        {T('加减次数只算编译器插入的、碰到对象的那些；对 null 的不算，回收对象时运行时给字段做的 −1 也不算。回收时间和朴素插入比，按回收时已经执行了几条语句算。')}
      </p>
    </section>
  );
}

export function RefcountView({ analysis, step }: { analysis: RcAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, runs, lowered } = analysis;
  const event = frame.kind === 'event' ? runs[frame.version].events[frame.event] : undefined;
  const version = frame.kind === 'compare' ? 'move' : frame.version;
  const truncated = frame.kind === 'event' && frame.version === 'naive' && runs.naive.eventsTruncated;
  return (
    <div className="loopopt-view refcount-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>
          {T('{#0} 个函数 · {#1} 个对象 · 加减 {#2} 次 → {#3} 次', program.functions.length, runs.naive.allocations,
            operations(runs.naive), operations(runs.move))}
        </span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'version' && <VersionCard analysis={analysis} version={frame.version} />}
      {frame.kind === 'version' && frame.version === 'borrow' && <ParamsCard analysis={analysis} />}
      {frame.kind === 'version' && frame.version === 'move' && <MovesCard analysis={analysis} />}
      {frame.kind === 'version' && frame.version === 'pairs' && lowered.pairs.pairs.length > 0 && (
        <p className="figure-caption">{T('删掉的加减在程序里划了线，后面标着是哪一步删掉的；×后面是执行次数。')}</p>
      )}
      {event && <HeapCard event={event} />}
      {truncated && (
        <p className="figure-caption">{T('回放只记录朴素插入的前 {#0} 步，后面的步骤没有列出；对照表仍按完整的执行。', MAX_EVENTS)}</p>
      )}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{frame.kind === 'compare' ? T('程序 · 转交后的一版') : T('程序 · {#0}', versionName(version))}</h3>
        <Listing analysis={analysis} version={version} line={event?.line ?? 0} active={event?.key} />
      </section>
    </div>
  );
}
