import { isRef, settle, typeText, type LvAst, type LvAstStmt, type LvClassInfo, type LvLocal, type LvMethodInfo, type LvTarget, type LvType } from './levellang';

// Writes the stack bytecode of one method the way javac does. It follows javac's Gen, Items and Code, like lab 61:
// "items" only become instructions when they are loaded or stored, and jumps wait in chains until their target is known.

export interface LvInstr {
  pc: number; op: string; size: number; line: number;
  value?: number; second?: number; target?: number;
  /** What `javap` shows behind the instruction. */
  text?: string;
  call?: LvAst & { kind: 'call' }; field?: LvAst & { kind: 'field' }; cls?: LvClassInfo; of?: LvType; print?: LvType;
}
export interface LvBytecode { method: LvMethodInfo; code: LvInstr[]; bytes: number; stack: number; locals: number }

const OPPOSITE: Record<string, string> = {
  goto: 'dontgoto', dontgoto: 'goto', ifeq: 'ifne', ifne: 'ifeq', iflt: 'ifge', ifge: 'iflt', ifgt: 'ifle', ifle: 'ifgt', ifnull: 'ifnonnull', ifnonnull: 'ifnull',
  if_icmpeq: 'if_icmpne', if_icmpne: 'if_icmpeq', if_icmplt: 'if_icmpge', if_icmpge: 'if_icmplt', if_icmpgt: 'if_icmple', if_icmple: 'if_icmpgt', if_acmpeq: 'if_acmpne', if_acmpne: 'if_acmpeq',
};
const COMPARE: Record<string, string> = { '==': 'eq', '!=': 'ne', '<': 'lt', '>=': 'ge', '>': 'gt', '<=': 'le' };
const ARITHMETIC: Record<string, string> = { '+': 'iadd', '-': 'isub', '*': 'imul', '/': 'idiv', '%': 'irem' };
export const descriptor = (type: LvType): string => (type.kind === 'int' ? 'I' : type.kind === 'boolean' ? 'Z' : type.kind === 'void' ? 'V' : type.kind === 'array' ? `[${descriptor(type.of)}` : `L${typeText(type)};`);
export const signature = (method: LvMethodInfo) => `(${method.params.map((param) => descriptor(param.type)).join('')})${descriptor(method.type)}`;

const partsOf = (ast: LvAst): LvAst[] => {
  switch (ast.kind) {
    case 'field': return [ast.object];
    case 'element': return [ast.array, ast.index];
    case 'length': return [ast.array];
    case 'call': return [...(ast.object ? [ast.object] : []), ...ast.args];
    case 'newarray': return ast.items ?? [ast.size!];
    case 'negate': case 'not': return [ast.value];
    case 'binary': case 'compare': case 'logic': return [ast.left, ast.right];
    default: return [];
  }
};
/** javac writes `o.f op= b` out as `o.f = o.f op b` when `b` has a minus right in front of a field `f`. */
const writtenOut = (target: LvAst & { kind: 'field' }, from: LvAst): boolean => (from.kind === 'negate' && from.value.kind === 'field' ? from.value.field === target.field : partsOf(from).some((part) => writtenOut(target, part)));

/** Something that can still become a value on the stack. */
interface Item { load(): void; drop(): void; duplicate(): void; store?(): void; slot?: number; cond(): Cond }
interface Cond extends Item { op: string; yes: LvInstr[]; no: LvInstr[] }

export function generateBytecode(method: LvMethodInfo, source: string): LvBytecode {
  const code: LvInstr[] = [];
  let cp = 0;
  let alive = true;
  let fixed = false;
  let pending: LvInstr[] = [];
  let line = 1;
  let nextSlot = 0;
  let locals = 0;
  const slots = new Map<LvLocal, number>();
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
  const here = method.owner;
  const qualified = (site: LvClassInfo, name: string) => (site === here ? name : `${site.name}.${name}`);

  /* ---- the buffer: javac's Code */

  const merge = (a: LvInstr[], b: LvInstr[]) => [...a, ...b].sort((x, y) => y.pc - x.pc);
  const isAlive = () => alive || pending.length > 0;
  function resolvePending() {
    const chain = pending;
    pending = [];
    resolveAt(chain, cp);
  }
  const wait = (chain: LvInstr[]) => { pending = merge(chain, pending); };
  /** The next instruction may be jumped to from anywhere, so nothing before it may be taken back. */
  function entry() {
    if (pending.length) resolvePending();
    fixed = true;
    return cp;
  }
  function resolveAt(chain: LvInstr[], target: number) {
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
        if (index === chain.length - 1) { alive = true; return; }
      } else jump.target = target;
      fixed = true;
      if (cp === target) alive = true;
    });
  }
  function emit(op: string, size = 1, more: Partial<LvInstr> = {}): LvInstr | undefined {
    if (pending.length) resolvePending();
    if (!alive) return undefined;
    const instr: LvInstr = { pc: cp, op, size, line, ...more };
    code.push(instr);
    cp += size;
    if (/^[ia]?return$/.test(op)) alive = false;
    return instr;
  }
  function branch(op: string): LvInstr[] {
    let chain: LvInstr[] = [];
    if (op === 'goto') { chain = pending; pending = []; }
    if (op !== 'dontgoto' && isAlive()) {
      chain = merge([emit(op, 3)!], chain);
      fixed = false;
      if (op === 'goto') alive = false;
    }
    return chain;
  }
  function newSlot(local?: LvLocal) {
    if (pending.length) resolvePending();
    const slot = nextSlot++;
    locals = Math.max(locals, nextSlot);
    if (local) slots.set(local, slot);
    return slot;
  }
  function endScopes(first: number) {
    const before = nextSlot;
    nextSlot = first;
    if (before > first) entry();
  }

  /* ---- items */

  const prefix = (type: LvType) => (isRef(type) ? 'a' : 'i');
  const onStack: Item = { load() {}, drop: () => void emit('pop'), duplicate: () => void emit('dup'), cond: () => condition('ifne') };
  const nothing: Item = { ...onStack, drop() {} };
  function constant(value: number) {
    if (value >= -1 && value <= 5) emit(`iconst_${value === -1 ? 'm1' : value}`, 1, { value });
    else if (value >= -128 && value <= 127) emit('bipush', 2, { value });
    else if (value >= -32768 && value <= 32767) emit('sipush', 3, { value });
    else emit('ldc', 2, { value, text: `int ${value}` });
  }
  const immediate = (value: number): Item => ({ ...onStack, load: () => constant(value), cond: () => condition(value ? 'goto' : 'dontgoto') });
  function local(type: LvType, slot: number): Item {
    const move = (what: 'load' | 'store') => () => void (slot <= 3 ? emit(`${prefix(type)}${what}_${slot}`, 1, { value: slot }) : emit(`${prefix(type)}${what}`, 2, { value: slot }));
    const item: Item = { load: move('load'), store: move('store'), drop() {}, duplicate() {}, slot, cond: () => (item.load(), condition('ifne')) };
    return item;
  }
  function condition(op: string, yes: LvInstr[] = [], no: LvInstr[] = []): Cond {
    const item: Cond = {
      op, yes, no,
      load() {
        let done: LvInstr[] = [];
        const never = jumpNo(item);
        if (!(item.yes.length === 0 && op === 'dontgoto')) {
          wait(item.yes);
          emit('iconst_1', 1, { value: 1 });
          done = branch('goto');
        }
        if (never.length) {
          wait(never);
          emit('iconst_0', 1, { value: 0 });
        }
        wait(done);
      },
      drop() { item.load(); onStack.drop(); },
      duplicate() { item.load(); onStack.duplicate(); },
      cond: () => item,
    };
    return item;
  }
  const jumpYes = (item: Cond) => merge(item.yes, branch(item.op));
  const jumpNo = (item: Cond) => merge(item.no, branch(OPPOSITE[item.op]));
  const always = (item: Cond) => !item.no.length && item.op === 'goto';
  const never = (item: Cond) => !item.yes.length && item.op === 'dontgoto';

  /* ---- expressions: javac's Gen */

  const value = (expr: LvAst) => expression(expr).load();
  const test = (expr: LvAst) => expression(expr).cond();
  function newArray(of: LvType) {
    if (of.kind === 'int') emit('newarray', 2, { text: 'int', of });
    else emit('anewarray', 3, { text: typeText(of), of });
  }
  function operate(operator: string, right: LvAst, reference: boolean): Item {
    if (operator in COMPARE) {
      if (reference && right.kind === 'null') return condition(operator === '==' ? 'ifnull' : 'ifnonnull');
      if (right.constant === 0) return condition(`if${COMPARE[operator]}`);
      value(right);
      return condition(`${reference ? 'if_acmp' : 'if_icmp'}${COMPARE[operator]}`);
    }
    value(right);
    emit(ARITHMETIC[operator]);
    return onStack;
  }
  function expression(written: LvAst): Item {
    const expr = settle(written);
    if (!isAlive()) return onStack;
    if (expr.constant !== undefined) return immediate(expr.constant);
    switch (expr.kind) {
      case 'number': case 'truth': return immediate(expr.constant!);
      case 'null': emit('aconst_null'); return onStack;
      case 'this': return local(expr.type, 0);
      case 'local': return local(expr.type, slots.get(expr.local)!);
      case 'field': {
        value(expr.object);
        const text = `${qualified(expr.site, expr.field.name)}:${descriptor(expr.type)}`;
        const item: Item = {
          load: () => void emit('getfield', 3, { text, field: expr }), store: () => void emit('putfield', 3, { text, field: expr }),
          drop: () => void emit('pop'), duplicate: () => void emit('dup'), cond: () => (item.load(), condition('ifne')),
        };
        return item;
      }
      case 'element': {
        value(expr.array);
        value(expr.index);
        const item: Item = {
          load: () => void emit(`${prefix(expr.type)}aload`, 1, { of: expr.type }), store: () => void emit(`${prefix(expr.type)}astore`, 1, { of: expr.type }),
          drop: () => void emit('pop2'), duplicate: () => void emit('dup2'), cond: () => (item.load(), condition('ifne')),
        };
        return item;
      }
      case 'length': value(expr.array); emit('arraylength'); return onStack;
      case 'call': {
        if (expr.object) value(expr.object);
        for (const arg of expr.args) value(arg);
        emit(expr.object ? 'invokevirtual' : 'invokestatic', 3, { call: expr, text: `${qualified(expr.site, expr.method.name)}:${signature(expr.method)}` });
        return expr.type.kind === 'void' ? nothing : onStack;
      }
      case 'new':
        emit('new', 3, { text: expr.cls.name, cls: expr.cls });
        emit('dup');
        emit('invokespecial', 3, { text: `${qualified(expr.cls, '"<init>"')}:()V`, cls: expr.cls });
        return onStack;
      case 'newarray':
        if (expr.size) value(expr.size);
        else constant(expr.items!.length);
        newArray(expr.of);
        expr.items?.forEach((item, index) => {
          emit('dup');
          constant(index);
          value(item);
          emit(`${prefix(expr.of)}astore`, 1, { of: expr.of });
        });
        return onStack;
      case 'negate': value(expr.value); emit('ineg'); return onStack;
      case 'not': {
        const inner = test(expr.value);
        return condition(OPPOSITE[inner.op], inner.no, inner.yes);
      }
      case 'binary': value(expr.left); return operate(expr.operator, expr.right, false);
      case 'compare': value(expr.left); return operate(expr.operator, expr.right, isRef(expr.left.type) || isRef(expr.right.type));
      case 'logic': {
        const first = test(expr.left);
        if (expr.operator === '&&') {
          if (never(first)) return first;
          const no = jumpNo(first);
          wait(first.yes);
          const second = test(expr.right);
          return condition(second.op, second.yes, merge(no, second.no));
        }
        if (always(first)) return first;
        const yes = jumpYes(first);
        wait(first.no);
        const second = test(expr.right);
        return condition(second.op, merge(yes, second.yes), second.no);
      }
    }
  }
  /** `o.f op= b` as `o.f = o.f op b`, with `o` in a slot of its own. */
  function writeOut(target: LvAst & { kind: 'field' }, operator: string, from: LvAst) {
    const limit = nextSlot;
    let load = () => value(target.object);
    const own = target.object.kind !== 'this';
    if (own) {
      const place = local(target.object.type, newSlot());
      load();
      place.store!();
      ({ load } = place);
    }
    const more = { text: `${qualified(target.site, target.field.name)}:${descriptor(target.type)}`, field: target };
    load();
    load();
    emit('getfield', 3, more);
    operate(operator, from, false);
    if (own) emit('dup_x1');
    emit('putfield', 3, more);
    endScopes(limit);
    if (own) emit('pop');
  }
  function assign(target: LvTarget, operator: string | undefined, from: LvAst) {
    if (operator && target.kind === 'field' && writtenOut(target, from)) { writeOut(target, operator, from); return; }
    const place = expression(target);
    if (!operator) { value(from); place.store!(); return; }
    const known = from.constant;
    if ((operator === '+' || operator === '-') && place.slot !== undefined && known !== undefined) {
      const change = operator === '+' ? known : -known | 0;
      if (change >= -32768 && change <= 32767) {
        const wide = change < -128 || change > 127;
        emit(wide ? 'iinc_w' : 'iinc', wide ? 6 : 3, { value: place.slot, second: change });
      } else {
        place.load();
        constant(change >= 0 ? change : -change | 0);
        emit(change >= 0 ? 'iadd' : 'isub');
        place.store!();
      }
      return;
    }
    place.duplicate();
    place.load();
    operate(operator, from, false);
    place.store!();
  }

  /* ---- statements */

  let exits: LvInstr[] = [];
  let nexts: LvInstr[] = [];
  function loop(expr: LvAst | undefined, body: LvAstStmt, step: LvAstStmt | undefined, testFirst = true) {
    const outer = [exits, nexts];
    [exits, nexts] = [[], []];
    const start = entry();
    alive = true;
    if (testFirst) {
      if (expr) line = lineOf(expr.start);
      const first = expr ? test(expr) : condition('goto');
      const done = jumpNo(first);
      wait(first.yes);
      statement(body);
      wait(nexts);
      if (step) statement(step);
      resolveAt(branch('goto'), start);
      wait(done);
    } else {
      statement(body);
      wait(nexts);
      if (isAlive()) {
        line = lineOf(expr!.start);
        const first = test(expr!);
        resolveAt(jumpYes(first), start);
        wait(first.no);
      }
    }
    wait(exits);
    [exits, nexts] = outer;
  }
  function statement(stmt: LvAstStmt) {
    if (!isAlive()) return;
    line = lineOf(stmt.start);
    const limit = nextSlot;
    switch (stmt.kind) {
      case 'declare': {
        const slot = newSlot(stmt.local);
        value(stmt.value);
        local(stmt.local.type, slot).store!();
        break;
      }
      case 'assign': assign(stmt.target, stmt.operator, stmt.value); break;
      case 'call': expression(stmt.value).drop(); break;
      case 'print': value(stmt.value); emit('invokestatic', 3, { print: stmt.value.type, text: `print:(${descriptor(stmt.value.type)})V` }); break;
      case 'block': stmt.body.forEach(statement); endScopes(limit); break;
      case 'if': {
        const first = test(stmt.condition);
        const otherwise = jumpNo(first);
        let done: LvInstr[] = [];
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
      case 'while': loop(stmt.condition, stmt.body, undefined); break;
      case 'dowhile': loop(stmt.condition, stmt.body, undefined, false); break;
      case 'for':
        if (stmt.init) statement(stmt.init);
        loop(stmt.condition, stmt.body, stmt.step);
        endScopes(limit);
        break;
      case 'break': exits = merge(exits, branch('goto')); break;
      case 'continue': nexts = merge(nexts, branch('goto')); break;
      case 'return':
        if (stmt.value) value(stmt.value);
        emit(stmt.value ? `${prefix(method.type)}return` : 'return');
        break;
      case 'empty': break;
    }
  }

  if (!method.static) newSlot();
  method.params.forEach(newSlot);
  method.body.forEach(statement);
  if (isAlive()) { line = lineOf(method.end); emit('return'); }
  return { method, code, bytes: cp, stack: stackOf(code), locals };
}

/** How many entries an instruction takes off the stack and how many it leaves. */
export function effectOf(instr: LvInstr): [number, number] {
  const { op } = instr;
  if (/^(iconst|bipush|sipush|ldc|aconst_null|[ia]load|new$)/.test(op)) return [0, 1];
  if (/^[ia]store/.test(op) || op === 'pop' || /^if(eq|ne|lt|ge|gt|le|null|nonnull)$/.test(op) || op === 'ireturn' || op === 'areturn') return [1, 0];
  if (op === 'iaload' || op === 'aaload' || /^i(add|sub|mul|div|rem)$/.test(op)) return [2, 1];
  if (/^if_/.test(op) || op === 'putfield' || op === 'pop2') return [2, 0];
  if (op === 'iastore' || op === 'aastore') return [3, 0];
  if (op === 'dup') return [1, 2];
  if (op === 'dup_x1') return [2, 3];
  if (op === 'dup2') return [2, 4];
  if (op === 'ineg' || op === 'arraylength' || op === 'getfield' || op === 'newarray' || op === 'anewarray') return [1, 1];
  if (op === 'invokespecial') return [1, 0];
  if (instr.print) return [1, 0];
  if (instr.call) return [instr.call.args.length + (instr.call.object ? 1 : 0), instr.call.type.kind === 'void' ? 0 : 1];
  return [0, 0];
}
function stackOf(code: LvInstr[]): number {
  const depth = new Map<number, number>([[0, 0]]);
  let most = 0;
  code.forEach((instr, k) => {
    const [out, back] = effectOf(instr);
    const after = (depth.get(instr.pc) ?? 0) - out + back;
    most = Math.max(most, after);
    if (instr.target !== undefined) depth.set(instr.target, after);
    if (instr.op !== 'goto' && !/return$/.test(instr.op) && code[k + 1]) depth.set(code[k + 1].pc, after);
  });
  return most;
}
/** One instruction the way `javap -c` prints it, without the numbers of the constant pool. */
export function instrText({ op, value, second, text, target }: LvInstr): string {
  if (target !== undefined) return `${op} ${target}`;
  if (text !== undefined) return `${op} ${text}`;
  if (op.startsWith('iinc')) return `${op} ${value}, ${second}`;
  if (['bipush', 'sipush', 'iload', 'istore', 'aload', 'astore'].includes(op)) return `${op} ${value}`;
  return op;
}
