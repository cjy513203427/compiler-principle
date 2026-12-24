import { useState, type ReactNode } from 'react';
import {
  bodyLines, instrComment, instrText, lvMangled, LV_GROUPS, LV_LEVELS, LV_MODES, LV_ROUTES, lvAllowedCount, lvAtLine, lvBusiest, lvLines, lvMessage, lvOps, lvPairs, lvRows, lvShape, lvSourceLine, lvSourceRows, lvTally,
  type LvAnalysis, type LvFrameKind, type LvGroup, type LvKept, type LvLevel, type LvLine, type LvModeId, type LvRouteId, type LvUnit,
} from '../compiler/levels';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-levels.css';

const levelName = (level: LvLevel) => ({ high: T('高层'), flow: T('去掉块'), memory: T('写明内存'), flat: T('低层') })[level];
const routeName = (route: LvRouteId) => ({ source: T('从源代码'), straight: T('从字节码，逐条译'), restored: T('从字节码，再恢复结构') })[route];
const modeName = (mode: LvModeId) => ({ none: T('不优化'), high: T('只做高层优化'), low: T('只做低层优化'), both: T('两种都做') })[mode];
const groupName = (group: LvGroup) => ({ structured: T('块和短路'), objects: T('对象和数组'), named: T('有名字的变量'), plain: T('计算、跳转、调用'), machine: T('内存和检查'), registers: T('伪寄存器') })[group];
function phaseOf(kind: LvFrameKind) {
  switch (kind) {
    case 'high': return T('第一层：高层');
    case 'flow': return T('第二层：去掉块');
    case 'memory': return T('第三层：写明内存');
    case 'flat': return T('第四层：低层');
    case 'line': return T('一行代码，四个层次');
    case 'ops': return T('每一层允许什么');
    case 'bytecode': return T('从字节码来');
    case 'restored': return T('恢复结构');
    case 'better': return T('高层优化');
    case 'shared': return T('低层优化');
    case 'complete': return T('三条路的对照');
  }
}
const Card = ({ title, children }: { title: string; children: ReactNode }) => <section className="loopopt-card" aria-label={title}><h3>{title}</h3>{children}</section>;
const Scroll = ({ label, children }: { label: string; children: ReactNode }) => <div className="table-scroll" tabIndex={0} aria-label={T('{#0}，可横向滚动', label)}>{children}</div>;
const groupOf = (row: LvLine): LvGroup | undefined => row.node && (Object.keys(LV_GROUPS) as LvGroup[]).find((group) => (LV_GROUPS[group] as readonly string[]).includes(row.node!.op));

/** Program text with the number of the source line each statement came from. */
function Code({ rows, label, marked }: { rows: LvLine[]; label: string; marked?: (row: LvLine) => boolean }) {
  return (
    <ol className="lv-code" aria-label={label}>
      {rows.map((row, index) => (
        <li key={index} className={[row.node?.op === 'label' && 'label', marked ? marked(row) && 'marked' : groupOf(row)].filter(Boolean).join(' ') || undefined}>
          <span>{row.line}</span><code style={{ paddingLeft: `${row.indent * 14 + 24}px` }}>{row.text}</code>
        </li>
      ))}
    </ol>
  );
}
const SourceCode = ({ source, unit }: { source: string; unit: LvUnit }) => <Code label={T('源代码')} marked={() => false} rows={lvSourceRows(source, unit.method)} />;

function SizeTable({ unit, now }: { unit: LvUnit; now?: LvLevel }) {
  return (
    <Scroll label={T('四个层次的大小')}>
      <table className="loopopt-table lv-sizes">
        <thead><tr><th>{T('层次')}</th><th>{T('语句')}</th><th>{T('节点')}</th><th>{T('最深几层')}</th><th>{T('用到的操作码')}</th><th>{T('允许的操作码')}</th></tr></thead>
        <tbody>{LV_LEVELS.map((level) => {
          const { statements, nodes, depth, ops } = unit.sizes[level];
          return <tr key={level} className={level === now ? 'current' : undefined}><td>{levelName(level)}</td><td>{statements}</td><td>{nodes}</td><td>{depth}</td><td>{ops.size}</td><td>{lvAllowedCount(level)}</td></tr>;
        })}</tbody>
      </table>
    </Scroll>
  );
}

function LevelCards({ analysis, unit, level }: { analysis: LvAnalysis; unit: LvUnit; level: LvLevel }) {
  const captions: Record<LvLevel, string> = {
    high: T('左边的数字是源代码的行号。dread 读一个变量，dassign 写一个变量，constval 是常数；名字前的 % 表示局部的，& 表示函数。array 后面的 1 表示要检查下标。'),
    flow: T('@ 开头的是标签，单独占一行。brtrue 在条件为真时跳转，brfalse 在条件为假时跳转。'),
    memory: T('iread 和 iassign 按地址读写内存，后面的数字是偏移。这一页里，对象的开头 8 个字节指向方法表，字段跟在后面；数组的长度在第 8 个字节，元素从第 16 个字节开始。'),
    flat: T('regassign 和 regread 是伪寄存器的读写，数量不限。名字是数字的，是这一步新加的。'),
  };
  return (
    <>
      {level === 'high' && <Card title={T('源代码')}><SourceCode source={analysis.source} unit={unit} /></Card>}
      <Card title={T('{#0} · {#1}', unit.name, levelName(level))}>
        <Code rows={lvRows(unit, level)} label={levelName(level)} />
        <p className="figure-caption">{captions[level]}</p>
      </Card>
      <Card title={T('四个层次的大小')}><SizeTable unit={unit} now={level} /></Card>
    </>
  );
}

function LineCard({ analysis, unit }: { analysis: LvAnalysis; unit: LvUnit }) {
  const lines = lvLines(unit);
  const [picked, setPicked] = useState<number>();
  const line = picked !== undefined && lines.includes(picked) ? picked : lvBusiest(unit);
  return (
    <Card title={T('一行代码，四个层次')}>
      <label className="lcm-pick">{T('源代码的行')}
        <select value={line} onChange={(event) => setPicked(Number(event.target.value))}>{lines.map((item) => <option key={item} value={item}>{`${item}: ${lvSourceLine(analysis.source, item)}`}</option>)}</select>
      </label>
      <ol className="lv-ladder">{LV_LEVELS.map((level) => {
        const rows = lvAtLine(unit, level, line);
        const least = Math.min(...rows.map((row) => row.indent), 9);
        return <li key={level}><h4>{levelName(level)}<small>{T('语句 {#0}', rows.length)}</small></h4><Code rows={rows.map((row) => ({ ...row, indent: row.indent - least }))} label={levelName(level)} /></li>;
      })}</ol>
    </Card>
  );
}

function OpsCard({ analysis }: { analysis: LvAnalysis }) {
  return (
    <Card title={T('整个程序用到的操作码')}>
      <Scroll label={T('整个程序用到的操作码')}>
        <table className="loopopt-table lv-ops">
          <thead><tr><th>{T('操作码')}</th>{LV_LEVELS.map((level) => <th key={level}>{levelName(level)}</th>)}<th>{routeName('straight')}</th></tr></thead>
          {lvOps(analysis).map(({ group, rows }) => (
            <tbody key={group}>
              <tr className="group"><th colSpan={6} scope="rowgroup">{groupName(group)}</th></tr>
              {rows.map(({ op, counts }) => <tr key={op}><td><code>{op}</code></td>{counts.map(({ level, count, allowed }) => <td key={level} className={allowed ? count ? undefined : 'none' : 'forbidden'}>{allowed ? count : <span title={T('不允许')}><span aria-hidden="true">×</span><span className="sr-only">{T('不允许')}</span></span>}</td>)}</tr>)}
            </tbody>
          ))}
        </table>
      </Scroll>
      <p className="figure-caption">{T('× 表示这一层不允许。0 表示允许，只是这个程序没有用到。dread、dassign、constval、doloop、brtrue 等名字在原书里出现过，virtualcall 和 assertnonnull 在检索到的 Maple IR 文档目录里出现过，其余的是这一页起的，不一定和 Maple IR 相同。')}</p>
    </Card>
  );
}

function BytecodeCards({ analysis, unit }: { analysis: LvAnalysis; unit: LvUnit }) {
  const { bytecode } = unit;
  const pairs = lvPairs(unit);
  return (
    <>
      <Card title={T('字节码和译出来的语句')}>
        <Scroll label={T('字节码和译出来的语句')}>
          <table className="loopopt-table lv-pairs">
            <thead><tr><th>{T('字节码')}</th><th>{T('译出来的语句')}</th></tr></thead>
            <tbody>{pairs.map(({ instrs, rows }, index) => (
              <tr key={index}>
                <td>{instrs.length ? instrs.map((instr) => <code key={instr.pc}>{instr.pc}: {instrText(instr)}</code>) : T('（方法开头）')}</td>
                <td>{rows.map((row, at) => <code key={at} className={row.node?.op === 'label' ? 'label' : undefined}>{row.text}</code>)}</td>
              </tr>
            ))}</tbody>
          </table>
        </Scroll>
        <p className="figure-caption">{T('操作数栈最深 {#0} 层，前面的伪寄存器就代表栈上的位置，局部变量排在后面。名字末尾的 I 是整数，R 是引用。原书里方舟的输出还给每条指令写一行注释，这里的第一条是 {#1}。', bytecode.stack, instrComment(bytecode.code[0]).trim())}</p>
        <p className="figure-caption">{T('在原书的写法里，这个方法叫 {#0}。', `&${lvMangled(unit.method)}`)}</p>
      </Card>
      <Card title={T('源代码')}><SourceCode source={analysis.source} unit={unit} /></Card>
    </>
  );
}

function TwoCodes({ left, right, textOf = (row) => row.text }: { left: [string, LvLine[]]; right: [string, LvLine[]]; textOf?: (row: LvLine) => string }) {
  const other = (rows: LvLine[]) => { const texts = new Set(rows.map(textOf)); return (row: LvLine) => !texts.has(textOf(row)); };
  return (
    <div className="lv-two">
      {[[left, right], [right, left]].map(([[title, rows], [, against]]) => <div key={title}><h4>{title}</h4><Code rows={rows} label={title} marked={other(against)} /></div>)}
    </div>
  );
}
function RestoredCard({ unit }: { unit: LvUnit }) {
  return (
    <Card title={T('两条路得到的高层形式')}>
      <TwoCodes left={[routeName('restored'), bodyLines(unit.restored.fn.body, 'high')]} right={[routeName('source'), lvRows(unit, 'high')]} textOf={lvShape} />
      <p className="figure-caption">{T('变量的名字不同，比较的结果也从 u1（boolean）变成了 i32，这些都不标出来。标出来的行，除此以外还有别的不同。')}</p>
    </Card>
  );
}

function keptText(kept: LvKept) {
  if (kept.kind === 'many') return T('第 {#0} 行：{#1} 有 {#2} 种实现，还得查表。', kept.line, kept.method.name, kept.count);
  switch (kept.reason) {
    case 'shape': return T('第 {#0} 行：循环没有写成从头数到尾的样子，里面的检查留着。', kept.line);
    case 'bound': return T('第 {#0} 行：循环的条件不是拿变量和数组的长度比，看不出下标的范围，里面的检查留着。', kept.line);
    case 'step': return T('第 {#0} 行：变量每次不是加 1，这一页不处理，里面的检查留着。', kept.line);
    case 'start': return T('第 {#0} 行：不知道变量从几开始，可能是负数，里面的检查留着。', kept.line);
    case 'writes': return T('第 {#0} 行：循环里又给变量或数组变量赋了值，里面的检查留着。', kept.line);
    case 'index': return T('第 {#0} 行：有的下标不是循环变量，或者换了一个数组，这些检查留着。', kept.line);
  }
}
function BetterCard({ unit }: { unit: LvUnit }) {
  const { fn, notes, kept } = unit.high;
  return (
    <Card title={T('高层优化改了什么')}>
      <ul className="lv-notes">
        {notes.map((note, index) => <li key={index} className="done">{note.kind === 'bounds' ? T('第 {#0} 行：{#1} 一开始就不小于 0，每次加 1，又总是小于 {#2} 的长度，所以 {#2}[{#1}] 不会越界。去掉的检查：{#3}。', note.line, note.index, note.array, note.count) : T('第 {#0} 行：只可能调用 {#1}，不用查表。', note.line, `${note.method.owner.name}.${note.method.name}`)}</li>)}
        {kept.map((item, index) => <li key={`k${index}`}>{keptText(item)}</li>)}
        {notes.length + kept.length === 0 && <li>{T('没有循环里的数组，也没有虚方法的调用。')}</li>}
      </ul>
      {notes.length > 0 && <TwoCodes left={[T('优化以前'), lvRows(unit, 'high')]} right={[T('优化以后'), bodyLines(fn.body, 'high')]} />}
      {notes.some((note) => note.kind === 'bounds') && <p className="figure-caption">{T('array 0 和 arrayassign 0 不再检查下标。')}</p>}
    </Card>
  );
}
function SharedCard({ unit }: { unit: LvUnit }) {
  const before = lvTally(unit.levels.flat.body);
  const after = lvTally(unit.low.fn.body);
  const rows: [string, keyof typeof before][] = [[T('检查'), 'checks'], [T('读内存'), 'reads'], [T('计算'), 'computes'], [T('其余'), 'others']];
  return (
    <Card title={T('低层优化改了什么')}>
      <Scroll label={T('低层优化改了什么')}>
        <table className="loopopt-table"><thead><tr><th>{T('语句的种类')}</th><th>{T('优化以前')}</th><th>{T('优化以后')}</th></tr></thead><tbody>{rows.map(([name, key]) => <tr key={key}><td>{name}</td><td>{before[key]}</td><td>{after[key]}</td></tr>)}</tbody></table>
      </Scroll>
      <Code rows={bodyLines(unit.low.fn.body, 'flat')} label={T('优化以后')} />
      <p className="figure-caption">{T('只在没有标签和跳转的一段里合并。中间写过内存或者调用过方法，读过的值就要重新读；数组的长度不会变，不受影响。')}</p>
    </Card>
  );
}

function CompareCards({ analysis }: { analysis: LvAnalysis }) {
  const { table, runs } = analysis;
  const { prints, why } = runs.high;
  const shape: [string, (outcome: LvAnalysis['runs']['high']) => number][] = [[T('语句'), ({ count }) => count.statements], [T('其中的检查'), ({ count }) => count.checks], [T('读内存'), ({ count }) => count.reads], [T('查表的调用'), ({ count }) => count.indirect]];
  return (
    <>
      <section className="loopopt-card loopopt-equivalence" aria-label={T('在低层执行了多少')}>
        <h3>{T('在低层执行了多少')}</h3>
        <Scroll label={T('在低层执行了多少')}>
          <table className="loopopt-table lv-compare">
            <thead><tr><th>{T('数的是什么')}</th>{LV_MODES.map((mode) => <th key={mode}>{modeName(mode)}</th>)}</tr></thead>
            {LV_ROUTES.map((route) => (
              <tbody key={route}>
                <tr className="group"><th colSpan={LV_MODES.length + 1} scope="rowgroup">{routeName(route)}</th></tr>
                {shape.map(([name, value]) => <tr key={name}><td>{name}</td>{LV_MODES.map((mode) => <td key={mode}>{value(table[route][mode])}</td>)}</tr>)}
              </tbody>
            ))}
          </table>
        </Scroll>
        <p className="figure-caption">{T('整个程序执行一遍的次数，包括 main。高层优化总是先做，然后逐级降低，再做低层优化。')}</p>
      </section>
      <Card title={T('每一次执行的输出')}>
        <p className="lv-prints">{prints.length ? prints.map((text, index) => <code key={index}>{text}</code>) : T('没有输出。')}</p>
        {why && <p>{T('最后抛出异常：')}<code>{why}</code></p>}
        <p className="figure-caption">{analysis.same ? T('四个层次、三条路、四种组合，每一次都相同。') : T('有的执行得到的不同，这是本页的错误。')}</p>
      </Card>
    </>
  );
}

export function LevelsView({ analysis, step }: { analysis: LvAnalysis; step: number }) {
  const [index, setIndex] = useState(analysis.focus);
  const { kind } = analysis.frames[Math.min(step, analysis.frames.length - 1)];
  const unit = analysis.units[index];
  const whole = kind === 'ops' || kind === 'complete';
  return (
    <div className="loopopt-view lcm-view va-view lv-view">
      <div className="loopopt-status lv-status" role="status">
        <strong>{phaseOf(kind)}</strong>
        <span>{whole ? T('整个程序 · 方法 {#0}', analysis.units.length) : unit.name}</span>
      </div>
      {!whole && analysis.units.length > 1 && (
        <label className="lcm-pick">{T('方法')}
          <select value={index} onChange={(event) => setIndex(Number(event.target.value))}>{analysis.units.map(({ name }, at) => <option key={name} value={at}>{name}</option>)}</select>
        </label>
      )}
      <Card title={T('观察这一步')}><p>{lvMessage(analysis, kind, index)}</p></Card>
      {(kind === 'high' || kind === 'flow' || kind === 'memory' || kind === 'flat') && <LevelCards analysis={analysis} unit={unit} level={kind} />}
      {kind === 'line' && <LineCard analysis={analysis} unit={unit} />}
      {kind === 'ops' && <OpsCard analysis={analysis} />}
      {kind === 'bytecode' && <BytecodeCards analysis={analysis} unit={unit} />}
      {kind === 'restored' && <RestoredCard unit={unit} />}
      {kind === 'better' && <BetterCard unit={unit} />}
      {kind === 'shared' && <SharedCard unit={unit} />}
      {kind === 'complete' && <CompareCards analysis={analysis} />}
    </div>
  );
}
