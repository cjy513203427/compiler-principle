import { sentences, T } from '../i18n';
import { referencedVariables } from './dataflow';
import type { DominanceAnalysis } from './dominance';
import { instructionText, operandText } from './ir';
import { compareVmExecutions } from './outssa';
import { analyzePartialRedundancy, changedLines } from './pre';
import { expressionKey, mayTrap } from './redundancy';
import { execute, generateBytecode, type Execution } from './vm';
import type { Bytecode, Instruction, Operand } from './model';

type Binary = Extract<Instruction, { op: 'binary' }>;
const OPERATIONS = new Set(['ADD', 'SUB', 'MUL', 'DIV', 'LT', 'LE', 'GT', 'GE', 'EQ', 'NE']);
/** Every bit-vector problem here is monotone and finite; the cap only guards against a bug turning into a hang. */
const MAX_PASSES = 1000;
const MAX_HOISTS = 60;

export type LcmVersionId = 'original' | 'hoist' | 'pre' | 'busy' | 'lazy' | 'speculate';
export const LCM_VERSIONS: LcmVersionId[] = ['original', 'hoist', 'pre', 'busy', 'lazy', 'speculate'];
export function lcmVersionName(id: LcmVersionId): string {
  if (id === 'original') return T('原始');
  if (id === 'hoist') return T('代码提升');
  if (id === 'pre') return T('合流处补算（实验 26）');
  if (id === 'busy') return T('最早放置');
  if (id === 'lazy') return T('最晚放置');
  return T('一边要算就提前');
}

/** One edge of the instruction-level flow graph: the program entry, falling through, or a jump to a label. */
export interface LcmEdge {
  /** -1 is the program entry. */
  from: number;
  /** The instruction count is the program exit. */
  to: number;
  kind: 'entry' | 'next' | 'jump';
}
interface Graph {
  size: number;
  edges: LcmEdge[];
  out: number[][];
  in: number[][];
  reachable: boolean[];
}

function buildGraph(code: Instruction[]): Graph {
  const size = code.length;
  const labels = new Map<string, number>();
  code.forEach((instruction, index) => {
    if (instruction.op === 'label') labels.set(instruction.name, index);
  });
  const raw: LcmEdge[] = [{ from: -1, to: 0, kind: 'entry' }];
  code.forEach((instruction, index) => {
    if (instruction.op === 'jump') raw.push({ from: index, to: labels.get(instruction.target) ?? size, kind: 'jump' });
    else {
      raw.push({ from: index, to: index + 1, kind: 'next' });
      if (instruction.op === 'branch') raw.push({ from: index, to: labels.get(instruction.target) ?? size, kind: 'jump' });
    }
  });
  const reachable = new Array<boolean>(size + 1).fill(false);
  const work = [0];
  reachable[0] = true;
  while (work.length) {
    const node = work.pop()!;
    if (node >= size) continue;
    for (const edge of raw)
      if (edge.from === node && !reachable[edge.to]) {
        reachable[edge.to] = true;
        work.push(edge.to);
      }
  }
  // Edges out of code that never runs would only weaken the merges at the labels they reach.
  const edges = raw.filter((edge) => edge.from < 0 || reachable[edge.from]);
  const out = Array.from({ length: size + 1 }, () => [] as number[]);
  const into = Array.from({ length: size + 1 }, () => [] as number[]);
  edges.forEach((edge, index) => {
    if (edge.from >= 0) out[edge.from].push(index);
    into[edge.to].push(index);
  });
  return { size, edges, out, in: into, reachable };
}

const destOf = (instruction: Instruction) => ('dest' in instruction ? instruction.dest : undefined);
const keyOf = (instruction: Instruction) => (instruction.op === 'binary' ? expressionKey(instruction) : undefined);

interface ExpressionInfo {
  key: string;
  text: string;
  operator: string;
  left: Operand;
  right: Operand;
  operands: string[];
  trap: boolean;
  instances: number[];
}

function collectExpressions(code: Instruction[], graph: Graph): ExpressionInfo[] {
  const byKey = new Map<string, ExpressionInfo>();
  code.forEach((instruction, index) => {
    if (instruction.op !== 'binary' || !graph.reachable[index]) return;
    const key = expressionKey(instruction);
    const known = byKey.get(key);
    if (known) known.instances.push(index);
    else
      byKey.set(key, {
        key,
        text: `${operandText(instruction.left)} ${instruction.operator} ${operandText(instruction.right)}`,
        operator: instruction.operator,
        left: instruction.left,
        right: instruction.right,
        operands: referencedVariables(instruction),
        trap: mayTrap(instruction),
        instances: [index],
      });
  });
  return [...byKey.values()];
}

/** Local properties and the two classic analyses of one expression, one fact per instruction. */
interface Facts {
  antloc: boolean[];
  transp: boolean[];
  /** Transparent, and for an expression that may fail also no output and no other computation that may fail. */
  safe: boolean[];
  antIn: boolean[];
  antOut: boolean[];
  availIn: boolean[];
  availOut: boolean[];
}

function localFacts(code: Instruction[], graph: Graph, expression: ExpressionInfo) {
  const antloc = code.map((instruction, index) => graph.reachable[index] && keyOf(instruction) === expression.key);
  const transp = code.map((instruction) => {
    const dest = destOf(instruction);
    return !dest || !expression.operands.includes(dest);
  });
  const safe = code.map((instruction, index) => {
    if (!transp[index]) return false;
    if (!expression.trap) return true;
    if (instruction.op === 'print') return false;
    return !(instruction.op === 'binary' && expressionKey(instruction) !== expression.key && mayTrap(instruction));
  });
  return { antloc, transp, safe };
}

/**
 * A comparison cannot fail, so placement may use the usual maximal solution. A computation that may fail is only
 * anticipated if every path reaches it in finitely many steps: the solution starts from "nowhere" and grows, so a
 * loop that might never exit does not count as "will compute it later". Hoisting asks the same of every
 * expression (strict), so a path that comes back to the branch without computing the value cannot share one.
 */
function solveFacts(code: Instruction[], graph: Graph, expression: ExpressionInfo, strict = false): Facts {
  const { size, edges } = graph;
  const { antloc, transp, safe } = localFacts(code, graph, expression);
  const least = strict || expression.trap;
  const antIn = new Array<boolean>(size).fill(!least);
  const antOut = new Array<boolean>(size).fill(!least);
  for (let pass = 0, changed = true; changed && pass < MAX_PASSES; pass++) {
    changed = false;
    for (let node = size - 1; node >= 0; node--) {
      if (!graph.reachable[node]) continue;
      const out = graph.out[node].every((index) => edges[index].to < size && antIn[edges[index].to]);
      const input = antloc[node] || (out && safe[node]);
      if (out !== antOut[node] || input !== antIn[node]) changed = true;
      antOut[node] = out;
      antIn[node] = input;
    }
  }
  const availIn = new Array<boolean>(size).fill(true);
  const availOut = new Array<boolean>(size).fill(true);
  for (let pass = 0, changed = true; changed && pass < MAX_PASSES; pass++) {
    changed = false;
    for (let node = 0; node < size; node++) {
      if (!graph.reachable[node]) continue;
      const input = graph.in[node].every((index) => edges[index].from >= 0 && availOut[edges[index].from]);
      const output = (antloc[node] && transp[node]) || (input && transp[node]);
      if (input !== availIn[node] || output !== availOut[node]) changed = true;
      availIn[node] = input;
      availOut[node] = output;
    }
  }
  for (let node = 0; node < size; node++)
    if (!graph.reachable[node]) antIn[node] = antOut[node] = availIn[node] = availOut[node] = false;
  return { antloc, transp, safe, antIn, antOut, availIn, availOut };
}

/** Edge-based lazy code motion, as in GCC's lcm.cc: earliest, later / laterin, then insert and delete. */
function placeLazily(graph: Graph, facts: Facts) {
  const { size, edges } = graph;
  const { antloc, safe, antIn, antOut, availOut } = facts;
  const earliest = edges.map((edge) =>
    edge.to >= size ? false
      : edge.from < 0 ? antIn[edge.to]
      : antIn[edge.to] && !availOut[edge.from] && (!safe[edge.from] || !antOut[edge.from]));
  const later = edges.map((edge, index) => (edge.from < 0 ? earliest[index] : true));
  const laterIn = new Array<boolean>(size + 1).fill(true);
  for (let pass = 0, changed = true; changed && pass < MAX_PASSES; pass++) {
    changed = false;
    for (let node = 0; node <= size; node++) {
      if (node < size && !graph.reachable[node]) continue;
      const input = graph.in[node].every((index) => later[index]);
      if (input !== laterIn[node]) changed = true;
      laterIn[node] = input;
      if (node === size) continue;
      for (const index of graph.out[node]) {
        const value = earliest[index] || (input && !antloc[node]);
        if (value !== later[index]) changed = true;
        later[index] = value;
      }
    }
  }
  for (let node = 0; node < size; node++) if (!graph.reachable[node]) laterIn[node] = false;
  const insert = edges.map((edge, index) => later[index] && !laterIn[edge.to]);
  const deleted = antloc.map((value, node) => value && !laterIn[node]);
  const kept = antloc.map((value, node) => value && laterIn[node]);
  return { earliest, later, laterIn, insert, deleted, kept };
}

/** Where code for an edge goes: in front of an instruction, right after a label, or in a new block. */
type Placement = { slot: 'before' | 'after'; at: number } | { slot: 'split'; edge: number };
function placementOf(code: Instruction[], graph: Graph, index: number): Placement {
  const edge = graph.edges[index];
  if (edge.kind === 'entry') return { slot: 'before', at: 0 };
  if (edge.kind === 'next') return { slot: 'before', at: edge.to };
  if (code[edge.from].op === 'jump') return { slot: 'before', at: edge.from };
  // A conditional jump has another way out: its code goes after the label if nothing else reaches the label.
  return graph.in[edge.to].length === 1 ? { slot: 'after', at: edge.to } : { slot: 'split', edge: index };
}

export type LcmOrigin = 'same' | 'insert' | 'copy' | 'kept' | 'label' | 'skip' | 'changed';
interface Plan {
  /** Expressions to compute into their temporary on an edge. */
  inserts: Map<number, number[]>;
  /** Instances that become a copy of the temporary, or that also fill it. */
  replace: Map<number, 'copy' | 'kept'>;
  temps: Map<number, string>;
}

function freshNames(code: Instruction[]) {
  const used = new Set<string>();
  for (const instruction of code) {
    for (const name of referencedVariables(instruction)) used.add(name);
    const dest = destOf(instruction);
    if (dest) used.add(dest);
    if (instruction.op === 'label') used.add(instruction.name);
    if (instruction.op === 'jump' || instruction.op === 'branch') used.add(instruction.target);
  }
  const counters = new Map<string, number>();
  return (prefix: string) => {
    let counter = counters.get(prefix) ?? 0, name: string;
    do name = `${prefix}${counter++}`;
    while (used.has(name));
    counters.set(prefix, counter);
    used.add(name);
    return name;
  };
}

/** Rewrites the code by a plan; origins say where each instruction of the result came from. */
function applyPlan(code: Instruction[], graph: Graph, expressions: ExpressionInfo[], plan: Plan, fresh: (prefix: string) => string) {
  const before = new Map<number, Instruction[]>();
  const after = new Map<number, Instruction[]>();
  const splits = new Map<number, { edge: number; instructions: Instruction[] }[]>();
  const compute = (expression: number, nodeId: number): Instruction => {
    const info = expressions[expression];
    return { op: 'binary', dest: plan.temps.get(expression)!, operator: info.operator, left: info.left, right: info.right, nodeId };
  };
  const add = (map: Map<number, Instruction[]>, at: number, instruction: Instruction) => map.set(at, [...(map.get(at) ?? []), instruction]);
  // Edges in order of their source, so code for an edge into a label comes before code for the edge out of it.
  for (const index of [...plan.inserts.keys()].sort((a, b) => graph.edges[a].from - graph.edges[b].from || a - b)) {
    const edge = graph.edges[index];
    const nodeId = code[Math.min(Math.max(edge.from, 0), code.length - 1)]?.nodeId ?? 0;
    const instructions = plan.inserts.get(index)!.map((expression) => compute(expression, nodeId));
    const placement = placementOf(code, graph, index);
    if (placement.slot === 'split') {
      const list = splits.get(edge.to) ?? [];
      list.push({ edge: index, instructions });
      splits.set(edge.to, list);
    } else for (const instruction of instructions) add(placement.slot === 'before' ? before : after, placement.at, instruction);
  }
  const output: Instruction[] = [];
  const origins: LcmOrigin[] = [];
  const position: number[] = [];
  const retarget = new Map<number, string>();
  const emit = (instruction: Instruction, origin: LcmOrigin) => {
    output.push(instruction);
    origins.push(origin);
  };
  // New blocks need their labels before the code that jumps to them is emitted.
  const splitLabels = new Map<number, string>();
  for (const [, list] of [...splits].sort((a, b) => a[0] - b[0]))
    for (const item of list) {
      const name = fresh('Lm');
      splitLabels.set(item.edge, name);
      retarget.set(graph.edges[item.edge].from, name);
    }
  code.forEach((instruction, index) => {
    for (const added of before.get(index) ?? []) emit(added, 'insert');
    const list = splits.get(index);
    if (list && instruction.op === 'label') {
      // The instruction laid out above the label must not fall into the new blocks.
      if (index === 0 || code[index - 1].op !== 'jump') emit({ op: 'jump', target: instruction.name, nodeId: instruction.nodeId }, 'skip');
      list.forEach((item, position) => {
        emit({ op: 'label', name: splitLabels.get(item.edge)!, nodeId: instruction.nodeId }, 'label');
        for (const added of item.instructions) emit(added, 'insert');
        if (position < list.length - 1) emit({ op: 'jump', target: instruction.name, nodeId: instruction.nodeId }, 'skip');
      });
    }
    position[index] = output.length;
    const mode = plan.replace.get(index);
    if (mode && instruction.op === 'binary') {
      const expression = expressions.findIndex((item) => item.key === expressionKey(instruction));
      const temp = plan.temps.get(expression)!;
      if (mode === 'kept') emit(compute(expression, instruction.nodeId), 'kept');
      emit({ op: 'move', dest: instruction.dest, value: { kind: 'ref', name: temp }, nodeId: instruction.nodeId }, 'copy');
    } else {
      const target = retarget.get(index);
      emit(target && instruction.op === 'branch' ? { ...instruction, target } : instruction, 'same');
    }
    for (const added of after.get(index) ?? []) emit(added, 'insert');
  });
  return { code: output, origins, position };
}

/** Live variables before and after every instruction. */
function liveness(code: Instruction[]) {
  const graph = buildGraph(code);
  const size = code.length;
  const liveIn = Array.from({ length: size }, () => new Set<string>());
  const liveOut = Array.from({ length: size }, () => new Set<string>());
  for (let pass = 0, changed = true; changed && pass < MAX_PASSES; pass++) {
    changed = false;
    for (let node = size - 1; node >= 0; node--) {
      const out = new Set<string>();
      for (const index of graph.out[node]) {
        const to = graph.edges[index].to;
        if (to < size) for (const name of liveIn[to]) out.add(name);
      }
      const dest = destOf(code[node]);
      const input = new Set([...out].filter((name) => name !== dest));
      for (const name of referencedVariables(code[node])) input.add(name);
      if (out.size !== liveOut[node].size || input.size !== liveIn[node].size) changed = true;
      liveOut[node] = out;
      liveIn[node] = input;
    }
  }
  return { liveIn, liveOut };
}

/** A computation put right before the one use that is its only use is the original computation again. */
function foldIsolated(code: Instruction[], origins: LcmOrigin[], temps: Set<string>) {
  const { liveOut } = liveness(code);
  const output: Instruction[] = [];
  const kinds: LcmOrigin[] = [];
  for (let index = 0; index < code.length; index++) {
    const instruction = code[index], next = code[index + 1];
    if (instruction.op === 'binary' && temps.has(instruction.dest) && next?.op === 'move' && next.value.kind === 'ref'
      && next.value.name === instruction.dest && !liveOut[index + 1].has(instruction.dest)) {
      output.push({ ...instruction, dest: next.dest, nodeId: next.nodeId });
      kinds.push('same');
      index++;
      continue;
    }
    output.push(instruction);
    kinds.push(origins[index]);
  }
  return { code: output, origins: kinds };
}

export interface LcmRun {
  bytecode: Bytecode[];
  execution: Execution;
  operations: number;
}
function measure(code: Instruction[]): LcmRun {
  const bytecode = generateBytecode(code);
  const execution = execute(bytecode);
  const operations = execution.steps.filter((step) => step.pc >= 0 && OPERATIONS.has(bytecode[step.pc]?.op)).length;
  return { bytecode, execution, operations };
}

export interface LcmVersion {
  id: LcmVersionId;
  code: Instruction[];
  /** Per line: whether it is unchanged, put in, turned into a copy, or a new label or jump. */
  origins: LcmOrigin[];
  temps: string[];
  /** Per line: the new temporaries still needed after it. */
  live: string[][];
  run: LcmRun;
  outcome: 'same' | 'different' | 'unknown';
  /** Computations written in the code. */
  written: number;
  /** Instructions other than labels. */
  length: number;
  /** Sum over lines of the new temporaries live after the line. */
  lifetime: number;
  /** Most variables live at once. */
  pressure: number;
}

function finish(id: LcmVersionId, code: Instruction[], origins: LcmOrigin[], original: Instruction[], baseline: LcmRun): LcmVersion {
  const known = new Set<string>();
  for (const instruction of original) {
    for (const name of referencedVariables(instruction)) known.add(name);
    const dest = destOf(instruction);
    if (dest) known.add(dest);
  }
  const temps = [...new Set(code.flatMap((instruction) => {
    const dest = destOf(instruction);
    return dest && !known.has(dest) ? [dest] : [];
  }))];
  const { liveIn, liveOut } = liveness(code);
  const live = liveOut.map((set) => temps.filter((name) => set.has(name)));
  const run = id === 'original' ? baseline : measure(code);
  return {
    id,
    code,
    origins,
    temps,
    live,
    run,
    outcome: id === 'original' ? 'same' : compareVmExecutions(baseline.execution, run.execution),
    written: code.filter((instruction) => instruction.op === 'binary').length,
    length: code.filter((instruction) => instruction.op !== 'label').length,
    lifetime: live.reduce((sum, names) => sum + names.length, 0),
    pressure: liveIn.reduce((most, set, index) => Math.max(most, set.size, liveOut[index].size), 0),
  };
}

/** What a placement did to one expression, in lines of the original code. */
export interface LcmEdgeMark {
  from: number;
  kind: LcmEdge['kind'];
  placement: Placement['slot'];
}
export interface LcmExpression {
  key: string;
  text: string;
  trap: boolean;
  instances: number[];
  /** Per line of the original code, the fact on entry to the line. */
  anticipated: boolean[];
  available: boolean[];
  postponable: boolean[];
  earliest: LcmEdgeMark[][];
  inserted: LcmEdgeMark[][];
  deleted: boolean[];
  kept: boolean[];
}
export interface LcmHoist {
  expression: string;
  temp: string;
  /** Line of the branch in the finished version. */
  branch: number;
  /** Lines of the version that became copies of the temporary. */
  copies: number[];
  /** Successors of the branch that never compute the expression. */
  lacking: number;
}
export type LcmFrameKind = 'program' | 'anticipated' | 'hoist' | 'available' | 'earliest' | 'busy' | 'later' | 'lazy' | 'pre' | 'speculate' | 'complete';
export interface LcmFrame {
  kind: LcmFrameKind;
  version?: LcmVersionId;
  message: string;
}
export interface LcmAnalysis {
  valid: boolean;
  issues: string[];
  code: Instruction[];
  expressions: LcmExpression[];
  /** The expression the per-line tables show first: one the latest placement moves, else one computed twice. */
  focus: number;
  versions: LcmVersion[];
  hoists: LcmHoist[];
  speculations: LcmHoist[];
  busy: { inserted: number; copies: number };
  lazy: { inserted: number; copies: number; kept: number; splits: number };
  frames: LcmFrame[];
}

/** Placements that replace every computation (busy) or only those the latest placement covers (lazy). */
function codeMotion(code: Instruction[], lazy: boolean) {
  const graph = buildGraph(code);
  const expressions = collectExpressions(code, graph);
  const fresh = freshNames(code);
  const plan: Plan = { inserts: new Map(), replace: new Map(), temps: new Map() };
  expressions.forEach((expression, index) => {
    const facts = solveFacts(code, graph, expression);
    const placed = placeLazily(graph, facts);
    const edges = lazy ? placed.insert : placed.earliest;
    const replaced = expression.instances.filter((node) => (lazy ? placed.deleted[node] : facts.antloc[node]));
    const marks = graph.edges.flatMap((_, edge) => (edges[edge] ? [edge] : []));
    if (!replaced.length && !marks.length) return;
    // The latest placement may keep a computation where it is; it fills the temporary for the copies below it.
    const stays = lazy ? expression.instances.filter((node) => placed.kept[node]) : [];
    plan.temps.set(index, fresh('h'));
    for (const edge of marks) plan.inserts.set(edge, [...(plan.inserts.get(edge) ?? []), index]);
    for (const node of replaced) plan.replace.set(node, 'copy');
    for (const node of stays) plan.replace.set(node, 'kept');
  });
  const applied = applyPlan(code, graph, expressions, plan, fresh);
  const folded = foldIsolated(applied.code, applied.origins, new Set(plan.temps.values()));
  const tally = (origin: LcmOrigin) => folded.origins.filter((item) => item === origin).length;
  const renamed = renameTemps(folded.code);
  return { code: renamed.code, origins: folded.origins, inserted: tally('insert'), copies: tally('copy'), kept: tally('kept'), splits: tally('label') };
}

/** Numbers the temporaries a version introduced in the order they first appear, so no number is skipped. */
function renameTemps(code: Instruction[]) {
  const names = new Map<string, string>();
  const rename = (name: string) => {
    if (!/^h\d+$/.test(name)) return name;
    if (!names.has(name)) names.set(name, `h${names.size}`);
    return names.get(name)!;
  };
  const operand = (value: Operand): Operand => (value.kind === 'ref' ? { kind: 'ref', name: rename(value.name) } : value);
  const renamed = code.map((instruction): Instruction => {
    if (instruction.op === 'binary') {
      const left = operand(instruction.left), right = operand(instruction.right);
      return { ...instruction, left, right, dest: rename(instruction.dest) };
    }
    if (instruction.op === 'move') {
      const value = operand(instruction.value);
      return { ...instruction, value, dest: rename(instruction.dest) };
    }
    if (instruction.op === 'print') return { ...instruction, value: operand(instruction.value) };
    if (instruction.op === 'branch') return { ...instruction, condition: operand(instruction.condition) };
    return instruction;
  });
  return { code: renamed, names };
}

/**
 * Code hoisting after GCC's tree-ssa-pre.cc: before a branch, compute an expression that every path from the branch
 * computes, that is not available there, and that one successor block computes itself; then every first computation
 * after the branch must become a copy. The speculative variant needs only one side to compute it.
 */
function hoistCode(code: Instruction[], speculative: boolean) {
  let current = code;
  const done = new Set<string>();
  const records: { expression: string; temp: Instruction; branch: Instruction; copies: Instruction[]; lacking: number }[] = [];
  const fresh = freshNames(code);
  for (let step = 0; step < MAX_HOISTS; step++) {
    const graph = buildGraph(current);
    const expressions = collectExpressions(current, graph);
    const facts = expressions.map((expression) => solveFacts(current, graph, expression, true));
    let found: { branch: number; picks: { expression: number; first: number[]; lacking: number }[] } | undefined;
    for (let branch = 0; branch < current.length && !found; branch++) {
      const instruction = current[branch];
      if (instruction.op !== 'branch' || !graph.reachable[branch]) continue;
      const successors = graph.out[branch].map((index) => graph.edges[index].to);
      const picks: { expression: number; first: number[]; lacking: number }[] = [];
      expressions.forEach((expression, index) => {
        const tag = `${instruction.target}|${expression.key}`;
        const fact = facts[index];
        if (done.has(tag) || fact.availOut[branch]) return;
        const busy = successors.map((node) => node < current.length && fact.antIn[node]);
        if (speculative ? !busy.some(Boolean) : !busy.every(Boolean)) return;
        // Not too far up: a block right after the branch computes the value itself.
        const computesSoon = successors.some((node) => {
          for (let at = node; at < current.length; at++) {
            const item = current[at];
            if (at > node && item.op === 'label') return false;
            if (fact.antloc[at]) return true;
            if (!fact.transp[at] || item.op === 'jump' || item.op === 'branch') return false;
          }
          return false;
        });
        if (!computesSoon) return;
        // The first computation on each path after the branch, reached without changing an operand.
        const first = new Set<number>();
        const seen = new Set<number>();
        const work = [...successors];
        let lacking = 0;
        for (const node of successors) if (!(node < current.length && fact.antIn[node])) lacking++;
        while (work.length) {
          const node = work.pop()!;
          if (node >= current.length || seen.has(node)) continue;
          seen.add(node);
          if (fact.antloc[node]) {
            first.add(node);
            continue;
          }
          if (!fact.transp[node]) continue;
          for (const edge of graph.out[node]) work.push(graph.edges[edge].to);
        }
        if (first.size < (speculative ? 1 : 2)) return;
        // The temporary set right before the branch must hold the value at every one of them.
        const valid = new Array<boolean>(current.length).fill(true);
        const validIn = new Array<boolean>(current.length).fill(true);
        for (let pass = 0, changed = true; changed && pass < MAX_PASSES; pass++) {
          changed = false;
          for (let node = 0; node < current.length; node++) {
            if (!graph.reachable[node]) continue;
            const input = graph.in[node].every((edge) => graph.edges[edge].from >= 0 && valid[graph.edges[edge].from]);
            const output = node === branch || (input && fact.transp[node]);
            if (input !== validIn[node] || output !== valid[node]) changed = true;
            validIn[node] = input;
            valid[node] = output;
          }
        }
        if ([...first].every((node) => validIn[node])) picks.push({ expression: index, first: [...first].sort((a, b) => a - b), lacking });
      });
      if (picks.length) found = { branch, picks };
    }
    if (!found) break;
    const plan: Plan = { inserts: new Map(), replace: new Map(), temps: new Map() };
    const entry = graph.in[found.branch][0];
    for (const pick of found.picks) {
      plan.temps.set(pick.expression, fresh('h'));
      plan.inserts.set(entry, [...(plan.inserts.get(entry) ?? []), pick.expression]);
      for (const node of pick.first) plan.replace.set(node, 'copy');
      done.add(`${(current[found.branch] as Extract<Instruction, { op: 'branch' }>).target}|${expressions[pick.expression].key}`);
    }
    const applied = applyPlan(current, graph, expressions, plan, fresh);
    const branchAt = applied.position[found.branch];
    for (const pick of found.picks) {
      const temp = plan.temps.get(pick.expression)!;
      records.push({
        expression: expressions[pick.expression].text,
        temp: applied.code.find((item) => item.op === 'binary' && item.dest === temp)!,
        branch: applied.code[branchAt],
        copies: pick.first.map((node) => applied.code[applied.position[node]]),
        lacking: pick.lacking,
      });
    }
    current = applied.code;
  }
  const origins: LcmOrigin[] = current.map((instruction) => {
    if (records.some((record) => record.temp === instruction)) return 'insert';
    if (records.some((record) => record.copies.includes(instruction))) return 'copy';
    return 'same';
  });
  const renamed = renameTemps(current);
  const hoists: LcmHoist[] = records.map((record) => ({
    expression: record.expression,
    temp: renamed.names.get((record.temp as Binary).dest) ?? (record.temp as Binary).dest,
    branch: current.indexOf(record.branch),
    copies: record.copies.map((item) => current.indexOf(item)).filter((index) => index >= 0),
    lacking: record.lacking,
  }));
  return { code: renamed.code, origins, hoists };
}

const mark = (graph: Graph, code: Instruction[], flags: boolean[], node: number): LcmEdgeMark[] =>
  graph.in[node].flatMap((index) => (flags[index] ? [{ from: graph.edges[index].from, kind: graph.edges[index].kind, placement: placementOf(code, graph, index).slot }] : []));

export function analyzeLazyCodeMotion(ir: Instruction[], dominance?: DominanceAnalysis): LcmAnalysis {
  const graph = buildGraph(ir);
  const infos = collectExpressions(ir, graph);
  const expressions: LcmExpression[] = infos.map((info) => {
    const facts = solveFacts(ir, graph, info);
    const placed = placeLazily(graph, facts);
    return {
      key: info.key,
      text: info.text,
      trap: info.trap,
      instances: info.instances,
      anticipated: facts.antIn,
      available: facts.availIn,
      postponable: placed.laterIn.slice(0, ir.length),
      earliest: ir.map((_, node) => mark(graph, ir, placed.earliest, node)),
      inserted: ir.map((_, node) => mark(graph, ir, placed.insert, node)),
      deleted: placed.deleted,
      kept: placed.kept,
    };
  });
  const issues: string[] = [];
  const baseline = measure(ir);
  const original = finish('original', ir, ir.map(() => 'same'), ir, baseline);
  const hoisted = hoistCode(ir, false);
  const busyCode = codeMotion(ir, false);
  const lazyCode = codeMotion(ir, true);
  const speculated = hoistCode(ir, true);
  let preCode = ir;
  if (dominance?.converged) {
    const pre = analyzePartialRedundancy(ir, dominance);
    if (pre.valid) preCode = pre.afterPre;
    else issues.push(...pre.issues);
  } else issues.push(T('支配分析没有收敛，实验 26 的版本保留原始代码。'));
  const preMarks = new Set(changedLines(ir, preCode));
  const versions = [
    original,
    finish('hoist', hoisted.code, hoisted.origins, ir, baseline),
    finish('pre', preCode, preCode.map((_, index) => (preMarks.has(index) ? 'changed' : 'same')), ir, baseline),
    finish('busy', busyCode.code, busyCode.origins, ir, baseline),
    finish('lazy', lazyCode.code, lazyCode.origins, ir, baseline),
    finish('speculate', speculated.code, speculated.origins, ir, baseline),
  ];
  // A temporary read before any path wrote it would be a bug in the placement, not a property of the program.
  const entryLive = (code: Instruction[]) => [...(code.length ? liveness(code).liveIn[0] : new Set<string>())].sort().join(',');
  for (const version of versions)
    if (entryLive(version.code) !== entryLive(ir)) issues.push(T('“{#0}”这一版在入口处读取了还没有赋值的变量。', lcmVersionName(version.id)));
  const indices = expressions.map((_, index) => index);
  const moved = (index: number) => expressions[index].instances.some((node) => expressions[index].deleted[node])
    || expressions[index].inserted.some((marks) => marks.length);
  // How far the earliest placement moves it: the lines over which the computation could still be postponed.
  const reach = (index: number) => expressions[index].postponable.filter(Boolean).length - expressions[index].instances.length;
  const farthest = indices.filter((index) => reach(index) > 0).sort((a, b) => reach(b) - reach(a) || a - b)[0];
  const focus = indices.find(moved) ?? indices.find((index) => expressions[index].instances.length > 1) ?? farthest ?? indices[0] ?? -1;
  const analysis: LcmAnalysis = {
    valid: !issues.length,
    issues,
    code: ir,
    expressions,
    focus,
    versions,
    hoists: hoisted.hoists,
    speculations: speculated.hoists,
    busy: { inserted: busyCode.inserted, copies: busyCode.copies },
    lazy: { inserted: lazyCode.inserted, copies: lazyCode.copies, kept: lazyCode.kept, splits: lazyCode.splits },
    frames: [],
  };
  analysis.frames = frames(analysis);
  return analysis;
}

const count = (version: LcmVersion) => version.run.operations;
function behaviour(version: LcmVersion) {
  const execution = version.run.execution;
  // Only the last ten items: a long loop would otherwise flood the message.
  const shown = execution.output.slice(-10).join(T('、'));
  const output = execution.output.length ? T('输出了 {#0}', execution.output.length > 10 ? `…${T('、')}${shown}` : shown) : T('什么也没输出');
  return execution.error ? T('{#0}，然后报错“{#1}”', output, execution.error.message) : execution.limited ? T('{#0}，然后达到执行上限', output) : output;
}

function frames(analysis: LcmAnalysis): LcmFrame[] {
  const { code, expressions, versions, focus } = analysis;
  const version = (id: LcmVersionId) => versions.find((item) => item.id === id)!;
  const [original, hoist, pre, busy, lazy, speculate] = LCM_VERSIONS.map(version);
  const repeated = expressions.filter((item) => item.instances.length > 1).length;
  const traps = expressions.filter((item) => item.trap).length;
  const chosen = focus >= 0 ? expressions[focus] : undefined;
  const list: LcmFrame[] = [];
  list.push({ kind: 'program', message: T('原始三地址代码 {#0} 条，其中 {#1} 条二元运算，按字面是 {#2} 个不同的表达式，{#3} 个不止算一处，{#4} 个可能报错（算术溢出或除零）。每条指令是流图里的一个结点：顺序执行连一条边，goto 和 ifFalse 再连到标签。接下来在这张图上倒着算预期、顺着算可用，得到五个改写版本，最后与原始代码一起交给 VM 执行。', code.length, original.written, expressions.length, repeated, traps) });
  const rule = T('预期表达式（Anticipated expression）：倒着看，从某条指令之前出发，每条路径都会在操作数被改写之前算到它。分叉处取各个后继的交集，改写了操作数的指令挡住它。可能报错的表达式还不能越过 print 和别的可能报错的计算，并且每条路径都要在有限步之内算到它。');
  list.push({ kind: 'anticipated', message: sentences([rule, chosen
    ? T('下拉框先选了 {#0}：它在 {#1} 条指令之前是预期的。', chosen.text, chosen.anticipated.filter(Boolean).length)
    : T('这个程序里没有二元运算，没有可以挪动的计算。')]) });
  list.push({ kind: 'hoist', version: 'hoist', message: analysis.hoists.length
    ? T('代码提升（Code hoisting）：照 GCC 的条件，在分支之前算一次分支后每条路径都要算、这里还不可用、而且紧跟的一个块自己就算的表达式，再把分支后每条路径上第一次的计算改成复制。一共提升 {#0} 次，代码里写着的运算从 {#1} 条变成 {#2} 条，执行的运算从 {#3} 次变成 {#4} 次。', analysis.hoists.length, original.written, hoist.written, count(original), count(hoist))
    : T('代码提升（Code hoisting）：没有哪个分支满足条件。要提升，分支后的每条路径都得在操作数改写之前算同一个表达式，它在分支处还不可用，紧跟分支的一个块自己就算它，而且至少有两处计算能改成复制。') });
  const availability = T('可用表达式（实验 19）：顺着看，到达某条指令之前的每条路径都算过，而且操作数没再改写。预期说明以后一定要算，可用说明前面已经算过：在预期而不可用的地方放一次计算，后面的计算才可能改成复制。');
  list.push({ kind: 'available', message: sentences([availability, chosen && T('{#0} 在 {#1} 条指令之前是可用的。', chosen.text, chosen.available.filter(Boolean).length)]) });
  list.push({ kind: 'earliest', message: analysis.busy.inserted
    ? T('最早放置（Busy code motion）：插在这样的边上——终点处预期，起点处不可用，而且再往上一步就不再预期，或者起点那条指令改写了操作数。共 {#0} 处插入；原来的计算都改成复制，一共 {#1} 处。插入后紧接着只用一次的计算并回原处，不算在内。', analysis.busy.inserted, analysis.busy.copies)
    : T('最早放置（Busy code motion）：每个表达式最早的插入点都紧挨着它原来的计算，没有可以挪动的计算。') });
  list.push({ kind: 'busy', version: 'busy', message: T('最早放置的代码执行了 {#0} 次运算（原始 {#1} 次）。新变量一共活了 {#2} 条指令：每个算出来的值都要一直留到最后一次用它。', count(busy), count(original), busy.lifetime) });
  list.push({ kind: 'later', message: analysis.lazy.inserted || analysis.lazy.copies
    ? T('可推迟表达式（Postponable expression）：从最早的插入点往下推，只要还没用到它，而且到达这里的每条路径都推到了这里，就接着推。推不动的边就是最晚的插入点：{#0} 处插入，{#1} 处原来的计算改成复制，{#2} 处计算留在原地并顺手存进新变量。', analysis.lazy.inserted, analysis.lazy.copies, analysis.lazy.kept)
    : T('可推迟表达式（Postponable expression）：每个最早插入点都能一直推到原来的计算本身，最晚放置不改动代码。') });
  list.push({ kind: 'lazy', version: 'lazy', message: analysis.lazy.splits
    ? T('最晚放置（懒惰代码移动，Lazy code motion）的代码执行 {#0} 次运算，和最早放置一样少；新变量只活了 {#1} 条指令（最早放置 {#2} 条）。有 {#3} 个插入点在关键边上，各新建了一个块。', count(lazy), lazy.lifetime, busy.lifetime, analysis.lazy.splits)
    : T('最晚放置（懒惰代码移动，Lazy code motion）的代码执行 {#0} 次运算，和最早放置一样少；新变量只活了 {#1} 条指令（最早放置 {#2} 条）。', count(lazy), lazy.lifetime, busy.lifetime) });
  list.push({ kind: 'pre', version: 'pre', message: count(pre) > count(lazy)
    ? T('实验 26 只在合流块一进来就要算的地方补算，补在直接前驱的边上：执行 {#0} 次运算，比最晚放置多 {#1} 次。最晚放置不限于合流块的开头，也能把插入点放到更上面的边上。', count(pre), count(pre) - count(lazy))
    : count(pre) === count(lazy)
    ? T('实验 26 只在合流块一进来就要算的地方补算，补在直接前驱的边上：这个程序里它同样执行 {#0} 次运算。', count(pre))
    : T('实验 26 只在合流块一进来就要算的地方补算，补在直接前驱的边上：执行 {#0} 次运算，比最晚放置还少 {#1} 次。', count(pre), count(lazy) - count(pre)) });
  const onesided = analysis.speculations.filter((item) => item.lacking > 0).length;
  list.push({ kind: 'speculate', version: 'speculate', message: !onesided
    ? analysis.speculations.length
      ? T('故意做错的一版：分支只有一边要算，也提到分支之前。这个程序里提前的计算分支两边都要算，和代码提升一样，没有做错。')
      : T('故意做错的一版：分支只有一边要算，也提到分支之前。这个程序里没有这样的计算，代码不变。')
    : speculate.outcome === 'different'
    ? T('故意做错的一版：分支只有一边要算，也提到分支之前（{#0} 处）。另一边本来不算，现在也算了。执行结果与原始代码不同（原始代码：{#1}；这一版：{#2}）。', onesided, behaviour(original), behaviour(speculate))
    : speculate.outcome === 'unknown'
    ? T('故意做错的一版：分支只有一边要算，也提到分支之前（{#0} 处）。有一版达到了执行上限，不能判定结果是否相同。', onesided)
    : count(speculate) > count(original)
    ? T('故意做错的一版：分支只有一边要算，也提到分支之前（{#0} 处）。这次输出碰巧相同，但不走那一边的路径也算了，执行的运算从 {#1} 次变成 {#2} 次；操作数换一换，就可能除零或算术溢出。', onesided, count(original), count(speculate))
    : T('故意做错的一版：分支只有一边要算，也提到分支之前（{#0} 处）。这次执行走的正是要算的那一边，输出和运算次数都看不出问题；换一组输入，另一边就会多算，还可能除零或算术溢出。', onesided) });
  const wrong = versions.filter((item) => item.outcome === 'different').map((item) => lcmVersionName(item.id));
  list.push({ kind: 'complete', message: sentences([
    T('执行的运算：原始 {#0} 次，代码提升 {#1} 次，合流处补算 {#2} 次，最早放置 {#3} 次，最晚放置 {#4} 次。', count(original), count(hoist), count(pre), count(busy), count(lazy)),
    wrong.length ? T('结果与原始代码不同的版本：{#0}。', wrong.join(T('、'))) : T('每个版本的输出与报错都和原始代码相同。'),
  ]) });
  return list;
}

/** Text of one line, for tests and labels. */
export const lcmLine = (instruction: Instruction) => instructionText(instruction);
