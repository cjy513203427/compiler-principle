import { T } from '../i18n';

// What labs 61 and 80 share when they write Java bytecode. It follows javac's Code and Items: a buffer whose jumps wait
// in chains until the place they go to is known, and "items", which only become instructions when they are loaded or
// stored.

/** Why this instruction and no other, where there was a choice. */
export type JavaWhy = 'iconst' | 'bipush' | 'sipush' | 'ldc' | 'slot' | 'far-slot' | 'iinc' | 'dup2' | 'stash' | 'zero' | 'null' | 'condition';
export interface JavaInstr {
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
  why?: JavaWhy;
  /** The function called. */
  callee?: string;
}
/** One instruction the way `javap -c` prints it, without the numbers of the constant pool. */
export function instrText({ op, value, second, text, target }: JavaInstr): string {
  if (target !== undefined) return `${op} ${target}`;
  if (text !== undefined) return `${op} ${text}`;
  if (op.startsWith('iinc')) return `${op} ${value}, ${second}`;
  if (['bipush', 'sipush', 'iload', 'istore', 'aload', 'astore'].includes(op)) return `${op} ${value}`;
  return op;
}

/** What a reason means, in words. */
export function whyText(why: JavaWhy): string {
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

export const NEGATED: Record<string, string> = {
  goto: 'dontgoto', dontgoto: 'goto', ifeq: 'ifne', ifne: 'ifeq', iflt: 'ifge', ifge: 'iflt', ifgt: 'ifle', ifle: 'ifgt', ifnull: 'ifnonnull', ifnonnull: 'ifnull',
  if_icmpeq: 'if_icmpne', if_icmpne: 'if_icmpeq', if_icmplt: 'if_icmpge', if_icmpge: 'if_icmplt', if_icmpgt: 'if_icmple', if_icmple: 'if_icmpgt', if_acmpeq: 'if_acmpne', if_acmpne: 'if_acmpeq',
};
export const COMPARE: Record<string, string> = { '==': 'eq', '!=': 'ne', '<': 'lt', '>=': 'ge', '>': 'gt', '<=': 'le' };
export const ARITHMETIC: Record<string, string> = { '+': 'iadd', '-': 'isub', '*': 'imul', '/': 'idiv', '%': 'irem' };

/** Something that can still become a value on the stack. */
export interface Item {
  load(): void;
  drop(): void;
  duplicate(): void;
  /** Puts a copy of the value on top below whatever this item keeps on the stack. */
  stash(): void;
  store?(): void;
  slot?: number;
  cond(): Cond;
}
export interface Cond extends Item {
  op: string;
  yes: JavaInstr[];
  no: JavaInstr[];
}

/** The letter in front of an instruction: `a` for a reference, `i` for a number or a truth value. */
export const prefix = (type: string) => (type === 'int' || type === 'boolean' ? 'i' : 'a');

/** The buffer for one method. */
export function javaCode() {
  const state = {
    code: [] as JavaInstr[],
    /** Where the next instruction goes. */
    cp: 0,
    alive: true,
    /** Something may jump to this place, so the jump before it must stay. */
    fixed: false,
    /** Jumps that wait for the next instruction. */
    pending: [] as JavaInstr[],
    line: 1,
    /** The next free slot, and the number of slots ever used. */
    next: 0,
    locals: 0,
  };

  const merge = (a: JavaInstr[], b: JavaInstr[]) => [...a, ...b].sort((x, y) => y.pc - x.pc);
  const isAlive = () => state.alive || state.pending.length > 0;
  function resolvePending() {
    const chain = state.pending;
    state.pending = [];
    resolveAt(chain, state.cp);
  }
  const wait = (chain: JavaInstr[]) => { state.pending = merge(chain, state.pending); };
  /** The next instruction may be jumped to from anywhere, so nothing before it may be taken back. */
  function here() {
    if (state.pending.length) resolvePending();
    state.fixed = true;
    return state.cp;
  }
  function resolveAt(chain: JavaInstr[], target: number) {
    chain.forEach((jump, index) => {
      if (target >= state.cp) target = state.cp;
      else {
        const there = state.code.find((instr) => instr.pc === target)!;
        if (there.op === 'goto') target = there.target ?? target;
      }
      if (jump.op === 'goto' && jump.pc + 3 === target && target === state.cp && !state.fixed) {
        // A jump to the very next instruction is taken back.
        state.code.pop();
        state.cp -= 3;
        target -= 3;
        if (index === chain.length - 1) {
          state.alive = true;
          return;
        }
      } else jump.target = target;
      state.fixed = true;
      if (state.cp === target) state.alive = true;
    });
  }
  function emit(op: string, size = 1, more: Partial<JavaInstr> = {}): JavaInstr | undefined {
    if (state.pending.length) resolvePending();
    if (!state.alive) return undefined;
    const instr: JavaInstr = { pc: state.cp, op, size, line: state.line, ...more };
    state.code.push(instr);
    state.cp += size;
    if (op === 'return' || op === 'ireturn' || op === 'areturn' || op === 'athrow') state.alive = false;
    return instr;
  }
  function branch(op: string, why?: JavaWhy): JavaInstr[] {
    let chain: JavaInstr[] = [];
    if (op === 'goto') {
      chain = state.pending;
      state.pending = [];
    }
    if (op !== 'dontgoto' && isAlive()) {
      const jump = emit(op, 3, { why })!;
      chain = merge([jump], chain);
      state.fixed = false;
      if (op === 'goto') state.alive = false;
    }
    return chain;
  }
  /** A place to which the code jumps back, or where the machine goes on after an exception. */
  function entry() {
    here();
    state.alive = true;
    return state.cp;
  }
  function newSlot() {
    if (state.pending.length) resolvePending();
    const slot = state.next++;
    state.locals = Math.max(state.locals, state.next);
    return slot;
  }
  function endScopes(first: number) {
    const before = state.next;
    state.next = first;
    if (before > first) here();
  }

  /* ---- items */

  
  const onStack: Item = { load() {}, drop: () => void emit('pop'), duplicate: () => void emit('dup'), stash: () => void emit('dup_x1'), cond: () => condition('ifne') };
  const nothing: Item = { ...onStack, drop() {} };
  function constant(value: number) {
    if (value >= -1 && value <= 5) emit(`iconst_${value === -1 ? 'm1' : value}`, 1, { value, why: 'iconst' });
    else if (value >= -128 && value <= 127) emit('bipush', 2, { value, why: 'bipush' });
    else if (value >= -32768 && value <= 32767) emit('sipush', 3, { value, why: 'sipush' });
    else emit('ldc', 2, { value, text: `int ${value}`, why: 'ldc' });
  }
  const immediate = (value: number): Item => ({ ...onStack, load: () => constant(value), cond: () => condition(value ? 'goto' : 'dontgoto') });
  function local(type: string, slot: number): Item {
    const move = (what: 'load' | 'store') => () => void (slot <= 3 ? emit(`${prefix(type)}${what}_${slot}`, 1, { value: slot, why: 'slot' }) : emit(`${prefix(type)}${what}`, 2, { value: slot, why: 'far-slot' }));
    const item: Item = { load: move('load'), store: move('store'), drop() {}, duplicate() {}, stash: () => void emit('dup'), slot, cond: () => (item.load(), condition('ifne')) };
    return item;
  }
  function indexed(type: string): Item {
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
  const jumpYes = (item: Cond, why?: JavaWhy) => merge(item.yes, branch(item.op, why ?? whyOf(item.op)));
  const jumpNo = (item: Cond) => merge(item.no, branch(NEGATED[item.op], whyOf(item.op)));
  const whyOf = (op: string): JavaWhy | undefined => (/^if(eq|ne|lt|ge|gt|le)$/.test(op) ? 'zero' : /null$/.test(op) ? 'null' : undefined);
  function condition(op: string, yes: JavaInstr[] = [], no: JavaInstr[] = []): Cond {
    const item: Cond = {
      op, yes, no,
      load() {
        let done: JavaInstr[] = [];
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

  return { state, merge, isAlive, resolvePending, wait, here, entry, resolveAt, emit, branch, newSlot, endScopes, onStack, nothing, constant, immediate, local, indexed, assigned, jumpYes, jumpNo, condition, always, never };
}
