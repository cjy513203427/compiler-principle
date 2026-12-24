import { sentences, T } from '../i18n';
import {
  igAll, igMnemonic, igParameter, igRegister, ignitionCode, isParameter, type IgCode, type IgInstruction,
} from './ignitioncode';
import { IG_LIMITS, igOperate, IgStop, parseIgnition, runTree, type IgExpr, type IgFunction, type IgOperator, type IgProgram, type IgResult, type IgSpan, type IgStmt, type IgValue, type IgVariable } from './ignitionlang';
import { CompileError, type Diagnostic } from './model';

export { IG_LIMITS } from './ignitionlang';
export { igMnemonic, igRegister, type IgCode, type IgInstruction } from './ignitioncode';

// Lab 65: the same small JavaScript program as code for three kinds of machines. The stack machine and the machine with
// three operands are made for this page; the accumulator code is that of V8 (ignitioncode.ts), once with every move the
// generator writes, once as V8 leaves it, and once with a wrong shortcut. All five really run and are counted.

export type IgVersionId = 'stack' | 'three' | 'plain' | 'v8' | 'careless';
export const IG_VERSIONS: { id: IgVersionId; name: string }[] = [
  { id: 'stack', name: T('栈机') },
  { id: 'three', name: T('寄存器机：三个操作数') },
  { id: 'plain', name: T('累加器：每一步都搬') },
  { id: 'v8', name: T('累加器：V8 的做法') },
  { id: 'careless', name: T('累加器：直接用变量') },
];

/** An instruction of the two machines made for this page. */
export interface IgOther {
  op: string;
  /** Registers, numbers and places in the text of the instruction, in order. */
  text: string[];
  bytes: number;
  at: IgSpan;
  a?: number;
  b?: number;
  c?: number;
  value?: IgValue;
  name?: string;
  target?: number;
}
export interface IgOtherCode {
  fn: IgFunction;
  list: IgOther[];
  /** Words of the frame: parameters, variables and what the machine needs besides. */
  frame: number;
  bytes: number;
}

const OPS: Record<string, string> = { '+': 'add', '-': 'sub', '*': 'mul', '===': 'eq', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge' };
const SYMBOL = Object.fromEntries(Object.entries(OPS).map(([symbol, op]) => [op, symbol])) as Record<string, Exclude<IgOperator, '&&' | '||'>>;
const isByte = (value: number) => value >= -128 && value <= 127 && !Object.is(value, -0);
const itemsOf = (expr: IgExpr) => (expr.kind === 'nary' ? expr.items : expr.kind === 'binary' ? [expr.left, expr.right] : []);
const slotOf = (fn: IgFunction, variable: IgVariable) => (variable.param ? variable.index : fn.params.length + variable.index);

/** Whether the variable gets a new value while the expression is computed. */
function changes(expr: IgExpr, variable: IgVariable): boolean {
  switch (expr.kind) {
    case 'assign': return expr.variable === variable || changes(expr.value, variable);
    case 'unary': return changes(expr.operand, variable);
    case 'binary':
    case 'nary': return itemsOf(expr).some((item) => changes(item, variable));
    case 'call': return expr.args.some((item) => changes(item, variable));
    default: return false;
  }
}

interface Mark { jumps: IgOther[] }
/** What the generators for both machines have in common: statements, conditions and jumps. */
abstract class Maker {
  protected list: IgOther[] = [];
  protected at: IgSpan;
  /** After a jump away or a return nothing is written until something jumps here. */
  private dead = false;
  constructor(protected fn: IgFunction) { this.at = fn; }
  protected put(op: string, bytes: number, text: (string | number)[] = [], rest: Partial<IgOther> = {}): IgOther {
    const made = { op, bytes, text: text.map(String), at: this.at, ...rest };
    if (!this.dead) this.list.push(made);
    this.dead ||= op === 'ret' || op === 'jump';
    return made;
  }
  protected land(mark: Mark) {
    for (const made of mark.jumps) {
      if (!this.list.includes(made)) continue;
      made.target = this.list.length;
      this.dead = false;
    }
  }
  protected abstract run(expr: IgExpr): void;
  protected abstract declare(variable: IgVariable, value?: IgExpr): void;
  protected abstract leave(value?: IgExpr): void;
  /** Jumps away if the value is (not) true, and falls through otherwise. */
  protected abstract leap(expr: IgExpr, when: boolean, to: Mark): void;
  protected abstract size(): number;

  make(): IgOtherCode {
    this.statements(this.fn.body);
    this.at = { start: this.fn.end - (this.fn.name ? 1 : 0), end: this.fn.end };
    this.leave();
    return { fn: this.fn, list: this.list, frame: this.size(), bytes: this.list.reduce((sum, made) => sum + made.bytes, 0) };
  }
  private statements(list: IgStmt[]) {
    for (const statement of list) {
      this.at = statement;
      this.statement(statement);
    }
  }
  private statement(statement: IgStmt) {
    if (statement.kind === 'declare') return this.declare(statement.variable, statement.value);
    if (statement.kind === 'run') return this.run(statement.value);
    if (statement.kind === 'return') return this.leave(statement.value);
    if (statement.kind === 'if') {
      if (statement.condition.kind === 'literal') return this.statements((statement.condition.value ? statement.then : statement.otherwise) ?? []);
      const [no, end]: Mark[] = [{ jumps: [] }, { jumps: [] }];
      this.at = { start: statement.start, end: statement.condition.end + 1 };
      this.unless(statement.condition, false, no);
      this.statements(statement.then);
      if (statement.otherwise) {
        this.at = statement;
        end.jumps.push(this.put('jump', 2));
        this.land(no);
        this.statements(statement.otherwise);
        this.land(end);
      } else {
        this.land(no);
      }
      return;
    }
    if (statement.condition.kind === 'literal' && !statement.condition.value) return;
    const head = this.list.length;
    const done: Mark = { jumps: [] };
    const at = { start: statement.start, end: statement.condition.end + 1 };
    this.at = at;
    this.unless(statement.condition, false, done);
    this.statements(statement.body);
    this.at = at;
    this.put('jump', 2, [], { target: head });
    this.land(done);
  }
  /** Goes to `to` when the condition is `when`. */
  protected unless(expr: IgExpr, when: boolean, to: Mark): void {
    if (expr.kind === 'literal') {
      if (!!expr.value === when) to.jumps.push(this.put('jump', 2));
      return;
    }
    if (expr.kind === 'unary' && expr.operator === '!') return this.unless(expr.operand, !when, to);
    if ((expr.kind === 'binary' || expr.kind === 'nary') && (expr.operator === '&&' || expr.operator === '||')) {
      const items = itemsOf(expr);
      if ((expr.operator === '||') === when) return items.forEach((item) => this.unless(item, when, to));
      const on: Mark = { jumps: [] };
      items.forEach((item, index) => (index < items.length - 1 ? this.unless(item, !when, on) : this.unless(item, when, to)));
      return this.land(on);
    }
    this.leap(expr, when, to);
  }
}

/** Operands come from the top of a stack and results go there, as in the Java and Python virtual machines. */
class StackMaker extends Maker {
  private depth = 0;
  private highest = 0;
  protected size() { return this.fn.params.length + this.fn.variables.length + this.highest; }
  private name(slot: number) { return [...this.fn.params, ...this.fn.variables][slot].name; }
  private push(op: string, bytes: number, change: number, text: (string | number)[] = [], rest: Partial<IgOther> = {}) {
    this.depth += change;
    this.highest = Math.max(this.highest, this.depth);
    return this.put(op, bytes, text, rest);
  }
  private literal(value: IgValue) {
    if (typeof value === 'number') this.push('push', isByte(value) ? 2 : 5, 1, [Object.is(value, -0) ? '-0' : value], { value });
    else this.push('push', 1, 1, [String(value)], { value });
  }
  private visit(expr: IgExpr) {
    switch (expr.kind) {
      case 'literal': return this.literal(expr.value);
      case 'name': {
        const a = slotOf(this.fn, expr.variable);
        this.push('load', 2, 1, [expr.variable.name], { a });
        return;
      }
      case 'assign': {
        this.visit(expr.value);
        this.push('dup', 1, 1);
        this.store(expr.variable);
        return;
      }
      case 'unary':
        this.visit(expr.operand);
        this.push(expr.operator === '-' ? 'neg' : 'not', 1, 0);
        return;
      case 'binary':
      case 'nary': {
        const items = itemsOf(expr);
        this.visit(items[0]);
        const end: Mark = { jumps: [] };
        for (const item of items.slice(1)) {
          if (expr.operator === '&&' || expr.operator === '||') {
            this.push('dup', 1, 1);
            end.jumps.push(this.push(expr.operator === '&&' ? 'jumpf' : 'jumpt', 2, -1));
            this.push('pop', 1, -1);
            this.visit(item);
          } else {
            this.visit(item);
            this.push(OPS[expr.operator], 1, -1);
          }
        }
        this.land(end);
        return;
      }
      case 'call':
        this.push('global', 2, 1, [expr.callee], { name: expr.callee });
        expr.args.forEach((arg) => this.visit(arg));
        this.push('call', 2, -expr.args.length, [expr.args.length], { c: expr.args.length });
    }
  }
  private store(variable: IgVariable) {
    const a = slotOf(this.fn, variable);
    this.push('store', 2, -1, [this.name(a)], { a });
  }
  protected run(expr: IgExpr) {
    if (expr.kind === 'assign') {
      this.visit(expr.value);
      this.store(expr.variable);
      return;
    }
    this.visit(expr);
    this.push('pop', 1, -1);
  }
  protected declare(variable: IgVariable, value?: IgExpr) {
    if (value) this.visit(value);
    else this.literal(undefined);
    this.store(variable);
  }
  protected leave(value?: IgExpr) {
    if (value) this.visit(value);
    else this.literal(undefined);
    this.push('ret', 1, -1);
  }
  protected leap(expr: IgExpr, when: boolean, to: Mark) {
    this.visit(expr);
    to.jumps.push(this.push(when ? 'jumpt' : 'jumpf', 2, -1));
  }
}

/** Every instruction names the registers it reads and the one it writes, as in Lua and on Android. */
class ThreeMaker extends Maker {
  private readonly fixed = this.fn.params.length + this.fn.variables.length;
  private next = this.fixed;
  private highest = this.fixed;
  protected size() { return this.highest; }
  private name(slot: number) { return slot < this.fixed ? [...this.fn.params, ...this.fn.variables][slot].name : `t${slot - this.fixed}`; }
  private temporary() {
    this.highest = Math.max(this.highest, this.next + 1);
    return this.next++;
  }
  private scoped<R>(work: () => R): R {
    const before = this.next;
    const result = work();
    this.next = before;
    return result;
  }
  /** The register that holds the value: that of the variable itself if possible. `later` is computed after it, `spare` may be used for it. */
  private source(expr: IgExpr, later: IgExpr[] = [], spare?: number): number {
    if (expr.kind === 'name' && !later.some((item) => changes(item, expr.variable))) return slotOf(this.fn, expr.variable);
    if (expr.kind === 'assign' && !later.some((item) => changes(item, expr.variable))) {
      const slot = slotOf(this.fn, expr.variable);
      this.into(expr.value, slot);
      return slot;
    }
    const reg = spare !== undefined && spare >= this.fixed ? spare : this.temporary();
    this.into(expr, reg);
    return reg;
  }
  private move(a: number, b: number) { if (a !== b) this.put('move', 3, [this.name(a), this.name(b)], { a, b }); }
  /** Computes the value into the register. */
  private into(expr: IgExpr, a: number): void {
    switch (expr.kind) {
      case 'literal': return this.constant(expr.value, a);
      case 'name': return this.move(a, slotOf(this.fn, expr.variable));
      case 'assign': {
        const slot = slotOf(this.fn, expr.variable);
        this.into(expr.value, slot);
        return this.move(a, slot);
      }
      case 'unary': return this.scoped(() => {
        const b = this.source(expr.operand, [], a);
        this.put(expr.operator === '-' ? 'neg' : 'not', 3, [this.name(a), this.name(b)], { a, b });
      });
      case 'binary':
      case 'nary': {
        const items = itemsOf(expr);
        if (expr.operator === '&&' || expr.operator === '||') {
          // The register may be a variable that a later part still reads, so the parts meet in one of their own.
          return this.scoped(() => {
            const meet = a < this.fixed ? this.temporary() : a;
            const end: Mark = { jumps: [] };
            items.forEach((item, index) => {
              this.into(item, meet);
              if (index < items.length - 1) end.jumps.push(this.put(expr.operator === '&&' ? 'jumpf' : 'jumpt', 3, [this.name(meet)], { b: meet }));
            });
            this.land(end);
            this.move(a, meet);
          });
        }
        return this.scoped(() => {
          let b = this.source(items[0], items.slice(1, 2), a);
          items.slice(1).forEach((item, index) => {
            const last = index === items.length - 2;
            this.scoped(() => {
              const small = item.kind === 'literal' && typeof item.value === 'number' && isByte(item.value) && ['+', '-', '*'].includes(expr.operator);
              const c = small ? undefined : this.source(item);
              const to = last || a >= this.fixed ? a : b >= this.fixed ? b : this.temporary();
              if (small) this.put(`${OPS[expr.operator]}i`, 4, [this.name(to), this.name(b), item.value as number], { a: to, b, value: item.value });
              else this.put(OPS[expr.operator], 4, [this.name(to), this.name(b), this.name(c!)], { a: to, b, c });
              b = to;
            });
            if (b >= this.next) this.next = b + 1;
          });
        });
      }
      case 'call': return this.scoped(() => {
        const base = this.temporary();
        this.put('global', 3, [this.name(base), expr.callee], { a: base, name: expr.callee });
        for (const arg of expr.args) {
          const reg = this.temporary();
          this.into(arg, reg);
          this.next = reg + 1;
        }
        const count = expr.args.length;
        this.put('call', 4, [this.name(a), this.name(base), count], { a, b: base, c: count });
      });
    }
  }
  private constant(value: IgValue, a: number) {
    if (typeof value === 'number') this.put('set', isByte(value) ? 3 : 6, [this.name(a), Object.is(value, -0) ? '-0' : value], { a, value });
    else this.put('set', 3, [this.name(a), String(value)], { a, value });
  }
  protected run(expr: IgExpr) {
    if (expr.kind === 'name' || expr.kind === 'literal') return;
    this.scoped(() => (expr.kind === 'assign' ? this.into(expr.value, slotOf(this.fn, expr.variable)) : this.into(expr, this.temporary())));
  }
  protected declare(variable: IgVariable, value?: IgExpr) {
    const slot = slotOf(this.fn, variable);
    this.scoped(() => (value ? this.into(value, slot) : this.constant(undefined, slot)));
  }
  protected leave(value?: IgExpr) {
    this.scoped(() => {
      let b: number;
      if (value) b = this.source(value);
      else this.constant(undefined, b = this.temporary());
      this.put('ret', 2, [this.name(b)], { b });
    });
  }
  protected leap(expr: IgExpr, when: boolean, to: Mark) {
    const b = this.scoped(() => this.source(expr));
    to.jumps.push(this.put(when ? 'jumpt' : 'jumpf', 3, [this.name(b)], { b }));
  }
}

/* --------------------------------------------------------------------- run */

export interface IgCounts {
  /** Instructions executed: each one costs a jump to the code that carries it out. */
  steps: number;
  /** Bytes of code read for them. */
  fetched: number;
  /** Words read from and written to the frame in memory. */
  reads: number;
  writes: number;
}
export interface IgTrace {
  fn: IgFunction;
  code: IgCode;
  index: number;
  depth: number;
  /** After the instruction. */
  acc: IgValue | string;
  registers: (IgValue | string)[];
  params: (IgValue | string)[];
  /** Register that was written. */
  changed?: number;
  /** The call this trace follows is over. */
  done: boolean;
}
type Cell = IgValue | { fn: string };
const plain = (cell: Cell) => cell as IgValue;
const shown = (cell: Cell): IgValue | string => (typeof cell === 'object' ? cell.fn : cell);

class Runner {
  readonly output: string[] = [];
  readonly counts: IgCounts = { steps: 0, fetched: 0, reads: 0, writes: 0 };
  readonly trace: IgTrace[] = [];
  private depth = 0;
  private tracing?: number;
  private traced = false;
  constructor(private limit = 0) {}

  private tick(bytes: number) {
    if (this.counts.steps === IG_LIMITS.steps) throw new IgStop(T('执行超过 {#0} 步，已停止。检查循环和递归能不能结束。', IG_LIMITS.steps), true);
    this.counts.steps++;
    this.counts.fetched += bytes;
  }
  private print(value: Cell) {
    if (this.output.length === IG_LIMITS.prints) throw new IgStop(T('输出超过 {#0} 项，已停止。', IG_LIMITS.prints), true);
    this.output.push(String(plain(value)));
  }
  private enter<R>(work: () => R): R {
    if (++this.depth > IG_LIMITS.calls) throw new IgStop(T('函数调用超过 {#0} 层，已停止。', IG_LIMITS.calls), true);
    const result = work();
    this.depth--;
    return result;
  }

  /** `known` finds the code of a function by its name; the outermost code has none. */
  accumulator(known: Map<string, IgCode>, code: IgCode, args: Cell[]): Cell {
    return this.enter(() => {
      const counts = this.counts;
      const registers: Cell[] = Array.from({ length: code.registers }, () => undefined);
      const params = [...args];
      let acc: Cell;
      const starts = !this.traced && (!!code.fn.name || !known.size) && this.limit > 0;
      if (starts) {
        this.traced = true;
        this.tracing = this.depth;
      }
      const read = (reg: number) => {
        counts.reads++;
        return isParameter(reg) ? params[igParameter(0) - reg] : registers[reg];
      };
      const write = (reg: number, value: Cell) => {
        counts.writes++;
        if (isParameter(reg)) params[igParameter(0) - reg] = value;
        else registers[reg] = value;
      };
      for (let at = 0; ;) {
        const made = code.list[at];
        const { op, operands, bytes } = made;
        this.tick(bytes.length);
        const reg = (index: number) => (operands[index] as { reg: number }).reg;
        const number = (index: number) => (operands[index] as { value: number }).value;
        let changed: number | undefined;
        let next = at + 1;
        const [here, follows] = [at, this.tracing !== undefined && this.trace.length < this.limit];
        const note = (done = false) => {
          if (follows) this.trace.push({ fn: code.fn, code, index: here, depth: this.depth - this.tracing!, acc: shown(acc), registers: registers.map(shown), params: params.map(shown), changed, done });
        };
        switch (op) {
          case 'Ldar': acc = read(reg(0)); break;
          case 'LdaZero': acc = 0; break;
          case 'LdaSmi': acc = number(0); break;
          case 'LdaConstant': acc = code.constants[number(0)] as number; break;
          case 'LdaUndefined': acc = undefined; break;
          case 'LdaTrue': acc = true; break;
          case 'LdaFalse': acc = false; break;
          case 'LdaGlobal': acc = { fn: code.constants[number(0)] as string }; break;
          case 'Star': write(changed = reg(0), acc); break;
          case 'Mov': write(changed = reg(1), read(reg(0))); break;
          case 'Add': case 'Sub': case 'Mul': case 'TestEqualStrict': case 'TestLessThan': case 'TestLessThanOrEqual': case 'TestGreaterThan': case 'TestGreaterThanOrEqual':
            acc = igOperate(ACC_OPERATORS[op], plain(read(reg(0))), plain(acc));
            break;
          case 'AddSmi': case 'SubSmi': case 'MulSmi': acc = igOperate(ACC_OPERATORS[op.slice(0, 3)], plain(acc), number(0)); break;
          case 'Negate': acc = igOperate('*', plain(acc), -1); break;
          case 'ToBoolean': acc = !!acc; break;
          case 'LogicalNot': case 'ToBooleanLogicalNot': acc = !acc; break;
          case 'Jump': case 'JumpLoop': next = made.target!; break;
          case 'JumpIfTrue': case 'JumpIfToBooleanTrue': if (acc) next = made.target!; break;
          case 'JumpIfFalse': case 'JumpIfToBooleanFalse': if (!acc) next = made.target!; break;
          case 'Return': {
            note(this.tracing === this.depth);
            if (this.tracing === this.depth) this.tracing = undefined;
            return acc;
          }
          default: {
            const callee = read(reg(0)) as { fn: string };
            const count = op === 'CallUndefinedReceiver' ? number(2) : Number(op.slice(-1));
            const given = Array.from({ length: count }, (_, index) => read(operands[1].kind === 'list' ? reg(1) + index : reg(1 + index)));
            counts.writes += count;
            // The step is shown before the callee starts, with the values that go in.
            const target = known.get(callee.fn);
            if (target) {
              note();
              acc = this.accumulator(known, target, given);
              at = next;
              continue;
            }
            this.print(given[0]);
            acc = undefined;
          }
        }
        note();
        at = next;
      }
    });
  }

  other(known: Map<string, IgOtherCode>, code: IgOtherCode, args: Cell[], stacked: boolean): Cell {
    return this.enter(() => {
      const counts = this.counts;
      const cells: Cell[] = [...args];
      const base = code.fn.params.length + code.fn.variables.length;
      let top = base;
      const get = (slot: number) => {
        counts.reads++;
        return cells[slot];
      };
      const set = (slot: number, value: Cell) => {
        counts.writes++;
        cells[slot] = value;
      };
      const push = (value: Cell) => set(top++, value);
      const pop = () => get(--top);
      const call = (from: number, count: number): Cell => {
        const callee = get(from) as { fn: string };
        const given = Array.from({ length: count }, (_, index) => get(from + 1 + index));
        counts.writes += count;
        const target = known.get(callee.fn);
        if (target) return this.other(known, target, given, stacked);
        this.print(given[0]);
        return undefined;
      };
      for (let at = 0; ;) {
        const made = code.list[at++];
        this.tick(made.bytes);
        const { op, a, b, c, value, target } = made;
        if (op === 'jump') at = target!;
        else if (op === 'jumpt' || op === 'jumpf') {
          if (!!(stacked ? pop() : get(b!)) === (op === 'jumpt')) at = target!;
        } else if (op === 'ret') return stacked ? pop() : get(b!);
        else if (stacked) {
          if (op === 'push') push(value);
          else if (op === 'load') push(get(a!));
          else if (op === 'store') set(a!, pop());
          else if (op === 'dup') push(get(top - 1));
          else if (op === 'pop') top--;
          else if (op === 'global') push({ fn: made.name! });
          else if (op === 'neg') push(igOperate('*', plain(pop()), -1));
          else if (op === 'not') push(!pop());
          else if (op === 'call') {
            top -= c! + 1;
            push(call(top, c!));
          } else {
            const right = pop();
            push(igOperate(SYMBOL[op], plain(pop()), plain(right)));
          }
        } else if (op === 'set') set(a!, value);
        else if (op === 'move') set(a!, get(b!));
        else if (op === 'global') set(a!, { fn: made.name! });
        else if (op === 'neg') set(a!, igOperate('*', plain(get(b!)), -1));
        else if (op === 'not') set(a!, !get(b!));
        else if (op === 'call') set(a!, call(b!, c!));
        else if (c === undefined) set(a!, igOperate(SYMBOL[op.slice(0, -1)], plain(get(b!)), value));
        else {
          const left = plain(get(b!));
          set(a!, igOperate(SYMBOL[op], left, plain(get(c))));
        }
      }
    });
  }
}
const ACC_OPERATORS: Record<string, Exclude<IgOperator, '&&' | '||'>> = {
  Add: '+', Sub: '-', Mul: '*', TestEqualStrict: '===', TestLessThan: '<', TestLessThanOrEqual: '<=', TestGreaterThan: '>', TestGreaterThanOrEqual: '>=',
};

/* ---------------------------------------------------------------- analysis */

export type IgListing = { kind: 'accumulator'; code: IgCode } | { kind: 'other'; code: IgOtherCode };
export interface IgRun {
  id: IgVersionId;
  name: string;
  /** In the order of the program, the outermost code last. */
  listings: IgListing[];
  result: IgResult;
  counts: IgCounts;
  /** Of all functions together. */
  instructions: number;
  bytes: number;
  /** Bytes among them that only say where feedback is kept. */
  feedback: number;
  frame: number;
}
export type IgVerdict = 'same' | 'different' | 'limited';
export type IgFrame =
  | { kind: 'code'; fn: number; line: number; message: string }
  | { kind: 'layout'; line: number; message: string }
  | { kind: 'step'; step: number; line: number; message: string }
  | { kind: 'run'; version: IgVersionId; line: number; message: string }
  | { kind: 'complete'; line: number; message: string };
export interface IgAnalysis {
  source: string;
  program: IgProgram;
  /** What JavaScript prints, from running the tree itself. */
  right: IgResult;
  runs: IgRun[];
  trace: IgTrace[];
  frames: IgFrame[];
}
export const IG_SHOWN = { functions: 4, steps: 40 };

export const igLine = (source: string, at: number) => source.slice(0, at).split('\n').length;
export const igFunctionName = (fn: IgFunction) => (fn.name ? T('函数 {#0}', fn.name) : T('最外层的代码'));
export const igOutput = (result: IgResult) => result.output.join(' ') || T('没有输出');
export function igVerdict(run: IgRun, right: IgResult): IgVerdict {
  if (run.result.limited || right.limited) return 'limited';
  return run.result.error === right.error && run.result.output.join() === right.output.join() ? 'same' : 'different';
}
/** Names of the registers of a function: which variable lives where. */
export function igNames(fn: IgFunction): { reg: number; name: string }[] {
  return [...fn.params.map((item) => ({ reg: igParameter(item.index), name: item.name })), ...fn.variables.map((item) => ({ reg: item.index, name: item.name }))];
}
export const igVariableOf = (fn: IgFunction, reg: number) => igNames(fn).find((item) => item.reg === reg)?.name;

const WORDS: Record<string, string> = { '+': '+', '-': '-', '*': '*' };
/** What one instruction does, in words. */
export function igReading(code: IgCode, made: IgInstruction): string {
  const { op, operands, target } = made;
  const reg = (index: number) => igRegister((operands[index] as { reg: number }).reg);
  const number = (index: number) => (operands[index] as { value: number }).value;
  const to = target === undefined ? 0 : code.list[target]?.offset ?? code.bytes;
  if (op === 'Ldar') return T('把 {#0} 读进累加器', reg(0));
  if (op === 'Star') return T('把累加器存进 {#0}', reg(0));
  if (op === 'Mov') return T('把 {#0} 抄到 {#1}，不经过累加器', reg(0), reg(1));
  if (op === 'LdaZero') return T('累加器 = {#0}', 0);
  if (op === 'LdaSmi') return T('累加器 = {#0}', number(0));
  if (op === 'LdaConstant') return T('累加器 = {#0}', '-0');
  if (op === 'LdaUndefined') return T('累加器 = {#0}', 'undefined');
  if (op === 'LdaTrue') return T('累加器 = {#0}', 'true');
  if (op === 'LdaFalse') return T('累加器 = {#0}', 'false');
  if (op === 'LdaGlobal') return T('按名字找到函数 {#0}，放进累加器', String(code.constants[number(0)]));
  if (op in ACC_OPERATORS) {
    const symbol = ACC_OPERATORS[op];
    return symbol in WORDS ? T('累加器 = {#0} {#1} 累加器', reg(0), symbol) : T('比较 {#0} {#1} 累加器，结果放进累加器', reg(0), symbol);
  }
  if (op.endsWith('Smi')) return T('累加器 = 累加器 {#0} {#1}', ACC_OPERATORS[op.slice(0, 3)], number(0));
  if (op === 'Negate') return T('累加器 = -累加器');
  if (op === 'ToBoolean') return T('把累加器变成 true 或 false');
  if (op === 'LogicalNot' || op === 'ToBooleanLogicalNot') return T('累加器 = !累加器');
  if (op === 'Jump') return T('跳到第 {#0} 字节', to);
  if (op === 'JumpLoop') return T('循环：跳回第 {#0} 字节', to);
  if (op.endsWith('True')) return T('累加器为真就跳到第 {#0} 字节', to);
  if (op.endsWith('False')) return T('累加器为假就跳到第 {#0} 字节', to);
  if (op === 'Return') return T('返回，结果在累加器里');
  if (op === 'CallUndefinedReceiver0') return T('调用 {#0}，没有实参，结果放进累加器', reg(0));
  const args = operands[1].kind === 'list'
    ? Array.from({ length: operands[1].count }, (_, index) => igRegister((operands[1] as { reg: number }).reg + index))
    : operands.slice(1, -1).map((operand) => igRegister((operand as { reg: number }).reg));
  return T('调用 {#0}，实参在 {#1}，结果放进累加器', reg(0), args.join(' '));
}

const MOVES = new Set(['Ldar', 'Star', 'Mov']);
/** Rows of both listings next to each other, matched at the instructions that do more than move a value. */
export function igBeside(plainCode: IgCode, v8: IgCode): { plain: IgInstruction[]; v8: IgInstruction[] }[] {
  const split = (code: IgCode) => {
    const groups: IgInstruction[][] = [[]];
    for (const made of code.list) {
      groups[groups.length - 1].push(made);
      if (!MOVES.has(made.op)) groups.push([]);
    }
    if (!groups[groups.length - 1].length) groups.pop();
    return groups;
  };
  const [left, right] = [split(plainCode), split(v8)];
  const same = (a?: IgInstruction[], b?: IgInstruction[]) => a?.[a.length - 1].op === b?.[b.length - 1].op;
  const rows: { plain: IgInstruction[]; v8: IgInstruction[] }[] = [];
  for (let i = 0, j = 0; i < left.length || j < right.length;) {
    // A load that nobody reads is missing on the right.
    if (i < left.length && !same(left[i], right[j])) rows.push({ plain: left[i++], v8: [] });
    else rows.push({ plain: left[i++] ?? [], v8: right[j++] ?? [] });
  }
  return rows;
}

function runMessage(run: IgRun, all: IgRun[], right: IgResult): string {
  const about: Record<IgVersionId, string> = {
    stack: T('运算的数从栈顶取，结果放回栈顶。指令里不用写操作数在哪里，所以每条都短；可是每个数都要先搬到栈上，用的时候再取下来，栈又在内存里，读写就多。'),
    three: T('每条指令写明从哪两个寄存器取数、放到哪个寄存器。条数少，但是一条四则运算就要 4 个字节，读两次内存、写一次。'),
    plain: T('一个操作数和结果固定放在累加器里，指令只写另一个操作数。生成时不管搬了多少次：每个左操作数都先读进累加器，再存进一个临时寄存器。'),
    v8: T('生成的同时记住哪些寄存器里是同一个值。要的值已经在变量自己的寄存器里，就直接用那个寄存器，多余的搬运不写出来。'),
    careless: T('左操作数是变量就直接用它的寄存器，也不看算右边的时候它会不会改变。这是故意做错的一种。'),
  };
  const verdict = igVerdict(run, right);
  const plainRun = all.find((item) => item.id === 'plain')!;
  return sentences([
    about[run.id],
    run.id === 'v8' && plainRun.instructions > run.instructions ? T('这个程序少写了 {#0} 条。', plainRun.instructions - run.instructions) : '',
    verdict === 'different' ? T('这个程序的结果错了：应当是 {#0}，它却得到 {#1}。', summary(right), summary(run.result)) : '',
  ]);
}
const summary = (result: IgResult) => (result.error ? [result.output.join(' '), result.error.replace(/[。.]$/, '')].filter(Boolean).join(' · ') : igOutput(result));

function finalMessage(analysis: Omit<IgAnalysis, 'frames'>): string {
  const [stack, three, , v8, careless] = analysis.runs;
  const { right } = analysis;
  if (analysis.runs.some((run) => run.result.limited) || right.limited) return T('程序碰到了本页的上限，后面的没有执行。');
  return sentences([
    right.error ? T('程序报错停下：{#0}', right.error) : T('正确的输出是 {#0}。', igOutput(right)),
    T('执行的指令：栈机 {#0} 条，三个操作数的寄存器机 {#1} 条，V8 {#2} 条。', stack.counts.steps, three.counts.steps, v8.counts.steps),
    T('读写内存里的栈帧：依次是 {#0} 次、{#1} 次和 {#2} 次。', ...[stack, three, v8].map((run) => run.counts.reads + run.counts.writes)),
    igVerdict(careless, right) === 'different' ? T('直接用变量的一种算错了。') : T('这个程序里没有算到一半就改掉的变量，直接用变量也没有出错。'),
  ]);
}

export type IgAnalysisResult = { ok: true; analysis: IgAnalysis } | { ok: false; issue: Diagnostic };
export function analyzeIgnition(source: string): IgAnalysisResult {
  try {
    const program = parseIgnition(source);
    const all = igAll(program);
    const right = runTree(program);
    let trace: IgTrace[] = [];
    const runs: IgRun[] = IG_VERSIONS.map(({ id, name }) => {
      const other = id === 'stack' || id === 'three';
      const listings: IgListing[] = all.map((fn) => (id === 'stack' ? { kind: 'other', code: new StackMaker(fn).make() }
        : id === 'three' ? { kind: 'other', code: new ThreeMaker(fn).make() }
          : { kind: 'accumulator', code: ignitionCode(fn, { optimize: id !== 'plain', careless: id === 'careless' }) }));
      const known = new Map(listings.slice(0, -1).map((item) => [item.code.fn.name!, item.code]));
      const runner = new Runner(id === 'v8' ? IG_SHOWN.steps : 0);
      const main = listings[listings.length - 1].code;
      const result: IgResult = { output: runner.output, limited: false };
      try {
        if (other) runner.other(known as Map<string, IgOtherCode>, main as IgOtherCode, [], id === 'stack');
        else runner.accumulator(known as Map<string, IgCode>, main as IgCode, []);
      } catch (error) {
        if (!(error instanceof IgStop)) throw error;
        result.error = error.message;
        result.limited = error.limited;
      }
      if (id === 'v8') trace = runner.trace;
      return {
        id, name, listings, result, counts: runner.counts,
        instructions: listings.reduce((sum, { code }) => sum + code.list.length, 0),
        bytes: listings.reduce((sum, { code }) => sum + code.bytes, 0),
        feedback: listings.reduce((sum, item) => sum + (item.kind === 'accumulator' ? item.code.list.reduce((count, made) => count + (made.operands.some((operand) => operand.kind === 'slot') ? operandWidth(made) : 0), 0) : 0), 0),
        frame: Math.max(...listings.map((item) => (item.kind === 'other' ? item.code.frame : item.code.fn.params.length + item.code.registers))),
      };
    });
    const base = { source, program, right, runs, trace };
    const v8 = runs[3].listings.map((item) => item.code as IgCode);
    const line = (at: IgSpan) => igLine(source, at.start);
    const order = [...v8.keys()].slice(0, -1).slice(0, IG_SHOWN.functions);
    if (!order.length || v8.length - 1 < IG_SHOWN.functions) order.push(v8.length - 1);
    const first = v8[0];
    const frames: IgFrame[] = [
      { kind: 'layout', line: line(first.fn), message: layoutMessage(first) },
      ...order.map((fn): IgFrame => ({ kind: 'code', fn, line: line(v8[fn].fn), message: codeMessage(v8[fn]) })),
      ...trace.map((item, step): IgFrame => ({ kind: 'step', step, line: line(item.code.list[item.index].at), message: stepMessage(item, trace[step - 1]) })),
      ...runs.map((run): IgFrame => ({ kind: 'run', version: run.id, line: 0, message: runMessage(run, runs, right) })),
      { kind: 'complete', line: 0, message: finalMessage(base) },
    ];
    return { ok: true, analysis: { ...base, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
const operandWidth = (made: IgInstruction) => (made.bytes[0] === 0 ? 2 : made.bytes[0] === 1 ? 4 : 1);

function layoutMessage(code: IgCode): string {
  return sentences([
    T('{#0}：下面是它的栈帧。字节码里的寄存器就是栈帧里的格子，不是处理器上的寄存器。', igFunctionName(code.fn)),
    code.registers > code.fn.variables.length ? T('它有 {#0} 个参数、{#1} 个变量，另外要 {#2} 个临时寄存器。', code.fn.params.length, code.fn.variables.length, code.registers - code.fn.variables.length)
      : T('它有 {#0} 个参数、{#1} 个变量，不需要临时寄存器。', code.fn.params.length, code.fn.variables.length),
  ]);
}
function codeMessage(code: IgCode): string {
  return sentences([
    T('{#0}：编译成 {#1} 条字节码，一共 {#2} 个字节。', igFunctionName(code.fn), code.list.length, code.bytes),
    code.slots ? T('方括号里标出的格子用来记住运行时见过什么类型，一共 {#0} 个。', code.slots) : '',
  ]);
}
/** Registers in the instruction, without those of a row. */
const named = (made: IgInstruction) => made.operands.flatMap((operand) => (operand.kind === 'reg' ? [operand.reg] : []));
export const igValue = (value: IgValue | string) => (Object.is(value, -0) ? '-0' : String(value));
export const igHeld = (item: IgTrace, reg: number) => igValue(isParameter(reg) ? item.params[igParameter(0) - reg] : item.registers[reg]);
function stepMessage(item: IgTrace, before?: IgTrace): string {
  const { fn, code, changed, depth } = item;
  const made = code.list[item.index];
  const where = !before ? T('开始执行：{#0}。', igFunctionName(fn)) : before.depth < depth ? T('进入第 {#0} 层调用：{#1}。', depth + 1, igFunctionName(fn))
    : before.depth > depth ? T('回到第 {#0} 层：{#1}。累加器里是返回值 {#2}。', depth + 1, igFunctionName(fn), igValue(before.acc)) : '';
  return sentences([
    where,
    T('{#0}：{#1}。', igMnemonic(made), igReading(code, made)),
    ...named(made).filter((reg) => igVariableOf(fn, reg)).map((reg) => T('{#0} 放的是 {#1}。', igRegister(reg), igVariableOf(fn, reg)!)),
    made.op === 'Return' ? T('返回 {#0}。', igValue(item.acc)) : changed !== undefined ? T('{#0} 现在是 {#1}。', igRegister(changed), igHeld(item, changed))
      : /^(Call|Jump)/.test(made.op) ? '' : T('累加器现在是 {#0}。', igValue(item.acc)),
  ]);
}
