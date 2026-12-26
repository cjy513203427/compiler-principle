import { useState } from 'react';
import { signed } from '../compiler/bits';
import { PV_REGS, type PvReg } from '../compiler/exprules';
import { PV_START, tellClaim, type PvAnalysis, type PvAnswer, type PvCheck, type PvFrame, type PvProof, type PvVerdict, type PvWay } from '../compiler/proven';
import { T, sentences } from '../i18n';
import { Card, Scroll } from './PycompileView';
import '../styles-ownership.css';
import '../styles-contracts.css';
import '../styles-proven.css';

const MARKS: Record<PvVerdict | PvAnswer, [string, string]> = { proved: ['proved', '✓'], wrong: ['refuted', '✗'], refuted: ['refuted', '✗'], open: ['unknown', '?'], unknown: ['unknown', '?'], never: ['never', '–'] };
const Mark = ({ of }: { of: PvVerdict | PvAnswer }) => <i className={`ct-mark ${MARKS[of][0]}`} aria-hidden="true">{MARKS[of][1]}</i>;
function verdictName(verdict: PvVerdict) {
  switch (verdict) {
    case 'proved': return T('证明了');
    case 'wrong': return T('错了，有例子');
    case 'open': return T('证不出来，也没找到例子');
    default: return T('轮不到它');
  }
}
function answerName(answer: PvAnswer) { return answer === 'proved' ? T('做到了') : answer === 'refuted' ? T('没有做到') : T('不知道'); }
const number = (value: bigint) => String(signed(value));

function Rules({ analysis, frame }: { analysis: PvAnalysis; frame: PvFrame }) {
  const title = T('编译规则');
  const { program, proofs, missing } = analysis;
  const now = program.rules[frame.rule]!;
  const passed = new Set(proofs[frame.rule]!.ways[frame.way]?.rows.map(({ line }) => line));
  return (
    <Card title={title}>
      <ol className="ow-code ct-code pv-code" tabIndex={0} aria-label={T('{#0}，可横向滚动', title)}>
        {program.lines.map((line, index) => {
          const proof = proofs.find(({ rule }) => rule.line === index + 1);
          return (
            <li key={index} className={now.line === index + 1 ? 'now' : passed.has(index + 1) ? 'way' : undefined}>
              <span>{index + 1}</span><code>{line || ' '}</code>
              {proof && <em className={MARKS[proof.verdict][0]}><Mark of={proof.verdict} /><b className="sr-only">{verdictName(proof.verdict)}</b></em>}
            </li>
          );
        })}
      </ol>
      <p className="ow-note">{T('深蓝边的是这一步的规则，浅蓝底的是这条路走过的行。一个表达式从上往下找，用第一条合适的规则。')}</p>
      {missing.length > 0 && <p className="ow-note pv-missing">{T('还没有规则：')}{missing.map((one) => <code key={one}>{one}</code>)}{T('遇到它们，编译会失败，不会算错。')}</p>}
    </Card>
  );
}

/** One rule at work while nobody knows the numbers. */
function Unknowns({ proof, way }: { proof: PvProof; way: PvWay }) {
  const title = T('把这条规则走一遍，数还不知道');
  return (
    <Card title={title}>
      {way.taken.length > 0 && <p>{T('走这条路的条件：')}{way.taken.map((text) => <code key={text}>{text}</code>)}</p>}
      <Scroll label={title}>
        <table className="loopopt-table ow-table pv-table">
          <thead><tr><th>{T('行')}</th><th>{T('执行')}</th>{proof.regs.map((reg) => <th key={reg}>{reg}</th>)}<th>{T('栈，右边是栈顶')}</th></tr></thead>
          <tbody>
            <tr><th scope="row" /><td>{T('开始')}</td>{proof.regs.map((reg) => <td key={reg}><code>{`${reg}₀`}</code></td>)}<td><code>…</code></td></tr>
            {way.rows.map(({ line, kind, text, regs, stack, changed, stops }, index) => (
              <tr key={index} className={kind === 'visit' ? 'visit' : undefined}>
                <th scope="row">{line}</th>
                <td>{kind === 'visit' ? <span>{T('{#0} 的代码', text)}</span> : <code>{text}</code>}{stops && <small>{stops}</small>}</td>
                {proof.regs.map((reg) => <td key={reg} className={changed.includes(reg) ? 'changed' : undefined}><code>{regs[reg]}</code></td>)}
                <td className={changed.includes('stack') ? 'changed' : undefined}><code>{['…', ...stack].join('  ')}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="ow-note">{T('a、b、c 的代码先当作是对的：它把自己的值放进 rax，并且守住 keep 里的承诺。其余的寄存器它可能改掉，这里写成 ?₁、?₂。深底色是刚改过的。')}</p>
    </Card>
  );
}

function Promises({ proof, way }: { proof: PvProof; way: PvWay }) {
  const { broken, claims } = way;
  const { example, outer, verdict } = proof;
  return (
    <Card title={T('对照承诺')}>
      <div className="ct-question">
        <section>
          <h4>{T('最后 rax 里是')}</h4><p className="ct-goal"><code>{way.got}</code></p>
          <h4>{T('左边的意思是')}</h4><p className="ct-goal"><code>{way.want}</code></p>
        </section>
        <section>
          <h4>{T('每个承诺')}</h4>
          <ul className="pv-claims">{claims.map(({ claim, verdict: answer }) => <li key={claim}><Mark of={answer} /><span>{tellClaim(claim)}</span><b>{answerName(answer)}</b></li>)}</ul>
          {way.verdict === 'proved' && <p>{way.method === 'sums' ? T('两边化成了同一个式子，不用再看是什么数。') : T('两边逐位比较过，用了 {#0} 个判断结点。', proof.nodes)}</p>}
        </section>
        {broken && (
          <section className="ct-model">
            <h4>{way.verdict === 'refuted' ? T('让承诺不成立的数') : T('也许不成立的数')}</h4>
            {broken.model.length > 0 && <dl>{broken.model.map(({ name, value }) => <div key={name}><dt><code>{name}</code></dt><dd>{value}</dd></div>)}</dl>}
            <p>{tellClaim(broken.claim)}{T('：现在是 ')}<code>{broken.got}</code>{T('，要的是 ')}<code>{broken.want}</code></p>
          </section>
        )}
        {example && (
          <section className="ct-model">
            <h4>{T('真的编译，真的错了')}</h4>
            <Wrong check={example} />
            {outer && <><p>{T('单看它自己，值是对的。放进更大的表达式里就错了：')}</p><Wrong check={outer} /></>}
          </section>
        )}
        {verdict === 'open' && (
          <section className="pv-open">
            <h4>{T('找不到出错的表达式')}</h4>
            <p>{T('试了 {#0} 个表达式，没有一个出错。多半不是规则错了，是承诺写得太少：证明只能用 keep 里说过的话。', proof.tried)}</p>
          </section>
        )}
      </div>
    </Card>
  );
}
function Wrong({ check }: { check: PvCheck }) {
  const { expr, outcome, want, broken } = check;
  return (
    <dl>
      <div><dt><code>{expr}</code></dt><dd>{outcome.fault ? T('机器停下') : number(outcome.state.regs.rax)}</dd></div>
      <p>{want === undefined ? T('应该在这里停下，因为有除以 0。') : broken === 'stack' || PV_REGS.includes(broken as PvReg) ? sentences([T('值是对的。'), T('但是没有守住：{#0}。', tellClaim(broken!))]) : T('应该是 {#0}。', number(want))}</p>
    </dl>
  );
}

/** A real run, with real numbers. */
function Run({ analysis, proof }: { analysis: PvAnalysis; proof: PvProof }) {
  const [wanted, setWanted] = useState(0);
  const { run, program } = analysis;
  const title = T('真的编译，真的运行');
  const checks = [{ name: T('run 里写的'), check: run.check }, ...(proof.example ? [{ name: T('出错的例子'), check: proof.example }] : []), ...(proof.outer ? [{ name: T('放进更大的表达式'), check: proof.outer }] : [])];
  const at = wanted < checks.length ? wanted : 0;
  const { check } = checks[at]!;
  const regs = check ? PV_REGS.filter((reg) => reg === 'rax' || program.keeps.some(({ name }) => name === reg) || check.outcome.trace.some(({ changed }) => changed.includes(reg))) : [];
  const stackOf = (stack: bigint[]) => {
    const base = PV_START.stack;
    if (stack.length < base.length) return T('少了 {#0} 个数', base.length - stack.length);
    return [...(base.every((one, index) => one === stack[index]) ? ['…', ...stack.slice(base.length).map(number)] : stack.map(number))].join('  ');
  };
  return (
    <Card title={title}>
      {checks.length > 1 && <div className="pv-pick" role="group" aria-label={T('选择要看的表达式')}>{checks.map(({ name }, index) => <button key={name} type="button" aria-pressed={index === at} onClick={() => setWanted(index)}>{name}</button>)}</div>}
      {!check && <p className="ct-warn">{run.problem}</p>}
      {check && (
        <>
          <p className="pv-result"><code>{check.expr}</code><span>{sentences([check.outcome.fault ? T('机器停下。') : T('机器算出 {#0}。', number(check.outcome.state.regs.rax)), check.want === undefined ? T('按意思应该停下。') : T('按意思是 {#0}。', number(check.want)), check.broken ? T('没有守住：{#0}。', tellClaim(check.broken)) : T('承诺都守住了。')])}</span></p>
          <Scroll label={title}>
            <table className="loopopt-table ow-table pv-table pv-run">
              <thead><tr><th>{T('标号')}</th><th>{T('指令')}</th>{regs.map((reg) => <th key={reg}>{reg}</th>)}<th>{T('栈，右边是栈顶')}</th></tr></thead>
              <tbody>
                <tr><td /><td>{T('开始')}</td>{regs.map((reg) => <td key={reg}><code>{number(PV_START.regs[reg])}</code></td>)}<td><code>…</code></td></tr>
                {check.outcome.trace.map(({ labels, text, regs: values, stack, changed }, index) => (
                  <tr key={index}>
                    <td><code>{labels.map((label) => `${label}:`).join(' ')}</code></td><td><code>{text}</code></td>
                    {regs.map((reg) => <td key={reg} className={changed.includes(reg) ? 'changed' : undefined}><code>{number(values[reg])}</code></td>)}
                    <td className={changed.includes('stack') ? 'changed' : undefined}><code>{stackOf(stack)}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="ow-note">{sentences([T('这里列的是真正执行过的指令，没有跳到的不在表里。'), T('7001 到 7006 是寄存器里原来就有的数，没有人应该依赖它们。'), check.outcome.steps > check.outcome.trace.length ? T('太长，只列出前 {#0} 条。', check.outcome.trace.length) : ''].filter(Boolean))}</p>
        </>
      )}
    </Card>
  );
}

function Compare({ analysis }: { analysis: PvAnalysis }) {
  const title = T('试出来的，和证明出来的');
  const { tests, proofs } = analysis;
  const done = proofs.filter(({ verdict }) => verdict === 'proved' || verdict === 'never').length;
  const rows = [{ name: T('小测试：数都在 0 到 9'), tests: tests.small }, { name: T('大测试：夹着很大的数、负数和边角上的数'), tests: tests.wide }];
  return (
    <Card title={title}>
      <Scroll label={title}>
        <table className="loopopt-table ow-table pv-compare">
          <thead><tr><th>{T('办法')}</th><th>{T('结果')}</th><th>{T('说明了什么')}</th></tr></thead>
          <tbody>
            {rows.map(({ name, tests: { count, passed, first } }) => (
              <tr key={name}>
                <th scope="row">{name}</th><td>{T('{#0} 个里通过 {#1} 个', count, passed)}</td>
                <td>{first ? <>{T('例如这个就错了：')}<code>{first.expr}</code></> : T('没有试到错的，不等于没有错的。')}</td>
              </tr>
            ))}
            <tr><th scope="row">{T('逐条证明')}</th><td>{T('{#0} 条规则里证明了 {#1} 条', proofs.length, done)}</td><td>{analysis.proven ? T('只要编译得出来，不论表达式多大、数是多少，结果都对。') : T('还不能说这个编译器是对的。')}</td></tr>
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}

export function ProvenView({ analysis, step }: { analysis: PvAnalysis; step: number }) {
  const frame = analysis.frames[Math.min(step, analysis.frames.length - 1)]!;
  const proof = analysis.proofs[frame.rule]!;
  const way = proof.ways[frame.way];
  return (
    <div className="loopopt-view lcm-view pg-view ow-view ct-view pv-view">
      <div className={`loopopt-status pg-status${proof.verdict === 'wrong' || proof.verdict === 'open' ? ' failed' : ''}`} role="status"><strong><code>{proof.rule.text}</code></strong><span>{verdictName(proof.verdict)}</span></div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      <Rules analysis={analysis} frame={frame} />
      {way && <Unknowns proof={proof} way={way} />}
      {way && <Promises proof={proof} way={way} />}
      <Run analysis={analysis} proof={proof} />
      <Compare analysis={analysis} />
    </div>
  );
}
