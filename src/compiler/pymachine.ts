// Runs the bytecode of lab 76 the way CPython 3.8 does: pointers to objects on the stack, counted references, and the type
// of an object says which function does the work (原书第 19 讲). Pure functions only.
import { sentences, T } from '../i18n';
import { PyRaise, PyStop, PY_BITS, pyBits, pyCompareText, pyFixed, pyReal, pyToFloat, pyWhole } from './pyarith';
import { PY_COMPARE_OPS, type PyCode, type PyOp, type PyValue } from './pycomp';
import { pyConstKey, pyFloatText, pyStringText } from './pyconst';
import type { PyBinary, PyCompare, PyConst } from './pylang';
import { pyArgAt, pyJumpTo } from './pypeep';
import { pyLinearize, pyPointer, pyRefs, pySize, type PyCellObj, type PyCodeObj, type PyFuncObj, type PyInstance, type PyIterObj, type PyObj, type PyTupleObj, type PyTypeObj } from './pyobj';
import { PY_BUILTIN_NAMES, PY_COMPARISONS, PY_OPERATORS, PY_SPECIAL, PY_UNARIES, pyBinarySlot, pyCallSlot, pyCompareSlot, pyDefines, pyIsSubtype, pyLeftOut, pyLookup, pySequence } from './pyslots';

export const PY_RUN = { steps: 5000, frames: 300, depth: 40, objects: 2000, lines: 200, items: 10_000 } as const;

/** One place where the machine looked for a function, and what came of it. */
export interface PyTry { where: string; what: string; found: string; result?: string; state: 'miss' | 'no' | 'yes' }
export interface PyRunFrame {
  name: string; code: PyCodeObj;
  /** The instruction being carried out. */
  at: number;
  stack: (PyObj | undefined)[]; fast: (PyObj | undefined)[]; cells: PyCellObj[];
  /** The dictionary of a module or a class body; functions have numbered places. */
  names?: Map<string, PyObj>;
  tries: PyTry[];
}
export type PyMoment = 'start' | 'op' | 'lookup' | 'enter' | 'new' | 'init' | 'raise';
type Rest<K> = K extends PyObj ? Omit<K, 'id' | 'cls'> : never;
type Emit = (moment: PyMoment, message: string, machine: PyMachine) => void;

const ADDRESS = 0x7f0000000000n;
export const pyAddress = (object: PyObj) => ADDRESS + BigInt(object.id) * 64n;
const hex = (object: PyObj) => `0x${pyAddress(object).toString(16)}`;
const BINARY = new Map<string, PyBinary>([['ADD', '+'], ['SUBTRACT', '-'], ['MULTIPLY', '*'], ['TRUE_DIVIDE', '/'], ['FLOOR_DIVIDE', '//'], ['MODULO', '%'], ['POWER', '**'], ['LSHIFT', '<<'], ['RSHIFT', '>>'], ['AND', '&'], ['OR', '|'], ['XOR', '^']]);
const isDunder = (name: string) => /^__.+__$/.test(name);
const wholeOf = (object: PyObj) => (object.k === 'int' ? object.v : object.k === 'bool' ? (object.v ? 1n : 0n) : undefined);
const sumLines = (code: PyCode, at: number) => { let [address, line] = [0, code.firstLine]; for (let i = 0; i < code.lines.length; i += 2) { address += code.lines[i]; if (address > at * 2) break; line += code.lines[i + 1] > 127 ? code.lines[i + 1] - 256 : code.lines[i + 1]; } return line; };
export const pyLineAt = sumLines;

export class PyMachine {
  readonly heap = new Set<PyObj>();
  readonly globals = new Map<string, PyObj>();
  readonly frames: PyRunFrame[] = [];
  /** References that C functions hold while they wait for a call. */
  readonly holds: PyObj[][] = [];
  counts = new Map<PyObj, number>();
  output = '';
  /** Called before every instruction; the tests listen here. */
  before?: (frame: PyRunFrame, at: number) => void;
  steps = 0;
  readonly types: Record<string, PyTypeObj> = {};
  readonly builtins = new Map<string, PyObj>();
  private created = 0;
  private fixed = 0;
  /** While this is on, new objects are not numbered as objects of the program. */
  private aside = false;
  /** Freed since somebody last asked. */
  released: PyObj[] = [];
  private readonly pool = new Map<string, PyObj>();
  private readonly codes = new Map<PyCode, PyCodeObj>();
  readonly none: PyObj; readonly yes: PyObj; readonly no: PyObj; readonly notImplemented: PyObj; readonly empty: PyTupleObj;

  constructor(readonly top: PyCode, private readonly emit: Emit) {
    const type = { id: --this.fixed, k: 'type', name: 'type', qualname: 'type', user: false, shared: true, mro: [], dict: new Map() } as unknown as PyTypeObj;
    type.cls = type;
    const object: PyTypeObj = { ...type, id: --this.fixed, name: 'object', qualname: 'object', mro: [], dict: new Map(), cls: type };
    object.mro = [object];
    Object.assign(type, { base: object, mro: [type, object] });
    Object.assign(this.types, { type, object });
    for (const [name, base] of Object.entries({ int: 'object', bool: 'int', float: 'object', str: 'object', tuple: 'object', list: 'object', range: 'object', super: 'object', NoneType: 'object', NotImplementedType: 'object', function: 'object', method: 'object', code: 'object', cell: 'object', builtin_function_or_method: 'object', method_descriptor: 'object', 'method-wrapper': 'object', wrapper_descriptor: 'object', list_iterator: 'object', tuple_iterator: 'object', str_iterator: 'object', range_iterator: 'object', iterator: 'object' })) {
      const made: PyTypeObj = { id: --this.fixed, k: 'type', name, qualname: name, user: false, shared: true, cls: type, base: this.types[base], mro: [], dict: new Map() };
      made.mro = [made, ...this.types[base].mro];
      this.types[name] = made;
    }
    const alone = (cls: string, rest: object) => ({ id: --this.fixed, cls: this.types[cls], shared: true, ...rest }) as PyObj;
    this.none = alone('NoneType', { k: 'none' });
    this.yes = alone('bool', { k: 'bool', v: true });
    this.no = alone('bool', { k: 'bool', v: false });
    this.notImplemented = alone('NotImplementedType', { k: 'notimpl' });
    this.empty = alone('tuple', { k: 'tuple', items: [] }) as PyTupleObj;
    for (const name of ['type', 'object', 'int', 'bool', 'float', 'str', 'tuple', 'list', 'range', 'super']) this.builtins.set(name, this.types[name]);
    for (const name of ['print', 'len', 'str', 'repr', 'abs', 'isinstance', 'issubclass', 'id', 'iter', 'next', 'getsizeof', 'getrefcount']) if (!this.builtins.has(name)) this.builtins.set(name, alone('builtin_function_or_method', { k: 'builtin', name }));
    this.builtins.set('NotImplemented', this.notImplemented);
    this.globals.set('__name__', this.str('__main__', true));
  }

  // ---------- making objects ----------
  private make<K extends PyObj = PyObj>(cls: PyTypeObj, rest: Rest<K>): K {
    if (this.heap.size > PY_RUN.objects) { this.sweep(); if (this.heap.size > PY_RUN.objects) throw new PyStop(T('对象太多了，这一页最多留 {#0} 个。', PY_RUN.objects)); }
    const made = { id: this.aside || (rest as { shared?: boolean }).shared ? --this.fixed : ++this.created, cls, ...rest } as unknown as K;
    if (!made.shared) this.heap.add(made);
    return made;
  }
  private besides<R>(run: () => R): R { const before = this.aside; this.aside = true; try { return run(); } finally { this.aside = before; } }
  private pooled(key: string, make: () => PyObj): PyObj { const known = this.pool.get(key); if (known) return known; const made = make(); this.pool.set(key, made); return made; }
  int(v: bigint): PyObj {
    if (pyBits(v) > PY_BITS) throw new PyStop(T('这个整数太大，这一页只算到 {#0} 位二进制。', PY_BITS));
    return v >= -5n && v <= 256n ? this.pooled(`int ${v}`, () => this.make(this.types.int, { k: 'int', v, shared: true })) : this.make(this.types.int, { k: 'int', v });
  }
  float(v: number): PyObj { return this.make(this.types.float, { k: 'float', v }); }
  bool(value: boolean): PyObj { return value ? this.yes : this.no; }
  str(v: string, interned = false): PyObj {
    if (v.length > PY_RUN.items) throw new PyStop(T('字符串太长，这一页最多 {#0} 个字符。', PY_RUN.items));
    const single = v === '' || ([...v].length === 1 && v.codePointAt(0)! < 256);
    return single || interned ? this.pooled(`str ${v}`, () => this.make(this.types.str, { k: 'str', v, shared: true })) : this.make(this.types.str, { k: 'str', v });
  }
  tuple(items: PyObj[]): PyTupleObj { this.size(items.length); return items.length ? this.make<PyTupleObj>(this.types.tuple, { k: 'tuple', items: [...items] }) : this.empty; }
  list(items: PyObj[], allocated = items.length): PyObj { this.size(items.length); return this.make(this.types.list, { k: 'list', items: [...items], allocated }); }
  private size(length: number) { if (length > PY_RUN.items) throw new PyStop(T('列表太长，这一页最多 {#0} 项。', PY_RUN.items)); }
  /** Equal constants of one module are one object, whichever code object they belong to. */
  private constant(value: PyValue, own = false): PyObj {
    if (value.t === 'code') return this.codeObject(value.code);
    const build = (): PyObj => {
      switch (value.t) {
        case 'none': return this.none;
        case 'bool': return this.bool(value.v);
        case 'int': return this.int(value.v);
        case 'float': return this.float(value.v);
        case 'str': return this.str(value.v, /^[A-Za-z0-9_]*$/.test(value.v));
        case 'tuple': return this.tuple(value.items.map((item) => this.constant(item)));
      }
    };
    return own ? build() : this.pooled(`const ${pyConstKey(value)}`, build);
  }
  codeObject(code: PyCode): PyCodeObj { return this.besides(() => this.compiled(code)); }
  private compiled(code: PyCode): PyCodeObj {
    const known = this.codes.get(code);
    if (known) return known;
    const made = this.make<PyCodeObj>(this.types.code, { k: 'code', code, table: this.empty });
    this.codes.set(code, made);
    const table = code.consts.map((value, index) => this.constant(value, index >= code.plainConsts));
    if (table.length) made.table = code.consts.some((value) => value.t === 'code') ? this.tuple(table) : this.pooled(`const ${pyConstKey({ t: 'tuple', items: code.consts as PyConst[] })}`, () => this.tuple(table)) as PyTupleObj;
    return made;
  }

  // ---------- counting references ----------
  /** Counts all references anew and frees what nobody points to. */
  sweep() {
    const counts = new Map<PyObj, number>();
    const add = (object?: PyObj) => { if (object) counts.set(object, (counts.get(object) ?? 0) + 1); };
    for (const object of this.globals.values()) add(object);
    for (const frame of this.frames) {
      add(frame.code); frame.stack.forEach(add); frame.fast.forEach(add); frame.cells.forEach(add);
      if (frame.names && frame.names !== this.globals) for (const object of frame.names.values()) add(object);
    }
    this.holds.forEach((held) => held.forEach(add));
    for (const object of this.heap) pyRefs(object).forEach(add);
    const queue = [...this.heap].filter((object) => !counts.get(object));
    const freed: PyObj[] = [];
    while (queue.length) {
      const object = queue.pop()!;
      this.heap.delete(object); freed.push(object);
      for (const other of pyRefs(object)) { const left = counts.get(other)! - 1; counts.set(other, left); if (!left && this.heap.has(other)) queue.push(other); }
    }
    this.counts = counts;
    this.released.push(...freed.sort((a, b) => a.id - b.id));
  }
  private holding<R>(objects: (PyObj | undefined)[], run: () => R): R {
    this.holds.push(objects.filter((object): object is PyObj => object !== undefined));
    try { return run(); } finally { this.holds.pop(); }
  }
  say(moment: PyMoment, message: string) { this.emit(moment, message, this); }
  private get here() { return this.frames[this.frames.length - 1]; }
  private note(entry: PyTry): PyTry { this.here.tries.push(entry); return entry; }
  /** Notes a function found in a slot, runs it and notes what it says. */
  private attempt(where: string, what: string, found: string, run: () => PyObj): PyObj {
    const entry = this.note({ where, what, found, state: 'yes' });
    const result = run();
    entry.result = result === this.notImplemented ? 'NotImplemented' : pyPointer(result);
    if (result === this.notImplemented) entry.state = 'no';
    return result;
  }

  // ---------- running ----------
  start() {
    const code = this.codeObject(this.top);
    const frame: PyRunFrame = { name: '<module>', code, at: 0, stack: [], fast: [], cells: [], names: this.globals, tries: [] };
    this.frames.push(frame);
    this.say('start', T('模块编译成了代码对象，解释器从第一条指令开始。常量在编译时就造好了，由常量表引用着。'));
    this.run(frame);
    this.frames.pop();
  }
  private run(frame: PyRunFrame): PyObj {
    const { code } = frame.code;
    for (let at = 0; ;) {
      frame.at = at; frame.tries = [];
      this.before?.(frame, at);
      if (++this.steps > PY_RUN.steps) throw new PyStop(T('已经执行了 {#0} 条指令，停在这里。', PY_RUN.steps));
      try {
        const { op } = code.code[at];
        const next = this.step(frame, op, pyArgAt(code.code, at), at);
        if (next.value) return next.value;
        at = next.at ?? at + 1;
      } catch (error) {
        if (error instanceof PyRaise && error.line === undefined) {
          error.line = sumLines(code, at);
          this.say('raise', T('{#0}：{#1}', error.kind, error.text || error.kind));
        }
        throw error;
      }
    }
  }
  private step(frame: PyRunFrame, op: PyOp, arg: number, at: number): { at?: number; value?: PyObj } {
    const { stack, fast, cells } = frame;
    const { code } = frame.code;
    const pop = () => stack.pop()!;
    const top = (depth = 1) => stack[stack.length - depth]!;
    const show = (object: PyObj) => pyPointer(object);
    const done = (message: string, next?: number) => { this.say('op', message); return { at: next }; };
    const jump = () => pyJumpTo(code.code, at);
    const store = (name: string, old: PyObj | undefined, value: PyObj) => sentences([
      T('名字 {#0} 指向 {#1}。对象没有复制，栈上的引用换成了名字的引用。', name, show(value)),
      old && old !== value && T('它原来指向的 {#0} 少了一个引用。', show(old)),
    ]);
    const cellName = (index: number) => [...code.cellvars, ...code.freevars][index];
    if (op.startsWith('BINARY_') || op.startsWith('INPLACE_')) {
      const [right, left] = [top(1), top(2)];
      const binary = BINARY.get(op.slice(op.indexOf('_') + 1));
      const result = binary ? this.binary(binary, left, right, op.startsWith('INPLACE_')) : this.getItem(left, right);
      stack.splice(-2, 2, result);
      return done(binary
        ? T('{#0} {#1} {#2} 得到 {#3}。两个操作数的指针从栈上拿掉，放上结果的指针。', show(left), binary, show(right), show(result))
        : T('从 {#0} 里取下标 {#1}，得到 {#2}。', show(left), show(right), show(result)));
    }
    switch (op) {
      case 'EXTENDED_ARG': case 'NOP': return {};
      case 'LOAD_CONST': stack.push(frame.code.table.items[arg]); return done(T('从常量表取出 {#0}。放上栈的是指针，不是值。', show(top())));
      case 'LOAD_FAST': {
        const value = fast[arg];
        if (!value) throw new PyRaise('UnboundLocalError', `local variable '${code.varnames[arg]}' referenced before assignment`);
        stack.push(value);
        return done(T('本地变量 {#0} 在第 {#1} 格，指向 {#2}。指针放上栈。', code.varnames[arg], arg, show(value)));
      }
      case 'STORE_FAST': { const old = fast[arg]; fast[arg] = pop(); return done(store(code.varnames[arg], old, fast[arg]!)); }
      case 'LOAD_NAME': case 'LOAD_GLOBAL': {
        const name = code.names[arg];
        const value = (op === 'LOAD_NAME' ? frame.names!.get(name) : undefined) ?? this.globals.get(name) ?? this.builtin(name);
        stack.push(value);
        return done(T('按名字在字典里找到 {#0}，它指向 {#1}。指针放上栈。', name, show(value)));
      }
      case 'STORE_NAME': case 'STORE_GLOBAL': {
        const name = code.names[arg];
        const names = op === 'STORE_NAME' ? frame.names! : this.globals;
        if (names !== this.globals) this.checkClassName(name, at);
        const old = names.get(name);
        const value = pop();
        names.set(name, value);
        return done(store(name, old, value));
      }
      case 'LOAD_CLOSURE': stack.push(cells[arg]); return done(T('把装着 {#0} 的格子放上栈，给里面的函数用。', cellName(arg)));
      case 'LOAD_DEREF': case 'LOAD_CLASSDEREF': {
        const name = cellName(arg);
        const value = (op === 'LOAD_CLASSDEREF' ? frame.names!.get(name) : undefined) ?? cells[arg].value;
        if (!value) throw arg < code.cellvars.length ? new PyRaise('UnboundLocalError', `local variable '${name}' referenced before assignment`) : new PyRaise('NameError', `free variable '${name}' referenced before assignment in enclosing scope`);
        stack.push(value);
        return done(T('从格子里取出 {#0}，它指向 {#1}。指针放上栈。', name, show(value)));
      }
      case 'STORE_DEREF': { const old = cells[arg].value; cells[arg].value = pop(); return done(store(cellName(arg), old, cells[arg].value!)); }
      case 'POP_TOP': return done(T('{#0} 没有人用，从栈上拿掉。', show(pop())));
      case 'ROT_TWO': stack.push(...[pop(), pop()]); return done(T('只调整栈上指针的顺序，对象没有动。'));
      case 'ROT_THREE': { const [a, b, c] = [pop(), pop(), pop()]; stack.push(a, c, b); return done(T('只调整栈上指针的顺序，对象没有动。')); }
      case 'DUP_TOP': stack.push(top()); return done(T('栈顶的指针再放一个，指的还是同一个对象。'));
      case 'DUP_TOP_TWO': stack.push(top(2), top(1)); return done(T('栈顶的指针再放一个，指的还是同一个对象。'));
      case 'UNARY_NOT': { const value = !this.truth(top()); const old = pop(); stack.push(this.bool(value)); return done(T('{#0} 算{#1}，所以 not 得到 {#2}。', show(old), value ? T('假') : T('真'), show(top()))); }
      case 'UNARY_NEGATIVE': case 'UNARY_POSITIVE': case 'UNARY_INVERT': {
        const sign = op === 'UNARY_NEGATIVE' ? '-' : op === 'UNARY_POSITIVE' ? '+' : '~';
        const old = top();
        const value = this.unary(sign, old);
        stack[stack.length - 1] = value;
        return done(T('{#0}{#1} 得到 {#2}。', sign, show(old), show(value)));
      }
      case 'COMPARE_OP': {
        const compare = PY_COMPARE_OPS[arg];
        const [right, left] = [top(1), top(2)];
        const result = this.compareOp(compare, left, right);
        stack.splice(-2, 2, result);
        return done(sentences([T('{#0} {#1} {#2} 得到 {#3}。', show(left), compare, show(right), show(result)), compare.startsWith('is') && T('is 只看两个指针是不是同一个，不用问类型。')]));
      }
      case 'BUILD_TUPLE': { const items = arg ? stack.splice(-arg) as PyObj[] : []; stack.push(this.tuple(items)); return done(T('把栈上的 {#0} 个指针装进新的元组 {#1}。', arg, show(top()))); }
      case 'BUILD_LIST': { const items = arg ? stack.splice(-arg) as PyObj[] : []; stack.push(this.list(items)); return done(T('把栈上的 {#0} 个指针装进新的列表 {#1}。', arg, show(top()))); }
      case 'UNPACK_SEQUENCE': {
        const from = top();
        const items = this.unpack(from, arg);
        pop(); stack.push(...items.reverse());
        return done(T('把 {#0} 拆开，里面的 {#1} 个指针放上栈。', show(from), arg));
      }
      case 'STORE_SUBSCR': {
        const [key, target, value] = [top(1), top(2), top(3)];
        this.setItem(target, key, value);
        stack.splice(-3);
        return done(T('把 {#0} 的下标 {#1} 换成指向 {#2} 的指针。', show(target), show(key), show(value)));
      }
      case 'LOAD_ATTR': {
        const from = top();
        const value = this.getAttribute(from, code.names[arg]);
        stack[stack.length - 1] = value;
        return done(T('{#0} 的 {#1} 是 {#2}。', show(from), code.names[arg], show(value)));
      }
      case 'STORE_ATTR': {
        const [target, value] = [top(1), top(2)];
        this.setAttribute(target, code.names[arg], value);
        stack.splice(-2);
        return done(target.k === 'instance'
          ? T('在 {#0} 自己的字典里，把 {#1} 指向 {#2}。', show(target), code.names[arg], show(value))
          : T('把 {#0} 的 {#1} 指向 {#2}。', show(target), code.names[arg], show(value)));
      }
      case 'LOAD_METHOD': {
        const self = top();
        const { value, unbound } = this.getMethod(self, code.names[arg]);
        stack.pop();
        if (unbound) stack.push(value, self); else stack.push(undefined, value);
        return done(unbound
          ? T('在 {#0} 的类里找到函数 {#1}。它和对象的指针一起放上栈，不用先造一个方法对象。', show(self), code.names[arg])
          : T('{#0} 的 {#1} 是 {#2}，指针放上栈。', show(self), code.names[arg], show(value)));
      }
      case 'CALL_METHOD': case 'CALL_FUNCTION': {
        const args = arg ? stack.slice(-arg) as PyObj[] : [];
        let callee = stack[stack.length - arg - 1]!;
        let drop = arg + 1;
        if (op === 'CALL_METHOD') { const under = stack[stack.length - arg - 2]; drop++; if (under) { args.unshift(callee); callee = under; } }
        const value = this.call(callee, args);
        stack.length -= drop;
        stack.push(value);
        return done(T('调用结束，返回的 {#0} 放上栈。函数和参数的指针从栈上拿掉。', show(value)));
      }
      case 'LOAD_BUILD_CLASS': stack.push(this.pooled('__build_class__', () => ({ id: --this.fixed, cls: this.types.builtin_function_or_method, shared: true, k: 'builtin', name: '__build_class__' }))); return done(T('class 也是一次函数调用：先放上内置的 __build_class__。'));
      case 'MAKE_FUNCTION': {
        const [qualname, body] = [pop(), pop() as PyCodeObj];
        const closure = arg & 8 ? pop() as PyTupleObj : undefined;
        const defaults = arg & 1 ? pop() as PyTupleObj : undefined;
        const doc = body.table.items[0]?.k === 'str' ? body.table.items[0] : undefined;
        // The function around the body of a class lives only until the class is finished.
        const make = () => this.make<PyFuncObj>(this.types.function, { k: 'func', code: body, defaults, closure, name: body.code.name, qualname: (qualname as { v: string }).v, doc, dict: new Map() });
        stack.push(body.code.block.type === 'class' ? this.besides(make) : make());
        return done(T('def 执行到这里才造出函数对象 {#0}，它指向代码对象 {#1}。', show(top()), body.code.name));
      }
      case 'GET_ITER': { const from = top(); const value = this.getIter(from); stack[stack.length - 1] = value; return done(T('问 {#0} 要一个迭代器，得到 {#1}。', show(from), show(value))); }
      case 'FOR_ITER': {
        const from = top();
        const value = this.next(from);
        if (!value) { pop(); return done(T('{#0} 已经取完，循环结束。', show(from)), jump()); }
        stack.push(value);
        return done(T('从 {#0} 取出下一个：{#1}。', show(from), show(value)));
      }
      case 'JUMP_FORWARD': case 'JUMP_ABSOLUTE': return { at: jump() };
      case 'POP_JUMP_IF_FALSE': case 'POP_JUMP_IF_TRUE': case 'JUMP_IF_FALSE_OR_POP': case 'JUMP_IF_TRUE_OR_POP': {
        const value = top();
        const truth = this.truth(value);
        const jumps = truth === op.includes('TRUE');
        if (op.startsWith('POP') || !jumps) pop();
        return done(T('{#0} 算{#1}，{#2}。', show(value), truth ? T('真') : T('假'), jumps ? T('跳到位置 {#0}', jump() * 2) : T('不跳')), jumps ? jump() : undefined);
      }
      case 'RETURN_VALUE': {
        const value = top();
        done(frame.names === this.globals ? T('模块执行完了，按规定返回 None。') : T('{#0} 返回 {#1}。接着拿掉它的栈帧，里面的引用都减 1。', frame.name, show(value)));
        return { value: pop() };
      }
      default: throw new PyStop(op);
    }
  }
  private builtin(name: string): PyObj {
    const found = this.builtins.get(name);
    if (found) return found;
    if (PY_BUILTIN_NAMES.has(name)) throw new PyStop(T('这一页没有内置的 {#0}。', name));
    throw new PyRaise('NameError', `name '${name}' is not defined`);
  }
  private checkClassName(name: string, at: number) {
    if (at < 4 || name === '__classcell__' || name === '__doc__') return;
    if (isDunder(name) && (!PY_SPECIAL.has(name) || name === '__module__' || name === '__qualname__' || name === '__ipow__')) throw new PyStop(T('这一页的类不能定义 {#0}。', name));
  }

  // ---------- calling ----------
  call(callee: PyObj, args: PyObj[]): PyObj {
    const slot = pyCallSlot(callee.cls);
    if (callee.k !== 'super' && !slot) { this.note({ where: callee.cls.name, what: 'tp_call', found: '—', state: 'miss' }); throw new PyRaise('TypeError', `'${callee.cls.name}' object is not callable`); }
    const entry = this.note({ where: callee.cls.name, what: 'tp_call', found: slot ?? '—', state: 'yes' });
    const value = this.callThrough(callee, args);
    entry.result = pyPointer(value);
    return value;
  }
  private callThrough(callee: PyObj, args: PyObj[]): PyObj {
    switch (callee.k) {
      case 'func': return this.callFunction(callee, args);
      case 'method': return this.callThrough(callee.func, [callee.self, ...args]);
      case 'type': return this.callType(callee, args);
      case 'builtin': return this.callBuiltin(callee.name, callee.self ? [callee.self, ...args] : args);
      case 'instance': { const all = this.besides(() => this.tuple(args)); return this.holding([all], () => this.special(callee, '__call__', args)!); }
      default: throw new PyStop(T('这一页不能这样调用 {#0}。', callee.cls.name));
    }
  }
  /** Calls a special method that the class defines; undefined when it has none. */
  private special(self: PyObj, name: string, args: PyObj[]): PyObj | undefined {
    if (!self.cls.user) return undefined;
    const known = pyLookup(self.cls, name);
    const slot = this.note({ where: self.cls.name, what: name, found: known ? pyFoundIn(known.found, known.from) : '—', state: known ? 'yes' : 'miss' });
    if (!known) return undefined;
    const { found } = known;
    const value = this.holding([found], () => (found.k === 'func' ? this.callFunction(found, [self, ...args]) : this.call(found, args)));
    slot.result = pyPointer(value);
    if (value === this.notImplemented) slot.state = 'no';
    return value;
  }
  private callFunction(func: PyFuncObj, args: PyObj[]): PyObj {
    const { code } = func.code;
    const [defaults, given] = [func.defaults?.items ?? [], args.length];
    if (this.frames.length > PY_RUN.depth) throw new PyStop(T('调用套得太深，这一页最多 {#0} 层。', PY_RUN.depth));
    if (given > code.argcount) throw new PyRaise('TypeError', `${func.name}() takes ${defaults.length ? `from ${code.argcount - defaults.length} to ${code.argcount}` : code.argcount} positional argument${defaults.length || code.argcount !== 1 ? 's' : ''} but ${given} ${given === 1 ? 'was' : 'were'} given`);
    const missing = code.varnames.slice(given, code.argcount - defaults.length).map((name) => `'${name}'`);
    if (missing.length) throw new PyRaise('TypeError', `${func.name}() missing ${missing.length} required positional argument${missing.length === 1 ? '' : 's'}: ${missing.length < 3 ? missing.join(' and ') : `${missing.slice(0, -1).join(', ')}, and ${missing[missing.length - 1]}`}`);
    const all = [...args, ...defaults.slice(defaults.length - (code.argcount - given))].slice(0, code.argcount);
    if (given === code.argcount) all.length = given;
    const fast: (PyObj | undefined)[] = code.varnames.map((_, index) => all[index]);
    // Told before anything new is made: whoever listens counts the references, and what nobody holds yet would be freed.
    if (this.frames.length) this.say('lookup', T('函数 {#0} 也是对象。它的类型 function 的 tp_call 找出代码对象，让解释器执行。', func.qualname));
    const cells = [...code.cellvars.map((name) => {
      const place = code.varnames.indexOf(name);
      const cell = this.make<PyCellObj>(this.types.cell, { k: 'cell', value: place >= 0 && place < code.argcount ? fast[place] : undefined });
      if (place >= 0 && place < code.argcount) fast[place] = undefined;
      return cell;
    }), ...(func.closure?.items ?? []) as PyCellObj[]];
    const frame: PyRunFrame = { name: func.name, code: func.code, at: 0, stack: [], fast, cells, tries: [] };
    this.frames.push(frame);
    const { aside } = this;
    this.aside = false;
    try {
      this.say('enter', T('新的栈帧：{#0}。参数是指针，被指的对象各多一个引用。', func.qualname));
      return this.run(frame);
    } finally { this.frames.pop(); this.aside = aside; }
  }
  private callType(type: PyTypeObj, args: PyObj[]): PyObj {
    if (!type.user && type !== this.types.object) return this.callBuiltinType(type, args);
    const all = this.besides(() => this.tuple(args));
    return this.holding([all], () => {
      const own = pyLookup(type, '__new__');
      let made: PyObj;
      if (own) {
        const slot = this.note({ where: type.name, what: 'tp_new', found: `slot_tp_new → ${pyFoundIn(own.found, own.from)}`, state: 'yes' });
        made = this.holding([own.found], () => (own.found.k === 'func' ? this.callFunction(own.found, [type, ...args]) : this.call(own.found, [type, ...args])));
        slot.result = pyPointer(made);
      } else {
        made = this.newObject(type, args, false);
        this.note({ where: type.name, what: 'tp_new', found: 'object_new', result: pyPointer(made), state: 'yes' });
      }
      return this.holding([made], () => {
        this.say('new', T('类 {#0} 的类型是 type，所以调用它就是 type_call。第一步 tp_new 在堆上造出 {#1}。', type.name, pyPointer(made)));
        if (!pyIsSubtype(made.cls, type)) return made;
        const init = pyLookup(made.cls, '__init__');
        if (!init) { if (args.length && !pyLookup(made.cls, '__new__')) throw new PyRaise('TypeError', `${type.name}() takes no arguments`); this.note({ where: made.cls.name, what: 'tp_init', found: 'object_init', state: 'yes' }); return made; }
        this.note({ where: made.cls.name, what: 'tp_init', found: `slot_tp_init → ${pyFoundIn(init.found, init.from)}`, state: 'yes' });
        this.say('init', T('第二步 tp_init 初始化 {#0}：找到 {#1}，把刚造的对象当 self 传进去。', pyPointer(made), pyFoundIn(init.found, init.from)));
        const result = this.holding([init.found], () => (init.found.k === 'func' ? this.callFunction(init.found, [made, ...args]) : this.call(init.found, args)));
        if (result !== this.none) throw new PyRaise('TypeError', `__init__() should return None, not '${result.cls.name}'`);
        return made;
      });
    });
  }
  /** object_new with its check for arguments nobody takes. */
  private newObject(type: PyTypeObj, args: PyObj[], explicit: boolean): PyObj {
    if (args.length) {
      if (explicit && pyLookup(type, '__new__')) throw new PyRaise('TypeError', 'object.__new__() takes exactly one argument (the type to instantiate)');
      if (!pyLookup(type, '__init__')) throw new PyRaise('TypeError', `${type.name}() takes no arguments`);
    }
    return this.make<PyInstance>(type, { k: 'instance', dict: new Map() });
  }
  private callBuiltinType(type: PyTypeObj, args: PyObj[]): PyObj {
    const count = (min: number, max: number) => { if (args.length < min || args.length > max) throw new PyStop(T('这一页不能这样调用 {#0}。', type.name)); };
    const [first] = args;
    const all = this.besides(() => this.tuple(args));
    return this.holding([all], () => {
      switch (type.name) {
        case 'type': count(1, 1); return first.cls;
        case 'bool': count(0, 1); return this.bool(first !== undefined && this.truth(first));
        case 'str': count(0, 1); return first ? this.toStr(first) : this.str('');
        case 'int': {
          count(0, 1);
          if (!first) return this.int(0n);
          if (first.k === 'int') return first;
          if (first.k === 'bool') return this.int(wholeOf(first)!);
          if (first.k === 'float') {
            if (!Number.isFinite(first.v)) throw Number.isNaN(first.v) ? new PyRaise('ValueError', 'cannot convert float NaN to integer') : new PyRaise('OverflowError', 'cannot convert float infinity to integer');
            return this.int(BigInt(Math.trunc(first.v)));
          }
          if (first.k === 'str') { if (/^\s*[+-]?\d+(_\d+)*\s*$/.test(first.v) && !/[^\x20-\x7e]/.test(first.v)) return this.int(BigInt(first.v.replace(/[\s_+]/g, ''))); throw new PyRaise('ValueError', `invalid literal for int() with base 10: ${this.repr(first)}`); }
          throw new PyRaise('TypeError', `int() argument must be a string, a bytes-like object or a number, not '${first.cls.name}'`);
        }
        case 'float': {
          count(0, 1);
          if (!first) return this.float(0);
          if (first.k === 'float') return first;
          if (wholeOf(first) !== undefined) return this.float(pyToFloat(wholeOf(first)!));
          if (first.k === 'str') { if (/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(first.v) && !/[^\x20-\x7e]/.test(first.v)) return this.float(Number(first.v)); if (/inf|nan|_|[^\x20-\x7e]/i.test(first.v)) throw new PyStop(T('这一页不能这样调用 {#0}。', 'float')); throw new PyRaise('ValueError', `could not convert string to float: ${this.repr(first)}`); }
          throw new PyRaise('TypeError', `float() argument must be a string or a number, not '${first.cls.name}'`);
        }
        case 'tuple': count(0, 1); return !first ? this.empty : first.k === 'tuple' ? first : this.tuple(this.collect(first));
        case 'list': {
          count(0, 1);
          if (!first) return this.list([]);
          const made = this.list([]) as PyObj & { k: 'list' };
          this.holding([made], () => { const known = this.known(first); const items = this.collect(first); if (known === undefined) for (const item of items) { made.items.push(item); pyGrow(made); } else { made.items = items; made.allocated = known; pyGrow(made); } });
          return made;
        }
        case 'range': {
          count(1, 3);
          const whole = args.map((value) => { if (wholeOf(value) === undefined) throw new PyRaise('TypeError', `'${value.cls.name}' object cannot be interpreted as an integer`); return value.k === 'bool' ? this.int(wholeOf(value)!) : value; });
          if (whole[2] && wholeOf(whole[2]) === 0n) throw new PyRaise('ValueError', 'range() arg 3 must not be zero');
          return this.make(this.types.range, { k: 'range', start: whole.length > 1 ? whole[0] : this.int(0n), stop: whole.length > 1 ? whole[1] : whole[0], step: whole[2] ?? this.int(1n) });
        }
        case 'super': return this.makeSuper(args);
        default: throw new PyStop(T('这一页不能这样调用 {#0}。', type.name));
      }
    });
  }
  private makeSuper(args: PyObj[]): PyObj {
    let [start, self] = args;
    if (!args.length) {
      const frame = this.here;
      const { code } = frame.code;
      if (frame.names) throw new PyRaise('RuntimeError', 'super(): no arguments');
      if (!code.argcount) throw new PyRaise('RuntimeError', 'super(): no arguments');
      const place = code.cellvars.indexOf(code.varnames[0]);
      self = (frame.fast[0] ?? (place >= 0 ? frame.cells[place].value : undefined))!;
      const cell = code.freevars.indexOf('__class__');
      if (!self) throw new PyRaise('RuntimeError', 'super(): arg[0] deleted');
      if (cell < 0) throw new PyRaise('RuntimeError', 'super(): __class__ cell not found');
      start = frame.cells[code.cellvars.length + cell].value!;
      if (!start) throw new PyRaise('RuntimeError', 'super(): empty __class__ cell');
    } else if (args.length !== 2 || start.k !== 'type') throw new PyStop(T('这一页不能这样调用 {#0}。', 'super'));
    const type = start as PyTypeObj;
    const selfType = self.k === 'type' && pyIsSubtype(self, type) ? self : self.cls;
    if (!pyIsSubtype(selfType, type)) throw new PyRaise('TypeError', 'super(type, obj): obj must be an instance or subtype of type');
    return this.make(this.types.super, { k: 'super', start: type, self, selfType });
  }
  private callBuiltin(name: string, args: PyObj[]): PyObj {
    const [first, second] = args;
    const count = (min: number, max = min) => { if (args.length < min || args.length > max) throw new PyStop(T('这一页不能这样调用 {#0}。', name)); };
    switch (name) {
      case '__build_class__': return this.buildClass(args);
      case 'print': {
        args.forEach((value, index) => { if (index) this.write(' '); this.write((this.besides(() => this.toStr(value)) as { v: string }).v); });
        this.write('\n');
        return this.none;
      }
      case 'len': count(1); return this.int(BigInt(this.length(first)));
      case 'repr': count(1); return this.toRepr(first);
      case 'abs': {
        count(1);
        const whole = wholeOf(first);
        if (first.k === 'int') return whole! < 0n ? this.int(-whole!) : first;
        if (whole !== undefined) return this.int(whole);
        if (first.k === 'float') return this.float(Math.abs(first.v));
        const value = this.special(first, '__abs__', []);
        if (!value) throw new PyRaise('TypeError', `bad operand type for abs(): '${first.cls.name}'`);
        return value;
      }
      case 'isinstance': case 'issubclass': {
        count(2);
        if (name === 'issubclass' && first.k !== 'type') throw new PyRaise('TypeError', 'issubclass() arg 1 must be a class');
        const type = name === 'isinstance' ? first.cls : first as PyTypeObj;
        const check = (of: PyObj): boolean => {
          if (of.k === 'tuple') return of.items.some(check);
          if (of.k !== 'type') throw new PyRaise('TypeError', `${name}() arg 2 must be a ${name === 'issubclass' ? 'class' : 'type'} or tuple of ${name === 'issubclass' ? 'classes' : 'types'}`);
          return pyIsSubtype(type, of);
        };
        return this.bool(check(second));
      }
      case 'id': count(1); return this.int(pyAddress(first));
      case 'iter': count(1); return this.getIter(first);
      case 'next': {
        count(1);
        if (first.k !== 'iter' && !pyDefines(first.cls, '__next__')) throw new PyRaise('TypeError', `'${first.cls.name}' object is not an iterator`);
        const value = this.next(first);
        if (!value) throw new PyRaise('StopIteration', '');
        return value;
      }
      case 'getsizeof': count(1); if (first.k === 'code') throw new PyStop(name); return this.int(BigInt(pySize(first)));
      case 'getrefcount': {
        count(1);
        if (first.shared) throw new PyStop(T('{#0} 整个解释器都在用，真正的计数每次都不同，这一页不给数。', pyPointer(first)));
        this.sweep();
        return this.int(BigInt(this.counts.get(first)!));
      }
      case 'append': {
        count(2);
        const list = first as PyObj & { k: 'list' };
        this.size(list.items.length + 1);
        list.items.push(second); pyGrow(list);
        return this.none;
      }
      case 'pop': {
        count(1);
        const list = first as PyObj & { k: 'list' };
        if (!list.items.length) throw new PyRaise('IndexError', 'pop from empty list');
        const value = list.items.pop()!;
        pyGrow(list);
        return value;
      }
      case 'join': {
        count(2);
        const parts = this.collect(second, "can only join an iterable").map((item, index) => { if (item.k !== 'str') throw new PyRaise('TypeError', `sequence item ${index}: expected str instance, ${item.cls.name} found`); return item; });
        return parts.length === 1 ? parts[0] : this.str(parts.map(({ v }) => v).join((first as { v: string }).v));
      }
      case 'object.__init__': return this.none;
      case 'object.__new__': {
        if (!first || first.k !== 'type') throw new PyStop(T('这一页不能这样调用 {#0}。', name));
        if (!first.user && first !== this.types.object) throw new PyRaise('TypeError', `object.__new__(${first.name}) is not safe, use ${first.name}.__new__()`);
        return this.newObject(first, args.slice(1), true);
      }
      case 'object.__repr__': count(1); return this.str(this.plainRepr(first));
      case 'object.__str__': count(1); return this.toRepr(first);
      default: throw new PyStop(name);
    }
  }
  private write(text: string) {
    this.output += text;
    if (this.output.length > 20_000 || this.output.split('\n').length > PY_RUN.lines) throw new PyStop(T('输出太长，这一页最多 {#0} 行。', PY_RUN.lines));
  }
  private buildClass([func, name, ...bases]: PyObj[]): PyObj {
    const text = (name as { v: string }).v;
    const [body, tuple] = [func as PyFuncObj, bases.length ? this.besides(() => this.tuple(bases)) : undefined];
    for (const base of bases) if (base.k !== 'type' || (!base.user && base !== this.types.object)) throw new PyStop(T('这一页的类只能继承自己写的类或 object，不能继承 {#0}。', pyPointer(base)));
    const names = new Map<string, PyObj>();
    this.holding([tuple], () => this.say('lookup', T('执行 class {#0} 的正文：名字都记进一个新的字典，这个字典后来就是类的内容。', text)));
    const frame: PyRunFrame = { name: body.name, code: body.code, at: 0, stack: [], fast: [], cells: [...body.code.code.cellvars.map(() => this.make<PyCellObj>(this.types.cell, { k: 'cell' })), ...(body.closure?.items ?? []) as PyCellObj[]], names, tries: [] };
    const cell = this.holding([tuple], () => { this.frames.push(frame); try { return this.run(frame); } finally { this.frames.pop(); } });
    const dict = new Map([...names].filter(([key]) => key !== '__qualname__' && key !== '__classcell__'));
    if (!dict.has('__doc__')) dict.set('__doc__', this.none);
    const parents = (tuple?.items ?? [this.types.object]) as PyTypeObj[];
    const type = this.make<PyTypeObj>(this.types.type, { k: 'type', name: text, qualname: (names.get('__qualname__') as { v: string }).v, user: true, bases: tuple ?? this.besides(() => this.tuple(parents)), base: undefined, mro: [], dict });
    const twice = parents.find((base, index) => parents.indexOf(base) < index);
    if (twice) throw new PyRaise('TypeError', `duplicate base class ${twice.name}`);
    const order = pyLinearize(type, parents);
    if (!order) throw new PyRaise('TypeError', `Cannot create a consistent method resolution\norder (MRO) for bases ${pyStuck(type, parents).join(', ')}`);
    type.mro = order;
    type.order = this.besides(() => this.tuple(order));
    type.base = parents.find((base) => base.user) ?? parents[0];
    if (cell.k === 'cell') cell.value = type;
    return type;
  }

  // ---------- operators ----------
  private binary(op: PyBinary, left: PyObj, right: PyObj, inplace: boolean): PyObj {
    if (op === '+' && left.k === 'str' && right.k === 'str') return this.attempt('BINARY_ADD', 'str + str', 'unicode_concatenate', () => (!left.v ? right : !right.v ? left : this.str(left.v + right.v)));
    const { inplace: own, slot } = PY_OPERATORS[op];
    if (inplace && pyDefines(left.cls, own)) {
      const result = this.attempt(left.cls.name, slot.replace('nb_', 'nb_inplace_'), slot.replace('nb_', 'slot_nb_inplace_'), () => this.special(left, own, [right])!);
      if (result !== this.notImplemented) return result;
    }
    const result = this.dispatch(op, left, right);
    if (result !== this.notImplemented) return result;
    const [before, after] = [pySequence(left.cls), pySequence(right.cls)];
    if (op === '+' && before) return this.attempt(left.cls.name, inplace && left.k === 'list' ? 'sq_inplace_concat' : 'sq_concat', inplace && left.k === 'list' ? 'list_inplace_concat' : before.concat, () => this.concat(left, right, inplace));
    // With *= a class of the program or a range stands in the way of the sequence on the right.
    if (op === '*' && (before || (after && !(inplace && (left.cls.user || left.k === 'range'))))) {
      const [many, times, type] = before ? [left, right, before] : [right, left, after!];
      const same = inplace && many === left && many.k === 'list';
      return this.attempt(many.cls.name, same ? 'sq_inplace_repeat' : 'sq_repeat', same ? 'list_inplace_repeat' : type.repeat, () => this.repeat(many, times, same));
    }
    const sign = op === '**' ? '** or pow()' : inplace ? `${op}=` : op;
    throw new PyRaise('TypeError', `unsupported operand type(s) for ${sign}: '${left.cls.name}' and '${right.cls.name}'${op === '>>' && !inplace && left.k === 'builtin' && left.name === 'print' ? '. Did you mean "print(<message>, file=<output_stream>)"?' : ''}`);
  }
  /** binary_op1 of Objects/abstract.c. */
  private dispatch(op: PyBinary, left: PyObj, right: PyObj): PyObj {
    const { slot } = PY_OPERATORS[op];
    const mine = pyBinarySlot(left.cls, op);
    let theirs = left.cls === right.cls ? undefined : pyBinarySlot(right.cls, op);
    if (theirs === mine) theirs = undefined;
    const run = (type: PyTypeObj, found: string) => this.attempt(type.name, slot, found, () => (type.user ? this.slotBinary(op, left, right) : this.compute(type, op, left, right)));
    if (!mine) this.note({ where: left.cls.name, what: slot, found: '—', state: 'miss' });
    if (mine) {
      if (theirs && pyIsSubtype(right.cls, left.cls)) { const result = run(right.cls, theirs); if (result !== this.notImplemented) return result; theirs = undefined; }
      const result = run(left.cls, mine);
      if (result !== this.notImplemented) return result;
    }
    if (theirs) return run(right.cls, theirs);
    if (!mine && left.cls !== right.cls) this.note({ where: right.cls.name, what: slot, found: '—', state: 'miss' });
    return this.notImplemented;
  }
  /** SLOT1BINFULL of Objects/typeobject.c: the function in the slot of every class of the program. */
  private slotBinary(op: PyBinary, self: PyObj, other: PyObj): PyObj {
    const { dunder, reflected } = PY_OPERATORS[op];
    const ours = (type: PyTypeObj) => type.user && pyBinarySlot(type, op) !== undefined;
    let both = self.cls !== other.cls && ours(other.cls);
    if (ours(self.cls)) {
      if (both && pyIsSubtype(other.cls, self.cls)) {
        const [a, b] = [pyLookup(self.cls, reflected), pyLookup(other.cls, reflected)];
        if (b && a?.found !== b.found) {
          const result = this.special(other, reflected, [self])!;
          if (result !== this.notImplemented) return result;
          both = false;
        }
      }
      const result = this.special(self, dunder, [other]) ?? this.notImplemented;
      if (result !== this.notImplemented || self.cls === other.cls) return result;
    }
    return (both ? this.special(other, reflected, [self]) : undefined) ?? this.notImplemented;
  }
  private compute(type: PyTypeObj, op: PyBinary, left: PyObj, right: PyObj): PyObj {
    if (type.name === 'str') return left.k === 'str' ? this.format(left.v, right) : this.notImplemented;
    const [a, b] = [wholeOf(left), wholeOf(right)];
    const wrap = (value: bigint | number | undefined): PyObj => {
      if (value === undefined) throw new PyStop(T('这一页不算 {#0} {#1} {#2}。', pyPointer(left), op, pyPointer(right)));
      return typeof value === 'bigint' ? this.int(value) : this.float(value);
    };
    if (type.name === 'float') {
      const [x, y] = [left, right].map((value) => (value.k === 'float' ? value.v : wholeOf(value)));
      if (x === undefined || y === undefined) return this.notImplemented;
      const [p, q] = [x, y].map((value) => (typeof value === 'bigint' ? pyToFloat(value) : value));
      return wrap(pyReal(op, p, q));
    }
    if (a === undefined || b === undefined) return this.notImplemented;
    if (left.k === 'bool' && right.k === 'bool' && '&|^'.includes(op)) return this.bool(op === '&' ? left.v && right.v : op === '|' ? left.v || right.v : left.v !== right.v);
    // A remainder by a longer number is the left operand itself.
    if (op === '%' && left.k === 'int' && b && pyShorter(a, b) && (a === 0n || a < 0n === b < 0n)) return left;
    return wrap(pyWhole(op, a, b));
  }
  private concat(left: PyObj, right: PyObj, inplace: boolean): PyObj {
    if (left.k === 'list' && inplace) {
      const known = this.known(right);
      const items = right === left ? [...left.items] : this.collect(right);
      if (known !== undefined && right.k !== 'iter') { left.items.push(...items); pyGrow(left); } else for (const item of items) { left.items.push(item); pyGrow(left); }
      this.size(left.items.length);
      return left;
    }
    if (left.k === 'list' && right.k === 'list') return this.list([...left.items, ...right.items]);
    if (left.k === 'tuple' && right.k === 'tuple') return !left.items.length ? right : !right.items.length ? left : this.tuple([...left.items, ...right.items]);
    throw new PyRaise('TypeError', left.k === 'str' ? `can only concatenate str (not "${right.cls.name}") to str` : `can only concatenate ${left.cls.name} (not "${right.cls.name}") to ${left.cls.name}`);
  }
  private repeat(many: PyObj, times: PyObj, inplace: boolean): PyObj {
    const count = wholeOf(times);
    if (count === undefined) throw new PyRaise('TypeError', `can't multiply sequence by non-int of type '${times.cls.name}'`);
    const length = many.k === 'str' ? [...many.v].length : (many as PyTupleObj).items.length;
    if (length && count * BigInt(length) > BigInt(PY_RUN.items)) throw new PyStop(T('列表太长，这一页最多 {#0} 项。', PY_RUN.items));
    const n = count < 0n ? 0 : length ? Number(count) : 0;
    if (many.k === 'str') return n === 1 && length ? many : this.str(many.v.repeat(n));
    const items = Array.from({ length: n }, () => (many as PyTupleObj).items).flat();
    if (many.k === 'tuple') return !length || n === 1 ? many : this.tuple(items);
    if (!inplace) return this.list(items);
    const list = many as PyObj & { k: 'list' };
    if (!length || n === 1) return list;
    list.items = items;
    if (n) pyGrow(list); else list.allocated = 0;
    return list;
  }
  private unary(sign: '-' | '+' | '~', value: PyObj): PyObj {
    const whole = wholeOf(value);
    if (whole !== undefined) return sign === '+' && value.k === 'int' ? value : this.int(sign === '-' ? -whole : sign === '~' ? ~whole : whole);
    if (value.k === 'float' && sign !== '~') return sign === '+' ? value : this.float(-value.v);
    const result = this.special(value, PY_UNARIES[sign].dunder, []);
    if (!result) throw new PyRaise('TypeError', `bad operand type for unary ${sign}: '${value.cls.name}'`);
    return result;
  }

  // ---------- comparing ----------
  private compareOp(op: PyCompare, left: PyObj, right: PyObj): PyObj {
    if (op === 'is' || op === 'is not') return this.bool((left === right) === (op === 'is'));
    if (op === 'in' || op === 'not in') return this.bool(this.contains(right, left) === (op === 'in'));
    return this.compare(op, left, right);
  }
  /** do_richcompare of Objects/object.c. */
  private compare(op: PyCompare, left: PyObj, right: PyObj): PyObj {
    const { swapped } = PY_COMPARISONS[op]!;
    let checked = false;
    if (left.cls !== right.cls && pyIsSubtype(right.cls, left.cls)) { checked = true; const result = this.compareSlot(swapped, right, left); if (result !== this.notImplemented) return result; }
    const result = this.compareSlot(op, left, right);
    if (result !== this.notImplemented) return result;
    if (!checked) { const other = this.compareSlot(swapped, right, left); if (other !== this.notImplemented) return other; }
    if (op === '==' || op === '!=') { this.note({ where: '==', what: 'v == w', found: 'do_richcompare', result: (left === right) === (op === '==') ? 'True' : 'False', state: 'yes' }); return this.bool((left === right) === (op === '==')); }
    throw new PyRaise('TypeError', `'${op}' not supported between instances of '${left.cls.name}' and '${right.cls.name}'`);
  }
  private compareSlot(op: PyCompare, self: PyObj, other: PyObj): PyObj {
    const { dunder } = PY_COMPARISONS[op]!;
    if (pyDefines(self.cls, dunder)) return this.attempt(self.cls.name, 'tp_richcompare', 'slot_tp_richcompare', () => this.special(self, dunder, [other])!);
    // A class with one of the methods has slot_tp_richcompare, which finds the wrapper of `object` for the others and packs the arguments.
    const wrapped = Object.values(PY_COMPARISONS).some((entry) => pyDefines(self.cls, entry!.dunder));
    return this.attempt(self.cls.name, 'tp_richcompare', wrapped ? `slot_tp_richcompare → object.${dunder}` : pyCompareSlot(self.cls), () => this.holding(wrapped ? [self, other, other] : [], () => this.compareBuiltin(op, self, other)));
  }
  private compareBuiltin(op: PyCompare, a: PyObj, b: PyObj): PyObj {
    const say = (order: number) => this.bool(op === '<' ? order < 0 : op === '<=' ? order <= 0 : op === '==' ? order === 0 : op === '!=' ? order !== 0 : op === '>' ? order > 0 : order >= 0);
    const [x, y] = [wholeOf(a), wholeOf(b)];
    if (x !== undefined) return y === undefined ? this.notImplemented : say(x < y ? -1 : x > y ? 1 : 0);
    if (a.k === 'float') {
      const right = b.k === 'float' ? b.v : y;
      if (right === undefined) return this.notImplemented;
      if (Number.isNaN(a.v) || Number.isNaN(right)) return this.bool(op === '!=');
      return say(a.v < right ? -1 : a.v > right ? 1 : 0);
    }
    if (a.k === 'str') return b.k === 'str' ? say(pyCompareText(a.v, b.v)) : this.notImplemented;
    if ((a.k === 'list' && b.k === 'list') || (a.k === 'tuple' && b.k === 'tuple')) {
      if (a.k === 'list' && (b as typeof a).items.length !== a.items.length && (op === '==' || op === '!=')) return this.bool(op === '!=');
      for (let i = 0; i < a.items.length && i < b.items.length; i++) {
        const [p, q] = [a.items[i], b.items[i]];
        if (p === q) continue;
        if (this.holding(a.k === 'list' ? [p, q] : [], () => this.same(p, q))) continue;
        return op === '==' ? this.no : op === '!=' ? this.yes : this.compare(op, p, q);
      }
      return say(a.items.length - b.items.length);
    }
    if (a.k === 'range' && b.k === 'range' && (op === '==' || op === '!=')) throw new PyStop(T('这一页不比较两个 range。'));
    if ((a.k === 'method' && b.k === 'method' || a.k === 'builtin' && b.k === 'builtin') && (op === '==' || op === '!=')) {
      const equal = a.k === 'method' ? a.func === (b as typeof a).func && a.self === (b as typeof a).self : a.name === (b as typeof a).name && a.self === (b as typeof a).self;
      return this.bool(equal === (op === '=='));
    }
    if (a.k === 'range' || a.k === 'method' || a.k === 'builtin') return this.notImplemented;
    // object_richcompare
    if (op === '==') return a === b ? this.yes : this.notImplemented;
    if (op === '!=') {
      const equal = pyDefines(a.cls, '__eq__') ? this.compareSlot('==', a, b) : a === b ? this.yes : this.notImplemented;
      return equal === this.notImplemented ? equal : this.bool(!this.truth(equal));
    }
    return this.notImplemented;
  }
  /** PyObject_RichCompareBool with ==: one and the same object is always equal to itself. */
  private same(a: PyObj, b: PyObj): boolean { return a === b || this.truth(this.compare('==', a, b)); }
  private contains(box: PyObj, value: PyObj): boolean {
    if (box.k === 'str') {
      if (value.k !== 'str') throw new PyRaise('TypeError', `'in <string>' requires string as left operand, not ${value.cls.name}`);
      return box.v.includes(value.v);
    }
    if (box.k === 'list' || box.k === 'tuple') { for (let i = 0; i < box.items.length; i++) { const item = box.items[i]; if (this.holding(box.k === 'list' ? [item] : [], () => this.same(value, item))) return true; } return false; }
    if (box.k === 'range' && wholeOf(value) !== undefined) {
      const [start, stop, step] = [box.start, box.stop, box.step].map((part) => wholeOf(part)!);
      const v = wholeOf(value)!;
      return (step > 0n ? v >= start && v < stop : v <= start && v > stop) && (v - start) % step === 0n;
    }
    const own = this.special(box, '__contains__', [value]);
    if (own) return this.truth(own);
    let from: PyObj;
    try { from = this.getIter(box); } catch (error) { if (error instanceof PyRaise) throw new PyRaise('TypeError', `argument of type '${box.cls.name}' is not iterable`); throw error; }
    return this.holding([from], () => { for (let item = this.next(from); item; item = this.next(from)) { const now = item; if (this.holding([now], () => this.same(value, now))) return true; } return false; });
  }
  truth(value: PyObj): boolean {
    switch (value.k) {
      case 'none': return false;
      case 'bool': return value.v;
      case 'int': return value.v !== 0n;
      case 'float': return value.v !== 0;
      case 'str': return value.v !== '';
      case 'list': case 'tuple': return value.items.length > 0;
      case 'range': return this.length(value) > 0;
      default: {
        if (!value.cls.user) return true;
        if (pyDefines(value.cls, '__bool__')) {
          const result = this.special(value, '__bool__', [])!;
          if (result.k !== 'bool') throw new PyRaise('TypeError', `__bool__ should return bool, returned ${result.cls.name}`);
          return result.v;
        }
        return pyDefines(value.cls, '__len__') ? this.length(value) > 0 : true;
      }
    }
  }
  private length(value: PyObj): number {
    if (value.k === 'str') return [...value.v].length;
    if (value.k === 'list' || value.k === 'tuple') return value.items.length;
    if (value.k === 'range') {
      const [start, stop, step] = [value.start, value.stop, value.step].map((part) => wholeOf(part)!);
      const gap = step > 0n ? stop - start : start - stop;
      const count = gap <= 0n ? 0n : (gap - 1n) / (step < 0n ? -step : step) + 1n;
      if (count > 9_007_199_254_740_991n) throw new PyStop(T('这个整数太大，这一页只算到 {#0} 位二进制。', 53));
      return Number(count);
    }
    const result = this.special(value, '__len__', []);
    if (!result) throw new PyRaise('TypeError', `object of type '${value.cls.name}' has no len()`);
    const whole = wholeOf(result);
    if (whole === undefined) throw new PyRaise('TypeError', `'${result.cls.name}' object cannot be interpreted as an integer`);
    if (whole < 0n) throw new PyRaise('ValueError', '__len__() should return >= 0');
    if (whole > 9_007_199_254_740_991n) throw new PyStop(T('这个整数太大，这一页只算到 {#0} 位二进制。', 53));
    return Number(whole);
  }

  // ---------- items and iteration ----------
  private getItem(box: PyObj, key: PyObj): PyObj {
    if (box.k === 'list' || box.k === 'tuple' || box.k === 'str' || box.k === 'range') {
      const index = wholeOf(key);
      if (index === undefined) throw new PyRaise('TypeError', box.k === 'str' ? 'string indices must be integers' : `${box.k} indices must be integers or slices, not ${key.cls.name}`);
      const length = this.length(box);
      const at = index < 0n ? index + BigInt(length) : index;
      if (at < 0n || at >= BigInt(length)) throw new PyRaise('IndexError', box.k === 'str' ? 'string index out of range' : box.k === 'range' ? 'range object index out of range' : `${box.k} index out of range`);
      if (box.k === 'str') return this.str([...box.v][Number(at)]);
      if (box.k === 'range') return this.int(wholeOf(box.start)! + at * wholeOf(box.step)!);
      return box.items[Number(at)];
    }
    const value = this.special(box, '__getitem__', [key]);
    if (!value) throw new PyRaise('TypeError', `'${box.cls.name}' object is not subscriptable`);
    return value;
  }
  private setItem(box: PyObj, key: PyObj, value: PyObj) {
    if (box.k === 'list') {
      const index = wholeOf(key);
      if (index === undefined) throw new PyRaise('TypeError', `list indices must be integers or slices, not ${key.cls.name}`);
      const at = index < 0n ? index + BigInt(box.items.length) : index;
      if (at < 0n || at >= BigInt(box.items.length)) throw new PyRaise('IndexError', 'list assignment index out of range');
      box.items[Number(at)] = value;
      return;
    }
    if (!this.special(box, '__setitem__', [key, value])) throw new PyRaise('TypeError', `'${box.cls.name}' object does not support item assignment`);
  }
  private getIter(value: PyObj): PyObj {
    const make = (cls: string, rest: Partial<PyIterObj> = {}) => this.make<PyIterObj>(this.types[cls], { k: 'iter', of: value, next: 0, stop: 0, step: 1, ...rest });
    switch (value.k) {
      case 'iter': return value;
      case 'list': return make('list_iterator');
      case 'tuple': return make('tuple_iterator');
      case 'str': return make('str_iterator');
      case 'range': {
        const [start, stop, step] = [value.start, value.stop, value.step].map((part) => Number(wholeOf(part)));
        if (![start, stop, step].every(Number.isSafeInteger)) throw new PyStop(T('这个整数太大，这一页只算到 {#0} 位二进制。', 53));
        return make('range_iterator', { of: undefined, next: start, stop, step });
      }
      default: {
        if (pyDefines(value.cls, '__iter__')) {
          const made = this.special(value, '__iter__', [])!;
          if (made.k !== 'iter' && !pyDefines(made.cls, '__next__')) throw new PyRaise('TypeError', `iter() returned non-iterator of type '${made.cls.name}'`);
          return made;
        }
        if (pyDefines(value.cls, '__getitem__')) return make('iterator');
        throw new PyRaise('TypeError', `'${value.cls.name}' object is not iterable`);
      }
    }
  }
  /** The next item, or undefined at the end. */
  private next(from: PyObj): PyObj | undefined {
    if (from.k !== 'iter') return this.untilEnd(['StopIteration'], () => this.special(from, '__next__', [])!);
    if (from.cls.name === 'range_iterator') {
      if (from.step > 0 ? from.next >= from.stop : from.next <= from.stop) return undefined;
      from.next += from.step;
      return this.int(BigInt(from.next - from.step));
    }
    const { of } = from;
    if (!of) return undefined;
    let value: PyObj | undefined;
    if (of.k === 'list' || of.k === 'tuple') value = of.items[from.next];
    else if (of.k === 'str') { const char = [...of.v][from.next]; value = char === undefined ? undefined : this.str(char); }
    else { const index = this.int(BigInt(from.next)); value = this.untilEnd(['IndexError', 'StopIteration'], () => this.holding([index], () => this.special(of, '__getitem__', [index])!)); }
    if (value) from.next++; else from.of = undefined;
    return value;
  }
  private untilEnd(kinds: string[], run: () => PyObj): PyObj | undefined {
    const [frames, holds] = [this.frames.length, this.holds.length];
    try { return run(); } catch (error) {
      if (!(error instanceof PyRaise) || !kinds.includes(error.kind)) throw error;
      this.frames.length = frames; this.holds.length = holds;
      return undefined;
    }
  }
  /** What a list allocates in advance; undefined when the length is unknown. */
  private known(value: PyObj): number | undefined { return value.k === 'list' || value.k === 'tuple' || value.k === 'str' || value.k === 'range' ? this.length(value) : undefined; }
  private collect(value: PyObj, complaint?: string): PyObj[] {
    if (value.k === 'list' || value.k === 'tuple') return [...value.items];
    if (value.cls.user || (value.k === 'iter' && value.of?.cls.user)) throw new PyStop(T('这一页不能一次取完自己写的类里的东西，请写成 for 循环。'));
    let from: PyObj;
    try { from = this.getIter(value); } catch (error) { if (complaint && error instanceof PyRaise) throw new PyRaise('TypeError', complaint); throw error; }
    const items: PyObj[] = [];
    this.holding([from], () => { for (let item = this.next(from); item; item = this.next(from)) { items.push(item); this.size(items.length); } });
    return items;
  }
  private unpack(from: PyObj, count: number): PyObj[] {
    if (from.k === 'list' || from.k === 'tuple') { if (from.items.length === count) return [...from.items]; }
    if (from.cls.user) throw new PyStop(T('这一页不能一次取完自己写的类里的东西，请写成 for 循环。'));
    const items = from.k === 'iter' || this.known(from) !== undefined ? this.collect(from) : undefined;
    if (!items) throw new PyRaise('TypeError', `cannot unpack non-iterable ${from.cls.name} object`);
    if (items.length < count) throw new PyRaise('ValueError', `not enough values to unpack (expected ${count}, got ${items.length})`);
    if (items.length > count) throw new PyRaise('ValueError', `too many values to unpack (expected ${count})`);
    return items;
  }

  // ---------- attributes ----------
  private missing(object: PyObj, name: string): never {
    if (pyLeftOut(object.k === 'type' ? object : object.cls, name) || (object.k === 'type' && pyLeftOut(this.types.type, name))) throw new PyStop(T('这一页没有 {#0} 的 {#1}。', object.k === 'type' ? object.name : object.cls.name, name));
    throw new PyRaise('AttributeError', object.k === 'type' ? `type object '${object.name}' has no attribute '${name}'` : `'${object.cls.name}' object has no attribute '${name}'`);
  }
  /** Methods of built-in types that this page has. */
  private native(type: PyTypeObj, name: string): PyObj | undefined {
    const own = (type.name === 'list' && (name === 'append' || name === 'pop')) || (type.name === 'str' && name === 'join');
    const common = ['__init__', '__new__', '__repr__', '__str__'].includes(name) && (type.user || type.name === 'object');
    if (!own && !common) return undefined;
    const full = own ? name : `object.${name}`;
    return this.pooled(`native ${full}`, () => ({ id: --this.fixed, cls: this.types[own ? 'method_descriptor' : name === '__new__' ? 'builtin_function_or_method' : 'wrapper_descriptor'], shared: true, k: 'builtin', name: full }));
  }
  private bind(found: PyObj, self: PyObj): PyObj {
    if (found.k === 'func') return this.make(this.types.method, { k: 'method', func: found, self });
    if (found.k === 'builtin' && (found.cls.name === 'method_descriptor' || found.cls.name === 'wrapper_descriptor')) return this.make(this.types[found.cls.name === 'method_descriptor' ? 'builtin_function_or_method' : 'method-wrapper'], { k: 'builtin', name: found.name, self });
    return found;
  }
  private search(type: PyTypeObj, name: string): PyObj | undefined {
    for (const from of type.mro) {
      const found = from.user ? from.dict.get(name) : undefined;
      if (type.user && from.user) this.note({ where: from.name, what: '__dict__', found: found ? name : '—', result: found ? pyPointer(found) : undefined, state: found ? 'yes' : 'miss' });
      if (found) return found;
    }
    const native = this.native(type, name);
    if (native) this.note({ where: name.startsWith('__') ? 'object' : type.name, what: '__dict__', found: name, result: pyPointer(native), state: 'yes' });
    return native;
  }
  getAttribute(object: PyObj, name: string): PyObj {
    if (name === '__class__') return object.cls;
    if (object.k === 'super') {
      const order = object.selfType.mro;
      for (const from of order.slice(order.indexOf(object.start) + 1)) {
        const found = from.dict.get(name) ?? (from === this.types.object ? this.native(from, name) : undefined);
        this.note({ where: from.name, what: '__dict__', found: found ? name : '—', result: found ? pyPointer(found) : undefined, state: found ? 'yes' : 'miss' });
        if (found) return object.self === object.selfType ? found : this.bind(found, object.self);
      }
      return this.missing(object, name);
    }
    if (object.k === 'type') {
      if (name === '__name__') return this.str(object.name, true);
      if (name === '__mro__') return object.order ??= { ...this.besides(() => this.tuple(object.mro)), id: --this.fixed, shared: true };
      if (name === '__bases__') return object.bases ?? this.tuple(object.base ? [object.base] : []);
      if (name === '__base__') return object.base ?? this.none;
      return this.search(object, name) ?? this.missing(object, name);
    }
    if (name === '__name__' && (object.k === 'func' || (object.k === 'method' && object.func.k === 'func'))) return this.str(object.k === 'func' ? object.name : (object.func as PyFuncObj).name, true);
    if (object.k === 'builtin' && name.startsWith('__')) throw new PyStop(T('这一页没有 {#0} 的 {#1}。', object.cls.name, name));
    const own = object.k === 'instance' || object.k === 'func' ? object.dict.get(name) : object.k === 'method' && object.func.k === 'func' ? object.func.dict.get(name) : undefined;
    if (own) { this.note({ where: pyPointer(object), what: '__dict__', found: name, result: pyPointer(own), state: 'yes' }); return own; }
    if (object.k === 'instance' && object.cls.user) this.note({ where: pyPointer(object), what: '__dict__', found: '—', state: 'miss' });
    const found = this.search(object.cls, name);
    // A method passes on what it does not know itself to its function.
    return found ? this.bind(found, object) : this.missing(object.k === 'method' ? object.func : object, name);
  }
  private getMethod(object: PyObj, name: string): { value: PyObj; unbound: boolean } {
    if (object.k === 'super' || object.k === 'type' || name === '__class__' || !(object.k === 'instance' || object.k === 'list' || object.k === 'str')) return { value: this.getAttribute(object, name), unbound: false };
    const own = object.k === 'instance' ? object.dict.get(name) : undefined;
    if (own) return { value: this.getAttribute(object, name), unbound: false };
    if (object.k === 'instance' && object.cls.user) this.note({ where: pyPointer(object), what: '__dict__', found: '—', state: 'miss' });
    const found = this.search(object.cls, name) ?? this.missing(object, name);
    return found.k === 'func' || (found.k === 'builtin' && found.cls.name !== 'builtin_function_or_method') ? { value: found, unbound: true } : { value: found, unbound: false };
  }
  private setAttribute(object: PyObj, name: string, value: PyObj) {
    // On an object of the program such a name is an attribute like any other; the operators do not look there.
    if (isDunder(name) && !(((object.k === 'type' && object.user) || object.k === 'instance') && PY_SPECIAL.has(name) && !['__module__', '__qualname__', '__ipow__', '__new__', '__doc__'].includes(name))) throw new PyStop(T('这一页不能给 {#0} 的 {#1} 赋值。', pyPointer(object), name));
    if (object.k === 'type') {
      if (!object.user) throw new PyRaise('TypeError', `can't set attributes of built-in/extension type '${object.name}'`);
      object.dict.set(name, value);
      return;
    }
    if (object.k === 'func' || (object.k === 'instance' && object.cls.user)) { object.dict.set(name, value); return; }
    if (this.native(object.cls, name)) throw new PyRaise('AttributeError', `'${object.cls.name}' object attribute '${name}' is read-only`);
    this.missing(object, name);
  }

  // ---------- text ----------
  toStr(value: PyObj): PyObj {
    if (value.k === 'str') return value;
    if (pyDefines(value.cls, '__str__')) {
      const made = this.attempt(value.cls.name, 'tp_str', 'slot_tp_str', () => this.special(value, '__str__', [])!);
      if (made.k !== 'str') throw new PyRaise('TypeError', `__str__ returned non-string (type ${made.cls.name})`);
      return made;
    }
    return this.toRepr(value, [], '__str__');
  }
  private toRepr(value: PyObj, open: PyObj[] = [], asked = '__repr__'): PyObj {
    if (pyDefines(value.cls, '__repr__')) {
      const made = this.attempt(value.cls.name, 'tp_repr', 'slot_tp_repr', () => this.special(value, '__repr__', [])!);
      if (made.k !== 'str') throw new PyRaise('TypeError', `${asked} returned non-string (type ${made.cls.name})`);
      return made;
    }
    return this.str(this.repr(value, open));
  }
  private repr(value: PyObj, open: PyObj[] = []): string {
    const inner = (item: PyObj) => (this.toRepr(item, [...open, value]) as { v: string }).v;
    switch (value.k) {
      case 'none': return 'None';
      case 'notimpl': return 'NotImplemented';
      case 'bool': return value.v ? 'True' : 'False';
      case 'int': return String(value.v);
      case 'float': return pyFloatText(value.v);
      case 'str': if (/[\x80-\xa0\xad]|[^\x00-\u{ffff}]/u.test(value.v) && /[\p{C}\p{Z}]/u.test(value.v.replace(/ /g, ''))) throw new PyStop(T('这一页写不出这个字符串的 repr。')); return pyStringText(value.v);
      case 'tuple': return open.includes(value) ? '(...)' : `(${this.holding([value], () => value.items.map(inner)).join(', ')}${value.items.length === 1 ? ',' : ''})`;
      case 'list': return open.includes(value) ? '[...]' : `[${this.holding([value], () => value.items.map(inner)).join(', ')}]`;
      case 'range': return `range(${inner(value.start)}, ${inner(value.stop)}${wholeOf(value.step) === 1n ? '' : `, ${inner(value.step)}`})`;
      case 'type': return `<class '${value.user ? '__main__.' : ''}${value.qualname}'>`;
      case 'func': return `<function ${value.qualname} at ${hex(value)}>`;
      case 'method': return `<bound method ${value.func.k === 'func' ? value.func.qualname : '?'} of ${inner(value.self)}>`;
      case 'builtin': if (value.cls.name !== 'builtin_function_or_method' || value.name.includes('.')) throw new PyStop(T('这一页写不出 {#0} 的 repr。', value.cls.name)); return value.self ? `<built-in method ${value.name} of ${value.self.cls.name} object at ${hex(value.self)}>` : `<built-in function ${value.name}>`;
      case 'super': return `<super: <class '${value.start.name}'>, <${value.selfType.name} object>>`;
      default: return this.plainRepr(value);
    }
  }
  private plainRepr(value: PyObj): string { return `<${value.cls.user ? '__main__.' : ''}${value.cls.qualname} object at ${hex(value)}>`; }
  /** The % of strings: %s, %r, %d, %i and %f with width and precision. */
  private format(text: string, given: PyObj): PyObj {
    const args = given.k === 'tuple' ? given.items : [given];
    let used = 0;
    let made = '';
    const pattern = /%(?:([-+ 0#]*)(\d*)(?:\.(\d*))?(.)|$)/gsu;
    let last = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      made += text.slice(last, match.index); last = match.index + match[0].length;
      const [whole, flags, width, places, kind] = match;
      if (whole === '%') throw new PyRaise('ValueError', 'incomplete format');
      if (kind === '%' && whole === '%%') { made += '%'; continue; }
      if (!'srdif'.includes(kind) || flags.includes('#') || Number(width) > 200 || Number(places ?? 0) > 60) throw new PyStop(T('这一页的 % 只认 %s、%r、%d、%i、%f 和 %%。'));
      if (used >= args.length) throw new PyRaise('TypeError', 'not enough arguments for format string');
      const value = args[used++];
      let part: string;
      let numeric = true;
      if (kind === 's' || kind === 'r') { part = ((kind === 's' ? this.toStr(value) : this.toRepr(value)) as { v: string }).v; if (places !== undefined) part = [...part].slice(0, Number(places)).join(''); numeric = false; }
      else if (kind === 'f') {
        const real = value.k === 'float' ? value.v : wholeOf(value);
        if (real === undefined) throw new PyRaise('TypeError', `must be real number, not ${value.cls.name}`);
        part = pyFixed(typeof real === 'bigint' ? pyToFloat(real) : real, places === undefined ? 6 : Number(places));
      } else {
        const real = value.k === 'float' ? (Number.isFinite(value.v) ? BigInt(Math.trunc(value.v)) : undefined) : wholeOf(value);
        if (real === undefined) { if (value.k === 'float') throw new PyStop(T('这一页的 % 只认 %s、%r、%d、%i、%f 和 %%。')); throw new PyRaise('TypeError', `%${kind} format: a number is required, not ${value.cls.name}`); }
        part = String(real);
        if (places) part = part.replace(/\d+/, (digits) => digits.padStart(Number(places), '0'));
      }
      if (numeric && !part.startsWith('-')) part = `${flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : ''}${part}`;
      const gap = Number(width) - [...part].length;
      if (gap > 0) part = flags.includes('-') ? part + ' '.repeat(gap) : numeric && flags.includes('0') ? part.replace(/^[-+ ]?/, (sign) => sign + '0'.repeat(gap)) : ' '.repeat(gap) + part;
      made += part;
    }
    if (used < args.length && (given.k === 'tuple' || !['list', 'range'].includes(given.k) && !(given.cls.user && pyDefines(given.cls, '__getitem__')))) throw new PyRaise('TypeError', 'not all arguments converted during string formatting');
    return this.str(made + text.slice(last));
  }
}

export const pyFoundIn = (found: PyObj, from: PyTypeObj) => (found.k === 'func' ? found.qualname : `${from.name}: ${pyPointer(found)}`);
/** The classes at the front of the lists that could not be merged. */
function pyStuck(type: PyTypeObj, bases: PyTypeObj[]): string[] {
  const lists = [...bases.map((base) => [...base.mro]), [...bases]];
  for (;;) {
    const next = lists.find((list) => list.length && !lists.some((other) => other.indexOf(list[0]) > 0))?.[0];
    if (!next) return [...new Set(lists.filter((list) => list.length).map(([first]) => first.name))];
    for (const list of lists) if (list[0] === next) list.shift();
    void type;
  }
}
/** list_resize: room for the new length, with some to spare. */
function pyGrow(list: PyObj & { k: 'list' }) {
  const size = list.items.length;
  if (list.allocated >= size && size >= Math.floor(list.allocated / 2)) return;
  list.allocated = size ? size + Math.floor(size / 8) + (size < 9 ? 3 : 6) : 0;
}
/** Is |a| shorter than |b| in digits of 30 bits, or as long with a smaller first digit? */
function pyShorter(a: bigint, b: bigint): boolean {
  const parts = (value: bigint) => { const size = Math.ceil(pyBits(value) / 30); return { size: value ? size : 0, first: (value < 0n ? -value : value) >> BigInt(30 * (size - 1)) }; };
  const [x, y] = [parts(a), parts(b)];
  if (x.size <= 1 && y.size <= 1) return false;
  return x.size < y.size || (x.size === y.size && x.first < y.first);
}
