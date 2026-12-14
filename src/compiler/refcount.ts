import { sentences, T } from '../i18n';
import { CompileError, type Value } from './model';
import { evaluateBinary } from './operations';
import {
  GLOBAL_ESCAPE,
  RUN_DEPTH,
  RUN_OBJECTS,
  RUN_STATEMENTS,
  analyzeEscape,
  checkObjects,
  exprText,
  parseObjects,
  returns,
  type EscapeState,
  type ObjectProgram,
  type OExpr,
  type OStmt,
  type VarInfo,
} from './escape';

// Lab 44: reference counting inserted by the compiler. The object dialect of lab 34 is lowered to a
// small instruction list per statement, and the compiler inserts +1 (retain) and −1 (release) the
// plain way: every reference read is counted, every value used up, overwritten or going out of scope
// is released. Three rewrites then remove counts: matching pairs with nothing in between that could
// release anything, borrowing (a variable already holds the object, so a short use needs no count;
// parameters the callee never reassigns are borrowed from the caller), and moving a variable's own
// count on its last use. A fifth version borrows too much on purpose. Every version runs on an
// interpreter with real counts that stops on a use of a reclaimed object and checks for leaks at the
// end; a run without any counting gives the expected output.

export type RcVersion = 'naive' | 'pairs' | 'borrow' | 'move' | 'unsafe';
export const RC_VERSIONS: RcVersion[] = ['naive', 'pairs', 'borrow', 'move', 'unsafe'];
/** Each safe version keeps every rewrite of the one before it. */
export const RC_LADDER: RcVersion[] = ['naive', 'pairs', 'borrow', 'move'];
/** Replay events kept for the plain version. */
export const MAX_EVENTS = 40;
/** Live objects shown per replay step. */
export const MAX_SNAPSHOT = 12;
const MAX_TEXT = 26;

interface Options {
  pairs: boolean;
  borrow: boolean;
  move: boolean;
  /** Also borrow values read from globals and fields, with nothing keeping them alive. */
  unsafe: boolean;
}
const OPTIONS: Record<RcVersion, Options> = {
  naive: { pairs: false, borrow: false, move: false, unsafe: false },
  pairs: { pairs: true, borrow: false, move: false, unsafe: false },
  borrow: { pairs: true, borrow: true, move: false, unsafe: false },
  move: { pairs: true, borrow: true, move: true, unsafe: false },
  unsafe: { pairs: true, borrow: true, move: false, unsafe: true },
};

/* ------------------------------------------------------------ lowering */

/**
 * copy: +1 because the value is stored somewhere (variable, field, new, return value, owned parameter).
 * hold: +1 to keep a value alive while it is used (base of a field access, argument of a borrowed parameter).
 * done: −1 for a held value that has been used. old: −1 for the value a store overwrites.
 * scope: −1 for a local going out of scope. param: −1 for an owned parameter when the function returns.
 * drop: −1 for a call result nobody uses. global: −1 for a global when the program ends.
 */
export type RcRole = 'copy' | 'hold' | 'done' | 'old' | 'scope' | 'param' | 'drop' | 'global';
export interface RcOp {
  /** The same operation keeps its key in every version, so versions can be compared. */
  key: string;
  retain: boolean;
  role: RcRole;
  text: string;
  line: number;
  /** A hold or done for an argument: the count only covers the call. */
  call?: boolean;
  /** A copy handed to an owned parameter. */
  to?: { fn: string; param: string };
  /** A copy handed to the caller as the return value. */
  ret?: boolean;
}
interface Context {
  call?: boolean;
  to?: { fn: string; param: string };
  ret?: boolean;
}

type Temp = number;
type Instr =
  | { op: 'const'; dst: Temp; value: Value | null }
  | { op: 'load'; dst: Temp; var: number; take: boolean }
  | { op: 'get'; dst: Temp; obj: Temp; field: number; name: string }
  | { op: 'new'; dst: Temp; cls: number; site: number; args: Temp[]; line: number }
  | { op: 'call'; dst: Temp; fn: number; args: Temp[] }
  | { op: 'bin'; dst: Temp; operator: string; left: Temp; right: Temp }
  | { op: 'neg'; dst: Temp; operand: Temp }
  | { op: 'store'; var: number; src: Temp }
  | { op: 'put'; obj: Temp; field: number; name: string; src: Temp }
  | { op: 'print'; src: Temp }
  | { op: 'retain'; rc: RcOp; src: Temp }
  | { op: 'release'; rc: RcOp; src: Temp }
  /** Releases what a variable holds: its old value before a store, or its value as it goes out of scope. */
  | { op: 'releaseVar'; rc: RcOp; var: number; unset: boolean }
  | { op: 'releaseField'; rc: RcOp; obj: Temp; field: number; name: string };

type LStmt =
  | { kind: 'code'; line: number; code: Instr[]; counted: boolean }
  | { kind: 'if'; line: number; cond: Instr[]; test: Temp; then: LStmt[]; otherwise: LStmt[] }
  | { kind: 'while'; line: number; cond: Instr[]; test: Temp; body: LStmt[] }
  | { kind: 'return'; line: number; code: Instr[]; value: Temp };

interface LFunction {
  fn: number;
  body: LStmt[];
  temps: number;
}
export interface RcMove {
  key: string;
  var: number;
  line: number;
}
export interface RcPair {
  retain: RcOp;
  release: RcOp;
}
export interface Lowered {
  version: RcVersion;
  functions: LFunction[];
  /** Releases of the reference globals when main has returned. */
  ends: Instr[];
  /** Every count still in the code, in program order. */
  ops: RcOp[];
  pairs: RcPair[];
  moves: RcMove[];
  /** Per function and parameter: owned (true), borrowed (false), or null for int / bool. */
  owned: (boolean | null)[][];
}

const short = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text);

/** Parameters each function assigns to: they cannot be borrowed. */
export function reassignedParams(program: ObjectProgram): Map<number, number> {
  const lines = new Map<number, number>();
  const visit = (s: OStmt) => {
    if (s.kind === 'assign') {
      const target = program.refs.get(s.id)!;
      if (target.kind === 'param' && !lines.has(target.id)) lines.set(target.id, program.lineOf(s.start));
    } else if (s.kind === 'block') s.body.forEach(visit);
    else if (s.kind === 'if') {
      visit(s.then);
      if (s.otherwise) visit(s.otherwise);
    } else if (s.kind === 'while') visit(s.body);
  };
  for (const fn of program.functions) fn.def.body.forEach(visit);
  return lines;
}

/**
 * Name nodes reading a local or parameter that is never read again before it is overwritten. A value
 * lent to a borrowed parameter, or the object a field store writes into, is still in use until the
 * call or the store, so its variable stays live across the arguments and the value evaluated after it.
 */
function lastReads(program: ObjectProgram, body: OStmt[], owned: (boolean | null)[][]): Set<number> {
  const dead = new Set<number>();
  let record = false;
  const union = (a: Set<number>, b: Set<number>) => new Set([...a, ...b]);
  const same = (a: Set<number>, b: Set<number>) => a.size === b.size && [...a].every((item) => b.has(item));
  const expr = (e: OExpr, live: Set<number>): Set<number> => {
    switch (e.kind) {
      case 'name': {
        const v = program.refs.get(e.id)!;
        if (v.kind !== 'global') {
          if (record && !live.has(v.id)) dead.add(e.id);
          live.add(v.id);
        }
        return live;
      }
      case 'field':
        return expr(e.object, live);
      case 'new':
        for (let i = e.args.length - 1; i >= 0; i--) expr(e.args[i], live);
        return live;
      case 'call': {
        const callee = program.calls.get(e.id)!;
        const lent = e.args.map((arg, index) => {
          const v = arg.kind === 'name' && owned[callee][index] === false ? program.refs.get(arg.id)! : undefined;
          return v && v.kind !== 'global' ? v.id : undefined;
        });
        for (let i = e.args.length - 1; i >= 0; i--) {
          for (let j = 0; j < i; j++) if (lent[j] !== undefined) live.add(lent[j]!);
          expr(e.args[i], live);
        }
        return live;
      }
      case 'binary':
        expr(e.right, live);
        return expr(e.left, live);
      case 'neg':
        return expr(e.operand, live);
      default:
        return live;
    }
  };
  const list = (body: OStmt[], out: Set<number>): Set<number> => {
    let live = out;
    for (let i = body.length - 1; i >= 0; i--) live = stmt(body[i], live);
    return live;
  };
  const stmt = (s: OStmt, out: Set<number>): Set<number> => {
    switch (s.kind) {
      case 'declare':
      case 'assign': {
        const live = new Set(out);
        const v = program.refs.get(s.id)!;
        if (v.kind !== 'global') live.delete(v.id);
        return expr(s.value, live);
      }
      case 'store': {
        const live = new Set(out);
        if (s.object.kind === 'name') {
          const base = program.refs.get(s.object.id)!;
          if (base.kind !== 'global') live.add(base.id);
        }
        expr(s.value, live);
        return expr(s.object, live);
      }
      case 'print':
      case 'discard':
        return expr(s.value, new Set(out));
      case 'return':
        return expr(s.value, new Set());
      case 'block':
        return list(s.body, out);
      case 'if': {
        const then = stmt(s.then, out);
        const otherwise = s.otherwise ? stmt(s.otherwise, out) : out;
        return expr(s.condition, union(then, otherwise));
      }
      case 'while': {
        const saved = record;
        record = false;
        let head = new Set<number>();
        for (;;) {
          const next = expr(s.condition, union(out, stmt(s.body, head)));
          if (same(next, head)) break;
          head = next;
        }
        record = saved;
        if (record) expr(s.condition, union(out, stmt(s.body, head)));
        return head;
      }
      case 'removed':
        return out;
    }
  };
  record = true;
  list(body, new Set());
  return dead;
}

const mayRelease = (ins: Instr) => ins.op === 'release' || ins.op === 'releaseVar' || ins.op === 'releaseField' || ins.op === 'call';

/** Removes +1 / −1 on the same value when nothing in between can lower any count. */
function eliminatePairs(code: Instr[], removed: RcPair[]): Instr[] {
  let list = code;
  for (;;) {
    let found = false;
    for (let i = 0; i < list.length && !found; i++) {
      const first = list[i];
      if (first.op !== 'retain') continue;
      for (let j = i + 1; j < list.length; j++) {
        const next = list[j];
        if (next.op === 'release' && next.src === first.src) {
          removed.push({ retain: first.rc, release: next.rc });
          list = list.filter((_, index) => index !== i && index !== j);
          found = true;
          break;
        }
        if (mayRelease(next)) break;
      }
    }
    if (!found) return list;
  }
}

export function lower(program: ObjectProgram, version: RcVersion): Lowered {
  const options = OPTIONS[version];
  const isRef = (type: string) => program.classByName.has(type);
  const reassigned = reassignedParams(program);
  const owned = program.functions.map((fn) =>
    fn.params.map((param) => (isRef(param.type) ? !options.borrow || reassigned.has(param.id) : null)),
  );
  const pairs: RcPair[] = [];
  const moves: RcMove[] = [];
  const fieldIndex = (cls: string, field: string) => program.classByName.get(cls)!.fields.findIndex((item) => item.name === field);
  const line = (at: { start: number }) => program.lineOf(at.start);

  const functions = program.functions.map((fn): LFunction => {
    let temps = 0;
    const fresh = () => temps++;
    const dead = options.move ? lastReads(program, fn.def.body, owned) : new Set<number>();
    const movable = (v: VarInfo) => v.kind === 'local' || (v.kind === 'param' && owned[fn.id][v.index] === true);
    const op = (key: string, retain: boolean, role: RcRole, text: string, at: number, context: Context = {}): RcOp => ({
      key, retain, role, text: short(text), line: at,
      ...(context.call && (role === 'hold' || role === 'done') ? { call: true } : {}),
      ...(context.to && role === 'copy' ? { to: context.to } : {}),
      ...(context.ret && role === 'copy' ? { ret: true } : {}),
    });
    const finish = (code: Instr[]) => (options.pairs ? eliminatePairs(code, pairs) : code);

    type Want = 'value' | 'owned' | 'borrow';
    /** Evaluates `e` into a temp; `after` releases what the caller holds once it is done with the value. */
    const ev = (e: OExpr, want: Want, out: Instr[], context: Context = {}): { t: Temp; after: Instr[] } => {
      const at = line(e);
      const text = exprText(e);
      const hold = (t: Temp) => {
        out.push({ op: 'retain', rc: op(`r${e.id}`, true, 'hold', text, at, context), src: t });
        return { t, after: [{ op: 'release', rc: op(`d${e.id}`, false, 'done', text, at, context), src: t } as Instr] };
      };
      switch (e.kind) {
        case 'literal':
        case 'null': {
          const t = fresh();
          out.push({ op: 'const', dst: t, value: e.kind === 'null' ? null : e.value });
          return { t, after: [] };
        }
        case 'name': {
          const v = program.refs.get(e.id)!;
          const t = fresh();
          if (want === 'owned' && options.move && movable(v) && dead.has(e.id)) {
            out.push({ op: 'load', dst: t, var: v.id, take: true });
            moves.push({ key: `r${e.id}`, var: v.id, line: at });
            return { t, after: [] };
          }
          out.push({ op: 'load', dst: t, var: v.id, take: false });
          if (want === 'owned') {
            out.push({ op: 'retain', rc: op(`r${e.id}`, true, 'copy', text, at, context), src: t });
            return { t, after: [] };
          }
          if (want === 'borrow' && !options.unsafe && !(options.borrow && v.kind !== 'global')) return hold(t);
          return { t, after: [] };
        }
        case 'field': {
          const baseType = program.types.get(e.object.id)!;
          const base = ev(e.object, 'borrow', out);
          const t = fresh();
          out.push({ op: 'get', dst: t, obj: base.t, field: fieldIndex(baseType, e.field), name: e.field });
          let result: { t: Temp; after: Instr[] } = { t, after: [] };
          if (want === 'owned') out.push({ op: 'retain', rc: op(`r${e.id}`, true, 'copy', text, at, context), src: t });
          else if (want === 'borrow' && !options.unsafe) result = hold(t);
          out.push(...base.after);
          return result;
        }
        case 'new': {
          const cls = program.classByName.get(e.cls)!;
          const args = e.args.map((arg, index) => ev(arg, isRef(cls.fields[index].type) ? 'owned' : 'value', out).t);
          const t = fresh();
          out.push({ op: 'new', dst: t, cls: cls.id, site: e.site, args, line: at });
          return { t, after: want === 'borrow' ? [{ op: 'release', rc: op(`d${e.id}`, false, 'done', text, at, context), src: t }] : [] };
        }
        case 'call': {
          const callee = program.calls.get(e.id)!;
          const info = program.functions[callee];
          const later: Instr[] = [];
          const args = e.args.map((arg, index) => {
            const mode = owned[callee][index];
            const result = ev(
              arg, mode === null ? 'value' : mode ? 'owned' : 'borrow', out,
              mode === false ? { call: true } : mode ? { to: { fn: info.name, param: info.params[index].name } } : {},
            );
            later.push(...result.after);
            return result.t;
          });
          const t = fresh();
          out.push({ op: 'call', dst: t, fn: callee, args });
          out.push(...later);
          return {
            t,
            after: want === 'borrow' && isRef(info.returnType) ? [{ op: 'release', rc: op(`d${e.id}`, false, 'done', text, at, context), src: t }] : [],
          };
        }
        case 'binary': {
          const left = ev(e.left, 'value', out).t;
          const right = ev(e.right, 'value', out).t;
          const t = fresh();
          out.push({ op: 'bin', dst: t, operator: e.operator, left, right });
          return { t, after: [] };
        }
        case 'neg': {
          const operand = ev(e.operand, 'value', out).t;
          const t = fresh();
          out.push({ op: 'neg', dst: t, operand });
          return { t, after: [] };
        }
      }
    };

    /** Reference locals declared so far in each open block, innermost last. */
    const scopes: VarInfo[][] = [[]];
    const lowerList = (body: OStmt[]): LStmt[] => {
      const out: LStmt[] = [];
      body.forEach((s) => lowerStmt(s, out));
      return out;
    };
    const lowerStmt = (s: OStmt, out: LStmt[]): void => {
      const at = line(s);
      const code: Instr[] = [];
      switch (s.kind) {
        case 'declare':
        case 'assign': {
          const v = program.refs.get(s.id)!;
          const ref = isRef(v.type);
          const value = ev(s.value, ref ? 'owned' : 'value', code);
          if (ref && s.kind === 'assign') code.push({ op: 'releaseVar', rc: op(`o${s.id}`, false, 'old', v.name, at), var: v.id, unset: false });
          code.push({ op: 'store', var: v.id, src: value.t });
          if (ref && s.kind === 'declare') scopes.at(-1)!.push(v);
          out.push({ kind: 'code', line: at, code: finish(code), counted: true });
          return;
        }
        case 'store': {
          const baseType = program.types.get(s.object.id)!;
          const field = fieldIndex(baseType, s.field);
          const ref = isRef(program.types.get(s.id)!);
          const base = ev(s.object, 'borrow', code);
          const value = ev(s.value, ref ? 'owned' : 'value', code);
          if (ref) code.push({ op: 'releaseField', rc: op(`o${s.id}`, false, 'old', `${exprText(s.object)}.${s.field}`, at), obj: base.t, field, name: s.field });
          code.push({ op: 'put', obj: base.t, field, name: s.field, src: value.t });
          code.push(...base.after);
          out.push({ kind: 'code', line: at, code: finish(code), counted: true });
          return;
        }
        case 'print': {
          const value = ev(s.value, 'value', code);
          code.push({ op: 'print', src: value.t });
          out.push({ kind: 'code', line: at, code: finish(code), counted: true });
          return;
        }
        case 'discard': {
          const call = s.value;
          const ref = call.kind === 'call' && isRef(program.functions[program.calls.get(call.id)!].returnType);
          const value = ev(call, ref ? 'owned' : 'value', code);
          if (ref) code.push({ op: 'release', rc: op(`d${call.id}`, false, 'drop', exprText(call), at), src: value.t });
          out.push({ kind: 'code', line: at, code: finish(code), counted: true });
          return;
        }
        case 'return': {
          const value = ev(s.value, isRef(fn.returnType) ? 'owned' : 'value', code, { ret: true });
          for (let depth = scopes.length - 1; depth >= 0; depth--)
            for (let i = scopes[depth].length - 1; i >= 0; i--) {
              const v = scopes[depth][i];
              code.push({ op: 'releaseVar', rc: op(`x${s.id}:${v.id}`, false, 'scope', v.name, at), var: v.id, unset: true });
            }
          fn.params.forEach((param, index) => {
            if (owned[fn.id][index])
              code.push({ op: 'releaseVar', rc: op(`x${s.id}:${param.id}`, false, 'param', param.name, at), var: param.id, unset: true });
          });
          out.push({ kind: 'return', line: at, code: finish(code), value: value.t });
          return;
        }
        case 'block': {
          scopes.push([]);
          const body = lowerList(s.body);
          const locals = scopes.pop()!;
          if (!returns(s) && locals.length) {
            const end = program.lineOf(Math.max(s.start, s.end - 1));
            body.push({
              kind: 'code', line: end, counted: false,
              code: [...locals].reverse().map((v): Instr => ({ op: 'releaseVar', rc: op(`s${s.id}:${v.id}`, false, 'scope', v.name, end), var: v.id, unset: true })),
            });
          }
          out.push(...body);
          return;
        }
        case 'if': {
          const test = ev(s.condition, 'value', code).t;
          const then = lowerList([s.then]);
          const otherwise = s.otherwise ? lowerList([s.otherwise]) : [];
          out.push({ kind: 'if', line: at, cond: finish(code), test, then, otherwise });
          return;
        }
        case 'while': {
          const test = ev(s.condition, 'value', code).t;
          out.push({ kind: 'while', line: at, cond: finish(code), test, body: lowerList([s.body]) });
          return;
        }
        case 'removed':
          return;
      }
    };
    const body = lowerList(fn.def.body);
    return { fn: fn.id, body, temps };
  });

  const ends: Instr[] = program.globals
    .filter((global) => isRef(global.type))
    .reverse()
    .map((global) => ({ op: 'releaseVar', rc: { key: `g${global.id}`, retain: false, role: 'global', text: global.name, line: global.line }, var: global.id, unset: true }));
  const ops: RcOp[] = [];
  const collect = (code: Instr[]) => {
    for (const ins of code) if (ins.op === 'retain' || ins.op === 'release' || ins.op === 'releaseVar' || ins.op === 'releaseField') ops.push(ins.rc);
  };
  const walk = (list: LStmt[]) => {
    for (const s of list) {
      if (s.kind === 'code' || s.kind === 'return') collect(s.code);
      else if (s.kind === 'if') {
        collect(s.cond);
        walk(s.then);
        walk(s.otherwise);
      } else {
        collect(s.cond);
        walk(s.body);
      }
    }
  };
  functions.forEach((fn) => walk(fn.body));
  collect(ends);
  return { version, functions, ends, ops, pairs, moves, owned };
}

/* ------------------------------------------------------------- running */

type Ref = { ref: number };
type Val = Value | null | Ref;
const isRefValue = (value: Val | undefined): value is Ref => typeof value === 'object' && value !== null;

interface RcObject {
  id: number;
  cls: number;
  site: number;
  fields: Val[];
  rc: number;
  freed: boolean;
  /** Stored in a global, or in an object that is: another thread could reach it. */
  shared: boolean;
}
export interface SnapshotObject {
  id: number;
  label: string;
  rc: number;
  /** Variables and fields pointing at it; a borrowed parameter points without counting. */
  holders: string[];
}
export interface RcSnapshot {
  objects: SnapshotObject[];
  /** Live objects not shown. */
  more: number;
}
export type RcEventKind = 'alloc' | 'retain' | 'release' | 'free' | 'broken' | 'end';
export interface RcEvent {
  kind: RcEventKind;
  line: number;
  message: string;
  key?: string;
  object?: number;
  snapshot: RcSnapshot;
}
export interface RcRun {
  output: Value[];
  exit?: Value;
  error?: string;
  limited?: string;
  /** A reclaimed object was used, or released again; the run stopped there. */
  broken?: string;
  statements: number;
  allocations: number;
  retains: number;
  releases: number;
  /** Counts on objects the escape analysis cannot keep inside one thread: these need an atomic update. */
  atomic: number;
  /** Decrements the runtime does on the fields of an object it reclaims. */
  cascade: number;
  freed: number;
  peak: number;
  /** Objects still counted by something that no longer exists. */
  leaked: string[];
  /** Objects only kept alive by other unreclaimed objects: garbage cycles. */
  cycles: string[];
  /** Statements executed when each object (in allocation order) was reclaimed. */
  freedAt: (number | undefined)[];
  /** Executions of each count, by key; counts on null are not included. */
  counts: Record<string, number>;
  violations: string[];
  events: RcEvent[];
  eventsTruncated: boolean;
}

class ProgramError {
  constructor(readonly message: string) {}
}
class LimitError {
  constructor(readonly message: string) {}
}
class BrokenError {
  constructor(readonly message: string) {}
}
class ReturnSignal {
  constructor(readonly value: Val) {}
}

export const objectLabel = (program: ObjectProgram, cls: number, id: number) => `${program.classes[cls].name}#${id}`;

export function opText(op: RcOp): string {
  switch (op.role) {
    case 'copy':
      return op.to
        ? T('+1 {#0}（传给 {#1} 的形参 {#2}）', op.text, op.to.fn, op.to.param)
        : op.ret
          ? T('+1 {#0}（作为返回值）', op.text)
          : T('+1 {#0}', op.text);
    case 'hold':
      return op.call ? T('+1 {#0}（调用期间拿着）', op.text) : T('+1 {#0}（暂存）', op.text);
    case 'done':
      return op.call ? T('−1 {#0}（调用结束）', op.text) : T('−1 {#0}（用完）', op.text);
    case 'old':
      return T('−1 旧的 {#0}', op.text);
    case 'scope':
      return T('−1 {#0}（离开作用域）', op.text);
    case 'param':
      return T('−1 {#0}（形参，函数结束）', op.text);
    case 'drop':
      return T('−1 {#0}（返回值没用上）', op.text);
    case 'global':
      return T('−1 {#0}（程序结束）', op.text);
  }
}

type Record_ = 'all' | 'broken' | 'none';

/** Runs one version; without `lowered` counts, it runs the naive code with every count skipped. */
function execute(program: ObjectProgram, lowered: Lowered, states: EscapeState[], counting: boolean, record: Record_): RcRun {
  const run: RcRun = {
    output: [], statements: 0, allocations: 0, retains: 0, releases: 0, atomic: 0, cascade: 0, freed: 0, peak: 0,
    leaked: [], cycles: [], freedAt: [], counts: {}, violations: [], events: [], eventsTruncated: false,
  };
  const objects: RcObject[] = [];
  const globals = new Map<number, Val>();
  for (const global of program.globals) globals.set(global.id, global.initial ?? null);
  const frames: { fn: number; slots: Map<number, Val>; temps: Val[] }[] = [];
  let line = 0;
  let live = 0;

  const label = (item: RcObject) => objectLabel(program, item.cls, item.id);
  const violation = (text: string) => {
    if (run.violations.length < 20 && !run.violations.includes(text)) run.violations.push(text);
  };
  const snapshot = (): RcSnapshot => {
    const holders = new Map<number, string[]>();
    const add = (value: Val | undefined, text: string) => {
      if (isRefValue(value)) holders.set(value.ref, [...(holders.get(value.ref) ?? []), text]);
    };
    for (const global of program.globals) add(globals.get(global.id), T('{#0}（全局）', global.name));
    frames.forEach((frame, depth) => {
      const fn = program.functions[frame.fn].name;
      for (const [id, value] of frame.slots) add(value, depth === frames.length - 1 ? program.vars[id].name : T('{#0}（{#1}）', program.vars[id].name, fn));
    });
    const alive = objects.filter((item) => !item.freed);
    for (const item of alive)
      item.fields.forEach((value, index) => add(value, `${label(item)}.${program.classes[item.cls].fields[index].name}`));
    const shown = alive.slice(-MAX_SNAPSHOT);
    return {
      objects: shown.map((item) => ({ id: item.id, label: label(item), rc: item.rc, holders: holders.get(item.id) ?? [] })),
      more: alive.length - shown.length,
    };
  };
  const event = (kind: RcEventKind, message: string, at: number, key?: string, object?: number) => {
    if (record === 'none' || (record === 'broken' && kind !== 'broken')) return;
    if (run.events.length >= MAX_EVENTS) {
      run.eventsTruncated = true;
      return;
    }
    run.events.push({ kind, message, line: at, key, object, snapshot: snapshot() });
  };
  const broken = (message: string, at: number, key?: string, object?: number): never => {
    event('broken', message, at, key, object);
    throw new BrokenError(message);
  };

  const objectOf = (value: Ref) => objects[value.ref - 1];
  const share = (value: Val) => {
    const stack = isRefValue(value) ? [value.ref] : [];
    while (stack.length) {
      const item = objects[stack.pop()! - 1];
      if (item.shared) continue;
      item.shared = true;
      for (const field of item.fields) if (isRefValue(field)) stack.push(field.ref);
    }
  };
  const counted = (op: RcOp, item: RcObject) => {
    run.counts[op.key] = (run.counts[op.key] ?? 0) + 1;
    if (op.retain) run.retains++;
    else run.releases++;
    const atomic = states[item.site] === GLOBAL_ESCAPE;
    if (atomic) run.atomic++;
    else if (item.shared) violation(`${label(item)} is reachable from a global but counted without a lock`);
  };
  const reclaim = (first: RcObject, op: RcOp) => {
    const stack: { item: RcObject; parent?: RcObject }[] = [{ item: first }];
    while (stack.length) {
      const { item, parent } = stack.pop()!;
      item.freed = true;
      run.freed++;
      run.freedAt[item.id - 1] = run.statements;
      live--;
      if (parent) event('free', T('{#0} 跟着回收：{#1} 回收时它的计数降到 0。', label(item), label(parent)), op.line, op.key, item.id);
      else event('free', T('{#0} 的计数降到 0，立即回收；它的字段指着的对象各减 1。', label(item)), op.line, op.key, item.id);
      for (const value of item.fields) {
        if (!isRefValue(value)) continue;
        const child = objectOf(value);
        if (child.freed) broken(T('{#0} 已经回收，又对它减 1。', label(child)), op.line, op.key, child.id);
        child.rc--;
        run.cascade++;
        if (child.rc === 0) stack.push({ item: child, parent: item });
      }
    }
  };
  const retain = (value: Val, op: RcOp) => {
    if (!isRefValue(value)) return;
    const item = objectOf(value);
    if (item.freed) broken(T('{#0} 已经回收，又对它加 1。', label(item)), op.line, op.key, item.id);
    counted(op, item);
    item.rc++;
    event('retain', T('{#0}：{#1} 的计数 {#2} → {#3}。', opText(op), label(item), item.rc - 1, item.rc), op.line, op.key, item.id);
  };
  const release = (value: Val, op: RcOp) => {
    if (!isRefValue(value)) return;
    const item = objectOf(value);
    if (item.freed) broken(T('{#0} 已经回收，又对它减 1。', label(item)), op.line, op.key, item.id);
    counted(op, item);
    item.rc--;
    event('release', T('{#0}：{#1} 的计数 {#2} → {#3}。', opText(op), label(item), item.rc + 1, item.rc), op.line, op.key, item.id);
    if (item.rc === 0) reclaim(item, op);
  };
  const target = (value: Val, field: string, writing: boolean) => {
    if (!isRefValue(value)) throw new ProgramError(writing ? T('空引用：写字段 {#0} 时对象是 null。', field) : T('空引用：读字段 {#0} 时对象是 null。', field));
    const item = objectOf(value);
    if (item.freed)
      broken(
        writing ? T('{#0} 已经回收，程序却还在写它的字段 {#1}。', label(item), field) : T('{#0} 已经回收，程序却还在读它的字段 {#1}。', label(item), field),
        line, undefined, item.id,
      );
    return item;
  };
  const slots = (id: number) => (program.vars[id].kind === 'global' ? globals : frames.at(-1)!.slots);
  const read = (id: number): Val => slots(id).get(id) ?? null;
  const arith = (operator: string, left: Val, right: Val): Value => {
    try {
      return evaluateBinary(operator, left as Value, right as Value);
    } catch (error) {
      if (error instanceof Error) throw new ProgramError(error.message);
      throw error;
    }
  };

  const exec = (code: Instr[]) => {
    const temps = frames.at(-1)!.temps;
    for (const ins of code) {
      switch (ins.op) {
        case 'const':
          temps[ins.dst] = ins.value;
          break;
        case 'load':
          temps[ins.dst] = read(ins.var);
          if (ins.take) slots(ins.var).set(ins.var, null);
          break;
        case 'get':
          temps[ins.dst] = target(temps[ins.obj], ins.name, false).fields[ins.field];
          break;
        case 'new': {
          if (run.allocations === RUN_OBJECTS) throw new LimitError(T('创建的对象超过 {#0} 个，停下来不再判定。', RUN_OBJECTS));
          const item: RcObject = { id: objects.length + 1, cls: ins.cls, site: ins.site, fields: ins.args.map((t) => temps[t]), rc: 1, freed: false, shared: false };
          objects.push(item);
          run.allocations++;
          live++;
          run.peak = Math.max(run.peak, live);
          temps[ins.dst] = { ref: item.id };
          if (counting) event('alloc', T('第 {#0} 行 new 出 {#1}，计数从 1 开始：算出来的这个值拿着它。', ins.line, label(item)), ins.line, undefined, item.id);
          break;
        }
        case 'call':
          temps[ins.dst] = call(ins.fn, ins.args.map((t) => temps[t]));
          break;
        case 'bin':
          temps[ins.dst] = arith(ins.operator, temps[ins.left], temps[ins.right]);
          break;
        case 'neg':
          temps[ins.dst] = arith('-', 0, temps[ins.operand]);
          break;
        case 'store':
          slots(ins.var).set(ins.var, temps[ins.src]);
          if (program.vars[ins.var].kind === 'global') share(temps[ins.src]);
          break;
        case 'put': {
          const item = target(temps[ins.obj], ins.name, true);
          item.fields[ins.field] = temps[ins.src];
          if (item.shared) share(temps[ins.src]);
          break;
        }
        case 'print':
          run.output.push(temps[ins.src] as Value);
          break;
        case 'retain':
          if (counting) retain(temps[ins.src], ins.rc);
          break;
        case 'release':
          if (counting) release(temps[ins.src], ins.rc);
          break;
        case 'releaseVar':
          if (counting) release(read(ins.var), ins.rc);
          if (ins.unset) {
            if (program.vars[ins.var].kind === 'global') globals.set(ins.var, null);
            else slots(ins.var).delete(ins.var);
          }
          break;
        case 'releaseField': {
          const item = target(temps[ins.obj], ins.name, true);
          if (counting) release(item.fields[ins.field], ins.rc);
          break;
        }
      }
    }
  };
  const tick = (at: number) => {
    line = at;
    if (++run.statements > RUN_STATEMENTS) throw new LimitError(T('执行的语句超过 {#0} 条，停下来不再判定。', RUN_STATEMENTS));
  };
  const list = (body: LStmt[]) => {
    for (const s of body) {
      switch (s.kind) {
        case 'code':
          if (s.counted) tick(s.line);
          else line = s.line;
          exec(s.code);
          break;
        case 'return':
          tick(s.line);
          exec(s.code);
          throw new ReturnSignal(frames.at(-1)!.temps[s.value]);
        case 'if':
          tick(s.line);
          exec(s.cond);
          list(frames.at(-1)!.temps[s.test] ? s.then : s.otherwise);
          break;
        case 'while':
          for (;;) {
            tick(s.line);
            exec(s.cond);
            if (!frames.at(-1)!.temps[s.test]) break;
            list(s.body);
          }
          break;
      }
    }
  };
  function call(fn: number, values: Val[]): Val {
    if (frames.length === RUN_DEPTH) throw new LimitError(T('调用深度超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
    const info = program.functions[fn];
    frames.push({ fn, slots: new Map(info.params.map((param, index) => [param.id, values[index]])), temps: new Array(lowered.functions[fn].temps).fill(null) });
    try {
      list(lowered.functions[fn].body);
      throw new Error(`refcount: ${info.name} ended without return`);
    } catch (signal) {
      if (!(signal instanceof ReturnSignal)) throw signal;
      return signal.value;
    } finally {
      frames.pop();
    }
  }

  try {
    run.exit = call(program.main, []) as Value;
    if (counting) {
      frames.push({ fn: program.main, slots: new Map(), temps: [] });
      exec(lowered.ends);
      frames.pop();
      const alive = objects.filter((item) => !item.freed);
      const incoming = new Map<number, number>();
      for (const item of alive) for (const value of item.fields) if (isRefValue(value)) incoming.set(value.ref, (incoming.get(value.ref) ?? 0) + 1);
      const kept = new Set<number>();
      const leaked: RcObject[] = [];
      for (const item of alive) {
        const extra = item.rc - (incoming.get(item.id) ?? 0);
        if (extra > 0) leaked.push(item);
        else if (extra < 0) {
          const message = T('{#0} 的计数是 {#1}，却有 {#2} 个字段指着它：计数少了。', label(item), item.rc, incoming.get(item.id) ?? 0);
          event('broken', message, line, undefined, item.id);
          run.broken = message;
          break;
        }
      }
      const stack = leaked.map((item) => item.id);
      while (stack.length) {
        const id = stack.pop()!;
        if (kept.has(id)) continue;
        kept.add(id);
        for (const value of objects[id - 1].fields) if (isRefValue(value)) stack.push(value.ref);
      }
      run.leaked = leaked.map(label);
      run.cycles = alive.filter((item) => !kept.has(item.id)).map(label);
      const parts = [T('main 返回 {#0}，程序结束：全局变量各减 1。', String(run.exit))];
      if (run.leaked.length) parts.push(T('{#0} 的计数没减到 0，可已经没有变量指着它：泄漏。', run.leaked.join(T('、'))));
      if (run.cycles.length) parts.push(T('{#0} 互相指着、计数都不是 0，引用计数回收不了这样的循环（实验 20）。', run.cycles.join(T('、'))));
      if (!run.leaked.length && !run.cycles.length) parts.push(T('所有对象都回收了。'));
      event('end', sentences(parts), line);
    }
  } catch (error) {
    if (error instanceof ProgramError) run.error = error.message;
    else if (error instanceof LimitError) run.limited = error.message;
    else if (error instanceof BrokenError) run.broken = error.message;
    else throw error;
  }
  return run;
}

/* ---------------------------------------------------------- comparison */

export type RcVerdict = 'same' | 'broken' | 'leak' | 'different' | 'unknown';

function verdictOf(plain: RcRun, run: RcRun): RcVerdict {
  if (run.broken) return 'broken';
  if (plain.limited || run.limited) return 'unknown';
  const same = run.error === plain.error && run.exit === plain.exit && run.output.length === plain.output.length && run.output.every((value, index) => value === plain.output[index]);
  if (!same) return 'different';
  return run.leaked.length ? 'leak' : 'same';
}

export function versionName(version: RcVersion): string {
  switch (version) {
    case 'naive':
      return T('朴素插入');
    case 'pairs':
      return T('成对消去');
    case 'borrow':
      return T('借用');
    case 'move':
      return T('最后一次使用时转交');
    case 'unsafe':
      return T('不保护的借用');
  }
}
export function verdictText(verdict: RcVerdict): string {
  switch (verdict) {
    case 'same':
      return T('一致：输出相同，没有用到已回收的对象，也没有泄漏');
    case 'broken':
      return T('出错：用到了已经回收的对象');
    case 'leak':
      return T('泄漏：有对象的计数没减到 0');
    case 'different':
      return T('输出不同');
    case 'unknown':
      return T('超出执行上限，不判定');
  }
}
export const stopText = (run: RcRun) => run.broken ?? run.limited ?? run.error ?? T('main 返回 {#0}', String(run.exit));
export const operations = (run: RcRun) => run.retains + run.releases;

export type ChipState = 'kept' | 'removed' | 'added';
export interface RcChip {
  key: string;
  text: string;
  retain: boolean;
  state: ChipState;
  /** For a removed or added count: the rewrite responsible. */
  by?: RcVersion;
  /** Executions in this version's run (in the plain version for a removed count). */
  count: number;
}
export interface RcParam {
  fn: number;
  index: number;
  var: number;
  /** Line where the function reassigns it, which keeps it owned. */
  reassigned?: number;
}
export type RcFrame =
  | { kind: 'version'; version: RcVersion; message: string }
  | { kind: 'event'; version: RcVersion; event: number; message: string }
  | { kind: 'compare'; message: string };

export interface RcAnalysis {
  program: ObjectProgram;
  states: EscapeState[];
  lowered: Record<RcVersion, Lowered>;
  plain: RcRun;
  runs: Record<RcVersion, RcRun>;
  verdicts: Record<RcVersion, RcVerdict>;
  params: RcParam[];
  /** Per version: line number → counts on that line, removed ones included. */
  listings: Record<RcVersion, Map<number, RcChip[]>>;
  /** Objects each version reclaims earlier / later than the plain version. */
  earlier: Record<RcVersion, number>;
  later: Record<RcVersion, number>;
  frames: RcFrame[];
}

function listing(lowered: Record<RcVersion, Lowered>, runs: Record<RcVersion, RcRun>, version: RcVersion): Map<number, RcChip[]> {
  const chain = version === 'unsafe' ? ['naive', 'pairs', 'borrow', 'unsafe'] as RcVersion[] : RC_LADDER.slice(0, RC_LADDER.indexOf(version) + 1);
  const present = chain.map((item) => new Set(lowered[item].ops.map((op) => op.key)));
  const own = lowered[version].ops;
  const mine = present.at(-1)!;
  const naive = lowered.naive.ops;
  const byLine = new Map<number, RcChip[]>();
  const push = (line: number, chip: RcChip) => byLine.set(line, [...(byLine.get(line) ?? []), chip]);
  /** The rewrite right after the last version that still had (or did not yet have) the count. */
  const culprit = (key: string, wanted: boolean) => {
    let last = 0;
    for (let i = 0; i < present.length - 1; i++) if (present[i].has(key) === wanted) last = i;
    return chain[last + 1];
  };
  const naiveIndex = new Map(naive.map((op, index) => [op.key, index]));
  let next = 0;
  const flush = (until: number) => {
    for (; next < until; next++) {
      const op = naive[next];
      if (!mine.has(op.key)) push(op.line, { key: op.key, text: opText(op), retain: op.retain, state: 'removed', by: culprit(op.key, true), count: runs.naive.counts[op.key] ?? 0 });
    }
  };
  const lastOnLine = new Map<number, number>();
  naive.forEach((op, index) => lastOnLine.set(op.line, index));
  own.forEach((op, position) => {
    const index = naiveIndex.get(op.key);
    if (index !== undefined) flush(index + 1);
    else {
      // A count only this version has: show the removed ones of its line that come before the next kept one.
      const following = own.slice(position + 1).find((item) => item.line === op.line && naiveIndex.has(item.key));
      flush(following ? naiveIndex.get(following.key)! : (lastOnLine.get(op.line) ?? -1) + 1);
    }
    push(op.line, {
      key: op.key, text: opText(op), retain: op.retain,
      state: index === undefined ? 'added' : 'kept',
      ...(index === undefined ? { by: culprit(op.key, false) } : {}),
      count: runs[version].counts[op.key] ?? 0,
    });
  });
  flush(naive.length);
  return byLine;
}

const sumCounts = (run: RcRun) => operations(run);
const savedText = (saved: number) => (saved > 0 ? T('运行时比上一版少做 {#0} 次加减。', saved) : T('运行时的加减次数和上一版一样。'));

export function analyzeRefcountProgram(source: string): RcAnalysis {
  let program: ObjectProgram;
  try {
    program = checkObjects(parseObjects(source), source);
  } catch (error) {
    if (error instanceof CompileError) throw new CompileError({ ...error.diagnostic, stage: 'refcount' });
    throw error;
  }
  const states = analyzeEscape(program).siteStates;
  const lowered = Object.fromEntries(RC_VERSIONS.map((version) => [version, lower(program, version)])) as Record<RcVersion, Lowered>;
  const plain = execute(program, lowered.naive, states, false, 'none');
  const runs = Object.fromEntries(
    RC_VERSIONS.map((version) => [version, execute(program, lowered[version], states, true, version === 'naive' ? 'all' : 'broken')]),
  ) as Record<RcVersion, RcRun>;
  const verdicts = Object.fromEntries(RC_VERSIONS.map((version) => [version, verdictOf(plain, runs[version])])) as Record<RcVersion, RcVerdict>;
  const reassigned = reassignedParams(program);
  const params: RcParam[] = program.functions.flatMap((fn) =>
    fn.params.flatMap((param, index) =>
      program.classByName.has(param.type) ? [{ fn: fn.id, index, var: param.id, ...(reassigned.has(param.id) ? { reassigned: reassigned.get(param.id)! } : {}) }] : [],
    ),
  );
  const listings = Object.fromEntries(RC_VERSIONS.map((version) => [version, listing(lowered, runs, version)])) as Record<RcVersion, Map<number, RcChip[]>>;
  const earlier = {} as Record<RcVersion, number>;
  const later = {} as Record<RcVersion, number>;
  for (const version of RC_VERSIONS) {
    earlier[version] = 0;
    later[version] = 0;
    const base = runs.naive.freedAt;
    runs[version].freedAt.forEach((at, index) => {
      if (at === undefined || base[index] === undefined || runs[version].broken || runs.naive.broken) return;
      if (at < base[index]!) earlier[version]++;
      else if (at > base[index]!) later[version]++;
    });
  }

  const { naive, pairs, borrow, move, unsafe } = runs;
  const ops = (version: RcVersion) => lowered[version].ops;
  const plus = (version: RcVersion) => ops(version).filter((op) => op.retain).length;
  const minus = (version: RcVersion) => ops(version).filter((op) => !op.retain).length;
  const borrowed = params.filter((param) => param.reassigned === undefined).length;
  const frames: RcFrame[] = [
    {
      kind: 'version', version: 'naive',
      message: T('朴素插入：每读出一个引用就 +1，用完、被覆盖或离开作用域就 −1；实参传给形参时 +1，形参在函数结束时 −1，返回值先 +1 再交给调用者。代码里一共 {#0} 处 +1、{#1} 处 −1；运行时执行了 {#2} 次 +1、{#3} 次 −1（对 null 的不算）。', plus('naive'), minus('naive'), naive.retains, naive.releases),
    },
  ];
  naive.events.forEach((item, index) => frames.push({ kind: 'event', version: 'naive', event: index, message: item.message }));
  frames.push({
    kind: 'version', version: 'pairs',
    message: lowered.pairs.pairs.length
      ? sentences([
          T('成对消去：同一条语句里，对同一个值先 +1、后 −1，中间没有调用、也没有别的 −1，这一对就可以一起删掉。删掉 {#0} 对。', lowered.pairs.pairs.length),
          savedText(sumCounts(naive) - sumCounts(pairs)),
        ])
      : T('成对消去：同一条语句里，对同一个值先 +1、后 −1，中间没有调用、也没有别的 −1，这一对就可以一起删掉。这段程序里每一对中间都隔着调用或别的 −1，一对也删不掉。'),
  });
  frames.push({
    kind: 'version', version: 'borrow',
    message: sentences([
      !params.length
        ? T('借用：变量自己拿着对象，临时用一下就不必 +1。这段程序的函数没有对象形参，只省掉读本地变量时的暂存。')
        : params.length === 1
          ? params[0].reassigned !== undefined
            ? T('借用：变量自己拿着对象，临时用一下就不必 +1。唯一的对象形参，{#0} 的 {#1}，在第 {#2} 行被重新赋值，仍由函数自己拿着，这里只省掉读本地变量时的暂存。', program.functions[params[0].fn].name, program.vars[params[0].var].name, params[0].reassigned)
            : T('借用：变量自己拿着对象，临时用一下就不必 +1。唯一的对象形参，{#0} 的 {#1}，在函数里没有被重新赋值，改成借用：调用者传本地变量时不加减，函数结束时也不减；传全局变量、字段或新算出来的值时，由调用者在调用期间拿着。', program.functions[params[0].fn].name, program.vars[params[0].var].name)
          : !borrowed
          ? T('借用：变量自己拿着对象，临时用一下就不必 +1。{#0} 个对象形参都在函数里被重新赋值，仍由函数自己拿着，这里只省掉读本地变量时的暂存。', params.length)
          : borrowed === params.length
            ? T('借用：变量自己拿着对象，临时用一下就不必 +1。{#0} 个对象形参在函数里都没有被重新赋值，全部改成借用：调用者传本地变量时不加减，函数结束时也不减；传全局变量、字段或新算出来的值时，由调用者在调用期间拿着。', borrowed)
            : T('借用：变量自己拿着对象，临时用一下就不必 +1。{#0} 个对象形参在函数里没有被重新赋值，改成借用：调用者传本地变量时不加减，函数结束时也不减；传全局变量、字段或新算出来的值时，由调用者在调用期间拿着。另外 {#1} 个形参被重新赋值，仍由函数自己拿着。', borrowed, params.length - borrowed),
      savedText(sumCounts(pairs) - sumCounts(borrow)),
    ]),
  });
  frames.push({
    kind: 'version', version: 'move',
    message: lowered.move.moves.length
      ? sentences([
          T('最后一次使用时转交：变量的值存到别处以后再也不读，就不 +1，直接把变量自己那一份转过去，变量清空；之后离开作用域的 −1 遇到空变量什么也不做。找到 {#0} 处。', lowered.move.moves.length),
          savedText(sumCounts(borrow) - sumCounts(move)),
          earlier.move > 0 && T('有 {#0} 个对象比朴素插入更早回收：变量不再替它多算一份。', earlier.move),
        ])
      : T('最后一次使用时转交：变量的值存到别处以后再也不读，就不 +1，直接把变量自己那一份转过去。这段程序里存到别处的变量后面都还要读，一处也转交不了。'),
  });
  frames.push({
    kind: 'version', version: 'unsafe',
    message: unsafe.broken
      ? T('不保护的借用：把全局变量和字段里读出来的引用也直接借出去、不加 1。可调用期间被调函数能改掉那个全局变量或字段，对象就被回收了。这次运行出错：{#0}', unsafe.broken)
      : T('不保护的借用：把全局变量和字段里读出来的引用也直接借出去、不加 1。这段程序碰巧没出错：调用期间没有人改掉那个全局变量或字段。'),
  });
  unsafe.events.forEach((item, index) => frames.push({ kind: 'event', version: 'unsafe', event: index, message: item.message }));
  frames.push({
    kind: 'compare',
    message: sentences([
      T('对照：朴素插入执行了 {#0} 次加减，转交后的一版 {#1} 次。按实验 34 的逃逸分析，只有 GlobalEscape 的对象可能被别的线程拿到，计数要用加锁的原子操作。', sumCounts(naive), sumCounts(move)),
      !sumCounts(move)
        ? ''
        : !move.atomic
          ? T('这段程序的对象都不会被别的线程拿到，转交后的一版一次锁也不用加。')
          : move.atomic === sumCounts(move)
            ? T('转交后的一版里，每一次加减碰到的对象都可能被别的线程拿到，都要加锁。')
            : T('转交后的一版里有 {#0} 次要加锁，其余 {#1} 次不用。', move.atomic, sumCounts(move) - move.atomic),
    ]),
  });
  return { program, states, lowered, plain, runs, verdicts, params, listings, earlier, later, frames };
}

export function analyzeRefcount(source: string) {
  try {
    return { ok: true as const, analysis: analyzeRefcountProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
