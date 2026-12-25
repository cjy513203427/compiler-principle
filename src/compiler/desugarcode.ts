import {
  boxed, cellsOf, newArray, SU_LIMITS, SU_MAIN, SU_MESSAGES, suArithmetic, SuStop, unboxed,
  type SuBox, type SuExpr, type SuFunction, type SuIterator, type SuOutcome, type SuStmt, type SuTarget, type SuType, type SuValue, type SuVar,
} from './sugarlang';
import { ARITHMETIC, COMPARE, javaCode, NEGATED, prefix, type Cond, type Item, type JavaInstr } from './javacode';

export { instrText, whyText, type JavaInstr as SuInstr, type JavaWhy as SuWhy } from './javacode';

// Writes bytecode for the rewritten tree of lab 61 and runs it. The generator follows javac's Gen: a walk over the tree
// that hands back the "items" of javacode.ts.

export interface SuMethod {
  name: string;
  params: SuVar[];
  result: SuType;
  code: JavaInstr[];
  bytes: number;
  locals: number;
  /** The variables that ever had a slot, in the order of their slots. */
  slots: { slot: number; name: string; made: boolean }[];
}
export type SuCode = Map<string, SuMethod>;

const descriptor = (type: SuType): string =>
  ({ int: 'I', boolean: 'Z', void: 'V', Integer: 'Ljava/lang/Integer;', 'int[]': '[I', 'Integer[]': '[Ljava/lang/Integer;', 'List<Integer>': 'Ljava/util/List;', Object: 'Ljava/lang/Object;', Iterator: 'Ljava/util/Iterator;', AssertionError: 'Ljava/lang/AssertionError;', null: 'Ljava/lang/Object;' })[type];

export function generateMethod(fn: SuFunction, source: string, fresh: boolean): SuMethod {
  const { state, merge, isAlive, resolvePending, wait, entry, resolveAt, emit, branch, newSlot: freeSlot, endScopes, onStack, nothing, constant, immediate, local, indexed, assigned, jumpYes, jumpNo, condition, always, never } = javaCode();
  const slots = new Map<SuVar, number>();
  const known: SuMethod['slots'] = [];
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;

  function newSlot(variable: SuVar) {
    const slot = freeSlot();
    slots.set(variable, slot);
    known.push({ slot, name: variable.name, made: !!variable.made });
    return slot;
  }

  /* ---- expressions: javac's Gen */

  const value = (expr: SuExpr) => generateExpr(expr).load();
  function test(expr: SuExpr): Cond {
    if (expr.constant === undefined && expr.kind === 'choose') {
      const first = test(expr.condition);
      if (always(first)) return wait(first.yes), test(expr.then);
      if (never(first)) return wait(first.no), test(expr.otherwise);
      const second = jumpNo(first);
      wait(first.yes);
      const then = test(expr.then);
      const no = jumpNo(then);
      wait(then.yes);
      const yes = branch('goto');
      wait(second);
      const otherwise = test(expr.otherwise);
      return condition(otherwise.op, merge(yes, otherwise.yes), merge(no, otherwise.no));
    }
    return generateExpr(expr).cond();
  }
  function calls(name: string, args: SuExpr[], params: SuType[], result: SuType): Item {
    for (const arg of args) value(arg);
    emit('invokestatic', 3, { callee: name, value: args.length, text: `${name}:(${params.map(descriptor).join('')})${descriptor(result)}` });
    return result === 'void' ? nothing : onStack;
  }
  function binary(operator: string, right: SuExpr, on: 'int' | 'boolean' | 'ref'): Item {
    if (on === 'ref') {
      if (right.kind === 'null') return condition(operator === '==' ? 'ifnull' : 'ifnonnull');
      value(right);
      return condition(`if_acmp${COMPARE[operator]}`);
    }
    if (operator in COMPARE) {
      if (right.constant === 0) return condition(`if${COMPARE[operator]}`);
      value(right);
      return condition(`if_icmp${COMPARE[operator]}`);
    }
    value(right);
    emit(ARITHMETIC[operator]);
    return onStack;
  }
  const newOf = (of: 'int' | 'Integer') => void (of === 'int' ? emit('newarray', 2, { text: 'int' }) : emit('anewarray', 3, { text: 'java/lang/Integer' }));
  const target = (expr: SuTarget) => generateExpr(expr);
  function generateExpr(expr: SuExpr): Item {
    if (!isAlive()) return onStack;
    if (expr.constant !== undefined) return immediate(expr.constant);
    switch (expr.kind) {
      case 'literal': return immediate(expr.value);
      case 'null': emit('aconst_null'); return onStack;
      case 'name': return local(expr.type, slots.get(expr.ref)!);
      case 'unary': {
        if (expr.operator === '!') {
          const inner = test(expr.operand);
          return condition(NEGATED[inner.op], inner.no, inner.yes);
        }
        value(expr.operand);
        emit('ineg');
        return onStack;
      }
      case 'step': {
        const place = target(expr.target);
        const change = expr.operator === '+' ? 1 : -1;
        place.duplicate();
        if (place.slot !== undefined) {
          if (!expr.prefix) place.load();
          emit('iinc', 3, { value: place.slot, second: change, why: 'iinc' });
          return expr.prefix ? place : onStack;
        }
        place.load();
        if (!expr.prefix) place.stash();
        constant(1);
        emit(expr.operator === '+' ? 'iadd' : 'isub');
        if (expr.prefix) return assigned(place);
        place.store!();
        return onStack;
      }
      case 'binary': {
        const { operator, left, right } = expr;
        if (operator === '&&') {
          const first = test(left);
          if (never(first)) return first;
          const no = jumpNo(first);
          wait(first.yes);
          const second = test(right);
          return condition(second.op, second.yes, merge(no, second.no));
        }
        if (operator === '||') {
          const first = test(left);
          if (always(first)) return first;
          const yes = jumpYes(first);
          wait(first.no);
          const second = test(right);
          return condition(second.op, merge(yes, second.yes), second.no);
        }
        value(left);
        return binary(operator, right, expr.on);
      }
      case 'choose': {
        const first = test(expr.condition);
        const otherwise = jumpNo(first);
        let done: JavaInstr[] = [];
        if (!never(first)) {
          wait(first.yes);
          value(expr.then);
          done = branch('goto');
        }
        if (otherwise.length) {
          wait(otherwise);
          value(expr.otherwise);
        }
        wait(done);
        return onStack;
      }
      case 'assign': {
        const place = target(expr.target);
        const { operator } = expr;
        if (!operator) {
          value(expr.value);
          return assigned(place);
        }
        const known = expr.value.constant;
        if ((operator === '+' || operator === '-') && place.slot !== undefined && known !== undefined) {
          const change = operator === '+' ? known : -known | 0;
          if (change >= -32768 && change <= 32767) {
            const wide = change < -128 || change > 127;
            emit(wide ? 'iinc_w' : 'iinc', wide ? 6 : 3, { value: place.slot, second: change, why: 'iinc' });
          } else {
            place.load();
            constant(change >= 0 ? change : -change | 0);
            emit(change >= 0 ? 'iadd' : 'isub');
            place.store!();
          }
          return place;
        }
        place.duplicate();
        place.load();
        binary(operator, expr.value, 'int');
        return assigned(place);
      }
      case 'index':
        value(expr.array);
        value(expr.index);
        return indexed(expr.type);
      case 'length':
        value(expr.array);
        emit('arraylength');
        return onStack;
      case 'call': return calls(expr.name, expr.args, expr.params, expr.type);
      case 'array':
        constant(expr.items.length);
        newOf(expr.of);
        expr.items.forEach((item, index) => {
          emit('dup');
          constant(index);
          value(item);
          indexed(expr.of).store!();
        });
        return onStack;
      case 'fresh':
        value(expr.size);
        newOf(expr.of);
        return onStack;
      case 'listof':
        for (const item of expr.items) value(item);
        emit('invokestatic', 3, { callee: 'List.of', value: expr.items.length, text: `java/util/List.of:(${descriptor('Object').repeat(expr.items.length)})${descriptor('List<Integer>')}` });
        return onStack;
      case 'method': {
        value(expr.object);
        for (const arg of expr.args) value(arg);
        const owner = expr.object.type === 'Iterator' ? 'Iterator' : 'List';
        const shape = { size: '()I', get: '(I)Ljava/lang/Object;', iterator: '()Ljava/util/Iterator;', hasNext: '()Z', next: '()Ljava/lang/Object;' }[expr.name];
        emit('invokeinterface', 5, { callee: `${owner}.${expr.name}`, value: expr.args.length + 1, text: `java/util/${owner}.${expr.name}:${shape}` });
        return onStack;
      }
      case 'box':
        if (fresh) {
          emit('new', 3, { text: 'java/lang/Integer' });
          emit('dup');
        }
        value(expr.value);
        if (fresh) emit('invokespecial', 3, { callee: 'Integer.<init>', value: 2, text: 'java/lang/Integer."<init>":(I)V' });
        else emit('invokestatic', 3, { callee: 'Integer.valueOf', value: 1, text: 'java/lang/Integer.valueOf:(I)Ljava/lang/Integer;' });
        return onStack;
      case 'unbox':
        value(expr.value);
        emit('invokevirtual', 3, { callee: 'Integer.intValue', value: 1, text: 'java/lang/Integer.intValue:()I' });
        return onStack;
      case 'cast':
        value(expr.value);
        emit('checkcast', 3, { text: 'java/lang/Integer' });
        return onStack;
      case 'let': {
        if (state.pending.length) resolvePending();
        const limit = state.next;
        statements(expr.defs);
        value(expr.value);
        endScopes(limit);
        return onStack;
      }
      case 'assertsoff':
        emit('getstatic', 3, { text: '$assertionsDisabled:Z' });
        return onStack;
    }
  }

  /* ---- statements */

  let exits: JavaInstr[] = [];
  let nexts: JavaInstr[] = [];
  function loop(expr: SuExpr | undefined, body: SuStmt, step: SuStmt[]) {
    const outer = [exits, nexts];
    [exits, nexts] = [[], []];
    const start = entry();
    const first = expr ? test(expr) : condition('goto');
    const done = jumpNo(first);
    wait(first.yes);
    statements([body]);
    wait(nexts);
    statements(step);
    resolveAt(branch('goto'), start);
    wait(done);
    wait(exits);
    [exits, nexts] = outer;
  }
  function statements(nodes: SuStmt[]) {
    for (const stmt of nodes) {
      if (!isAlive()) continue;
      state.line = lineOf(stmt.start);
      const limit = state.next;
      switch (stmt.kind) {
        case 'declare': {
          // A variable whose value is known while compiling needs no slot.
          if (stmt.variable.constant !== undefined) break;
          const slot = newSlot(stmt.variable);
          value(stmt.value);
          local(stmt.variable.type, slot).store!();
          break;
        }
        case 'run': {
          const { value: expr } = stmt;
          generateExpr(expr.kind === 'step' ? { ...expr, prefix: true } : expr).drop();
          break;
        }
        case 'block':
          statements(stmt.body);
          endScopes(limit);
          break;
        case 'if': {
          const first = test(stmt.condition);
          const otherwise = jumpNo(first);
          let done: JavaInstr[] = [];
          if (!never(first)) {
            wait(first.yes);
            statements([stmt.then]);
            done = branch('goto');
          }
          if (otherwise.length) {
            wait(otherwise);
            if (stmt.otherwise) statements([stmt.otherwise]);
          }
          wait(done);
          endScopes(limit);
          break;
        }
        case 'while': loop(stmt.condition, stmt.body, []); break;
        case 'for':
          statements(stmt.init);
          loop(stmt.condition, stmt.body, stmt.step);
          endScopes(limit);
          break;
        case 'break': exits = merge(exits, branch('goto')); break;
        case 'continue': nexts = merge(nexts, branch('goto')); break;
        case 'return':
          if (stmt.value) value(stmt.value);
          emit(stmt.value ? `${prefix(fn.result)}return` : 'return');
          break;
        case 'throw':
          emit('new', 3, { text: 'java/lang/AssertionError' });
          emit('dup');
          emit('invokespecial', 3, { callee: 'AssertionError.<init>', value: 1, text: 'java/lang/AssertionError."<init>":()V' });
          emit('athrow');
          break;
        default: throw new Error(`Not rewritten: ${stmt.kind}`);
      }
    }
  }

  fn.params.forEach(newSlot);
  statements(fn.body);
  if (isAlive()) emit('return');
  return { name: fn.name, params: fn.params, result: fn.result, code: state.code, bytes: state.cp, locals: state.locals, slots: known };
}

export function generate(functions: SuFunction[], source: string, fresh = false): SuCode {
  return new Map(functions.map((fn) => [fn.name, generateMethod(fn, source, fresh)]));
}
/* ----------------------------------------------------------------- machine */

export interface SuRunResult extends SuOutcome {
  /** Instructions carried out. */
  steps: number;
  /** Numbers turned into objects, and how many of these objects were really made. */
  boxed: number;
  allocated: number;
  line?: number;
}

export function runCode(methods: SuCode): SuRunResult {
  const result: SuRunResult = { output: [], steps: 0, boxed: 0, allocated: 0 };
  let turns = 0;
  let depth = 0;
  let line = 1;
  const turn = () => {
    if (++turns > SU_LIMITS.turns) throw new SuStop(SU_MESSAGES.turns(), undefined, true);
  };
  function execute(method: SuMethod, args: SuValue[]): SuValue {
    const slots = [...args];
    const stack: SuValue[] = [];
    const at = new Map(method.code.map((instr, index) => [instr.pc, index]));
    const pop = () => {
      if (!stack.length) throw new Error(`Empty stack in ${method.name}`);
      return stack.pop()!;
    };
    const number = () => pop() as number;
    for (let index = 0; ; index++) {
      const instr = method.code[index];
      const { op, value = 0 } = instr;
      line = instr.line;
      result.steps++;
      const jump = (yes: boolean) => {
        if (!yes) return;
        if (instr.target! <= instr.pc) turn();
        index = at.get(instr.target!)! - 1;
      };
      if (/^(?:iconst|bipush|sipush|ldc)/.test(op)) stack.push(value);
      else if (/^[ia]load/.test(op)) stack.push(slots[value]);
      else if (/^[ia]store/.test(op)) slots[value] = pop();
      else if (/^if_[ia]cmp/.test(op)) {
        const right = pop();
        const left = pop();
        const sign = Object.keys(COMPARE).find((key) => COMPARE[key] === op.slice(-2))!;
        jump(op[3] === 'a' ? (left === right) === (sign === '==') : !!suArithmetic(sign, left as number, right as number));
      } else if (op === 'ifnull' || op === 'ifnonnull') jump((pop() === null) === (op === 'ifnull'));
      else if (op.startsWith('if')) {
        const sign = Object.keys(COMPARE).find((key) => COMPARE[key] === op.slice(-2))!;
        jump(!!suArithmetic(sign, number(), 0));
      } else {
        switch (op) {
          case 'aconst_null': stack.push(null); break;
          case 'dup': stack.push(stack.at(-1)!); break;
          case 'dup2': stack.push(...stack.slice(-2)); break;
          case 'dup_x1': stack.splice(-2, 0, stack.at(-1)!); break;
          case 'dup_x2': stack.splice(-3, 0, stack.at(-1)!); break;
          case 'pop': pop(); break;
          case 'pop2': pop(); pop(); break;
          case 'iinc': case 'iinc_w': slots[value] = ((slots[value] as number) + instr.second!) | 0; break;
          case 'ineg': stack.push(-number() | 0); break;
          case 'iadd': case 'isub': case 'imul': case 'idiv': case 'irem': {
            const right = number();
            const left = number();
            const answer = suArithmetic(Object.keys(ARITHMETIC).find((key) => ARITHMETIC[key] === op)!, left, right);
            if (answer === undefined) throw new SuStop(SU_MESSAGES.zero());
            stack.push(answer);
            break;
          }
          case 'iaload': case 'aaload': {
            const place = number();
            stack.push(cellsOf(pop(), place)[place]);
            break;
          }
          case 'iastore': case 'aastore': {
            const item = pop();
            const place = number();
            cellsOf(pop(), place)[place] = item;
            break;
          }
          case 'arraylength': stack.push(cellsOf(pop()).length); break;
          case 'newarray': case 'anewarray': stack.push(newArray(op === 'newarray' ? 'int' : 'Integer', number())); break;
          case 'new':
            if (instr.text === 'java/lang/Integer') result.allocated++;
            stack.push({ box: 0 });
            break;
          case 'checkcast': break;
          case 'getstatic': stack.push(0); break;
          case 'goto': jump(true); break;
          case 'athrow': throw new SuStop(SU_MESSAGES.assertion());
          case 'return': return 0;
          case 'ireturn': case 'areturn': return pop();
          case 'invokestatic': case 'invokevirtual': case 'invokeinterface': case 'invokespecial': {
            const given = stack.splice(stack.length - value, value);
            const back = invoke(instr, given);
            if (back !== undefined) stack.push(back);
            break;
          }
          default: throw new Error(`Unknown instruction ${op}`);
        }
      }
    }
  }
  function invoke(instr: JavaInstr, given: SuValue[]): SuValue | undefined {
    const [first, second] = given;
    switch (instr.callee) {
      case 'print':
        if (result.output.length === SU_LIMITS.prints) throw new SuStop(SU_MESSAGES.prints(), undefined, true);
        result.output.push(instr.text!.includes('(Z)') ? String(!!first) : String(first));
        return undefined;
      case 'Integer.valueOf': {
        const box = boxed(first as number);
        result.boxed++;
        if (box !== boxed(first as number)) result.allocated++;
        return box;
      }
      case 'Integer.<init>':
        result.boxed++;
        (first as SuBox).box = second as number;
        return undefined;
      case 'AssertionError.<init>': return undefined;
      case 'Integer.intValue': return unboxed(first);
      case 'List.of':
        for (const item of given) if (item === null) throw new SuStop(SU_MESSAGES.nothing());
        return { of: 'Integer', cells: given, fixed: true };
      case 'List.size': return cellsOf(first).length;
      case 'List.get': return cellsOf(first, second as number)[second as number];
      case 'List.iterator': return { list: { of: 'Integer', cells: cellsOf(first) }, at: 0 };
      case 'Iterator.hasNext': return +((first as SuIterator).at < (first as SuIterator).list.cells.length);
      case 'Iterator.next': return (first as SuIterator).list.cells[(first as SuIterator).at++];
    }
    const method = methods.get(instr.callee!)!;
    turn();
    if (++depth > SU_LIMITS.depth) throw new SuStop(SU_MESSAGES.depth(), undefined, true);
    const back = execute(method, given);
    depth--;
    line = instr.line;
    return method.result === 'void' ? undefined : back;
  }
  try {
    execute(methods.get(SU_MAIN)!, []);
  } catch (error) {
    if (!(error instanceof SuStop)) throw error;
    result.error = error.message;
    result.line = line;
    if (error.limit) result.limited = true;
  }
  return result;
}

