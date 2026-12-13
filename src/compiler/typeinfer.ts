import { T, sentences } from '../i18n';
import { CompileError } from './model';
import {
  checkClosures,
  functionOf,
  parseClosures,
  runReference,
  stopText,
  type CExpr,
  type CStmt,
  type ClosureProgram,
  type ReferenceEvent,
  type ReferenceRun,
  type RunStop,
} from './closure';

// Lab 42: type inference (chapter 04, "type analysis and handling"). The closure dialect of lab 41
// has no type annotations; Hindley–Milner inference gives every name a type. Unknown types start as
// type variables, each constraint is solved by unification on a union-find structure with an occurs
// check, a finished `func` is generalized over the type variables that no name around it still
// mentions, and every use of a generalized function instantiates it with fresh type variables.
// `var` is never generalized (it can be assigned again). Three other ways of inferring (no
// generalization, generalizing without looking at the environment, generalizing `var` too) run on
// the same program, and all four are compared with what the reference interpreter of lab 41 does.

export const TYPE_LIMITS = {
  /** Replay events recorded for the inference this page uses. */
  events: 300,
  /** Steps of unification, occurs checks and copying before inference gives up. */
  work: 200000,
  /** Characters of a type shown before it is cut off with “…”. */
  text: 160,
};

/* ------------------------------------------------------------------ types */

export type Type =
  | { tag: 'int' }
  | { tag: 'bool' }
  | { tag: 'fn'; params: Type[]; ret: Type }
  | { tag: 'var'; id: number };
/** A generalized type: the type variables in `vars` may be replaced by any type at each use. */
export interface Scheme {
  vars: number[];
  type: Type;
}
const INT: Type = { tag: 'int' };
const BOOL: Type = { tag: 'bool' };

class TooMuchWork {}

type Failure =
  | { kind: 'mismatch' | 'arity'; expected: Type; actual: Type; deep: boolean }
  | { kind: 'occurs'; var: number; type: Type };

/** Type variables with a union-find structure: a bound variable points at the type it equals. */
class Unifier {
  bound: (Type | null)[] = [];
  work = 0;
  tick() {
    if (++this.work > TYPE_LIMITS.work) throw new TooMuchWork();
  }
  fresh(): Type {
    this.bound.push(null);
    return { tag: 'var', id: this.bound.length - 1 };
  }
  find(t: Type): Type {
    while (t.tag === 'var') {
      const next = this.bound[t.id];
      if (!next) return t;
      t = next;
    }
    return t;
  }
  occurs(id: number, t: Type, seen = new Set<Type>()): boolean {
    this.tick();
    t = this.find(t);
    if (t.tag === 'var') return t.id === id;
    if (t.tag !== 'fn' || seen.has(t)) return false;
    seen.add(t);
    return t.params.some((p) => this.occurs(id, p, seen)) || this.occurs(id, t.ret, seen);
  }
  /** Makes `actual` and `expected` equal, recording each variable it binds; no rollback on failure. */
  unify(actual: Type, expected: Type, bound: number[], depth = 0): Failure | null {
    this.tick();
    const a = this.find(actual);
    const e = this.find(expected);
    if (a === e) return null;
    if (a.tag === 'var' && e.tag === 'var') {
      if (a.id === e.id) return null;
      // The newer variable points at the older one, so names already shown stay in use.
      return a.id > e.id ? this.bind(a.id, e, bound) : this.bind(e.id, a, bound);
    }
    if (a.tag === 'var') return this.bind(a.id, e, bound);
    if (e.tag === 'var') return this.bind(e.id, a, bound);
    if (a.tag !== e.tag) return { kind: 'mismatch', expected: e, actual: a, deep: depth > 0 };
    if (a.tag !== 'fn' || e.tag !== 'fn') return null;
    if (a.params.length !== e.params.length) return { kind: 'arity', expected: e, actual: a, deep: depth > 0 };
    for (let i = 0; i < a.params.length; i++) {
      const failure = this.unify(a.params[i], e.params[i], bound, depth + 1);
      if (failure) return failure;
    }
    return this.unify(a.ret, e.ret, bound, depth + 1);
  }
  private bind(id: number, t: Type, bound: number[]): Failure | null {
    if (t.tag !== 'var' && this.occurs(id, t)) return { kind: 'occurs', var: id, type: t };
    this.bound[id] = t;
    bound.push(id);
    return null;
  }
  /** Unbound type variables in `t`, in the order they appear. */
  free(t: Type, into = new Set<number>(), seen = new Set<Type>()): Set<number> {
    this.tick();
    t = this.find(t);
    if (t.tag === 'var') into.add(t.id);
    else if (t.tag === 'fn' && !seen.has(t)) {
      seen.add(t);
      for (const p of t.params) this.free(p, into, seen);
      this.free(t.ret, into, seen);
    }
    return into;
  }
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
/** Names type variables 'a, 'b, … in the order they are first shown. */
class Namer {
  private names = new Map<number, string>();
  private order: number[] = [];
  name = (id: number) => {
    let name = this.names.get(id);
    if (!name) {
      const k = this.order.length;
      name = `'${LETTERS[k % 26]}${k >= 26 ? Math.floor(k / 26) : ''}`;
      this.names.set(id, name);
      this.order.push(id);
    }
    return name;
  };
  /** Position of an already named variable among the names given so far. */
  rank = (id: number) => this.order.indexOf(id);
  mark = () => this.order.length;
  /** Forgets the names given since `mark`, for texts that were never shown. */
  rollback(mark: number) {
    while (this.order.length > mark) this.names.delete(this.order.pop()!);
  }
}

function typeText(u: Unifier, namer: Namer, t: Type): string {
  let out = '';
  const walk = (t: Type): void => {
    if (out.length > TYPE_LIMITS.text) return;
    t = u.find(t);
    if (t.tag === 'int' || t.tag === 'bool') out += t.tag;
    else if (t.tag === 'var') out += namer.name(t.id);
    else {
      out += '(';
      t.params.forEach((p, i) => {
        if (i) out += ', ';
        walk(p);
      });
      out += ') → ';
      walk(t.ret);
    }
  };
  walk(t);
  return out.length > TYPE_LIMITS.text ? `${out.slice(0, TYPE_LIMITS.text)}…` : out;
}
const liveVars = (u: Unifier, s: Scheme) => s.vars.filter((id) => !u.bound[id]);
/** The live variables of `s` in the order their names were given; name the type first. */
const byName = (namer: Namer, ids: number[]) => ids.map((id) => [namer.name(id), id] as const).sort((a, b) => namer.rank(a[1]) - namer.rank(b[1]));
function schemeText(u: Unifier, namer: Namer, s: Scheme): string {
  const body = typeText(u, namer, s.type);
  const vars = byName(namer, liveVars(u, s));
  return vars.length ? `∀${vars.map(([name]) => name).join(' ')}. ${body}` : body;
}

/* -------------------------------------------------------------- inference */

/** mono: never generalize; hm: this page; noenv: generalize every type variable; allvar: generalize var too. */
export type InferMode = 'mono' | 'hm' | 'noenv' | 'allvar';
export const INFER_MODES: InferMode[] = ['mono', 'hm', 'noenv', 'allvar'];
export const modeName = (mode: InferMode) =>
  mode === 'mono' ? T('不泛化') : mode === 'hm' ? T('本页的推断') : mode === 'noenv' ? T('泛化时不看环境') : T('var 也泛化');

export interface TypeIssue {
  line: number;
  message: string;
  kind: 'mismatch' | 'arity' | 'occurs' | 'call' | 'print' | 'limit';
}
export interface TypeCounts {
  unify: number;
  bindings: number;
  instantiate: number;
  generalize: number;
  fresh: number;
}
export interface SnapType {
  var: number;
  text: string;
  /** New or different since the previous event. */
  changed: boolean;
}
type DistributiveOmit<E, K extends PropertyKey> = E extends unknown ? Omit<E, K> : never;
export type TypeEvent = { line: number; fn: number; snapshot: SnapType[] } & (
  | { kind: 'begin'; target: number; params: string[]; ret: string; type: string; recursive: boolean }
  | { kind: 'declare'; var: number; type: string; open: boolean }
  | { kind: 'instantiate'; var: number; scheme: string; from: string[]; to: string[]; type: string }
  | { kind: 'unify'; why: string; expected: string; actual: string; bindings: string[] }
  | { kind: 'generalize'; target: number; type: string; scheme: string; quantified: string[]; kept: { var: string; holders: string[] }[] }
  | { kind: 'defer'; type: string }
  | { kind: 'error'; issue: TypeIssue }
  | { kind: 'done'; deferred: number }
);
type EventBody = DistributiveOmit<TypeEvent, 'line' | 'fn' | 'snapshot'>;

interface InferState {
  u: Unifier;
  namer: Namer;
  mono: (Type | null)[];
  schemes: (Scheme | null)[];
  rets: (Type | null)[];
}
export interface InferRun {
  mode: InferMode;
  issue: TypeIssue | null;
  counts: TypeCounts;
  /** Final type of every variable as text; empty for a name inference stopped before. */
  types: string[];
  /** Variables whose type has a ∀ at the end. */
  polymorphic: number[];
  events: TypeEvent[];
  hidden: number;
  state: InferState;
}

class Fail {
  constructor(public issue: TypeIssue) {}
}

const list = (items: string[]) => items.join(T('、'));

export function inferTypes(program: ClosureProgram, mode: InferMode, record = false): InferRun {
  const { functions, vars, useOf, declOf, lineAt, info } = program;
  const u = new Unifier();
  const namer = new Namer();
  const mono: (Type | null)[] = vars.map(() => null);
  const schemes: (Scheme | null)[] = vars.map(() => null);
  const rets: (Type | null)[] = functions.map(() => null);
  const counts: TypeCounts = { unify: 0, bindings: 0, instantiate: 0, generalize: 0, fresh: 0 };
  const events: TypeEvent[] = [];
  let hidden = 0;
  const visible: number[] = [];
  const deferred: { line: number; type: Type }[] = [];
  let shown = new Map<number, string>();
  let current = 0;
  let line = 1;

  const text = (t: Type) => typeText(u, namer, t);
  const varText = (v: number) => (schemes[v] ? schemeText(u, namer, schemes[v]!) : mono[v] ? text(mono[v]!) : '');
  const live = () => record && events.length < TYPE_LIMITS.events;
  const emit = (at: number, body: EventBody, force = false) => {
    if (!record) return;
    if (!force && events.length >= TYPE_LIMITS.events) {
      hidden++;
      return;
    }
    const snapshot = visible.map((v) => {
      const t = varText(v);
      return { var: v, text: t, changed: shown.get(v) !== t };
    });
    shown = new Map(snapshot.map((s) => [s.var, s.text]));
    events.push({ line: at, fn: current, snapshot, ...body } as TypeEvent);
  };
  const fail = (issue: TypeIssue): never => {
    emit(issue.line, { kind: 'error', issue }, true);
    throw new Fail(issue);
  };
  const fresh = () => {
    counts.fresh++;
    return u.fresh();
  };

  /** Requires `actual` to equal `expected`; `why` names the place, as in “+ 的左操作数”. */
  const need = (actual: Type, expected: Type, why: string) => {
    counts.unify++;
    const mark = namer.mark();
    const want = text(expected);
    const have = text(actual);
    const bound: number[] = [];
    const failure = u.unify(actual, expected, bound);
    counts.bindings += bound.length;
    if (failure) {
      if (failure.kind === 'occurs')
        fail({
          kind: 'occurs', line,
          message: T(
            '第 {#0} 行，{#1}：要让 {#2} 等于 {#3}，可 {#3} 里面又有 {#2}，这样的类型会无穷无尽地套下去（出现检查失败）。',
            line, why, namer.name(failure.var), text(failure.type),
          ),
        });
      else
        fail({
          kind: failure.kind, line,
          message: sentences([
            T('第 {#0} 行，{#1}：要求 {#2}，这里是 {#3}。', line, why, want, have),
            failure.kind === 'arity'
              ? failure.deep
                ? T('其中 {#0} 和 {#1} 的形参个数不同。', text(failure.expected), text(failure.actual))
                : T('两边的形参个数不同。')
              : failure.deep && T('具体是 {#0} 和 {#1} 对不上。', text(failure.expected), text(failure.actual)),
          ]),
        });
    }
    if (bound.length && live())
      emit(line, { kind: 'unify', why, expected: want, actual: have, bindings: bound.map((id) => `${namer.name(id)} = ${text(u.bound[id]!)}`) });
    else {
      if (bound.length) emit(line, { kind: 'unify', why, expected: want, actual: have, bindings: [] });
      namer.rollback(mark);
    }
  };

  const envFree = (env: number[]) => {
    const out = new Set<number>();
    for (const v of env) {
      const s = schemes[v];
      if (s) {
        const own = new Set(liveVars(u, s));
        for (const id of u.free(s.type)) if (!own.has(id)) out.add(id);
      } else if (mono[v]) u.free(mono[v]!, out);
    }
    return out;
  };
  /** The type variables of `t` that may be generalized when the names in `env` are around. */
  const quantify = (t: Type, env: number[]) => {
    const around = mode === 'noenv' ? new Set<number>() : envFree(env);
    const all = [...u.free(t)];
    return { quantified: all.filter((id) => !around.has(id)), kept: all.filter((id) => around.has(id)) };
  };

  const instantiate = (v: number): Type => {
    const s = schemes[v]!;
    const vs = liveVars(u, s);
    if (!vs.length) return s.type;
    counts.instantiate++;
    const map = new Map<number, Type>(vs.map((id) => [id, fresh()]));
    const memo = new Map<Type, Type>();
    const copy = (t: Type): Type => {
      u.tick();
      t = u.find(t);
      if (t.tag === 'var') return map.get(t.id) ?? t;
      if (t.tag !== 'fn') return t;
      let c = memo.get(t);
      if (!c) {
        c = { tag: 'fn', params: t.params.map(copy), ret: copy(t.ret) };
        memo.set(t, c);
      }
      return c;
    };
    const type = copy(s.type);
    if (live()) {
      const scheme = schemeText(u, namer, s);
      const order = byName(namer, vs);
      emit(line, {
        kind: 'instantiate', var: v, scheme,
        from: order.map(([name]) => name), to: order.map(([, id]) => text(map.get(id)!)), type: text(type),
      });
    }
    else emit(line, { kind: 'instantiate', var: v, scheme: '', from: [], to: [], type: '' });
    return type;
  };

  const shortSource = (e: CExpr) => {
    const raw = program.source.slice(e.start, e.end).replace(/\s+/g, ' ');
    return raw.length > 24 ? `${raw.slice(0, 23)}…` : raw;
  };
  const expr = (e: CExpr): Type => {
    line = lineAt(e.start);
    switch (e.kind) {
      case 'literal':
        return typeof e.value === 'number' ? INT : BOOL;
      case 'name': {
        const v = useOf.get(e.id)!.var;
        return schemes[v] ? instantiate(v) : mono[v]!;
      }
      case 'neg': {
        const operand = expr(e.operand);
        line = lineAt(e.start);
        need(operand, INT, T('取负的操作数'));
        return INT;
      }
      case 'binary': {
        const left = expr(e.left);
        const right = expr(e.right);
        line = lineAt(e.start);
        if (e.operator === '==' || e.operator === '!=') {
          need(right, left, T('{#0} 的右边要和左边是同一种类型', e.operator));
          return BOOL;
        }
        need(left, INT, T('{#0} 的左操作数', e.operator));
        need(right, INT, T('{#0} 的右操作数', e.operator));
        return ['<', '<=', '>', '>='].includes(e.operator) ? BOOL : INT;
      }
      case 'call': {
        const callee = expr(e.callee);
        const args = e.args.map(expr);
        line = lineAt(e.start);
        const name = shortSource(e.callee);
        const f = u.find(callee);
        if (f.tag === 'var') {
          const ret = fresh();
          need(callee, { tag: 'fn', params: args, ret }, T('调用 {#0} 时', name));
          return ret;
        }
        if (f.tag !== 'fn')
          return fail({ kind: 'call', line, message: T('第 {#0} 行，{#1} 的类型是 {#2}，不能当函数调用。', line, name, text(f)) });
        if (f.params.length !== args.length)
          return fail({
            kind: 'arity', line,
            message: T('第 {#0} 行，调用 {#1}：它的类型是 {#2}，要 {#3} 个实参，这里给了 {#4} 个。', line, name, text(f), f.params.length, args.length),
          });
        args.forEach((arg, i) => need(arg, f.params[i], T('调用 {#0} 的第 {#1} 个实参', name, i + 1)));
        return f.ret;
      }
    }
  };

  const block = (body: CStmt[], ret: Type | null) => {
    const mark = visible.length;
    for (const s of body) stmt(s, ret);
    visible.length = mark;
  };
  const stmt = (s: CStmt, ret: Type | null): void => {
    line = lineAt(s.start);
    switch (s.kind) {
      case 'var': {
        const t = expr(s.value);
        line = lineAt(s.start);
        const v = declOf.get(s.id)!;
        mono[v] = t;
        if (mode === 'allvar') {
          const { quantified } = quantify(t, visible);
          if (quantified.length) {
            schemes[v] = { vars: quantified, type: t };
            counts.generalize++;
          }
        }
        visible.push(v);
        if (live()) emit(line, { kind: 'declare', var: v, type: varText(v), open: u.free(t).size > 0 });
        else emit(line, { kind: 'declare', var: v, type: '', open: false });
        return;
      }
      case 'func': {
        const g = functions[s.fn];
        const v = declOf.get(s.id)!;
        const env = visible.slice();
        const params = g.params.map(() => fresh());
        const result = fresh();
        const type: Type = { tag: 'fn', params, ret: result };
        mono[v] = type;
        rets[g.id] = result;
        visible.push(v);
        const mark = visible.length;
        info[g.id].params.forEach((p, i) => {
          mono[p] = params[i];
          visible.push(p);
        });
        const outer = current;
        current = g.id;
        const inside = (f: number) => {
          for (; f > 0; f = functions[f].parent) if (f === g.id) return true;
          return false;
        };
        const recursive = program.uses.some((use) => use.var === v && inside(use.fn));
        if (live())
          emit(line, {
            kind: 'begin', target: g.id, params: g.params.map((p, i) => `${p.name} : ${text(params[i])}`),
            ret: text(result), type: text(type), recursive,
          });
        else emit(line, { kind: 'begin', target: g.id, params: [], ret: '', type: '', recursive });
        block(g.body, result);
        visible.length = mark;
        line = lineAt(g.head.start);
        if (mode !== 'mono') {
          const { quantified, kept } = quantify(type, env);
          if (quantified.length) {
            schemes[v] = { vars: quantified, type };
            counts.generalize++;
          }
          const holders = (id: number) =>
            env.filter((w) => (schemes[w] ? envFree([w]).has(id) : mono[w] && u.free(mono[w]!).has(id))).map((w) => vars[w].name);
          if (live()) {
            const shownType = text(type);
            emit(line, {
              kind: 'generalize', target: g.id, type: shownType, scheme: varText(v),
              quantified: byName(namer, quantified).map(([name]) => name),
              kept: byName(namer, kept).map(([name, id]) => ({ var: name, holders: holders(id) })),
            });
          }
          else emit(line, { kind: 'generalize', target: g.id, type: '', scheme: '', quantified: [], kept: [] });
        }
        current = outer;
        return;
      }
      case 'assign': {
        const t = expr(s.value);
        line = lineAt(s.start);
        const v = useOf.get(s.id)!.var;
        need(t, schemes[v] ? instantiate(v) : mono[v]!, T('给 {#0} 赋值', s.name));
        return;
      }
      case 'print': {
        const t = expr(s.value);
        line = lineAt(s.start);
        const r = u.find(t);
        if (r.tag === 'fn')
          fail({ kind: 'print', line, message: T('第 {#0} 行，print 的值是函数，类型是 {#1}；print 只能输出整数和真假值。', line, text(r)) });
        if (r.tag === 'var') {
          deferred.push({ line, type: t });
          emit(line, { kind: 'defer', type: live() ? text(r) : '' });
        }
        return;
      }
      case 'return': {
        const t = expr(s.value);
        line = lineAt(s.start);
        need(t, ret!, T('{#0} 的返回值', functions[current].name));
        return;
      }
      case 'call':
        expr(s.value);
        return;
      case 'if': {
        const t = expr(s.condition);
        line = lineAt(s.start);
        need(t, BOOL, T('if 语句的条件'));
        block(s.then, ret);
        if (s.otherwise) block(s.otherwise, ret);
        return;
      }
      case 'while': {
        const t = expr(s.condition);
        line = lineAt(s.start);
        need(t, BOOL, T('while 循环的条件'));
        block(s.body, ret);
        return;
      }
      case 'block':
        block(s.body, ret);
    }
  };

  let issue: TypeIssue | null = null;
  try {
    for (const s of functions[0].body) stmt(s, null);
    for (const d of deferred) {
      line = d.line;
      const r = u.find(d.type);
      if (r.tag === 'fn')
        fail({ kind: 'print', line, message: T('第 {#0} 行，print 的值是函数，类型是 {#1}；print 只能输出整数和真假值。', line, text(r)) });
      if (r.tag === 'var')
        fail({ kind: 'print', line, message: T('第 {#0} 行，print 的值到最后还是 {#1}，不能确定是整数还是真假值；本页不接受。', line, text(r)) });
    }
    emit(line, { kind: 'done', deferred: deferred.length }, true);
  } catch (signal) {
    if (signal instanceof Fail) issue = signal.issue;
    else if (signal instanceof TooMuchWork) {
      issue = { kind: 'limit', line, message: T('第 {#0} 行，类型推断的工作量超过 {#1} 步，停止；类型可能大得离谱。', line, TYPE_LIMITS.work) };
      // Showing the types could be as much work again; leave the snapshot empty.
      visible.length = 0;
      emit(line, { kind: 'error', issue }, true);
    } else throw signal;
  }
  const types = issue?.kind === 'limit' ? vars.map(() => '') : vars.map((v) => varText(v.id));
  const polymorphic = vars.filter((v) => schemes[v.id] && liveVars(u, schemes[v.id]!).length).map((v) => v.id);
  return { mode, issue, counts, types, polymorphic, events, hidden, state: { u, namer, mono, schemes, rets } };
}

/* ------------------------------------------------- runtime and comparison */

/** A runtime error that a type checker is meant to rule out (not division by zero or overflow). */
export const isRuntimeTypeError = (stop: RunStop) =>
  stop.kind === 'error' && stop.message !== T('整数除法的除数不能为 0。') && stop.message !== T('计算结果超出安全整数范围。');

export interface TypeAudit {
  /** Values bound, read or returned, each compared with its inferred type. */
  values: number;
  /** Checks on a value's kind that the interpreter made at run time. */
  checks: number;
  violations: string[];
}

function runAndAudit(program: ClosureProgram, hm: InferRun): { reference: ReferenceRun; audit: TypeAudit } {
  const { u, namer, mono, schemes, rets } = hm.state;
  const checking = !hm.issue;
  const audit: TypeAudit = { values: 0, checks: 0, violations: [] };
  const fnVar = new Map<number, number>();
  for (const v of program.vars) if (v.fnRef !== null) fnVar.set(v.fnRef, v.id);
  const typeOf = (v: number) => schemes[v]?.type ?? mono[v];
  // Whether two types could describe the same function: each is copied with its own fresh variables.
  const compatible = (a: Type, b: Type) => {
    const scratch = new Unifier();
    const copy = (t: Type, names: Map<number, Type>, memo: Map<Type, Type>): Type => {
      t = u.find(t);
      if (t.tag === 'var') {
        if (!names.has(t.id)) names.set(t.id, scratch.fresh());
        return names.get(t.id)!;
      }
      if (t.tag !== 'fn') return t;
      if (!memo.has(t)) memo.set(t, { tag: 'fn', params: t.params.map((p) => copy(p, names, memo)), ret: copy(t.ret, names, memo) });
      return memo.get(t)!;
    };
    try {
      return !scratch.unify(copy(a, new Map(), new Map()), copy(b, new Map(), new Map()), []);
    } catch (error) {
      if (error instanceof TooMuchWork) return true;
      throw error;
    }
  };
  const cache = new Map<string, boolean>();
  const fits = (value: unknown, t: Type | null, key: string) => {
    if (!t) return true;
    const r = u.find(t);
    if (r.tag === 'var') return true;
    if (r.tag === 'int') return typeof value === 'number';
    if (r.tag === 'bool') return typeof value === 'boolean';
    const g = functionOf(value);
    if (g === null || program.functions[g].params.length !== r.params.length) return false;
    const k = `${key}:${g}`;
    if (!cache.has(k)) cache.set(k, compatible(r, typeOf(fnVar.get(g)!)!));
    return cache.get(k)!;
  };
  const shown = (value: unknown) => {
    const g = functionOf(value);
    return g === null ? String(value) : T('函数 {#0}', program.functions[g].name);
  };
  const report = (message: string) => {
    if (audit.violations.length < 20 && !audit.violations.includes(message)) audit.violations.push(message);
  };
  const observe = (event: ReferenceEvent) => {
    if (event.kind === 'check') {
      audit.checks++;
      return;
    }
    if (!checking) return;
    audit.values++;
    if (event.kind === 'return') {
      if (!fits(event.value, rets[event.fn], `r${event.fn}`))
        report(T('第 {#0} 行，{#1} 返回了 {#2}，推断的返回值类型却是 {#3}。', event.line, program.functions[event.fn].name, shown(event.value), typeText(u, namer, rets[event.fn]!)));
    } else if (!fits(event.value, typeOf(event.var), `v${event.var}`))
      report(T('第 {#0} 行，{#1} 的值是 {#2}，推断的类型却是 {#3}。', event.line, program.vars[event.var].name, shown(event.value), typeText(u, namer, typeOf(event.var)!)));
  };
  return { reference: runReference(program, observe), audit };
}

/** caught: rejected, and the run hits a type error; conservative: rejected, the run ends without one;
 *  unknown: rejected, the run stops for another reason; missed: accepted, the run hits a type error. */
export type TypeVerdict = 'caught' | 'conservative' | 'unknown' | 'missed' | 'passed';
export function verdictOf(run: InferRun, stop: RunStop): TypeVerdict {
  const typeError = isRuntimeTypeError(stop);
  if (run.issue) return typeError ? 'caught' : stop.kind === 'done' ? 'conservative' : 'unknown';
  return typeError ? 'missed' : 'passed';
}
export const verdictText = (verdict: TypeVerdict) =>
  verdict === 'caught'
    ? T('提前发现')
    : verdict === 'conservative'
      ? T('拒绝，运行没出错')
      : verdict === 'unknown'
        ? T('拒绝，没法对照')
        : verdict === 'missed'
          ? T('漏掉')
          : T('通过');

/* ------------------------------------------------------------ presentation */

export type TypeFrame =
  | { kind: 'event'; index: number; event: TypeEvent; message: string }
  | { kind: 'types'; message: string }
  | { kind: 'compare'; message: string };

function eventMessage(program: ClosureProgram, event: TypeEvent): string {
  const { functions, vars } = program;
  switch (event.kind) {
    case 'begin': {
      const name = functions[event.target].name;
      return sentences([
        T('开始推断 {#0}。', name),
        event.params.length
          ? T('还不知道形参是什么类型，各给一个新的类型变量：{#0}。', list(event.params))
          : T('它没有形参。'),
        T('返回值也先记作新的类型变量 {#0}，{#1} 暂时的类型就是 {#2}。', event.ret, name, event.type),
        event.recursive && T('函数体里递归调用 {#0} 时，用的就是这个还没泛化的类型。', name),
      ]);
    }
    case 'declare':
      return sentences([
        T('第 {#0} 行声明 {#1}，它的类型就是右边的值的类型：{#2}。', event.line, vars[event.var].name, event.type),
        event.open && T('里面还有没定下来的类型变量；var 不泛化，以后每次用到 {#0} 都是同一个类型。', vars[event.var].name),
      ]);
    case 'instantiate':
      return T('用到 {#0}，它的类型是 {#1}。实例化：把 {#2} 换成新的类型变量 {#3}，这一处用的是 {#4}。', vars[event.var].name, event.scheme, list(event.from), list(event.to), event.type);
    case 'unify':
      return T('第 {#0} 行，{#1}：要求 {#2}，这里是 {#3}。合一，让两边相同：{#4}。', event.line, event.why, event.expected, event.actual, list(event.bindings));
    case 'generalize': {
      const name = functions[event.target].name;
      return sentences([
        T('{#0} 的函数体推断完了，类型是 {#1}。', name, event.type),
        event.quantified.length > 0 &&
          T('{#0} 不在外面任何名字的类型里，换成什么类型都行，泛化成 {#1}。以后每用到一次 {#2}，都重新实例化一次。', list(event.quantified), event.scheme, name),
        ...event.kept.map((k) => T('{#0} 还在外面的 {#1} 的类型里，不能泛化：{#1} 的类型定下来时，它也跟着定下来。', k.var, list(k.holders))),
        !event.quantified.length && !event.kept.length && T('里面没有类型变量，不用泛化。'),
      ]);
    }
    case 'defer':
      return T('第 {#0} 行 print 的值现在是 {#1}，还不知道是整数、真假值还是函数，先记下来，推断完再查。', event.line, event.type);
    case 'error':
      return sentences([event.issue.message, T('类型推断在这里停下，程序被拒绝。')]);
    case 'done':
      return sentences([
        T('推断完成，没有类型错误。'),
        event.deferred > 0 && T('之前记下的 {#0} 处 print，值都定下来是整数或真假值。', event.deferred),
      ]);
  }
}

export interface TypeInferAnalysis {
  program: ClosureProgram;
  runs: Record<InferMode, InferRun>;
  reference: ReferenceRun;
  audit: TypeAudit;
  verdicts: Record<InferMode, TypeVerdict>;
  frames: TypeFrame[];
  summary: { functions: number; polymorphic: number; unify: number; issueLine: number };
}

function typesMessage(analysis: Omit<TypeInferAnalysis, 'frames' | 'summary'>): string {
  const hm = analysis.runs.hm;
  const names = hm.polymorphic.map((v) => analysis.program.vars[v].name);
  if (hm.issue)
    return sentences([
      T('程序有类型错误，推断在第 {#0} 行停下。', hm.issue.line),
      T('下表是停下时已经推断出的类型，没走到的名字留空。'),
    ]);
  return sentences([
    T('每个名字推断出的类型如下。'),
    names.length
      ? T('{#0} 泛化成了带 ∀ 的类型，每次用到都可以换成不同的类型，这叫参数多态（Parametric polymorphism）。', list(names))
      : T('没有函数泛化成带 ∀ 的类型。'),
    T('整个过程合一 {#0} 次，实例化 {#1} 次，泛化 {#2} 次。', hm.counts.unify, hm.counts.instantiate, hm.counts.generalize),
  ]);
}

function compareMessage(analysis: Omit<TypeInferAnalysis, 'frames' | 'summary'>): string {
  const { reference, verdicts, audit, runs } = analysis;
  const typeError = isRuntimeTypeError(reference.stop);
  const hm = verdicts.hm;
  return sentences([
    T('同一个程序用四种做法推断类型，再交给实验 41 的参考解释器真的执行一遍，看运行时有没有类型错误。'),
    reference.stop.kind === 'error'
      ? typeError
        ? T('运行时第 {#0} 行出了类型错误：{#1}', reference.stop.line, reference.stop.message)
        : T('运行时第 {#0} 行报错：{#1}', reference.stop.line, reference.stop.message)
      : reference.stop.kind === 'done'
        ? T('运行时：正常结束，没有类型错误。')
        : T('运行时：{#0}。', stopText(reference.stop)),
    hm === 'caught'
      ? T('本页的推断在运行之前就拒绝了这个程序。')
      : hm === 'conservative'
        ? T('本页的推断拒绝了这个程序，这次运行却没出错：推断看的是所有路径和所有可能的值，不看这一次实际走了哪条路。')
        : hm === 'unknown'
          ? T('本页的推断拒绝了这个程序；运行没有正常结束，没法对照。')
          : hm === 'missed'
            ? T('本页的推断通过了，运行时却出了类型错误，说明推断有错误。')
            : T('本页的推断通过了。'),
    !runs.hm.issue &&
      (audit.violations.length
        ? T('执行时核对发现 {#0} 处值和推断的类型不符，说明推断有错误。', audit.violations.length)
        : T('执行时核对了 {#0} 个值，都符合推断的类型；运行时检查值的种类 {#1} 次，一次也不会失败，编译器可以把这些检查省掉。', audit.values, audit.checks)),
    verdicts.mono !== 'passed' && hm === 'passed' && T('不泛化的做法拒绝了这个程序：同一个函数只能有一个类型，用在两种类型上就冲突。'),
    ...(['noenv', 'allvar'] as const).map(
      (mode) => verdicts[mode] === 'missed' && T('{#0}：推断通过了，运行时却出了类型错误，这种做法不可靠。', modeName(mode)),
    ),
  ]);
}

export function analyzeTypeInferenceProgram(source: string): TypeInferAnalysis {
  const program = checkClosures(parseClosures(source));
  const runs = Object.fromEntries(INFER_MODES.map((mode) => [mode, inferTypes(program, mode, mode === 'hm')])) as Record<InferMode, InferRun>;
  const { reference, audit } = runAndAudit(program, runs.hm);
  const verdicts = Object.fromEntries(INFER_MODES.map((mode) => [mode, verdictOf(runs[mode], reference.stop)])) as Record<InferMode, TypeVerdict>;
  const base = { program, runs, reference, audit, verdicts };
  const frames: TypeFrame[] = runs.hm.events.map((event, index) => ({ kind: 'event', index, event, message: eventMessage(program, event) }));
  frames.push({ kind: 'types', message: typesMessage(base) }, { kind: 'compare', message: compareMessage(base) });
  return {
    ...base,
    frames,
    summary: {
      functions: program.functions.length - 1,
      polymorphic: runs.hm.polymorphic.filter((v) => program.vars[v].kind === 'function').length,
      unify: runs.hm.counts.unify,
      issueLine: runs.hm.issue?.line ?? 0,
    },
  };
}

export function analyzeTypeInference(source: string) {
  try {
    return { ok: true as const, analysis: analyzeTypeInferenceProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
