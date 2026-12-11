import { useState } from 'react';
import type { Value } from '../compiler';
import {
  HEADER_BYTES,
  RUN_STATEMENTS,
  STATE_NAMES,
  VERSIONS,
  decisionText,
  escapeStopText,
  fieldBytes,
  objectLabel,
  objectShort,
  reasonText,
  siteName,
  stateText,
  versionName,
  type CodeLine,
  type EscapeAnalysis,
  type EscapeFrame,
  type EscapeState,
  type GraphObject,
  type Mark,
  type ObjectKey,
  type Placement,
  type Reason,
  type Verdict,
  type Version,
} from '../compiler/escape';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-escape.css';

const verdictText = (verdict: Verdict) =>
  verdict === 'same' ? T('一致') : verdict === 'unknown' ? T('未判定') : T('不一致');
const outputText = (output: Value[]) => output.map(String).join(', ') || T('无');
const list = (items: string[]) => items.join(T('、')) || '—';

function phaseOf(frame: EscapeFrame) {
  switch (frame.kind) {
    case 'layout':
      return T('对象布局');
    case 'graph':
      return T('连接图');
    case 'spread':
      return T('逃逸会传染');
    case 'result':
      return T('分析结果');
    case 'decide':
      return T('放在哪里');
    case 'version':
      return T('改写');
    case 'complete':
      return T('四个版本对照');
  }
}

function placementText(placement: Placement) {
  return placement === 'heap' ? T('堆') : placement === 'stack' ? T('栈帧') : placement === 'scalar' ? T('拆成局部变量') : T('拆开，逃逸时物化');
}

function markText(mark: Mark) {
  return mark === 'stack' ? T('栈帧') : mark === 'scalar' ? T('拆开') : mark === 'dropped' ? T('删去') : T('物化');
}

function StateBadge({ state }: { state: EscapeState }) {
  return (
    <span className={`escape-state escape-state-${state}`}>
      {STATE_NAMES[state]}
      <small>{stateText(state)}</small>
    </span>
  );
}

function ClassTable({ analysis }: { analysis: EscapeAnalysis }) {
  const { program } = analysis;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每个类的对象大小，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('类')}</th><th>{T('字段')}</th><th>{T('一个对象占多少字节')}</th></tr>
        </thead>
        <tbody>
          {program.classes.map((cls) => {
            const fields = cls.fields.reduce((sum, field) => sum + fieldBytes(field.type), 0);
            return (
              <tr key={cls.id}>
                <td><code>{cls.name}</code></td>
                <td>{cls.fields.map((field) => T('{#0}（{#1} 字节）', `${field.type} ${field.name}`, fieldBytes(field.type))).join(T('、'))}</td>
                <td>{T('对象头 {#0} + 字段 {#1} = {#2}，按 8 对齐是 {#3}', HEADER_BYTES, fields, HEADER_BYTES + fields, cls.bytes)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SiteTable({ analysis }: { analysis: EscapeAnalysis }) {
  const { program } = analysis;
  if (!program.sites.length) return <p className="machines-meta">{T('这段程序没有 new，没有对象要分析。')}</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('程序里的每处 new，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('对象')}</th><th>{T('写在')}</th><th>{T('第几行')}</th><th>{T('在循环里')}</th><th>{T('大小')}</th></tr>
        </thead>
        <tbody>
          {program.sites.map((site) => (
            <tr key={site.id}>
              <td><code>{siteName(program, site.id)}</code></td>
              <td>{program.functions[site.fn].name}</td>
              <td>{site.line}</td>
              <td>{site.inLoop ? T('是，可能执行很多次') : T('否')}</td>
              <td>{T('{#0} 字节', program.classes[site.cls].bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** States and reasons of one function's objects at this replay step. */
function graphSnapshot(analysis: EscapeAnalysis, frame: Extract<EscapeFrame, { fn: number }>) {
  const graph = analysis.escape.graphs[frame.fn];
  const state = (object: GraphObject): EscapeState =>
    frame.kind === 'graph' ? graph.seeded[object.key] ?? object.state : frame.kind === 'spread' ? graph.events[frame.event].states[object.key] ?? object.state : object.state;
  const reason = (object: GraphObject): Reason =>
    frame.kind === 'result' || state(object) !== (graph.seeded[object.key] ?? object.state) ? object.reason : graph.seedReasons[object.key] ?? object.reason;
  return { graph, state, reason };
}

function GraphTables({ analysis, frame }: { analysis: EscapeAnalysis; frame: Extract<EscapeFrame, { fn: number }> }) {
  const { program } = analysis;
  const { graph, state, reason } = graphSnapshot(analysis, frame);
  const fn = program.functions[frame.fn];
  const event = frame.kind === 'spread' ? graph.events[frame.event] : undefined;
  const objects = [...graph.objects.values()];
  const short = (key: ObjectKey) => objectShort(program, key);
  return (
    <>
      <h4>{T('引用变量可能指向的对象')}</h4>
      {graph.variables.size ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的引用变量，可横向滚动', fn.name)}>
          <table className="loopopt-table">
            <thead>
              <tr><th>{T('变量')}</th><th>{T('种类')}</th><th>{T('可能指向')}</th></tr>
            </thead>
            <tbody>
              {[...graph.variables].map(([id, targets]) => {
                const info = program.vars[id];
                return (
                  <tr key={id}>
                    <td><code>{info.name}</code></td>
                    <td>{info.kind === 'param' ? T('形参') : T('局部变量')}</td>
                    <td>{list([...targets].map(short))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('{#0} 没有对象类型的形参或局部变量。', fn.name)}</p>
      )}
      <h4>{T('对象、字段和状态')}</h4>
      {objects.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 连接图里的对象，可横向滚动', fn.name)}>
          <table className="loopopt-table escape-objects">
            <thead>
              <tr><th>{T('对象')}</th><th>{T('字段指向')}</th><th>{T('状态')}</th><th>{T('为什么')}</th></tr>
            </thead>
            <tbody>
              {objects.map((object) => {
                const fields = [...object.fields].filter(([, targets]) => targets.size);
                const current = event && (object.key === event.object || object.key === event.from);
                return (
                  <tr key={object.key} className={current ? 'current' : undefined}>
                    <td>{objectLabel(program, object.key)}</td>
                    <td>{fields.length ? fields.map(([field, targets]) => `${field} → ${list([...targets].map(short))}`).join(T('；')) : '—'}</td>
                    <td><StateBadge state={state(object)} /></td>
                    <td>{reasonText(program, reason(object))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('{#0} 的连接图里没有对象。', fn.name)}</p>
      )}
      {frame.kind === 'result' && fn.params.some((_, index) => graph.summary[index] !== null) && (
        <>
          <h4>{T('给调用者的摘要')}</h4>
          <ul className="escape-summary">
            {fn.params.map((param, index) => {
              const summary = graph.summary[index];
              if (summary === null) return null;
              return (
                <li key={param.id}>
                  {T('形参 {#0}：调用者传进来的对象算作 {#1}（{#2}）', param.name, STATE_NAMES[summary], stateText(summary))}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}

function DecisionTable({ analysis }: { analysis: EscapeAnalysis }) {
  const { program, decisions, escape } = analysis;
  if (!decisions.length) return <p className="machines-meta">{T('这段程序没有 new，没有对象要分析。')}</p>;
  return (
    <>
      <div className="table-scroll" tabIndex={0} aria-label={T('每处 new 的状态和去处，可横向滚动')}>
        <table className="loopopt-table">
          <thead>
            <tr>
              <th>{T('对象')}</th><th>{T('状态')}</th><th>{T('为什么')}</th>
              <th>{versionName('stack')}</th><th>{versionName('scalar')}</th><th>{versionName('partial')}</th>
            </tr>
          </thead>
          <tbody>
            {decisions.map((decision) => {
              const site = program.sites[decision.site];
              const object = escape.graphs[site.fn].objects.get(`s${site.id}`)!;
              return (
                <tr key={decision.site}>
                  <td>
                    <code>{siteName(program, site.id)}</code>
                    <small className="escape-where">
                      {site.inLoop
                        ? T('{#0} · 第 {#1} 行 · 循环里', program.functions[site.fn].name, site.line)
                        : T('{#0} · 第 {#1} 行', program.functions[site.fn].name, site.line)}
                    </small>
                  </td>
                  <td><StateBadge state={decision.state} /></td>
                  <td>{reasonText(program, object.reason)}</td>
                  <td>{placementText(decision.placements.stack)}</td>
                  <td>{placementText(decision.placements.scalar)}</td>
                  <td>{placementText(decision.placements.partial)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="escape-decisions">
        {decisions.map((decision) => (
          <li key={decision.site}>
            <code>{siteName(program, decision.site)}</code> {decisionText(program, decision)}
          </li>
        ))}
      </ul>
    </>
  );
}

/** The program as written, with each `new` labeled by its site and final state. */
function SourceListing({ analysis }: { analysis: EscapeAnalysis }) {
  const { program, escape } = analysis;
  const byLine = new Map<number, number[]>();
  for (const site of program.sites) byLine.set(site.line, [...(byLine.get(site.line) ?? []), site.id]);
  return (
    <div className="code-rows loopopt-rows machines-rows escape-code" role="list" aria-label={T('原始程序')}>
      {program.source.split('\n').map((text, index) => {
        const sites = byLine.get(index + 1) ?? [];
        return (
          <div key={index} role="listitem" className="code-row">
            <span>{index + 1}</span>
            <code>{text || ' '}</code>
            {sites.length > 0 && (
              <small className="machines-note">
                {sites.map((site) => `${siteName(program, site)} ${STATE_NAMES[escape.siteStates[site]]}`).join(' · ')}
              </small>
            )}
          </div>
        );
      })}
    </div>
  );
}

function VersionListing({ lines, version }: { lines: CodeLine[]; version: Version }) {
  return (
    <div className="code-rows loopopt-rows machines-rows escape-code" role="list" aria-label={T('{#0}版本的程序', versionName(version))}>
      {lines.map((line, index) => (
        <div key={index} role="listitem" className={`code-row ${line.mark ? `escape-mark-${line.mark}` : ''}`}>
          <span>{index + 1}</span>
          <code>
            {'  '.repeat(line.depth)}
            {line.mark === 'dropped' ? <del>{line.text}</del> : line.text || ' '}
          </code>
          {line.mark && <b>{markText(line.mark)}</b>}
          {line.note && <small className="machines-note">{line.note}</small>}
        </div>
      ))}
    </div>
  );
}

function CompareTable({ analysis }: { analysis: EscapeAnalysis }) {
  const { runs, verdicts } = analysis;
  const rows: [string, (version: Version) => string | number][] = [
    [T('堆上分配（次）'), (v) => runs[v].heapAllocs],
    [T('堆上分配（字节）'), (v) => runs[v].heapBytes],
    [T('放进栈帧（次）'), (v) => runs[v].stackAllocs],
    [T('放进栈帧（字节）'), (v) => runs[v].stackBytes],
    [T('其中物化（次）'), (v) => runs[v].materialized],
    [T('读字段 / 写字段'), (v) => `${runs[v].fieldReads} / ${runs[v].fieldWrites}`],
    [T('执行语句'), (v) => runs[v].statements],
    [T('函数调用'), (v) => runs[v].calls],
    [T('输出'), (v) => outputText(runs[v].output)],
    [T('停止状态'), (v) => escapeStopText(runs[v])],
    [T('与原始版本对照'), (v) => (v === 'original' ? '—' : verdictText(verdicts[v]))],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('四个版本的执行对照，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('项目')}</th>{VERSIONS.map((v) => <th key={v}>{versionName(v)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}><td>{label}</td>{VERSIONS.map((v) => <td key={v}>{value(v)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function initialVersion(frame: EscapeFrame): Version {
  return frame.kind === 'version' ? frame.version : frame.kind === 'complete' ? 'partial' : 'original';
}

export function EscapeView({ analysis, step }: { analysis: EscapeAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const [version, setVersion] = useState<Version>(initialVersion(frame));
  const [seenStep, setSeenStep] = useState(step);
  // Follow the replay to the version it is about, but keep the reader's own choice in between.
  if (seenStep !== step) {
    setSeenStep(step);
    if (frame.kind === 'version' || frame.kind === 'complete') setVersion(initialVersion(frame));
  }
  const { program, escape, versions, runs, verdicts } = analysis;
  const violations = VERSIONS.flatMap((v) => runs[v].violations.map((item) => `${versionName(v)} · ${item}`));
  const different = VERSIONS.some((v) => verdicts[v] === 'different');
  const unknown = VERSIONS.some((v) => verdicts[v] === 'unknown');
  const counts = versions[version].counts;
  return (
    <div className="loopopt-view escape-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>
          {T('{#0} 个类 · {#1} 处 new · {#2} 个函数 · 函数之间的摘要算了 {#3} 轮', program.classes.length, program.sites.length, program.functions.length, escape.rounds)}
        </span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'layout' && (
        <section className="loopopt-card" aria-label={T('对象布局')}>
          <h3>{T('对象有多大')}</h3>
          <ClassTable analysis={analysis} />
          <h4>{T('每处 new')}</h4>
          <SiteTable analysis={analysis} />
        </section>
      )}

      {(frame.kind === 'graph' || frame.kind === 'spread' || frame.kind === 'result') && (
        <section className="loopopt-card" aria-label={T('连接图')}>
          <h3>{T('{#0} 的连接图', program.functions[frame.fn].name)}</h3>
          <GraphTables analysis={analysis} frame={frame} />
          <p className="figure-caption">
            {T('“可能指向”不看语句的先后，也不管走哪个分支。形参指向的对象、从它的字段能走到的对象属于调用者；外部对象是从全局变量、调用结果读到的，不知道还有谁拿着。')}
          </p>
        </section>
      )}

      {(frame.kind === 'decide' || frame.kind === 'version' || frame.kind === 'complete') && (
        <section className="loopopt-card" aria-label={T('每处 new 放在哪里')}>
          <h3>{T('每处 new 放在哪里')}</h3>
          <DecisionTable analysis={analysis} />
        </section>
      )}

      {frame.kind === 'complete' && (
        <section className="loopopt-card loopopt-equivalence" aria-label={T('四个版本的对照')}>
          <h3>
            {different
              ? T('发现行为差异')
              : unknown
                ? T('没有正常结束，暂不能判定行为一致')
                : T('四个版本的输出、报错和返回值都一致')}
          </h3>
          <CompareTable analysis={analysis} />
          <p className="figure-caption">
            {T('次数来自这一次真实执行，每个版本最多执行 {#0} 条语句。物化也算一次堆上分配。写字段包括 new 时按字段写初值；拆成局部变量的字段不再算读写字段。', RUN_STATEMENTS)}
          </p>
          <h4>{T('运行中核对分析结果')}</h4>
          {violations.length ? (
            <>
              <p className="machines-meta">{T('执行时发现分析结果与实际不符，说明本页的分析或改写有错误。下面是核对时记录的原文：')}</p>
              <ul className="escape-violations">
                {violations.map((item, index) => <li key={index}><code>{item}</code></li>)}
              </ul>
            </>
          ) : (
            <p className="machines-meta">
              {VERSIONS.every((v) => runs[v].audited)
                ? T('执行时核对：判为 NoEscape 的对象没有传给过别的函数；NoEscape 和 ArgEscape 的对象，在创建它的函数返回后都已经找不到了；放进栈帧的对象，在函数返回后没有再被读写。')
                : T('程序太大，运行中只核对了一部分。')}
            </p>
          )}
        </section>
      )}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{T('程序')}</h3>
        <fieldset className="escape-switch">
          <legend>{T('看哪个版本')}</legend>
          {VERSIONS.map((option) => (
            <label key={option}>
              <input type="radio" name="escape-version" value={option} checked={version === option} onChange={() => setVersion(option)} />
              {versionName(option)}
            </label>
          ))}
        </fieldset>
        {version === 'original' ? (
          <SourceListing analysis={analysis} />
        ) : (
          <>
            <p className="machines-meta">
              {version === 'stack'
                ? T('{#0} 处 new 放进栈帧。', counts.stackSites)
                : version === 'scalar'
                  ? T('{#0} 个变量拆成局部变量，去掉 {#1} 个没人读的字段，{#2} 处 new 放进栈帧。', counts.scalarVariables, counts.droppedFields, counts.stackSites)
                  : T('{#0} 个变量拆成局部变量，另有 {#1} 个会逃逸的变量在 {#2} 处物化，{#3} 处 new 放进栈帧。', counts.scalarVariables, counts.partialVariables, counts.materializations, counts.stackSites)}
            </p>
            <VersionListing lines={versions[version].lines} version={version} />
          </>
        )}
        <p className="figure-caption">
          {T('这个版本执行一遍：堆上分配 {#0} 次、{#1} 字节；输出 {#2}；{#3}。', runs[version].heapAllocs, runs[version].heapBytes, outputText(runs[version].output), escapeStopText(runs[version]))}
        </p>
      </section>
      {analysis.framesTruncated && <p className="figure-caption">{T('回放最多显示 60 次传染；连接图和对照仍按全部结果显示。')}</p>}
    </div>
  );
}
