import { sentences, T } from '../i18n';
import { analyzeLiveness, referencedVariables } from './dataflow';
import { analyzeDominance, type DominanceAnalysis } from './dominance';
import { analyzeIntervals, applyRange, combine, fits, LIMIT, mayFail, meetsZero, rangeOf, rangesAt, type Interval, type Ranges } from './intervals';
import { compareVmExecutions } from './outssa';
import { analyzeAvailable, eliminateCommonSubexpressions } from './redundancy';
import { execute, generateBytecode, type Execution } from './vm';
import type { Bytecode, Instruction, Operand, Value } from './model';

// Lab 56: reassociation, after LLVM's Reassociate.cpp and GCC's tree-ssa-reassoc.cc. A chain of + and − (or
// of ×) is flattened into its operands, which are then put into a better order: constants together, values
// that stay the same in a loop before those that change, pairs that occur in several chains next to each
// other, common factors taken out. The order only pays off through what follows, so every version goes
// through the same clean-up: common subexpressions, then loop-invariant code motion.
//
// Mini C stops when a result leaves the exact integers, so an order is changed only when that is proven to
// make no difference: either no step can overflow before or after, or all summands have the same sign and
// only the final sum decides. The last version skips the proof and is wrong.

type Binary = Extract<Instruction, { op: 'binary' }>;
type Ref = Extract<Operand, { kind: 'ref' }>;
/** new: written by reassociation; moved: taken out of a loop; copy: a repeated computation now copied. */
export type RaMark = 'new' | 'moved' | 'copy';
type Marked = Instruction & { mark?: RaMark };

export type RaVersionId = 'original' | 'clean' | 'rank' | 'pairs' | 'factor' | 'careless';
export const RA_VERSIONS: RaVersionId[] = ['original', 'clean', 'rank', 'pairs', 'factor', 'careless'];
export function raVersionName(id: RaVersionId): string {
  if (id === 'original') return T('照写执行');
  if (id === 'clean') return T('只清理');
  if (id === 'rank') return T('不变的先算');
  if (id === 'pairs') return T('常见的一对放一起');
  if (id === 'factor') return T('再提公因数');
  return T('不管越界（故意写错）');
}

const OPERATIONS = new Set(['ADD', 'SUB', 'MUL', 'DIV', 'LT', 'LE', 'GT', 'GE', 'EQ', 'NE']);
const isTemp = (name: string) => /^t\d+$/.test(name);
const isSource = (name: string) => /^v\d+_/.test(name);
/** The name as written in the program. */
export const plain = (name: string) => name.replace(/^v\d+_/, '');
const destOf = (instruction: Instruction) => ('dest' in instruction ? instruction.dest : undefined);
const constant = (value: Value): Operand => ({ kind: 'constant', value });

/* ---------------------------------------------------------- the chains */

export type RaTree = { operand: Operand; text: string } | { operator: '+' | '-' | '*'; left: RaTree; right: RaTree };
const isLeaf = (tree: RaTree): tree is Extract<RaTree, { operand: Operand }> => 'operand' in tree;
export function treeText(tree: RaTree, top = true): string {
  if (isLeaf(tree)) return tree.text;
  const text = `${treeText(tree.left, false)} ${tree.operator} ${treeText(tree.right, false)}`;
  return top ? text : `(${text})`;
}
const size = (tree: RaTree): number => (isLeaf(tree) ? 0 : 1 + size(tree.left) + size(tree.right));

/** One operand of a flattened chain; a − b has the operands +a and −b. */
export interface RaTerm {
  tree: RaTree;
  sign: 1 | -1;
  /** 0: a constant; 1: the same in every round of every loop around it; otherwise 1 + depth of the loop that changes it. */
  rank: number;
  /** Label of the innermost loop around it that changes it. */
  loop?: string;
}
export interface RaChain {
  id: number;
  kind: 'sum' | 'product';
  /** Index of the last instruction, whose result is the value of the chain. */
  root: number;
  members: number[];
  terms: RaTerm[];
  tree: RaTree;
}
export interface RaStep {
  text: string;
  range: Interval;
  fits: boolean;
}
export type RaRule = 'proved' | 'sign' | 'forced';
/** What one version did with one chain. */
export interface RaDecision {
  changed: boolean;
  tree: RaTree;
  /** proved: no step can overflow; sign: only the final sum can, in either order; forced: not checked. */
  rule?: RaRule;
  /** Intermediate results before and after, for the order that was tried last. */
  before: RaStep[];
  after: RaStep[];
  /** The order that was wanted but could not be proven. */
  refused?: RaTree;
  /** Refused because a division by zero could come in between. */
  division?: boolean;
  /** Its constants alone add up to more than an exact integer can hold. */
  constants?: boolean;
  /** Taken apart into the sum that uses it. */
  absorbed?: boolean;
}

interface Loop { label: string; blocks: Set<string>; defined: Set<string>; depth: number }
interface Program {
  code: Instruction[];
  chains: RaChain[];
  chainOf: Map<number, RaChain>;
  ranges: Map<number, Ranges>;
}

function findChains(code: Instruction[], dominance: DominanceAnalysis): Program {
  const { graph } = dominance;
  const loops: Loop[] = dominance.loops
    .map((loop) => {
      const blocks = new Set(loop.nodes);
      const first = code[graph.blocks.find((block) => block.id === loop.header)!.start];
      return {
        label: first?.op === 'label' ? first.name : loop.header, blocks, depth: 0,
        defined: new Set(code.flatMap((instruction, index) => (blocks.has(graph.instructionBlock[index]) && destOf(instruction) ? [destOf(instruction)!] : []))),
      };
    })
    .sort((a, b) => b.blocks.size - a.blocks.size);
  for (const loop of loops) loop.depth = loops.filter((outer) => outer !== loop && outer.blocks.size > loop.blocks.size && [...loop.blocks].every((block) => outer.blocks.has(block))).length + 1;

  const definition = new Map<string, number>();
  const uses = new Map<string, number>();
  code.forEach((instruction, index) => {
    const dest = destOf(instruction);
    if (dest) definition.set(dest, index);
    for (const operand of instruction.op === 'binary' ? [instruction.left, instruction.right] : [])
      if (operand.kind === 'ref') uses.set(operand.name, (uses.get(operand.name) ?? 0) + 1);
    if (instruction.op !== 'binary') for (const name of referencedVariables(instruction)) uses.set(name, (uses.get(name) ?? 0) + 1);
  });
  const kindOf = (instruction: Instruction): RaChain['kind'] | undefined =>
    instruction.op !== 'binary' ? undefined : instruction.operator === '+' || instruction.operator === '-' ? 'sum' : instruction.operator === '*' ? 'product' : undefined;
  /** The instruction behind a temporary that nothing else reads. */
  const inside = (operand: Operand): number | undefined =>
    operand.kind === 'ref' && isTemp(operand.name) && uses.get(operand.name) === 1 ? definition.get(operand.name) : undefined;
  const joined = new Set<number>();
  code.forEach((instruction) => {
    if (instruction.op !== 'binary') return;
    for (const operand of [instruction.left, instruction.right]) {
      const at = inside(operand);
      if (at !== undefined && kindOf(instruction) && kindOf(code[at]) === kindOf(instruction)) joined.add(at);
    }
  });

  const changing = (name: string, at: number): Loop | undefined =>
    loops.filter((loop) => loop.blocks.has(graph.instructionBlock[at]) && loop.defined.has(name)).sort((a, b) => b.depth - a.depth)[0];
  /** The loop that changes a value: for a temporary, the innermost one that changes anything it is computed from. */
  const loopOf = (operand: Operand, at: number): Loop | undefined => {
    if (operand.kind === 'constant') return undefined;
    const from = isTemp(operand.name) ? definition.get(operand.name) : undefined;
    const source = from === undefined ? undefined : code[from];
    if (source?.op !== 'binary') return changing(operand.name, at);
    return [source.left, source.right].map((part) => loopOf(part, from!)).filter((loop) => !!loop).sort((a, b) => b.depth - a.depth)[0];
  };
  const textOf = (operand: Operand): string => {
    if (operand.kind === 'constant') return String(operand.value);
    const from = isTemp(operand.name) ? definition.get(operand.name) : undefined;
    const source = from === undefined ? undefined : code[from];
    return source?.op === 'binary' ? `${side(source.left)} ${source.operator} ${side(source.right)}` : plain(operand.name);
  };
  const side = (operand: Operand): string => (/ /.test(textOf(operand)) ? `(${textOf(operand)})` : textOf(operand));

  const analysis = analyzeIntervals(code);
  const ranges = new Map<number, Ranges>();
  const chains: RaChain[] = [];
  const chainOf = new Map<number, RaChain>();
  code.forEach((instruction, root) => {
    const kind = kindOf(instruction);
    if (instruction.op !== 'binary' || !kind || joined.has(root)) return;
    const known = rangesAt(analysis, code, root);
    if (!known) return;
    const members: number[] = [];
    const terms: RaTerm[] = [];
    const flatten = (at: number, sign: 1 | -1): RaTree => {
      members.push(at);
      const { operator, left, right } = code[at] as Binary;
      const part = (operand: Operand, its: 1 | -1): RaTree => {
        const from = inside(operand);
        if (from !== undefined && joined.has(from)) return flatten(from, its);
        const tree = { operand, text: side(operand) };
        const loop = loopOf(operand, root);
        terms.push({ tree, sign: its, rank: operand.kind === 'constant' ? 0 : loop ? loop.depth + 1 : 1, loop: loop?.label });
        return tree;
      };
      const first = part(left, sign);
      return { operator: operator as '+', left: first, right: part(right, operator === '-' ? (sign === 1 ? -1 : 1) : sign) };
    };
    const tree = flatten(root, 1);
    const chain: RaChain = { id: chains.length, kind, root, members: members.sort((a, b) => a - b), terms, tree };
    ranges.set(root, known);
    chains.push(chain);
    chainOf.set(root, chain);
  });
  return { code, chains, chainOf, ranges };
}

/* ------------------------------------------------------- a better order */

const nameOf = (term: RaTerm) => treeText(term.tree);
const byName = (a: RaTerm, b: RaTerm) => nameOf(a).localeCompare(nameOf(b), 'en', { numeric: true });
const numberIn = (term: RaTerm): number | undefined =>
  isLeaf(term.tree) && term.tree.operand.kind === 'constant' ? Number(term.tree.operand.value) : undefined;
const literal = (value: number): RaTree => ({ operand: constant(value), text: value < 0 ? `(${value})` : String(value) });

/** Constants merged into one, x − x dropped, the rest from the outermost rank inwards; undefined when the constant itself overflows. */
function sorted(kind: RaChain['kind'], terms: RaTerm[]): RaTerm[] | undefined {
  const numbers = terms.filter((term) => numberIn(term) !== undefined);
  const neutral = kind === 'sum' ? 0 : 1;
  const merged = numbers.reduce((value, term) => (kind === 'sum' ? value + term.sign * numberIn(term)! : value * numberIn(term)!), neutral);
  if (!Number.isSafeInteger(merged)) return undefined;
  let rest = terms.filter((term) => numberIn(term) === undefined);
  if (kind === 'sum')
    for (const term of [...rest]) {
      const opposite = rest.find((other) => other.sign === -term.sign && nameOf(other) === nameOf(term));
      if (rest.includes(term) && opposite) rest = rest.filter((other) => other !== term && other !== opposite);
    }
  rest.sort((a, b) => a.rank - b.rank || byName(a, b));
  if (merged === neutral && rest.length) return rest;
  if (kind === 'product' && merged === 0) return [{ tree: literal(0), sign: 1, rank: 0 }];
  const value: RaTerm = kind === 'sum'
    ? { tree: literal(Math.abs(merged)), sign: merged < 0 ? -1 : 1, rank: 0 }
    : { tree: literal(merged), sign: 1, rank: 0 };
  // Behind the names of the lowest rank: they stay next to each other, and the constant still leaves the loop with them.
  const at = rest.findIndex((term) => term.rank > rest[0].rank);
  return at < 0 ? [...rest, value] : [...rest.slice(0, at), value, ...rest.slice(at)];
}
function join(kind: RaChain['kind'], a: RaTerm, b: RaTerm): RaTerm {
  const outer = a.rank >= b.rank ? a : b;
  const about = { rank: outer.rank, loop: outer.loop };
  if (kind === 'product') return { ...about, sign: 1, tree: { operator: '*', left: a.tree, right: b.tree } };
  if (a.sign === b.sign) return { ...about, sign: a.sign, tree: { operator: '+', left: a.tree, right: b.tree } };
  const [plus, minus] = a.sign === 1 ? [a, b] : [b, a];
  return { ...about, sign: 1, tree: { operator: '-', left: plus.tree, right: minus.tree } };
}
/** From left to right; a sum that is negative as a whole is subtracted from 0 at the end. */
function build(kind: RaChain['kind'], terms: RaTerm[]): RaTree {
  const all = terms.reduce((left, right) => join(kind, left, right));
  if (all.sign === 1) return all.tree;
  const value = numberIn(all);
  return value !== undefined ? literal(value === 0 ? 0 : -value) : { operator: '-', left: literal(0), right: all.tree };
}

export interface RaPair { text: string; count: number }
const pairOf = (kind: RaChain['kind'], a: RaTerm, b: RaTerm) => {
  const [first, second] = [a, b].sort(byName);
  return `${nameOf(first)} ${kind === 'product' ? '*' : first.sign === second.sign ? '+' : '-'} ${nameOf(second)}`;
};
/** How many chains contain each pair of operands of the same rank. */
function countPairs(chains: RaChain[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const chain of chains) {
    const terms = sorted(chain.kind, chain.terms)?.filter((term) => term.rank > 0) ?? [];
    const found = new Set(terms.flatMap((a, i) => terms.slice(i + 1).flatMap((b) => (a.rank === b.rank ? [pairOf(chain.kind, a, b)] : []))));
    for (const pair of found) counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}
/** Joins the pair that most chains share, then the next one, before the rest is added up. */
function paired(kind: RaChain['kind'], terms: RaTerm[], counts: Map<string, number>): RaTerm[] {
  const single = new Set(terms);
  let list = terms;
  for (;;) {
    let best: { pair: string; at: [number, number]; count: number } | undefined;
    list.forEach((a, i) => list.slice(i + 1).forEach((b, offset) => {
      if (!single.has(a) || !single.has(b) || a.rank !== b.rank || a.rank === 0) return;
      const pair = pairOf(kind, a, b);
      const count = counts.get(pair) ?? 0;
      if (count > 1 && (!best || count > best.count)) best = { pair, at: [i, i + 1 + offset], count };
    }));
    if (!best) return list;
    const [i, j] = best.at;
    const [first, second] = [list[i], list[j]].sort(byName);
    // Keep the direction of a difference the same everywhere: y − x is written as −(x − y).
    const unit: RaTerm = kind === 'sum' && first.sign === -1 && second.sign === 1
      ? { ...join(kind, { ...first, sign: 1 }, { ...second, sign: -1 }), sign: -1 }
      : join(kind, first, second);
    // In front of the others of its rank, so the first addition is the shared one.
    const front = list.findIndex((term) => term.rank === unit.rank);
    const rest = list.filter((_, index) => index !== i && index !== j);
    list = [...rest.slice(0, front), unit, ...rest.slice(front)];
  }
}

type Order = 'rank' | 'pairs' | 'factor';
function arrange(program: Program, kind: RaChain['kind'], terms: RaTerm[], order: Order, counts: Map<string, number>): { tree: RaTree; absorbed: number[] } | undefined {
  let list = terms;
  const absorbed: number[] = [];
  if (order === 'factor' && kind === 'sum') {
    const products = new Map<RaTerm, RaChain>();
    for (const term of terms) {
      if (!isLeaf(term.tree) || term.tree.operand.kind !== 'ref') continue;
      const { name } = term.tree.operand;
      const chain = isTemp(name) ? program.chains.find((item) => item.kind === 'product' && destOf(program.code[item.root]) === name) : undefined;
      if (chain && !isSource(name)) products.set(term, chain);
    }
    for (;;) {
      let best: { factor: string; terms: RaTerm[] } | undefined;
      for (const term of products.keys())
        for (const factor of products.get(term)!.terms) {
          // Only among products of one rank: otherwise the one that could leave the loop would be pulled back in.
          const sharing = [...products.keys()].filter((other) => other.rank === term.rank && products.get(other)!.terms.some((item) => nameOf(item) === nameOf(factor)));
          if (sharing.length > 1 && sharing.length > (best?.terms.length ?? 1)) best = { factor: nameOf(factor), terms: sharing };
        }
      if (!best) break;
      const { factor } = best;
      const cofactors = best.terms.map((term): RaTerm | undefined => {
        const factors = products.get(term)!.terms;
        const at = factors.findIndex((item) => nameOf(item) === factor);
        const rest = sorted('product', factors.filter((_, index) => index !== at));
        const joinedUp = rest?.reduce((a, b) => join('product', a, b));
        return joinedUp && { ...joinedUp, sign: term.sign };
      });
      if (cofactors.some((term) => !term)) return undefined;
      const inner = arrange(program, 'sum', cofactors as RaTerm[], 'pairs', counts);
      if (!inner) return undefined;
      const common = products.get(best.terms[0])!.terms.find((item) => nameOf(item) === factor)!;
      const highest = (cofactors as RaTerm[]).reduce((a, b) => (a.rank >= b.rank ? a : b));
      const factored = [common, { tree: inner.tree, sign: 1 as const, rank: highest.rank, loop: highest.loop }];
      const product = sorted('product', factored)?.reduce((a, b) => join('product', a, b));
      if (!product) return undefined;
      for (const term of best.terms) {
        absorbed.push(products.get(term)!.id);
        products.delete(term);
      }
      const gone = best.terms;
      list = [...list.filter((term) => !gone.includes(term)), product];
    }
    if (!absorbed.length) return undefined;
  }
  const ordered = sorted(kind, list);
  if (!ordered) return undefined;
  return { tree: build(kind, order === 'rank' ? ordered : paired(kind, ordered, counts)), absorbed };
}

/* ------------------------------------------------------------ the proof */

/** Every intermediate result with its range, in the order they are computed. */
function stepsOf(tree: RaTree, ranges: Ranges): { steps: RaStep[]; range: Interval } {
  if (isLeaf(tree)) return { steps: [], range: rangeOf(tree.operand, ranges) };
  const [left, right] = [stepsOf(tree.left, ranges), stepsOf(tree.right, ranges)];
  const range = combine(tree.operator, left.range, right.range);
  return { steps: [...left.steps, ...right.steps, { text: treeText(tree), range, fits: fits(range) }], range };
}
/** All summands ≥ 0, or all ≤ 0: every partial sum lies between 0 and the final one, in any order. */
function sameSign(terms: RaTerm[], ranges: Ranges): boolean {
  const signed = terms.map((term): Interval => {
    const [low, high] = stepsOf(term.tree, ranges).range;
    return term.sign === 1 ? [low, high] : [-high, -low];
  });
  return signed.every(([low]) => low >= 0) || signed.every(([, high]) => high <= 0);
}

function reorder(program: Program, wanted: Order | 'forced', counts: Map<string, number>): { code: Marked[]; decisions: RaDecision[] } {
  const { code, chains } = program;
  const forced = wanted === 'forced';
  const orders: Order[] = wanted === 'rank' ? ['rank'] : wanted === 'pairs' ? ['pairs', 'rank'] : ['factor', 'pairs', 'rank'];
  const taken = new Set<number>();
  const decisions: RaDecision[] = chains.map((chain) => ({ changed: false, tree: chain.tree, before: [], after: [] }));
  // Sums first: a product that a sum takes apart is not rewritten on its own.
  for (const chain of [...chains].sort((a, b) => b.root - a.root)) {
    const decision = decisions[chain.id];
    if (taken.has(chain.id)) {
      decision.absorbed = true;
      continue;
    }
    const ranges = program.ranges.get(chain.root)!;
    decision.before = stepsOf(chain.tree, ranges).steps;
    for (const order of orders) {
      const found = arrange(program, chain.kind, chain.terms, order, counts);
      if (!found) {
        // Without a common factor the next order is tried; the others only fail on their constants.
        if (order !== 'factor') Object.assign(decision, { constants: true, after: decision.before });
        continue;
      }
      if (treeText(found.tree) === treeText(chain.tree)) {
        // Already in this order; a better one may have been refused before.
        if (!decision.refused) decision.after = decision.before;
        break;
      }
      const inner = found.absorbed.map((id) => chains[id]);
      const before = [...inner.flatMap((item) => stepsOf(item.tree, ranges).steps), ...decision.before];
      const { steps: after } = stepsOf(found.tree, ranges);
      const span = code.slice(Math.min(...[chain, ...inner].flatMap((item) => item.members)), chain.root);
      const divides = span.some((instruction) => instruction.op === 'binary' && instruction.operator === '/' && meetsZero(rangeOf(instruction.right, ranges)));
      const proved = [...before, ...after].every((step) => step.fits);
      const sign = !proved && chain.kind === 'sum' && !inner.length && sameSign(chain.terms, ranges);
      if (!forced && !proved && (!sign || divides)) {
        if (!decision.refused) Object.assign(decision, { refused: found.tree, before, after, division: sign && divides });
        continue;
      }
      Object.assign(decision, { changed: true, tree: found.tree, before, after, rule: proved ? 'proved' : forced ? 'forced' : 'sign' });
      found.absorbed.forEach((id) => taken.add(id));
      break;
    }
  }

  const gone = new Set<number>();
  for (const chain of chains) if (decisions[chain.id].changed || decisions[chain.id].absorbed) chain.members.forEach((at) => gone.add(at));
  let serial = 0;
  const output: Marked[] = [];
  code.forEach((instruction, index) => {
    const chain = program.chainOf.get(index);
    if (chain && decisions[chain.id].changed) {
      const { nodeId } = instruction;
      const { tree } = decisions[chain.id];
      const emit = (part: RaTree, into?: string): Operand => {
        if (isLeaf(part)) return part.operand;
        const [left, right] = [emit(part.left), emit(part.right)];
        const dest = into ?? `r${serial++}`;
        output.push({ op: 'binary', dest, operator: part.operator, left, right, nodeId, mark: 'new' });
        return { kind: 'ref', name: dest };
      };
      const dest = destOf(instruction)!;
      const value = emit(tree, dest);
      if (isLeaf(tree)) output.push({ op: 'move', dest, value, nodeId, mark: 'new' });
    } else if (!gone.has(index)) output.push(instruction);
  });
  return { code: output, decisions };
}

/* --------------------------------------- the clean-up every version gets */

/** Inside a block, a temporary that is a copy is replaced by what it copies; copies nobody reads go. */
function forwardCopies(code: Marked[]): Marked[] {
  const { blocks } = analyzeAvailable(code).graph;
  const result = [...code];
  for (const block of blocks) {
    const copies = new Map<string, Operand>();
    for (let at = block.start; at < block.end; at++) {
      const through = (operand: Operand): Operand => (operand.kind === 'ref' ? copies.get(operand.name) ?? operand : operand);
      const old = result[at];
      const next: Marked = old.op === 'binary' ? { ...old, left: through(old.left), right: through(old.right) }
        : old.op === 'move' || old.op === 'print' ? { ...old, value: through(old.value) }
        : old.op === 'branch' ? { ...old, condition: through(old.condition) } : old;
      result[at] = next;
      const dest = destOf(next);
      if (!dest) continue;
      copies.delete(dest);
      for (const [name, value] of copies) if (value.kind === 'ref' && value.name === dest) copies.delete(name);
      if (next.op === 'move' && !isSource(dest) && !(next.value.kind === 'ref' && next.value.name === dest)) copies.set(dest, next.value);
    }
  }
  const read = new Set(result.flatMap((instruction) => referencedVariables(instruction)));
  return result.filter((instruction) => !(instruction.op === 'move' && !isSource(instruction.dest) && !read.has(instruction.dest)));
}
function shareRepeats(start: Marked[]): Marked[] {
  let code = start;
  // Each round removes at least one computation or stops.
  for (let round = 0; round < 20; round++) {
    const cse = eliminateCommonSubexpressions(code, analyzeAvailable(code));
    const before = code.length;
    const next = cse.replacements.length ? (cse.code as Marked[]) : code;
    if (cse.replacements.length) for (const item of next) if (item.op === 'move' && !item.mark && !code.some((old) => old.op === 'move' && old.dest === item.dest)) item.mark = 'copy';
    code = forwardCopies(next);
    if (!cse.replacements.length && code.length === before) break;
  }
  return code;
}

/** Computations whose operands stay the same leave the loop: when they cannot stop the program, or when the loop test always computed them first. */
function leaveLoop(code: Marked[], label: string, careless: boolean): Marked[] {
  const head = code.findIndex((instruction) => instruction.op === 'label' && instruction.name === label);
  const dominance = analyzeDominance(analyzeAvailable(code).graph);
  const { graph } = dominance;
  const header = graph.instructionBlock[head];
  const loop = dominance.loops.find((item) => item.header === header);
  const previous = graph.blocks.find((block) => block.end === head);
  const outside = graph.edges.filter((edge) => edge.to === header && !loop?.nodes.includes(edge.from));
  if (!loop || !previous || outside.length !== 1 || outside[0].from !== previous.id || !['next', 'true'].includes(outside[0].kind)) return code;
  const intervals = analyzeIntervals(code);
  const ranges = rangesAt(intervals, code, head - 1);
  if (!ranges) return code;
  applyRange(code[head - 1], ranges);
  const inside = (index: number) => loop.nodes.includes(graph.instructionBlock[index]);
  const definitions = new Map<string, number>();
  for (const instruction of code) if (destOf(instruction)) definitions.set(destOf(instruction)!, (definitions.get(destOf(instruction)!) ?? 0) + 1);
  const changed = new Set(code.flatMap((instruction, index) => (inside(index) && destOf(instruction) ? [destOf(instruction)!] : [])));
  const needed = new Set(analyzeLiveness(code).input[header] ?? []);
  const moved = new Set<number>();
  let blocked = false;
  code.forEach((instruction, index) => {
    if (!inside(index) || instruction.op !== 'binary') return;
    // A division in the body stays: the ranges hold for exact numbers, not for the comparison with 32 bits.
    const fails = instruction.operator === '/' || (!careless && mayFail(instruction, ranges));
    const fixed = [instruction.left, instruction.right].every((operand) => operand.kind === 'constant' || !changed.has(operand.name))
      && definitions.get(instruction.dest) === 1 && !needed.has(instruction.dest);
    if (fixed && (!fails || (graph.instructionBlock[index] === header && !blocked))) {
      moved.add(index);
      changed.delete(instruction.dest);
      applyRange(instruction, ranges);
    } else if (graph.instructionBlock[index] === header && mayFail(instruction, rangesAt(intervals, code, index) ?? new Map())) blocked = true;
  });
  if (!moved.size) return code;
  const taken = code.filter((_, index) => moved.has(index)).map((instruction): Marked => ({ ...instruction, mark: 'moved' }));
  return [...code.slice(0, head), ...taken, ...code.slice(head).filter((_, index) => !moved.has(index + head))];
}

function cleanUp(start: Marked[], careless: boolean): Marked[] {
  let code = shareRepeats(start);
  const { loops, graph } = analyzeDominance(analyzeAvailable(code).graph);
  const labels = [...loops].sort((a, b) => a.nodes.length - b.nodes.length).flatMap((loop) => {
    const first = code[graph.blocks.find((block) => block.id === loop.header)!.start];
    return first?.op === 'label' ? [first.name] : [];
  });
  for (const label of labels) code = leaveLoop(code, label, careless);
  return shareRepeats(code);
}

/* ------------------------------------------------------------- the runs */

export interface RaRun {
  bytecode: Bytecode[];
  execution: Execution;
  operations: number;
}
function measure(code: Instruction[]): RaRun {
  const bytecode = generateBytecode(code);
  const execution = execute(bytecode);
  return { bytecode, execution, operations: execution.steps.filter((step) => step.pc >= 0 && OPERATIONS.has(bytecode[step.pc]?.op)).length };
}
const WRAPPED_STEPS = 4000;
/** The same code on a machine whose + − × keep the low 32 bits, as int does in Java: nothing overflows, results wrap around. */
export function runWrapped(code: Instruction[]): { output: string[]; stopped?: 'zero' | 'limit' } {
  const memory = new Map<string, bigint | boolean>();
  const labels = new Map(code.flatMap((instruction, index) => (instruction.op === 'label' ? [[instruction.name, index] as const] : [])));
  const value = (operand: Operand) => (operand.kind === 'ref' ? memory.get(operand.name)! : typeof operand.value === 'number' ? BigInt.asIntN(32, BigInt(operand.value)) : operand.value);
  const output: string[] = [];
  for (let pc = 0, steps = 0; pc < code.length; pc++) {
    if (++steps > WRAPPED_STEPS) return { output, stopped: 'limit' };
    const instruction = code[pc];
    if (instruction.op === 'move') memory.set(instruction.dest, value(instruction.value));
    else if (instruction.op === 'print') output.push(String(value(instruction.value)));
    else if (instruction.op === 'jump') pc = labels.get(instruction.target)!;
    else if (instruction.op === 'branch') {
      if (!value(instruction.condition)) pc = labels.get(instruction.target)!;
    } else if (instruction.op === 'binary') {
      const [a, b] = [value(instruction.left), value(instruction.right)];
      const { operator } = instruction;
      if (operator === '==' || operator === '!=') memory.set(instruction.dest, (a === b) === (operator === '=='));
      else if ('<=>='.includes(operator)) memory.set(instruction.dest, operator === '<' ? a < b : operator === '<=' ? a <= b : operator === '>' ? a > b : a >= b);
      else {
        const [x, y] = [a as bigint, b as bigint];
        if (operator === '/' && y === 0n) return { output, stopped: 'zero' };
        memory.set(instruction.dest, BigInt.asIntN(32, operator === '+' ? x + y : operator === '-' ? x - y : operator === '*' ? x * y : x / y));
      }
    }
  }
  return { output };
}

export interface RaVersion {
  id: RaVersionId;
  code: Instruction[];
  marks: (RaMark | undefined)[];
  decisions: RaDecision[];
  run: RaRun;
  outcome: 'same' | 'different' | 'unknown';
  /** With results that wrap around at 32 bits: is the output that of the original order? */
  wrapped: 'same' | 'different' | 'unknown';
  /** + − × ÷ and comparisons written in the code. */
  written: number;
}
export type RaFrameKind = 'program' | 'chains' | 'ranges' | 'rank' | 'proof' | 'version' | 'pairs' | 'complete';
export interface RaFrame {
  kind: RaFrameKind;
  version?: RaVersionId;
  message: string;
}
export interface RaVariable { name: string; range: Interval }
export interface ReassocAnalysis {
  valid: boolean;
  issues: string[];
  code: Instruction[];
  chains: RaChain[];
  /** Per chain: the variables it reads and their ranges at that point. */
  variables: RaVariable[][];
  /** Pairs that occur in more than one chain, most frequent first. */
  pairs: RaPair[];
  /** The chain shown first; −1 without chains. */
  focus: number;
  versions: RaVersion[];
  frames: RaFrame[];
}

export function analyzeReassociation(ir: Instruction[], dominance: DominanceAnalysis): ReassocAnalysis {
  const program = findChains(ir, dominance);
  const { chains } = program;
  const counts = countPairs(chains);
  const issues: string[] = [];
  if (!dominance.converged) issues.push(T('支配分析没有收敛，保留原始代码。'));
  const baseline = measure(ir);
  const wrappedBaseline = runWrapped(ir);
  const untouched = (): RaDecision[] => chains.map((chain) => {
    const { steps } = stepsOf(chain.tree, program.ranges.get(chain.root)!);
    return { changed: false, tree: chain.tree, before: steps, after: steps };
  });
  const versions = RA_VERSIONS.map((id): RaVersion => {
    const rewritten = id === 'original' || id === 'clean' || issues.length
      ? { code: ir as Marked[], decisions: untouched() }
      : reorder(program, id === 'careless' ? 'forced' : id, counts);
    const cleaned = id === 'original' || issues.length ? rewritten.code : cleanUp(rewritten.code, id === 'careless');
    const code = cleaned.map((instruction): Instruction => {
      const { mark: _, ...rest } = instruction;
      return rest;
    });
    const run = id === 'original' ? baseline : measure(code);
    const wrapped = id === 'original' ? wrappedBaseline : runWrapped(code);
    return {
      id, code, marks: cleaned.map((instruction) => instruction.mark), decisions: rewritten.decisions, run,
      outcome: compareVmExecutions(baseline.execution, run.execution),
      wrapped: wrapped.stopped === 'limit' || wrappedBaseline.stopped === 'limit' ? 'unknown'
        : wrapped.stopped === wrappedBaseline.stopped && wrapped.output.join() === wrappedBaseline.output.join() ? 'same' : 'different',
      written: code.filter((instruction) => instruction.op === 'binary').length,
    };
  });
  const entryLive = (code: Instruction[]) => (code.length ? [...(analyzeLiveness(code).input.B0 ?? [])].sort().join() : '');
  for (const version of versions) if (entryLive(version.code) !== entryLive(ir)) issues.push(T('“{#0}”这一版在入口处读取了还没有赋值的变量。', raVersionName(version.id)));
  const byId = (id: RaVersionId) => versions.find((version) => version.id === id)!;
  const pairs = [...counts].filter(([, count]) => count > 1).map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, 'en', { numeric: true }));
  const interesting = (id: RaVersionId, test: (decision: RaDecision, chain: RaChain) => boolean) => chains.findIndex((chain) => test(byId(id).decisions[chain.id], chain));
  const focus = [
    interesting('rank', (decision, chain) => !!decision.refused && chain.terms.length > 2),
    interesting('rank', (decision, chain) => decision.changed && new Set(chain.terms.map((term) => term.rank)).size > 1),
    interesting('rank', (decision) => decision.changed || !!decision.refused),
    interesting('factor', (decision) => decision.changed || !!decision.refused),
    chains.length ? chains.reduce((best, chain, index) => (chain.terms.length > chains[best].terms.length ? index : best), 0) : -1,
  ].find((index) => index >= 0) ?? -1;
  const analysis: ReassocAnalysis = {
    valid: !issues.length, issues, code: ir, chains, pairs, focus, versions, frames: [],
    variables: chains.map((chain) => {
      const names = new Set<string>();
      const add = (at: number) => {
        for (const name of referencedVariables(ir[at])) {
          const from = isTemp(name) ? ir.findIndex((instruction) => destOf(instruction) === name) : -1;
          if (from >= 0) add(from);
          else names.add(name);
        }
      };
      chain.members.forEach(add);
      return [...names].map((name) => ({ name, range: rangeOf({ kind: 'ref', name } satisfies Ref, program.ranges.get(chain.root)!) }));
    }),
  };
  analysis.frames = frames(analysis);
  return analysis;
}

export const boundText = (value: number) =>
  value > LIMIT ? T('超出上限') : value < -LIMIT ? T('超出下限') : value === LIMIT ? T('最大整数') : value === -LIMIT ? T('最小整数') : String(value);
export const rangeText = ([low, high]: Interval) => (boundText(low) === boundText(high) ? boundText(low) : T('{#0} 到 {#1}', boundText(low), boundText(high)));
/** "+ base", "− off"; factors have no sign. */
export const termText = (kind: RaChain['kind'], term: RaTerm) => (kind === 'product' ? nameOf(term) : `${term.sign === 1 ? '+' : '-'} ${nameOf(term)}`);
export function rankText(term: RaTerm): string {
  if (term.rank === 0) return T('常数');
  return term.loop ? T('循环 {#0} 会改变它', term.loop) : T('没有循环会改变它');
}

/** Why a chain was rewritten, or why it stayed as it was. */
export function decisionText(decision: RaDecision): string {
  const name = treeText(decision.tree);
  if (decision.absorbed) return T('这几个乘法并进了用到它们的那个和里，不再单独计算。');
  if (decision.rule === 'proved') return T('新旧两种顺序的每一步都在安全整数范围内，谁也不会报错，可以改成 {#0}。', name);
  if (decision.rule === 'sign') return T('只有最后的和可能越界，而各项的正负一致，部分和不会超过最后的和：两种顺序要么都报错，要么都不报错，可以改成 {#0}。', name);
  if (decision.rule === 'forced') return T('没有证明就改成了 {#0}。', name);
  if (decision.constants) return T('光是几个常数合起来就超出安全整数范围，保持原样。');
  if (!decision.refused) return T('已经是想要的顺序，不用改。');
  const wanted = treeText(decision.refused);
  if (decision.division) return T('想改成 {#0}，可中间隔着一个可能除零的除法，先报哪个错会变，保持原样。', wanted);
  const old = decision.before.find((step) => !step.fits);
  const fresh = decision.after.find((step) => !step.fits);
  if (!old && fresh) return T('原来的顺序每一步都不越界，想要的 {#0} 却要先算 {#1}，它可能超出安全整数范围：改了就可能凭空报错，保持原样。', wanted, fresh.text);
  return T('原来的顺序里 {#0} 本身就可能越界，各项的正负又不一致，证明不了 {#1} 在同样的情况下报错，保持原样。', old!.text, wanted);
}

function endingText(run: RaRun): string {
  const { output, error, limited } = run.execution;
  if (error) return T('输出 {#0} 项后报错停下', output.length);
  return limited ? T('输出 {#0} 项后达到执行上限', output.length) : T('输出 {#0} 项后正常结束', output.length);
}

function frames(analysis: ReassocAnalysis): RaFrame[] {
  const { chains, focus, versions, pairs, code } = analysis;
  const version = (id: RaVersionId) => versions.find((item) => item.id === id)!;
  const list: RaFrame[] = [];
  const push = (kind: RaFrameKind, message: string, id?: RaVersionId) => list.push({ kind, message, version: id });
  const operations = (id: RaVersionId) => version(id).run.operations;
  push('program', chains.length
    ? T('从原始三地址代码出发：{#0} 条指令，里面有 {#1} 条由加减或者乘法连成的链。照写的顺序执行，一共做 {#2} 次运算。', code.length, chains.length, operations('original'))
    : T('从原始三地址代码出发：{#0} 条指令，里面没有加减或者乘法，没有可以重新排的链。', code.length), 'original');
  if (analysis.issues.length) {
    push('complete', analysis.issues.join(' '));
    return list;
  }
  push('version', sentences([
    T('先不改顺序，只做清理：重复的计算只留一次（实验 19），循环里不变的计算提到循环外（实验 19）。运算次数从 {#0} 到 {#1}。', operations('original'), operations('clean')),
    operations('clean') < operations('original') ? T('照写的顺序已经让清理省下一些。') : T('照写的顺序下，清理什么也没省下。'),
  ]), 'clean');
  const chain = chains[focus];
  if (chain) {
    const terms = chain.terms.map((term) => termText(chain.kind, term)).join(T('、'));
    push('chains', chain.kind === 'sum'
      ? T('挑一条链来看：{#0}。加法和减法可以拆成一串带正负号的项，a - b 就是 + a 和 - b。这条链有 {#1} 项：{#2}。', treeText(chain.tree), chain.terms.length, terms)
      : T('挑一条链来看：{#0}。连着的乘法拆成一串因数，这条链有 {#1} 个：{#2}。', treeText(chain.tree), chain.terms.length, terms));
    const decision = version('rank').decisions[chain.id];
    push('rank', T('给每一项定一个等级：常数是 0，在所有循环里都不变的是 1，外层循环会改变的是 2，每深一层再加 1。等级小的先算，常数合成一个，得到 {#0}。', treeText(decision.refused ?? decision.tree)));
    const known = analysis.variables[chain.id].map(({ name, range }) => T('{#0}：{#1}', plain(name), rangeText(range))).join(T('；'));
    push('ranges', known
      ? T('Mini C 的结果超出安全整数范围会报错，所以改顺序之前先做区间分析：算到这条链时，每个变量最小、最大可能是多少。{#0}。', known)
      : T('Mini C 的结果超出安全整数范围会报错，所以改顺序之前先做区间分析。这条链里没有变量，每一步都是确定的数。'));
    push('proof', decisionText(decision));
  }
  const count = (id: RaVersionId, test: (decision: RaDecision) => boolean) => version(id).decisions.filter(test).length;
  const refused = count('rank', (item) => !!item.refused && !item.changed);
  push('version', sentences([
    T('“{#0}”这一版改写了 {#1} 条链。', raVersionName('rank'), count('rank', (item) => item.changed)),
    refused > 0 && T('另外 {#0} 条证明不了，保持原样。', refused),
    T('再做同样的清理，一共 {#0} 次运算；只清理、不改顺序是 {#1} 次。', operations('rank'), operations('clean')),
  ]), 'rank');
  push('pairs', pairs.length
    ? T('只按等级排，可能把别处已经算过的一对拆开。数一数同级的两项在几条链里一起出现：{#0}。出现最多的一对先合在一起，清理时才能只算一次。运算次数是 {#1}，只按等级排是 {#2}。',
      pairs.slice(0, 4).map((pair) => T('{#0} 出现 {#1} 次', pair.text, pair.count)).join(T('；')), operations('pairs'), operations('rank'))
    : T('再数一数同级的两项有没有在几条链里一起出现：没有，这一版和“{#0}”相同。', raVersionName('rank')), 'pairs');
  const factored = version('factor').decisions.filter((item, index) => item.changed && treeText(item.tree) !== treeText(version('pairs').decisions[index].tree));
  push('version', factored.length
    ? T('同级的几个乘积有同一个因数时，用分配律把它提出来，几次乘法变成一次：{#0}。运算次数是 {#1}，不提公因数是 {#2}。', factored.map((item) => treeText(item.tree)).join(T('；')), operations('factor'), operations('pairs'))
    : T('再看能不能提公因数：没有找到，或者证明不了，这一版和“{#0}”相同。', raVersionName('pairs')), 'factor');
  const careless = version('careless');
  push('version', sentences([
    T('最后一版故意写错：不看区间，想要的顺序全部照改。'),
    careless.outcome === 'same' ? T('这一次输出一致，只是这些数碰巧没有让哪一步越界。')
      : careless.outcome === 'different' ? T('原来的程序{#0}，这一版{#1}。', endingText(version('original').run), endingText(careless.run))
      : T('有一版达到执行上限，不能判定。'),
    careless.wrapped === 'same' && careless.outcome === 'different' ? T('如果机器的加减乘像 Java 的 int 那样只留低 32 位，同样的改写就没有错。') : '',
  ].filter(Boolean)), 'careless');
  push('complete', T('六个版本都在同一台 VM 上执行过。运算次数：{#0}。', versions.map((item) => T('{#0} {#1}', raVersionName(item.id), item.run.operations)).join(T('；'))));
  return list;
}
