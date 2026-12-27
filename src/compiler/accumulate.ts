import type { CallProgram } from './functions';
import { MAIN_FUNCTION } from './functions';
import type { PInstruction, PProgram } from './interproc';
import { analyzeIntervals, EVERYTHING, LIMIT, meetsZero, rangeOf, rangesAt, type Interval, type Ranges } from './intervals';
import type { Instruction, Operand } from './model';

// `return n * fact(n - 1)` is no tail call: a multiplication is left. An accumulator does it beforehand, so
// the call becomes the last thing the function does. That multiplies in another order, and here a product
// that leaves the range of an int stops the program, so the order may only change when no order can fail
// alone. This file finds such calls, computes the ranges of all variables, and checks the conditions.

type Call = Extract<PInstruction, { op: 'call' }>;
export type AccOperator = '+' | '*';
/** What a value may be combined with first without changing it. */
export const identityOf = (operator: AccOperator) => (operator === '+' ? 0 : 1);

export interface AccumulatorShape {
  operator: AccOperator;
  /** Index of the return that hands the combined result back. */
  end: number;
  /** The instructions that combine the result, with the other operand of each. */
  links: { index: number; term: Operand }[];
  /** Copies of the result; they disappear with the call. */
  copies: number[];
}
export type ShapeIssue = { why: 'operator' | 'mixed' | 'twice' | 'late' | 'other'; index: number };

/** Is all that follows the call a chain of + or a chain of * on its result, and then its return? */
export function accumulatorShape(code: PInstruction[], index: number): AccumulatorShape | ShapeIssue {
  const call = code[index] as Call;
  if (!call.dest) return { why: 'other', index: index + 1 };
  // `current` holds the names of the newest result, `derived` everything computed from the call.
  let current = new Set([call.dest]);
  const derived = new Set([call.dest]);
  const links: AccumulatorShape['links'] = [];
  const copies: number[] = [];
  let operator: AccOperator | undefined;
  const argument = (name: string) => call.args.some((arg) => arg.kind === 'ref' && arg.name === name);
  const uses = (operand: Operand, names: Set<string>) => operand.kind === 'ref' && names.has(operand.name);
  for (let at = index + 1; at < code.length; at++) {
    const item = code[at];
    if (item.op === 'return') return uses(item.value, current) && operator ? { operator, end: at, links, copies } : { why: 'other', index: at };
    if (item.op !== 'move' && item.op !== 'binary') return { why: 'other', index: at };
    if (item.op === 'move') {
      if (uses(item.value, current)) { current.add(item.dest); derived.add(item.dest); copies.push(at); continue; }
      if (uses(item.value, derived)) return { why: 'twice', index: at };
    } else {
      const sides = [item.left, item.right];
      const mine = sides.filter((side) => uses(side, current)).length;
      if (mine) {
        const term = sides.find((side) => !uses(side, current));
        if (!term || uses(term, derived)) return { why: 'twice', index: at };
        if (item.operator !== '+' && item.operator !== '*') return { why: 'operator', index: at };
        if (operator && operator !== item.operator) return { why: 'mixed', index: at };
        operator = item.operator;
        links.push({ index: at, term });
        current = new Set([item.dest]);
        derived.add(item.dest);
        continue;
      }
      if (sides.some((side) => uses(side, derived))) return { why: 'twice', index: at };
    }
    // It has nothing to do with the result, so it can run before the jump, unless it changes an argument.
    if (argument(item.dest)) return { why: 'late', index: at };
    current.delete(item.dest);
    derived.delete(item.dest);
  }
  return { why: 'other', index: code.length };
}

export interface ProgramRanges {
  params: Map<string, Map<string, Interval>>;
  returns: Map<string, Interval>;
  /** Ranges just before an instruction; undefined when nothing reaches it. */
  at(fn: string, index: number): Ranges | undefined;
}

const resultName = (fn: string) => `$${fn}`;
/**
 * Interval analysis of the whole program: what the callers pass gives the ranges of the parameters, what a
 * function returns gives the range of its calls. One function at a time goes through lab 56's analysis, with
 * a call written as a copy from a name that stands for the result.
 */
export function programRanges(program: PProgram, source: CallProgram): ProgramRanges {
  const params = new Map<string, Map<string, Interval>>();
  const returns = new Map<string, Interval>();
  const numbers = new Set([0, LIMIT, -LIMIT]);
  for (const fn of program.values())
    for (const item of fn.code) {
      const operands = item.op === 'binary' ? [item.left, item.right] : item.op === 'move' || item.op === 'return' ? [item.value] : item.op === 'call' ? item.args : [];
      for (const operand of operands)
        if (operand.kind === 'constant' && typeof operand.value === 'number')
          for (const value of [operand.value - 1, operand.value, operand.value + 1]) if (Math.abs(value) <= LIMIT) numbers.add(value);
    }
  const thresholds = [...numbers].sort((a, b) => a - b);
  const integers = (name: string) => source.functions.get(name)!.params.filter((param) => param.dataType === 'int').map((param) => param.key);
  const END = 'Lend';
  /** One instruction for one, so that indices keep their meaning; a call that never returns ends the path. */
  const plain = (name: string): Instruction[] => [
    ...program.get(name)!.code.map((item): Instruction => {
      if (item.op === 'return') return { op: 'jump', target: END, nodeId: item.nodeId };
      if (item.op !== 'call') return item;
      const known = returns.has(item.name) || source.functions.get(item.name)?.returnType !== 'int';
      return known ? { op: 'move', dest: item.dest ?? '$', value: { kind: 'ref', name: resultName(item.name) }, nodeId: item.nodeId } : { op: 'jump', target: END, nodeId: item.nodeId };
    }),
    { op: 'label', name: END, nodeId: 0 },
  ];
  const analyzed = (name: string) => {
    const code = plain(name);
    const entry: Ranges = new Map([...(params.get(name) ?? []), ...[...returns].map(([callee, range]): [string, Interval] => [resultName(callee), range])]);
    return { code, analysis: analyzeIntervals(code, entry) };
  };

  // Ends first follow the values; after a few rounds a growing end jumps to the next number in the program.
  let changed = true;
  let round = 0;
  const join = (old: Interval | undefined, now: Interval): Interval => {
    if (!old) { changed = true; return now; }
    if (now[0] >= old[0] && now[1] <= old[1]) return old;
    changed = true;
    const low = Math.min(old[0], now[0]), high = Math.max(old[1], now[1]);
    if (round < 3) return [low, high];
    return [low < old[0] ? thresholds.filter((value) => value <= low).at(-1)! : low, high > old[1] ? thresholds.find((value) => value >= high)! : high];
  };
  const settle = () => {
    for (changed = true, round = 0; changed && round < 1000; round++) {
      changed = false;
      for (const [name, fn] of program) {
        if (!params.has(name)) continue;
        const { code, analysis } = analyzed(name);
        fn.code.forEach((item, index) => {
          if (item.op !== 'call' && item.op !== 'return') return;
          const ranges = rangesAt(analysis, code, index);
          if (!ranges) return;
          if (item.op === 'return') {
            if (fn.returnType === 'int') returns.set(name, join(returns.get(name), rangeOf(item.value, ranges)));
            return;
          }
          const callee = program.get(item.name);
          if (!callee) return;
          const known = params.get(item.name) ?? new Map<string, Interval>();
          if (!params.has(item.name)) { params.set(item.name, known); changed = true; }
          const wanted = new Set(integers(item.name));
          item.args.forEach((arg, position) => {
            const key = callee.params[position];
            if (wanted.has(key)) known.set(key, join(known.get(key), rangeOf(arg, ranges)));
          });
        });
      }
    }
  };
  params.set(MAIN_FUNCTION, new Map());
  settle();
  // Nobody calls these: whatever they might be given is possible.
  for (const name of program.keys())
    if (!params.has(name)) {
      params.set(name, new Map(integers(name).map((key) => [key, EVERYTHING])));
      settle();
    }
  const results = new Map([...program.keys()].map((name) => [name, analyzed(name)]));
  return { params, returns, at: (fn, index) => rangesAt(results.get(fn)!.analysis, results.get(fn)!.code, index) };
}

/** The first thing in a function, or in what it calls, that could be seen from outside or fail in another way than by leaving the range of an int. */
export interface Disturbance { fn: string; index: number; why: 'print' | 'division' }
export function disturbanceOf(program: PProgram, ranges: ProgramRanges, name: string, seen = new Set<string>()): Disturbance | undefined {
  if (seen.has(name)) return undefined;
  seen.add(name);
  const { code } = program.get(name)!;
  for (let index = 0; index < code.length; index++) {
    const item = code[index];
    const known = ranges.at(name, index);
    if (!known) continue;
    if (item.op === 'print') return { fn: name, index, why: 'print' };
    if (item.op === 'binary' && item.operator === '/' && meetsZero(rangeOf(item.right, known))) return { fn: name, index, why: 'division' };
    if (item.op === 'call') {
      const inner = disturbanceOf(program, ranges, item.name, seen);
      if (inner) return inner;
    }
  }
  return undefined;
}

export interface AccumulatorCheck {
  kind: 'term' | 'base';
  /** The instruction that uses the value. */
  index: number;
  operand: Operand;
  range: Interval;
  ok: boolean;
}
export interface AccumulatorPlan {
  fn: string;
  operator: AccOperator;
  sites: { index: number; shape: AccumulatorShape }[];
  checks: AccumulatorCheck[];
  disturbance?: Disturbance;
  /** Two calls want different operators: one accumulator cannot serve both. */
  conflict: boolean;
  accepted: boolean;
}

/** May the calls of one function use an accumulator? `tails` are the returns that belong to tail recursion. */
export function planAccumulator(program: PProgram, ranges: ProgramRanges, name: string, tails: Set<number>): AccumulatorPlan | undefined {
  const { code } = program.get(name)!;
  const sites = code.flatMap((item, index) => {
    if (item.op !== 'call' || item.name !== name) return [];
    const shape = accumulatorShape(code, index);
    return 'end' in shape ? [{ index, shape }] : [];
  });
  if (!sites.length) return undefined;
  const { operator } = sites[0].shape;
  const least = identityOf(operator);
  const checks: AccumulatorCheck[] = [];
  const check = (kind: AccumulatorCheck['kind'], index: number, operand: Operand) => {
    const known = ranges.at(name, index);
    if (!known) return;
    const range = rangeOf(operand, known);
    checks.push({ kind, index, operand, range, ok: range[0] >= least });
  };
  for (const { shape } of sites) for (const link of shape.links) check('term', link.index, link.term);
  const ends = new Set([...tails, ...sites.map((site) => site.shape.end)]);
  code.forEach((item, index) => { if (item.op === 'return' && !ends.has(index)) check('base', index, item.value); });
  const conflict = sites.some((site) => site.shape.operator !== operator);
  const disturbance = disturbanceOf(program, ranges, name);
  return { fn: name, operator, sites, checks, disturbance, conflict, accepted: !conflict && !disturbance && checks.every((item) => item.ok) };
}
