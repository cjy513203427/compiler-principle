import { sentences, T } from '../i18n';
import { analyzeLiveness, analyzeReachingDefinitions, referencedVariables, type DataflowAnalysis } from './dataflow';
import type { DominanceAnalysis } from './dominance';
import { instructionText } from './ir';
import { analyzeLoopOptimization, findWhileLoops, measure, MIRRORED, type LoopRun, type ValueRange } from './loopopt';
import type { Instruction } from './model';
import { compareVmExecutions } from './outssa';
import { mayTrap } from './redundancy';
import type { Execution } from './vm';

type Binary = Extract<Instruction, { op: 'binary' }>;
const MAX_PASSES = 200;

export type IvelimVersionId = 'original' | 'reduced' | 'lftr' | 'liveness' | 'adce' | 'unsigned';
export const IVELIM_VERSIONS: IvelimVersionId[] = ['original', 'reduced', 'lftr', 'liveness', 'adce', 'unsigned'];
export function ivelimVersionName(id: IvelimVersionId): string {
  if (id === 'original') return T('原始代码');
  if (id === 'reduced') return T('强度削减');
  if (id === 'lftr') return T('测试替换');
  if (id === 'liveness') return T('只按活跃性删');
  if (id === 'adce') return T('归纳变量消除');
  return T('不看乘数正负');
}

/** What one loop's exit test and its induction variable went through. */
export interface IvelimLoop {
  label: string;
  /** The basic induction variable the exit test compares with a constant. */
  variable?: string;
  step?: number;
  range?: ValueRange;
  /** The strength-reduction temporary that holds variable * factor. */
  holder?: string;
  factor?: number;
  /** The test before and after linear function test replacement, and the deliberately wrong one. */
  before?: string;
  after?: string;
  wrong?: string;
  replaced: boolean;
  /** Rounds the loop runs and the value the variable leaves with. */
  trips?: number;
  final?: number;
  /** Read after the loop: an exit value was put after the exit label. */
  usedAfter: boolean;
  /** Reads of the variable inside the loop other than its own update. */
  otherUses: string[];
  /** The update `t = i ± step` is still in the version that only deletes by liveness. */
  keptByLiveness: boolean;
  /** The update is gone after aggressive dead code elimination. */
  eliminated: boolean;
  reason: string;
}

export type IvelimOrigin = 'same' | 'new';
export interface IvelimVersion {
  id: IvelimVersionId;
  code: Instruction[];
  /** Per line: whether the line is in the version this one starts from. */
  origins: IvelimOrigin[];
  /** Lines of that version that are not in this one. */
  removed: string[];
  run: LoopRun;
  outcome: 'same' | 'different' | 'unknown';
  /** Bytecode instructions executed, HALT included. */
  executed: number;
  /** Instructions other than labels. */
  length: number;
  /** Most variables live at once on a line inside a loop. */
  pressure: number;
}

export interface IvelimMarking {
  roots: number;
  marked: number;
  removed: string[];
  /** Updates proven not to overflow, which therefore are no roots. */
  safe: string[];
}
export type IvelimStatus = 'root' | 'marked' | 'dead';
export type IvelimFrameKind = 'program' | 'test' | 'exit' | 'liveness' | 'mark' | 'adce' | 'unsigned' | 'complete';
export interface IvelimFrame {
  kind: IvelimFrameKind;
  loop?: number;
  version?: IvelimVersionId;
  message: string;
}
export interface IvelimAnalysis {
  valid: boolean;
  issues: string[];
  loops: IvelimLoop[];
  versions: IvelimVersion[];
  liveness: { removed: string[]; passes: number };
  marking: IvelimMarking;
  /** The code both deletions start from: the replaced tests plus the exit values. */
  prepared: Instruction[];
  /** Per line of prepared: a starting point of the marking, reached from one, or never reached. */
  status: IvelimStatus[];
  /** Per line of the version that only deletes by liveness: replaced induction variables live after it. */
  ivLive: string[][];
  frames: IvelimFrame[];
}

const destOf = (instruction: Instruction) => ('dest' in instruction ? instruction.dest : undefined);
const holds = (relation: string, value: number, bound: number) =>
  relation === '<' ? value < bound : relation === '<=' ? value <= bound : relation === '>' ? value > bound : value >= bound;

/** How many rounds `for (i = start; i REL bound; i += step)` runs; the range guarantees it stops. */
export function tripCount(range: ValueRange, step: number): number {
  const { start, bound, relation } = range;
  if (!holds(relation, start, bound)) return 0;
  const last = relation === '<' ? bound - 1 : relation === '>' ? bound + 1 : bound;
  return Math.floor(Math.abs(last - start) / Math.abs(step)) + 1;
}

/** Live variables before and after every line. */
function lineLiveness(code: Instruction[]) {
  const analysis = analyzeLiveness(code);
  const liveIn = code.map(() => new Set<string>());
  const liveOut = code.map(() => new Set<string>());
  for (const block of analysis.graph.blocks) {
    const live = new Set(analysis.output[block.id] ?? []);
    for (let index = block.end - 1; index >= block.start; index--) {
      liveOut[index] = new Set(live);
      const dest = destOf(code[index]);
      if (dest) live.delete(dest);
      for (const name of referencedVariables(code[index])) live.add(name);
      liveIn[index] = new Set(live);
    }
  }
  return { liveIn, liveOut };
}

/** A computation that can stop the program: arithmetic that may overflow or divide by zero, unless proven safe. */
const traps = (instruction: Instruction, safe: Set<Instruction>) => mayTrap(instruction) && !safe.has(instruction);

/** Classic dead code elimination: drop an assignment whose value nobody reads later, until nothing changes. */
function deleteByLiveness(code: Instruction[], safe: Set<Instruction>) {
  let current = code;
  let passes = 0;
  for (; passes < MAX_PASSES; passes++) {
    const { liveOut } = lineLiveness(current);
    const next = current.filter((instruction, index) => {
      const dest = destOf(instruction);
      return !dest || liveOut[index].has(dest) || traps(instruction, safe);
    });
    if (next.length === current.length) break;
    current = next;
  }
  return { code: current, passes: passes + 1 };
}

/** Aggressive dead code elimination: everything is dead until a useful instruction needs it. */
function deleteAggressively(code: Instruction[], safe: Set<Instruction>) {
  const reaching = analyzeReachingDefinitions(code);
  const definedAt = new Map(reaching.definitions.map((definition) => [definition.id, definition.index]));
  const readsFrom = new Map<number, number[]>();
  for (const use of reaching.uses)
    readsFrom.set(use.index, [...(readsFrom.get(use.index) ?? []), ...use.definitions.map((id) => definedAt.get(id)!)]);
  const marked = code.map(() => false);
  const work: number[] = [];
  const status: IvelimStatus[] = code.map(() => 'dead');
  code.forEach((instruction, index) => {
    // Output, control flow and computations that may stop the program are useful by themselves.
    if (instruction.op === 'print' || instruction.op === 'branch' || instruction.op === 'jump' || instruction.op === 'label' || traps(instruction, safe)) {
      marked[index] = true;
      status[index] = 'root';
      work.push(index);
    }
  });
  const roots = work.length;
  while (work.length) {
    const index = work.pop()!;
    for (const definition of readsFrom.get(index) ?? [])
      if (!marked[definition]) {
        marked[definition] = true;
        status[definition] = 'marked';
        work.push(definition);
      }
  }
  return {
    code: code.filter((_, index) => marked[index]),
    status,
    roots,
    marked: marked.filter(Boolean).length,
    removed: code.filter((_, index) => !marked[index]).map(instructionText),
  };
}

/** Puts `variable = final` right after the exit labels at the given lines. */
function withExitValues(code: Instruction[], exits: Map<number, Instruction>) {
  return code.flatMap((instruction, index) => (exits.has(index) ? [instruction, exits.get(index)!] : [instruction]));
}

function pressureOf(code: Instruction[]) {
  const { liveIn, liveOut } = lineLiveness(code);
  const loops = findWhileLoops(code);
  const inLoop = (index: number) => !loops.length || loops.some((loop) => index >= loop.header && index <= loop.back);
  return code.reduce((most, _, index) => (inLoop(index) ? Math.max(most, liveIn[index].size, liveOut[index].size) : most), 0);
}

function build(id: IvelimVersionId, code: Instruction[], base: Instruction[] | undefined, baseline: LoopRun): IvelimVersion {
  const kept = new Set(code);
  const before = new Set(base ?? code);
  const run = id === 'original' ? baseline : measure(code);
  return {
    id,
    code,
    origins: code.map((instruction) => (before.has(instruction) ? 'same' : 'new')),
    removed: (base ?? []).filter((instruction) => !kept.has(instruction)).map(instructionText),
    run,
    outcome: id === 'original' ? 'same' : compareVmExecutions(baseline.execution, run.execution),
    executed: run.execution.steps.length,
    length: code.filter((instruction) => instruction.op !== 'label').length,
    pressure: pressureOf(code),
  };
}

export function analyzeInductionElimination(ir: Instruction[], dominance: DominanceAnalysis, facts: DataflowAnalysis): IvelimAnalysis {
  const loopopt = analyzeLoopOptimization(ir, dominance, facts);
  const baseline = measure(ir);
  const analysis: IvelimAnalysis = {
    valid: false,
    issues: [...loopopt.issues],
    loops: [],
    versions: [build('original', ir, undefined, baseline)],
    liveness: { removed: [], passes: 0 },
    marking: { roots: 0, marked: 0, removed: [], safe: [] },
    prepared: ir,
    status: ir.map(() => 'root'),
    ivLive: ir.map(() => []),
    frames: [],
  };
  if (!loopopt.valid) {
    analysis.frames = [
      { kind: 'program', message: T('从原始三地址代码出发（{#0} 条）。', ir.length) },
      { kind: 'complete', message: T('实验 25 的分析没有完成：{#0}', analysis.issues.join(' ')) },
    ];
    return analysis;
  }
  const reduced = loopopt.reduced;
  const shapes = findWhileLoops(reduced);
  const lftr = [...reduced];
  const wrong = [...reduced];
  const safe = new Set<Instruction>();
  const updates = new Map<IvelimLoop, Instruction>();
  for (const report of loopopt.loops) {
    const loop: IvelimLoop = { label: report.label, replaced: false, usedAfter: false, otherUses: [], keptByLiveness: false, eliminated: false, reason: '' };
    analysis.loops.push(loop);
    for (const variable of report.variables)
      // The update t = i ± step only produces values in the proven range.
      if (variable.basic && variable.range && Number.isSafeInteger(variable.range.low) && Number.isSafeInteger(variable.range.high))
        safe.add(ir[variable.update! - 1]);
    for (const candidate of report.candidates) {
      if (!candidate.reduced) continue;
      // Strength reduction only made a holder after proving every value of i * factor safe.
      for (const instruction of reduced)
        if (instruction.op === 'binary' && instruction.dest === candidate.holder) safe.add(instruction);
    }
    const shape = shapes.find((item) => item.label === report.label);
    const variable = report.variables.find((item) => item.basic && item.range);
    if (!shape || !variable) {
      loop.reason = report.variables.some((item) => item.basic)
        ? T('循环 {#0} 的条件没有拿基本归纳变量和常数比较，或者算不出它的取值范围（见实验 25），不换检查。', report.label)
        : T('循环 {#0} 里没有基本归纳变量，不换检查。', report.label);
      continue;
    }
    loop.variable = variable.name;
    loop.step = variable.step;
    loop.range = variable.range;
    updates.set(loop, ir[variable.update! - 1]);
    const candidate = report.candidates.find((item) => item.reduced && item.variable === variable.name);
    if (!candidate) {
      loop.reason = T('循环 {#0} 的检查用 {#1}，可强度削减没有给 {#1} 乘常数的结果开保存变量，没有别的归纳变量可以代替它做检查。', report.label, variable.name);
      continue;
    }
    const test = reduced[shape.branch];
    let at = shape.branch - 1;
    while (test.op === 'branch' && test.condition.kind === 'ref' && at > shape.header && destOf(reduced[at]) !== test.condition.name) at--;
    const compare = reduced[at];
    const range = variable.range!;
    const factor = candidate.factor!;
    const bound = factor * range.bound;
    if (compare.op !== 'binary' || !Number.isSafeInteger(bound)) {
      loop.reason = T('循环 {#0}：{#1} 乘 {#2} 超出安全整数范围，不换检查。', report.label, range.bound, factor);
      continue;
    }
    loop.holder = candidate.holder;
    loop.factor = factor;
    const replacement: Binary = { op: 'binary', dest: compare.dest, operator: factor > 0 ? range.relation : MIRRORED[range.relation], left: { kind: 'ref', name: candidate.holder! }, right: { kind: 'constant', value: bound }, nodeId: compare.nodeId };
    const mistaken: Binary = { ...replacement, operator: range.relation };
    lftr[at] = replacement;
    wrong[at] = mistaken;
    loop.before = instructionText(compare);
    loop.after = instructionText(replacement);
    loop.wrong = instructionText(mistaken);
    loop.replaced = true;
    loop.trips = tripCount(range, variable.step!);
    loop.final = range.start + loop.trips * variable.step!;
  }
  // Exit values: a variable still read after its loop gets the value it leaves the loop with.
  const { liveIn } = lineLiveness(lftr);
  const exits = new Map<number, Instruction>();
  for (const loop of analysis.loops) {
    if (!loop.replaced) continue;
    const shape = shapes.find((item) => item.label === loop.label)!;
    const name = loop.variable!;
    const update = updates.get(loop)!;
    loop.otherUses = lftr
      .slice(shape.header + 1, shape.end)
      .filter((instruction) => instruction !== update && referencedVariables(instruction).includes(name))
      .map(instructionText);
    loop.usedAfter = liveIn[shape.end].has(name);
    if (loop.usedAfter && Number.isSafeInteger(loop.final))
      exits.set(shape.end, { op: 'move', dest: name, value: { kind: 'constant', value: loop.final! }, nodeId: reduced[shape.end].nodeId });
  }
  const prepared = withExitValues(lftr, exits);
  const livenessRun = deleteByLiveness(prepared, safe);
  const marking = deleteAggressively(prepared, safe);
  const mistaken = deleteAggressively(withExitValues(wrong, exits), safe);
  analysis.prepared = prepared;
  analysis.status = marking.status;
  const counters = analysis.loops.filter((loop) => loop.replaced).map((loop) => loop.variable!);
  const after = lineLiveness(livenessRun.code).liveOut;
  analysis.ivLive = livenessRun.code.map((_, index) => counters.filter((name) => after[index].has(name)));
  analysis.liveness = { removed: prepared.filter((item) => !livenessRun.code.includes(item)).map(instructionText), passes: livenessRun.passes };
  analysis.marking = { roots: marking.roots, marked: marking.marked, removed: marking.removed, safe: reduced.filter((item) => safe.has(item)).map(instructionText) };
  for (const loop of analysis.loops) {
    const update = updates.get(loop);
    if (!loop.replaced || !update) continue;
    loop.keptByLiveness = livenessRun.code.includes(update);
    loop.eliminated = !marking.code.includes(update);
  }
  analysis.versions.push(
    build('reduced', reduced, ir, baseline),
    build('lftr', lftr, reduced, baseline),
    build('liveness', livenessRun.code, reduced, baseline),
    build('adce', marking.code, reduced, baseline),
    build('unsigned', mistaken.code, reduced, baseline),
  );
  // A variable read before any path wrote it would be a bug in the rewriting, not a property of the program.
  const entryLive = (code: Instruction[]) => [...(code.length ? lineLiveness(code).liveIn[0] : new Set<string>())].sort().join(',');
  for (const version of analysis.versions)
    if (entryLive(version.code) !== entryLive(ir)) analysis.issues.push(T('“{#0}”这一版在入口处读取了还没有赋值的变量。', ivelimVersionName(version.id)));
  analysis.valid = !analysis.issues.length;
  analysis.frames = frames(analysis, ir.length, reduced.length);
  return analysis;
}

function behaviour(execution: Execution) {
  // Only the last ten items: a long loop would otherwise flood the message.
  const shown = execution.output.slice(-10).join(T('、'));
  const output = execution.output.length ? T('输出了 {#0}', execution.output.length > 10 ? `…${T('、')}${shown}` : shown) : T('什么也没输出');
  return execution.error ? T('{#0}，然后报错“{#1}”', output, execution.error.message) : execution.limited ? T('{#0}，然后达到执行上限', output) : output;
}

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

function testMessage(loop: IvelimLoop): string {
  if (!loop.replaced) return loop.reason;
  const range = loop.range!;
  const bound = loop.factor! * range.bound;
  return loop.factor! > 0
    ? T('循环 {#0}：检查 {#1} 用的是 {#2}。保存变量 {#3} 在循环头总等于 {#2} * {#4}，乘数是正数，两边同乘 {#4} 不等号方向不变：{#2} {#5} {#6} 与 {#3} {#5} {#7} 同真同假。检查改成 {#8}。这叫线性函数测试替换（Linear function test replacement）。', loop.label, loop.before, loop.variable, loop.holder, loop.factor, range.relation, range.bound, bound, loop.after)
    : T('循环 {#0}：检查 {#1} 用的是 {#2}。保存变量 {#3} 在循环头总等于 {#2} * {#4}，乘数是负数，两边同乘 {#4} 不等号要反过来：{#2} {#5} {#6} 与 {#3} {#7} {#8} 同真同假。检查改成 {#9}。这叫线性函数测试替换（Linear function test replacement）。', loop.label, loop.before, loop.variable, loop.holder, loop.factor, range.relation, range.bound, MIRRORED[range.relation], bound, loop.after);
}

function exitMessage(loop: IvelimLoop): string {
  const name = loop.variable!;
  const uses = loop.otherUses.length
    ? T('{#0} 在循环里还有别的用处：{#1}。它的更新得留着，测试替换省不下什么。', name, loop.otherUses.join(T('；')))
    : T('换掉检查以后，循环里只剩 {#0} 自己的更新还读 {#0}。', name);
  const exit = loop.usedAfter
    ? T('循环之后还要读 {#0}。{#0} 从 {#1} 开始，每次更新 {#2}，更新 {#3} 次以后第一次让条件不成立，值是 {#4}；循环只从检查失败的地方出来，出循环时 {#0} 一定是 {#4}。在出口标签后面补一条 {#0} = {#4}，这叫出口值替换（Exit value replacement），之后读到的 {#0} 都来自这一条。', name, loop.range!.start, signed(loop.step!), loop.trips, loop.final)
    : T('循环之后不再读 {#0}，不用补出口值。', name);
  return sentences([uses, exit]);
}

function frames(analysis: IvelimAnalysis, originalLength: number, reducedLength: number): IvelimFrame[] {
  const { loops, versions } = analysis;
  const version = (id: IvelimVersionId) => versions.find((item) => item.id === id)!;
  const [original, reduced, lftr, liveness, adce, unsigned] = IVELIM_VERSIONS.map(version);
  const list: IvelimFrame[] = [];
  list.push({ kind: 'program', version: 'reduced', message: loops.length
    ? T('从实验 25 强度削减以后的代码出发（{#0} 条，原始代码 {#1} 条），找到 {#2} 个 while 循环。强度削减把“归纳变量 × 常数”存进保存变量，循环里的乘法换成了加法，可归纳变量本身还在：它要做循环的检查。下面先换掉检查里的归纳变量，再看它能不能整个删掉。', reducedLength, originalLength, loops.length)
    : T('从原始三地址代码出发（{#0} 条）。程序里没有 while 循环，没有归纳变量可以消除。', originalLength) });
  loops.forEach((loop, index) => {
    list.push({ kind: 'test', loop: index, version: loop.replaced ? 'lftr' : undefined, message: testMessage(loop) });
    if (loop.replaced) list.push({ kind: 'exit', loop: index, message: exitMessage(loop) });
  });
  const stuck = loops.filter((loop) => loop.replaced && !loop.otherUses.length && loop.keptByLiveness);
  const busy = loops.filter((loop) => loop.replaced && loop.otherUses.length);
  list.push({ kind: 'liveness', version: 'liveness', message: sentences([
    T('只按活跃性删：一条赋值的值后面没人读、它自己又不会报错，就删掉，反复做到删不动为止。这一版删掉 {#0} 条。', analysis.liveness.removed.length),
    stuck.length > 0 && T('{#0} 的更新留下了：下一轮的更新要读 {#0}，回到循环头时 {#0} 总是“活着”。更新只喂给更新自己，活跃性看不出它没用。', stuck.map((loop) => loop.variable).join(T('、'))),
    busy.length > 0 && T('{#0} 在循环里还有别的用处，更新本来就得留着。', busy.map((loop) => loop.variable).join(T('、'))),
    !loops.length && T('程序里没有 while 循环，没有归纳变量要删。'),
    loops.length > 0 && !loops.some((loop) => loop.replaced) && T('没有循环换过检查，归纳变量还要做检查，删不掉。'),
  ]) });
  const { roots, marked, removed, safe } = analysis.marking;
  list.push({ kind: 'mark', message: sentences([
    T('积极的无用代码删除（Aggressive dead code elimination）反过来做：先假定每条指令都没用，只从一定有用的指令出发——print、跳转与标签、可能报错的运算——顺着“这个值是哪条赋值给的”（实验 08 的可达定义）往回标记。'),
    removed.length
      ? T('{#0} 条起点，一共标记了 {#1} 条，没标记的 {#2} 条全部删掉。', roots, marked, removed.length)
      : T('{#0} 条起点，每一条都被标记到了，什么也不删。', roots),
    safe.length
      ? T('已经证明不会算术溢出的归纳变量更新和保存变量的计算（{#0} 条）不算起点。', safe.length)
      : T('没有能证明不会算术溢出的更新，加减乘除都算起点。'),
  ]) });
  const gone = loops.filter((loop) => loop.eliminated).map((loop) => loop.variable!);
  list.push({ kind: 'adce', version: 'adce', message: gone.length
    ? T('{#0} 的更新被删掉了：归纳变量消除（Induction variable elimination）完成。执行的字节码从 {#1} 条（强度削减）变成 {#2} 条，加减从 {#3} 次变成 {#4} 次；循环里同时活着的变量最多 {#5} 个（强度削减 {#6} 个）。', gone.join(T('、')), reduced.executed, adce.executed, reduced.run.additions, adce.run.additions, adce.pressure, reduced.pressure)
    : T('这个程序里没有归纳变量被整个删掉。执行的字节码：强度削减 {#0} 条，这一版 {#1} 条。', reduced.executed, adce.executed) });
  const negative = loops.filter((loop) => loop.replaced && loop.factor! < 0);
  list.push({ kind: 'unsigned', version: 'unsigned', message: !loops.some((loop) => loop.replaced)
    ? T('故意做错的一版：换检查时不看乘数正负，总是照抄原来的不等号。这个程序里没有换过检查，代码和“归纳变量消除”一样。')
    : !negative.length
    ? T('故意做错的一版：换检查时不看乘数正负，总是照抄原来的不等号。这个程序里乘数都是正数，照抄碰巧是对的，代码和“归纳变量消除”一样。')
    : unsigned.outcome === 'different'
    ? T('故意做错的一版：换检查时不看乘数正负，总是照抄原来的不等号。乘数是负数的检查变成了 {#0}，执行结果与原始代码不同（原始代码：{#1}；这一版：{#2}）。', negative.map((loop) => loop.wrong).join(T('、')), behaviour(original.run.execution), behaviour(unsigned.run.execution))
    : unsigned.outcome === 'unknown'
    ? T('故意做错的一版：换检查时不看乘数正负，总是照抄原来的不等号。乘数是负数的检查变成了 {#0}，有一版达到了执行上限，不能判定结果是否相同。', negative.map((loop) => loop.wrong).join(T('、')))
    : T('故意做错的一版：换检查时不看乘数正负，总是照抄原来的不等号。乘数是负数的检查变成了 {#0}，这次输出碰巧相同；换一组初值或界，循环转的轮数就会变。', negative.map((loop) => loop.wrong).join(T('、'))) });
  const wrongs = versions.filter((item) => item.outcome === 'different').map((item) => ivelimVersionName(item.id));
  const unknown = versions.some((item) => item.outcome === 'unknown');
  list.push({ kind: 'complete', message: sentences([
    T('执行的字节码：原始 {#0} 条，强度削减 {#1} 条，测试替换 {#2} 条，只按活跃性删 {#3} 条，归纳变量消除 {#4} 条。', original.executed, reduced.executed, lftr.executed, liveness.executed, adce.executed),
    wrongs.length ? T('结果与原始代码不同的版本：{#0}。', wrongs.join(T('、'))) : unknown ? T('有版本达到 2000 条字节码上限，只能比较输出前缀，不能判定行为一致。') : T('每个版本的输出与报错都和原始代码相同。'),
  ]) });
  return list;
}

export const ivelimLine = (instruction: Instruction) => instructionText(instruction);
