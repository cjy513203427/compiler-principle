import { T } from '../i18n';
import { buildCFG } from './cfg';
import { analyzeLiveness, transfer, type DataflowAnalysis, type Environment } from './dataflow';
import type { DominanceAnalysis } from './dominance';
import { instructionText, operandText } from './ir';
import { execute, generateBytecode, type Execution } from './vm';
import type { Bytecode, Instruction, Operand } from './model';

type Binary = Extract<Instruction, { op: 'binary' }>;
const MAX_FRAMES = 240;
const NEGATED: Record<string, string> = { '<': '>=', '<=': '>', '>': '<=', '>=': '<', '==': '!=', '!=': '==' };
export const MIRRORED: Record<string, string> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };

/** A while loop as Mini C lowers it: label, condition, ifFalse to the exit, body, goto back, exit label. */
export interface LoopShape {
  label: string;
  exit: string;
  header: number;
  branch: number;
  back: number;
  end: number;
}
export function findWhileLoops(code: Instruction[]): LoopShape[] {
  const labelAt = new Map(code.flatMap((instruction, index) => (instruction.op === 'label' ? [[instruction.name, index] as const] : [])));
  const references = new Map<string, number>();
  for (const instruction of code)
    if (instruction.op === 'jump' || instruction.op === 'branch')
      references.set(instruction.target, (references.get(instruction.target) ?? 0) + 1);
  const loops: LoopShape[] = [];
  code.forEach((instruction, back) => {
    if (instruction.op !== 'jump') return;
    const header = labelAt.get(instruction.target);
    if (header === undefined || header > back) return;
    let branch = header + 1;
    while (branch < back && (code[branch].op === 'binary' || code[branch].op === 'move')) branch++;
    const test = code[branch];
    if (test?.op !== 'branch') return;
    const end = labelAt.get(test.target);
    // Mini C has no break or continue: only the back edge reaches the header label, only the test the exit.
    if (end !== back + 1 || references.get(instruction.target) !== 1 || references.get(test.target) !== 1) return;
    loops.push({ label: instruction.target, exit: test.target, header, branch, back, end });
  });
  return loops.sort((a, b) => a.header - b.header);
}

export interface ValueRange {
  start: number;
  bound: number;
  relation: string;
  low: number;
  high: number;
}
export interface InductionVariable {
  name: string;
  basic: boolean;
  /** Index of the assignment that updates a basic induction variable. */
  update?: number;
  step?: number;
  range?: ValueRange;
  /** Why the variable is not a basic induction variable, or why its range is unknown. */
  reason: string;
}
export interface Candidate {
  index: number;
  text: string;
  variable: string;
  factor?: number;
  reduced: boolean;
  holder?: string;
  reason: string;
}
export interface Inversion {
  inverted: boolean;
  reason: string;
  test?: string;
}
export interface LoopReport {
  label: string;
  blocks: string[];
  first: number;
  last: number;
  variables: InductionVariable[];
  candidates: Candidate[];
  inversion?: Inversion;
}
export interface LoopRun {
  bytecode: Bytecode[];
  execution: Execution;
  multiplications: number;
  additions: number;
  jumps: number;
  branches: number;
}
export interface LoopFrame {
  kind: 'initial' | 'loop' | 'variable' | 'candidate' | 'reduced' | 'invert' | 'execute' | 'complete';
  loop?: number;
  variable?: number;
  candidate?: number;
  message: string;
}
export interface LoopOptAnalysis {
  valid: boolean;
  issues: string[];
  loops: LoopReport[];
  reduced: Instruction[];
  /** Indices in reduced that strength reduction added or rewrote. */
  reducedMarks: number[];
  inverted: Instruction[];
  /** Indices in inverted that loop inversion added or rewrote. */
  invertedMarks: number[];
  runs?: { original: LoopRun; reduced: LoopRun; inverted: LoopRun };
  frames: LoopFrame[];
  traceTruncated: boolean;
}

const destOf = (instruction: Instruction) => ('dest' in instruction ? instruction.dest : undefined);
const isSource = (name: string) => /^v\d+_/.test(name);

/** Constant facts at one instruction: the block's IN, replayed through the instructions before it. */
export function factsBefore(code: Instruction[], facts: DataflowAnalysis, index: number): Environment {
  const block = facts.graph.blocks.find((item) => item.id === facts.graph.instructionBlock[index])!;
  const environment = { ...facts.blocks[block.id].input };
  for (let at = block.start; at < index; at++) transfer(code[at], environment);
  return environment;
}
/** The integer an operand holds at one instruction, if constant propagation proves a single one. */
export function numberAt(code: Instruction[], facts: DataflowAnalysis, index: number, operand: Operand): number | undefined {
  if (operand.kind === 'constant') return typeof operand.value === 'number' ? operand.value : undefined;
  const fact = factsBefore(code, facts, index)[operand.name];
  return fact?.kind === 'constant' && typeof fact.value === 'number' ? fact.value : undefined;
}

function classify(code: Instruction[], facts: DataflowAnalysis, loop: LoopShape, inner: LoopShape[]): InductionVariable[] {
  const inLoop = (index: number) => index > loop.header && index < loop.end;
  const inInner = (index: number) => inner.some((item) => index > item.header && index < item.end);
  const definitions = new Map<string, number[]>();
  for (let index = loop.header + 1; index < loop.end; index++) {
    const dest = destOf(code[index]);
    if (dest) definitions.set(dest, [...(definitions.get(dest) ?? []), index]);
  }
  const variables: InductionVariable[] = [];
  for (const [name, indices] of definitions) {
    if (!isSource(name)) continue;
    const variable: InductionVariable = { name, basic: false, reason: '' };
    variables.push(variable);
    if (indices.length > 1) {
      variable.reason = T('{#0} 在循环里有 {#1} 处赋值，每轮的变化不是一个固定的数。', name, indices.length);
      continue;
    }
    const update = indices[0];
    const move = code[update];
    const add = code[update - 1];
    const step =
      move.op === 'move' && move.value.kind === 'ref' && add?.op === 'binary' && add.dest === move.value.name &&
      definitions.get(add.dest)?.length === 1
        ? add.operator === '+' && add.left.kind === 'ref' && add.left.name === name
          ? numberAt(code, facts, update - 1, add.right)
          : add.operator === '+' && add.right.kind === 'ref' && add.right.name === name
            ? numberAt(code, facts, update - 1, add.left)
            : add.operator === '-' && add.left.kind === 'ref' && add.left.name === name
              ? (() => {
                  const value = numberAt(code, facts, update - 1, add.right);
                  return value === undefined ? undefined : -value;
                })()
              : undefined
        : undefined;
    if (step === undefined || step === 0) {
      const selfUpdate = add?.op === 'binary' && [add.left, add.right].some((operand) => operand.kind === 'ref' && operand.name === name);
      variable.reason = selfUpdate
        ? T('{#0} 每轮加减的量不是编译时已知的非零常数。', name)
        : T('{#0} 的新值不是“自己加减一个常数”，不是归纳变量。', name);
      continue;
    }
    if (inInner(update)) {
      variable.reason = T('{#0} 的赋值在内层循环里，外层循环转一轮它可能变好几次。', name);
      continue;
    }
    variable.basic = true;
    variable.update = update;
    variable.step = step;
    variable.reason = T('{#0} 每轮固定 {#1}：基本归纳变量。', name, step > 0 ? `+${step}` : String(step));
    variable.range = rangeOf(code, facts, loop, variable, inLoop);
    if (!variable.range)
      variable.reason = T('{#0}{#1}', variable.reason, rangeProblem(code, facts, loop, variable, inLoop));
  }
  return variables;
}

/** The loop condition as `name relation bound`, if it compares the variable with a constant. */
function conditionOf(code: Instruction[], facts: DataflowAnalysis, loop: LoopShape, name: string, inLoop: (index: number) => boolean) {
  const test = code[loop.branch];
  if (test.op !== 'branch' || test.condition.kind !== 'ref') return undefined;
  const conditionName = test.condition.name;
  let index = loop.branch - 1;
  while (index > loop.header && destOf(code[index]) !== conditionName) index--;
  const compare = code[index];
  if (index <= loop.header || compare.op !== 'binary' || !MIRRORED[compare.operator]) return undefined;
  const left = compare.left.kind === 'ref' && compare.left.name === name;
  const right = compare.right.kind === 'ref' && compare.right.name === name;
  if (left === right) return undefined;
  const other = left ? compare.right : compare.left;
  if (other.kind === 'ref' && code.some((instruction, at) => inLoop(at) && destOf(instruction) === other.name)) return undefined;
  const bound = numberAt(code, facts, index, other);
  if (bound === undefined) return undefined;
  return { relation: left ? compare.operator : MIRRORED[compare.operator], bound };
}

function rangeOf(code: Instruction[], facts: DataflowAnalysis, loop: LoopShape, variable: InductionVariable, inLoop: (index: number) => boolean): ValueRange | undefined {
  const condition = conditionOf(code, facts, loop, variable.name, inLoop);
  const startFact = loop.header > 0 ? facts.blocks[facts.graph.instructionBlock[loop.header - 1]]?.output[variable.name] : undefined;
  const start = startFact?.kind === 'constant' && typeof startFact.value === 'number' ? startFact.value : undefined;
  const step = variable.step!;
  if (!condition || start === undefined) return undefined;
  const { relation, bound } = condition;
  // The loop runs while the condition holds: the variable leaves at its first value past the bound,
  // which is at most one step beyond the last value that passed (exact for steps of 1 and -1).
  if (step > 0 && (relation === '<' || relation === '<='))
    return { start, bound, relation, low: start, high: Math.max(start, (relation === '<' ? bound - 1 : bound) + step) };
  if (step < 0 && (relation === '>' || relation === '>='))
    return { start, bound, relation, low: Math.min(start, (relation === '>' ? bound + 1 : bound) + step), high: start };
  return undefined;
}
function rangeProblem(code: Instruction[], facts: DataflowAnalysis, loop: LoopShape, variable: InductionVariable, inLoop: (index: number) => boolean): string {
  const condition = conditionOf(code, facts, loop, variable.name, inLoop);
  if (!condition) return T('但循环条件不是拿 {#0} 和编译时已知的常数比较，算不出它的取值范围。', variable.name);
  const startFact = loop.header > 0 ? facts.blocks[facts.graph.instructionBlock[loop.header - 1]]?.output[variable.name] : undefined;
  if (!(startFact?.kind === 'constant' && typeof startFact.value === 'number'))
    return T('但进入循环时 {#0} 的值不是编译时已知的常数，算不出它的取值范围。', variable.name);
  return T('但条件 {#0} {#1} {#2} 和每轮的变化方向相反，循环不一定会停下，算不出取值范围。', variable.name, condition.relation, condition.bound);
}

function rangeText(variable: InductionVariable) {
  const range = variable.range!;
  return T('{#0} 从 {#1} 开始、条件 {#0} {#2} {#3}：在循环里 {#0} 总在 [{#4}, {#5}] 之内。', variable.name, range.start, range.relation, range.bound, range.low, range.high);
}

function findCandidates(code: Instruction[], facts: DataflowAnalysis, loop: LoopShape, variables: InductionVariable[]): Candidate[] {
  const candidates: Candidate[] = [];
  const basic = new Map(variables.filter((item) => item.basic).map((item) => [item.name, item]));
  for (let index = loop.header + 1; index < loop.end; index++) {
    const instruction = code[index];
    if (instruction.op !== 'binary' || instruction.operator !== '*') continue;
    const side = [instruction.left, instruction.right].findIndex((operand) => operand.kind === 'ref' && basic.has(operand.name));
    if (side < 0) continue;
    const variable = basic.get(((side ? instruction.right : instruction.left) as { name: string }).name)!;
    const factor = numberAt(code, facts, index, side ? instruction.left : instruction.right);
    const text = instructionText(instruction);
    const candidate: Candidate = { index, text, variable: variable.name, factor, reduced: false, reason: '' };
    candidates.push(candidate);
    if (factor === undefined) {
      candidate.reason = T('另一个乘数不是编译时已知的常数，每轮加多少算不出来。');
      continue;
    }
    if (Math.abs(factor) <= 1) {
      candidate.reason = T('乘 {#0} 本来就不费事：交给实验 05 的代数化简，或者只是取反。', factor);
      continue;
    }
    if (!variable.range) {
      candidate.reason = T('不能证明不会算术溢出：{#0}', variable.reason);
      continue;
    }
    const largest = Math.max(Math.abs(variable.range.low), Math.abs(variable.range.high));
    if (Math.abs(factor) * largest > Number.MAX_SAFE_INTEGER) {
      candidate.reason = T('{#0}区间一端乘 {#1} 会超出安全整数范围：原程序未必算到那一步，改写后却会提前报错，所以不改。', rangeText(variable), factor);
      continue;
    }
    candidate.reduced = true;
    candidate.reason = T(
      '{#0} 是基本归纳变量，每轮 {#1}，所以 {#0} * {#2} 每轮固定变化 {#3}。{#4}区间两端乘 {#2} 都不超出安全整数范围，改写不会凭空报错。',
      variable.name,
      variable.step! > 0 ? `+${variable.step}` : String(variable.step),
      factor,
      factor * variable.step! > 0 ? `+${factor * variable.step!}` : String(factor * variable.step!),
      rangeText(variable),
    );
  }
  return candidates;
}

function rebuild(code: Instruction[], before: Map<number, Instruction[]>, replace: Map<number, Instruction>, after: Map<number, Instruction[]>) {
  const output: Instruction[] = [];
  const marks: number[] = [];
  code.forEach((instruction, index) => {
    for (const added of before.get(index) ?? []) marks.push(output.push(added) - 1);
    const replacement = replace.get(index);
    if (replacement) marks.push(output.push(replacement) - 1);
    else output.push(instruction);
    for (const added of after.get(index) ?? []) marks.push(output.push(added) - 1);
  });
  return { code: output, marks };
}

function reduceStrength(code: Instruction[], loops: { shape: LoopShape; report: LoopReport }[]) {
  const before = new Map<number, Instruction[]>();
  const after = new Map<number, Instruction[]>();
  const replace = new Map<number, Instruction>();
  const used = new Set(code.flatMap((instruction) => (destOf(instruction) ? [destOf(instruction)!] : [])));
  let counter = 0;
  const fresh = () => {
    let name: string;
    do name = `sr${counter++}`;
    while (used.has(name));
    used.add(name);
    return name;
  };
  for (const { shape, report } of loops) {
    const holders = new Map<string, string>();
    for (const candidate of report.candidates) {
      if (!candidate.reduced) continue;
      const variable = report.variables.find((item) => item.name === candidate.variable)!;
      const key = `${variable.name}*${candidate.factor}`;
      let holder = holders.get(key);
      if (!holder) {
        holder = fresh();
        holders.set(key, holder);
        const nodeId = code[shape.header].nodeId;
        const increment = candidate.factor! * variable.step!;
        before.set(shape.header, [
          ...(before.get(shape.header) ?? []),
          { op: 'binary', dest: holder, operator: '*', left: { kind: 'ref', name: variable.name }, right: { kind: 'constant', value: candidate.factor! }, nodeId },
        ]);
        after.set(variable.update!, [
          ...(after.get(variable.update!) ?? []),
          { op: 'binary', dest: holder, operator: increment < 0 ? '-' : '+', left: { kind: 'ref', name: holder }, right: { kind: 'constant', value: Math.abs(increment) }, nodeId: code[variable.update!].nodeId },
        ]);
      }
      candidate.holder = holder;
      const original = code[candidate.index] as Binary;
      replace.set(candidate.index, { op: 'move', dest: original.dest, value: { kind: 'ref', name: holder }, nodeId: original.nodeId });
    }
  }
  return rebuild(code, before, replace, after);
}

/** while (c) body  →  if (c) do body while (c): the same tests in the same order, one jump less per round. */
function invertLoops(code: Instruction[], reports: LoopReport[]) {
  let current = code;
  let marks: number[] = [];
  const done = new Set<string>();
  const used = new Set(code.flatMap((instruction) => (destOf(instruction) ? [destOf(instruction)!] : [])));
  let counter = 0;
  for (;;) {
    const loop = findWhileLoops(current).find((item) => !done.has(item.label));
    if (!loop) break;
    done.add(loop.label);
    const report = reports.find((item) => item.label === loop.label);
    const test = current[loop.branch] as Extract<Instruction, { op: 'branch' }>;
    const condition = current.slice(loop.header + 1, loop.branch);
    const compare = condition.at(-1);
    const record = (inversion: Inversion) => {
      if (report) report.inversion = inversion;
    };
    if (test.condition.kind === 'constant') {
      record({ inverted: false, reason: T('循环 {#0} 的条件是常量 {#1}，没有要搬到末尾的检查，不倒置。', loop.label, operandText(test.condition)) });
      continue;
    }
    if (compare?.op !== 'binary' || compare.dest !== test.condition.name || !NEGATED[compare.operator]) {
      record({ inverted: false, reason: T('循环 {#0} 的条件不是一次比较：倒过来要多算一次 == false，省下的 goto 又花掉了，不倒置。', loop.label) });
      continue;
    }
    let name: string;
    do name = `inv${counter++}`;
    while (used.has(name));
    used.add(name);
    const body = `${loop.label}b`;
    const negated: Instruction = { ...compare, dest: name, operator: NEGATED[compare.operator] };
    const bottom: Instruction = { op: 'branch', condition: { kind: 'ref', name }, target: body, nodeId: test.nodeId };
    const rebuilt = [
      ...current.slice(0, loop.header),
      ...condition,
      test,
      { op: 'label', name: body, nodeId: current[loop.header].nodeId } as Instruction,
      ...current.slice(loop.branch + 1, loop.back),
      ...condition.slice(0, -1),
      negated,
      bottom,
      ...current.slice(loop.end),
    ];
    // The header label and the goto go, the body label and the bottom test (condition.length + 1) come:
    // the guard and the test move up by one, the body stays, everything after the loop moves down.
    const size = condition.length;
    const shift = (index: number) =>
      index < loop.header ? index : index <= loop.branch ? index - 1 : index < loop.back ? index : index + size;
    marks = marks.filter((index) => index !== loop.header && index !== loop.back).map(shift);
    marks.push(loop.branch, ...Array.from({ length: size + 1 }, (_, k) => loop.back + k));
    current = rebuilt;
    record({
      inverted: true,
      reason: T(
        '循环 {#0}：开头的检查复制一份放在循环前当守卫，一次都不转就直接跳到出口；循环末尾改成 {#1}，条件成立就跳回 {#2}。检查的次数和先后都不变，每轮少执行一次 goto。',
        loop.label,
        `${instructionText(negated)} ; ${instructionText(bottom)}`,
        body,
      ),
      test: instructionText(negated),
    });
  }
  return { code: current, marks: [...new Set(marks)].sort((a, b) => a - b) };
}

export function measure(code: Instruction[]): LoopRun {
  const bytecode = generateBytecode(code);
  const execution = execute(bytecode);
  const ops = execution.steps.filter((step) => step.pc >= 0).map((step) => bytecode[step.pc]?.op);
  const count = (...names: string[]) => ops.filter((op) => names.includes(op)).length;
  return {
    bytecode,
    execution,
    multiplications: count('MUL', 'DIV'),
    additions: count('ADD', 'SUB'),
    jumps: count('JUMP'),
    branches: count('BR_FALSE'),
  };
}

export function analyzeLoopOptimization(ir: Instruction[], dominance: DominanceAnalysis, facts: DataflowAnalysis): LoopOptAnalysis {
  const result: LoopOptAnalysis = { valid: false, issues: [], loops: [], reduced: ir, reducedMarks: [], inverted: ir, invertedMarks: [], frames: [], traceTruncated: false };
  const push = (frame: LoopFrame) => {
    if (result.frames.length < MAX_FRAMES) result.frames.push(frame);
    else result.traceTruncated = true;
  };
  const fail = (message: string) => {
    result.issues.push(message);
    result.frames.push({ kind: 'complete', message });
    return result;
  };
  const shapes = findWhileLoops(ir);
  push({
    kind: 'initial',
    message: shapes.length
      ? T('从原始三地址代码出发（{#0} 条），找到 {#1} 个 while 循环。先找归纳变量，再做强度削减，最后倒置循环；每一步都改写一个新版本。', ir.length, shapes.length)
      : T('从原始三地址代码出发（{#0} 条）。程序里没有 while 循环，没有可以优化的循环。', ir.length),
  });
  if (!facts.converged || !dominance.converged) return fail(T('常量分析或支配分析没有收敛，保留原始 IR。'));
  const entries: { shape: LoopShape; report: LoopReport }[] = [];
  for (const shape of shapes) {
    const headerBlock = dominance.graph.instructionBlock[shape.header];
    const natural = dominance.loops.find((item) => item.header === headerBlock);
    if (!natural) return fail(T('循环 {#0} 不是支配分析找到的自然循环，保留原始 IR。', shape.label));
    const inner = shapes.filter((item) => item !== shape && item.header > shape.header && item.end < shape.end);
    const variables = classify(ir, facts, shape, inner);
    const report: LoopReport = { label: shape.label, blocks: natural.nodes, first: shape.header, last: shape.end - 1, variables, candidates: findCandidates(ir, facts, shape, variables) };
    const loop = result.loops.push(report) - 1;
    entries.push({ shape, report });
    push({
      kind: 'loop',
      loop,
      message: T(
        '循环 {#0}（第 {#1} 到 {#2} 条，基本块 {#3}）：先看循环里有哪些变量被赋值，每轮的变化有没有规律。',
        shape.label,
        shape.header,
        shape.end - 1,
        natural.nodes.join(T('、')),
      ),
    });
    if (!variables.length) push({ kind: 'variable', loop, message: T('循环 {#0} 里没有给源程序变量赋值。', shape.label) });
    variables.forEach((item, index) =>
      push({ kind: 'variable', loop, variable: index, message: item.range ? T('{#0}{#1}', item.reason, rangeText(item)) : item.reason }),
    );
    report.candidates.forEach((item, index) =>
      push({ kind: 'candidate', loop, candidate: index, message: T('{#0}：{#1}', item.text, item.reason) }),
    );
  }
  const reduced = reduceStrength(ir, entries);
  result.reduced = reduced.code;
  result.reducedMarks = reduced.marks;
  const count = result.loops.reduce((sum, loop) => sum + loop.candidates.filter((item) => item.reduced).length, 0);
  push({
    kind: 'reduced',
    message: count
      ? T('强度削减：{#0} 处乘法改为读取保存变量。保存变量在进入循环前用一次乘法算好初值，归纳变量每更新一次，它就加上固定的增量。', count)
      : T('没有可以安全削减的乘法，强度削减不改动代码。'),
  });
  const inverted = invertLoops(result.reduced, result.loops);
  result.inverted = inverted.code;
  result.invertedMarks = inverted.marks;
  result.loops.forEach((loop, index) => {
    if (loop.inversion) push({ kind: 'invert', loop: index, message: loop.inversion.reason });
  });
  const entryLive = (code: Instruction[]) => (analyzeLiveness(code).input[buildCFG(code).blocks[0].id] ?? []).join(',');
  if (entryLive(ir) !== entryLive(result.reduced) || entryLive(ir) !== entryLive(result.inverted))
    return fail(T('改写后入口处出现了未定义就读取的值，撤销结果。'));
  result.runs = { original: measure(ir), reduced: measure(result.reduced), inverted: measure(result.inverted) };
  result.valid = true;
  const { original, reduced: afterReduction, inverted: afterInversion } = result.runs;
  result.frames.push({
    kind: 'execute',
    message: T(
      '三个版本都交给栈式 VM 执行。乘除：{#0} → {#1} → {#2} 次；加减：{#3} → {#4} → {#5} 次；无条件跳转：{#6} → {#7} → {#8} 次。',
      original.multiplications,
      afterReduction.multiplications,
      afterInversion.multiplications,
      original.additions,
      afterReduction.additions,
      afterInversion.additions,
      original.jumps,
      afterReduction.jumps,
      afterInversion.jumps,
    ),
  });
  result.frames.push({
    kind: 'complete',
    message:
      original.execution.limited || afterReduction.execution.limited || afterInversion.execution.limited
        ? T('至少一个版本达到 2000 条字节码上限；只比较输出前缀，不能判定行为一致。')
        : T('执行结束，可以对照输出、报错和各类运算的次数。'),
  });
  return result;
}
