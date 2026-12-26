import type { ReactNode } from 'react';
import {
  bytesText, codeOf, functionAt, given, hex, isListed, objectAt, objectName, registerName, relocText, stackAt, wanted,
  type AsmObject, type CodeRow, type LkAnalysis, type LkFrame, type StackSlot,
} from '../compiler/linking';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-linking.css';

function phaseOf(frame: LkFrame) {
  switch (frame.phase) {
    case 'assemble': return T('第一步：汇编，每个文件变成机器码');
    case 'resolve': return T('第二步：链接，找齐所有名字');
    case 'layout': return T('第三步：链接，给每一段定地址');
    case 'patch': return T('第四步：链接，把空着的地方填上');
    case 'load': return T('第五步：系统建立进程');
    case 'run': return T('第六步：执行');
    case 'sum': return T('第七步：回头看');
  }
}

/* ----------------------------------------------------------------- bytes */

const SHOWN = 8;
function Bytes({ row }: { row: CodeRow }) {
  if (row.piece.section === '.bss') return <span>{T('{#0} 个 0，文件里不存', row.piece.bytes.length)}</span>;
  const parts: ReactNode[] = [];
  const list = row.bytes.slice(0, SHOWN);
  for (let at = 0; at < list.length;) {
    let to = at + 1;
    while (to < list.length && list[to].open === list[at].open && list[to].filled === list[at].filled) to++;
    const words = bytesText(list.slice(at, to).map((one) => one.value));
    parts.push(list[at].open ? <mark key={at} className="open">{words}</mark> : list[at].filled ? <mark key={at} className="filled">{words}</mark> : <span key={at}>{words}</span>, ' ');
    at = to;
  }
  return <code>{parts}{row.bytes.length > SHOWN && '…'}</code>;
}
function Code({ analysis, object, frame }: { analysis: LkAnalysis; object: AsmObject; frame: LkFrame }) {
  const sections = codeOf(analysis, object, frame);
  const linked = frame.sections > 0;
  const title = T('{#0} 的内容', objectName(object));
  const rows = sections.flatMap((one) => one.rows).filter((row) => row.done);
  const open = rows.some((row) => row.bytes.some((one) => one.open));
  const filled = rows.some((row) => row.bytes.some((one) => one.filled));
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table lk-code">
          <thead><tr><th>{linked ? T('地址') : T('段内位置')}</th><th>{T('字节')}</th><th>{T('原来的一行')}</th></tr></thead>
          {sections.map(({ section, rows: lines }) => (
            <tbody key={section}>
              <tr className="lk-section"><th colSpan={3} scope="rowgroup">{section}</th></tr>
              {lines.map((row) => {
                const label = row.piece.statement.kind === 'label';
                return (
                  <tr key={row.piece.statement.start} className={[row.now && 'now', label && 'label', !row.done && 'later'].filter(Boolean).join(' ') || undefined}>
                    <td><code>{linked ? hex(row.address) : row.address}</code></td>
                    <td>{!label && row.done && <Bytes row={row} />}</td>
                    <td><code>{row.text}</code></td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </Scroll>
      {(open || filled) && (
        <p className="sy-legend">
          {open && <span><mark className="open">00 00</mark> {T('等链接器来填')}</span>}
          {filled && <span><mark className="filled">00 00</mark> {T('链接器填上的')}</span>}
        </p>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------- object file */

function Tables({ object, frame }: { object: AsmObject; frame: LkFrame }) {
  const upto = frame.pieces ?? object.pieces.length;
  const relocs = object.pieces.slice(0, upto).flatMap((piece) => piece.relocs.map((reloc) => ({ reloc, section: piece.section })));
  const finished = upto === object.pieces.length;
  const symbols = [...object.symbols.values()].filter(isListed);
  const [relocTitle, symbolTitle] = [T('{#0}.o 的重定位表', object.name), T('{#0}.o 的符号表', object.name)];
  return (
    <>
      {relocs.length > 0 && (
        <Card title={relocTitle}>
          <Scroll label={relocTitle}>
            <table className="loopopt-table lk-wide">
              <thead><tr><th>{T('在哪里')}</th><th>{T('类型')}</th><th>{T('要填什么')}</th></tr></thead>
              <tbody>{relocs.map(({ reloc, section }) => <tr key={`${section} ${reloc.offset}`} className={frame.spans.includes(reloc.statement) ? 'now' : undefined}><td><code>{section} + {reloc.offset}</code></td><td><code>{reloc.type}</code></td><td><code>{relocText(reloc)}</code></td></tr>)}</tbody>
            </table>
          </Scroll>
        </Card>
      )}
      {finished && symbols.length > 0 && (
        <Card title={symbolTitle}>
          <Scroll label={symbolTitle}>
            <table className="loopopt-table">
              <thead><tr><th>{T('名字')}</th><th>{T('在哪里')}</th><th>{T('谁能用')}</th></tr></thead>
              <tbody>
                {symbols.map((symbol) => (
                  <tr key={symbol.name} className={symbol.section ? undefined : 'open'}>
                    <td><code>{symbol.name}</code></td>
                    <td>{!symbol.section ? T('没有定义') : symbol.section === 'number' ? T('就是数 {#0}', String(symbol.value)) : <code>{symbol.section} + {String(symbol.value)}</code>}</td>
                    <td>{!symbol.section ? T('要别的文件给出') : symbol.global ? T('所有文件') : T('只有这个文件')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        </Card>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- linker */

function Files({ analysis, frame }: { analysis: LkAnalysis; frame: LkFrame }) {
  const { objects, linked } = analysis;
  const picks = linked.picks.slice(0, frame.picks);
  const last = picks.at(-1);
  const now = last && !frame.failed ? (last.kind === 'take' ? [last.object] : last.objects) : [];
  const taken = new Map(picks.flatMap((pick) => (pick.kind === 'take' ? [[pick.object, pick.because] as const] : [])));
  const skipped = new Set(picks.flatMap((pick) => (pick.kind === 'skip' ? pick.objects : [])));
  const missing = last ? last.missing : ['_start'];
  return (
    <Card title={T('命令行上的文件')}>
      <Scroll label={T('命令行上的文件')}>
        <table className="loopopt-table lk-files">
          <thead><tr><th>{T('文件')}</th><th>{T('给出的名字')}</th><th>{T('用到别处的名字')}</th><th>{T('放不放进来')}</th></tr></thead>
          <tbody>
            {objects.map((object) => (
              <tr key={object.name} className={[now.includes(object) && 'now', skipped.has(object) && 'later'].filter(Boolean).join(' ') || undefined}>
                <th scope="row"><code>{objectName(object)}</code></th>
                <td><code>{given(object).join(', ') || '–'}</code></td>
                <td><code>{wanted(object).join(', ') || '–'}</code></td>
                <td>{taken.has(object) ? (taken.get(object) ? T('放，因为缺 {#0}', taken.get(object)!) : T('放')) : skipped.has(object) ? T('不放') : T('还没看到')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="lk-missing"><b>{T('还缺的名字')}</b> {missing.length ? missing.map((name) => <code key={name}>{name}</code>) : T('没有了')}</p>
    </Card>
  );
}
function Layout({ analysis, frame }: { analysis: LkAnalysis; frame: LkFrame }) {
  const sections = analysis.linked.sections.slice(0, frame.sections);
  return (
    <Card title={T('可执行文件的布局')}>
      <Scroll label={T('可执行文件的布局')}>
        <table className="loopopt-table lk-wide">
          <thead><tr><th>{T('从哪里开始')}</th><th>{T('字节数')}</th><th>{T('来自')}</th></tr></thead>
          {sections.map((section, index) => (
            <tbody key={section.name}>
              <tr className={`lk-section${frame.phase === 'layout' && index === sections.length - 1 ? ' now' : ''}`}><th scope="rowgroup"><code>{hex(section.address)}</code></th><td>{section.size}</td><td><code>{section.name}</code></td></tr>
              {section.parts.filter((part) => part.size).map((part) => <tr key={part.object.name}><td><code>{hex(part.address)}</code></td><td>{part.size}</td><td><code>{objectName(part.object)}</code></td></tr>)}
            </tbody>
          ))}
        </table>
      </Scroll>
    </Card>
  );
}
function Patches({ analysis, frame }: { analysis: LkAnalysis; frame: LkFrame }) {
  const patches = analysis.linked.patches.slice(0, frame.patches);
  if (!patches.length) return null;
  return (
    <Card title={T('已经填好的地方')}>
      <Scroll label={T('已经填好的地方')}>
        <table className="loopopt-table lk-wide">
          <thead><tr><th>{T('地址')}</th><th>{T('要填什么')}</th><th>{T('怎样算')}</th><th>{T('结果')}</th></tr></thead>
          <tbody>
            {patches.map((patch, index) => (
              <tr key={patch.place} className={frame.phase === 'patch' && index === patches.length - 1 ? 'now' : undefined}>
                <td><code>{hex(patch.place)}</code></td>
                <td><code>{relocText(patch.reloc)}</code></td>
                <td>{patch.relative ? T('目标减去这里') : T('目标的地址')}</td>
                <td><code>{patch.relative ? String(patch.value) : hex(BigInt.asUintN(64, patch.value))}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}

/* --------------------------------------------------------------- process */

const regionName = (name: string) => ({ code: T('代码'), constants: T('常数'), variables: T('变量'), stack: T('栈') })[name];
function Memory({ analysis }: { analysis: LkAnalysis }) {
  return (
    <Card title={T('进程的内存')}>
      <Scroll label={T('进程的内存')}>
        <table className="loopopt-table lk-wide">
          <thead><tr><th>{T('从')}</th><th>{T('到')}</th><th>{T('放什么')}</th><th>{T('读')}</th><th>{T('写')}</th><th>{T('执行')}</th></tr></thead>
          <tbody>
            {analysis.run!.regions.map((region) => (
              <tr key={region.start}>
                <td><code>{hex(region.start)}</code></td><td><code>{hex(region.end)}</code></td><td>{regionName(region.name)}</td>
                <td>{T('能')}</td><td>{region.write ? T('能') : T('不能')}</td><td>{region.execute ? T('能') : T('不能')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}
function slotText(slot: StackSlot, analysis: LkAnalysis) {
  const { rows } = analysis.run!.start;
  const index = (what: StackSlot['what']) => rows.filter((row) => row.what === what && row.address < slot.address).length;
  switch (slot.what) {
    case 'argc': return T('参数个数 argc');
    case 'argv': return <>{T('命令行参数 {#0}', `argv[${index('argv')}]`)} <code>"{slot.text}"</code></>;
    case 'env': return <>{T('环境变量 {#0}', `envp[${index('env')}]`)} <code>"{slot.text}"</code></>;
    case 'end': return T('0，表到这里结束');
    case 'return': { const name = functionAt(analysis, Number(slot.value) - 1); return name ? T('返回到 {#0}', name) : T('返回地址'); }
    case 'data': return T('存进来的值');
  }
}
function Stack({ analysis, frame }: { analysis: LkAnalysis; frame: LkFrame }) {
  const { pointer, slots, hidden } = stackAt(analysis, frame.run ?? { from: 0, to: 0 });
  return (
    <Card title={T('栈上的内容')}>
      <Scroll label={T('栈上的内容')}>
        <table className="loopopt-table lk-wide lk-stack">
          <thead><tr><th>{T('地址')}</th><th>{T('内容')}</th><th>{T('是什么')}</th></tr></thead>
          <tbody>
            {slots.map((slot) => (
              <tr key={slot.address} className={[slot.address === pointer && 'now', slot.below && 'later'].filter(Boolean).join(' ') || undefined}>
                <td><code>{hex(slot.address)}</code>{slot.address === pointer && <b> %rsp</b>}</td>
                <td><code>{hex(slot.value)}</code></td>
                <td>{slotText(slot, analysis)}{slot.below && slot.what !== 'argc' && T('（在 %rsp 下面，已经作废或只是临时用）')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      {hidden > 0 && <p>{T('还有 {#0} 格没有显示。', hidden)}</p>}
    </Card>
  );
}
function Registers({ analysis, frame }: { analysis: LkAnalysis; frame: LkFrame }) {
  const run = analysis.run!;
  const { from, to } = frame.run!;
  const now = run.steps[to - 1]?.registers;
  if (!now) return null;
  const before = run.steps[from - 1]?.registers ?? now.map((_, index) => (index === 4 ? BigInt(run.start.pointer) : 0n));
  const next = run.steps[to - 1].next;
  return (
    <Card title={T('寄存器里的值')}>
      <dl className="lk-registers">
        <div className="now"><dt>%rip</dt><dd>{hex(next)}</dd></div>
        {now.map((value, index) => (value || value !== before[index]) && (
          <div key={index} className={value !== before[index] ? 'now' : undefined}><dt>%{registerName(index)}</dt><dd>{hex(value)}</dd></div>
        ))}
      </dl>
      <p>{T('没有列出来的寄存器都是 0。标出来的在这一步变过。')}</p>
    </Card>
  );
}
function Output({ analysis, frame }: { analysis: LkAnalysis; frame: LkFrame }) {
  const run = analysis.run!;
  const length = frame.run ? run.steps[frame.run.to - 1]?.output ?? 0 : 0;
  const text = new TextDecoder().decode(run.output.slice(0, length));
  return <Card title={T('输出')}><pre className="lk-output">{text || T('还没有输出')}</pre></Card>;
}

function Sums({ analysis }: { analysis: LkAnalysis }) {
  const { sums, run } = analysis;
  const all = sums.filter((one) => one.taken);
  return (
    <Card title={T('每个文件占了多少')}>
      <Scroll label={T('每个文件占了多少')}>
        <table className="loopopt-table sy-summary">
          <thead><tr><th>{T('文件')}</th><th>{T('在不在可执行文件里')}</th><th>{T('字节数')}</th>{run && <th>{T('执行了几条指令')}</th>}</tr></thead>
          <tbody>
            {sums.map((sum) => (
              <tr key={sum.object.name} className={sum.taken ? undefined : 'later'}>
                <th scope="row"><code>{objectName(sum.object)}</code></th>
                <td>{!run ? '–' : !sum.taken ? T('不在') : sum.because ? T('在，因为要用 {#0}', sum.because) : T('在')}</td>
                <td>{sum.bytes}</td>{run && <td>{sum.executed}</td>}
              </tr>
            ))}
            {run && <tr><th scope="row">{T('合计')}</th><td /><td>{all.reduce((total, one) => total + one.bytes, 0)}</td><td>{all.reduce((total, one) => total + one.executed, 0)}</td></tr>}
          </tbody>
        </table>
      </Scroll>
      {run && <p>{T('只请系统结束进程的那条 syscall 没有算在内，因为它不会回来。')}</p>}
    </Card>
  );
}

export function LinkingView({ analysis, step }: { analysis: LkAnalysis; step: number }) {
  const { frames, linked, run } = analysis;
  const frame = frames[Math.min(step, frames.length - 1)];
  const { phase } = frame;
  const patch = phase === 'patch' ? linked.patches[frame.patches - 1] : undefined;
  const here = run && frame.run ? run.steps[frame.run.to - 1]?.address : undefined;
  // The files whose bytes are worth looking at in this step.
  const shown = frame.object ? [frame.object] : patch ? [patch.object]
    : phase === 'run' && here !== undefined ? [objectAt(analysis, here)].filter((one) => one !== undefined)
      : frame.failed ? [...new Set(frame.spans.flatMap((span) => analysis.objects.filter((object) => span.start >= object.file.head.start && span.end <= object.file.end)))] : [];
  const live = run && (phase === 'run' || phase === 'sum');
  return (
    <div className="loopopt-view lcm-view pg-view sy-view lk-view">
      <div className={`loopopt-status pg-status${frame.failed ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {live && <Output analysis={analysis} frame={frame} />}
      {phase === 'sum' && <Sums analysis={analysis} />}
      {phase === 'resolve' && <Files analysis={analysis} frame={frame} />}
      {phase === 'layout' && <Layout analysis={analysis} frame={frame} />}
      {shown.map((object) => <Code key={object.name} analysis={analysis} object={object} frame={frame} />)}
      {phase === 'assemble' && <Tables object={frame.object!} frame={frame} />}
      {phase === 'patch' && <><Patches analysis={analysis} frame={frame} /><Layout analysis={analysis} frame={frame} /></>}
      {phase === 'load' && <Memory analysis={analysis} />}
      {phase === 'run' && <Registers analysis={analysis} frame={frame} />}
      {frame.stack && <Stack analysis={analysis} frame={frame} />}
    </div>
  );
}
