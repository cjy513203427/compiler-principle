import { isSmi } from './turbograph';
import { tfIsCompare, tfIsUnary, tfOddSide, type TfCondition, type TfExpr, type TfFunction, type TfSmi, type TfStmt } from './turbolang';

// How long the bytecode of a function is. V8 decides by this length whether a call is worth replacing by what the
// function does, so it has to be known exactly: which registers the interpreter uses, and which copies between them it
// can do without. The code only counts; the page never runs it.

/** A register, or the accumulator (`ACC`). Registers that hold the same value are in one class. */
interface Holder { id: number; /** Which value it stands for. */ value: number; /** Whether it really holds the value, or some other one of the class does. */ real: boolean; /** Whether it is still in use. */ live: boolean }
const ACC = -1;
const isParam = (id: number) => id >= 1000;
/** These only put something into the accumulator; if the next bytecode overwrites that, they are left out. */
const LOAD = /^(Ldar|Lda(Zero|Smi|Undefined|Null|True|False|Constant))/;
const wide = (value: number) => (value >= -128 && value <= 127 ? 0 : value >= -32768 && value <= 32767 ? 1 : 3);
class Writer {
  code: { name: string; size: number }[] = [];
  private holders = new Map<number, Holder>([[ACC, { id: ACC, value: 0, real: true, live: true }]]);
  private values = 0;
  /** Registers from this number on belong to no variable. */
  next: number;
  /** Nothing can get here. */
  dead = false;
  /** Nothing has been written since jumps landed. */
  private first = true;
  constructor(private locals: number) { this.next = locals; }

  private holder(id: number): Holder {
    if (!this.holders.has(id)) this.holders.set(id, { id, value: ++this.values, real: true, live: true });
    return this.holders.get(id)!;
  }
  private like(one: Holder) { return [...this.holders.values()].filter((item) => item.value === one.value && item !== one).sort((a, b) => a.id - b.id); }
  private write(name: string, size: number, reads = false) {
    if (this.dead) return;
    const last = this.code.at(-1);
    if (last && !this.first && LOAD.test(last.name) && !reads && !/^(Star|Mov|Jump)/.test(name)) this.code.pop();
    this.first = false;
    this.code.push({ name, size });
  }
  /** Copies between two registers, or a register and the accumulator. */
  private copy(from: Holder, to: Holder) {
    if (to.id === ACC) this.write('Ldar', 2); else if (from.id === ACC) this.write('Star', to.id < 16 ? 1 : 2, true); else this.write('Mov', 3, true);
    to.real = true;
  }
  /** Before a register gets a new value, some other register has to take over the old one. */
  private rescue(one: Holder) {
    const others = this.like(one);
    if (others.some((item) => item.real)) return;
    const heir = others.find((item) => item.live && item.id !== ACC) ?? others.find((item) => item.live);
    if (heir) this.copy(one, heir);
  }
  private seen(id: number) { return id !== ACC && (isParam(id) || id < this.locals); }
  move(from: number, to: number) {
    const [a, b] = [this.holder(from), this.holder(to)];
    const same = a.value === b.value;
    if (same && (!this.seen(to) || b.real)) return;
    if (b.real) this.rescue(b);
    if (!same) { b.value = a.value; b.real = false; }
    if (this.seen(to)) { b.real = false; this.copy(a.real ? a : this.like(a).find((item) => item.real)!, b); }
    // A value that is in a variable is taken from there.
    if (this.seen(from)) for (const item of this.like(a)) if (item.id !== ACC && !this.seen(item.id)) item.real = false;
  }
  /** The value has to be in this very register. */
  private settle(one: Holder) { if (!one.real) this.copy(this.like(one).find((item) => item.real)!, one); }
  private input(id: number) {
    const one = this.holder(id);
    if (!one.real && !this.like(one).some((item) => item.real && item.id !== ACC)) this.settle(one);
  }
  private output() { const acc = this.holder(ACC); if (acc.real) this.rescue(acc); acc.value = ++this.values; acc.real = true; }
  /** Every register that is in use holds its value from here on. */
  flush() {
    for (const one of [...this.holders.values()]) if (one.real) for (const item of this.like(one)) { if (item.live && !item.real) this.copy(one, item); item.value = ++this.values; item.real = true; }
  }
  /** Jumps lead to this place, so nothing is known here but what the registers hold. */
  land() { this.flush(); [this.dead, this.first] = [false, true]; }
  op(name: string, size: number, { inputs = [], list = [], reads = false, writes = true }: { inputs?: number[]; list?: number[]; reads?: boolean; writes?: boolean } = {}) {
    if (this.dead) return;
    if (name.startsWith('Jump')) this.flush();
    if (reads) this.settle(this.holder(ACC));
    if (writes) this.output();
    inputs.forEach((id) => this.input(id));
    list.forEach((id) => this.settle(this.holder(id)));
    this.write(name, size, reads);
  }
  take() { const id = this.next++; this.holder(id).live = true; return id; }
  free(down: number) { while (this.next > down) this.holder(--this.next).live = false; }
}
/** A place that jumps lead to. */
interface Goal { used: boolean }
/** The places where a function that makes objects has to find out first whether the class is there yet: a class can be
 * named before it is written down. Where that is known from an earlier place on every way, it is not asked again. */
export function tfHoleChecks(fn: TfFunction): Set<number> {
  const asked = new Set<number>();
  let known = new Set<string>();
  /** What is learnt meanwhile counts only there. */
  const apart = (work: () => void) => { const before = new Set(known); work(); const after = known; known = before; return after; };
  const either = (yes: () => void, no?: () => void) => { const [one, two] = [apart(yes), apart(no ?? (() => {}))]; if (no) for (const name of one) if (two.has(name)) known.add(name); };
  const value = (expr: TfExpr): void => {
    switch (expr.kind) {
      case 'load': value(expr.object); break;
      case 'operator': expr.args.forEach(value); break;
      case 'choice': test(expr.condition); either(() => value(expr.yes), () => value(expr.no)); break;
      case 'call':
        if (expr.fresh && !known.has(expr.callee)) { asked.add(expr.site); known.add(expr.callee); }
        if (expr.method) value(expr.method.object);
        expr.args.forEach(value);
    }
  };
  const test = (item: TfCondition): void => {
    if (item.kind === 'test') value(item.value); else if (item.kind === 'not') test(item.operand); else { test(item.left); apart(() => test(item.right)); }
  };
  const statements = (list: TfStmt[]): void => list.forEach((item) => {
    switch (item.kind) {
      case 'store': value(item.object); value(item.value); break;
      case 'assign': case 'run': case 'return': value(item.value); break;
      case 'if': test(item.condition); either(() => statements(item.then), item.otherwise && (() => statements(item.otherwise!))); break;
      case 'loop': if (item.condition) test(item.condition); apart(() => statements(item.body)); apart(() => statements(item.step));
    }
  });
  statements(fn.body);
  return asked;
}
export function tfBytecode(fn: TfFunction, smi: TfSmi = 32): { name: string; size: number }[] {
  const names = new Map(fn.params.map((name, index) => [name, 1000 + index]));
  let locals = 0;
  const declare = (list: TfStmt[]) => list.forEach((item) => {
    if (item.kind === 'assign' && !names.has(item.name)) names.set(item.name, locals++);
    if (item.kind === 'if') { declare(item.then); declare(item.otherwise ?? []); }
    if (item.kind === 'loop') { declare(item.body); declare(item.step); }
  });
  declare(fn.body);
  const w = new Writer(locals);
  const asks = tfHoleChecks(fn);
  const jump = (goal: Goal, name = 'Jump') => { if (w.dead) return; goal.used = true; w.op(name, 2, { reads: name !== 'Jump', writes: false }); if (name === 'Jump') w.dead = true; };
  const bind = (goal: Goal) => { if (goal.used) w.land(); };
  const register = (expr: TfExpr) => { value(expr); return hold(); };
  /** Where the object of `p.a.x += 1` is kept for its read and its write. */
  let own = ACC;
  const small = (expr: TfExpr): number | undefined => (expr.kind === 'constant' && typeof expr.value === 'number' && isSmi(expr.value, smi) ? expr.value : undefined);
  /** `chained`: it is the first operand of the same operator, as in `5 * a * b`. */
  const value = (expr: TfExpr, chained = false): void => {
    const before = w.next;
    switch (expr.kind) {
      case 'constant': {
        const number = small(expr);
        if (number === 0) w.op('LdaZero', 1); else if (expr.value == null) w.op(expr.value === null ? 'LdaNull' : 'LdaUndefined', 1); else if (number !== undefined) w.op('LdaSmi', 2 + (wide(number) && 1 + wide(number))); else w.op('LdaConstant', 2);
        break;
      }
      case 'name': w.move(names.get(expr.name)!, ACC); break;
      case 'load': w.op('GetNamedProperty', 4, { inputs: [expr.object.kind === 'held' ? own : register(expr.object)] }); break;
      case 'held': break;
      case 'choice': {
        const [yes, no, done] = [{ used: false }, { used: false }, { used: false }];
        test(expr.condition, yes, no, 'yes');
        bind(yes); value(expr.yes); jump(done); bind(no); value(expr.no); bind(done);
        break;
      }
      case 'call': {
        const callee = w.take();
        if (expr.fresh) {
          // The class stands in a scope around the function: in the nearest one, or behind that of a class that names itself.
          const far = fn.inner && expr.callee !== fn.of;
          w.op(far ? 'LdaContextSlot' : 'LdaCurrentContextSlot', far ? 4 : 2);
          if (asks.has(expr.site)) w.op('ThrowReferenceErrorIfHole', 2, { reads: true, writes: false });
          w.move(ACC, callee);
          const args = expr.args.map(register);
          w.move(callee, ACC);
          w.op('Construct', 5, { inputs: [callee, ...(args.length === 1 ? args : [])], list: args.length === 1 ? [] : args, reads: true });
          break;
        }
        if (expr.method) {
          const object = register(expr.method.object);
          w.op('GetNamedProperty', 4, { inputs: [object] }); w.move(ACC, callee);
          const args = expr.args.map(register);
          if (args.length < 3) w.op(`CallProperty${args.length}`, 4 + args.length, { inputs: [callee, object, ...args] }); else w.op('CallProperty', 5, { inputs: [callee], list: [object, ...args] });
          break;
        }
        w.op('LdaGlobal', 3); w.move(ACC, callee);
        const args = expr.args.map(register);
        if (args.length < 3) w.op(`CallUndefinedReceiver${args.length}`, 3 + args.length, { inputs: [callee, ...args] }); else w.op('CallUndefinedReceiver', 5, { inputs: [callee], list: args });
        break;
      }
      case 'operator': operator(expr, chained);
    }
    w.free(before);
  };
  /** What the accumulator holds is needed later. */
  const hold = () => { const id = w.take(); w.move(ACC, id); return id; };
  const binary = (right: TfExpr, left: () => number) => {
    const number = small(right);
    if (number !== undefined) w.op('Smi', 3 + (wide(number) ? 1 + 2 * wide(number) : 0), { reads: true }); else { const id = left(); value(right); w.op('Binary', 3, { inputs: [id], reads: true }); }
  };
  const operator = (expr: TfExpr & { kind: 'operator' }, chained: boolean, jumps = false) => {
    const { operator: op, args } = expr;
    if (tfIsUnary(op)) { value(args[0]); w.op({ neg: 'Negate', not: 'BitwiseNot', inc: 'Inc', dec: 'Dec' }[op as string] ?? op, 2, { reads: true }); return; }
    if (tfIsCompare(op)) {
      const odd = tfOddSide(args);
      const other = args.find((item) => item !== odd)!;
      if (odd && odd.value == null) { value(other); w.op('TestNull', 1, { reads: true }); }
      else if (odd) { const left = register(other); w.op('LdaTrue', 1); w.op('TestReferenceEqual', 2, { inputs: [left], reads: true }); }
      else { const left = register(args[0]); value(args[1]); w.op('Test', 3, { inputs: [left], reads: true }); }
      // Where the answer decides on a jump, the jump is turned round instead.
      if (op === '!==' && !jumps) w.op('LogicalNot', 1, { reads: true });
      return;
    }
    // `5 * a` becomes `a * 5`.
    const turn = !chained && /^[*|&^]$/.test(op) && small(args[0]) !== undefined;
    const [first, second] = turn ? [args[1], args[0]] : args;
    value(first, !turn && first.kind === 'operator' && first.operator === op);
    binary(second, hold);
  };
  const test = (item: TfCondition, yes: Goal, no: Goal, next: 'yes' | 'no') => {
    if (item.kind === 'not') { test(item.operand, no, yes, next === 'yes' ? 'no' : 'yes'); return; }
    if (item.kind === 'test') {
      const { value: asked } = item;
      const odd = asked.kind === 'operator' && tfOddSide(asked.args);
      const before = w.next;
      // There are jumps for null and undefined; they need no comparison in front of them.
      if (asked.kind !== 'operator') value(asked); else if (odd && odd.value == null) { value(asked.args.find((one) => one !== odd)!); jump(next === 'yes' ? no : yes, 'JumpIfNull'); w.free(before); return; } else { operator(asked, false, true); w.free(before); }
      const name = item.value.kind === 'operator' ? 'JumpIf' : 'JumpIfToBoolean';
      if (next === 'yes') jump(no, `${name}False`); else jump(yes, `${name}True`);
      return;
    }
    const right = { used: false };
    if (item.kind === 'and') test(item.left, right, no, 'yes'); else test(item.left, yes, right, 'no');
    bind(right);
    test(item.right, yes, no, next);
  };
  const statements = (list: TfStmt[], out?: { breaks: Goal; continues: Goal }) => {
    for (const item of list) {
      const before = w.next;
      switch (item.kind) {
        case 'return': value(item.value); w.op('Return', 1, { reads: true, writes: false }); w.dead = true; break;
        case 'run': value(item.value); break;
        case 'break': jump(out!.breaks); break;
        case 'continue': jump(out!.continues); break;
        case 'assign': case 'store': {
          const object = item.kind === 'store' ? register(item.object) : undefined;
          if (object !== undefined) own = object;
          const { value: right } = item;
          // In `r += a` the copy of the old r is still in use when r gets its new value.
          if (item.again && right.kind === 'operator' && !tfIsUnary(right.operator)) { value(right.args[0]); binary(right.args[1], hold); } else value(right);
          if (item.kind === 'assign') w.move(ACC, names.get(item.name)!); else w.op('SetNamedProperty', 4, { inputs: [object!], reads: true });
          break;
        }
        case 'if': {
          const [yes, no, done] = [{ used: false }, { used: false }, { used: false }];
          test(item.condition, yes, no, 'yes');
          bind(yes); statements(item.then, out);
          if (item.otherwise) { jump(done); bind(no); statements(item.otherwise, out); bind(done); } else bind(no);
          break;
        }
        case 'loop': {
          const [body, breaks, continues] = [{ used: false }, { used: false }, { used: false }];
          if (!w.dead) w.land();
          if (item.condition) test(item.condition, body, breaks, 'yes');
          bind(body); statements(item.body, { breaks, continues }); bind(continues); statements(item.step);
          w.op('JumpLoop', 4, { writes: false }); w.dead = true; bind(breaks);
        }
      }
      w.free(before);
    }
  };
  statements(fn.body);
  return w.code;
}
export const tfSize = (fn: TfFunction, smi?: TfSmi) => tfBytecode(fn, smi).reduce((sum, { size }) => sum + size, 0);
