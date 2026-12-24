import { T } from '../i18n';
import { IG_LIMITS, type IgExpr, type IgFunction, type IgOperator, type IgProgram, type IgSpan, type IgStmt } from './ignitionlang';
import { CompileError } from './model';

// The bytecode of V8's interpreter Ignition for the functions of lab 65, as in V8 12.4 (Node 22): bytecode-generator.cc
// walks the tree, bytecode-register-optimizer.cc drops the moves that are not needed, bytecode-array-writer.cc leaves
// out dead code and loads nobody reads. The result is the same byte for byte; ignition.test.ts checks it.

export type IgUse = 'none' | 'read' | 'write' | 'both' | 'clobber';
export type IgOperand =
  | { kind: 'reg'; reg: number }
  /** The first of several registers in a row. */
  | { kind: 'list'; reg: number; count: number }
  | { kind: 'imm'; value: number }
  | { kind: 'slot'; value: number }
  | { kind: 'constant'; value: number }
  | { kind: 'number'; value: number };
/** Opcode of V8 12.4, and what the instruction does with the accumulator. */
export const IG_OPS: Record<string, [code: number, use: IgUse]> = {
  Ldar: [0x0b, 'write'], LdaZero: [0x0c, 'write'], LdaSmi: [0x0d, 'write'], LdaUndefined: [0x0e, 'write'], LdaTrue: [0x11, 'write'], LdaFalse: [0x12, 'write'],
  LdaConstant: [0x13, 'write'], Star: [0x18, 'read'], Mov: [0x19, 'none'], LdaGlobal: [0x21, 'write'], Add: [0x3b, 'both'], Sub: [0x3c, 'both'], Mul: [0x3d, 'both'],
  AddSmi: [0x47, 'both'], SubSmi: [0x48, 'both'], MulSmi: [0x49, 'both'], Negate: [0x55, 'both'], ToBooleanLogicalNot: [0x57, 'both'], LogicalNot: [0x58, 'both'],
  CallUndefinedReceiver: [0x63, 'write'], CallUndefinedReceiver0: [0x64, 'write'], CallUndefinedReceiver1: [0x65, 'write'], CallUndefinedReceiver2: [0x66, 'write'],
  TestEqualStrict: [0x70, 'both'], TestLessThan: [0x71, 'both'], TestGreaterThan: [0x72, 'both'], TestLessThanOrEqual: [0x73, 'both'], TestGreaterThanOrEqual: [0x74, 'both'],
  ToBoolean: [0x7c, 'both'], JumpLoop: [0x8e, 'clobber'], Jump: [0x8f, 'none'], JumpIfToBooleanTrue: [0x9b, 'read'], JumpIfToBooleanFalse: [0x9c, 'read'],
  JumpIfTrue: [0x9d, 'read'], JumpIfFalse: [0x9e, 'read'], Return: [0xae, 'read'],
};
/** Star0 to Star15 have an opcode of their own and need no operand. */
const SHORT_STARS = 16;
const STAR0 = 0xc9;

export interface IgInstruction {
  op: string;
  operands: IgOperand[];
  /** Part of the program it was made for. */
  at: IgSpan;
  /** Index of the instruction a jump goes to. */
  target?: number;
  offset: number;
  bytes: number[];
}
export interface IgCode {
  fn: IgFunction;
  list: IgInstruction[];
  /** Registers of the frame, the variables first. */
  registers: number;
  /** Names of the functions that are looked up, and numbers that fit nowhere else. */
  constants: (string | number)[];
  /** Places in the feedback vector. */
  slots: number;
  bytes: number;
}

/** Registers are numbered as V8 numbers them: r0 is 0, parameters are far below, the accumulator is between them. */
export const IG_ACCUMULATOR = -8;
export const igParameter = (index: number) => -10 - index;
export const isParameter = (reg: number) => reg <= igParameter(0);
/** The byte in the instruction: how many words the register is away from the frame pointer. */
export const igOperandWord = (reg: number) => -7 - reg;
export const igRegister = (reg: number) => (reg === IG_ACCUMULATOR ? 'acc' : isParameter(reg) ? `a${igParameter(0) - reg}` : `r${reg}`);

/* ------------------------------------------------------- register optimizer */

interface Info {
  reg: number;
  set: number;
  /** The register really holds the value, it is not only known to be equal to another. */
  materialized: boolean;
  allocated: boolean;
  flush: boolean;
  next: Info;
  prev: Info;
}
class Optimizer {
  private infos = new Map<number, Info>();
  private pending: Info[] = [];
  private sets = 0;
  readonly acc: Info;
  highest: number;
  constructor(params: number, private base: number, private emit: (from: number, to: number) => void) {
    this.acc = this.make(IG_ACCUMULATOR, true);
    for (let index = 0; index < params; index++) this.make(igParameter(index), true);
    for (let reg = 0; reg < base; reg++) this.make(reg, true);
    this.highest = base - 1;
  }
  private make(reg: number, allocated: boolean): Info {
    const info = { reg, set: ++this.sets, materialized: true, allocated, flush: false } as Info;
    info.next = info.prev = info;
    this.infos.set(reg, info);
    return info;
  }
  private info(reg: number): Info { return this.infos.get(reg) ?? this.make(reg, false); }
  private others(info: Info): Info[] {
    const list: Info[] = [];
    for (let other = info.next; other !== info; other = other.next) list.push(other);
    return list;
  }
  private leave(info: Info, materialized: boolean) {
    info.next.prev = info.prev;
    info.prev.next = info.next;
    info.next = info.prev = info;
    info.set = ++this.sets;
    info.materialized = materialized;
  }
  private join(info: Info, to: Info) {
    if (!info.flush) {
      info.flush = true;
      this.pending.push(info);
    }
    info.next.prev = info.prev;
    info.prev.next = info.next;
    info.next = to.next;
    info.prev = to;
    to.next = info;
    info.next.prev = info;
    info.set = to.set;
    info.materialized = false;
  }
  private move(from: Info, to: Info) {
    this.emit(from.reg, to.reg);
    if (to !== this.acc) this.highest = Math.max(this.highest, to.reg);
    to.materialized = true;
  }
  private holder(info: Info): Info | undefined { return info.materialized ? info : this.others(info).find((other) => other.materialized); }
  materialize(info: Info) { if (!info.materialized) this.move(this.holder(info)!, info); }
  /** The register is about to be overwritten: if it alone holds a value others stand for, copy it first. */
  private rescue(info: Info) {
    const others = this.others(info);
    if (others.some((other) => other.materialized)) return;
    const best = others.filter((other) => other.allocated).sort((a, b) => a.reg - b.reg)[0];
    if (best) this.move(info, best);
  }
  transfer(fromReg: number, toReg: number) {
    const [from, to] = [this.info(fromReg), this.info(toReg)];
    const observable = to !== this.acc && to.reg < this.base;
    const same = from.set === to.set;
    if (same && (!observable || to.materialized)) return;
    if (to.materialized) this.rescue(to);
    if (!same) this.join(to, from);
    if (observable) {
      to.materialized = false;
      this.move(this.holder(from)!, to);
    }
    if (from !== this.acc && from.reg < this.base) for (const other of this.others(from)) if (other.reg >= this.base) other.materialized = false;
  }
  overwrite(info: Info) {
    if (info.materialized) this.rescue(info);
    this.leave(info, true);
    if (info !== this.acc) this.highest = Math.max(this.highest, info.reg);
  }
  input(reg: number): number {
    const info = this.info(reg);
    if (info.materialized) return reg;
    const other = this.others(info).find((item) => item.materialized && item !== this.acc);
    if (other) return other.reg;
    this.materialize(info);
    return reg;
  }
  inputs(first: number, count: number): number {
    if (count === 1) return this.input(first);
    for (let index = 0; index < count; index++) this.materialize(this.info(first + index));
    return first;
  }
  flush() {
    for (const info of this.pending) {
      if (!info.flush) continue;
      info.flush = false;
      const holder = this.holder(info);
      if (!holder) {
        this.leave(info, false);
        continue;
      }
      while (holder.next !== holder) {
        const other = holder.next;
        if (other.allocated && !other.materialized) this.move(holder, other);
        this.leave(other, true);
        other.flush = false;
      }
    }
    this.pending = [];
  }
  allocate(reg: number) {
    const info = this.info(reg);
    info.allocated = true;
    if (!info.materialized) this.leave(info, true);
  }
  free(reg: number) { this.info(reg).allocated = false; }
}

/* ---------------------------------------------------------------- generator */

interface Label { jumps: IgInstruction[]; target?: number }
interface Source { statement: boolean }
interface Loop { header: number; end: Label }
/** What becomes of a value: nothing, the accumulator, or a jump. */
type Goal = { kind: 'effect' | 'value'; boolean?: boolean } | Test;
interface Test { kind: 'test'; then: Label; otherwise: Label; next: 'then' | 'else'; consumed?: boolean; boolean?: boolean }
const label = (): Label => ({ jumps: [] });
const BINARY: Partial<Record<IgOperator, string>> = { '+': 'Add', '-': 'Sub', '*': 'Mul', '===': 'TestEqualStrict', '<': 'TestLessThan', '<=': 'TestLessThanOrEqual', '>': 'TestGreaterThan', '>=': 'TestGreaterThanOrEqual' };
const COMPARES = new Set(['===', '<', '<=', '>', '>=']);
const LOADS = new Set(['Ldar', 'LdaZero', 'LdaSmi', 'LdaUndefined', 'LdaTrue', 'LdaFalse', 'LdaConstant']);
const isSmall = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && !Object.is(value, -0);
/** Whether a literal decides a condition by itself. */
const decided = (expr: IgExpr, as: boolean) => expr.kind === 'literal' && !!expr.value === as;

export interface IgOptions {
  /** Drop moves between registers that are not needed. */
  optimize: boolean;
  /** Wrong on purpose: use the register of a variable in place, without asking whether it changes before that. */
  careless?: boolean;
}

class Generator {
  private list: IgInstruction[] = [];
  private constants: (string | number)[] = [];
  private globals = new Map<string, number>();
  private slots = 0;
  private next: number;
  private highest: number;
  private optimizer?: Optimizer;
  private loops: Loop[] = [];
  private dead = false;
  private last?: { op: string; source: boolean };
  private latest?: Source;
  private deferred?: Source;
  private at: IgSpan;
  constructor(private fn: IgFunction, private options: IgOptions) {
    this.next = fn.variables.length;
    this.highest = this.next - 1;
    this.at = fn;
    if (options.optimize) this.optimizer = new Optimizer(fn.params.length, fn.variables.length, (from, to) => this.transfer(from, to));
  }

  generate(): IgCode {
    this.statements(this.fn.body);
    if (!this.dead) {
      this.at = { start: this.fn.end - (this.fn.name ? 1 : 0), end: this.fn.end };
      this.output('LdaUndefined');
      this.finish();
    }
    this.optimizer?.flush();
    return {
      fn: this.fn, list: encode(this.list), registers: (this.optimizer?.highest ?? this.highest) + 1, constants: this.constants, slots: this.slots,
      bytes: this.list.reduce((sum, item) => sum + item.bytes.length, 0),
    };
  }

  /* emitting */

  private write(op: string, operands: IgOperand[], source?: Source): IgInstruction | undefined {
    let own = source;
    if (this.deferred) {
      own = { statement: this.deferred.statement || !!own?.statement };
      this.deferred = undefined;
    }
    if (this.dead) return undefined;
    if (op === 'Return' || op === 'Jump' || op === 'JumpLoop') this.dead = true;
    let known = !!own;
    if (this.options.optimize) {
      const use = IG_OPS[op][1];
      if (this.last && LOADS.has(this.last.op) && use === 'write' && (!this.last.source || !known)) {
        this.list.pop();
        known ||= this.last.source;
      }
      this.last = { op, source: known };
    }
    const made: IgInstruction = { op, operands, at: this.at, offset: 0, bytes: [] };
    this.list.push(made);
    return made;
  }
  private position(op: string): Source | undefined {
    const found = this.latest;
    const quiet = LOADS.has(op) || op === 'Star' || op === 'Mov' || (op.startsWith('Jump') && op !== 'JumpLoop');
    if (!found || (!found.statement && quiet)) return undefined;
    this.latest = undefined;
    return found;
  }
  private transfer(from: number, to: number) {
    if (from === IG_ACCUMULATOR) this.write('Star', [{ kind: 'reg', reg: to }]);
    else if (to === IG_ACCUMULATOR) this.write('Ldar', [{ kind: 'reg', reg: from }]);
    else this.write('Mov', [{ kind: 'reg', reg: from }, { kind: 'reg', reg: to }]);
  }
  private output(op: string, operands: IgOperand[] = []): IgInstruction | undefined {
    const optimizer = this.optimizer;
    const use = IG_OPS[op][1];
    if (optimizer) {
      if (op.startsWith('Jump')) optimizer.flush();
      if (use === 'read' || use === 'both') optimizer.materialize(optimizer.acc);
      if (use === 'write' || use === 'both' || use === 'clobber') optimizer.overwrite(optimizer.acc);
    }
    const source = this.position(op);
    const ready = !optimizer ? operands : operands.map((operand) => {
      if (operand.kind === 'reg') return { ...operand, reg: optimizer.input(operand.reg) };
      if (operand.kind === 'list') return { ...operand, reg: optimizer.inputs(operand.reg, operand.count) };
      return operand;
    });
    return this.write(op, ready, source);
  }
  private load(reg: number) {
    const source = this.position('Ldar');
    if (!this.optimizer) this.write('Ldar', [{ kind: 'reg', reg }], source);
    else {
      this.deferred = source ?? this.deferred;
      this.optimizer.transfer(reg, IG_ACCUMULATOR);
    }
  }
  private store(reg: number) {
    const source = this.position('Star');
    if (!this.optimizer) this.write('Star', [{ kind: 'reg', reg }], source);
    else {
      this.deferred = source ?? this.deferred;
      this.optimizer.transfer(IG_ACCUMULATOR, reg);
    }
  }
  private jump(op: string, to: Label) {
    const made = this.output(op, [{ kind: 'number', value: 0 }]);
    if (made) to.jumps.push(made);
  }
  private bind(to: Label) {
    if (!to.jumps.length) return;
    this.optimizer?.flush();
    for (const made of to.jumps) made.target = this.list.length;
    this.last = undefined;
    this.dead = false;
  }
  private slot(size = 1): IgOperand {
    this.slots += size;
    return { kind: 'slot', value: this.slots - size };
  }
  private constant(value: string | number): IgOperand {
    const known = this.constants.findIndex((item) => Object.is(item, value));
    return { kind: 'constant', value: known < 0 ? this.constants.push(value) - 1 : known };
  }
  private temporary(): number {
    const reg = this.next++;
    this.highest = Math.max(this.highest, reg);
    this.optimizer?.allocate(reg);
    return reg;
  }
  /** Gives back the temporary registers that were taken meanwhile. */
  private scoped<R>(work: () => R): R {
    const before = this.next;
    const result = work();
    for (let reg = before; reg < this.next; reg++) this.optimizer?.free(reg);
    this.next = before;
    return result;
  }
  private statementAt(at: IgSpan) {
    this.at = at;
    this.latest = { statement: true };
  }
  private expressionAt(at: IgSpan) {
    this.at = at;
    if (!this.latest?.statement) this.latest = { statement: false };
  }

  /* statements */

  private statements(list: IgStmt[]) {
    for (const statement of list) {
      this.scoped(() => this.statement(statement));
      if (this.dead) break;
    }
  }
  private statement(statement: IgStmt) {
    switch (statement.kind) {
      case 'declare':
        this.at = statement;
        if (statement.value) {
          this.statementAt(statement);
          this.value(statement.value);
          this.at = statement;
        } else {
          this.output('LdaUndefined');
        }
        this.expressionAt(statement);
        this.store(this.register(statement.variable));
        return;
      case 'run':
        this.statementAt(statement);
        this.effect(statement.value);
        return;
      case 'return':
        this.statementAt(statement);
        if (statement.value) this.value(statement.value);
        else this.output('LdaUndefined');
        this.at = statement;
        this.finish();
        return;
      case 'if': {
        this.statementAt({ start: statement.start, end: statement.condition.end + 1 });
        const { condition, then, otherwise } = statement;
        if (decided(condition, true)) return this.statements(then);
        if (decided(condition, false)) return this.statements(otherwise ?? []);
        const [yes, no, end] = [label(), label(), label()];
        this.test(condition, yes, no, 'then');
        this.bind(yes);
        this.statements(then);
        if (otherwise) {
          this.at = statement;
          this.jump('Jump', end);
          this.bind(no);
          this.statements(otherwise);
        } else {
          this.bind(no);
        }
        this.bind(end);
        return;
      }
      case 'while': {
        const { condition, body } = statement;
        if (decided(condition, false)) return;
        this.optimizer?.flush();
        const header = this.list.length;
        if (!this.dead) this.last = undefined;
        const loop: Loop = { header, end: label() };
        const done = label();
        this.loops.push(loop);
        if (!decided(condition, true)) {
          const yes = label();
          this.statementAt(condition);
          this.test(condition, yes, done, 'then');
          this.bind(yes);
        }
        this.statements(body);
        this.loops.pop();
        this.bind(loop.end);
        this.at = { start: statement.start, end: condition.end + 1 };
        const outer = this.loops[this.loops.length - 1];
        if (outer?.header === header) {
          this.jump('Jump', outer.end);
        } else {
          this.latest = this.latest?.statement ? this.latest : { statement: false };
          const back = this.output('JumpLoop', [{ kind: 'number', value: 0 }, { kind: 'number', value: Math.min(this.loops.length, 5) }, this.slot()]);
          if (back) back.target = header;
        }
        this.bind(done);
      }
    }
  }
  private finish() {
    this.latest = { statement: true };
    this.output('Return');
  }

  /* expressions */

  private register(variable: { param: boolean; index: number }) { return variable.param ? igParameter(variable.index) : variable.index; }
  private effect(expr: IgExpr) { this.scoped(() => this.visit(expr, { kind: 'effect' })); }
  /** Computes into the accumulator; true if the result is known to be true or false. */
  private value(expr: IgExpr): boolean {
    const goal: Goal = { kind: 'value' };
    this.scoped(() => this.visit(expr, goal));
    return !!goal.boolean;
  }
  private operand(expr: IgExpr): number {
    if (this.options.careless && expr.kind === 'name') return this.register(expr.variable);
    this.value(expr);
    return this.keep();
  }
  private keep(): number {
    const reg = this.temporary();
    this.store(reg);
    return reg;
  }
  private test(expr: IgExpr, then: Label, otherwise: Label, next: 'then' | 'else') {
    const goal: Test = { kind: 'test', then, otherwise, next };
    this.scoped(() => this.visit(expr, goal));
    if (!goal.consumed) this.branch(goal);
  }
  private branch(goal: Test) {
    const kind = goal.boolean ? '' : 'ToBoolean';
    if (goal.next === 'then') this.jump(`JumpIf${kind}False`, goal.otherwise);
    else this.jump(`JumpIf${kind}True`, goal.then);
  }
  private literal(value: number | boolean) {
    if (typeof value === 'boolean') this.output(value ? 'LdaTrue' : 'LdaFalse');
    else if (!isSmall(value)) this.output('LdaConstant', [this.constant(value)]);
    else if (value === 0) this.output('LdaZero');
    else this.output('LdaSmi', [{ kind: 'imm', value }]);
  }

  private visit(expr: IgExpr, goal: Goal) {
    switch (expr.kind) {
      case 'literal':
        if (goal.kind === 'effect') return;
        this.at = expr;
        this.literal(expr.value);
        if (typeof expr.value === 'boolean') goal.boolean = true;
        return;
      case 'name':
        this.expressionAt(expr);
        this.load(this.register(expr.variable));
        return;
      case 'assign':
        this.value(expr.value);
        this.expressionAt(expr);
        this.store(this.register(expr.variable));
        return;
      case 'unary':
        if (expr.operator === '-') {
          this.value(expr.operand);
          this.expressionAt(expr);
          this.output('Negate', [this.slot()]);
          return;
        }
        return this.not(expr.operand, expr, goal);
      case 'binary':
        if (expr.operator === '&&' || expr.operator === '||') return this.logical(expr.operator, [expr.left, expr.right], goal);
        return COMPARES.has(expr.operator) ? this.compare(expr, goal) : this.arithmetic(expr);
      case 'nary':
        if (expr.operator === '&&' || expr.operator === '||') return this.logical(expr.operator, expr.items, goal);
        this.value(expr.items[0]);
        for (const item of expr.items.slice(1)) {
          this.scoped(() => {
            const at = { start: expr.start, end: item.end };
            if (item.kind === 'literal' && isSmall(item.value)) {
              this.expressionAt(at);
              this.output(`${BINARY[expr.operator]}Smi`, [{ kind: 'imm', value: item.value }, this.slot()]);
              return;
            }
            const left = item === expr.items[1] && this.options.careless && expr.items[0].kind === 'name' ? this.register(expr.items[0].variable) : this.keep();
            this.value(item);
            this.expressionAt(at);
            this.output(BINARY[expr.operator]!, [{ kind: 'reg', reg: left }, this.slot()]);
          });
        }
        return;
      case 'call': return this.call(expr);
    }
  }
  private not(operand: IgExpr, at: IgSpan, goal: Goal) {
    if (goal.kind === 'effect') return this.effect(operand);
    if (goal.kind === 'test') {
      [goal.then, goal.otherwise] = [goal.otherwise, goal.then];
      goal.next = goal.next === 'then' ? 'else' : 'then';
      this.scoped(() => this.visit(operand, goal));
      if (!goal.consumed) this.branch(goal);
      goal.consumed = true;
      return;
    }
    const twice = operand.kind === 'unary' && operand.operator === '!';
    const known = this.value(twice ? operand.operand : operand);
    this.at = at;
    if (twice) {
      if (!known) this.output('ToBoolean');
    } else {
      this.output(known ? 'LogicalNot' : 'ToBooleanLogicalNot');
    }
    goal.boolean = true;
  }
  private arithmetic(expr: Extract<IgExpr, { kind: 'binary' }>) {
    const slot = this.slot();
    const { left, right, operator } = expr;
    const small = right.kind === 'literal' && isSmall(right.value) ? [left, right.value] as const
      : operator === '*' && left.kind === 'literal' && isSmall(left.value) ? [right, left.value] as const : undefined;
    if (small) {
      this.value(small[0]);
      this.expressionAt(expr);
      this.output(`${BINARY[operator]}Smi`, [{ kind: 'imm', value: small[1] }, slot]);
      return;
    }
    const reg = this.operand(left);
    this.value(right);
    this.expressionAt(expr);
    this.output(BINARY[operator]!, [{ kind: 'reg', reg }, slot]);
  }
  private compare(expr: Extract<IgExpr, { kind: 'binary' }>, goal: Goal) {
    const reg = this.operand(expr.left);
    this.value(expr.right);
    this.expressionAt(expr);
    this.output(BINARY[expr.operator]!, [{ kind: 'reg', reg }, this.slot()]);
    goal.boolean = true;
  }
  private logical(operator: '&&' | '||', items: IgExpr[], goal: Goal) {
    /** The value that settles the whole expression. */
    const settles = operator === '||';
    const last = items[items.length - 1];
    if (goal.kind === 'test') {
      goal.consumed = true;
      if (decided(items[0], settles)) return this.jump('Jump', settles ? goal.then : goal.otherwise);
      if (items.length === 2 && decided(items[0], !settles) && decided(items[1], !settles)) return this.jump('Jump', settles ? goal.otherwise : goal.then);
      for (const item of items.slice(0, -1)) {
        const on = label();
        if (settles) this.test(item, goal.then, on, 'else');
        else this.test(item, on, goal.otherwise, 'then');
        this.bind(on);
      }
      return this.test(last, goal.then, goal.otherwise, goal.next);
    }
    const end = label();
    for (const item of items.slice(0, -1)) {
      if (decided(item, settles)) {
        this.value(item);
        return this.bind(end);
      }
      if (!decided(item, !settles)) {
        const known = this.value(item);
        this.jump(`JumpIf${known ? '' : 'ToBoolean'}${settles ? 'True' : 'False'}`, end);
      }
    }
    this.value(last);
    this.bind(end);
  }
  private call(expr: Extract<IgExpr, { kind: 'call' }>) {
    this.at = { start: expr.start, end: expr.start + expr.callee.length };
    let slot = this.globals.get(expr.callee);
    this.scoped(() => {
      if (slot === undefined) {
        slot = (this.slot(2) as { value: number }).value;
        this.globals.set(expr.callee, slot);
      }
      this.latest ??= { statement: false };
      this.output('LdaGlobal', [this.constant(expr.callee), { kind: 'slot', value: slot }]);
    });
    const callee = this.keep();
    const first = this.next;
    for (const arg of expr.args) {
      this.value(arg);
      this.at = arg;
      this.keep();
    }
    this.expressionAt(expr);
    const count = expr.args.length;
    const reg: IgOperand = { kind: 'reg', reg: callee };
    if (count === 0) this.output('CallUndefinedReceiver0', [reg, this.slot(2)]);
    else if (count === 1) this.output('CallUndefinedReceiver1', [reg, { kind: 'reg', reg: first }, this.slot(2)]);
    else if (count === 2) this.output('CallUndefinedReceiver2', [reg, { kind: 'reg', reg: first }, { kind: 'reg', reg: first + 1 }, this.slot(2)]);
    else this.output('CallUndefinedReceiver', [reg, { kind: 'list', reg: first, count }, { kind: 'number', value: count }, this.slot(2)]);
  }
}

const operandValue = (operand: IgOperand) => (operand.kind === 'reg' || operand.kind === 'list' ? igOperandWord(operand.reg) : operand.value);
/** Works out bytes and offsets. A number that does not fit into one byte makes all operands wider. */
function encode(list: IgInstruction[]): IgInstruction[] {
  let offset = 0;
  for (const made of list) {
    const values = made.operands.map(operandValue);
    const width = made.operands.some((operand, index) => operand.kind === 'imm' && (values[index] < -0x8000 || values[index] > 0x7fff)) ? 4
      : made.operands.some((operand, index) => operand.kind === 'imm' && (values[index] < -0x80 || values[index] > 0x7f)) ? 2 : 1;
    const star = made.op === 'Star' && made.operands[0].kind === 'reg' && made.operands[0].reg >= 0 && made.operands[0].reg < SHORT_STARS;
    const spread = (value: number) => Array.from({ length: width }, (_, index) => (value >> (8 * index)) & 0xff);
    made.bytes = star ? [STAR0 - (made.operands[0] as { reg: number }).reg] : [...(width === 1 ? [] : [width === 2 ? 0 : 1]), IG_OPS[made.op][0], ...values.flatMap(spread)];
    made.offset = offset;
    offset += made.bytes.length;
  }
  for (const made of list) {
    if (made.target === undefined) continue;
    const distance = Math.abs((list[made.target]?.offset ?? offset) - made.offset);
    made.operands = [{ kind: 'number', value: distance }, ...made.operands.slice(1)];
    made.bytes[1] = distance;
  }
  return list;
}

export function ignitionCode(fn: IgFunction, options: IgOptions): IgCode {
  const code = new Generator(fn, options).generate();
  if (code.bytes > IG_LIMITS.code) {
    throw new CompileError({ stage: 'ignition', message: T('这一段的字节码超过 {#0} 字节，请缩小示例。', IG_LIMITS.code), start: fn.start, end: fn.end });
  }
  return code;
}
/** As V8 prints it: a0, r0, [0], and r1-r3 for registers in a row. */
export function igOperandText(operand: IgOperand): string {
  if (operand.kind === 'reg') return igRegister(operand.reg);
  if (operand.kind === 'list') return operand.count === 1 ? igRegister(operand.reg) : `${igRegister(operand.reg)}-${igRegister(operand.reg + operand.count - 1)}`;
  return `[${operand.value}]`;
}
export function igMnemonic(made: IgInstruction): string {
  if (made.bytes.length === 1 && made.op === 'Star') return `Star${(made.operands[0] as { reg: number }).reg}`;
  const wide = made.bytes[0] === 0 ? '.Wide' : made.bytes[0] === 1 ? '.ExtraWide' : '';
  // The number of registers in a row is a byte of its own, but V8 shows it only as r1-r3.
  const shown = made.operands.filter((_, index) => made.operands[index - 1]?.kind !== 'list');
  return [made.op + wide, shown.map(igOperandText).join(', ')].filter(Boolean).join(' ');
}
export const igAll = (program: IgProgram): IgFunction[] => [...program.functions, program.main];
