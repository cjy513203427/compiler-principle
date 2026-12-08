import { T } from '../i18n';
import { buildCFG } from './cfg';
import { analyzeLiveness, referencedVariables } from './dataflow';
import type { DominanceAnalysis } from './dominance';
import { instructionText, operandText } from './ir';
import { lowerSSA } from './outssa';
import { analyzeAvailable, eliminateCommonSubexpressions, expressionKey, mayTrap } from './redundancy';
import { phiText, validateSSA, type SsaAnalysis, type SsaBlock } from './ssa';
import { execute, generateBytecode, type Execution } from './vm';
import type { Bytecode, Instruction, Operand } from './model';

const MAX_FRAMES = 240;
const MAX_ROUNDS = 6;
const COMMUTATIVE = new Set(['+', '*', '==', '!=']);
const OPERATIONS = new Set(['ADD', 'SUB', 'MUL', 'DIV', 'LT', 'LE', 'GT', 'GE', 'EQ', 'NE']);
const destOf = (instruction: Instruction) => ('dest' in instruction ? instruction.dest : undefined);

/** Indices of `after` that are not part of a longest common subsequence with `before`: the lines a rewrite added or changed. */
export function changedLines(before: Instruction[], after: Instruction[]): number[] {
  const a = before.map(instructionText), b = after.map(instructionText);
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const marks: number[] = [];
  let i = 0, j = 0;
  while (j < b.length) {
    if (i < a.length && a[i] === b[j]) { i++; j++; }
    else if (i < a.length && table[i + 1][j] >= table[i][j + 1]) i++;
    else marks.push(j++);
  }
  return marks;
}

export interface PreEdge {
  from: string;
  /** First and last line of the predecessor block in the code the round started from. */
  lines: [number, number];
  available: boolean;
  /** Where a missing computation goes: the fall-through slot, before the jump, or a new block on a critical edge. */
  placement?: 'end' | 'before-jump' | 'split';
}
export interface PreCandidate {
  round: number;
  block: string;
  label: string;
  /** Position of the merge computation in the code the round started from. */
  line: number;
  text: string;
  expression: string;
  key: string;
  edges: PreEdge[];
  inserted: boolean;
  reason: string;
}
export interface PreRound {
  round: number;
  code: Instruction[];
  marks: number[];
  edges: number;
  splits: string[];
  replaced: number;
}
export interface GvnRecord {
  block: string;
  text: string;
  /** The expression over value numbers that was looked up; absent for copies and constants. */
  key?: string;
  number: string;
  reuse?: string;
  phi: boolean;
  /** A φ whose inputs all carry one value number is that value. */
  uniform?: boolean;
}
export interface GvnResult {
  blocks: SsaBlock[];
  records: GvnRecord[];
  order: string[];
  replaced: number;
  lowered: Instruction[];
  marks: number[];
}
export interface PreRun {
  bytecode: Bytecode[];
  execution: Execution;
  operations: number;
}
export interface PreFrame {
  kind: 'initial' | 'cse' | 'candidate' | 'round' | 'gvn' | 'execute' | 'complete';
  candidate?: number;
  round?: number;
  block?: string;
  record?: number;
  message: string;
}
export interface PreAnalysis {
  valid: boolean;
  issues: string[];
  afterCse: Instruction[];
  cseMarks: number[];
  cseReplaced: number;
  candidates: PreCandidate[];
  rounds: PreRound[];
  afterPre: Instruction[];
  preMarks: number[];
  gvn?: GvnResult;
  runs?: { original: PreRun; cse: PreRun; pre: PreRun; gvn?: PreRun };
  frames: PreFrame[];
  traceTruncated: boolean;
}

function measure(code: Instruction[]): PreRun {
  const bytecode = generateBytecode(code);
  const execution = execute(bytecode);
  const operations = execution.steps.filter((step) => step.pc >= 0 && OPERATIONS.has(bytecode[step.pc]?.op)).length;
  return { bytecode, execution, operations };
}

function freshNames(code: Instruction[]) {
  const used = new Set(code.flatMap((instruction) => [
    ...referencedVariables(instruction),
    ...(destOf(instruction) ? [destOf(instruction)!] : []),
    ...(instruction.op === 'label' ? [instruction.name] : []),
  ]));
  const counters = new Map<string, number>();
  return (prefix: string) => {
    let name: string, counter = counters.get(prefix) ?? 0;
    do name = `${prefix}${counter++}`;
    while (used.has(name));
    counters.set(prefix, counter);
    used.add(name);
    return name;
  };
}

/** One round: find computations at merges that some predecessors already made and others did not. */
function findCandidates(code: Instruction[], round: number) {
  const graph = buildCFG(code);
  const available = analyzeAvailable(code);
  const candidates: PreCandidate[] = [];
  if (!available.converged) return { graph, candidates, converged: false };
  const entry = graph.blocks[0].id;
  for (const block of graph.blocks) {
    if (block.id === 'Exit' || block.id === entry) continue;
    const predecessors = [...new Set(graph.edges.filter((edge) => edge.to === block.id).map((edge) => edge.from))];
    if (predecessors.length < 2) continue;
    const first = code[block.start];
    // A block with two predecessors is a jump target, so it starts with its label.
    if (first?.op !== 'label') continue;
    const label = first.name;
    const defined = new Set<string>();
    const seen = new Set<string>();
    let blocker: string | undefined;
    for (let index = block.start; index < block.end; index++) {
      const instruction = code[index];
      if (instruction.op === 'binary') {
        const key = expressionKey(instruction);
        // Only the block's first computation of e, made before any operand changes, runs on entry to the block.
        if (!seen.has(key) && !referencedVariables(instruction).some((name) => defined.has(name))) {
          const edges: PreEdge[] = predecessors.map((from) => {
            const owner = graph.blocks.find((item) => item.id === from)!;
            return { from, lines: [owner.start, owner.end - 1], available: available.output[from].includes(key) };
          });
          const have = edges.filter((edge) => edge.available).map((edge) => edge.from);
          const lack = edges.filter((edge) => !edge.available).map((edge) => edge.from);
          if (have.length && lack.length) {
            const text = instructionText(instruction);
            const expression = `${operandText(instruction.left)} ${instruction.operator} ${operandText(instruction.right)}`;
            const join = (list: string[]) => list.join(T('、'));
            if (mayTrap(instruction) && blocker)
              candidates.push({ round, block: block.id, label, line: index, text, expression, key, edges, inserted: false,
                reason: T('合流块 {#0} 要算 {#1}，前驱 {#2} 的出口处已经算过，{#3} 没有。可 {#1} 可能报错，而 {#0} 里在它前面还有 {#4}：补到前驱里会让报错提前到它之前，不插入。', label, expression, join(have), join(lack), blocker) });
            else
              candidates.push({ round, block: block.id, label, line: index, text, expression, key, edges, inserted: true,
                reason: T('合流块 {#0} 一进来就要算 {#1}。前驱 {#2} 的出口处已经算过，{#3} 没有：在 {#3} 到 {#0} 的边上补算一次，{#0} 里的这次计算就变成每条路径都算过的完全冗余。', label, expression, join(have), join(lack)) });
          }
        }
        seen.add(key);
      }
      const dest = destOf(instruction);
      if (dest) defined.add(dest);
      if (instruction.op === 'print' || mayTrap(instruction)) blocker ??= instructionText(instruction);
    }
  }
  return { graph, candidates, converged: true };
}

/** Put the missing computations on their edges; a critical edge gets a new block in front of the merge. */
function insertOnEdges(code: Instruction[], graph: ReturnType<typeof buildCFG>, inserts: PreCandidate[]) {
  const fresh = freshNames(code);
  const before = new Map<number, Instruction[]>();
  const retarget = new Map<number, string>();
  const splits: string[] = [];
  let edges = 0;
  const add = (index: number, instruction: Instruction) => before.set(index, [...(before.get(index) ?? []), instruction]);
  const byMerge = new Map<string, PreCandidate[]>();
  for (const candidate of inserts) byMerge.set(candidate.block, [...(byMerge.get(candidate.block) ?? []), candidate]);
  for (const [merge, list] of byMerge) {
    const block = graph.blocks.find((item) => item.id === merge)!;
    const fallthrough: Instruction[] = [];
    const splitBlocks = new Map<string, Instruction[]>();
    for (const candidate of list) {
      const instruction = code[candidate.line] as Extract<Instruction, { op: 'binary' }>;
      for (const edge of candidate.edges) {
        if (edge.available) continue;
        edges++;
        const computed: Instruction = { op: 'binary', dest: fresh('pre'), operator: instruction.operator, left: instruction.left, right: instruction.right, nodeId: instruction.nodeId };
        const from = graph.blocks.find((item) => item.id === edge.from)!;
        const out = graph.edges.filter((item) => item.from === edge.from);
        const last = code[from.end - 1];
        const kind = out.find((item) => item.to === merge)!.kind;
        if (out.every((item) => item.to === merge) && (last.op === 'jump' || last.op === 'branch')) {
          edge.placement = 'before-jump';
          add(from.end - 1, computed);
        } else if (kind === 'next' || kind === 'true') {
          edge.placement = 'end';
          fallthrough.push(computed);
        } else if (kind === 'jump') {
          edge.placement = 'before-jump';
          add(from.end - 1, computed);
        } else {
          edge.placement = 'split';
          splitBlocks.set(edge.from, [...(splitBlocks.get(edge.from) ?? []), computed]);
        }
      }
    }
    const label = (code[block.start] as Extract<Instruction, { op: 'label' }>).name;
    const nodeId = code[block.start].nodeId;
    for (const instruction of fallthrough) add(block.start, instruction);
    if (splitBlocks.size) {
      const previous = code[block.start - 1];
      // The block laid out before the merge must still reach it without running the split blocks.
      if (previous && previous.op !== 'jump') add(block.start, { op: 'jump', target: label, nodeId });
      for (const [from, instructions] of splitBlocks) {
        const name = fresh('Lp');
        splits.push(name);
        const owner = graph.blocks.find((item) => item.id === from)!;
        retarget.set(owner.end - 1, name);
        add(block.start, { op: 'label', name, nodeId });
        for (const instruction of instructions) add(block.start, instruction);
      }
    }
  }
  const output: Instruction[] = [];
  const position: number[] = [];
  code.forEach((instruction, index) => {
    for (const added of before.get(index) ?? []) output.push(added);
    const target = retarget.get(index);
    position[index] = output.push(target && instruction.op === 'branch' ? { ...instruction, target } : instruction) - 1;
  });
  return { code: output, position, edges, splits };
}

function partialRedundancy(base: Instruction[], result: PreAnalysis) {
  let code = base;
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const found = findCandidates(code, round);
    if (!found.converged) {
      result.issues.push(T('可用表达式分析没有收敛，停止部分冗余消除。'));
      break;
    }
    result.candidates.push(...found.candidates);
    const inserts = found.candidates.filter((item) => item.inserted);
    if (!inserts.length) break;
    const placed = insertOnEdges(code, found.graph, inserts);
    const cse = eliminateCommonSubexpressions(placed.code, analyzeAvailable(placed.code));
    const replaced = new Set(cse.replacements.map((item) => item.index));
    // Inserting only pays off if the merge computation really becomes a copy; otherwise drop the whole round.
    if (inserts.some((item) => !replaced.has(placed.position[item.line]))) {
      result.issues.push(T('第 {#0} 轮补算后，合流处的计算没有变成复制，撤销这一轮。', round));
      break;
    }
    result.rounds.push({ round, code: cse.code, marks: changedLines(code, cse.code), edges: placed.edges, splits: placed.splits, replaced: cse.replacements.length });
    code = cse.code;
  }
  return code;
}

/** Dominator-tree value numbering on SSA: a scoped table of expressions over value numbers, not names. */
function globalValueNumbering(ssa: SsaAnalysis, dominance: DominanceAnalysis): GvnResult | string {
  const byId = new Map(ssa.blocks.map((block) => [block.id, block]));
  const children = new Map<string, string[]>();
  for (const block of ssa.blocks) {
    const parent = dominance.immediate[block.id];
    if (parent && byId.has(parent)) children.set(parent, [...(children.get(parent) ?? []), block.id]);
  }
  const number = new Map<string, string>();
  const table = new Map<string, string>();
  const valueOf = (operand: Operand) => (operand.kind === 'constant' ? `#${String(operand.value)}` : number.get(operand.name) ?? operand.name);
  const records: GvnRecord[] = [];
  const order: string[] = [];
  const blocks = new Map<string, SsaBlock>();
  let replaced = 0;
  const visit = (id: string) => {
    const block = byId.get(id)!;
    order.push(id);
    const added: string[] = [];
    for (const phi of block.phis) {
      const args = phi.inputs.map((input) => number.get(input.name) ?? input.name);
      if (args.length && args.every((arg) => arg === args[0])) {
        number.set(phi.dest, args[0]);
        records.push({ block: id, text: phiText(phi), key: `φ(${args.join(', ')})`, number: args[0], reuse: args[0], phi: true, uniform: true });
        continue;
      }
      const key = `φ ${id} ${phi.inputs.map((input, index) => `${input.predecessor}:${args[index]}`).sort().join(',')}`;
      const known = table.get(key);
      if (known) {
        number.set(phi.dest, known);
        records.push({ block: id, text: phiText(phi), key, number: known, reuse: known, phi: true });
      } else {
        table.set(key, phi.dest);
        added.push(key);
        number.set(phi.dest, phi.dest);
        records.push({ block: id, text: phiText(phi), key, number: phi.dest, phi: true });
      }
    }
    const instructions = block.instructions.map((instruction): Instruction => {
      if (instruction.op === 'move') {
        number.set(instruction.dest, valueOf(instruction.value));
        records.push({ block: id, text: instructionText(instruction), number: valueOf(instruction.value), phi: false });
        return instruction;
      }
      if (instruction.op !== 'binary') return instruction;
      let left = valueOf(instruction.left), right = valueOf(instruction.right);
      if (COMMUTATIVE.has(instruction.operator) && left > right) [left, right] = [right, left];
      const key = `${left} ${instruction.operator} ${right}`;
      const leader = table.get(key);
      if (leader) {
        number.set(instruction.dest, leader);
        replaced++;
        records.push({ block: id, text: instructionText(instruction), key, number: leader, reuse: leader, phi: false });
        return { op: 'move', dest: instruction.dest, value: { kind: 'ref', name: leader }, nodeId: instruction.nodeId };
      }
      table.set(key, instruction.dest);
      added.push(key);
      number.set(instruction.dest, instruction.dest);
      records.push({ block: id, text: instructionText(instruction), key, number: instruction.dest, phi: false });
      return instruction;
    });
    blocks.set(id, { ...block, instructions });
    for (const child of children.get(id) ?? []) visit(child);
    for (const key of added) table.delete(key);
  };
  visit(ssa.blocks[0].id);
  const rewritten = ssa.blocks.map((block) => blocks.get(block.id) ?? block);
  const issues = validateSSA(rewritten, dominance);
  if (issues.length) return T('全局值编号后的 SSA 没有通过校验：{#0}', issues[0]);
  const before = lowerSSA(ssa, dominance);
  const after = lowerSSA({ valid: true, blocks: rewritten }, dominance);
  if (!before.valid || !after.valid) return T('消除 φ 失败，跳过全局值编号。');
  return { blocks: rewritten, records, order, replaced, lowered: after.instructions, marks: changedLines(before.instructions, after.instructions) };
}

export function analyzePartialRedundancy(ir: Instruction[], dominance: DominanceAnalysis, ssa?: SsaAnalysis): PreAnalysis {
  const result: PreAnalysis = { valid: false, issues: [], afterCse: ir, cseMarks: [], cseReplaced: 0, candidates: [], rounds: [], afterPre: ir, preMarks: [],
    frames: [], traceTruncated: false };
  const push = (frame: PreFrame) => {
    if (result.frames.length < MAX_FRAMES) result.frames.push(frame);
    else result.traceTruncated = true;
  };
  const fail = (message: string) => {
    result.issues.push(message);
    result.frames.push({ kind: 'complete', message });
    return result;
  };
  push({ kind: 'initial', message: T('从原始三地址代码出发（{#0} 条）。先做实验 19 的公共子表达式消除，再在它的结果上找只在部分路径上重复的计算；全局值编号另从原始代码的 SSA 形式（实验 13）出发。每种方法得到一个版本，最后都交给 VM 运行对照。', ir.length) });
  const available = analyzeAvailable(ir);
  if (!available.converged || !dominance.converged) return fail(T('可用表达式或支配分析没有收敛，保留原始 IR。'));
  const cse = eliminateCommonSubexpressions(ir, available);
  result.afterCse = cse.code;
  result.cseMarks = changedLines(ir, cse.code);
  result.cseReplaced = cse.replacements.length;
  push({ kind: 'cse', message: cse.replacements.length
    ? T('公共子表达式消除（实验 19）：{#0} 处计算在每条路径上都算过，改为复制。接下来找只在部分路径上算过的计算。', cse.replacements.length)
    : T('公共子表达式消除（实验 19）没有找到每条路径都算过的计算。') });
  result.afterPre = partialRedundancy(cse.code, result);
  result.preMarks = changedLines(cse.code, result.afterPre);
  let candidate = 0;
  for (const round of [...new Set(result.candidates.map((item) => item.round))]) {
    for (; candidate < result.candidates.length && result.candidates[candidate].round === round; candidate++)
      push({ kind: 'candidate', candidate, message: result.candidates[candidate].reason });
    const index = result.rounds.findIndex((item) => item.round === round);
    if (index < 0) continue;
    const done = result.rounds[index];
    push({ kind: 'round', round: index, message: done.splits.length
      ? T('第 {#0} 轮：在 {#1} 条边上补算，其中 {#2} 条是关键边（前驱有两个出口、合流块有两个入口），为它新建块 {#3} 放补算的指令；再做一遍公共子表达式消除，{#4} 处计算改为复制。', done.round, done.edges, done.splits.length, done.splits.join(T('、')), done.replaced)
      : T('第 {#0} 轮：在 {#1} 条边上补算，再做一遍公共子表达式消除，{#2} 处计算改为复制。', done.round, done.edges, done.replaced) });
  }
  if (!result.candidates.length)
    push({ kind: 'candidate', message: T('没有哪个合流块里的计算是“一部分前驱算过、一部分没算过”，部分冗余消除不改动代码。') });
  if (ssa?.valid) {
    const gvn = globalValueNumbering(ssa, dominance);
    if (typeof gvn === 'string') result.issues.push(gvn);
    else {
      result.gvn = gvn;
      for (const block of gvn.order) {
        const own = gvn.records.map((record, index) => ({ record, index })).filter((item) => item.record.block === block && item.record.key);
        if (!own.length) continue;
        const reused = own.filter((item) => item.record.reuse);
        for (const { record, index } of reused)
          push({ kind: 'gvn', block, record: index, message: record.uniform
            ? T('{#0}：{#1} 从每个前驱拿到的值编号都是 {#2}，所以 φ 的结果也是 {#2}；后面用到它的计算按 {#2} 查表。', block, record.text, record.reuse!)
            : record.phi
            ? T('{#0}：{#1} 和同一块里前面的 φ 在每个前驱上取到的值编号都相同，是同一个值，记作 {#2}。', block, record.text, record.reuse!)
            : T('{#0}：{#1} 按值编号查表，键是 {#2}。表里已有 {#3}：它在支配 {#0} 的位置算过，所以这里改为复制。', block, record.text, record.key!, record.reuse!) });
        if (!reused.length)
          push({ kind: 'gvn', block, record: gvn.records.flatMap((item, index) => (item.block === block ? [index] : [])).at(-1), message: T('{#0}：沿支配树走到这里，表里只有支配 {#0} 的块里算过的值。这里的 {#1} 处计算在表里都查不到，是新值，记进表里；离开 {#0} 的支配子树时再撤掉，兄弟分支看不到它们。', block, own.length) });
      }
    }
  } else result.issues.push(T('SSA 构造没有通过校验，跳过全局值编号。'));
  const entryLive = (code: Instruction[]) => (analyzeLiveness(code).input[buildCFG(code).blocks[0].id] ?? []).join(',');
  if (entryLive(ir) !== entryLive(result.afterPre)) return fail(T('改写后入口处出现了未定义就读取的值，撤销结果。'));
  result.runs = { original: measure(ir), cse: measure(cse.code), pre: measure(result.afterPre), gvn: result.gvn ? measure(result.gvn.lowered) : undefined };
  result.valid = true;
  const { original, pre, gvn } = result.runs;
  result.frames.push({ kind: 'execute', message: gvn
    ? T('四个版本都交给栈式 VM 执行：原始 {#0} 次运算，公共子表达式消除后 {#1} 次，部分冗余消除后 {#2} 次，全局值编号后 {#3} 次。', original.operations, result.runs.cse.operations, pre.operations, gvn.operations)
    : T('三个版本都交给栈式 VM 执行：原始 {#0} 次运算，公共子表达式消除后 {#1} 次，部分冗余消除后 {#2} 次。', original.operations, result.runs.cse.operations, pre.operations) });
  result.frames.push({ kind: 'complete', message: [original, result.runs.cse, pre, gvn].some((run) => run?.execution.limited)
    ? T('至少一个版本达到 2000 条字节码上限；只比较输出前缀，不能判定行为一致。')
    : T('执行结束，可以对照输出、报错和运算次数。') });
  return result;
}
