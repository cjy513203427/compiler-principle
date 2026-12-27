import { T } from '../i18n';
import { TF_BUILTIN, tfIsCompare, tfOperate, type TfExpr, type TfFunction, type TfOperator, type TfSmi, type TfValue } from './turbolang';

// Lab 94: the levels a JavaScript operator goes through in V8's optimizing compiler. The steps, the names of the nodes
// and the decisions follow TurboFan as Node 22 shows it with --trace-turbo; the code here is written for this page and is
// compared with V8's own graphs. A function has no branches, so its graph is a set of nodes plus the order of the nodes
// that may give up (deoptimize) or call something.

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
  /** undefined, null, objects and the rest. */
  other: boolean;
}
const NOTHING: TfType = { fraction: false, minus: false, nan: false, text: false, truth: false, big: false, other: false };
const INF = Infinity;
const SAFE = Number.MAX_SAFE_INTEGER;
export const tfRange = (lo: number, hi: number): TfType => ({ ...NOTHING, lo, hi });
const PLAIN: TfType = { ...NOTHING, lo: -INF, hi: INF, fraction: true };
const NUMBER: TfType = { ...PLAIN, minus: true, nan: true };
const NUMERIC: TfType = { ...NUMBER, big: true };
const ANY: TfType = { ...NUMERIC, text: true, truth: true, other: true };
const TEXT: TfType = { ...NOTHING, text: true };
const TRUTH: TfType = { ...NOTHING, truth: true };
const SIGNED = tfRange(-(2 ** 31), 2 ** 31 - 1);
const UNSIGNED = tfRange(0, 2 ** 32 - 1);
const ZERO = tfRange(0, 0);
const withMinus = (type: TfType): TfType => ({ ...type, minus: true });
const empty = (type: TfType) => type.lo === undefined && !type.minus && !type.nan && !type.text && !type.truth && !type.big && !type.other;
export function tfWithin(type: TfType, other: TfType): boolean {
  const ordinary = type.lo === undefined || (other.lo !== undefined && other.lo <= type.lo && other.hi! >= type.hi! && (!type.fraction || other.fraction));
  return ordinary && (['minus', 'nan', 'text', 'truth', 'big', 'other'] as const).every((key) => !type[key] || other[key]);
}
function meet(a: TfType, b: TfType): TfType {
  const lo = a.lo === undefined || b.lo === undefined ? undefined : Math.max(a.lo, b.lo);
  const hi = lo === undefined ? undefined : Math.min(a.hi!, b.hi!);
  const some = lo !== undefined && lo <= hi!;
  return { lo: some ? lo : undefined, hi: some ? hi : undefined, fraction: some && a.fraction && b.fraction, minus: a.minus && b.minus, nan: a.nan && b.nan, text: a.text && b.text, truth: a.truth && b.truth, big: a.big && b.big, other: a.other && b.other };
}
function join(a: TfType, b: TfType): TfType {
  const lo = a.lo === undefined ? b.lo : b.lo === undefined ? a.lo : Math.min(a.lo, b.lo);
  const hi = a.hi === undefined ? b.hi : b.hi === undefined ? a.hi : Math.max(a.hi, b.hi);
  return { lo, hi, fraction: a.fraction || b.fraction, minus: a.minus || b.minus, nan: a.nan || b.nan, text: a.text || b.text, truth: a.truth || b.truth, big: a.big || b.big, other: a.other || b.other };
}
const canBeZero = (type: TfType) => type.minus || (type.lo !== undefined && type.lo <= 0 && type.hi! >= 0);
const isNumber = (type: TfType) => tfWithin(type, NUMBER);
const number = (type: TfType): TfType => (isNumber(type) ? type : NUMBER);

const bound = (value: number) => (Object.is(value, -0) ? '0' : String(value));
export function tfTypeText(type: TfType): string {
  if (tfWithin(ANY, type)) return T('什么都可能');
  if (tfWithin(NUMERIC, type) && !type.text && !type.truth && !type.other) return T('任何数字或 BigInt');
  if (tfWithin(NUMERIC, type) && !type.other) return T('任何数字、BigInt 或字符串');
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
  if (tfWithin(type, withMinus(ZERO))) return ZERO;
  return tfWithin(type, withMinus(SIGNED)) ? ordinary(type) : SIGNED;
}
function toUint32(type: TfType): TfType {
  if (tfWithin(type, UNSIGNED)) return type;
  if (tfWithin(type, withMinus(ZERO))) return ZERO;
  return tfWithin(type, withMinus(UNSIGNED)) ? ordinary(type) : UNSIGNED;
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
  /** Whether -0 has to be told from 0. */
  zero?: 'check' | 'dont';
  value?: number | string | boolean;
  type?: TfType;
  /** Stands in the order of the nodes that may deoptimize or call. */
  ordered?: boolean;
  /** Values the interpreter needs if it takes over after this call. */
  keeps?: number[];
}
export interface TfGraph { nodes: Map<number, TfNode>; /** Ids of the ordered nodes. */ order: number[]; result: number; next: number }
export const tfCopy = (graph: TfGraph): TfGraph => ({ ...graph, nodes: new Map([...graph.nodes].map(([id, node]) => [id, { ...node, inputs: [...node.inputs] }])), order: [...graph.order] });

const OPERATOR = Object.fromEntries(Object.entries(TF_BUILTIN).map(([operator, word]) => [word, operator])) as Record<string, TfOperator>;
/** The operator behind a node of the upper levels, for example `*` for SpeculativeNumberMultiply. */
export const tfOperatorOf = (op: string): TfOperator | undefined => OPERATOR[op.replace(/^(JS|SpeculativeSafeInteger|SpeculativeNumber|Number)/, '')];
export function tfLevel(op: string): TfLevel {
  if (/^(Parameter|NumberConstant|HeapConstant|Return)$/.test(op)) return 'shared';
  if (op.startsWith('JS')) return 'js';
  if (/^(Int32|Int64|Uint32|Float64|Word32|Call)/.test(op)) return 'machine';
  return 'middle';
}
/** Name and parameters of a node, as V8 prints them. */
export function tfLabel(node: TfNode): string {
  if (node.op === 'Parameter') return `Parameter[${node.value}]`;
  if (node.op === 'HeapConstant') return JSON.stringify(node.value);
  if (/Constant$/.test(node.op)) return `${node.op}[${Object.is(node.value, -0) ? '-0' : node.value}]`;
  if (node.op === 'Call') return `Call[${node.value}]`;
  const details = [...(node.hint && node.op !== 'JSAdd' && !node.op.startsWith('JS') ? [node.hint] : []), ...(node.zero ? [node.zero === 'check' ? 'check-for-minus-zero' : 'dont-check-for-minus-zero'] : [])];
  return node.op + (details.length ? `[${details.join(', ')}]` : '');
}

class Builder {
  graph: TfGraph = { nodes: new Map(), order: [], result: -1, next: 0 };
  add(op: string, inputs: number[] = [], more: Partial<TfNode> = {}): number {
    const id = this.graph.next++;
    this.graph.nodes.set(id, { id, op, inputs, ...more });
    if (more.ordered) this.graph.order.push(id);
    return id;
  }
}
/** Step 1: the operators become nodes; the feedback decides which. */
export function tfBuild(fn: TfFunction, hints: TfHint[]): TfGraph {
  const make = new Builder();
  const params = fn.params.map((_, index) => make.add('Parameter', [], { value: index + 1 }));
  const constants = new Map<string, number>();
  const constant = (value: number | string) => {
    const key = `${typeof value} ${Object.is(value, -0) ? '-0' : value}`;
    if (!constants.has(key)) constants.set(key, make.add(typeof value === 'string' ? 'HeapConstant' : 'NumberConstant', [], { value }));
    return constants.get(key)!;
  };
  const locals = new Map<string, number>();
  const expression = (expr: TfExpr, chained = false): number => {
    if (expr.kind === 'constant') return constant(expr.value);
    if (expr.kind === 'param') return params[expr.index];
    if (expr.kind === 'local') return locals.get(expr.name)!;
    // V8 has bytecodes for an operator with a small number on the right, so `5 * a` becomes `a * 5`; not at the
    // beginning of a chain such as `5 * a * b`, which its parser keeps as one piece.
    const first = expr.args[0];
    const turn = !chained && /^[*|&^]$/.test(expr.operator) && first.kind === 'constant' && typeof first.value === 'number' && isSmi(first.value, 31);
    const inputs = (turn ? [...expr.args].reverse() : expr.args).map((item, index) => expression(item, !index && !turn && item.kind === 'operator' && item.operator === expr.operator));
    const hint = hints[expr.site];
    const more = { site: expr.site, hint, ordered: true };
    const word = TF_BUILTIN[expr.operator];
    // For a comparison V8 does not speculate on true, null and undefined.
    if (hint === 'Any' || hint === 'String' || (hint === 'NumberOrOddball' && tfIsCompare(expr.operator))) return make.add(`JS${word}`, inputs, more);
    if (expr.operator === 'neg') return make.add('SpeculativeNumberMultiply', [inputs[0], constant(-1)], more);
    if (tfIsCompare(expr.operator)) {
      const swap = expr.operator[0] === '>';
      return make.add(`SpeculativeNumberLessThan${expr.operator.length > 1 ? 'OrEqual' : ''}`, swap ? inputs.reverse() : inputs, more);
    }
    if ((expr.operator === '+' || expr.operator === '-') && hint === 'SignedSmall') return make.add(`SpeculativeSafeInteger${word}`, inputs, more);
    return make.add(`SpeculativeNumber${word}`, inputs, more);
  };
  for (const item of fn.lets) locals.set(item.name, expression(item.value));
  make.graph.result = expression(fn.result);
  // A call may change anything, so the state after it is written down: everything computed before it and used after it.
  const { graph } = make;
  graph.order.forEach((id, place) => {
    const node = graph.nodes.get(id)!;
    if (!node.op.startsWith('JS')) return;
    const later = new Set([graph.result, ...graph.order.slice(place + 1).flatMap((item) => graph.nodes.get(item)!.inputs)]);
    node.keeps = graph.order.slice(0, place).filter((item) => later.has(item));
  });
  return tfTrim(graph);
}
/** Drops what neither the result nor an ordered node needs. */
export function tfTrim(graph: TfGraph): TfGraph {
  const used = new Set<number>();
  const visit = (id: number) => { if (used.has(id)) return; used.add(id); graph.nodes.get(id)!.inputs.forEach(visit); };
  visit(graph.result);
  graph.order.forEach(visit);
  for (const [id, node] of graph.nodes) if (!used.has(id) && node.op !== 'Parameter') graph.nodes.delete(id);
  return graph;
}
/** All nodes in an order in which they can run: every ordered node, the inputs of each right before it. */
export function tfSequence(graph: TfGraph): TfNode[] {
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
  graph.order.forEach(visit);
  visit(graph.result);
  return list;
}

/** Step 2: types from the inputs to the result. */
function typeOfNode(node: TfNode, type: (id: number) => TfType): TfType {
  const operator = tfOperatorOf(node.op);
  if (node.op === 'Parameter') return ANY;
  if (typeof node.value === 'boolean') return TRUTH;
  if (/Constant$/.test(node.op)) return constantType(node.value!);
  if (operator && node.op.startsWith('JS')) {
    if (tfIsCompare(operator)) return TRUTH;
    const inputs = node.inputs.map(type).map((item) => (operator !== '+' && tfWithin(item, { ...NUMBER, text: true, truth: true }) ? number(item) : item));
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
    const [a, b] = node.inputs.map((id) => number(type(id)));
    const made = typeOfOperator(operator, a, b);
    return node.op.startsWith('SpeculativeSafeInteger') ? meet(made, withMinus(tfRange(-SAFE, SAFE))) : made;
  }
  switch (node.op) {
    case 'CheckString':
    case 'StringConcat':
    case 'NumberToString':
    case 'Call': return TEXT;
    case 'StringLength': return tfRange(0, TF_LONGEST);
    case 'CheckBounds': return meet(type(node.inputs[0]), tfRange(0, TF_LONGEST));
    default: return TRUTH;
  }
}
/** Longest string in V8, in characters. */
export const TF_LONGEST = 2 ** 29 - 24;

export interface TfRewrite { node: number; before: string; why: string }
/** Steps 2 and 3: types, and every operator whose inputs are known well enough moves down one level. */
export function tfTyped(given: TfGraph): { graph: TfGraph; rewrites: TfRewrite[]; merged: TfMerge[] } {
  const graph = tfCopy(given);
  const rewrites: TfRewrite[] = [];
  const type = (id: number) => graph.nodes.get(id)!.type!;
  const make = (op: string, inputs: number[], more: Partial<TfNode> = {}) => {
    const node: TfNode = { id: graph.next++, op, inputs, ...more };
    node.type = typeOfNode(node, type);
    graph.nodes.set(node.id, node);
    return node.id;
  };
  const before = (node: TfNode, ids: number[]) => graph.order.splice(graph.order.indexOf(node.id), 0, ...ids);
  /** Both inputs as strings, with a check where the type does not say so. */
  const strings = (node: TfNode) => node.inputs.map((id) => {
    if (tfWithin(type(id), TEXT)) return id;
    const check = make('CheckString', [id], { site: node.site, ordered: true });
    before(node, [check]);
    return check;
  });
  for (const node of tfSequence(graph)) {
    node.type = typeOfNode(node, type);
    const operator = tfOperatorOf(node.op);
    if (!operator) continue;
    const was = tfLabel(node);
    const inputs = node.inputs.map(type);
    const change = (op: string, list: number[], why: string, ordered = false) => {
      Object.assign(node, { op, inputs: list, hint: undefined, ordered });
      if (!ordered) graph.order = graph.order.filter((id) => id !== node.id);
      node.type = typeOfNode(node, type);
      rewrites.push({ node: node.id, before: was, why });
    };
    if (node.op === 'JSAdd') {
      if (inputs.some((item) => tfWithin(item, TEXT)) && inputs.some((item) => isNumber(item))) {
        node.inputs = node.inputs.map((id) => (isNumber(type(id)) ? make('NumberToString', [id], { site: node.site }) : id));
        inputs.splice(0, 2, TEXT, TEXT);
      }
      const known = inputs.map((item) => tfWithin(item, TEXT));
      if (node.hint === 'String' || known.every(Boolean)) {
        const list = strings(node);
        const why = node.hint === 'String' ? T('反馈说两边都是字符串：检查以后直接拼接。') : T('两边的类型已经是字符串：直接拼接。');
        const blank = list.findIndex((id) => graph.nodes.get(id)!.value === '');
        if (blank >= 0) {
          replace(graph, node.id, list[1 - blank]);
          graph.order = graph.order.filter((id) => id !== node.id);
          rewrites.push({ node: list[1 - blank], before: was, why: T('一边是空字符串：结果就是另一边。') });
          continue;
        }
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
    } else if (node.op.startsWith('SpeculativeNumber')) {
      const fit = tfIsCompare(operator) ? inputs.every((item) => tfWithin(item, SIGNED)) || inputs.every((item) => tfWithin(item, UNSIGNED)) : /^[-+*]$/.test(operator) && node.hint !== 'SignedSmall' && inputs.every(isNumber);
      const [a, b] = inputs;
      const orEqual = node.op.endsWith('OrEqual');
      const settled = !fit || !tfIsCompare(operator) ? undefined : (orEqual ? a.hi! <= b.lo! : a.hi! < b.lo!) ? true : (orEqual ? a.lo! > b.hi! : a.lo! >= b.hi!) ? false : undefined;
      if (settled !== undefined) { change('HeapConstant', [], T('从两边的取值范围就能知道结果：换成常数。')); node.value = settled; node.type = TRUTH; }
      else if (fit) change(node.op.replace('Speculative', ''), node.inputs, T('两边的类型已经是数字：不需要推测，也就不会逆优化。'));
    }
  }
  const merged = mergeRepeated(tfTrim(graph));
  return { graph: tfTrim(graph), rewrites, merged };
}
function replace(graph: TfGraph, from: number, to: number) {
  for (const node of graph.nodes.values()) {
    node.inputs = node.inputs.map((id) => (id === from ? to : id));
    node.keeps = node.keeps?.map((id) => (id === from ? to : id));
  }
  if (graph.result === from) graph.result = to;
}

/* -------------------------------------------------------- representation */

/** How much of a value its users look at. */
export type TfNeed = 'nothing' | 'word32' | 'number' | 'all';
interface Truncation { need: TfNeed; /** The users do not tell -0 from 0. */ zeros: boolean }
interface Use extends Truncation { rep: TfRep; check?: 'SignedSmall' | 'Number' | 'NumberOrOddball' | 'HeapObject' }
const NEEDS: TfNeed[] = ['nothing', 'word32', 'number', 'all'];
const widen = (a: Truncation, b: Truncation): Truncation => (a.need === 'nothing' ? b : b.need === 'nothing' ? a : { need: NEEDS[Math.max(NEEDS.indexOf(a.need), NEEDS.indexOf(b.need))], zeros: a.zeros && b.zeros });
const TAGGED: Use = { rep: 'tagged', need: 'all', zeros: false };
const LOW: Use = { rep: 'word32', need: 'word32', zeros: true };
const FLOAT: Use = { rep: 'float64', need: 'number', zeros: false };
/** The use of an input that is checked for what the feedback has seen, as a 32-bit integer. */
const asWord = (hint: TfHint, zeros = false): Use => (hint === 'SignedSmall' ? { rep: 'word32', need: 'all', zeros, check: 'SignedSmall' } : { rep: 'word32', need: 'word32', zeros: true, check: hint === 'Number' ? 'Number' : 'NumberOrOddball' });
const asFloat = (hint: 'Number' | 'NumberOrOddball', zeros = false): Use => ({ rep: 'float64', need: 'all', zeros, check: hint });

export interface TfChoice { node: number; need: TfNeed; zeros: boolean; rep: TfRep; type: TfType }
interface Plan { uses: Use[]; rep: TfRep; /** The type the value has if none of the checks fails. */ limit?: TfType; lower?: () => void }

/** Step 4: for every value the cheapest way to keep it, and conversions wherever a user wants it differently. */
export function tfRepresent(given: TfGraph, smi: TfSmi): { graph: TfGraph; choices: TfChoice[] } {
  const graph = tfCopy(given);
  const list = tfSequence(graph);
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
    const to = (op: string, more: Partial<TfNode> = {}) => () => { Object.assign(node, { op, hint: undefined, ...more }); if (!more.ordered) { node.ordered = undefined; graph.order = graph.order.filter((id) => id !== node.id); } };
    const both = (type: TfType, of = upper) => tfWithin(of(a), type) && tfWithin(of(b), type);
    const small32 = low || tfWithin(upper(node.id), SIGNED) || tfWithin(upper(node.id), UNSIGNED);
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
      const uses = both(NUMBER) || !speculative ? [LOW, LOW] : [asWord(hint, true), asWord(hint, true)];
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
  needs.set(graph.result, { need: 'all', zeros: false });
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
    reps.set(node.id, plan(node, 'types').rep);
  }
  const choices = list.map((node): TfChoice => ({ node: node.id, ...needs.get(node.id)!, rep: reps.get(node.id)!, type: typeOf(node.id) }));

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
      graph.order.splice(user?.ordered ? graph.order.indexOf(user.id) : graph.order.length, 0, made);
      return made;
    };
    if (node.op === 'NumberConstant') {
      const value = node.value as number;
      if (use.rep === 'float64') return add('Float64Constant', [], { value });
      if (use.rep === 'word32' && (!use.check || Object.is(value, value | 0))) return add('Int32Constant', [], { value: value | 0 });
      if (use.rep === 'tagged' || (use.rep === 'smi' && rep === 'smi')) return id;
    }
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
      if (rep === 'word32') return pure(signed ? 'ChangeInt32ToFloat64' : 'ChangeUint32ToFloat64');
      if (within(NUMBER)) return pure('ChangeTaggedToFloat64');
      return checked('CheckedTaggedToFloat64', { hint: use.check as TfHint });
    }
    if (rep === 'word32') return use.check === 'SignedSmall' && !signed ? checked('CheckedUint32ToInt32') : id;
    if (rep === 'float64') {
      if (within(SIGNED)) return pure('ChangeFloat64ToInt32');
      if (use.check === 'SignedSmall') return checked('CheckedFloat64ToInt32', { zero: type.minus && !use.zeros ? 'check' : 'dont' });
      return pure(within(UNSIGNED) ? 'ChangeFloat64ToUint32' : 'TruncateFloat64ToWord32');
    }
    if (use.check === 'SignedSmall') return within(SIGNED) ? pure('ChangeTaggedToInt32') : checked('CheckedTaggedSignedToInt32');
    return within(NUMBER) ? pure(within(UNSIGNED) ? 'ChangeTaggedToUint32' : 'TruncateTaggedToWord32') : checked('CheckedTruncateTaggedToWord32', { hint: use.check as TfHint });
  };
  for (const node of list) {
    const { uses, lower } = plan(node, 'lower');
    node.inputs = node.inputs.map((id, index) => convert(id, uses[index], node));
    lower?.();
  }
  graph.result = convert(graph.result, TAGGED);
  return { graph: tfTrim(graph), choices };
}

export interface TfMerge { kept: number; gone: TfNode }
/** Computes and checks the same thing only once. The operators that still speculate are left alone, as V8 does. */
function mergeRepeated(graph: TfGraph): TfMerge[] {
  const merged: TfMerge[] = [];
  const first = new Map<string, number>();
  for (const { id } of tfSequence(graph)) {
    const node = graph.nodes.get(id)!;
    if (/^(Parameter|Call|JS|Speculative)/.test(node.op)) continue;
    const key = `${tfLabel(node)} ${node.inputs.join(' ')}`;
    const kept = first.get(key);
    if (kept === undefined) { first.set(key, id); continue; }
    replace(graph, id, kept);
    graph.order = graph.order.filter((item) => item !== id);
    graph.nodes.delete(id);
    if (!/Constant$/.test(node.op)) merged.push({ kept, gone: node });
  }
  return merged;
}
/** Step 5: what is still a JavaScript operator becomes a call of its builtin, and repeated nodes are computed once. */
export function tfGeneric(given: TfGraph): { graph: TfGraph; calls: number[]; merged: TfMerge[] } {
  const graph = tfCopy(given);
  const calls: number[] = [];
  for (const node of graph.nodes.values()) if (node.op.startsWith('JS')) {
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
  const merged = [...first, ...simplified, ...mergeRepeated(tfTrim(graph))];
  return { graph: tfTrim(graph), calls, merged };
}
