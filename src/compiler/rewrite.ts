import { sentences, T } from '../i18n';
import { checkRule, runFunc, sampleInputs, type Verdict } from './rewritecheck';
import { buildFunc, parseFunction, type GoFunction } from './rewritefunc';
import { CompileError, type Diagnostic } from './model';
import { opByName } from './rewriteops';
import { fileCode, opCode, opConstant, parseRules, RW_LIMITS, type CodeLine, type Rule, type RuleFile, type RuleSet, type Span } from './rewritelang';
import { applyRules, notLowered, snapshot, type BlockShot, type Change, type PassName, type PassRun, type Stop, type ValueShot } from './rewriterun';

// Lab 81: a small language for rewrite rules (chapters 24 and 30). The rules become code that matches patterns, the
// code rewrites a function in SSA form until nothing changes, and a second file of rules turns the operations into
// those of a machine. The steps of the page are made here from the real results of the other rewrite… files.

export { RW_LIMITS } from './rewritelang';
export type { BlockShot, Change, CodeLine, PassName, PassRun, Rule, RuleFile, Span, Stop, ValueShot, Verdict };

export type RwPhase = 'rules' | 'ssa' | 'opt' | 'lower' | 'check';
export interface RwFrame {
  message: string;
  phase: RwPhase;
  span?: Span;
  /** The rules of one line; more than one when the line holds (A|B). */
  rules?: readonly Rule[];
  code?: readonly CodeLine[];
  /** What changed; values that die one after another share a step. */
  changes?: readonly Change[];
  /** The function to show, and the text of values that are new in it. */
  state?: readonly BlockShot[];
  removed?: readonly string[];
  verdict?: Verdict;
}
export interface RwRow { readonly inputs: readonly string[]; readonly results: readonly (string | undefined)[] }
export interface RwAnalysis {
  source: string;
  sets: RuleSet[];
  go: GoFunction;
  start: readonly BlockShot[];
  passes: PassRun[];
  /** Operations that no machine knows are left at the end. */
  left: string[];
  verdicts: Verdict[];
  /** How often each line of rules was used, by the start of the line. */
  used: ReadonlyMap<number, number>;
  names: string[];
  rows: RwRow[];
  /** Which columns `rows` has. */
  columns: ('start' | PassName)[];
  frames: RwFrame[];
}
export type RwResult = { ok: true; analysis: RwAnalysis } | { ok: false; issue: Diagnostic };

const list = (items: readonly string[]) => items.join(T('、'));
export const ruleText = (rule: Rule) => `${rule.match}${rule.condition ? ` && ${rule.condition}` : ''} => ${rule.result}`;

/* -------------------------------------------------------------- reading */

interface Part { readonly text: string; readonly start: number; readonly line: number }
function split(source: string): Part[] {
  const parts: Part[] = [{ text: '', start: 0, line: 1 }];
  let at = 0;
  source.split('\n').forEach((text, index) => {
    const last = parts.length - 1;
    if (/^%%\s*$/.test(text)) parts.push({ text: '', start: at + text.length + 1, line: index + 2 });
    else parts[last] = { ...parts[last]!, text: `${parts[last]!.text}${text}\n` };
    at += text.length + 1;
  });
  return parts;
}
function read(source: string): { sets: RuleSet[]; go: GoFunction } {
  const fail = (message: string, start: number, end: number): never => { throw new CompileError({ stage: 'parse', message, start, end: Math.max(end, start + 1) }); };
  if (source.length > RW_LIMITS.source) fail(T('输入太长，最多 {#0} 个字符。', RW_LIMITS.source), RW_LIMITS.source, source.length);
  const parts = split(source);
  if (parts.length < 2) fail(T('先写规则，再单独写一行 %%，最后写一个 Go 函数。'), 0, source.length);
  if (parts.length > 3) fail(T('最多三段：通用规则、机器规则和函数，中间用 %% 隔开。'), parts[3]!.start - 3, parts[3]!.start - 1);
  const files: RuleFile[] = ['generic', 'AMD64'];
  const sets = parts.slice(0, -1).map((part, index) => parseRules(files[index]!, part.text, part.start, part.line));
  return { sets, go: parseFunction(source, parts.at(-1)!.start) };
}

/* ------------------------------------------------------------ first step */

function ruleFrame(set: RuleSet, rules: readonly Rule[]): RwFrame {
  const [rule] = rules as [Rule];
  const others = (rule.block ? set.byBlock : set.byOp).get(rule.op)!.filter((one) => one.line !== rule.line);
  const code = rule.block || rule.ellipsis ? fileCode(set).filter((line) => line.rule && rules.includes(line.rule)) : opCode(set, rule.op);
  const name = rule.block ? `rewriteBlock${set.file}` : `rewriteValue${set.file}_${opConstant(rule.op)}`;
  return {
    phase: 'rules', span: rule.span, rules, code,
    message: sentences([
      rule.ellipsis ? T('第 {#0} 行：看到 {#1} 就换成 {#2}。三个点表示参数和数字照搬，所以只要一句赋值。', rule.line, rule.op, rule.ellipsis)
        : rule.block ? T('第 {#0} 行是基本块的规则：看到以 {#1} 结尾的基本块就检查它的控制值。', rule.line, rule.op)
          : T('第 {#0} 行：看到操作码 {#1} 就拿箭头左边的模式去比。', rule.line, rule.op),
      rule.condition && T('模式对上以后，还要 {#0} 成立。', rule.condition),
      rules.length > 1 && T('竖线表示几选一，这一行展开成 {#0} 条规则，下面是第一条。', rules.length),
      rule.commutes > 0 && T('{#0} 可以交换两个参数，所以生成的代码套了一层循环，两种次序都试。', commutative(rule)),
      others.length > 0 && T('同一个操作码的规则写在同一个函数 {#0} 里，按文件里的先后次序试。', name),
    ]),
  };
}
/** The first operation of the pattern whose two arguments are tried in both orders. */
function commutative(rule: Rule): string {
  return [...rule.match.matchAll(/\(([A-Za-z]\w*)/g)].map((found) => found[1]!).find((op) => opByName.get(op)?.commutative) ?? rule.op;
}

/* ---------------------------------------------------------- the rewriting */

const count = (blocks: readonly BlockShot[]) => blocks.reduce((sum, block) => sum + block.values.length, 0);
function changeText(changes: readonly Change[]): string {
  const [change] = changes as [Change];
  const { before, after, rule, made } = change;
  const at = list(changes.map((one) => one.at));
  switch (change.kind) {
    case 'rule':
      return sentences([
        T('{#0} 和第 {#1} 行的规则对上了。', at, rule!.line),
        change.swapped && T('要把两个参数交换一下才对得上。'),
        rule!.ellipsis ? T('只换操作码，参数不动。') : before === after ? T('改完和原来一模一样。') : undefined,
        made.length > 0 && T('为了写出结果，新造了 {#0}。', list(made.map((text) => text.split(' ')[0]!))),
      ]);
    case 'copies': return T('{#0} 的参数里有 Copy。Copy 只是另一个值的别名，直接换成它的来源。', at);
    case 'phi': return T('{#0} 是 Phi，可是几条路带来的是同一个值，不用再选，改成 Copy。', at);
    case 'dead': return T('没有人再用 {#0}（使用次数是 0），标成 Invalid。它们用到的值也就少了一次使用。', at);
    case 'control': return T('{#0} 的控制值是 Copy，换成它的来源。', at);
  }
}
function stopText(stop: Stop): string {
  switch (stop) {
    case 'cycle': return T('这一轮结束时，函数又变回了以前出现过的样子，只是值的编号不同。规则互相抵消，永远停不下来，所以停在这里。');
    case 'limit': return T('改了 {#0} 轮还没有停，或者值超过了 {#1} 个。规则每次都能造出新的可以改写的式子，不会有尽头，这里停下。', RW_LIMITS.iterations, RW_LIMITS.values);
    case 'panic': return T('计算结果里的数字时，编译器自己出错了，比如用负数当移位的位数。条件没有挡住这种情况。');
  }
}
function passFrames(run: PassRun, set: RuleSet): RwFrame[] {
  const phase = run.name;
  if (!set.rules.length) return [];
  const frames: RwFrame[] = [{
    phase, state: run.before,
    message: run.name === 'opt'
      ? T('开始改写。一轮一轮地走：每一轮从头到尾看每个基本块和每个值，每个值最多用一条规则；只要这一轮改过东西，就再来一轮。')
      : T('换成第二段的规则，用同一套办法再走一遍。这一次的目的不是化简，而是把通用的操作码都换成 AMD64 的，叫做降低（Lowering）。'),
  }];
  const { changes } = run;
  let state = run.before;
  for (let index = 0; index < changes.length; index++) {
    const group = [changes[index]!];
    while (group[0]!.kind === 'dead' && changes[index + 1]?.kind === 'dead' && changes[index + 1]!.round === group[0]!.round) group.push(changes[++index]!);
    const change = group.at(-1)!;
    if (!change.state) {
      frames.push({ phase, state, message: T('后面还有 {#0} 处改动，不再逐个显示。', changes.length - index + group.length - 1) });
      break;
    }
    ({ state } = change as { state: readonly BlockShot[] });
    frames.push({ phase, changes: group, state, span: change.rule?.span, message: changeText(group) });
    const next = changes[index + 1];
    if (next && next.round === change.round) continue;
    const own = changes.filter((one) => one.round === change.round).length;
    if (next) frames.push({ phase, state, message: T('第 {#0} 轮改了 {#1} 处。改过的地方可能又对得上别的规则，所以从头再看一轮。', change.round, own) });
  }
  if (run.stop) {
    frames.push({ phase, state: run.after, message: stopText(run.stop) });
    return frames;
  }
  const used = new Set(changes.flatMap((change) => change.rule ? [change.rule.line] : []));
  const idle = [...new Set(set.rules.map((rule) => rule.line))].filter((line) => !used.has(line));
  frames.push({
    phase, state: run.clean, removed: run.removed,
    message: sentences([
      run.rounds === 0 ? T('走了一轮，没有一条规则对得上，函数不变。') : T('再看一轮，没有东西可以改了，这就是不动点。一共改了 {#0} 轮。', run.rounds),
      run.removed.length > 0 && T('接着删掉没有人用的值：{#0}。', list(run.removed)),
      T('值从 {#0} 个变成 {#1} 个。', count(run.before), count(run.clean)),
      idle.length > 0 && T('没有用上的规则：第 {#0} 行。', list(idle.map(String))),
    ]),
  });
  return frames;
}

/* ------------------------------------------------------------- the checks */

function checkFrames(analysis: Omit<RwAnalysis, 'frames'>): RwFrame[] {
  const { verdicts, rows, passes, left } = analysis;
  const frames: RwFrame[] = [];
  const lines = new Set<number>();
  for (const verdict of verdicts) {
    const { rule, wrong } = verdict;
    if (!wrong || lines.has(rule.span.start)) continue;
    lines.add(rule.span.start);
    const given = wrong.given.map(({ name, value }) => `${name} = ${value}`).join(T('，'));
    frames.push({
      phase: 'check', verdict, span: rule.span, rules: [rule],
      message: sentences([
        T('第 {#0} 行的规则是错的。', rule.line),
        wrong.panic ? T('反例：{#0}。这时连结果里的数字都算不出来。', given)
          : T('反例：{#0}。改写之前的值是 {#1}，之后是 {#2}。', given, wrong.before, wrong.after),
      ]),
    });
  }
  const bad = rows.filter((row) => row.results.some((value) => value !== row.results[0])).length;
  const stopped = passes.some((run) => run.stop);
  frames.push({
    phase: 'check',
    message: sentences([
      lines.size > 0 ? T('有反例的规则一共 {#0} 行。', lines.size) : T('用几百组特殊的值试每一条规则，没有找到反例。这是测试，不是证明。'),
      stopped ? T('改写没有停下来，所以没有改写以后的函数可以比较。')
        : bad > 0 ? T('再用 {#0} 组参数执行改写前后的函数，有 {#1} 组结果不一样。', rows.length, bad)
          : lines.size > 0 ? T('可是用 {#0} 组参数执行改写前后的函数，结果都一样：这个函数碰巧没有踩到。', rows.length)
            : T('再用 {#0} 组参数执行改写前后的函数，结果都一样。', rows.length),
      left.length > 0 && T('还有值没有换成机器的操作码，真编译器会在这里报错：{#0}。', list(left.map((text) => text.split(' <')[0]!))),
    ]),
  });
  return frames;
}

export function analyzeRewrite(source: string): RwResult {
  try {
    const { sets, go } = read(source);
    const func = buildFunc(go);
    const start = snapshot(func);
    const names = go.params.map((param) => param.name);
    const inputs = sampleInputs(names, 40);
    const run = () => inputs.map((input) => runFunc(func, input)?.toString());
    const columns: RwAnalysis['columns'] = ['start'];
    const results = [run()];
    const passes: PassRun[] = [];
    for (const [index, name] of (['opt', 'lower'] as const).entries()) {
      if (!sets[index] || passes.at(-1)?.stop) break;
      const pass = applyRules(func, sets[index], name);
      passes.push(pass);
      if (!pass.stop && sets[index].rules.length) { columns.push(name); results.push(run()); }
    }
    const rules = sets.flatMap((set) => set.rules);
    const verdicts = rules.map((rule) => checkRule(rule, Math.min(400, Math.ceil(16000 / rules.length))));
    const used = new Map<number, number>();
    for (const change of passes.flatMap((pass) => pass.changes)) if (change.rule) used.set(change.rule.span.start, (used.get(change.rule.span.start) ?? 0) + 1);
    const analysis = {
      source, sets, go, start, passes, verdicts, used, names, columns,
      left: passes.length === 2 && !passes[1]!.stop ? notLowered(func) : [],
      rows: inputs.map((input, row): RwRow => ({ inputs: names.map((name) => String(input.get(name))), results: results.map((column) => column[row]) })),
    };
    const frames: RwFrame[] = sets.flatMap((set) => [...new Set(set.rules.map((rule) => rule.span.start))].map((start) => ruleFrame(set, set.rules.filter((rule) => rule.span.start === start))));
    frames.push({
      phase: 'ssa', state: start, span: go.span,
      message: T('函数变成 SSA。每一行是一个值：编号、操作码、尖括号里的类型、方括号里的数字和参数。每个值只算一次，后面写的是有几处用到它。'),
    });
    passes.forEach((pass, index) => frames.push(...passFrames(pass, sets[index]!)));
    frames.push(...checkFrames(analysis));
    return { ok: true, analysis: { ...analysis, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
