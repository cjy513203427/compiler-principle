import {
  CLOSURE_LIMITS,
  STRATEGIES,
  fnName,
  modeText,
  stopText,
  strategyName,
  type ClosureAnalysis,
  type ClosureFrame,
  type ClosureProgram,
  type NameUse,
  type RunEvent,
  type SnapCell,
  type Verdict,
} from '../compiler/closure';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-machines.css';
import '../styles-closure.css';

const verdictText = (verdict: Verdict) =>
  verdict === 'same' ? T('一致') : verdict === 'unknown' ? T('未判定') : T('不一致');
const outputText = (output: string[]) => output.join(', ') || T('无');
const list = (items: string[]) => items.join(T('、')) || '—';

function phaseOf(frame: ClosureFrame, analysis: ClosureAnalysis) {
  switch (frame.kind) {
    case 'resolve':
      return T('引用消解 · {#0}', fnName(analysis.program, frame.fn));
    case 'free':
      return T('自由变量 · {#0}', fnName(analysis.program, frame.fn));
    case 'decide':
      return T('按值捕获还是装箱');
    case 'run':
      return T('执行 · 第 {#0} / {#1} 个事件', frame.index + 1, analysis.runs.analysis.events.length);
    case 'compare':
      return T('四种做法对照');
  }
}

function howText(program: ClosureProgram, use: NameUse) {
  switch (use.how) {
    case 'own':
      return T('自己的');
    case 'outer':
      return T('外层函数 {#0} 的', fnName(program, program.vars[use.var].owner));
    case 'global':
      return T('顶层的');
    case 'self':
      return T('函数自己');
  }
}

/** The names a function uses, each once, with the declaration each one resolves to. */
function UsesTable({ program, fn }: { program: ClosureProgram; fn: number }) {
  const seen = new Map<number, NameUse>();
  for (const use of program.uses) if (use.fn === fn && !seen.has(use.var)) seen.set(use.var, use);
  if (!seen.size) return null;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('{#0} 里用到的名字，可横向滚动', fnName(program, fn))}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('名字')}</th><th>{T('第一次用到')}</th><th>{T('声明在')}</th><th>{T('指向')}</th></tr>
        </thead>
        <tbody>
          {[...seen.values()].map((use) => (
            <tr key={use.var} className={use.how === 'outer' ? 'clo-free' : undefined}>
              <td><code>{use.name}</code></td>
              <td>{T('第 {#0} 行', use.line)}</td>
              <td>{T('第 {#0} 行', program.vars[use.var].line)}</td>
              <td>{howText(program, use)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FreeTable({ program, current }: { program: ClosureProgram; current: number }) {
  const { functions, info, vars } = program;
  const names = (ids: number[]) => list(ids.map((v) => vars[v].name));
  const rows = functions.filter((f) => f.id > 0 && info[f.id].free.length);
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每个函数的自由变量，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('函数')}</th><th>{T('写在')}</th><th>{T('直接用到')}</th><th>{T('替里层带上')}</th><th>{T('自由变量')}</th></tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.id} className={f.id === current ? 'current' : undefined} aria-current={f.id === current ? 'true' : undefined}>
              <td><code>{f.name}</code></td>
              <td>{fnName(program, f.parent)}</td>
              <td>{names(info[f.id].direct)}</td>
              <td>{names(info[f.id].free.filter((v) => !info[f.id].direct.includes(v)))}</td>
              <td>{names(info[f.id].free)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VarTable({ program }: { program: ClosureProgram }) {
  const rows = program.vars.filter((v) => v.owner !== 0);
  if (!rows.length) return <p className="machines-meta">{T('所有名字都写在顶层，放在静态数据区。')}</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('每个变量放在哪里，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr><th>{T('变量')}</th><th>{T('属于')}</th><th>{T('被谁捕获')}</th><th>{T('声明以后的赋值')}</th><th>{T('本页的做法')}</th></tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v.id} className={v.mode === 'box' ? 'clo-box-row' : v.mode === 'copy' ? 'clo-copy-row' : undefined}>
              <td><code>{v.name}</code></td>
              <td>{fnName(program, v.owner)}</td>
              <td>{list(v.capturedBy.map((f) => program.functions[f].name))}</td>
              <td>{list(v.assigns.map((a) => T('{#0} 第 {#1} 行', fnName(program, a.fn), a.line)))}</td>
              <td>{modeText(v.mode)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cells({ program, cells }: { program: ClosureProgram; cells: SnapCell[] }) {
  if (!cells.length) return <small>{T('还没有变量')}</small>;
  return (
    <ul className="clo-cells">
      {cells.map((cell) => (
        <li key={cell.var}>
          <code>{program.vars[cell.var].name}</code>
          <span>{cell.box ? T('→ 箱子 #{#0}（{#1}）', cell.box, cell.text) : cell.text}</span>
        </li>
      ))}
    </ul>
  );
}

function MemoryPanel({ program, event }: { program: ClosureProgram; event: RunEvent }) {
  const { snapshot, counts } = event;
  const focus = event.kind === 'closure' ? event.obj : event.kind === 'box' ? event.box : -1;
  const top = snapshot.frames.length - 1;
  return (
    <section className="loopopt-card" aria-label={T('栈和堆')}>
      <h3>{T('栈和堆')}</h3>
      <div className="clo-memory">
        <div>
          <h4>{T('静态数据区和栈帧（下面是栈顶）')}</h4>
          <ol className="clo-frames" aria-label={T('静态数据区和栈帧')}>
            {snapshot.frames.map((frame, index) => (
              <li key={index} className={index === top && index > 0 ? 'current' : undefined}>
                <strong>{frame.fn === 0 ? T('静态数据区') : T('{#0} 的栈帧', fnName(program, frame.fn))}</strong>
                <Cells program={program} cells={frame.cells} />
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h4>{T('堆')}</h4>
          {snapshot.heapHidden > 0 && <p className="machines-meta">{T('前面还有 {#0} 个对象没有列出。', snapshot.heapHidden)}</p>}
          {snapshot.heap.length ? (
            <ul className="clo-heap" aria-label={T('堆上的闭包和箱子')}>
              {snapshot.heap.map((object) => (
                <li key={object.id} className={object.id === focus ? 'current' : undefined}>
                  {object.kind === 'closure' ? (
                    <>
                      <strong>{T('#{#0} {#1} 的闭包', object.id, fnName(program, object.fn))}</strong>
                      {object.cells.length ? <Cells program={program} cells={object.cells} /> : <small>{T('只有代码')}</small>}
                    </>
                  ) : (
                    <>
                      <strong>{T('#{#0} 箱子', object.id)}</strong>
                      <span>{T('{#0} = {#1}', program.vars[object.var].name, object.text)}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="machines-meta">{T('堆上还没有对象。')}</p>
          )}
        </div>
      </div>
      <p className="machines-meta">{T('输出：{#0}', outputText(snapshot.output))}</p>
      <p className="figure-caption">
        {T('到这一步：创建闭包 {#0} 个，装箱 {#1} 个，堆上 {#2} 格，经过箱子读写 {#3} 次。', counts.closures, counts.boxes, counts.heapCells, counts.boxAccesses)}
      </p>
    </section>
  );
}

function CompareTable({ analysis }: { analysis: ClosureAnalysis }) {
  const { reference, runs, verdicts } = analysis;
  const rows: [string, string | number, (s: (typeof STRATEGIES)[number]) => string | number][] = [
    [T('输出'), outputText(reference.output), (s) => outputText(runs[s].output)],
    [T('停止状态'), stopText(reference.stop), (s) => stopText(runs[s].stop)],
    [T('与参考解释器对照'), '—', (s) => verdictText(verdicts[s])],
    [T('创建闭包'), '—', (s) => runs[s].counts.closures],
    [T('装箱'), '—', (s) => runs[s].counts.boxes],
    [T('按值捕获的值'), '—', (s) => runs[s].counts.copied],
    [T('共用箱子的引用'), '—', (s) => runs[s].counts.shared],
    [T('堆上的格子'), '—', (s) => runs[s].counts.heapCells],
    [T('经过箱子的读写'), '—', (s) => runs[s].counts.boxAccesses],
    [T('沿访问链接走的步数'), '—', (s) => runs[s].counts.linkSteps],
    [T('经过拆掉的栈帧'), '—', (s) => runs[s].counts.dangling],
    [T('执行语句'), reference.steps, (s) => runs[s].counts.steps],
    [T('函数调用'), reference.calls, (s) => runs[s].counts.calls],
  ];
  return (
    <div className="table-scroll" tabIndex={0} aria-label={T('四种做法与参考解释器的对照，可横向滚动')}>
      <table className="loopopt-table">
        <thead>
          <tr>
            <th>{T('项目')}</th>
            <th>{T('参考解释器')}</th>
            {STRATEGIES.map((s) => <th key={s}>{strategyName(s)}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, ref, value]) => (
            <tr key={label}>
              <td>{label}</td>
              <td>{ref}</td>
              {STRATEGIES.map((s) => <td key={s}>{value(s)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ComparePanel({ analysis }: { analysis: ClosureAnalysis }) {
  const { verdicts, reference } = analysis;
  return (
    <section className="loopopt-card loopopt-equivalence" aria-label={T('四种做法的对照')}>
      <h3>
        {verdicts.analysis === 'same' && verdicts.boxall === 'same'
          ? T('本页的闭包分析和全部装箱都与参考解释器一致')
          : verdicts.analysis === 'unknown'
            ? T('参考解释器没有正常结束，暂不能判定')
            : T('发现行为差异')}
      </h3>
      <CompareTable analysis={analysis} />
      <p className="figure-caption">
        {T('次数来自这一次真实执行，每种做法最多执行 {#0} 条语句。堆上的格子：每个闭包的代码 1 格，捕获的每个变量 1 格，只用访问链接时再加 1 格放访问链接；每个箱子 1 格。写在顶层的函数不用闭包。', CLOSURE_LIMITS.steps)}
      </p>
      <h4>{T('执行时核对分析')}</h4>
      {reference.violations.length ? (
        <>
          <p className="machines-meta">{T('参考解释器执行时发现分析与实际不符，说明本页的分析有错误：')}</p>
          <ul className="clo-violations">
            {reference.violations.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        </>
      ) : (
        <p className="machines-meta">
          {T('参考解释器执行时核对：每次读写外层函数的变量，这个名字都在当前函数的自由变量里；每次给它赋值，这个变量都装了箱。')}
        </p>
      )}
    </section>
  );
}

/** The program as written, with each captured variable's place and each function's free variables. */
function SourceListing({ program, line }: { program: ClosureProgram; line: number }) {
  const notes = new Map<number, string[]>();
  const add = (at: number, text: string) => notes.set(at, [...(notes.get(at) ?? []), text]);
  for (const f of program.functions)
    if (f.id > 0 && program.info[f.id].free.length)
      add(program.lineAt(f.head.start), T('{#0} 的自由变量：{#1}', f.name, list(program.info[f.id].free.map((v) => program.vars[v].name))));
  for (const v of program.vars) if (v.mode === 'box' || v.mode === 'copy') add(v.line, T('{#0}：{#1}', v.name, modeText(v.mode)));
  return (
    <div className="code-rows loopopt-rows machines-rows clo-code" role="list" aria-label={T('闭包程序')}>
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

function frameLine(frame: ClosureFrame, program: ClosureProgram) {
  if (frame.kind === 'run') return frame.event.line;
  if (frame.kind === 'resolve' || frame.kind === 'free') return program.lineAt(program.functions[frame.fn].head.start);
  return 0;
}

export function ClosureView({ analysis, step }: { analysis: ClosureAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const { program, summary } = analysis;
  return (
    <div className="loopopt-view closure-view">
      <div className="loopopt-status" role="status">
        <strong>{phaseOf(frame, analysis)}</strong>
        <span>
          {T('{#0} 个函数，{#1} 个写在别的函数里 · 被捕获的变量 {#2} 个：装箱 {#3}，按值捕获 {#4}', summary.functions, summary.nested, summary.captured, summary.boxed, summary.copied)}
        </span>
      </div>

      <section className="loopopt-card" aria-label={T('这一步')}>
        <h3>{T('观察这一步')}</h3>
        <p>{frame.message}</p>
      </section>

      {frame.kind === 'resolve' && (
        <section className="loopopt-card" aria-label={T('引用消解')}>
          <h3>{T('{#0} 里的名字指向哪里', fnName(program, frame.fn))}</h3>
          <UsesTable program={program} fn={frame.fn} />
        </section>
      )}
      {frame.kind === 'free' && (
        <section className="loopopt-card" aria-label={T('自由变量')}>
          <h3>{T('每个函数的自由变量')}</h3>
          <FreeTable program={program} current={frame.fn} />
          <p className="figure-caption">{T('从最里层的函数往外算：里层要用、又不是这一层声明的变量，这一层也要带上。')}</p>
        </section>
      )}
      {(frame.kind === 'decide' || frame.kind === 'compare') && (
        <section className="loopopt-card" aria-label={T('每个变量放在哪里')}>
          <h3>{T('每个变量放在哪里')}</h3>
          <VarTable program={program} />
          <p className="figure-caption">{T('顶层的变量和函数放在静态数据区，不在表里。')}</p>
        </section>
      )}
      {frame.kind === 'run' && <MemoryPanel program={program} event={frame.event} />}
      {frame.kind === 'compare' && <ComparePanel analysis={analysis} />}
      {analysis.runs.analysis.hidden > 0 && frame.kind === 'run' && (
        <p className="figure-caption">
          {T('回放只记录前 {#0} 个事件，后面还有 {#1} 个；对照仍按完整的执行结果。', CLOSURE_LIMITS.events, analysis.runs.analysis.hidden)}
        </p>
      )}

      <section className="loopopt-card" aria-label={T('程序')}>
        <h3>{T('程序')}</h3>
        <SourceListing program={program} line={frameLine(frame, program)} />
      </section>
    </div>
  );
}
