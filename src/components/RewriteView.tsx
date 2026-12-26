import {
  ruleText,
  type BlockShot, type Change, type RwAnalysis, type RwFrame, type Rule,
} from '../compiler/rewrite';
import { T } from '../i18n';
import { Card, Scroll } from './PycompileView';
import { Listing } from './SymtabView';
import '../styles-rewrite.css';

function phaseOf(frame: RwFrame) {
  switch (frame.phase) {
    case 'rules': return T('第一步：规则变成匹配的代码');
    case 'ssa': return T('第二步：函数变成 SSA');
    case 'opt': return T('第三步：用通用规则改写');
    case 'lower': return T('第四步：换成机器的操作码');
    case 'check': return T('最后：规则对不对');
  }
}

/* ----------------------------------------------------------------- rules */

function Code({ frame }: { frame: RwFrame }) {
  const { code, rules } = frame;
  if (!code) return null;
  return (
    <Card title={T('从规则生成的 Go 代码')}>
      <Scroll label={T('从规则生成的 Go 代码')}>
        <pre className="rw-code">{code.map((line, index) => <span key={index} className={line.rule === rules![0] ? 'own' : undefined}>{line.text.replaceAll('\t', '  ')}{'\n'}</span>)}</pre>
      </Scroll>
    </Card>
  );
}

/* --------------------------------------------------------------- rewriting */

function Step({ changes }: { changes: readonly Change[] }) {
  const [{ rule, names, made }] = changes;
  return (
    <Card title={T('这一步改了什么')}>
      {rule && <p className="rw-rule"><code>{ruleText(rule)}</code></p>}
      {names.length > 0 && <p className="rw-names">{T('规则里的名字代表：')} {names.map(([name, value]) => <code key={name}>{name} = {value}</code>)}</p>}
      <dl className="rw-change">
        <div><dt>{T('改之前')}</dt><dd>{changes.map((one) => <code key={one.at}>{one.before}</code>)}</dd></div>
        <div><dt>{T('改之后')}</dt><dd>{changes.map((one) => <code key={one.at}>{one.after || 'Invalid'}</code>)}</dd></div>
        {made.length > 0 && <div><dt>{T('新造的值')}</dt><dd>{made.map((text) => <code key={text}>{text}</code>)}</dd></div>}
      </dl>
    </Card>
  );
}
function Block({ block, touched, fresh }: { block: BlockShot; touched: Set<string>; fresh: Set<string> }) {
  const values = block.values.filter((value) => value.op !== 'Invalid');
  return (
    <div className="rw-block">
      <h4>{block.name}{block.preds.length > 0 && <small>{T('从 {#0} 过来', block.preds.join(T('、')))}</small>}</h4>
      <Scroll label={T('基本块 {#0} 的值', block.name)}>
        <table className="loopopt-table rw-values">
          <thead><tr><th>{T('值')}</th><th>{T('怎样算出来')}</th><th>{T('用到几次')}</th><th>{T('源程序里的名字')}</th></tr></thead>
          <tbody>
            {values.map((value) => {
              const [name, ...rest] = value.text.split(' = ');
              return (
                <tr key={value.id} className={touched.has(name) ? 'now' : fresh.has(name) ? 'fresh' : value.uses === 0 ? 'unused' : undefined}>
                  <td><code>{name}</code></td><td><code>{rest.join(' = ')}</code></td><td>{value.uses}</td><td>{value.names.join(', ')}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr className={touched.has(block.name) ? 'now' : undefined}><td>{T('结尾')}</td><td colSpan={3}><code>{block.end}</code></td></tr></tfoot>
        </table>
      </Scroll>
    </div>
  );
}
function State({ frame }: { frame: RwFrame }) {
  const { state, changes = [] } = frame;
  if (!state) return null;
  const touched = new Set(changes.map((change) => change.at));
  const fresh = new Set(changes.flatMap((change) => change.made.map((text) => text.split(' ')[0])));
  return (
    <Card title={T('函数的 SSA 形式')}>
      <div className="rw-blocks">{state.map((block) => <Block key={block.name} block={block} touched={touched} fresh={fresh} />)}</div>
    </Card>
  );
}

/* ----------------------------------------------------------------- checks */

function Verdicts({ analysis }: { analysis: RwAnalysis }) {
  const lines = new Map<number, Rule[]>();
  for (const { rule } of analysis.verdicts) lines.set(rule.span.start, [...(lines.get(rule.span.start) ?? []), rule]);
  if (!lines.size) return null;
  return (
    <Card title={T('每条规则试下来怎样')}>
      <Scroll label={T('每条规则试下来怎样')}>
        <table className="loopopt-table rw-verdicts">
          <thead><tr><th>{T('行')}</th><th>{T('展开的第一条')}</th><th>{T('这次用了几回')}</th><th>{T('试了几组')}</th><th>{T('结论')}</th></tr></thead>
          <tbody>
            {[...lines].map(([start, rules]) => {
              const own = analysis.verdicts.filter((one) => rules.includes(one.rule));
              const wrong = own.some((one) => one.wrong);
              const tried = own.reduce((sum, one) => sum + one.tried, 0);
              return (
                <tr key={start} className={wrong ? 'wrong' : undefined}>
                  <td>{rules[0].line}</td><td><code>{ruleText(rules[0])}</code></td><td>{analysis.used.get(start) ?? 0}</td><td>{tried}</td>
                  <td>{wrong ? T('有反例') : tried ? T('没有找到反例') : T('没有一组对得上')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
    </Card>
  );
}
function Results({ analysis }: { analysis: RwAnalysis }) {
  const { rows, columns, names } = analysis;
  if (columns.length < 2) return null;
  const differs = (row: RwAnalysis['rows'][number]) => row.results.some((value) => value !== row.results[0]);
  const shown = [...rows.filter(differs), ...rows.filter((row) => !differs(row))].slice(0, 8);
  const title = (column: (typeof columns)[number]) => column === 'start' ? T('改写以前') : column === 'opt' ? T('用过通用规则') : T('换成机器操作码');
  return (
    <Card title={T('执行改写前后的函数')}>
      <Scroll label={T('执行改写前后的函数')}>
        <table className="loopopt-table rw-results">
          <thead><tr>{names.map((name) => <th key={name}><code>{name}</code></th>)}{columns.map((column) => <th key={column}>{title(column)}</th>)}</tr></thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={index}>
                {row.inputs.map((value, at) => <td key={at}>{value}</td>)}
                {row.results.map((value, at) => <td key={columns[at]} className={value === row.results[0] ? undefined : 'wrong'}>{value ?? T('除数是 0')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p>{T('一共执行了 {#0} 组参数，这里列出 {#1} 组，结果不同的排在前面。', rows.length, shown.length)}</p>
    </Card>
  );
}

export function RewriteView({ analysis, step }: { analysis: RwAnalysis; step: number }) {
  const { frames } = analysis;
  const frame = frames[Math.min(step, frames.length - 1)];
  const failed = !!frame.verdict?.wrong;
  const round = frame.changes?.[0]?.round;
  return (
    <div className="loopopt-view lcm-view pg-view sy-view rw-view">
      <div className={`loopopt-status pg-status${failed ? ' failed' : ''}`} role="status"><strong>{phaseOf(frame)}</strong>{round !== undefined && <span>{T('第 {#0} 轮', round)}</span>}{failed && <span>{T('有反例')}</span>}</div>
      <Card title={T('观察这一步')}><p>{frame.message}</p></Card>
      {frame.changes && <Step changes={frame.changes} />}
      <Code frame={frame} />
      <State frame={frame} />
      {frame.phase === 'check' && <><Verdicts analysis={analysis} /><Results analysis={analysis} /></>}
      <Card title={T('规则和函数')}><Listing source={analysis.source} pieces={frame.span ? [{ ...frame.span, file: 0, tone: failed ? 'error' : 'use' }] : []} title={T('规则和函数')} /></Card>
    </div>
  );
}
