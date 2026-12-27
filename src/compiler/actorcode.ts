import { T } from '../i18n';
import { AC_LIMITS, acFail, names, type AcArithmetic, type AcClause, type AcCompare, type AcExpr, type AcProgram, type AcRuntime, type AcSpan } from './actorlang';

// Compiles the small Erlang language of lab 70 to instructions of the BEAM, Erlang's register machine: arguments and
// temporary values in x registers, values that must survive a call in y registers of a stack frame. The instructions are
// the real ones, so `acAssembly` can print a module that the real Erlang assembler and its checker accept.

export type AcOperand = { kind: 'x' | 'y'; index: number } | { kind: 'int'; value: number } | { kind: 'atom'; name: string } | { kind: 'nil' };
export type AcRegister = AcOperand & { kind: 'x' | 'y' };
type AcTest = 'is_lt' | 'is_ge' | 'is_eq' | 'is_ne' | 'is_eq_exact' | 'is_ne_exact';
export type AcInstruction = Partial<AcSpan> & (
  | { op: 'label'; label: number }
  | { op: 'func_info' }
  | { op: 'move'; from: AcOperand; to: AcRegister }
  | { op: 'test'; test: AcTest; fail: number; left: AcOperand; right: AcOperand }
  | { op: 'is_nil' | 'is_nonempty_list'; fail: number; from: AcRegister }
  | { op: 'is_tuple'; fail: number; from: AcRegister; size: number }
  | { op: 'is_tagged_tuple'; fail: number; from: AcRegister; size: number; tag: string }
  | { op: 'get_tuple_element'; from: AcRegister; index: number; to: AcRegister }
  | { op: 'get_list'; from: AcRegister; head?: AcRegister; tail?: AcRegister }
  | { op: 'arithmetic'; operator: AcArithmetic; fail: number; live: number; left: AcOperand; right: AcOperand; to: AcRegister }
  | { op: 'compare'; operator: AcCompare; left: AcOperand; right: AcOperand; to: AcRegister }
  | { op: 'test_heap'; words: number; live: number }
  | { op: 'put_list'; head: AcOperand; tail: AcOperand; to: AcRegister }
  | { op: 'put_tuple'; items: AcOperand[]; to: AcRegister }
  | { op: 'make_fun'; lambda: number; free: AcRegister[]; to: AcRegister; live: number }
  | { op: 'self'; to: AcRegister }
  | { op: 'node'; of?: AcRegister; to: AcRegister }
  | { op: 'allocate'; slots: number; live: number }
  | { op: 'init_yregs'; slots: number[] }
  | { op: 'deallocate'; slots: number }
  | { op: 'call'; target: number }
  | { op: 'call_last'; target: number; slots: number }
  | { op: 'call_only'; target: number }
  | { op: 'call_ext'; name: AcSpawn | 'print' | 'halt' | AcRuntime; arity: number }
  | { op: 'return' }
  | { op: 'jump'; label: number }
  | { op: 'send' }
  | { op: 'loop_rec'; fail: number }
  | { op: 'remove_message' }
  | { op: 'loop_rec_end'; label: number }
  | { op: 'wait'; label: number }
  | { op: 'wait_timeout'; label: number; time: AcOperand }
  | { op: 'timeout' }
  | { op: 'badmatch' | 'case_end'; from: AcRegister }
);
export type AcSpawn = 'spawn' | 'spawn_monitor' | 'spawn_link';
export interface AcCode extends AcSpan {
  name: string; arity: number;
  /** The label that calls jump to. */
  entry: number;
  instructions: AcInstruction[];
  /** The function or the fun this code was made from. */
  parent?: string;
  /** What an actor that starts here is called. */
  actor?: string;
}
export interface AcModule { program: AcProgram; codes: AcCode[]; labels: number }

/** One step of a body after nested calls have been given names. `into` is the variable that gets the value. */
type Step = AcSpan & (
  | { op: 'set'; into: string; value: AcExpr }
  | { op: 'call'; into?: string; name: string; args: AcExpr[] }
  | { op: 'tail'; name: string; args: AcExpr[] }
  | { op: 'self'; into?: string }
  | { op: 'node'; into?: string; of?: AcExpr }
  | { op: 'halt'; into?: string }
  | { op: 'spawn'; into?: string; lambda: number; node?: AcExpr; free: string[]; tie?: 'monitor' | 'link' }
  | { op: 'runtime'; into?: string; name: AcRuntime; args: AcExpr[] }
  | { op: 'print'; into?: string; value: AcExpr }
  | { op: 'send'; into?: string; to: AcExpr; message: AcExpr }
  | { op: 'match'; pattern: AcExpr; value: AcExpr }
  | { op: 'case' | 'receive'; into?: string; last: boolean; value?: AcExpr; branches: { clause: AcClause; steps: Step[] }[]; after?: { time: AcExpr; steps: Step[]; at: AcSpan } }
  | { op: 'return'; value: AcExpr }
);
type Destination = 'return' | 'drop' | { into: string };

const read = (name: string, at: AcSpan): AcExpr => ({ kind: 'var', name, bound: true, start: at.start, end: at.end });
const OUTSIDE = ['call', 'self', 'node', 'halt', 'spawn', 'print', 'runtime'];
const busy = (expr: AcExpr): boolean => OUTSIDE.includes(expr.kind) || parts(expr).some(busy);
/** Arithmetic can fail, so it may not move past a call. */
const risky = (expr: AcExpr): boolean => expr.kind === 'arithmetic' || parts(expr).some(risky);
function parts(expr: AcExpr): AcExpr[] {
  switch (expr.kind) {
    case 'tuple': return expr.items;
    case 'cons': return [expr.head, expr.tail];
    case 'arithmetic': case 'compare': return [expr.left, expr.right];
    default: return [];
  }
}
const same = (left: AcOperand, right: AcOperand) => (left.kind === 'x' || left.kind === 'y') && left.kind === right.kind && left.index === right.index;
const X = (index: number): AcRegister => ({ kind: 'x', index });

class Compiler {
  codes: AcCode[] = [];
  private labels = 0;
  private temporaries = 0;
  private entries = new Map<string, number>();
  private waiting: { code: AcCode; body: AcExpr[]; free: string[] }[] = [];
  constructor(private readonly program: AcProgram) {}

  module(): AcModule {
    for (const { name, arity, start, end } of this.program.functions) {
      this.labels += 2;
      this.entries.set(`${name}/${arity}`, this.labels);
      this.codes.push({ name, arity, entry: this.labels, instructions: [], start, end });
    }
    this.program.functions.forEach((item, index) => this.function(this.codes[index], item.clauses.map((clause) => ({ ...clause, steps: () => this.steps(clause.body, 'return', `${item.name}/${item.arity}`) }))));
    for (let next = this.waiting.shift(); next; next = this.waiting.shift()) {
      const { code, body, free } = next;
      const patterns = free.map((name): AcExpr => ({ kind: 'var', name, bound: false, start: code.start, end: code.end }));
      this.function(code, [{ patterns, guards: [], steps: () => this.steps(body, 'return', code.parent!), start: code.start, end: code.end }]);
    }
    const count = this.codes.reduce((sum, code) => sum + code.instructions.length, 0);
    if (count > AC_LIMITS.instructions) acFail({ start: 0, end: this.program.source.length }, T('编译出来超过 {#0} 条指令，请缩小示例。', AC_LIMITS.instructions));
    return { program: this.program, codes: this.codes, labels: this.labels };
  }

  // Names for nested calls ----------------------------------------------------------------------------------------------

  private temporary() { return `$${++this.temporaries}`; }
  private steps(body: AcExpr[], destination: Destination, parent: string): Step[] {
    const steps: Step[] = [];
    body.forEach((expr, index) => this.step(expr, index === body.length - 1 ? destination : 'drop', steps, parent));
    return steps;
  }

  private step(expr: AcExpr, destination: Destination, out: Step[], parent: string) {
    const at = { start: expr.start, end: expr.end };
    const into = destination === 'drop' ? undefined : destination === 'return' ? this.temporary() : destination.into;
    const finish = () => { if (destination === 'return') out.push({ op: 'return', value: read(into!, at), ...at }); };
    switch (expr.kind) {
      case 'match': {
        const plain = expr.pattern.kind === 'var' && !expr.pattern.bound;
        const target = plain ? (expr.pattern as { name: string }).name : this.temporary();
        this.step(expr.value, { into: target }, out, parent);
        if (!plain) out.push({ op: 'match', pattern: expr.pattern, value: read(target, at), ...at });
        if (destination === 'return') out.push({ op: 'return', value: read(target, at), ...at });
        else if (destination !== 'drop') out.push({ op: 'set', into: destination.into, value: read(target, at), ...at });
        return;
      }
      case 'send': {
        const [to, message] = this.simple([expr.to, expr.message], out, parent);
        out.push({ op: 'send', into, to, message, ...at });
        return finish();
      }
      case 'call': {
        const args = this.simple(expr.args, out, parent);
        if (destination === 'return') { out.push({ op: 'tail', name: `${expr.name}/${args.length}`, args, ...at }); return; }
        out.push({ op: 'call', into, name: `${expr.name}/${args.length}`, args, ...at });
        return;
      }
      case 'self': out.push({ op: 'self', into, ...at }); return finish();
      case 'print': out.push({ op: 'print', into, value: this.simple([expr.value], out, parent)[0], ...at }); return finish();
      case 'halt': out.push({ op: 'halt', into, ...at }); return finish();
      case 'node': out.push({ op: 'node', into, of: expr.of && this.simple([expr.of], out, parent)[0], ...at }); return finish();
      case 'spawn': {
        const node = expr.node && this.simple([expr.node], out, parent)[0];
        out.push({ op: 'spawn', into, lambda: this.lambda(expr, parent), node, free: expr.free, tie: expr.tie, ...at });
        return finish();
      }
      case 'runtime': {
        out.push({ op: 'runtime', into, name: expr.name, args: this.simple(expr.args, out, parent), ...at });
        return finish();
      }
      case 'case': case 'receive': {
        const value = expr.kind === 'case' ? this.simple([expr.value], out, parent)[0] : undefined;
        // `after infinity` is a receive without a limit.
        const limit = expr.kind === 'receive' && expr.after && !(expr.after.time.kind === 'atom' && expr.after.time.name === 'infinity') ? expr.after : undefined;
        const after = limit && { time: this.fixed(limit.time, out, parent), steps: this.steps(limit.body, destination, parent), at: limit };
        out.push({ op: expr.kind, into: destination === 'return' ? undefined : into, last: destination === 'return', value, branches: expr.clauses.map((clause) => ({ clause, steps: this.steps(clause.body, destination, parent) })), after, ...at });
        return;
      }
      default: {
        const [value] = this.simple([expr], out, parent);
        if (destination === 'return') out.push({ op: 'return', value, ...at });
        else out.push({ op: 'set', into: into ?? this.temporary(), value, ...at });
      }
    }
  }

  /** A time that is needed again after each letter that does not fit: a number, or a value with a name. */
  private fixed(time: AcExpr, out: Step[], parent: string): AcExpr {
    const [value] = this.simple([time], out, parent);
    if (['int', 'atom', 'var'].includes(value.kind)) return value;
    const into = this.temporary();
    out.push({ op: 'set', into, value, start: time.start, end: time.end });
    return read(into, time);
  }

  /** Gives every call inside some expressions a name of its own, from left to right. */
  private simple(exprs: AcExpr[], out: Step[], parent: string): AcExpr[] {
    const last = exprs.map(busy).lastIndexOf(true);
    return exprs.map((expr, index) => {
      if (index > last) return expr;
      let value = expr;
      if (OUTSIDE.includes(expr.kind)) {
        const into = this.temporary();
        this.step(expr, { into }, out, parent);
        return read(into, expr);
      }
      if (expr.kind === 'tuple') value = { ...expr, items: this.simple(expr.items, out, parent) };
      else if (expr.kind === 'cons') { const [head, tail] = this.simple([expr.head, expr.tail], out, parent); value = { ...expr, head, tail }; }
      else if (expr.kind === 'arithmetic' || expr.kind === 'compare') { const [left, right] = this.simple([expr.left, expr.right], out, parent); value = { ...expr, left, right }; }
      if (index < last && risky(value)) {
        const into = this.temporary();
        out.push({ op: 'set', into, value, start: expr.start, end: expr.end });
        return read(into, expr);
      }
      return value;
    });
  }

  private lambda(expr: AcExpr & { kind: 'spawn' }, parent: string): number {
    this.labels += 2;
    const count = [...this.codes, ...this.waiting.map((item) => item.code)].filter((code, index, all) => code.parent === parent && all.indexOf(code) === index).length;
    const last = [...expr.body].reverse().find((item) => item.kind === 'call');
    const code: AcCode = { name: `-${parent}-fun-${count}-`, arity: expr.free.length, entry: this.labels, instructions: [], parent, actor: last?.kind === 'call' ? last.name : 'fun', start: expr.start, end: expr.end };
    this.codes.push(code);
    this.waiting.push({ code, body: expr.body, free: expr.free });
    return this.codes.length - 1;
  }

  // Which values need a place in the stack frame ------------------------------------------------------------------------

  /** Values used after something that destroys the x registers. */
  private kept(steps: Step[]): Set<string> {
    const kept = new Set<string>();
    const values = (...exprs: AcExpr[]) => names(exprs);
    const back = (list: Step[], after: Set<string>): Set<string> => {
      let live = new Set(after);
      const keep = () => live.forEach((name) => kept.add(name));
      for (const step of [...list].reverse()) {
        if ('into' in step && step.into) live.delete(step.into);
        switch (step.op) {
          case 'set': values(step.value).forEach((name) => live.add(name)); break;
          case 'call': keep(); values(...step.args).forEach((name) => live.add(name)); break;
          case 'tail': live = new Set(values(...step.args)); break;
          case 'self': break;
          case 'node': values(...(step.of ? [step.of] : [])).forEach((name) => live.add(name)); break;
          case 'halt': keep(); break;
          case 'spawn': keep(); [...step.free, ...values(...(step.node ? [step.node] : []))].forEach((name) => live.add(name)); break;
          case 'runtime': keep(); values(...step.args).forEach((name) => live.add(name)); break;
          case 'print': keep(); values(step.value).forEach((name) => live.add(name)); break;
          case 'send': keep(); values(step.to, step.message).forEach((name) => live.add(name)); break;
          case 'match': values(step.pattern).forEach((name) => live.delete(name)); values(step.value, ...tested(step.pattern)).forEach((name) => live.add(name)); break;
          case 'return': live = new Set(values(step.value)); break;
          case 'case': case 'receive': {
            if (!step.last) keep();
            const before = new Set(step.last ? [] : live);
            for (const { clause, steps: own } of step.branches) {
              const start = back(own, live);
              values(...clause.guards).forEach((name) => start.add(name));
              values(clause.pattern).forEach((name) => start.delete(name));
              values(...tested(clause.pattern)).forEach((name) => start.add(name));
              start.forEach((name) => before.add(name));
            }
            if (step.after) [...back(step.after.steps, live), ...values(step.after.time)].forEach((name) => before.add(name));
            live = before;
            if (step.op === 'receive') keep();
            else values(step.value!).forEach((name) => live.add(name));
          }
        }
      }
      return live;
    };
    back(steps, new Set());
    return kept;
  }

  // Instructions --------------------------------------------------------------------------------------------------------

  private function(code: AcCode, clauses: (AcSpan & { patterns: AcExpr[]; guards: AcExpr[]; steps: () => Step[] })[]) {
    const out = code.instructions;
    out.push({ op: 'label', label: code.entry - 1 }, { op: 'func_info' }, { op: 'label', label: code.entry });
    clauses.forEach((clause, index) => {
      const own = out.length;
      const fail = index === clauses.length - 1 ? code.entry - 1 : ++this.labels;
      const steps = clause.steps();
      const place = new Places(steps, this.kept(steps), code.arity, out, () => ++this.labels, this.entries);
      clause.patterns.forEach((pattern, at) => place.match(pattern, X(at), fail));
      clause.guards.forEach((guard) => place.guard(guard, fail));
      place.enter();
      place.body(steps);
      place.finish();
      for (const instruction of out.slice(own)) if (instruction.start === undefined) { instruction.start = clause.start; instruction.end = clause.end; }
      if (index < clauses.length - 1) out.push({ op: 'label', label: fail });
    });
  }
}

/** Bound variables that a pattern compares with. */
const tested = (pattern: AcExpr): AcExpr[] => (pattern.kind === 'var' ? (pattern.bound ? [pattern] : []) : parts(pattern).flatMap(tested));
const calls = (steps: Step[]): boolean => steps.some((step) => ['call', 'spawn', 'print', 'halt', 'send', 'receive', 'runtime'].includes(step.op) || ((step.op === 'case') && step.branches.some((branch) => calls(branch.steps))));

/** Places the values of one clause in registers and writes its instructions. */
class Places {
  private at = new Map<string, AcRegister>();
  /** x registers below this one all hold a value; the next free one. */
  private next: number;
  private slots = new Map<string, number>();
  private readonly framed: boolean;
  private failures: { label: number; from: AcRegister; op: 'badmatch' | 'case_end' }[] = [];
  private span?: AcSpan;
  constructor(steps: Step[], kept: Set<string>, arity: number, private readonly out: AcInstruction[], private readonly label: () => number, private readonly entries: Map<string, number>) {
    this.next = arity;
    this.framed = calls(steps) || kept.size > 0;
    [...kept].forEach((name) => this.slots.set(name, this.slots.size));
  }
  private push(instruction: AcInstruction) { this.out.push(this.span ? { ...instruction, start: this.span.start, end: this.span.end } : instruction); }
  private fresh(): AcRegister { return X(this.next++); }

  /** Reserves the frame, moves the values that must survive calls into it and clears the rest. */
  enter() {
    if (!this.framed) return;
    this.push({ op: 'allocate', slots: this.slots.size, live: this.next });
    const filled = [...this.slots].filter(([name]) => this.at.has(name));
    const empty = [...this.slots].filter(([name]) => !this.at.has(name)).map(([, slot]) => slot);
    if (empty.length) this.push({ op: 'init_yregs', slots: empty });
    for (const [name] of filled) this.keep(name);
  }
  private keep(name: string) {
    const slot = this.slots.get(name);
    const from = this.at.get(name)!;
    if (slot === undefined || from.kind === 'y') return;
    const to: AcRegister = { kind: 'y', index: slot };
    this.push({ op: 'move', from, to });
    this.at.set(name, to);
  }
  private bind(name: string, value: AcOperand) {
    const slot = this.slots.get(name);
    if (slot !== undefined) {
      const to: AcRegister = { kind: 'y', index: slot };
      if (!same(value, to)) this.push({ op: 'move', from: value, to });
      this.at.set(name, to);
    } else this.at.set(name, this.register(value));
  }
  private register(value: AcOperand): AcRegister {
    if (value.kind === 'x' || value.kind === 'y') return value as AcRegister;
    const to = this.fresh();
    this.push({ op: 'move', from: value, to });
    return to;
  }

  // Patterns and guards

  match(pattern: AcExpr, from: AcRegister, fail: number) {
    switch (pattern.kind) {
      case 'any': return;
      case 'var':
        if (pattern.bound) this.push({ op: 'test', test: 'is_eq_exact', fail, left: from, right: this.at.get(pattern.name)! });
        else this.at.set(pattern.name, from);
        return;
      case 'int': this.push({ op: 'test', test: 'is_eq_exact', fail, left: from, right: { kind: 'int', value: pattern.value } }); return;
      case 'atom': this.push({ op: 'test', test: 'is_eq_exact', fail, left: from, right: { kind: 'atom', name: pattern.name } }); return;
      case 'nil': this.push({ op: 'is_nil', fail, from }); return;
      case 'tuple': {
        const [first] = pattern.items;
        const size = pattern.items.length;
        if (first.kind === 'atom') this.push({ op: 'is_tagged_tuple', fail, from, size, tag: first.name });
        else this.push({ op: 'is_tuple', fail, from, size });
        pattern.items.map((item, index) => {
          if (item.kind === 'any' || (index === 0 && item.kind === 'atom')) return undefined;
          const to = this.fresh();
          this.push({ op: 'get_tuple_element', from, index, to });
          return () => this.match(item, to, fail);
        }).forEach((test) => test?.());
        return;
      }
      case 'cons': {
        this.push({ op: 'is_nonempty_list', fail, from });
        const head = pattern.head.kind === 'any' ? undefined : this.fresh();
        const tail = pattern.tail.kind === 'any' ? undefined : this.fresh();
        if (head || tail) this.push({ op: 'get_list', from, head, tail });
        if (head) this.match(pattern.head, head, fail);
        if (tail) this.match(pattern.tail, tail, fail);
        return;
      }
      default: throw new Error(`Pattern ${pattern.kind}`);
    }
  }
  guard(guard: AcExpr, fail: number) {
    if (guard.kind !== 'compare') throw new Error('Guard');
    const left = this.value(guard.left, fail);
    const right = this.value(guard.right, fail);
    const swapped = guard.operator === '>' || guard.operator === '=<';
    const test = ({ '<': 'is_lt', '>': 'is_lt', '>=': 'is_ge', '=<': 'is_ge', '=:=': 'is_eq_exact', '=/=': 'is_ne_exact', '==': 'is_eq', '/=': 'is_ne' } as const)[guard.operator];
    this.push({ op: 'test', test, fail, left: swapped ? right : left, right: swapped ? left : right });
  }

  // Values

  /** Works out a value; the last instruction writes into `want` if it is given. */
  private value(expr: AcExpr, fail = 0, want?: AcRegister): AcOperand {
    switch (expr.kind) {
      case 'int': return { kind: 'int', value: expr.value };
      case 'atom': return { kind: 'atom', name: expr.name };
      case 'nil': return { kind: 'nil' };
      case 'var': return this.at.get(expr.name)!;
      case 'arithmetic': case 'compare': {
        const left = this.value(expr.left, fail);
        const right = this.value(expr.right, fail);
        const { next: live } = this;
        const to = want ?? this.fresh();
        if (expr.kind === 'compare') this.push({ op: 'compare', operator: expr.operator, left, right, to });
        else this.push({ op: 'arithmetic', operator: expr.operator, fail, live, left, right, to });
        return to;
      }
      case 'tuple': case 'cons': {
        // First everything that needs arithmetic, then one check for the whole structure, then the parts from the inside out.
        const ready = this.compute(expr, fail);
        this.push({ op: 'test_heap', words: size(ready), live: this.next });
        return this.build(ready, want);
      }
      default: throw new Error(`Value ${expr.kind}`);
    }
  }
  private compute(expr: AcExpr, fail: number): AcExpr {
    if (expr.kind === 'tuple') return { ...expr, items: expr.items.map((item) => this.compute(item, fail)) };
    if (expr.kind === 'cons') { const head = this.compute(expr.head, fail); return { ...expr, head, tail: this.compute(expr.tail, fail) }; }
    if (expr.kind !== 'arithmetic' && expr.kind !== 'compare') return expr;
    const name = `=${this.next}`;
    this.at.set(name, this.value(expr, fail) as AcRegister);
    return read(name, expr);
  }
  private build(expr: AcExpr, want?: AcRegister): AcOperand {
    if (expr.kind === 'tuple') {
      const items = expr.items.map((item) => this.build(item));
      const to = want ?? this.fresh();
      this.push({ op: 'put_tuple', items, to });
      return to;
    }
    if (expr.kind === 'cons') {
      const head = this.build(expr.head);
      const tail = this.build(expr.tail);
      const to = want ?? this.fresh();
      this.push({ op: 'put_list', head, tail, to });
      return to;
    }
    return this.value(expr);
  }

  /** Puts some values into x0, x1, … at the same time. */
  private arguments(args: AcExpr[]) {
    const from: AcOperand[] = [];
    args.forEach((arg, index) => {
      const compound = ['arithmetic', 'compare', 'tuple', 'cons'].includes(arg.kind);
      const others = args.slice(index + 1).flatMap((other) => names([other])).map((name) => this.at.get(name)!);
      const free = index <= this.next && ![...others, ...from].some((place) => same(place, X(index)));
      if (compound && free) {
        if (index === this.next) {
          // Temporary values go above the target.
          const depth = parts(arg).some((part) => ['arithmetic', 'compare', 'tuple', 'cons'].includes(part.kind));
          from.push(this.value(arg, 0, depth ? undefined : X(this.next)));
          if (!depth) this.next = index + 1;
        } else from.push(this.value(arg, 0, X(index)));
      } else from.push(this.value(arg));
    });
    let moves = from.map((source, index) => ({ from: source, to: X(index) })).filter((move) => !same(move.from, move.to));
    while (moves.length) {
      const free = moves.find((move) => !moves.some((other) => other !== move && same(other.from, move.to)));
      if (free) {
        this.push({ op: 'move', from: free.from, to: free.to });
        moves = moves.filter((move) => move !== free);
      } else {
        const spare = X(Math.max(this.next, args.length));
        const [{ from: source }] = moves;
        this.push({ op: 'move', from: source, to: spare });
        this.next = spare.index + 1;
        moves = moves.map((move) => (same(move.from, source) ? { ...move, from: spare } : move));
      }
    }
  }

  /** After a call only x0 holds a value. */
  private result(into?: string) {
    this.next = into ? 1 : 0;
    if (into) { this.bind(into, X(0)); if (this.slots.has(into)) this.next = 0; }
  }

  // Bodies

  body(steps: Step[]) {
    for (const step of steps) {
      this.span = { start: step.start, end: step.end };
      switch (step.op) {
        case 'set': this.bind(step.into, this.value(step.value)); break;
        case 'call':
          this.arguments(step.args);
          this.push({ op: 'call', target: this.entries.get(step.name)! });
          this.result(step.into);
          break;
        case 'tail':
          this.arguments(step.args);
          if (this.framed) this.push({ op: 'call_last', target: this.entries.get(step.name)!, slots: this.slots.size });
          else this.push({ op: 'call_only', target: this.entries.get(step.name)! });
          break;
        case 'self':
          if (step.into) { const to = this.fresh(); this.push({ op: 'self', to }); this.bind(step.into, to); }
          break;
        case 'node': {
          if (!step.of && !step.into) break;
          const of = step.of && this.register(this.value(step.of));
          const to = this.fresh();
          this.push({ op: 'node', of, to });
          if (step.into) this.bind(step.into, to);
          break;
        }
        case 'halt':
          this.push({ op: 'call_ext', name: 'halt', arity: 0 });
          this.result(step.into);
          break;
        case 'spawn': {
          const name = step.tie ? (`spawn_${step.tie}` as const) : 'spawn';
          const free = step.free.map((item) => this.at.get(item)!);
          if (step.node) {
            const node = this.register(this.value(step.node));
            const made = this.fresh();
            this.push({ op: 'make_fun', lambda: step.lambda, free, to: made, live: made.index });
            this.at.set('$node', node);
            this.at.set('$fun', made);
            this.arguments([read('$node', step), read('$fun', step)]);
          } else this.push({ op: 'make_fun', lambda: step.lambda, free, to: X(0), live: this.next });
          this.push({ op: 'call_ext', name, arity: step.node ? 2 : 1 });
          this.result(step.into);
          break;
        }
        case 'runtime':
          this.arguments(step.args);
          this.push({ op: 'call_ext', name: step.name, arity: step.args.length });
          this.result(step.into);
          break;
        case 'print':
          this.arguments([step.value]);
          this.push({ op: 'call_ext', name: 'print', arity: 1 });
          this.result(step.into);
          break;
        case 'send':
          this.arguments([step.to, step.message]);
          this.push({ op: 'send' });
          this.result(step.into);
          break;
        case 'match': {
          const from = this.at.get((step.value as { name: string }).name)!;
          const label = this.label();
          const before = new Set(this.at.keys());
          this.match(step.pattern, from, label);
          for (const name of this.at.keys()) if (!before.has(name)) this.keep(name);
          if (this.out.some((instruction) => 'fail' in instruction && instruction.fail === label)) this.failures.push({ label, from, op: 'badmatch' });
          break;
        }
        case 'return': {
          const value = this.value(step.value, 0);
          if (!same(value, X(0))) this.push({ op: 'move', from: value, to: X(0) });
          if (this.framed) this.push({ op: 'deallocate', slots: this.slots.size });
          this.push({ op: 'return' });
          break;
        }
        case 'case': case 'receive': this.branches(step); break;
      }
    }
  }

  private branches(step: Step & { op: 'case' | 'receive' }) {
    const { span } = this;
    const receive = step.op === 'receive';
    const [again, empty, join] = [receive ? this.label() : 0, receive ? this.label() : 0, step.last ? 0 : this.label()];
    if (receive) {
      this.next = 1;
      this.push({ op: 'label', label: again });
      if (step.branches.length) this.push({ op: 'loop_rec', fail: empty });
    }
    const from = receive ? X(0) : this.register(this.value(step.value!));
    const last = this.label();
    const [at, next] = [new Map(this.at), this.next];
    step.branches.forEach(({ clause, steps }, index) => {
      const fail = index === step.branches.length - 1 ? last : this.label();
      this.at = new Map(at);
      this.next = next;
      this.span = { start: clause.pattern.start, end: (clause.guards.at(-1) ?? clause.pattern).end };
      this.match(clause.pattern, from, fail);
      clause.guards.forEach((guard) => this.guard(guard, fail));
      if (receive) this.push({ op: 'remove_message' });
      for (const name of this.at.keys()) if (!at.has(name)) this.keep(name);
      this.body(steps);
      this.span = span;
      if (!step.last) {
        if (step.into && !this.slots.has(step.into) && !same(this.at.get(step.into)!, X(0))) this.push({ op: 'move', from: this.at.get(step.into)!, to: X(0) });
        if (index < step.branches.length - 1 || receive || this.uses(fail)) this.push({ op: 'jump', label: join });
      }
      if (index < step.branches.length - 1) this.push({ op: 'label', label: fail });
    });
    if (this.uses(last)) {
      this.push({ op: 'label', label: last });
      if (receive) this.push({ op: 'loop_rec_end', label: again });
      else this.push({ op: 'case_end', from });
    }
    if (receive) {
      if (step.branches.length) this.push({ op: 'label', label: empty });
      const { after } = step;
      // With 0 there is nothing to wait for: one look at each letter is enough.
      if (!after) this.push({ op: 'wait', label: again });
      else {
        this.at = new Map(at);
        this.next = 0;
        this.span = after.at;
        if (!(after.time.kind === 'int' && after.time.value === 0)) this.push({ op: 'wait_timeout', label: again, time: this.value(after.time) });
        this.push({ op: 'timeout' });
        this.body(after.steps);
        this.span = span;
        if (step.into && !step.last && !this.slots.has(step.into) && !same(this.at.get(step.into)!, X(0))) this.push({ op: 'move', from: this.at.get(step.into)!, to: X(0) });
      }
    }
    if (!step.last) {
      this.push({ op: 'label', label: join });
      this.at = new Map(at);
      this.next = 0;
      if (step.into) {
        const slot = this.slots.get(step.into);
        this.at.set(step.into, slot === undefined ? X(0) : { kind: 'y', index: slot });
        if (slot === undefined) this.next = 1;
      }
    }
  }
  private uses(label: number) { return this.out.some((instruction) => ('fail' in instruction && instruction.fail === label) || (instruction.op === 'jump' && instruction.label === label)); }

  finish() {
    for (const { label, from, op } of this.failures) {
      this.push({ op: 'label', label });
      this.push({ op, from });
    }
  }
}

/** Words that a structure takes on the heap: two for a list cell, one more than its items for a tuple. */
const size = (expr: AcExpr): number => (expr.kind === 'tuple' ? expr.items.length + 1 : expr.kind === 'cons' ? 2 : 0) + parts(expr).reduce((sum, part) => sum + size(part), 0);
export const AC_FUN_WORDS = 5;

export const compileActors = (program: AcProgram): AcModule => new Compiler(program).module();

// Text ------------------------------------------------------------------------------------------------------------------

export const acOperand = (operand: AcOperand): string => {
  switch (operand.kind) {
    case 'x': case 'y': return `${operand.kind}${operand.index}`;
    case 'int': return `${operand.value}`;
    case 'atom': return acAtom(operand.name);
    case 'nil': return '[]';
  }
};
export const acAtom = (name: string) => (/^[a-z][A-Za-z0-9_@]*$/.test(name) ? name : `'${name}'`);

/** The module in the format that `erlc` reads. */
export function acAssembly({ codes, labels }: AcModule, name: string): string {
  const o = (operand: AcOperand) => (operand.kind === 'nil' ? 'nil' : operand.kind === 'int' ? `{integer,${operand.value}}` : operand.kind === 'atom' ? `{atom,'${operand.name}'}` : `{${operand.kind},${operand.index}}`);
  const list = (items: AcOperand[]) => `{list,[${items.map(o).join(',')}]}`;
  const f = (label: number) => `{f,${label}}`;
  let lambdas = 0;
  const text = (code: AcCode, i: AcInstruction): string => {
    switch (i.op) {
      case 'label': return `{label,${i.label}}`;
      case 'func_info': return `{func_info,{atom,${name}},{atom,'${code.name}'},${code.arity}}`;
      case 'move': return `{move,${o(i.from)},${o(i.to)}}`;
      case 'test': return `{test,${i.test},${f(i.fail)},[${o(i.left)},${o(i.right)}]}`;
      case 'is_nil': case 'is_nonempty_list': return `{test,${i.op},${f(i.fail)},[${o(i.from)}]}`;
      case 'is_tuple': return `{test,is_tuple,${f(i.fail)},[${o(i.from)}]}.\n    {test,test_arity,${f(i.fail)},[${o(i.from)},${i.size}]}`;
      case 'is_tagged_tuple': return `{test,is_tagged_tuple,${f(i.fail)},[${o(i.from)},${i.size},{atom,'${i.tag}'}]}`;
      case 'get_tuple_element': return `{get_tuple_element,${o(i.from)},${i.index},${o(i.to)}}`;
      case 'get_list': return i.head && i.tail ? `{get_list,${o(i.from)},${o(i.head)},${o(i.tail)}}` : i.head ? `{get_hd,${o(i.from)},${o(i.head)}}` : `{get_tl,${o(i.from)},${o(i.tail!)}}`;
      case 'arithmetic': return `{gc_bif,'${i.operator}',${f(i.fail)},${i.live},[${o(i.left)},${o(i.right)}],${o(i.to)}}`;
      case 'compare': return `{bif,'${i.operator}',{f,0},[${o(i.left)},${o(i.right)}],${o(i.to)}}`;
      case 'test_heap': return `{test_heap,${i.words},${i.live}}`;
      case 'put_list': return `{put_list,${o(i.head)},${o(i.tail)},${o(i.to)}}`;
      case 'put_tuple': return `{put_tuple2,${o(i.to)},${list(i.items)}}`;
      case 'make_fun': return `{test_heap,{alloc,[{words,0},{floats,0},{funs,1}]},${i.live}}.\n    {make_fun3,${f(codes[i.lambda].entry)},${lambdas++},0,${o(i.to)},${list(i.free)}}`;
      case 'self': return `{bif,self,{f,0},[],${o(i.to)}}`;
      case 'node': return `{bif,node,{f,0},[${i.of ? o(i.of) : ''}],${o(i.to)}}`;
      case 'allocate': return `{allocate,${i.slots},${i.live}}`;
      case 'init_yregs': return `{init_yregs,{list,[${i.slots.map((slot) => `{y,${slot}}`).join(',')}]}}`;
      case 'deallocate': return `{deallocate,${i.slots}}`;
      case 'call': case 'call_only': return `{${i.op},${codes.find((item) => item.entry === i.target)!.arity},${f(i.target)}}`;
      case 'wait_timeout': return `{wait_timeout,${f(i.label)},${o(i.time)}}`;
      case 'call_last': return `{call_last,${codes.find((item) => item.entry === i.target)!.arity},${f(i.target)},${i.slots}}`;
      case 'call_ext': return `{call_ext,${i.arity},{extfunc,erlang,${i.name === 'print' ? 'display' : i.name},${i.arity}}}`;
      case 'return': case 'send': case 'remove_message': case 'timeout': return i.op;
      case 'jump': return `{jump,${f(i.label)}}`;
      case 'loop_rec': return `{loop_rec,${f(i.fail)},{x,0}}`;
      case 'loop_rec_end': return `{loop_rec_end,${f(i.label)}}`;
      case 'wait': return `{wait,${f(i.label)}}`;
      case 'badmatch': case 'case_end': return `{${i.op},${o(i.from)}}`;
    }
  };
  const exported = codes.filter((code) => !code.parent).map((code) => `{'${code.name}',${code.arity}}`).join(',');
  return `{module, ${name}}.\n{exports, [${exported}]}.\n{attributes, []}.\n{labels, ${labels + 1}}.\n${codes.map((code) => `\n{function, '${code.name}', ${code.arity}, ${code.entry}}.\n${code.instructions.map((i) => `  ${i.op === 'label' ? '' : '  '}${text(code, i)}.`).join('\n')}\n`).join('')}`;
}
