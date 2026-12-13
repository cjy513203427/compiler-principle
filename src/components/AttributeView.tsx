import { EPSILON } from '../compiler/grammar';
import {
  ATTRIBUTE_ORDERS,
  LEXEME,
  productionLabel,
  relationOf,
  relationText,
  statusAt,
  valueText,
  type AttrFrame,
  type AttrInstance,
  type AttributeAnalysis,
  type AttributeOrder,
  type InstanceStatus,
} from '../compiler/attribute';
import { sentences, T } from '../i18n';
import { Tx } from '../i18n/jsx';
import '../styles-grammar.css';
import '../styles-attribute.css';

export const orderNames = (order: AttributeOrder) =>
  ({
    graph: T('按依赖图（拓扑排序）'),
    dfs: T('一遍深度优先（递归下降的顺序）'),
    reduce: T('规约时（LR 解析的同时）'),
  })[order];

export function AttributeOrderFieldset({
  order,
  onChange,
}: {
  order: AttributeOrder;
  onChange: (next: AttributeOrder) => void;
}) {
  return (
    <fieldset className="optimization-options attribute-order">
      <legend>{T('计算顺序')}</legend>
      <div role="radiogroup" aria-label={T('计算顺序')} className="attribute-choices">
        {ATTRIBUTE_ORDERS.map((item) => (
          <label key={item}>
            <input type="radio" name="attribute-order" checked={order === item} onChange={() => onChange(item)} />
            {orderNames(item)}
          </label>
        ))}
      </div>
      <small>{T('规则和树都不变，只换计算的先后。切换后回放从头开始，最后一步对照三种顺序的结果。')}</small>
    </fieldset>
  );
}

const frameName = (frame: AttrFrame, dfsPhase?: 'enter' | 'exit') =>
  frame.kind === 'record' && dfsPhase
    ? dfsPhase === 'enter'
      ? T('走进孩子之前')
      : T('孩子都走完了')
    : {
        overview: T('准备'),
        record: T('计算一个属性'),
        shift: T('移进'),
        reduce: T('规约并执行规则'),
        accept: T('接受'),
        missing: T('缺少规则'),
        cycle: T('依赖图有环'),
        blocked: T('等不到输入'),
        done: T('结果'),
      }[frame.kind];

const statusName = (status: InstanceStatus) =>
  ({
    pending: T('还没算'),
    value: T('已算出'),
    error: T('出错'),
    waiting: T('算不出来'),
    norule: T('没有规则'),
  })[status];

export function AttributeView({ analysis, step }: { analysis: AttributeAnalysis; step: number }) {
  const { runs, order, instances, nodes, productions, rules } = analysis;
  const run = runs[order];
  const index = Math.min(step, run.frames.length - 1);
  const frame = run.frames[index];
  const final = index === run.frames.length - 1;
  const status = statusAt(run, index);
  const records = frame.records.map((r) => run.records[r]);
  const current = new Set(records.map((r) => r.instance));
  const inputs = new Set(records.flatMap((r) => instances[r.instance].deps));
  const activeRules = new Set(records.flatMap((r) => (instances[r.instance].rule === undefined ? [] : [instances[r.instance].rule!])));
  const parseStep = frame.parseStep !== undefined ? analysis.parse.steps[frame.parseStep] : undefined;
  const activeProduction =
    frame.kind === 'reduce' && parseStep?.production !== undefined ? parseStep.production - 1 : undefined;
  const computable = instances.filter((i) => i.kind !== 'lex');
  const done = computable.filter((i) => status[i.id] === 'value').length;
  const valueOf = (id: number) => (status[id] === 'value' ? valueText(run.values[id]!) : undefined);
  const byNode = new Map<number, AttrInstance[]>();
  for (const i of instances) if (i.kind !== 'lex') byNode.set(i.node, [...(byNode.get(i.node) ?? []), i]);
  // While evaluating on reduce, nodes the parser has not built yet are drawn faded.
  const built = (id: number) => order !== 'reduce' || (parseStep !== undefined && nodes[id].createdAt <= frame.parseStep!);
  const { classification, missing } = analysis;

  const renderNode = (id: number) => {
    const node = nodes[id];
    const chips = byNode.get(id) ?? [];
    return (
      <li key={id}>
        <span className={`attr-row ${built(id) ? '' : 'unbuilt'}`}>
          <span className={['g-node', node.eps ? 'eps' : '', node.terminal ? 'leaf matched' : ''].join(' ')}>
            {node.eps ? EPSILON : node.label}
          </span>
          {chips.map((i) => {
            const state = current.has(i.id) ? 'current' : inputs.has(i.id) ? 'input' : '';
            const value = valueOf(i.id);
            return (
              <span key={i.id} className={`attr-chip ${status[i.id]} ${i.kind} ${state}`}>
                <span className="attr-kind" aria-hidden="true">
                  {i.kind === 'syn' ? '↑' : '↓'}
                </span>
                .{i.attr}
                {value !== undefined ? (
                  <>
                    {' = '}
                    <b>{value}</b>
                  </>
                ) : (
                  <span className="attr-mark" aria-hidden="true">
                    {status[i.id] === 'error' ? ' ✕' : status[i.id] === 'pending' ? ' ?' : ' —'}
                  </span>
                )}
                <span className="sr-only">
                  {T(
                    '（{#0}，{#1}{#2}）',
                    i.kind === 'syn' ? T('综合属性') : T('继承属性'),
                    statusName(status[i.id]),
                    state === 'current' ? T('，这一步计算') : state === 'input' ? T('，这一步要读') : '',
                  )}
                </span>
              </span>
            );
          })}
        </span>
        {node.children.length > 0 && <ul>{node.children.map(renderNode)}</ul>}
      </li>
    );
  };

  return (
    <div className="grammar-view attribute-view">
      <p className="g-intro">
        {order === 'graph'
          ? T('按依赖图：先建好整棵树，每次挑一个输入都已算出的属性来算。只要依赖图里没有环、每个属性都有规则，就一定能全部算完。')
          : order === 'dfs'
            ? T('一遍深度优先：从树根出发从左往右走一遍。走进一个孩子前算它的继承属性，孩子都走完再算综合属性；走过去的地方不再回头。')
            : T('规约时：一边移进、规约一边算。每规约一次，执行这条产生式的规则；那时还没出现的父节点和右边的兄弟都读不到。')}
      </p>
      <section className={`attr-class ${classification.kind}`} aria-label={T('文法的类别')}>
        <strong>
          {classification.kind === 'S'
            ? T('S 属性文法')
            : classification.kind === 'L'
              ? T('L 属性文法')
              : T('不是 L 属性文法')}
        </strong>
        <span>
          {classification.kind === 'S'
            ? T('只有综合属性：LR 每次规约时，孩子的属性都已算好，边解析边算就能全部算出。')
            : classification.kind === 'L'
              ? T('继承属性只用父节点的继承属性和左边的兄弟：递归下降从左往右一遍就能算完，LR 规约时却来不及。')
              : T('有规则从右边的兄弟或自己的孩子拿值，从左往右一遍算不完，只能先建树再按依赖图算。')}
        </span>
        {classification.violations.length > 0 && (
          <ul>
            {classification.violations.map((v, k) => {
              const rule = rules[v.rule];
              const p = productions[rule.production];
              return (
                <li key={k}>
                  {Tx(
                    '{#0} 读了 {#1}（{#2}）',
                    <code>{rule.text}</code>,
                    <code>{`${p.names[v.ref.occ]}.${v.ref.attr}`}</code>,
                    relationText(v.relation),
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {missing.length > 0 && (
        <div className="g-warnings">
          <div className="g-warning" role="note">
            <strong>{T('有 {#0} 处缺少规则', missing.length)}</strong>
            <ul>
              {missing.map((m, k) => (
                <li key={k}>
                  {m.production === undefined
                    ? T('{#0}.{#1} 是开始符号的继承属性，树根没有父节点给它值。', m.symbol, m.attr)
                    : Tx(
                        '{#0} 没有给 {#1} 赋值。',
                        <code>{productionLabel(productions[m.production])}</code>,
                        <code>{`${productions[m.production].names[m.occ]}.${m.attr}`}</code>,
                      )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <ol className="g-productions attr-rules" aria-label={T('产生式和它们的规则')}>
        {productions.map((p) => (
          <li key={p.id} className={p.id === activeProduction ? 'active' : ''}>
            <span>P{p.id + 1}</span>
            <div>
              <code>
                <b>{p.lhs}</b> → {p.rhs.length ? p.rhs.join(' ') : EPSILON}
              </code>
              {p.rules.length > 0 && (
                <ul>
                  {p.rules.map((rule) => (
                    <li key={rule.id} className={activeRules.has(rule.id) ? 'active' : ''}>
                      <span className={`attr-badge ${rule.kind}`}>
                        {rule.kind === 'syn' ? T('综合 ↑') : T('继承 ↓')}
                      </span>
                      <code>{rule.text}</code>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        ))}
        <li className="g-legend">
          {T('同一个符号出现两次时从左往右编号，如 add1 → add2 + mul。终结符自带 {#0}，就是它的原文。', LEXEME)}
        </li>
      </ol>
      <section className="g-card" aria-label={T('这一步')}>
        <div className="g-card-head">
          <strong>{frameName(frame, records[0]?.phase)}</strong>
          <span>{T('已算出 {#0} / {#1} 个属性', done, computable.length)}</span>
        </div>
        {records.length > 0 && (
          <ul className="attr-records">
            {records.map((record, k) => {
              const instance = instances[record.instance];
              const rule = instance.rule !== undefined ? rules[instance.rule] : undefined;
              return (
                <li key={k} className={record.outcome}>
                  <strong>
                    {instance.label}
                    {record.outcome === 'value' ? ` = ${valueText(record.value!)}` : ''}
                  </strong>
                  <span className="attr-outcome">
                    {record.outcome === 'value'
                      ? record.late
                        ? T('算出来了，但来晚了')
                        : T('算出来了')
                      : record.outcome === 'error'
                        ? T('出错：{#0}', record.error!)
                        : record.outcome === 'waiting'
                          ? T('算不出来')
                          : T('没有规则')}
                  </span>
                  {rule && instance.deps.length > 0 && (
                    <ul>
                      {instance.deps.map((dep, j) => (
                        <li key={j}>
                          <code>{instances[dep].label}</code>
                          <span>{relationText(relationOf(rule, rule.refs[j]))}</span>
                          <b>{valueOf(dep) ?? (status[dep] === 'pending' ? T('还没有值') : statusName(status[dep]))}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {frame.kind === 'cycle' && run.cycle && (
          <p className="g-error" role="status">
            {[...run.cycle, run.cycle[0]].map((id) => instances[id].label).join(' → ')}
          </p>
        )}
        {order === 'reduce' && parseStep && (
          <>
            <h3>{T('栈里的符号和它们已经算出的属性')}</h3>
            <div className="attr-stack" aria-label={T('值栈')}>
              {parseStep.stack.slice(1).map((entry, k) => (
                <span key={k} className={k === parseStep.stack.length - 2 && frame.kind !== 'accept' && frame.kind !== 'done' ? 'top' : ''}>
                  <code>{nodes[entry.node!].label}</code>
                  {(byNode.get(entry.node!) ?? [])
                    .filter((i) => valueOf(i.id) !== undefined)
                    .map((i) => (
                      <small key={i.id}>{`.${i.attr} = ${valueOf(i.id)}`}</small>
                    ))}
                </span>
              ))}
              {parseStep.stack.length === 1 && <span className="empty">{T('（空）')}</span>}
            </div>
          </>
        )}
        <h3>{final ? T('带标注的语法树') : T('树上的属性')}</h3>
        <ul className="g-tree attr-tree" aria-label={T('带标注的语法树')}>
          {renderNode(analysis.root)}
        </ul>
        <p className="g-legend">
          {sentences([
            T('↑ 综合属性，↓ 继承属性；? 还没算，✕ 出错，— 算不出来。粗框是这一步算的属性，虚线框是它要读的属性。'),
            order === 'reduce' && T('淡色的节点还没被解析出来。'),
          ])}
        </p>
      </section>
      {final && (
        <section className="g-card attr-compare" aria-label={T('三种顺序的对照')}>
          <div className="g-card-head">
            <strong>{T('三种顺序的对照')}</strong>
            <span>{T('同一套规则、同一棵树')}</span>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{T('计算顺序')}</th>
                  <th scope="col">{T('算出的属性')}</th>
                  <th scope="col">{T('和依赖图的结果比')}</th>
                </tr>
              </thead>
              <tbody>
                {ATTRIBUTE_ORDERS.map((item) => {
                  const other = runs[item];
                  return (
                    <tr key={item} className={item === order ? 'current' : ''}>
                      <th scope="row">{orderNames(item)}</th>
                      <td>{`${computable.length - other.failed.length} / ${computable.length}`}</td>
                      <td>
                        {item === 'graph'
                          ? T('基准')
                          : other.differs.length
                            ? T('{#0} 个不同', other.differs.length)
                            : T('完全一致')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <details className="g-details">
            <summary>{T('这次的计算顺序')}</summary>
            <ol className="attr-order-list">
              {run.records
                .filter((r) => r.outcome === 'value')
                .map((r, k) => (
                  <li key={k}>
                    <code>{`${instances[r.instance].label} = ${valueText(r.value!)}`}</code>
                  </li>
                ))}
            </ol>
          </details>
        </section>
      )}
      {!final && <p className="g-hint">{T('回放到最后一步，可以看到带标注的语法树和三种顺序的对照。')}</p>}
    </div>
  );
}
