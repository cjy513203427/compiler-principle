import { sentences, T } from '../i18n';
import { CompileError } from './model';
import {
  ANY, BROKEN, climb, fieldsOf, inferVariance, INT, judge, parseVariance, runVarianceReference, typeText, VA_LIMITS, VA_MESSAGES, vaArithmetic, varianceKey, VaStop,
  type ClassType, type FieldPlace, type Judgement, type ParamVariance, type Relation, type RuleSet, type Turn, type VaExpr, type VaFunction, type VaOutcome, type VaProgram, type VarianceTable, type VaStmt, type VaType, type Variance,
} from './variancelang';

// Lab 60: when may a list of cats stand in for a list of animals (chapter 37, "generics and the type system")?
// One program is checked under three sets of rules and run in five versions: only equal type arguments; as the
// positions allow; and everything covariant with a check on writing, a check on reading, or no check at all.

export const VA_VERSIONS = ['exact', 'variance', 'store', 'read', 'careless'] as const;
export type VaVersionId = (typeof VA_VERSIONS)[number];
export const RULES_OF: Record<VaVersionId, RuleSet> = { exact: 'exact', variance: 'variance', store: 'loose', read: 'loose', careless: 'loose' };
export function vaVersionName(id: VaVersionId): string {
  switch (id) {
    case 'exact': return T('只认相同');
    case 'variance': return T('按型变检查');
    case 'store': return T('都当协变，写入时核对');
    case 'read': return T('都当协变，读出时核对');
    case 'careless': return T('都当协变，不核对（故意写错）');
  }
}
export function ruleSetName(rules: RuleSet): string {
  return rules === 'exact' ? T('只认相同') : rules === 'variance' ? T('按型变检查') : T('都当协变');
}
export function varianceName(variance: Variance): string {
  switch (variance) {
    case 'out': return T('协变的');
    case 'in': return T('逆变的');
    case 'exact': return T('不变的');
    case 'none': return T('没有用到');
  }
}

/* ---------------------------------------------------------------- checking */

type Span = { start: number; end: number };
export type FlowRole =
  | { kind: 'declare' | 'assign'; name: string }
  | { kind: 'arg'; callee: string; index: number; name?: string }
  | { kind: 'return'; name: string }
  | { kind: 'element'; list: string }
  | { kind: 'put'; field: string }
  | { kind: 'item' }
  | { kind: 'field'; name: string; field: string };
/** A value of one type arrives where another type is written. */
export interface Flow extends Span {
  id: number;
  line: number;
  text: string;
  role: FlowRole;
  from: VaType;
  to: VaType;
  judgement: Judgement;
}
export interface Issue extends Span {
  id: number;
  line: number;
  message: string;
  /** Not about subtypes: wrong in every version, and then reported as an ordinary mistake. */
  basic: boolean;
}
export interface Checked {
  rules: RuleSet;
  relation: Relation;
  flows: Flow[];
  issues: Issue[];
  types: Map<number, VaType>;
  places: Map<number, FieldPlace>;
}
const lineAt = (source: string, offset: number) => source.slice(0, offset).split('\n').length;
const shorten = (text: string) => {
  const flat = text.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();
  return flat.length > 36 ? `${flat.slice(0, 35)}…` : flat;
};

export function checkVariance(program: VaProgram, variances: ReadonlyMap<string, Variance>, rules: RuleSet): Checked {
  const { classes, functions, source } = program;
  const relation: Relation = { rules, classes, variances };
  const checked: Checked = { rules, relation, flows: [], issues: [], types: new Map(), places: new Map() };
  const marked = rules === 'variance';
  const textOf = (at: Span) => shorten(source.slice(at.start, at.end));

  const report = (at: Span & { id: number }, message: string, basic = true): VaType => {
    checked.issues.push({ id: at.id, start: at.start, end: at.end, line: lineAt(source, at.start), message, basic });
    return BROKEN;
  };
  const typeOfFunction = (fn: VaFunction): VaType => ({ kind: 'fn', params: fn.params.map((param) => param.type), result: fn.result });

  /** Notes that a value of type `from` goes to a place of type `to`, and whether that is allowed. */
  function pass(expr: VaExpr, from: VaType, to: VaType, role: FlowRole) {
    const flow: Flow = { id: expr.id, start: expr.start, end: expr.end, line: lineAt(source, expr.start), text: textOf(expr), role, from, to, judgement: judge(from, to, relation) };
    checked.flows.push(flow);
    if (flow.judgement.ok) return;
    if (from.kind === 'void') report(expr, T('{#0} 没有返回值，不能当值用。', flow.text));
    else report(expr, T('{#0} 的类型是 {#1}，不能放到要 {#2} 的地方。', flow.text, typeText(from), typeText(to)), from.kind !== to.kind);
  }
  const give = (expr: VaExpr, to: VaType, role: FlowRole, vars: VaType[]) => pass(expr, typeOf(expr, vars, to), to, role);
  function number(expr: VaExpr, vars: VaType[]) {
    const type = typeOf(expr, vars, INT);
    if (type.kind !== 'int' && type.kind !== 'broken') report(expr, T('这里要一个整数，{#0} 的类型却是 {#1}。', textOf(expr), typeText(type)));
  }
  function listOf(expr: VaExpr, vars: VaType[]): VaType & { kind: 'list' } | undefined {
    const type = typeOf(expr, vars);
    if (type.kind === 'list') return type;
    if (type.kind !== 'broken') report(expr, T('{#0} 的类型是 {#1}，不是列表。', textOf(expr), typeText(type)));
    return undefined;
  }
  /** The one candidate that all others may stand in for. */
  const widest = (types: VaType[]) => types.find((goal) => types.every((type) => judge(type, goal, relation).ok));

  /** Reads off what the type parameters in `declared` have to be for it to match `actual`. */
  function match(declared: VaType, actual: VaType, found: Map<string, VaType[]>) {
    if (declared.kind === 'param') found.get(declared.name)!.push(actual);
    else if (declared.kind === 'list' && actual.kind === 'list') match(declared.of, actual.of, found);
    else if (declared.kind === 'fn' && actual.kind === 'fn' && declared.params.length === actual.params.length) {
      declared.params.forEach((param, index) => match(param, actual.params[index], found));
      match(declared.result, actual.result, found);
    } else if (declared.kind === 'class' && actual.kind === 'class') {
      const top = climb(actual, declared.name, classes)?.at(-1);
      top?.args.forEach((arg, index) => match(declared.args[index], arg, found));
    }
  }
  function make(expr: VaExpr & { kind: 'make' }, vars: VaType[], expected?: VaType): VaType {
    const { typeParams } = classes.get(expr.name)!;
    const open: ClassType = { kind: 'class', name: expr.name, args: typeParams.map((name) => ({ kind: 'param', name })) };
    const found = new Map<string, VaType[]>(typeParams.map((name) => [name, []]));
    const goal = expected?.kind === 'class' ? climb(open, expected.name, classes)?.at(-1) : undefined;
    if (goal) match(goal, expected!, found);
    const settled = [...found.values()].every((types) => types.length);
    const closed = (): ClassType => ({ kind: 'class', name: expr.name, args: typeParams.map((name) => found.get(name)![0]) });
    if (typeParams.length && !settled) {
      const written = fieldsOf(open, classes);
      const actual = expr.args.map((arg) => typeOf(arg, vars));
      actual.forEach((type, index) => { if (type.kind !== 'broken') match(written[index].type, type, found); });
      for (const name of typeParams) {
        const best = widest(found.get(name)!);
        if (!best) return actual.some((type) => type.kind === 'broken') ? BROKEN : report(expr, T('从 {#0} 推不出类型参数 {#1} 是什么。', textOf(expr), name), !found.get(name)!.length);
        found.set(name, [best]);
      }
      const type = closed();
      fieldsOf(type, classes).forEach((place, index) => pass(expr.args[index], actual[index], place.type, { kind: 'field', name: expr.name, field: place.name }));
      return type;
    }
    const type = closed();
    fieldsOf(type, classes).forEach((place, index) => give(expr.args[index], place.type, { kind: 'field', name: expr.name, field: place.name }, vars));
    return type;
  }

  function typeOf(expr: VaExpr, vars: VaType[], expected?: VaType): VaType {
    const type = work(expr, vars, expected);
    checked.types.set(expr.id, type);
    return type;
  }
  function work(expr: VaExpr, vars: VaType[], expected?: VaType): VaType {
    switch (expr.kind) {
      case 'literal': return INT;
      case 'name': return expr.slot === undefined ? typeOfFunction(functions.get(expr.name)!) : vars[expr.slot];
      case 'neg': number(expr.operand, vars); return INT;
      case 'binary':
        number(expr.left, vars);
        number(expr.right, vars);
        return INT;
      case 'field': {
        const object = typeOf(expr.object, vars);
        if (object.kind === 'broken') return BROKEN;
        if (object.kind === 'any') return report(expr, T('{#0} 的类型是 Any，什么都可能是，不能读字段 {#1}。', textOf(expr.object), expr.name));
        const place = object.kind === 'class' ? fieldsOf(object, classes).find((item) => item.name === expr.name) : undefined;
        if (!place) return report(expr, T('{#0} 的类型是 {#1}，没有字段 {#2}。', textOf(expr.object), typeText(object), expr.name));
        checked.places.set(expr.id, place);
        return place.type;
      }
      case 'make': return make(expr, vars, expected);
      case 'call': {
        const callee = typeOf(expr.callee, vars);
        if (callee.kind !== 'fn') {
          expr.args.forEach((arg) => typeOf(arg, vars));
          return callee.kind === 'broken' ? BROKEN : report(expr, T('{#0} 的类型是 {#1}，不是函数，不能调用。', textOf(expr.callee), typeText(callee)));
        }
        if (callee.params.length !== expr.args.length) return report(expr, T('{#0} 需要 {#1} 个实参，这里写了 {#2} 个。', textOf(expr.callee), callee.params.length, expr.args.length));
        const direct = expr.callee.kind === 'name' && expr.callee.slot === undefined ? functions.get(expr.callee.name) : undefined;
        expr.args.forEach((arg, index) => give(arg, callee.params[index], { kind: 'arg', callee: textOf(expr.callee), index, name: direct?.params[index].name }, vars));
        return callee.result;
      }
      case 'list': {
        const wanted = expected?.kind === 'list' && (expected.mark !== 'in' || !expr.items.length) ? expected.of : undefined;
        if (wanted) {
          expr.items.forEach((item) => give(item, wanted, { kind: 'item' }, vars));
          return { kind: 'list', mark: 'both', of: wanted };
        }
        if (!expr.items.length) return report(expr, T('空列表看不出放什么，请写出类型，例如 List<Cat> cats = [];'));
        const actual = expr.items.map((item) => typeOf(item, vars));
        if (actual.some((type) => type.kind === 'broken')) return BROKEN;
        const best = widest(actual);
        if (!best) return report(expr, T('列表里的元素类型不同，又没有写要放什么，请写出类型，例如 List<Animal> all = […];'), false);
        if (best.kind === 'void') return report(expr.items[0], T('{#0} 没有返回值，不能当值用。', textOf(expr.items[0])));
        expr.items.forEach((item, index) => pass(item, actual[index], best, { kind: 'item' }));
        return { kind: 'list', mark: 'both', of: best };
      }
      case 'index': {
        const list = listOf(expr.list, vars);
        number(expr.index, vars);
        return !list ? BROKEN : marked && list.mark === 'in' ? ANY : list.of;
      }
      case 'length': listOf(expr.list, vars); return INT;
    }
  }

  function put(list: VaType & { kind: 'list' } | undefined, target: VaExpr, value: VaExpr, vars: VaType[]) {
    if (!list) typeOf(value, vars);
    else if (marked && list.mark === 'out') {
      typeOf(value, vars, list.of);
      report(value, T('{#0} 的类型是 {#1}，只能读，不能往里放：里面真正放的可能是 {#2} 的某个子类型。', textOf(target), typeText(list), typeText(list.of)), false);
    } else give(value, list.of, { kind: 'element', list: textOf(target) }, vars);
  }
  function walk(nodes: VaStmt[], vars: VaType[], fn: VaFunction) {
    for (const stmt of nodes) {
      switch (stmt.kind) {
        case 'declare':
          if (stmt.type) {
            vars[stmt.slot] = stmt.type;
            give(stmt.value, vars[stmt.slot], { kind: 'declare', name: stmt.name }, vars);
          } else {
            const type = typeOf(stmt.value, vars);
            vars[stmt.slot] = type.kind === 'void' ? report(stmt.value, T('{#0} 没有返回值，不能当值用。', textOf(stmt.value))) : type;
          }
          break;
        case 'assign':
          give(stmt.value, vars[stmt.slot], { kind: 'assign', name: stmt.name }, vars);
          break;
        case 'store': {
          const list = listOf(stmt.target.list, vars);
          number(stmt.target.index, vars);
          put(list, stmt.target.list, stmt.value, vars);
          break;
        }
        case 'push':
          put(listOf(stmt.list, vars), stmt.list, stmt.value, vars);
          break;
        case 'put': {
          const to = typeOf(stmt.target, vars);
          const place = checked.places.get(stmt.target.id);
          if (place && !place.mutable) report(stmt.target, T('字段 {#0} 没有写 var，只能读，不能改。', place.name));
          if (to.kind === 'broken') typeOf(stmt.value, vars);
          else give(stmt.value, to, { kind: 'put', field: stmt.target.name }, vars);
          break;
        }
        case 'print': number(stmt.value, vars); break;
        case 'run': typeOf(stmt.value, vars); break;
        case 'return': if (stmt.value) give(stmt.value, fn.result, { kind: 'return', name: fn.name }, vars); break;
        case 'block': walk(stmt.body, vars, fn); break;
        case 'if':
          number(stmt.condition, vars);
          walk([stmt.then], vars, fn);
          if (stmt.otherwise) walk([stmt.otherwise], vars, fn);
          break;
        case 'while':
          number(stmt.condition, vars);
          walk([stmt.body], vars, fn);
      }
    }
  }
  for (const fn of functions.values()) walk(fn.body, fn.params.map((param) => param.type), fn);
  walk(program.main.body, [], program.main);
  checked.issues.sort((a, b) => a.start - b.start);
  return checked;
}

/* ----------------------------------------------------------------- running */

interface Obj { kind: 'object'; id: number; type: ClassType; cells: Value[] }
interface Lst { kind: 'list'; id: number; of: VaType; items: Value[] }
interface Fun { kind: 'fn'; name: string }
type Value = number | Obj | Lst | Fun;

export interface VaEvent {
  line: number;
  action: 'store' | 'push' | 'put' | 'index' | 'field' | 'call';
  /** What the list, the object or the function really is, and what this line takes it for. */
  real: string;
  seen: string;
  value: string;
  verdict: 'fine' | 'mixed' | 'stopped' | 'misread';
}
export const VA_EVENT_LIMIT = 8;
export interface VaRun extends VaOutcome {
  id: VaVersionId;
  blocked?: Issue;
  /** The check of this version stopped the run, or the run ended in memory that is not what it was taken for. */
  stopped?: 'store' | 'read' | 'wild';
  /** The check stood at a call through a variable. */
  called?: boolean;
  /** The check itself went the wrong way: nothing was out of place. */
  needless?: boolean;
  line?: number;
  checks: number;
  /** Values that went into a list, a field or a function that is not meant for them. */
  mixed: number;
  /** Values that came out as something else than their type says. */
  misread: number;
  misreadLine?: number;
  events: VaEvent[];
  hidden: number;
}
class CheckStop extends VaStop {
  constructor(message: string, at: Span, readonly how: 'store' | 'read' | 'wild', readonly called = false, readonly needless = false) {
    super(message, at);
  }
}

export function runVariance(program: VaProgram, checked: Checked, id: VaVersionId): VaRun {
  const { classes, functions, source } = program;
  const { relation, types, places } = checked;
  const run: VaRun = { id, output: [], checks: 0, mixed: 0, misread: 0, events: [], hidden: 0 };
  if (checked.issues.length) return { ...run, blocked: checked.issues[0] };
  const order = [...functions.keys()];
  let turns = 0;
  let pushes = 0;
  let depth = 0;
  let serial = 0;

  const typeOfFunction = (name: string): VaType => {
    const fn = functions.get(name)!;
    return { kind: 'fn', params: fn.params.map((param) => param.type), result: fn.result };
  };
  const realType = (value: Value): VaType =>
    typeof value === 'number' ? INT : value.kind === 'object' ? value.type : value.kind === 'list' ? { kind: 'list', mark: 'both', of: value.of } : typeOfFunction(value.name);
  /** Whether a value is in its place, whatever this version believes. */
  const truth: Relation = { ...relation, rules: 'variance' };
  const belongs = (value: Value, type: VaType, by: Relation) => judge(realType(value), type, by).ok;
  /** Only what is left after erasure: the class, or that it is a list, a function or an integer. */
  const looksLike = (value: Value, type: VaType): boolean => {
    if (typeof value === 'number') return type.kind === 'int';
    if (type.kind === 'any') return true;
    if (value.kind === 'object') return type.kind === 'class' && !!climb(value.type, type.name, classes);
    return value.kind === type.kind;
  };
  const show = (value: Value): string => {
    if (typeof value === 'number') return String(value);
    if (value.kind === 'fn') return value.name;
    if (value.kind === 'list') return typeText(realType(value));
    return `${typeText(value.type)}(${value.cells.map((cell) => (typeof cell === 'number' ? cell : '…')).join(', ')})`;
  };
  const note = (at: Span, event: Omit<VaEvent, 'line'>) => {
    if (event.verdict === 'fine' && event.real === event.seen) return;
    if (run.events.length < VA_EVENT_LIMIT) run.events.push({ line: lineAt(source, at.start), ...event });
    else run.hidden++;
  };
  const turn = (at: Span) => {
    if (++turns > VA_LIMITS.turns) throw new VaStop(VA_MESSAGES.turns(), at, true);
  };
  const loose = checked.rules === 'loose';

  /** A value goes into a list, a field, or a parameter of a function that was reached through a variable. */
  function enter(at: Span, action: VaEvent['action'], real: VaType, seen: VaType, value: Value, goal: VaType, message: () => string) {
    if (id === 'store') run.checks++;
    const fits = belongs(value, goal, truth);
    if (!fits && !loose) throw new Error(`${id} let ${show(value)} into ${typeText(goal)}`);
    const verdict = id === 'store' && !belongs(value, goal, relation) ? 'stopped' : fits ? 'fine' : 'mixed';
    if (verdict === 'mixed') run.mixed++;
    note(at, { action, real: typeText(real), seen: typeText(seen), value: show(value), verdict });
    if (verdict === 'stopped') throw new CheckStop(message(), at, 'store', action === 'call', fits);
  }
  /** A value comes out of a list, a field or into a function body, where its type is taken for granted. */
  function leave(at: Span, action: VaEvent['action'], real: VaType, seen: VaType, value: Value, type: VaType): Value {
    if (id === 'read') run.checks++;
    if (looksLike(value, type)) {
      note(at, { action, real: typeText(real), seen: typeText(seen), value: show(value), verdict: 'fine' });
      return value;
    }
    if (id !== 'read' && id !== 'careless') throw new Error(`${id} read ${show(value)} as ${typeText(type)}`);
    note(at, { action, real: typeText(real), seen: typeText(seen), value: show(value), verdict: id === 'read' ? 'stopped' : 'misread' });
    if (id === 'read') throw new CheckStop(action === 'call' ? T('函数开头核对：这里要的是 {#0}，递进来的却是 {#1}。', typeText(type), show(value)) : T('读出时核对：这里要的是 {#0}，取出来的却是 {#1}。', typeText(type), show(value)), at, 'read', action === 'call');
    run.misread++;
    run.misreadLine ??= lineAt(source, at.start);
    return value;
  }
  const wild = (at: Span, message: string): never => {
    throw new CheckStop(message, at, 'wild');
  };
  const asList = (value: Value, at: Span): Lst => (typeof value !== 'number' && value.kind === 'list' ? value : wild(at, T('把 {#0} 当成了列表，读到的是别的内存。', show(value))));
  /** What the machine does with a cell that is taken for an integer: a reference is just its address. */
  const asCell = (value: Value, type: VaType): Value =>
    type.kind === 'int' && typeof value !== 'number' ? (value.kind === 'fn' ? 1024 + 16 * order.indexOf(value.name) : 4096 + 16 * value.id) : value;

  function evaluate(expr: VaExpr, slots: Value[]): Value {
    switch (expr.kind) {
      case 'literal': return expr.value;
      case 'name': return expr.slot === undefined ? { kind: 'fn', name: expr.name } : slots[expr.slot];
      case 'neg': {
        const value = evaluate(expr.operand, slots) as number;
        return value === 0 ? 0 : -value;
      }
      case 'binary': {
        const a = evaluate(expr.left, slots) as number;
        const b = evaluate(expr.right, slots) as number;
        try {
          return vaArithmetic(expr.operator, a, b);
        } catch (error) {
          throw new VaStop((error as Error).message, expr);
        }
      }
      case 'field': return load(expr, evaluate(expr.object, slots));
      case 'make': {
        const cells = expr.args.map((arg) => evaluate(arg, slots));
        return { kind: 'object', id: serial++, type: types.get(expr.id) as ClassType, cells };
      }
      case 'call': {
        const target = evaluate(expr.callee, slots);
        const args = expr.args.map((arg) => evaluate(arg, slots));
        if (typeof target === 'number' || target.kind !== 'fn') return wild(expr, T('把 {#0} 当成了函数，跳到的不是代码。', show(target)));
        turn(expr);
        const fn = functions.get(target.name)!;
        const direct = expr.callee.kind === 'name' && expr.callee.slot === undefined;
        if (!direct) fn.params.forEach((param, index) => {
          const [real, seen, goal] = [realType(target), types.get(expr.callee.id)!, param.type];
          enter(expr, 'call', real, seen, args[index], goal, () => T('调用时核对：{#0} 的形参 {#1} 要 {#2}，递进来的却是 {#3}。', fn.name, param.name, typeText(goal), show(args[index])));
          if (id === 'read' || id === 'careless') leave(expr, 'call', real, seen, args[index], goal);
        });
        if (++depth > VA_LIMITS.depth) throw new VaStop(VA_MESSAGES.depth(), expr, true);
        const result = walk(fn.body, args);
        depth--;
        return result?.value ?? 0;
      }
      case 'list': {
        const items = expr.items.map((item) => evaluate(item, slots));
        return { kind: 'list', id: serial++, of: (types.get(expr.id) as VaType & { kind: 'list' }).of, items };
      }
      case 'index': {
        const list = asList(evaluate(expr.list, slots), expr);
        const index = evaluate(expr.index, slots) as number;
        if (index < 0 || index >= list.items.length) throw new VaStop(VA_MESSAGES.index(index, list.items.length), expr);
        const type = types.get(expr.id)!;
        return asCell(leave(expr, 'index', realType(list), types.get(expr.list.id)!, list.items[index], type), type);
      }
      case 'length': return asList(evaluate(expr.list, slots), expr).items.length;
    }
  }
  /** Reads the cell that the static type names, whatever object is really there. */
  function load(expr: VaExpr & { kind: 'field' }, object: Value): Value {
    const place = places.get(expr.id)!;
    if (typeof object === 'number' || object.kind !== 'object') return wild(expr, T('把 {#0} 当成了对象，读到的是别的内存。', show(object)));
    if (id !== 'careless' && fieldsOf(object.type, classes)[place.slot]?.name !== place.name) throw new Error(`${id} read the wrong cell of ${show(object)}`);
    if (place.slot >= object.cells.length) return wild(expr, T('{#0} 只有 {#1} 格，却去读第 {#2} 格，读到了对象外面。', show(object), object.cells.length, place.slot));
    const type = place.type;
    const value = object.cells[place.slot];
    return asCell(place.open ? leave(expr, 'field', object.type, types.get(expr.object.id)!, value, type) : value, type);
  }
  function walk(nodes: VaStmt[], slots: Value[]): { value?: Value } | undefined {
    for (const stmt of nodes) {
      switch (stmt.kind) {
        case 'declare':
        case 'assign':
          slots[stmt.slot] = evaluate(stmt.value, slots);
          break;
        case 'store': {
          const list = asList(evaluate(stmt.target.list, slots), stmt);
          const index = evaluate(stmt.target.index, slots) as number;
          const value = evaluate(stmt.value, slots);
          if (index < 0 || index >= list.items.length) throw new VaStop(VA_MESSAGES.index(index, list.items.length), stmt);
          into('store', stmt, list, types.get(stmt.target.list.id)!, value);
          list.items[index] = value;
          break;
        }
        case 'push': {
          const list = asList(evaluate(stmt.list, slots), stmt);
          const value = evaluate(stmt.value, slots);
          if (++pushes > VA_LIMITS.pushes) throw new VaStop(VA_MESSAGES.pushes(), stmt, true);
          into('push', stmt, list, types.get(stmt.list.id)!, value);
          list.items.push(value);
          break;
        }
        case 'put': {
          const object = evaluate(stmt.target.object, slots);
          const value = evaluate(stmt.value, slots);
          const place = places.get(stmt.target.id)!;
          if (typeof object === 'number' || object.kind !== 'object') return wild(stmt, T('把 {#0} 当成了对象，读到的是别的内存。', show(object)));
          if (place.slot >= object.cells.length) return wild(stmt, T('{#0} 只有 {#1} 格，却去改第 {#2} 格，写到了对象外面。', show(object), object.cells.length, place.slot));
          const goal = fieldsOf(object.type, classes)[place.slot].type;
          enter(stmt, 'put', object.type, types.get(stmt.target.object.id)!, value, goal, () => T('写入时核对：这个对象其实是 {#0}，字段 {#1} 不能放 {#2}。', typeText(object.type), place.name, show(value)));
          object.cells[place.slot] = value;
          break;
        }
        case 'print': {
          const value = evaluate(stmt.value, slots) as number;
          if (run.output.length === VA_LIMITS.prints) throw new VaStop(VA_MESSAGES.prints(), stmt, true);
          run.output.push(value);
          break;
        }
        case 'run':
          evaluate(stmt.value, slots);
          break;
        case 'return': return { value: stmt.value && evaluate(stmt.value, slots) };
        case 'block': {
          const result = walk(stmt.body, slots);
          if (result) return result;
          break;
        }
        case 'if': {
          const branch = evaluate(stmt.condition, slots) ? stmt.then : stmt.otherwise;
          const result = branch && walk([branch], slots);
          if (result) return result;
          break;
        }
        case 'while':
          while (evaluate(stmt.condition, slots)) {
            const result = walk([stmt.body], slots);
            if (result) return result;
            turn(stmt);
          }
      }
    }
    return undefined;
  }
  const into = (action: 'store' | 'push', at: Span, list: Lst, seen: VaType, value: Value) =>
    enter(at, action, realType(list), seen, value, list.of, () => T('写入时核对：这个列表其实是 {#0}，不能放 {#1}。', typeText(realType(list)), show(value)));

  try {
    walk(program.main.body, []);
  } catch (error) {
    if (!(error instanceof VaStop)) throw error;
    run.error = error.message;
    run.line = lineAt(source, error.at.start);
    if (error.limit) run.limited = true;
    if (error instanceof CheckStop) {
      run.stopped = error.how;
      if (error.called) run.called = true;
      if (error.needless) run.needless = true;
    }
  }
  return run;
}

/* ------------------------------------------------------------------ frames */

export type Verdict = 'blocked' | 'same' | 'limited' | 'caught' | 'wrong';
const outcome = (run: VaOutcome) => `${run.output.join()}|${run.error ?? ''}`;
/** What came of a version, next to an interpreter that knows no types. */
export function verdictOf(run: VaRun, reference: VaOutcome): Verdict {
  if (run.blocked) return 'blocked';
  if (run.stopped === 'store' || run.stopped === 'read') return 'caught';
  if (run.limited || reference.limited) return 'limited';
  return outcome(run) === outcome(reference) ? 'same' : 'wrong';
}

export type VaFrameKind = 'classes' | 'position' | 'flow' | 'run' | 'complete';
export interface VaFrame {
  kind: VaFrameKind;
  /** The parameter in the table, the place in `places`, or nothing. */
  index?: number;
  version?: VaVersionId;
  message: string;
}
/** One place in the program where types meet, under the three sets of rules. */
export interface Place {
  id: number;
  flow: Flow;
  verdicts: Record<RuleSet, { from: VaType; to: VaType; ok: boolean } | undefined>;
}
export interface VaAnalysis {
  program: VaProgram;
  table: VarianceTable;
  checks: Record<RuleSet, Checked>;
  /** Shown one by one; `hiddenPlaces` more are only counted. */
  places: Place[];
  hiddenPlaces: number;
  runs: VaRun[];
  reference: VaOutcome;
  frames: VaFrame[];
}
export const VA_PLACE_LIMIT = 6;
export const RULE_SETS: RuleSet[] = ['exact', 'variance', 'loose'];

function placesOf(checks: Record<RuleSet, Checked>): Place[] {
  const by = new Map(RULE_SETS.map((rules) => [rules, new Map(checks[rules].flows.map((flow) => [flow.id, flow]))]));
  const ids = [...new Set(RULE_SETS.flatMap((rules) => checks[rules].flows.map((flow) => flow.id)))];
  const places = ids.flatMap((id): Place[] => {
    const flows = RULE_SETS.map((rules) => by.get(rules)!.get(id));
    // Only places where some rule has to do more than see the same type twice, or a plain class goes up.
    const asks = flows.some((flow) => flow && !['same', 'climb', 'any'].includes(flow.judgement.rule)) || flows.some((flow) => flow && !flow.judgement.ok);
    const flow = flows[1] ?? flows[0] ?? flows[2]!;
    if (!asks) return [];
    return [{ id, flow, verdicts: Object.fromEntries(RULE_SETS.map((rules, index) => [rules, flows[index] && { from: flows[index].from, to: flows[index].to, ok: flows[index].judgement.ok }])) as Place['verdicts'] }];
  });
  return places.sort((a, b) => a.flow.start - b.flow.start || b.flow.end - a.flow.end);
}

const list = (items: string[]) => items.join(T('、'));
function classesMessage(program: VaProgram): string {
  const below = [...program.classes.values()].filter((def) => def.parent);
  const pairs = below.map((def) => `${def.name} <: ${def.parent!.name}`);
  const plain = below.find((def) => !def.typeParams.length && !def.parent!.args.length);
  return sentences([
    pairs.length ? T('写了 extends 的类是子类型：{#0}。凡是要父类的地方，都可以拿子类的对象顶上。', list(pairs)) : T('这段程序里没有写 extends，每个类只能当它自己用。'),
    pairs.length ? T('这样做不会读错，因为父类的字段总在对象的最前面，位置不变。') : '',
    plain ? T('可是 {#0} 能顶替 {#1}，不等于装着 {#0} 的列表也能顶替装着 {#1} 的列表，这要另外算。', plain.name, plain.parent!.name) : '',
  ]);
}
function positionMessage(item: ParamVariance, table: VarianceTable): string {
  const { owner, param, variance } = item;
  const writes = item.occurrences.some((found) => found.mutable);
  const settled = table.rounds.findIndex((round) => round.get(varianceKey(owner, param)) === variance);
  return sentences([
    T('看 {#0} 的定义里哪里用到了 {#1}，一共 {#2} 处。', owner, param, item.occurrences.length),
    variance === 'out' ? T('都只会把 {#0} 类型的值交出来，所以 {#1} 对 {#0} 是协变的：{#0} 换成子类型，整个类型也跟着变成子类型。', param, owner)
      : variance === 'in' ? T('都只会收进 {#0} 类型的值，所以 {#1} 对 {#0} 是逆变的：{#0} 换成父类型，整个类型反而变成子类型。', param, owner)
        : T('既可能交出 {#0} 类型的值，又可能收进来，所以 {#1} 对 {#0} 是不变的：{#0} 换成别的类型都不行。', param, owner),
    writes ? T('写了 var 的字段能读也能改，一处就够定成不变。') : '',
    settled > 1 ? T('它用到了别的带类型参数的类，要等那边先算出来，所以到第 {#0} 轮才定下来。', settled) : '',
  ]);
}
const roleText = (role: FlowRole): string => {
  switch (role.kind) {
    case 'declare': return T('交给变量 {#0}', role.name);
    case 'assign': return T('赋给变量 {#0}', role.name);
    case 'arg': return role.name ? T('传给 {#0} 的形参 {#1}', role.callee, role.name) : T('传给 {#0} 的第 {#1} 个形参', role.callee, role.index + 1);
    case 'return': return T('从 {#0} 返回', role.name);
    case 'element': return T('放进列表 {#0}', role.list);
    case 'put': return T('写进字段 {#0}', role.field);
    case 'item': return T('放进新列表');
    case 'field': return T('放进新 {#0} 的字段 {#1}', role.name, role.field);
  }
};
export { roleText };
function placeMessage({ flow, verdicts }: Place): string {
  const { exact, variance, loose } = verdicts;
  const { judgement } = flow;
  return sentences([
    T('第 {#0} 行把 {#1} {#2}：{#3} 要当成 {#4} 用。', flow.line, flow.text, roleText(flow.role), typeText(flow.from), typeText(flow.to)),
    !variance ? '' : !variance.ok ? T('按型变检查不能这样用。') : judgement.rule === 'same' ? T('按型变检查，两边是同一个类型。') : T('按型变检查可以这样用。'),
    variance && exact && variance.ok && !exact.ok ? T('只认相同的规则不让过，一段没有错的程序就编译不了。') : '',
    variance && loose && variance.ok && !loose.ok ? T('都当协变的规则反而不让过：该反过来的地方它没有反过来。') : '',
    variance && loose && !variance.ok && loose.ok ? T('都当协变的规则放过了它，会不会真的放错，要到运行时才知道。') : '',
  ]);
}
/** Why one type may or may not stand in for another, in words. */
export function judgementText(judgement: Judgement): string {
  const { left, right, rule, path, parts } = judgement;
  switch (rule) {
    case 'same': return T('两边是同一个类型。');
    case 'equal': return judgement.ok ? T('这个位置要求两边完全相同，它们确实相同。') : T('这个位置要求两边完全相同，它们不同。');
    case 'any': return T('除了整数，什么值都能当 Any 用。');
    case 'climb': return T('{#0} 沿着 extends 往上走，到得了 {#1}。', typeText(left), typeText(right));
    case 'args': return path!.length > 1 ? T('{#0} 沿着 extends 往上走，变成 {#1}，再逐个比类型实参。', typeText(left), typeText(path!.at(-1)!)) : T('同一个类，逐个比类型实参。');
    case 'list': return T('都是列表，比里面放的东西。');
    case 'mark': return right.kind === 'list' && right.mark === 'in' ? T('右边要求能往里放，左边却只能读。') : T('右边要求既能读又能放，左边却只能做其中一样。');
    case 'fn': return parts.length > 1 ? T('都是函数，形参反过来比，返回类型顺着比。') : T('都是函数，只要比返回类型。');
    case 'count': return T('两个函数的形参个数不同。');
    case 'none': return T('左边不是右边的子类型。');
  }
}
export function partName({ role }: Judgement['parts'][number]): string {
  switch (role.kind) {
    case 'arg': return T('类型参数 {#0}（{#1}）', role.name, varianceName(role.variance));
    case 'element': return T('列表的元素（{#0}）', varianceName(role.mark === 'both' ? 'exact' : role.mark));
    case 'param': return T('第 {#0} 个形参（逆变）', role.index + 1);
    case 'result': return T('返回类型（协变）');
  }
}
export function turnText(turn: Turn): string {
  switch (turn.kind) {
    case 'read': return T('只读的字段');
    case 'write': return T('写了 var 的字段');
    case 'parent': return T('父类的类型实参');
    case 'param': return T('函数的形参');
    case 'result': return T('函数的返回类型');
    case 'list': return T('能读能放的列表');
    case 'out': return T('只能读的列表');
    case 'in': return T('只能放的列表');
    case 'arg': return T('{#0} 的类型参数 {#1}', turn.of, turn.param);
  }
}
export function verdictName(run: VaRun, reference: VaOutcome): string {
  switch (verdictOf(run, reference)) {
    case 'blocked': return T('编译不过');
    case 'same': return run.mixed ? T('碰巧没错') : T('正常');
    case 'limited': return T('碰到上限');
    case 'caught': return run.called ? T('调用时停下') : run.stopped === 'store' ? T('写入时停下') : T('读出时停下');
    case 'wrong': return run.stopped === 'wild' ? T('崩溃') : T('结果错了');
  }
}
export const outputText = (run: VaOutcome) => run.output.join(' ') || '—';
function runMessage(run: VaRun, reference: VaOutcome): string {
  const verdict = verdictOf(run, reference);
  const opening = {
    exact: T('只认相同的规则：类型参数要一模一样，才能互相顶替。'),
    variance: T('按型变检查：该协变的协变，该逆变的逆变，能读能写的不变。编译通过以后，运行时一次也不用核对。'),
    store: T('把所有类型参数都当成协变，编译时放得很宽；代价是每次往列表、字段或者函数里放东西，都要核对它真正的类型。'),
    read: T('同样都当成协变，写入时不管，等到读出来要用的时候才核对。'),
    careless: T('还是都当成协变，可是什么时候都不核对。字段在第几格，编译时已经写死了。'),
  }[run.id];
  const ending = verdict === 'blocked' ? T('第 {#0} 行编译不过：{#1}', run.blocked!.line, run.blocked!.message)
    : verdict === 'limited' ? T('程序碰到了本页的上限，已经停下。')
      : verdict === 'caught' ? (run.needless ? T('运行到第 {#0} 行就停下了，其实这个值没有放错：核对用的也是协变的规则，该反过来的地方没有反过来。{#1}', run.line!, run.error!) : run.called ? T('运行到第 {#0} 行，刚要把值递进函数就停下了。{#1}', run.line!, run.error!) : run.stopped === 'store' ? T('运行到第 {#0} 行，刚要放错就停下了。{#1}', run.line!, run.error!) : T('放错的时候没有人发现，运行到第 {#0} 行读出来才停下。{#1}', run.line!, run.error!))
        : verdict === 'wrong' ? (run.stopped === 'wild' ? T('运行到第 {#0} 行就崩溃了：{#1}', run.line!, run.error!) : T('程序没有报错，却在第 {#0} 行读错了格子，输出 {#1}。', run.misreadLine ?? 0, outputText(run)))
          : run.mixed ? T('这次有 {#0} 个值放进了不该放的地方，后来碰巧没有用错，输出是 {#1}。', run.mixed, outputText(run)) : T('运行正常，输出 {#0}。', outputText(run));
  return sentences([opening, ending, run.checks && verdict !== 'blocked' ? T('一共核对了 {#0} 次。', run.checks) : '']);
}
function completeMessage(runs: VaRun[]): string {
  const of = (id: VaVersionId) => runs.find((run) => run.id === id)!;
  const [exact, variance, store, , careless] = VA_VERSIONS.map(of);
  const bad = careless.mixed > 0;
  return sentences([
    !variance.blocked && store.needless ? T('这段程序没有错，按型变检查放它通过。写入时核对的一版在运行时把它停下，因为它核对时也弄错了方向。')
      : variance.blocked && bad ? T('这段程序真的有错：按型变检查在编译时就指出来，写入时核对的在放错的那一刻停下，读出时核对的更晚，不核对的一版可能一声不响就给出错的结果。')
      : variance.blocked && !store.blocked ? T('按型变检查不让这段程序通过，可是这一次运行碰巧没有出错。检查器只看类型，不知道运行时会不会真的放错，所以宁可不让过。')
        : variance.blocked ? T('五种规则都不让这段程序通过。')
          : exact.blocked && store.blocked ? T('只有按型变检查认得出这段程序没有错。只认相同太严，都当协变又弄错了方向。')
            : exact.blocked ? T('这段程序没有错。只认相同太严，不让它通过；按型变检查放它通过，而且运行时一次也不用核对。') : store.blocked ? T('这段程序没有错，都当协变的规则却弄错了方向，不让它通过。')
              : T('这段程序五种规则都能通过，结果也一样。'),
  ]);
}

function buildFrames(analysis: Omit<VaAnalysis, 'frames'>): VaFrame[] {
  const { program, table, places, runs, reference, hiddenPlaces } = analysis;
  return [
    { kind: 'classes', message: classesMessage(program) },
    ...table.params.map((item, index): VaFrame => ({ kind: 'position', index, message: positionMessage(item, table) })),
    ...places.map((place, index): VaFrame => ({ kind: 'flow', index, message: sentences([placeMessage(place), hiddenPlaces && index === places.length - 1 ? T('后面还有 {#0} 处，这里不再列出。', hiddenPlaces) : '']) })),
    ...runs.map((run): VaFrame => ({ kind: 'run', version: run.id, message: runMessage(run, reference) })),
    { kind: 'complete', message: completeMessage(runs) },
  ];
}

export function analyzeVariance(source: string): { ok: true; analysis: VaAnalysis } | { ok: false; issue: CompileError['diagnostic'] } {
  try {
    const program = parseVariance(source);
    const table = inferVariance(program.classes);
    const variances = table.rounds.at(-1)!;
    const checks = Object.fromEntries(RULE_SETS.map((rules) => [rules, checkVariance(program, variances, rules)])) as Record<RuleSet, Checked>;
    // A mistake that has nothing to do with subtypes is wrong under every set of rules.
    const plain = checks.variance.issues.find((issue) => issue.basic && RULE_SETS.every((rules) => checks[rules].issues.some((other) => other.basic && other.id === issue.id)));
    if (plain) throw new CompileError({ stage: 'variance', message: plain.message, start: plain.start, end: plain.end });
    const all = placesOf(checks);
    const runs = VA_VERSIONS.map((id) => runVariance(program, checks[RULES_OF[id]], id));
    const analysis = { program, table, checks, places: all.slice(0, VA_PLACE_LIMIT), hiddenPlaces: Math.max(0, all.length - VA_PLACE_LIMIT), runs, reference: runVarianceReference(program) };
    return { ok: true, analysis: { ...analysis, frames: buildFrames(analysis) } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
