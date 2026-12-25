import {
  copiesOf, countCopies, errorText, lineOf,
  type ExAnalysis, type ExCode, type ExCost, type ExFrame, type ExRow,
} from '../compiler/exceptions';
import { instrText } from '../compiler/javacode';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import { Listing } from './SymtabView';
import '../styles-exceptions.css';

function phaseOf(frame: ExFrame) {
  switch (frame.phase) {
    case 'check': return T('第一步：检查每个异常有没有人管');
    case 'code': return T('第二步：生成字节码和异常表');
    case 'run': return T('第三步：执行');
    case 'compare': return T('第四步：比较三种做法');
  }
}

/* ----------------------------------------------------------------- check */

function Types({ title, types, empty }: { title: string; types: string[]; empty: string }) {
  return (
    <div>
      <dt>{title}</dt>
      <dd>{types.length ? types.map((type) => <code key={type}>{type}</code>) : <span>{empty}</span>}</dd>
    </div>
  );
}
function Sets({ frame }: { frame: ExFrame }) {
  const { check } = frame;
  if (!check) return null;
  return (
    <Card title={T('方法 {#0} 里的受检异常', check.method)}>
      <dl className="ex-sets">
        <Types title={T('外面有人接')} types={check.caught} empty={T('没有')} />
        <Types title={T('到这里为止可能抛出')} types={check.thrown} empty={T('没有')} />
        <Types title={T('还没有人管')} types={check.open} empty={T('没有')} />
      </dl>
    </Card>
  );
}
function Errors({ analysis, step }: { analysis: ExAnalysis; step: number }) {
  const seen = analysis.frames.slice(0, step + 1).flatMap((frame) => frame.errors);
  if (!seen.length) return null;
  return (
    <Card title={T('编译器到这一步说过的话')}>
      <ul className="sy-errors">
        {seen.map((error, index) => <li key={index}><b>{T('第 {#0} 行', lineOf(analysis.source, error.start))}</b> {errorText(error)}</li>)}
      </ul>
    </Card>
  );
}

/* -------------------------------------------------------------- bytecode */

const typeText = (row: ExRow) => row.type || T('任何');
function Code({ analysis, code, frame }: { analysis: ExAnalysis; code: ExCode; frame: ExFrame }) {
  const { copy, run } = frame;
  const now = run?.kind === 'lookup' ? run.lookup.pc : run?.calls.at(-1)?.pc;
  const landing = run?.kind === 'lookup' && run.lookup.found !== undefined ? code.table[run.lookup.found].handler : undefined;
  const last = (pc: number) => code.copies.filter((one) => pc >= one.from && pc < one.to).sort((a, b) => b.depth - a.depth)[0];
  return (
    <Scroll label={T('方法 {#0} 的字节码', code.name)}>
      <table className="loopopt-table ex-code">
        <thead><tr><th>{T('位置')}</th><th>{T('指令')}</th><th>{T('源程序的行')}</th><th>{T('归异常表哪几行管')}</th><th>{T('哪一份 finally')}</th></tr></thead>
        <tbody>
          {code.code.map((instr) => {
            const own = last(instr.pc);
            const rows = code.table.flatMap((row, index) => (instr.pc >= row.from && instr.pc < row.to ? [index + 1] : []));
            const tone = [instr.pc === now && 'now', instr.pc === landing && 'landing', copy && instr.pc >= copy.from && instr.pc < copy.to && 'copy'].filter(Boolean).join(' ');
            return (
              <tr key={instr.pc} className={tone || undefined}>
                <td>{instr.pc}</td>
                <td><code>{instrText(instr)}</code></td>
                <td>{instr.line}</td>
                <td>{rows.length ? rows.join(', ') : '–'}</td>
                <td>{own ? T('第 {#0} 行，第 {#1} 份', lineOf(analysis.source, own.of.last!.start), copiesOf(code, own).indexOf(own) + 1) : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Scroll>
  );
}
function Table({ analysis, code, frame }: { analysis: ExAnalysis; code: ExCode; frame: ExFrame }) {
  if (!code.table.length) return <p>{T('异常表是空的。')}</p>;
  const lookup = frame.run?.kind === 'lookup' ? frame.run.lookup : undefined;
  const verdict = (index: number) => {
    const row = lookup?.rows[index];
    return !row ? T('没有看') : row.fits ? T('合适') : row.covers ? T('类型不合') : T('不在范围里');
  };
  return (
    <Scroll label={T('方法 {#0} 的异常表', code.name)}>
      <table className="loopopt-table ex-table">
        <thead><tr><th>{T('表的第几行')}</th><th>{T('从')}</th><th>{T('到（不含）')}</th><th>{T('跳到')}</th><th>{T('类型')}</th><th>{T('哪个 try')}</th>{lookup && <th>{T('比较的结果')}</th>}</tr></thead>
        <tbody>
          {code.table.map((row, index) => (
            <tr key={index} className={lookup?.found === index ? 'landing' : frame.rows ? 'copy' : undefined}>
              <td>{index + 1}</td><td>{row.from}</td><td>{row.to}</td><td>{row.handler}</td>
              <td>{row.type ? <code>{row.type}</code> : typeText(row)}</td>
              <td>{T('第 {#0} 行', lineOf(analysis.source, row.of.start))}</td>
              {lookup && <td>{verdict(index)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}
function Method({ analysis, frame }: { analysis: ExAnalysis; frame: ExFrame }) {
  const code = analysis.codes?.get(frame.method ?? '');
  if (!code || (frame.phase !== 'code' && frame.phase !== 'run')) return null;
  return (
    <Card title={T('方法 {#0} 的字节码和异常表', code.name)}>
      <div className="ex-method">
        <div><h4>{T('字节码')}</h4><Code analysis={analysis} code={code} frame={frame} /></div>
        <div><h4>{T('异常表')}</h4><Table analysis={analysis} code={code} frame={frame} /></div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------- run */

function Machine({ analysis, frame }: { analysis: ExAnalysis; frame: ExFrame }) {
  const { run } = analysis;
  const event = frame.run;
  if (!run || !event) return null;
  const output = run.output.slice(0, event.output);
  const thrown = 'thrown' in event ? event.thrown : undefined;
  return (
    <Card title={T('虚拟机')}>
      <div className="ex-machine">
        <div>
          <h4>{T('还没返回的调用')}</h4>
          {event.calls.length
            ? <ol className="ex-calls">{event.calls.map((call, index) => <li key={index} className={index === event.calls.length - 1 ? 'now' : undefined}><code>{call.method}</code> {T('停在 {#0} 号指令', call.pc)}</li>)}</ol>
            : <p>{T('没有了')}</p>}
        </div>
        <div>
          <h4>{T('输出')}</h4>
          <pre className="ex-output">{output.length ? output.join('\n') : T('还没有输出')}</pre>
        </div>
        {thrown && (
          <div>
            <h4>{T('异常 {#0} 的栈轨迹', `${thrown.type} #${thrown.id}`)}</h4>
            <pre className="ex-output">{thrown.trace.map(({ method, line }) => `at ${method}:${line}`).join('\n')}</pre>
          </div>
        )}
      </div>
    </Card>
  );
}

/* --------------------------------------------------------------- compare */

const wayName = (way: ExCost['way']) => ({ table: T('异常表：出了事才查'), register: T('进入 try 时登记，离开时注销'), result: T('用返回值报告，每次调用以后检查') })[way];
function Compare({ analysis }: { analysis: ExAnalysis }) {
  const { codes, costs, run } = analysis;
  if (!codes || !costs || !run) return null;
  const copies = countCopies(analysis.source, codes);
  const rows = [...codes.values()].reduce((sum, code) => sum + code.table.length, 0);
  return (
    <>
      <Card title={T('为了异常多做的事')}>
        <Scroll label={T('为了异常多做的事')}>
          <table className="loopopt-table sy-summary">
            <thead><tr><th>{T('做法')}</th><th>{T('没出事也要做')}</th><th>{T('抛出以后才做')}</th><th>{T('合计')}</th></tr></thead>
            <tbody>{costs.map((cost) => <tr key={cost.way}><th scope="row">{wayName(cost.way)}</th><td>{cost.normal}</td><td>{cost.thrown}</td><td>{cost.normal + cost.thrown}</td></tr>)}</tbody>
          </table>
        </Scroll>
        <p>{T('数的是次数，不是时间：比较异常表的一行、退出一层调用、登记或注销一次、检查一次返回值，都算一次。异常表另外占地方：每行 8 个字节，这个程序一共 {#0} 个字节。', rows * 8)}</p>
      </Card>
      {copies.length > 0 && (
        <Card title={T('每个 finally 写了几份')}>
          <Scroll label={T('每个 finally 写了几份')}>
            <table className="loopopt-table">
              <thead><tr><th>{T('在哪个方法')}</th><th>{T('源程序的行')}</th><th>{T('份数')}</th><th>{T('一份的字节数')}</th><th>{T('全部的字节数')}</th></tr></thead>
              <tbody>{copies.map((one) => <tr key={`${one.method} ${one.line}`}><td><code>{one.method}</code></td><td>{one.line}</td><td>{one.count}</td><td>{one.single}</td><td>{one.bytes}</td></tr>)}</tbody>
            </table>
          </Scroll>
        </Card>
      )}
      <Card title={T('输出')}>
        <pre className="ex-output">{run.output.length ? run.output.join('\n') : T('还没有输出')}</pre>
        {run.uncaught && <p>{T('没有人接住的异常：{#0}', run.uncaught.type)}</p>}
      </Card>
    </>
  );
}

export function ExceptionsView({ analysis, step }: { analysis: ExAnalysis; step: number }) {
  const { frames } = analysis;
  const frame = frames[Math.min(step, frames.length - 1)];
  const lookup = frame.run?.kind === 'lookup' ? frame.run.lookup : undefined;
  const failed = frame.errors.some((error) => !error.warning);
  return (
    <div className="loopopt-view lcm-view pg-view sy-view ex-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong>{lookup && <span>{lookup.found === undefined ? T('这一层没有人接') : T('找到了')}</span>}</div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {frame.phase === 'compare' && <Compare analysis={analysis} />}
      <Sets frame={frame} />
      <Machine analysis={analysis} frame={frame} />
      <Method analysis={analysis} frame={frame} />
      <Card title={T('程序')}><Listing source={analysis.source} pieces={frame.span ? [{ ...frame.span, file: 0, tone: failed ? 'error' : 'use' }] : []} title={T('程序')} /></Card>
      <Errors analysis={analysis} step={step} />
    </div>
  );
}
