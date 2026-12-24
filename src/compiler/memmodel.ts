import { T, sentences } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { MM_LIMITS, parseMemory, type MmArithmetic, type MmCompare, type MmCondition, type MmExpr, type MmProgram, type MmSpan, type MmStmt, type MmThread } from './memlang';

// Runs a few threads in every possible order on three machines and collects every result.
//   one at a time   each read and write reaches memory at once and in the order of the program
//   x86             a store waits in the thread's own first-in first-out buffer (total store order)
//   ARM             reads and writes may take effect out of order unless something orders them (ARMv8, multi-copy atomic)
// The barriers follow the conservative placement in the JSR-133 cookbook.

/* ---------------------------------------------------------------- compiling */

export type MmNeed = 'LoadLoad' | 'LoadStore' | 'StoreStore' | 'StoreLoad';
export type MmValue = { kind: 'literal'; value: number } | { kind: 'local'; name: string } | { kind: 'binary'; operator: MmArithmetic; left: MmValue; right: MmValue };
export type MmOp = MmSpan & (
  | { kind: 'load'; local: string; field: string }
  | { kind: 'store'; field: string; value: MmValue }
  | { kind: 'set'; local: string; value: MmValue }
  /** Goes on with the next line when the comparison holds, otherwise to `to`. */
  | { kind: 'branch'; operator: MmCompare; left: MmValue; right: MmValue; to: number }
  | { kind: 'jump'; to: number }
  | { kind: 'cas'; local: string; field: string; expected: MmValue; next: MmValue }
  | { kind: 'lock'; lock: string }
  | { kind: 'unlock'; lock: string }
  | { kind: 'fence'; needs: MmNeed[] }
);
export interface MmCode { name: string; ops: MmOp[]; span: MmSpan }
const NEEDS: MmNeed[] = ['LoadLoad', 'LoadStore', 'StoreStore', 'StoreLoad'];

class Compiler {
  readonly ops: MmOp[] = [];
  private temporaries = 0;
  /** The line that is about to be written can be jumped to, so a barrier before it must not be merged with one behind it. */
  private target = 0;
  private held: string[] = [];
  constructor(private readonly program: MmProgram) {}

  private volatile(field: string) { return this.program.fields.find((item) => item.name === field)!.volatile; }
  private temporary() { return `t${++this.temporaries}`; }
  private fence(span: MmSpan, needs: MmNeed[]) {
    const last = this.ops[this.ops.length - 1];
    if (last?.kind === 'fence' && this.target !== this.ops.length) last.needs = NEEDS.filter((need) => last.needs.includes(need) || needs.includes(need));
    else this.ops.push({ kind: 'fence', needs, start: span.start, end: span.end });
  }
  private load(field: string, span: MmSpan, local: string) {
    this.ops.push({ kind: 'load', local, field, start: span.start, end: span.end });
    if (this.volatile(field)) this.fence(span, ['LoadLoad', 'LoadStore']);
  }
  private value(expr: MmExpr): MmValue {
    if (expr.kind === 'literal') return { kind: 'literal', value: expr.value };
    if (expr.kind === 'local') return { kind: 'local', name: expr.name };
    if (expr.kind === 'field') { const local = this.temporary(); this.load(expr.name, expr, local); return { kind: 'local', name: local }; }
    const left = this.value(expr.left);
    return { kind: 'binary', operator: expr.operator, left, right: this.value(expr.right) };
  }
  private swap(condition: MmCondition & { kind: 'cas' }): string {
    const [expected, next, local] = [this.value(condition.expected), this.value(condition.next), this.temporary()];
    this.fence(condition, ['LoadStore', 'StoreStore']);
    this.ops.push({ kind: 'cas', local, field: condition.field, expected, next, start: condition.start, end: condition.end });
    this.fence(condition, NEEDS);
    return local;
  }
  /** Writes the test and returns the branch, whose target is filled in later. */
  private test(condition: MmCondition): MmOp & { kind: 'branch' } {
    const span = { start: condition.start, end: condition.end };
    const parts = condition.kind === 'compare'
      ? { left: this.value(condition.left), right: this.value(condition.right), operator: condition.operator }
      : { left: { kind: 'local' as const, name: this.swap(condition) }, right: { kind: 'literal' as const, value: 1 }, operator: condition.negated ? '!=' as const : '==' as const };
    const branch = { kind: 'branch' as const, ...parts, to: 0, ...span };
    this.ops.push(branch);
    return branch;
  }
  list(statements: MmStmt[]) { statements.forEach((statement) => this.statement(statement)); }
  private statement(statement: MmStmt) {
    const span = { start: statement.start, end: statement.end };
    switch (statement.kind) {
      case 'set':
        if (statement.value.kind === 'field') this.load(statement.value.name, span, statement.local);
        else { const value = this.value(statement.value); this.ops.push({ kind: 'set', local: statement.local, value, ...span }); }
        break;
      case 'store': {
        const value = this.value(statement.value);
        const ordered = this.volatile(statement.field);
        if (ordered) this.fence(span, ['LoadStore', 'StoreStore']);
        this.ops.push({ kind: 'store', field: statement.field, value, ...span });
        if (ordered) this.fence(span, ['StoreLoad']);
        break;
      }
      case 'cas': this.swap(statement.condition); break;
      case 'if': {
        const branch = this.test(statement.condition);
        this.list(statement.then);
        if (statement.otherwise.length) {
          const jump = { kind: 'jump' as const, to: 0, start: statement.condition.start, end: statement.condition.end };
          this.ops.push(jump);
          branch.to = this.target = this.ops.length;
          this.list(statement.otherwise);
          jump.to = this.target = this.ops.length;
        } else branch.to = this.target = this.ops.length;
        break;
      }
      case 'while': {
        const top = this.target = this.ops.length;
        const branch = this.test(statement.condition);
        this.list(statement.body);
        this.ops.push({ kind: 'jump', to: top, start: statement.condition.start, end: statement.condition.end });
        branch.to = this.target = this.ops.length;
        break;
      }
      case 'synchronized': {
        // Taking a lock that is already held only counts; nothing reaches memory.
        const again = this.held.includes(statement.lock);
        const enter = { start: statement.start, end: statement.start + 'synchronized'.length };
        this.held.push(statement.lock);
        if (!again) { this.ops.push({ kind: 'lock', lock: statement.lock, ...enter }); this.fence(enter, ['LoadLoad', 'LoadStore']); }
        this.list(statement.body);
        this.held.pop();
        const leave = { start: statement.end - 1, end: statement.end };
        if (!again) { this.fence(leave, ['LoadStore', 'StoreStore']); this.ops.push({ kind: 'unlock', lock: statement.lock, ...leave }); this.fence(leave, ['StoreLoad']); }
        break;
      }
    }
  }
}
export function mmCompile(program: MmProgram, thread: MmThread): MmCode {
  const compiler = new Compiler(program);
  compiler.list(thread.body);
  if (compiler.ops.length > MM_LIMITS.operations) throw new CompileError({ stage: 'memmodel', message: T('线程 {#0} 编译出来超过 {#1} 行，请缩小示例。', thread.name, MM_LIMITS.operations), start: thread.start, end: thread.end });
  return { name: thread.name, ops: compiler.ops, span: { start: thread.start, end: thread.end } };
}

/** The instruction for a barrier; undefined when the processor needs none. */
export function mmInstruction(ops: MmOp[], index: number, processor: 'x86' | 'arm'): string | undefined {
  const op = ops[index];
  if (op.kind !== 'fence') return undefined;
  if (processor === 'x86') {
    // cmpxchg with a lock prefix already empties the store buffer.
    const before = ops[index - 1]?.kind;
    return op.needs.includes('StoreLoad') && before !== 'cas' && before !== 'lock' ? 'mfence' : undefined;
  }
  if (op.needs.includes('StoreLoad')) return 'dmb ish';
  const loads = op.needs.some((need) => need.startsWith('Load'));
  return loads && op.needs.includes('StoreStore') ? 'dmb ish' : loads ? 'dmb ishld' : 'dmb ishst';
}

/* ----------------------------------------------------------------- machines */

export type MmWayId = 'turns' | 'x86' | 'x86-barriers' | 'arm' | 'arm-barriers';
export const MM_WAYS: { id: MmWayId; label: () => string; machine: 'turns' | 'x86' | 'arm'; barriers: boolean }[] = [
  { id: 'turns', label: () => T('轮流执行'), machine: 'turns', barriers: false },
  { id: 'x86', label: () => T('x86，不加屏障'), machine: 'x86', barriers: false },
  { id: 'x86-barriers', label: () => T('x86，加屏障'), machine: 'x86', barriers: true },
  { id: 'arm', label: () => T('ARM，不加屏障'), machine: 'arm', barriers: false },
  { id: 'arm-barriers', label: () => T('ARM，加屏障'), machine: 'arm', barriers: true },
];

export interface MmEvent {
  thread: number;
  op: number;
  kind: 'load' | 'store' | 'buffer' | 'flush' | 'swap' | 'refuse' | 'lock' | 'unlock';
  cell: string;
  value: number;
  /** A read that was answered by the thread's own store before that store reached memory. */
  own?: boolean;
  /** Lines further up in the program that have not taken effect yet. */
  over: number[];
}
/** What the threads look like between two events. */
export interface MmMoment {
  memory: Record<string, number>;
  threads: { at: number; /** Undefined until the thread has given the variable a value. */ locals: Record<string, number | undefined>; buffer: { cell: string; value: number }[]; done: number[]; ended: boolean }[];
}
export interface MmOutcome { values: number[]; /** The threads can no longer all come to an end. */ stuck: boolean; text: string; events: MmEvent[]; moments: MmMoment[] }
export interface MmRace { field: string; threads: [number, number]; ops: [number, number] }
export interface MmRun { id: MmWayId; states: number; limited: boolean; outcomes: MmOutcome[]; races: MmRace[]; /** Complete orders of the events, when no loop makes them endless. */ orders?: bigint }

/** Marks for the lines a thread has started ahead of the oldest one that is unfinished: a finished line has a value. */
type Mark = { done?: number; guess?: boolean };
interface ThreadState { pc: number; locals: (number | undefined)[]; buffer: [number, number][]; marks: Mark[] }
interface State { memory: number[]; threads: ThreadState[] }
interface Step { event: MmEvent; next: State }

const calculate = (operator: MmArithmetic, left: number, right: number) => (operator === '+' ? left + right : operator === '-' ? left - right : Math.imul(left, right)) | 0;
const compare = (operator: MmCompare, left: number, right: number) => (operator === '<' ? left < right : operator === '<=' ? left <= right : operator === '>' ? left > right : operator === '>=' ? left >= right : operator === '==' ? left === right : left !== right);

class Machine {
  private readonly cells: string[];
  private readonly names: string[][];
  constructor(private readonly program: MmProgram, private readonly codes: MmCode[], private readonly machine: 'turns' | 'x86' | 'arm', private readonly barriers: boolean) {
    const locks = new Set(codes.flatMap((code) => code.ops.flatMap((op) => (op.kind === 'lock' ? [op.lock] : []))));
    this.cells = [...program.fields.map((field) => field.name), ...[...locks].map((lock) => `lock ${lock}`)];
    this.names = codes.map((code, index) => [...new Set([...program.threads[index].locals, ...code.ops.flatMap((op) => ('local' in op ? [op.local] : []))])]);
  }
  private cell(name: string) { return this.cells.indexOf(name); }
  private evaluate(thread: number, value: MmValue, locals: (number | undefined)[]): number | undefined {
    if (value.kind === 'literal') return value.value;
    if (value.kind === 'local') return locals[this.names[thread].indexOf(value.name)];
    const [left, right] = [this.evaluate(thread, value.left, locals), this.evaluate(thread, value.right, locals)];
    return left === undefined || right === undefined ? undefined : calculate(value.operator, left, right);
  }
  start(): State | undefined {
    const threads = this.codes.map((_, index) => this.settle(index, { pc: 0, locals: this.names[index].map(() => undefined), buffer: [], marks: [] }));
    return threads.every((item) => item) ? { memory: this.cells.map((name) => this.program.fields.find((field) => field.name === name)?.value ?? 0), threads: threads as ThreadState[] } : undefined;
  }

  /** Runs everything at the front that touches no memory. Undefined: the thread had gone ahead on a wrong guess. */
  private settle(thread: number, from: ThreadState): ThreadState | undefined {
    const { ops } = this.codes[thread];
    const state = { ...from, locals: [...from.locals], marks: [...from.marks] };
    const set = (name: string, value: number) => { state.locals[this.names[thread].indexOf(name)] = value; };
    for (let turns = 0; turns < 400; turns++) {
      const op = ops[state.pc];
      if (!op) break;
      if (op.kind === 'set') { set(op.local, this.evaluate(thread, op.value, state.locals)!); state.pc++; }
      else if (op.kind === 'jump') state.pc = op.to;
      else if (op.kind === 'branch') {
        const holds = compare(op.operator, this.evaluate(thread, op.left, state.locals)!, this.evaluate(thread, op.right, state.locals)!);
        const mark = state.marks.shift();
        if (mark && mark.guess !== holds) return undefined;
        state.pc = holds ? state.pc + 1 : op.to;
      } else if (op.kind === 'fence') {
        if (this.machine === 'x86' && this.barriers && op.needs.includes('StoreLoad') && state.buffer.length) break;
        state.pc++;
      } else {
        const mark = state.marks[0];
        if (mark?.done === undefined) break;
        if (op.kind === 'load' || op.kind === 'cas') set(op.local, mark.done);
        state.marks.shift();
        state.pc++;
      }
    }
    while (state.marks.length && state.marks[state.marks.length - 1].done === undefined) state.marks.pop();
    return state.marks.length && !this.sound(thread, state) ? undefined : state;
  }

  /** What a thread that works out of order can do next. */
  private ahead(thread: number, state: ThreadState, memory: number[], found: (cell: number, marks: Mark[], position: number, op: number, over: number[], own: boolean) => void): boolean {
    const { ops } = this.codes[thread];
    interface Path { pc: number; locals: (number | undefined)[]; marks: Mark[]; reads: Set<number>; writes: Map<number, number | undefined>; loads: boolean; stores: boolean; unsure: boolean; open: number[]; turns: number }
    let sound = true;
    const walk = (path: Path) => {
      for (;;) {
        const op = ops[path.pc];
        if (!op || path.marks.length > MM_LIMITS.window || ++path.turns > 400) return;
        const mark: Mark | undefined = state.marks[path.marks.length];
        const put = (name: string, value: number | undefined) => { path.locals[this.names[thread].indexOf(name)] = value; };
        if (op.kind === 'set') { put(op.local, this.evaluate(thread, op.value, path.locals)); path.pc++; continue; }
        if (op.kind === 'jump') { path.pc = op.to; continue; }
        if (op.kind === 'fence') {
          if (this.barriers) {
            // dmb ishld waits for the reads before it, dmb ishst for the writes, dmb ish for both.
            const instruction = mmInstruction(ops, path.pc, 'arm');
            const waiting = instruction === 'dmb ishld' ? path.reads.size > 0 : instruction === 'dmb ishst' ? path.writes.size > 0 : path.reads.size + path.writes.size > 0;
            if (waiting) { path.stores = true; if (instruction !== 'dmb ishst') path.loads = true; }
          }
          path.pc++;
          continue;
        }
        if (op.kind === 'branch') {
          const [left, right] = [this.evaluate(thread, op.left, path.locals), this.evaluate(thread, op.right, path.locals)];
          const known = left === undefined || right === undefined ? undefined : compare(op.operator, left, right);
          if (known !== undefined && mark && mark.guess !== known) { sound = false; return; }
          const follow = (holds: boolean): Path => ({ ...path, pc: holds ? path.pc + 1 : op.to, locals: [...path.locals], marks: [...path.marks, { guess: holds }], reads: new Set(path.reads), writes: new Map(path.writes), unsure: path.unsure || known === undefined, open: [...path.open] });
          if (known !== undefined || mark) { path = follow(known ?? mark!.guess!); continue; }
          walk(follow(true));
          path = follow(false);
          continue;
        }
        const cell = this.cell(op.kind === 'lock' || op.kind === 'unlock' ? `lock ${op.lock}` : op.field);
        if (mark?.done !== undefined) {
          if (op.kind === 'load' || op.kind === 'cas') put(op.local, mark.done);
          path.marks.push(mark);
          path.pc++;
          continue;
        }
        const offer = (value: number, own = false) => found(cell, [...path.marks, { done: value }, ...state.marks.slice(path.marks.length + 1)], path.marks.length, path.pc, path.open, own);
        const free = !path.reads.has(cell) && !path.writes.has(cell);
        if (op.kind === 'load') {
          if (!path.loads && !path.reads.has(cell)) {
            if (!path.writes.has(cell)) offer(memory[cell]);
            else if (path.writes.get(cell) !== undefined) offer(path.writes.get(cell)!, true);
          }
          put(op.local, undefined);
          path.reads.add(cell);
        } else if (op.kind === 'store' || op.kind === 'unlock') {
          const value = op.kind === 'unlock' ? 0 : this.evaluate(thread, op.value, path.locals);
          if (!path.stores && !path.unsure && free && value !== undefined) offer(value);
          path.writes.set(cell, value);
        } else {
          const [expected, next] = op.kind === 'cas' ? [this.evaluate(thread, op.expected, path.locals), this.evaluate(thread, op.next, path.locals)] : [0, 1];
          if (!path.stores && !path.loads && !path.unsure && free && expected !== undefined && next !== undefined && (op.kind === 'cas' || memory[cell] === 0)) offer(memory[cell] === expected ? 1 : 0);
          if (op.kind === 'cas') put(op.local, undefined);
          else path.unsure = true;
          path.reads.add(cell);
          path.writes.set(cell, undefined);
        }
        path.open.push(path.pc);
        path.marks.push({});
        path.pc++;
      }
    };
    walk({ pc: state.pc, locals: [...state.locals], marks: [], reads: new Set(), writes: new Map(), loads: false, stores: false, unsure: false, open: [], turns: 0 });
    return sound;
  }
  private sound(thread: number, state: ThreadState) { return this.ahead(thread, state, this.cells.map(() => 0), () => {}); }

  steps(state: State): Step[] {
    const steps: Step[] = [];
    this.codes.forEach(({ ops }, thread) => {
      const mine = state.threads[thread];
      const go = (event: Omit<MmEvent, 'thread' | 'over'> & { over?: number[] }, memory: number[], next: ThreadState) => {
        const settled = this.settle(thread, next);
        if (settled) steps.push({ event: { thread, over: [], ...event }, next: { memory, threads: state.threads.map((item, index) => (index === thread ? settled : item)) } });
      };
      const written = (cell: number, value: number) => state.memory.map((old, index) => (index === cell ? value : old));
      if (this.machine === 'arm') {
        const seen = new Set<string>();
        this.ahead(thread, mine, state.memory, (cell, marks, position, index, over, own) => {
          const op = ops[index];
          const key = JSON.stringify(marks);
          if (seen.has(key)) return;
          seen.add(key);
          const result = marks[position].done!;
          const value = op.kind === 'cas' ? (result ? this.evaluate(thread, op.next, this.localsAt(thread, mine, marks.slice(0, position)))! : state.memory[cell]) : op.kind === 'lock' ? 1 : result;
          const kind = op.kind === 'cas' ? (result ? 'swap' : 'refuse') : op.kind as 'load' | 'store' | 'lock' | 'unlock';
          go({ op: index, kind, cell: this.cells[cell], value, own: own || undefined, over: [...over] }, kind === 'load' || kind === 'refuse' ? state.memory : written(cell, value), { ...mine, marks });
        });
        return;
      }
      if (mine.buffer.length) {
        const [[cell, value], ...rest] = mine.buffer;
        go({ op: -1, kind: 'flush', cell: this.cells[cell], value }, written(cell, value), { ...mine, buffer: rest });
      }
      const op = ops[mine.pc];
      if (!op || op.kind === 'fence' || op.kind === 'set' || op.kind === 'jump' || op.kind === 'branch') return;
      const cell = this.cell(op.kind === 'lock' || op.kind === 'unlock' ? `lock ${op.lock}` : op.field);
      const name = this.cells[cell];
      const finish = (done: number): ThreadState => ({ ...mine, marks: [{ done }] });
      if (op.kind === 'load') {
        const own = mine.buffer.filter(([target]) => target === cell).pop();
        go({ op: mine.pc, kind: 'load', cell: name, value: own ? own[1] : state.memory[cell], own: own ? true : undefined }, state.memory, finish(own ? own[1] : state.memory[cell]));
      } else if (op.kind === 'store' || op.kind === 'unlock') {
        const value = op.kind === 'unlock' ? 0 : this.evaluate(thread, op.value, mine.locals)!;
        if (this.machine === 'turns') go({ op: mine.pc, kind: op.kind, cell: name, value }, written(cell, value), finish(0));
        else go({ op: mine.pc, kind: 'buffer', cell: name, value }, state.memory, { ...finish(0), buffer: [...mine.buffer, [cell, value]] });
      } else if (!mine.buffer.length) {
        if (op.kind === 'lock') { if (state.memory[cell] === 0) go({ op: mine.pc, kind: 'lock', cell: name, value: 1 }, written(cell, 1), finish(1)); return; }
        const same = state.memory[cell] === this.evaluate(thread, op.expected, mine.locals);
        const value = same ? this.evaluate(thread, op.next, mine.locals)! : state.memory[cell];
        go({ op: mine.pc, kind: same ? 'swap' : 'refuse', cell: name, value }, same ? written(cell, value) : state.memory, finish(same ? 1 : 0));
      }
    });
    return steps;
  }
  /** The locals once the marked lines are done, as far as they are known. */
  private localsAt(thread: number, state: ThreadState, marks: Mark[]) {
    const { ops } = this.codes[thread];
    const locals = [...state.locals];
    let { pc } = state;
    for (let index = 0; index < marks.length;) {
      const op = ops[pc];
      const put = (name: string, value: number | undefined) => { locals[this.names[thread].indexOf(name)] = value; };
      if (op.kind === 'set') { put(op.local, this.evaluate(thread, op.value, locals)); pc++; continue; }
      if (op.kind === 'jump') { pc = op.to; continue; }
      if (op.kind === 'fence') { pc++; continue; }
      const mark = marks[index++];
      if (op.kind === 'branch') { pc = mark.guess ? pc + 1 : op.to; continue; }
      if (op.kind === 'load' || op.kind === 'cas') put(op.local, mark.done);
      pc++;
    }
    for (let op = ops[pc]; op.kind === 'set' || op.kind === 'jump' || op.kind === 'fence'; op = ops[pc]) {
      if (op.kind === 'set') locals[this.names[thread].indexOf(op.local)] = this.evaluate(thread, op.value, locals);
      pc = op.kind === 'jump' ? op.to : pc + 1;
    }
    return locals;
  }
  ended(state: State) { return state.threads.every((thread, index) => thread.pc >= this.codes[index].ops.length && !thread.buffer.length); }
  /** No thread is ahead on a guess, so nothing in this state can still be taken back. */
  certain(state: State) { return state.threads.every((thread) => thread.marks.every((mark) => mark.guess === undefined)); }
  values(state: State): number[] {
    return this.program.prints.map((name) => {
      const thread = this.program.threads.findIndex((item) => item.locals.includes(name));
      return thread < 0 ? state.memory[this.cell(name)] : state.threads[thread].locals[this.names[thread].indexOf(name)] ?? 0;
    });
  }
  moment(state: State): MmMoment {
    return {
      memory: Object.fromEntries(this.cells.map((name, index) => [name, state.memory[index]])),
      threads: state.threads.map((thread, index) => ({
        at: thread.pc, ended: thread.pc >= this.codes[index].ops.length,
        locals: Object.fromEntries(this.names[index].map((name, slot) => [name, thread.locals[slot]])),
        buffer: thread.buffer.map(([cell, value]) => ({ cell: this.cells[cell], value })),
        done: this.doneAhead(index, thread),
      })),
    };
  }
  /** Lines behind the oldest unfinished one that have taken effect already. */
  private doneAhead(thread: number, state: ThreadState): number[] {
    const { ops } = this.codes[thread];
    const done: number[] = [];
    let { pc } = state;
    for (let index = 0; index < state.marks.length;) {
      const op = ops[pc];
      if (op.kind === 'jump') { pc = op.to; continue; }
      if (op.kind === 'set' || op.kind === 'fence') { pc++; continue; }
      const mark = state.marks[index++];
      if (op.kind === 'branch') { pc = mark.guess ? pc + 1 : op.to; continue; }
      if (mark.done !== undefined) done.push(pc);
      pc++;
    }
    return done;
  }
  /** Two threads about to touch the same plain field, one of them to write it. */
  races(state: State): MmRace[] {
    const next = state.threads.map((thread, index) => ({ index, at: thread.pc, op: this.codes[index].ops[thread.pc] }));
    return next.flatMap((left, position) => next.slice(position + 1).flatMap((right) => {
      const [a, b] = [left.op, right.op];
      if (!a || !b || (a.kind !== 'load' && a.kind !== 'store') || (b.kind !== 'load' && b.kind !== 'store') || a.field !== b.field || (a.kind === 'load' && b.kind === 'load')) return [];
      return this.program.fields.find((field) => field.name === a.field)!.volatile ? [] : [{ field: a.field, threads: [left.index, right.index] as [number, number], ops: [left.at, right.at] as [number, number] }];
    }));
  }
}

interface Found { state: State; from: number; event?: MmEvent; next: number[] }
export function mmExplore(program: MmProgram, codes: MmCode[], id: MmWayId): MmRun {
  const way = MM_WAYS.find((item) => item.id === id)!;
  const machine = new Machine(program, codes, way.machine, way.barriers);
  const found: Found[] = [{ state: machine.start()!, from: -1, next: [] }];
  const known = new Map([[JSON.stringify(found[0].state), 0]]);
  let limited = false;
  const races: MmRace[] = [];
  for (let index = 0; index < found.length; index++) {
    const { state } = found[index];
    if (id === 'turns') for (const race of machine.races(state)) if (!races.some((item) => item.field === race.field && item.ops.join() === race.ops.join() && item.threads.join() === race.threads.join())) races.push(race);
    for (const { event, next } of machine.steps(state)) {
      const key = JSON.stringify(next);
      let at = known.get(key);
      if (at === undefined) {
        if (found.length >= MM_LIMITS.states) { limited = true; continue; }
        at = found.length;
        known.set(key, at);
        found.push({ state: next, from: index, event, next: [] });
      }
      found[index].next.push(at);
    }
  }
  const ends = found.flatMap((item, index) => (machine.ended(item.state) ? [index] : []));
  const trace = (index: number) => {
    const path: Found[] = [];
    for (let at = index; at >= 0; at = found[at].from) path.unshift(found[at]);
    return { events: path.slice(1).map((item) => item.event!), moments: path.map((item) => machine.moment(item.state)) };
  };
  const outcomes = new Map<string, MmOutcome>();
  for (const index of ends) {
    const values = machine.values(found[index].state);
    if (!outcomes.has(values.join())) outcomes.set(values.join(), { values, stuck: false, text: program.prints.map((name, slot) => `${name} = ${mmNumber(values[slot])}`).join(', '), ...trace(index) });
  }
  const sorted = [...outcomes.values()].sort((a, b) => a.values.map((value, slot) => value - b.values[slot]).find((value) => value) ?? 0);
  if (!limited) {
    // Everything from which an end can be reached, found backwards from the ends.
    const back: number[][] = found.map(() => []);
    found.forEach((item, index) => item.next.forEach((to) => back[to].push(index)));
    const good = new Set(ends);
    for (const at of good) for (const from of back[at]) good.add(from);
    const stuck = found.findIndex((item, index) => !good.has(index) && machine.certain(item.state));
    if (stuck >= 0) sorted.push({ values: [], stuck: true, text: T('有线程永远停不下来'), ...trace(stuck) });
  }
  return { id, states: found.length, limited, outcomes: sorted, races, orders: id === 'turns' && !limited ? orders(found) : undefined };
}
export const mmNumber = (value: number) => `${value}`.replace('-', '−');
/** Paths from the first state to an end; undefined when there is a cycle. */
function orders(found: Found[]): bigint | undefined {
  const count = new Map<number, bigint>();
  const open = new Set<number>();
  // An explicit stack: long programs would be too deep for recursion.
  const stack: { at: number; index: number }[] = [{ at: 0, index: 0 }];
  open.add(0);
  while (stack.length) {
    const top = stack[stack.length - 1];
    const { next } = found[top.at];
    if (top.index < next.length) {
      const to = next[top.index++];
      if (open.has(to)) return undefined;
      if (!count.has(to)) { open.add(to); stack.push({ at: to, index: 0 }); }
      continue;
    }
    count.set(top.at, next.length ? next.reduce((sum, to) => sum + count.get(to)!, 0n) : 1n);
    open.delete(top.at);
    stack.pop();
  }
  return count.get(0);
}

/** Results when the threads run one after another, each from start to end, in every order. */
function mmSerial(program: MmProgram, codes: MmCode[]): Set<string> {
  const machine = new Machine(program, codes, 'turns', false);
  const found = new Set<string>();
  const run = (state: State, left: number[]) => {
    if (!left.length) { found.add(machine.values(state).join()); return; }
    for (const thread of left) {
      let now = state;
      for (let turns = 0; turns < 400 && now.threads[thread].pc < codes[thread].ops.length; turns++) {
        const step = machine.steps(now).find((item) => item.event.thread === thread);
        if (!step) break;
        now = step.next;
      }
      if (now.threads[thread].pc >= codes[thread].ops.length) run(now, left.filter((item) => item !== thread));
    }
  };
  run(machine.start()!, codes.map((_, index) => index));
  return found;
}

/* ------------------------------------------------------------------- texts */

export const mmValue = (value: MmValue, inner = false): string =>
  value.kind === 'literal' ? mmNumber(value.value) : value.kind === 'local' ? value.name
    : `${inner ? '(' : ''}${mmValue(value.left, true)} ${value.operator.replace('-', '−').replace('*', '×')} ${mmValue(value.right, true)}${inner ? ')' : ''}`;
export const mmCellName = (cell: string) => (cell.startsWith('lock ') ? T('锁 {#0}', cell.slice(5)) : cell);
export function mmText(op: MmOp): string {
  switch (op.kind) {
    case 'load': return `${op.local} = ${op.field}`;
    case 'store': return `${op.field} = ${mmValue(op.value)}`;
    case 'set': return `${op.local} = ${mmValue(op.value)}`;
    case 'branch': return T('如果 {#0} 不成立，转到第 {#1} 行', `${mmValue(op.left)} ${op.operator} ${mmValue(op.right)}`, op.to + 1);
    case 'jump': return T('转到第 {#0} 行', op.to + 1);
    case 'cas': return `${op.local} = ${op.field}.compareAndSet(${mmValue(op.expected)}, ${mmValue(op.next)})`;
    case 'lock': return T('拿锁 {#0}', op.lock);
    case 'unlock': return T('放锁 {#0}', op.lock);
    case 'fence': return op.needs.join(' + ');
  }
}
export const mmTouches = (op: MmOp): string =>
  op.kind === 'load' ? T('读') : op.kind === 'store' || op.kind === 'unlock' ? T('写') : op.kind === 'cas' || op.kind === 'lock' ? T('读和写，一步做完') : op.kind === 'fence' ? T('屏障') : '—';
const listed = (items: (string | number)[]) => items.join(T('、'));

export function mmEventText(codes: MmCode[], { thread, op, kind, cell, value, own, over }: MmEvent): string {
  const [who, where, what] = [codes[thread].name, mmCellName(cell), mmNumber(value)];
  const early = over.length ? [T('排在前面的 {#0} 还没有做。', listed(over.map((index) => mmText(codes[thread].ops[index]))))] : [];
  switch (kind) {
    case 'load': return sentences([own ? T('{#0} 读 {#1}：自己刚才那次写还没有进内存，直接拿它的值 {#2}。', who, where, what) : T('{#0} 读 {#1}，读到 {#2}。', who, where, what), ...early]);
    case 'store': return sentences([T('{#0} 把 {#1} 写进 {#2}，所有线程都看得到了。', who, what, where), ...early]);
    case 'buffer': return codes[thread].ops[op].kind === 'unlock' ? T('{#0} 放开{#1}，这次写先进自己的写缓冲。', who, where) : T('{#0} 写 {#1} = {#2}，先放进自己的写缓冲，别的线程还看不到。', who, where, what);
    case 'flush': return T('{#0} 的写缓冲把 {#1} = {#2} 写进内存，所有线程都看得到了。', who, where, what);
    case 'swap': return sentences([T('{#0} 的 compareAndSet 成功：{#1} 正是想要的旧值，一步换成 {#2}。', who, where, what), ...early]);
    case 'refuse': return sentences([T('{#0} 的 compareAndSet 失败：{#1} 现在是 {#2}，没有写。', who, where, what), ...early]);
    case 'lock': return sentences([T('{#0} 拿到{#1}。', who, where), ...early]);
    case 'unlock': return sentences([T('{#0} 放开{#1}。', who, where), ...early]);
  }
}

/* ---------------------------------------------------------------- analysis */

export const MM_SHOWN = { events: 24 };
export type MmFrame = { message: string } & (
  | { kind: 'code'; thread: number }
  | { kind: 'turns' }
  | { kind: 'replay'; way: MmWayId; outcome: MmOutcome; event?: MmEvent; moment: MmMoment }
  | { kind: 'complete' }
);
export interface MmAnalysis {
  program: MmProgram;
  codes: MmCode[];
  runs: MmRun[];
  /** Results that need no two threads to overlap. */
  serial: Set<string>;
  /** Which result the replay shows, and on which machine. */
  shown: { way: MmWayId; outcome: MmOutcome };
  frames: MmFrame[];
}
export type MmResult = { ok: true; analysis: MmAnalysis } | { ok: false; issue: Diagnostic };
export const mmKey = (outcome: MmOutcome) => (outcome.stuck ? 'stuck' : outcome.values.join());
/** Results of `run` that taking turns cannot give. */
export const mmExtra = (runs: MmRun[], run: MmRun) => run.outcomes.filter((outcome) => !runs[0].outcomes.some((item) => mmKey(item) === mmKey(outcome)));
export const mmBarriers = (code: MmCode, processor: 'x86' | 'arm') => code.ops.filter((_, index) => mmInstruction(code.ops, index, processor)).length;

function codeMessage(program: MmProgram, code: MmCode): string {
  const fences = code.ops.filter((op) => op.kind === 'fence').length;
  const split = code.ops.find((op) => op.kind === 'store' && code.ops.some((other) => other.kind === 'load' && other.field === op.field && other.start >= op.start && other.end <= op.end));
  return sentences([
    T('线程 {#0} 编译成 {#1} 行，会碰到共享内存的有 {#2} 行。', code.name, code.ops.length, code.ops.filter((op) => ['load', 'store', 'cas', 'lock', 'unlock'].includes(op.kind)).length),
    ...(split ? [T('“{#0}”看上去是一步，其实是先读、再算、再写。', program.source.slice(split.start, split.end))] : []),
    fences ? T('volatile 和锁的前后要加屏障，一共 {#0} 处：x86 上真正要多执行的指令有 {#1} 条，ARM 上有 {#2} 条。', fences, mmBarriers(code, 'x86'), mmBarriers(code, 'arm')) : T('没有 volatile，也没有锁，编译器不用加屏障。'),
  ]);
}
function turnsMessage(run: MmRun, serial: Set<string>, codes: MmCode[]): string {
  const beyond = run.outcomes.filter((outcome) => !outcome.stuck && !serial.has(mmKey(outcome)));
  return sentences([
    T('先看最规矩的情况：线程轮流执行，每次一个线程走一步，写进去的值所有线程马上看得到。'),
    run.limited ? T('状态超过 {#0} 个，已停止，下面的结果不完整。', MM_LIMITS.states)
      : run.orders === undefined ? T('有循环，先后顺序数不完；不同的状态有 {#0} 个，结果有 {#1} 种。', run.states, run.outcomes.length)
        : T('一共 {#0} 种先后顺序，结果有 {#1} 种。', `${run.orders}`, run.outcomes.length),
    ...(beyond.length ? [T('线程一个接一个跑完，得不到 {#0}：这样的结果要靠中途插队。', listed(beyond.map((outcome) => outcome.text)))] : []),
    run.races.length ? T('有数据竞争：{#0}。两个线程可以同时碰这样的普通字段，其中至少一个在写。', listed([...new Set(run.races.map((race) => race.field))]))
      : codes.length > 1 ? T('没有数据竞争。') : '',
  ].filter((text) => text));
}
function choose(runs: MmRun[], serial: Set<string>): MmAnalysis['shown'] {
  const run = (id: MmWayId) => runs.find((item) => item.id === id)!;
  const shortest = (id: MmWayId, list: MmOutcome[]) => (list.length ? { way: id, outcome: list.reduce((best, item) => (item.events.length < best.events.length ? item : best)) } : undefined);
  return shortest('x86', mmExtra(runs, run('x86'))) ?? shortest('arm', mmExtra(runs, run('arm')))
    ?? shortest('turns', runs[0].outcomes.filter((outcome) => outcome.stuck || !serial.has(mmKey(outcome))))
    ?? { way: 'turns', outcome: runs[0].outcomes[0] };
}
function finalMessage(runs: MmRun[]): string {
  const [turns, x86, x86Fenced, arm, armFenced] = runs;
  if (runs.some((run) => run.limited)) return T('有的情况状态超过 {#0} 个，没有走完，下面的结果不完整。', MM_LIMITS.states);
  const extra = (run: MmRun) => mmExtra(runs, run).length;
  return sentences([
    T('轮流执行有 {#0} 种结果。', turns.outcomes.length),
    extra(x86) || extra(arm) ? T('不加屏障，x86 上多出 {#0} 种，ARM 上多出 {#1} 种。', extra(x86), extra(arm)) : T('不加屏障，x86 和 ARM 上也没有多出别的结果。'),
    ...(extra(x86) || extra(arm) ? [extra(x86Fenced) || extra(armFenced) ? T('加上屏障，还是多出 {#0} 种和 {#1} 种：屏障只管 volatile 和锁，管不了普通字段之间的竞争。', extra(x86Fenced), extra(armFenced)) : T('加上屏障，就和轮流执行一样了。')] : []),
  ]);
}

export function analyzeMemory(source: string): MmResult {
  try {
    const program = parseMemory(source);
    const codes = program.threads.map((thread) => mmCompile(program, thread));
    const plain = codes.every((code) => code.ops.every((op) => op.kind !== 'fence'));
    const runs: MmRun[] = [];
    // Without a barrier in the program, the two runs of one machine are the same.
    for (const { id, barriers } of MM_WAYS) runs.push(plain && barriers ? { ...runs[runs.length - 1], id } : mmExplore(program, codes, id));
    const serial = mmSerial(program, codes);
    const shown = runs[0].outcomes.length ? choose(runs, serial) : undefined;
    const label = (id: MmWayId) => MM_WAYS.find((item) => item.id === id)!.label();
    const { outcome, way } = shown ?? { outcome: { values: [], stuck: true, text: '', events: [], moments: [] }, way: 'turns' as const };
    const frames: MmFrame[] = [
      ...codes.map((code, thread): MmFrame => ({ kind: 'code', thread, message: codeMessage(program, code) })),
      { kind: 'turns', message: turnsMessage(runs[0], serial, codes) },
      ...outcome.moments.slice(0, MM_SHOWN.events + 1).map((moment, index): MmFrame => ({
        kind: 'replay', way, outcome, moment, event: outcome.events[index - 1],
        message: index ? sentences([
          mmEventText(codes, outcome.events[index - 1]),
          ...(index === outcome.events.length ? [outcome.stuck ? T('从这里起，不管哪个线程先走，都到不了结尾。') : T('所有线程都结束了：{#0}。', outcome.text)]
            : index === MM_SHOWN.events ? [T('后面还有 {#0} 步，不一一列出。', outcome.events.length - index)] : []),
        ]) : T('下面重放最短的一种走法，情况是“{#0}”，结果是 {#1}。', label(way), outcome.text),
      })),
      { kind: 'complete', message: finalMessage(runs) },
    ];
    return { ok: true, analysis: { program, codes, runs, serial, shown: { way, outcome }, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
