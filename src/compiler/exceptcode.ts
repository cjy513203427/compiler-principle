import { T } from '../i18n';
import { ARITHMETIC, COMPARE, javaCode, NEGATED, type Cond, type Item, type JavaInstr } from './javacode';
import { calculate, EX_LIMITS, fail, isSub, type ExBlock, type ExCatch, type ExExpr, type ExMethod, type ExProgram, type ExStmt, type ExTry, type ExVar } from './exceptlang';

// Bytecode for lab 80 and a machine that runs it. Like javac's Gen, a try leaves no instruction behind: it becomes rows
// of the exception table, and the finally block is written again at every way out. The machine looks into the table
// only when something is thrown.

/** Which way out a copy of the finally block belongs to. */
export type ExWay = 'end' | 'catch' | 'any' | 'return' | 'break' | 'continue';
export interface ExCopy {
  /** Where the try stands in the source. */
  of: ExTry;
  way: ExWay;
  from: number;
  to: number;
  /** Inside another copy. */
  depth: number;
}
export interface ExRow {
  from: number;
  /** The first place that is no longer covered. */
  to: number;
  handler: number;
  /** Empty for a row that takes everything: a finally block. */
  type: string;
  of: ExTry;
  catch?: ExCatch;
}
export interface ExTryInfo {
  of: ExTry;
  from: number;
  to: number;
  /** Places inside that belong to a way out and are not covered: start, end, start, end, … */
  gaps: number[];
}
export interface ExCode {
  name: string;
  method: ExMethod;
  code: JavaInstr[];
  bytes: number;
  locals: number;
  table: ExRow[];
  /** Rows javac leaves out because they cover nothing, or only the first instruction of a handler. */
  dropped: ExRow[];
  copies: ExCopy[];
  tries: ExTryInfo[];
}

/** A truth value that javac's Lower knows: a constant, or a side of `&&` or `||` that decides alone. */
function settled(expr: ExExpr): number | undefined {
  if (expr.constant !== undefined || expr.kind !== 'binary' || (expr.operator !== '&&' && expr.operator !== '||')) return expr.constant;
  const left = settled(expr.left);
  return left === +(expr.operator === '&&') ? settled(expr.right) : left;
}

const letter: Record<string, string> = { int: 'I', boolean: 'Z', void: 'V', String: 'Ljava/lang/String;', 'String[]': '[Ljava/lang/String;' };

interface Env {
  outer?: Env;
  /** The loop, the try, or nothing for the method. */
  node?: ExStmt;
  gaps?: number[];
  finalize?: (way: ExWay) => void;
  exits: JavaInstr[];
  nexts: JavaInstr[];
}

export function generateBody(program: ExProgram, method: ExMethod): ExCode {
  const { source, classes } = program;
  const { state, merge, isAlive, wait, here, entry, resolveAt, emit, branch, newSlot, endScopes, onStack, nothing, constant, immediate, local, assigned, jumpYes, jumpNo, condition, always, never } = javaCode();
  const slots = new Map<ExVar, number>();
  const copies: ExCopy[] = [];
  const tries: ExTryInfo[] = [];
  const rows: ExRow[] = [];
  let depth = 0;
  let env: Env = { exits: [], nexts: [] };
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
  const full = (name: string) => (classes.get(name)!.at ? name : `java/lang/${name}`);

  /* ---- expressions */

  const value = (expr: ExExpr) => generate(expr).load();
  const test = (expr: ExExpr): Cond => generate(expr).cond();
  const place = (variable: ExVar) => local(variable.type, slots.get(variable)!);
  function complete(operator: string, right: ExExpr): Item {
    if (operator in COMPARE) {
      if (right.constant === 0) return condition(`if${COMPARE[operator]}`);
      value(right);
      return condition(`if_icmp${COMPARE[operator]}`);
    }
    value(right);
    emit(ARITHMETIC[operator]);
    return onStack;
  }
  function generate(expr: ExExpr): Item {
    if (!isAlive()) return onStack;
    if (expr.constant !== undefined) return immediate(expr.constant);
    switch (expr.kind) {
      case 'literal': return immediate(expr.value);
      case 'text': emit('ldc', 2, { text: `String ${expr.text}`, callee: 'text' }); return onStack;
      case 'name': return place(expr.ref);
      case 'new':
        emit('new', 3, { text: `class ${full(expr.type)}`, callee: expr.type });
        emit('dup');
        emit('invokespecial', 3, { callee: '<init>', value: 1, text: `${full(expr.type)}."<init>":()V` });
        return onStack;
      case 'print': {
        const { value: given } = expr;
        emit('getstatic', 3, { text: 'java/lang/System.out:Ljava/io/PrintStream;', callee: 'out' });
        value(given);
        emit('invokevirtual', 3, { callee: `println ${given.type}`, value: 2, text: `java/io/PrintStream.println:(${letter[given.type]})V` });
        return nothing;
      }
      case 'call':
        expr.args.forEach(value);
        emit('invokestatic', 3, { callee: expr.name, value: expr.args.length, text: `${expr.name}:(${expr.method.params.map((param) => letter[param.type]).join('')})${letter[expr.type]}` });
        return expr.type === 'void' ? nothing : onStack;
      case 'not': {
        const inner = test(expr.operand);
        return condition(NEGATED[inner.op], inner.no, inner.yes);
      }
      case 'minus': value(expr.operand); emit('ineg'); return onStack;
      case 'step': {
        const target = place(expr.target);
        if (!expr.prefix) target.load();
        emit('iinc', 3, { value: target.slot, second: expr.operator === '+' ? 1 : -1, why: 'iinc' });
        return expr.prefix ? target : onStack;
      }
      case 'assign': {
        const target = place(expr.target);
        const { operator } = expr;
        if (!operator) {
          value(expr.value);
          return assigned(target);
        }
        const known = expr.value.constant;
        if ((operator === '+' || operator === '-') && known !== undefined) {
          const change = operator === '+' ? known : -known | 0;
          if (change >= -32768 && change <= 32767) {
            const wide = change < -128 || change > 127;
            emit(wide ? 'iinc_w' : 'iinc', wide ? 6 : 3, { value: target.slot, second: change, why: 'iinc' });
          } else {
            target.load();
            constant(change >= 0 ? change : -change | 0);
            emit(change >= 0 ? 'iadd' : 'isub');
            target.store!();
          }
          return target;
        }
        target.load();
        complete(operator, expr.value);
        return assigned(target);
      }
      case 'binary': {
        const { operator, left, right } = expr;
        if (operator === '&&' || operator === '||') {
          // A side that is known while compiling leaves no jump behind.
          const both = operator === '&&';
          const known = settled(left);
          if (known !== undefined) return known === +both ? generate(right) : immediate(known);
          const first = test(left);
          if (both ? never(first) : always(first)) return first;
          const out = both ? jumpNo(first) : jumpYes(first);
          wait(both ? first.yes : first.no);
          const second = test(right);
          return both ? condition(second.op, second.yes, merge(out, second.no)) : condition(second.op, merge(out, second.yes), second.no);
        }
        value(left);
        return complete(operator, right);
      }
    }
  }

  /* ---- ways out: javac's unwind and its gaps */

  const finish = (at: Env, way: ExWay) => { if (isAlive()) at.finalize?.(way); };
  /** Writes the finally blocks between here and `target`. */
  function unwind(target: Env, way: ExWay) {
    for (let at = env; ; at = at.outer!) {
      finish(at, way);
      if (at === target) return;
    }
  }
  const closeGap = (at: Env) => { if (at.gaps && at.gaps.length % 2 === 1) at.gaps.push(here()); };
  function closeGaps(target: Env) {
    for (let at = env; ; at = at.outer!) {
      closeGap(at);
      if (at === target) return;
    }
  }
  function loopEnv() {
    let at = env;
    while (at.node?.kind !== 'while') at = at.outer!;
    return at;
  }
  const root = env;
  const hasFinally = () => {
    for (let at: Env | undefined = env; at; at = at.outer) if (at.node?.kind === 'try' && at.node.last) return true;
    return false;
  };

  /* ---- statements */

  function within<R>(inner: Env, work: () => R): R {
    const before = env;
    env = inner;
    const result = work();
    env = before;
    return result;
  }
  function attempt(stmt: ExTry) {
    const { body, catches, last } = stmt;
    if (!body.body.length) return last?.body.length ? statement(last) : undefined;
    if (!catches.length && !last!.body.length) return statement(body);
    const outside = env;
    const gaps: number[] = [];
    const info: ExTryInfo = { of: stmt, from: 0, to: 0, gaps: [] };
    const mine: Env = {
      outer: outside, node: stmt, gaps, exits: [], nexts: [],
      finalize(way) {
        gaps.push(here());
        if (!last) return;
        const copy: ExCopy = { of: stmt, way, from: state.cp, to: 0, depth: depth++ };
        copies.push(copy);
        within(outside, () => statement(last));
        copy.to = state.cp;
        depth--;
      },
    };
    const limit = state.next;
    const from = here();
    within(mine, () => statement(body));
    const to = here();
    const inside = [...gaps];
    Object.assign(info, { from, to, gaps: inside });
    tries.push(info);
    finish(mine, 'end');
    let done = branch(from === to ? 'dontgoto' : 'goto');
    closeGap(mine);
    if (from !== to) {
      catches.forEach((one, number) => {
        entry();
        const handler = state.cp;
        let start = from;
        for (const end of [...inside.keys()].filter((key) => key % 2 === 0)) {
          for (const choice of one.choices) rows.push({ from: start, to: inside[end], handler, type: choice.text, of: stmt, catch: one });
          start = inside[end + 1];
        }
        if (start < to) for (const choice of one.choices) rows.push({ from: start, to, handler, type: choice.text, of: stmt, catch: one });
        state.line = lineOf(one.start);
        const scope = state.next;
        slots.set(one.variable, newSlot());
        place(one.variable).store!();
        within(mine, () => statement(one.body));
        endScopes(scope);
        finish(mine, 'catch');
        if (last || number < catches.length - 1) done = merge(done, branch('goto'));
        closeGap(mine);
      });
      if (last) {
        // Whatever is left: keep the exception, run the finally block, throw it again.
        state.next = state.locals;
        entry();
        const handler = state.cp;
        let start = from;
        while (gaps.length) {
          rows.push({ from: start, to: gaps.shift()!, handler, type: '', of: stmt });
          start = gaps.shift()!;
        }
        state.line = lineOf(last.start);
        const saved = local('Throwable', newSlot());
        saved.store!();
        finish(mine, 'any');
        here();
        state.line = lineOf(last.close);
        saved.load();
        rows.push({ from: start, to: gaps.shift()!, handler, type: '', of: stmt });
        emit('athrow');
        state.alive = false;
      }
    }
    wait(done);
    endScopes(limit);
  }
  function statement(stmt: ExStmt | ExBlock): void {
    if (!isAlive()) return;
    if (state.code.length > EX_LIMITS.instructions) fail(stmt, T('生成的指令太多，最多 {#0} 条。finally 每多一条出去的路就要多写一份，嵌套时会成倍增加。', EX_LIMITS.instructions));
    state.line = lineOf(stmt.start);
    const limit = state.next;
    switch (stmt.kind) {
      case 'block':
        for (const one of stmt.body) statement(one);
        endScopes(limit);
        break;
      case 'declare':
        slots.set(stmt.variable, newSlot());
        value(stmt.value);
        place(stmt.variable).store!();
        break;
      case 'run': generate(stmt.value.kind === 'step' ? { ...stmt.value, prefix: true } : stmt.value).drop(); break;
      case 'if': {
        const known = settled(stmt.condition);
        if (known !== undefined) {
          const taken = known ? stmt.then : stmt.otherwise;
          if (taken) statement(taken);
          break;
        }
        const first = test(stmt.condition);
        const otherwise = jumpNo(first);
        let done: JavaInstr[] = [];
        if (!never(first)) {
          wait(first.yes);
          statement(stmt.then);
          done = branch('goto');
        }
        if (otherwise.length) {
          wait(otherwise);
          if (stmt.otherwise) statement(stmt.otherwise);
        }
        wait(done);
        endScopes(limit);
        break;
      }
      case 'while': {
        const loop: Env = { outer: env, node: stmt, exits: [], nexts: [] };
        const start = entry();
        const first = test(stmt.condition);
        const done = jumpNo(first);
        wait(first.yes);
        within(loop, () => statement(stmt.body));
        wait(loop.nexts);
        resolveAt(branch('goto'), start);
        wait(done);
        wait(loop.exits);
        break;
      }
      case 'break': case 'continue': {
        const target = loopEnv();
        unwind(target, stmt.kind);
        const jump = branch('goto');
        if (stmt.kind === 'break') target.exits = merge(target.exits, jump);
        else target.nexts = merge(target.nexts, jump);
        closeGaps(target);
        break;
      }
      case 'return': {
        const { line } = state;
        let result: Item | undefined;
        if (stmt.value) {
          value(stmt.value);
          if (hasFinally()) {
            result = local(method.result, newSlot());
            result.store!();
          }
        }
        unwind(root, 'return');
        state.line = line;
        result?.load();
        emit(stmt.value ? 'ireturn' : 'return');
        closeGaps(root);
        endScopes(limit);
        break;
      }
      case 'throw': value(stmt.value); emit('athrow'); break;
      case 'try': attempt(stmt); break;
    }
  }

  for (const param of method.params) slots.set(param, newSlot());
  for (const stmt of method.body.body) statement(stmt);
  if (isAlive()) {
    state.line = lineOf(method.body.close);
    emit('return');
  }
  const handlers = new Set(rows.map((row) => row.handler));
  const idle = (row: ExRow) => row.from === row.to || (row.from === row.to - 1 && handlers.has(row.from));
  return { name: method.name, method, code: state.code, bytes: state.cp, locals: state.locals, table: rows.filter((row) => !idle(row)), dropped: rows.filter(idle), copies, tries };
}

export type ExCodeMap = Map<string, ExCode>;
export const generateProgram = (program: ExProgram): ExCodeMap => new Map([...program.methods.values()].map((method) => [method.name, generateBody(program, method)]));

/* ----------------------------------------------------------------- machine */

export interface Thrown {
  id: number;
  type: string;
  /** The calls that were open when the object was made: innermost first. */
  trace: { method: string; line: number }[];
}
type Cell = number | string | Thrown;
export interface ExLookup {
  method: string;
  /** The instruction that threw, or the call through which the exception came. */
  pc: number;
  /** The rows looked at, in order. The last one may fit. */
  rows: { index: number; covers: boolean; fits: boolean }[];
  found?: number;
}
export type ExRunEvent = {
  output: number;
  /** Open calls, outermost first, each with the instruction it stands at. */
  calls: { method: string; pc: number }[];
  steps: number;
} & (
  | { kind: 'throw'; thrown: Thrown; why: 'throw' | 'again' | 'zero' }
  | { kind: 'lookup'; thrown: Thrown; lookup: ExLookup }
  | { kind: 'copy'; copy: ExCopy; method: string }
  | { kind: 'uncaught'; thrown: Thrown }
  | { kind: 'done' }
);
export interface ExRun {
  events: ExRunEvent[];
  output: string[];
  uncaught?: Thrown;
  /** Stopped by a limit of the page. */
  limit?: string;
  steps: number;
  calls: number;
  /** How often a try was entered, exceptions made and thrown, rows compared, calls given up. */
  entered: number;
  made: number;
  thrown: number;
  rows: number;
  unwound: number;
  /** Calls through which an exception came or which returned: each needs a check if errors are return values. */
  returned: number;
}
interface Frame {
  body: ExCode;
  index: number;
  slots: Cell[];
  stack: Cell[];
  last: number;
}

export function runProgram(program: ExProgram, bodies: ExCodeMap): ExRun {
  const run: ExRun = { events: [], output: [], steps: 0, calls: 0, entered: 0, made: 0, thrown: 0, rows: 0, unwound: 0, returned: 0 };
  const places = new Map([...bodies.values()].map((body) => [body, new Map(body.code.map((instr, index) => [instr.pc, index]))]));
  const frames: Frame[] = [];
  const top = () => frames[frames.length - 1];
  const at = (frame: Frame) => frame.body.code[Math.min(frame.index, frame.body.code.length - 1)];
  const make = (type: string): Thrown => ({ id: ++run.made, type, trace: frames.map((frame) => ({ method: frame.body.name, line: at(frame).line })).reverse() });
  type Note = ExRunEvent extends infer E ? (E extends ExRunEvent ? Omit<E, 'output' | 'calls' | 'steps'> : never) : never;
  const note = (event: Note) => {
    if (run.events.length < EX_LIMITS.frames) run.events.push({ ...event, output: run.output.length, steps: run.steps, calls: frames.map((frame) => ({ method: frame.body.name, pc: at(frame).pc })) } as ExRunEvent);
  };
  const enter = (body: ExCode, args: Cell[]) => void frames.push({ body, index: 0, slots: args, stack: [], last: -1 });
  const inside = (info: ExTryInfo, pc: number) => {
    if (pc < info.from || pc >= info.to) return false;
    for (let gap = 0; gap < info.gaps.length; gap += 2) if (pc >= info.gaps[gap] && pc < info.gaps[gap + 1]) return false;
    return true;
  };
  const seen = new Set<Thrown>();
  /** Looks for a row in the topmost call; if there is none, the call is given up and the search goes on in the caller. */
  function raise(thrown: Thrown, zero = false) {
    run.thrown++;
    note({ kind: 'throw', thrown, why: zero ? 'zero' : seen.has(thrown) ? 'again' : 'throw' });
    seen.add(thrown);
    while (frames.length) {
      const frame = top();
      const { pc } = at(frame);
      const lookup: ExLookup = { method: frame.body.name, pc, rows: [] };
      for (const [index, row] of frame.body.table.entries()) {
        const covers = pc >= row.from && pc < row.to;
        const fits = covers && (!row.type || isSub(program.classes, thrown.type, row.type));
        run.rows++;
        lookup.rows.push({ index, covers, fits });
        if (fits) {
          lookup.found = index;
          break;
        }
      }
      note({ kind: 'lookup', thrown, lookup });
      if (lookup.found !== undefined) {
        frame.stack = [thrown];
        frame.last = pc;
        frame.index = places.get(frame.body)!.get(frame.body.table[lookup.found].handler)!;
        return;
      }
      frames.pop();
      run.unwound++;
      if (frames.length) run.returned++;
    }
    run.uncaught = thrown;
    note({ kind: 'uncaught', thrown });
  }
  enter(bodies.get('main')!, ['']);
  while (frames.length) {
    const frame = top();
    const instr = frame.body.code[frame.index];
    const { op, value = 0, pc } = instr;
    const { stack, slots } = frame;
    if (++run.steps > EX_LIMITS.steps) {
      run.limit = T('已经执行 {#0} 条指令，先停在这里。', EX_LIMITS.steps);
      break;
    }
    for (const info of frame.body.tries) if (info.from === pc && info.to > info.from && !inside(info, frame.last)) run.entered++;
    for (const copy of frame.body.copies) if (copy.from === pc && copy.to > copy.from && !(frame.last >= copy.from && frame.last < copy.to)) note({ kind: 'copy', copy, method: frame.body.name });
    frame.last = pc;
    const pop = () => {
      if (!stack.length) throw new Error(`Empty stack in ${frame.body.name}`);
      return stack.pop()!;
    };
    const number = () => pop() as number;
    const next = () => void frame.index++;
    const jump = (yes: boolean) => {
      frame.index = yes ? places.get(frame.body)!.get(instr.target!)! : frame.index + 1;
    };
    const sign = () => Object.keys(COMPARE).find((key) => COMPARE[key] === op.slice(-2))!;
    if (/^[ia]load/.test(op)) stack.push(slots[value]), next();
    else if (/^[ia]store/.test(op)) slots[value] = pop(), next();
    else if (op.startsWith('if_icmp')) {
      const right = number();
      jump(!!calculate(sign(), number(), right));
    } else if (op.startsWith('if')) jump(!!calculate(sign(), number(), 0));
    else if (/^(?:iconst|bipush|sipush|ldc)/.test(op)) stack.push(instr.callee === 'text' ? instr.text!.slice(7) : value), next();
    else {
      switch (op) {
        case 'dup': stack.push(stack.at(-1)!); next(); break;
        case 'pop': pop(); next(); break;
        case 'iinc': case 'iinc_w': slots[value] = ((slots[value] as number) + instr.second!) | 0; next(); break;
        case 'ineg': stack.push(-number() | 0); next(); break;
        case 'iadd': case 'isub': case 'imul': case 'idiv': case 'irem': {
          const right = number();
          const answer = calculate(Object.keys(ARITHMETIC).find((key) => ARITHMETIC[key] === op)!, number(), right);
          if (answer === undefined) raise(make('ArithmeticException'), true);
          else stack.push(answer), next();
          break;
        }
        case 'goto': jump(true); break;
        case 'getstatic': stack.push(''); next(); break;
        case 'new': stack.push(make(instr.callee!)); next(); break;
        case 'invokespecial': pop(); next(); break;
        case 'invokevirtual': {
          const given = pop();
          pop();
          if (run.output.length === EX_LIMITS.prints) {
            run.limit = T('已经输出 {#0} 行，先停在这里。', EX_LIMITS.prints);
            break;
          }
          run.output.push(instr.callee === 'println boolean' ? String(!!given) : String(given));
          next();
          break;
        }
        case 'invokestatic': {
          const args = value ? stack.splice(-value) : [];
          if (frames.length === EX_LIMITS.calls) {
            run.limit = T('调用已经嵌套 {#0} 层，先停在这里。', EX_LIMITS.calls);
            break;
          }
          run.calls++;
          enter(bodies.get(instr.callee!)!, args);
          break;
        }
        case 'ireturn': case 'return': {
          const answer = op === 'ireturn' ? pop() : undefined;
          frames.pop();
          if (!frames.length) break;
          run.returned++;
          if (answer !== undefined) top().stack.push(answer);
          top().index++;
          break;
        }
        case 'athrow': raise(pop() as Thrown); break;
        default: throw new Error(`Unknown instruction ${op}`);
      }
    }
    if (run.limit) break;
  }
  if (!run.uncaught && !run.limit) note({ kind: 'done' });
  return run;
}
