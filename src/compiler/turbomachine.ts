import { T } from '../i18n';
import { CompileError } from './model';
import { isSmi, tfHold, tfLoose, tfObserve, tfSchedule, type TfGraph, type TfHeld, type TfNode, type TfRep } from './turbograph';
import { tfArraySize, tfHasRoom, tfIsThing, type TfCache, type TfFieldRep, type TfHolds, type TfMap, type TfMaps, type TfThing, type TfWiden } from './turboshape';
import { parseBuiltin, TF_BUILTIN, tfIsUnary, tfText, type TfOperator, type TfSmi, type TfSpan, type TfValue, type TmBuiltinSource, type TmExpr, type TmStmt } from './turbolang';

// Lab 94, the last level: every node becomes the few operators a processor has. The optimizing compiler and the macros in
// which the builtins are written use the same expansions and the same machine code, and this file also runs that code on
// tagged words and a small heap.

export type TmFixed = 'function' | 'prototype' | 'cell' | 'array' | 'scope' | 'hole';
export type TmRep = 'tagged' | 'word64' | 'word32' | 'float64' | 'bit' | 'pair' | 'pair64' | 'none';
export interface TmNode {
  id: number;
  op: string;
  inputs: number[];
  rep: TmRep;
  /** A constant, the field of a load, the builtin of a call, the reason of a deoptimization, the number of a parameter. */
  value?: TfValue | bigint;
  /** The node of the graph, or the place in the macros, it was made for. */
  from?: number;
  at?: TfSpan;
  /** For a call: `value` is a function of the program. */
  callee?: boolean;
  /** For a call of a method: which function it is, is the first input. */
  open?: boolean;
  /** For a call: `value` is a class, and the call makes an object of it. */
  fresh?: boolean;
  /** For a load or a store: the field is a property of the program, whatever its name is. */
  own?: boolean;
  /** For a store: what the garbage collector has to be told. */
  barrier?: TfNode['barrier'];
  /** For a constant that is no value of the program: what it is. */
  what?: TmFixed;
  /** For a constant: a string that the compiler put together. */
  loose?: boolean;
}
export type TmEnd = { kind: 'goto'; to: number } | { kind: 'branch'; condition: number; yes: number; no: number } | { kind: 'return'; value: number } | { kind: 'stop' };
export interface TmBlock { id: number; nodes: number[]; end?: TmEnd }
export interface TmCode { nodes: Map<number, TmNode>; blocks: TmBlock[]; params: number[] }

/** Everything else gives the same result for the same inputs and is computed once. */
const EFFECT = /^(Load|Store|Allocate|Call|Deoptimize|Phi|StackCheck)/;
/** Kinds of heap objects, with the numbers their maps carry; strings are below 128. A `String` is internalized: there is
 * only one with this text. A `NewString` was put together while the program ran. */
export const TM_KINDS = { String: 0, NewString: 32, HeapNumber: 130, Oddball: 131 } as const;
export type TmKind = keyof typeof TM_KINDS;
/** The kind of every object of the program; all others have smaller numbers. */
const RECEIVER = 132;

class Assembler {
  nodes = new Map<number, TmNode>();
  blocks: TmBlock[] = [];
  params: number[] = [];
  from?: number;
  at?: TfSpan;
  private next = 0;
  private current!: TmBlock;
  /** What is already computed on every way to the current block, and to blocks that are still to come. */
  private known = new Map<string, number>();
  private arriving = new Map<TmBlock, Map<string, number>>();
  private constants = new Map<string, number>();
  constructor(public smi: TfSmi) { this.bind(this.block()); }

  block(): TmBlock { return { id: -1, nodes: [] }; }
  bind(block: TmBlock) {
    block.id = this.blocks.length;
    this.blocks.push(block);
    this.current = block;
    this.known = this.arriving.get(block) ?? new Map();
  }
  private arrive(...blocks: TmBlock[]) {
    for (const block of blocks) {
      const before = this.arriving.get(block);
      this.arriving.set(block, new Map([...this.known].filter(([key, id]) => !before || before.get(key) === id)));
    }
  }
  private make(op: string, inputs: number[], rep: TmRep, value?: TmNode['value']): number {
    const node: TmNode = { id: this.next++, op, inputs, rep, value, from: this.from, at: this.at };
    this.nodes.set(node.id, node);
    return node.id;
  }
  param(value: number) { const id = this.make('Parameter', [], 'tagged', value); this.params.push(id); return id; }
  constant(value: TmNode['value'], rep: TmRep, loose = false): number {
    const key = `${rep} ${loose ? 'loose' : typeof value} ${Object.is(value, -0) ? '-0' : String(value)}`;
    if (!this.constants.has(key)) this.constants.set(key, this.make('Constant', [], rep, value));
    const id = this.constants.get(key)!;
    if (loose) this.nodes.get(id)!.loose = true;
    return id;
  }
  word(value: number) { return this.constant(value, 'word32'); }
  private maps = new Map<string, number>();
  private mapConstant(name: string) { if (!this.maps.has(name)) this.maps.set(name, this.make('MapConstant', [], 'tagged', name)); return this.maps.get(name)!; }
  /** Something that is always at the same place in the memory: a function, a prototype, or the cell that says whether a prototype is still what it was. */
  fixed(name: string, what: TmFixed) { const key = `${what} ${name}`; if (!this.maps.has(key)) { const id = this.make('FixedConstant', [], 'tagged', name); this.nodes.get(id)!.what = what; this.maps.set(key, id); } return this.maps.get(key)!; }
  private heapNumberMap() { return this.mapConstant('HeapNumber'); }
  op(op: string, inputs: number[], rep: TmRep, value?: TmNode['value']): number {
    const key = `${op} ${String(value)} ${inputs.join(' ')}`;
    if (!EFFECT.test(op) && this.known.has(key)) return this.known.get(key)!;
    const id = this.make(op, inputs, rep, value);
    this.current.nodes.push(id);
    if (!EFFECT.test(op)) this.known.set(key, id);
    return id;
  }
  /** Blocks end by filling in where they go; the numbers of the targets are known when the code is finished. */
  private pending: (() => void)[] = [];
  private close(end: () => TmEnd) { const block = this.current; if (block.end) return; block.end = { kind: 'goto', to: -1 }; this.pending.push(() => { block.end = end(); }); }
  goto(to: TmBlock) { this.arrive(to); this.close(() => ({ kind: 'goto', to: to.id })); }
  branch(condition: number, yes: TmBlock, no: TmBlock) { this.arrive(yes, no); this.close(() => ({ kind: 'branch', condition, yes: yes.id, no: no.id })); }
  return(value: number) { this.close(() => ({ kind: 'return', value })); }
  stop() { this.close(() => ({ kind: 'stop' })); }
  get place() { return this.current; }
  /** A Phi whose values are not all computed yet: `ways` gives each with the block it comes from. */
  phi(rep: TmRep, ways: () => { from: TmBlock; value: number }[]): number {
    const id = this.op('Phi', [], rep);
    const node = this.nodes.get(id)!;
    this.pending.push(() => { node.inputs = ways().sort((a, b) => a.from.id - b.from.id).map((way) => way.value); });
    return id;
  }
  finish(): TmCode { this.pending.forEach((work) => work()); return { nodes: this.nodes, blocks: this.blocks, params: this.params }; }

  /** Runs one of two pieces of code and continues with the value it produced. */
  choose(condition: number, rep: TmRep, yes: () => number, no: () => number): number {
    const [a, b, done] = [this.block(), this.block(), this.block()];
    this.branch(condition, a, b);
    this.bind(a);
    const first = yes();
    this.goto(done);
    this.bind(b);
    const second = no();
    this.goto(done);
    this.bind(done);
    return this.op('Phi', [first, second], rep);
  }
  when(condition: number, work: () => void) {
    const [some, done] = [this.block(), this.block()];
    this.branch(condition, some, done);
    this.bind(some);
    work();
    this.goto(done);
    this.bind(done);
  }
  deopt(kind: 'If' | 'Unless', condition: number, reason: string) { this.op(`Deoptimize${kind}`, [condition], 'none', reason); }

  /* --------------------------------------------- expansions both sides use */

  bits(x: number) { return this.op('BitcastTaggedToWord', [x], 'word64'); }
  low(x: number) { return this.op('TruncateInt64ToInt32', [this.bits(x)], 'word32'); }
  isSmi(x: number) { return this.op('Word32Equal', [this.op('Word32And', [this.low(x), this.word(1)], 'word32'), this.word(0)], 'bit'); }
  smiToInt32(x: number) {
    return this.smi === 32
      ? this.op('TruncateInt64ToInt32', [this.op('Word64Sar', [this.bits(x), this.constant(32n, 'word64')], 'word64')], 'word32')
      : this.op('Word32Sar', [this.low(x), this.word(1)], 'word32');
  }
  private smiBits(x: number) { return this.op('BitcastWordToTaggedSigned', [x], 'tagged'); }
  /** The integer has to fit; nothing checks it. */
  int32ToSmi(x: number) {
    return this.smi === 32
      ? this.smiBits(this.op('Word64Shl', [this.op('ChangeInt32ToInt64', [x], 'word64'), this.constant(32n, 'word64')], 'word64'))
      : this.smiBits(this.op('ChangeInt32ToInt64', [this.op('Word32Shl', [x, this.word(1)], 'word32')], 'word64'));
  }
  newNumber(value: number) {
    const object = this.op('Allocate', [], 'tagged', 'HeapNumber');
    this.op('Store', [object, this.heapNumberMap()], 'none', 'map');
    this.op('Store', [object, value], 'none', 'value');
    return object;
  }
  int32ToTagged(x: number) {
    if (this.smi === 32) return this.int32ToSmi(x);
    // Doubling is shifting left by one, and its overflow says that 31 bits are not enough.
    const pair = this.op('Int32AddWithOverflow', [x, x], 'pair');
    return this.choose(this.op('Projection', [pair], 'bit', 1), 'tagged', () => this.newNumber(this.op('ChangeInt32ToFloat64', [x], 'float64')), () => this.smiBits(this.op('ChangeInt32ToInt64', [this.op('Projection', [pair], 'word32', 0)], 'word64')));
  }
  uint32ToTagged(x: number) {
    return this.choose(this.op('Uint32LessThanOrEqual', [x, this.word(2 ** (this.smi - 1) - 1)], 'bit'), 'tagged', () => this.int32ToSmi(x), () => this.newNumber(this.op('ChangeUint32ToFloat64', [x], 'float64')));
  }
  float64ToTagged(x: number, zero: boolean) {
    const whole = this.op('RoundFloat64ToInt32', [x], 'word32');
    const same = this.op('Float64Equal', [this.op('ChangeInt32ToFloat64', [whole], 'float64'), x], 'bit');
    const heap = () => this.newNumber(x);
    return this.choose(same, 'tagged', () => {
      if (!zero) return this.int32ToTagged(whole);
      return this.choose(this.op('Word32Equal', [whole, this.word(0)], 'bit'), 'tagged', () => this.choose(this.negative(x), 'tagged', heap, () => this.int32ToTagged(whole)), () => this.int32ToTagged(whole));
    }, heap);
  }
  /** Whether an integer without a sign fits into a Smi, or one with a sign into a Smi of 31 bits. */
  fitsSmi(x: number, unsigned: boolean) {
    if (unsigned) return this.op('Uint32LessThanOrEqual', [x, this.word(2 ** (this.smi - 1) - 1)], 'bit');
    return this.op('Word32Equal', [this.op('Projection', [this.op('Int32AddWithOverflow', [x, x], 'pair')], 'bit', 1), this.word(0)], 'bit');
  }
  /** The sign bit; the only way to see a -0. */
  private negative(x: number) { return this.op('Int32LessThan', [this.op('Float64ExtractHighWord32', [x], 'word32'), this.word(0)], 'bit'); }
  map(x: number) { return this.op('Load', [x], 'tagged', 'map'); }
  isKind(x: number, kind: 'String' | 'HeapNumber' | 'Oddball') {
    if (kind === 'HeapNumber') return this.op('TaggedEqual', [this.map(x), this.heapNumberMap()], 'bit');
    const type = this.op('Load', [this.map(x)], 'word32', 'instance type');
    return kind === 'String' ? this.op('Uint32LessThan', [type, this.word(128)], 'bit') : this.op('Word32Equal', [type, this.word(TM_KINDS.Oddball)], 'bit');
  }
  /** The divisor, if it is written in the program. */
  private divisor(y: number) { const { op, value } = this.nodes.get(y)!; return op === 'Constant' ? value as number : undefined; }
  /* Whole numbers, divided. The processor stops the program if the divisor is 0 or if the quotient does not fit, so both are asked about first. */
  /** `yes` if the divisor is above 0, or if it is below -1; the two cases that are left answer without dividing. */
  int32Div(x: number, y: number) {
    const plain = () => this.op('Int32Div', [x, y], 'word32');
    if (this.divisor(y) !== undefined) return plain();
    return this.choose(this.op('Int32LessThan', [this.word(0), y], 'bit'), 'word32', plain, () => this.choose(this.op('Int32LessThan', [y, this.word(-1)], 'bit'), 'word32', plain, () =>
      this.choose(this.op('Word32Equal', [y, this.word(0)], 'bit'), 'word32', () => this.word(0), () => this.op('Int32Sub', [this.word(0), x], 'word32'))));
  }
  uint32Div(x: number, y: number) {
    const plain = () => this.op('Uint32Div', [x, y], 'word32');
    return this.divisor(y) !== undefined ? plain() : this.choose(this.op('Word32Equal', [y, this.word(0)], 'bit'), 'word32', () => this.word(0), plain);
  }
  /** Dividing is slow. If the divisor is a power of two, its lower bits are the remainder. */
  private masked(y: number, slow: () => number, fast: (mask: number) => number) {
    const mask = this.op('Int32Add', [y, this.word(-1)], 'word32');
    return this.choose(this.op('Word32And', [y, mask], 'word32'), 'word32', slow, () => fast(mask));
  }
  int32Mod(x: number, y: number) {
    const plain = () => this.op('Int32Mod', [x, y], 'word32');
    if (this.divisor(y) !== undefined) return plain();
    const minus = (value: number) => this.op('Int32Sub', [this.word(0), value], 'word32');
    return this.choose(this.op('Int32LessThan', [this.word(0), y], 'bit'), 'word32',
      () => this.masked(y, plain, (mask) => this.choose(this.op('Int32LessThan', [x, this.word(0)], 'bit'), 'word32', () => minus(this.op('Word32And', [minus(x), mask], 'word32')), () => this.op('Word32And', [x, mask], 'word32'))),
      () => this.choose(this.op('Int32LessThan', [y, this.word(-1)], 'bit'), 'word32', plain, () => this.word(0)));
  }
  uint32Mod(x: number, y: number) {
    const [own, plain] = [this.divisor(y), () => this.op('Uint32Mod', [x, y], 'word32')];
    if (own !== undefined) return own > 0 && !(own & (own - 1)) ? this.op('Word32And', [x, this.word(own - 1)], 'word32') : plain();
    return this.choose(this.op('Word32Equal', [y, this.word(0)], 'bit'), 'word32', () => this.word(0), () => this.masked(y, plain, (mask) => this.op('Word32And', [x, mask], 'word32')));
  }
  /** The quotient, or the way back to the interpreter if a whole number cannot say it. */
  checkedInt32Div(x: number, y: number) {
    const own = this.divisor(y);
    const plain = () => this.op('Int32Div', [x, y], 'word32');
    if (own !== undefined && own > 0 && !(own & (own - 1))) {
      if (own === 1) return x;
      this.deopt('Unless', this.op('Word32Equal', [this.op('Word32And', [x, this.word(own - 1)], 'word32'), this.word(0)], 'bit'), 'lost precision');
      return this.op('Word32Sar', [x, this.word(Math.log2(own))], 'word32');
    }
    const below = () => {
      if (own === undefined || own === 0) this.deopt('If', this.op('Word32Equal', [y, this.word(0)], 'bit'), 'division by zero');
      this.deopt('If', this.op('Word32Equal', [x, this.word(0)], 'bit'), 'minus zero');
      // The one quotient that is too large: -2147483648 / -1.
      if (own === undefined || own === -1) this.when(this.op('Word32Equal', [x, this.word(-(2 ** 31))], 'bit'), () => this.deopt('If', this.op('Word32Equal', [y, this.word(-1)], 'bit'), 'overflow'));
      return plain();
    };
    const value = own === undefined ? this.choose(this.op('Int32LessThan', [this.word(0), y], 'bit'), 'word32', plain, below) : own > 0 ? plain() : below();
    this.deopt('Unless', this.op('Word32Equal', [x, this.op('Int32Mul', [value, y], 'word32')], 'bit'), 'lost precision');
    return value;
  }
  checkedUint32Div(x: number, y: number) {
    this.deopt('If', this.op('Word32Equal', [y, this.word(0)], 'bit'), 'division by zero');
    const value = this.op('Uint32Div', [x, y], 'word32');
    this.deopt('Unless', this.op('Word32Equal', [x, this.op('Int32Mul', [value, y], 'word32')], 'bit'), 'lost precision');
    return value;
  }
  /** The remainder has the sign of the left side, whatever the right side has: V8 turns both around and divides without signs. */
  checkedInt32Mod(x: number, y: number) {
    const own = this.divisor(y);
    const minus = (value: number) => this.op('Int32Sub', [this.word(0), value], 'word32');
    const zero = (value: number, reason: string) => this.deopt('If', this.op('Word32Equal', [value, this.word(0)], 'bit'), reason);
    const turned = () => { const value = minus(y); zero(value, 'division by zero'); return value; };
    const size = own === undefined ? this.choose(this.op('Int32LessThanOrEqual', [y, this.word(0)], 'bit'), 'word32', turned, () => y) : own > 0 ? y : own === 0 ? turned() : this.word(-own);
    return this.choose(this.op('Int32LessThan', [x, this.word(0)], 'bit'), 'word32',
      () => { const value = this.op('Uint32Mod', [minus(x), size], 'word32'); zero(value, 'minus zero'); return minus(value); },
      () => (own === undefined ? this.masked(size, () => this.op('Uint32Mod', [x, size], 'word32'), (mask) => this.op('Word32And', [x, mask], 'word32')) : this.uint32Mod(x, size)));
  }
  checkedUint32Mod(x: number, y: number) {
    this.deopt('If', this.op('Word32Equal', [y, this.word(0)], 'bit'), 'division by zero');
    return this.divisor(y) !== undefined ? this.uint32Mod(x, y) : this.masked(y, () => this.op('Uint32Mod', [x, y], 'word32'), (mask) => this.op('Word32And', [x, mask], 'word32'));
  }
  /** Only NaN differs from itself. */
  isNan(x: number) { return this.op('Word32Equal', [this.op('Float64Equal', [x, x], 'bit'), this.word(0)], 'bit'); }
  checkInternalized(x: number) { this.deopt('Unless', this.op('Word32Equal', [this.op('Load', [this.map(x)], 'word32', 'instance type'), this.word(TM_KINDS.String)], 'bit'), 'wrong instance type'); return x; }
  checkObject(x: number) {
    this.deopt('Unless', this.op('Uint32LessThan', [this.word(TM_KINDS.Oddball), this.op('Load', [this.map(x)], 'word32', 'instance type')], 'bit'), 'not a JavaScript object');
    return x;
  }
  checkReceiver(x: number) {
    const [map, reason] = [this.map(x), 'not a JavaScript object, Null or Undefined'];
    this.deopt('Unless', this.op('Uint32LessThanOrEqual', [this.word(TM_KINDS.Oddball), this.op('Load', [map], 'word32', 'instance type')], 'bit'), reason);
    this.deopt('If', this.op('TaggedEqual', [map, this.mapConstant('Oddball')], 'bit'), reason);
    return x;
  }
  receiver(x: number) {
    const wrap = () => this.op('Call', [x], 'tagged', 'ToObject');
    return this.choose(this.isSmi(x), 'tagged', wrap, () => this.choose(this.op('Uint32LessThan', [this.word(TM_KINDS.Oddball), this.op('Load', [this.map(x)], 'word32', 'instance type')], 'bit'), 'tagged', () => x, wrap));
  }
  /** What a condition makes of any value: 0, NaN, an empty string, null, undefined and false count as false. */
  isTrue(x: number) {
    const no = () => this.constant(0, 'bit');
    return this.choose(this.isSmi(x), 'bit', () => this.op('Word32Equal', [this.op('Word32Equal', [this.smiToInt32(x), this.word(0)], 'bit'), this.word(0)], 'bit'), () =>
      this.choose(this.op('TaggedEqual', [x, this.constant(false, 'tagged')], 'bit'), 'bit', no, () =>
        this.choose(this.op('TaggedEqual', [x, this.constant('', 'tagged')], 'bit'), 'bit', no, () =>
          this.choose(this.op('Load', [this.map(x)], 'bit', 'undetectable'), 'bit', no, () =>
            this.choose(this.isKind(x, 'HeapNumber'), 'bit', () => this.op('Float64LessThan', [this.constant(0, 'float64'), this.op('Float64Abs', [this.heapValue(x)], 'float64')], 'bit'), () => this.constant(1, 'bit'))))));
  }
  heapValue(x: number) { return this.op('Load', [x], 'float64', 'value'); }
  /** A number that may be a Smi or a HeapNumber; `check` adds the test the feedback asks for. */
  untag(x: number, rep: 'float64' | 'word32', convert: string | undefined, check?: () => void) {
    const other = () => { check?.(); const value = this.heapValue(x); return convert ? this.op(convert, [value], rep) : value; };
    return this.choose(this.isSmi(x), rep, () => (rep === 'float64' ? this.op('ChangeInt32ToFloat64', [this.smiToInt32(x)], 'float64') : this.smiToInt32(x)), other);
  }
  /** Anything but an object or a BigInt as a number; what is not a Smi goes through a call. */
  plainNumber(x: number, rep: 'float64' | 'word32', convert: string | undefined) {
    return this.choose(this.isSmi(x), rep, () => (rep === 'float64' ? this.op('ChangeInt32ToFloat64', [this.smiToInt32(x)], 'float64') : this.smiToInt32(x)), () => this.untag(this.op('Call', [x], 'tagged', 'PlainPrimitiveToNumber'), rep, convert));
  }
  number(x: number, hint: string | undefined) {
    return () => {
      const heap = this.isKind(x, 'HeapNumber');
      if (hint === 'Number') { this.deopt('Unless', heap, 'not a heap number'); return; }
      const [odd, done] = [this.block(), this.block()];
      this.branch(heap, done, odd);
      this.bind(odd);
      this.deopt('Unless', this.isKind(x, 'Oddball'), 'not a Number or Oddball');
      this.goto(done);
      this.bind(done);
    };
  }
  /** Whether the map of an object is one of these. */
  hasMap(map: number, ids: string[]): number {
    const same = this.op('TaggedEqual', [map, this.mapConstant(ids[0])], 'bit');
    return ids.length === 1 ? same : this.choose(same, 'bit', () => this.constant(1, 'bit'), () => this.hasMap(map, ids.slice(1)));
  }
  /** Goes to `done` if the map of the object is one of these, and gives up otherwise. */
  private oneOf(x: number, ids: string[], done: TmBlock, last: (same: number) => void) {
    const map = this.map(x);
    ids.forEach((id, index) => {
      const same = this.op('TaggedEqual', [map, this.mapConstant(id)], 'bit');
      if (index === ids.length - 1) { last(same); return; }
      const next = this.block();
      this.branch(same, done, next);
      this.bind(next);
    });
  }
  /** `migrates`: an object may still have a map that is out of use; it is brought up to date before the check gives up. */
  checkMap(x: number, ids: string[], migrates = false) {
    const done = this.block();
    const give = (same: number) => { this.deopt('Unless', same, 'wrong map'); };
    if (!migrates) {
      this.oneOf(x, ids, done, give);
      if (ids.length > 1) { this.goto(done); this.bind(done); }
      return;
    }
    const old = this.block();
    this.oneOf(x, ids, done, (same) => this.branch(same, done, old));
    this.bind(old);
    this.deopt('Unless', this.op('Load', [this.map(x)], 'bit', 'deprecated'), 'wrong map');
    // It answers with a small integer when there is no map it could give.
    this.deopt('If', this.isSmi(this.op('Call', [x], 'tagged', 'Runtime::TryMigrateInstance')), 'instance migration failed');
    this.oneOf(x, ids, done, give);
    this.goto(done);
    this.bind(done);
  }
  store(x: number, value: number, field: string, barrier: TfNode['barrier']) { const id = this.op('Store', [x, value], 'none', field); this.nodes.get(id)!.barrier = barrier; return id; }
  /** Reads a property from an object or from a property array; its name may be that of a field every object has. */
  property(x: number, name: string) { const id = this.op('Load', [x], 'tagged', name); this.nodes.get(id)!.own = true; return id; }
  setProperty(x: number, name: string, value: number, barrier: TfNode['barrier']) { this.nodes.get(this.store(x, value, name, barrier))!.own = true; }
  setMap(x: number, id: string) { this.store(x, this.mapConstant(id), 'map', 'map'); }
  /** A property array with more places than the old one, which held these properties. One word holds its length and the hash of the object; without an array the object keeps the hash in its place. */
  longer(old: number, size: number, held: string[]) {
    const hash = held.length
      ? this.op('Word32And', [this.op('Load', [old], 'word32', 'length and hash'), this.word(-1 << HASH)], 'word32')
      : this.op('Word32Shl', [this.choose(this.isSmi(old), 'word32', () => this.smiToInt32(old), () => this.word(0)), this.word(HASH)], 'word32');
    const values = held.map((name) => this.property(old, name));
    const array = this.op('Allocate', [], 'tagged', `PropertyArray ${size}`);
    this.op('Store', [array, this.mapConstant('PropertyArray')], 'none', 'map');
    this.op('Store', [array, this.op('Word32Or', [hash, this.word(size)], 'word32')], 'none', 'length and hash');
    held.forEach((name, index) => this.setProperty(array, name, values[index], 'none'));
    for (let place = held.length; place < size; place++) this.op('Store', [array, this.constant(undefined, 'tagged')], 'none', `slot ${place}`);
    return array;
  }
  /** An object of a class, before anything is written into it: the map, no property array, no elements, and undefined in every place. */
  newObject(of: string, map: string, room: number) {
    const object = this.op('Allocate', [], 'tagged', of);
    this.op('Store', [object, this.mapConstant(map)], 'none', 'map');
    for (const field of ['properties', 'elements']) this.op('Store', [object, this.fixed('', 'array')], 'none', field);
    for (let place = 0; place < room; place++) this.op('Store', [object, this.constant(undefined, 'tagged')], 'none', `slot ${place}`);
    return object;
  }
  truth(x: number) { return this.choose(x, 'tagged', () => this.constant(true, 'tagged'), () => this.constant(false, 'tagged')); }
}

/** From this bit on the first word of a property array holds the hash of the object, below it the length. */
const HASH = 10;
const PHIS: Record<TfRep, TmRep> = { tagged: 'tagged', smi: 'tagged', pointer: 'tagged', word32: 'word32', float64: 'float64', bit: 'bit', none: 'word32' };
const RESULT: Record<string, TmRep> = { Int32: 'word32', Uint32: 'word32', Word32: 'word32', Float64: 'float64' };
const COMPARES = /(LessThan|LessThanOrEqual|Equal)$/;
/** Step 6: the graph of the optimizing compiler as machine code. */
export function tmLower(graph: TfGraph, smi: TfSmi): TmCode {
  const a = new Assembler(smi);
  const at = new Map<number, number>();
  const blocks = new Map(graph.blocks.map((block, index) => [block.id, index ? a.block() : a.place]));
  /** The machine block each way into a block of the graph really comes from. */
  const ways = new Map<string, TmBlock>();
  const lower = (node: TfNode): number => {
    const inputs = node.inputs.map((id) => at.get(id)!);
    const [x, y] = inputs;
    switch (node.op) {
      case 'Parameter': return a.param(node.value as number);
      case 'NumberConstant':
      case 'HeapConstant': return node.what ? a.fixed(String(node.value ?? ''), node.what) : a.constant(node.gap ? undefined : node.value, 'tagged', node.joined);
      case 'Int32Constant': return a.word(node.value as number);
      case 'Float64Constant': return a.constant(node.value, 'float64');
      case 'CheckedTaggedSignedToInt32': a.deopt('Unless', a.isSmi(x), 'not a Smi'); return a.smiToInt32(x);
      case 'CheckedTaggedToTaggedSigned': a.deopt('Unless', a.isSmi(x), 'not a Smi'); return x;
      case 'CheckedTaggedToTaggedPointer': a.deopt('If', a.isSmi(x), 'Smi'); return x;
      case 'CheckString': a.deopt('Unless', a.isKind(x, 'String'), 'not a String'); return x;
      case 'CheckedTaggedToFloat64': return a.untag(x, 'float64', undefined, a.number(x, node.hint));
      case 'CheckedTruncateTaggedToWord32': return a.untag(x, 'word32', 'TruncateFloat64ToWord32', a.number(x, node.hint));
      case 'ChangeTaggedToFloat64': return a.untag(x, 'float64', undefined);
      case 'TruncateTaggedToWord32': return a.untag(x, 'word32', 'TruncateFloat64ToWord32');
      case 'ChangeTaggedToInt32': return a.untag(x, 'word32', 'ChangeFloat64ToInt32');
      case 'ChangeTaggedToUint32': return a.untag(x, 'word32', 'ChangeFloat64ToUint32');
      case 'ChangeInt31ToTaggedSigned': return a.int32ToSmi(x);
      case 'ChangeInt32ToTagged': return a.int32ToTagged(x);
      case 'ChangeUint32ToTagged': return a.uint32ToTagged(x);
      case 'ChangeFloat64ToTagged': return a.float64ToTagged(x, node.zero === 'check');
      case 'ChangeBitToTagged': return a.truth(x);
      case 'ChangeTaggedToBit': return a.op('TaggedEqual', [x, a.constant(true, 'tagged')], 'bit');
      case 'TruncateTaggedToBit': return a.isTrue(x);
      case 'CheckIf': a.deopt('Unless', x, node.value === 'WrongCallTarget' ? 'wrong call target' : 'Storing to a constant field'); return x;
      case 'ThrowReferenceErrorIfHole': {
        const [hole, done] = [a.block(), a.block()];
        a.branch(a.op('TaggedEqual', [x, a.fixed('the_hole', 'hole')], 'bit'), hole, done);
        a.bind(hole);
        a.op('Call', [], 'none', 'Runtime::ThrowAccessedUninitializedVariable');
        a.stop();
        a.bind(done);
        return x;
      }
      // An object stays what it is; for anything else the engine would make one.
      case 'ConvertReceiver': return a.receiver(x);
      case 'CheckMaps': a.checkMap(x, node.maps!, node.migrates); return x;
      case 'CompareMaps': return a.hasMap(a.map(x), node.maps!);
      case 'LoadField': return node.value === 'HeapNumber.value' ? a.heapValue(x) : node.value === 'JSObject.properties' ? a.op('Load', [x], 'tagged', 'properties') : a.property(x, node.value as string);
      case 'StoreField':
        if (node.next) a.setMap(x, node.next);
        else if (node.value === 'HeapNumber.value') a.store(x, y, 'value', node.barrier);
        else if (node.value === 'JSObject.properties') a.store(x, y, 'properties', node.barrier);
        else a.setProperty(x, node.value as string, y, node.barrier);
        return x;
      case 'Allocate': return node.of ? a.newObject(node.of, node.born!, node.room!) : node.value === 'HeapNumber' ? a.newNumber(x) : a.longer(x, Number(/\d+/.exec(node.value as string)![0]), node.held!);
      case 'CheckNumber': a.when(a.op('Word32Equal', [a.isSmi(x), a.word(0)], 'bit'), () => a.deopt('Unless', a.isKind(x, 'HeapNumber'), 'not a Number')); return x;
      case 'ChangeTaggedToTaggedSigned': return a.choose(a.isSmi(x), 'tagged', () => x, () => a.int32ToTagged(a.op('ChangeFloat64ToInt32', [a.heapValue(x)], 'word32')));
      case 'ChangeFloat64ToTaggedPointer': return a.newNumber(x);
      case 'CheckedInt32ToTaggedSigned':
      case 'CheckedUint32ToTaggedSigned': a.deopt('Unless', a.fitsSmi(x, node.op === 'CheckedUint32ToTaggedSigned'), 'lost precision'); return a.int32ToSmi(x);
      case 'ChangeTaggedSignedToInt32': return a.smiToInt32(x);
      case 'TruncateTaggedToFloat64': return a.untag(x, 'float64', undefined);
      case 'Deoptimize': return a.op('Deoptimize', [], 'none', node.value);
      case 'Unreachable': return x;
      case 'JSStackCheck': return a.op('StackCheck', [], 'none');
      case 'TypeGuard':
      case 'DeadValue': return x;
      case 'Phi': {
        const { from } = graph.blocks.find((block) => block.id === node.block)!;
        return a.phi(PHIS[node.rep!], () => from.map(({ block, side }, index) => ({ from: ways.get(`${block} ${side ?? ''} ${node.block}`)!, value: at.get(node.inputs[index])! })));
      }
      case 'CheckedInt32Add':
      case 'CheckedInt32Sub':
      case 'CheckedInt32Mul': {
        const pair = a.op(`${node.op.slice(7)}WithOverflow`, inputs, 'pair');
        a.deopt('If', a.op('Projection', [pair], 'bit', 1), 'overflow');
        const value = a.op('Projection', [pair], 'word32', 0);
        // The product is 0 and one side is negative: JavaScript wants -0, which an integer cannot say.
        if (node.zero === 'check') a.when(a.op('Word32Equal', [value, a.word(0)], 'bit'), () => a.deopt('If', a.op('Int32LessThan', [a.op('Word32Or', inputs, 'word32'), a.word(0)], 'bit'), 'minus zero'));
        return value;
      }
      case 'Int32Div': return a.int32Div(x, y);
      case 'Uint32Div': return a.uint32Div(x, y);
      case 'Int32Mod': return a.int32Mod(x, y);
      case 'Uint32Mod': return a.uint32Mod(x, y);
      case 'CheckedInt32Div': return a.checkedInt32Div(x, y);
      case 'CheckedUint32Div': return a.checkedUint32Div(x, y);
      case 'CheckedInt32Mod': return a.checkedInt32Mod(x, y);
      case 'CheckedUint32Mod': return a.checkedUint32Mod(x, y);
      case 'CheckInternalizedString': return a.checkInternalized(x);
      case 'CheckReceiver': return a.checkObject(x);
      case 'CheckReceiverOrNullOrUndefined': return a.checkReceiver(x);
      case 'NumberIsNaN': return a.isNan(x);
      case 'ObjectIsNaN': { const no = () => a.constant(0, 'bit'); return a.choose(a.isSmi(x), 'bit', no, () => a.choose(a.isKind(x, 'HeapNumber'), 'bit', () => a.isNan(a.heapValue(x)), no)); }
      case 'CheckedUint32ToInt32': a.deopt('If', a.op('Int32LessThan', [x, a.word(0)], 'bit'), 'lost precision'); return x;
      case 'CheckedFloat64ToInt32': {
        const whole = a.op('RoundFloat64ToInt32', [x], 'word32');
        a.deopt('Unless', a.op('Float64Equal', [a.op('ChangeInt32ToFloat64', [whole], 'float64'), x], 'bit'), 'lost precision or NaN');
        if (node.zero === 'check') a.when(a.op('Word32Equal', [whole, a.word(0)], 'bit'), () => a.deopt('If', a.op('Int32LessThan', [a.op('Float64ExtractHighWord32', [x], 'word32'), a.word(0)], 'bit'), 'minus zero'));
        return whole;
      }
      case 'CheckedUint32Bounds': a.deopt('Unless', a.op('Uint32LessThan', [x, y], 'bit'), 'out of bounds'); return x;
      case 'StringLength': return a.op('Load', [x], 'word32', 'length');
      case 'NumberToString':
      case 'StringToNumber': return a.op('Call', [x], 'tagged', node.op);
      case 'PlainPrimitiveToFloat64': return a.plainNumber(x, 'float64', undefined);
      case 'PlainPrimitiveToWord32': return a.plainNumber(x, 'word32', 'TruncateFloat64ToWord32');
      case 'StringConcat': return a.op('Call', inputs.slice(1), 'tagged', 'StringAdd');
      case 'StringEqual':
      case 'StringLessThan':
      case 'StringLessThanOrEqual': return a.op('Call', inputs, 'tagged', node.op);
      case 'Call': { const id = a.op('Call', inputs, 'tagged', node.value); if (node.callee) a.nodes.get(id)!.callee = true; if (node.open) a.nodes.get(id)!.open = true; if (node.of) a.nodes.get(id)!.fresh = true; return id; }
      case 'Word64Equal':
      case 'Int64LessThan':
      case 'Int64LessThanOrEqual': return a.op(node.op, inputs.map((id) => a.bits(id)), 'bit');
      default: {
        // Smis of 31 bits are compared as they are, in 32-bit registers.
        const raw = /^(Int32Less|Word32Equal)/.test(node.op) ? inputs.map((id) => (a.nodes.get(id)!.rep === 'tagged' ? a.low(id) : id)) : inputs;
        const rep = COMPARES.test(node.op) ? 'bit' : node.op.startsWith('Change') || node.op.startsWith('Truncate') ? (/ToFloat64$/.test(node.op) ? 'float64' : 'word32') : RESULT[/^(Int32|Uint32|Word32|Float64)/.exec(node.op)![0]];
        return a.op(node.op, raw, rep);
      }
    }
  };
  tfSchedule(graph).forEach(({ block, nodes }, index) => {
    if (index) a.bind(blocks.get(block.id)!);
    for (const node of nodes) { a.from = node.id; at.set(node.id, lower(node)); }
    a.from = undefined;
    const { end } = block;
    if (end.kind === 'return') a.return(at.get(end.value)!);
    if (end.kind === 'stop') a.stop();
    if (end.kind === 'goto') { ways.set(`${block.id}  ${end.to}`, a.place); a.goto(blocks.get(end.to)!); }
    if (end.kind !== 'branch') return;
    // A way that leads from a branch to a place where ways meet gets a block of its own.
    const outs = (['yes', 'no'] as const).map((side) => ({ side, to: end[side], own: graph.blocks.find((item) => item.id === end[side])!.from.length > 1 ? a.block() : undefined }));
    a.branch(at.get(end.condition)!, ...(outs.map(({ to, own }) => own ?? blocks.get(to)!) as [TmBlock, TmBlock]));
    for (const { side, to, own } of outs) if (own) { a.bind(own); ways.set(`${block.id} ${side} ${to}`, own); a.goto(blocks.get(to)!); }
  });
  return a.finish();
}

/** What the inline cache of the interpreter runs: it compares maps it has seen before, and asks the engine otherwise. */
export function tmLoadCache(field: string, cache: TfCache | undefined, maps: TfMaps): TmCode {
  const a = new Assembler(maps.smi);
  const x = a.param(1);
  const ask = (name: string) => a.return(a.op('Call', [x, a.constant(field, 'tagged')], 'tagged', name));
  if (!cache || cache.many) { ask(cache ? 'LoadIC_Megamorphic' : 'Runtime::LoadIC_Miss'); return a.finish(); }
  const [object, miss] = [a.block(), a.block()];
  a.branch(a.isSmi(x), miss, object);
  a.bind(object);
  const map = a.map(x);
  cache.maps.forEach((id, place) => {
    const [hit, next] = [a.block(), a.block()];
    a.branch(a.hasMap(map, [id]), hit, next);
    a.bind(hit);
    const index = maps.get(id).names.indexOf(field);
    const { of } = maps.get(id);
    if (index < 0 && maps.method(of, field)) {
      // The map says which prototype it is; the cell says whether anything there has been replaced since.
      const found = a.block();
      a.branch(a.op('Word32Equal', [a.op('Load', [a.fixed(`${of} ${cache.turns?.[id] ?? 0}`, 'cell')], 'word32', 'cell'), a.word(0)], 'bit'), found, miss);
      a.bind(found);
      a.return(a.property(a.op('Load', [a.fixed(of!, 'prototype')], 'tagged', 'properties'), field));
      a.bind(next);
      return;
    }
    const value = index < 0 ? a.constant(undefined, 'tagged') : a.property(index < maps.get(id).room ? x : a.op('Load', [x], 'tagged', 'properties'), field);
    // The number in the box may change with the object, so a copy is handed out.
    const boxed = index >= 0 && maps.get(id).reps[index] === 'Double';
    // Noted when the property had a box of its own: by now there may be anything in it.
    if (!boxed && index >= 0 && cache.reps?.[place] === 'Double') {
      const [pointer, number] = [a.block(), a.block()];
      a.branch(a.isSmi(value), miss, pointer);
      a.bind(pointer);
      a.branch(a.isKind(value, 'HeapNumber'), number, miss);
      a.bind(number);
      a.return(a.newNumber(a.heapValue(value)));
    } else a.return(boxed ? a.newNumber(a.heapValue(value)) : value);
    a.bind(next);
  });
  a.goto(miss);
  a.bind(miss);
  ask('Runtime::LoadIC_Miss');
  return a.finish();
}

/** The same for a write. Before it stores anything, it makes sure that the property can hold the value. */
export function tmStoreCache(field: string, cache: TfCache | undefined, maps: TfMaps): TmCode {
  const a = new Assembler(maps.smi);
  const [x, y] = [a.param(1), a.param(2)];
  const ask = (name: string) => a.return(a.op('Call', [x, a.constant(field, 'tagged'), y], 'tagged', name));
  if (!cache || cache.many) { ask(cache ? 'StoreIC_Megamorphic' : 'Runtime::StoreIC_Miss'); return a.finish(); }
  const [object, miss] = [a.block(), a.block()];
  a.branch(a.isSmi(x), miss, object);
  a.bind(object);
  const map = a.map(x);
  cache.maps.forEach((id, index) => {
    const [hit, next] = [a.block(), a.block()];
    a.branch(a.hasMap(map, [id]), hit, next);
    a.bind(hit);
    const from = maps.get(id);
    const { names, reps, room } = from;
    const grown = cache.next?.[id] === undefined ? undefined : maps.get(cache.next[id]);
    const rep = grown ? grown.reps.at(-1)! : cache.reps![index];
    const apart = (grown ?? from).names.indexOf(field) >= room;
    const array = () => a.op('Load', [x], 'tagged', 'properties');
    /** Stores a value that has passed the checks. */
    const put = (value: number, barrier: TfNode['barrier']) => {
      if (!grown) a.setProperty(apart ? array() : x, field, value, barrier);
      else if (tfHasRoom(from)) { const place = apart ? array() : x; a.setMap(x, grown.id); a.setProperty(place, field, value, barrier); }
      else {
        const longer = a.longer(array(), tfArraySize(grown), names.slice(room));
        a.setProperty(longer, field, value, 'none');
        a.setMap(x, grown.id);
        a.store(x, longer, 'properties', 'pointer');
      }
      a.return(y);
    };
    // The box the code would write into is gone when the property can hold anything by now; and the next map may be out of use.
    if (grown?.dead || (!grown && rep === 'Double' && reps[names.indexOf(field)] !== rep)) a.goto(miss);
    else if (rep === 'Double') {
      const number = a.block();
      const other = a.block();
      const small = a.isSmi(y);
      const done = (value: number) => { if (grown) put(a.newNumber(value), 'pointer'); else { a.store(a.property(apart ? array() : x, field), value, 'value', 'none'); a.return(y); } };
      a.branch(small, number, other);
      a.bind(number);
      done(a.op('ChangeInt32ToFloat64', [a.smiToInt32(y)], 'float64'));
      a.bind(other);
      const boxed = a.block();
      a.branch(a.isKind(y, 'HeapNumber'), boxed, miss);
      a.bind(boxed);
      done(a.heapValue(y));
    } else {
      if (rep !== 'Tagged') { const fits = a.block(); a.branch(a.isSmi(y), rep === 'Smi' ? fits : miss, rep === 'Smi' ? miss : fits); a.bind(fits); }
      // The property has held only objects with one map, and other code counts on that.
      const { names: all, kinds } = grown ?? from;
      const kind = rep === 'HeapObject' ? kinds[all.indexOf(field)] : undefined;
      if (kind) { const fits = a.block(); a.branch(a.hasMap(a.map(y), [kind]), fits, miss); a.bind(fits); }
      put(y, rep === 'Smi' ? 'none' : rep === 'Tagged' ? 'full' : 'pointer');
    }
    a.bind(next);
  });
  a.goto(miss);
  a.bind(miss);
  ask('Runtime::StoreIC_Miss');
  return a.finish();
}

/* ---------------------------------------------------------------- macros */

const fail = (at: TfSpan, message: string): never => { throw new CompileError({ stage: 'turbofan', message, start: at.start, end: at.end }); };
type Signature = [TmRep[], TmRep, (a: Assembler, args: number[]) => number];
const direct = (name: string, args: TmRep[], rep: TmRep): [string, Signature] => [name, [args, rep, (a, inputs) => a.op(name, inputs, rep)]];
const W2: TmRep[] = ['word32', 'word32'];
const F2: TmRep[] = ['float64', 'float64'];
/** The macros a builtin can use: what they take, what they give, and the machine operators they stand for. */
export const TM_MACROS = new Map<string, Signature>([
  ['TaggedIsSmi', [['tagged'], 'bit', (a, [x]) => a.isSmi(x)]],
  ['IsHeapNumber', [['tagged'], 'bit', (a, [x]) => a.isKind(x, 'HeapNumber')]],
  ['IsOddball', [['tagged'], 'bit', (a, [x]) => a.isKind(x, 'Oddball')]],
  ['IsString', [['tagged'], 'bit', (a, [x]) => a.isKind(x, 'String')]],
  ['SmiToInt32', [['tagged'], 'word32', (a, [x]) => a.smiToInt32(x)]],
  ['SmiFromInt32', [['word32'], 'tagged', (a, [x]) => a.int32ToSmi(x)]],
  ['LoadHeapNumberValue', [['tagged'], 'float64', (a, [x]) => a.heapValue(x)]],
  ['AllocateHeapNumber', [['float64'], 'tagged', (a, [x]) => a.newNumber(x)]],
  ['ChangeTaggedToFloat64', [['tagged'], 'float64', (a, [x]) => a.untag(x, 'float64', undefined)]],
  ['TruncateTaggedToWord32', [['tagged'], 'word32', (a, [x]) => a.untag(x, 'word32', 'TruncateFloat64ToWord32')]],
  ['ChangeInt32ToTagged', [['word32'], 'tagged', (a, [x]) => a.int32ToTagged(x)]],
  ['ChangeUint32ToTagged', [['word32'], 'tagged', (a, [x]) => a.uint32ToTagged(x)]],
  ['ChangeBitToTagged', [['bit'], 'tagged', (a, [x]) => a.truth(x)]],
  direct('TaggedEqual', ['tagged', 'tagged'], 'bit'),
  direct('BitcastTaggedToWord', ['tagged'], 'word64'),
  direct('BitcastWordToTaggedSigned', ['word64'], 'tagged'),
  direct('TruncateInt64ToInt32', ['word64'], 'word32'),
  direct('ChangeInt32ToInt64', ['word32'], 'word64'),
  ...['Int32AddWithOverflow', 'Int32SubWithOverflow', 'Int32MulWithOverflow'].map((name) => direct(name, W2, 'pair')),
  ...['Int64AddWithOverflow', 'Int64SubWithOverflow'].map((name) => direct(name, ['word64', 'word64'], 'pair64')),
  ...['Int32Add', 'Int32Sub', 'Int32Mul', 'Int32Div', 'Int32Mod', 'Word32And', 'Word32Or', 'Word32Xor', 'Word32Shl', 'Word32Sar', 'Word32Shr'].map((name) => direct(name, W2, 'word32')),
  ...['Word32Equal', 'Int32LessThan', 'Int32LessThanOrEqual', 'Uint32LessThan'].map((name) => direct(name, W2, 'bit')),
  ...['Float64Add', 'Float64Sub', 'Float64Mul', 'Float64Div', 'Float64Mod'].map((name) => direct(name, F2, 'float64')),
  ...['Float64Equal', 'Float64LessThan', 'Float64LessThanOrEqual'].map((name) => direct(name, F2, 'bit')),
  direct('ChangeInt32ToFloat64', ['word32'], 'float64'),
  direct('TruncateFloat64ToWord32', ['float64'], 'word32'),
]);
const CALLS: Record<string, number> = { StringAdd: 2, StringEqual: 2, StringLessThan: 2, StringLessThanOrEqual: 2 };
const RUNTIME = new Map(Object.entries(TF_BUILTIN).map(([operator, name]) => [name, operator as TfOperator]));

/** A builtin written in macros as machine code. */
export function tmBuiltin(source: TmBuiltinSource, smi: TfSmi): TmCode {
  const a = new Assembler(smi);
  const names = new Map<string, number>();
  source.params.forEach((name, index) => names.set(name, a.param(index + 1)));
  const value = (expr: TmExpr, wanted?: TmRep): number => {
    const id = compute(expr, wanted);
    const { rep } = a.nodes.get(id)!;
    if (wanted && rep !== wanted) fail(expr, T('这里要 {#0}，这个值是 {#1}。', TM_REPS[wanted], TM_REPS[rep]));
    return id;
  };
  const compute = (expr: TmExpr, wanted?: TmRep): number => {
    switch (expr.kind) {
      case 'number': {
        if (wanted === 'float64') return a.constant(expr.value, 'float64');
        if (!Number.isInteger(expr.value) || expr.value < -(2 ** 31) || expr.value >= 2 ** 31) fail(expr, T('这里要一个 32 位整数。'));
        return wanted === 'word64' ? a.constant(BigInt(expr.value), 'word64') : a.word(expr.value);
      }
      case 'name': return names.get(expr.name) ?? fail(expr, T('没有叫 {#0} 的参数或变量。', expr.name));
      case 'not':
      case 'and':
      case 'or': return fail(expr, T('!、&& 和 || 只能用在 if 的条件里。'));
      case 'call': {
        const at = a.at;
        a.at = { start: expr.start, end: expr.end };
        const id = macro(expr);
        a.at = at;
        return id;
      }
    }
  };
  const macro = (expr: TmExpr & { kind: 'call' }): number => {
    const { name, args } = expr;
    const count = (wanted: number) => { if (args.length !== wanted) fail(expr, T('{#0} 要 {#1} 个参数，这里给了 {#2} 个。', name, wanted, args.length)); };
    if (name === 'CallBuiltin' || name === 'CallRuntime') {
      const target = args[0];
      const operator = target?.kind === 'name' ? RUNTIME.get(target.name) : undefined;
      const wanted = target?.kind !== 'name' ? undefined : name === 'CallBuiltin' ? CALLS[target.name] : operator && (tfIsUnary(operator) ? 1 : 2);
      if (!wanted) return fail(target ?? expr, name === 'CallBuiltin' ? T('CallBuiltin 可以调用：{#0}。', Object.keys(CALLS).join(', ')) : T('CallRuntime 可以调用：{#0}。', [...RUNTIME.keys()].join(', ')));
      count(wanted + 1);
      return a.op('Call', args.slice(1).map((item) => value(item, 'tagged')), 'tagged', `${name === 'CallRuntime' ? 'Runtime::' : ''}${(target as { name: string }).name}`);
    }
    if (name === 'Projection') {
      count(2);
      const pair = value(args[1]);
      const { rep } = a.nodes.get(pair)!;
      if (rep !== 'pair' && rep !== 'pair64') fail(args[1], T('Projection 的第二个参数要是带溢出标志的运算结果。'));
      if (args[0].kind !== 'number' || (args[0].value !== 0 && args[0].value !== 1)) return fail(args[0], T('Projection 的第一个参数是 0（结果）或 1（有没有溢出）。'));
      return a.op('Projection', [pair], args[0].value ? 'bit' : rep === 'pair' ? 'word32' : 'word64', args[0].value);
    }
    const signature = TM_MACROS.get(name);
    if (!signature) return fail(expr, T('没有叫 {#0} 的宏。', name));
    count(signature[0].length);
    return signature[2](a, args.map((item, index) => value(item, signature[0][index])));
  };
  const condition = (expr: TmExpr, yes: TmBlock, no: TmBlock): void => {
    if (expr.kind === 'not') { condition(expr.operand, no, yes); return; }
    if (expr.kind === 'and' || expr.kind === 'or') {
      const next = a.block();
      if (expr.kind === 'and') condition(expr.left, next, no); else condition(expr.left, yes, next);
      a.bind(next);
      condition(expr.right, yes, no);
      return;
    }
    a.branch(value(expr, 'bit'), yes, no);
  };
  /** Says whether the end of the statements can be reached. */
  const statements = (list: TmStmt[]): boolean => {
    for (const [index, item] of list.entries()) {
      if (item.kind === 'const') {
        if (names.has(item.name) || TM_MACROS.has(item.name)) fail(item, T('名字 {#0} 用了两次。', item.name));
        names.set(item.name, value(item.value));
      } else if (item.kind === 'return') {
        a.return(value(item.value, 'tagged'));
        if (index < list.length - 1) fail(list[index + 1], T('return 后面的代码不会运行。'));
        return false;
      } else {
        const [then, otherwise, done] = [a.block(), a.block(), a.block()];
        condition(item.condition, then, item.otherwise ? otherwise : done);
        const outer = new Map(names);
        const restore = () => { names.clear(); outer.forEach((id, name) => names.set(name, id)); };
        a.bind(then);
        const first = statements(item.then);
        if (first) a.goto(done);
        restore();
        let second = true;
        if (item.otherwise) { a.bind(otherwise); second = statements(item.otherwise); if (second) a.goto(done); restore(); }
        if (!first && !second) { if (index < list.length - 1) fail(list[index + 1], T('两条路都已经 return，后面的代码不会运行。')); return false; }
        a.bind(done);
      }
    }
    return true;
  };
  if (statements(source.body)) fail({ start: source.end - 1, end: source.end }, T('有一条路走到了末尾，却没有 return。'));
  return a.finish();
}
export const TM_REPS: Record<TmRep, string> = {
  tagged: T('标记值（tagged）'), word64: T('64 位整数（word64）'), word32: T('32 位整数（word32）'), float64: T('浮点数（float64）'), bit: T('真假（bit）'), pair: T('结果加溢出标志'), pair64: T('结果加溢出标志'), none: T('没有值'),
};

const arithmetic = (name: string, word: string, extra = '') => `builtin ${name}(left, right) {
  if (TaggedIsSmi(left) && TaggedIsSmi(right)) {
    const pair = Int32${word}WithOverflow(SmiToInt32(left), SmiToInt32(right));
    if (!Projection(1, pair)${extra}) {
      return ChangeInt32ToTagged(Projection(0, pair));
    }
  }
  if ((TaggedIsSmi(left) || IsHeapNumber(left)) && (TaggedIsSmi(right) || IsHeapNumber(right))) {
    return AllocateHeapNumber(Float64${word}(ChangeTaggedToFloat64(left), ChangeTaggedToFloat64(right)));
  }
${name === 'Add' ? `  if (!TaggedIsSmi(left) && !TaggedIsSmi(right) && IsString(left) && IsString(right)) {
    return CallBuiltin(StringAdd, left, right);
  }
` : ''}  return CallRuntime(${name}, left, right);
}`;
const division = (name: string, word: string, result: string) => `builtin ${name}(left, right) {
  if (TaggedIsSmi(left) && TaggedIsSmi(right)) {
    const number = SmiToInt32(left);
    const divisor = SmiToInt32(right);
    if (!Word32Equal(divisor, 0) && (!Word32Equal(divisor, -1) || !Word32Equal(number, -2147483648))) {
      const result = Int32${word}(number, divisor);
      if (${result}) return ChangeInt32ToTagged(result);
    }
  }
  if ((TaggedIsSmi(left) || IsHeapNumber(left)) && (TaggedIsSmi(right) || IsHeapNumber(right))) {
    return AllocateHeapNumber(Float64${word}(ChangeTaggedToFloat64(left), ChangeTaggedToFloat64(right)));
  }
  return CallRuntime(${name}, left, right);
}`;
const bitwise = (name: string, word: string, back = 'ChangeInt32ToTagged') => `builtin ${name}(left, right) {
  if ((TaggedIsSmi(left) || IsHeapNumber(left)) && (TaggedIsSmi(right) || IsHeapNumber(right))) {
    return ${back}(${word}(TruncateTaggedToWord32(left), TruncateTaggedToWord32(right)));
  }
  return CallRuntime(${name}, left, right);
}`;
const comparison = (name: string, word: string, swap = false) => `builtin ${name}(left, right) {
  if (TaggedIsSmi(left) && TaggedIsSmi(right)) {
    return ChangeBitToTagged(Int32${word}(${swap ? 'SmiToInt32(right), SmiToInt32(left)' : 'SmiToInt32(left), SmiToInt32(right)'}));
  }
  if ((TaggedIsSmi(left) || IsHeapNumber(left)) && (TaggedIsSmi(right) || IsHeapNumber(right))) {
    return ChangeBitToTagged(Float64${word}(${swap ? 'ChangeTaggedToFloat64(right), ChangeTaggedToFloat64(left)' : 'ChangeTaggedToFloat64(left), ChangeTaggedToFloat64(right)'}));
  }
  return CallRuntime(${name}, left, right);
}`;
const counting = (name: string, word: string) => `builtin ${name}(value) {
  if (TaggedIsSmi(value)) {
    const pair = Int32${word}WithOverflow(SmiToInt32(value), 1);
    if (!Projection(1, pair)) return ChangeInt32ToTagged(Projection(0, pair));
    return AllocateHeapNumber(Float64${word}(ChangeInt32ToFloat64(SmiToInt32(value)), 1));
  }
  if (IsHeapNumber(value)) return AllocateHeapNumber(Float64${word}(LoadHeapNumberValue(value), 1));
  return CallRuntime(${name}, value);
}`;
/** The builtins of the interpreter on this page. The fast ways come first, everything else goes to the runtime. */
export const TM_LIBRARY: Record<string, string> = {
  Add: arithmetic('Add', 'Add'),
  Subtract: arithmetic('Subtract', 'Sub'),
  Multiply: arithmetic('Multiply', 'Mul', ' && (!Word32Equal(Projection(0, pair), 0) || !Int32LessThan(Word32Or(SmiToInt32(left), SmiToInt32(right)), 0))'),
  Divide: division('Divide', 'Div', 'Word32Equal(Int32Mul(result, divisor), number) && (!Word32Equal(number, 0) || Int32LessThan(0, divisor))'),
  Modulus: division('Modulus', 'Mod', '!Word32Equal(result, 0) || !Int32LessThan(number, 0)'),
  BitwiseOr: bitwise('BitwiseOr', 'Word32Or'),
  BitwiseAnd: bitwise('BitwiseAnd', 'Word32And'),
  BitwiseXor: bitwise('BitwiseXor', 'Word32Xor'),
  ShiftLeft: bitwise('ShiftLeft', 'Word32Shl'),
  ShiftRight: bitwise('ShiftRight', 'Word32Sar'),
  ShiftRightLogical: bitwise('ShiftRightLogical', 'Word32Shr', 'ChangeUint32ToTagged'),
  Increment: counting('Increment', 'Add'),
  Decrement: counting('Decrement', 'Sub'),
  LessThan: comparison('LessThan', 'LessThan'),
  LessThanOrEqual: comparison('LessThanOrEqual', 'LessThanOrEqual'),
  GreaterThan: comparison('GreaterThan', 'LessThan', true),
  GreaterThanOrEqual: comparison('GreaterThanOrEqual', 'LessThanOrEqual', true),
  StrictEqual: `builtin StrictEqual(left, right) {
  if (TaggedIsSmi(left) && TaggedIsSmi(right)) return ChangeBitToTagged(TaggedEqual(left, right));
  if ((TaggedIsSmi(left) || IsHeapNumber(left)) && (TaggedIsSmi(right) || IsHeapNumber(right))) {
    return ChangeBitToTagged(Float64Equal(ChangeTaggedToFloat64(left), ChangeTaggedToFloat64(right)));
  }
  if (!TaggedEqual(left, right) && !TaggedIsSmi(left) && !TaggedIsSmi(right) && IsString(left) && IsString(right)) {
    return CallBuiltin(StringEqual, left, right);
  }
  return ChangeBitToTagged(TaggedEqual(left, right));
}`,
  Negate: `builtin Negate(value) {
  if (TaggedIsSmi(value)) {
    const pair = Int32SubWithOverflow(0, SmiToInt32(value));
    if (!Projection(1, pair) && !Word32Equal(Projection(0, pair), 0)) {
      return ChangeInt32ToTagged(Projection(0, pair));
    }
    return AllocateHeapNumber(Float64Mul(ChangeInt32ToFloat64(SmiToInt32(value)), -1));
  }
  if (IsHeapNumber(value)) return AllocateHeapNumber(Float64Mul(LoadHeapNumberValue(value), -1));
  return CallRuntime(Negate, value);
}`,
};
export interface TmBuiltin { name: string; text: string; own: boolean; source: TmBuiltinSource; code: TmCode }
export function tmLibrary(names: string[], own: TmBuiltinSource[], smi: TfSmi): Map<string, TmBuiltin> {
  return new Map([...new Set(names)].map((name) => {
    const mine = own.find((item) => item.name === name);
    const source = mine ?? parseBuiltin(TM_LIBRARY[name]);
    return [name, { name, text: source.text, own: !!mine, source, code: tmBuiltin(source, smi) }];
  }));
}

/* ------------------------------------------------------------------- run */

interface HeapObject { /** The map of an object that belongs to no program. */ kind: TmKind | 'Object' | 'PropertyArray' | 'Function' | 'Prototype' | 'Cell' | 'Context' | 'Hole'; value: number | string | boolean | null | undefined; map?: TfMap; fields?: Map<string, bigint>; /** The array with the properties that have no place here. */ array?: bigint }
class Crash extends Error {}
/** The map of null and undefined; conditions take both for false. */
const NOTHING = 'Nothing';
/** The words a program computes with, and the objects some of them point to. */
export class TmHeap {
  private objects = new Map<bigint, HeapObject>();
  private maps = new Map<string, bigint>();
  private odd = new Map<string, bigint>();
  private free = 0x1000n;
  /** Stands in objects that have no property array. */
  private none?: bigint;
  /** What writes have done to maps. */
  readonly changes: TfWiden[] = [];
  readonly smi: TfSmi;
  constructor(readonly shapes: TfMaps) {
    this.smi = shapes.smi;
    for (const kind of [...Object.keys(TM_KINDS), NOTHING]) { this.maps.set(kind, this.free | 1n); this.free += 0x20n; }
  }
  private place(object: HeapObject): bigint { const word = this.free | 1n; this.free += 0x10n; this.objects.set(word, object); return word; }
  /** The word for a value; numbers outside the Smi range, or marked, get an object. */
  word(value: TfValue, heap = false, loose = false): bigint {
    if (typeof value === 'number') return isSmi(value, this.smi) && !heap ? BigInt(value) << (this.smi === 32 ? 32n : 1n) : this.place({ kind: 'HeapNumber', value });
    if (loose) return this.place({ kind: 'NewString', value });
    // There is only one string with these letters, as there is only one undefined.
    const key = `${typeof value} ${value}`;
    if (!this.odd.has(key)) this.odd.set(key, this.place({ kind: typeof value === 'string' ? 'String' : 'Oddball', value }));
    return this.odd.get(key)!;
  }
  /** An object of the program, laid out as its map says. */
  object(thing: TfThing, shapes = this.shapes, placed = new Map<TfThing, bigint>()): bigint {
    const known = placed.get(thing);
    if (known !== undefined) return known;
    const map = shapes.get(thing.map);
    const made: HeapObject = { kind: 'Object', value: undefined, map };
    const word = this.place(made);
    // An object may be found again inside itself.
    placed.set(thing, word);
    const words = thing.fields.map(([name, { value, heap, loose }], index): [string, bigint] => [name, tfIsThing(value) ? this.object(value, shapes, placed) : this.word(value, heap || map.reps[index] === 'Double', loose)]);
    made.fields = new Map(words.slice(0, map.room));
    if (words.length > map.room) made.array = this.array(words.slice(map.room));
    return word;
  }
  /** An object with this map, in which nothing has been written yet. */
  fresh(map: TfMap): bigint { return this.place({ kind: 'Object', value: undefined, map, fields: new Map() }); }
  /** Makes an object that exists so far only as a copy; `real` says what the copy's properties stand for. The object is known before its properties are: one of them may lead back to it. */
  revive(copy: bigint, known: (word: bigint) => void, real: (word: bigint) => bigint): bigint {
    const { map } = this.objects.get(copy)!;
    const made = this.fresh(this.shapes.get(map!.id));
    known(made);
    const words = map!.names.map((name): [string, bigint] => [name, this.boxed(copy, name) ? this.word(this.read(this.held(copy, name)), true) : real(this.held(copy, name))]);
    const object = this.objects.get(made)!;
    object.fields = new Map(words.slice(0, map!.room));
    if (words.length > map!.room) object.array = this.array(words.slice(map!.room));
    return made;
  }
  private array(held: [string, bigint][] = []) { return this.place({ kind: 'PropertyArray', value: undefined, fields: new Map(held) }); }
  /** The properties that stand in the same place as this one: inside the object, or in its array. */
  private home(word: bigint, name: string): Map<string, bigint> {
    const { map, fields, array } = this.objects.get(word)!;
    return map!.names.indexOf(name) < map!.room ? fields! : this.objects.get(array!)!.fields!;
  }
  /** What stands in the place of a property. The empty places of an array hold undefined. */
  private held(word: bigint, name: string) { return this.home(word, name).get(name) ?? this.word(undefined); }
  /** What an object looks like now, and with it all those it leads to. */
  thing(word: bigint, seen = new Map<bigint, TfThing>()): TfThing {
    const known = seen.get(word);
    if (known) return known;
    const { map } = this.objects.get(word)!;
    const made: TfThing = { map: map!.id, ...(map!.of && { of: map!.of }), fields: [] };
    seen.set(word, made);
    made.fields = map!.names.map((name) => { const held = this.held(word, name); return [name, { value: this.isThing(held) ? this.thing(held, seen) : this.read(held), ...(this.isHeapNumber(held) && { heap: true }), ...(this.isLoose(held) && { loose: true }) }]; });
    return made;
  }
  /** Gives an object the map that has taken the place of its own. */
  migrate(word: bigint, map: TfMap) {
    const object = this.objects.get(word)!;
    if (object.map === map) return;
    map.names.forEach((name, index) => { const held = this.held(word, name); if (map.reps[index] === 'Double' && !this.isHeapNumber(held)) this.home(word, name).set(name, this.word(this.read(held), true)); });
    object.map = map;
    this.changes.push(...this.shapes.leaves());
  }
  /** Gives an object one more property and the map that goes with it. */
  extend(word: bigint, map: TfMap, name: string, value: bigint) {
    const object = this.objects.get(word)!;
    if (map.names.length > map.room && !tfHasRoom(object.map!)) object.array = this.array(object.array === undefined ? [] : [...this.objects.get(object.array)!.fields!]);
    object.map = map;
    this.put(word, name, value);
  }
  /** What the engine itself does to write a property: the map is changed first, if the property is new, if the value does not fit or if the property has not been written before. */
  assign(word: bigint, name: string, value: bigint, shapes = this.shapes): void {
    const object = this.objects.get(word)!;
    this.migrate(word, shapes.update(object.map!.id));
    const place = object.map!.names.indexOf(name);
    const own: TfHolds = this.isThing(value) ? shapes.holds(this.mapId(value)) : { rep: !(value & 1n) ? 'Smi' : this.isHeapNumber(value) ? 'Double' : 'HeapObject' };
    if (place < 0) {
      const { map, changes } = shapes.add(object.map!.id, name, own, (there) => this.holds(there, value));
      if (shapes === this.shapes) this.changes.push(...changes);
      this.extend(word, map, name, value);
      return;
    }
    const { map, changes } = shapes.write(object.map!.id, name, own, this.holds({ rep: object.map!.reps[place], kind: object.map!.kinds[place] }, value));
    // What is written once more to find out where the interpreter goes on is no news.
    if (shapes === this.shapes) this.changes.push(...changes);
    this.migrate(word, map);
    this.put(word, name, value);
  }
  /** Whether a property that is kept in this way can hold a value. */
  private holds({ rep, kind }: TfHolds, value: bigint) { return kind ? this.isThing(value) && this.mapId(value) === kind : rep === 'Tagged' || (rep === 'Smi' ? !(value & 1n) : rep === 'Double' ? !(value & 1n) || this.isHeapNumber(value) : !!(value & 1n)); }
  /** Whether code that was made for `rep` can still store the value in this object. */
  fits(rep: TfFieldRep | undefined, word: bigint, name: string, value: bigint) { const { map } = this.objects.get(word)!; return !!rep && this.holds({ rep, ...(rep === 'HeapObject' && { kind: map!.kinds[map!.names.indexOf(name)] }) }, value) && (rep !== 'Double' || this.boxed(word, name)); }
  /** The map an object gets with a new property, if the code that adds it can take this value. */
  grows(next: string | undefined, value: bigint): TfMap | undefined { const map = next === undefined ? undefined : this.shapes.get(next); return map && !map.dead && this.holds({ rep: map.reps.at(-1)!, kind: map.kinds.at(-1) }, value) ? map : undefined; }
  /** Stores a value that fits, and leaves the map as it is. */
  put(word: bigint, name: string, value: bigint) { this.home(word, name).set(name, this.boxed(word, name) ? this.word(this.read(value), true) : value); }
  /** The function object of a method. */
  closure(name: string): bigint {
    if (!this.functions.has(name)) this.functions.set(name, this.place({ kind: 'Function', value: name }));
    return this.functions.get(name)!;
  }
  private functions = new Map<string, bigint>();
  private others = new Map<string, bigint>();
  /** What stands at a fixed place: a function, the prototype of a class with its methods in an array, or a cell that holds 0 as long as nothing there has been replaced. */
  fixed(name: string, what: TmFixed): bigint {
    if (what === 'function') return this.closure(name);
    if (what === 'array') return this.none ??= this.array();
    const key = `${what} ${name}`;
    if (!this.others.has(key)) {
      const [of, turn] = name.split(' ');
      const made: HeapObject = what === 'hole' ? { kind: 'Hole', value: name } : what === 'scope' ? { kind: 'Context', value: `${name} {…}`, fields: new Map([[name, this.closure(name)]]) } : what === 'cell' ? { kind: 'Cell', value: this.shapes.turn(of) === Number(turn) ? 0 : 1 } : { kind: 'Prototype', value: `${of}.prototype`, array: this.array(this.shapes.methodsOf(of).map((method) => [method, this.closure(this.shapes.method(of, method)!.fn)])) };
      this.others.set(key, this.place(made));
    }
    return this.others.get(key)!;
  }
  closureOf(word: bigint) { const object = this.objects.get(word); return object?.kind === 'Function' ? object.value as string : undefined; }
  mapOf(name: string) {
    if (!this.maps.has(name)) { this.maps.set(name, this.free | 1n); this.free += 0x20n; }
    return this.maps.get(name)!;
  }
  /** Whether a property has a box of its own for its number. */
  boxed(word: bigint, name: string) { const { map } = this.objects.get(word)!; return map!.reps[map!.names.indexOf(name)] === 'Double'; }
  /** What the engine itself does to read a property. */
  property(word: bigint, name: string): bigint {
    if (!this.has(word, name)) { const method = this.shapes.method(this.objects.get(word)!.map!.of, name); return method ? this.closure(method.fn) : this.word(undefined); }
    const value = this.held(word, name);
    return this.boxed(word, name) ? this.word(this.read(value), true) : value;
  }
  read(word: bigint): TfValue {
    // With 31-bit Smis a word is stored in 32 bits, so what lies above them is lost.
    if (!(word & 1n)) return Number(this.smi === 32 ? word >> 32n : BigInt.asIntN(32, word) >> 1n);
    return this.objects.get(word)!.value;
  }
  has(word: bigint, name: string) { return this.objects.get(word)!.map!.names.includes(name); }
  /** The map of an object of the program; anything else has none. */
  shapeOf(word: bigint) { return this.objects.get(word)?.map?.id; }
  mapId(word: bigint) { return this.objects.get(word)!.map!.id; }
  /** Whether it is an object of the program. */
  isThing(word: bigint) { return !!(word & 1n) && this.objects.get(word)?.kind === 'Object'; }
  isObject(word: bigint) { return !!(word & 1n) && this.objects.get(word)?.kind !== 'Oddball'; }
  isLoose(word: bigint) { return !!(word & 1n) && this.objects.get(word)?.kind === 'NewString'; }
  isHeapNumber(word: bigint) { return !!(word & 1n) && this.objects.get(word)?.kind === 'HeapNumber'; }
  load(word: bigint, field: string, own = false): bigint | number {
    if (own) return this.objects.get(word)!.fields!.get(field) ?? this.word(undefined);
    if (field === 'deprecated') { const id = [...this.maps].find(([, map]) => map === word)?.[0]; if (!id) throw new Crash(); return this.shapes.get(id)?.dead ? 1 : 0; }
    if (field === 'instance type') { const kind = [...this.maps].find(([, map]) => map === word)?.[0]; if (!kind) throw new Crash(); return TM_KINDS[kind as TmKind] ?? (kind === NOTHING ? TM_KINDS.Oddball : RECEIVER); }
    if (field === 'undetectable') return word === this.maps.get(NOTHING) ? 1 : 0;
    if (!(word & 1n)) throw new Crash(T('把 Smi {#0} 当成地址去读', String(this.read(word))));
    const object = this.objects.get(word);
    if (!object) throw new Crash(T('读了一个没有对象的地址'));
    if (field === 'cell') return object.value as number;
    if (field === 'map') return this.mapOf(object.map?.id ?? (object.kind === 'Oddball' && object.value == null ? NOTHING : object.kind));
    if (field === 'properties') return object.array ?? (this.none ??= this.array());
    if (field === 'length and hash') return Math.ceil(object.fields!.size / 3) * 3;
    if (field === 'length') return (object.value as string).length;
    if (typeof object.value === 'string') throw new Crash(T('把字符串 {#0} 的内容当成浮点数来读', tfText(object.value)));
    return Number(object.value);
  }
  describe(word: bigint): string {
    const map = [...this.maps].find(([, item]) => item === word)?.[0];
    if (map) return `map ${map}`;
    if (!(word & 1n)) return `Smi ${this.read(word)}`;
    const object = this.objects.get(word);
    if (object?.map) return `${T('对象')} ${object.map.id}`;
    if (object?.kind === 'PropertyArray') return T('属性数组');
    if (object?.kind === 'Function') return T('函数 {#0}', object.value as string);
    if (object?.kind === 'Prototype' || object?.kind === 'Context') return object.value as string;
    return object ? `${object.kind === 'Oddball' ? '' : `${object.kind === 'NewString' ? 'String' : object.kind} `}${tfText(object.value)}` : T('不是对象');
  }
  allocate(what: string): bigint { return what === 'HeapNumber' ? this.place({ kind: 'HeapNumber', value: NaN }) : what.startsWith('PropertyArray') ? this.array() : this.place({ kind: 'Object', value: undefined, fields: new Map() }); }
  store(word: bigint, value: number | bigint, field: string, own = false) {
    const object = this.objects.get(word)!;
    if (own) object.fields!.set(field, value as bigint);
    else if (field === 'properties') object.array = value === this.none ? undefined : value as bigint;
    else if (field === 'map') { if (object.kind === 'Object') object.map = this.shapes.get([...this.maps].find(([, map]) => map === value)![0]); }
    // What stands in the empty places of an object or an array, and how long it is, follows from the map of the object.
    else if (object.kind !== 'PropertyArray' && object.kind !== 'Object') object.value = value as number;
  }
}
/** Costs, counted the way a processor would see them: names for the same register and the two halves of a result are free. */
export interface TmCount { nodes: number; loads: number; allocations: number; calls: number }
export type TmEndOfRun = { kind: 'value'; word: bigint } | { kind: 'deopt'; reason: string; node: number; /** What a call has changed under the code. */ change?: TfWiden } | { kind: 'crash'; reason: string; node: number };
export interface TmRun { end: TmEndOfRun; path: number[]; count: TmCount; /** Without what the called builtins ran. */ own: number; values: Map<number, unknown>; /** How many rounds of loops have ended. */ rounds: number; turns: TmTurn[]; objects: TmMade[] }
/** One object of a class that the code itself has made, and how many rounds of loops had ended by then. */
export interface TmMade { node: number; rounds: number; word: bigint }
/** One arrival at the head of a loop, with what its Phis took over from block `from`. */
export interface TmTurn { block: number; from: number; values: Map<number, unknown> }
export const tmZero = (): TmCount => ({ nodes: 0, loads: 0, allocations: 0, calls: 0 });
export const tmAdd = (a: TmCount, b: TmCount): TmCount => ({ nodes: a.nodes + b.nodes, loads: a.loads + b.loads, allocations: a.allocations + b.allocations, calls: a.calls + b.calls });

/** One call of a builtin. */
export const TM_CALL: TmCount = { nodes: 0, loads: 0, allocations: 0, calls: 1 };
/** What the runtime of the engine does with any two values. */
function runtime(name: string, heap: TmHeap, words: bigint[]): bigint {
  if (name.startsWith('LoadIC')) {
    const field = heap.read(words[1]) as string;
    const many = name === 'LoadIC_Megamorphic';
    // What the shared table has is read at once, even if the map is out of use.
    if (!many || !heap.shapes.stubs.load.has(`${heap.mapId(words[0])}.${field}`)) heap.migrate(words[0], heap.shapes.update(heap.mapId(words[0])));
    if (many) heap.shapes.stub('load', heap.mapId(words[0]), field);
    return heap.property(words[0], field);
  }
  if (name.startsWith('StoreIC')) {
    const field = heap.read(words[1]) as string;
    const { dead } = heap.shapes.get(heap.mapId(words[0]));
    const many = name === 'StoreIC_Megamorphic';
    const next = heap.grows(heap.shapes.stubs.add.get(`${heap.mapId(words[0])}.${field}`), words[2]);
    if (many && next && !heap.has(words[0], field)) { heap.extend(words[0], next, field, words[2]); return words[2]; }
    if (many && heap.fits(heap.shapes.stubs.store.get(`${heap.mapId(words[0])}.${field}`), words[0], field, words[2])) { heap.put(words[0], field, words[2]); return words[2]; }
    const [before, added] = [heap.mapId(words[0]), !heap.has(words[0], field)];
    heap.assign(words[0], field, words[2]);
    if (many && !dead) heap.shapes.stub('store', added ? before : heap.mapId(words[0]), field, undefined, added ? heap.mapId(words[0]) : undefined);
    return words[2];
  }
  if (name === 'TryMigrateInstance') { const map = heap.shapes.current(heap.mapId(words[0])); if (!map) return heap.word(0); heap.migrate(words[0], map); return words[0]; }
  // Whoever asks for a function is about to go back to the interpreter, which looks it up itself.
  if (name === 'LoadGlobalIC') return heap.word(undefined);
  const [left, right] = words.map((word) => { const value = heap.read(word); return { value, heap: typeof value === 'number' && heap.isHeapNumber(word), ...(heap.isLoose(word) && { loose: true }) }; });
  const text = (value: string) => heap.word(value, false, tfLoose(value));
  if (name === 'NumberToString' || name === 'ToString') return typeof left.value === 'string' ? words[0] : text(String(left.value));
  if (name.endsWith('ToNumber')) return heap.word(Number(left.value));
  // With an empty string on one side the result is the other side itself.
  if (name.startsWith('StringAdd')) return typeof left.value === 'string' && right.value === '' ? words[0] : typeof right.value === 'string' && left.value === '' ? words[1] : text(`${left.value}${right.value}`);
  if (name === 'StringEqual') return heap.word(left.value === right.value);
  if (name.startsWith('StringLessThan')) return heap.word(name.endsWith('OrEqual') ? String(left.value) <= String(right.value) : String(left.value) < String(right.value));
  const { result } = tfObserve(RUNTIME.get(name)!, heap.smi, left, right);
  return heap.word(result.value, result.heap, result.loose);
}

/** More blocks than any loop of the page passes in one call. */
const ROUTE = 5000;
const FREE = /^(Bitcast|TruncateInt64ToInt32|Projection|Phi)/;
export const tmIsFree = (op: string) => FREE.test(op);
/** What compiled code leaves to others: writes by way of the inline cache that belongs to a call, and calls of functions of the program. */
export interface TmOutside { cached(node: number, object: bigint, value: bigint): TmCount; call(name: string, words: bigint[], at: { node: number; rounds: number; fresh?: boolean }): { value?: bigint; count: TmCount; crash?: string } }
/** Runs machine code on tagged words. */
export function tmRun(code: TmCode, words: bigint[], heap: TmHeap, library: Map<string, TmBuiltin>, /** Whether the code is wrong after this change. */ relies?: (change: TfWiden) => boolean, outside?: TmOutside): TmRun {
  const values = new Map<number, unknown>();
  const count = tmZero();
  let own = 0;
  let rounds = 0;
  const turns: TmTurn[] = [];
  const objects: TmMade[] = [];
  const path: number[] = [];
  const get = (id: number): unknown => {
    const node = code.nodes.get(id)!;
    if (node.op === 'Parameter') return words[(node.value as number) - 1];
    if (node.op === 'MapConstant') return heap.mapOf(node.value as string);
    if (node.op === 'FixedConstant') return heap.fixed(node.value as string, node.what!);
    if (node.op !== 'Constant') return values.get(id);
    if (node.rep !== 'tagged') return node.value;
    if (!values.has(id)) values.set(id, heap.word(node.value as TfValue, false, node.loose));
    return values.get(id);
  };
  /** The blocks that lead to each block. */
  const sources = new Map<number, number[]>();
  for (const { id, end } of code.blocks) for (const to of end?.kind === 'goto' ? [end.to] : end?.kind === 'branch' ? [end.yes, end.no] : []) sources.set(to, [...(sources.get(to) ?? []), id]);
  let block = code.blocks[0];
  let before = -1;
  let node = code.nodes.values().next().value!;
  try {
    for (;;) {
      path.push(block.id);
      if (path.length > ROUTE) throw new Crash(T('循环停不下来'));
      // All Phis of a block take their values at the same moment: one may be the input of another.
      const phis = block.nodes.filter((id) => code.nodes.get(id)!.op === 'Phi');
      if (phis.length) {
        const way = (sources.get(block.id) ?? []).indexOf(before);
        phis.map((id) => get(code.nodes.get(id)!.inputs[way])).forEach((value, index) => values.set(phis[index], value));
        if (sources.get(block.id)!.some((id) => id >= block.id)) turns.push({ block: block.id, from: before, values: new Map(phis.map((id) => [id, values.get(id)])) });
      }
      for (const id of block.nodes) {
        node = code.nodes.get(id)!;
        if (node.op === 'Phi') continue;
        if (node.op === 'StackCheck') { count.nodes++; own++; rounds++; continue; }
        if (!tmIsFree(node.op)) { count.nodes++; own++; }
        const inputs = node.inputs.map(get);
        if (node.op.startsWith('Deoptimize')) {
          if (node.op === 'Deoptimize' || !!inputs[0] === (node.op === 'DeoptimizeIf')) return { end: { kind: 'deopt', reason: node.value as string, node: id }, path, count, own, values, rounds, turns, objects };
          continue;
        }
        if (node.op === 'Load') { count.loads++; values.set(id, heap.load(inputs[0] as bigint, node.value as string, node.own)); continue; }
        if (node.op === 'Allocate') { count.allocations++; const word = heap.allocate(node.value as string); values.set(id, word); if (heap.isThing(word)) objects.push({ node: id, rounds, word }); continue; }
        if (node.op === 'Store') { heap.store(inputs[0] as bigint, inputs[1] as number | bigint, node.value as string, node.own); continue; }
        if (node.op === 'Call') {
          count.calls++;
          const name = node.value as string;
          const target = node.callee ? undefined : library.get(name);
          if (!target) {
            const before = heap.changes.length;
            let made = inputs[2] as bigint;
            if (node.callee) {
              const { value, count: inner, crash } = node.open ? outside!.call(heap.closureOf(inputs[0] as bigint)!, inputs.slice(1) as bigint[], { node: id, rounds }) : outside!.call(name, inputs as bigint[], { node: id, rounds, ...(node.fresh && { fresh: true }) });
              Object.assign(count, tmAdd(count, inner));
              if (crash !== undefined) return { end: { kind: 'crash', reason: crash, node: id }, path, count, own, values, rounds, turns, objects };
              made = value!;
            } else if (name === 'StoreIC' && outside) Object.assign(count, tmAdd(count, outside.cached(id, inputs[0] as bigint, made)));
            else made = runtime(name.replace('Runtime::', ''), heap, inputs as bigint[]);
            if (!node.callee && !/^Runtime::TryMigrate|StoreIC|LoadGlobalIC/.test(name) && heap.isObject(made) && !heap.isThing(made)) count.allocations++;
            values.set(id, made);
            // The builtin has changed something this very code relies on: it is left as soon as the call returns.
            const change = relies && heap.changes.slice(before).find(relies);
            if (change) return { end: { kind: 'deopt', reason: 'lazy', node: id, change }, path, count, own, values, rounds, turns, objects };
            continue;
          }
          const inner = tmRun(target.code, inputs as bigint[], heap, library);
          Object.assign(count, tmAdd(count, inner.count));
          if (inner.end.kind !== 'value') return { end: { ...inner.end, node: id }, path, count, own, values, rounds, turns, objects };
          values.set(id, inner.end.word);
          continue;
        }
        values.set(id, operate(node.op, inputs, node.value));
      }
      const end = block.end!;
      if (end.kind === 'return') return { end: { kind: 'value', word: get(end.value) as bigint }, path, count, own, values, rounds, turns, objects };
      if (end.kind === 'stop') throw new Error('stop');
      if (end.kind === 'branch') { count.nodes++; own++; }
      before = block.id;
      block = code.blocks[end.kind === 'goto' ? end.to : get(end.condition) ? end.yes : end.no];
    }
  } catch (error) {
    if (error instanceof Crash) return { end: { kind: 'crash', reason: error.message || T('读了一个没有对象的地址'), node: node.id }, path, count, own, values, rounds, turns, objects };
    throw error;
  }
}
const wrap = (exact: number, lo = -(2 ** 31), hi = 2 ** 31 - 1) => [Number(BigInt.asIntN(32, BigInt(exact))), exact < lo || exact > hi ? 1 : 0];
/** One machine operator on real registers: 32-bit words are kept as signed numbers, 64-bit words as BigInt. */
function operate(op: string, inputs: unknown[], value: TmNode['value']): unknown {
  const [a, b] = inputs as [number, number];
  const [x, y] = inputs as [bigint, bigint];
  const bit = (truth: boolean) => (truth ? 1 : 0);
  switch (op) {
    case 'BitcastTaggedToWord':
    case 'BitcastWordToTaggedSigned': return x;
    case 'TruncateInt64ToInt32': return Number(BigInt.asIntN(32, x));
    case 'ChangeInt32ToInt64': return BigInt(a);
    case 'Word64Sar': return x >> y;
    case 'Word64Shl': return BigInt.asIntN(64, x << y);
    case 'Int64LessThan': return bit(x < y);
    case 'Int64LessThanOrEqual': return bit(x <= y);
    case 'Int64AddWithOverflow':
    case 'Int64SubWithOverflow': { const exact = op === 'Int64AddWithOverflow' ? x + y : x - y; return [BigInt.asIntN(64, exact), bit(exact !== BigInt.asIntN(64, exact))]; }
    case 'Int32AddWithOverflow': return wrap(a + b);
    case 'Int32SubWithOverflow': return wrap(a - b);
    case 'Int32MulWithOverflow': { const exact = BigInt(a) * BigInt(b); return [Number(BigInt.asIntN(32, exact)), bit(exact !== BigInt.asIntN(32, exact))]; }
    case 'Projection': return (inputs[0] as unknown[])[value as number];
    case 'Int32Add': return (a + b) | 0;
    case 'Int32Sub': return (a - b) | 0;
    case 'Int32Mul': return Math.imul(a, b);
    case 'Int32Div':
    case 'Int32Mod':
      // An x86 processor divides and takes the remainder with one instruction, which fails if the quotient does not exist or does not fit.
      if (b === 0 || (a === -(2 ** 31) && b === -1)) throw new Crash(T('处理器做不了 {#0} ÷ {#1}：除法指令报错', a, b));
      return op === 'Int32Div' ? (a / b) | 0 : (a % b) | 0;
    case 'Uint32Div':
    case 'Uint32Mod': if (b === 0) throw new Crash(T('处理器做不了 {#0} ÷ {#1}：除法指令报错', a >>> 0, b)); return op === 'Uint32Div' ? ((a >>> 0) / (b >>> 0)) | 0 : ((a >>> 0) % (b >>> 0)) | 0;
    case 'Word32And': return a & b;
    case 'Word32Or': return a | b;
    case 'Word32Xor': return a ^ b;
    case 'Word32Shl': return a << b;
    case 'Word32Sar': return a >> b;
    case 'Word32Shr': return (a >>> b) | 0;
    case 'Word32Equal': return bit(a === b);
    case 'Word64Equal':
    case 'TaggedEqual': return bit(x === y);
    case 'Int32LessThan': return bit(a < b);
    case 'Int32LessThanOrEqual': return bit(a <= b);
    case 'Uint32LessThan': return bit(a >>> 0 < b >>> 0);
    case 'Uint32LessThanOrEqual': return bit(a >>> 0 <= b >>> 0);
    case 'Float64Abs': return Math.abs(a);
    case 'Float64Add': return a + b;
    case 'Float64Sub': return a - b;
    case 'Float64Mul': return a * b;
    case 'Float64Div': return a / b;
    case 'Float64Mod': return a % b;
    case 'Float64Equal': return bit(a === b);
    case 'Float64LessThan': return bit(a < b);
    case 'Float64LessThanOrEqual': return bit(a <= b);
    case 'ChangeInt32ToFloat64': return a;
    case 'ChangeUint32ToFloat64': return a >>> 0;
    case 'ChangeFloat64ToInt32':
    case 'ChangeFloat64ToUint32':
    case 'TruncateFloat64ToWord32':
    case 'RoundFloat64ToInt32': return a | 0;
    case 'Float64ExtractHighWord32': return a < 0 || Object.is(a, -0) ? -1 : 0;
    default: throw new Error(op);
  }
}
/** A value of the machine as text; a tagged word is shown with what it stands for. */
export function tmShow(node: TmNode, value: unknown, heap: TmHeap): string {
  if (value === undefined) return '';
  if (Array.isArray(value)) return `${value[0]}${value[1] ? T('，溢出') : ''}`;
  if (node.rep === 'bit') return value ? T('真') : T('假');
  if (typeof value !== 'bigint') return tfText(value as number);
  const hex = `0x${BigInt.asUintN(64, value).toString(16)}`;
  if (node.rep !== 'tagged') return hex;
  return `${heap.describe(value)} (${hex})`;
}
/** The value a call returns, kept the way the interpreter would keep it. */
export const tmHeld = (heap: TmHeap, word: bigint): TfHeld => (heap.isThing(word) ? { value: undefined, heap: false, map: heap.mapId(word) } : heap.closureOf(word) !== undefined ? { value: undefined, heap: false, fn: heap.closureOf(word) } : { ...tfHold(heap.read(word), heap.smi), ...(heap.isHeapNumber(word) ? { heap: true } : {}), ...(heap.isLoose(word) && { loose: true }) });
