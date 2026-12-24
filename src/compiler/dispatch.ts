import { sentences, T } from '../i18n';
import {
  ANY, BOOL, FLOAT, INT, JL_LIMITS, jlCallText, jlField, jlIsA, jlJoin, jlLibrary, jlMake, jlOperate, jlPrint, jlShow, JlStop, jlTruth, jlTypeOf,
  NOTHING, parseJulia, STRING, type JlExpr, type JlMethod, type JlProgram, type JlSpan, type JlStmt, type JlType, type JlValue, type JlVariable,
} from './julialang';
import { CompileError, type Diagnostic } from './model';

export { JL_LIMITS, jlCallText, type JlMethod, type JlType } from './julialang';

// Lab 66: which method a call runs. The same Julia program runs five times; only the choice of the method differs. The
// rule for "multi" is Julia's own (applicable, then the most specific, otherwise an error) and is compared with Julia
// in the tests. "static" and "single" do what C++ does with plain functions and Java does with methods.

export type JdVersionId = 'static' | 'single' | 'first' | 'multi' | 'cached';
export const JD_VERSIONS: { id: JdVersionId; name: string }[] = [
  { id: 'static', name: T('重载：编译时按声明的类型选') },
  { id: 'single', name: T('单一分派：运行时只看第一个实参') },
  { id: 'first', name: T('多重分派：取第一个合适的') },
  { id: 'multi', name: T('多重分派：取最具体的') },
  { id: 'cached', name: T('多重分派：记住选过的') },
];
/** Calls with types that were looked up before are all alike; two of them are enough. */
export const JD_SHOWN = { calls: 14, known: 2 };

/* ------------------------------------------------------------------- rules */

export const jdApplies = (method: JlMethod, types: JlType[]) => method.types.length === types.length && types.every((type, index) => jlIsA(type, method.types[index]));
const sameTypes = (a: JlType[], b: JlType[]) => a.length === b.length && a.every((type, index) => type === b[index]);
/** Every parameter at least as narrow, and one of them narrower. */
export const jdMoreSpecific = (a: JlType[], b: JlType[]) => a.length === b.length && a.every((type, index) => jlIsA(type, b[index])) && !sameTypes(a, b);
/** The one that is more specific than all the others, if there is one. */
export function jdBest<M extends { types: JlType[] }>(methods: M[]): M | undefined {
  return methods.find((method) => methods.every((other) => other === method || jdMoreSpecific(method.types, other.types)));
}
/** What both signatures accept; undefined when no arguments fit both. */
function overlap(a: JlType[], b: JlType[]): JlType[] | undefined {
  if (a.length !== b.length) return undefined;
  const both = a.map((type, index) => (jlIsA(type, b[index]) ? type : jlIsA(b[index], type) ? b[index] : undefined));
  return both.every((type) => type !== undefined) ? (both as JlType[]) : undefined;
}
export interface JdPair { a: JlMethod; b: JlMethod; both: JlType[] }
/** Pairs of methods between which a call could not be decided, with the signature that would settle it. */
export function jdAmbiguous(methods: JlMethod[]): JdPair[] {
  const pairs: JdPair[] = [];
  methods.forEach((a, index) => methods.slice(index + 1).forEach((b) => {
    const both = overlap(a.types, b.types);
    if (!both || jdMoreSpecific(a.types, b.types) || jdMoreSpecific(b.types, a.types)) return;
    const settled = methods.some((method) => method !== a && method !== b && (sameTypes(method.types, both) || jdMoreSpecific(both, method.types))
      && jdMoreSpecific(method.types, a.types) && jdMoreSpecific(method.types, b.types));
    if (!settled) pairs.push({ a, b, both });
  }));
  return pairs;
}
/** The most specific first; among the others the order of the program. */
export function jdSorted(methods: JlMethod[]): JlMethod[] {
  const rest = [...methods];
  const sorted: JlMethod[] = [];
  while (rest.length) {
    const at = rest.findIndex((method) => !rest.some((other) => jdMoreSpecific(other.types, method.types)));
    sorted.push(...rest.splice(at, 1));
  }
  return sorted;
}

/* ------------------------------------------------- choices before the run */

type Site = Extract<JlExpr, { kind: 'call' | 'operator' }>;
export interface JdFixed {
  /** The declared types of the arguments. */
  types: JlType[];
  /** static: this method always runs. single: the method the first argument decides about must have these other types. */
  method: JlMethod;
}
interface Plan { sites: Map<JlExpr, JdFixed>; problem?: { message: string; at: JlSpan } }

const inside = (stmts: JlStmt[]): JlStmt[] => stmts.flatMap((stmt) => (stmt.kind === 'if' ? [stmt, ...inside(stmt.then), ...inside(stmt.otherwise ?? [])] : stmt.kind === 'while' ? [stmt, ...inside(stmt.body)] : [stmt]));
/** The expressions whose value a function can return. */
function results(stmts: JlStmt[], last: boolean): (JlExpr | undefined)[] {
  return stmts.flatMap((stmt, index): (JlExpr | undefined)[] => {
    const tail = last && index === stmts.length - 1;
    if (stmt.kind === 'return') return [stmt.value];
    if (stmt.kind === 'if') return [...results(stmt.then, tail), ...results(stmt.otherwise ?? [], tail), ...(tail && (!stmt.otherwise?.length || !stmt.then.length) ? [undefined] : [])];
    if (stmt.kind === 'while') return [...results(stmt.body, false), ...(tail ? [undefined] : [])];
    return tail ? [stmt.value] : [];
  });
}

/**
 * What a compiler with declared types would decide: parameters have the type written there, a variable the nearest type
 * above everything assigned to it, a call the nearest type above what the chosen method returns.
 */
function plan(program: JlProgram, single: boolean): Plan {
  const variables = new Map<JlVariable, JlType>();
  const returns = new Map<JlMethod, JlType>();
  const sites = new Map<JlExpr, JdFixed>();
  let first: Plan['problem'];
  let final = false;
  let changed = true;
  const raise = <K>(map: Map<K, JlType>, key: K, type: JlType | undefined) => {
    if (!type) return;
    const before = map.get(key);
    const after = before ? jlJoin(before, type) : type;
    if (after !== before) {
      map.set(key, after);
      changed = true;
    }
  };
  const report = (at: JlSpan, message: string): undefined => {
    if (final) first ??= { at, message };
    return undefined;
  };
  const choose = (site: Site, name: string, types: JlType[]): JlMethod | undefined => {
    const all = program.methods.filter((method) => method.name === name && jdApplies(method, types));
    if (!all.length) return report(site, T('编译就报错：没有能接受 {#0} 的方法。', jlCallText(name, types)));
    let best: JlMethod | undefined;
    if (single && types.length) {
      // Methods that differ only in the first parameter are one method and its versions in subclasses.
      const groups = all.filter((method) => !all.some((other) => sameTypes(other.types.slice(1), method.types.slice(1)) && jdMoreSpecific(other.types, method.types)));
      best = types.length === 1 ? groups[0] : groups.find((method) => groups.every((other) => other === method || jdMoreSpecific(method.types.slice(1), other.types.slice(1))));
    } else {
      best = jdBest(all);
    }
    if (!best) return report(site, T('编译就报错：{#0} 有几个方法都合适，分不出哪个更具体。', jlCallText(name, types)));
    if (final) sites.set(site, { types, method: best });
    return best;
  };
  const typeOf = (expr: JlExpr): JlType | undefined => {
    switch (expr.kind) {
      case 'literal': return jlTypeOf(expr.value);
      case 'name': return expr.variable.type ?? (expr.variable.param ? ANY : variables.get(expr.variable));
      case 'both':
      case 'either': {
        const [left, right] = [typeOf(expr.left), typeOf(expr.right)];
        return left && right && jlJoin(left, right);
      }
      case 'choose': {
        typeOf(expr.condition);
        const [then, otherwise] = [typeOf(expr.then), typeOf(expr.otherwise)];
        return then && otherwise ? jlJoin(then, otherwise) : then ?? otherwise;
      }
      case 'field': return typeOf(expr.object)?.fields.find((field) => field.name === expr.field)?.type ?? ANY;
      case 'isa':
        typeOf(expr.value);
        return BOOL;
      case 'library': {
        const types = expr.args.map(typeOf);
        return { println: NOTHING, string: STRING, typeof: ANY, div: types.includes(FLOAT) ? FLOAT : INT, abs: types[0], sqrt: FLOAT, Float64: FLOAT }[expr.name];
      }
      case 'make':
        expr.args.forEach(typeOf);
        return expr.type;
      case 'operator':
      case 'call': {
        const types = expr.args.map(typeOf);
        if (types.some((type) => !type)) return undefined;
        const given = types as JlType[];
        if (expr.kind === 'operator' && (!program.methods.some((method) => method.name === expr.operator) || given.every((type) => type.builtin && type !== ANY))) return builtinResult(expr.operator, given);
        const method = choose(expr, expr.kind === 'call' ? expr.name : expr.operator, given);
        return method && returns.get(method);
      }
    }
  };
  const walk = (stmts: JlStmt[]) => inside(stmts).forEach((stmt) => {
    if (stmt.kind === 'assign') raise(variables, stmt.variable, typeOf(stmt.value));
    else if (stmt.kind === 'if' || stmt.kind === 'while') typeOf(stmt.condition);
    else if (stmt.value) typeOf(stmt.value);
  });
  const pass = () => {
    for (const method of program.methods) {
      walk(method.body);
      for (const value of results(method.body, true)) raise(returns, method, value ? typeOf(value) : NOTHING);
      if (!method.body.length) raise(returns, method, NOTHING);
    }
    walk(program.tops.flatMap((top) => (top.kind === 'stmt' ? [top.stmt] : [])));
  };
  while (changed) {
    changed = false;
    pass();
  }
  const twice = program.methods.find((method, index) => program.methods.slice(0, index).some((other) => other.name === method.name && sameTypes(other.types, method.types)));
  if (twice) first = { at: twice.head, message: T('编译就报错：{#0} 定义了两次。', jlCallText(twice.name, twice.types)) };
  final = true;
  pass();
  return { sites, problem: first };
}
function builtinResult(operator: string, types: JlType[]): JlType {
  if (['==', '!=', '<', '<=', '>', '>=', '!'].includes(operator)) return BOOL;
  if (types.includes(ANY)) return ANY;
  if (types.includes(FLOAT) || operator === '/') return FLOAT;
  return types.length === 1 ? types[0] === BOOL ? INT : types[0] : types[0] === BOOL && types[1] === BOOL && operator !== '*' ? INT : types[0] === BOOL ? types[1] : types[1] === BOOL ? types[0] : jlJoin(types[0], types[1]);
}

/* --------------------------------------------------------------------- run */

export interface JdRow { method: JlMethod; /** One per argument; empty when the number of arguments differs. */ fits: boolean[]; applies: boolean }
export interface JdCall {
  number: number;
  name: string;
  at: JlSpan;
  args: string[];
  types: JlType[];
  /** The methods the function had at that moment. */
  rows: JdRow[];
  chosen?: JlMethod;
  /** Not chosen: nothing fits, or several do and none is the most specific. */
  tied: JlMethod[];
  /** Whether the same types had been looked up before. */
  known: boolean;
}
export interface JdRun {
  id: JdVersionId;
  output: string[];
  error?: string;
  errorAt?: JlSpan;
  /** Refused by a compiler; nothing ran. */
  refused: boolean;
  limited: boolean;
  /** Calls of functions with methods of the program, and how many of them were decided while running. */
  calls: number;
  decided: number;
  /** Methods looked at while running, and calls answered from what was noted before. */
  looked: number;
  noted: number;
  /** The methods each place of the program ran, in the order they first ran. */
  ran: Map<JlExpr, JlMethod[]>;
  sites: Map<JlExpr, JdFixed>;
  /** Only for "multi". */
  trace: JdCall[];
}
const nothingRan = { calls: 0, decided: 0, looked: 0, noted: 0, trace: [] };

const RETURN = Symbol('return');
class Machine {
  readonly output: string[] = [];
  readonly trace: JdCall[] = [];
  readonly ran = new Map<JlExpr, JlMethod[]>();
  calls = 0;
  decided = 0;
  looked = 0;
  noted = 0;
  private steps = 0;
  private repeated = 0;
  private depth = 0;
  private tables = new Map<string, JlMethod[]>();
  private notes = new Map<string, Map<string, JlMethod>>();
  private globals = new Map<JlVariable, { value: JlValue }>();
  /** Where the current error happened: the innermost place known. */
  at?: JlSpan;
  constructor(private program: JlProgram, private id: JdVersionId, private sites: Map<JlExpr, JdFixed>) {}

  run() {
    for (const top of this.program.tops) {
      if (top.kind === 'method') this.define(top.method);
      else if (top.kind === 'stmt') this.stmt(top.stmt, this.globals);
    }
  }
  private define(method: JlMethod) {
    const table = this.tables.get(method.name) ?? [];
    this.tables.set(method.name, [...table.filter((other) => !sameTypes(other.types, method.types)), method]);
    this.notes.delete(method.name);
  }
  private step(at: JlSpan) {
    if (++this.steps > JL_LIMITS.steps) throw new JlStop(T('执行超过 {#0} 步，已停止。检查循环和递归能不能结束。', JL_LIMITS.steps), true, at);
  }

  /** The method for a call: the only thing that differs between the versions. */
  private choose(site: JlExpr, name: string, args: JlValue[]): JlMethod {
    const table = this.tables.get(name) ?? [];
    const types = args.map(jlTypeOf);
    this.calls++;
    if (!table.length) throw new JlStop(T('{#0} 这时还没有定义。', name));
    if (this.id === 'static') return this.sites.get(site)!.method;
    this.decided++;
    if (this.id === 'single') {
      const { method } = this.sites.get(site)!;
      // Walk up from the class of the first argument to the nearest version of the method.
      for (let type: JlType | undefined = types[0]; type; type = type.parent) {
        const found = this.program.methods.find((other) => other.name === name && other.types[0] === type && sameTypes(other.types.slice(1), method.types.slice(1)));
        if (found) return found;
      }
      return method;
    }
    const key = types.map((type) => type.name).join(',');
    const notes = this.notes.get(name) ?? new Map<string, JlMethod>();
    this.notes.set(name, notes);
    const note = notes.get(key);
    if (this.id === 'cached' && note) {
      this.noted++;
      return note;
    }
    const rows = table.map((method): JdRow => {
      const fits = method.types.length === types.length ? types.map((type, index) => jlIsA(type, method.types[index])) : [];
      return { method, fits, applies: method.types.length === types.length && fits.every(Boolean) };
    });
    const fitting = rows.filter((row) => row.applies).map((row) => row.method);
    const best = this.id === 'first' ? fitting[0] : jdBest(fitting);
    this.looked += this.id === 'first' && best ? table.indexOf(best) + 1 : table.length;
    if (note) this.repeated++;
    if (this.id === 'multi' && this.trace.length < JD_SHOWN.calls && (!note || this.repeated <= JD_SHOWN.known)) {
      this.trace.push({ number: this.calls, name, at: site, args: args.map(jlShow), types, rows, chosen: best, tied: best ? [] : fitting, known: !!note });
    }
    if (!best) {
      const call = jlCallText(name, types);
      throw new JlStop(fitting.length ? T('{#0} 有几个方法都合适，分不出哪个更具体。', call) : T('没有合适的方法：{#0}。', call));
    }
    notes.set(key, best);
    return best;
  }
  private call(site: JlExpr, name: string, args: JlValue[]): JlValue {
    const method = this.choose(site, name, args);
    const before = this.ran.get(site) ?? [];
    if (!before.includes(method)) this.ran.set(site, [...before, method]);
    if (++this.depth > JL_LIMITS.calls) throw new JlStop(T('函数调用超过 {#0} 层，已停止。', JL_LIMITS.calls), true);
    const frame = new Map<JlVariable, { value: JlValue }>(method.params.map((param, index) => [param, { value: args[index] }]));
    const result = this.block(method.body, frame);
    this.depth--;
    return typeof result === 'object' && RETURN in result ? result[RETURN] : result;
  }
  private block(stmts: JlStmt[], frame: Frame): Result {
    let last: Result = undefined;
    for (const stmt of stmts) {
      last = this.stmt(stmt, frame);
      if (typeof last === 'object' && RETURN in last) return last;
    }
    return last;
  }
  private stmt(stmt: JlStmt, frame: Frame): Result {
    this.step(stmt);
    switch (stmt.kind) {
      case 'assign': {
        const value = this.value(stmt.value, frame);
        frame.set(stmt.variable, { value });
        return value;
      }
      case 'if': return this.truth(stmt.condition, frame) ? this.block(stmt.then, frame) : this.block(stmt.otherwise ?? [], frame);
      case 'while':
        while (this.truth(stmt.condition, frame)) {
          this.step(stmt);
          stmt.locals.forEach((variable) => frame.delete(variable));
          const last = this.block(stmt.body, frame);
          if (typeof last === 'object' && RETURN in last) return last;
        }
        return undefined;
      case 'return': return { [RETURN]: stmt.value && this.value(stmt.value, frame) };
      case 'run': return this.value(stmt.value, frame);
    }
  }
  private truth(expr: JlExpr, frame: Frame): boolean {
    const value = this.value(expr, frame);
    return this.placed(expr, () => jlTruth(value));
  }
  /** Notes where an error happened, once. */
  private placed<R>(at: JlSpan, work: () => R): R {
    try {
      return work();
    } catch (error) {
      this.at ??= at;
      throw error;
    }
  }
  private value(expr: JlExpr, frame: Frame): JlValue {
    this.step(expr);
    switch (expr.kind) {
      case 'literal': return expr.value;
      case 'name': {
        const found = frame.get(expr.variable);
        return found ? found.value : this.placed(expr, () => { throw new JlStop(T('{#0} 这时还没有值。', expr.variable.name)); });
      }
      case 'both': return this.truth(expr.left, frame) ? this.value(expr.right, frame) : false;
      case 'either': return this.truth(expr.left, frame) ? true : this.value(expr.right, frame);
      case 'choose': return this.truth(expr.condition, frame) ? this.value(expr.then, frame) : this.value(expr.otherwise, frame);
      case 'field': {
        const object = this.value(expr.object, frame);
        return this.placed(expr, () => jlField(object, expr.field));
      }
      case 'isa': return jlIsA(jlTypeOf(this.value(expr.value, frame)), expr.type);
      default: {
        const args = expr.args.map((arg) => this.value(arg, frame));
        return this.placed(expr, () => {
          if (expr.kind === 'make') return jlMake(expr.type, args);
          if (expr.kind === 'call') return this.call(expr, expr.name, args);
          if (expr.kind === 'operator') {
            const own = args.some((arg) => !jlTypeOf(arg).builtin) && this.tables.has(expr.operator);
            return own ? this.call(expr, expr.operator, args) : jlOperate(expr.operator, args);
          }
          if (expr.name !== 'println') return jlLibrary(expr.name, args);
          if (this.output.length === JL_LIMITS.prints) throw new JlStop(T('输出超过 {#0} 行，已停止。', JL_LIMITS.prints), true);
          this.output.push(args.map(jlPrint).join(''));
          return undefined;
        });
      }
    }
  }
}
type Frame = Map<JlVariable, { value: JlValue }>;
type Result = JlValue | { [RETURN]: JlValue };

export function jdRun(program: JlProgram, id: JdVersionId): JdRun {
  const { sites, problem } = id === 'static' || id === 'single' ? plan(program, id === 'single') : { sites: new Map<JlExpr, JdFixed>(), problem: undefined };
  if (problem) return { ...nothingRan, id, output: [], error: problem.message, errorAt: problem.at, refused: true, limited: false, ran: new Map(), sites };
  const machine = new Machine(program, id, sites);
  let stopped: JlStop | undefined;
  try {
    machine.run();
  } catch (error) {
    if (!(error instanceof JlStop)) throw error;
    stopped = error;
  }
  const { output, calls, decided, looked, noted, ran, trace, at } = machine;
  return { id, output, error: stopped?.message, errorAt: stopped && (at ?? stopped.at), refused: false, limited: stopped?.limited ?? false, calls, decided, looked, noted, ran, sites, trace };
}

/* ---------------------------------------------------------------- analysis */

export interface JdFunction { name: string; methods: JlMethod[]; ambiguous: JdPair[] }
export type JdVerdict = 'same' | 'different' | 'refused' | 'limited';
export type JdFrame = { message: string } & (
  | { kind: 'types' }
  | { kind: 'methods' }
  | { kind: 'call'; call: JdCall }
  | { kind: 'complete' }
);
export interface JdAnalysis {
  source: string;
  program: JlProgram;
  /** The methods left at the end of the program, by function. */
  functions: JdFunction[];
  runs: JdRun[];
  frames: JdFrame[];
}
export type JdResult = { ok: true; analysis: JdAnalysis } | { ok: false; issue: Diagnostic };
const sameEnd = (a: JdRun, b: JdRun) => a.output.length === b.output.length && a.output.every((line, index) => line === b.output[index]) && a.error === b.error;
export function jdVerdict(analysis: JdAnalysis, run: JdRun): JdVerdict {
  if (run.refused) return 'refused';
  if (run.limited) return 'limited';
  return sameEnd(run, analysis.runs.find((item) => item.id === 'multi')!) ? 'same' : 'different';
}
export const jdMark = (method: JlMethod) => `(${method.id})`;
const marks = (methods: JlMethod[]) => methods.map(jdMark).join(T('、'));
const tuple = (types: JlType[]) => `(${types.map((type) => type.name).join(', ')})`;
export const jdHead = (program: JlProgram, method: JlMethod) => program.source.slice(method.head.start, method.head.end).replace(/\s+/g, ' ');

/** The calls a rule had to decide, in the order of the program. */
export function jdPlaces({ program }: JdAnalysis, run: JdRun): { line: number; text: string; known?: JlType[]; ran: JlMethod[] }[] {
  return [...new Set([...run.sites.keys(), ...run.ran.keys()])].sort((a, b) => a.start - b.start || b.end - a.end).map((site) => ({
    line: program.source.slice(0, site.start).split('\n').length, text: program.source.slice(site.start, site.end), known: run.sites.get(site)?.types, ran: run.ran.get(site) ?? [],
  }));
}

function callMessage(call: JdCall): string {
  const fitting = call.rows.filter((row) => row.applies).map((row) => row.method);
  const parts = [
    call.types.length ? T('调用 {#0}，实参的类型是 {#1}。', `${call.name}(${call.args.join(', ')})`, tuple(call.types)) : T('调用 {#0}，没有实参。', `${call.name}()`),
    fitting.length ? T('合适的方法：{#0}。', marks(fitting)) : T('没有一个方法合适，程序报错。'),
  ];
  if (fitting.length > 1) {
    parts.push(call.chosen ? T('其中 {#0} 的每个参数都不比别的宽，它最具体，就执行它。', jdMark(call.chosen)) : T('它们之间分不出哪个更具体，程序报错。'));
  } else if (call.chosen) {
    parts.push(T('只有一个，就执行它。'));
  }
  if (call.known && call.chosen) parts.push(T('同样的类型以前查过，记住结果的一种不用再查。'));
  return sentences(parts);
}
function finalMessage(analysis: JdAnalysis): string {
  const runs = new Map(analysis.runs.map((run) => [run.id, run]));
  const [multi, cached] = [runs.get('multi')!, runs.get('cached')!];
  const differ = (id: JdVersionId) => jdVerdict(analysis, runs.get(id)!);
  const parts = [multi.error ? T('Julia 的程序在这里停下：{#0}', multi.error) : T('Julia 的输出是 {#0}。', multi.output.length ? multi.output.join(T('、')) : T('（没有输出）'))];
  const say: Record<'static' | 'single' | 'first', [string, string]> = {
    static: [T('重载在编译时就定下来，只看声明的类型，结果不同。'), T('按重载的规则，编译就通不过。')],
    single: [T('单一分派只看第一个实参的实际类型，结果不同。'), T('按单一分派的规则，编译就通不过。')],
    first: [T('取第一个合适的方法，结果跟着书写的顺序变，和 Julia 不同。'), ''],
  };
  for (const id of ['static', 'single', 'first'] as const) {
    const verdict = differ(id);
    if (verdict === 'different') parts.push(say[id][0]);
    if (verdict === 'refused') parts.push(say[id][1]);
  }
  if (parts.length === 1 && !multi.limited) parts.push(T('五种规则在这个程序里选出的方法结果相同。'));
  if (multi.decided) parts.push(T('运行时看过的方法：每次都查是 {#0} 个，记住结果是 {#1} 个。', multi.looked, cached.looked));
  return sentences(parts);
}

export function analyzeDispatch(source: string): JdResult {
  try {
    const program = parseJulia(source, 'dispatch');
    const last = new Map<string, JlMethod[]>();
    for (const method of program.methods) last.set(method.name, [...(last.get(method.name) ?? []).filter((other) => !sameTypes(other.types, method.types)), method]);
    const functions = [...last].map(([name, methods]) => ({ name, methods, ambiguous: jdAmbiguous(methods) }));
    const runs = JD_VERSIONS.map(({ id }) => jdRun(program, id));
    const analysis: JdAnalysis = { source, program, functions, runs, frames: [] };
    const tied = functions.flatMap((item) => item.ambiguous);
    const abstract = program.types.filter((type) => type.abstract).length;
    analysis.frames = [
      { kind: 'types', message: sentences([
        T('每个值都有一个具体类型，每个类型都有一个上级，最上面是 Any。'),
        program.types.length ? T('程序自己定义的：抽象类型 {#0} 个，结构体 {#1} 个。', abstract, program.types.length - abstract) : T('程序没有定义自己的类型，只用内置的。'),
      ]) },
      ...(functions.length ? [{ kind: 'methods' as const, message: sentences([
        T('同名的方法合成一个函数。这个程序：函数 {#0} 个，方法 {#1} 个。', functions.length, functions.reduce((sum, item) => sum + item.methods.length, 0)),
        tied.length ? T('有的调用会分不出用哪个方法：{#0}。', tied.map(({ a, b }) => T('{#0} 和 {#1}', jdMark(a), jdMark(b))).join(T('、'))) : T('任何一次调用都能分出最具体的方法。'),
      ]) }] : []),
      ...runs.find((run) => run.id === 'multi')!.trace.map((call): JdFrame => ({ kind: 'call', call, message: callMessage(call) })),
      { kind: 'complete', message: finalMessage(analysis) },
    ];
    return { ok: true, analysis };
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return { ok: false, issue: error.diagnostic };
  }
}
