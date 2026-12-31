import { T } from '../i18n';
import { tfAccesses, tfArraySize, tfHasRoom, type TfAccess, type TfCache, type TfFieldRep, type TfMaps } from './turboshape';
import { tfHoleChecks, tfSize } from './turbosize';
import { TF_BUILTIN, tfIsCompare, tfIsEquality, tfIsUnary, tfOddSide, tfOperate, type TfCondition, type TfExpr, type TfFunction, type TfOperator, type TfSmi, type TfSource, type TfStmt, type TfValue } from './turbolang';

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
  /** null; as a number it is 0. */
  nil: boolean;
  /** Any object of the program. */
  object: boolean;
  /** An object that can be called. Whoever reads a property knows more than that from its map. */
  callable: boolean;
  /** The object around a number that a property holds; it never leaves the compiler's hands. */
  box: boolean;
  /** The array with the properties that have no place inside their object. */
  list: boolean;
}
const NOTHING: TfType = { fraction: false, minus: false, nan: false, text: false, truth: false, big: false, gap: false, nil: false, object: false, callable: false, box: false, list: false };
const INF = Infinity;
const SAFE = Number.MAX_SAFE_INTEGER;
export const tfRange = (lo: number, hi: number): TfType => ({ ...NOTHING, lo, hi });
const PLAIN: TfType = { ...NOTHING, lo: -INF, hi: INF, fraction: true };
const NUMBER: TfType = { ...PLAIN, minus: true, nan: true };
const NUMERIC: TfType = { ...NUMBER, big: true };
const ANY: TfType = { ...NUMERIC, text: true, truth: true, gap: true, nil: true, object: true, callable: true };
const GAP: TfType = { ...NOTHING, gap: true };
/** Everything that becomes a number without looking at letters. */
const PLAINER: TfType = { ...NUMBER, truth: true, gap: true, nil: true };
const PRIMITIVE: TfType = { ...PLAINER, text: true };
const TEXT: TfType = { ...NOTHING, text: true };
const TRUTH: TfType = { ...NOTHING, truth: true };
const OBJECT: TfType = { ...NOTHING, object: true, callable: true };
/** Of each of these there is only one in the memory. */
const ODD: TfType = { ...TRUTH, gap: true, nil: true };
const SIGNED = tfRange(-(2 ** 31), 2 ** 31 - 1);
const UNSIGNED = tfRange(0, 2 ** 32 - 1);
const ZERO = tfRange(0, 0);
const withMinus = (type: TfType): TfType => ({ ...type, minus: true });
/** With the two values that become 0 as an integer. */
const ish = (type: TfType): TfType => ({ ...type, minus: true, nan: true });
const empty = (type: TfType) => type.lo === undefined && !type.minus && !type.nan && !type.text && !type.truth && !type.big && !type.gap && !type.nil && !type.object && !type.callable && !type.box && !type.list;
export function tfWithin(type: TfType, other: TfType): boolean {
  const ordinary = type.lo === undefined || (other.lo !== undefined && other.lo <= type.lo && other.hi! >= type.hi! && (!type.fraction || other.fraction));
  return ordinary && (['minus', 'nan', 'text', 'truth', 'big', 'gap', 'nil', 'object', 'callable', 'box', 'list'] as const).every((key) => !type[key] || other[key]);
}
function meet(a: TfType, b: TfType): TfType {
  const whole = !a.fraction || !b.fraction;
  const lo = a.lo === undefined || b.lo === undefined ? undefined : whole ? Math.ceil(Math.max(a.lo, b.lo)) : Math.max(a.lo, b.lo);
  const hi = lo === undefined ? undefined : whole ? Math.floor(Math.min(a.hi!, b.hi!)) : Math.min(a.hi!, b.hi!);
  const some = lo !== undefined && lo <= hi!;
  return { lo: some ? lo : undefined, hi: some ? hi : undefined, fraction: some && a.fraction && b.fraction, minus: a.minus && b.minus, nan: a.nan && b.nan, text: a.text && b.text, truth: a.truth && b.truth, big: a.big && b.big, gap: a.gap && b.gap, nil: a.nil && b.nil, object: a.object && b.object, callable: a.callable && b.callable, box: a.box && b.box, list: a.list && b.list };
}
function join(a: TfType, b: TfType): TfType {
  const lo = a.lo === undefined ? b.lo : b.lo === undefined ? a.lo : Math.min(a.lo, b.lo);
  const hi = a.hi === undefined ? b.hi : b.hi === undefined ? a.hi : Math.max(a.hi, b.hi);
  return { lo, hi, fraction: a.fraction || b.fraction, minus: a.minus || b.minus, nan: a.nan || b.nan, text: a.text || b.text, truth: a.truth || b.truth, big: a.big || b.big, gap: a.gap || b.gap, nil: a.nil || b.nil, object: a.object || b.object, callable: a.callable || b.callable, box: a.box || b.box, list: a.list || b.list };
}
const canBeZero = (type: TfType) => type.minus || (type.lo !== undefined && type.lo <= 0 && type.hi! >= 0);
const isNumber = (type: TfType) => tfWithin(type, NUMBER);
/** What is left once a value has become a number. */
const number = (type: TfType): TfType => (isNumber(type) ? type : !tfWithin(type, PLAINER) ? NUMBER
  : [...(type.gap ? [{ ...NOTHING, nan: true }] : []), ...(type.nil ? [ZERO] : []), ...(type.truth ? [tfRange(0, 1)] : [])].reduce(join, { ...type, gap: false, nil: false, truth: false }));

const bound = (value: number) => (Object.is(value, -0) ? '0' : String(value));
export function tfTypeText(type: TfType): string {
  if (tfWithin(ANY, type)) return T('什么都可能');
  if (tfWithin(NUMERIC, type) && !type.text && !type.truth && !type.gap && !type.nil && !type.object) return T('任何数字或 BigInt');
  if (tfWithin(NUMERIC, type) && !type.gap && !type.nil && !type.object) return T('任何数字、BigInt 或字符串');
  if (tfWithin(NUMBER, type) && isNumber(type)) return T('任何数字');
  const parts: string[] = [];
  if (type.lo !== undefined) {
    parts.push(type.fraction ? (type.lo === type.hi ? bound(type.lo) : T('普通数字')) : type.lo === type.hi ? bound(type.lo) : type.lo === -INF && type.hi === INF ? T('任何整数') : type.hi === INF ? T('不小于 {#0} 的整数', bound(type.lo)) : type.lo === -INF ? T('不大于 {#0} 的整数', bound(type.hi!)) : T('{#0} 到 {#1} 的整数', bound(type.lo), bound(type.hi!)));
  }
  if (type.minus) parts.push('-0');
  if (type.nan) parts.push('NaN');
  if (type.text) parts.push(T('字符串'));
  if (type.truth) parts.push(T('真假'));
  if (type.big) parts.push('BigInt');
  if (type.gap) parts.push('undefined');
  if (type.box) parts.push(T('装着数字的对象'));
  if (type.list) parts.push(T('属性数组'));
  if (type.nil) parts.push('null');
  if (type.object) parts.push(T('对象'));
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
  const zero = minus ? left.minus && right.lo !== undefined && right.lo <= 0 && right.hi! >= 0 : left.minus && right.minus;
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
  if (onlyNan(left) || onlyNan(right)) return { ...NOTHING, nan: true };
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
const onlyNan = (type: TfType) => type.nan && type.lo === undefined && !type.minus;
function typeQuotient(left: TfType, right: TfType): TfType {
  if (empty(left) || empty(right)) return NOTHING;
  if (onlyNan(left) || onlyNan(right)) return { ...NOTHING, nan: true };
  const minus = left.minus || left.fraction || (canBeZero(left) && (right.lo ?? 0) < 0) || infinite(right);
  return { ...PLAIN, minus, nan: left.nan || right.nan || canBeZero(right) || (infinite(left) && infinite(right)) };
}
function typeRemainder(left: TfType, right: TfType): TfType {
  if (empty(left) || empty(right)) return NOTHING;
  const [a, b] = [ordinary(left), ordinary(right)];
  const nan = left.nan || right.nan || canBeZero(right) || infinite(left);
  if (a.lo === undefined || tfWithin(b, ZERO)) return { ...NOTHING, minus: left.minus, nan };
  const minus = left.minus || a.lo < 0;
  if (a.fraction || b.fraction) return { ...PLAIN, minus, nan };
  // The remainder has the sign of the left side; it is no larger than the left side and smaller than the right one.
  const most = Math.min(Math.max(Math.abs(a.lo!), Math.abs(a.hi!)), Math.max(Math.abs(b.lo!), Math.abs(b.hi!)) - 1);
  return { ...tfRange(a.lo >= 0 ? 0 : -most + 0, a.hi! <= 0 ? 0 : most), minus, nan };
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
  return operator === '*' ? typeProduct(left, right) : operator === '/' ? typeQuotient(left, right) : operator === '%' ? typeRemainder(left, right) : typeBits(operator, left, right);
}
function constantType(value: number | string | null): TfType {
  if (value === null) return { ...NOTHING, nil: true };
  if (typeof value === 'string') return TEXT;
  if (Number.isNaN(value)) return { ...NOTHING, nan: true };
  if (Object.is(value, -0)) return { ...NOTHING, minus: true };
  return { ...tfRange(value, value), fraction: !Number.isInteger(value) && Number.isFinite(value) };
}

/* -------------------------------------------------------------- feedback */

/** What the interpreter has seen at one operator. */
export type TfHint = 'SignedSmall' | 'SignedSmallInputs' | 'Number' | 'NumberOrBoolean' | 'NumberOrOddball' | 'InternalizedString' | 'String' | 'Receiver' | 'ReceiverOrNullOrUndefined' | 'Any';
/** In each row every hint covers the ones before it. */
const RANKS: TfHint[][] = [['SignedSmall', 'SignedSmallInputs', 'Number', 'NumberOrBoolean', 'NumberOrOddball'], ['InternalizedString', 'String'], ['Receiver', 'ReceiverOrNullOrUndefined']];
const small = (hint?: TfHint) => hint === 'SignedSmall' || hint === 'SignedSmallInputs';
export function tfJoin(a: TfHint | undefined, b: TfHint): TfHint {
  if (!a || a === b) return b;
  const row = RANKS.find((list) => list.includes(a) && list.includes(b));
  return row ? row[Math.max(row.indexOf(a), row.indexOf(b))] : 'Any';
}

/** An operator has a hint, a read of a property has the maps its inline cache holds. */
export type TfFeedback = TfHint | TfCache | TfTarget;
/** What a call has noted: the function it called. */
export interface TfTarget { target: string; /** How often it was called from here. */ count: number; /** There were several, and none is kept. */ many?: boolean }
/** A value as the interpreter holds it: a number is a Smi, or it lies in a HeapNumber (`heap`) even where a Smi would do.
 * Of a string that is written in the program there is only one; one that was put together (`loose`) may be there twice. */
export interface TfHeld { value: TfValue; heap: boolean; loose?: boolean; /** The map of an object, which has no value of its own here. */ map?: string; /** The name of a function. */ fn?: string }
/** Strings of which there is always only one, even when an operator makes them. */
const SINGLE = /^(|\d|NaN|true|false|null|undefined)$/;
export const tfLoose = (text: string) => !SINGLE.test(text);
export const isSmi = (value: number, smi: TfSmi) => Number.isInteger(value) && !Object.is(value, -0) && value >= -(2 ** (smi - 1)) && value < 2 ** (smi - 1);
export const tfHold = (value: TfValue, smi: TfSmi): TfHeld => ({ value, heap: typeof value === 'number' && !isSmi(value, smi) });
/** One operator in the interpreter: the result, and what is noted down about the operands. */
export function tfObserve(operator: TfOperator, smi: TfSmi, left: TfHeld, right?: TfHeld, /** Whether both sides are one object. */ same = false): { result: TfHeld; hint: TfHint } {
  const operands = right ? [left, right] : [left];
  const value = left.map || right?.map ? same === (operator === '===') : tfOperate(operator, left.value, right?.value);
  if (tfIsEquality(operator)) return { result: tfHold(value, smi), hint: equalHint(left, right!) };
  const texts = operands.filter((item) => typeof item.value === 'string').length;
  const odd = operands.some((item) => typeof item.value !== 'number' && typeof item.value !== 'string');
  const joined = typeof value === 'string';
  if (joined) {
    // With an empty string on one side the result is the other side itself.
    const other = operands.find((item) => item.value === value);
    return { result: { value, heap: false, ...((other ? other.loose : tfLoose(value)) && { loose: true }) }, hint: texts === operands.length ? 'String' : 'Any' };
  }
  if (texts && tfIsCompare(operator)) return { result: tfHold(value, smi), hint: texts === operands.length ? 'String' : 'Any' };
  const numbers = operands.map((item) => (typeof item.value === 'number' ? item : tfHold(Number(item.value), smi)));
  const bits = /^(\||&|\^|<<|>>|>>>)$/.test(operator);
  const heap = typeof value === 'number' && (!isSmi(value, smi) || (!bits && numbers.some((item) => item.heap)));
  const large = numbers.some((item) => item.heap);
  const hint = texts ? 'Any' : odd ? 'NumberOrOddball' : !large && heap && operator === '/' ? 'SignedSmallInputs' : large || (heap && !tfIsCompare(operator)) ? 'Number' : 'SignedSmall';
  return { result: { value, heap }, hint };
}
/** `===` notes what kind of values it has compared. */
function equalHint(left: TfHeld, right: TfHeld): TfHint {
  const [a, b] = [left.value, right.value];
  if (left.map && right.map) return 'Receiver';
  if (left.map || right.map) return (left.map ? b : a) == null ? 'ReceiverOrNullOrUndefined' : 'Any';
  if (typeof a === 'number' && typeof b === 'number') return left.heap || right.heap ? 'Number' : 'SignedSmall';
  if (typeof a === 'string' && typeof b === 'string') return left.loose || right.loose ? 'String' : 'InternalizedString';
  if (typeof a === 'boolean' && a === b) return 'NumberOrBoolean';
  return a == null && typeof b !== 'number' && typeof b !== 'string' ? 'ReceiverOrNullOrUndefined' : 'Any';
}

/* ----------------------------------------------------------------- graph */

/** How a value is kept in a register. */
export type TfRep = 'tagged' | 'smi' | 'pointer' | 'word32' | 'float64' | 'bit' | 'none';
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
  /** Of CompareMaps: how many entries V8's own list has on top of these, because a map stands in it twice. */
  twice?: number;
  /** Objects have been moved to one of these maps: one that still has the old map is brought up to date here, which counts as an effect. */
  migrates?: boolean;
  /** A check in a loop that V8 makes in every round, though it was made before. */
  stays?: boolean;
  /** For reads of a constant property: where the property comes from. */
  owner?: object;
  /** For reads and writes: which property of the object it is, counted from 0; the number inside a box has -1. */
  index?: number;
  /** For reads and writes: the property is one of the property array, where `index` counts from 0 again. */
  apart?: boolean;
  /** For a write of the map: the new one. */
  next?: string;
  /** For a new property array: the properties it takes over from the old one. */
  held?: string[];
  /** For a new object: its class, the map it begins with, and how many properties it has a place for. */
  of?: string;
  born?: string;
  room?: number;
  /** For a write that stays a call although few maps were seen. */
  blind?: boolean;
  /** For a call: `value` is not a builtin, but a function of the program. */
  callee?: boolean;
  /** For a call: how often it runs for every run of the whole code. */
  often?: number;
  /** For writes: what the property can hold. */
  field?: TfFieldRep;
  /** For reads: the map of the object that the property holds. */
  holds?: string;
  /** For writes: what the garbage collector has to be told. */
  barrier?: 'none' | 'pointer' | 'full' | 'map';
  /** For writes: the value is an object that is always there, such as `true`. */
  fixed?: boolean;
  /** It can only be a pointer, never a small integer. */
  pointer?: boolean;
  /** Whether -0 has to be told from 0. */
  zero?: 'check' | 'dont';
  value?: number | string | boolean | null;
  /** Set for the constant `undefined`. */
  gap?: boolean;
  /** For a constant that is no value of the program: `value` is its name. */
  what?: 'function' | 'prototype' | 'array' | 'scope';
  /** For a LoadField: the object holds the names of a class and not the properties of an object. */
  slot?: boolean;
  /** For a call of a method: which function it is, is the first input. */
  open?: boolean;
  /** For the read of a method: nothing stands between it and the call, so the ways for the maps can lead straight to the functions. */
  straight?: boolean;
  /** A call that cannot run any code of the user: neither input is an object. */
  still?: boolean;
  /** A string that was put together while compiling. */
  joined?: boolean;
  type?: TfType;
  /** A Phi belongs to a block and has one input for every way into it. */
  block?: number;
  /** How a Phi keeps its value, once that is decided. */
  rep?: TfRep;
  /** Stands in the order of the nodes that may deoptimize or call. */
  ordered?: boolean;
  /** Values the interpreter needs if it takes over after this call, or at the end of a round of a loop. */
  keeps?: number[];
  /** It may run other code, and that code can ask for the calls around it: these objects are `this` there. */
  selves?: number[];
  /** For a TypeGuard: what its value cannot exceed, although its input could. For checks of a Smi: the range of a Smi. */
  bound?: TfType;
}
export type TfEnd = { kind: 'goto'; to: number } | { kind: 'branch'; condition: number; yes: number; no: number } | { kind: 'return'; value: number } | { kind: 'stop' };
/** One way into a block; `side` says which way out of a branch it is. */
export interface TfEdge { block: number; side?: 'yes' | 'no' }
export interface TfBlock {
  id: number;
  from: TfEdge[];
  /** Ids of the ordered nodes. */
  order: number[];
  end: TfEnd;
  /** The operators of the program that stand here. */
  sites: number[];
  /** Two ways meet here on which nothing happens any more, but a checkpoint is left on one of them: V8 leaves the branch alone. */
  stuck?: boolean;
  /** So does a Phi that nobody needs, until V8 clears it away before the next step. */
  hung?: boolean;
  /** Every round of this loop begins here: the first way in comes from outside, the second one from the end of a round. */
  loop?: number;
  /** The head of a loop that came in with a function: the number of its call. */
  within?: number;
  /** The way into this block leaves these loops, the inner one first. */
  exits?: number[];
}
/** The blocks stand in an order in which each comes behind those that lead to it; only the way back to the head of a loop goes up. */
export interface TfGraph { nodes: Map<number, TfNode>; blocks: TfBlock[]; next: number; /** For the operators at which the interpreter can go on: the values it needs there. */ points: Map<number, number[]>; /** The calls that were replaced by what the function does. */ inlined: TfInlined[]; /** Once objects have been removed: where the interpreter can go on. That was settled before, and does not change any more. */ fixed?: ReturnType<typeof tfResume>; /** For each of these places, the removed objects that the interpreter needs there. */ captured?: Map<number, TfCaptured[]> }
/** An object that is not there while the code runs; its properties are kept wherever the values happen to be. A property that holds such an object has the number of its `Allocate`. */
export interface TfCaptured { node: number; site: number; of: string; maps: string[]; fields: [string, number][] }
/** One call that is no longer there: `site` is the call in the function around it, `args` are the values its parameters stand for. */
export interface TfInlined { id: number; site: number; callee: string; args: number[]; /** How often it runs for every run of the whole code. */ often: number; /** How many bytes of bytecode the function has. */ size: number; /** Where it begins and where it ends among the ordered nodes of a block. */ from: TfSpot; to?: TfSpot; /** Its turn: the calls of small functions are replaced as soon as they are met (0), then the others one by one. */ turn: number }
export interface TfSpot { block: number; index: number; /** Several of them may be at one place: the order in which they were written down. */ order: number }
/** Operators in the copy of the first round of a loop carry the number of the original plus this. */
export const TF_FIRST = 1000;
/** Operators of a function that was put in place of a call carry their number plus this, times the number of the call. */
export const TF_INSIDE = 2 * TF_FIRST;
/** A call begins with looking up the name of the function, before the arguments are computed. That place carries the number of the call plus this. */
export const TF_LOOKUP = 500;
export const tfOrigin = (site: number) => site % TF_LOOKUP;
/** The call by which an operator got into the code, 0 for one of the function itself. */
export const tfInside = (site: number) => Math.floor(site / TF_INSIDE);
/** The calls around an operator, the outer one first; each as the number of its operator. */
export function tfPath(graph: Pick<TfGraph, 'inlined'>, site: number): number[] {
  const inside = tfInside(site);
  if (!inside) return [];
  const { site: call } = graph.inlined[inside - 1];
  return [...tfPath(graph, call), tfOrigin(call)];
}
/** What stands for the end of a round among the operators of a block. */
const ROUND = -1;
/** The ways into a block that are known before the block itself; the way back to the head of a loop is left out. */
const forward = (block: TfBlock) => (block.loop ? block.from.slice(0, 1) : block.from);
export const tfCopy = (graph: TfGraph): TfGraph => ({
  ...graph,
  inlined: graph.inlined.map((item) => ({ ...item, args: [...item.args] })),
  points: new Map([...graph.points].map(([site, ids]) => [site, [...ids]])),
  nodes: new Map([...graph.nodes].map(([id, node]) => [id, { ...node, inputs: [...node.inputs], ...(node.keeps && { keeps: [...node.keeps] }), ...(node.selves && { selves: [...node.selves] }) }])),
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
OPERATOR.Equal = '===';
export const tfOperatorOf = (op: string): TfOperator | undefined => OPERATOR[op.replace(/^(JS|SpeculativeSafeInteger|SpeculativeNumber|Number)/, '')];
export function tfLevel(op: string): TfLevel {
  if (/^(Parameter|NumberConstant|HeapConstant|Return|Phi|Branch|Deoptimize|LoopExitValue|TypeGuard|ThrowReferenceErrorIfHole)$/.test(op)) return 'shared';
  if (op.startsWith('JS')) return 'js';
  if (/^(Int32|Int64|Uint32|Float64|Word32|Call$)/.test(op)) return 'machine';
  return 'middle';
}
/** What V8 calls the ways of telling the garbage collector about a write. */
export const TF_BARRIERS: Record<NonNullable<TfNode['barrier']>, string> = { none: 'NoWriteBarrier', pointer: 'PointerWriteBarrier', full: 'FullWriteBarrier', map: 'MapWriteBarrier' };
/** Name and parameters of a node, as V8 prints them. */
export function tfLabel(node: TfNode): string {
  if (node.op === 'Parameter') return `Parameter[${node.value}]`;
  if (node.what === 'array') return `<${T('空的属性数组')}>`;
  if (node.what) return `<${node.value}${node.what === 'prototype' ? '.prototype' : node.what === 'scope' ? ' {…}' : ''}>`;
  if (node.op === 'HeapConstant') return node.gap ? 'undefined' : JSON.stringify(node.value);
  if (/Constant$/.test(node.op)) return `${node.op}[${Object.is(node.value, -0) ? '-0' : node.value}]`;
  if (node.op === 'Call' || node.op === 'Deoptimize') return `${node.op}[${node.value}]`;
  if (node.next) return `${node.op}[${node.value} → ${node.next}]`;
  if (/^(JSLoadGlobal|JSLoadContext|JSCall|JSConstruct|JSCreate|JSLoadNamed|JSSetNamedProperty|LoadField|StoreField|CheckIf|Allocate)$/.test(node.op)) return `${node.op}[${node.value}]`;
  if (node.maps) return `${node.op}[${node.maps.join(', ')}]`;
  if (node.op === 'Phi') return node.rep ? `Phi[${node.rep}]` : 'Phi';
  if (node.op === 'TypeGuard') return `TypeGuard[${node.bound!.object ? T('对象') : `${node.bound!.lo}…${node.bound!.hi}`}]`;
  const details = [...(node.hint && node.op !== 'JSAdd' && !node.op.startsWith('JS') ? [node.hint] : []), ...(node.zero ? [node.zero === 'check' ? 'check-for-minus-zero' : 'dont-check-for-minus-zero'] : [])];
  return node.op + (details.length ? `[${details.join(', ')}]` : '');
}

type Env = Map<string, number>;
/** A way that is still looking for the block it leads to, with the values the names have on it. */
interface Arrival extends TfEdge { env: Env; turn: number; /** The operator at which the interpreter can go on from here. */ at?: number }
/** A loop that is being written down; every node from `first` on belongs to it. */
interface Round { loop: number; head: TfBlock; phis: Map<string, number>; /** How many nodes there were before it. */ first: number; /** What the functions around need later, and the objects that are `this` there. */ outer: number[]; selves: number[]; breaks: Label; continues: Label; needed: string[] }
/** Where jumps go; `leaves` are the loops a jump to this place gets out of. */
type Label = Arrival[] & { leaves?: Round[] };
const label = (leaves: Round[] = []): Label => Object.assign([] as Arrival[], { leaves });
/** The name under which a way carries the value of `condition ? value : value`. */
const CHOSEN = '?';
/** What V8 calls the reason when an operator has never run. */
export const TF_UNSEEN = { binary: 'Insufficient type feedback for binary operation', unary: 'Insufficient type feedback for unary operation', compare: 'Insufficient type feedback for compare operation', load: 'Insufficient type feedback for generic named access', call: 'Insufficient type feedback for call', construct: 'Insufficient type feedback for construct' };
class Builder {
  graph: TfGraph = { nodes: new Map(), blocks: [], next: 0, points: new Map(), inlined: [] };
  /** How many loops have been written down; one that is written down twice counts twice. */
  loops = 0;
  private open?: Arrival;
  private waiting: Label = [];
  private turn = 0;
  private constants = new Map<string, number>();
  /** When a node was written down. */
  private born = new Map<number, number>();
  private spots = 0;
  /** Which call the code comes from that is being written down, 0 for the function itself. */
  inside = 0;
  /** The next number for a node that comes from a call. */
  private spare: number;
  /** With `plain`, the graph in which the calls are still calls, what was in it keeps its number. */
  constructor(env: Env, private plain?: TfGraph) { this.spare = plain?.next ?? 0; this.open = { block: this.block([]).id, env, turn: 0 }; }
  /** Goes on counting where the graph with the calls does behind this operator. */
  skip(site: number) { for (const node of this.plain?.nodes.values() ?? []) if (node.site === site && !this.inside) this.graph.next = Math.max(this.graph.next, node.id + 1); }

  add(op: string, inputs: number[] = [], more: Partial<TfNode> = {}): number {
    const known = this.inside || more.site === undefined ? undefined : [...this.plain?.nodes.values() ?? []].find((node) => node.site === more.site && node.op === op && node.id >= this.graph.next)?.id;
    if (known !== undefined) this.graph.next = known;
    const id = this.inside ? this.spare++ : this.graph.next++;
    this.graph.nodes.set(id, { id, op, inputs, ...more });
    this.born.set(id, this.born.size);
    if (more.ordered) this.here!.order.push(id);
    return id;
  }
  /** The same for something that was not there while the calls were still calls. */
  late(op: string, inputs: number[] = [], more: Partial<TfNode> = {}): number { const [inside] = [this.inside]; this.inside = -1; const id = this.add(op, inputs, more); this.inside = inside; return id; }
  /** The function itself, as a constant. */
  callee(name: string) {
    const key = `function ${name}`;
    if (!this.constants.has(key)) this.constants.set(key, this.late('HeapConstant', [], { value: name, what: 'function' }));
    return this.constants.get(key)!;
  }
  /** The object in which the methods of a class find its name. */
  scope(name: string) {
    const key = `scope ${name}`;
    if (!this.constants.has(key)) this.constants.set(key, this.late('HeapConstant', [], { value: name, what: 'scope' }));
    return this.constants.get(key)!;
  }
  /** All of it is written down. */
  done(): TfGraph { this.graph.next = Math.max(this.graph.next, this.spare); return this.graph; }
  constant(value: TfValue) {
    const key = `${typeof value} ${Object.is(value, -0) ? '-0' : value}`;
    if (!this.constants.has(key)) this.constants.set(key, this.add(typeof value === 'number' ? 'NumberConstant' : 'HeapConstant', [], value === undefined ? { gap: true } : { value }));
    return this.constants.get(key)!;
  }
  private block(from: TfEdge[]): TfBlock { const made: TfBlock = { id: this.graph.blocks.length, from, order: [], sites: [], end: { kind: 'stop' } }; this.graph.blocks.push(made); return made; }
  get here() { return this.open && tfBlock(this.graph, this.open.block); }
  get spot(): TfSpot { return { block: this.here!.id, index: this.here!.order.length, order: this.spots++ }; }
  get env() { return this.open!.env; }
  set env(env: Env) { this.open!.env = env; }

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
  /** The head of a loop. What a name holds here depends on the round: a Phi, whose second input is not known yet. */
  repeat(names: string[], needed: string[], outer: number[], selves: number[]): Round | undefined {
    if (!this.enter()) return undefined;
    const { block, side } = this.open!;
    const from = tfBlock(this.graph, block);
    const head = this.block([{ block, ...(side ? { side } : {}) }]);
    if (side) (from.end as { yes: number })[side as 'yes'] = head.id; else from.end = { kind: 'goto', to: head.id };
    const loop = ++this.loops;
    head.loop = loop;
    if (this.inside > 0) head.within = this.inside;
    const first = this.born.size;
    const phis = new Map(names.map((name) => [name, this.add('Phi', [this.env.get(name)!], { block: head.id })]));
    this.open = { block: head.id, env: new Map([...this.env, ...phis]), turn: 0 };
    const round: Round = { loop, head, phis, first, outer, selves, breaks: label(), continues: label(), needed };
    round.breaks.leaves = [round];
    return round;
  }
  /** The end of a round. V8 looks here whether somebody wants the program to stop, so an endless loop can be ended. */
  again({ head, phis, needed, outer, selves }: Round) {
    if (!this.enter()) return;
    this.add('JSStackCheck', [], { ordered: true, keeps: [...new Set([...needed.map((name) => this.env.get(name)!), ...outer])], selves });
    this.here!.sites.push(ROUND);
    for (const [name, id] of phis) this.graph.nodes.get(id)!.inputs.push(this.env.get(name)!);
    head.from.push({ block: this.here!.id });
    this.here!.end = { kind: 'goto', to: head.id };
    this.open = undefined;
  }
  /** The way being written down leaves these loops: what was computed in them goes on under another name. */
  leave(rounds: Round[] = [], also: number[] = []): number[] {
    if (!rounds.length) return also;
    const { block, side, env, at } = this.open!;
    const from = tfBlock(this.graph, block);
    const made = this.block([{ block, ...(side ? { side } : {}) }]);
    if (side) (from.end as { yes: number })[side as 'yes'] = made.id; else from.end = { kind: 'goto', to: made.id };
    made.exits = rounds.map((round) => round.loop);
    const names = new Map<number, number>();
    const out = (id: number) => {
      const inside = rounds.filter((round) => this.born.get(id)! >= round.first);
      if (!inside.length || /Constant$/.test(this.graph.nodes.get(id)!.op)) return id;
      if (!names.has(id)) names.set(id, this.add('LoopExitValue', [id], { block: made.id }));
      return names.get(id)!;
    };
    this.open = { block: made.id, env: new Map([...env].map(([name, id]) => [name, out(id)])), turn: 0, at };
    return also.map(out);
  }
  bind(label: Label) { this.waiting.push(...label); }
  private go(label: Label, side?: 'yes' | 'no') { label.push({ ...this.open!, env: new Map(this.open!.env), side, turn: this.turn++ }); }
  jump(label: Label) { if (!this.enter()) return; this.leave(label.leaves); this.go(label, this.open!.side); this.open = undefined; }
  branch(condition: number, yes: Label, no: Label, next: 'yes' | 'no') {
    this.here!.end = { kind: 'branch', condition, yes: -1, no: -1 };
    const stay = this.open!;
    const side = next === 'yes' ? 'no' : 'yes';
    this.open = { ...stay, env: new Map(stay.env), side };
    const to = next === 'yes' ? no : yes;
    this.leave(to.leaves);
    this.go(to, this.open.side);
    this.open = { ...stay, env: new Map(stay.env), side: next };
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
/** The names that are still read on some way: from the start of an operator on, once it is done, and from the head of a loop on. */
interface Needed { before: Map<number, Set<string>>; after: Map<number, Set<string>>; heads: Map<number, Set<string>> }
/** Whether `continue` is used for the loop around these statements. */
const goesOn = (list: TfStmt[]): boolean => list.some((item) => item.kind === 'continue' || (item.kind === 'if' && (goesOn(item.then) || goesOn(item.otherwise ?? []))));
const itself = (item: TfStmt) => item.kind === 'assign' && item.value.kind === 'name' && item.value.name === item.name;
function namesNeeded(fn: TfFunction): Needed {
  type Names = Set<string>;
  const [before, after, heads] = [new Map<number, Names>(), new Map<number, Names>(), new Map<number, Names>()];
  const none: Names = new Set();
  /** The object of a read or a write has a name, or it was found just before and waits. */
  const object = (expr: TfExpr, rest: Names) => (expr.kind === 'name' ? new Set([...rest, expr.name]) : rest);
  const read = ({ site, object: from }: TfExpr & { kind: 'load' }, rest: Names): Names => { after.set(site, rest); before.set(site, object(from, rest)); return expression(from, before.get(site)!); };
  const expression = (expr: TfExpr, rest: Names, chained = false): Names => {
    switch (expr.kind) {
      case 'constant':
      case 'held': return rest;
      case 'name': return new Set([...rest, expr.name]);
      case 'load': return read(expr, rest);
      case 'choice': return condition(expr.condition, expression(expr.yes, rest), expression(expr.no, rest));
      case 'call': {
        before.set(expr.site, rest);
        after.set(expr.site, rest);
        const names = expr.args.reduceRight((names, item) => expression(item, names), rest);
        if (expr.method) return read(expr.method, names);
        before.set(expr.site + TF_LOOKUP, names);
        after.set(expr.site + TF_LOOKUP, names);
        return names;
      }
      case 'operator': {
        before.set(expr.site, rest);
        after.set(expr.site, rest);
        const args = argsInOrder(expr, chained);
        return args.reduceRight((names, item) => expression(item, names, args[0] === expr.args[0] && chains(expr)(item)), rest);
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
  const statements = (list: TfStmt[], rest: Names, out: { break: Names; continue: Names }, last = false): Names => list.reduceRight((names, item, index) => {
    switch (item.kind) {
      case 'run': return expression(item.value, names);
      case 'return': return expression(item.value, none);
      case 'store': {
        after.set(item.site, names);
        before.set(item.site, object(item.object, names));
        const inner = expression(item.value, before.get(item.site)!);
        return item.object.kind === 'name' ? inner : expression(item.object, inner);
      }
      // `r = r` is nothing at all, unless a jump or the head of a loop comes next: up to there V8 puts off loading r.
      case 'assign': return itself(item) && !(index === list.length - 1 ? !last : /^(break|continue|loop)$/.test(list[index + 1].kind)) ? names : expression(item.value, new Set([...names].filter((name) => name !== item.name)));
      case 'if': return condition(item.condition, statements(item.then, names, out), statements(item.otherwise ?? [], names, out));
      case 'break': return out.break;
      case 'continue': return out.continue;
      case 'loop': {
        // What a round needs, the round before has to leave behind: repeat until nothing is added.
        for (let head = heads.get(item.loop) ?? none; ;) {
          const next = statements(item.step, head, out);
          // What a `for` does after a round follows the body directly, unless `continue` jumps there.
          const body = statements(item.body, next, { break: names, continue: next }, item.step.length > 0 && !goesOn(item.body));
          const start = item.condition ? condition(item.condition, body, names) : body;
          const grown = new Set([...head, ...start]);
          heads.set(item.loop, grown);
          if (grown.size === head.size) return start;
          head = grown;
        }
      }
    }
  }, rest);
  statements(fn.body, none, { break: none, continue: none }, true);
  return { before, after, heads };
}
/** The names to which these statements give a new value. */
const assigned = (list: TfStmt[]): string[] => list.flatMap((item) => (item.kind === 'assign' ? (itself(item) ? [] : [item.name]) : item.kind === 'if' ? assigned([...item.then, ...(item.otherwise ?? [])]) : item.kind === 'loop' ? assigned([...item.body, ...item.step]) : []));
/** Calls that run less often than this for every run of the code stay calls. */
export const TF_LEAST = 0.15;
/** A function with no more bytes of bytecode than this is small. */
export const TF_SMALL = 27;
/** What decides which calls are replaced by what the function does. */
export interface TfInlining { /** The graph in which the calls are still calls. */ plain: TfGraph; /** How often the interpreter has run each function from its start. */ runs: Map<string, number>; /** No call is replaced. */ off: boolean; /** What is known about the methods, by the read of each. */ plans: Map<string, TfPlan> }
/** Which function a method turns out to be, once the compiler has looked at the maps of the object. */
export interface TfPlan { /** One for each way of finding it; none if nobody knows. */ names: string[]; /** Only the feedback of the call says so: the code has to ask. */ check?: boolean }
/** Tells apart the same place in different copies of a function. */
export const tfKeyOf = (graph: Pick<TfGraph, 'inlined'>, site: number) => [...tfPath(graph, site), tfOrigin(site)].join('>');
/** `site` is the read of a method, `seen` what the call has noted. */
export function tfPlan({ ways }: TfRead, seen: TfTarget | undefined): TfPlan {
  // A method that was never replaced is a constant, and so is a property that is not there.
  if (ways.length && ways.every((way) => (way.method ? !way.method.written : way.index === undefined))) return { names: ways.every((way) => way.method) ? ways.map((way) => way.method!.fn) : [] };
  return seen && !seen.many ? { names: [seen.target], check: true } : { names: [] };
}
/** Where the code of one function goes: in place of a call, or not. */
interface Place { id: number; often: number; /** What the functions around need later, and the objects that are `this` there. */ outer: number[]; around: number[]; /** Where a `return` goes on. */ done?: Label }
/** V8 replaces calls of small functions while it walks over the graph. Those of longer ones have to wait: then the most
 * frequent call is next, or the last one that was found. */
function takeTurns(inlined: TfInlined[]) {
  // The functions that one call may lead to go in together.
  const waiting: { items: TfInlined[]; found: number }[] = [];
  let found = 0;
  const open = (id: number, turn: number) => {
    const inner = inlined.filter((item) => tfInside(item.site) === id);
    const groups = [...new Set(inner.map((item) => item.site))].map((site) => inner.filter((item) => item.site === site));
    const small = (items: TfInlined[]) => items.every((item) => item.size <= TF_SMALL);
    for (const items of groups) if (!small(items)) waiting.push({ items, found: found++ });
    for (const items of groups) if (small(items)) for (const item of items) { item.turn = turn; open(item.id, turn); }
  };
  open(0, 0);
  for (let turn = 1; waiting.length; turn++) {
    const { items } = waiting.sort((a, b) => b.items[0].often - a.items[0].often || b.found - a.found).shift()!;
    for (const item of items) { item.turn = turn; open(item.id, turn); }
  }
}
/** Step 1: the operators become nodes; the feedback decides which. With `inlining` the functions that are called are written down in place of the calls. */
export function tfBuild({ fn: whole, helpers, sites, smi }: Pick<TfSource, 'fn' | 'helpers' | 'sites' | 'smi'>, hints: (TfFeedback | undefined)[], inlining?: TfInlining): TfGraph {
  const env: Env = new Map();
  const make = new Builder(env, inlining?.plain);
  whole.params.forEach((name, index) => env.set(name, make.add('Parameter', [], { value: index + 1 })));
  const functions = [...helpers, whole];
  const write = (fn: TfFunction, { id: inside, often: parent, outer, around, done: out }: Place) => {
    const selves = fn.params[0] === 'this' ? [...around, make.env.get('this')!] : around;
    const mark = (site: number) => site + inside * TF_INSIDE;
    /** An operator that never ran says nothing about its operands: the code ends here, and the interpreter goes on. */
    const unseen = (site: number, resume: number, reason: string) => { make.add('Deoptimize', [], { site: mark(site), resume, value: reason, keeps: make.graph.points.get(resume), ordered: true }); make.finish({ kind: 'stop' }); return -1; };
    const names = namesNeeded(fn);
    const asked = tfHoleChecks(fn);
    /** What the interpreter needs of this function. For one that is written down in place of a call that is always all parameters. */
    const values = (needed: Set<string>) => [...needed, ...(inside ? fn.params : [])].map((name) => make.env.get(name)!);
    /** Values computed for an operator that still waits for its other side. */
    const pending: number[] = [];
    /** A call may change anything, so what the interpreter needs behind it is written down. */
    const behind = (site: number) => [...new Set([...values(names.after.get(site)!), ...pending, ...outer])].filter((id) => !/^(Parameter|.*Constant)$/.test(make.graph.nodes.get(id)!.op));
    const rounds: Round[] = [];
    const point = (site: number, inputs: number[] = []) => make.site(mark(site), () => [...new Set([...values(names.before.get(site)!), ...pending, ...inputs, ...outer])]);
    /** Leaves the value in CHOSEN. In `a ? x : b ? y : z` all three ways lead to one place. */
    const choose = (expr: TfExpr & { kind: 'choice' }, done: Label) => {
      const [yes, no] = [label(), label()];
      condition(expr.condition, yes, no, 'yes');
      for (const [way, value] of [[yes, expr.yes], [no, expr.no]] as const) {
        make.bind(way);
        if (way === no && value.kind === 'choice') { choose(value, done); return; }
        const id = expression(value);
        if (make.enter()) make.env.set(CHOSEN, id);
        if (way === yes) make.jump(done);
      }
    };
    /** The operators of this function. */
    const own = sites.slice(fn.first, functions[functions.indexOf(fn) + 1]?.first);
    /** `new C(…)`: makes the object, then the constructor runs as any other function does, with the new object as `this`. */
    const construct = ({ site, callee, args }: TfExpr & { kind: 'call' }): number => {
      if (!make.enter()) return -1;
      const waits = pending.length;
      // The methods of a class find its name in an object of their own, and V8 does not take what stands there for constant.
      const own = fn.inner && fn.of === callee;
      if (own) {
        const look = site + TF_LOOKUP;
        const more = { site: mark(look), ordered: true };
        pending.push(make.add('JSLoadContext', [make.scope(callee)], { ...more, value: callee }));
        if (asked.has(site)) make.add('ThrowReferenceErrorIfHole', [pending.at(-1)!], { ...more, keeps: behind(look), selves });
      }
      // If the class is not there yet, an exception is made: the interpreter cannot go on in front of that any more.
      if (asked.has(site)) make.wrote();
      for (const item of args) pending.push(expression(item));
      const inputs = pending.splice(waits);
      if (!make.enter()) return -1;
      const at = point(site, inputs);
      const [found] = own ? inputs.splice(0, 1) : [];
      const hint = hints[site] as TfTarget | undefined;
      if (!hint) return unseen(site, at, TF_UNSEEN.construct);
      const often = inlining ? (hint.count / inlining.runs.get(fn.name)!) * parent : undefined;
      if (found !== undefined && inlining && !inlining.off) make.late('CheckIf', [make.late('ReferenceEqual', [found, make.callee(callee)], { site: mark(site) })], { site: mark(site), value: 'WrongCallTarget', ordered: true });
      if (often === undefined || inlining!.off || often < TF_LEAST) {
        const id = make.add('JSConstruct', inputs, { site: mark(site), value: callee, often, ordered: true, keeps: behind(site), selves });
        make.wrote();
        return id;
      }
      make.skip(mark(site));
      const target = helpers.find((item) => item.maker && item.of === callee)!;
      const from = make.spot;
      const made = make.late('JSCreate', [], { site: mark(site), value: callee, ordered: true });
      const given = [made, ...inputs];
      const after = [...new Set([...values(names.after.get(site)!), ...pending, ...outer, made])];
      const mine = make.env;
      const id = make.graph.inlined.push({ id: make.graph.inlined.length + 1, site: mark(site), callee, args: given, often, size: tfSize(target, smi), from, turn: 0 });
      const done = label();
      make.inside = id;
      make.env = new Map(target.params.map((name, index) => [name, given[index]]));
      make.wrote();
      write(target, { id, often, outer: after, around: selves, done });
      make.bind(done);
      const back = make.enter();
      if (back) make.graph.inlined[id - 1].to = make.spot;
      make.inside = inside;
      if (!back) return -1;
      make.env = mine;
      make.wrote();
      return made;
    };
    const call = ({ site, callee, args, method }: TfExpr & { kind: 'call' }): number => {
      if (!make.enter()) return -1;
      const hint = hints[site] as TfTarget | undefined;
      const look = site + TF_LOOKUP;
      if (!method) point(look);
      const waits = pending.length;
      if (method) {
        const id = read(method);
        if (id < 0) return -1;
        pending.push(id, make.graph.nodes.get(id)!.inputs[0]);
      }
      const spot = make.spot;
      // What the name stands for has been noted, too: once it is known, nothing has to be looked up.
      if (!method && (!inlining || !own.some((item) => item.kind === 'call' && !item.method && item.callee === callee && hints[item.site]))) { pending.push(make.add('JSLoadGlobal', [], { site: mark(look), value: callee, ordered: true, keeps: behind(look), selves })); }
      if (!method) make.wrote();
      for (const item of args) pending.push(expression(item));
      const inputs = pending.splice(waits);
      if (!make.enter()) return -1;
      const at = point(site, inputs);
      if (!hint) return unseen(site, at, TF_UNSEEN.call);
      const often = inlining ? (hint.count / inlining.runs.get(fn.name)!) * parent : undefined;
      const [target, given] = method ? [inputs[0], inputs.slice(1)] : [-1, inputs];
      const plan: TfPlan | undefined = method ? inlining?.plans.get(tfKeyOf(make.graph, mark(method.site))) : { names: [callee] };
      const same = (name: string) => make.late('ReferenceEqual', [target, make.callee(name)], { site: mark(site) });
      if (plan?.check) make.late('CheckIf', [same(plan.names[0])], { site: mark(site), value: 'WrongCallTarget', ordered: true });
      /** What `function` makes sees an object as `this`, whatever it is called on; a method of a class takes what it gets. */
      const receiver = (name: string) => (method && name.includes('#') ? [make.late('ConvertReceiver', [given[0]], { site: mark(site) }), ...given.slice(1)] : given);
      if (often === undefined || inlining!.off || often < TF_LEAST || !plan?.names.length) {
        const [only, ...others] = plan?.names ?? [];
        const open = !only || others.length > 0;
        const id = make.add('JSCall', open ? inputs : receiver(only), { site: mark(site), value: open ? callee : only, ...(open && { open }), often, ordered: true, keeps: behind(site), selves });
        make.wrote();
        return id;
      }
      const after = [...new Set([...values(names.after.get(site)!), ...pending, ...outer])];
      make.skip(mark(site));
      const [mine, whole] = [make.env, label()];
      /** Writes down what the function does; its result is in CHOSEN. */
      const place = (name: string) => {
        const target = helpers.find((item) => item.name === name)!;
        const id = make.graph.inlined.push({ id: make.graph.inlined.length + 1, site: mark(site), callee: name, args: given, often, size: tfSize(target, smi), from: make.spot, turn: 0 });
        const done = label();
        // The function has names of its own; nothing it does can change those of its caller.
        make.inside = id;
        const own = method && name.includes('#') ? [make.add('ConvertReceiver', [given[0]], { site: site + id * TF_INSIDE }), ...given.slice(1)] : given;
        make.graph.inlined[id - 1].args = own;
        make.env = new Map(target.params.map((name, index) => [name, own[index]]));
        make.wrote();
        write(target, { id, often, outer: after, around: selves, done });
        make.bind(done);
        const back = make.enter();
        if (back) make.graph.inlined[id - 1].to = make.spot;
        make.inside = inside;
        return back;
      };
      const [last] = plan.names.slice(-1);
      if (plan.names.length > 1 && make.here!.id === spot.block && make.here!.order.length === spot.index) make.graph.nodes.get(target)!.straight = true;
      for (const name of plan.names) {
        const other = label();
        if (name !== plan.names[0] && !make.enter()) return -1;
        if (name !== last) make.branch(same(name), label(), other, 'yes');
        if (plan.names.length > 1 && !make.enter()) return -1;
        const back = place(name);
        if (plan.names.length === 1 && !back) return -1;
        if (plan.names.length > 1 && back) { make.env = new Map([...mine, [CHOSEN, make.env.get(CHOSEN)!]]); make.wrote(); make.jump(whole); }
        make.bind(other);
      }
      make.bind(whole);
      // The plain graph has no Phi here, so this one takes a number behind all of it.
      make.inside = -1;
      const on = make.enter();
      make.inside = inside;
      if (!on) return -1;
      const value = make.env.get(CHOSEN)!;
      make.env = mine;
      make.wrote();
      return value;
    };
    /** The object that `p.a.x += 1` has found for its read and its write. */
    let found = -1;
    const read = (expr: TfExpr & { kind: 'load' }): number => {
      const object = expr.object.kind === 'held' ? found : expression(expr.object);
      if (!make.enter()) return -1;
      const at = point(expr.site, [object]);
      if (!hints[expr.site]) return unseen(expr.site, at, TF_UNSEEN.load);
      const id = make.add('JSLoadNamed', [object], { site: mark(expr.site), value: expr.field, ordered: true, keeps: behind(expr.site), selves });
      make.wrote();
      return id;
    };
    /** In a condition `!==` is `===` with the two ways exchanged. */
    const expression = (expr: TfExpr, chained = false, turned = false): number => {
      switch (expr.kind) {
        case 'constant': return make.enter() ? make.constant(expr.value) : -1;
        case 'name': return make.enter() ? make.env.get(expr.name)! : -1;
        case 'held': return found;
        case 'load': return read(expr);
        case 'choice': {
          const done = label();
          choose(expr, done);
          make.bind(done);
          return make.enter() ? make.env.get(CHOSEN)! : -1;
        }
        case 'call': return expr.fresh ? construct(expr) : call(expr);
      }
      const args = argsInOrder(expr, chained);
      const inputs = args.map((item) => { const id = expression(item, args[0] === expr.args[0] && chains(expr)(item)); pending.push(id); return id; });
      pending.splice(pending.length - inputs.length);
      if (!make.enter()) return -1;
      const { site, operator } = expr;
      const not = (id: number) => (operator === '!==' && !turned ? make.add('BooleanNot', [id], { site: mark(site) }) : id);
      // There is only one undefined, one null, one true and one false: comparing the words is enough, and nothing was noted.
      if (tfOddSide(expr.args)) return not(make.add('ReferenceEqual', tfOddSide([args[0]]) ? inputs.reverse() : inputs, { site: mark(site) }));
      const at = point(site, inputs);
      const hint = hints[site] as TfHint | undefined;
      if (!hint) return unseen(site, at, TF_UNSEEN[tfIsUnary(operator) ? 'unary' : tfIsCompare(operator) ? 'compare' : 'binary']);
      const more = { site: mark(site), hint, ordered: true };
      const word = TF_BUILTIN[operator];
      // Comparing like this changes nothing and calls nothing of the program, so the interpreter may still go on in front of it.
      if (tfIsEquality(operator)) return not(make.add('JSStrictEqual', inputs, more));
      // For a comparison V8 does not speculate on true, null and undefined.
      if (hint === 'Any' || hint === 'String' || (hint === 'NumberOrOddball' && tfIsCompare(operator))) {
        const id = make.add(`JS${word}`, inputs, { ...more, keeps: behind(site), selves });
        make.wrote();
        return id;
      }
      if (operator === 'neg') return make.add('SpeculativeNumberMultiply', [inputs[0], make.constant(-1)], more);
      if (operator === 'inc' || operator === 'dec') { inputs.push(make.constant(1)); return make.add(`${hint === 'SignedSmall' ? 'SpeculativeSafeInteger' : 'SpeculativeNumber'}${operator === 'inc' ? 'Add' : 'Subtract'}`, inputs, more); }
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
        const value = expression(item.value, false, true);
        if (!make.enter()) return;
        const turned = item.value.kind === 'operator' && item.value.operator === '!==';
        make.branch(item.value.kind === 'operator' ? value : make.add('ToBoolean', [value]), turned ? no : yes, turned ? yes : no, turned === (next === 'yes') ? 'no' : 'yes');
        return;
      }
      const right = label();
      if (item.kind === 'and') condition(item.left, right, no, 'yes'); else condition(item.left, yes, right, 'no');
      make.bind(right);
      condition(item.right, yes, no, next);
    };
    const statements = (list: TfStmt[]) => {
      for (const item of list) {
        if (item.kind === 'if') {
          const [yes, no, done] = [label(), label(), label()];
          condition(item.condition, yes, no, 'yes');
          make.bind(yes);
          statements(item.then);
          if (item.otherwise) make.jump(done);
          make.bind(no);
          if (item.otherwise) statements(item.otherwise);
          make.bind(done);
          continue;
        }
        if (item.kind === 'loop') {
          if (!make.enter()) continue;
        const needed = [...names.heads.get(item.loop)!];
          const changed = new Set(assigned([...item.body, ...item.step]));
          const round = make.repeat(needed.filter((name) => changed.has(name)), needed, [...outer, ...(inside ? fn.params.map((name) => make.env.get(name)!) : [])], selves);
          if (!round) continue;
          rounds.unshift(round);
          const yes = label();
          if (item.condition) { condition(item.condition, yes, round.breaks, 'yes'); make.bind(yes); }
          statements(item.body);
          make.bind(round.continues);
          statements(item.step);
          make.again(round);
          rounds.shift();
          make.bind(round.breaks);
          continue;
        }
        if (item.kind === 'break') { make.jump(rounds[0].breaks); continue; }
        if (item.kind === 'continue') { make.jump(rounds[0].continues); continue; }
        const waits = item.kind === 'store' && item.object.kind !== 'name';
        if (waits) pending.push(found = expression(item.object));
        const value = expression(item.value);
        const object = waits ? pending.pop()! : -1;
        if (!make.enter()) continue;
        if (item.kind === 'run') continue;
        if (item.kind === 'assign') { make.env.set(item.name, value); continue; }
        if (item.kind === 'store') {
          const target = item.object.kind === 'name' ? make.env.get(item.object.name)! : object;
          const at = point(item.site, [target, value]);
          if (!hints[item.site]) { unseen(item.site, at, TF_UNSEEN.load); continue; }
          make.add('JSSetNamedProperty', [target, value], { site: mark(item.site), value: item.field, ordered: true, keeps: behind(item.site), selves });
          make.wrote();
          continue;
        }
        const [result] = make.leave(rounds, [value]);
        if (!out) { make.finish({ kind: 'return', value: result }); continue; }
        make.env = new Map([[CHOSEN, result]]);
        make.jump(out);
      }
    };
    statements(fn.body);
  };
  write(whole, { id: 0, often: 1, outer: [], around: [] });
  const graph = tfTrim(make.done());
  takeTurns(graph.inlined);
  // A loop of which nobody has seen the end of a round is none.
  settle(graph);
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
  if (!frames) return used;
  for (const site of tfResume(graph).points) graph.points.get(site)?.forEach(visit);
  for (const block of graph.blocks) for (const id of block.order) graph.nodes.get(id)!.keeps?.forEach(visit);
  return used;
}
/** Drops what nobody needs. */
export function tfTrim(graph: TfGraph, frames = true): TfGraph {
  const used = tfUsed(graph, frames);
  for (const [id, node] of graph.nodes) if (!used.has(id) && node.op !== 'Parameter') {
    graph.nodes.delete(id);
    if (node.op === 'Phi') for (const block of graph.blocks) if (block.id === node.block) block.hung = true;
  }
  return graph;
}
export interface TfScheduled { block: TfBlock; nodes: TfNode[] }
/** The blocks of a loop: everything its head leads to without leaving it. */
export function tfLoopBlocks(graph: TfGraph, head: TfBlock): TfBlock[] {
  const inside = new Set<number>();
  const visit = (id: number) => { const block = tfBlock(graph, id); if (inside.has(id) || block.exits?.includes(head.loop!)) return; inside.add(id); tfNext(block).forEach(visit); };
  visit(head.id);
  return graph.blocks.filter((block) => inside.has(block.id));
}
/** The blocks from which the end of a round can still be reached. */
function roundBlocks(graph: TfGraph, head: TfBlock): Set<number> {
  const inside = new Set([head.id]);
  const visit = (id: number) => { if (inside.has(id)) return; inside.add(id); tfBlock(graph, id).from.forEach((edge) => visit(edge.block)); };
  visit(head.from[1].block);
  return inside;
}
/** The nodes of every block in an order in which they can run. A node that floats goes to the last block that is on every
 * way to its users: early enough for all of them, and not computed where nobody asks for it. If every round of a loop
 * would compute the same, it goes in front of the loop. */
export function tfSchedule(graph: TfGraph): TfScheduled[] {
  const { nodes, blocks } = graph;
  const place = new Map(blocks.map((block, index) => [block.id, index]));
  const above = new Map<number, number>();
  /** The last block that is on every way to both. */
  const shared = (a: number, b: number) => { while (a !== b) if (place.get(a)! > place.get(b)!) a = above.get(a)!; else b = above.get(b)!; return a; };
  for (const block of blocks) if (block.from.length) above.set(block.id, forward(block).map((edge) => edge.block).reduce(shared));
  const under = (id: number | undefined, top: number) => { while (id !== undefined && id !== top) id = above.get(id); return id === top; };
  const loops = blocks.filter((block) => block.loop).map((head) => ({ head, inside: roundBlocks(graph, head) }));
  /** Where a loop could have something computed before it starts, if that adds no work: every round gets to this block. */
  const outside = (id: number): number | undefined => {
    const [loop] = loops.filter((item) => item.inside.has(id)).sort((a, b) => a.inside.size - b.inside.size);
    return loop && (loop.head.id === id || under(loop.head.from[1].block, id)) ? above.get(loop.head.id) : undefined;
  };
  const home = new Map<number, number>();
  const early = new Map<number, number>();
  const uses = new Map<number, number[]>();
  const use = (id: number, block: number) => uses.set(id, [...(uses.get(id) ?? []), block]);
  const order = tfSequence(graph);
  for (const { order: list, end, id } of blocks) {
    list.forEach((item) => home.set(item, id));
    const value = endInput(end);
    if (value !== undefined) use(value, id);
  }
  for (const node of order) early.set(node.id, node.block ?? home.get(node.id) ?? node.inputs.map((id) => early.get(id)!).reduce((a, b) => (place.get(a)! > place.get(b)! ? a : b), blocks[0].id));
  // A Phi uses each input at the end of the way it comes from.
  for (const node of order) if (node.op === 'Phi') node.inputs.forEach((id, index) => use(id, tfBlock(graph, node.block!).from[index].block));
  for (const node of [...order].reverse()) {
    if (node.op === 'Parameter') home.set(node.id, blocks[0].id);
    else if (node.block !== undefined) home.set(node.id, node.block);
    else if (!home.has(node.id)) {
      let at = (uses.get(node.id) ?? [blocks[0].id]).reduce(shared);
      for (let next = outside(at); next !== undefined && under(next, early.get(node.id)!); next = outside(at)) at = next;
      home.set(node.id, at);
    }
    if (node.op !== 'Phi') node.inputs.forEach((id) => use(id, home.get(node.id)!));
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
    for (const node of order) if (node.op === 'Parameter' || node.block !== undefined) visit(node.id);
    block.order.forEach(visit);
    const value = endInput(block.end);
    if (value !== undefined) visit(value);
    // What is left belongs here only because users in several later blocks need it.
    for (const node of order) visit(node.id);
    return { block, nodes: list };
  });
}
/** All nodes, each behind its inputs, and an ordered node behind those that run before it. Only what a round of a loop
 * hands to the next one comes behind the Phi that takes it. */
export function tfSequence(graph: TfGraph, frames = false): TfNode[] {
  const used = tfUsed(graph, frames);
  const heads = new Set(graph.blocks.filter((block) => block.loop).map((block) => block.id));
  const done = new Set<number>();
  const list: TfNode[] = [];
  const visit = (id: number) => {
    if (done.has(id)) return;
    done.add(id);
    const node = graph.nodes.get(id)!;
    if (node.op === 'Phi' && heads.has(node.block!)) visit(node.inputs[0]); else node.inputs.forEach(visit);
    list.push(node);
  };
  for (const node of graph.nodes.values()) if (node.op === 'Parameter') visit(node.id);
  for (const block of graph.blocks) {
    for (const node of graph.nodes.values()) if (node.block === block.id && used.has(node.id)) visit(node.id);
    block.order.forEach(visit);
    const value = endInput(block.end);
    if (value !== undefined) visit(value);
    const head = block.end.kind === 'goto' && tfBlock(graph, block.end.to);
    if (head && head.loop && head.from[1].block === block.id) for (const phi of phisOf(graph, head.id)) if (used.has(phi.id)) visit(phi.inputs[1]);
  }
  if (frames) used.forEach(visit);
  return list;
}
/* ------------------------------------------------------------ properties */

/** Step 2, for a function that uses properties: the maps in the feedback turn a read into a check and a plain load, and a
 * write into checks and a plain store. */
export interface TfRead { site: number; field: string; writes?: boolean; /** Empty where the inline cache has given up. */ ways: TfAccess[]; /** Every map it has seen is out of use. */ lost?: boolean; /** Too many maps were seen here, but the object was checked further up. */ sure?: boolean; /** Objects with this map have never got the property, so nobody knows which map would be next. */ blind?: string; /** What was found for the other maps then: V8 counts on these properties being constant even though it does not use it. */ looked?: TfAccess[]; /** The maps of the objects that the property holds. No object has ever left them, so nothing has to be checked as long as that is so. */ stable?: string[] }
/** They stand where a function begins and where it ends that came in place of a call; `value` is the number of the call. */
const MARK = /^(Begin|End)$/;
const turnOf = (graph: TfGraph, site: number) => (tfInside(site) ? graph.inlined[tfInside(site) - 1].turn : 0);
/** The maps that a check on the way to this place has let through, or the one the object was given there; not where ways meet. */
function tfPassed(graph: TfGraph, at: TfBlock, object: number, maps: TfMaps, stop: number, /** Also what may have changed since. */ loose = false): string[] | undefined {
  const now = turnOf(graph, graph.nodes.get(stop)!.site!);
  /** Something in between may have changed the object. Then only maps count that no object has ever left. */
  let doubt = false;
  const sure = (list: string[]) => (!loose && doubt && list.some((id) => maps.get(id).left) ? undefined : list);
  /** What `new` gives is, for now, still a choice: a constructor could return another object. Only the constructor itself is sure of its `this`. */
  const own = graph.nodes.get(object)!.op === 'JSCreate' ? graph.inlined.findIndex((item) => item.args[0] === object && item.site === graph.nodes.get(object)!.site) + 1 : 0;
  const strange = (node: TfNode) => !!own && tfInside(graph.nodes.get(stop)!.site!) !== own && (node.id === object || tfInside(node.site ?? 0) === own);
  let from: number | undefined = stop;
  walk: for (let block: TfBlock | undefined = at; block;) {
    const until: number | undefined = from === undefined ? undefined : block.order.indexOf(from);
    from = undefined;
    const above: TfNode[] = block.order.slice(0, until).reverse().map((id) => graph.nodes.get(id)!);
    for (const node of above) {
      if (MARK.test(node.op)) {
        // V8 looks at this access before it knows what the function does that is called there.
        if (node.op === 'End' && graph.inlined[node.value as number].turn > now) { const start: TfNode = [...graph.nodes.values()].find((item) => item.op === 'Begin' && item.value === node.value)!; doubt = true; block = homeOf(graph, start.id); from = start.id; continue walk; }
        continue;
      }
      if (!strange(node)) {
        if (node.op === 'CheckMaps' && node.inputs[0] === object) return sure(node.maps!);
        if (node.next && node.inputs[0] === object) return sure([node.next]);
        if (node.id === object && node.born) return sure([node.born]);
      }
      doubt ||= !!node.next || changes(node);
    }
    // The way on which a comparison of maps has succeeded.
    if (!block.loop && block.from.length === 1 && block.from[0].side === 'yes') { const { end } = tfBlock(graph, block.from[0].block); const test = end.kind === 'branch' ? graph.nodes.get(end.condition)! : undefined; if (test?.op === 'CompareMaps' && test.inputs[0] === object) return sure(test.maps!); }
    // Into a loop the way leads past its first round: what was checked before the loop still counts.
    const ways: Set<number> = new Set(forward(block).map((edge) => { const arm = tfBlock(graph, edge.block); return !arm.order.length && arm.from.length === 1 && arm.end.kind === 'goto' && !guarded(graph, arm.from[0]) ? arm.from[0].block : arm.id; }));
    doubt ||= !!block.loop;
    // Two ways that did nothing but choose a value count as one.
    block = ways.size === 1 ? tfBlock(graph, [...ways][0]) : undefined;
  }
  return undefined;
}
export function tfSpecialize(given: TfGraph, hints: (TfFeedback | undefined)[], maps: TfMaps): { graph: TfGraph; reads: TfRead[] } {
  const graph = tfCopy(given);
  const reads: TfRead[] = [];
  const small = tfRange(-(2 ** (maps.smi - 1)), 2 ** (maps.smi - 1) - 1);
  const add = (block: TfBlock, op: string, inputs: number[], more: Partial<TfNode>) => {
    const id = graph.next++;
    graph.nodes.set(id, { id, op, inputs, ordered: true, ...more });
    block.order.push(id);
    return id;
  };
  // From the back, so that the places in front stay right.
  const spots = graph.inlined.flatMap(({ from, to }, value) => [{ op: 'Begin', value, ...from }, ...(to ? [{ op: 'End', value, ...to }] : [])]).sort((a, b) => b.order - a.order);
  for (const { op, value, block, index } of spots) {
    const id = graph.next++;
    graph.nodes.set(id, { id, op, inputs: [], value });
    graph.blocks.find((item) => item.id === block)?.order.splice(index, 0, id);
  }
  for (const node of graph.nodes.values()) if (node.op === 'JSCreate') Object.assign(node, { of: node.value, born: maps.born(node.value as string, 0, false).id, room: maps.fitting(node.value as string, 0) });
  let fresh = Math.max(...graph.blocks.map((block) => block.id)) + 1;
  /** The maps in the order in which the compiler came across them. */
  const order: string[] = [];
  const places = [...graph.nodes.values()].filter((node) => /^(JS(LoadNamed|SetNamedProperty)|ConvertReceiver)$/.test(node.op));
  const constants = new Map<string, number>();
  /** One node for each function and each prototype; what is no longer reached has been cleared away. */
  const fixed = (value: string, what: TfNode['what']) => {
    const key = `${what} ${value}`;
    if (!graph.nodes.has(constants.get(key)!)) { constants.set(key, graph.next); graph.nodes.set(graph.next, { id: graph.next++, op: 'HeapConstant', inputs: [], value, what }); }
    return constants.get(key)!;
  };
  for (const node of places.sort((a, b) => turnOf(graph, a.site!) - turnOf(graph, b.site!))) {
    const writes = node.op === 'JSSetNamedProperty';
    const site = node.site!;
    if (node.op === 'ConvertReceiver') {
      // Whose map is known on the way to the call is an object. For a call that stays one, V8 looks only at the type.
      const start = tfInside(site) ? [...graph.nodes.values()].find((item) => item.op === 'Begin' && item.value === tfInside(site) - 1) : undefined;
      const home = start && homeOf(graph, start.id);
      if (home && start && tfPassed(graph, home, node.inputs[0], maps, start.id, true)) { replace(graph, node.id, node.inputs[0]); graph.nodes.delete(node.id); }
      continue;
    }
    const field = node.value as string;
    const cache = hints[tfOrigin(site)] as TfCache;
    const [object, given] = node.inputs;
    const block = homeOf(graph, node.id);
    if (!block) continue;
    const seen = cache.maps.flatMap((id) => maps.current(id)?.id ?? []);
    for (const id of seen) if (!order.includes(id)) order.push(id);
    const passed = tfPassed(graph, block, object, maps, node.id);
    // What was checked further up is worth more than what was seen here, even if too much was seen here.
    for (const id of passed ?? []) if (!order.includes(id)) order.push(id);
    const all = tfAccesses(passed ? order.filter((id) => passed.includes(id)) : seen, field, maps, writes);
    for (const { next } of all) if (next && !order.includes(next)) order.push(next);
    const blind = writes ? all.find((way) => way.index === undefined)?.maps[0] : undefined;
    const ways = blind ? [] : all;
    if (!cache.many && !seen.length) {
      // As good as no feedback at all.
      const resume = tfResume(graph).resume.get(site)!.site;
      reads.push({ site, field, ...(writes && { writes }), ways: [], lost: true });
      block.order.splice(block.order.indexOf(node.id));
      add(block, 'Deoptimize', [], { site, resume, value: TF_UNSEEN.load, keeps: graph.points.get(resume) });
      cut(graph, block);
      block.end = { kind: 'stop' };
      settle(graph);
      continue;
    }
    const read: TfRead = { site, field, ...(writes && { writes }), ...(cache.many && ways.length && { sure: true }), ...(blind && { blind, looked: all }), ways };
    const stable = new Set<string>();
    reads.push(read);
    if (!ways.length) { if (!cache.many) node.blind = true; continue; }
    const rest = block.order.splice(block.order.indexOf(node.id)).slice(1);
    /** Properties that have no place inside the object are in an array of their own. */
    const array = (into: TfBlock) => add(into, 'LoadField', [object], { site, value: PROPERTIES, index: OUTSIDE, type: { ...NOTHING, list: true } });
    const load = (into: TfBlock, way: TfAccess): number => {
      if (way.index === undefined) { const id = graph.next++; graph.nodes.set(id, { id, op: 'HeapConstant', inputs: [], gap: true }); return id; }
      if (way.method && !way.method.written) return fixed(way.method.fn, 'function');
      if (way.method) {
        // It has been replaced once and may be again: the prototype, which the map stands for, is asked each time.
        const list = add(into, 'LoadField', [fixed(way.method.of, 'prototype')], { site, value: PROPERTIES, index: OUTSIDE, type: { ...NOTHING, list: true } });
        return add(into, 'LoadField', [list], { site, value: field, index: way.index, apart: true, type: ANY, field: way.rep, pointer: true });
      }
      const type = way.rep === 'Smi' ? small : way.rep === 'Double' ? { ...NOTHING, box: true } : way.kind || way.kinds ? { ...NOTHING, object: true } : ANY;
      // As long as no object leaves its map, the map of the property says which one the object there has.
      const sure = way.kind !== undefined && !maps.get(way.kind).left && !maps.get(way.kind).dead;
      if (sure) stable.add(way.kind!);
      const id = add(into, 'LoadField', [way.apart ? array(into) : object], { ...(sure && { holds: way.kind }), site, value: field, index: way.index, ...(way.apart && { apart: true }), type, owner: way.owner, field: way.rep, pointer: way.rep === 'HeapObject' });
      return way.rep === 'Double' ? add(into, 'LoadField', [id], { site, value: BOXED, index: IN_BOX, type: NUMBER, field: way.rep, owner: way.owner }) : id;
    };
    /** What the property cannot hold is found out before anything is written. */
    const store = (into: TfBlock, { maps: [from], rep, kind, index, apart, owner, next }: TfAccess): number => {
      const place = apart ? array(into) : object;
      // No object with this map has had the property written, and other code may take it for constant: the interpreter has to do it.
      if (owner && !next) { const no = graph.next++; graph.nodes.set(no, { id: no, op: 'HeapConstant', inputs: [], value: false }); return add(into, 'CheckIf', [no], { site, value: 'StoreToConstant' }); }
      const check = { Smi: 'CheckSmi', HeapObject: 'CheckHeapObject', Double: 'CheckNumber', Tagged: undefined }[rep!];
      if (kind) add(into, 'CheckMaps', [given], { site, maps: [kind] });
      const value = check && !kind ? add(into, check, [given], { site, ...(rep !== 'Double' && { bound: small }) }) : given;
      const put = (into: TfBlock, target: number, value: number) => add(into, 'StoreField', [target, value], { site, value: field, index, ...(apart && { apart }), field: rep, owner });
      if (next) {
        // A number that may be a fraction gets a box of its own.
        const kept = rep === 'Double' ? add(into, 'Allocate', [value], { site, value: 'HeapNumber', type: { ...NOTHING, box: true }, owner }) : value;
        const swap = () => add(into, 'StoreField', [object], { site, value: MAP, next });
        if (tfHasRoom(maps.get(from))) { swap(); return put(into, place, kept); }
        // No place is left: a longer array takes over what the old one holds. The object gets it together with the new map.
        const longer = add(into, 'Allocate', [place], { site, value: `PropertyArray ${tfArraySize(maps.get(next))}`, held: maps.get(from).names.slice(maps.get(from).room), type: { ...NOTHING, list: true } });
        put(into, longer, kept);
        swap();
        return add(into, 'StoreField', [object, longer], { site, value: PROPERTIES, index: OUTSIDE, field: 'HeapObject' });
      }
      if (rep !== 'Double') return put(into, place, value);
      const box = add(into, 'LoadField', [place], { site, value: field, index, ...(apart && { apart }), type: { ...NOTHING, box: true }, owner });
      return add(into, 'StoreField', [box, value], { site, value: BOXED, index: IN_BOX, field: rep });
    };
    const access = writes ? store : load;
    const { end } = block;
    const later = block.sites.splice(block.sites.indexOf(site) + 1);
    const more: TfBlock[] = [];
    const make = (from: TfEdge[]): TfBlock => { const made: TfBlock = { id: fresh++, from, order: [], sites: [], end: { kind: 'stop' } }; more.push(made); return made; };
    let here = block;
    const found: { block: TfBlock; value: number }[] = [];
    ways.forEach((way, index) => {
      if (index === ways.length - 1) { add(here, 'CheckMaps', [object], { site, maps: way.maps, migrates: way.maps.some((id) => maps.get(id).target) }); found.push({ block: here, value: access(here, way) }); return; }
      const condition = add(here, 'CompareMaps', [object], { site, maps: way.maps, twice: way.twice });
      const [yes, no] = [make([{ block: here.id, side: 'yes' }]), make([{ block: here.id, side: 'no' }])];
      here.end = { kind: 'branch', condition, yes: yes.id, no: no.id };
      found.push({ block: yes, value: access(yes, way) });
      here = no;
    });
    let value = found[0].value;
    let last = here;
    if (found.length > 1) {
      last = make(found.map((item) => ({ block: item.block.id })));
      for (const item of found) item.block.end = { kind: 'goto', to: last.id };
      if (!writes) {
        value = graph.next++;
        graph.nodes.set(value, { id: value, op: 'Phi', inputs: found.map((item) => item.value), block: last.id });
      }
      for (const id of new Set(tfNext({ ...block, end }))) for (const edge of tfBlock(graph, id).from) if (edge.block === block.id) edge.block = last.id;
      graph.blocks.splice(graph.blocks.indexOf(block) + 1, 0, ...more);
    }
    last.order.push(...rest);
    last.sites.push(...later);
    last.end = end;
    if (node.straight && found.length > 1) straighten(graph, node.id, last, value, found);
    else if (!writes) replace(graph, node.id, value);
    if (stable.size) read.stable = [...stable];
    graph.nodes.delete(node.id);
  }
  for (const block of graph.blocks) block.order = block.order.filter((id) => !MARK.test(graph.nodes.get(id)!.op));
  return { graph: tfTrim(graph), reads };
}
/** Each way for a map leads to one function: it can go there at once, instead of meeting the others and being told apart from them again. */
function straighten(graph: TfGraph, load: number, meeting: TfBlock, value: number, ways: { block: TfBlock; value: number }[]) {
  const passed = new Set<TfBlock>();
  for (const way of ways) {
    let at = meeting;
    let from: TfEdge = { block: at.id };
    for (;;) {
      const { end } = at;
      const test = end.kind === 'branch' ? graph.nodes.get(end.condition)! : undefined;
      if (end.kind !== 'branch' || test?.op !== 'ReferenceEqual' || test.inputs[0] !== load) break;
      passed.add(at);
      const side = alike(graph, way.value, test.inputs[1]) ? 'yes' : 'no';
      from = { block: at.id, side };
      at = tfBlock(graph, end[side]);
      if (side === 'yes') break;
    }
    way.block.end = { kind: 'goto', to: at.id };
    at.from = at.from.map((edge) => (edge.block === from.block && edge.side === from.side ? { block: way.block.id } : edge));
    // A method that does nothing leaves no block of its own: what follows is reached on other ways, too.
    if (at.from.length > 1) way.block.sites.push(...meeting.sites); else at.sites.unshift(...meeting.sites);
  }
  graph.blocks = graph.blocks.filter((block) => !passed.has(block));
  graph.nodes.delete(value);
  // On each way it is a constant, which the interpreter can be given without computing anything.
  const others = (ids: number[]) => ids.filter((id) => id !== load);
  graph.points.forEach((ids, site) => graph.points.set(site, others(ids)));
  for (const node of graph.nodes.values()) if (node.keeps) node.keeps = others(node.keeps);
}
/** Texts that V8 itself holds for good, measured one by one: the garbage collector never moves or frees them. */
const LASTING = new Set(['', ...'0 1 undefined true false null NaN Infinity -Infinity length name value number string object function boolean symbol bigint default done next return throw raw index input get set constructor prototype toString valueOf message stack cause this eval arguments async await let of id type size error Error Array Object String Number Boolean Date Map Set Promise Symbol keys code ok exec year month day hour minute second style unit week weekday locale currency calendar source target first list apply bind caller callee groups indices configurable enumerable writable .'.split(' ')]);
const BOXED = 'HeapNumber.value';
const IN_BOX = -1;
/** Where an object keeps the array with the properties it has no place for, and where it keeps its map. */
const PROPERTIES = 'JSObject.properties';
const OUTSIDE = -2;
const MAP = 'JSObject.map';
/** The same number for whatever has the same distance from the start of its object: an array has one word less in front. */
const placeOf = (node: TfNode) => (node.apart ? node.index! - 1 : node.index!);
/** Whether a node runs code that could change objects. */
const changes = ({ op, still }: TfNode) => (op === 'Call' && !still) || (op.startsWith('JS') && op !== 'JSStackCheck' && op !== 'JSStrictEqual');
/** What a property is known to hold: the value last read or written, and whether it is a number out of its box. */
interface Held { value: number; name: string; boxed: boolean; rep?: TfFieldRep; owner?: object }
/** For each property, by its place in the object, what is known of which object. */
type Known = Map<number, Map<number, Held>>;
/** Two parameters may be the same object, and so may two boxes: a write to one may change the other. `apart` tells which objects it cannot reach. */
function overwrite(known: Known, index: number, name: string, apart: (other: number) => boolean): Known {
  const kept = [...(known.get(index) ?? [])].filter(([other, held]) => (held.name && held.name !== name) || apart(other));
  return new Map([...known, [index, new Map(kept)]]);
}
/** What is known already is not read again: a property that was read or written before, and maps that have been checked.
 * A property that nobody has ever written keeps its value whatever happens. */
function forget(graph: TfGraph, tidied: TfTidy[]): TfMerge[] {
  const never: number[] = [];
  /** The value itself, whatever has been checked about it on the way. */
  const root = (id: number): number => { const node = graph.nodes.get(id)!; return /^(TypeGuard|CheckHeapObject)$/.test(node.op) ? root(node.inputs[0]) : id; };
  interface State { maps: Map<number, string>; fields: Known; constant: Known }
  const merged: TfMerge[] = [];
  /** Objects with a check that stays. */
  const checked = new Set<number>();
  const states = new Map<number, State>();
  const both = <Key, Item>(list: Map<Key, Item>[], same = (a: Item, b: Item | undefined) => a === b) => new Map([...(list[0] ?? [])].filter(([key, item]) => list.every((other) => same(item, other.get(key)))));
  /** What was only just made is neither what somebody has handed in, nor anything else that was made here. */
  const apart = (a: number, b: number) => { const [one, two] = [a, b].map((id) => graph.nodes.get(id)?.op ?? ''); return a !== b && ((one === 'Allocate' && /^(Allocate|Parameter|HeapConstant)$/.test(two)) || (two === 'Allocate' && /^(Parameter|HeapConstant)$/.test(one))); };
  /** The maps of all objects that cannot be this one. */
  const others = (known: Map<number, string>, object: number) => new Map([...known].filter(([other]) => apart(other, object)));
  /** What a new object holds before anything is written into it. */
  const blank = (what?: 'array') => {
    const found = [...graph.nodes.values()].find((node) => node.op === 'HeapConstant' && (what ? node.what === what : node.gap));
    if (found) return found.id;
    graph.nodes.set(graph.next, { id: graph.next, op: 'HeapConstant', inputs: [], ...(what ? { what, type: { ...NOTHING, list: true } } : { gap: true, type: GAP }) });
    return graph.next++;
  };
  /** The same value, or the same constant. */
  const equal = (a: number, b: number) => { const [one, other] = [graph.nodes.get(a)!, graph.nodes.get(b)!]; return a === b || (/Constant$/.test(one?.op) && one.op === other?.op && one.gap === other.gap && one.what === other.what && Object.is(one.value, other.value)); };
  const alike = (a: Held, b?: Held) => !!b && equal(a.value, b.value) && a.name === b.name && a.boxed === b.boxed && a.rep === b.rep && a.owner === b.owner;
  const every = (list: Known[]): Known => new Map([...(list[0] ?? new Map<number, Map<number, Held>>()).keys()].map((index) => [index, both(list.map((known) => known.get(index) ?? new Map<number, Held>()), alike)]));
  const note = (known: Known, index: number, object: number, held: Held): Known => new Map([...known, [index, new Map([...(known.get(index) ?? []), [object, held]])]]);
  /** V8 compares the lengths of the lists first, and a map that has taken the place of another one can be in a list twice. */
  const listed = (node: TfNode) => [...node.maps!, ...Array<string>(node.twice ?? 0).fill('')].sort().join();
  for (const block of graph.blocks) {
    const ways = forward(block).map(({ block: id, side }): State => {
      const state = states.get(id)!;
      const { end } = tfBlock(graph, id);
      const test = side === 'yes' && end.kind === 'branch' ? graph.nodes.get(end.condition)! : undefined;
      return test?.op === 'CompareMaps' ? { ...state, maps: new Map(state.maps).set(root(test.inputs[0]), listed(test)) } : state;
    });
    const state: State = { maps: both(ways.map((way) => way.maps)), fields: every(ways.map((way) => way.fields)), constant: every(ways.map((way) => way.constant)) };
    // Whichever object a Phi chooses, its map is the same.
    if (!block.loop && ways.length > 1) for (const phi of phisOf(graph, block.id)) {
      const [first, ...others] = phi.inputs.map((id, index) => ways[index].maps.get(root(id)));
      if (first && others.every((item) => item === first)) state.maps.set(phi.id, first);
    }
    // What a round may change is not known when the next one begins.
    if (block.loop) for (const id of roundBlocks(graph, block)) for (const item of tfBlock(graph, id).order) {
      const node = graph.nodes.get(item)!;
      if (changes(node)) { state.maps.clear(); state.fields = new Map(); }
      if (node.next) state.maps = others(state.maps, root(node.inputs[0])); else if (node.op === 'StoreField') { const object = root(node.inputs[0]); state.fields = overwrite(state.fields, placeOf(node), node.value as string, (other) => apart(other, object)); }
    }
    states.set(block.id, state);
    for (const id of [...block.order]) {
      const node = graph.nodes.get(id)!;
      const [named, value] = node.inputs;
      const object = named === undefined ? named : root(named);
      const drop = (kept: number, told?: boolean) => { setFree(graph, id); graph.nodes.delete(id); merged.push({ kept, gone: node, ...(told && { told }) }); };
      if (changes(node)) { state.maps.clear(); state.fields = new Map(); }
      if (node.op === 'CheckMaps' || node.op === 'CompareMaps') {
        const known = state.maps.get(object)?.split(',');
        if (known && known.length <= node.maps!.length + (node.twice ?? 0) && known.every((map) => !map || node.maps!.includes(map))) {
          if (node.op === 'CheckMaps') drop(named, !checked.has(object) && graph.nodes.get(object)?.holds !== undefined); else { setFree(graph, id); Object.assign(node, { op: 'HeapConstant', inputs: [], value: true, maps: undefined, ordered: undefined }); }
        } else if (node.op === 'CheckMaps') { state.maps.set(object, listed(node)); checked.add(object); }
      }
      // Any other object may be the same one: only of this one the map is known.
      if (node.next) { state.maps = others(state.maps, object).set(object, node.next); continue; }
      if (node.op === 'Allocate' && node.of) {
        state.maps.set(id, node.born!);
        for (let index = 0; index < node.room!; index++) state.fields = note(state.fields, index, id, { value: blank(), name: '', boxed: false });
        state.fields = note(state.fields, OUTSIDE, id, { value: blank('array'), name: '', boxed: false });
        continue;
      }
      if (node.op === 'Allocate' && node.value === 'HeapNumber') {
        const held: Held = { value: named, name: BOXED, boxed: true, rep: 'Double' };
        state.fields = note(state.fields, IN_BOX, id, held);
        if (node.owner) state.constant = note(state.constant, IN_BOX, id, { ...held, owner: node.owner });
        continue;
      }
      if (node.op !== 'LoadField' && node.op !== 'StoreField') continue;
      const index = placeOf(node);
      const held: Held = { value: node.op === 'LoadField' ? id : value, name: node.slot ? '' : node.value as string, boxed: node.value === BOXED, rep: node.field, owner: node.owner };
      const changed = state.fields.get(index)?.get(object);
      if (node.op === 'StoreField') {
        // The empty places of a new object or a new array hold undefined already.
        const target = graph.nodes.get(object)!;
        const vacant = target.op === 'Allocate' && (target.held ? !changed : !!target.of && changed?.name === '');
        const same = vacant ? !!graph.nodes.get(value)!.gap && graph.nodes.get(value)!.op === 'HeapConstant' : alike(held, changed);
        if (!node.owner && same) {
          if (!changed) state.fields = note(state.fields, index, object, { ...held, owner: undefined });
          drop(value);
          continue;
        }
        state.fields = note(overwrite(state.fields, index, held.name, (other) => apart(other, object)), index, object, { ...held, owner: undefined });
        if (node.owner) state.constant = note(state.constant, index, object, held);
        continue;
      }
      const before = node.owner && state.constant.get(index)?.get(object);
      const known = before && before.owner === node.owner ? before : changed;
      if (known && known.boxed === held.boxed) {
        const { type } = graph.nodes.get(known.value)!;
        let kept = known.value;
        // What is known there cannot be what is read: no object comes this way.
        const none = empty(meet(node.type!, type!));
        if (none) never.push(graph.next);
        // What was written has been checked, but its type does not say so.
        if (none || (!tfWithin(type!, node.type!) && node.type!.object)) { kept = graph.next++; graph.nodes.set(kept, { id: kept, op: 'TypeGuard', inputs: [known.value], bound: node.type, type: meet(type!, node.type!), site: node.site }); }
        replace(graph, id, kept);
        drop(kept);
        continue;
      }
      if (node.holds) state.maps.set(id, node.holds);
      if (node.owner) state.constant = note(state.constant, index, object, held);
      else state.fields = note(state.fields, index, object, held);
    }
  }
  // V8 finds that out only from the first node that needs the value and has a place of its own.
  for (const id of never) {
    const users = [id];
    for (const from of users) for (const node of graph.nodes.values()) if (node.op !== 'Phi' && node.inputs.includes(from) && !users.includes(node.id)) { if (node.ordered) { const block = homeOf(graph, node.id); if (block) { stopAt(graph, block, block.order.indexOf(node.id)); tidied.push('never'); } } else users.push(node.id); }
  }
  return merged;
}

/* ---------------------------------------------------------- control flow */

/** What happened to the ways through the function, in words. */
export type TfTidy = 'returns' | 'empty' | 'known' | 'again' | 'same' | 'through' | 'never';
const phisOf = (graph: TfGraph, block: number) => [...graph.nodes.values()].filter((node) => node.op === 'Phi' && node.block === block);
function removeEdge(graph: TfGraph, to: number, gone: (edge: TfEdge) => boolean) {
  const block = tfBlock(graph, to);
  const index = block.from.findIndex(gone);
  block.from.splice(index, 1);
  // Without a way back it is a loop no longer.
  if (block.loop) delete block.loop;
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
    if (block.order.length || block.exits || block.end.kind !== 'goto' || block.from.length !== 1 || !block.from[0].side) continue;
    const [{ block: id, side }] = block.from;
    const to = block.end.to;
    // After a node that may have changed something, the checkpoint in the arm is still there; so is one of another function.
    const above = tfResume(graph).last.get(id);
    if (block.sites.some((site) => site !== ROUND && !(above && tfInside(above.site) === tfInside(site)))) tfBlock(graph, to).stuck = true;
    (tfBlock(graph, id).end as { yes: number })[side as 'yes'] = to;
    Object.assign(tfBlock(graph, to).from.find((edge) => edge.block === block.id)!, { block: id, side });
    graph.blocks.splice(graph.blocks.indexOf(block), 1);
  }
}
/** Drops blocks no way leads to, and joins a block with the only one that jumps to it. */
function settle(graph: TfGraph) {
  for (let again = true; again;) {
    again = false;
    const reached = new Set<number>();
    const visit = (id: number) => { if (reached.has(id)) return; reached.add(id); tfNext(tfBlock(graph, id)).forEach(visit); };
    visit(graph.blocks[0].id);
    const lost = graph.blocks.filter((block) => !reached.has(block.id));
    lost.forEach((block) => cut(graph, block));
    graph.blocks = graph.blocks.filter((block) => reached.has(block.id));
    // Where a loop is gone, nothing leaves it.
    const loops = new Set(graph.blocks.map((block) => block.loop));
    for (const block of graph.blocks) if (block.exits?.some((loop) => !loops.has(loop))) {
      block.exits = block.exits.filter((loop) => loops.has(loop));
      if (block.exits.length) continue;
      delete block.exits;
      for (const node of [...graph.nodes.values()]) if (node.op === 'LoopExitValue' && node.block === block.id) { graph.nodes.delete(node.id); replace(graph, node.id, node.inputs[0]); }
    }
    for (const block of [...graph.blocks]) {
      for (const phi of phisOf(graph, block.id)) {
        const [only, ...more] = new Set(phi.inputs.filter((id) => id !== phi.id));
        if (!more.length) { graph.nodes.delete(phi.id); replace(graph, phi.id, only); again = true; }
      }
      if (block.end.kind !== 'goto') continue;
      const next = tfBlock(graph, block.end.to);
      if (next.from.length !== 1 || next.exits) continue;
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
/** With `only`, just what became of the ways into these blocks. */
function tidy(graph: TfGraph, only?: Set<number>): TfTidy[] {
  const done: TfTidy[] = [];
  turn(graph);
  settle(graph);
  for (let again = true; again;) {
    again = false;
    for (const block of graph.blocks) {
      const phis = phisOf(graph, block.id);
      if (block.loop || (only && !only.has(block.id))) continue;
      if (block.from.length === 2 && !phis.length && block.from[0].block === block.from[1].block && !block.stuck && !block.hung && !block.from.some((edge) => guarded(graph, edge))) {
        const from = tfBlock(graph, block.from[0].block);
        from.end = { kind: 'goto', to: block.id };
        block.from = [{ block: from.id }];
        done.push('empty');
        again = true;
      } else if (!only && block.end.kind === 'return' && block.from.length > 1 && !block.order.length && phis.length === 1 && phis[0].id === block.end.value) {
        // Where both ways return the same there is nothing to choose.
        const [only] = phis[0].inputs;
        if (phis[0].inputs.every((id) => alike(graph, id, only))) { graph.nodes.delete(phis[0].id); replace(graph, phis[0].id, only); again = true; break; }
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
/** A branch on `!x` is a branch on `x` with the ways exchanged. */
function turn(graph: TfGraph) {
  for (const block of graph.blocks) for (let { end } = block; end.kind === 'branch' && graph.nodes.get(end.condition)!.op === 'BooleanNot'; { end } = block) {
    block.end = { kind: 'branch', condition: graph.nodes.get(end.condition)!.inputs[0], yes: end.no, no: end.yes };
    for (const id of new Set([end.yes, end.no])) for (const edge of tfBlock(graph, id).from) if (edge.block === block.id) edge.side = edge.side === 'yes' ? 'no' : 'yes';
  }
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
/** The code of a block ends before its node number `at`. */
function stopAt(graph: TfGraph, block: TfBlock, at: number) {
  const id = graph.next++;
  graph.nodes.set(id, { id, op: 'Unreachable', inputs: [], ordered: true, site: graph.nodes.get(block.order[at])!.site, type: NOTHING });
  block.order.splice(at, Infinity, id);
  cut(graph, block);
  block.end = { kind: 'stop' };
  settle(graph);
}
/** Where a check before a write cannot succeed, nothing that comes behind it is ever reached. */
function barred(graph: TfGraph, type: (id: number) => TfType): TfTidy[] {
  const done: TfTidy[] = [];
  for (const block of [...graph.blocks]) {
    if (!graph.blocks.includes(block)) continue;
    // Nothing is made or changed for a value that cannot be there.
    let none = false;
    const at = block.order.findIndex((id) => { const node = graph.nodes.get(id)!; none ||= node.op.startsWith('Check') && node.op !== 'CheckIf' && tfWithin(type(id), NOTHING); return none && /^(StoreField|LoadField|Allocate)$/.test(node.op); });
    if (at < 0) continue;
    stopAt(graph, block, at);
    done.push('never');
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
      const ways = forward(block).map(along);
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
      // Every way into this block has asked the same question: the answer comes with the way. V8 looks only where the
      // question comes right behind the meeting of the ways; an operator of JavaScript, which can do anything, stands between them.
      if (!constants && ways.length > 1 && !block.order.some((id) => graph.nodes.get(id)!.op.startsWith('JS')) && ways.every((way) => way.has(end.condition))) {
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

const cannotBe = (type: TfType, small: TfType) => { const both = meet(type, small); return both.lo === undefined; };
/** A check before a write that the type of its input answers. */
const needless = (node: TfNode, type: (id: number) => TfType) => (node.op === 'CheckNumber' && isNumber(type(node.inputs[0]))) || (node.op === 'CheckHeapObject' && cannotBe(type(node.inputs[0]), node.bound!));
/** Step 2: types from the inputs to the result. */
function typeOfNode(node: TfNode, type: (id: number) => TfType): TfType {
  const operator = tfOperatorOf(node.op);
  if (node.op === 'Parameter') return ANY;
  if (node.op === 'LoadField' || node.op === 'Allocate') return node.type!;
  if (node.what === 'array') return { ...NOTHING, list: true };
  if (node.what || /^(ConvertReceiver|JSCreate|JSConstruct)$/.test(node.op)) return OBJECT;
  if (/^JS(LoadNamed|LoadGlobal|LoadContext|Call)$/.test(node.op)) return ANY;
  if (node.op === 'ThrowReferenceErrorIfHole') return NOTHING;
  if (node.op === 'CheckSmi') return meet(type(node.inputs[0]), node.bound!);
  if (node.op === 'CheckNumber') return meet(type(node.inputs[0]), NUMBER);
  if (node.op === 'CheckHeapObject') return type(node.inputs[0]);
  if (node.op === 'CheckReceiver') return meet(type(node.inputs[0]), OBJECT);
  if (node.op === 'CheckReceiverOrNullOrUndefined') return meet(type(node.inputs[0]), { ...OBJECT, gap: true, nil: true });
  if (node.op === 'StoreField' || node.op === 'JSSetNamedProperty') return NOTHING;
  if (node.gap) return GAP;
  if (typeof node.value === 'boolean') return TRUTH;
  if (/Constant$/.test(node.op)) return constantType(node.value!);
  if (node.op === 'Phi') return node.inputs.map(type).reduce(join);
  if (node.op === 'LoopExitValue') return type(node.inputs[0]);
  if (node.op === 'TypeGuard') return meet(type(node.inputs[0]), node.bound!);
  if (operator && node.op.startsWith('JS')) {
    if (tfIsCompare(operator)) return TRUTH;
    const inputs = node.inputs.map(type).map((item) => (operator !== '+' && tfWithin(item, PRIMITIVE) ? number(item) : item));
    if (operator === '+') {
      if (inputs.some((item) => tfWithin(item, TEXT))) return TEXT;
      if (inputs.some((item) => item.text || item.object)) return { ...NUMERIC, text: true };
      return inputs.every(isNumber) ? typeOfOperator(operator, inputs[0], inputs[1]) : NUMERIC;
    }
    if (inputs.every(isNumber)) return operator === 'neg' ? typeProduct(inputs[0], constantType(-1)) : operator === 'inc' || operator === 'dec' ? typeSum(inputs[0], constantType(1), operator === 'dec') : typeOfOperator(operator, inputs[0], inputs[1]);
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
    case 'CheckInternalizedString':
    case 'StringConcat':
    case 'NumberToString':
    case 'JSToString':
    case 'Call': return TEXT;
    case 'StringLength': return tfRange(0, TF_LONGEST);
    case 'PlainPrimitiveToNumber': return number(type(node.inputs[0]));
    case 'NumberToInt32': return toInt32(number(type(node.inputs[0])));
    case 'NumberToUint32': return toUint32(number(type(node.inputs[0])));
    // Only the check knows its length; V8 does not work it out, not even for two constants.
    case 'CheckBounds': return tfRange(0, TF_LONGEST);
    default: return TRUTH;
  }
}
/** How far a range may grow at once: 0, then the powers of two from 30 to 49, then everything. */
const STEPS = [0, ...Array.from({ length: 20 }, (_, index) => 2 ** (30 + index))];
/** Every type, computed again until nothing changes. Around a loop a range could grow by one for ever; a Phi that has
 * grown once goes on in big steps. `cap` is what a type never exceeds. */
function converge(list: TfNode[], needs: (node: TfNode) => number[], compute: (node: TfNode, type: (id: number) => TfType) => TfType, cap?: (node: TfNode) => TfType | undefined): Map<number, TfType> {
  const nodes = new Map(list.map((node) => [node.id, node]));
  const users = new Map<number, Set<number>>();
  for (const node of list) for (const id of needs(node)) users.set(id, (users.get(id) ?? new Set()).add(node.id));
  const types = new Map<number, TfType>();
  const type = (id: number) => types.get(id) ?? NOTHING;
  const [seen, queue, wide] = [new Set<number>(), new Set<number>(), new Set<number>()];
  const grow = (id: number, before: TfType, now: TfType): TfType => {
    if (before.lo === undefined || now.lo === undefined || (!wide.has(id) && (before.fraction || now.fraction))) return now;
    wide.add(id);
    const lo = now.lo === before.lo ? now.lo : -(STEPS.find((step) => -step <= now.lo!) ?? INF) + 0;
    const hi = now.hi === before.hi ? now.hi! : (STEPS.map((step) => Math.max(step - 1, 0)).find((step) => step >= now.hi!) ?? INF);
    return join(now, tfRange(lo, hi));
  };
  const update = (node: TfNode) => {
    const before = types.get(node.id);
    let now = compute(node, type);
    if (before && node.op === 'Phi') now = grow(node.id, before, now);
    const limit = cap?.(node);
    if (limit) now = meet(now, limit);
    types.set(node.id, now);
    if (!before || !tfWithin(now, before)) for (const id of users.get(node.id) ?? []) if (id !== node.id && seen.has(id)) queue.add(id);
  };
  const open = new Set<number>();
  const visit = (id: number) => {
    const node = nodes.get(id);
    if (!node || open.has(id)) return;
    open.add(id);
    needs(node).forEach(visit);
    update(node);
    seen.add(id);
  };
  list.forEach((node) => visit(node.id));
  for (const id of queue) { queue.delete(id); update(nodes.get(id)!); }
  return types;
}
/** A variable to which every round adds something, `i = i + step`, with what the conditions on the way to the next round say about it. */
export interface TfCounter { first: number; step: number; minus: boolean; above: Limit[]; below: Limit[] }
interface Limit { id: number; strict: boolean }
function countersOf(graph: TfGraph): Map<number, TfCounter> {
  const counters = new Map<number, TfCounter>();
  const heads = graph.blocks.filter((block) => block.loop);
  for (const head of heads) for (const phi of phisOf(graph, head.id)) {
    const sum = graph.nodes.get(phi.inputs[1])!;
    const word = /^(?:JS|SpeculativeSafeInteger|SpeculativeNumber|Number)(Add|Subtract)$/.exec(sum.op)?.[1];
    if (word && sum.inputs[0] === phi.id) counters.set(phi.id, { first: phi.inputs[0], step: sum.inputs[1], minus: word === 'Subtract', above: [], below: [] });
  }
  /** `left < right`, or `left <= right` where it is not strict. */
  interface Fact { left: number; right: number; strict: boolean }
  const facts = new Map<number, Fact[]>();
  for (const block of graph.blocks) {
    const ways = forward(block).map(({ block: id, side }): Fact[] => {
      const list = facts.get(id)!;
      const { end } = tfBlock(graph, id);
      if (!side || end.kind !== 'branch') return list;
      const { op, inputs } = graph.nodes.get(end.condition)!;
      const found = /^(?:JS|SpeculativeNumber|Number)(Less|Greater)Than(OrEqual)?$/.exec(op);
      if (!found || !inputs.some((input) => counters.has(input))) return list;
      const [left, right] = (found[1] === 'Less') === (side === 'yes') ? inputs : [inputs[1], inputs[0]];
      return [...list, { left, right, strict: !found[2] === (side === 'yes') }];
    });
    // Where ways meet, what they have in common from the start on remains.
    facts.set(block.id, (ways[0] ?? []).filter((_, index) => ways.every((way) => way.length > index && way.slice(0, index + 1).every((fact, at) => fact === ways[0][at]))));
  }
  for (const head of heads) for (const { left, right, strict } of facts.get(head.from[1].block)!) {
    if (graph.nodes.get(left)!.block === head.id) counters.get(left)?.above.push({ id: right, strict });
    if (graph.nodes.get(right)!.block === head.id) counters.get(right)?.below.push({ id: left, strict });
  }
  return counters;
}
export const TF_INTEGER = tfRange(-INF, INF);
/** The range of such a variable follows from where it starts, which way it goes and where the condition stops it. */
function typeOfCounter({ first, step, minus, above, below }: TfCounter, type: (id: number) => TfType, plain: () => TfType): TfType {
  const [start, by] = [type(first), type(step)];
  if (empty(start) || tfWithin(by, ZERO)) return start;
  if (!tfWithin(start, TF_INTEGER) || !tfWithin(by, TF_INTEGER) || by.lo === -INF || by.hi === INF) return plain();
  const [least, most] = minus ? [-by.hi!, -by.lo!] : [by.lo!, by.hi!];
  /** The furthest value still inside the condition, plus one step. */
  const stop = (limits: Limit[], up: boolean) => {
    let end = up ? INF : -INF;
    for (const { id, strict } of limits) {
      const other = type(id);
      if (!tfWithin(other, TF_INTEGER)) continue;
      if (empty(other)) return up ? start.hi! : start.lo!;
      end = up ? Math.min(end, other.hi! - (strict ? 1 : 0) + most) : Math.max(end, other.lo! + (strict ? 1 : 0) + least);
    }
    return up ? Math.max(end, start.hi!) : Math.min(end, start.lo!);
  };
  return least >= 0 ? tfRange(start.lo!, stop(above, true)) : most <= 0 ? tfRange(stop(below, false), start.hi!) : TF_INTEGER;
}
/** The types before anything is replaced. */
function infer(graph: TfGraph): Map<number, TfCounter> {
  const counters = countersOf(graph);
  const list = tfSequence(graph, true);
  const types = converge(list, (node) => { const item = counters.get(node.id); return item ? [item.first, node.inputs[1], item.step, ...[...item.above, ...item.below].map((limit) => limit.id)] : node.inputs; }, (node, type) => {
    const counter = counters.get(node.id);
    if (counter) return typeOfCounter(counter, type, () => [...node.inputs.map(type), type(node.id)].reduce(join));
    return node.op !== 'Phi' && tfOperatorOf(node.op) && node.inputs.some((id) => empty(type(id))) ? NOTHING : typeOfNode(node, type);
  });
  for (const node of list) node.type = types.get(node.id)!;
  // After the last round the sum may be larger than the variable ever is at the head: a TypeGuard says so.
  for (const id of counters.keys()) {
    const phi = graph.nodes.get(id)!;
    const back = graph.nodes.get(phi.inputs[1])!;
    if (tfWithin(back.type!, phi.type!)) continue;
    const guard: TfNode = { id: graph.next++, op: 'TypeGuard', inputs: [back.id], bound: phi.type, type: meet(back.type!, phi.type!), site: back.site };
    graph.nodes.set(guard.id, guard);
    phi.inputs[1] = guard.id;
  }
  return counters;
}
/** Longest string in V8, in characters. */
export const TF_LONGEST = 2 ** 29 - 24;

/** What a comparison says when the ranges of both sides settle it. */
function settled(op: string, given: TfType[]): boolean | undefined {
  if (given.every((item) => item.text) || !given.every((item) => tfWithin(item, PRIMITIVE))) return undefined;
  const [a, b] = given.map(number);
  // Whatever is compared with NaN: the answer is false.
  if ([a, b].some((item) => item.nan && item.lo === undefined && !item.minus)) return false;
  if ([a, b].some((item) => (item.fraction && item.lo !== item.hi) || (item.lo === undefined && !item.minus))) return undefined;
  const [low, high] = [(item: TfType) => (item.minus ? Math.min(item.lo ?? 0, 0) : item.lo!), (item: TfType) => (item.minus ? Math.max(item.hi ?? 0, 0) : item.hi!)];
  const orEqual = op.endsWith('OrEqual');
  const [x, y] = op.includes('Greater') ? [b, a] : [a, b];
  const answer = orEqual ? (high(x) <= low(y) ? true : low(x) > high(y) ? false : undefined) : high(x) < low(y) ? true : low(x) >= high(y) ? false : undefined;
  // A NaN on either side still makes it false.
  return answer && (a.nan || b.nan) ? undefined : answer;
}
/** The same for `<` alone, where V8 also looks at fractions once the types are known better. */
function apart(op: string, [a, b]: TfType[]): boolean | undefined {
  if (op !== 'NumberLessThan' || [a, b].some((item) => !tfWithin(item, PLAIN) || item.lo === undefined)) return undefined;
  return a.hi! < b.lo! ? true : a.lo! >= b.hi! ? false : undefined;
}
/** What `===` says when the types of both sides settle it. */
function settledEqual([a, b]: TfType[]): boolean | undefined {
  const some = ({ lo, minus, nan }: TfType) => lo !== undefined || minus || nan;
  const shared = (some(a) && some(b)) || (['text', 'truth', 'big', 'gap', 'nil', 'object', 'callable', 'box', 'list'] as const).some((key) => a[key] && b[key]);
  if (!shared || onlyNan(a) && isNumber(a) || onlyNan(b) && isNumber(b)) return false;
  if (isNumber(a) && isNumber(b)) {
    const [least, most] = [(item: TfType) => (item.minus ? Math.min(item.lo ?? 0, 0) : item.lo!), (item: TfType) => (item.minus ? Math.max(item.hi ?? 0, 0) : item.hi!)];
    if (most(a) < least(b) || least(a) > most(b)) return false;
  }
  /** Only one value is possible. */
  const single = (item: TfType) => (isNumber(item) && !item.nan && (item.minus ? item.lo === undefined : item.lo === item.hi)) || ((item.gap || item.nil) && item.gap !== item.nil && tfWithin(item, { ...NOTHING, gap: item.gap, nil: item.nil }));
  return (single(a) && tfWithin(b, a)) || (single(b) && tfWithin(a, b)) ? true : undefined;
}
export interface TfRewrite { node: number; before: string; why: string }
/** A number whose type leaves only one value is a constant, and so is its text. */
function fold(node: TfNode): boolean {
  if (!/^(Number(Add|Subtract|Multiply|Divide|Modulus|Bitwise|Shift|ToU?[Ii]nt32)|PlainPrimitiveToNumber|Phi|TypeGuard|LoopExitValue)/.test(node.op) || !isNumber(node.type!)) return false;
  const { lo, hi, minus, nan } = node.type!;
  const value = lo === undefined ? (minus !== nan ? (nan ? NaN : -0) : undefined) : lo === hi && !minus && !nan ? lo : undefined;
  if (value === undefined) return false;
  Object.assign(node, { op: 'NumberConstant', inputs: [], value });
  delete node.block;
  return true;
}
/** V8 knows the text of only two numbers without computing it: NaN and zero, whichever zero it is. */
const textOf = (type: TfType) => (type.nan && type.lo === undefined && !type.minus && isNumber(type) ? 'NaN' : tfWithin(type, withMinus(ZERO)) && !empty(type) ? '0' : undefined);
/** Makes new nodes, which get their type at once. */
function maker(graph: TfGraph) {
  const type = (id: number) => graph.nodes.get(id)!.type!;
  const make = (op: string, inputs: number[], more: Partial<TfNode> = {}) => {
    const node: TfNode = { id: graph.next++, op, inputs, ...more };
    node.type = typeOfNode(node, type);
    fold(node);
    graph.nodes.set(node.id, node);
    return node.id;
  };
  /** Both inputs as numbers; what a constant becomes is known now. */
  const numbers = (node: TfNode) => node.inputs.map((id) => {
    if (isNumber(type(id))) return id;
    const { op, gap, value, joined } = graph.nodes.get(id)!;
    // V8 does not read the text of a string it has just put together.
    return op === 'HeapConstant' && !joined ? make('NumberConstant', [], { value: gap ? NaN : Number(value) }) : make('PlainPrimitiveToNumber', [id], { site: node.site });
  });
  return { type, make, numbers };
}
/** What a Phi stands for if by now only one of the ways to it can be taken. */
function taken(graph: TfGraph, phi: TfNode): number | undefined {
  const open = (block: TfBlock): boolean => !block.from.length || forward(block).some(way);
  const way = ({ block, side }: TfEdge): boolean => {
    const from = tfBlock(graph, block);
    const value = from.end.kind === 'branch' ? graph.nodes.get(from.end.condition)!.value : undefined;
    return !(side && typeof value === 'boolean' && value !== (side === 'yes')) && open(from);
  };
  const { from, loop } = tfBlock(graph, phi.block!);
  const ways = from.flatMap((edge, index) => (way(edge) ? [phi.inputs[index]] : []));
  return !loop && from.length > 1 && ways.length === 1 ? ways[0] : undefined;
}
/** One value: the same node, or two constants that are the same. */
function alike(graph: TfGraph, a: number, b: number): boolean {
  const [one, two] = [a, b].map((id) => graph.nodes.get(id)!);
  return a === b || (/^(Number|Heap)Constant$/.test(one.op) && one.op === two.op && one.what === two.what && Object.is(one.value, two.value) && !one.gap === !two.gap);
}
/** Whether the node is a Phi of a loop. */
const circles = (graph: TfGraph, node: TfNode) => node.op === 'Phi' && !!tfBlock(graph, node.block!).loop;
/** Steps 2 and 3: types, and every operator whose inputs are known well enough moves down one level. */
export function tfTyped(given: TfGraph): { graph: TfGraph; rewrites: TfRewrite[]; tidied: TfTidy[]; counters: Map<number, TfCounter> } {
  const graph = tfCopy(given);
  const shown = tfUsed(graph, false);
  const start = graph.next;
  for (const block of graph.blocks) delete block.hung;
  const tidied = tidy(graph);
  const rewrites: TfRewrite[] = [];
  const { type, make, numbers } = maker(graph);
  // A constant next to a string that is written in the program is joined to it before anything else.
  for (const node of tfSequence(graph, true)) if (node.op === 'JSAdd') {
    const [a, b] = node.inputs.map((id) => graph.nodes.get(id)!);
    if (![a, b].every((item) => typeof item.value === 'string' || item.op === 'NumberConstant') || ![a, b].some((item) => typeof item.value === 'string' && item.op === 'HeapConstant') || [a, b].some((item) => !/Constant$/.test(item.op))) continue;
    rewrites.push({ node: node.id, before: tfLabel(node), why: T('两边都是常数：编译的时候就拼好。') });
    Object.assign(node, { op: 'HeapConstant', inputs: [], value: `${a.value}${b.value}`, joined: `${a.value}${b.value}`.length > 1 && (a.value !== '' && b.value !== '' || a.joined || b.joined || [a, b].some((item) => item.op === 'NumberConstant')), hint: undefined, ordered: undefined });
    setFree(graph, node.id);
  }
  // How large the object is and what stands in it at first, is known: it is made right here.
  for (const node of [...graph.nodes.values()]) if (node.op === 'JSCreate') { rewrites.push({ node: node.id, before: tfLabel(node), why: T('类是知道的，对象有多大、开始时是什么样也就知道：直接在这里分配内存。') }); Object.assign(node, { op: 'Allocate', type: OBJECT }); }
  for (const node of graph.nodes.values()) if (node.op === 'JSLoadContext') { rewrites.push({ node: node.id, before: tfLabel(node), why: T('方法外面那一层的对象是知道的，类名在里面的位置也知道：直接读。') }); Object.assign(node, { op: 'LoadField', index: 1, slot: true, type: ANY }); }
  const counters = infer(graph);
  const early = new Map([...graph.nodes.values()].map((node) => [node.id, node.type!]));
  const asked = new Map([...graph.nodes.values()].filter((node) => node.op.startsWith('JS')).map((node) => [node.id, node.inputs.map((id) => early.get(id)!)]));
  const inFront = (node: TfNode, ids: number[]) => putBefore(graph, node.id, ids);
  /** A constant whose value V8 knows at this step, not only later. */
  const settledEarly = (id: number) => { const { op } = graph.nodes.get(id)!; const { lo, hi } = early.get(id) ?? type(id); return op === 'NumberConstant' && lo !== undefined && lo === hi; };
  /** Both inputs as strings, with a check where the type does not say so. */
  const strings = (node: TfNode) => node.inputs.map((id) => {
    if (tfWithin(type(id), TEXT)) return id;
    const check = make('CheckString', [id], { site: node.site, ordered: true });
    inFront(node, [check]);
    return check;
  });
  /** Whether a value is always true or always false. */
  const truthOf = (id: number): boolean | undefined => {
    const node = graph.nodes.get(id)!;
    if (typeof node.value === 'boolean') return node.value;
    // What was a JavaScript operator has been looked at already, with the types from before this step.
    if (/(Less|Greater)Than/.test(node.op)) return asked.has(id) ? undefined : settled(node.op, node.inputs.map((item) => early.get(item) ?? type(item)));
    if (node.op !== 'Phi' || circles(graph, node)) return undefined;
    const [first, ...rest] = node.inputs.map(truthOf);
    return rest.every((item) => item === first) ? first : undefined;
  };
  /** The texts a value can be, if all of them are written in the program. */
  const wordsOf = (id: number): string[] | undefined => {
    const node = graph.nodes.get(id)!;
    if (node.op === 'HeapConstant') return typeof node.value === 'string' && !node.joined ? [node.value] : undefined;
    if (node.op !== 'Phi' || circles(graph, node)) return undefined;
    const lists = node.inputs.map(wordsOf);
    return lists.every((list) => list !== undefined) ? lists.flat() : undefined;
  };
  /** `a === b`: which question it comes down to depends on what the two can be, and then on the feedback. */
  const compareEqual = (node: TfNode, change: (op: string, list: number[], why: string, ordered?: boolean) => void, given: TfType[]) => {
    const [a, b] = node.inputs;
    const { hint } = node;
    const types = [a, b].map(type);
    const nan = types[0].nan;
    const [answer, words] = [settledEqual(given), [a, b].map(wordsOf)];
    const constant = (value: boolean) => { change('HeapConstant', [], T('从两边的取值范围就能知道结果：换成常数。')); Object.assign(node, { value, type: TRUTH }); };
    const checked = (op: string, id: number) => { const check = make(op, [id], { site: node.site, ordered: true }); inFront(node, [check]); return check; };
    /** Whether the two are the same object; a constant comes second. */
    const same = (left: number, right: number, why: string) => {
      if (alike(graph, left, right)) constant(true); else change('ReferenceEqual', graph.nodes.get(left)!.op === 'HeapConstant' ? [right, left] : [left, right], why);
    };
    if (answer !== undefined) { constant(answer); return; }
    if (a === b) {
      if (!nan) { constant(true); return; }
      change('BooleanNot', [make('ObjectIsNaN', [a], { site: node.site })], T('和自己比：只有 NaN 不等于自己。'));
      return;
    }
    if (types.some((item) => tfWithin(item, { ...ODD, object: true }) && item.object)) { same(a, b, T('有一边一定是对象：比较是不是同一个就行。')); return; }
    if ([a, b].some((id, index) => tfWithin(types[index], ODD) || graph.nodes.get(id)!.value === '')) { same(a, b, T('有一边的值在内存里只有一份：比较是不是同一个就行。')); return; }
    if (hint === 'InternalizedString' && types.every((item) => item.text)) {
      if (words.every(Boolean) && !words[0]!.some((word) => words[1]!.includes(word))) { constant(false); return; }
      const [first, second] = [a, b].map((id, index) => (words[index] ? id : checked('CheckInternalizedString', id)));
      same(first, second, T('反馈说两边都是内部化字符串，相同的内容只有一份：检查以后比较是不是同一个就行。'));
      return;
    }
    if ((hint === 'String' && types.every((item) => item.text)) || types.every((item) => tfWithin(item, TEXT))) {
      const why = types.every((item) => tfWithin(item, TEXT)) ? T('两边的类型已经是字符串：直接比较内容。') : T('反馈说两边都是字符串：检查以后比较内容。');
      change('StringEqual', strings(node), why);
      return;
    }
    if (hint === 'Receiver') { same(checked('CheckReceiver', a), b, T('反馈说两边都是对象：检查左边以后比较是不是同一个就行。')); return; }
    if (hint === 'ReceiverOrNullOrUndefined') { same(checked('CheckReceiverOrNullOrUndefined', a), b, T('反馈说左边是对象、null 或 undefined：检查以后比较是不是同一个就行。')); return; }
    if (types.every((item) => tfWithin(item, SIGNED)) || types.every((item) => tfWithin(item, UNSIGNED))) { change('NumberEqual', [a, b], T('两边的类型已经是数字：不需要推测，也就不会逆优化。')); return; }
    if (hint === 'SignedSmall' || hint === 'Number') { change('SpeculativeNumberEqual', [a, b], T('反馈说两边都是数字：按推测比较数字。'), true); node.hint = hint; return; }
    if (types.every(isNumber)) change('NumberEqual', [a, b], T('两边的类型已经是数字：不需要推测，也就不会逆优化。'));
  };
  const visit = (node: TfNode) => {
    // V8 does not look again at an operator that stays as it is, even where an input is known better by now.
    // Nor at a Phi of a loop: there the types would go round and round.
    if (!/^(JS|Speculative)/.test(node.op) && !circles(graph, node)) node.type = meet(typeOfNode(node, type), node.type!);
    const before = node.op;
    const only = node.op === 'Phi' ? taken(graph, node) : undefined;
    // Both ways may choose the same by now.
    const same = node.op === 'Phi' && !circles(graph, node) && node.inputs.every((id) => alike(graph, id, node.inputs[0]));
    if (same) { replace(graph, node.id, node.inputs[0]); graph.nodes.delete(node.id); return; }
    if (only !== undefined) { replace(graph, node.id, only); graph.nodes.delete(node.id); return; }
    if ((node.op === 'Phi' || node.op === 'LoopExitValue') && fold(node)) { if (before === 'Phi') rewrites.push({ node: node.id, before, why: T('类型里只有一个值：换成常数。') }); return; }
    if (node.op === 'ToBoolean') {
      const sure = truthOf(node.inputs[0]);
      if (sure !== undefined) { rewrites.push({ node: node.id, before, why: T('从两边的取值范围就能知道结果：换成常数。') }); Object.assign(node, { op: 'HeapConstant', inputs: [], value: sure, type: TRUTH }); return; }
      // What a function returns that is only called could be anything.
      if (!tfWithin(type(node.inputs[0]), TRUTH)) return;
      rewrites.push({ node: node.inputs[0], before: tfLabel(node), why: T('输入已经是真假：不用再转换。') });
      replace(graph, node.id, node.inputs[0]);
      return;
    }
    if (needless(node, type) || (node.op === 'CheckSmi' && settledEarly(node.inputs[0]) && tfWithin(type(node.inputs[0]), node.bound!))) { rewrites.push({ node: node.inputs[0], before: tfLabel(node), why: T('输入的类型已经说明了：不用再检查。') }); replace(graph, node.id, node.inputs[0]); setFree(graph, node.id); graph.nodes.delete(node.id); return; }
    if (node.op === 'ReferenceEqual') {
      const sure = settledEqual(node.inputs.map(type));
      if (sure !== undefined) { rewrites.push({ node: node.id, before: tfLabel(node), why: T('从两边的取值范围就能知道结果：换成常数。') }); Object.assign(node, { op: 'HeapConstant', inputs: [], value: sure, type: TRUTH }); }
      return;
    }
    const operator = tfOperatorOf(node.op);
    if (!operator) return;
    const was = tfLabel(node);
    const inputs = node.inputs.map(type);
    const change = (op: string, list: number[], why: string, ordered = false) => {
      // Only a call needs values for the way back to the interpreter.
      Object.assign(node, { op, inputs: list, hint: undefined, ordered, keeps: /^(JS|Call)/.test(op) ? node.keeps : undefined });
      if (!ordered) setFree(graph, node.id);
      node.type = typeOfNode(node, type);
      rewrites.push({ node: node.id, before: was, why: fold(node) ? T('类型里只有一个值：换成常数。') : why });
    };
    const plain = T('两边的类型已经是数字：不需要推测，也就不会逆优化。');
    // Comparisons go by the types from before this step.
    const at = asked.get(node.id) ?? node.inputs.map((id) => early.get(id) ?? type(id));
    const fit = !node.op.startsWith('SpeculativeNumber') ? false : tfIsCompare(operator) ? at.every((item) => tfWithin(item, SIGNED)) || at.every((item) => tfWithin(item, UNSIGNED)) : /^[-+*/%]$/.test(operator) && !small(node.hint) && inputs.every((item) => tfWithin(item, PLAINER));
    if (node.op === 'JSStrictEqual') { compareEqual(node, change, at); return; }
    const known = tfIsCompare(operator) && !tfIsEquality(operator) && (fit || node.op.startsWith('JS')) ? settled(node.op, at) : undefined;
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
        const late = apart(node.op, node.inputs.map(type));
        if (late !== undefined) Object.assign(node, { op: 'HeapConstant', inputs: [], value: late, type: TRUTH });
      }
      else if (operator === 'inc' || operator === 'dec') change(operator === 'inc' ? 'NumberAdd' : 'NumberSubtract', [list[0], make('NumberConstant', [], { value: 1 })], why);
      else if (operator === 'neg') change('NumberMultiply', [list[0], make('NumberConstant', [], { value: -1 })], why);
      else if (/^[-*/%]$/.test(operator)) change(node.op.replace('JS', 'Number'), list, why);
      else {
        const word = (id: number, unsigned: boolean) => (tfWithin(type(id), unsigned ? UNSIGNED : SIGNED) ? id : tfWithin(type(id), { ...NOTHING, minus: true, nan: true }) ? make('NumberConstant', [], { value: 0 }) : make(unsigned ? 'NumberToUint32' : 'NumberToInt32', [id], { site: node.site }));
        change(node.op.replace('JS', 'Number'), [word(list[0], operator === '>>>'), word(list[1], /<<|>>/.test(operator))], why);
      }
    } else if (node.op === 'JSAdd') {
      if (inputs.some((item) => tfWithin(item, TEXT)) && node.inputs.some((id) => isNumber(type(id)) || graph.nodes.get(id)!.gap)) {
        node.inputs = node.inputs.map((id) => {
          const empty = graph.nodes.get(id)!.gap;
          if (!isNumber(type(id)) && !empty) return id;
          const text = empty ? 'undefined' : textOf(type(id));
          return text ? make('HeapConstant', [], { value: text, joined: text === '0' }) : make('NumberToString', [id], { site: node.site });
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
          return;
        }
        const length = (id: number) => {
          const text = graph.nodes.get(id)!;
          return typeof text.value === 'string' && text.op === 'HeapConstant' ? make('NumberConstant', [], { value: text.value.length }) : text.op === 'StringConcat' ? text.inputs[0] : make('StringLength', [id], { site: node.site });
        };
        const sum = make('NumberAdd', list.map(length), { site: node.site });
        const bound = make('CheckBounds', [sum, make('NumberConstant', [], { value: TF_LONGEST + 1 })], { site: node.site, ordered: true });
        inFront(node, [bound]);
        change('StringConcat', [bound, ...list], why);
      } else if (inputs.every((item) => tfWithin(item, { ...PRIMITIVE, big: true })) && node.inputs.some((id) => graph.nodes.get(id)!.value === '')) {
        const [other] = node.inputs.map((id) => graph.nodes.get(id)!).filter(({ value }) => value !== '');
        if (other?.op === 'HeapConstant' && typeof other.value !== 'string') {
          change('HeapConstant', [], T('两边都是常数：编译的时候就拼好。'));
          Object.assign(node, { value: String(other.value), type: TEXT });
        } else change('JSToString', node.inputs.filter((id) => graph.nodes.get(id)!.value !== ''), T('一边是空字符串：只要把另一边变成字符串。'), true);
      } else if (known.some(Boolean)) {
        change('Call', node.inputs, T('有一边一定是字符串：改成调用只处理这种情况的内置函数。'), true);
        node.value = known[0] ? 'StringAddConvertRight' : 'StringAddConvertLeft';
        if (inputs.every((item) => tfWithin(item, { ...PRIMITIVE, big: true }))) node.still = true;
      }
    } else if (node.op.startsWith('JS') && tfIsCompare(operator) && (node.hint === 'String' || inputs.every((item) => tfWithin(item, TEXT)))) {
      const list = strings(node);
      change(`StringLessThan${operator.length > 1 ? 'OrEqual' : ''}`, operator[0] === '>' ? list.reverse() : list, T('反馈说两边都是字符串：检查以后按字符串比较。'));
    } else if (fit) change(node.op.replace('Speculative', ''), numbers(node), plain);
  };
  const looping = graph.blocks.some((block) => block.loop);
  for (let last = ''; ;) {
    for (const node of tfSequence(graph, true)) if (graph.nodes.has(node.id)) visit(node);
    if (!looping) break;
    // What a round hands to the next one may be known better now.
    const now = [...graph.nodes.values()].map((node) => `${node.id} ${node.op} ${JSON.stringify(node.type)}`).join();
    if (now === last) break;
    last = now;
  }
  turn(graph);
  const checks = [...graph.nodes.values()].filter((node) => node.op === 'CheckSmi').map((node) => ({ node, before: node.inputs[0] }));
  tidied.push(...barred(graph, type));
  const ways = () => new Map(graph.blocks.map(({ id, from }) => [id, from.map((edge) => `${edge.side} ${from.findIndex((item) => item.block === edge.block)}`).join()]));
  const earlier = ways();
  tidied.push(...decide(graph, true));
  // V8 looks once more at a place where ways meet when one of the ways has changed.
  tidied.push(...tidy(graph, new Set([...ways()].filter(([id, from]) => earlier.get(id) !== from).map(([id]) => id))));
  // With a way that is never taken a Phi goes, too, and what is left may be a constant.
  for (const { node, before } of checks) if (graph.nodes.has(node.id) && node.inputs[0] !== before && graph.nodes.get(node.inputs[0])!.op === 'NumberConstant' && tfWithin(type(node.inputs[0]), node.bound!)) {
    rewrites.push({ node: node.inputs[0], before: tfLabel(node), why: T('输入的类型已经说明了：不用再检查。') });
    replace(graph, node.id, node.inputs[0]); setFree(graph, node.id); graph.nodes.delete(node.id);
  }
  // What only the interpreter would need is not part of the picture.
  tfTrim(graph);
  for (const block of graph.blocks) delete block.hung;
  return { graph, rewrites: rewrites.filter((item) => shown.has(item.node) || item.node >= start), tidied, counters };
}
/** A loop whose first round now stands in front of it: which node the copy of each node is. */
export interface TfPeeled { loop: number; copies: Map<number, number> }
/** Why a loop keeps its first round. */
export interface TfWhole { loop: number; why: 'outer' | 'unseen' | 'hole' }
/** Step 4, for a function with loops: the first round of an innermost loop is copied in front of it. What the round checks
 * or reads is known afterwards, so the loop itself need not do it again. */
export function tfPeel(given: TfGraph): { graph: TfGraph; peeled: TfPeeled[]; whole: TfWhole[] } {
  const graph = tfCopy(given);
  const peeled: TfPeeled[] = [];
  const whole: TfWhole[] = [];
  for (const head of graph.blocks.filter((block) => block.loop)) {
    const inside = tfLoopBlocks(graph, head);
    const ids = new Set(inside.map((block) => block.id));
    if (inside.some((block) => block !== head && block.loop)) { whole.push({ loop: head.id, why: 'outer' }); continue; }
    // V8 leaves a loop alone that code can leave without saying so.
    if (inside.some((block) => block.end.kind === 'stop')) { whole.push({ loop: head.id, why: 'unseen' }); continue; }
    // The function with the loop does say so, a function that has been put into it does not.
    if (inside.some((block) => block.order.some((id) => { const node = graph.nodes.get(id)!; return node.op === 'ThrowReferenceErrorIfHole' && tfInside(node.site!) !== (head.within ?? 0); }))) { whole.push({ loop: head.id, why: 'hole' }); continue; }
    const own = new Map<number, boolean>();
    const homes = new Map(inside.flatMap((block) => block.order.map((id) => [id, block.id])));
    /** Whether the value depends on the round. */
    const belongs = (id: number): boolean => {
      if (!own.has(id)) {
        own.set(id, false);
        const node = graph.nodes.get(id)!;
        own.set(id, homes.has(id) || (node.block !== undefined ? ids.has(node.block) : !homeOf(graph, id) && node.inputs.some(belongs)));
      }
      return own.get(id)!;
    };
    const copies = new Map<number, number>();
    const names = new Map<number, number>();
    let fresh = Math.max(...graph.blocks.map((block) => block.id)) + 1;
    inside.forEach((block) => names.set(block.id, fresh++));
    const copy = (id: number) => copies.get(id) ?? id;
    const phis = phisOf(graph, head.id);
    // In the first round the variables still have the values from before the loop.
    for (const phi of phis) copies.set(phi.id, phi.inputs[0]);
    const list = tfSequence(graph, true).filter((node) => !copies.has(node.id) && belongs(node.id));
    for (const node of list) copies.set(node.id, graph.next++);
    const first = (site: number) => (site < 0 ? site : site + TF_FIRST);
    for (const node of list) {
      const id = copies.get(node.id)!;
      // V8 looks at the types once more when it makes the copy.
      const known = node.type && node.op !== 'LoopExitValue' ? meet(typeOfNode(node, (input) => graph.nodes.get(input)!.type!), node.type) : node.type;
      const given = node.inputs.map((input) => graph.nodes.get(input)?.type ?? NOTHING);
      const answer = /^Number(Less|Greater)/.test(node.op) ? settled(node.op, given) : /^(JSStrict|Number)Equal$/.test(node.op) ? settledEqual(given) : undefined;
      if (answer !== undefined) { graph.nodes.set(id, { id, op: 'HeapConstant', inputs: [], value: answer, type: TRUTH }); continue; }
      graph.nodes.set(id, { ...node, id, type: known, inputs: node.inputs.map(copy), ...(node.site !== undefined && { site: first(node.site) }), ...(node.keeps && { keeps: node.keeps.map(copy) }), ...(node.selves && { selves: node.selves.map(copy) }), ...(node.resume !== undefined && { resume: first(node.resume) }), ...(node.block !== undefined && { block: names.get(node.block)! }) });
    }
    for (const block of inside) for (const site of block.sites) if (graph.points.has(site)) graph.points.set(first(site), graph.points.get(site)!.map(copy));
    const to = (id: number) => (id === head.id ? id : names.get(id) ?? id);
    const made = inside.map((block): TfBlock => {
      const { end } = block;
      return {
        id: names.get(block.id)!, order: block.order.map(copy).filter((id) => graph.nodes.get(id)!.op !== 'HeapConstant'), sites: block.sites.map(first),
        from: block === head ? [block.from[0]] : block.from.map((edge) => ({ ...edge, block: names.get(edge.block)! })),
        end: end.kind === 'goto' ? { kind: 'goto', to: to(end.to) } : end.kind === 'branch' ? { kind: 'branch', condition: copy(end.condition), yes: to(end.yes), no: to(end.no) } : end.kind === 'return' ? { kind: 'return', value: copy(end.value) } : end,
      };
    });
    // Both the first round and every later one can leave the loop.
    for (const block of inside) for (const id of new Set(tfNext(block))) if (!ids.has(id)) {
      const out = tfBlock(graph, id);
      out.from.push(...out.from.filter((edge) => edge.block === block.id).map((edge) => ({ ...edge, block: names.get(block.id)! })));
      for (const node of graph.nodes.values()) if (node.op === 'LoopExitValue' && node.block === id) Object.assign(node, { op: 'Phi', inputs: [node.inputs[0], copy(node.inputs[0])] });
    }
    const [entry, back] = head.from;
    const { end } = tfBlock(graph, entry.block);
    if (entry.side) (end as { yes: number })[entry.side as 'yes'] = names.get(head.id)!; else (end as { to: number }).to = names.get(head.id)!;
    head.from[0] = { block: names.get(back.block)! };
    for (const phi of phis) phi.inputs[0] = copy(phi.inputs[1]);
    graph.blocks.splice(graph.blocks.indexOf(head), 0, ...made);
    peeled.push({ loop: head.id, copies: new Map([...copies].filter(([id]) => !phis.some((phi) => phi.id === id))) });
  }
  // The marks at the ways out have done their work.
  for (const node of [...graph.nodes.values()]) if (node.op === 'LoopExitValue') { graph.nodes.delete(node.id); replace(graph, node.id, node.inputs[0]); }
  for (const block of graph.blocks) delete block.exits;
  // In the first round both ways may choose the same constant. V8 looks at the branch before it looks at the Phi, and not again.
  for (const block of graph.blocks) if (!block.loop && block.from.length > 1 && phisOf(graph, block.id).some((phi) => /Constant$/.test(graph.nodes.get(phi.inputs[0])!.op) && phi.inputs.every((id) => alike(graph, id, phi.inputs[0])))) block.hung = true;
  settle(graph);
  return { graph, peeled, whole };
}
/** Step 5: what is known already is not asked, read or checked again. */
export function tfKnown(given: TfGraph): { graph: TfGraph; merged: TfMerge[]; tidied: TfTidy[]; folded: TfRewrite[] } {
  const graph = tfCopy(given);
  const shown = tfUsed(graph, false);
  // In a loop V8 asks about the length again if the texts have only just turned out to be the ones it knows.
  const homes = new Map(graph.blocks.flatMap((block) => block.order.map((id) => [id, block.id])));
  for (const head of graph.blocks.filter((block) => block.loop)) {
    const inside = roundBlocks(graph, head);
    const fresh = (id: number): boolean => inside.has(homes.get(id)!) || (!homes.has(id) && graph.nodes.get(id)!.op !== 'Phi' && graph.nodes.get(id)!.inputs.some(fresh));
    for (const node of graph.nodes.values()) if (node.op === 'CheckBounds' && shown.has(node.id) && inside.has(homes.get(node.id)!) && fresh(node.inputs[0]) && [...graph.nodes.values()].some((user) => shown.has(user.id) && user.inputs.includes(node.id))) node.stays = true;
  }
  const folded = narrow(graph);
  const tidied = decide(graph, true);
  const merged = [...forget(graph, tidied), ...mergeRepeated(tfTrim(graph))];
  // A value that was written takes the place of a read, and may tell more than the read did.
  for (let more = merged.length; more;) {
    folded.push(...narrow(graph));
    const sides = decide(graph, true);
    const gone = [...forget(tfTrim(graph), tidied), ...mergeRepeated(tfTrim(graph))];
    tidied.push(...sides);
    merged.push(...gone);
    more = sides.length + gone.length;
  }
  // Leaving out blocks can bring questions together that were apart before.
  tidied.push(...decide(graph), ...through(graph), ...tidy(graph), ...decide(graph), ...tidy(graph));
  merged.push(...mergeRepeated(tfTrim(graph)));
  folded.push(...narrow(graph));
  // And what is known then may answer one more question.
  for (let more = 1; more;) {
    const gone = [...forget(tfTrim(graph), tidied), ...mergeRepeated(tfTrim(graph))];
    const sides = decide(graph, true);
    folded.push(...narrow(graph));
    tidied.push(...sides);
    merged.push(...gone);
    more = sides.length;
  }
  return { graph: tfTrim(graph), merged: merged.filter((item) => shown.has(item.gone.id)), tidied, folded };
}
/** Types that have become smaller since the first round of a loop stands on its own. */
function narrow(graph: TfGraph): TfRewrite[] {
  const folded: TfRewrite[] = [];
  const { type, make, numbers } = maker(graph);
  for (let again = true; again;) {
    again = false;
    for (const node of tfSequence(graph, true)) {
      const inputs = node.inputs.map(type);
      const before = tfLabel(node);
      const change = (more: Partial<TfNode>, why: string) => { Object.assign(node, more); setFree(graph, node.id); folded.push({ node: node.id, before, why }); again = true; };
      if (/^SpeculativeNumber(Less|Equal)/.test(node.op) && (inputs.every((item) => tfWithin(item, SIGNED)) || inputs.every((item) => tfWithin(item, UNSIGNED)))) {
        const value = node.op.endsWith('NumberEqual') ? settledEqual(inputs) : settled(node.op, inputs);
        if (value === undefined) change({ op: node.op.replace('Speculative', ''), hint: undefined, ordered: undefined }, T('两边的类型已经是数字：不需要推测，也就不会逆优化。'));
        else { change({ op: 'HeapConstant', inputs: [], value, type: TRUTH, hint: undefined, ordered: undefined }, T('从两边的取值范围就能知道结果：换成常数。')); continue; }
      }
      if (node.op === 'ReferenceEqual') {
        const value = settledEqual(inputs);
        if (value !== undefined) { change({ op: 'HeapConstant', inputs: [], value, type: TRUTH }, T('从两边的取值范围就能知道结果：换成常数。')); continue; }
      }
      const less = apart(node.op, inputs);
      if (less !== undefined) { change({ op: 'HeapConstant', inputs: [], value: less, type: TRUTH, hint: undefined, ordered: undefined }, T('从两边的取值范围就能知道结果：换成常数。')); continue; }
      if (/^SpeculativeNumber(Add|Subtract|Multiply|Divide|Modulus)$/.test(node.op) && !small(node.hint) && inputs.every((item) => tfWithin(item, PLAINER))) change({ op: node.op.replace('Speculative', ''), inputs: numbers(node), hint: undefined, ordered: undefined }, T('两边的类型已经是数字：不需要推测，也就不会逆优化。'));
      if ((node.op === 'CheckString' && tfWithin(inputs[0], TEXT)) || needless(node, type)) { replace(graph, node.id, node.inputs[0]); setFree(graph, node.id); graph.nodes.delete(node.id); again = true; continue; }
      const zero = node.op === 'NumberToString' ? textOf(inputs[0]) : undefined;
      if (zero) { change({ op: 'HeapConstant', inputs: [], value: zero, joined: true }, T('两边都是常数：编译的时候就拼好。')); continue; }
      const text = node.op === 'StringLength' ? graph.nodes.get(node.inputs[0])! : undefined;
      if (text?.op === 'StringConcat') { replace(graph, node.id, text.inputs[0]); setFree(graph, node.id); graph.nodes.delete(node.id); again = true; continue; }
      if (text?.op === 'HeapConstant') { replace(graph, node.id, make('NumberConstant', [], { value: (text.value as string).length })); graph.nodes.delete(node.id); again = true; continue; }
      if (node.op === 'NumberLessThan' && inputs.every((item) => !item.minus && !item.nan)) {
        const value = settled(node.op, inputs);
        if (value !== undefined) { change({ op: 'HeapConstant', inputs: [], value, type: TRUTH }, T('从两边的取值范围就能知道结果：换成常数。')); continue; }
      }
      if (!/^(Phi|TypeGuard|Number(?!Constant))/.test(node.op) || circles(graph, node)) continue;
      const now = meet(typeOfNode(node, type), node.type!);
      if (!tfWithin(node.type!, now)) again = true; else if (!node.op.startsWith('Number')) continue;
      node.type = now;
      if (fold(node)) { setFree(graph, node.id); folded.push({ node: node.id, before, why: T('类型里只有一个值：换成常数。') }); }
    }
  }
  return folded;
}
function replace(graph: TfGraph, from: number, to: number) {
  for (const node of graph.nodes.values()) {
    node.inputs = node.inputs.map((id) => (id === from ? to : id));
    node.keeps = node.keeps?.map((id) => (id === from ? to : id));
    node.selves = node.selves?.map((id) => (id === from ? to : id));
  }
  for (const ids of graph.points.values()) ids.forEach((id, index) => { if (id === from) ids[index] = to; });
  for (const { end } of graph.blocks) if (end.kind === 'return' && end.value === from) end.value = to; else if (end.kind === 'branch' && end.condition === from) end.condition = to;
}
/** The way on which a comparison of maps has succeeded: what is known there counts as a step of its own. */
const guarded = (graph: TfGraph, { block, side }: TfEdge) => { const { end } = tfBlock(graph, block); return side === 'yes' && end.kind === 'branch' && graph.nodes.get(end.condition)!.op === 'CompareMaps'; };
/** Comparing with `===` has no effect at all, even as a call. */
const quiet = ({ op, value }: TfNode) => op === 'JSStrictEqual' || (op === 'Call' && value === 'StrictEqual');
/** Where the interpreter goes on if a check fails. `rounds` says how many rounds of loops have ended since then. */
export interface TfPoint { site: number; rounds: number }
/** For every operator the one behind the last checkpoint. A checkpoint is needed after a call, where ways meet on which
 * different things were checked, and at the head of a loop. */
export function tfResume(graph: TfGraph): { resume: Map<number, TfPoint>; points: number[]; /** The checkpoint that is still of use at the end of a block. */ last: Map<number, TfPoint | undefined> } {
  if (graph.fixed) return graph.fixed;
  const points: number[] = [];
  const alive = (block: TfBlock, seen = new Set<number>()): boolean => {
    if (seen.has(block.id)) return false;
    seen.add(block.id);
    const { end } = block;
    return end.kind === 'goto' || (end.kind === 'branch' && [end.yes, end.no].some((id) => { const next = tfBlock(graph, id); return next.from.length > 1 || next.order.length > 0 || alive(next, seen); }));
  };
  interface State { last: string; at?: TfPoint }
  const states = new Map<number, State>();
  const resume = new Map<number, TfPoint>();
  for (const block of graph.blocks) {
    const ways = block.loop ? [] : block.from.map((edge): State => ({ ...states.get(edge.block)!, ...(guarded(graph, edge) && { last: `B${edge.block} yes` }) }));
    const same = ways.length > 0 && ways.every((way) => way.last === ways[0].last);
    let state: State = same ? { ...ways[0] } : { last: `B${block.id}` };
    const sites = [...block.sites];
    // An operator that floats has no check, but the checkpoint in front of it stays.
    const reach = (stop?: number) => {
      const until = stop === undefined ? sites.length : sites.indexOf(stop) + 1;
      for (const next of sites.splice(0, until)) if (next !== ROUND && !(state.at && tfInside(state.at.site) === tfInside(next))) { state.at = { site: next, rounds: 0 }; points.push(next); }
    };
    for (const id of block.order) {
      const node = graph.nodes.get(id)!;
      if (MARK.test(node.op)) continue;
      if (node.op === 'JSStackCheck') { reach(ROUND); state = { last: String(id), at: state.at && { ...state.at, rounds: state.at.rounds + 1 } }; continue; }
      reach(node.site!);
      if (!resume.has(node.site!)) resume.set(node.site!, node.resume !== undefined ? { site: node.resume, rounds: 0 } : state.at!);
      state = { last: String(id), at: quiet(node) ? state.at : node.op === 'Call' || node.op === 'StoreField' || node.op.startsWith('JS') || node.op === 'ThrowReferenceErrorIfHole' || node.migrates || node.of ? undefined : state.at };
    }
    // Nothing can fail between here and the return, so the checkpoint is not needed.
    if (alive(block)) reach();
    states.set(block.id, state);
  }
  return { resume, points, last: new Map([...states].map(([id, state]) => [id, state.at])) };
}

/* ------------------------------------------------------ escape analysis */

/** Why an object has to be made after all: `phi` stands for a place where ways meet and one of several objects is chosen,
 * `this` for a method that runs other code. That code can find out which calls are running and on which objects. */
export type TfReason = 'phi' | 'call' | 'this' | 'stored' | 'asked' | 'used';
/** What became of an object that the function makes; `by` is the node that needs it. */
export interface TfFate { node: number; site: number; of: string; why?: TfReason; by?: number }
export interface TfEscape { graph: TfGraph; fates: TfFate[]; /** The nodes that are gone, and what stands in their place, if anything does. */ gone: { node: TfNode; to?: number }[] }
/** Which objects nobody outside of the code ever sees. Such an object is not made at all: what is written into it is
 * remembered, and whoever reads it gets the value at once. Where ways meet that have written different values, a Phi chooses. */
export function tfEscape(given: TfGraph): TfEscape {
  const graph = tfCopy(given);
  if (![...graph.nodes.values()].some((node) => node.op === 'Allocate' && node.of)) return { graph, fates: [], gone: [] };
  // Where the interpreter can go on stays as it is, even if nothing is left in between.
  graph.fixed = tfResume(graph);
  const blank = (what?: 'array') => {
    const found = [...graph.nodes.values()].find((node) => node.op === 'HeapConstant' && (what ? node.what === what : node.gap));
    if (found) return found.id;
    graph.nodes.set(graph.next, { id: graph.next, op: 'HeapConstant', inputs: [], ...(what ? { what, type: { ...NOTHING, list: true } } : { gap: true, type: GAP }) });
    return graph.next++;
  };
  /** Objects that somebody needs. */
  const kept = new Map<number, { why: TfReason; by: number }>();
  /** A Phi for a property, by the block and the property; those of a loop are found one after the other. */
  const chosen = new Map<string, number>();
  const turning = new Set<string>();
  const guards = new Map<number, number>();
  interface Shape { maps: string; held: Map<number, number> }
  type State = Map<number, Shape>;
  /** One walk over the code, with what is known about the objects by now; `true` once nothing new has turned up. */
  const walk = (last: boolean): { done: boolean; to: Map<number, number>; drop: Set<number>; ways: Map<number, number[]>; frames: Map<number, State> } => {
    let done = true;
    const to = new Map<number, number>();
    const drop = new Set<number>();
    const ways = new Map<number, number[]>();
    const frames = new Map<number, State>();
    const states = new Map<number, State>();
    const look = (id: number): number => (to.has(id) ? look(to.get(id)!) : id);
    /** The object itself, if it is one of those that need not be made. */
    const own = (id: number): number | undefined => { const at = look(id); const { op, inputs } = graph.nodes.get(at)!; return op === 'TypeGuard' ? own(inputs[0]) : op === 'Allocate' && !kept.has(at) ? at : undefined; };
    const need = (id: number, why: TfReason, by: number) => { const object = own(id); if (object !== undefined) { kept.set(object, { why, by }); done = false; } };
    const same = (list: number[]) => list.every((id) => alike(graph, id, list[0]));
    const phi = (block: number, object: number, index: number): number => {
      const key = `${block} ${object} ${index}`;
      if (!chosen.has(key)) { chosen.set(key, graph.next); graph.nodes.set(graph.next, { id: graph.next++, op: 'Phi', inputs: [], block, type: { ...ANY, box: true, list: true } }); }
      return chosen.get(key)!;
    };
    const copy = (state: State): State => new Map([...state].map(([id, { maps, held }]) => [id, { maps, held: new Map(held) }]));
    for (const block of graph.blocks) {
      const before = forward(block).map((edge) => states.get(edge.block)!);
      const state: State = new Map();
      if (before.length) for (const [object, first] of before[0]) {
        const all = before.map((way) => way.get(object));
        if (all.some((item) => !item)) continue;
        const maps = [...new Set(all.flatMap((item) => item!.maps.split('|')))].join('|');
        const held = new Map<number, number>();
        for (const index of first.held.keys()) {
          const values = all.map((item) => item!.held.get(index));
          if (values.some((value) => value === undefined)) continue;
          if (block.loop ? !turning.has(`${block.id} ${object} ${index}`) : same(values as number[])) { held.set(index, values[0]!); continue; }
          const id = phi(block.id, object, index);
          ways.set(id, values as number[]);
          held.set(index, id);
        }
        state.set(object, { maps, held });
      }
      states.set(block.id, state);
      const start = block.loop ? copy(state) : undefined;
      if (start) frames.set(-block.id - 1, start);
      const sites = [...block.sites];
      const reach = (stop?: number) => { for (const site of sites.splice(0, stop === undefined ? sites.length : sites.indexOf(stop) + 1)) if (site !== ROUND && graph.points.has(site)) frames.set(site, copy(state)); };
      for (const id of block.order) {
        const node = graph.nodes.get(id)!;
        reach(node.op === 'JSStackCheck' ? ROUND : node.site);
        if (node.keeps) frames.set(-id - 100_000, copy(state));
        if (/^(JS|Call|Throw)/.test(node.op) && !quiet(node)) node.selves?.forEach((self) => need(self, 'this', id));
        const [target, value] = node.inputs;
        if (node.op === 'Allocate') {
          if (kept.has(id)) { node.inputs.forEach((input) => need(input, 'stored', id)); continue; }
          const held = new Map<number, number>();
          if (node.of) { for (let index = 0; index < node.room!; index++) held.set(index, blank()); held.set(OUTSIDE, blank('array')); }
          else if (node.held) {
            const old = own(target);
            const size = Number(/\d+$/.exec(String(node.value))![0]);
            if (old === undefined && node.held.length) { kept.set(id, { why: 'used', by: id }); done = false; continue; }
            for (let index = 0; index < size; index++) held.set(index, (index < node.held.length ? state.get(old!)?.held.get(index) : undefined) ?? blank());
          } else held.set(IN_BOX, look(target));
          state.set(id, { maps: node.born ?? '', held });
          drop.add(id);
          continue;
        }
        const object = target === undefined ? undefined : own(target);
        const shape = object === undefined ? undefined : state.get(object);
        if (node.op === 'LoadField') {
          if (!shape) continue;
          const found = shape.held.get(node.index!);
          if (found === undefined) { need(target, 'used', id); continue; }
          let known = look(found);
          if (own(known) === undefined && !tfWithin(graph.nodes.get(known)!.type!, node.type!)) {
            if (!guards.has(id)) guards.set(id, graph.next++);
            graph.nodes.set(guards.get(id)!, { id: guards.get(id)!, op: 'TypeGuard', inputs: [known], bound: node.type, type: meet(graph.nodes.get(known)!.type!, node.type!), site: node.site });
            known = guards.get(id)!;
          }
          to.set(id, known);
          drop.add(id);
          continue;
        }
        if (node.op === 'StoreField') {
          if (shape) { if (node.next) shape.maps = node.next; else shape.held.set(node.index!, look(value)); drop.add(id); }
          else if (value !== undefined) need(value, 'stored', id);
          continue;
        }
        if (node.op === 'CheckMaps' || node.op === 'CompareMaps') {
          if (!shape) continue;
          const maps = shape.maps.split('|');
          const fits = maps.filter((map) => node.maps!.includes(map)).length;
          if (node.op === 'CheckMaps' && fits === maps.length) { drop.add(id); to.set(id, object!); }
          else if (node.op === 'CompareMaps' && (fits === 0 || fits === maps.length)) { if (last) Object.assign(node, { op: 'HeapConstant', inputs: [], value: fits > 0, maps: undefined, twice: undefined, ordered: undefined }); drop.add(id); }
          else need(target, 'asked', id);
          continue;
        }
        if (node.op === 'CheckHeapObject' && object !== undefined) { to.set(id, object); drop.add(id); continue; }
        node.inputs.forEach((input) => need(input, 'call', id));
      }
      reach();
    }
    // What a round leaves behind is what the next one finds.
    for (const head of graph.blocks) if (head.loop) {
      const [first, back] = [states.get(head.id)!, states.get(head.from[1].block)!];
      const start = frames.get(-head.id - 1)!;
      for (const [object, { held }] of start) for (const [index, value] of held) {
        const key = `${head.id} ${object} ${index}`;
        const now = back.get(object)?.held.get(index);
        if (now === undefined) continue;
        if (turning.has(key)) ways.get(value)!.push(now); else if (look(now) !== look(value)) { turning.add(key); done = false; }
      }
      // A map that changes in the loop is not known at its head either.
      for (const [object, { maps }] of start) { const now = back.get(object)?.maps; if (now !== undefined && now.split('|').some((map) => !maps.split('|').includes(map))) { kept.set(object, { why: 'asked', by: object }); done = false; } }
      void first;
    }
    if (!done) return { done, to, drop, ways, frames };
    // Everything else that takes one of these objects needs it. A Phi for a property counts only if somebody looks at it.
    const seen = new Set<number>();
    const visit = (id: number, by?: TfNode) => {
      const at = look(id);
      const node = graph.nodes.get(at)!;
      if (by) need(at, by.op === 'Phi' ? 'phi' : 'used', by.id);
      if (seen.has(at)) return;
      seen.add(at);
      const inputs = ways.get(at) ?? node.inputs;
      if (node.op === 'ReferenceEqual') {
        const [a, b] = inputs.map((input) => [look(input), own(input)] as const);
        if (a[1] !== undefined || b[1] !== undefined) { if (last) Object.assign(node, { op: 'HeapConstant', inputs: [], value: a[1] === b[1] }); return; }
      }
      if (drop.has(at)) return;
      const pass = node.op === 'TypeGuard' && own(at) !== undefined;
      for (const input of inputs) visit(input, pass || /^(StoreField|CheckMaps)$/.test(node.op) ? undefined : node);
    };
    for (const block of graph.blocks) {
      for (const id of block.order) if (!drop.has(id)) visit(id);
      const value = endInput(block.end);
      if (value !== undefined) { if (block.end.kind === 'return') need(value, 'used', look(value)); visit(value); }
    }
    // For the interpreter the object is made again, so what it holds matters there, too.
    const wanted = (ids: number[], state?: State) => {
      const inner = new Set<number>();
      const each = (id: number) => {
        if (!graph.nodes.has(look(id))) return;
        const object = own(id);
        if (object === undefined) visit(id); else if (!inner.has(object)) { inner.add(object); state?.get(object)?.held.forEach(each); }
      };
      ids.forEach(each);
    };
    for (const site of graph.fixed!.points) wanted(graph.points.get(site) ?? [], frames.get(site));
    for (const block of graph.blocks) for (const id of block.order) if (!drop.has(id)) wanted(graph.nodes.get(id)!.keeps ?? [], frames.get(-id - 100_000));
    return { done, to, drop, ways, frames };
  };
  let found = walk(false);
  while (!found.done) found = walk(false);
  const { to, drop, ways, frames } = walk(true);
  const look = (id: number): number => (to.has(id) ? look(to.get(id)!) : id);
  for (const [id, inputs] of ways) graph.nodes.get(id)!.inputs = inputs.map(look);
  const removed = (id: number): TfNode | undefined => { const node = graph.nodes.get(look(id))!; return node.op === 'TypeGuard' ? removed(node.inputs[0]) : node.op === 'Allocate' && !kept.has(node.id) ? node : undefined; };
  /** What the interpreter needs instead of an object that is not there: everything that would stand in it. */
  const spread = (ids: number[], state: State, into?: TfCaptured[]): number[] => {
    const [values, seen] = [new Set<number>(), new Set<number>()];
    const visit = (id: number) => {
      // Of a place that no way leads to any more, not everything is there.
      if (!graph.nodes.has(look(id))) return;
      const object = removed(id);
      if (!object) { values.add(look(id)); return; }
      if (seen.has(object.id)) return;
      seen.add(object.id);
      const shape = state.get(object.id);
      if (!shape) return;
      if (object.of) into?.push({ node: object.id, site: object.site!, of: object.of, maps: shape.maps.split('|'), fields: [...shape.held].filter(([index]) => index >= 0).map(([index, value]) => { const inner = removed(value); return [String(index), inner && !inner.of ? look(state.get(inner.id)?.held.get(IN_BOX) ?? value) : inner?.id ?? look(value)]; }) });
      shape.held.forEach(visit);
    };
    ids.forEach(visit);
    return [...values];
  };
  graph.captured = new Map();
  for (const [site, ids] of graph.points) {
    const state = frames.get(site);
    if (!state) continue;
    const list: TfCaptured[] = [];
    graph.points.set(site, spread(ids, state, list));
    if (list.length) graph.captured.set(site, list);
  }
  const gone: TfEscape['gone'] = [];
  const fates = [...graph.nodes.values()].filter((node) => node.op === 'Allocate' && node.of && homeOf(graph, node.id)).map((node): TfFate => ({ node: node.id, site: node.site!, of: node.of!, ...kept.get(node.id) }));
  for (const node of graph.nodes.values()) {
    if (node.keeps) { const state = frames.get(-node.id - 100_000); node.keeps = state ? spread(node.keeps, state) : node.keeps; }
    if (!drop.has(node.id)) node.inputs = node.inputs.map(look);
  }
  for (const { end } of graph.blocks) if (end.kind === 'return') end.value = look(end.value); else if (end.kind === 'branch') end.condition = look(end.condition);
  for (const id of drop) {
    const node = given.nodes.get(id)!;
    gone.push({ node, ...(to.has(id) && node.op === 'LoadField' && { to: look(id) }) });
    setFree(graph, id);
    if (graph.nodes.get(id)!.op !== 'HeapConstant') graph.nodes.delete(id);
  }
  return { graph: tfTrim(graph), fates, gone };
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
const asWord = (hint: TfHint, zeros = false): Use => (small(hint) ? { rep: 'word32', need: 'all', zeros, check: 'SignedSmall' } : { rep: 'word32', need: 'word32', zeros: true, check: hint === 'Number' ? 'Number' : 'NumberOrOddball' });
const asFloat = (hint: 'Number' | 'NumberOrOddball', zeros = false): Use => ({ rep: 'float64', need: 'all', zeros, check: hint });

export interface TfChoice { node: number; need: TfNeed; zeros: boolean; rep: TfRep; type: TfType }
interface Plan { uses: Use[]; rep: TfRep; /** The type the value has if none of the checks fails. */ limit?: TfType; lower?: () => void }

/** Step 4: for every value the cheapest way to keep it, and conversions wherever a user wants it differently. */
export function tfRepresent(given: TfGraph, smi: TfSmi): { graph: TfGraph; choices: TfChoice[] } {
  const graph = tfCopy(given);
  const list = tfSequence(graph, true);
  const shown = tfUsed(graph, false);
  const HALF = withMinus(tfRange(-(2 ** 52), 2 ** 52));
  const SMALL = tfRange(-(2 ** (smi - 1)), 2 ** (smi - 1) - 1);
  const needs = new Map<number, Truncation>(list.map((node) => [node.id, { need: 'nothing', zeros: true }]));
  const reps = new Map<number, TfRep>();
  /** Checks that turned out to be unnecessary. */
  const gone = new Set<number>();
  const limits = new Map<number, TfType>();
  const known = new Map<number, TfType>();
  const typeOf = (id: number) => known.get(id) ?? graph.nodes.get(id)!.type!;
  const upper = (id: number) => graph.nodes.get(id)!.type!;

  /** A value that is only handed on is kept in the way that suits its type and its users. */
  const repOfPhi = (node: TfNode): TfRep => {
    const { need } = needs.get(node.id)!;
    const type = typeOf(node.id);
    if (empty(type)) return 'none';
    return tfWithin(type, SIGNED) || tfWithin(type, UNSIGNED) || ((need === 'nothing' || need === 'word32') && tfWithin(type, PLAINER)) ? 'word32' : tfWithin(type, TRUTH) ? 'bit' : need === 'number' && tfWithin(type, PLAINER) ? 'float64' : isNumber(type) && !tfWithin(type, { ...tfRange(-(2 ** (smi - 1)), 2 ** (smi - 1) - 1), nan: true }) ? 'float64' : 'tagged';
  };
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
      const rep = repOfPhi(node);
      return { uses: node.inputs.map(() => ({ rep, need, zeros })), rep, lower: () => { node.rep = rep; } };
    }
    if (node.op === 'Deoptimize' || node.op === 'JSStackCheck' || node.op === 'Unreachable') return { uses: [], rep: 'tagged' };
    if (node.op === 'TypeGuard') { const rep = repOfPhi(node); return { uses: [{ rep, need, zeros }], rep, lower: () => { node.rep = rep; } }; }
    // Nobody asks for the value, so nobody asks for its inputs either.
    if (phase === 'needs' && need === 'nothing' && (!node.ordered || (node.op.startsWith('SpeculativeSafeInteger') && both(HALF)))) return { uses: node.inputs.map((): Use => ({ rep: 'tagged', need, zeros })), rep: 'tagged' };
    if (phase === 'needs' && need === 'nothing' && (node.op === 'LoadField' || node.op === 'JSStrictEqual')) return { uses: node.inputs.map((): Use => ({ rep: 'tagged', need, zeros })), rep: 'tagged' };
    if (node.op.startsWith('JS') || node.op === 'Call') return { uses: node.inputs.map(() => TAGGED), rep: node.op === 'Call' && tfWithin(upper(node.id), TEXT) ? 'pointer' : 'tagged' };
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
        const own = (speculative ? upper : typeOf)(node.id);
        const exact = tfWithin(own, SIGNED) || tfWithin(own, UNSIGNED) || (low && tfWithin(upper(node.id), withMinus(tfRange(-SAFE, SAFE))));
        if (both(integral, speculative ? upper : typeOf) && exact) return { uses: [LOW, LOW], rep: 'word32', lower: to('Int32Mul') };
        if (speculative && hint === 'SignedSmall') {
          const positive = (id: number) => { const type = typeOf(id); return type.lo !== undefined && type.lo > 0 && !type.minus && !type.nan && isNumber(type); };
          const zero = low || zeros || positive(a) || positive(b) ? 'dont' : 'check';
          return { uses: both(SIGNED) ? [LOW, LOW] : [asWord(hint), asWord(hint)], rep: 'word32', limit: SIGNED, lower: to('CheckedInt32Mul', { ordered: true, zero }) };
        }
        return speculative ? { uses: [asFloat('NumberOrOddball'), asFloat('NumberOrOddball')], rep: 'float64', limit: NUMBER, lower: to('Float64Mul') } : { uses: [FLOAT, FLOAT], rep: 'float64', lower: to('Float64Mul') };
      }
      if (operator === '/' || operator === '%') {
        const word = operator === '/' ? 'Div' : 'Mod';
        const of = speculative ? upper : typeOf;
        // Whole numbers divide with one machine instruction, provided nobody wants to know what it leaves out: a fraction, -0 or NaN.
        const fits = (type: TfType) => both(operator === '%' ? ish(type) : type, of) && (low || tfWithin(of(node.id), type));
        // A divisor that is written in the program settles the two special cases while compiling: 0 gives 0, and -1 only turns the sign.
        const divide = (kind: string) => () => {
          to(`${kind}${word}`)();
          const right = graph.nodes.get(node.inputs[1])!;
          if (right.op !== 'Int32Constant' || (right.value !== 0 && (right.value !== -1 || kind === 'Uint32'))) return;
          if (right.value === 0 || word === 'Mod') Object.assign(node, { op: 'Int32Constant', inputs: [], value: 0 }); else Object.assign(node, { op: 'Int32Sub', inputs: [add('Int32Constant', [], { value: 0 }), node.inputs[0]] });
        };
        if (fits(UNSIGNED)) return { uses: [LOW, LOW], rep: 'word32', lower: divide('Uint32') };
        if (fits(SIGNED)) return { uses: [LOW, LOW], rep: 'word32', lower: divide('Int32') };
        // The sign of a zero on the left decides the sign of a zero remainder; on the right it never matters.
        const [left, right] = operator === '%' ? [zeros, true] : [false, false];
        if (speculative && small(hint) && low) return { uses: [asWord(hint, left), asWord(hint, right)], rep: 'word32', lower: divide('Int32') };
        if (speculative && hint === 'SignedSmall') {
          const plain = both(UNSIGNED);
          return { uses: plain || both(SIGNED) ? [LOW, LOW] : [asWord(hint, left), asWord(hint, right)], rep: 'word32', limit: plain ? UNSIGNED : SIGNED, lower: to(`Checked${plain ? 'Uint32' : 'Int32'}${word}`, { ordered: true }) };
        }
        const use = (free: boolean): Use => (speculative ? asFloat('NumberOrOddball', free) : { ...FLOAT, zeros: free });
        return { uses: [use(left), use(right)], rep: 'float64', ...(speculative && { limit: NUMBER }), lower: to(`Float64${word}`) };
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
      if (tfIsEquality(operator)) {
        // Where one side cannot be zero, NaN may become 0 on the other: the two still differ.
        const clear = operator === '===' && node.op === 'NumberEqual' && node.inputs.some((id) => { const known = typeOf(id); return !canBeZero(known) && !known.nan; });
        const whole = (type: TfType) => ({ ...withMinus(type), nan: clear });
        if (both(whole(UNSIGNED), typeOf) || both(whole(SIGNED), typeOf)) return { uses: [LOW, LOW], rep: 'bit', lower: to('Word32Equal') };
        const held = phase === 'lower' && [a, b].every((id) => /^(tagged|smi|pointer)$/.test(reps.get(id)!));
        const use: Use = node.hint !== 'SignedSmall' ? node.hint ? asFloat('Number', true) : { ...FLOAT, zeros: true } : held ? { rep: 'smi', need: 'all', zeros: true, check: 'SignedSmall' } : asWord('SignedSmall', true);
        return { uses: [use, use], rep: 'bit', lower: to(use.rep === 'float64' ? 'Float64Equal' : held && smi === 32 ? 'Word64Equal' : 'Word32Equal') };
      }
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
      // Both sides are compared as words: 64 bits of them, or 32 where pointers are kept short.
      case 'ReferenceEqual': return { uses: [TAGGED, TAGGED], rep: 'bit', lower: to(smi === 32 ? 'Word64Equal' : 'Word32Equal') };
      case 'BooleanNot': return reps.get(a) === 'bit' ? { uses: [TRUE], rep: 'bit', lower: () => { to('Word32Equal')(); node.inputs.push(add('Int32Constant', [], { value: 0 })); } } : { uses: [TAGGED], rep: 'bit', lower: () => { to(smi === 32 ? 'Word64Equal' : 'Word32Equal')(); node.inputs.push(add('HeapConstant', [], { value: false })); } };
      case 'ObjectIsNaN': return reps.get(a) === 'float64' || isNumber(typeOf(a)) ? { uses: [FLOAT], rep: 'bit', lower: to('NumberIsNaN') } : { uses: [TAGGED], rep: 'bit' };
      case 'CheckInternalizedString':
      case 'CheckReceiver':
      case 'CheckReceiverOrNullOrUndefined': return { uses: [{ rep: 'pointer', need: 'all', zeros: false, check: 'HeapObject' }], rep: 'pointer' };
      case 'ConvertReceiver': return { uses: [TAGGED], rep: 'pointer', lower: () => { if (tfWithin(typeOf(a), OBJECT)) gone.add(node.id); } };
      case 'ToBoolean': return { uses: [TRUE], rep: 'bit', lower: () => { gone.add(node.id); } };
      case 'CheckIf': return { uses: [{ rep: 'bit', need: 'all', zeros: false }], rep: 'none' };
      case 'ThrowReferenceErrorIfHole': return { uses: [TAGGED], rep: 'none' };
      case 'CheckMaps':
      case 'CompareMaps': return { uses: [{ rep: 'pointer', need: 'all', zeros: false, check: 'HeapObject' }], rep: node.op === 'CheckMaps' ? 'tagged' : 'bit' };
      case 'LoadField': return { uses: [TAGGED], rep: node.value === BOXED ? 'float64' : tfWithin(upper(node.id), SIGNED) ? 'smi' : upper(node.id).box || upper(node.id).list || node.pointer ? 'pointer' : 'tagged' };
      case 'Allocate': return { uses: node.of ? [] : [node.value === 'HeapNumber' ? FLOAT : TAGGED], rep: 'pointer' };
      case 'StoreField': {
        if (node.next) return { uses: [TAGGED], rep: 'tagged', lower: () => { node.barrier = 'map'; } };
        if (node.field === 'Double' && node.value !== BOXED) return { uses: [TAGGED, TAGGED], rep: 'tagged', lower: () => { node.barrier = 'pointer'; } };
        // Where a small integer is stored, the garbage collector need not be told, even if the property could hold anything.
        const field = node.field === 'Tagged' && tfWithin(typeOf(b), SMALL) ? 'Smi' : node.field;
        const use: Use = node.value === BOXED ? FLOAT : field === 'Smi' ? { rep: 'smi', need: 'all', zeros: false } : TAGGED;
        const constant = graph.nodes.get(b)!;
        const small = node.value === BOXED || field === 'Smi' || (constant.op === 'NumberConstant' && isSmi(constant.value as number, smi));
        const fixed = !small && (tfWithin(typeOf(b), { ...TRUTH, gap: true }) || constant.value === null || (!constant.joined && LASTING.has(constant.value as string)));
        return { uses: [TAGGED, use], rep: 'tagged', lower: () => { if (fixed) node.fixed = true; node.barrier = small || fixed ? 'none' : field === 'HeapObject' || reps.get(b) === 'pointer' || constant.op === 'NumberConstant' ? 'pointer' : 'full'; } };
      }
      case 'CheckSmi': return low && smi === 32 ? { uses: [asWord('SignedSmall')], rep: 'word32' } : { uses: [{ rep: 'smi', need: 'all', zeros: false, check: 'SignedSmall' }], rep: 'smi' };
      case 'CheckHeapObject': return { uses: [cannotBe(typeOf(a), node.bound!) ? TAGGED : { rep: 'pointer', need: 'all', zeros: false, check: 'HeapObject' }], rep: 'pointer' };
      case 'CheckNumber': { const rep = repOfPhi(node); return isNumber(typeOf(a)) ? { uses: [{ rep, need, zeros }], rep, lower: () => { gone.add(node.id); } } : { uses: [TAGGED], rep: 'tagged' }; }
      case 'PlainPrimitiveToNumber': {
        if (tfWithin(upper(a), TEXT)) return { uses: [TAGGED], rep: 'tagged', lower: to('StringToNumber') };
        if (tfWithin(upper(a), TRUTH)) return { uses: [TRUE], rep: 'word32' };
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
  /** What a loop hands to its next round is looked at there: with loops this takes several passes. */
  const passes = (work: () => void) => { for (let before = ''; ;) { work(); const now = JSON.stringify([...needs.values()]); if (now === before) return; before = now; } };
  passes(() => {
    for (const node of [...list].reverse()) {
      const { uses, limit } = plan(node, 'needs');
      if (limit) limits.set(node.id, limit);
      uses.forEach((use, index) => needs.set(node.inputs[index], widen(needs.get(node.inputs[index])!, use)));
      for (const id of node.keeps ?? []) if (needs.has(id)) needs.set(id, widen(needs.get(id)!, TAGGED));
    }
  });
  // Then from the inputs to the users: the type each value has once the checks before it have passed.
  const later = converge(list, (node) => node.inputs, (node, typeAt) => {
    const operator = tfOperatorOf(node.op);
    if (node.op === 'Phi') return node.inputs.map(typeAt).reduce(join);
    if (node.op === 'TypeGuard') return meet(typeAt(node.inputs[0]), node.bound!);
    if (/^(PlainPrimitiveToNumber|NumberToU?[Ii]nt32)$/.test(node.op)) return typeOfNode(node, typeAt);
    if (!operator || node.op.startsWith('JS') || tfIsCompare(operator)) return upper(node.id);
    if (node.inputs.some((id) => empty(typeAt(id)) && !empty(upper(id)))) return NOTHING;
    const type = typeOfNode(node, typeAt);
    const limit = limits.get(node.id);
    return limit ? meet(type, limit) : type;
  }, (node) => upper(node.id));
  for (const [id, type] of later) known.set(id, type);
  for (const node of list) reps.set(node.id, plan(node, 'types').rep);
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
    // A TypeGuard says more about its value than the value itself does, and that is taken for true.
    const type = typeOf(user?.op === 'TypeGuard' ? user.id : id);
    const within = (other: TfType) => tfWithin(type, other);
    const signed = within(SIGNED) || (use.zeros && within(withMinus(SIGNED)));
    const unsigned = within(UNSIGNED) || (use.zeros && within(withMinus(UNSIGNED)));
    const pure = (op: string, input = id, more: Partial<TfNode> = {}) => add(op, [input], { site: user?.site, ...more });
    const checked = (op: string, more: Partial<TfNode> = {}) => {
      const made = add(op, [id], { site: user?.site, ordered: true, ...more });
      putBefore(graph, user!.id, [made]);
      return made;
    };
    // A value that can never be there: this code never runs.
    if (rep === 'none') return use.rep === 'none' ? id : pure('DeadValue', id, { rep: use.rep });
    if (node.op === 'NumberConstant') {
      const value = node.value as number;
      if (use.rep === 'float64') return add('Float64Constant', [], { value });
      if (use.rep === 'word32' && (!use.check || Object.is(value, value | 0))) return add('Int32Constant', [], { value: value | 0 });
      if (use.rep === 'tagged' || (use.rep === 'smi' && rep === 'smi')) return id;
    }
    // undefined is NaN for everyone who takes numbers.
    if (node.gap && use.rep === 'float64') return add('Float64Constant', [], { value: NaN });
    if (use.rep === 'bit') return rep === 'bit' ? id : typeof node.value === 'boolean' ? add('Int32Constant', [], { value: node.value ? 1 : 0 }) : pure(within({ ...TRUTH, gap: true }) ? 'ChangeTaggedToBit' : 'TruncateTaggedToBit');
    if (use.rep === 'tagged' || use.rep === 'smi' || use.rep === 'pointer') {
      // A number that has to be a pointer gets a box, whatever its value is.
      if (use.check === 'HeapObject' && (rep === 'word32' || rep === 'float64')) return pure('ChangeFloat64ToTaggedPointer', rep === 'float64' ? id : pure(unsigned ? 'ChangeUint32ToFloat64' : 'ChangeInt32ToFloat64'));
      if (use.check === 'SignedSmall' && rep === 'word32' && !within(SMALL)) return signed && smi === 32 ? pure('ChangeInt32ToTagged') : checked(signed ? 'CheckedInt32ToTaggedSigned' : 'CheckedUint32ToTaggedSigned');
      if (use.check === 'SignedSmall' && rep === 'float64' && !within(SMALL)) {
        const whole = signed ? pure('ChangeFloat64ToInt32') : checked('CheckedFloat64ToInt32', { zero: type.minus ? 'check' : 'dont' });
        if (smi === 32) return pure('ChangeInt32ToTagged', whole);
        const made = add('CheckedInt32ToTaggedSigned', [whole], { site: user?.site, ordered: true });
        putBefore(graph, user!.id, [made]);
        return made;
      }
      if (use.check === 'SignedSmall' && rep === 'bit') { const made = add('CheckedTaggedToTaggedSigned', [pure('ChangeBitToTagged')], { site: user?.site, ordered: true }); putBefore(graph, user!.id, [made]); return made; }
      if (rep === 'word32') return pure(within(tfRange(-(2 ** 30), 2 ** 30 - 1)) ? 'ChangeInt31ToTaggedSigned' : signed ? 'ChangeInt32ToTagged' : 'ChangeUint32ToTagged');
      if (rep === 'bit') return pure('ChangeBitToTagged');
      if (rep === 'float64') {
        if (within(tfRange(-(2 ** 30), 2 ** 30 - 1))) return pure('ChangeInt31ToTaggedSigned', pure('ChangeFloat64ToInt32'));
        if (signed) return pure('ChangeInt32ToTagged', pure('ChangeFloat64ToInt32'));
        if (unsigned) return pure('ChangeUint32ToTagged', pure('ChangeFloat64ToUint32'));
        return pure('ChangeFloat64ToTagged', id, { zero: type.minus ? 'check' : 'dont' });
      }
      if (use.rep === 'smi' && rep !== 'smi') return within(SMALL) && !use.check ? pure('ChangeTaggedToTaggedSigned') : checked('CheckedTaggedToTaggedSigned');
      if (use.rep === 'pointer' && rep !== 'pointer' && use.check && meet(type, SMALL).lo !== undefined) return checked('CheckedTaggedToTaggedPointer');
      return id;
    }
    // true and false count as 1 and 0.
    if (rep === 'bit') return use.rep === 'float64' ? pure('ChangeUint32ToFloat64') : id;
    if (use.rep === 'float64') {
      if (rep === 'float64') return id;
      if (rep === 'smi') return pure('ChangeInt32ToFloat64', pure('ChangeTaggedSignedToInt32'));
      if (rep === 'word32') return pure(signed ? 'ChangeInt32ToFloat64' : 'ChangeUint32ToFloat64');
      if (within(NUMBER)) return pure('ChangeTaggedToFloat64');
      if (!use.check && within(PLAINER)) return pure('TruncateTaggedToFloat64');
      // Of the oddballs V8 lets `undefined` alone not pass: what cannot be a number, a truth value or `null` has to be a number.
      const strict = !type.truth && !type.nil && tfWithin({ ...type, text: false, gap: false }, NOTHING);
      return checked('CheckedTaggedToFloat64', { hint: strict ? 'Number' : use.check as TfHint });
    }
    if (rep === 'word32') return use.check === 'SignedSmall' && !signed ? checked('CheckedUint32ToInt32') : id;
    if (rep === 'float64') {
      if (within(SIGNED)) return pure('ChangeFloat64ToInt32');
      if (use.check === 'SignedSmall') return checked('CheckedFloat64ToInt32', { zero: type.minus && !use.zeros ? 'check' : 'dont' });
      return pure(within(UNSIGNED) ? 'ChangeFloat64ToUint32' : 'TruncateFloat64ToWord32');
    }
    if (rep === 'smi') return pure('ChangeTaggedSignedToInt32');
    if (use.check === 'SignedSmall' && !signed) return checked('CheckedTaggedSignedToInt32');
    if (signed) return pure(within(SIGNED) || use.check === 'SignedSmall' ? 'ChangeTaggedToInt32' : 'TruncateTaggedToWord32');
    return within(PLAINER) ? pure(within(UNSIGNED) ? 'ChangeTaggedToUint32' : 'TruncateTaggedToWord32') : checked('CheckedTruncateTaggedToWord32', { hint: use.check as TfHint });
  };
  for (const node of list) {
    if (!shown.has(node.id)) continue;
    // A read or a comparison nobody looks at has no effect; the check of the map in front of a read stays.
    if ((node.op === 'LoadField' || node.op === 'JSStrictEqual') && needs.get(node.id)!.need === 'nothing') { setFree(graph, node.id); continue; }
    const { uses, lower } = plan(node, 'lower');
    node.inputs = node.inputs.map((id, index) => convert(id, uses[index], node));
    lower?.();
  }
  for (const { end } of graph.blocks) if (end.kind === 'return') end.value = convert(end.value, TAGGED); else if (end.kind === 'branch') end.condition = convert(end.condition, TRUE);
  // The conversion of its input is all that is left of it.
  for (const node of list) if (/^(PlainPrimitiveToNumber|NumberToU?[Ii]nt32|CheckSmi|CheckHeapObject)$/.test(node.op) || gone.has(node.id)) { replace(graph, node.id, node.inputs[0]); setFree(graph, node.id); }
  return { graph: tfTrim(graph, false), choices };
}

export interface TfMerge { kept: number; gone: TfNode; /** A check that was never needed: the property the object was read from holds only objects with this map. */ told?: boolean }
/** Computes and checks the same thing only once. The operators that still speculate are left alone, as V8 does. */
function mergeRepeated(graph: TfGraph): TfMerge[] {
  const merged: TfMerge[] = [];
  const first = new Map<string, number>();
  const checked = new Map<number, Map<string, number>>();
  const keyOf = (node: TfNode) => `${tfLabel(node)} ${node.op === 'Phi' ? node.block : ''} ${node.inputs.join(' ')}`;
  const home = new Map(graph.blocks.flatMap((block) => block.order.map((id) => [id, block.id])));
  for (const { id } of tfSequence(graph)) {
    const node = graph.nodes.get(id)!;
    if (node.stays || /^(Parameter|Call|JS|Speculative|Deoptimize|LoadField|StoreField|Allocate|CheckMaps|CompareMaps|LoopExitValue|TypeGuard)/.test(node.op)) continue;
    const block = home.get(id);
    // A check counts only where every way has made it; a value that floats is the same everywhere.
    const seen = block === undefined ? first : checksAt(graph, checked, block);
    // What is a small integer is a number, too, and an internalized string is a string. If both have been checked, the closer one is the newer one.
    const closer = node.op === 'CheckNumber' ? 'CheckSmi' : node.op === 'CheckString' ? 'CheckInternalizedString' : undefined;
    const kept = (closer && seen.get(keyOf({ ...node, op: closer }))) ?? seen.get(keyOf(node));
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
    const ways = forward(tfBlock(graph, block)).map((edge) => checksAt(graph, checked, edge.block));
    checked.set(block, new Map([...(ways[0] ?? [])].filter(([key, id]) => ways.every((way) => way.get(key) === id))));
  }
  return checked.get(block)!;
}
/** Step 5: what is still a JavaScript operator becomes a call of its builtin, and repeated nodes are computed once. */
export function tfGeneric(given: TfGraph): { graph: TfGraph; calls: number[]; merged: TfMerge[] } {
  const graph = tfCopy(given);
  const calls: number[] = [];
  for (const node of [...graph.nodes.values()]) if (node.op === 'JSLoadNamed' || node.op === 'JSSetNamedProperty') {
    const name = graph.next++;
    graph.nodes.set(name, { id: name, op: 'HeapConstant', inputs: [], value: node.value });
    Object.assign(node, { value: node.op === 'JSLoadNamed' ? 'LoadIC_Megamorphic' : node.blind ? 'StoreIC' : 'StoreIC_Megamorphic', op: 'Call', inputs: [node.inputs[0], name, ...node.inputs.slice(1)] });
    calls.push(node.id);
  } else if (node.op === 'JSLoadGlobal') {
    const name = graph.next++;
    graph.nodes.set(name, { id: name, op: 'HeapConstant', inputs: [], value: node.value });
    Object.assign(node, { value: 'LoadGlobalIC', op: 'Call', inputs: [name] });
    calls.push(node.id);
  } else if (node.op === 'JSCall' || node.op === 'JSConstruct') {
    Object.assign(node, { op: 'Call', callee: true, ...(node.op === 'JSConstruct' && { of: node.value }) });
    calls.push(node.id);
  } else if (node.op.startsWith('JS') && node.op !== 'JSStackCheck') {
    Object.assign(node, { value: node.op.slice(2), op: 'Call', hint: undefined, ...(quiet(node) && { still: true }) });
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
