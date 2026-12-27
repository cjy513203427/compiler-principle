import { buildCFG, type ControlFlowGraph } from './cfg';
import type { Instruction, Operand } from './model';

// Interval analysis: for every variable and temporary, the smallest and largest value it can hold at each
// point. A forward analysis like lab 08, with ranges instead of single constants. Loops would make the
// ranges creep up one round at a time, so at loop headers a growing end jumps to the next number written in
// the program (widening), and a few more passes then pull it back in (narrowing).

/** Both ends included; every integer that was computed without an error lies within ±LIMIT. */
export type Interval = [low: number, high: number];
export const LIMIT = Number.MAX_SAFE_INTEGER;
export const EVERYTHING: Interval = [-LIMIT, LIMIT];
export type Ranges = Map<string, Interval>;

const clamp = (value: number) => Math.min(LIMIT, Math.max(-LIMIT, value));
const hull = (values: number[]): Interval => [Math.min(...values), Math.max(...values)];
/** Rounding cannot bring a result from beyond ±LIMIT back inside, so `fits` is never true by accident. */
export function combine(operator: string, [a, b]: Interval, [c, d]: Interval): Interval {
  const tidy = (value: number) => (value === 0 ? 0 : value);
  if (operator === '+') return [a + c, b + d];
  if (operator === '-') return [a - d, b - c];
  if (operator === '*') return hull([a * c, a * d, b * c, b * d].map(tidy));
  // Truncated division never grows; a divisor of 0 stops the program, so only the others count.
  const divisors = [...(c <= -1 ? [c, Math.min(d, -1)] : []), ...(d >= 1 ? [Math.max(c, 1), d] : [])];
  return divisors.length ? hull([0, ...divisors.flatMap((by) => [Math.trunc(a / by), Math.trunc(b / by)])].map(tidy)) : [0, 0];
}
export const fits = ([low, high]: Interval) => low >= -LIMIT && high <= LIMIT;
export const meetsZero = ([low, high]: Interval) => low <= 0 && high >= 0;

export function rangeOf(operand: Operand, ranges: Ranges): Interval {
  if (operand.kind === 'constant') return typeof operand.value === 'number' ? [operand.value, operand.value] : EVERYTHING;
  return ranges.get(operand.name) ?? EVERYTHING;
}
/** May computing it stop the program, with operands in these ranges? */
export function mayFail(instruction: Instruction, ranges: Ranges): boolean {
  if (instruction.op !== 'binary' || !'+-*/'.includes(instruction.operator)) return false;
  const right = rangeOf(instruction.right, ranges);
  return instruction.operator === '/' ? meetsZero(right) : !fits(combine(instruction.operator, rangeOf(instruction.left, ranges), right));
}

export function applyRange(instruction: Instruction, ranges: Ranges): void {
  if (instruction.op === 'move') {
    const { value } = instruction;
    if (value.kind === 'constant' ? typeof value.value === 'number' : ranges.has(value.name)) ranges.set(instruction.dest, rangeOf(value, ranges));
    else ranges.delete(instruction.dest);
  } else if (instruction.op === 'binary') {
    if (!'+-*/'.includes(instruction.operator)) return void ranges.delete(instruction.dest);
    const [low, high] = combine(instruction.operator, rangeOf(instruction.left, ranges), rangeOf(instruction.right, ranges));
    // Past this instruction the result did fit, or the program would have stopped.
    ranges.set(instruction.dest, [clamp(low), clamp(high)]);
  }
}

export interface IntervalAnalysis {
  graph: ControlFlowGraph;
  /** Ranges at the start of a block; missing when nothing reaches it. */
  input: Map<string, Ranges>;
  converged: boolean;
  passes: number;
}

const NEGATED: Record<string, string> = { '<': '>=', '<=': '>', '>': '<=', '>=': '<', '==': '!=', '!=': '==' };
/** What is left of `a` when `a operator b` holds; undefined when it cannot hold. */
function narrowed(operator: string, a: Interval, b: Interval): Interval | undefined {
  let [low, high] = a;
  if (operator === '<') high = Math.min(high, b[1] - 1);
  else if (operator === '<=') high = Math.min(high, b[1]);
  else if (operator === '>') low = Math.max(low, b[0] + 1);
  else if (operator === '>=') low = Math.max(low, b[0]);
  else if (operator === '==') [low, high] = [Math.max(low, b[0]), Math.min(high, b[1])];
  else if (b[0] === b[1]) {
    if (low === b[0]) low++;
    if (high === b[0]) high--;
  }
  return low <= high ? [low, high] : undefined;
}
const FLIPPED: Record<string, string> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '==': '==', '!=': '!=' };

/** `entry` gives ranges that already hold where the code starts, such as those of the parameters. */
export function analyzeIntervals(code: Instruction[], entry: Ranges = new Map()): IntervalAnalysis {
  const graph = buildCFG(code);
  const input = new Map<string, Ranges>();
  if (!code.length) return { graph, input, converged: true, passes: 0 };
  const thresholds = [...new Set(code.flatMap((instruction) => {
    const operands = instruction.op === 'binary' ? [instruction.left, instruction.right] : instruction.op === 'move' ? [instruction.value] : [];
    return operands.flatMap((operand) => (operand.kind === 'constant' && typeof operand.value === 'number' ? [operand.value - 1, operand.value, operand.value + 1] : []));
  })), ...[...entry.values()].flat(), 0, LIMIT, -LIMIT].filter((value) => Math.abs(value) <= LIMIT).sort((a, b) => a - b);
  const order = new Map(graph.blocks.map((block, index) => [block.id, index]));
  const headers = new Set(graph.edges.filter((edge) => order.get(edge.to)! <= order.get(edge.from)!).map((edge) => edge.to));

  /** Ranges along each edge out of a block; an edge whose condition cannot hold gets none. */
  const leave = (id: string): Map<string, Ranges | undefined> => {
    const block = graph.blocks[order.get(id)!];
    const ranges = new Map(input.get(id)!);
    /** Conditions computed in this block whose operands still have the same values. */
    const tests = new Map<string, { operator: string; left: Operand; right: Operand }>();
    for (const instruction of block.instructions) {
      if (!('dest' in instruction)) continue;
      const known = instruction.op === 'move' && instruction.value.kind === 'ref' ? tests.get(instruction.value.name) : undefined;
      applyRange(instruction, ranges);
      for (const [name, test] of tests)
        if (name === instruction.dest || [test.left, test.right].some((operand) => operand.kind === 'ref' && operand.name === instruction.dest)) tests.delete(name);
      if (known) tests.set(instruction.dest, known);
      else if (instruction.op === 'binary' && instruction.operator in NEGATED && ![instruction.left, instruction.right].some((operand) => operand.kind === 'ref' && operand.name === instruction.dest))
        tests.set(instruction.dest, instruction);
    }
    const last = block.instructions.at(-1);
    const result = new Map<string, Ranges | undefined>();
    for (const edge of graph.edges) {
      if (edge.from !== id) continue;
      let along: Ranges | undefined = new Map(ranges);
      const test = last?.op === 'branch' && last.condition.kind === 'ref' ? tests.get(last.condition.name) : undefined;
      if (test && (edge.kind === 'true' || edge.kind === 'false')) {
        const operator = edge.kind === 'true' ? test.operator : NEGATED[test.operator];
        const sides = [[test.left, test.right, operator], [test.right, test.left, FLIPPED[operator]]] as const;
        for (const [mine, other, relation] of sides) {
          // Comparisons of bools have no range to work with.
          if (!along || mine.kind !== 'ref' || !along.has(mine.name) || (other.kind === 'ref' ? !along.has(other.name) : typeof other.value !== 'number')) continue;
          const left = narrowed(relation, along.get(mine.name)!, rangeOf(other, along));
          if (left) along.set(mine.name, left);
          else along = undefined;
        }
      }
      result.set(edge.id, along);
    }
    return result;
  };
  const arriving = (id: string, out: Map<string, Ranges | undefined>): Ranges | undefined => {
    let merged: Ranges | undefined = id === graph.blocks[0].id ? new Map(entry) : undefined;
    for (const edge of graph.edges) {
      const ranges = edge.to === id ? out.get(edge.id) : undefined;
      if (!ranges) continue;
      if (!merged) merged = new Map(ranges);
      // A name missing on one side has not been declared there yet and is not read before it is.
      else for (const [name, [low, high]] of ranges) {
        const known = merged.get(name);
        merged.set(name, known ? [Math.min(known[0], low), Math.max(known[1], high)] : [low, high]);
      }
    }
    return merged;
  };
  const same = (a: Ranges | undefined, b: Ranges | undefined) =>
    a === b || (!!a && !!b && a.size === b.size && [...a].every(([name, [low, high]]) => b.get(name)?.[0] === low && b.get(name)?.[1] === high));
  const widened = (old: Ranges, now: Ranges): Ranges =>
    new Map([...now].map(([name, [low, high]]): [string, Interval] => {
      const before = old.get(name);
      if (!before) return [name, [low, high]];
      return [name, [
        low < before[0] ? thresholds.filter((value) => value <= low).at(-1)! : before[0],
        high > before[1] ? thresholds.find((value) => value >= high)! : before[1],
      ]];
    }));

  const out = new Map<string, Ranges | undefined>();
  let passes = 0;
  let converged = false;
  // Each end only moves outwards through a finite list of thresholds; the cap guards against a bug.
  for (; passes < 400 && !converged; passes++) {
    converged = true;
    for (const { id } of graph.blocks) {
      const now = arriving(id, out);
      if (!now) continue;
      const before = input.get(id);
      const next = before && headers.has(id) ? widened(before, now) : now;
      if (before && same(before, next)) continue;
      input.set(id, next);
      for (const [edge, ranges] of leave(id)) out.set(edge, ranges);
      converged = false;
    }
  }
  if (!converged) return { graph, input: new Map(), converged, passes };
  // Applying the rules again to a valid answer gives a valid answer that is never wider.
  for (let round = 0; round < 4; round++)
    for (const { id } of graph.blocks) {
      const now = arriving(id, out);
      if (now) input.set(id, now);
      else input.delete(id);
      if (now) for (const [edge, ranges] of leave(id)) out.set(edge, ranges);
      else for (const edge of graph.edges) if (edge.from === id) out.delete(edge.id);
    }
  return { graph, input, converged, passes };
}

/** Ranges just before one instruction; undefined when nothing reaches it. */
export function rangesAt(analysis: IntervalAnalysis, code: Instruction[], index: number): Ranges | undefined {
  const block = analysis.graph.blocks.find((item) => index >= item.start && index < item.end);
  const start = block && analysis.input.get(block.id);
  if (!start) return undefined;
  const ranges = new Map(start);
  for (let at = block.start; at < index; at++) applyRange(code[at], ranges);
  return ranges;
}
