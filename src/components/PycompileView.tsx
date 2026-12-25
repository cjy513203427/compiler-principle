import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  PY_FLAGS, PY_SCOPES, pyArcs, pyBefore, pyBlockName, pyBlockRows, pyDepth, pyFlagNames, pyHasArg, pyHex, pyLines, pyMarksOf, pyMeaning, pyMoves, pyRewritten, pyScopeOf, pyUnitRows, pyValueText,
  type PyAnalysis, type PyBlock, type PyCode, type PyFlag, type PyFrame, type PyReason, type PyRow, type PyUnit, type PyVerdict,
} from '../compiler/pycompile';
import { T } from '../i18n';
import '../styles-loopopt.css';
import '../styles-lcm.css';
import '../styles-variance.css';
import '../styles-pgen.css';
import '../styles-pycompile.css';

function phaseOf(frame: PyFrame) {
  switch (frame.kind) {
    case 'fold': return T('常量折叠');
    case 'mark': return T('① 符号表第一遍');
    case 'scope': return T('② 符号表第二遍');
    case 'blocks': return T('③ 基本块和指令');
    case 'assemble': return T('④ 汇编');
    case 'peep': return T('⑤ 窥孔优化');
    case 'compact': return T('⑥ 去掉 NOP');
    case 'problem': return T('编译报错');
    case 'complete': return T('结果');
  }
}
const typeText = (block: PyBlock) => ({ module: T('模块'), class: T('类'), function: T('函数') })[block.type];
const reasonText = (reason: PyReason) => ({
  global: T('写了 global'), nonlocal: T('写了 nonlocal，外面的函数里有它'), bound: T('在这个块里赋值，或者是参数'), outer: T('这里只使用，外面的函数里有它'),
  known: T('这里只使用，外面的块用 global 声明过'), nowhere: T('这里只使用，外面的函数里都没有'),
})[reason];
const FLAG_COLUMNS: PyFlag[] = ['global', 'local', 'param', 'nonlocal', 'use'];
const flagText = (flag: PyFlag) => ({ global: 'global', local: T('赋值'), param: T('参数'), nonlocal: 'nonlocal', use: T('使用'), freeClass: T('类帮着传') })[flag];
export const Card = ({ title, children }: { title: string; children: ReactNode }) => <section className="loopopt-card" aria-label={title}><h3>{title}</h3>{children}</section>;
export const Scroll = ({ label, children }: { label: string; children: ReactNode }) => <div className="table-scroll" tabIndex={0} aria-label={T('{#0}，可横向滚动', label)}>{children}</div>;

/** The program with the lines of one block marked, and pieces of it underlined. */
function Source({ analysis, block, pieces = [] }: { analysis: PyAnalysis; block?: PyBlock; pieces?: { start: number; end: number }[] }) {
  const { source } = analysis.module;
  const [from, to] = block ? pyLines(analysis, block) : [0, -1];
  let offset = 0;
  const lines = source.trimEnd().split('\n').map((text) => { const start = offset; offset += text.length + 1; return { text, start }; });
  const inner = new Set(block?.children.flatMap((child) => { const [low, high] = pyLines(analysis, child); return Array.from({ length: high - low }, (_, at) => low + 1 + at); }));
  return (
    <Card title={T('程序')}>
      <ol className="py-source" tabIndex={0} aria-label={T('程序，可横向滚动')}>
        {lines.map(({ text, start }, index) => {
          const cuts = [...new Set([0, text.length, ...pieces.flatMap((piece) => [piece.start - start, piece.end - start])])].filter((at) => at >= 0 && at <= text.length).sort((a, b) => a - b);
          const line = index + 1;
          return (
            <li key={index} className={line >= from && line <= to ? (inner.has(line) ? 'inner' : 'in') : undefined}>
              <code>{cuts.slice(0, -1).map((cut, at) => {
                const part = text.slice(cut, cuts[at + 1]);
                return pieces.some((piece) => piece.start - start <= cut && piece.end - start >= cuts[at + 1]) ? <mark key={cut}>{part}</mark> : <span key={cut}>{part}</span>;
              })}</code>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
function BlockTree({ analysis, now }: { analysis: PyAnalysis; now: number }) {
  return (
    <Card title={T('块的树')}>
      <ul className="py-tree">
        {analysis.symbols.blocks.map((block) => (
          <li key={block.id} className={block.id === now ? 'now' : undefined} aria-current={block.id === now ? 'step' : undefined} style={{ paddingLeft: `${8 + pyDepth(block) * 18}px` }}>
            <span>{typeText(block)}</span>{block.type !== 'module' && <>{' '}<code>{block.name}</code></>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

const Bits = ({ flags }: { flags: number }) => <>{FLAG_COLUMNS.map((flag) => <td key={flag} className={flags & PY_FLAGS[flag] ? 'on' : 'off'}>{flags & PY_FLAGS[flag] ? PY_FLAGS[flag] : '·'}</td>)}</>;
const BitHeads = () => <>{FLAG_COLUMNS.map((flag) => <th key={flag}>{flagText(flag)}</th>)}</>;
function MarkCards({ analysis, block }: { analysis: PyAnalysis; block: PyBlock }) {
  const marks = pyMarksOf(analysis.symbols, block.id);
  const last = new Map(marks.map((mark) => [mark.name, mark.after]));
  return (
    <>
      <Card title={T('{#0} 的符号', pyBlockName(block))}>
        <Scroll label={T('符号和标记')}>
          <table className="loopopt-table py-flags">
            <thead><tr><th>{T('名字')}</th><BitHeads /><th>{T('合计')}</th></tr></thead>
            <tbody>
              {[...last].map(([name, flags]) => <tr key={name}><td><code>{name}</code></td><Bits flags={flags} /><td className="sum">{flags}</td></tr>)}
              {!last.size && <tr><td colSpan={7}>{T('没有')}</td></tr>}
            </tbody>
          </table>
        </Scroll>
      </Card>
      {marks.length > 0 && (
        <Card title={T('一个一个记下的标记')}>
          <ol className="py-marks" tabIndex={0} aria-label={T('一个一个记下的标记，可滚动')}>
            {marks.map((mark, index) => <li key={index}><span>{T('第 {#0} 行', mark.line)}</span><code>{mark.name}</code><span>{flagText(mark.flag)}</span><code>{mark.before === mark.after ? mark.after : `${mark.before} → ${mark.after}`}</code></li>)}
          </ol>
        </Card>
      )}
    </>
  );
}
function ScopeCards({ analysis, verdict }: { analysis: PyAnalysis; verdict: PyVerdict }) {
  const block = analysis.symbols.blocks[verdict.block];
  const title = T('{#0} 的符号', pyBlockName(block));
  const rows = verdict.kind === 'names'
    ? verdict.rows.map(({ name, flags, scope, reason }) => ({ name, first: flags, helps: false, scope: scope as number, why: reasonText(reason), sum: flags + scope * 2048, now: false }))
    : verdict.final.map(({ name, flags }) => ({ name, first: block.symbols.get(name) ?? 0, helps: (flags & PY_FLAGS.freeClass) > 0, scope: pyScopeOf(flags) as number, why: '', sum: flags, now: verdict.cells.includes(name) || verdict.passed.includes(name) }));
  const helps = rows.some((row) => row.helps);
  return (
    <Card title={title}>
      <Scroll label={T('作用域')}>
        <table className="loopopt-table py-scopes">
          <thead><tr><th>{T('名字')}</th><th>{T('第一遍')}</th>{helps && <th>{T('类帮着传')}</th>}<th>{T('作用域')}</th><th>{T('合计')}</th>{verdict.kind === 'names' && <th>{T('为什么')}</th>}</tr></thead>
          <tbody>
            {rows.map(({ name, first, helps: passes, scope, why, sum, now }) => (
              <tr key={name} className={now ? 'current' : undefined}>
                <td><code>{name}</code></td><td>{first}</td>{helps && <td>{passes ? PY_FLAGS.freeClass : ''}</td>}<td><ScopeName scope={scope} /></td><td><strong>{sum}</strong></td>{verdict.kind === 'names' && <td>{why}</td>}
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6}>{T('没有')}</td></tr>}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}
const ScopeName = ({ scope }: { scope: number }) => <span className={`py-scope s${scope}`}>{scope} {PY_SCOPES[scope]}</span>;

const ROW = 25;
const LANE = 9;
/** Instructions with their jumps drawn on the left. */
export function Listing({ rows, label, now }: { rows: PyRow[]; label: string; /** The instruction to point at. */ now?: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (box.current && now !== undefined) box.current.scrollTop = now * ROW - box.current.clientHeight / 2 + ROW; }, [now, rows]);
  const arcs = pyArcs(rows);
  const wide = arcs.length ? Math.max(...arcs.map((arc) => arc.lane)) * LANE + 22 : 6;
  const y = (row: number) => row * ROW + ROW / 2;
  const longest = Math.max(...rows.map((row) => row.op?.length ?? 0));
  return (
    <div className="py-listing" ref={box} tabIndex={0} aria-label={T('{#0}，可滚动', label)}>
      <svg width={wide} height={rows.length * ROW} aria-hidden="true">
        {arcs.map(({ from, to, lane }) => {
          const x = wide - 14 - lane * LANE;
          const turn = Math.sign(to - from) * 5;
          return <g key={from}><path d={`M${wide - 2},${y(from)} H${x + 5} Q${x},${y(from)} ${x},${y(from) + turn} V${y(to) - turn} Q${x},${y(to)} ${x + 5},${y(to)} H${wide - 7}`} /><path className="tip" d={`M${wide - 1},${y(to)} l-7,-4 v8 z`} /></g>;
        })}
      </svg>
      <ol>
        {rows.map((row, index) => (row.block !== undefined
          ? <li key={index} className="head"><strong>{T('基本块 {#0}', row.block)}</strong>{row.empty && <small>{T('（空）')}</small>}</li>
          : (
            <li key={index} className={index === now ? 'now' : row.op === 'NOP' ? 'nop' : undefined} aria-current={index === now ? 'step' : undefined}>
              {row.offset !== undefined && <span className={row.reached ? 'offset reached' : 'offset'}>{row.offset}</span>}
              <code className="op" style={{ width: `${longest + 1}ch` }}>{row.op}</code><code className="arg">{row.arg ?? ''}</code><code className="meaning">{row.meaning}</code>
              {row.line !== undefined && <small>{T('第 {#0} 行', row.line)}</small>}
            </li>
          )))}
      </ol>
    </div>
  );
}
const unitText = ({ op, arg }: PyUnit) => (pyHasArg(op) ? `${op} ${arg}` : op);
/** Two versions of the code next to each other, with the changes marked. */
function Compare({ code, before, after, title, heads }: { code: PyCode; before: PyUnit[]; after: { unit: PyUnit; offset?: number }[]; title: string; heads: [string, string] }) {
  const box = useRef<HTMLDivElement>(null);
  const changed = before.map((unit, at) => unit.op !== after[at].unit.op || unit.arg !== after[at].unit.arg);
  const first = changed.indexOf(true);
  useEffect(() => { const row = box.current?.querySelectorAll('tbody tr')[first] as HTMLElement | undefined; if (box.current && row) box.current.scrollTop = row.offsetTop - 90; }, [first, before]);
  const moved = after.some(({ offset }) => offset !== undefined);
  return (
    <Card title={title}>
      <div className="py-compare" ref={box} tabIndex={0} aria-label={T('{#0}，可滚动', title)}>
        <table className="loopopt-table">
          <thead><tr><th>{T('位置')}</th><th>{heads[0]}</th>{moved && <th>{T('新位置')}</th>}<th>{heads[1]}</th></tr></thead>
          <tbody>{before.map((unit, at) => (
            <tr key={at} className={changed[at] ? 'changed' : undefined}>
              <td>{at * 2}</td><td className={unit.op === 'NOP' ? 'nop' : undefined}><code>{unitText(unit)}</code></td>
              {moved && <td>{after[at].offset ?? '—'}</td>}
              <td className={after[at].unit.op === 'NOP' ? 'nop' : undefined}>{moved && after[at].offset === undefined ? T('去掉') : <><code>{unitText(after[at].unit)}</code>{changed[at] && after[at].unit.op === 'LOAD_CONST' && <small> {pyMeaning(code, 'LOAD_CONST', after[at].unit.arg)}</small>}</>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </Card>
  );
}
function CodeCards({ analysis, frame }: { analysis: PyAnalysis; frame: PyFrame & { code: number } }) {
  const code = analysis.codes[frame.code];
  if (frame.kind === 'blocks') return <Card title={T('{#0} 的基本块', code.qualname)}><Listing rows={pyBlockRows(code)} label={T('基本块和指令')} /></Card>;
  if (frame.kind === 'assemble') return <Card title={T('{#0} 的字节码', code.qualname)}><Listing rows={pyUnitRows(code, code.plain, code.plainLines)} label={T('字节码')} /></Card>;
  if (frame.kind === 'peep') {
    const rewrite = code.rewrites[frame.index];
    return <Compare code={code} title={T('{#0}：第 {#1} / {#2} 处', code.qualname, frame.index + 1, code.rewrites.length)} heads={[T('改以前'), T('改以后')]} before={pyBefore(code, frame.index)} after={rewrite.after.map((unit) => ({ unit }))} />;
  }
  const units = pyRewritten(code);
  const moves = pyMoves(units);
  return <Compare code={code} title={T('{#0} 的指令往前挪', code.qualname)} heads={[T('有 NOP'), T('去掉以后')]} before={units} after={units.map((unit, at) => (moves[at] === undefined ? { unit } : { unit: code.code[moves[at]!], offset: moves[at]! * 2 }))} />;
}
function ResultCards({ analysis }: { analysis: PyAnalysis }) {
  const { codes, focus } = analysis;
  const [picked, setPicked] = useState(focus);
  const code = codes[Math.min(picked, codes.length - 1)];
  const list = (items: string[]) => (items.length ? `(${items.join(', ')}${items.length === 1 ? ',' : ''})` : '()');
  const fields: [string, string][] = [
    ['co_name', code.name], ['co_argcount', String(code.argcount)], ['co_consts', list(code.consts.map(pyValueText))], ['co_names', list(code.names)], ['co_varnames', list(code.varnames)],
    ['co_cellvars', list(code.cellvars)], ['co_freevars', list(code.freevars)], ['co_stacksize', String(code.stackSize)], ['co_flags', `${code.flags} ${pyFlagNames(code.flags)}`], ['co_code', pyHex(code.code)],
  ];
  return (
    <>
      <Card title={T('代码对象')}>
        <Scroll label={T('代码对象')}>
          <table className="loopopt-table">
            <thead><tr><th>{T('名字')}</th><th>{T('基本块')}</th><th>{T('优化前的指令')}</th><th>{T('优化后的指令')}</th><th>{T('栈最高')}</th></tr></thead>
            <tbody>{codes.map((item, index) => <tr key={index} className={item === code ? 'current' : undefined}><td><code>{item.qualname}</code></td><td>{item.order.length}</td><td>{item.plain.length}</td><td>{item.code.length}</td><td>{item.stackSize}</td></tr>)}</tbody>
          </table>
        </Scroll>
      </Card>
      <label className="lcm-pick">{T('代码对象')}
        <select value={codes.indexOf(code)} onChange={(event) => setPicked(Number(event.target.value))}>{codes.map((item, index) => <option key={index} value={index}>{item.qualname}</option>)}</select>
      </label>
      <div className="pg-two">
        <Card title={T('{#0} 的字节码', code.qualname)}><Listing rows={pyUnitRows(code, code.code, code.lines)} label={T('字节码')} /></Card>
        <Card title={T('{#0} 的各个字段', code.qualname)}>
          <dl className="py-fields">{fields.map(([name, value]) => <div key={name}><dt><code>{name}</code></dt><dd><code>{value}</code></dd></div>)}</dl>
        </Card>
      </div>
    </>
  );
}

export function PycompileView({ analysis, step }: { analysis: PyAnalysis; step: number }) {
  const { frames, symbols, codes, folded, problem } = analysis;
  const frame = frames[Math.min(step, frames.length - 1)];
  const { kind } = frame;
  const block = kind === 'mark' ? symbols.blocks[frame.block] : kind === 'scope' ? symbols.blocks[symbols.verdicts[frame.verdict].block] : undefined;
  return (
    <div className="loopopt-view lcm-view va-view pg-view py-view">
      <div className={`loopopt-status pg-status${kind === 'problem' ? ' failed' : ''}`} role="status">
        <strong>{phaseOf(frame)}</strong>
        <span>{block ? `${typeText(block)}${block.type === 'module' ? '' : ` ${block.name}`}` : 'code' in frame ? codes[frame.code].qualname : T('块：{#0}', symbols.blocks.length)}</span>
      </div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {kind === 'fold' && (
        <>
          <Source analysis={analysis} pieces={folded} />
          <Card title={T('算出来的常量')}>
            <Scroll label={T('算出来的常量')}>
              <table className="loopopt-table py-folded">
                <thead><tr><th>{T('行')}</th><th>{T('写的是')}</th><th>{T('变成')}</th></tr></thead>
                <tbody>{folded.map(({ line, start, end, result }, index) => <tr key={index}><td>{line}</td><td><code>{analysis.module.source.slice(start, end)}</code></td><td><code>{result}</code></td></tr>)}</tbody>
              </table>
            </Scroll>
          </Card>
        </>
      )}
      {block && <div className="pg-two"><Source analysis={analysis} block={block} /><BlockTree analysis={analysis} now={block.id} /></div>}
      {kind === 'mark' && <MarkCards analysis={analysis} block={block!} />}
      {kind === 'scope' && <ScopeCards analysis={analysis} verdict={symbols.verdicts[frame.verdict]} />}
      {kind === 'problem' && <Source analysis={analysis} pieces={[problem!]} />}
      {'code' in frame && <CodeCards key={`${kind} ${frame.code}`} analysis={analysis} frame={frame} />}
      {kind === 'complete' && <ResultCards analysis={analysis} />}
    </div>
  );
}
