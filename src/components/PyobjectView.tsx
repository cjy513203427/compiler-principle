import { useEffect, useRef, useState } from 'react';
import { pyUnitRows, type PyRow } from '../compiler/pycompile';
import type { PyHolder, PyObjectAnalysis, PyObjectFrame, PyThing, PyTry } from '../compiler/pyobject';
import { T } from '../i18n';
import { Card, Listing, Scroll } from './PycompileView';
import '../styles-pyobject.css';

function phaseOf(moment: PyObjectFrame['moment']) {
  switch (moment) {
    case 'start': return T('开始');
    case 'op': return T('执行一条指令');
    case 'lookup': return T('准备调用');
    case 'enter': return T('新的栈帧');
    case 'new': return T('① 造对象');
    case 'init': return T('② 初始化');
    case 'raise': return T('抛出异常');
    case 'stop': return T('停在这里');
    case 'end': return T('执行完了');
  }
}

/** The program with the current line marked. */
function Program({ source, line, failed }: { source: string; line?: number; failed: boolean }) {
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => { const row = line === undefined ? undefined : box.current?.children[line - 1] as HTMLElement | undefined; if (box.current && row) box.current.scrollTop = row.offsetTop - box.current.clientHeight / 2; }, [line]);
  return (
    <Card title={T('程序')}>
      <ol className="py-source po-source" ref={box} tabIndex={0} aria-label={T('程序，可横向滚动')}>
        {source.trimEnd().split('\n').map((text, index) => <li key={index} className={index + 1 === line ? (failed ? 'in failed' : 'in') : undefined} aria-current={index + 1 === line ? 'step' : undefined}><code>{text}</code></li>)}
      </ol>
    </Card>
  );
}
const Value = ({ value, tag }: { value: string; tag: string }) => <><code>{value}</code>{tag && <small className="po-tag">{tag}</small>}</>;
/** The frames, the one being run on top. */
function Frames({ frame }: { frame: PyObjectFrame }) {
  const scopes = [...frame.scopes].reverse();
  return (
    <Card title={T('栈帧')}>
      {scopes.map(({ name, variables, stack }, index) => (
        <section key={scopes.length - index} className={index ? 'po-frame' : 'po-frame now'} aria-label={T('栈帧 {#0}', name)}>
          <h4>{name}</h4>
          <dl>
            <div><dt>{T('名字')}</dt><dd>{variables.length ? variables.map((item) => <span key={item.name} className="po-var"><code>{item.name}</code> → <Value {...item} /></span>) : '—'}</dd></div>
            <div><dt>{T('操作数栈')}</dt><dd>{stack.length ? stack.map((item, at) => <span key={at} className="po-cell"><Value {...item} /></span>) : '—'}</dd></div>
          </dl>
        </section>
      ))}
      {!scopes.length && <p>{T('没有')}</p>}
    </Card>
  );
}
function Tries({ tries }: { tries: PyTry[] }) {
  return (
    <Card title={T('找函数的过程')}>
      <Scroll label={T('找函数的过程')}>
        <table className="loopopt-table po-tries">
          <thead><tr><th>{T('在哪里找')}</th><th>{T('找什么')}</th><th>{T('找到的函数')}</th><th>{T('结果')}</th></tr></thead>
          <tbody>{tries.map(({ where, what, found, result, state }, index) => <tr key={index} className={state}><td><code>{where}</code></td><td><code>{what}</code></td><td>{found === '—' ? T('没有') : <code>{found}</code>}</td><td>{result ? <code>{result}</code> : '—'}</td></tr>)}</tbody>
        </table>
      </Scroll>
    </Card>
  );
}
const holderText = ({ who, times }: PyHolder) => (times > 1 ? `${who} ×${times}` : who);
function Things({ things, label }: { things: PyThing[]; label: string }) {
  return (
    <Scroll label={label}>
      <table className="loopopt-table po-things">
        <thead><tr><th>{T('编号')}</th><th>{T('类型')}</th><th>{T('里面')}</th><th>{T('计数')}</th><th>{T('谁指着它')}</th><th>{T('字节')}</th></tr></thead>
        <tbody>{things.map((thing) => (
          <tr key={thing.id} className={thing.lost ? 'lost' : thing.count !== undefined && thing.count !== thing.was ? 'changed' : undefined}>
            <td>{thing.tag || '—'}</td><td><code>{thing.type}</code></td><td><code>{thing.inside || '—'}</code></td>
            <td>{thing.count === undefined ? T('共用') : <>{thing.was !== undefined && thing.was !== thing.count && <>{thing.was} → </>}<strong>{thing.count}</strong></>}</td>
            <td>{thing.holders.map((holder, index) => <span key={index} className="po-holder">{holderText(holder)}</span>)}{thing.lost && <em>{T('没有名字能走到它')}</em>}</td><td>{thing.size}</td>
          </tr>
        ))}</tbody>
      </table>
    </Scroll>
  );
}
function Heap({ frame }: { frame: PyObjectFrame }) {
  const { things, more } = frame;
  const [data, code] = [things.filter(({ type }) => type !== 'type' && type !== 'function'), things.filter(({ type }) => type === 'type' || type === 'function')];
  const drawn = data.filter(({ fields }) => fields);
  const [picked, setPicked] = useState<number>();
  const thing = drawn.find(({ id }) => id === picked) ?? drawn[0];
  return (
    <>
      <Card title={T('堆上的对象')}>
        {data.length ? <Things things={data} label={T('堆上的对象')} /> : <p>{T('现在还没有数据对象。')}</p>}
        {code.length > 0 && <details className="po-more"><summary>{T('函数和类也是对象：{#0}', code.length)}</summary><Things things={code} label={T('函数和类')} /></details>}
        {more > 0 && <p className="po-note">{T('没有列出来的对象：{#0}', more)}</p>}
      </Card>
      {thing && (
        <Card title={T('对象在内存里的样子')}>
          <label className="lcm-pick">{T('看哪个对象')}
            <select value={thing.id} onChange={(event) => setPicked(Number(event.target.value))}>{drawn.map((item) => <option key={item.id} value={item.id}>{[item.tag, item.type, item.inside.length > 30 ? `${item.inside.slice(0, 29)}…` : item.inside].filter(Boolean).join(' ')}</option>)}</select>
          </label>
          <Memory thing={thing} />
        </Card>
      )}
    </>
  );
}
function Memory({ thing }: { thing: PyThing }) {
  let at = 0;
  const rows = thing.fields!.map((field) => { const offset = field.before ? -field.bytes : field.apart ? undefined : at; if (!field.before && !field.apart) at += field.bytes; return { ...field, offset }; });
  return (
    <>
      <Scroll label={T('对象在内存里的样子')}>
        <table className="loopopt-table po-memory">
          <thead><tr><th>{T('偏移')}</th><th>{T('字节')}</th><th>{T('字段')}</th><th>{T('内容')}</th></tr></thead>
          <tbody>{rows.map(({ name, bytes, value, offset, apart, before }, index) => (
            <tr key={index} className={apart ? 'apart' : before ? 'before' : name === 'ob_refcnt' || name === 'ob_type' ? 'head' : undefined}><td>{offset ?? T('另一块')}</td><td>{bytes}</td><td><code>{name}</code></td><td>{value ? <code>{value}</code> : name === 'ob_refcnt' ? T('共用') : '—'}</td></tr>
          ))}</tbody>
        </table>
      </Scroll>
      <p className="po-note">{T('合计 {#0} 字节，和 sys.getsizeof 说的一样。', thing.size)}</p>
    </>
  );
}
function Types({ analysis }: { analysis: PyObjectAnalysis }) {
  const { types, columns } = analysis;
  const shown = columns.map((_, at) => types.some(({ slots }) => slots[at]));
  return (
    <>
      <Card title={T('类型和基类')}>
        <Scroll label={T('类型和基类')}>
          <table className="loopopt-table po-types">
            <thead><tr><th>{T('类型对象')}</th><th>{T('它自己的类型')}</th><th>{T('基类')}</th><th>{T('查找顺序')}</th><th>{T('自己定义的特殊方法')}</th></tr></thead>
            <tbody>{types.map(({ name, user, meta, base, mro, own }, index) => <tr key={index} className={user ? 'user' : undefined}><td><code>{name}</code></td><td><code>{meta}</code></td><td>{base ? <code>{base}</code> : '—'}</td><td><code>{mro.join(' → ')}</code></td><td>{own.length ? <code>{own.join(' ')}</code> : '—'}</td></tr>)}</tbody>
          </table>
        </Scroll>
      </Card>
      <Card title={T('槽里的函数')}>
        <Scroll label={T('槽里的函数')}>
          <table className="loopopt-table po-types">
            <thead><tr><th>{T('类型对象')}</th>{columns.map((name, at) => shown[at] && <th key={name}><code>{name}</code></th>)}</tr></thead>
            <tbody>{types.filter(({ user, slots }) => user || slots.some(Boolean)).map(({ name, user, slots }, index) => <tr key={index} className={user ? 'user' : undefined}><td><code>{name}</code></td>{slots.map((slot, at) => shown[at] && <td key={at}>{slot ? <code>{slot}</code> : '—'}</td>)}</tr>)}</tbody>
          </table>
        </Scroll>
      </Card>
    </>
  );
}
const listings = new WeakMap<PyObjectAnalysis, Map<number, PyRow[]>>();
/** The rows of one code object stay the same array from step to step. */
function rowsOf(analysis: PyObjectAnalysis, index: number): PyRow[] {
  let known = listings.get(analysis);
  if (!known) listings.set(analysis, known = new Map());
  let rows = known.get(index);
  if (!rows) { const code = analysis.codes[index]; known.set(index, rows = pyUnitRows(code, code.code, code.lines)); }
  return rows;
}

export function PyobjectView({ analysis, step }: { analysis: PyObjectAnalysis; step: number }) {
  const { frames, codes, module, error, cut } = analysis;
  const frame = frames[Math.min(step, frames.length - 1)];
  const { moment, line, freed, output, tries } = frame;
  const code = codes[frame.code];
  const failed = moment === 'raise' || (moment === 'end' && error !== undefined);
  const over = moment === 'end' || moment === 'stop';
  return (
    <div className="loopopt-view lcm-view va-view pg-view py-view po-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status">
        <strong>{failed && over ? T('因为异常停下') : phaseOf(moment)}</strong>
        <span>{moment === 'op' ? <code>{code.code[frame.at!].op}</code> : over ? T('指令：{#0}', analysis.steps) : line !== undefined && T('第 {#0} 行', line)}</span>
      </div>
      <Card title={T('观察这一步')}>
        <p>{frame.message}</p>
        {freed.length > 0 && <p className="po-freed">{T('引用计数到 0，马上释放：')}{freed.map((item, index) => <code key={index}>{item}</code>)}</p>}
        {over && cut && <p>{T('步骤太多，中间的没有一步一步列出来；输出和结果仍然是整个程序的。')}</p>}
      </Card>
      {tries.length > 0 && <Tries tries={tries} />}
      {over && error && <Card title={T('报错信息')}><pre className="po-output failed">{`${error.kind}: ${error.text}`}</pre></Card>}
      {(over || output) && <Card title={T('输出')}>{output ? <pre className="po-output" tabIndex={0} aria-label={T('输出')}>{output}</pre> : <p>{T('没有输出')}</p>}</Card>}
      <div className="pg-two">
        <Program source={module.source} line={line ?? (over ? error?.line : undefined)} failed={failed} />
        {over ? null : <Card title={T('{#0} 的字节码', code.qualname)}><Listing rows={rowsOf(analysis, frame.code)} label={T('字节码')} now={frame.at} /></Card>}
      </div>
      {!over && <Frames frame={frame} />}
      <Heap frame={frame} />
      {over && <Types analysis={analysis} />}
    </div>
  );
}
