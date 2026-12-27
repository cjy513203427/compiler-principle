import { T } from '../i18n';
import { tfAccesses, type TfAccess, type TfCache, type TfMaps } from './turboshape';
import { TF_BUILTIN, tfIsCompare, tfOperate, type TfCondition, type TfExpr, type TfFunction, type TfOperator, type TfSmi, type TfStmt, type TfValue } from './turbolang';

// Lab 94: the levels a JavaScript operator goes through in V8's optimizing compiler. The steps, the names of the nodes
// and the decisions follow TurboFan as Node 22 shows it with --trace-turbo; the code here is written for this page and is
// compared with V8's own graphs. A graph is a set of nodes plus blocks: the way through the function, and in every block
// the order of the nodes that may give up (deoptimize) or call something. All other nodes float: they belong to no block
// until the machine code is written.

/* ----------------------------------------------------------------- types */

/** What is known about a value: the integers between `lo` and `hi`, and which other kinds it may be. */
export interface TfType {
  lo?: number;
  hi?: number;
  /** Any ordinary number, not only integers. */
  fraction: boolean;
  minus: boolean;
  nan: boolean;
  text: boolean;
  truth: boolean;
  /** BigInt; the page has none, but the compiler cannot know that. */
  big: boolean;
  /** undefined; as a number it is NaN. */
  gap: boolean;
  /** null, objects and the rest. */
  other: boolean;
  /** The object around a number that a property holds; it never leaves the compiler's hands. */
  box: boolean;
}
const NOTHING: TfType = { fraction: false, minus: false, nan: false, text: false, truth: false, big: false, gap: false, other: false, box: false };
const INF = Infinity;
const SAFE = Number.MAX_SAFE_INTEGER;
export const tfRange = (lo: number, hi: number): TfType => ({ ...NOTHING, lo, hi });
const PLAIN: TfType = { ...NOTHING, lo: -INF, hi: INF, fraction: true };
const NUMBER: TfType = { ...PLAIN, minus: true, nan: true };
const NUMERIC: TfType = { ...NUMBER, big: true };
const ANY: TfType = { ...NUMERIC, text: true, truth: true, gap: true, other: true };
const GAP: TfType = { ...NOTHING, gap: true };
/** Everything that becomes a number without looking at letters. */
const PLAINER: TfType = { ...NUMBER, truth: true, gap: true };
const PRIMITIVE: TfType = { ...PLAINER, text: true };
const TEXT: TfType = { ...NOTHING, text: true };
const TRUTH: TfType = { ...NOTHING, truth: true };
const SIGNED = tfRange(-(2 ** 31), 2 ** 31 - 1);
const UNSIGNED = tfRange(0, 2 ** 32 - 1);
const ZERO = tfRange(0, 0);
const withMinus = (type: TfType): TfType => ({ ...type, minus: true });
/** With the two values that become 0 as an integer. */
const ish = (type: TfType): TfType => ({ ...type, minus: true, nan: true });
const empty = (type: TfType) => type.lo === undefined && !type.minus && !type.nan && !type.text && !type.truth && !type.big && !type.gap && !type.other && !type.box;
export function tfWithin(type: TfType, other: TfType): boolean {
  const ordinary = type.lo === undefined || (other.lo !== undefined && other.lo <= type.lo && other.hi! >= type.hi! && (!type.fraction || other.fraction));
  return ordinary && (['minus', 'nan', 'text', 'truth', 'big', 'gap', 'other', 'box'] as const).every((key) => !type[key] || other[key]);
}
function meet(a: TfType, b: TfType): TfType {
  const lo = a.lo === undefined || b.lo === undefined ? undefined : Math.max(a.lo, b.lo);
  const hi = lo === undefined ? undefined : Math.min(a.hi!, b.hi!);
  const some = lo !== undefined && lo <= hi!;
  return { lo: some ? lo : undefined, hi: some ? hi : undefined, fraction: some && a.fraction && b.fraction, minus: a.minus && b.minus, nan: a.nan && b.nan, text: a.text && b.text, truth: a.truth && b.truth, big: a.big && b.big, gap: a.gap && b.gap, other: a.other && b.other, box: a.box && b.box };
}
function join(a: TfType, b: TfType): TfType {
  const lo = a.lo === undefined ? b.lo : b.lo === undefined ? a.lo : Math.min(a.lo, b.lo);
  const hi = a.hi === undefined ? b.hi : b.hi === undefined ? a.hi : Math.max(a.hi, b.hi);
  return { lo, hi, fraction: a.fraction || b.fraction, minus: a.minus || b.minus, nan: a.nan || b.nan, text: a.text || b.text, truth: a.truth || b.truth, big: a.big || b.big, gap: a.gap || b.gap, other: a.other || b.other, box: a.box || b.box };
}
const canBeZero = (type: TfType) => type.minus || (type.lo !== undefined && type.lo <= 0 && type.hi! >= 0);
const isNumber = (type: TfType) => tfWithin(type, NUMBER);
/** What is left once a value has become a number. */
const number = (type: TfType): TfType => (isNumber(type) ? type : !tfWithin(type, PLAINER) ? NUMBER
  : [...(type.gap ? [{ ...NOTHING, nan: true }] : []), ...(type.truth ? [tfRange(0, 1)] : [])].reduce(join, { ...type, gap: false, truth: false }));

const bound = (value: number) => (Object.is(value, -0) ? '0' : String(value));
export function tfTypeText(type: TfType): string {
  if (tfWithin(ANY, type)) return T('什么都可能');
  if (tfWithin(NUMERIC, type) && !type.text && !type.truth && !type.gap && !type.other) return T('任何数字或 BigInt');
  if (tfWithin(NUMERIC, type) && !type.gap && !type.other) return T('任何数字、BigInt 或字符串');
  if (tfWithin(NUMBER, type) && isNumber(type)) return T('任何数字');
  const parts: string[] = [];
  if (type.lo !== undefined) {
    parts.push(type.fraction ? (type.lo === type.hi ? bound(type.lo) : T('普通数字')) : type.lo === type.hi ? bound(type.lo) : type.lo === -INF && type.hi === INF ? T('任何整数') : T('{#0} 到 {#1} 的整数', bound(type.lo), bound(type.hi!)));
  }
  if (type.minus) parts.push('-0');
  if (type.nan) parts.push('NaN');
  if (type.text) parts.push(T('字符串'));
  if (type.truth) parts.push(T('真假'));
  if (type.big) parts.push('BigInt');
  if (type.gap) parts.push('undefined');
  if (type.box) parts.push(T('装着数字的对象'));
  if (type.other) parts.push(T('其他'));
  return parts.length ? parts.join(T('、')) : T('不会走到这里');
}

const corners = (work: (a: number, b: number) => number, a: TfType, b: TfType) => [work(a.lo!, b.lo!), work(a.lo!, b.hi!), work(a.hi!, b.lo!), work(a.hi!, b.hi!)];
function span(values: number[]): TfType {
  const real = values.filter((value) => !Number.isNaN(value));
  if (!real.length) return { ...NOTHING, nan: true };
  // Adding 0 turns -0 into 0.
  return { ...tfRange(Math.min(...real) + 0, Math.max(...real) + 0), nan: real.length < values.length };
}
/** The part of a number that is neither -0 nor NaN, with 0 standing for -0. */
const ordinary = (type: TfType): TfType => { const joined = type.minus ? join(type, ZERO) : type; return { ...NOTHING, lo: joined.lo, hi: joined.hi, fraction: joined.fraction }; };
const infinite = (type: TfType) => type.lo === -INF || type.hi === INF;

function typeSum(left: TfType, right: TfType, minus: boolean): TfType {
  const zero = minus ? left.minus && canBeZero(right) : left.minus && right.minus;
  const [a, b] = [ordinary(left), ordinary(right)];
  let type: TfType = NOTHING;
  let nan = left.nan || right.nan;
  if (!empty(a) && !empty(b)) {
    if (!a.fraction && !b.fraction) type = span(corners(minus ? (x, y) => x - y : (x, y) => x + y, a, b));
    else {
      const other = minus ? { lo: -b.hi!, hi: -b.lo! } : b;
      if ((a.lo === -INF && other.hi === INF) || (a.hi === INF && other.lo === -INF)) nan = true;
      type = PLAIN;
    }
  }
  return { ...type, minus: zero, nan: nan || type.nan };
}
function typeProduct(left: TfType, right: TfType): TfType {
  if (empty(left) || empty(right)) return NOTHING;
  const only = (type: TfType) => type.nan && type.lo === undefined && !type.minus;
  if (only(left) || only(right)) return { ...NOTHING, nan: true };
  let nan = left.nan || right.nan || (canBeZero(left) && infinite(right)) || (canBeZero(right) && infinite(left));
  const low = (type: TfType) => type.lo ?? 0;
  let minus = left.minus || right.minus || (canBeZero(left) && low(right) < 0) || (canBeZero(right) && low(left) < 0);
  const [a, b] = [ordinary(left), ordinary(right)];
  if (a.fraction || b.fraction) return { ...PLAIN, minus: true, nan };
  const type = span(corners((x, y) => x * y, a, b));
  if (type.nan) { nan = true; minus = true; return { ...tfRange(-INF, INF), nan, minus }; }
  if (type.lo! <= 0 && type.hi! >= 0 && (a.lo! < 0 || b.lo! < 0)) minus = true;
  return { ...type, minus, nan };
}
function toInt32(type: TfType): TfType {
  if (tfWithin(type, SIGNED)) return type;
  if (tfWithin(type, ish(ZERO))) return ZERO;
  return tfWithin(type, ish(SIGNED)) ? ordinary(type) : SIGNED;
}
function toUint32(type: TfType): TfType {
  if (tfWithin(type, UNSIGNED)) return type;
  if (tfWithin(type, ish(ZERO))) return ZERO;
  return tfWithin(type, ish(UNSIGNED)) ? ordinary(type) : UNSIGNED;
}
function typeBits(operator: TfOperator, left: TfType, right: TfType): TfType {
  const [MIN, MAX] = [-(2 ** 31), 2 ** 31 - 1];
  if (operator === '>>>') {
    const [a, b] = [toUint32(left), toUint32(right)];
    let [least, most] = [b.lo!, b.hi!];
    if (most > 31) [least, most] = [0, 31];
    return tfRange(Math.floor(a.lo! / 2 ** most), Math.floor(a.hi! / 2 ** least));
  }
  const a = toInt32(left);
  if (operator === '<<' || operator === '>>') {
    const b = toUint32(right);
    let [least, most] = [b.lo!, b.hi!];
    if (most > 31) [least, most] = [0, 31];
    if (operator === '<<' && (a.hi! > MAX >> most || a.lo! < MIN >> most)) return SIGNED;
    const by = (value: number, bits: number) => (operator === '<<' ? value * 2 ** bits : Math.floor(value / 2 ** bits));
    return tfRange(Math.min(by(a.lo!, least), by(a.lo!, most)), Math.max(by(a.hi!, least), by(a.hi!, most)));
  }
  const b = toInt32(right);
  if (operator === '|') {
    let lo = a.lo! >= 0 && b.lo! >= 0 ? Math.max(a.lo!, b.lo!) : Math.min(a.lo!, b.lo!);
    let hi = MAX;
    if (b.lo === 0 && b.hi === 0) { lo = a.lo!; hi = a.hi!; }
    if (a.lo === 0 && a.hi === 0) { lo = b.lo!; hi = b.hi!; }
    if (a.hi! < 0 || b.hi! < 0) hi = Math.min(hi, -1);
    return tfRange(lo, hi);
  }
  if (operator === '&') {
    let lo = MIN;
    let hi = a.lo! >= 0 && b.lo! >= 0 ? Math.min(a.hi!, b.hi!) : Math.max(a.hi!, b.hi!);
    if (a.lo! >= 0) { lo = 0; hi = Math.min(hi, a.hi!); }
    if (b.lo! >= 0) { lo = 0; hi = Math.min(hi, b.hi!); }
    return tfRange(lo, hi);
  }
  if ((a.lo! >= 0 && b.lo! >= 0) || (a.hi! < 0 && b.hi! < 0)) return tfRange(0, MAX);
  if ((a.hi! < 0 && b.lo! >= 0) || (a.lo! >= 0 && b.hi! < 0)) return tfRange(MIN, -1);
  return SIGNED;
}
/** The type of an operator applied to numbers. */
function typeOfOperator(operator: TfOperator, left: TfType, right: TfType): TfType {
  if (operator === '+' || operator === '-') return typeSum(left, right, operator === '-');
  return operator === '*' ? typeProduct(left, right) : typeBits(operator, left, right);
}
function constantType(value: number | string): TfType {
  if (typeof value === 'string') return TEXT;
  if (Number.isNaN(value)) return { ...NOTHING, nan: true };
  if (Object.is(value, -0)) return { ...NOTHING, minus: true };
  return { ...tfRange(value, value), fraction: !Number.isInteger(value) && Number.isFinite(value) };
}

/* -------------------------------------------------------------- feedback */

/** What the interpreter has seen at one operator. */
export type TfHint = 'SignedSmall' | 'Number' | 'NumberOrOddball' | 'String' | 'Any';
const RANKS: TfHint[] = ['SignedSmall', 'Number', 'NumberOrOddball'];
export function tfJoin(a: TfHint | undefined, b: TfHint): TfHint {
  if (!a || a === b) return b;
  if (!RANKS.includes(a) || !RANKS.includes(b)) return 'Any';
  return RANKS[Math.max(RANKS.indexOf(a), RANKS.indexOf(b))];
}

/** An operator has a hint, a read of a property has the maps its inline cache holds. */
export type TfFeedback = TfHint | TfCache;
/** A value as the interpreter holds it: a number is a Smi, or it lies in a HeapNumber (`heap`) even where a Smi would do. */
export interface TfHeld { value: TfValue; heap: boolean }
export const isSmi = (value: number, smi: TfSmi) => Number.isInteger(value) && !Object.is(value, -0) && value >= -(2 ** (smi - 1)) && value < 2 ** (smi - 1);
export const tfHold = (value: TfValue, smi: TfSmi): TfHeld => ({ value, heap: typeof value === 'number' && !isSmi(value, smi) });
/** One operator in the interpreter: the result, and what is noted down about the operands. */
export function tfObserve(operator: TfOperator, smi: TfSmi, left: TfHeld, right?: TfHeld): { result: TfHeld; hint: TfHint } {
  const operands = right ? [left, right] : [left];
  const value = tfOperate(operator, left.value, right?.value);
  const texts = operands.filter((item) => typeof item.value === 'string').length;
  const odd = operands.some((item) => typeof item.value !== 'number' && typeof item.value !== 'string');
  const joined = typeof value === 'string';
  if (texts && (joined || tfIsCompare(operator))) return { result: tfHold(value, smi), hint: texts === operands.length ? 'String' : 'Any' };
  const numbers = operands.map((item) => (typeof item.value === 'number' ? item : tfHold(Number(item.value), smi)));
  const bits = /^(\||&|\^|<<|>>|>>>)$/.test(operator);
  const heap = typeof value === 'number' && (!isSmi(value, smi) || (!bits && numbers.some((item) => item.heap)));
  const hint = texts ? 'Any' : odd ? 'NumberOrOddball' : numbers.some((item) => item.heap) || (heap && !tfIsCompare(operator)) ? 'Number' : 'SignedSmall';
  return { result: { value, heap }, hint };
}

/* ----------------------------------------------------------------- graph */

/** How a value is kept in a register. */
export type TfRep = 'tagged' | 'smi' | 'pointer' | 'word32' | 'float64' | 'bit';
export type TfLevel = 'js' | 'middle' | 'machine' | 'shared';
export interface TfNode {
  id: number;
  op: string;
  inputs: number[];
  /** The operator of the program this node belongs to; undefined for the return. */
  site?: number;
  hint?: TfHint;
  /** Where the interpreter goes on, for a node that always leaves the code. */
  resume?: number;
  /** The maps a node looks for. */
  maps?: string[];
  /** Objects have been moved to one of these maps: one that still has the old map is brought up to date here, which counts as an effect. */
  migrates?: boolean;
  /** For reads: where the property comes from. */
  owner?: object;
  /** It can only be a pointer, never a small integer. */
  pointer?: boolean;
  /** Whether -0 has to be told from 0. */
  zero?: 'check' | 'dont';
  value?: number | string | boolean;
  /** Set for the constant `undefined`. */
  gap?: boolean;
  type?: TfType;
  /** A Phi belongs to a block and has one input for every way into it. */
  block?: number;
  /** How a Phi keeps its value, once that is decided. */
  rep?: TfRep;
  /** Stands in the order of the nodes that may deoptimize or call. */
  ordered?: boolean;
  /** Values the interpreter needs if it takes over after this call. */
  keeps?: number[];
}
export type TfEnd = { kind: 'goto'; to: number } | { kind: 'branch'; condition: number; yes: number; no: number } | { kind: 'return'; value: number } | { kind: 'stop' };
/** One way into a block; `side` says which way out of a branch it is. */
export interface TfEdge { block: number; side?: 'yes' | 'no' }
export interface TfBlock { id: number; from: TfEdge[]; /** Ids of the ordered nodes. */ order: number[]; end: TfEnd; /** The operators of the program that stand here. */ sites: number[] }
export interface TfGraph { nodes: Map<number, TfNode>; /** In an order in which every block comes behind those that lead to it. */ blocks: TfBlock[]; next: number; /** For the operators at which the interpreter can go on: the values it needs there. */ points: Map<number, number[]> }
export const tfCopy = (graph: TfGraph): TfGraph => ({
  ...graph,
  points: new Map([...graph.points].map(([site, ids]) => [site, [...ids]])),
  nodes: new Map([...graph.nodes].map(([id, node]) => [id, { ...node, inputs: [...node.inputs] }])),
  blocks: graph.blocks.map((block) => ({ ...block, from: block.from.map((edge) => ({ ...edge })), order: [...block.order], sites: [...block.sites], end: { ...block.end } })),
});
export const tfBlock = (graph: TfGraph, id: number) => graph.blocks.find((block) => block.id === id)!;
const homeOf = (graph: TfGraph, id: number) => graph.blocks.find((block) => block.order.includes(id));
/** Puts nodes into the order, right before another one. */
const putBefore = (graph: TfGraph, id: number, ids: number[]) => { const { order } = homeOf(graph, id)!; order.splice(order.indexOf(id), 0, ...ids); };
const setFree = (graph: TfGraph, id: number) => { for (const block of graph.blocks) block.order = block.order.filter((item) => item !== id); };
/** The value a block hands to its end. */
const endInput = (end: TfEnd) => (end.kind === 'branch' ? end.condition : end.kind === 'return' ? end.value : undefined);

const OPERATOR = Object.fromEntries(Object.entries(TF_BUILTIN).map(([operator, word]) => [word, operator])) as Record<string, TfOperator>;
/** The operator behind a node of the upper levels, for example `*` for SpeculativeNumberMultiply. */
export const tfOperatorOf = (op: string): TfOperator | undefined => OPERATOR[op.replace(/^(JS|SpeculativeSafeInteger|SpeculativeNumber|Number)/, '')];
export function tfLevel(op: string): TfLevel {
  if (/^(Parameter|NumberConstant|HeapConstant|Return|Phi|Branch|Deoptimize)$/.test(op)) return 'shared';
  if (op.startsWith('JS')) return 'js';
  if (/^(Int32|Int64|Uint32|Float64|Word32|Call$)/.test(op)) return 'machine';
  return 'middle';
}
/** Name and parameters of a node, as V8 prints them. */
export function tfLabel(node: TfNode): string {
  if (node.op === 'Parameter') return `Parameter[${node.value}]`;
  if (node.op === 'HeapConstant') return node.gap ? 'undefined' : JSON.stringify(node.value);
  if (/Constant$/.test(node.op)) return `${node.op}[${Object.is(node.value, -0) ? '-0' : node.value}]`;
  if (node.op === 'Call' || node.op === 'Deoptimize') return `${node.op}[${node.value}]`;
  if (/^(JSLoadNamed|LoadField)$/.test(node.op)) return `${node.op}[${node.value}]`;
  if (node.maps) return `${node.op}[${node.maps.join(', ')}]`;
  if (node.op === 'Phi') return node.rep ? `Phi[${node.rep}]` : 'Phi';
  const details = [...(node.hint && node.op !== 'JSAdd' && !node.op.startsWith('JS') ? [node.hint] : []), ...(node.zero ? [node.zero === 'check' ? 'check-for-minus-zero' : 'dont-check-for-minus-zero'] : [])];
  return node.op + (details.length ? `[${details.join(', ')}]` : '');
}

type Env = Map<string, number>;
/** A way that is still looking for the block it leads to, with the values the names have on it. */
interface Arrival extends TfEdge { env: Env; turn: number; /** The operator at which the interpreter can go on from here. */ at?: number }
type Label = Arrival[];
/** The name under which a way carries the value of `condition ? value : value`. */
const CHOSEN = '?';
/** What V8 calls the reason when an operator has never run. */
export const TF_UNSEEN = { binary: 'Insufficient type feedback for binary operation', unary: 'Insufficient type feedback for unary operation', compare: 'Insufficient type feedback for compare operation', load: 'Insufficient type feedback for generic named access' };
class Builder {
  graph: TfGraph = { nodes: new Map(), blocks: [], next: 0, points: new Map() };
  private open?: Arrival;
  private waiting: Label = [];
  private turn = 0;
  private constants = new Map<string, number>();
  constructor(env: Env) { this.open = { block: this.block([]).id, env, turn: 0 }; }

  add(op: string, inputs: number[] = [], more: Partial<TfNode> = {}): number {
    const id = this.graph.next++;
    this.graph.nodes.set(id, { id, op, inputs, ...more });
    if (more.ordered) this.here!.order.push(id);
    return id;
  }
  constant(value: number | string) {
    const key = `${typeof value} ${Object.is(value, -0) ? '-0' : value}`;
    if (!this.constants.has(key)) this.constants.set(key, this.add(typeof value === 'string' ? 'HeapConstant' : 'NumberConstant', [], { value }));
    return this.constants.get(key)!;
  }
  private block(from: TfEdge[]): TfBlock { const made: TfBlock = { id: this.graph.blocks.length, from, order: [], sites: [], end: { kind: 'stop' } }; this.graph.blocks.push(made); return made; }
  get here() { return this.open && tfBlock(this.graph, this.open.block); }
  get env() { return this.open!.env; }

  /** Everything that puts something into the code comes through here: the ways that lead to this place meet now. */
  enter(): boolean {
    const landed = this.waiting.length > 0;
    const ways = [...this.waiting.sort((a, b) => a.turn - b.turn), ...(this.open ? [this.open] : [])];
    this.waiting = [];
    if (!ways.length) return false;
    const at = landed ? undefined : ways[0].at;
    if (ways.length === 1 && !ways[0].side) { this.open = { ...ways[0], at }; return true; }
    const made = this.block(ways.map(({ block, side }) => ({ block, ...(side ? { side } : {}) })));
    for (const way of ways) {
      const from = tfBlock(this.graph, way.block);
      if (way.side) (from.end as { yes: number })[way.side as 'yes'] = made.id; else from.end = { kind: 'goto', to: made.id };
    }
    const env: Env = new Map();
    for (const [name, first] of ways[0].env) {
      const values = ways.map((way) => way.env.get(name));
      if (values.some((value) => value === undefined)) continue;
      env.set(name, values.every((value) => value === first) ? first : this.add('Phi', values as number[], { block: made.id }));
    }
    this.open = { block: made.id, env, turn: 0, at };
    return true;
  }
  /** An operator of the program starts here. The interpreter can go on at the last one before which nothing was
   * written down as done: after a call, and where a jump lands, that is this one. */
  site(site: number, needed: () => number[]): number {
    this.here!.sites.push(site);
    if (this.open!.at === undefined) { this.open!.at = site; this.graph.points.set(site, needed()); }
    return this.open!.at;
  }
  wrote() { this.open!.at = undefined; }
  bind(label: Label) { this.waiting.push(...label); }
  private go(label: Label, side?: 'yes' | 'no') { label.push({ ...this.open!, env: new Map(this.open!.env), side, turn: this.turn++ }); }
  jump(label: Label) { if (!this.enter()) return; this.go(label); this.open = undefined; }
  branch(condition: number, yes: Label, no: Label, next: 'yes' | 'no') {
    this.here!.end = { kind: 'branch', condition, yes: -1, no: -1 };
    if (next === 'yes') this.go(no, 'no'); else this.go(yes, 'yes');
    this.open = { ...this.open!, env: new Map(this.open!.env), side: next };
  }
  finish(end: TfEnd) { this.here!.end = end; this.open = undefined; }
}
// V8 has bytecodes for an operator with a small number on the right, so `5 * a` becomes `a * 5`; not at the beginning of
// a chain such as `5 * a * b`, which its parser keeps as one piece.
type Operator = TfExpr & { kind: 'operator' };
const chains = (expr: Operator) => (item: TfExpr) => item === expr.args[0] && item.kind === 'operator' && item.operator === expr.operator;
function argsInOrder(expr: Operator, chained: boolean): TfExpr[] {
  const [first] = expr.args;
  const turn = !chained && /^[*|&^]$/.test(expr.operator) && first.kind === 'constant' && typeof first.value === 'number' && isSmi(first.value, 31);
  return turn ? [...expr.args].reverse() : expr.args;
}
/** For every operator the names that are still read after it starts, on some way. */
function namesNeeded(fn: TfFunction): Map<number, Set<string>> {
  const needed = new Map<number, Set<string>>();
  type Names = Set<string>;
  const expression = (expr: TfExpr, after: Names, chained = false): Names => {
    switch (expr.kind) {
      case 'constant': return after;
      case 'name': return new Set([...after, expr.name]);
      case 'load': needed.set(expr.site, new Set([...after, expr.object])); return needed.get(expr.site)!;
      case 'choice': return condition(expr.condition, expression(expr.yes, after), expression(expr.no, after));
      case 'operator': {
        needed.set(expr.site, after);
        const args = argsInOrder(expr, chained);
        return args.reduceRight((names, item) => expression(item, names, args[0] === expr.args[0] && chains(expr)(item)), after);
      }
    }
  };
  const condition = (item: TfCondition, yes: Names, no: Names): Names => {
    switch (item.kind) {
      case 'test': return expression(item.value, new Set([...yes, ...no]));
      case 'not': return condition(item.operand, no, yes);
      case 'and': return condition(item.left, condition(item.right, yes, no), no);
      case 'or': return condition(item.left, yes, condition(item.right, yes, no));
    }
  };
  const statements = (list: TfStmt[], after: Names): Names => list.reduceRight((names, item) => {
    if (item.kind === 'return') return expression(item.value, new Set());
    if (item.kind === 'assign') return expression(item.value, new Set([...names].filter((name) => name !== item.name)));
    return condition(item.condition, statements(item.then, names), statements(item.otherwise ?? [], names));
  }, after);
  statements(fn.body, new Set());
  return needed;
}
/** Step 1: the operators become nodes; the feedback decides which. */
export function tfBuild(fn: TfFunction, hints: (TfFeedback | undefined)[]): TfGraph {
  const env: Env = new Map();
  const make = new Builder(env);
  fn.params.forEach((name, index) => env.set(name, make.add('Parameter', [], { value: index + 1 })));
  /** An operator that never ran says nothing about its operands: the code ends here, and the interpreter goes on. */
  const unseen = (site: number, resume: number, reason: string) => { make.add('Deoptimize', [], { site, resume, value: reason, keeps: make.graph.points.get(resume), ordered: true }); make.finish({ kind: 'stop' }); return -1; };
  const names = namesNeeded(fn);
  /** Values computed for an operator that still waits for its other side. */
  const pending: number[] = [];
  const point = (site: number, inputs: number[] = []) => make.site(site, () => [...new Set([...[...names.get(site)!].map((name) => make.env.get(name)!), ...pending, ...inputs])]);
  const expression = (expr: TfExpr, chained = false): number => {
    switch (expr.kind) {
      case 'constant': return make.enter() ? make.constant(expr.value) : -1;
      case 'name': return make.enter() ? make.env.get(expr.name)! : -1;
      case 'load': {
        if (!make.enter()) return -1;
        const at = point(expr.site);
        if (!hints[expr.site]) return unseen(expr.site, at, TF_UNSEEN.load);
        const id = make.add('JSLoadNamed', [make.env.get(expr.object)!], { site: expr.site, value: expr.field, ordered: true });
        make.wrote();
        return id;
      }
      case 'choice': {
        const [yes, no, done]: Label[] = [[], [], []];
        condition(expr.condition, yes, no, 'yes');
        for (const [label, value] of [[yes, expr.yes], [no, expr.no]] as const) {
          make.bind(label);
          const id = expression(value);
          if (make.enter()) make.env.set(CHOSEN, id);
          if (label === yes) make.jump(done);
        }
        make.bind(done);
        return make.enter() ? make.env.get(CHOSEN)! : -1;
      }
    }
    const args = argsInOrder(expr, chained);
    const inputs = args.map((item) => { const id = expression(item, args[0] === expr.args[0] && chains(expr)(item)); pending.push(id); return id; });
    pending.splice(pending.length - inputs.length);
    if (!make.enter()) return -1;
    const { site, operator } = expr;
    const at = point(site, inputs);
    const hint = hints[site] as TfHint | undefined;
    if (!hint) return unseen(site, at, TF_UNSEEN[operator === 'neg' ? 'unary' : tfIsCompare(operator) ? 'compare' : 'binary']);
    const more = { site, hint, ordered: true };
    const word = TF_BUILTIN[operator];
    // For a comparison V8 does not speculate on true, null and undefined.
    if (hint === 'Any' || hint === 'String' || (hint === 'NumberOrOddball' && tfIsCompare(operator))) {
      const id = make.add(`JS${word}`, inputs, more);
      make.wrote();
      return id;
    }
    if (operator === 'neg') return make.add('SpeculativeNumberMultiply', [inputs[0], make.constant(-1)], more);
    if (tfIsCompare(operator)) {
      const swap = operator[0] === '>';
      return make.add(`SpeculativeNumberLessThan${operator.length > 1 ? 'OrEqual' : ''}`, swap ? inputs.reverse() : inputs, more);
    }
    if ((operator === '+' || operator === '-') && hint === 'SignedSmall') return make.add(`SpeculativeSafeInteger${word}`, inputs, more);
    return make.add(`SpeculativeNumber${word}`, inputs, more);
  };
  /** Conditions are jumps, as in the bytecode: `next` says which way goes on without one. */
  const condition = (item: TfCondition, yes: Label, no: Label, next: 'yes' | 'no') => {
    if (item.kind === 'not') { condition(item.operand, no, yes, next === 'yes' ? 'no' : 'yes'); return; }
    if (item.kind === 'test') {
      const value = expression(item.value);
      if (!make.enter()) return;
      make.branch(item.value.kind === 'operator' ? value : make.add('ToBoolean', [value]), yes, no, next);
      return;
    }
    const right: Label = [];
    if (item.kind === 'and') condition(item.left, right, no, 'yes'); else condition(item.left, yes, right, 'no');
    make.bind(right);
    condition(item.right, yes, no, next);
  };
  const statements = (list: TfStmt[]) => {
    for (const item of list) {
      if (item.kind === 'if') {
        const [yes, no, done]: Label[] = [[], [], []];
        condition(item.condition, yes, no, 'yes');
        make.bind(yes);
        statements(item.then);
        if (item.otherwise) make.jump(done);
        make.bind(no);
        if (item.otherwise) statements(item.otherwise);
        make.bind(done);
        continue;
      }
      const value = expression(item.value);
      if (!make.enter()) continue;
      if (item.kind === 'assign') make.env.set(item.name, value); else make.finish({ kind: 'return', value });
    }
  };
  statements(fn.body);
  // A call may change anything, so the state after it is written down: everything computed before it and used after it.
  const graph = tfTrim(make.graph);
  shorten(graph);
  const later = new Map<number, Set<number>>();
  for (const block of [...graph.blocks].reverse()) {
    const needed = new Set(tfNext(block).flatMap((id) => [...later.get(id)!]));
    const value = endInput(block.end);
    if (value !== undefined) needed.add(value);
    for (const id of [...block.order].reverse()) {
      const node = graph.nodes.get(id)!;
      needed.delete(id);
      if (node.op.startsWith('JS')) node.keeps = [...needed].filter((item) => graph.nodes.get(item)!.ordered).sort((a, b) => a - b);
      node.inputs.forEach((item) => needed.add(item));
    }
    for (const node of graph.nodes.values()) if (node.op === 'Phi' && node.block === block.id) { needed.delete(node.id); node.inputs.forEach((item) => needed.add(item)); }
    later.set(block.id, needed);
  }
  return graph;
}
/** The blocks a block leads to. */
export const tfNext = ({ end }: TfBlock): number[] => (end.kind === 'goto' ? [end.to] : end.kind === 'branch' ? (end.yes === end.no ? [end.yes] : [end.yes, end.no]) : []);
/** What an end or an ordered node needs; with `frames` also what only the interpreter needs if a check fails. */
function tfUsed(graph: TfGraph, frames: boolean): Set<number> {
  const used = new Set<number>();
  const visit = (id: number) => { const node = graph.nodes.get(id); if (!node || used.has(id)) return; used.add(id); node.inputs.forEach(visit); };
  for (const block of graph.blocks) {
    block.order.forEach(visit);
    const value = endInput(block.end);
    if (value !== undefined) visit(value);
  }
  if (frames) for (const site of tfResume(graph).points) graph.points.get(site)?.forEach(visit);
  return used;
}
/** Drops what nobody needs. */
export function tfTrim(graph: TfGraph, frames = true): TfGraph {
  const used = tfUsed(graph, frames);
  for (const [id, node] of graph.nodes) if (!used.has(id) && node.op !== 'Parameter') graph.nodes.delete(id);
  return graph;
}
export interface TfScheduled { block: TfBlock; nodes: TfNode[] }
/** The nodes of every block in an order in which they can run. A node that floats goes to the last block that is on every
 * way to its users: early enough for all of them, and not computed where nobody asks for it. */
export function tfSchedule(graph: TfGraph): TfScheduled[] {
  const { nodes, blocks } = graph;
  const place = new Map(blocks.map((block, index) => [block.id, index]));
  const above = new Map<number, number>();
  /** The last block that is on every way to both. */
  const shared = (a: number, b: number) => { while (a !== b) if (place.get(a)! > place.get(b)!) a = above.get(a)!; else b = above.get(b)!; return a; };
  for (const { id, from } of blocks) if (from.length) above.set(id, from.map((edge) => edge.block).reduce(shared));
  const home = new Map<number, number>();
  const uses = new Map<number, number[]>();
  const use = (id: number, block: number) => uses.set(id, [...(uses.get(id) ?? []), block]);
  const order = tfSequence(graph);
  for (const { order: list, end, id } of blocks) {
    list.forEach((item) => home.set(item, id));
    const value = endInput(end);
    if (value !== undefined) use(value, id);
  }
  for (const node of [...order].reverse()) {
    if (node.op === 'Parameter') home.set(node.id, blocks[0].id);
    else if (node.op === 'Phi') home.set(node.id, node.block!);
    else if (!home.has(node.id)) home.set(node.id, (uses.get(node.id) ?? [blocks[0].id]).reduce(shared));
    node.inputs.forEach((id, index) => use(id, node.op === 'Phi' ? tfBlock(graph, node.block!).from[index].block : home.get(node.id)!));
  }
  const done = new Set<number>();
  return blocks.map((block): TfScheduled => {
    const list: TfNode[] = [];
    const visit = (id: number) => {
      if (done.has(id) || home.get(id) !== block.id) return;
      done.add(id);
      const node = nodes.get(id)!;
      if (node.op !== 'Phi') node.inputs.forEach(visit);
      list.push(node);
    };
    for (const node of order) if ((node.op === 'Parameter' || node.op === 'Phi')) visit(node.id);
    block.order.forEach(visit);
    const value = endInput(block.end);
    if (value !== undefined) visit(value);
    // What is left belongs here only because users in several later blocks need it.
    for (const node of order) visit(node.id);
    return { block, nodes: list };
  });
}
/** All nodes, each behind its inputs, and an ordered node behind those that run before it. */
export function tfSequence(graph: TfGraph, frames = false): TfNode[] {
  const used = tfUsed(graph, frames);
  const done = new Set<number>();
  const list: TfNode[] = [];
  const visit = (id: number) => {
    if (done.has(id)) return;
    done.add(id);
    const node = graph.nodes.get(id)!;
    node.inputs.forEach(visit);
    list.push(node);
  };
  for (const node of graph.nodes.values()) if (node.op === 'Parameter') visit(node.id);
  for (const block of graph.blocks) {
    for (const node of graph.nodes.values()) if (node.op === 'Phi' && node.block === block.id && used.has(node.id)) visit(node.id);
    block.order.forEach(visit);
    const value = endInput(block.end);
    if (value !== undefined) visit(value);
  }
  if (frames) used.forEach(visit);
  return list;
}
/* ------------------------------------------------------------ properties */

/** Step 2, for a function that reads properties: the maps in the feedback turn a read into a check and a plain load. */
export interface TfRead { site: number; field: string; /** Empty where the inline cache has given up. */ ways: TfAccess[]; /** Every map it has seen is out of use. */ lost?: boolean }
/** The maps that a check on the way to this place has let through; not where ways meet. */
function tfPassed(graph: TfGraph, at: TfBlock, object: number): string[] | undefined {
  for (let block: TfBlock | undefined = at; block;) {
    const check = [...block.order].reverse().map((id) => graph.nodes.get(id)!).find((node) => node.op === 'CheckMaps' && node.inputs[0] === object);
    if (check) return check.maps;
    block = block.from.length === 1 ? tfBlock(graph, block.from[0].block) : undefined;
  }
  return undefined;
}
export function tfSpecialize(given: TfGraph, hints: (TfFeedback | undefined)[], maps: TfMaps): { graph: TfGraph; reads: TfRead[] } {
  const graph = tfCopy(given);
  const reads: TfRead[] = [];
  const add = (block: TfBlock, op: string, inputs: number[], more: Partial<TfNode>) => {
    const id = graph.next++;
    graph.nodes.set(id, { id, op, inputs, ordered: true, ...more });
    block.order.push(id);
    return id;
  };
  let fresh = Math.max(...graph.blocks.map((block) => block.id)) + 1;
  /** The maps in the order in which the compiler came across them. */
  const order: string[] = [];
  for (const node of [...graph.nodes.values()]) {
    if (node.op !== 'JSLoadNamed') continue;
    const site = node.site!;
    const field = node.value as string;
    const cache = hints[site] as TfCache;
    const [object] = node.inputs;
    const block = homeOf(graph, node.id);
    if (!block) continue;
    const seen = cache.maps.flatMap((id) => maps.current(id)?.id ?? []);
    for (const id of seen) if (!order.includes(id)) order.push(id);
    const passed = tfPassed(graph, block, object);
    const ways = cache.many ? [] : tfAccesses(passed ? order.filter((id) => passed.includes(id)) : seen, field, maps);
    if (!cache.many && !seen.length) {
      // As good as no feedback at all.
      const resume = tfResume(graph).resume.get(site)!;
      reads.push({ site, field, ways: [], lost: true });
      block.order.splice(block.order.indexOf(node.id));
      add(block, 'Deoptimize', [], { site, resume, value: TF_UNSEEN.load, keeps: graph.points.get(resume) });
      cut(graph, block);
      block.end = { kind: 'stop' };
      settle(graph);
      continue;
    }
    reads.push({ site, field, ways });
    if (!ways.length) continue;
    const rest = block.order.splice(block.order.indexOf(node.id)).slice(1);
    const load = (into: TfBlock, way: TfAccess): number => {
      if (way.index === undefined) { const id = graph.next++; graph.nodes.set(id, { id, op: 'HeapConstant', inputs: [], gap: true }); return id; }
      const type = way.rep === 'Smi' ? tfRange(-(2 ** (maps.smi - 1)), 2 ** (maps.smi - 1) - 1) : way.rep === 'Double' ? { ...NOTHING, box: true } : ANY;
      const id = add(into, 'LoadField', [object], { site, value: field, type, owner: way.owner, pointer: way.rep === 'HeapObject' });
      return way.rep === 'Double' ? add(into, 'LoadField', [id], { site, value: BOXED, type: NUMBER, owner: way.owner }) : id;
    };
    const { end } = block;
    const later = block.sites.splice(block.sites.indexOf(site) + 1);
    const more: TfBlock[] = [];
    const make = (from: TfEdge[]): TfBlock => { const made: TfBlock = { id: fresh++, from, order: [], sites: [], end: { kind: 'stop' } }; more.push(made); return made; };
    let here = block;
    const found: { block: TfBlock; value: number }[] = [];
    ways.forEach((way, index) => {
      if (index === ways.length - 1) { add(here, 'CheckMaps', [object], { site, maps: way.maps, migrates: ways.some((item) => item.maps.some((id) => maps.get(id).target)) }); found.push({ block: here, value: load(here, way) }); return; }
      const condition = add(here, 'CompareMaps', [object], { site, maps: way.maps });
      const [yes, no] = [make([{ block: here.id, side: 'yes' }]), make([{ block: here.id, side: 'no' }])];
      here.end = { kind: 'branch', condition, yes: yes.id, no: no.id };
      found.push({ block: yes, value: load(yes, way) });
      here = no;
    });
    let value = found[0].value;
    let last = here;
    if (found.length > 1) {
      last = make(found.map((item) => ({ block: item.block.id })));
      for (const item of found) item.block.end = { kind: 'goto', to: last.id };
      value = graph.next++;
      graph.nodes.set(value, { id: value, op: 'Phi', inputs: found.map((item) => item.value), block: last.id });
      for (const id of new Set(tfNext({ ...block, end }))) for (const edge of tfBlock(graph, id).from) if (edge.block === block.id) edge.block = last.id;
      graph.blocks.splice(graph.blocks.indexOf(block) + 1, 0, ...more);
    }
    last.order.push(...rest);
    last.sites.push(...later);
    last.end = end;
    replace(graph, node.id, value);
    graph.nodes.delete(node.id);
  }
  return { graph: tfTrim(graph), reads };
}
/** The number inside the box of a property. */
const BOXED = 'HeapNumber.value';
/** A property that is known already is not read again, and maps that are known are not checked again. */
function forget(graph: TfGraph): TfMerge[] {
  interface State { maps: Map<number, string>; fields: Map<string, number> }
  const merged: TfMerge[] = [];
  const states = new Map<number, State>();
  const both = <Key, Item>(list: Map<Key, Item>[]) => new Map([...(list[0] ?? [])].filter(([key, item]) => list.every((other) => other.get(key) === item)));
  for (const block of graph.blocks) {
    const ways = block.from.map(({ block: id, side }): State => {
      const state = states.get(id)!;
      const { end } = tfBlock(graph, id);
      const test = side === 'yes' && end.kind === 'branch' ? graph.nodes.get(end.condition)! : undefined;
      return test?.op === 'CompareMaps' ? { ...state, maps: new Map(state.maps).set(test.inputs[0], [...test.maps!].sort().join()) } : state;
    });
    const state: State = { maps: both(ways.map((way) => way.maps)), fields: both(ways.map((way) => way.fields)) };
    states.set(block.id, state);
    for (const id of [...block.order]) {
      const node = graph.nodes.get(id)!;
      const [object] = node.inputs;
      const drop = (kept: number) => { setFree(graph, id); graph.nodes.delete(id); merged.push({ kept, gone: node }); };
      if (node.op.startsWith('JS') || node.op === 'Call') state.maps.clear();
      if (node.op === 'CheckMaps' || node.op === 'CompareMaps') {
        const known = state.maps.get(object)?.split(',');
        if (known?.every((map) => node.maps!.includes(map))) {
          if (node.op === 'CheckMaps') drop(object); else { setFree(graph, id); Object.assign(node, { op: 'HeapConstant', inputs: [], value: true, maps: undefined, ordered: undefined }); }
        } else if (node.op === 'CheckMaps') state.maps.set(object, [...node.maps!].sort().join());
      }
      if (node.op === 'LoadField') {
        const key = `${object} ${node.value}`;
        const kept = state.fields.get(key);
        if (kept === undefined || graph.nodes.get(kept)!.owner !== node.owner) state.fields.set(key, id); else { replace(graph, id, kept); drop(kept); }
      }
    }
  }
  return merged;
}

/* ---------------------------------------------------------- control flow */

/** What happened to the ways through the function, in words. */
export type TfTidy = 'returns' | 'empty' | 'known' | 'again' | 'same' | 'through';
const phisOf = (graph: TfGraph, block: number) => [...graph.nodes.values()].filter((node) => node.op === 'Phi' && node.block === block);
function removeEdge(graph: TfGraph, to: number, gone: (edge: TfEdge) => boolean) {
  const block = tfBlock(graph, to);
  const index = block.from.findIndex(gone);
  block.from.splice(index, 1);
  for (const phi of phisOf(graph, to)) phi.inputs.splice(index, 1);
}
/** No way leads out of the block any longer. */
function cut(graph: TfGraph, { id, end }: TfBlock) {
  if (end.kind === 'goto') removeEdge(graph, end.to, (edge) => edge.block === id);
  if (end.kind === 'branch') { removeEdge(graph, end.yes, (edge) => edge.block === id && edge.side === 'yes'); removeEdge(graph, end.no, (edge) => edge.block === id && edge.side === 'no'); }
}
/** An arm in which nothing is left is only an edge. */
function shorten(graph: TfGraph) {
  for (const block of [...graph.blocks]) {
    if (block.order.length || block.end.kind !== 'goto' || block.from.length !== 1 || !block.from[0].side) continue;
    const [{ block: id, side }] = block.from;
    const to = block.end.to;
    (tfBlock(graph, id).end as { yes: number })[side as 'yes'] = to;
    Object.assign(tfBlock(graph, to).from.find((edge) => edge.block === block.id)!, { block: id, side });
    graph.blocks.splice(graph.blocks.indexOf(block), 1);
  }
}
/** Drops blocks no way leads to, and joins a block with the only one that jumps to it. */
function settle(graph: TfGraph) {
  for (let again = true; again;) {
    again = false;
    for (const block of [...graph.blocks]) {
      if (block !== graph.blocks[0] && !block.from.length) {
        graph.blocks.splice(graph.blocks.indexOf(block), 1);
        cut(graph, block);
        again = true;
        break;
      }
      for (const phi of phisOf(graph, block.id)) if (phi.inputs.every((id) => id === phi.inputs[0])) { const [only] = phi.inputs; graph.nodes.delete(phi.id); replace(graph, phi.id, only); again = true; }
      if (block.end.kind !== 'goto') continue;
      const next = tfBlock(graph, block.end.to);
      if (next.from.length !== 1) continue;
      for (const phi of phisOf(graph, next.id)) { graph.nodes.delete(phi.id); replace(graph, phi.id, phi.inputs[0]); }
      block.order.push(...next.order);
      block.sites.push(...next.sites);
      block.end = next.end;
      for (const id of new Set(tfNext(next))) for (const edge of tfBlock(graph, id).from) if (edge.block === next.id) edge.block = block.id;
      graph.blocks.splice(graph.blocks.indexOf(next), 1);
      again = true;
      break;
    }
  }
  shorten(graph);
  return tfTrim(graph);
}
/** What V8 does at any time: a branch whose two ways do the same thing is no branch, and a block that only returns what
 * was chosen before is copied to the ends of the ways that lead to it. */
function tidy(graph: TfGraph): TfTidy[] {
  const done: TfTidy[] = [];
  settle(graph);
  for (let again = true; again;) {
    again = false;
    for (const block of graph.blocks) {
      const phis = phisOf(graph, block.id);
      if (block.from.length === 2 && !phis.length && block.from[0].block === block.from[1].block) {
        const from = tfBlock(graph, block.from[0].block);
        from.end = { kind: 'goto', to: block.id };
        block.from = [{ block: from.id }];
        done.push('empty');
        again = true;
      } else if (block.end.kind === 'return' && block.from.length > 1 && !block.order.length && phis.length === 1 && phis[0].id === block.end.value) {
        block.from.forEach(({ block: id, side }, index) => {
          const from = tfBlock(graph, id);
          const end: TfEnd = { kind: 'return', value: phis[0].inputs[index] };
          if (!side) { from.end = end; return; }
          // The way out of a branch has no block of its own yet.
          const made: TfBlock = { id: Math.max(...graph.blocks.map((item) => item.id)) + 1, from: [{ block: id, side }], order: [], sites: [], end };
          (from.end as { yes: number })[side as 'yes'] = made.id;
          graph.blocks.push(made);
        });
        graph.blocks.splice(graph.blocks.indexOf(block), 1);
        done.push('returns');
        again = true;
      }
      if (again) break;
    }
    settle(graph);
  }
  return done;
}
/** A block that only asks again what is certain on each of the two ways into it is left out: each way goes on to where it would go anyway. */
function through(graph: TfGraph): TfTidy[] {
  const done: TfTidy[] = [];
  for (let again = true; again;) {
    again = false;
    settle(graph);
    for (const block of graph.blocks) {
      const { end, from } = block;
      const [phi, ...more] = phisOf(graph, block.id);
      if (end.kind !== 'branch' || from.length !== 2 || from[0].block !== from[1].block || block.order.length || more.length || phi?.id !== end.condition) continue;
      const answers = phi.inputs.map((id) => graph.nodes.get(id)!.value);
      if (answers.some((answer) => typeof answer !== 'boolean') || answers[0] === answers[1]) continue;
      if ([...graph.nodes.values()].some((node) => node.inputs.includes(phi.id))) continue;
      from.forEach((edge, index) => {
        const side = answers[index] ? 'yes' : 'no';
        const before = tfBlock(graph, edge.block).end;
        if (edge.side) (before as { yes: number })[edge.side as 'yes'] = end[side]; else (before as { to: number }).to = end[side];
        const next = tfBlock(graph, end[side]).from;
        next[next.findIndex((item) => item.block === block.id && item.side === side)] = edge;
      });
      graph.blocks.splice(graph.blocks.indexOf(block), 1);
      graph.nodes.delete(phi.id);
      done.push('through');
      again = true;
      break;
    }
  }
  return done;
}
/** Which way a branch goes when that is known, from a constant or from an earlier branch on the same value. */
function decide(graph: TfGraph, constants = false): TfTidy[] {
  const done: TfTidy[] = [];
  for (let again = true; again;) {
    again = false;
    const known = new Map<number, Map<number, boolean>>();
    const along = ({ block, side }: TfEdge) => {
      const facts = new Map(known.get(block));
      const { end } = tfBlock(graph, block);
      if (side && end.kind === 'branch') facts.set(end.condition, side === 'yes');
      return facts;
    };
    for (const block of graph.blocks) {
      const ways = block.from.map(along);
      const facts = new Map([...(ways[0] ?? [])].filter(([id, truth]) => ways.every((way) => way.get(id) === truth)));
      known.set(block.id, facts);
      const { end } = block;
      if (end.kind !== 'branch') continue;
      const { value } = graph.nodes.get(end.condition)!;
      const truth = typeof value === 'boolean' ? value : constants ? undefined : facts.get(end.condition);
      if (truth !== undefined) {
        removeEdge(graph, truth ? end.no : end.yes, (edge) => edge.block === block.id && edge.side === (truth ? 'no' : 'yes'));
        const to = truth ? end.yes : end.no;
        const edge = tfBlock(graph, to).from.find((item) => item.block === block.id && item.side === (truth ? 'yes' : 'no'))!;
        delete edge.side;
        block.end = { kind: 'goto', to };
        done.push(typeof value === 'boolean' ? 'same' : 'known');
        settle(graph);
        again = true;
        break;
      }
      // Every way into this block has asked the same question: the answer comes with the way.
      if (!constants && ways.length > 1 && ways.every((way) => way.has(end.condition))) {
        const ids = ways.map((way) => { const id = graph.next++; graph.nodes.set(id, { id, op: 'HeapConstant', inputs: [], value: way.get(end.condition), type: TRUTH }); return id; });
        const id = graph.next++;
        graph.nodes.set(id, { id, op: 'Phi', inputs: ids, block: block.id, type: TRUTH });
        end.condition = id;
        done.push('again');
      }
    }
  }
  return done;
}

/** Step 2: types from the inputs to the result. */
function typeOfNode(node: TfNode, type: (id: number) => TfType): TfType {
  const operator = tfOperatorOf(node.op);
  if (node.op === 'Parameter') return ANY;
  if (node.op === 'LoadField') return node.type!;
  if (node.op === 'JSLoadNamed') return ANY;
  if (node.gap) return GAP;
  if (typeof node.value === 'boolean') return TRUTH;
  if (/Constant$/.test(node.op)) return constantType(node.value!);
  if (node.op === 'Phi') return node.inputs.map(type).reduce(join);
  if (operator && node.op.startsWith('JS')) {
    if (tfIsCompare(operator)) return TRUTH;
    const inputs = node.inputs.map(type).map((item) => (operator !== '+' && tfWithin(item, PRIMITIVE) ? number(item) : item));
    if (operator === '+') {
      if (inputs.some((item) => tfWithin(item, TEXT))) return TEXT;
      if (inputs.some((item) => item.text || item.other)) return { ...NUMERIC, text: true };
      return inputs.every(isNumber) ? typeOfOperator(operator, inputs[0], inputs[1]) : NUMERIC;
    }
    if (inputs.every(isNumber)) return operator === 'neg' ? typeProduct(inputs[0], constantType(-1)) : typeOfOperator(operator, inputs[0], inputs[1]);
    // `>>>` does not exist for BigInt; otherwise V8 decides by the left side alone.
    return operator === '>>>' ? typeBits(operator, number(inputs[0]), number(inputs[1])) : isNumber(inputs[0]) ? NUMBER : NUMERIC;
  }
  if (operator) {
    if (tfIsCompare(operator)) return TRUTH;
    const [a, b] = node.inputs.map((id) => number(node.op.startsWith('Speculative') ? { ...type(id), text: false } : type(id)));
    const made = typeOfOperator(operator, a, b);
    return node.op.startsWith('SpeculativeSafeInteger') ? meet(made, withMinus(tfRange(-SAFE, SAFE))) : made;
  }
  switch (node.op) {
    case 'CheckString':
    case 'StringConcat':
    case 'NumberToString':
    case 'Call': return TEXT;
    case 'StringLength': return tfRange(0, TF_LONGEST);
    case 'PlainPrimitiveToNumber': return number(type(node.inputs[0]));
    case 'NumberToInt32': return SIGNED;
    case 'NumberToUint32': return UNSIGNED;
    case 'CheckBounds': return meet(type(node.inputs[0]), tfRange(0, TF_LONGEST));
    default: return TRUTH;
  }
}
/** Longest string in V8, in characters. */
export const TF_LONGEST = 2 ** 29 - 24;

export interface TfRewrite { node: number; before: string; why: string }
/** A number whose type leaves only one value is a constant, and so is its text. */
function fold(node: TfNode): boolean {
  if (!/^(Number(Add|Subtract|Multiply|Bitwise|Shift|ToU?[Ii]nt32)|PlainPrimitiveToNumber)/.test(node.op)) return false;
  const { lo, hi, minus, nan, fraction } = node.type!;
  const value = lo === undefined ? (minus !== nan ? (nan ? NaN : -0) : undefined) : lo === hi && !minus && !nan && !fraction ? lo : undefined;
  if (value === undefined) return false;
  Object.assign(node, { op: 'NumberConstant', inputs: [], value });
  return true;
}
/** Steps 2 and 3: types, and every operator whose inputs are known well enough moves down one level. */
export function tfTyped(given: TfGraph): { graph: TfGraph; rewrites: TfRewrite[]; merged: TfMerge[]; tidied: TfTidy[] } {
  const graph = tfCopy(given);
  const shown = tfUsed(graph, false);
  const start = graph.next;
  const tidied = tidy(graph);
  const rewrites: TfRewrite[] = [];
  const type = (id: number) => graph.nodes.get(id)!.type!;
  const make = (op: string, inputs: number[], more: Partial<TfNode> = {}) => {
    const node: TfNode = { id: graph.next++, op, inputs, ...more };
    node.type = typeOfNode(node, type);
    fold(node);
    graph.nodes.set(node.id, node);
    return node.id;
  };
  /** The types before anything is replaced. */
  const early = new Map<number, TfType>();
  for (const node of tfSequence(graph, true)) { node.type = typeOfNode(node, type); early.set(node.id, node.type); }
  const before = (node: TfNode, ids: number[]) => putBefore(graph, node.id, ids);
  /** Both inputs as strings, with a check where the type does not say so. */
  const strings = (node: TfNode) => node.inputs.map((id) => {
    if (tfWithin(type(id), TEXT)) return id;
    const check = make('CheckString', [id], { site: node.site, ordered: true });
    before(node, [check]);
    return check;
  });
  /** Both inputs as numbers; what a constant becomes is known now. */
  const numbers = (node: TfNode) => node.inputs.map((id) => {
    if (isNumber(type(id))) return id;
    const { op, gap, value } = graph.nodes.get(id)!;
    return op === 'HeapConstant' ? make('NumberConstant', [], { value: gap ? NaN : Number(value) }) : make('PlainPrimitiveToNumber', [id], { site: node.site });
  });
  /** What a comparison says when the ranges of both sides settle it. */
  const settled = ({ op, inputs }: TfNode, typeAt = (id: number) => early.get(id) ?? type(id)): boolean | undefined => {
    const given = inputs.map(typeAt);
    if (given.every((item) => item.text) || !given.every((item) => tfWithin(item, PRIMITIVE))) return undefined;
    const [a, b] = given.map(number);
    // Whatever is compared with NaN: the answer is false.
    if ([a, b].some((item) => item.nan && item.lo === undefined && !item.minus)) return false;
    if ([a, b].some((item) => item.fraction || (item.lo === undefined && !item.minus))) return undefined;
    const [low, high] = [(item: TfType) => (item.minus ? Math.min(item.lo ?? 0, 0) : item.lo!), (item: TfType) => (item.minus ? Math.max(item.hi ?? 0, 0) : item.hi!)];
    const orEqual = op.endsWith('OrEqual');
    const [x, y] = op.includes('Greater') ? [b, a] : [a, b];
    const answer = orEqual ? (high(x) <= low(y) ? true : low(x) > high(y) ? false : undefined) : high(x) < low(y) ? true : low(x) >= high(y) ? false : undefined;
    // A NaN on either side still makes it false.
    return answer && (a.nan || b.nan) ? undefined : answer;
  };
  for (const node of tfSequence(graph, true)) {
    // V8 does not look again at an operator that stays as it is, even where an input is known better by now.
    if (!node.op.startsWith('JS')) node.type = typeOfNode(node, type);
    if (node.op === 'ToBoolean') { rewrites.push({ node: node.inputs[0], before: tfLabel(node), why: T('输入已经是真假：不用再转换。') }); replace(graph, node.id, node.inputs[0]); continue; }
    const operator = tfOperatorOf(node.op);
    if (!operator) continue;
    const was = tfLabel(node);
    const inputs = node.inputs.map(type);
    const change = (op: string, list: number[], why: string, ordered = false) => {
      Object.assign(node, { op, inputs: list, hint: undefined, ordered });
      if (!ordered) setFree(graph, node.id);
      node.type = typeOfNode(node, type);
      rewrites.push({ node: node.id, before: was, why: fold(node) ? T('类型里只有一个值：换成常数。') : why });
    };
    const plain = T('两边的类型已经是数字：不需要推测，也就不会逆优化。');
    const fit = !node.op.startsWith('SpeculativeNumber') ? false : tfIsCompare(operator) ? inputs.every((item) => tfWithin(item, SIGNED)) || inputs.every((item) => tfWithin(item, UNSIGNED)) : /^[-+*]$/.test(operator) && node.hint !== 'SignedSmall' && inputs.every((item) => tfWithin(item, PLAINER));
    const known = tfIsCompare(operator) && (fit || node.op.startsWith('JS')) ? settled(node) : undefined;
    if (known !== undefined) {
      change('HeapConstant', [], T('从两边的取值范围就能知道结果：换成常数。'));
      Object.assign(node, { value: known, type: TRUTH });
    } else if (node.op === 'JSAdd' && inputs.every((item) => tfWithin(item, PLAINER))) change('NumberAdd', numbers(node), plain);
    else if (node.op.startsWith('JS') && node.op !== 'JSAdd' && inputs.every((item) => tfWithin(item, PRIMITIVE)) && !(tfIsCompare(operator) && inputs.every((item) => item.text))) {
      const why = inputs.every(isNumber) ? plain : T('两边都不是对象，也不是 BigInt：先变成数字，再按数字算。');
      const list = numbers(node);
      if (tfIsCompare(operator)) {
        change(`NumberLessThan${operator.length > 1 ? 'OrEqual' : ''}`, operator[0] === '>' ? list.reverse() : list, why);
        // V8 looks at the ranges once more after this step, but only for `<`.
        const late = operator.length === 1 && node.inputs.every((id) => !type(id).minus && !type(id).nan) ? settled(node, type) : undefined;
        if (late !== undefined) Object.assign(node, { op: 'HeapConstant', inputs: [], value: late, type: TRUTH });
      }
      else if (operator === 'neg') change('NumberMultiply', [list[0], make('NumberConstant', [], { value: -1 })], why);
      else if (operator === '-' || operator === '*') change(node.op.replace('JS', 'Number'), list, why);
      else {
        const word = (id: number, unsigned: boolean) => (tfWithin(type(id), unsigned ? UNSIGNED : SIGNED) ? id : tfWithin(type(id), { ...NOTHING, minus: true, nan: true }) ? make('NumberConstant', [], { value: 0 }) : make(unsigned ? 'NumberToUint32' : 'NumberToInt32', [id], { site: node.site }));
        change(node.op.replace('JS', 'Number'), [word(list[0], operator === '>>>'), word(list[1], /<<|>>/.test(operator))], why);
      }
    } else if (node.op === 'JSAdd') {
      if (inputs.some((item) => tfWithin(item, TEXT)) && inputs.some((item) => isNumber(item))) {
        node.inputs = node.inputs.map((id) => {
          if (!isNumber(type(id))) return id;
          const { lo, hi, minus, nan, fraction } = type(id);
          return lo !== undefined && lo === hi && !minus && !nan && !fraction ? make('HeapConstant', [], { value: String(lo) }) : make('NumberToString', [id], { site: node.site });
        });
        inputs.splice(0, 2, TEXT, TEXT);
      }
      const known = inputs.map((item) => tfWithin(item, TEXT));
      if (node.hint === 'String' || known.every(Boolean)) {
        const list = strings(node);
        const why = node.hint === 'String' ? T('反馈说两边都是字符串：检查以后直接拼接。') : T('两边的类型已经是字符串：直接拼接。');
        const blank = list.findIndex((id) => graph.nodes.get(id)!.value === '');
        if (blank >= 0) {
          replace(graph, node.id, list[1 - blank]);
          setFree(graph, node.id);
          rewrites.push({ node: list[1 - blank], before: was, why: T('一边是空字符串：结果就是另一边。') });
          continue;
        }
        const texts = list.map((id) => graph.nodes.get(id)!);
        if (texts.every((text) => text.op === 'HeapConstant')) { change('HeapConstant', [], T('两边都是常数：编译的时候就拼好。')); Object.assign(node, { value: texts.map((text) => text.value).join(''), type: TEXT }); continue; }
        const length = (id: number) => {
          const text = graph.nodes.get(id)!;
          return typeof text.value === 'string' && text.op === 'HeapConstant' ? make('NumberConstant', [], { value: text.value.length }) : text.op === 'StringConcat' ? text.inputs[0] : make('StringLength', [id], { site: node.site });
        };
        const sum = make('NumberAdd', list.map(length), { site: node.site });
        const bound = make('CheckBounds', [sum, make('NumberConstant', [], { value: TF_LONGEST + 1 })], { site: node.site, ordered: true });
        before(node, [bound]);
        change('StringConcat', [bound, ...list], why);
      } else if (known.some(Boolean)) {
        change('Call', node.inputs, T('有一边一定是字符串：改成调用只处理这种情况的内置函数。'), true);
        node.value = known[0] ? 'StringAddConvertRight' : 'StringAddConvertLeft';
      }
    } else if (node.op.startsWith('JS') && tfIsCompare(operator) && (node.hint === 'String' || inputs.every((item) => tfWithin(item, TEXT)))) {
      const list = strings(node);
      change(`StringLessThan${operator.length > 1 ? 'OrEqual' : ''}`, operator[0] === '>' ? list.reverse() : list, T('反馈说两边都是字符串：检查以后按字符串比较。'));
    } else if (fit) change(node.op.replace('Speculative', ''), numbers(node), plain);
  }
  tidied.push(...decide(graph, true));
  const merged = [...forget(graph), ...mergeRepeated(tfTrim(graph))];
  // Leaving out blocks can bring questions together that were apart before.
  tidied.push(...decide(graph), ...through(graph), ...tidy(graph), ...decide(graph), ...tidy(graph));
  // What only the interpreter would need is not part of the picture.
  const seen = (id: number) => shown.has(id) || id >= start;
  return { graph: tfTrim(graph), rewrites: rewrites.filter((item) => seen(item.node)), merged: merged.filter((item) => seen(item.gone.id)), tidied };
}
function replace(graph: TfGraph, from: number, to: number) {
  for (const node of graph.nodes.values()) {
    node.inputs = node.inputs.map((id) => (id === from ? to : id));
    node.keeps = node.keeps?.map((id) => (id === from ? to : id));
  }
  for (const ids of graph.points.values()) ids.forEach((id, index) => { if (id === from) ids[index] = to; });
  for (const { end } of graph.blocks) if (end.kind === 'return' && end.value === from) end.value = to; else if (end.kind === 'branch' && end.condition === from) end.condition = to;
}
/** Where the interpreter goes on if a check fails: for every operator the one behind the last checkpoint. A checkpoint
 * is needed after a call, and where ways meet on which different things were checked. */
export function tfResume(graph: TfGraph): { resume: Map<number, number>; points: number[] } {
  const points: number[] = [];
  const alive = ({ end }: TfBlock): boolean => end.kind === 'goto' || (end.kind === 'branch' && [end.yes, end.no].some((id) => { const next = tfBlock(graph, id); return next.from.length > 1 || next.order.length > 0 || alive(next); }));
  const states = new Map<number, { last: string; at?: number }>();
  const resume = new Map<number, number>();
  for (const block of graph.blocks) {
    const ways = block.from.map((edge) => states.get(edge.block)!);
    const same = ways.length > 0 && ways.every((way) => way.last === ways[0].last);
    let state = same ? { ...ways[0] } : { last: `B${block.id}`, at: undefined as number | undefined };
    const sites = [...block.sites];
    // An operator that floats has no check, but the checkpoint in front of it stays.
    const reach = (site: number) => { while (sites.length && sites[0] <= site) { const next = sites.shift()!; if (state.at === undefined) { state.at = next; points.push(next); } } };
    for (const id of block.order) {
      const node = graph.nodes.get(id)!;
      reach(node.site!);
      if (!resume.has(node.site!)) resume.set(node.site!, node.resume ?? state.at!);
      state = { last: String(id), at: node.op === 'Call' || node.op.startsWith('JS') || node.migrates ? undefined : state.at };
    }
    // Nothing can fail between here and the return, so the checkpoint is not needed.
    if (alive(block)) reach(Infinity);
    states.set(block.id, state);
  }
  return { resume, points };
}

/* -------------------------------------------------------- representation */

/** How much of a value its users look at. */
export type TfNeed = 'nothing' | 'truth' | 'word32' | 'number' | 'all';
interface Truncation { need: TfNeed; /** The users do not tell -0 from 0. */ zeros: boolean }
interface Use extends Truncation { rep: TfRep; check?: 'SignedSmall' | 'Number' | 'NumberOrOddball' | 'HeapObject' }
const NEEDS: TfNeed[] = ['nothing', 'word32', 'number', 'all'];
const widen = (a: Truncation, b: Truncation): Truncation => (a.need === 'nothing' || (a.need === 'truth' && b.need === 'truth') ? b : b.need === 'nothing' ? a : a.need === 'truth' || b.need === 'truth' ? { need: 'all', zeros: false } : { need: NEEDS[Math.max(NEEDS.indexOf(a.need), NEEDS.indexOf(b.need))], zeros: a.zeros && b.zeros });
const TAGGED: Use = { rep: 'tagged', need: 'all', zeros: false };
const LOW: Use = { rep: 'word32', need: 'word32', zeros: true };
const FLOAT: Use = { rep: 'float64', need: 'number', zeros: false };
const TRUE: Use = { rep: 'bit', need: 'truth', zeros: true };
/** The use of an input that is checked for what the feedback has seen, as a 32-bit integer. */
const asWord = (hint: TfHint, zeros = false): Use => (hint === 'SignedSmall' ? { rep: 'word32', need: 'all', zeros, check: 'SignedSmall' } : { rep: 'word32', need: 'word32', zeros: true, check: hint === 'Number' ? 'Number' : 'NumberOrOddball' });
const asFloat = (hint: 'Number' | 'NumberOrOddball', zeros = false): Use => ({ rep: 'float64', need: 'all', zeros, check: hint });

export interface TfChoice { node: number; need: TfNeed; zeros: boolean; rep: TfRep; type: TfType }
interface Plan { uses: Use[]; rep: TfRep; /** The type the value has if none of the checks fails. */ limit?: TfType; lower?: () => void }

/** Step 4: for every value the cheapest way to keep it, and conversions wherever a user wants it differently. */
export function tfRepresent(given: TfGraph, smi: TfSmi): { graph: TfGraph; choices: TfChoice[] } {
  const graph = tfCopy(given);
  const list = tfSequence(graph, true);
  const shown = tfUsed(graph, false);
  const HALF = withMinus(tfRange(-(2 ** 52), 2 ** 52));
  const needs = new Map<number, Truncation>(list.map((node) => [node.id, { need: 'nothing', zeros: true }]));
  const reps = new Map<number, TfRep>();
  const limits = new Map<number, TfType>();
  const known = new Map<number, TfType>();
  const typeOf = (id: number) => known.get(id) ?? graph.nodes.get(id)!.type!;
  const upper = (id: number) => graph.nodes.get(id)!.type!;

  const plan = (node: TfNode, phase: 'needs' | 'types' | 'lower'): Plan => {
    const { need, zeros } = needs.get(node.id)!;
    /** Nobody looks at more than the low 32 bits, or at anything at all. */
    const low = need === 'nothing' || need === 'word32';
    const operator = tfOperatorOf(node.op);
    const [a, b] = node.inputs;
    const to = (op: string, more: Partial<TfNode> = {}) => () => { Object.assign(node, { op, hint: undefined, ...more }); if (!more.ordered) { node.ordered = undefined; setFree(graph, node.id); } };
    const both = (type: TfType, of = upper) => tfWithin(of(a), type) && tfWithin(of(b), type);
    const small32 = low || tfWithin(upper(node.id), SIGNED) || tfWithin(upper(node.id), UNSIGNED);
    if (node.op === 'Phi') {
      const type = typeOf(node.id);
      const rep: TfRep = tfWithin(type, SIGNED) || tfWithin(type, UNSIGNED) || (low && tfWithin(type, PLAINER)) ? 'word32' : tfWithin(type, TRUTH) ? 'bit' : need === 'number' && tfWithin(type, PLAINER) ? 'float64' : isNumber(type) && !tfWithin(type, { ...tfRange(-(2 ** (smi - 1)), 2 ** (smi - 1) - 1), nan: true }) ? 'float64' : 'tagged';
      return { uses: node.inputs.map(() => ({ rep, need, zeros })), rep, lower: () => { node.rep = rep; } };
    }
    if (node.op === 'Deoptimize') return { uses: [], rep: 'tagged' };
    // Nobody asks for the value, so nobody asks for its inputs either.
    if (phase === 'needs' && need === 'nothing' && (!node.ordered || (node.op.startsWith('SpeculativeSafeInteger') && both(HALF)))) return { uses: node.inputs.map((): Use => ({ rep: 'tagged', need, zeros })), rep: 'tagged' };
    if (phase === 'needs' && need === 'nothing' && node.op === 'LoadField') return { uses: node.inputs.map((): Use => ({ rep: 'tagged', need, zeros })), rep: 'tagged' };
    if (node.op.startsWith('JS') || node.op === 'Call') return { uses: node.inputs.map(() => TAGGED), rep: 'tagged' };
    if (operator && !tfIsCompare(operator)) {
      const speculative = node.op.startsWith('Speculative');
      const hint = node.hint!;
      if (operator === '+' || operator === '-') {
        const word = operator === '+' ? 'Add' : 'Sub';
        if (node.op.startsWith('SpeculativeSafeInteger')) {
          if (tfWithin(upper(a), HALF) && tfWithin(upper(b), HALF) && small32) return { uses: [LOW, LOW], rep: 'word32', lower: to(`Int32${word}`) };
          const limit = low ? undefined : zeros ? withMinus(SIGNED) : SIGNED;
          const [left, right] = [typeOf(a), typeOf(b)];
          const free = tfWithin(upper(a), operator === '+' ? withMinus(SIGNED) : SIGNED) && tfWithin(upper(b), withMinus(SIGNED)) && (tfWithin(upper(a), SIGNED) || tfWithin(upper(b), SIGNED));
          const uses = free ? [LOW, LOW] : [asWord(hint, zeros || (operator === '+' && !right.minus)), asWord(hint, true)];
          const [x, y] = [meet(ordinary(left), SIGNED), meet(ordinary(right), SIGNED)];
          const overflow = !empty(x) && !empty(y) && !tfWithin(typeSum(x, y, operator === '-'), SIGNED);
          return { uses, rep: 'word32', limit, lower: low || !overflow ? to(`Int32${word}`) : to(`CheckedInt32${word}`, { ordered: true }) };
        }
        if (both(HALF, speculative ? upper : typeOf) && (low || (speculative ? small32 : tfWithin(typeOf(node.id), SIGNED) || tfWithin(typeOf(node.id), UNSIGNED)))) return { uses: [LOW, LOW], rep: 'word32', lower: to(`Int32${word}`) };
        return speculative ? { uses: [asFloat('NumberOrOddball'), asFloat('NumberOrOddball')], rep: 'float64', limit: NUMBER, lower: to(`Float64${word}`) } : { uses: [FLOAT, FLOAT], rep: 'float64', lower: to(`Float64${word}`) };
      }
      if (operator === '*') {
        const integral = tfRange(SIGNED.lo!, UNSIGNED.hi!);
        const exact = tfWithin(upper(node.id), SIGNED) || tfWithin(upper(node.id), UNSIGNED) || (low && tfWithin(upper(node.id), withMinus(tfRange(-SAFE, SAFE))));
        if (both(integral, speculative ? upper : typeOf) && exact) return { uses: [LOW, LOW], rep: 'word32', lower: to('Int32Mul') };
        if (speculative && hint === 'SignedSmall') {
          const positive = (id: number) => { const type = typeOf(id); return type.lo !== undefined && type.lo > 0 && !type.minus && !type.nan && isNumber(type); };
          const zero = low || zeros || positive(a) || positive(b) ? 'dont' : 'check';
          return { uses: both(SIGNED) ? [LOW, LOW] : [asWord(hint), asWord(hint)], rep: 'word32', limit: SIGNED, lower: to('CheckedInt32Mul', { ordered: true, zero }) };
        }
        return speculative ? { uses: [asFloat('NumberOrOddball'), asFloat('NumberOrOddball')], rep: 'float64', limit: NUMBER, lower: to('Float64Mul') } : { uses: [FLOAT, FLOAT], rep: 'float64', lower: to('Float64Mul') };
      }
      const shift = operator === '<<' || operator === '>>' || operator === '>>>';
      const word = { '|': 'Word32Or', '&': 'Word32And', '^': 'Word32Xor', '<<': 'Word32Shl', '>>': 'Word32Sar', '>>>': 'Word32Shr' }[operator as '|'];
      if (operator === '>>>' && speculative && hint === 'SignedSmall' && !low && tfWithin(upper(b), withMinus(ZERO))) {
        return { uses: [asWord(hint, true), asWord(hint, true)], rep: 'word32', limit: tfRange(0, 2 ** 31 - 1), lower: () => { node.inputs.pop(); to('CheckedUint32ToInt32', { ordered: true })(); } };
      }
      const wide = shift && !tfWithin(upper(b), tfRange(0, 31));
      const uses = both(PLAINER) || !speculative ? [LOW, LOW] : [asWord(hint, true), asWord(hint, true)];
      return {
        uses, rep: 'word32', limit: uses[0] === LOW || !shift ? undefined : operator === '>>>' ? UNSIGNED : SIGNED,
        lower: () => { to(word)(); if (wide) node.inputs[1] = add('Word32And', [node.inputs[1], add('Int32Constant', [], { value: 31 })], { site: node.site }); },
      };
    }
    if (operator) {
      const rest = node.op.includes('OrEqual') ? 'LessThanOrEqual' : 'LessThan';
      if (both(withMinus(UNSIGNED), typeOf)) return { uses: [LOW, LOW], rep: 'bit', lower: to(`Uint32${rest}`) };
      if (both(withMinus(SIGNED), typeOf)) return { uses: [LOW, LOW], rep: 'bit', lower: to(`Int32${rest}`) };
      if (!node.hint) return { uses: [{ ...FLOAT, zeros: true }, { ...FLOAT, zeros: true }], rep: 'bit', lower: to(`Float64${rest}`) };
      if (node.hint === 'SignedSmall') {
        if (phase === 'lower' && [a, b].every((id) => reps.get(id) === 'tagged' || reps.get(id) === 'smi' || reps.get(id) === 'pointer')) {
          const use: Use = { rep: 'smi', need: 'all', zeros: true, check: 'SignedSmall' };
          return { uses: [use, use], rep: 'bit', lower: to(`${smi === 32 ? 'Int64' : 'Int32'}${rest}`) };
        }
        return { uses: [asWord('SignedSmall', true), asWord('SignedSmall', true)], rep: 'bit', lower: to(`Int32${rest}`) };
      }
      const use = asFloat(node.hint === 'Number' ? 'Number' : 'NumberOrOddball', true);
      return { uses: [use, use], rep: 'bit', lower: to(`Float64${rest}`) };
    }
    switch (node.op) {
      case 'Parameter':
      case 'HeapConstant': return { uses: [], rep: node.op === 'Parameter' ? 'tagged' : 'pointer' };
      case 'CheckMaps':
      case 'CompareMaps': return { uses: [{ rep: 'pointer', need: 'all', zeros: false, check: 'HeapObject' }], rep: node.op === 'CheckMaps' ? 'tagged' : 'bit' };
      case 'LoadField': return { uses: [TAGGED], rep: node.value === BOXED ? 'float64' : tfWithin(upper(node.id), SIGNED) ? 'smi' : upper(node.id).box || node.pointer ? 'pointer' : 'tagged' };
      case 'PlainPrimitiveToNumber': {
        if (tfWithin(upper(a), TEXT)) return { uses: [TAGGED], rep: 'tagged', lower: to('StringToNumber') };
        const [rep, name] = low ? ['word32', 'Word32'] as const : ['float64', 'Float64'] as const;
        return tfWithin(upper(a), PLAINER) ? { uses: [low ? LOW : FLOAT], rep } : { uses: [TAGGED], rep, lower: to(`PlainPrimitiveTo${name}`) };
      }
      case 'NumberToInt32':
      case 'NumberToUint32': return { uses: [LOW], rep: 'word32' };
      case 'NumberConstant': return { uses: [], rep: isSmi(node.value as number, smi) ? 'smi' : 'tagged' };
      case 'CheckString': return tfWithin(typeOf(a), TEXT) ? { uses: [TAGGED], rep: 'pointer' } : { uses: [{ rep: 'pointer', need: 'all', zeros: false, check: 'HeapObject' }], rep: 'pointer' };
      case 'NumberToString': return { uses: [TAGGED], rep: 'pointer' };
      case 'StringLength': return { uses: [TAGGED], rep: 'word32' };
      case 'CheckBounds': return { uses: [{ ...LOW }, { ...LOW }], rep: 'word32', lower: to('CheckedUint32Bounds', { ordered: true }) };
      case 'StringConcat': return { uses: [{ rep: 'smi', need: 'all', zeros: false }, TAGGED, TAGGED], rep: 'pointer' };
      default: return { uses: [TAGGED, TAGGED], rep: 'pointer' };
    }
  };

  // First from the users to the inputs: how much of each value is looked at.
  for (const { end } of graph.blocks) if (end.kind === 'return') needs.set(end.value, { need: 'all', zeros: false });
  for (const { end } of graph.blocks) if (end.kind === 'branch') needs.set(end.condition, widen(needs.get(end.condition)!, TRUE));
  // If a check fails, the interpreter gets the whole value, with the right zero.
  for (const site of tfResume(graph).points) for (const id of graph.points.get(site) ?? []) if (needs.has(id)) needs.set(id, widen(needs.get(id)!, TAGGED));
  for (const node of [...list].reverse()) {
    const { uses, limit } = plan(node, 'needs');
    if (limit) limits.set(node.id, limit);
    uses.forEach((use, index) => needs.set(node.inputs[index], widen(needs.get(node.inputs[index])!, use)));
    for (const id of node.keeps ?? []) if (needs.has(id)) needs.set(id, widen(needs.get(id)!, TAGGED));
  }
  // Then from the inputs to the users: the type each value has once the checks before it have passed.
  for (const node of list) {
    const operator = tfOperatorOf(node.op);
    if (operator && !node.op.startsWith('JS') && !tfIsCompare(operator)) {
      const [a, b] = node.inputs.map((id) => number(typeOf(id)));
      let type = typeOfOperator(operator, a, b);
      if (node.op.startsWith('SpeculativeSafeInteger')) type = meet(type, withMinus(tfRange(-SAFE, SAFE)));
      type = meet(type, upper(node.id));
      const limit = limits.get(node.id);
      known.set(node.id, limit ? meet(type, limit) : type);
    }
    if (node.op === 'Phi') known.set(node.id, meet(node.inputs.map(typeOf).reduce(join), upper(node.id)));
    reps.set(node.id, plan(node, 'types').rep);
  }
  const choices = list.filter((node) => shown.has(node.id)).map((node): TfChoice => ({ node: node.id, ...needs.get(node.id)!, rep: reps.get(node.id)!, type: typeOf(node.id) }));

  const constants = new Map<string, number>();
  function add(op: string, inputs: number[], more: Partial<TfNode> = {}): number {
    if (/Constant$/.test(op)) {
      const key = `${op} ${Object.is(more.value, -0) ? '-0' : more.value}`;
      if (constants.has(key)) return constants.get(key)!;
      constants.set(key, graph.next);
    }
    const node: TfNode = { id: graph.next++, op, inputs, ...more };
    graph.nodes.set(node.id, node);
    return node.id;
  }
  /** Last the lowering itself, with a conversion wherever a value is not kept the way its user wants it. */
  const convert = (id: number, use: Use, user?: TfNode): number => {
    const node = graph.nodes.get(id)!;
    const rep = reps.get(id)!;
    const type = typeOf(id);
    const within = (other: TfType) => tfWithin(type, other);
    const signed = within(SIGNED) || (use.zeros && within(withMinus(SIGNED)));
    const unsigned = within(UNSIGNED) || (use.zeros && within(withMinus(UNSIGNED)));
    const pure = (op: string, input = id, more: Partial<TfNode> = {}) => add(op, [input], { site: user?.site, ...more });
    const checked = (op: string, more: Partial<TfNode> = {}) => {
      const made = add(op, [id], { site: user?.site, ordered: true, ...more });
      putBefore(graph, user!.id, [made]);
      return made;
    };
    if (node.op === 'NumberConstant') {
      const value = node.value as number;
      if (use.rep === 'float64') return add('Float64Constant', [], { value });
      if (use.rep === 'word32' && (!use.check || Object.is(value, value | 0))) return add('Int32Constant', [], { value: value | 0 });
      if (use.rep === 'tagged' || (use.rep === 'smi' && rep === 'smi')) return id;
    }
    // undefined is NaN for everyone who takes numbers.
    if (node.gap && use.rep === 'float64') return add('Float64Constant', [], { value: NaN });
    if (use.rep === 'bit') return rep === 'bit' ? id : typeof node.value === 'boolean' ? add('Int32Constant', [], { value: node.value ? 1 : 0 }) : pure('ChangeTaggedToBit');
    if (use.rep === 'tagged' || use.rep === 'smi' || use.rep === 'pointer') {
      if (rep === 'word32') return pure(within(tfRange(-(2 ** 30), 2 ** 30 - 1)) ? 'ChangeInt31ToTaggedSigned' : signed ? 'ChangeInt32ToTagged' : 'ChangeUint32ToTagged');
      if (rep === 'bit') return pure('ChangeBitToTagged');
      if (rep === 'float64') {
        if (within(tfRange(-(2 ** 30), 2 ** 30 - 1))) return pure('ChangeInt31ToTaggedSigned', pure('ChangeFloat64ToInt32'));
        if (signed) return pure('ChangeInt32ToTagged', pure('ChangeFloat64ToInt32'));
        if (unsigned) return pure('ChangeUint32ToTagged', pure('ChangeFloat64ToUint32'));
        return pure('ChangeFloat64ToTagged', id, { zero: type.minus ? 'check' : 'dont' });
      }
      if (use.rep === 'smi' && rep !== 'smi') return checked('CheckedTaggedToTaggedSigned');
      if (use.rep === 'pointer' && rep !== 'pointer' && use.check) return checked('CheckedTaggedToTaggedPointer');
      return id;
    }
    if (use.rep === 'float64') {
      if (rep === 'float64') return id;
      if (rep === 'smi') return pure('ChangeInt32ToFloat64', pure('ChangeTaggedSignedToInt32'));
      if (rep === 'word32') return pure(signed ? 'ChangeInt32ToFloat64' : 'ChangeUint32ToFloat64');
      if (within(NUMBER)) return pure('ChangeTaggedToFloat64');
      if (!use.check && within(PLAINER)) return pure('TruncateTaggedToFloat64');
      return checked('CheckedTaggedToFloat64', { hint: use.check as TfHint });
    }
    if (rep === 'word32') return use.check === 'SignedSmall' && !signed ? checked('CheckedUint32ToInt32') : id;
    if (rep === 'float64') {
      if (within(SIGNED)) return pure('ChangeFloat64ToInt32');
      if (use.check === 'SignedSmall') return checked('CheckedFloat64ToInt32', { zero: type.minus && !use.zeros ? 'check' : 'dont' });
      return pure(within(UNSIGNED) ? 'ChangeFloat64ToUint32' : 'TruncateFloat64ToWord32');
    }
    if (rep === 'smi') return pure('ChangeTaggedSignedToInt32');
    if (use.check === 'SignedSmall' && !signed) return checked('CheckedTaggedSignedToInt32');
    if (signed) return pure('ChangeTaggedToInt32');
    return within(PLAINER) ? pure(within(UNSIGNED) ? 'ChangeTaggedToUint32' : 'TruncateTaggedToWord32') : checked('CheckedTruncateTaggedToWord32', { hint: use.check as TfHint });
  };
  for (const node of list) {
    if (!shown.has(node.id)) continue;
    // A read nobody looks at has no effect; the check of the map in front of it stays.
    if (node.op === 'LoadField' && needs.get(node.id)!.need === 'nothing') { setFree(graph, node.id); continue; }
    const { uses, lower } = plan(node, 'lower');
    node.inputs = node.inputs.map((id, index) => convert(id, uses[index], node));
    lower?.();
  }
  for (const { end } of graph.blocks) if (end.kind === 'return') end.value = convert(end.value, TAGGED); else if (end.kind === 'branch') end.condition = convert(end.condition, TRUE);
  // The conversion of its input is all that is left of it.
  for (const node of list) if (/^(PlainPrimitiveToNumber|NumberToU?[Ii]nt32)$/.test(node.op)) replace(graph, node.id, node.inputs[0]);
  return { graph: tfTrim(graph, false), choices };
}

export interface TfMerge { kept: number; gone: TfNode }
/** Computes and checks the same thing only once. The operators that still speculate are left alone, as V8 does. */
function mergeRepeated(graph: TfGraph): TfMerge[] {
  const merged: TfMerge[] = [];
  const first = new Map<string, number>();
  const checked = new Map<number, Map<string, number>>();
  const keyOf = (node: TfNode) => `${tfLabel(node)} ${node.op === 'Phi' ? node.block : ''} ${node.inputs.join(' ')}`;
  const home = new Map(graph.blocks.flatMap((block) => block.order.map((id) => [id, block.id])));
  for (const { id } of tfSequence(graph)) {
    const node = graph.nodes.get(id)!;
    if (/^(Parameter|Call|JS|Speculative|Deoptimize|LoadField|CheckMaps|CompareMaps)/.test(node.op)) continue;
    const block = home.get(id);
    // A check counts only where every way has made it; a value that floats is the same everywhere.
    const seen = block === undefined ? first : checksAt(graph, checked, block);
    const kept = seen.get(keyOf(node));
    if (kept === undefined) { seen.set(keyOf(node), id); continue; }
    replace(graph, id, kept);
    setFree(graph, id);
    graph.nodes.delete(id);
    if (!/Constant$/.test(node.op)) merged.push({ kept, gone: node });
  }
  return merged;
}
function checksAt(graph: TfGraph, checked: Map<number, Map<string, number>>, block: number): Map<string, number> {
  if (!checked.has(block)) {
    const ways = tfBlock(graph, block).from.map((edge) => checksAt(graph, checked, edge.block));
    checked.set(block, new Map([...(ways[0] ?? [])].filter(([key, id]) => ways.every((way) => way.get(key) === id))));
  }
  return checked.get(block)!;
}
/** Step 5: what is still a JavaScript operator becomes a call of its builtin, and repeated nodes are computed once. */
export function tfGeneric(given: TfGraph): { graph: TfGraph; calls: number[]; merged: TfMerge[] } {
  const graph = tfCopy(given);
  const calls: number[] = [];
  for (const node of [...graph.nodes.values()]) if (node.op === 'JSLoadNamed') {
    const name = graph.next++;
    graph.nodes.set(name, { id: name, op: 'HeapConstant', inputs: [], value: node.value });
    Object.assign(node, { value: 'LoadIC_Megamorphic', op: 'Call', inputs: [...node.inputs, name] });
    calls.push(node.id);
  } else if (node.op.startsWith('JS')) {
    Object.assign(node, { value: node.op.slice(2), op: 'Call', hint: undefined });
    calls.push(node.id);
  }
  const first = mergeRepeated(graph);
  // What the machine operators themselves make unnecessary: shifts look at five bits only, and `x | 0` is x.
  const simplified: TfMerge[] = [];
  for (const { id } of tfSequence(graph)) {
    const node = graph.nodes.get(id)!;
    const right = graph.nodes.get(node.inputs[1]);
    const rest = right?.op === 'Word32And' ? graph.nodes.get(right.inputs[1])! : undefined;
    if (/^Word32(Shl|Sar|Shr)$/.test(node.op) && rest?.op === 'Int32Constant' && rest.value === 31) { simplified.push({ kept: right!.inputs[0], gone: right! }); node.inputs[1] = right!.inputs[0]; }
    if (/^Word32(Or|Xor|Shl|Sar|Shr)$/.test(node.op) && right!.op === 'Int32Constant' && right!.value === 0) { simplified.push({ kept: node.inputs[0], gone: node }); replace(graph, id, node.inputs[0]); }
  }
  const merged = [...first, ...simplified, ...mergeRepeated(tfTrim(graph, false))];
  return { graph: tfTrim(graph, false), calls, merged };
}
