import { useState } from 'react';
import {
  RECOVERY_VERSIONS,
  episodeOf,
  recoveryActionText,
  recoveryToken,
  recoveryVersionName,
  type RecoveryAction,
  type RecoveryAnalysis,
  type RecoveryFrame,
  type RecoveryRun,
  type RecoveryVersionId,
} from '../compiler/recovery';
import { setText } from '../compiler/grammar';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-recovery.css';

function phaseOf(frame: RecoveryFrame, run?: RecoveryRun) {
  if (frame.kind === 'input') return T('文法与输入');
  if (frame.kind === 'complete') return T('五个版本的对照');
  if (frame.kind === 'episode' && run && frame.error !== undefined) {
    const ordinal = run.errors.slice(0, frame.error + 1).filter((error) => error.reported).length;
    return T('{#0} · 第 {#1} / {#2} 条报错', recoveryVersionName(run.id), ordinal, run.reported);
  }
  return recoveryVersionName(frame.version!);
}


function thrownAway(kind: RecoveryAction['kind']) {
  if (kind === 'delete') return T('删掉');
  if (kind === 'discard') return T('丢掉');
  return T('跳过');
}

/** The input as one version saw it: tokens thrown away, terminals taken as missing, and where errors were found. */
function TokenStrip({ analysis, run, current }: { analysis: RecoveryAnalysis; run: RecoveryRun; current?: number }) {
  const { input } = analysis.spec;
  const fate = new Map<number, RecoveryAction['kind']>();
  for (const error of run.errors)
    for (const action of error.actions)
      if ((action.kind === 'skip' || action.kind === 'delete' || action.kind === 'discard') && !fate.has(action.position)) fate.set(action.position, action.kind);
  const focus = new Set<number>();
  if (current !== undefined) {
    const { errors, actions } = episodeOf(run, current);
    for (const error of errors) focus.add(error.position);
    for (const action of actions) focus.add(action.position);
  }
  const stoppedAt = run.end === 'stopped' || run.end === 'aborted' ? run.errors.at(-1)?.position : undefined;
  const cells = [...input.map((_, index) => ({ index, text: recoveryToken(input, index) })), { index: input.length, text: '$' }];
  return (
    <ol className="rec-tokens" aria-label={T('“{#0}”这一版看到的输入', recoveryVersionName(run.id))}>
      {cells.map(({ index, text }) => {
        const errors = run.errors.filter((error) => error.position === index);
        const reported = errors.filter((error) => error.reported).length;
        const quiet = errors.length - reported;
        const inserted = run.inserted.filter((item) => item.position === index);
        const gone = fate.get(index);
        const unchecked = stoppedAt !== undefined && index > stoppedAt && index < input.length;
        const classes = [
          gone ? 'rec-gone' : '',
          reported ? 'rec-error' : quiet ? 'rec-quiet' : '',
          unchecked ? 'rec-unchecked' : '',
          focus.has(index) ? 'rec-focus' : '',
        ].filter(Boolean).join(' ');
        return (
          <li key={index} className={classes || undefined} aria-current={current !== undefined && run.errors[current].position === index ? 'step' : undefined}>
            {inserted.map((item, k) => (
              <span key={k} className="rec-inserted" title={T('当作补上了它')}>+{item.symbol}</span>
            ))}
            <span className="rec-token">
              <small>{index + 1}</small>
              <code>{text}</code>
              {gone && <em>{thrownAway(gone)}</em>}
              {reported > 0 && <em>{reported > 1 ? T('报出 ×{#0}', reported) : T('报出')}</em>}
              {quiet > 0 && <em>{quiet > 1 ? T('没报 ×{#0}', quiet) : T('没报')}</em>}
              {unchecked && <em>{T('没检查')}</em>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Episode({ analysis, run, index }: { analysis: RecoveryAnalysis; run: RecoveryRun; index: number }) {
  const { errors } = episodeOf(run, index);
  const input = analysis.spec.input;
  return (
    <section className="loopopt-card" aria-label={T('这一处错误的恢复')}>
      <h3>{T('发现错误时的栈（栈底在左）')}</h3>
      <ol className="rec-stack" aria-label={T('发现错误时的栈，栈底在左')}>
        {run.errors[index].stack.map((symbol, k) => (
          <li key={k} className={k === run.errors[index].stack.length - 1 ? 'current' : undefined}><code>{symbol}</code></li>
        ))}
      </ol>
      <h4>{T('恢复的动作')}</h4>
      <ol className="rec-actions">
        {errors.map((error, k) => (
          <li key={k} className={error.reported ? undefined : 'rec-quiet'}>
            <p>
              <b>{error.reported ? T('报出') : T('恢复中又出错，没报')}</b>{' '}
              {T('第 {#0} 个 Token {#1}：{#2}', error.position + 1, error.token, error.message)}
            </p>
            {error.actions.length > 0 && (
              <ul>
                {error.actions.map((action, j) => <li key={j}>{recoveryActionText(action, input)}</li>)}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function ErrorList({ run, current }: { run: RecoveryRun; current?: number }) {
  if (!run.errors.length) return <p className="loopopt-yes">{T('没有发现错误。')}</p>;
  return (
    <ol className="rec-errors" aria-label={T('“{#0}”发现的错误', recoveryVersionName(run.id))}>
      {run.errors.map((error, k) => {
        const inEpisode = current !== undefined && episodeOf(run, current).errors.includes(error);
        return (
          <li key={k} className={[error.reported ? '' : 'rec-quiet', inEpisode ? 'current' : ''].filter(Boolean).join(' ') || undefined}>
            <b>{error.reported ? T('报出') : T('没报')}</b>{' '}
            {T('第 {#0} 个 Token {#1}：{#2}', error.position + 1, error.token, error.message)}
          </li>
        );
      })}
    </ol>
  );
}

function RunCard({ analysis, run, current }: { analysis: RecoveryAnalysis; run: RecoveryRun; current?: number }) {
  if (!run.available)
    return (
      <section className="loopopt-card" aria-label={recoveryVersionName(run.id)}>
        <h3>{recoveryVersionName(run.id)}</h3>
        <p className="loopopt-no">{run.reason}</p>
      </section>
    );
  return (
    <section className="loopopt-card" aria-label={T('“{#0}”这一版', recoveryVersionName(run.id))}>
      <h3>{T('“{#0}”：报 {#1} 条，恢复中又碰到 {#2} 处没报', recoveryVersionName(run.id), run.reported, run.suppressed)}</h3>
      <TokenStrip analysis={analysis} run={run} current={current} />
      <p className="figure-caption">{T('删除线是跳过、删掉或丢掉的 Token；“+”是当作补上的终结符；红框是报出的错误，虚线框是恢复中碰到却没报的错误。')}</p>
      <h4>{T('发现的错误')}</h4>
      <ErrorList run={run} current={current} />
      <p className="machines-meta">{run.endMessage}</p>
    </section>
  );
}

function InputCard({ analysis }: { analysis: RecoveryAnalysis }) {
  const stop = analysis.versions.find((run) => run.id === 'stop')!;
  const follow = Object.entries(analysis.follow);
  return (
    <>
      <section className="loopopt-card" aria-label={T('输入')}>
        <h3>{T('输入')}</h3>
        <ol className="rec-tokens" aria-label={T('输入 Token')}>
          {analysis.spec.input.map((_, index) => (
            <li key={index}><span className="rec-token"><small>{index + 1}</small><code>{recoveryToken(analysis.spec.input, index)}</code></span></li>
          ))}
        </ol>
        {!stop.available && <p className="loopopt-no">{stop.reason}</p>}
      </section>
      {follow.length > 0 && (
        <section className="loopopt-card" aria-label={T('恐慌模式用的同步集合')}>
          <h3>{T('恐慌模式用的同步集合：FOLLOW')}</h3>
          <dl className="rec-follow">
            {follow.map(([name, set]) => (
              <div key={name}>
                <dt><code>{T('FOLLOW({#0})', name)}</code></dt>
                <dd><code>{setText(set)}</code></dd>
              </div>
            ))}
          </dl>
          <p className="figure-caption">{T('按去掉 error 产生式以后的文法计算。')}</p>
        </section>
      )}
      {analysis.errorStates.length > 0 && (
        <section className="loopopt-card" aria-label={T('能移进 error 的状态')}>
          <h3>{T('SLR(1) 表里能移进 error 的状态')}</h3>
          <ul className="rec-states">
            {analysis.errorStates.map((item) => (
              <li key={item.state}>
                <b>{T('状态 {#0}', item.state)}</b> <code>{item.items.join(T('；'))}</code>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function CompareTable({ analysis }: { analysis: RecoveryAnalysis }) {
  const input = analysis.spec.input;
  const tokens = (positions: number[]) => (positions.length ? T('{#0} 个：{#1}', positions.length, positions.map((p) => recoveryToken(input, p)).join(' ')) : '0');
  const rows: [string, (run: RecoveryRun) => string | number][] = [
    [T('报出的错误'), (run) => run.reported],
    [T('恢复中碰到、没有报出'), (run) => run.suppressed],
    [T('跳过、删掉或丢掉的 Token'), (run) => tokens(run.skipped)],
    [T('当作补上的终结符'), (run) => (run.inserted.length ? T('{#0} 个：{#1}', run.inserted.length, run.inserted.map((item) => item.symbol).join(' ')) : '0')],
    [T('恢复时弹出的符号或状态'), (run) => run.popped],
    [T('移进 error'), (run) => (run.id === 'yacc' ? run.errorShifts : '—')],
    [T('结束'), (run) => run.endMessage],
    [T('解析步数'), (run) => run.steps],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('五个版本的对照，可横向滚动')}>
      <table className="loopopt-table lcm-compare rec-compare">
        <thead>
          <tr><th>{T('项目')}</th>{analysis.versions.map((run) => <th key={run.id}>{recoveryVersionName(run.id)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              {analysis.versions.map((run) => <td key={run.id}>{run.available ? value(run) : '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RecoveryView({ analysis, step }: { analysis: RecoveryAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [shown, setShown] = useState<{ owner: RecoveryAnalysis; id: RecoveryVersionId }>();
  const run = (id: RecoveryVersionId) => analysis.versions.find((item) => item.id === id)!;
  const framed = frame.version ? run(frame.version) : undefined;
  const picked = run(shown && shown.owner === analysis ? shown.id : 'panic');
  return (
    <div className="loopopt-view lcm-view recovery-view">
      <div className="loopopt-status rec-status" role="status">
        <strong>{phaseOf(frame, framed)}</strong>
        <span>
          {analysis.firstError === undefined
            ? T('{#0} 个 Token · 没有语法错误', analysis.spec.input.length)
            : T('{#0} 个 Token · 第一处错误在第 {#1} 个 Token', analysis.spec.input.length, analysis.firstError + 1)}
        </span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'input' && <InputCard analysis={analysis} />}

      {framed && frame.kind === 'episode' && frame.error !== undefined && <Episode analysis={analysis} run={framed} index={frame.error} />}

      {framed && frame.kind !== 'complete' && frame.kind !== 'input' && <RunCard analysis={analysis} run={framed} current={frame.error} />}

      {frame.kind === 'noisy' && <RunCard analysis={analysis} run={run('panic')} />}

      {frame.kind === 'complete' && (
        <>
          <section className="loopopt-card loopopt-equivalence" aria-label={T('五个版本的对照')}>
            <h3>{analysis.firstAgrees ? T('第一条报错的位置各版本相同') : T('第一条报错的位置不同')}</h3>
            <CompareTable analysis={analysis} />
          </section>
          <section className="loopopt-card" aria-label={T('各版本看到的输入')}>
            <label className="lcm-pick">
              <span>{T('查看哪一版')}</span>
              <select value={picked.id} onChange={(event) => setShown({ owner: analysis, id: event.target.value as RecoveryVersionId })}>
                {RECOVERY_VERSIONS.map((id) => <option key={id} value={id}>{recoveryVersionName(id)}</option>)}
              </select>
            </label>
            {picked.available ? (
              <>
                <TokenStrip analysis={analysis} run={picked} />
                <ErrorList run={picked} />
                <p className="machines-meta">{picked.endMessage}</p>
              </>
            ) : (
              <p className="loopopt-no">{picked.reason}</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
