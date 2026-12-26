import { auxGoType, conditionCodes, opByName, ops, wrap, type ArgKind, type AuxKind, type Datum } from './rewriteops';
import { evaluate, fit, parseExpr, RulePanic, type Computed, type ExprType } from './rewriteexpr';
import { controlsOf, patternOf, type Pattern, type Rule } from './rewritelang';
import { useBlockRule, useRule } from './rewriterun';
import { addEdge, Func, setControl, type Block, type Value } from './rewritessa';

// Is a rule right? This file tries rules out: it builds the pattern with sample values, lets the engine apply the
// rule and compares what comes out before and after. That finds wrong rules, but it proves nothing.

const mask = (kind: ArgKind, width: number, value: bigint): Datum => kind === 'bool' ? (value & 1n) !== 0n : wrap(value, width);

/** What a value stands for; undefined when an operation promises nothing for its operands. */
export function compute(value: Value, given: ReadonlyMap<Value, Datum>, done = new Map<Value, Datum | undefined>()): Datum | undefined {
  if (done.has(value)) return done.get(value);
  const known = given.get(value);
  let result: Datum | undefined;
  if (known !== undefined) result = known;
  else if (value.op === 'Copy') result = compute(value.args[0]!, given, done);
  else {
    const args = value.args.map((arg) => compute(arg, given, done));
    result = args.includes(undefined) ? undefined : opByName.get(value.op)?.evaluate?.(args as Datum[], value.aux);
  }
  done.set(value, result);
  return result;
}
/** Two flags are the same when every condition code reads the same from them. */
const equal = (a: Datum, b: Datum, width: number): boolean => {
  if (Array.isArray(a) && Array.isArray(b)) return Object.values(conditionCodes).every((code) => code(a[0], a[1]) === code(b[0], b[1]));
  return typeof a === 'bigint' && typeof b === 'bigint' ? wrap(a, width) === wrap(b, width) : a === b;
};
/** Which way a block goes. */
function next(block: Block, given: ReadonlyMap<Value, Datum>): Block | undefined {
  const [first, second] = block.succs;
  if (block.kind === 'Plain' || block.kind === 'First') return first?.block;
  const control = compute(block.controls[0]!, given);
  if (control === undefined) return undefined;
  const yes = Array.isArray(control) ? conditionCodes[block.kind]!(control[0], control[1]) : control as boolean;
  return (yes ? first : second)!.block;
}

export interface Binding { readonly name: string; readonly value: string }
export interface Verdict {
  readonly rule: Rule;
  /** Samples on which the rule matched and the old value was defined. */
  readonly tried: number;
  readonly wrong?: { readonly given: readonly Binding[]; readonly before: string; readonly after: string; readonly panic: boolean };
}
export const datumText = (value: Datum | undefined): string => value === undefined ? '?' : Array.isArray(value) ? value[2] === 'cmp' ? `${value[0]} ? ${value[1]}` : `${value[0]} ? 0` : String(value);

interface Leaf { readonly name: string; readonly kind: ArgKind; readonly width: number; readonly count: boolean }
interface Slot { readonly name: string; readonly aux: AuxKind; readonly count: boolean }

/** The leaves and the numbers of a pattern, and how to build it from them. */
class Plan {
  readonly leaves: Leaf[] = [];
  readonly numbers: Slot[] = [];
  private readonly types = new Map<string, ExprType>();

  constructor(readonly roots: readonly Pattern[], private readonly kinds: readonly ArgKind[]) {
    roots.forEach((root, index) => this.walk(root, this.kinds[index]!, 64, false));
  }
  private walk(node: Pattern, kind: ArgKind, width: number, count: boolean): void {
    if (!node.op) {
      const name = node.name ?? `_${this.leaves.length}`;
      if (!this.leaves.some((leaf) => leaf.name === name)) this.leaves.push({ name, kind, width, count });
      return;
    }
    const { number, op } = node;
    if (number !== undefined && /^[A-Za-z_]\w*$/.test(number) && !this.types.has(number) && !['true', 'false'].includes(number)) {
      this.numbers.push({ name: number, aux: op.aux, count });
      this.types.set(number, auxGoType(op.aux));
    }
    node.args.forEach((arg, index) => this.walk(arg, op.args, /x64$/.test(op.name) && index === 1 ? 64 : op.width, /x64$|^S[HA][LR]Q$/.test(op.name) && index === 1));
  }
  /** Builds the pattern; every leaf becomes a value nobody can look into, or a constant. */
  build(func: Func, block: Block, sample: ReadonlyMap<string, Datum>, given: Map<Value, Datum>, style: { constants?: string; unsigned: boolean; shared: boolean }): Value[] {
    const leaves = new Map<string, Value>();
    const values: Value[] = [];
    let wild = 0;
    const type = (width: number) => `${style.unsigned ? 'u' : ''}int${width}`;
    const make = (node: Pattern): Value => {
      if (!node.op) {
        // The nameless leaves are numbered as in walk.
        const leaf = node.name === undefined ? this.leaves.filter((one) => /^_\d+$/.test(one.name))[wild++]! : this.leaves.find((one) => one.name === node.name)!;
        const old = leaves.get(leaf.name);
        if (old) return old;
        const datum = sample.get(leaf.name)!;
        const constant = style.constants && leaf.kind === 'int' ? style.constants === 'MOVQconst' ? 'MOVQconst' : `Const${leaf.width}` : undefined;
        const value = constant ? func.newValue(block, constant, type(leaf.width), [], datum as bigint) : func.newValue(block, 'Arg', leaf.kind === 'int' ? type(leaf.width) : leaf.kind);
        if (!constant) { value.symbol = leaf.name; given.set(value, datum); }
        leaves.set(leaf.name, value);
        values.push(value);
        return value;
      }
      const args = node.args.map(make);
      const { op, number } = node;
      let aux = 0n;
      if (number !== undefined) {
        const scope = new Map<string, Computed>([...sample].map(([name, datum]) => [name, datum as Computed]));
        const value = evaluate(parseExpr(number, this.types, () => { throw new Error('unreachable'); }), scope);
        aux = typeof value === 'boolean' ? value ? 1n : 0n : fit(value as bigint, auxGoType(op.aux));
      }
      const value = func.newValue(block, op.name, op.result === 'int' ? type(op.width) : op.result, args, aux);
      values.push(value);
      return value;
    };
    const roots = this.roots.map(make);
    if (style.shared) values.forEach((value) => { value.uses++; });
    return roots;
  }
}

const SPECIAL = [0n, 1n, -1n, 2n, -2n, 3n, -3n, 4n, 5n, 7n, -7n, 8n, -8n, 9n, 10n, 16n, 63n, 64n, 100n, 255n, 1n << 31n, -(1n << 31n), 1n << 32n, 1n << 62n, (1n << 63n) - 1n, -(1n << 63n)];
/** Go tests for a negative count before it shifts, so none gets here. */
const COUNTS = [0n, 1n, 2n, 3n, 4n, 7n, 8n, 15n, 16n, 31n, 32n, 62n, 63n, 64n, 65n, 100n, 200n];
/** The shifts of the machine hold a count from 0 to 63. */
const SHORT = [0n, 1n, 2n, 3n, 4n, 5n, 7n, 8n, 31n, 32n, 62n, 63n];

class Dice {
  constructor(private seed: number) {}
  next(limit: number): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor(this.seed / 0x80000000 * limit);
  }
  pick<T>(list: readonly T[]): T { return list[this.next(list.length)]!; }
  count(own: readonly bigint[]): bigint {
    const fitting = own.filter((value) => value >= 0n && value < 256n);
    return this.next(4) === 0 && fitting.length > 0 ? this.pick(fitting) : this.pick(COUNTS);
  }
  number(special: readonly bigint[], own: readonly bigint[], width: number): bigint {
    const kind = this.next(10);
    if (kind < 2 && own.length > 0) return wrap(this.pick(own), width);
    if (kind < 7) return wrap(this.pick(special), width);
    // A small number times a power of two, or just beside it.
    return wrap((BigInt(this.next(61) - 30) << BigInt(this.next(width))) + BigInt(this.next(3) - 1), width);
  }
}
const size = (sample: ReadonlyMap<string, Datum>) => [...sample.values()].reduce<number>((sum, value) => sum + (typeof value === 'bigint' ? value.toString().length + (value < 0n ? 1 : 0) + (value === 0n ? 1 : 0) : 1), 0);

export function checkRule(rule: Rule, tries: number): Verdict {
  // Numbers that stand in the rule itself are worth trying, and their neighbours.
  const own = [...`${rule.match} ${rule.condition}`.matchAll(/(?<![\w.])-?\d+/g)].flatMap(([text]) => [BigInt(text), BigInt(text) + 1n, BigInt(text) - 1n]);
  const { roots, kinds } = shapeOf(rule);
  const plan = new Plan(roots, kinds);
  const dice = new Dice(7);
  let tried = 0;
  let found: { size: number; wrong: NonNullable<Verdict['wrong']> } | undefined;
  for (let turn = 0; turn < tries; turn++) {
    const sample = new Map<string, Datum>();
    for (const leaf of plan.leaves) {
      const one = () => leaf.count ? dice.count(own) : dice.number(SPECIAL, own, leaf.width);
      sample.set(leaf.name, leaf.kind === 'flags' ? [one(), one(), 'cmp'] : mask(leaf.kind, leaf.width, one()));
    }
    for (const { name, aux, count } of plan.numbers) {
      const width = aux === 'off' ? 32 : Number(/\d+/.exec(aux)?.[0] ?? 1);
      sample.set(name, aux === 'bool' ? dice.next(2) === 1 : count ? dice.count(own) : aux === 'int8' && rule.file === 'AMD64' ? dice.pick(SHORT) : dice.number(SPECIAL, own, width));
    }
    // Conditions may ask what a leaf is, which type it has and how often it is used.
    const style = { constants: turn % 4 === 3 ? rule.file === 'AMD64' ? 'MOVQconst' : 'Const64' : undefined, unsigned: turn % 4 === 2, shared: turn % 8 === 5 };
    const func = new Func();
    const block = func.newBlock('Plain');
    const given = new Map<Value, Datum>();
    let outcome: { before: string; after: string; panic: boolean } | undefined;
    try {
      const values = plan.build(func, block, sample, given, style);
      if (rule.block) {
        block.kind = rule.op;
        setControl(block, values[0]);
        const ways = [func.newBlock('Plain'), func.newBlock('Plain')];
        for (const way of rule.op === 'Plain' ? ways.slice(1) : ways) addEdge(block, way);
        const before = next(block, given);
        if (!useBlockRule(func, rule, block) || before === undefined) continue;
        tried++;
        const after = next(block, given);
        const name = (one: Block | undefined) => one === undefined ? '?' : one === ways[0] ? 'yes' : 'no';
        if (after !== before) outcome = { before: name(before), after: name(after), panic: false };
      } else {
        const [value] = values;
        value!.uses++;
        const { width } = opByName.get(value!.op)!;
        const before = compute(value!, given);
        if (!useRule(func, rule, value!) || before === undefined) continue;
        tried++;
        const after = compute(value!, given);
        if (after === undefined || !equal(before, after, width)) outcome = { before: datumText(before), after: datumText(after), panic: false };
      }
    } catch (error) {
      if (!(error instanceof RulePanic)) throw error;
      outcome = { before: '', after: '', panic: true };
    }
    if (outcome) {
      const weight = size(sample);
      if (!found || weight < found.size) found = { size: weight, wrong: { ...outcome, given: [...sample].filter(([name]) => !/^_\d+$/.test(name)).map(([name, value]) => ({ name, value: datumText(value) })) } };
    }
  }
  return { rule, tried, wrong: found?.wrong };
}
function shapeOf(rule: Rule): { roots: readonly Pattern[]; kinds: readonly ArgKind[] } {
  if (rule.block) return { roots: controlsOf(rule), kinds: [rule.file === 'AMD64' && rule.op !== 'If' ? 'flags' : 'bool'] };
  if (!rule.ellipsis) return { roots: [patternOf(rule.file, rule.match)], kinds: ['int'] };
  const op = ops.get(`generic.${rule.op}`) ?? ops.get(`AMD64.${rule.op}`)!;
  return { roots: [{ op, number: op.aux === 'none' ? undefined : 'c', args: ['x', 'y'].slice(0, op.argLength).map((name) => ({ name, args: [] })) }], kinds: ['int'] };
}

/** Runs the function; undefined when it divides by 0. */
export function runFunc(func: Func, args: ReadonlyMap<string, bigint>): bigint | undefined {
  const known = new Map<Value, Datum>();
  let block: Block | undefined = func.entry;
  let from: Block | undefined;
  for (let steps = 0; block && steps < 1000; steps++) {
    const at: Block = block;
    const edge = from ? at.preds.findIndex((pred) => pred.block === from) : 0;
    const phis = at.values.filter((value) => value.op === 'Phi' && value.type !== 'mem').map((value) => [value, compute(value.args[edge]!, known)] as const);
    for (const [value, datum] of phis) if (datum !== undefined) known.set(value, datum);
    for (const value of at.values) {
      if (value.op === 'Arg') known.set(value, args.get(value.symbol!)!);
      else if (value.op !== 'Phi') { const datum = compute(value, known); if (datum !== undefined) known.set(value, datum); }
    }
    if (at.kind === 'Ret') return compute(at.controls[0]!.args[0]!, known) as bigint | undefined;
    from = at;
    block = next(at, known);
  }
  return undefined;
}
/** Sample arguments: special values first, then mixed ones. */
export function sampleInputs(names: readonly string[], count: number): ReadonlyMap<string, bigint>[] {
  const dice = new Dice(3);
  const simple = [7n, -7n, 1n, 0n, -1n, 100n];
  const list = Array.from({ length: count }, (_, turn) => new Map(names.map((name, index) => [name, turn < simple.length ? simple[(turn + index * 2) % simple.length]! : dice.number(SPECIAL, [], 64)])));
  const seen = new Set<string>();
  return list.filter((one) => { const key = [...one.values()].join(); return !seen.has(key) && seen.add(key); });
}
