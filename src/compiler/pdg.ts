import { T } from '../i18n';
import type { ControlEdge, ControlFlowGraph } from './cfg';
import type { ReachingAnalysis } from './dataflow';
import { describeStatement, statementOwners } from './irforms';
import { execute, generateBytecode, type Execution } from './vm';
import type { Bytecode, Instruction, Program, Stmt, Value } from './model';

/** How much the replay walks through one item at a time; the tables always show everything. */
export const PDG_LIMITS = { postdomSteps: 120, walks: 40, slices: 8 };
const MAX_PASSES = 200;
const EXIT = 'Exit';
const isTemp = (name: string) => /^t\d+$/.test(name);
const list = (items: (string | number)[]) => items.join(T('、'));
const outputText = (values: Value[]) => values.join(', ');
/** Joins sentences; the translation of '{#0}{#1}' adds the space English and German need. */
const sentences = (...parts: string[]) => parts.filter(Boolean).reduce((all, part) => T('{#0}{#1}', all, part));

export interface PostdomStep {
  pass: number;
  block: string;
  successors: { block: string; postdominators: string[] }[];
  previous: string[];
  current: string[];
  removed: string[];
}
/** One CFG edge whose target does not postdominate its source, and the blocks it decides. */
export interface ControlWalk {
  edge: string;
  from: string;
  to: string;
  kind: ControlEdge['kind'];
  /** The immediate postdominator of `from`: the walk stops before it. */
  stop?: string;
  visited: string[];
}
export interface ControlParent {
  statement: number;
  kind: ControlEdge['kind'];
}
export interface PdgStatement {
  nodeId: number;
  kind: Exclude<Stmt['kind'], 'block'>;
  line: number;
  source: string;
  tac: number[];
  /** The instruction whose block decides the statement's control dependence: the branch of an if or while. */
  head: number;
  block: string;
  /** Empty: the statement depends only on the entry and runs whenever the program does. */
  control: ControlParent[];
  /** Depth in the control-dependence tree, for drawing. */
  depth: number;
}
export interface DataDependence {
  from: number;
  to: number;
  variable: string;
  /** The definition is at or after the read: the value came round a back edge. */
  backward: boolean;
}
export type SliceReason =
  | { statement: number; why: 'criterion' }
  | { statement: number; why: 'data'; reader: number; variable: string }
  | { statement: number; why: 'control'; dependent: number; kind: ControlEdge['kind'] };
export interface ProgramSlice {
  criterion: number;
  /** In the order the backward walk took the statements in. */
  reasons: SliceReason[];
  statements: number[];
  ir: Instruction[];
  /** Index in the original three-address code of each instruction kept. */
  origin: number[];
  code: Bytecode[];
  execution: Execution;
  /** What the criterion print printed when the original program ran. */
  expected: Value[];
  outcome: 'same' | 'different' | 'unknown';
  executed: number;
}
export type PdgFrame =
  | { kind: 'cfg'; message: string }
  | { kind: 'postdom'; step: number; message: string }
  | { kind: 'postdom-done'; message: string }
  | { kind: 'control'; walk: number; message: string }
  | { kind: 'control-done'; message: string }
  | { kind: 'data'; message: string }
  | { kind: 'pdg'; message: string }
  | { kind: 'slice'; slice: number; message: string }
  | { kind: 'complete'; message: string };
export interface PdgAnalysis {
  graph: ControlFlowGraph;
  /** Successors, with the virtual edges to Exit added for blocks that could not reach it. */
  successors: Record<string, string[]>;
  virtual: string[];
  postdominators: Record<string, string[]>;
  immediate: Record<string, string | undefined>;
  postdomSteps: PostdomStep[];
  passes: number;
  converged: boolean;
  traceTruncated: boolean;
  walks: ControlWalk[];
  blockControl: Record<string, { block: string; kind: ControlEdge['kind'] }[]>;
  statements: PdgStatement[];
  data: DataDependence[];
  prints: number[];
  slices: ProgramSlice[];
  frames: PdgFrame[];
}

/**
 * Postdominators on the reversed CFG: Exit postdominates only itself, every other block starts from
 * all blocks and keeps the intersection over its successors. A block that cannot reach Exit (an
 * endless loop) gets a virtual edge to Exit first, as Ferrante, Ottenstein and Warren's
 * construction assumes every node reaches the exit.
 */
export function analyzePostdominance(graph: ControlFlowGraph, traceLimit = PDG_LIMITS.postdomSteps) {
  const ids = graph.blocks.map((block) => block.id);
  const rank = new Map(ids.map((id, index) => [id, index]));
  const ordered = (values: Iterable<string>) => [...new Set(values)].sort((a, b) => rank.get(a)! - rank.get(b)!);
  const successors: Record<string, string[]> = Object.fromEntries(
    ids.map((id) => [id, ordered(graph.edges.filter((edge) => edge.from === id).map((edge) => edge.to))]),
  );
  const virtual: string[] = [];
  for (;;) {
    const reaches = new Set([EXIT]);
    const queue = [EXIT];
    for (let i = 0; i < queue.length; i++)
      for (const id of ids)
        if (!reaches.has(id) && successors[id].includes(queue[i])) { reaches.add(id); queue.push(id); }
    // The last such block in program order sits in a loop nothing leaves, not in front of it.
    const stuck = [...ids].reverse().find((id) => !reaches.has(id));
    if (!stuck) break;
    successors[stuck] = ordered([...successors[stuck], EXIT]);
    virtual.push(stuck);
  }
  const pdom: Record<string, Set<string>> = Object.fromEntries(ids.map((id) => [id, new Set(id === EXIT ? [EXIT] : ids)]));
  const order = ids.filter((id) => id !== EXIT).reverse();
  const steps: PostdomStep[] = [];
  let passes = 0;
  let converged = order.length === 0;
  let traceTruncated = false;
  for (let pass = 1; pass <= MAX_PASSES && !converged; pass++) {
    passes = pass;
    let changed = false;
    for (const block of order) {
      const outs = successors[block];
      const previous = ordered(pdom[block]);
      const intersection = outs.length ? [...pdom[outs[0]]].filter((id) => outs.every((out) => pdom[out].has(id))) : [];
      const next = new Set([...intersection, block]);
      const removed = previous.filter((id) => !next.has(id));
      if (removed.length) changed = true;
      pdom[block] = next;
      if (steps.length < traceLimit)
        steps.push({
          pass, block, previous, current: ordered(next), removed,
          successors: outs.map((out) => ({ block: out, postdominators: ordered(pdom[out]) })),
        });
      else traceTruncated = true;
    }
    converged = !changed;
  }
  const postdominators = Object.fromEntries(ids.map((id) => [id, ordered(pdom[id])]));
  const immediate: Record<string, string | undefined> = {};
  for (const id of ids) {
    const strict = postdominators[id].filter((other) => other !== id);
    immediate[id] = strict.find((candidate) => strict.every((other) => pdom[candidate].has(other)));
  }
  return { successors, virtual, postdominators, immediate, steps, passes, converged, traceTruncated };
}

/**
 * Control dependence after Ferrante, Ottenstein and Warren: for an edge A → B where B does not
 * postdominate A, walk from B up the postdominator tree to A's immediate postdominator; every block
 * passed runs exactly when the edge is taken, so it is control dependent on the edge.
 */
export function controlDependence(graph: ControlFlowGraph, postdominators: Record<string, string[]>, immediate: Record<string, string | undefined>) {
  const walks: ControlWalk[] = [];
  const blockControl: PdgAnalysis['blockControl'] = Object.fromEntries(graph.blocks.map((block) => [block.id, []]));
  for (const edge of graph.edges) {
    if (postdominators[edge.from].includes(edge.to)) continue;
    const stop = immediate[edge.from];
    const visited: string[] = [];
    for (let node: string | undefined = edge.to; node !== undefined && node !== stop && !visited.includes(node); node = immediate[node])
      visited.push(node);
    for (const block of visited) blockControl[block].push({ block: edge.from, kind: edge.kind });
    walks.push({ edge: edge.id, from: edge.from, to: edge.to, kind: edge.kind, stop, visited });
  }
  return { walks, blockControl };
}

const edgeText = (kind: ControlEdge['kind']) =>
  kind === 'true' ? T('条件为真') : kind === 'false' ? T('条件为假') : T('无条件');

function sliceProgram(
  criterion: number,
  statements: PdgStatement[],
  data: DataDependence[],
  ir: Instruction[],
  tacOwner: number[],
  baselineCode: Bytecode[],
  baseline: Execution,
): ProgramSlice {
  const reasons: SliceReason[] = [{ statement: criterion, why: 'criterion' }];
  const taken = new Set([criterion]);
  for (let i = 0; i < reasons.length; i++) {
    const reader = reasons[i].statement;
    for (const dependence of data)
      if (dependence.to === reader && !taken.has(dependence.from)) {
        taken.add(dependence.from);
        reasons.push({ statement: dependence.from, why: 'data', reader, variable: dependence.variable });
      }
    for (const parent of statements[reader].control)
      if (!taken.has(parent.statement)) {
        taken.add(parent.statement);
        reasons.push({ statement: parent.statement, why: 'control', dependent: reader, kind: parent.kind });
      }
  }
  // An if or while left out has no statement of the slice inside it (that statement would be control
  // dependent on it), so it goes as a whole, together with its labels and jumps.
  const origin = ir.map((_, index) => index).filter((index) => taken.has(tacOwner[index]));
  const sliced = origin.map((index) => ir[index]);
  const code = generateBytecode(sliced);
  const execution = execute(code);
  const own = new Set(statements[criterion].tac);
  const expected: Value[] = [];
  for (let i = 1; i < baseline.steps.length; i++) {
    const step = baseline.steps[i];
    const instruction = baselineCode[step.pc];
    if (step.output.length > baseline.steps[i - 1].output.length && instruction?.op === 'PRINT' && own.has(instruction.irIndex!))
      expected.push(step.output.at(-1)!);
  }
  const same = execution.halted && execution.output.length === expected.length &&
    execution.output.every((value, index) => Object.is(value, expected[index]));
  return {
    criterion, reasons, statements: [...taken].sort((a, b) => a - b), ir: sliced, origin, code, execution, expected,
    outcome: baseline.halted ? (same ? 'same' : 'different') : 'unknown',
    executed: execution.steps.filter((step) => step.pc >= 0).length,
  };
}

export function analyzePdg(
  source: string,
  ast: Program,
  ir: Instruction[],
  graph: ControlFlowGraph,
  reaching: ReachingAnalysis,
  baselineCode: Bytecode[],
  baseline: Execution,
): PdgAnalysis {
  const post = analyzePostdominance(graph);
  const { walks, blockControl } = controlDependence(graph, post.postdominators, post.immediate);
  const { flat, tacOwner } = statementOwners(ast, ir);
  const blockOf = new Map(graph.blocks.map((block) => [block.id, block]));
  const statements: PdgStatement[] = flat.map((stmt, index) => {
    const tac = tacOwner.map((owner, at) => (owner === index ? at : -1)).filter((at) => at >= 0);
    const head = stmt.kind === 'if' || stmt.kind === 'while' ? tac.find((at) => ir[at].op === 'branch')! : tac[0];
    const block = graph.instructionBlock[head];
    const control: ControlParent[] = [];
    for (const parent of blockControl[block]) {
      const statement = tacOwner[blockOf.get(parent.block)!.end - 1];
      if (!control.some((item) => item.statement === statement && item.kind === parent.kind)) control.push({ statement, kind: parent.kind });
    }
    return { nodeId: stmt.id, kind: stmt.kind, ...describeStatement(source, stmt), tac, head, block, control, depth: 0 };
  });
  statements.forEach((stmt, index) => {
    stmt.depth = Math.max(0, ...stmt.control.filter((item) => item.statement !== index).map((item) => statements[item.statement].depth + 1));
  });

  const definitionIndex = new Map(reaching.definitions.map((definition) => [definition.id, definition.index]));
  const data: DataDependence[] = [];
  for (const use of reaching.uses) {
    const to = tacOwner[use.index];
    for (const id of use.definitions) {
      const from = tacOwner[definitionIndex.get(id)!];
      if (isTemp(use.variable) && from === to) continue; // a temporary lives inside its statement
      if (!data.some((item) => item.from === from && item.to === to && item.variable === use.variable))
        data.push({ from, to, variable: use.variable, backward: from >= to });
    }
  }
  data.sort((a, b) => a.to - b.to || a.from - b.from || a.variable.localeCompare(b.variable));

  const prints = statements.map((stmt, index) => (stmt.kind === 'print' ? index : -1)).filter((index) => index >= 0);
  const slices = prints.slice(0, PDG_LIMITS.slices).map((criterion) =>
    sliceProgram(criterion, statements, data, ir, tacOwner, baselineCode, baseline));

  const frames: PdgFrame[] = [];
  const blocks = graph.blocks.length - 1;
  frames.push({
    kind: 'cfg',
    message: sentences(T('控制流图有 {#0} 个基本块，最后还有一个虚拟的 Exit：程序不管从哪里结束，都算走到了 Exit。后支配要倒着看：Exit 只被自己后支配；其余的块先假设被所有块后支配，再一轮轮取后继的交集。', blocks),
      post.virtual.length ? T('{#0} 走不到 Exit，先给它们各加一条通向 Exit 的虚拟边，否则谈不上后支配。', list(post.virtual)) : ''),
  });
  post.steps.forEach((step, index) => frames.push({
    kind: 'postdom', step: index,
    message: step.removed.length
      ? T('第 {#0} 轮处理 {#1}：取后继 {#2} 的后支配集合的交集，再加上 {#1} 自己，去掉了 {#3}。', step.pass, step.block, list(step.successors.map((item) => item.block)), list(step.removed))
      : T('第 {#0} 轮处理 {#1}：取后继 {#2} 的后支配集合的交集，再加上 {#1} 自己，集合不变。', step.pass, step.block, list(step.successors.map((item) => item.block))),
  }));
  frames.push({
    kind: 'postdom-done',
    message: sentences(T('后支配集合在第 {#0} 轮不再变化。除 Exit 外，每个块都有一个直接后支配者：从它到 Exit 的每条路都要经过、又离它最近的那个块。把每个块挂到直接后支配者下面，就是以 Exit 为根的后支配树。', post.passes),
      post.traceTruncated ? T('回放只保留了前 {#0} 次处理，表里是完整结果。', PDG_LIMITS.postdomSteps) : ''),
  });
  walks.slice(0, PDG_LIMITS.walks).forEach((walk, index) => frames.push({
    kind: 'control', walk: index,
    message: T('边 {#0} → {#1}（{#2}）：{#1} 不后支配 {#0}，从 {#0} 出发不一定经过 {#1}，要看走不走这条边。从 {#1} 沿后支配树往上走，到 {#0} 的直接后支配者 {#3} 为止，经过的 {#4} 都控制依赖于这条边：走了这条边，它们一定执行；走另一条，就不一定。',
      walk.from, walk.to, edgeText(walk.kind), walk.stop ?? EXIT, list(walk.visited)),
  }));
  const dependent = statements.filter((stmt) => stmt.control.length).length;
  const loops = statements.some((stmt, index) => stmt.control.some((item) => item.statement === index));
  frames.push({
    kind: 'control-done',
    message: walks.length
      ? sentences(
        T('换算到语句上：{#0} 条语句控制依赖于某个 if 或 while，其余 {#1} 条只依赖入口（Entry），程序一开始就注定会执行它们。', dependent, statements.length - dependent),
        loops ? T('while 的条件控制依赖于它自己：这一轮走进了循环体，下一轮还要再判断一次。') : '',
        walks.length > PDG_LIMITS.walks ? T('另有 {#0} 条边没有逐条回放，表里已经算进去了。', walks.length - PDG_LIMITS.walks) : '')
      : T('这段程序没有分支，每条边的终点都后支配起点，所以没有控制依赖：所有语句都只依赖入口（Entry），程序一开始就注定会执行它们。'),
  });
  const backward = data.filter((item) => item.backward).length;
  frames.push({
    kind: 'data',
    message: sentences(T('数据依赖来自实验 08 的可达定义：一条语句读变量 v 时，每个能到达这里的 v 的定义，都从定义所在的语句连一条边指向它。共 {#0} 条；临时变量只在一条语句内部使用，不画出来。', data.length),
      backward ? T('其中 {#0} 条经过循环的回边，从后面的语句指回前面，或者指向自己。', backward) : ''),
  });
  const controlEdges = statements.reduce((sum, stmt) => sum + Math.max(1, stmt.control.length), 0);
  frames.push({
    kind: 'pdg',
    message: T('把两种边画在一起，就是程序依赖图：{#0} 个语句节点加一个入口，控制依赖边 {#1} 条，数据依赖边 {#2} 条。线性代码里一条接一条的顺序不见了，留下的是两种约束：谁决定谁会执行，谁读了谁写的值。', statements.length, controlEdges, data.length),
  });
  slices.forEach((slice, index) => {
    const stmt = statements[slice.criterion];
    const out = slice.execution.output;
    const stop = baseline.error?.message ?? T('达到上限');
    frames.push({
      kind: 'slice', slice: index,
      message: sentences(
        T('以第 {#0} 行的 {#1} 为准则，沿依赖边倒着走：{#2} 条语句进入切片，删掉 {#3} 条。', stmt.line, stmt.source, slice.statements.length, statements.length - slice.statements.length),
        (slice.outcome === 'same'
          ? T('切片交给虚拟机执行，输出 [{#0}]，和原程序里这条 print 的输出相同。', outputText(out))
          : slice.outcome === 'unknown'
            ? T('原程序没有正常结束（{#0}），只能对照它停下之前这条 print 的输出 [{#1}]；切片输出 [{#2}]。', stop, outputText(slice.expected), outputText(out))
            : T('切片的输出 [{#0}] 和原程序里这条 print 的输出 [{#1}] 不同。', outputText(out), outputText(slice.expected)))),
    });
  });
  frames.push({
    kind: 'complete',
    message: sentences(prints.length
      ? T('程序依赖图把线性代码里隐含的两种约束画了出来：控制依赖来自后支配，数据依赖来自可达定义。沿着它切片，得到的小程序照样能运行；只要原程序正常结束，切片对选定的 print 输出同样的值。')
      : T('程序依赖图把线性代码里隐含的两种约束画了出来：控制依赖来自后支配，数据依赖来自可达定义。这段程序没有 print，没有可以切片的准则。'),
    prints.length > PDG_LIMITS.slices ? T('共 {#0} 条 print，只切了前 {#1} 条。', prints.length, PDG_LIMITS.slices) : ''),
  });

  return {
    graph, successors: post.successors, virtual: post.virtual, postdominators: post.postdominators, immediate: post.immediate,
    postdomSteps: post.steps, passes: post.passes, converged: post.converged, traceTruncated: post.traceTruncated,
    walks, blockControl, statements, data, prints, slices, frames,
  };
}
