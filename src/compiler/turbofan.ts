import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { tfBuild, tfGeneric, tfJoin, tfLabel, tfObserve, tfRepresent, tfSequence, tfTyped, type TfChoice, type TfGraph, type TfHeld, type TfHint, type TfMerge, type TfRewrite } from './turbograph';
import { parseTurbo, TF_BUILTIN, tfOperate, tfText, type TfExpr, type TfFunction, type TfOperator, type TfSmi, type TfSource, type TfSpan, type TfValue } from './turbolang';
import { tmAdd, tmHeld, TmHeap, tmIsFree, tmLibrary, tmLower, tmRun, tmZero, TM_CALL, type TmBuiltin, type TmCode, type TmCount, type TmRun } from './turbomachine';

// Lab 94: what happens to a JavaScript operator between the interpreter and the processor. The interpreter runs builtins
// and notes down what it sees; the compiler turns the operators into a graph and lowers it level by level; the machine
// code of both comes from the same expansions. Every call is then really run on tagged words.

export type TfSite = TfExpr & { kind: 'operator' };
export interface TfSeen { site: number; left: TfHeld; right?: TfHeld; result: TfHeld; hint: TfHint; before?: TfHint; after: TfHint }
/** One call that the interpreter runs, or finishes from operator `from` on. */
export interface TfInterpreted { value?: TfValue; crash?: { site: number; reason: string }; count: TmCount; seen: TfSeen[] }
export interface TfDeopt { reason: string; site: number; /** The operator at which the interpreter goes on. */ resume: number }
export interface TfCallRun {
  call: number;
  args: TfValue[];
  /** What JavaScript says. */
  expected: TfValue;
  value?: TfValue;
  crash?: string;
  optimized?: { run: TmRun; heap: TmHeap };
  deopt?: TfDeopt;
  interpreted?: TfInterpreted;
  count: TmCount;
  /** The same call with the builtins alone. */
  plain: TmCount;
}
/** The nodes one operator of the program became on each level. */
export interface TfLevels { site: number; hint: TfHint; built: string; typed: string[]; lowered: string[]; machine: number }
type Shared = { message: string };
export type TfFrame = Shared & (
  | { kind: 'feedback'; call: number; seen: TfSeen[]; hints: (TfHint | undefined)[]; value: TfValue; crash?: string; count: TmCount }
  | { kind: 'build'; graph: TfGraph }
  | { kind: 'typed'; graph: TfGraph; rewrites: TfRewrite[]; merged: TfMerge[] }
  | { kind: 'needs'; graph: TfGraph; choices: TfChoice[] }
  | { kind: 'lowered'; graph: TfGraph; changed: number[] }
  | { kind: 'generic'; graph: TfGraph; calls: number[]; merged: TfMerge[] }
  | { kind: 'machine'; code: TmCode }
  | { kind: 'builtin'; name: string }
  | { kind: 'call'; run: TfCallRun }
  | { kind: 'complete' }
);
export interface TfAnalysis {
  source: string;
  fn: TfFunction;
  smi: TfSmi;
  sites: TfSite[];
  hints: TfHint[];
  final: TfGraph;
  code: TmCode;
  library: TmBuiltin[];
  warm: { args: TfValue[]; expected: TfValue; run: TfInterpreted }[];
  calls: TfCallRun[];
  levels: TfLevels[];
  frames: TfFrame[];
}
export type TfResult = { ok: true; analysis: TfAnalysis } | { ok: false; issue: Diagnostic };

export const tfCallText = (fn: TfFunction, args: TfValue[]) => `${fn.name}(${args.map(tfText).join(', ')})`;
export const tfSiteText = (source: string, site: TfSpan) => source.slice(site.start, site.end);
export const tfSame = (a: TfValue, b: TfValue) => Object.is(a, b);
/** What a hint means, in words. */
export function tfHintText(hint: TfHint): string {
  switch (hint) {
    case 'SignedSmall': return T('两边和结果都是 Smi');
    case 'Number': return T('都是数字，不全是 Smi');
    case 'NumberOrOddball': return T('有过 true、false、null 或 undefined');
    case 'String': return T('两边都是字符串');
    case 'Any': return T('什么都有过，不再推测');
  }
}

/** The function as JavaScript runs it. */
function reference(fn: TfFunction, args: TfValue[]): TfValue {
  const locals = new Map<string, TfValue>();
  const value = (expr: TfExpr): TfValue => {
    switch (expr.kind) {
      case 'constant': return expr.value;
      case 'param': return args[expr.index];
      case 'local': return locals.get(expr.name);
      case 'operator': return tfOperate(expr.operator, value(expr.args[0]), expr.args[1] && value(expr.args[1]));
    }
  };
  for (const item of fn.lets) locals.set(item.name, value(item.value));
  return value(fn.result);
}
/** Runs a call with the builtins; `from` skips what the optimized code has already done, `hints` collects the feedback. */
function interpret(fn: TfFunction, args: TfValue[], smi: TfSmi, library: Map<string, TmBuiltin>, from = 0, hints?: (TfHint | undefined)[]): TfInterpreted {
  const heap = new TmHeap(smi);
  const words = args.map((value) => heap.word(value));
  const locals = new Map<string, bigint>();
  const seen: TfSeen[] = [];
  let count = tmZero();
  let crash: TfInterpreted['crash'];
  const value = (expr: TfExpr): bigint => {
    switch (expr.kind) {
      case 'constant': return heap.word(expr.value);
      case 'param': return words[expr.index];
      case 'local': return locals.get(expr.name)!;
      case 'operator': {
        const inputs = expr.args.map(value);
        const [left, right] = inputs.map((word) => tmHeld(heap, word));
        const { result, hint } = tfObserve(expr.operator, smi, left, right);
        const before = hints?.[expr.site];
        if (hints) hints[expr.site] = tfJoin(before, hint);
        seen.push({ site: expr.site, left, right, result, hint, before, after: hints?.[expr.site] ?? hint });
        const run = tmRun(library.get(TF_BUILTIN[expr.operator])!.code, inputs, heap, library);
        if (expr.site >= from) count = tmAdd(tmAdd(count, run.count), TM_CALL);
        if (run.end.kind === 'value') return run.end.word;
        // The page goes on with the right value, so that the feedback of the other operators can still be shown.
        crash ??= { site: expr.site, reason: run.end.reason };
        return heap.word(result.value, result.heap);
      }
    }
  };
  for (const item of fn.lets) locals.set(item.name, value(item.value));
  const word = value(fn.result);
  return { ...(crash ? { crash } : { value: heap.read(word) }), count, seen };
}

function levelsOf(sites: TfSite[], hints: TfHint[], graphs: { built: TfGraph; typed: TfGraph; final: TfGraph }, code: TmCode): TfLevels[] {
  const labels = (graph: TfGraph, site: number) => tfSequence(graph).filter((node) => node.site === site).map(tfLabel);
  const placed = new Set(code.blocks.flatMap((block) => block.nodes));
  return sites.map(({ site }) => ({
    site, hint: hints[site], built: labels(graphs.built, site)[0] ?? '', typed: labels(graphs.typed, site), lowered: labels(graphs.final, site),
    machine: [...code.nodes.values()].filter((node) => placed.has(node.id) && !tmIsFree(node.op) && node.from !== undefined && graphs.final.nodes.get(node.from)?.site === site).length,
  }));
}

function analyze(code: string): TfAnalysis {
  const source: TfSource = parseTurbo(code);
  const { fn, smi } = source;
  const sites = source.sites as TfSite[];
  const used = [...new Set(sites.map((site) => TF_BUILTIN[site.operator]))];
  const spare = source.builtins.find((item) => !used.includes(item.name));
  if (spare) throw new CompileError({ stage: 'turbofan', message: T('函数 {#0} 里没有用到内置函数 {#1} 的运算。', fn.name, spare.name), start: spare.start, end: spare.end });
  const library = tmLibrary(used, source.builtins, smi);
  const frames: TfFrame[] = [];
  const textOf = (site: number) => tfSiteText(code, sites[site]);

  const hints: (TfHint | undefined)[] = [];
  const warm = source.warm.map((call, index) => {
    const run = interpret(fn, call.args, smi, library, 0, hints);
    const expected = reference(fn, call.args);
    const changed = run.seen.filter((item) => item.before !== item.after);
    const message = sentences([
      T('第 {#0} 次调用 {#1}：解释器用内置函数算每个运算，顺便记下两边是什么。', index + 1, tfCallText(fn, call.args)),
      index === 0 ? T('这是第一次，每个运算都有了第一条反馈。') : changed.length ? T('反馈放宽了：{#0}。', changed.map((item) => T('{#0} 从 {#1} 变成 {#2}', textOf(item.site), item.before!, item.after)).join(T('；'))) : T('没有看到新的情况，反馈不变。'),
      ...(run.crash ? [T('{#0} 的内置函数读错了内存：{#1}。', textOf(run.crash.site), run.crash.reason)] : !tfSame(run.value!, expected) ? [T('内置函数算出 {#0}，JavaScript 的结果是 {#1}。', tfText(run.value!), tfText(expected))] : []),
    ]);
    frames.push({ kind: 'feedback', message, call: index, seen: run.seen, hints: [...hints], value: expected, crash: run.crash?.reason, count: run.count });
    return { args: call.args, expected, run };
  });

  const known = hints as TfHint[];
  const built = tfBuild(fn, known);
  const guesses = [...built.nodes.values()].filter((node) => node.op.startsWith('Speculative')).length;
  const plain = [...built.nodes.values()].filter((node) => node.op.startsWith('JS')).length;
  frames.push({ kind: 'build', graph: built, message: sentences([
    T('编译开始：每个运算变成一个节点，箭头从输入指向使用它的节点。'),
    ...(guesses ? [T('{#0} 个运算照反馈推测操作数的样子，节点名字里带 Speculative；猜错了就逆优化。', guesses)] : []),
    ...(plain ? [T('{#0} 个运算没有可用的推测，保持 JavaScript 的意思，名字以 JS 开头。', plain)] : []),
  ]) });

  const typed = tfTyped(built);
  frames.push({ kind: 'typed', graph: typed.graph, rewrites: typed.rewrites, merged: typed.merged, message: sentences([
    T('从输入往结果推出每个值可能是什么。参数什么都可能，常数只有一个值，运算的结果由两边决定。'),
    typed.rewrites.length ? T('有 {#0} 个节点因此能换成更具体的节点。', typed.rewrites.length) : T('这一次没有节点能只凭类型换掉。'),
  ]) });

  const lowered = tfRepresent(typed.graph, smi);
  frames.push({ kind: 'needs', graph: typed.graph, choices: lowered.choices, message: sentences([
    T('反过来从结果往输入看：每个值有多少会被用到。只用低 32 位的值，溢出不要紧；没人在乎 -0 的地方，也不用检查 -0。'),
    T('再给每个值选一种存法：32 位整数、浮点数、真假，或者标记值。'),
  ]) });
  const changed = [...lowered.graph.nodes.values()].filter((node) => !/Constant$/.test(node.op) && typed.graph.nodes.get(node.id)?.op !== node.op).map((node) => node.id);
  const checks = [...lowered.graph.nodes.values()].filter((node) => node.op.startsWith('Check')).length;
  frames.push({ kind: 'lowered', graph: lowered.graph, changed, message: sentences([
    T('按选好的存法换掉中间层的节点。存法和使用者要的不一样，就在中间插一个转换。'),
    checks ? T('推测过的地方，转换里带着检查，一共 {#0} 个；检查不通过就逆优化。', checks) : T('这个图里没有检查，所以编译出来的代码不会逆优化。'),
  ]) });

  const generic = tfGeneric(lowered.graph);
  const final = generic.graph;
  if (generic.calls.length || generic.merged.length) frames.push({ kind: 'generic', graph: final, calls: generic.calls, merged: generic.merged, message: sentences([
    ...(generic.calls.length ? [T('剩下的 {#0} 个 JavaScript 运算改成调用内置函数，和解释器用的是同一份代码。', generic.calls.length)] : []),
    ...(generic.merged.length ? [T('去掉 {#0} 个多余的节点：算过的不再算，查过的不再查。', generic.merged.length)] : []),
  ]) });

  const machine = tmLower(final, smi);
  const placed = machine.blocks.reduce((sum, block) => sum + block.nodes.length, 0);
  frames.push({ kind: 'machine', code: machine, message: sentences([
    T('最后一层：每个节点展开成处理器做得了的操作，一共 {#0} 个，分在 {#1} 个基本块里。', placed, machine.blocks.length),
    smi === 32 ? T('Smi 是 32 位的：取出整数要右移 32 位，装回去左移 32 位。') : T('Smi 是 31 位的：取出整数要右移 1 位；装回去时自己加自己，溢出了就放进 HeapNumber。'),
  ]) });
  const shown = source.builtins[0]?.name ?? used[0];
  frames.push({ kind: 'builtin', name: shown, message: sentences([
    T('内置函数 {#0} 用一串宏写成。每个宏代表几个机器级的节点，和刚才降低时用的是同一套展开。', shown),
    T('所以它不用另写汇编：换一种处理器，后端改了，内置函数也跟着能用。'),
  ]) });

  let live = true;
  const calls = source.later.map((call, index): TfCallRun => {
    const { args } = call;
    const expected = reference(fn, args);
    const alone = interpret(fn, args, smi, library);
    const made: TfCallRun = { call: index, args, expected, count: tmZero(), plain: alone.count };
    if (!live) Object.assign(made, { interpreted: alone, value: alone.value, crash: alone.crash?.reason, count: alone.count });
    else {
      const heap = new TmHeap(smi);
      const run = tmRun(machine, args.map((value) => heap.word(value)), heap, library);
      made.optimized = { run, heap };
      made.count = run.count;
      if (run.end.kind === 'value') made.value = heap.read(run.end.word);
      else if (run.end.kind === 'crash') made.crash = run.end.reason;
      else {
        live = false;
        const site = final.nodes.get(machine.nodes.get(run.end.node)!.from!)!.site!;
        // The interpreter goes back to the last point after which nothing with an effect has happened.
        const resume = Math.max(0, ...[...final.nodes.values()].filter((node) => node.op === 'Call' && node.ordered && node.site! < site).map((node) => node.site! + 1));
        const rest = interpret(fn, args, smi, library, resume);
        Object.assign(made, { deopt: { reason: run.end.reason, site, resume }, interpreted: rest, value: rest.value, crash: rest.crash?.reason, count: tmAdd(run.count, rest.count) });
      }
    }
    const text = tfCallText(fn, args);
    frames.push({ kind: 'call', run: made, message: sentences([
      made.deopt ? T('{#0}：检查 {#1} 时发现“{#2}”，逆优化。解释器从 {#3} 接着算。', text, textOf(made.deopt.site), made.deopt.reason, textOf(made.deopt.resume))
        : made.optimized ? T('{#0} 用编译出来的代码算完，执行了 {#1} 个机器级操作。', text, made.count.nodes)
          : T('{#0}：编译出来的代码已经作废，由解释器用内置函数算。', text),
      made.crash ? T('内置函数读错了内存：{#0}。', made.crash) : tfSame(made.value!, expected) ? T('结果是 {#0}。', tfText(expected)) : T('算出 {#0}，JavaScript 的结果是 {#1}。', tfText(made.value!), tfText(expected)),
    ]) });
    return made;
  });

  const wrong = [...warm.map((item) => item.run.crash || !tfSame(item.run.value!, item.expected)), ...calls.map((item) => item.crash || !tfSame(item.value!, item.expected))].filter(Boolean).length;
  frames.push({ kind: 'complete', message: wrong
    ? T('{#0} 次调用里有 {#1} 次和 JavaScript 不一样。错的是自己写的内置函数：谁调用它，谁就跟着错。', warm.length + calls.length, wrong)
    : T('{#0} 次调用的结果都和 JavaScript 一样。下面按运算对照每一层的节点，再比较两种算法各执行了多少操作。', warm.length + calls.length) });
  return { source: code, fn, smi, sites, hints: known, final, code: machine, library: [...library.values()], warm, calls, levels: levelsOf(sites, known, { built, typed: typed.graph, final }, machine), frames };
}
export function analyzeTurbofan(code: string): TfResult {
  try {
    return { ok: true, analysis: analyze(code) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
export type { TfOperator };
