import { T } from '../i18n';
import {
  ANY, BOOL, JL_LIMITS, jlCallText, jlIsA, jlLibrary, jlOperate, jlSame, JlStop, jlTypeOf, NOTHING, STRING,
  type JlExpr, type JlLibrary, type JlMethod, type JlOperator, type JlSpan, type JlStmt, type JlType, type JlValue, type JlVariable,
} from './julialang';
import { jdBest, jdMoreSpecific } from './dispatch';
import { CompileError } from './model';

// Lab 67, first half: the lowered form of a function (jumps instead of if and while, one operation per line) and Julia's
// type inference on it. Inference runs the code with types in place of values, block by block, until nothing changes.
// The rules follow Compiler/src of Julia 1.13 for the part of the language the page has; the tests compare the results.

/* ----------------------------------------------------------------- lowering */

export type SpOperand = { kind: 'value'; id: number } | { kind: 'variable'; variable: JlVariable } | { kind: 'constant'; value: JlValue };
export type SpDoes =
  | { kind: 'operator'; name: JlOperator }
  | { kind: 'library'; name: JlLibrary }
  | { kind: 'call'; name: string; site: JlExpr }
  | { kind: 'make'; type: JlType }
  | { kind: 'field'; field: string }
  | { kind: 'isa'; type: JlType }
  /** Just takes over the operand. */
  | { kind: 'move' };
export interface SpLine extends JlSpan {
  /** The number behind %, counted through the function; also the place of the line in the listing. */
  id: number;
  does: SpDoes;
  args: SpOperand[];
  /** The variable that gets the value. */
  into?: JlVariable;
}
export type SpEnd = { kind: 'goto'; to: number } | { kind: 'branch'; condition: SpOperand; then: number; otherwise: number; at: JlSpan } | { kind: 'return'; value: SpOperand };
export interface SpBlock {
  id: number;
  lines: SpLine[];
  end: SpEnd;
  /** Variables of a loop body: every round starts without a value for them. */
  fresh: JlVariable[];
}
export interface SpCode { blocks: SpBlock[]; variables: JlVariable[]; lines: number }

class Lowering {
  private blocks: SpBlock[] = [];
  private now!: SpBlock;
  private count = 0;
  private temporaries: JlVariable[] = [];
  /** Nothing can get here: the statements before always leave. */
  private dead = false;

  code(body: JlStmt[], variables: JlVariable[]): SpCode {
    this.start(this.block());
    const last = this.list(body, true);
    if (!this.dead) this.finish({ kind: 'return', value: last ?? { kind: 'constant', value: undefined } });
    return this.tidy([...variables, ...this.temporaries]);
  }
  private block(): SpBlock {
    return { id: 0, lines: [], fresh: [], end: { kind: 'return', value: { kind: 'constant', value: undefined } } };
  }
  private targets = new Map<SpEnd, SpBlock[]>();
  private start(block: SpBlock) {
    this.blocks.push(block);
    this.now = block;
    this.dead = false;
  }
  private finish(end: SpEnd, ...to: SpBlock[]) {
    if (this.dead) return;
    this.now.end = end;
    this.targets.set(end, to);
    this.dead = true;
  }
  private jump(to: SpBlock) { this.finish({ kind: 'goto', to: 0 }, to); }

  /** Blocks get their numbers at the end, without the ones nothing jumps to. */
  private tidy(variables: JlVariable[]): SpCode {
    const seen = new Set<SpBlock>();
    const visit = (block: SpBlock) => {
      if (seen.has(block)) return;
      seen.add(block);
      (this.targets.get(block.end) ?? []).forEach(visit);
    };
    visit(this.blocks[0]);
    // A block that only jumps on is left out.
    const final = (block: SpBlock): SpBlock => {
      const [next] = this.targets.get(block.end) ?? [];
      return !block.lines.length && !block.fresh.length && block.end.kind === 'goto' && next !== block && next !== this.blocks[0] ? final(next) : block;
    };
    const kept = this.blocks.filter((block, index) => seen.has(block) && (index === 0 || final(block) === block));
    kept.forEach((block, index) => { block.id = index; });
    let id = 0;
    const numbers = new Map<number, number>();
    for (const block of kept) for (const line of block.lines) numbers.set(line.id, ++id);
    const renumber = (operand: SpOperand): SpOperand => (operand.kind === 'value' ? { ...operand, id: numbers.get(operand.id)! } : operand);
    const blocks = kept.map((block): SpBlock => {
      const to = (this.targets.get(block.end) ?? []).map((target) => final(target).id);
      const { end } = block;
      return {
        ...block,
        lines: block.lines.map((line) => ({ ...line, id: numbers.get(line.id)!, args: line.args.map(renumber) })),
        end: end.kind === 'goto' ? { ...end, to: to[0] } : end.kind === 'branch' ? { ...end, condition: renumber(end.condition), then: to[0], otherwise: to[1] } : { ...end, value: renumber(end.value) },
      };
    });
    return { blocks, variables, lines: id };
  }

  private add(at: JlSpan, does: SpDoes, args: SpOperand[], into?: JlVariable): SpOperand {
    const id = ++this.count;
    this.now.lines.push({ id, does, args, into, start: at.start, end: at.end });
    return into ? { kind: 'variable', variable: into } : { kind: 'value', id };
  }
  private temporary(at: JlSpan): JlVariable {
    const variable: JlVariable = { name: `t${this.temporaries.length + 1}`, param: false, index: -1, start: at.start, end: at.end };
    this.temporaries.push(variable);
    return variable;
  }

  /** The value of the last statement; with `tail` every path returns by itself. */
  private list(stmts: JlStmt[], tail: boolean): SpOperand | undefined {
    let last: SpOperand | undefined;
    stmts.forEach((stmt, index) => {
      if (this.dead) return;
      last = this.stmt(stmt, tail && index === stmts.length - 1);
    });
    if (tail && !stmts.length && !this.dead) this.finish({ kind: 'return', value: { kind: 'constant', value: undefined } });
    return last;
  }
  private stmt(stmt: JlStmt, tail: boolean): SpOperand | undefined {
    switch (stmt.kind) {
      case 'assign': {
        const value = this.expr(stmt.value, stmt.variable);
        if (tail) this.finish({ kind: 'return', value });
        return value;
      }
      case 'run': {
        const value = this.expr(stmt.value);
        if (tail) this.finish({ kind: 'return', value });
        return value;
      }
      case 'return': {
        this.finish({ kind: 'return', value: stmt.value ? this.expr(stmt.value) : { kind: 'constant', value: undefined } });
        return undefined;
      }
      case 'if': {
        const [then, otherwise, after] = [this.block(), this.block(), this.block()];
        this.truth(stmt.condition, then, otherwise);
        this.start(then);
        this.list(stmt.then, tail);
        this.jump(after);
        this.start(otherwise);
        this.list(stmt.otherwise ?? [], tail);
        this.jump(after);
        this.start(after);
        this.dead = tail;
        return undefined;
      }
      case 'while': {
        const [head, body, after] = [this.block(), this.block(), this.block()];
        this.jump(head);
        this.start(head);
        this.truth(stmt.condition, body, after);
        this.start(body);
        body.fresh = stmt.locals;
        this.list(stmt.body, false);
        this.jump(head);
        this.start(after);
        if (tail) this.finish({ kind: 'return', value: { kind: 'constant', value: undefined } });
        return undefined;
      }
    }
  }
  /** Jumps to one of two blocks; && and || need no value of their own here. */
  private truth(expr: JlExpr, then: SpBlock, otherwise: SpBlock) {
    if (expr.kind === 'both' || expr.kind === 'either') {
      const right = this.block();
      if (expr.kind === 'both') this.truth(expr.left, right, otherwise);
      else this.truth(expr.left, then, right);
      this.start(right);
      this.truth(expr.right, then, otherwise);
      return;
    }
    const condition = this.expr(expr);
    this.finish({ kind: 'branch', condition, then: 0, otherwise: 0, at: expr }, then, otherwise);
  }
  private expr(expr: JlExpr, into?: JlVariable): SpOperand {
    const put = (operand: SpOperand): SpOperand => (into ? this.add(expr, { kind: 'move' }, [operand], into) : operand);
    switch (expr.kind) {
      case 'literal': return put({ kind: 'constant', value: expr.value });
      case 'name': return put({ kind: 'variable', variable: expr.variable });
      case 'both':
      case 'either':
      case 'choose': {
        const result = into ?? this.temporary(expr);
        const [yes, no, after] = [this.block(), this.block(), this.block()];
        this.truth(expr.kind === 'choose' ? expr.condition : expr.left, yes, no);
        const [then, otherwise]: [JlExpr | boolean, JlExpr | boolean] = expr.kind === 'choose' ? [expr.then, expr.otherwise] : expr.kind === 'both' ? [expr.right, false] : [true, expr.right];
        for (const [block, value] of [[yes, then], [no, otherwise]] as const) {
          this.start(block);
          if (typeof value === 'boolean') this.add(expr, { kind: 'move' }, [{ kind: 'constant', value }], result);
          else this.expr(value, result);
          this.jump(after);
        }
        this.start(after);
        return { kind: 'variable', variable: result };
      }
      case 'field': return this.add(expr, { kind: 'field', field: expr.field }, [this.expr(expr.object)], into);
      case 'isa': return this.add(expr, { kind: 'isa', type: expr.type }, [this.expr(expr.value)], into);
      default: {
        const args = expr.args.map((arg) => this.expr(arg));
        const does: SpDoes = expr.kind === 'operator' ? { kind: 'operator', name: expr.operator } : expr.kind === 'library' ? { kind: 'library', name: expr.name }
          : expr.kind === 'make' ? { kind: 'make', type: expr.type } : { kind: 'call', name: expr.name, site: expr };
        return this.add(expr, does, args, into);
      }
    }
  }
}
export const spLower = (body: JlStmt[], variables: JlVariable[]): SpCode => new Lowering().code(body, variables);

/* ------------------------------------------------------------------- types */

/** What is known about a value: the types it can have, none if it never arrives, and the value itself if only one is possible. */
export interface SpKnown { types: JlType[]; value?: { is: JlValue } }
export const SP_NEVER: SpKnown = { types: [] };
export const spOf = (...types: JlType[]): SpKnown => ({ types });
const exactly = (value: JlValue): SpKnown => ({ types: [jlTypeOf(value)], value: { is: value } });
/** Exactly one type, and values of that type exist: code for it needs no questions. */
export const spSettled = (known: SpKnown) => known.types.length === 1 && !known.types[0].abstract;
const order = (types: JlType[]) => [...types].sort((a, b) => (a.name < b.name ? -1 : 1));
export function spJoin(a: SpKnown, b: SpKnown): SpKnown {
  if (!a.types.length) return b;
  if (!b.types.length) return a;
  const same = a.value && b.value && jlSame(a.value.is, b.value.is) ? a.value : undefined;
  const all = [...a.types, ...b.types.filter((type) => !a.types.includes(type))];
  return { types: order(all.filter((type) => !all.some((other) => other !== type && jlIsA(type, other)))), value: same };
}
const sameKnown = (a: SpKnown, b: SpKnown) => a.types.length === b.types.length && a.types.every((type, index) => type === b.types[index]) && !a.value === !b.value && (!a.value || jlSame(a.value.is, b.value!.is));
/** The part that also belongs to `type`, and the part that does not. */
function only(known: SpKnown, type: JlType): SpKnown {
  const types = known.types.flatMap((item) => (jlIsA(item, type) ? [item] : jlIsA(type, item) ? [type] : []));
  return { types, value: types.length ? known.value : undefined };
}
const without = (known: SpKnown, type: JlType): SpKnown => { const types = known.types.filter((item) => !jlIsA(item, type)); return { types, value: types.length ? known.value : undefined }; };
export const spName = (known: SpKnown) => (known.types.length === 0 ? 'Union{}' : known.types.length === 1 ? known.types[0].name : `Union{${known.types.map((type) => type.name).join(', ')}}`);

/** One value of each built-in type, to see what an operator makes of the types. */
const SAMPLES: Record<string, JlValue> = { Int64: 1n, Float64: 1, Bool: true, String: 'a', Nothing: undefined };
const sample = (type: JlType): JlValue => (type.name in SAMPLES && type.builtin ? SAMPLES[type.name] : { type, values: [] });
function attempt(work: () => JlValue): JlValue | typeof FAILED {
  try {
    return work();
  } catch (error) {
    if (error instanceof JlStop) return FAILED;
    throw error;
  }
}
const FAILED = Symbol('failed');
/** Julia tries all combinations of a few union types, but at most four; after that it looks at the call as a whole. */
const SPLIT = 4;
const MATCHES = 3;
function combinations(args: SpKnown[]): JlType[][] | undefined {
  if (args.reduce((product, arg) => product * arg.types.length, 1) > SPLIT) return undefined;
  return args.reduce<JlType[][]>((lists, arg) => lists.flatMap((list) => arg.types.map((type) => [...list, type])), [[]]);
}
const COMPARISONS = ['==', '!=', '<', '<=', '>', '>='];

/* --------------------------------------------------------------- inference */

export interface SpState { known: Map<JlVariable, SpKnown> }
/** How a line can be carried out: what is settled before the program runs. */
export type SpHow =
  /** One case, decided. */
  | 'settled'
  /** A few cases; a look at the types decides. */
  | 'split'
  /** Nothing is known; the method is looked up while running. */
  | 'dynamic';
export interface SpTyped { args: SpKnown[]; result: SpKnown; how: SpHow; calls: SpInstance[] }
export interface SpVisit {
  instance: SpInstance;
  block: number;
  /** Which look at this block it is, starting with 1. */
  time: number;
  /** Which time the whole function is gone through; more than 1 only if it calls itself. */
  round: number;
  before: Map<JlVariable, SpKnown>;
  after: Map<JlVariable, SpKnown>;
  /** The lines as far as this look got. */
  lines: { line: SpLine; typed: SpTyped }[];
  returned?: SpKnown;
  /** Blocks that have to be looked at because of this one. */
  next: number[];
}
export interface SpInstance {
  method: JlMethod;
  args: SpKnown[];
  code: SpCode;
  result: SpKnown;
  /** Per block, what is known when it is entered; blocks never entered are missing. */
  entry: Map<number, Map<JlVariable, SpKnown>>;
  lines: Map<number, SpTyped>;
  conditions: Map<number, SpKnown>;
  /** Everything a variable can be anywhere in the function. */
  variables: Map<JlVariable, SpKnown>;
  visits: SpVisit[];
  /** How often the function was gone through as a whole; more than once only if it calls itself. */
  rounds: number;
  state: 'open' | 'used' | 'done';
}
interface Narrowed { variable: JlVariable; then: SpKnown; otherwise: SpKnown }
/** julia: until nothing changes. once: every block a single time, a mistake on purpose. unknown: results of calls are not trusted. */
export type SpMode = 'julia' | 'once' | 'unknown';
export const spKey = (method: JlMethod, args: SpKnown[]) => `${method.id}(${args.map(spName).join(', ')})`;
const WORK = 4000;

export class Inference {
  readonly instances = new Map<string, SpInstance>();
  /** In the order in which they were finished. */
  readonly finished: SpInstance[] = [];
  private work = 0;
  private codes = new Map<JlMethod, SpCode>();
  private open: SpInstance[] = [];
  constructor(private mode: SpMode, private table: (name: string) => JlMethod[]) {}

  lowered(method: JlMethod): SpCode {
    const code = this.codes.get(method) ?? spLower(method.body, method.variables);
    this.codes.set(method, code);
    return code;
  }
  /** The function for these argument types; only types count, not values. */
  infer(method: JlMethod, given: SpKnown[]): SpInstance {
    const args = given.map(({ types }) => ({ types }));
    const key = spKey(method, args);
    let instance = this.instances.get(key);
    if (instance?.state === 'done') return instance;
    if (instance && this.open.includes(instance)) {
      // It calls itself: go on with what is known so far.
      instance.state = 'used';
      return instance;
    }
    instance ??= { method, args, code: this.lowered(method), result: SP_NEVER, entry: new Map(), lines: new Map(), conditions: new Map(), variables: new Map(), visits: [], rounds: 0, state: 'open' };
    this.instances.set(key, instance);
    this.open.push(instance);
    for (;;) {
      instance.state = 'open';
      instance.rounds++;
      const result = this.pass(instance);
      const settled = sameKnown(result, instance.result);
      instance.result = result;
      // `state` changes while the body is gone through.
      if ((instance.state as SpInstance['state']) !== 'used' || settled || this.mode === 'once') break;
    }
    this.open.pop();
    // While a caller of this function is still open, its result may rest on an unfinished one: it is done again later.
    if (this.open.some((other) => other.state === 'used')) return instance;
    instance.state = 'done';
    if (!this.finished.includes(instance)) this.finished.push(instance);
    return instance;
  }

  private pass(instance: SpInstance): SpKnown {
    const { code, method } = instance;
    instance.entry = new Map([[0, new Map(method.params.map((param, index) => [param, instance.args[index]]))]]);
    instance.lines = new Map();
    instance.conditions = new Map();
    instance.variables = new Map(method.params.map((param, index) => [param, instance.args[index]]));
    const looked = new Map<number, number>();
    const waiting = new Set([0]);
    let result = SP_NEVER;
    while (waiting.size) {
      const id = Math.min(...waiting);
      waiting.delete(id);
      if (++this.work > WORK) throw new CompileError({ stage: 'specialize', message: T('类型推断超过 {#0} 步，已停止。请把程序写短一点。', WORK), start: method.head.start, end: method.head.end });
      const time = (looked.get(id) ?? 0) + 1;
      looked.set(id, time);
      const visit = this.block(instance, code.blocks[id], time, (to, known) => {
        if (this.mode === 'once' && looked.has(to)) return false;
        const old = instance.entry.get(to);
        const merged = old ? joined(old, known) : known;
        if (old && equal(old, merged)) return false;
        instance.entry.set(to, merged);
        waiting.add(to);
        return true;
      });
      instance.visits.push(visit);
      if (visit.returned) result = spJoin(result, visit.returned);
    }
    return result;
  }

  private block(instance: SpInstance, block: SpBlock, time: number, enter: (to: number, known: Map<JlVariable, SpKnown>) => boolean): SpVisit {
    const before = instance.entry.get(block.id)!;
    const known = new Map(before);
    block.fresh.forEach((variable) => known.delete(variable));
    const narrowed = new Map<number, Narrowed>();
    const visit: SpVisit = { instance, block: block.id, time, round: instance.rounds, before, after: known, lines: [], next: [] };
    const read = (operand: SpOperand): SpKnown => (operand.kind === 'constant' ? exactly(operand.value) : operand.kind === 'variable' ? known.get(operand.variable) ?? SP_NEVER : instance.lines.get(operand.id)!.result);
    for (const line of block.lines) {
      const args = line.args.map(read);
      const typed = this.line(line, args);
      instance.lines.set(line.id, typed);
      visit.lines.push({ line, typed });
      if (!typed.result.types.length) return visit;
      // What a line needs to work is known about its operands from here on.
      typed.needs?.forEach((need, index) => {
        const operand = line.args[index];
        if (operand.kind === 'variable' && !sameKnown(need, args[index])) known.set(operand.variable, need);
      });
      const [first] = line.args;
      if (line.does.kind === 'isa' && first.kind === 'variable') {
        narrowed.set(line.id, { variable: first.variable, then: only(args[0], line.does.type), otherwise: without(args[0], line.does.type) });
      } else if (line.does.kind === 'operator' && line.does.name === '!' && first.kind === 'value' && narrowed.has(first.id)) {
        const { variable, then, otherwise } = narrowed.get(first.id)!;
        narrowed.set(line.id, { variable, then: otherwise, otherwise: then });
      }
      if (line.into) {
        known.set(line.into, typed.result);
        instance.variables.set(line.into, spJoin(instance.variables.get(line.into) ?? SP_NEVER, { types: typed.result.types }));
        for (const [id, item] of narrowed) if (item.variable === line.into) narrowed.delete(id);
      }
    }
    const { end } = block;
    if (end.kind === 'return') {
      const value = read(end.value);
      if (value.types.length) visit.returned = value;
    } else if (end.kind === 'goto') {
      if (enter(end.to, known)) visit.next.push(end.to);
    } else {
      const condition = only(read(end.condition), BOOL);
      instance.conditions.set(block.id, read(end.condition));
      if (!condition.types.length) return visit;
      const certain = condition.value?.is;
      const change = end.condition.kind === 'value' ? narrowed.get(end.condition.id) : undefined;
      for (const side of [true, false]) {
        if (certain === !side) continue;
        const part = change && (side ? change.then : change.otherwise);
        if (part && !part.types.length) continue;
        const to = side ? end.then : end.otherwise;
        if (enter(to, part ? new Map([...known, [change!.variable, part]]) : known)) visit.next.push(to);
      }
    }
    return visit;
  }

  private line(line: SpLine, given: SpKnown[]): SpTyped & { needs?: SpKnown[] } {
    const { does } = line;
    // A loop seen only once would look as if its counter never changed; only types are kept then.
    const args = this.mode === 'once' ? given.map(({ types }) => ({ types })) : given;
    const typed = (result: SpKnown, how: SpHow = 'settled'): SpTyped => ({ args, result, how, calls: [] });
    if (args.some((arg) => !arg.types.length)) return typed(SP_NEVER);
    switch (does.kind) {
      case 'move': return typed(args[0]);
      case 'make': return typed(spOf(does.type));
      case 'isa': {
        const [yes, no] = [only(args[0], does.type), without(args[0], does.type)];
        return !yes.types.length || !no.types.length ? typed(exactly(yes.types.length > 0)) : typed(spOf(BOOL), 'split');
      }
      case 'field': {
        const found = args[0].types.map((type) => (type.abstract ? ANY : type.fields.find((field) => field.name === does.field)?.type));
        const types = found.filter((type) => type !== undefined);
        return typed(types.map((type) => spOf(type)).reduce(spJoin, SP_NEVER), args[0].types.some((type) => type.abstract) ? 'dynamic' : args[0].types.length > 1 ? 'split' : 'settled');
      }
      case 'library': return this.library(does.name, args);
      case 'operator': {
        const own = args.some((arg) => arg.types.some((type) => !type.builtin || type === ANY)) && this.table(does.name).length > 0;
        return own ? this.call(does.name, args, does.name) : this.operator(does.name, args);
      }
      case 'call': return this.call(does.name, args);
    }
  }
  /** Built-in functions: every combination of types is tried on sample values. */
  private tried(name: string, args: SpKnown[], work: (values: JlValue[]) => JlValue, needs: boolean): SpTyped & { needs?: SpKnown[] } {
    const values = args.map((arg) => arg.value);
    if (values.every((value) => value && typeof value.is !== 'string')) {
      const result = attempt(() => work(values.map((value) => value!.is)));
      return { args, result: result === FAILED ? SP_NEVER : exactly(result), how: 'settled', calls: [] };
    }
    const list = combinations(args);
    if (!list || args.some((arg) => arg.types.some((type) => type.abstract))) {
      // A text or nothing next to something unknown never fits an arithmetic operator.
      const hopeless = needs && name !== '*' && args.some((arg) => arg.types.every((type) => !type.abstract && attempt(() => jlOperate('-', [sample(type)])) === FAILED));
      return { args, result: hopeless ? SP_NEVER : spOf(ANY), how: 'dynamic', calls: [] };
    }
    const fitting = list.flatMap((types) => {
      const result = attempt(() => work(types.map(sample)));
      return result === FAILED ? [] : [{ types, result: jlTypeOf(result) }];
    });
    return {
      args, calls: [], how: list.length > 1 ? 'split' : 'settled',
      result: fitting.map((item) => spOf(item.result)).reduce(spJoin, SP_NEVER),
      needs: needs && fitting.length < list.length ? args.map((arg, index) => ({ types: arg.types.filter((type) => fitting.some((item) => item.types[index] === type)), value: arg.value })) : undefined,
    };
  }
  private operator(name: JlOperator, args: SpKnown[]) {
    return this.tried(name, args, (values) => jlOperate(name, values), !COMPARISONS.includes(name));
  }
  private library(name: JlLibrary, args: SpKnown[]): SpTyped & { needs?: SpKnown[] } {
    const unknown = args.some((arg) => arg.types.some((type) => type.abstract));
    if (name === 'println' || (name === 'string' && (args.length !== 1 || !unknown))) return { args, result: spOf(name === 'println' ? NOTHING : STRING), how: unknown ? 'dynamic' : args.some((arg) => arg.types.length > 1) ? 'split' : 'settled', calls: [] };
    if (name === 'typeof') {
      const [{ types }] = args;
      const shown = jlTypeOf({ shown: ANY });
      return { args, result: types.length === 1 && !unknown ? { types: [shown], value: { is: { shown: types[0] } } } : spOf(shown), how: unknown || types.length > 1 ? 'split' : 'settled', calls: [] };
    }
    if (name === 'string') return { args, result: spOf(ANY), how: 'dynamic', calls: [] };
    return this.tried(name, args, (values) => jlLibrary(name, values), true);
  }

  /** Methods a call with these types can reach, without those that a more specific one covers completely. */
  private matches(name: string, args: SpKnown[]): { method: JlMethod; args: SpKnown[] }[] {
    const fitting = this.table(name).filter((method) => method.types.length === args.length).map((method) => ({ method, args: args.map((arg, index) => only({ types: arg.types }, method.types[index])) }))
      .filter((item) => item.args.every((arg) => arg.types.length > 0));
    const covers = (method: JlMethod, types: SpKnown[]) => types.every((arg, index) => arg.types.every((type) => jlIsA(type, method.types[index])));
    return fitting.filter((item) => !fitting.some((other) => other !== item && jdMoreSpecific(other.method.types, item.method.types) && covers(other.method, item.args)));
  }
  private call(name: string, args: SpKnown[], operator?: JlOperator): SpTyped & { needs?: SpKnown[] } {
    const list = combinations(args);
    const cases = list ? list.map((types) => types.map((type) => spOf(type))) : [args];
    const found = cases.map((types) => {
      const builtin = operator && !types.some((arg) => arg.types.some((type) => !type.builtin));
      if (builtin) {
        const { result, how } = this.operator(operator, types);
        return { types, result, how, calls: [] as SpInstance[] };
      }
      const matches = this.matches(name, types);
      if (matches.length > MATCHES || (operator && types.some((arg) => arg.types.some((type) => type.abstract)))) return { types, result: spOf(ANY), how: 'dynamic' as SpHow, calls: [] };
      const calls = matches.map((match) => this.infer(match.method, match.args));
      const exact = types.every(spSettled) && (matches.length < 2 || !!jdBest(matches.map((match) => match.method)));
      const result = this.mode === 'unknown' ? (calls.length ? spOf(ANY) : SP_NEVER) : exact || !types.every(spSettled) ? calls.map((call) => call.result).reduce(spJoin, SP_NEVER) : SP_NEVER;
      return { types, result, how: (types.every(spSettled) ? 'settled' : 'dynamic') as SpHow, calls };
    });
    const working = found.filter((item) => item.calls.length || item.result.types.length);
    return {
      args, calls: [...new Set(found.flatMap((item) => item.calls))],
      result: found.map((item) => item.result).reduce(spJoin, SP_NEVER),
      how: found.some((item) => item.how === 'dynamic') ? 'dynamic' : found.length > 1 ? 'split' : 'settled',
      needs: list && working.length && working.length < found.length ? args.map((arg, index) => ({ types: arg.types.filter((type) => working.some((item) => item.types[index].types[0] === type)), value: arg.value })) : undefined,
    };
  }
}
function joined(a: Map<JlVariable, SpKnown>, b: Map<JlVariable, SpKnown>) {
  const all = new Map(a);
  for (const [variable, known] of b) all.set(variable, spJoin(a.get(variable) ?? SP_NEVER, known));
  return all;
}
const equal = (a: Map<JlVariable, SpKnown>, b: Map<JlVariable, SpKnown>) => a.size === b.size && [...a].every(([variable, known]) => b.has(variable) && sameKnown(known, b.get(variable)!));
export const spCallName = (instance: SpInstance) => (instance.args.every((arg) => arg.types.length === 1) ? jlCallText(instance.method.name, instance.args.map((arg) => arg.types[0])) : `${instance.method.name}(${instance.args.map((arg) => `::${spName(arg)}`).join(', ')})`);
export { JL_LIMITS };
