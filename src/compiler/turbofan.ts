import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { tfBuild, tfEscape, tfGeneric, tfInside, tfJoin, tfKeyOf, tfKnown, tfLabel, tfObserve, tfOrigin, tfPath, tfPeel, tfPlan, tfRepresent, tfResume, TF_FIRST, TF_INTEGER, TF_LEAST, TF_LOOKUP, TF_SMALL, TF_UNSEEN, tfSequence, tfSpecialize, tfTyped, tfWithin, type TfChoice, type TfCounter, type TfCaptured, type TfEscape, type TfFate, type TfFeedback, type TfGraph, type TfHeld, type TfHint, type TfMerge, type TfNode, type TfPeeled, type TfPlan, type TfPoint, type TfRead, type TfRewrite, type TfTarget, type TfTidy, type TfWhole } from './turbograph';
import { tfSize } from './turbosize';
import { parseTurbo, TF_BUILTIN, TF_LIMITS, tfIsEquality, tfIsObject, tfIsQuiet, tfOddSide, tfOperate, tfText, type TfArgument, type TfCall, type TfCondition, type TfExpr, type TfFunction, type TfObject, type TfOperator, type TfSite, type TfSmi, type TfSource, type TfSpan, type TfStmt, type TfStore, type TfValue } from './turbolang';
import { tmAdd, tmHeld, TmHeap, tmIsFree, tmLibrary, tmLoadCache, tmLower, tmRun, tmStoreCache, tmZero, TM_CALL, type TmBuiltin, type TmCode, type TmCount, type TmRun } from './turbomachine';
import { tfArraySize, tfCacheAdd, tfCacheText, tfHasRoom, tfIsThing, TfMaps, tfFieldRep, TF_GROWS, type TfCache, type TfFieldRep, type TfHolds, type TfMap, type TfPrototype, type TfThing, type TfWiden } from './turboshape';

// Lab 94: what happens to a JavaScript operator between the interpreter and the processor. The interpreter runs builtins
// and notes down what it sees; the compiler turns the operators into a graph and lowers it level by level; the machine
// code of both comes from the same expansions. Every call is then really run on tagged words.

export type { TfSite };
/** What the interpreter saw at one operator, or at one read or write of a property (`map` is that of the object). */
export interface TfSeen { site: number; /** How many rounds of loops had ended before. */ rounds: number; left?: TfHeld; right?: TfHeld; map?: string; result: TfHeld; hint: TfFeedback; before?: TfFeedback; after: TfFeedback; /** What the write did to maps. */ changes?: TfWiden[] }
/** A comparison with a value such as `null`, for which nothing is noted. A side that is an object is known by its map. */
export interface TfAsked { site: number; left: TfHeld | string; right: TfHeld | string; result: TfHeld }
/** One call that the interpreter runs, or finishes from operator `from` on. */
export interface TfInterpreted { value?: TfValue; crash?: { site?: number; reason: string }; count: TmCount; seen: TfSeen[]; asked: TfAsked[]; /** How many rounds of loops ended. */ rounds: number; /** Objects that the optimized code had not made. */ rebuilt?: TfRebuilt[] }
/** An object that exists only since the interpreter took over: the `new` and the calls around it, and what it looked like then. */
export interface TfRebuilt { path: number[]; thing: TfThing }
export interface TfDeopt { reason: string; site: number; /** The calls in which the check is that failed. */ from: number[]; /** The operator at which the interpreter goes on, and how many rounds of loops were done by then. */ resume: number; rounds: number; /** That operator is a call, and the interpreter begins with looking up the name. */ looks?: boolean; /** The calls in which that operator is, the outer one first: the functions around go on behind these. */ path: number[]; /** The operator itself is done; a call in it changed this. */ change?: TfWiden }
/** An object given to a call. One that is written out there is made for it; one with a name was made before. */
export interface TfMade { param: number; name?: string; map: string; /** How its properties are kept. */ reps: TfFieldRep[]; /** What making it did to maps. */ changes: TfWiden[]; before: TfThing; /** What it looks like once the call is over. */ left?: TfThing; /** What JavaScript leaves in it. */ expected?: TfPlain }
/** An object that a call can reach: `path` says how, such as `p`, or `p.a` for one inside another. */
export interface TfReached { path: string; before: TfThing; left: TfThing }
/** An object with a name, when it is made. */
export interface TfBorn { name: string; map: string; thing: TfThing; changes: TfWiden[] }
/** What an inline cache holds after a call from compiled code. */
export interface TfNoted { site: number; after: TfFeedback }
export interface TfCallRun {
  call: number;
  args: TfArgument[];
  made: TfMade[];
  reached: TfReached[];
  /** The objects with a name that were made since the last call. */
  born: TfBorn[];
  /** Which compiled code the call belongs to. */
  round: number;
  /** What JavaScript says. */
  expected: TfValue;
  value?: TfValue;
  crash?: string;
  optimized?: { run: TmRun; heap: TmHeap; /** What its calls of an inline cache have noted. */ noted: TfNoted[] };
  deopt?: TfDeopt;
  /** The compiled code contains this map, which is out of use: V8 does not install such code. */
  stale?: string;
  /** The compiled code relied on this property; it was thrown away before it could run. */
  broken?: TfWiden;
  interpreted?: TfInterpreted;
  count: TmCount;
  /** The same call with the builtins alone. */
  plain: TmCount;
  /** The same call if the compiler leaves calls as they are. */
  apart?: TmCount;
}
/** What became of one call. `path` are the calls around it, the outer one first. */
export interface TfDecision { site: number; path: number[]; callee: string; /** How often it runs for every run of the whole code. */ often?: number; /** How many bytes of bytecode the function has; missing if it could be one of several. */ size?: number; /** In which turn a longer function was put in; small ones go in at once. */ turn?: number; /** The function a method was the last time, checked before every call. */ asked?: boolean; /** It is the constructor of a new object. */ fresh?: boolean; what: 'inlined' | 'rare' | 'unseen' | 'off' | 'many'; /** The nodes that came in its place. */ nodes: number[] }
/** The nodes one operator of the program became on each level. */
export interface TfLevels { site: number; /** A call that was replaced by what the function does. */ inlined?: boolean; hint?: TfFeedback; built: string; typed: string[]; lowered: string[]; machine: number }
/** The code made at one `%OptimizeFunctionOnNextCall`. */
export interface TfCompile { hints: (TfFeedback | undefined)[]; final: TfGraph; code: TmCode; levels: TfLevels[]; reads: TfRead[]; maps: TfMap[]; resume: Map<number, TfPoint>; /** The loops whose first round stands in front of them. */ peeled: number[] }
/** What has to be made if the interpreter goes on at `site`: the value of each property, or another of these objects, by its node; none if it is in the property array. */
export interface TfRevival { site: number; objects: (Omit<TfCaptured, 'fields'> & { fields: [string, number | undefined][] })[] }
type Shared = { message: string };
export type TfFrame = Shared & (
  | { kind: 'feedback'; call: number; seen: TfSeen[]; asked: TfAsked[]; made: TfMade[]; reached: TfReached[]; maps: TfMap[]; classes: TfPrototype[]; hints: (TfFeedback | undefined)[]; value: TfValue; crash?: string; count: TmCount }
  | { kind: 'build'; graph: TfGraph; round: number }
  | { kind: 'inline'; graph: TfGraph; decisions: TfDecision[]; round: number }
  | { kind: 'access'; graph: TfGraph; reads: TfRead[]; maps: TfMap[]; classes: TfPrototype[]; round: number }
  | { kind: 'typed'; graph: TfGraph; rewrites: TfRewrite[]; merged: TfMerge[]; /** The variables of loops whose range follows from their start, their step and the condition. */ counters: [number, TfCounter][]; round: number }
  | { kind: 'escaped'; graph: TfGraph; fates: TfFate[]; gone: TfEscape['gone']; /** Phis that were not there before. */ chosen: number[]; revivals: TfRevival[]; round: number }
  | { kind: 'peeled'; graph: TfGraph; peeled: TfPeeled[]; whole: TfWhole[]; rewrites: TfRewrite[]; merged: TfMerge[]; round: number }
  | { kind: 'needs'; graph: TfGraph; choices: TfChoice[]; round: number }
  | { kind: 'lowered'; graph: TfGraph; changed: number[]; round: number }
  | { kind: 'generic'; graph: TfGraph; calls: number[]; merged: TfMerge[]; round: number }
  | { kind: 'machine'; code: TmCode; round: number }
  | { kind: 'kept'; round: number }
  | { kind: 'builtin'; name: string }
  | { kind: 'call'; run: TfCallRun; maps: TfMap[]; classes: TfPrototype[] }
  | { kind: 'complete' }
);
export interface TfAnalysis {
  source: string;
  fn: TfFunction;
  helpers: TfFunction[];
  smi: TfSmi;
  sites: TfSite[];
  compiles: TfCompile[];
  library: TmBuiltin[];
  warm: { args: TfArgument[]; made: TfMade[]; reached: TfReached[]; born: TfBorn[]; expected: TfValue; run: TfInterpreted }[];
  calls: TfCallRun[];
  frames: TfFrame[];
}
export type TfResult = { ok: true; analysis: TfAnalysis } | { ok: false; issue: Diagnostic };

export const tfCallText = (fn: TfFunction, args: TfArgument[]) => `${fn.name}(${args.map(tfText).join(', ')})`;
/** What an operator looks like in the program. In `p.x += 1` the addition has the same place as the write, which is told apart. */
export const tfSiteText = (source: string, site: TfSpan | TfSite) => ('kind' in site && site.kind === 'store' && site.again ? `${source.slice(site.object.start, site.object.end)}.${site.field} = …` : source.slice(site.start, site.end));
export const tfSame = (a: TfValue, b: TfValue) => Object.is(a, b);
export const tfHintName = (hint?: TfFeedback) => (hint === undefined ? '—' : typeof hint === 'string' ? hint : 'target' in hint ? (hint.many ? T('不止一个') : hint.target) : tfCacheText(hint));
/** What a hint means, in words. */
export function tfHintText(hint: TfFeedback): string {
  if (typeof hint !== 'string') return 'target' in hint ? hint.many ? T('调用过不止一个函数，一共 {#0} 次', hint.count) : T('只调用过 {#0}，一共 {#1} 次', hint.target, hint.count) : hint.many ? T('隐藏类太多，不再记') : hint.maps.length > 1 ? T('多态：见过 {#0} 个隐藏类', hint.maps.length) : T('单态：只见过一个隐藏类');
  switch (hint) {
    case 'SignedSmall': return T('两边和结果都是 Smi');
    case 'SignedSmallInputs': return T('两边都是 Smi，结果不是');
    case 'Number': return T('都是数字，不全是 Smi');
    case 'NumberOrOddball': return T('有过 true、false、null 或 undefined');
    case 'NumberOrBoolean': return T('有过 true 和 true、false 和 false 相比');
    case 'InternalizedString': return T('两边都是内部化字符串');
    case 'String': return T('两边都是字符串');
    case 'Receiver': return T('两边都是对象');
    case 'ReceiverOrNullOrUndefined': return T('左边是对象、null 或 undefined');
    case 'Any': return T('什么都有过，不再推测');
  }
}
/** What creating an object changed, in words. */
export function tfWidenText({ map, field, from, to, next, dead, written, kind, left, method }: TfWiden): string {
  if (method) return written ? T('{#0}.{#1} 换成了另一个函数，从此不再算常量', map, field) : T('{#0}.{#1} 又换了一个函数', map, field);
  if (left) return T('有一个对象离开了 {#0}：从此不能说“隐藏类是 {#0} 的对象不会再变”', map);
  if (written) return T('{#0} 的属性 {#1} 第一次被改，从此不再算常量', map, field);
  if (kind && !dead && from === to) return T('{#0} 的属性 {#1} 里原来都是隐藏类为 {#2} 的对象，现在来了别的，从此可以是任何对象', map, field, kind);
  if (dead && !next) return T('{#0} 也有这个只放小整数的 {#1}，一起停用', map, field);
  return next ? T('{#0} 的属性 {#1} 原来只放 {#2}，现在来了小数：换成新的隐藏类 {#3}', map, field, from, next) : T('{#0} 的属性 {#1} 从 {#2} 放宽成 {#3}', map, field, from, to);
}
/** The same for several changes; where one thing happened to more than one map, it is said once. */
function widenTexts(changes: TfWiden[]): string[] {
  const alike = new Map<string, TfWiden[]>();
  // That an object leaves its map is told where it matters: when compiled code relied on it.
  for (const change of changes) { if (change.left) continue; const key = JSON.stringify({ ...change, map: '' }); alike.set(key, [...(alike.get(key) ?? []), change]); }
  return [...alike.values()].map((list) => T('{#0}。', tfWidenText({ ...list[0], map: list.map(({ map }) => map).join(T('、')) })));
}
/** An object with everything that is inside it; where it is found inside itself, there is only a dot. */
export function tfThingText(thing: TfThing, around: TfThing[] = []): string {
  if (around.includes(thing)) return '…';
  return bracket(thing.of, thing.fields.map(([name, { value }]) => `${name}: ${tfIsThing(value) ? tfThingText(value, [...around, thing]) : tfText(value)}`));
}
export function tfPlainText(plain: TfPlain, around: TfPlain[] = []): string {
  if (around.includes(plain)) return '…';
  return bracket(plain.of, [...plain.fields].map(([name, value]) => `${name}: ${value instanceof TfPlain ? tfPlainText(value, [...around, plain]) : tfText(value)}`));
}
const bracket = (of: string | undefined, inner: string[]) => `${of ? `${of} ` : ''}${inner.length ? `{ ${inner.join(', ')} }` : '{}'}`;
/** Whether an object holds what JavaScript leaves in it, and so do those it leads to. */
function alike(thing: TfThing, plain: TfPlain, met = new Map<TfThing, TfPlain>()): boolean {
  if (met.has(thing)) return met.get(thing) === plain;
  met.set(thing, plain);
  const names = [...plain.fields.keys()];
  return thing.of === plain.of && names.length === thing.fields.length && thing.fields.every(([name, { value }], index) => {
    const other = plain.fields.get(name);
    return names[index] === name && (tfIsThing(value) ? other instanceof TfPlain && alike(value, other, met) : !(other instanceof TfPlain) && tfSame(value, other as TfValue));
  });
}
/** Whether the objects hold what JavaScript leaves in them. */
export const tfLeftRight = (made: TfMade[]) => { const met = new Map<TfThing, TfPlain>(); return made.every(({ left, expected }) => alike(left!, expected!, met)); };

type TfRing = TfSite & { kind: 'call' };
/** Runs the statements of the function; what an operator, a read and a test do is up to the caller. */
interface Machine<Value> { /** An object of a class, before its constructor runs. */ create(site: TfRing, maker: TfFunction): Value; /** Another round of a loop is done. */ round(): void; /** A call begins: the name is looked up. */ look(site: TfRing): void; /** `run` does what the function does. */ /** The function that a method turned out to be. */ target(site: TfRing, method: Value): TfFunction; call(site: TfRing, target: TfFunction, args: Value[], run: () => Value): Value; constant(value: TfValue): Value; operator(site: TfSite & { kind: 'operator' }, args: Value[]): Value; load(site: TfSite & { kind: 'load' }, object: Value): Value; store(site: TfStore, object: Value, value: Value): void; truth(value: Value): boolean }
function execute<Value>(source: Pick<TfSource, 'helpers'>, fn: TfFunction, args: Value[], machine: Machine<Value>): Value {
  const names = new Map(fn.params.map((name, index) => [name, args[index]]));
  /** The object that `p.a.x += 1` has found for its read and its write. */
  let held: Value;
  const value = (expr: TfExpr): Value => {
    switch (expr.kind) {
      case 'constant': return machine.constant(expr.value);
      case 'name': return names.get(expr.name)!;
      case 'choice': return value(test(expr.condition) ? expr.yes : expr.no);
      case 'held': return held;
      case 'load': return machine.load(expr, value(expr.object));
      case 'call': {
        if (expr.method) {
          const own = value(expr.method.object);
          const method = machine.load(expr.method, own);
          const given = [own, ...expr.args.map(value)];
          const target = machine.target(expr, method);
          return machine.call(expr, target, given, () => execute(source, target, given, machine));
        }
        if (expr.fresh) {
          const target = source.helpers.find((item) => item.maker && item.of === expr.callee)!;
          const given = expr.args.map(value);
          const own = machine.create(expr, target);
          machine.call(expr, target, [own, ...given], () => execute(source, target, [own, ...given], machine));
          return own;
        }
        machine.look(expr);
        const given = expr.args.map(value);
        const target = source.helpers.find((item) => item.name === expr.callee)!;
        return machine.call(expr, target, given, () => execute(source, target, given, machine));
      }
      case 'operator': return machine.operator(expr, expr.args.map(value));
    }
  };
  const test = (item: TfCondition): boolean => {
    switch (item.kind) {
      case 'test': return machine.truth(value(item.value));
      case 'not': return !test(item.operand);
      case 'and': return test(item.left) && test(item.right);
      case 'or': return test(item.left) || test(item.right);
    }
  };
  const statements = (list: TfStmt[]): { value: Value } | 'break' | 'continue' | undefined => {
    for (const item of list) {
      switch (item.kind) {
        case 'return': return { value: value(item.value) };
        case 'run': value(item.value); break;
        case 'break':
        case 'continue': return item.kind;
        case 'assign': names.set(item.name, value(item.value)); break;
        case 'store': { const own = value(item.object); held = own; machine.store(item, own, value(item.value)); break; }
        case 'if': { const done = test(item.condition) ? statements(item.then) : statements(item.otherwise ?? []); if (done) return done; break; }
        case 'loop': while (!item.condition || test(item.condition)) {
          const done = statements(item.body);
          if (done === 'break') break;
          if (typeof done === 'object') return done;
          statements(item.step);
          machine.round();
        }
      }
    }
    return undefined;
  };
  return (statements(fn.body) as { value: Value }).value;
}
/** A call that does more than the page is made for. */
class Endless extends Error {}
/** Counts the operators and the rounds of one call. */
const meter = () => { let steps = 0; return () => { if (++steps > TF_LIMITS.steps) throw new Endless(); }; };
/** An object as JavaScript sees it. */
export class TfPlain {
  constructor(readonly fields: Map<string, TfValue | TfPlain>, readonly of?: string) {}
  /** The same, and all it leads to, as it is now. */
  copy(done = new Map<TfPlain, TfPlain>()): TfPlain {
    if (done.has(this)) return done.get(this)!;
    const made = new TfPlain(new Map(), this.of);
    done.set(this, made);
    this.fields.forEach((value, name) => made.fields.set(name, value instanceof TfPlain ? value.copy(done) : value));
    return made;
  }
}
type Any = TfValue | TfPlain | TfFunction;
/** What the page leaves out: JavaScript throws, or turns an object into something else. */
class Odd extends Error { constructor(readonly at: TfSite & { kind: 'load' | 'store' | 'operator' | 'call' }, readonly value: Any) { super(); } }
const there = (site: TfSite & { kind: 'load' | 'store' }, object: Any) => { if (!(object instanceof TfPlain)) throw new Odd(site, object); return object; };
/** The function as JavaScript runs it. `find` gives the method of a class. */
const reference = (source: TfSource, args: Any[], find: (of: string, method: string) => TfFunction | undefined, step = meter()): Any => execute<Any>(source, source.fn, args, {
  round: step,
  create: (_, { of }) => new TfPlain(new Map(), of),
  look: () => {},
  target: (site, method) => { if (!isFunction(method)) throw new Odd(site, method); return method; },
  call: (_, __, ___, run) => { step(); return run(); },
  constant: (value) => value,
  operator: (site, values) => {
    step();
    if (tfIsEquality(site.operator)) return (values[0] === values[1]) === (site.operator === '===');
    const object = values.find((value) => value instanceof TfPlain);
    if (object) throw new Odd(site, object);
    return tfOperate(site.operator, values[0] as TfValue, values[1] as TfValue);
  },
  load: (site, object) => { const { of, fields } = there(site, object); return fields.get(site.field) ?? (site.method && of ? find(of, site.field) : fields.get(site.field)); },
  store: (site, object, value) => { step(); there(site, object).fields.set(site.field, value as TfValue | TfPlain); },
  truth: (value) => !!value,
});
const isFunction = (value: Any): value is TfFunction => typeof value === 'object' && value !== null && !(value instanceof TfPlain);

/** One call with the objects it is given. `named` are all objects with a name, which others may lead to. */
interface Call { args: TfArgument[]; /** What constructors noted while these objects were made. */ taught: TfNoted[]; made: TfMade[]; born: TfBorn[]; plain: (TfValue | TfPlain)[]; /** The methods that were replaced. */ patched: TfWiden[]; named: TfThing[]; reached: TfReached[] }
/** The words a call is given, and where every object is. One that is given twice, or found in two places, is one object. */
const wordsOf = ({ args, made, named }: Call, heap: TmHeap, shapes: TfMaps = heap.shapes) => {
  const placed = new Map<TfThing, bigint>();
  const words = args.map((value, index) => (tfIsObject(value) ? heap.object(made.find((item) => item.param === index)!.before, shapes, placed) : heap.word(value)));
  for (const thing of named) heap.object(thing, shapes, placed);
  return { words, placed };
};
/** For a call that the optimized code has begun: where it stopped, and the objects and maps as they were before. */
interface Rest { from: TfPoint & { /** The calls in which that is, the outer one first. */ path: number[]; /** The operator there is done already. */ behind?: boolean }; words: bigint[]; /** For each copy the object it was made of. */ own: Map<bigint, bigint>; shapes: TfMaps; called: (path: number[]) => boolean; /** The objects that the optimized code has really made. */ made: Fresh; /** Those that it has not made although the interpreter needs them; each by the place of its `new`. */ missing: string[] }
/** Objects made by functions, each by the calls around the `new`, the `new` itself, and how many rounds of loops had ended by then: that happens once only. */
type Fresh = Map<string, bigint>;
const freshKey = (path: number[], rounds: number) => `${path.join('>')}@${rounds}`;
/** For a function that compiled code calls: where the call is, how many rounds had ended, and where to write down the objects it makes. */
interface Trace { path: number[]; rounds: number; made: Fresh }
/** What the interpreter has noted: the feedback, and how often each function was run from its start. */
interface Notes { hints: (TfFeedback | undefined)[]; runs: Map<string, number> }
const copied = ({ hints, runs }: Notes): Notes => ({ hints: [...hints], runs: new Map(runs) });
/** A cache that has seen too much hands on what it knows to the table that all of them share. */
function spread(maps: TfMaps, kind: 'load' | 'store', field: string, before: TfCache | undefined, map: string, after: TfCache, next?: string): TfCache {
  if (after.many && !before?.many) [...(before?.maps ?? []), map].forEach((id, index) => maps.stub(kind, id, field, before?.reps?.[index], id === map ? next : before?.next?.[id]));
  return after;
}
/** Writes a property by way of its inline cache; `after` is what the cache holds from then on. */
function storeCached(field: string, before: TfCache | undefined, object: bigint, value: bigint, heap: TmHeap, library: Map<string, TmBuiltin>) {
  const { shapes: maps } = heap;
  const old = maps.get(heap.mapId(object)).dead;
  const { length } = heap.changes;
  const [first, added] = [heap.mapId(object), !heap.has(object, field)];
  // For an object whose map is out of use, the engine does it all by itself and notes nothing.
  const run = tmRun(tmStoreCache(field, old ? undefined : before, maps), [object, value], heap, library);
  const last = heap.mapId(object);
  // An object that gets a new property is known by the map it had before.
  const [map, next] = added && !old ? [first, last] : [last, undefined];
  const seen: TfCache = { maps: [map], many: false, ...(next && { next: { [map]: next } }) };
  const after = old || !run.count.calls ? before : spread(maps, 'store', field, before, map, tfCacheAdd(before, map, maps, maps.get(last).reps[maps.get(last).names.indexOf(field)], next), next);
  return { map, seen, after, count: run.count, changes: heap.changes.slice(length) };
}
/** The accesses that share one cache: those of the same property of the same variable. */
const sharing = (sites: TfSite[], site: number) => { const item = sites[site]; return item.kind === 'operator' || item.kind === 'call' ? [item] : sites.filter((access) => access.kind === item.kind && access.slot === item.slot); };
/** Runs a call with the builtins; with `rest` only what the optimized code has not done, `hints` collects the feedback. */
function interpret(source: TfSource, words: bigint[], heap: TmHeap, library: Map<string, TmBuiltin>, { hints, runs }: Notes, rest?: Rest, fn = source.fn, trace?: Trace): TfInterpreted & { word?: bigint } {
  const { sites } = source;
  const { smi, shapes: maps } = heap;
  const seen: TfSeen[] = [];
  const asked: TfAsked[] = [];
  let count = tmZero();
  let crash: TfInterpreted['crash'];
  let rounds = 0;
  /** Whether the interpreter is at work, not the optimized code. */
  let on = !rest;
  const from = rest?.from;
  /** The calls that are under way. */
  const path: number[] = [];
  /** The objects made while the call is done once more on copies. */
  const copies = new Map<bigint, string>();
  const rebuilt: TfRebuilt[] = [];
  const reached = (site: number, behind: boolean) => {
    if (on || !arrived(site, behind)) return;
    on = true;
    // What the frames need is there before the interpreter goes on. Of several objects from one place the last one counts.
    for (const place of rest!.missing) { const word = [...copies].filter(([, key]) => key.startsWith(`${place}@`)).at(-1)?.[0]; if (word !== undefined) real(word); }
  };
  const arrived = (site: number, behind: boolean) => rounds === from!.rounds && site === from!.site && !!from!.behind === behind && path.length === from!.path.length && path.every((call, index) => call === from!.path[index]);
  const begin = ({ name }: TfFunction) => { if (on) runs.set(name, (runs.get(name) ?? 0) + 1); };
  const arrive = (site: number) => reached(site, false);
  const called = (site: number) => rest?.called([...path, site]) ?? true;
  /** What the optimized code did is done once more on copies of the objects; from then on the objects themselves count. */
  const real = (word: bigint): bigint => {
    const known = rest?.own.get(word);
    if (known !== undefined) return known;
    const key = copies.get(word);
    if (key === undefined) return word;
    const there = rest!.made.get(key);
    if (there !== undefined) { rest!.own.set(word, there); return there; }
    // The optimized code has only kept its properties, in registers: now it is needed as an object.
    const made = heap.revive(word, (own) => rest!.own.set(word, own), real);
    count = tmAdd(count, { ...tmZero(), allocations: 1 });
    rebuilt.push({ path: key.replace(/@.*/, '').split('>').map(Number), thing: heap.thing(made) });
    return made;
  };
  const step = meter();
  /** The optimized code had a number of its own computing in a register; the interpreter gets a small integer where one will do. */
  const handed = (site: number, made: bigint) => { const value = heap.read(made); return !on && !called(site) && typeof value === 'number' ? heap.word(value) : made; };
  const note = (site: number, hint: TfFeedback, after: TfFeedback, more: Pick<TfSeen, 'left' | 'right' | 'map' | 'result'>) => {
    if (!on) return;
    seen.push({ site, rounds, ...more, hint, before: hints[site], after });
    for (const other of sharing(sites, site)) hints[other.site] = after;
  };
  const run = () => execute<bigint>(source, fn, rest?.words ?? words, {
    round: () => { rounds++; step(); },
    create: ({ site }, { of, first, last }) => {
      arrive(site);
      const made = heap.fresh((on ? maps : rest!.shapes).born(of!, last - first));
      const key = freshKey([...(trace?.path ?? []), ...path, site], (trace?.rounds ?? 0) + rounds);
      if (on) { count = tmAdd(count, { ...tmZero(), allocations: 1 }); trace?.made.set(key, made); } else copies.set(made, key);
      return made;
    },
    look: ({ site }) => arrive(site + TF_LOOKUP),
    target: (_, method) => source.helpers.find((item) => item.name === heap.closureOf(method))!,
    call: ({ site }, { name, maker }, given, inner) => {
      arrive(site);
      step();
      const before = hints[site] as TfTarget | undefined;
      const hint: TfTarget = { target: name, count: 1 };
      const after: TfTarget = { ...(before && (before.many || before.target !== name) ? { target: '', many: true } : { target: name }), count: (before?.count ?? 0) + 1 };
      const [learns, turn] = [on, rounds];
      if (on) { hints[site] = after; count = tmAdd(count, TM_CALL); }
      begin(source.helpers.find((item) => item.name === name)!);
      path.push(site);
      const made = inner();
      path.pop();
      if (!on) {
        // The optimized code did not see the rounds of a function that it only called.
        if (called(site)) rounds = turn;
        reached(site, true);
      }
      if (learns) seen.push({ site, rounds: turn, result: tmHeld(heap, maker ? real(given[0]) : made), hint, before, after });
      return made;
    },
    constant: (value) => heap.word(value),
    truth: (value) => heap.read(value) === true,
    load: ({ site, field }, given) => {
      arrive(site);
      if (!on) { const made = heap.property(given, field); return heap.boxed(given, field) ? handed(site, made) : made; }
      const object = real(given);
      const before = hints[site] as TfCache | undefined;
      // An object whose map is out of use gets the new one when a cache misses.
      if (!before?.maps.includes(heap.mapId(object)) && !(before?.many && maps.stubs.load.has(`${heap.mapId(object)}.${field}`))) heap.migrate(object, maps.update(heap.mapId(object)));
      const map = heap.mapId(object);
      const run = tmRun(tmLoadCache(field, before, maps), [object], heap, library);
      count = tmAdd(tmAdd(count, run.count), TM_CALL);
      const { word: made } = run.end as { word: bigint };
      note(site, { maps: [map], many: false }, run.count.calls ? spread(maps, 'load', field, before, map, tfCacheAdd(before, map, maps, maps.get(map).reps[maps.get(map).names.indexOf(field)] ?? 'Tagged', undefined, heap.closureOf(made) !== undefined)) : before!, { map, result: tmHeld(heap, made) });
      return made;
    },
    store: ({ site, field }, given, handedOn) => {
      arrive(site);
      step();
      if (!on) { heap.assign(given, field, handedOn, rest!.shapes); reached(site, true); return; }
      const [object, value] = [real(given), real(handedOn)];
      const before = hints[site] as TfCache | undefined;
      const done = storeCached(field, before, object, value, heap, library);
      count = tmAdd(tmAdd(count, done.count), TM_CALL);
      note(site, done.seen, done.after!, { map: done.map, result: tmHeld(heap, value), ...(done.changes.length && { changes: done.changes }) });
    },
    operator: ({ site, operator, args }, given) => {
      step();
      const inputs = on ? given.map(real) : given;
      // Next to undefined, null, true or false the interpreter compares two words itself; it calls nothing and notes nothing.
      if (tfOddSide(args)) {
        const word = heap.word((inputs[0] === inputs[1]) === (operator === '==='));
        const [left, right] = inputs.map((item) => heap.shapeOf(item) ?? tmHeld(heap, item));
        if (on) asked.push({ site, left, right, result: tmHeld(heap, word) });
        return word;
      }
      arrive(site);
      const [left, right] = inputs.map((item) => tmHeld(heap, item));
      const { result, hint } = tfObserve(operator, smi, left, right, inputs[0] === inputs[1]);
      note(site, hint, tfJoin(hints[site] as TfHint | undefined, hint), { left, right, result });
      // What the optimized code computed itself is right, even if the builtin is not.
      if (!on && !called(site)) return heap.word(result.value, false, result.loose);
      const run = tmRun(library.get(TF_BUILTIN[operator])!.code, inputs, heap, library);
      if (on) count = tmAdd(tmAdd(count, run.count), TM_CALL);
      // For `!==` the interpreter turns the answer of the builtin round.
      if (run.end.kind === 'value') return operator === '!==' ? heap.word(heap.read(run.end.word) !== true) : run.end.word;
      // The page goes on with the right value, so that the feedback of the other operators can still be shown.
      crash ??= { site, reason: run.end.reason };
      return heap.word(result.value, result.heap, result.loose);
    },
  });
  try {
    begin(fn);
    const word = run();
    return { word: on ? real(word) : word, ...(crash ? { crash } : { value: heap.read(word) }), count, seen, asked, rounds, ...(rebuilt.length && { rebuilt }) };
  } catch (error) {
    // A builtin that compares wrongly can keep a loop going for ever.
    if (error instanceof Endless) return { crash: crash ?? { reason: T('循环停不下来') }, count, seen, asked, rounds };
    throw error;
  }
}

/** What became of the calls, in the order in which they stand in the code. */
function decisionsOf(graph: TfGraph, { helpers, sites, inlining, smi }: TfSource): TfDecision[] {
  const target = (callee: string) => { const found = helpers.find((item) => item.name === callee); return found && { size: tfSize(found, smi) }; };
  /** Which function it is, is asked right before the call. */
  const asked = (site: number) => [...graph.nodes.values()].some((node) => node.op === 'CheckIf' && node.value === 'WrongCallTarget' && node.site === site);
  const fresh = (site: number) => { const item = sites[tfOrigin(site)]; return item.kind === 'call' && item.fresh ? { fresh: true } : {}; };
  const list: TfDecision[] = graph.inlined.map(({ id, site, callee, often, size, turn }) => ({ site: tfOrigin(site), path: tfPath(graph, site), callee, often, size, ...fresh(site), ...(size > TF_SMALL && { turn }), ...(asked(site) && { asked: true }), what: 'inlined', nodes: [...graph.nodes.values()].filter((node) => node.site !== undefined && tfInside(node.site) === id).map((node) => node.id) }));
  // A call that never ran leaves the name that was looked up, or the place where the code gives up.
  const rest = [...graph.nodes.values()].filter((node) => /^JS(Call|Construct|LoadGlobal)$/.test(node.op) || (node.op === 'Deoptimize' && (node.value === TF_UNSEEN.call || node.value === TF_UNSEEN.construct)));
  const called = ({ op }: TfNode) => op === 'JSCall' || op === 'JSConstruct';
  const keyOf = (node: TfNode) => [...tfPath(graph, node.site!), tfOrigin(node.site!)].join();
  const kept = [...new Set(rest.map(keyOf))].map((key): TfDecision => {
    const [first] = rest.filter((node) => keyOf(node) === key).sort((a, b) => Number(called(b)) - Number(called(a)));
    const site = tfOrigin(first.site!);
    const callee = called(first) ? first.value as string : (sites[site] as TfRing).callee;
    return { site, path: tfPath(graph, first.site!), callee, ...target(callee), ...fresh(first.site!), nodes: [], ...(asked(first.site!) && { asked: true }), ...(called(first) ? { often: first.often, what: !inlining ? 'off' : first.open && first.often! >= TF_LEAST ? 'many' : 'rare' } : { what: 'unseen' }) };
  });
  return [...list, ...kept].sort((a, b) => [...a.path, a.site].map((call, index) => call - ([...b.path, b.site][index] ?? -1)).find((far) => far) ?? a.path.length - b.path.length);
}
/** The function an operator is written in. */
export const tfOwner = ({ fn, helpers }: Pick<TfSource, 'fn' | 'helpers'>, site: number) => helpers.find(({ first, last }) => site >= first && site < last) ?? fn;
/** Something in a function that was put in place of calls. */
export const tfAround = (sites: TfSite[], code: string, path: number[]) => path.map((site) => tfSiteText(code, sites[site])).join(' → ');
const insideOf = (sites: TfSite[], code: string) => (what: string, path: number[]) => (path.length ? T('{#0} 里的 {#1}', tfAround(sites, code, path), what) : what);
function levelsOf(sites: TfSite[], hints: (TfFeedback | undefined)[], graphs: { built: TfGraph; /** With what the functions do in place of the calls. */ inlined: TfGraph; typed: TfGraph; final: TfGraph }, code: TmCode): TfLevels[] {
  const labels = (graph: TfGraph, site: number) => [...new Set(tfSequence(graph).filter((node) => node.site !== undefined && tfOrigin(node.site) === site).map(tfLabel))];
  const placed = new Set(code.blocks.flatMap((block) => block.nodes));
  return sites.map(({ site }) => ({
    site, hint: hints[site], ...(graphs.inlined.inlined.some((item) => tfOrigin(item.site) === site) && { inlined: true }), built: [...labels(graphs.built, site).filter((label) => !/^(JSLoad(Global|Context)|Throw)/.test(label)), ...labels(graphs.inlined, site)][0] ?? '', typed: labels(graphs.typed, site), lowered: labels(graphs.final, site),
    machine: [...code.nodes.values()].filter((node) => placed.has(node.id) && !tmIsFree(node.op) && node.from !== undefined && tfOrigin(graphs.final.nodes.get(node.from)?.site ?? -1) === site).length,
  }));
}
function decisionText(list: TfDecision[]): string[] {
  const of = (what: TfDecision['what']) => list.filter((item) => item.what === what);
  const [inlined, rare, unseen, off, many] = [of('inlined'), of('rare'), of('unseen'), of('off'), of('many')];
  const places = (items: TfDecision[]) => new Set(items.map(({ path, site }) => [...path, site].join())).size;
  const split = places(inlined.filter((item) => inlined.some((other) => other !== item && other.site === item.site && other.path.join() === item.path.join())));
  const [asked, own] = [list.filter((item) => item.asked && !item.fresh), list.filter((item) => item.asked && item.fresh)].map(places);
  const made = places(inlined.filter((item) => item.fresh));
  const twice = [...new Set(inlined.map((item) => item.callee))].filter((name) => inlined.filter((item) => item.callee === name).length > 1);
  const late = inlined.filter((item) => item.turn !== undefined);
  return [
    ...(inlined.length ? [T('{#0} 处调用换成函数本身做的事，这叫内联（inlining）：实参直接接到用参数的地方，返回值直接交给用结果的地方，找函数和调用都省掉了。', places(inlined))] : []),
    ...(made ? [T('其中 {#0} 处是 new：先用 JSCreate 新建对象，再内联构造函数，对象就是里面的 this。', made)] : []),
    ...(own ? [T('{#0} 处 new 写在类自己的方法里。V8 不把类名当常量：从方法外面那一层的对象里读出来（JSLoadContext），类还没有定义好就抛异常；新建以前再比一比，不是原来那个类就逆优化。', own)] : []),
    ...(split ? [T('{#0} 处调用见过不止一个类：每个类的方法各换进来一份，运行时看是哪个函数，就走哪条路。', split)] : []),
    ...(asked ? [T('{#0} 处的方法是从原型里读出来的，以前每次都是同一个函数，这次却不一定。所以调用以前先比一比，不是它就逆优化。', asked)] : []),
    ...(many.length ? [T('{#0} 处的方法是从原型里读出来的，调用过的函数又不止一个：编译的时候不知道会是谁，保留调用。', many.length)] : []),
    ...(inlined.some((item) => item.path.length) ? [T('换进来的函数里还有调用，照样能换。')] : []),
    ...(twice.length ? [T('{#0} 换进来不止一次：每处各有一份，各自接着优化。可是反馈只有一份，是几处调用混在一起记的。', twice.join(T('、')))] : []),
    ...(late.length ? [T('字节码不超过 {#0} 个字节的函数，V8 见到就换；{#1} 更长，要排队：执行得多的先换。', TF_SMALL, [...new Set(late.map((item) => item.callee))].join(T('、')))] : []),
    ...(rare.length ? [T('{#0} 处调用太少：平均每次运行不到 {#1} 次，换进来只会让代码变长，所以保留调用。', rare.length, TF_LEAST)] : []),
    ...(unseen.length ? [T('{#0} 处调用从来没有执行过，不知道会调用谁：那条路走到这里就逆优化。', unseen.length)] : []),
    ...(off.length ? [T('程序里写着 // inlining off：{#0} 处调用都保留。编译器不知道函数会返回什么，用到结果的地方只能靠反馈推测。', off.length)] : []),
  ];
}
/** What became of the objects that the function makes. */
function fateText({ fates, gone, graph }: TfEscape, before: TfGraph, copies: TfRevival[], name: (site: number) => string): string[] {
  const names = (list: TfFate[]) => [...new Set(list.map(({ site }) => name(site)))].join(T('、'));
  const [removed, kept] = [fates.filter((item) => !item.why), fates.filter((item) => item.why)];
  const chosen = tfChosen(graph, before).length;
  return [
    T('这一步问：新建的对象，这段代码以外有谁看得到？没有人看得到的，就没有逃逸（escape）。'),
    ...(removed.length ? [T('没有逃逸的有 {#0}。这样的对象不用真的建：写进去的值留在手边，读的时候直接拿来用。', names(removed))] : [T('这一次每个对象都逃逸了，照样要建。')]),
    ...(gone.length > removed.length ? [T('因此省掉 {#0} 个节点：分配、读写，还有查隐藏类。', gone.length)] : []),
    ...(chosen ? [T('有 {#0} 处读到的值要看走的是哪条路：原来由内存记着，现在用 Phi 来选。', chosen)] : []),
    ...(copies.length ? [T('可是解释器要的是真的对象。所以每个可能逆优化的地方都记着：这里该有哪个对象，隐藏类是什么，每个属性的值在哪里。真的逆优化了，再照着做出来，这叫物化（materialization）。')] : []),
    ...(kept.length && removed.length ? [T('逃逸了的有 {#0}，照样要建。', names(kept))] : []),
  ];
}
/** The objects that are missing wherever a check of the code can send the interpreter, with what would stand in them. */
function revivalsOf(graph: TfGraph, lowered: TfGraph, maps: TfMaps): TfRevival[] {
  const { resume } = tfResume(graph);
  const sites = [...lowered.nodes.values()].filter((node) => /^(Check|Deoptimize)/.test(node.op) && node.site !== undefined).map((node) => resume.get(node.site!)?.site);
  return [...(graph.captured ?? [])].filter(([site]) => sites.includes(site)).map(([site, objects]) => ({ site, objects: objects.map(({ fields, ...item }) => {
    const { names } = item.maps.map((id) => maps.get(id)).reduce((one, other) => (other.names.length > one.names.length ? other : one));
    return { ...item, fields: names.map((name, index): [string, number | undefined] => [name, fields.find(([at]) => Number(at) === index)?.[1]]) };
  }) }));
}
/** The Phis that stand for a property of an object that is not there. */
export const tfChosen = (graph: TfGraph, before: TfGraph) => [...graph.nodes.values()].filter((node) => node.op === 'Phi' && !before.nodes.has(node.id)).map((node) => node.id);
const tidyText = (item: TfTidy): string => {
  switch (item) {
    case 'returns': return T('有一处会合以后只剩 Return：把 Return 搬回会合以前的每条路上，Phi 就省掉了。');
    case 'empty': return T('有一个分支的两条路做的事一样：去掉分支。');
    case 'same': return T('有一个条件成了常数：只留走得到的那条路。');
    case 'known': return T('有一个条件前面已经判断过：只留走得到的那条路。');
    case 'never': return T('有一处读写的值，和隐藏类上记的存法一定对不上：代码走不到那里，后面的去掉。');
    case 'through': return T('有一个块只是再问一遍已经知道的条件：去掉这个块，每条路直接走到它该去的地方。');
    case 'again': return T('有一个条件，来的每条路上都已经判断过：不再比较，用 Phi 选出真假。');
  }
};

/** `apart` leaves all calls as they are, whatever the program says. */
function analyze(code: string, apart = false): TfAnalysis {
  const source: TfSource = parseTurbo(code);
  if (apart) source.inlining = false;
  const { fn, smi, sites } = source;
  const within = insideOf(sites, code);
  const used = [...new Set(sites.flatMap((site) => (site.kind === 'operator' && !tfIsQuiet(site) ? [TF_BUILTIN[site.operator]] : [])))];
  const spare = source.builtins.find((item) => !used.includes(item.name));
  if (spare) throw new CompileError({ stage: 'turbofan', message: T('函数 {#0} 里没有用到内置函数 {#1} 的运算。', fn.name, spare.name), start: spare.start, end: spare.end });
  const library = tmLibrary(used, source.builtins, smi);
  const maps = new TfMaps(smi);
  const frames: TfFrame[] = [];
  const textOf = (site: number) => tfSiteText(code, sites[tfOrigin(site)]);
  const methodAt = ({ site }: TfRead) => { const item = sites[tfOrigin(site)]; return item.kind === 'load' && !!item.method; };
  /** What becomes of the reads; those that go alike share a sentence. */
  const readText = (reads: TfRead[]) => {
    const alike = new Map<string, TfRead[]>();
    for (const read of reads) { const key = `${read.ways.map(({ method }) => (method ? method.written ? 'asked' : 'fixed' : '')).join() || !!methodAt(read)} ${read.lost} ${read.sure} ${read.blind} ${read.writes} ${read.ways.length} ${read.ways.flatMap((way) => way.maps).length} ${read.ways.filter((way) => way.next).length}`; alike.set(key, [...(alike.get(key) ?? []), read]); }
    const texts = [...alike.values()].map((list) => {
      const names = [...new Set(list.map(({ site }) => textOf(site)))].join(T('、'));
      const [{ ways, lost, sure, blind, writes }] = list;
      const total = ways.flatMap((way) => way.maps).length;
      if (lost) return T('{#0}：见过的隐藏类都停用了，等于没有反馈，走到这里就逆优化。', names);
      if (sure) return T('{#0}：这里见过的隐藏类太多，可是前面已经查过这个对象的隐藏类，就照查过的来。', names);
      if (blind) return T('{#0}：前面查过对象的隐藏类，可能是 {#1}；这样的对象从来没有添加过这个属性，编译器不知道接下来换成哪个隐藏类。不推测，调用什么对象都能写的内置函数。', names, blind);
      if (ways.length && methodAt(list[0])) {
        const own = [...new Set(list.flatMap((read) => read.ways.flatMap(({ method }) => (method ? [`${method.of}.prototype`] : []))))].join(T('、'));
        if (ways.every(({ method }) => method && !method.written)) {
          return total === 1 ? T('{#0}：方法在原型上，不在对象里。隐藏类记着原型是谁，{#1} 的方法又从来没有换过，所以查过隐藏类就知道是哪个函数，不用去读原型。', names, own)
            : ways.length === 1 ? T('{#0}：见过 {#1} 个隐藏类，原型都是 {#2}，方法从来没有换过：检查一次隐藏类就知道是哪个函数。', names, total, own)
              : T('{#0}：见过 {#1} 个隐藏类，方法在各自的原型上，都没有换过。逐个比较隐藏类，每条路上是哪个函数都已经知道；最后一种猜错了就逆优化。', names, total);
        }
        return ways.length === 1 ? T('{#0}：{#1} 的这个方法换过，以后还可能再换，不能当常量。先检查隐藏类，再从原型里读出函数。', names, own)
          : T('{#0}：见过 {#1} 个隐藏类，逐个比较。方法换过的，要从原型里读出函数；没有换过的，是哪个函数已经知道。', names, total);
      }
      const adds = ways.filter((way) => way.next).length;
      const moves = [...new Set(list.flatMap((read) => read.ways.flatMap((way) => (way.next ? [`${way.maps[0]} → ${way.next}`] : []))))].join(T('、'));
      if (adds && total === 1) return T('{#0}：只见过还没有这个属性的对象。先检查隐藏类，再写进这个值，同时换上下一个隐藏类：{#1}。', names, moves);
      if (adds) return adds === total ? T('{#0}：见过 {#1} 个隐藏类，都还没有这个属性。逐个比较，各走一条路，各换各的：{#2}。最后一种猜错了就逆优化。', names, total, moves)
        : T('{#0}：见过 {#1} 个隐藏类，有的已经有这个属性，有的还没有，要添加：{#2}。逐个比较，各走一条路；最后一种猜错了就逆优化。', names, total, moves);
      if (writes) return !ways.length ? T('{#0}：见过的隐藏类太多，不推测，以后调用什么对象都能写的内置函数。', names)
        : total === 1 ? T('{#0}：只见过一个隐藏类，先检查对象的隐藏类，再往固定的位置写。', names)
          : ways.length === 1 ? T('{#0}：见过 {#1} 个隐藏类，写法一样，检查一次，写一次。', names, total)
            : T('{#0}：见过 {#1} 个隐藏类，有 {#2} 种写法。逐个比较隐藏类，各走一条路；最后一种猜错了就逆优化。', names, total, ways.length);
      if (!ways.length) return T('{#0}：见过的隐藏类太多，不推测，以后调用什么对象都能读的内置函数。', names);
      if (total === 1) return T('{#0}：只见过一个隐藏类，先检查对象的隐藏类，再从固定的位置读。', names);
      return ways.length === 1 ? T('{#0}：见过 {#1} 个隐藏类，读法一样，检查一次，读一次。', names, total)
        : T('{#0}：见过 {#1} 个隐藏类，有 {#2} 种读法。逐个比较隐藏类，各走一条路，再用 Phi 会合；最后一种猜错了就逆优化。', names, total, ways.length);
    });
    const kinds = new Set(reads.flatMap(({ writes, ways }) => (writes ? ways.map((way) => (way.next && way.rep === 'Double' ? 'box' : way.owner && !way.next ? 'constant' : way.rep!)) : [])));
    const outside = reads.flatMap(({ ways }) => ways.filter((way) => way.next && way.apart).map((way) => maps.get(way.maps[0])));
    const full = outside.filter((map) => !tfHasRoom(map));
    const kept = [...new Set(reads.filter(({ ways }) => ways.some((way) => way.apart && !way.next && !way.method)).map(({ site }) => textOf(site)))];
    const fixed = [...new Set(reads.flatMap(({ ways }) => ways.flatMap(({ method }) => (method && !method.written ? [`${method.of}.prototype`] : []))))];
    return [
      ...texts,
      ...(fixed.length ? [T('运行的时候不检查原型：这段代码登记在 {#0} 的隐藏类上，谁第一次换掉那里的方法，谁就让代码作废。', fixed.join(T('、')))] : []),
      ...(kinds.has('Smi') ? [T('只放 Smi 的属性，写以前先检查值是不是 Smi。')] : []),
      ...(kinds.has('Double') ? [T('只放数字的属性，写以前先检查值是不是数字；数字写进原来那个 HeapNumber，不新建对象。')] : []),
      ...(kinds.has('box') ? [T('添加的属性里放过小数：写以前先检查值是不是数字，再新建一个 HeapNumber 来放，每个对象各有一个。')] : []),
      ...(kinds.has('HeapObject') ? [T('只放对象的属性，写以前先检查值不是 Smi。')] : []),
      ...(kinds.has('constant') ? [T('有一种隐藏类，它的这个属性从来没有改过，别处的代码可能当它是常量：这里不写，直接逆优化，让解释器去写。')] : []),
      ...(full.some((map) => !tfArraySize(map)) ? [T('对象里的位置已经用完，新的属性放在对象外面：新建一个属性数组（property array），一次留 {#0} 个位置。', TF_GROWS)] : []),
      ...(full.some((map) => tfArraySize(map)) ? [T('属性数组也满了：新建一个多 {#0} 个位置的，把原来的值抄过去。', TF_GROWS)] : []),
      ...(full.length < outside.length ? [T('属性数组里还有空着的位置，就不用新建。')] : []),
      ...(kept.length ? [T('{#0} 用的是属性数组里的值：先从对象读出数组，再从数组读写。', kept.join(T('、')))] : []),
    ];
  };
  /** What constructors have noted while objects were made outside the function. */
  const taught: TfNoted[] = [];
  /** The objects with a name, as the engine keeps them and as JavaScript sees them. */
  const named = new Map<string, { thing: TfThing; plain: TfPlain }>();
  /** Once a literal is complete, V8 goes through it again: a map that has gone out of use meanwhile is replaced. */
  const renew = (thing: TfThing) => {
    const map = maps.update(thing.map);
    thing.map = map.id;
    thing.fields.forEach(([, slot], index) => { if (tfIsThing(slot.value)) renew(slot.value); else slot.heap = map.reps[index] === 'Double'; });
  };
  /** Makes an object; those that a constructor is given come first, and one that is written out inside comes after the properties before it. */
  const make = (object: TfObject, changes: TfWiden[], inside = false): { thing: TfThing; plain: TfPlain } => {
    if (object.name !== undefined && named.has(object.name)) return named.get(object.name)!;
    const parts = new Map<TfArgument, { thing: TfThing; plain: TfPlain }>();
    const { of } = object;
    const names = object.fields.map(([name]) => name);
    for (const item of object.args ?? []) if (tfIsObject(item) && !parts.has(item)) parts.set(item, make(item, changes));
    const holds: TfHolds[] = [];
    for (const [, value] of object.fields) {
      if (tfIsObject(value) && !parts.has(value)) {
        if (of === undefined && holds.length) {
          const begun = maps.begin(names.slice(0, holds.length), holds, names.length);
          holds.splice(0, holds.length, ...begun.holds);
          changes.push(...begun.changes);
        }
        parts.set(value, make(value, changes, of === undefined));
      }
      holds.push(parts.has(value) ? maps.holds(parts.get(value)!.thing.map) : { rep: tfFieldRep(value as TfValue, smi) });
    }
    const maker = of === undefined ? undefined : source.helpers.find((item) => item.maker && item.of === of);
    let map: TfMap;
    if (maker) {
      // Functions make such objects, too: this one also comes from the constructor as the interpreter runs it, and what it notes counts for all.
      const heap = new TmHeap(maps);
      const placed = new Map<TfThing, bigint>();
      const own = heap.fresh(maps.born(of!, maker.last - maker.first));
      const { seen } = interpret(source, [own, ...object.args!.map((item) => (parts.has(item) ? heap.object(parts.get(item)!.thing, maps, placed) : heap.word(item as TfValue)))], heap, library, notes, undefined, maker);
      changes.push(...heap.changes);
      taught.push(...seen.filter((item) => tfHintName(item.before) !== tfHintName(item.after)));
      map = maps.get(heap.mapId(own));
    } else {
      const made = maps.create(names, holds, of);
      changes.push(...made.changes);
      map = made.map;
    }
    const thing: TfThing = { map: map.id, ...(of && { of }), fields: object.fields.map(([name, value], index) => [name, { value: parts.get(value)?.thing ?? (value as TfValue), heap: map.reps[index] === 'Double' }]) };
    if (of === undefined && !inside) renew(thing);
    return {
      thing,
      plain: new TfPlain(new Map(object.fields.map(([name, value]) => [name, parts.get(value)?.plain ?? (value as TfValue)])), of),
    };
  };
  for (const { of, method, name } of source.helpers) if (of && method && !source.patches.some((item) => item.fn.name === name)) maps.define(of, method, name);
  let done = 0;
  const create = ({ args }: TfCall): Call => {
    const patched = source.patches.filter((item) => item.before === done).flatMap(({ of, method, fn: made }) => maps.define(of, method, made.name));
    const born = source.objects.filter((item) => item.before === done).map(({ name, object }) => { const changes: TfWiden[] = []; const item = make(object, changes); named.set(name, item); return { name, map: item.thing.map, thing: item.thing, changes }; });
    done++;
    const plain: Call['plain'] = [];
    const made = args.flatMap((value, param): TfMade[] => {
      if (!tfIsObject(value)) { plain.push(value); return []; }
      const changes: TfWiden[] = [];
      const { thing, plain: item } = make(value, changes);
      plain.push(item);
      return [{ param, ...(value.name !== undefined && { name: value.name }), map: thing.map, reps: [...maps.get(thing.map).reps], changes, before: thing }];
    });
    return { args, taught: taught.splice(0), made, born, plain, patched, named: [...named.values()].map(({ thing }) => thing), reached: [] };
  };
  const widened = ({ born, made, patched }: Call) => [...patched, ...[...born, ...made].flatMap((item) => item.changes)];
  /** What was made since the last call, and what that did to maps. */
  const news = (call: Call) => [
    ...call.born.map(({ name, map }) => T('对象 {#0} 做好了，隐藏类是 {#1}。', name, map)),
    ...widenTexts(widened(call)),
    ...(call.taught.length ? [T('在函数外面新建对象，构造函数也由解释器运行，它写属性同样记下反馈：{#0}。', learnedText(call.taught))] : []),
  ];
  /** The last thing noted at each place. */
  const learnedText = (list: TfNoted[]) => [...new Map(list.map((seen) => [seen.site, seen])).values()].map((seen) => T('{#0} 现在是 {#1}', textOf(seen.site), tfHintName(seen.after))).join(T('；'));
  /** What the call did to objects with a name. */
  const kept = ({ made }: Call) => [...new Map(made.filter(({ name, before, left }) => name !== undefined && tfThingText(before) !== tfThingText(left!)).map((item) => [item.name!, item])).values()]
    .map(({ name, left }) => T('{#0} 现在是 {#1}。', name!, tfThingText(left!)));
  /** The maps an object had one after the other while it got more properties. */
  const trail = (from: string, to: string) => {
    const list = [to];
    for (let at = maps.get(to).from; list[0] !== from && at; at = maps.get(at).from) list.unshift(at);
    return (list[0] === from ? list : [from, to]).join(' → ');
  };
  const grown = (call: Call) => call.reached.filter(({ before, left }) => left.fields.length > before.fields.length).map(({ path, before, left }) => T('{#0} 添加了属性 {#1}，隐藏类跟着换：{#2}。', path, left.fields.slice(before.fields.length).map(([name]) => name).join(T('、')), trail(before.map, left.map)));
  /** The call is over: what it left in the objects. */
  const leave = (call: Call, heap: TmHeap, { words, placed }: ReturnType<typeof wordsOf>) => {
    const [seen, met] = [new Map<bigint, TfThing>(), new Map<TfPlain, TfPlain>()];
    for (const item of call.made) {
      item.left = heap.thing(words[item.param], seen);
      item.expected = (call.plain[item.param] as TfPlain).copy(met);
    }
    for (const item of named.values()) item.thing = heap.thing(placed.get(item.thing)!, seen);
    // One object may be found in several places.
    const visited = new Set<TfThing>();
    const visit = (path: string, thing: TfThing) => {
      if (visited.has(thing)) return;
      visited.add(thing);
      call.reached.push({ path, before: thing, left: heap.thing(placed.get(thing)!, seen) });
      for (const [name, { value }] of thing.fields) if (tfIsThing(value)) visit(`${path}.${name}`, value);
    };
    for (const { param, before } of call.made) visit(fn.params[param], before);
  };
  const right = (call: TfCall, plain: Call['plain']): TfValue => {
    const stop = (message: string): never => { throw new CompileError({ stage: 'turbofan', message, start: call.start, end: call.end }); };
    try {
      const value = reference(source, plain, (of, method) => source.helpers.find((item) => item.name === maps.method(of, method)?.fn));
      return value instanceof TfPlain ? stop(T('这次调用返回一个对象。要编译的函数请返回数字、字符串这样的值，例如对象的一个属性，才好和 JavaScript 的结果比较。')) : value as TfValue;
    } catch (error) {
      if (error instanceof Endless) return stop(T('这次调用要做的事超过 {#0} 步：循环转得太多，或者停不下来。', TF_LIMITS.steps));
      if (!(error instanceof Odd)) throw error;
      const { at, value } = error;
      if (at.kind === 'operator') return stop(T('这次调用里 {#0} 有一边是对象：JavaScript 会先把它变成字符串或数字，这里不支持。对象只能用 === 和 !== 比较。', textOf(at.site)));
      if (at.kind === 'call') return stop(T('这次调用里 {#0} 没有方法 {#1}，JavaScript 会抛出 TypeError；这里不支持异常。', code.slice(at.method!.object.start, at.method!.object.end), at.callee));
      const name = code.slice(at.object.start, at.object.end);
      return stop(value == null ? T('这次调用里 {#0} 是 {#1}，没有属性可读写，JavaScript 会抛出 TypeError；这里不支持异常，请先用 === 判断。', name, tfText(value as TfValue)) : T('这次调用里 {#0} 是 {#1}，不是对象：这里只能读写对象的属性。', name, tfText(value as TfValue)));
    }
  };
  const hints: (TfFeedback | undefined)[] = [];
  const notes: Notes = { hints, runs: new Map() };
  const warm = source.warm.map((item, index) => {
    const call = create(item);
    const expected = right(item, call.plain);
    const heap = new TmHeap(maps);
    const given = wordsOf(call, heap);
    const run = interpret(source, given.words, heap, library, notes);
    leave(call, heap, given);
    const changed = run.seen.filter((seen) => tfHintName(seen.before) !== tfHintName(seen.after));
    const message = sentences([
      T('第 {#0} 次调用 {#1}：解释器用内置函数算每个运算，顺便记下两边是什么。', index + 1, tfCallText(fn, call.args)),
      ...news(call),
      index === 0 ? (sites.some(tfIsQuiet) ? T('这是第一次，执行到的运算有了第一条反馈，只有和 null 这类值的比较不记。') : run.seen.length === sites.length ? T('这是第一次，每个运算都有了第一条反馈。') : T('这是第一次，执行到的运算有了第一条反馈。'))
        : changed.length ? T('反馈放宽了：{#0}。', changed.map((seen) => (seen.before ? T('{#0} 从 {#1} 变成 {#2}', textOf(seen.site), tfHintName(seen.before), tfHintName(seen.after)) : T('{#0} 第一次执行，记下 {#1}', textOf(seen.site), tfHintName(seen.after)))).join(T('；'))) : T('没有看到新的情况，反馈不变。'),
      ...widenTexts(heap.changes),
      ...(run.rounds ? [T('循环一共转完 {#0} 轮，每一轮里的运算都记反馈。', run.rounds)] : []),
      ...(run.crash ? [run.crash.site === undefined ? T('{#0}：有一个内置函数算错了。', run.crash.reason) : T('{#0} 的内置函数读错了内存：{#1}。', textOf(run.crash.site), run.crash.reason)] : !tfSame(run.value!, expected) ? [T('内置函数算出 {#0}，JavaScript 的结果是 {#1}。', tfText(run.value!), tfText(expected))] : []),
      ...grown(call),
      ...kept(call),
    ]);
    frames.push({ kind: 'feedback', message, call: index, seen: run.seen, asked: run.asked, made: call.made, reached: call.reached, maps: maps.copy(), classes: maps.prototypes, hints: [...hints], value: expected, crash: run.crash?.reason, count: run.count });
    return { args: call.args, made: call.made, reached: call.reached, born: call.born, expected, run };
  });

  const compiles: TfCompile[] = [];
  /** Whether compiled code takes a property to hold what its map says. If it does not, it can only put it there. */
  const reads = (round: number, field: string) => compiles[round].reads.some((read) => read.field === field && read.ways.some((way) => !way.next));
  const stored = sites.some((site) => site.kind === 'store');
  /** The objects of the call that asks for the code exist before the compiler starts. */
  const compile = (call: Call) => {
    const round = compiles.length;
    const noted = [...hints];
    const built = tfBuild(source, noted);
    const ringing = sites.some((site) => site.kind === 'call');
    // Which function a method is follows from the maps of the object, and what is known about those follows from the code in
    // front of it. So the methods are settled one after the other, each with the functions before it already in place.
    const plans = new Map<string, TfPlan>();
    let inlined = built;
    let special = ringing ? undefined : tfSpecialize(built, noted, maps);
    while (!special) {
      inlined = tfBuild(source, noted, { plain: built, runs: new Map(notes.runs), off: !source.inlining, plans });
      const tried = tfSpecialize(inlined, noted, maps);
      const open = tried.reads.find((read) => { const item = sites[tfOrigin(read.site)]; return item.kind === 'load' && item.method && !read.lost && !plans.has(tfKeyOf(inlined, read.site)); });
      if (!open) { special = tried; break; }
      const caller = sites.find((item) => item.kind === 'call' && item.method?.site === tfOrigin(open.site))!;
      plans.set(tfKeyOf(inlined, open.site), tfPlan(open, noted[caller.site] as TfTarget | undefined));
    }
    const loops = built.blocks.filter((block) => block.loop);
    const meeting = [...built.nodes.values()].some((node) => node.op === 'Phi' && !loops.some((head) => head.id === node.block));
    const count = (test: (op: string) => boolean, graph = built) => [...graph.nodes.values()].filter((node) => test(node.op)).length;
    const [guesses, plain, reading, writing, unseen, ringed] = [count((op) => op.startsWith('Speculative')), count((op) => op.startsWith('JS') && !/^JS(LoadNamed|SetNamedProperty|StackCheck|LoadGlobal|Call|Construct|StrictEqual)$/.test(op)), count((op) => op === 'JSLoadNamed'), count((op) => op === 'JSSetNamedProperty'), count((op) => op === 'Deoptimize'), count((op) => op === 'JSLoadGlobal')];
    const methods = [...built.nodes.values()].filter((node) => { const item = node.op === 'JSLoadNamed' ? sites[tfOrigin(node.site!)] : undefined; return item?.kind === 'load' && item.method; }).length;
    const [equal, quiet, fresh] = [count((op) => op === 'JSStrictEqual'), count((op) => op === 'ReferenceEqual'), count((op) => op === 'JSConstruct')];
    frames.push({ kind: 'build', round, graph: built, message: sentences([
      ...(news(call).length ? [T('下一次调用的参数先算好，然后才编译。')] : []),
      ...news(call),
      round ? T('第 {#0} 次编译：反馈比上一次多，从头再来一遍。每个运算变成一个节点。', round + 1) : T('编译开始：每个运算变成一个节点，箭头从输入指向使用它的节点。'),
      ...(guesses ? [T('{#0} 个运算照反馈推测操作数的样子，节点名字里带 Speculative；猜错了就逆优化。', guesses)] : []),
      ...(reading > methods ? [T('{#0} 次读属性先写成 JSLoadNamed，它什么对象都能读。', reading - methods)] : []),
      ...(writing ? [T('{#0} 次写属性先写成 JSSetNamedProperty，它什么对象都能写。', writing)] : []),
      ...(ringed ? [T('{#0} 处调用先写成 JSLoadGlobal 和 JSCall：按名字找到函数，再调用它。函数里面做什么，这时还没有看。', ringed)] : []),
      ...(methods ? [T('{#0} 处方法调用先写成 JSLoadNamed 和 JSCall：从对象读出方法，再把对象当作 this 传给它。', methods)] : []),
      ...(fresh ? [T('{#0} 处 new 先写成 JSConstruct：新建对象，再运行构造函数。', fresh)] : []),
      ...(equal ? [T('{#0} 个 === 或 !== 先写成 JSStrictEqual，按什么来比，推类型的时候再定。', equal)] : []),
      ...(quiet ? [T('{#0} 处和 null、undefined、true 或 false 的比较不看反馈：这些值在内存里各只有一份，写成 ReferenceEqual，比较是不是同一个就行。', quiet)] : []),
      ...(plain ? [T('{#0} 个运算没有可用的推测，保持 JavaScript 的意思，名字以 JS 开头。', plain)] : []),
      ...(unseen ? [T('{#0} 处从来没有执行过，没有反馈可用：那条路到这里就无条件逆优化（Deoptimize），后面的代码不编译。', unseen)] : []),
      ...(built.blocks.length > 1 ? [loops.length ? T('条件和循环把图分成 {#0} 个基本块。', built.blocks.length) : T('条件把图分成 {#0} 个基本块。', built.blocks.length)] : []),
      ...(loops.length ? [T('{#0} 个循环。循环头有两条路通进来：一条从前面来，一条从上一轮的末尾绕回来。每一轮都会变的变量，就在循环头用 Phi 选：第一次选循环前面的值，以后选上一轮算出来的值。', loops.length)] : []),
      ...(meeting ? [T('两条路会合以后，值不一样的变量用 Phi 选出一个。')] : []),
    ]) });

    const decisions = decisionsOf(inlined, source);
    if (ringing) frames.push({ kind: 'inline', round, graph: inlined, decisions, message: sentences(decisionText(decisions)) });
    if (special.reads.length) frames.push({ kind: 'access', round, graph: special.graph, reads: special.reads, maps: maps.copy(), classes: maps.prototypes, message: sentences(readText(special.reads)) });

    const first = tfTyped(special.graph);
    const { graph: apart, peeled, whole } = tfPeel(first.graph);
    const known = tfKnown(apart);
    const looping = special.graph.blocks.some((block) => block.loop);
    // Of interest are those whose range is known better than the feedback says.
    const counters = [...first.counters].filter(([phi]) => { const type = first.graph.nodes.get(phi)?.type; return type && tfWithin(type, TF_INTEGER); });
    // Without a loop there is nothing in between.
    const typed = looping ? { ...first, merged: [] } : { ...known, rewrites: first.rewrites, tidied: [...first.tidied, ...known.tidied] };
    const twice = (merged: TfMerge[], { nodes }: TfGraph) => {
      const [checks, loads, stores] = ['CheckMaps', 'LoadField', 'StoreField'].map((op) => merged.filter(({ gone }) => gone.op === op));
      const places = new Set(loads.map(({ gone }) => gone.site!).filter((site) => sites[tfOrigin(site)].kind === 'load' && ![...nodes.values()].some((node) => node.op === 'LoadField' && node.site === site))).size;
      const told = checks.filter((item) => item.told).length;
      return [
        ...(checks.length > told ? [T('同一个对象查过一次隐藏类，后面又查的 {#0} 次去掉了。', checks.length - told)] : []),
        ...(told ? [T('从属性里读出来的对象，有 {#0} 处不用查隐藏类：那个属性只放过一种对象。代码登记在这条记录上，它一变，代码就作废。', told)] : []),
        ...(stored && places ? [T('有 {#0} 处读属性不用真的读：刚才读过，或者刚刚写进去，值就在手边。', places)] : []),
        ...(stores.length ? [T('有 {#0} 次写去掉了：属性里已经是这个值。', stores.length)] : []),
      ];
    };
    frames.push({ kind: 'typed', round, graph: typed.graph, rewrites: typed.rewrites, merged: typed.merged, counters, message: sentences([
      ...[...new Set(typed.tidied)].map(tidyText),
      ...twice(typed.merged, typed.graph),
      T('从输入往结果推出每个值可能是什么。参数什么都可能，常数只有一个值，运算的结果由两边决定。'),
      ...(looping ? [T('绕着循环走，类型会一轮一轮变宽，所以要反复推，推到不再变为止。')] : []),
      ...(counters.length ? [T('每一轮加减同一个数的变量不用这样推：起点、步长和循环条件合起来就定出它的范围。')] : []),
      typed.rewrites.length ? T('有 {#0} 个节点因此能换成更具体的节点。', typed.rewrites.length) : T('这一次没有节点能只凭类型换掉。'),
    ]) });

    const twins = known.merged.filter(({ gone }) => peeled.some(({ copies }) => copies.has(gone.id)));
    if (looping) frames.push({ kind: 'peeled', round, graph: known.graph, peeled, whole, rewrites: known.folded, merged: known.merged, message: sentences([
      ...(peeled.length ? [T('把 B{#0} 那个循环的第一轮搬到循环前面，单独做一遍。', peeled.map(({ loop }) => loop).join(T('、')))] : []),
      ...(twins.length ? [T('第一轮已经做过、以后每一轮都一样的 {#0} 个节点，循环里不再做。', twins.length)] : peeled.length ? [T('这一次循环里没有因此省掉节点。')] : []),
      ...whole.map(({ loop, why }) => (why === 'hole' ? T('B{#0} 的循环里有一处可能抛异常（ThrowReferenceErrorIfHole）：V8 不剥这样的循环。', loop) : why === 'outer' ? T('B{#0} 的循环里面还有循环：V8 只剥最里层的。', loop) : T('B{#0} 的循环里有从来没有执行过的代码（Deoptimize）：V8 不剥这样的循环。', loop))),
      ...[...new Set(known.tidied)].map(tidyText),
      ...twice(known.merged.filter((item) => !twins.includes(item)), known.graph),
    ]) });

    const escaped = tfEscape(known.graph);
    const lowered = tfRepresent(escaped.graph, smi);
    if (escaped.fates.length) {
      const revivals = revivalsOf(escaped.graph, lowered.graph, maps);
      frames.push({ kind: 'escaped', round, graph: escaped.graph, fates: escaped.fates, gone: escaped.gone, chosen: tfChosen(escaped.graph, known.graph), revivals, message: sentences(fateText(escaped, known.graph, revivals, (site) => within(textOf(tfOrigin(site)), tfPath(known.graph, site)))) });
    }
    frames.push({ kind: 'needs', round, graph: escaped.graph, choices: lowered.choices, message: sentences([
      T('反过来从结果往输入看：每个值有多少会被用到。只用低 32 位的值，溢出不要紧；没人在乎 -0 的地方，也不用检查 -0。'),
      T('再给每个值选一种存法：32 位整数、浮点数、真假，或者标记值。'),
    ]) });
    const changed = [...lowered.graph.nodes.values()].filter((node) => !/Constant$/.test(node.op) && escaped.graph.nodes.get(node.id)?.op !== node.op).map((node) => node.id);
    const checks = count((op) => op.startsWith('Check'), lowered.graph);
    const stores = [...lowered.graph.nodes.values()].filter((node) => node.op === 'StoreField');
    const barriers = stores.filter((node) => node.barrier !== 'none' && node.barrier !== 'map').length;
    const swaps = stores.filter((node) => node.barrier === 'map').length;
    frames.push({ kind: 'lowered', round, graph: lowered.graph, changed, message: sentences([
      T('按选好的存法换掉中间层的节点。存法和使用者要的不一样，就在中间插一个转换。'),
      checks ? T('推测过的地方，转换里带着检查，一共 {#0} 个；检查不通过就逆优化。', checks) : unseen ? T('这个图里没有检查，只有走到没执行过的那条路才会逆优化。') : T('这个图里没有检查，所以编译出来的代码不会逆优化。'),
      ...(swaps ? [T('有 {#0} 处换隐藏类：隐藏类自己也是一个会被回收的对象，换上以后同样要通知回收器。', swaps)] : []),
      ...(barriers ? [T('有 {#0} 处写进去的可能是指针：写完还要执行写屏障（write barrier），把这件事告诉垃圾回收器。', barriers)] : stores.length > swaps ? [T('写进去的值都不是新的指针，不用写屏障（write barrier）。')] : []),
    ]) });

    const generic = tfGeneric(lowered.graph);
    const final = generic.graph;
    const rings = [...final.nodes.values()].filter((node) => node.callee).length;
    const handed = generic.calls.filter((id) => { const node = final.nodes.get(id)!; return !node.callee && !(rings && node.value === 'LoadGlobalIC'); }).length;
    if (generic.calls.length || generic.merged.length) frames.push({ kind: 'generic', round, graph: final, calls: generic.calls, merged: generic.merged, message: sentences([
      ...(handed ? [T('剩下的 {#0} 个 JavaScript 运算改成调用内置函数，和解释器用的是同一份代码。', handed)] : []),
      ...(generic.calls.length > handed ? [T('留下来的 {#0} 处调用成了普通的机器调用；被调用的函数由解释器执行。', rings)] : []),
      ...(generic.merged.length ? [T('去掉 {#0} 个多余的节点：算过的不再算，查过的不再查。', generic.merged.length)] : []),
    ]) });

    const machine = tmLower(final, smi);
    const placed = machine.blocks.reduce((sum, block) => sum + block.nodes.length, 0);
    frames.push({ kind: 'machine', round, code: machine, message: sentences([
      T('最后一层：每个节点展开成处理器做得了的操作，一共 {#0} 个，分在 {#1} 个基本块里。', placed, machine.blocks.length),
      smi === 32 ? T('Smi 是 32 位的：取出整数要右移 32 位，装回去左移 32 位。') : T('Smi 是 31 位的：取出整数要右移 1 位；装回去时自己加自己，溢出了就放进 HeapNumber。'),
    ]) });
    const done: TfCompile = { hints: noted, final, code: machine, levels: levelsOf(sites, noted, { built, inlined, typed: known.graph, final }, machine), reads: special.reads, maps: maps.copy(), resume: tfResume(escaped.graph).resume, peeled: peeled.map(({ loop }) => loop) };
    compiles.push(done);
    // The code counts on how large new objects are, so from now on they are no larger than that.
    for (const { of } of escaped.fates) maps.trim(of, 0);
    return done;
  };

  let live: TfCompile | undefined;
  let round = 0;
  const calls = source.later.map((item, index): TfCallRun => {
    const call = create(item);
    const fresh = item.round > round && !live;
    if (item.round > round) {
      round = item.round;
      if (live) frames.push({ kind: 'kept', round: compiles.length - 1, message: sentences([T('程序又要求编译，可是上次编译出来的代码还能用。'), T('V8 不会重新编译，接着用原来的。')]) });
      else live = compile(call);
      if (compiles.length === 1 && round === 1 && used.length) {
        const shown = source.builtins[0]?.name ?? used[0];
        frames.push({ kind: 'builtin', name: shown, message: sentences([
          T('内置函数 {#0} 用一串宏写成。每个宏代表几个机器级的节点，和刚才降低时用的是同一套展开。', shown),
          T('所以它不用另写汇编：换一种处理器，后端改了，内置函数也跟着能用。'),
        ]) });
      }
    }
    const { args, made, born } = call;
    const expected = right(item, call.plain);
    const apart = new TmHeap(maps.twin());
    const alone = interpret(source, wordsOf(call, apart).words, apart, library, copied(notes));
    const run: TfCallRun = { call: index, args, made, reached: call.reached, born, round: compiles.length - 1, expected, count: tmZero(), plain: alone.count };
    // The compiled code uses some properties without checking what they hold, or takes them for constant; it relies on the map for that.
    const relies = (change: TfWiden) => live!.reads.some((read) => {
      // All methods of a class that were never replaced stand and fall together: V8 notes code that takes one for constant in one place.
      if (change.method) return !!change.written && read.ways.some(({ method }) => method && !method.written && `${method.of}.prototype` === change.map);
      if ((change.left || change.dead) && read.stable?.includes(change.map)) return true;
      const ways = change.written && read.looked ? read.looked : read.ways;
      return !change.left && ways.some((way) => (change.dead ? way.next === change.map : read.field === change.field && way.index !== undefined && (way.next ? way.next === change.map : way.maps.includes(change.map))));
    });
    const broken = live && !fresh && widened(call).find(relies);
    if (broken) { live = undefined; run.broken = broken; }
    if (live && fresh) {
      const { final } = live;
      run.stale = final.blocks.flatMap(({ order }) => order.flatMap((id) => final.nodes.get(id)!.maps ?? [])).find((id) => maps.get(id).dead);
      if (run.stale) live = undefined;
    }
    const heap = new TmHeap(maps);
    const given = wordsOf(call, heap);
    const { words, placed } = given;
    if (!live) {
      const rest = interpret(source, words, heap, library, notes);
      Object.assign(run, { interpreted: rest, value: rest.value, crash: rest.crash?.reason, count: rest.count });
    } else {
      const shapes = maps.twin();
      const { code: machine, final } = live;
      const noted: TfNoted[] = [];
      const objects: Fresh = new Map();
      // A cache that is called from compiled code goes on learning.
      const cached = (id: number, object: bigint, value: bigint): TmCount => {
        const { site: copy } = final.nodes.get(machine.nodes.get(id)!.from!)!;
        const site = tfOrigin(copy!);
        const before = hints[site] as TfCache | undefined;
        const { after, count } = storeCached((sites[site] as TfStore).field, before, object, value, heap, library);
        if (after !== before) noted.push({ site, after: after! });
        for (const other of sharing(sites, site)) hints[other.site] = after;
        return count;
      };
      // A function that is called from compiled code runs in the interpreter, and goes on learning, too.
      const ring = (name: string, given: bigint[], { node, rounds, fresh }: { node: number; rounds: number; fresh?: boolean }) => {
        const fn = source.helpers.find((item) => (fresh ? item.maker && item.of === name : item.name === name))!;
        const { site } = final.nodes.get(machine.nodes.get(node)!.from!)!;
        const path = [...tfPath(final, site!), tfOrigin(site!)];
        // The object exists before its constructor runs.
        const own = fresh ? heap.fresh(maps.born(name, fn.last - fn.first)) : undefined;
        if (own !== undefined) objects.set(freshKey(path, rounds), own);
        const { word, count, crash, seen } = interpret(source, own === undefined ? given : [own, ...given], heap, library, notes, undefined, fn, { path, rounds, made: objects });
        noted.push(...seen.filter((item) => tfHintName(item.before) !== tfHintName(item.after)));
        return { value: own ?? word, count: own === undefined ? count : tmAdd(count, { ...tmZero(), allocations: 1 }), ...(crash && { crash: crash.reason }) };
      };
      const done = tmRun(machine, words, heap, library, relies, { cached, call: ring });
      run.optimized = { run: done, heap, noted };
      run.count = done.count;
      if (done.end.kind === 'value') run.value = heap.read(done.end.word);
      else if (done.end.kind === 'crash') run.crash = done.end.reason;
      else {
        const { change, reason } = done.end;
        const copy = final.nodes.get(live.code.nodes.get(done.end.node)!.from!)!.site!;
        // The interpreter goes back to the last point after which nothing with an effect has happened; behind a call that has returned it just goes on.
        const back = change ? { site: copy, rounds: 0 } : live.resume.get(copy)!;
        // Whether the name of a function is still to be looked up, or the arguments are there already.
        const point = { site: back.site % TF_FIRST, path: tfPath(final, back.site), rounds: done.rounds - back.rounds };
        const boxed = new Set([...final.nodes.values()].filter((node) => node.op === 'Call').map((node) => [...tfPath(final, node.site!), tfOrigin(node.site!)].join()));
        const copies = wordsOf(call, heap, shapes);
        const own = new Map([...copies.placed].map(([thing, word]) => [word, placed.get(thing)!]));
        for (const { node, rounds, word } of done.objects) { const { site } = final.nodes.get(machine.nodes.get(node)!.from!)!; objects.set(freshKey([...tfPath(final, site!), tfOrigin(site!)], rounds), word); }
        const missing = change ? [] : (final.captured?.get(back.site) ?? []).map(({ site }) => [...tfPath(final, site), tfOrigin(site)].join('>'));
        const rest = interpret(source, words, heap, library, notes, { from: { ...point, ...(change && { behind: true }) }, words: copies.words, own, shapes, made: objects, missing, called: (at) => at.some((_, index) => boxed.has(at.slice(0, index + 1).join())) });
        Object.assign(run, { deopt: { reason, site: tfOrigin(copy), from: tfPath(final, copy), resume: tfOrigin(point.site), ...(point.site >= TF_LOOKUP && { looks: true }), rounds: point.rounds, path: point.path, ...(change && { change }) }, interpreted: rest, value: rest.value, crash: rest.crash?.reason, count: tmAdd(done.count, rest.count) });
        live = undefined;
      }
    }
    leave(call, heap, given);
    const text = tfCallText(fn, args);
    const learned: TfNoted[] = [...(run.optimized?.noted ?? []), ...(run.interpreted?.seen.filter((seen) => tfHintName(seen.before) !== tfHintName(seen.after)) ?? [])];
    frames.push({ kind: 'call', run, maps: maps.copy(), classes: maps.prototypes, message: sentences([
      ...(fresh ? [] : news(call)),
      run.stale ? T('代码里要检查隐藏类 {#0}，可是编译的时候它已经停用。带着这样的代码只会反复逆优化，V8 不把它装上；{#1} 还是由解释器用内置函数算。', run.stale, text)
        : run.deopt?.change ? T('{#0}：{#1} 调用内置函数来写。写完以后，隐藏类上记的东西变了，编译出来的代码靠的正是原来那一条；内置函数一返回，代码就作废，解释器接着往下算。', text, textOf(run.deopt.site))
        : run.broken && compiles[run.round].reads.some((read) => read.stable?.includes(run.broken!.map)) && (run.broken.left || run.broken.dead) ? T('编译出来的代码认定隐藏类是 {#0} 的对象不会再换隐藏类，读出来就不再检查。这一点不成立了，代码还没有运行就作废，{#1} 由解释器用内置函数算。', run.broken.map, text)
        : run.broken?.method ? T('编译出来的代码认定 {#0} 的方法都没有换过。这一点不成立了，代码还没有运行就作废，{#1} 由解释器用内置函数算。', run.broken.map, text)
        : run.broken?.kind && run.broken.from === run.broken.to ? T('编译出来的代码认定 {#0} 里的对象隐藏类都是 {#1}。这一点不成立了，代码还没有运行就作废，{#2} 由解释器用内置函数算。', run.broken.field, run.broken.kind, text)
        : run.broken && !reads(run.round, run.broken.field) ? T('编译出来的代码添加 {#0} 时换上的隐藏类已经停用，因为 {#0} 不再只放 {#1}。代码还没有运行就作废，{#2} 由解释器用内置函数算。', run.broken.field, run.broken.from, text)
        : run.broken ? T('编译出来的代码认定 {#0} 里只有 {#1}，读出来就不再检查。这一点不成立了，代码还没有运行就作废，{#2} 由解释器用内置函数算。', run.broken.field, run.broken.from, text)
        : run.deopt ? T('{#0}：检查 {#1} 时发现“{#2}”，逆优化。解释器从 {#3} 接着算。', text, within(textOf(run.deopt.site), run.deopt.from), run.deopt.reason, within(run.deopt.looks ? T('查找函数 {#0}', (sites[run.deopt.resume] as TfRing).callee) : textOf(run.deopt.resume), run.deopt.path))
          : run.optimized ? T('{#0} 用编译出来的代码算完，执行了 {#1} 个机器级操作。', text, run.count.nodes)
            : T('{#0}：编译出来的代码已经作废，由解释器用内置函数算。', text),
      ...(run.broken?.method && !compiles[run.round].reads.some((read) => read.field === run.broken!.field && methodAt(read)) ? [T('这段代码没有用到 {#0}，可是登记是记在整个原型的隐藏类上的，不分是哪个方法。', run.broken.field)] : []),
      ...widenTexts(heap.changes),
      ...(run.deopt?.path.length ? [T('编译出来的代码只有 {#0} 一个栈帧，解释器却要每个函数一个：逆优化时把 {#1} 的栈帧也补出来，算完再照常返回。', fn.name, [...run.deopt.path.slice(1), run.deopt.resume].map((site) => tfOwner(source, site).name).join(T('、')))] : []),
      ...(run.deopt && run.interpreted?.rebuilt?.length ? [T('没有真的建过的对象，这时照记录物化：{#0}。', run.interpreted.rebuilt.map(({ path, thing }) => T('{#0} 成了 {#1}', within(textOf(path.at(-1)!), path.slice(0, -1)), tfThingText(thing))).join(T('；')))] : []),
      ...(run.deopt?.rounds ? [T('前面转完的 {#0} 轮不用重做。', run.deopt.rounds)] : []),
      ...(run.interpreted && run.interpreted.rounds > (run.deopt?.rounds ?? 0) ? [run.deopt ? T('解释器接着转完余下的 {#0} 轮。', run.interpreted.rounds - run.deopt.rounds) : T('循环转完 {#0} 轮。', run.interpreted.rounds)] : run.optimized?.run.rounds && !run.deopt ? [T('循环转完 {#0} 轮。', run.optimized.run.rounds)] : []),
      ...(learned.length ? [T('反馈跟着更新：{#0}。', learnedText(learned))] : []),
      run.crash ? T('内置函数读错了内存：{#0}。', run.crash) : tfSame(run.value!, expected) ? T('结果是 {#0}。', tfText(expected)) : T('算出 {#0}，JavaScript 的结果是 {#1}。', tfText(run.value!), tfText(expected)),
      ...grown(call),
      ...kept(call),
    ]) });
    return run;
  });

  if (compiles.some(({ levels }) => levels.some((item) => item.inlined))) analyze(code, true).calls.forEach(({ count }, index) => { calls[index].apart = count; });
  const wrong = [...warm.map((item) => item.run.crash || !tfSame(item.run.value!, item.expected) || !tfLeftRight(item.made)), ...calls.map((item) => item.crash || !tfSame(item.value!, item.expected) || !tfLeftRight(item.made))].filter(Boolean).length;
  frames.push({ kind: 'complete', message: wrong
    ? T('{#0} 次调用里有 {#1} 次和 JavaScript 不一样。错的是自己写的内置函数：谁调用它，谁就跟着错。', warm.length + calls.length, wrong)
    : T('{#0} 次调用的结果都和 JavaScript 一样。下面按运算对照每一层的节点，再比较两种算法各执行了多少操作。', warm.length + calls.length) });
  return { source: code, fn, helpers: source.helpers, smi, sites, compiles, library: [...library.values()], warm, calls, frames };
}
export function analyzeTurbofan(code: string): TfResult {
  try {
    return { ok: true, analysis: analyze(code) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
export type { TfOperator };
