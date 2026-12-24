import { sentences, T } from '../i18n';
import type { AutomataIssue } from './automata';
import { checkHs, type HsChecked, type HsGlobal } from './hscheck';
import { compileHs, hsNamed, hsShort, type HsCode, type HsOp, type HsOperand, type HsUnit, type HsWayId } from './hscode';
import { HS_LIMITS, parseHs, type HsSpan } from './hslang';
import { runHs, type HsEvent, type HsRun, type HsShown } from './hsrun';
import { HsStrictness, type HsSignature } from './hsstrict';
import { CompileError } from './model';

// Lab 72: when an argument is evaluated. One small Haskell program, translated and run in four ways.

export { HS_LIMITS } from './hslang';
export { hsNamed } from './hscode';
export type { HsWayId } from './hscode';
export type { HsEvent, HsRun, HsShown } from './hsrun';

export const HS_WAYS: { id: HsWayId; label: () => string; short: () => string }[] = [
  { id: 'value', label: () => T('按值调用：先算好再传'), short: () => T('按值') },
  { id: 'name', label: () => T('换名调用：用一次算一次'), short: () => T('换名') },
  { id: 'need', label: () => T('按需调用：第一次用到时算，记下来'), short: () => T('按需') },
  { id: 'strict', label: () => T('按需调用加严格性分析'), short: () => T('按需加分析') },
];
export const hsWay = (id: HsWayId) => HS_WAYS.find((item) => item.id === id)!;

export type HsFrame = { message: string } & ({ kind: 'function'; name: string } | { kind: 'event'; event: number } | { kind: 'round'; round: number } | { kind: 'complete' });
export interface HsAnalysis {
  source: string; checked: HsChecked; strictness: HsStrictness;
  /** In the order of `HS_WAYS`. */
  units: HsUnit[];
  /** Missing where a way cannot do it. */
  runs: (HsRun | undefined)[];
  frames: HsFrame[];
}
export const hsUnit = (analysis: Pick<HsAnalysis, 'units'>, way: HsWayId) => analysis.units.find((item) => item.way === way)!;
export const hsRunOf = (analysis: Pick<HsAnalysis, 'units' | 'runs'>, way: HsWayId) => analysis.runs[analysis.units.findIndex((item) => item.way === way)];

// Code on the page ------------------------------------------------------------------------------------------------------

export const hsCodeText = (code: HsCode) => (code.kind === 'suspend' || code.kind === 'closure' ? hsShort(code.text.slice(code.at.start, code.at.end)) : hsNamed(code.id));
/** The instructions of a piece of code, with the expression that is suspended next to them. */
export function hsListing(unit: HsUnit, code: HsCode): { text: string; note: string }[] {
  const names = new Map<number, string>();
  const reg = (index: number) => {
    const name = code.registers[index];
    if (!/^t\d+$/.test(name)) return name;
    if (!names.has(index)) names.set(index, `t${names.size + 1}`);
    return names.get(index)!;
  };
  const value = (operand: HsOperand): string => { switch (operand.kind) { case 'reg': return reg(operand.index); case 'number': return `${operand.value}`; case 'later': return '…'; default: return hsNamed(operand.name); } };
  const list = (items: HsOperand[]) => items.map(value).join(', ');
  const result = (to: number | undefined, text: string) => (to === undefined ? `return ${text}` : `${reg(to)} = ${text}`);
  const text = (op: HsOp): string => {
    switch (op.op) {
      case 'suspend': case 'closure': { const kept = list(op.keep); return `${reg(op.to)} = ${op.op} ${hsNamed(op.code)}${kept && ` [${kept}]`}`; }
      case 'make': { const args = list(op.args); return `${reg(op.to)} = new ${hsNamed(op.name)} [${args}]`; }
      case 'patch': return `${reg(op.object)}[${op.slot + 1}] = ${value(op.value)}`;
      case 'force': { const from = value(op.from); return `${reg(op.to)} = force ${from}`; }
      case 'enter': return `return force ${value(op.from)}`;
      case 'prim': { const args = op.args.map(value); return `${reg(op.to)} = ${op.operator === 'negate' ? `− ${args[0]}` : args.join(` ${op.operator} `)}`; }
      case 'copy': { const from = value(op.from); return `${reg(op.to)} = ${from}`; }
      case 'field': { const from = value(op.from); return `${reg(op.to)} = ${from}[${op.index + 1}]`; }
      case 'test': return `if not ${value(op.left)} ${op.operator} ${value(op.right)} goto L${op.label}`;
      case 'unless': return `if not ${value(op.value)} goto L${op.label}`;
      case 'switch': return `switch ${value(op.on)}: ${[...op.cases.map((item) => `${item.name ?? item.value} L${item.label}`), ...(op.otherwise ? [`else L${op.otherwise}`] : [])].join(', ')}`;
      case 'call': { const args = list(op.args); return result(op.to, `call ${hsNamed(op.code)}(${args})`); }
      case 'apply': { const callee = value(op.callee); const args = list(op.args); return result(op.to, `apply ${callee}(${args})`); }
      case 'return': return `return ${value(op.value)}`;
      case 'goto': return `goto L${op.label}`;
      case 'label': return `L${op.label}:`;
      case 'fail': return 'error';
      case 'trace': return `trace "${op.text}"`;
      case 'print': return `print ${value(op.value)}`;
    }
  };
  return code.ops.map((op, index) => ({ text: text(op), note: index === code.fast - 1 ? T('直接调用它的地方从下一行开始，参数已经算好') : op.op === 'suspend' || op.op === 'closure' ? hsCodeText(unit.codes.get(op.code)!) : op.op === 'fail' ? op.text : '' }));
}
/** The code of a function and of everything that is suspended or made in it. */
export const hsPieces = (unit: HsUnit, owner: string): HsCode[] => [...new Set(unit.codes.values())].filter((code) => code.owner === owner);
/** What can be looked at: the functions and constants of the program, the library functions in use, and `main`. */
export const hsOwners = (analysis: HsAnalysis): string[] => { const used = new Set([...hsUnit(analysis, 'need').codes.values()].map((code) => code.owner)); const { globals } = analysis.checked; return [...[...globals.values()].filter((item) => !item.library).map((item) => item.name), 'main', ...[...globals.values()].filter((item) => item.library && used.has(item.name)).map((item) => item.name)]; };
export const hsSourceOf = ({ checked }: HsAnalysis, owner: string) => { const own = checked.globals.get(owner); return own ? own.text.slice(own.start, own.end) : checked.source.slice(checked.main[0].start, checked.main.at(-1)!.end); };

/** An expression, and the library function it stands in if it is not from the program. */
export const hsAbout = (shown: Pick<HsShown, 'library' | 'owner' | 'text' | 'name'>) => (shown.library && !shown.name ? T('{#0} 里的 {#1}', hsNamed(shown.owner), shown.text) : shown.text);

// Strictness ------------------------------------------------------------------------------------------------------------

/** Functions the analysis is shown for: those of the program first. */
export const hsJudged = (analysis: Pick<HsAnalysis, 'checked' | 'units'>): HsGlobal[] => {
  const used = hsUnit(analysis, 'need').codes;
  const list = [...analysis.checked.globals.values()].filter((item) => item.params.length && used.has(item.name));
  return [...list.filter((item) => !item.library), ...list.filter((item) => item.library)];
};
/** The name of a parameter, or its place where the program gives it none. */
export const hsParamName = (item: HsGlobal, index: number) => (/^arg\d+$/.test(item.params[index].name) ? T('第 {#0} 个参数', index + 1) : item.params[index].name);
export function hsWhy({ strictness }: HsAnalysis, item: HsGlobal): { depth: number; text: string; needs: string[] | 'all' }[] {
  const names = new Map(item.params.map((own, index) => [own.id, hsParamName(item, index)]));
  return strictness.reasons(item.body, names).map(({ depth, core, needs }) => ({ depth, text: core.kind === 'fail' ? T('报错') : core.start === item.start && core.end === item.end ? T('整个函数') : hsShort(item.text.slice(core.start, core.end), 60), needs }));
}

// Messages --------------------------------------------------------------------------------------------------------------

const quoted = (list: string[]) => list.map((item) => `“${item}”`).join(T('、'));
function functionMessage(checked: HsChecked, unit: HsUnit, name: string): string {
  const own = checked.globals.get(name);
  const code = unit.codes.get(name)!;
  const pieces = code.ops.filter((op): op is HsOp & { op: 'suspend' } => op.op === 'suspend').map((op) => hsCodeText(unit.codes.get(op.code)!));
  const inner = [...unit.codes.values()].filter((item) => item.owner === name && item !== code && item.kind !== 'suspend').length;
  const forced = [...new Set(code.ops.flatMap((op) => ((op.op === 'force' || op.op === 'enter') && op.from.kind === 'reg' ? [code.registers[op.from.index]] : [])))].filter((item) => code.params.includes(item)).sort((left, right) => code.params.indexOf(left) - code.params.indexOf(right));
  const first = [...new Set(pieces)].slice(0, 3);
  return sentences([
    !own ? T('这是 main，从上往下执行。只有 print 真的要一个值，别的都可以往后放。')
      : own.params.length ? T('{#0} 的类型是 {#1}。', name, own.type) : T('{#0} 没有参数，类型是 {#1}。它自己就是一个挂起的表达式，第一次用到时才算。', name, own.type),
    ...(forced.length ? [T('传进来时可能还没有算过的有：{#0}。所以要用它的值以前，先去要一次（force）。', forced.map((item) => (/^arg\d+$/.test(item) ? T('第 {#0} 个参数', code.params.indexOf(item) + 1) : item)).join(T('、')))] : []),
    ...(pieces.length ? [T('{#0} 只是传出去、存起来或者起个名字，编译器先不算，只把代码和用到的变量收在一起，这叫挂起（suspend）。', `${quoted(first)}${new Set(pieces).size > 3 ? T(' 等') : ''}`)] : [T('这里没有一个表达式要挂起：要么马上就用，要么已经是现成的值。')]),
    ...(inner ? [T('里面还有匿名函数或局部函数，它们也带着用到的变量，和挂起差不多，只是多了参数。')] : []),
  ]);
}

function eventMessage(run: HsRun, index: number): string {
  const event = run.events[index];
  const shown = event.suspended.find((item) => item.number === event.about);
  const rest = index === run.events.length - 1 && run.hidden ? [T('后面还有 {#0} 件事，不再一件一件地显示。', run.hidden)] : [];
  switch (event.kind) {
    case 'suspend': return sentences([
      T('{#0} 的值现在还没有人要，先挂起，记作 #{#1}。', hsAbout(shown!), shown!.number),
      shown!.kept.length ? T('记下来的是代码和用到的变量：{#0}。', shown!.kept.map((item) => `${item.name} = ${item.value}`).join(T('，'))) : T('它不用外面的变量，只要记下代码。'),
      ...(shown!.kept.some((item) => item.value.includes('_')) ? [T('下划线是还没有算出来的部分。')] : []),
      ...rest,
    ]);
    case 'start': return sentences([
      shown!.name ? T('第一次用到 {#0}，现在才去算它（#{#1}）。', hsAbout(shown!), shown!.number) : T('现在真的要用 #{#0} 的值了，于是去算 {#1}。', shown!.number, hsAbout(shown!)),
      ...rest,
    ]);
    case 'done': return sentences([
      T('#{#0} 算好了，是 {#1}。把值写回原来的地方，代码和变量都可以扔掉。', shown!.number, event.text),
      ...(event.text.includes('_') ? [T('只算到最外面一层，下划线的部分还没有人要。')] : []),
      ...(event.younger ? [T('这个值是刚刚造出来的，比 #{#0} 新：老的对象指向了新的对象。', shown!.number)] : []),
      ...rest,
    ]);
    case 'again': return sentences([T('又用到 #{#0}，它已经算过了，直接拿 {#1}。换名调用到了这里要重新算一遍。', shown!.number, event.text), ...rest]);
    case 'print': return sentences([T('打印出 {#0}。', event.text), ...rest]);
    case 'trace': return sentences([T('执行到 trace，它打印出 {#0}，让我们看到现在才算到这里。', event.text), ...rest]);
    case 'end': return sentences([T('执行停在这里。'), event.text, ...(run.half ? [T('这一行刚打印到 {#0}。', run.half)] : [])]);
  }
}

const judge = (is: boolean) => (is ? T('一定会用到') : T('不一定会用到'));
function roundMessage({ checked, units, strictness }: Pick<HsAnalysis, 'checked' | 'units' | 'strictness'>, round: number): string {
  const { rounds } = strictness;
  const last = round === rounds.length - 1;
  const judged = hsJudged({ checked, units });
  if (round === 0) return sentences([
    T('现在换一个角度：哪些参数反正一定会用到？这些就不用挂起，先算好再传，结果不变。'),
    T('先大胆地假设每个函数的每个参数都一定会用到，然后一轮一轮地检查函数体，把说错的改过来。'),
    ...(last ? [T('检查一遍，没有一个要改，所以分析到这里就结束。')] : []),
  ]);
  const before = rounds[round - 1];
  const changed = judged.flatMap((item) => rounds[round].get(item.name)!.strict.flatMap((is, index) => (is !== before.get(item.name)!.strict[index] ? [T('{#0}：{#1} {#2}', hsNamed(item.name), hsParamName(item, index), judge(is))] : [])));
  return sentences([
    T('用上一轮的结论再看一遍每个函数体。'),
    changed.length ? T('改过来的有：{#0}。', `${changed.slice(0, 3).join(T('；'))}${changed.length > 3 ? T(' 等') : ''}`) : T('这一轮改的是哪些函数会不会返回，参数的结论没有变。'),
    ...(last ? [T('再看一遍，什么也没有变，所以分析到这里就结束。')] : []),
  ]);
}

/** What was printed before the run ended, for comparing two ways. */
export const hsPrinted = (run: HsRun) => run.log.filter((item) => item.kind === 'print').map((item) => item.text);
export type HsVerdict = 'same' | 'order' | 'different' | 'endless' | 'impossible';
/** How the result of a way compares with that of call by need. */
export function hsVerdict(analysis: Pick<HsAnalysis, 'units' | 'runs'>, way: HsWayId): HsVerdict {
  const run = hsRunOf(analysis, way);
  const need = hsRunOf(analysis, 'need')!;
  if (!run) return 'impossible';
  if (run.end && (run.end.kind === 'steps' || run.end.kind === 'text') && run.end.kind !== need.end?.kind) return 'endless';
  const plain = (item: HsRun) => JSON.stringify([hsPrinted(item), Boolean(item.end)]);
  if (plain(run) !== plain(need)) return 'different';
  return JSON.stringify(run.log.map((item) => item.text)) === JSON.stringify(need.log.map((item) => item.text)) ? 'same' : 'order';
}

function completeMessage(analysis: Pick<HsAnalysis, 'units' | 'runs'>): string {
  const [value, name, need, strict] = HS_WAYS.map((way) => hsRunOf(analysis, way.id));
  const verdict = hsVerdict(analysis, 'value');
  const never = need!.suspended - need!.touched;
  return sentences([
    T('按需调用时，挂起的表达式有 {#0} 个，其中从来没有算过的有 {#1} 个。', need!.suspended, never),
    ...(name!.evaluations > need!.evaluations && !name!.end ? [T('换名调用不记下结果，同样的表达式要算很多遍：一共算了 {#0} 次，按需调用只要 {#1} 次。', name!.evaluations, need!.evaluations)] : []),
    ...(name!.end?.kind === 'steps' && !need!.end ? [T('换名调用不记下结果，同样的表达式算了一遍又一遍，超过 {#0} 步还没有算完。', HS_LIMITS.steps)] : []),
    ...(strict!.suspended < need!.suspended ? [T('严格性分析看出有些参数一定会用到，挂起的减少到 {#0} 个，执行的步数从 {#1} 降到 {#2}。', strict!.suspended, need!.steps, strict!.steps)] : []),
    verdict === 'impossible' ? T('按值调用做不到：{#0}', hsUnit(analysis, 'value').impossible!)
      : verdict === 'endless' ? T('按值调用超过 {#0} 步还没有算完：它总要先把参数算完，不管用不用得到。', HS_LIMITS.steps)
        : verdict === 'different' ? T('按值调用的结果不一样：它去算一个还没有人要的值，停在了那里。')
          : value!.steps < strict!.steps ? T('按值调用什么也不挂起，步数最少，只有 {#0}。', value!.steps)
            : value!.steps === strict!.steps ? T('这样就和按值调用一样快了，都是 {#0} 步。', value!.steps)
              : T('按值调用要 {#0} 步，没有占到便宜：不管用不用得到，它都先算。', value!.steps),
    ...(verdict === 'order' ? [T('按值调用打印的结果相同，但是 trace 出现的先后不同，所以有副作用的代码不能这样随意推迟。')] : []),
    ...(need!.ring ? [T('写回结果以后，数据连成了一个环，只靠引用计数收不回来。')] : []),
  ]);
}

export function analyzeLazyEval(source: string): { ok: true; analysis: HsAnalysis } | { ok: false; issue: AutomataIssue } {
  try {
    const checked = checkHs(parseHs(source));
    const strictness = new HsStrictness(checked);
    const units = HS_WAYS.map((way) => compileHs(checked, way.id, strictness));
    const runs = units.map((unit) => (unit.impossible ? undefined : runHs(unit, unit.way === 'need')));
    const partial = { checked, strictness, units, runs };
    const need = hsUnit(partial, 'need');
    const { events } = hsRunOf(partial, 'need')!;
    const frames: HsFrame[] = [
      ...[...checked.globals.values()].filter((item) => !item.library).map(({ name }): HsFrame => ({ kind: 'function', name, message: functionMessage(checked, need, name) })),
      { kind: 'function', name: 'main', message: functionMessage(checked, need, 'main') },
      ...events.map((_, event): HsFrame => ({ kind: 'event', event, message: eventMessage(hsRunOf(partial, 'need')!, event) })),
      ...(hsJudged(partial).length ? strictness.rounds.map((_, round): HsFrame => ({ kind: 'round', round, message: roundMessage(partial, round) })) : []),
      { kind: 'complete', message: completeMessage(partial) },
    ];
    return { ok: true, analysis: { source, ...partial, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: { message: error.diagnostic.message, start: error.diagnostic.start, end: error.diagnostic.end } };
    throw error;
  }
}
export type { HsEvent as HsMoment, HsSignature, HsSpan };
