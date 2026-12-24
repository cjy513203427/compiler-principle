import { T } from '../i18n';
import {
  boxed, cellsOf, isRef, newArray, SU_LIMITS, SU_MAIN, SU_MESSAGES, suArithmetic, SuStop, unboxed,
  type SuBox, type SuExpr, type SuFunction, type SuIterator, type SuOutcome, type SuStmt, type SuTarget, type SuType, type SuValue, type SuVar,
} from './sugarlang';

// Writes bytecode for the rewritten tree of lab 61 and runs it. The generator follows javac's Gen, Items and Code:
// a walk over the tree that hands back "items", which only become instructions when they are loaded or stored, and
// jumps that wait in chains until the place they go to is known.

/** Why this instruction and no other, where there was a choice. */
export type SuWhy = 'iconst' | 'bipush' | 'sipush' | 'ldc' | 'slot' | 'far-slot' | 'iinc' | 'dup2' | 'stash' | 'zero' | 'null' | 'condition';
export interface SuInstr {
  pc: number;
  op: string;
  /** A number behind the instruction: a constant, a slot, the size of a call. */
  value?: number;
  second?: number;
  /** What `javap` shows behind the instruction. */
  text?: string;
  target?: number;
  size: number;
  line: number;
  why?: SuWhy;
  /** The function called. */
  callee?: string;
}
export interface SuMethod {
  name: string;
  params: SuVar[];
  result: SuType;
  code: SuInstr[];
  bytes: number;
  locals: number;
  /** The variables that ever had a slot, in the order of their slots. */
  slots: { slot: number; name: string; made: boolean }[];
}
export type SuCode = Map<string, SuMethod>;

const NEGATED: Record<string, string> = {
  goto: 'dontgoto', dontgoto: 'goto', ifeq: 'ifne', ifne: 'ifeq', iflt: 'ifge', ifge: 'iflt', ifgt: 'ifle', ifle: 'ifgt', ifnull: 'ifnonnull', ifnonnull: 'ifnull',
  if_icmpeq: 'if_icmpne', if_icmpne: 'if_icmpeq', if_icmplt: 'if_icmpge', if_icmpge: 'if_icmplt', if_icmpgt: 'if_icmple', if_icmple: 'if_icmpgt', if_acmpeq: 'if_acmpne', if_acmpne: 'if_acmpeq',
};
const COMPARE: Record<string, string> = { '==': 'eq', '!=': 'ne', '<': 'lt', '>=': 'ge', '>': 'gt', '<=': 'le' };
const ARITHMETIC: Record<string, string> = { '+': 'iadd', '-': 'isub', '*': 'imul', '/': 'idiv', '%': 'irem' };
const descriptor = (type: SuType): string =>
  ({ int: 'I', boolean: 'Z', void: 'V', Integer: 'Ljava/lang/Integer;', 'int[]': '[I', 'Integer[]': '[Ljava/lang/Integer;', 'List<Integer>': 'Ljava/util/List;', Object: 'Ljava/lang/Object;', Iterator: 'Ljava/util/Iterator;', AssertionError: 'Ljava/lang/AssertionError;', null: 'Ljava/lang/Object;' })[type];

/** Something that can still become a value on the stack. */
interface Item {
  load(): void;
  drop(): void;
  duplicate(): void;
  /** Puts a copy of the value on top below whatever this item keeps on the stack. */
  stash(): void;
  store?(): void;
  slot?: number;
  cond(): Cond;
}
interface Cond extends Item {
  op: string;
  yes: SuInstr[];
  no: SuInstr[];
}

export function generateMethod(fn: SuFunction, source: string, fresh: boolean): SuMethod {
  let code: SuInstr[] = [];
  let cp = 0;
  let alive = true;
  let fixed = false;
  let pending: SuInstr[] = [];
  let line = 1;
  let nextSlot = 0;
  let locals = 0;
  const slots = new Map<SuVar, number>();
  const known: SuMethod['slots'] = [];
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;

  /* ---- the buffer: javac's Code */

  const merge = (a: SuInstr[], b: SuInstr[]) => [...a, ...b].sort((x, y) => y.pc - x.pc);
  const isAlive = () => alive || pending.length > 0;
  function resolvePending() {
    const chain = pending;
    pending = [];
    resolveAt(chain, cp);
  }
  const wait = (chain: SuInstr[]) => { pending = merge(chain, pending); };
  /** The next instruction may be jumped to from anywhere, so nothing before it may be taken back. */
  function here() {
    if (pending.length) resolvePending();
    fixed = true;
    return cp;
  }
  function resolveAt(chain: SuInstr[], target: number) {
    chain.forEach((jump, index) => {
      if (target >= cp) target = cp;
      else {
        const there = code.find((instr) => instr.pc === target)!;
        if (there.op === 'goto') target = there.target ?? target;
      }
      if (jump.op === 'goto' && jump.pc + 3 === target && target === cp && !fixed) {
        // A jump to the very next instruction is taken back.
        code.pop();
        cp -= 3;
        target -= 3;
        if (index === chain.length - 1) {
          alive = true;
          return;
        }
      } else jump.target = target;
      fixed = true;
      if (cp === target) alive = true;
    });
  }
  function emit(op: string, size = 1, more: Partial<SuInstr> = {}): SuInstr | undefined {
    if (pending.length) resolvePending();
    if (!alive) return undefined;
    const instr: SuInstr = { pc: cp, op, size, line, ...more };
    code.push(instr);
    cp += size;
    if (op === 'return' || op === 'ireturn' || op === 'areturn' || op === 'athrow') alive = false;
    return instr;
  }
  function branch(op: string, why?: SuWhy): SuInstr[] {
    let chain: SuInstr[] = [];
    if (op === 'goto') {
      chain = pending;
      pending = [];
    }
    if (op !== 'dontgoto' && isAlive()) {
      const jump = emit(op, 3, { why })!;
      chain = merge([jump], chain);
      fixed = false;
      if (op === 'goto') alive = false;
    }
    return chain;
  }
  function newSlot(variable: SuVar) {
    if (pending.length) resolvePending();
    const slot = nextSlot++;
    locals = Math.max(locals, nextSlot);
    slots.set(variable, slot);
    known.push({ slot, name: variable.name, made: !!variable.made });
    return slot;
  }
  function endScopes(first: number) {
    const before = nextSlot;
    nextSlot = first;
    if (before > first) here();
  }

  /* ---- items */

  const prefix = (type: SuType) => (isRef(type) ? 'a' : 'i');
  const onStack: Item = { load() {}, drop: () => void emit('pop'), duplicate: () => void emit('dup'), stash: () => void emit('dup_x1'), cond: () => condition('ifne') };
  const nothing: Item = { ...onStack, drop() {} };
  function constant(value: number) {
    if (value >= -1 && value <= 5) emit(`iconst_${value === -1 ? 'm1' : value}`, 1, { value, why: 'iconst' });
    else if (value >= -128 && value <= 127) emit('bipush', 2, { value, why: 'bipush' });
    else if (value >= -32768 && value <= 32767) emit('sipush', 3, { value, why: 'sipush' });
    else emit('ldc', 2, { value, text: `int ${value}`, why: 'ldc' });
  }
  const immediate = (value: number): Item => ({ ...onStack, load: () => constant(value), cond: () => condition(value ? 'goto' : 'dontgoto') });
  function local(type: SuType, slot: number): Item {
    const move = (what: 'load' | 'store') => () => void (slot <= 3 ? emit(`${prefix(type)}${what}_${slot}`, 1, { value: slot, why: 'slot' }) : emit(`${prefix(type)}${what}`, 2, { value: slot, why: 'far-slot' }));
    const item: Item = { load: move('load'), store: move('store'), drop() {}, duplicate() {}, stash: () => void emit('dup'), slot, cond: () => (item.load(), condition('ifne')) };
    return item;
  }
  function indexed(type: SuType): Item {
    const item: Item = {
      load: () => void emit(`${prefix(type)}aload`), store: () => void emit(`${prefix(type)}astore`), drop: () => void emit('pop2'),
      duplicate: () => void emit('dup2', 1, { why: 'dup2' }), stash: () => void emit('dup_x2', 1, { why: 'stash' }), cond: () => (item.load(), condition('ifne')),
    };
    return item;
  }
  function assigned(place: Item): Item {
    const item: Item = {
      load: () => { place.stash(); place.store!(); }, drop: () => place.store!(), duplicate: () => { item.load(); onStack.duplicate(); }, stash: () => { throw new Error('An assignment has no place of its own'); },
      cond: () => (item.load(), condition('ifne')),
    };
    return item;
  }
  const jumpYes = (item: Cond, why?: SuWhy) => merge(item.yes, branch(item.op, why ?? whyOf(item.op)));
  const jumpNo = (item: Cond) => merge(item.no, branch(NEGATED[item.op], whyOf(item.op)));
  const whyOf = (op: string): SuWhy | undefined => (/^if(eq|ne|lt|ge|gt|le)$/.test(op) ? 'zero' : /null$/.test(op) ? 'null' : undefined);
  function condition(op: string, yes: SuInstr[] = [], no: SuInstr[] = []): Cond {
    const item: Cond = {
      op, yes, no,
      load() {
        let done: SuInstr[] = [];
        const never = jumpNo(item);
        if (!(item.yes.length === 0 && op === 'dontgoto')) {
          wait(item.yes);
          emit('iconst_1', 1, { value: 1, why: 'condition' });
          done = branch('goto');
        }
        if (never.length) {
          wait(never);
          emit('iconst_0', 1, { value: 0, why: 'condition' });
        }
        wait(done);
      },
      drop() { item.load(); onStack.drop(); },
      duplicate() { item.load(); onStack.duplicate(); },
      stash() { throw new Error('A condition has no place of its own'); },
      cond: () => item,
    };
    return item;
  }
  const always = (item: Cond) => !item.no.length && item.op === 'goto';
  const never = (item: Cond) => !item.yes.length && item.op === 'dontgoto';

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
        let done: SuInstr[] = [];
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
        if (pending.length) resolvePending();
        const limit = nextSlot;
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

  let exits: SuInstr[] = [];
  let nexts: SuInstr[] = [];
  function loop(expr: SuExpr | undefined, body: SuStmt, step: SuStmt[]) {
    const outer = [exits, nexts];
    [exits, nexts] = [[], []];
    const start = here();
    alive = true;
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
      line = lineOf(stmt.start);
      const limit = nextSlot;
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
          let done: SuInstr[] = [];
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
  return { name: fn.name, params: fn.params, result: fn.result, code, bytes: cp, locals, slots: known };
}

export function generate(functions: SuFunction[], source: string, fresh = false): SuCode {
  return new Map(functions.map((fn) => [fn.name, generateMethod(fn, source, fresh)]));
}
/** One instruction the way `javap -c` prints it, without the numbers of the constant pool. */
export function instrText({ op, value, second, text, target }: SuInstr): string {
  if (target !== undefined) return `${op} ${target}`;
  if (text !== undefined) return `${op} ${text}`;
  if (op.startsWith('iinc')) return `${op} ${value}, ${second}`;
  if (['bipush', 'sipush', 'iload', 'istore', 'aload', 'astore'].includes(op)) return `${op} ${value}`;
  return op;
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
  function invoke(instr: SuInstr, given: SuValue[]): SuValue | undefined {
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

/** What a reason means, in words. */
export function whyText(why: SuWhy): string {
  switch (why) {
    case 'iconst': return T('−1 到 5，指令里自带这个数，只占 1 个字节');
    case 'bipush': return T('−128 到 127，后面跟 1 个字节');
    case 'sipush': return T('−32768 到 32767，后面跟 2 个字节');
    case 'ldc': return T('再大的数放进常量池，指令里只写编号');
    case 'slot': return T('前 4 个变量有专门的指令，只占 1 个字节');
    case 'far-slot': return T('第 5 个变量起，要另写变量的编号');
    case 'iinc': return T('局部变量加减一个常数，不用经过操作数栈');
    case 'dup2': return T('数组和下标各留一份：一份用来读，一份用来写');
    case 'stash': return T('赋值以后还要用这个值，在栈里留一份');
    case 'zero': return T('和 0 比较，不用先把 0 放上栈');
    case 'null': return T('和 null 比较，有专门的指令');
    case 'condition': return T('条件要当成值用，才变成 1 或 0');
  }
}
