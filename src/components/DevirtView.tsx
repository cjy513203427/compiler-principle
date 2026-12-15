import {
  DV_VERSIONS,
  counts,
  decisionText,
  implementations,
  insText,
  profileText,
  stopText,
  totalOf,
  usesProfile,
  verdictText,
  versionName,
  type DevirtAnalysis,
  type DvCode,
  type DvFrame,
  type DvVersion,
  type Ins,
} from '../compiler/devirt';
import type { CallSite } from '../compiler/classlang';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-devirt.css';

const outputText = (output: (number | boolean)[]) => output.map(String).join(', ') || T('无');

function phaseOf(frame: DvFrame, analysis: DevirtAnalysis) {
  switch (frame.kind) {
    case 'tables':
      return T('类层次与方法表');
    case 'version':
      return T('版本 · {#0}', versionName(frame.version));
    case 'profile':
      return T('类型统计');
    case 'site':
      return T('调用点 · 第 {#0} 行', analysis.program.sites[frame.site].line);
    case 'compare':
      return T('六个版本对照');
  }
}

function TablesCard({ analysis }: { analysis: DevirtAnalysis }) {
  const { classes, units } = analysis.program;
  return (
    <section className="loopopt-card" aria-label={T('类层次与方法表')}>
      <h3>{T('每个类的方法表')}</h3>
      {classes.length ? (
        <div className="table-scroll" tabIndex={0} aria-label={T('每个类的方法表，可横向滚动')}>
          <table className="loopopt-table dv-table dv-tables">
            <thead>
              <tr><th>{T('类')}</th><th>{T('父类')}</th><th>{T('字段')}</th><th>{T('方法表')}</th></tr>
            </thead>
            <tbody>
              {classes.map((cls) => (
                <tr key={cls.id}>
                  <td><code>{cls.name}</code></td>
                  <td>{cls.base === undefined ? '—' : <code>{classes[cls.base].name}</code>}</td>
                  <td>{cls.fields.length ? <code>{cls.fields.map((field) => field.name).join(', ')}</code> : '—'}</td>
                  <td>
                    {cls.table.length ? (
                      <ol className="dv-slots" start={0}>
                        {cls.table.map((unit, slot) => (
                          <li key={slot} className={units[unit].cls === cls.id ? 'dv-own' : undefined}>
                            <span>{slot}</span> <code>{units[unit].name}</code>
                            {units[unit].cls !== cls.id && <small>{T('继承')}</small>}
                          </li>
                        ))}
                      </ol>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="machines-meta">{T('这段程序没有类。')}</p>
      )}
      <p className="figure-caption">{T('序号从 0 开始，加粗的是这个类自己写的方法。没有继承关系的类，同一个序号放的可以是不同的方法。')}</p>
    </section>
  );
}

/** What an instruction of a method call is for; nothing for ordinary ones. */
function roleText(analysis: DevirtAnalysis, ins: Ins): string {
  const { classes, units, sites } = analysis.program;
  switch (ins.op) {
    case 'table':
      return T('取出对象的方法表');
    case 'entry':
      return T('第 {#0} 项', ins.index);
    case 'icall':
      return ins.fallback ? T('退路：虚分派 {#0}', sites[ins.site].method) : T('虚分派 {#0}', sites[ins.site].method);
    case 'call':
      return ins.site === undefined ? '' : T('直接调用，不查表');
    case 'guard':
      return T('测试类型：{#0}', classes[ins.cls].name);
    case 'guardm':
      return T('测试方法：{#0}', units[ins.unit].name);
    case 'check':
      return T('是 null 就报错');
    default:
      return '';
  }
}
const rowClass = (ins: Ins) =>
  ins.op === 'inline' ? 'dv-inline' : ins.op === 'guard' || ins.op === 'guardm' ? 'dv-guard' : ins.op === 'icall' ? 'dv-icall' : undefined;

function CodeTable({ analysis, code }: { analysis: DevirtAnalysis; code: DvCode }) {
  let number = 0;
  return (
    <div className="dv-function">
      <h4><code>{code.name}</code> <small>{T('{#0} 条指令', code.size)}</small></h4>
      <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 的指令，可横向滚动', code.name)}>
        <table className="loopopt-table dv-table dv-ins">
          <thead>
            <tr><th>#</th><th>{T('行')}</th><th>{T('指令')}</th><th>{T('说明')}</th></tr>
          </thead>
          <tbody>
            {code.code.map((ins, pc) => (
              <tr key={pc} className={rowClass(ins)}>
                <td>{counts(ins) ? ++number : ''}</td>
                <td>{ins.op === 'label' ? '' : ins.line}</td>
                <td style={{ paddingLeft: `${8 + ins.depth * 14}px` }}>
                  {ins.op === 'inline' ? insText(analysis.program, code, ins) : <code>{insText(analysis.program, code, ins)}</code>}
                </td>
                <td>{roleText(analysis, ins)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function VersionCard({ analysis, version }: { analysis: DevirtAnalysis; version: DvVersion }) {
  const { program, compiled, runs, verdicts } = analysis;
  const run = runs[version];
  // Methods without method calls are the same in every version.
  const shown = compiled[version].units.filter((code) => program.sites.some((site) => site.unit === code.unit));
  return (
    <>
      <section className="loopopt-card" aria-label={T('这一版的运行结果')}>
        <h3>{T('{#0}：运行结果', versionName(version))}</h3>
        <dl className="dv-pairs">
          <dt>{T('方法调用')}</dt>
          <dd>{T('间接调用 {#0} 次，直接调用 {#1} 次，执行内联的方法体 {#2} 次', run.indirect, run.direct, run.inlined)}</dd>
          <dt>{T('测试')}</dt>
          <dd>
            {!usesProfile(version)
              ? T('这一版不测试类型')
              : version === 'nofallback'
                ? T('测试 {#0} 次；没有退路，执行了错的方法 {#1} 次', run.tests, run.wrong)
                : T('测试 {#0} 次；有 {#1} 次调用没猜中，退回虚分派', run.tests, run.fallbacks)}
          </dd>
          <dt>{T('读方法表')}</dt>
          <dd>{T('读了 {#0} 次', run.loads)}</dd>
          <dt>{T('指令')}</dt>
          <dd>{T('代码一共 {#0} 条，执行了 {#1} 条', compiled[version].size, run.steps)}</dd>
          <dt>{T('运行结果')}</dt>
          <dd>{T('输出 {#0} · {#1}', outputText(run.output), stopText(run))}</dd>
          <dt>{T('判定')}</dt>
          <dd className={`dv-verdict dv-${verdicts[version]}`}>{verdictText(verdicts[version])}</dd>
        </dl>
      </section>
      {shown.length > 0 && (
        <section className="loopopt-card" aria-label={T('这一版的代码')}>
          <h3>{T('{#0}：生成的指令', versionName(version))}</h3>
          {shown.map((code) => <CodeTable key={code.unit} analysis={analysis} code={code} />)}
          <p className="figure-caption">{T('缩进的是内联进来的方法体，行号是它在原来方法里的行。只列出写了方法调用的函数，其余的各版本都一样。')}</p>
        </section>
      )}
    </>
  );
}

function ProfileCard({ analysis }: { analysis: DevirtAnalysis }) {
  const { program, reference, config } = analysis;
  if (!program.sites.length) return null;
  return (
    <section className="loopopt-card" aria-label={T('类型统计')}>
      <h3>{T('每个调用点的类型统计')}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('每个调用点的类型统计，可横向滚动')}>
        <table className="loopopt-table dv-table dv-profile">
          <thead>
            <tr><th>{T('行')}</th><th>{T('调用点')}</th><th>{T('可能的实现')}</th><th>{T('前 {#0} 次遇到的类', config.hot)}</th><th>{T('调用次数')}</th></tr>
          </thead>
          <tbody>
            {program.sites.map((site) => (
              <tr key={site.id}>
                <td>{site.line}</td>
                <td><code>{site.text}</code></td>
                <td>{implementations(program, site).length}</td>
                <td>{profileText(program, reference.sampled[site.id])}</td>
                <td>{totalOf(reference.met[site.id])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SiteCard({ analysis, site }: { analysis: DevirtAnalysis; site: CallSite }) {
  const { program, reference, compiled, runs } = analysis;
  const met = [...reference.met[site.id]].sort((a, b) => b[1] - a[1]);
  const total = totalOf(reference.met[site.id]);
  const slot = program.units[site.declared].slot!;
  return (
    <section className="loopopt-card" aria-label={T('这个调用点')}>
      <h3>{T('第 {#0} 行 {#1}：来过哪些类', site.line, site.text)}</h3>
      <div className="table-scroll" tabIndex={0} aria-label={T('这个调用点来过的类，可横向滚动')}>
        <table className="loopopt-table dv-table dv-classes">
          <thead>
            <tr><th>{T('类')}</th><th>{T('会调用')}</th><th>{T('统计里的次数')}</th><th>{T('调用次数')}</th><th>{T('占比')}</th></tr>
          </thead>
          <tbody>
            {met.map(([cls, count]) => (
              <tr key={cls} className={reference.sampled[site.id].has(cls) ? undefined : 'dv-late'}>
                <td><code>{program.classes[cls].name}</code></td>
                <td><code>{program.units[program.classes[cls].table[slot]].name}</code></td>
                <td>{reference.sampled[site.id].has(cls) ? reference.sampled[site.id].get(cls) : T('没见过')}</td>
                <td>{count}</td>
                <td><span className="dv-bar" aria-hidden="true" style={{ width: `${Math.max(2, Math.round((count / total) * 72))}px` }} /> {Math.round((count / total) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4>{T('各版本怎样处理它')}</h4>
      <dl className="dv-pairs">
        {DV_VERSIONS.map((version) => {
          const run = runs[version].sites[site.id];
          return (
            <div key={version}>
              <dt>{versionName(version)}</dt>
              <dd>
                {decisionText(program, version, compiled[version].decisions[site.id])}
                <small>{T('运行时：内联 {#0} 次，直接调用 {#1} 次，间接调用 {#2} 次', run.inlined, run.direct, run.indirect)}</small>
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function ComparePanel({ analysis }: { analysis: DevirtAnalysis }) {
  const { runs, verdicts, reference, compiled } = analysis;
  return (
    <section className="loopopt-card loopopt-equivalence" aria-label={T('六个版本对照')}>
      <h3>{T('六个版本对照')}</h3>
      <p className="machines-meta">{T('参考执行（顺着父类找方法，不用方法表）：输出 {#0} · {#1}', outputText(reference.output), stopText(reference))}</p>
      <div className="table-scroll" tabIndex={0} aria-label={T('六个版本的调用与代码，可横向滚动')}>
        <table className="loopopt-table dv-table dv-compare">
          <thead>
            <tr>
              <th>{T('版本')}</th><th>{T('判定')}</th><th>{T('间接调用')}</th><th>{T('直接调用')}</th><th>{T('内联执行')}</th><th>{T('测试')}</th><th>{T('退回虚分派')}</th><th>{T('读方法表')}</th><th>{T('执行的指令')}</th><th>{T('代码指令')}</th>
            </tr>
          </thead>
          <tbody>
            {DV_VERSIONS.map((version) => {
              const run = runs[version];
              return (
                <tr key={version} className={verdicts[version] === 'same' || verdicts[version] === 'limit' ? undefined : 'dv-bad'}>
                  <td>{versionName(version)}</td>
                  <td>{verdictText(verdicts[version])}</td>
                  <td>{run.indirect}</td>
                  <td>{run.direct}</td>
                  <td>{run.inlined}</td>
                  <td>{run.tests}</td>
                  <td>{run.fallbacks}</td>
                  <td>{run.loads}</td>
                  <td>{run.steps}</td>
                  <td>{compiled[version].size}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="figure-caption">{T('一次间接调用在这里只算一条指令；真实的调用还要传参数、保存返回地址、建立栈帧，所以指令数低估了内联省下的时间。')}</p>
    </section>
  );
}

/** The program, with what one version does at each call site under its line. */
function Listing({ analysis, version, line }: { analysis: DevirtAnalysis; version?: DvVersion; line: number }) {
  const { program, compiled } = analysis;
  const byLine = new Map<number, CallSite[]>();
  if (version) for (const site of program.sites) byLine.set(site.line, [...(byLine.get(site.line) ?? []), site]);
  return (
    <div className="code-rows loopopt-rows machines-rows dv-code" role="list" aria-label={T('程序与调用点')}>
      {program.source.split('\n').map((text, index) => {
        const own = byLine.get(index + 1) ?? [];
        return (
          <div
            key={index}
            role="listitem"
            className={`code-row ${index + 1 === line ? 'current' : ''}`}
            aria-current={index + 1 === line ? 'true' : undefined}
          >
            <span>{index + 1}</span>
            <code>{text || ' '}</code>
            {version && own.length > 0 && (
              <ul className="dv-chips" aria-label={T('第 {#0} 行的方法调用', index + 1)}>
                {own.map((site) => {
                  const decision = compiled[version].decisions[site.id];
                  return (
                    <li key={site.id} className={`dv-chip dv-${decision.kind}`}>
                      <code>{site.text}</code> <span>{decisionText(program, version, decision)}</span>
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

export function DevirtView({ analysis, step }: { analysis: DevirtAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, runs } = analysis;
  const site = frame.kind === 'site' ? program.sites[frame.site] : undefined;
  const version = frame.kind === 'version' ? frame.version : frame.kind === 'compare' ? 'poly' : undefined;
  return (
    <div className="loopopt-view devirt-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>{T('{#0} 个类 · {#1} 处方法调用 · 间接调用 {#2} → {#3} 次', program.classes.length, program.sites.length, runs.virtual.indirect, runs.poly.indirect)}</span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'tables' && <TablesCard analysis={analysis} />}
      {frame.kind === 'version' && <VersionCard analysis={analysis} version={frame.version} />}
      {frame.kind === 'profile' && <ProfileCard analysis={analysis} />}
      {site && <SiteCard analysis={analysis} site={site} />}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{version ? T('程序 · {#0}', versionName(version)) : T('程序')}</h3>
        <Listing analysis={analysis} version={version} line={site?.line ?? 0} />
      </section>
    </div>
  );
}
