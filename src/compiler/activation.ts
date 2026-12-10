import { T } from '../i18n';
import { tokenize } from './lexer';
import { arithmetic, evaluateBinary } from './operations';
import { CompileError, type DataType, type NodeBase, type Value } from './model';

// Lab 33: activation records on a word-addressed memory. Functions may be written inside functions;
// an inner function reaches its outer function's variables through an access link (or a display),
// while the control link only leads back to the caller. Everything below runs for real.

/** Memory map, in words: code from 0, static data from 400, the stack grows down from 999. */
export const CODE_LIMIT = 400;
export const STATIC_BASE = 400;
export const STACK_TOP = 1000;
export const STACK_WORDS = 400;
export const STACK_FLOOR = STACK_TOP - STACK_WORDS;
export const RUN_BUDGET = 5000;
export const MAX_FUNCTIONS = 24;
export const MAX_DEPTH = 6;
export const MAX_PARAMS = 8;
export const MAX_LOCALS = 32;
export const MAX_GLOBALS = 32;
const RUN_FRAMES = 80;
const REFERENCE_DEPTH = 200;
const REFERENCE_STEPS = 100_000;

/* ------------------------------------------------------------------ syntax */

export type NestedExpr = NodeBase &
  (
    | { kind: 'literal'; value: Value }
    | { kind: 'name'; name: string }
    | { kind: 'call'; name: string; args: NestedExpr[] }
    | { kind: 'binary'; operator: string; left: NestedExpr; right: NestedExpr }
    | { kind: 'neg'; operand: NestedExpr }
  );
export type NestedStmt = NodeBase &
  (
    | { kind: 'declare'; name: string; dataType: DataType; value: NestedExpr }
    | { kind: 'assign'; name: string; value: NestedExpr }
    | { kind: 'print' | 'return' | 'discard'; value: NestedExpr }
    | { kind: 'block'; body: NestedStmt[] }
    | { kind: 'if'; condition: NestedExpr; then: NestedStmt; otherwise?: NestedStmt }
    | { kind: 'while'; condition: NestedExpr; body: NestedStmt }
    | { kind: 'function'; fn: NestedFunction }
  );
export interface NestedParam extends NodeBase {
  name: string;
  dataType: DataType;
}
export interface NestedFunction extends NodeBase {
  name: string;
  returnType: DataType;
  params: NestedParam[];
  body: NestedStmt[];
  /** Where the name is written, for diagnostics that point at the header. */
  head: { start: number; end: number };
}
export type TopItem =
  | (NodeBase & { kind: 'global'; name: string; dataType: DataType; value: Value })
  | (NodeBase & { kind: 'function'; fn: NestedFunction });

const precedence: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4 };

export function parseNested(source: string): TopItem[] {
  const { tokens } = tokenize(source, { functions: true });
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  let functionCount = 0;
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const fail = (message: string, at: { start: number; end: number } = peek()): never => {
    throw new CompileError({ stage: 'activation', message, start: at.start, end: at.end });
  };
  const take = (expected?: string) => {
    if (expected && peek().text !== expected) fail(T('期望「{#0}」，实际读到「{#1}」。', expected, peek().text));
    return tokens[cursor++];
  };
  const name = () => {
    if (peek().kind !== 'identifier') fail(T('这里需要 ASCII 标识符。'));
    return take();
  };
  const type = (): DataType => {
    if (peek().text !== 'int' && peek().text !== 'bool') fail(T('参数和返回值的类型只能是 int 或 bool。'));
    return take().text as DataType;
  };
  const node = (start: number) => ({ id: serial++, start, end: tokens[cursor - 1].end });
  function nested<R>(read: () => R): R {
    if (++nesting > 64) fail(T('语法嵌套超过 64 层，请缩小示例。'));
    try {
      return read();
    } finally {
      nesting--;
    }
  }
  const startsFunction = () =>
    (peek().text === 'int' || peek().text === 'bool') && peek(1).kind === 'identifier' && peek(2).text === '(';

  function primary(): NestedExpr {
    const token = peek();
    if (token.text === '-') {
      take();
      const operand = nested(primary);
      return { kind: 'neg', operand, ...node(token.start) };
    }
    if (token.kind === 'number' || token.text === 'true' || token.text === 'false') {
      take();
      const value = token.kind === 'number' ? Number(token.text) : token.text === 'true';
      if (typeof value === 'number' && !Number.isSafeInteger(value)) fail(T('整数字面量超出安全整数范围。'), token);
      return { kind: 'literal', value, ...node(token.start) };
    }
    if (token.kind === 'identifier') {
      take();
      if (peek().text !== '(') return { kind: 'name', name: token.text, ...node(token.start) };
      take('(');
      const args: NestedExpr[] = [];
      if (peek().text !== ')') {
        for (;;) {
          if (args.length === MAX_PARAMS) fail(T('一次调用最多传入 8 个实参。'));
          args.push(nested(expression));
          if (peek().text !== ',') break;
          take(',');
        }
      }
      take(')');
      return { kind: 'call', name: token.text, args, ...node(token.start) };
    }
    if (token.text === '(') {
      take();
      const value = nested(expression);
      take(')');
      return value;
    }
    return fail(T('期望表达式，实际读到「{#0}」。', token.text));
  }
  function expression(min = 1): NestedExpr {
    let left = primary();
    while ((precedence[peek().text] ?? 0) >= min) {
      const operator = take().text;
      const right = nested(() => expression(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function definition(): NestedFunction {
    if (++functionCount > MAX_FUNCTIONS) fail(T('最多定义 {#0} 个函数（含 main）。', MAX_FUNCTIONS));
    const start = peek().start;
    const returnType = type();
    const identifier = name();
    take('(');
    const params: NestedParam[] = [];
    if (peek().text !== ')') {
      for (;;) {
        if (params.length === MAX_PARAMS) fail(T('每个函数最多 8 个形参。'));
        const at = peek().start;
        const dataType = type();
        const param = name();
        params.push({ name: param.text, dataType, ...node(at) });
        if (peek().text !== ',') break;
        take(',');
      }
    }
    take(')');
    if (peek().text !== '{') fail(T('函数体需要花括号；不支持函数原型。'));
    take('{');
    const body: NestedStmt[] = [];
    while (peek().text !== '}' && peek().kind !== 'eof') body.push(nested(statement));
    take('}');
    return { name: identifier.text, returnType, params, body, head: { start: identifier.start, end: identifier.end }, ...node(start) };
  }
  function statement(): NestedStmt {
    const token = peek();
    if (startsFunction()) {
      const fn = definition();
      return { kind: 'function', fn, id: serial++, start: fn.start, end: fn.end };
    }
    if (token.text === '{') {
      take();
      const body: NestedStmt[] = [];
      while (peek().text !== '}' && peek().kind !== 'eof') body.push(nested(statement));
      take('}');
      return { kind: 'block', body, ...node(token.start) };
    }
    if (token.text === 'if' || token.text === 'while') {
      take();
      take('(');
      const condition = expression();
      take(')');
      if (peek().text !== '{') fail(T('if / while 的主体需要花括号。'));
      const body = nested(statement);
      if (token.text === 'while') return { kind: 'while', condition, body, ...node(token.start) };
      let otherwise: NestedStmt | undefined;
      if (peek().text === 'else') {
        take();
        if (peek().text !== '{') fail(T('else 的主体需要花括号。'));
        otherwise = nested(statement);
      }
      return { kind: 'if', condition, then: body, otherwise, ...node(token.start) };
    }
    if (token.text === 'int' || token.text === 'bool') {
      const dataType = type();
      const identifier = name();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'declare', name: identifier.text, dataType, value, ...node(token.start) };
    }
    if (token.text === 'print' || token.text === 'return') {
      take();
      if (token.text === 'print') take('(');
      const value = expression();
      if (token.text === 'print') take(')');
      take(';');
      return { kind: token.text, value, ...node(token.start) };
    }
    if (token.kind === 'identifier') {
      if (peek(1).text === '=') {
        take();
        take('=');
        const value = expression();
        take(';');
        return { kind: 'assign', name: token.text, value, ...node(token.start) };
      }
      const value = expression();
      if (value.kind !== 'call') fail(T('独立表达式语句必须是函数调用。'), value);
      take(';');
      return { kind: 'discard', value, ...node(token.start) };
    }
    return fail(T('这里需要声明、赋值、调用、return、print、if、while、语句块或函数定义。'));
  }

  const items: TopItem[] = [];
  while (peek().kind !== 'eof') {
    if (startsFunction()) {
      const fn = definition();
      items.push({ kind: 'function', fn, id: serial++, start: fn.start, end: fn.end });
      continue;
    }
    if ((peek().text === 'int' || peek().text === 'bool') && peek(1).kind === 'identifier' && peek(2).text === '=') {
      const start = peek().start;
      const dataType = type();
      const identifier = name();
      take('=');
      const negative = peek().text === '-';
      if (negative) take();
      const token = peek();
      let value: Value;
      if (token.kind === 'number') {
        take();
        const number = Number(token.text);
        if (!Number.isSafeInteger(number)) fail(T('整数字面量超出安全整数范围。'), token);
        value = negative && number !== 0 ? -number : number;
      } else if (!negative && (token.text === 'true' || token.text === 'false')) {
        take();
        value = token.text === 'true';
      } else return fail(T('全局变量的初值只能是常数：它在编译时就写进静态数据区。'));
      if (peek().text !== ';') fail(T('全局变量的初值只能是常数：它在编译时就写进静态数据区。'));
      take(';');
      items.push({ kind: 'global', name: identifier.text, dataType, value, ...node(start) });
      continue;
    }
    fail(T('顶层只能写全局变量和函数定义；程序从 main 开始执行。'));
  }
  return items;
}

/* ------------------------------------------------------------ name lookup */

export interface VarInfo {
  id: number;
  name: string;
  dataType: DataType;
  kind: 'global' | 'param' | 'local';
  /** Function whose frame holds it; -1 for a global. */
  owner: number;
  /** Offset from fp for a parameter or local, absolute address for a global. */
  offset: number;
  initial?: Value;
}
export interface FnInfo {
  id: number;
  name: string;
  returnType: DataType;
  /** 1 for a function written at the top level, one more for each function it sits inside. */
  depth: number;
  /** The function it is written inside; -1 at the top level. */
  parent: number;
  params: VarInfo[];
  locals: VarInfo[];
  def: NestedFunction;
}
export interface NestedProgram {
  items: TopItem[];
  functions: FnInfo[];
  globals: VarInfo[];
  main: number;
  /** Variable each name, assignment and declaration refers to. */
  refs: Map<number, VarInfo>;
  /** Function each call refers to. */
  calls: Map<number, FnInfo>;
}

function returns(stmt: NestedStmt): boolean {
  return (
    stmt.kind === 'return' ||
    (stmt.kind === 'block' && stmt.body.some(returns)) ||
    (stmt.kind === 'if' && !!stmt.otherwise && returns(stmt.then) && returns(stmt.otherwise))
  );
}

export function checkNested(items: TopItem[], source = ''): NestedProgram {
  type Entry = { kind: 'var'; variable: VarInfo } | { kind: 'fn'; fn: FnInfo };
  const functions: FnInfo[] = [];
  const globals: VarInfo[] = [];
  const refs = new Map<number, VarInfo>();
  const calls = new Map<number, FnInfo>();
  const scopes: Map<string, Entry>[] = [new Map()];
  let serial = 0;
  const fail = (at: { start: number; end: number }, message: string): never => {
    throw new CompileError({ stage: 'activation', message, start: at.start, end: at.end });
  };
  const declare = (at: { start: number; end: number }, name: string, entry: Entry) => {
    const scope = scopes.at(-1)!;
    if (scope.has(name)) fail(at, T('同一作用域内重复声明 {#0}。', name));
    scope.set(name, entry);
  };
  const find = (at: { start: number; end: number }, name: string): Entry => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const entry = scopes[i].get(name);
      if (entry) return entry;
    }
    return fail(at, T('这里看不到 {#0}：名字要先声明后使用，而且只能用写在本函数、外层函数或最外层的名字；调用者的变量看不到。', name));
  };
  const variable = (at: NodeBase, name: string) => {
    const entry = find(at, name);
    if (entry.kind !== 'var') fail(at, T('{#0} 是函数，不能当变量用。', name));
    return (entry as Extract<Entry, { kind: 'var' }>).variable;
  };
  const expect = (at: { start: number; end: number }, actual: DataType, expected: DataType) => {
    if (actual !== expected) fail(at, T('类型不匹配：需要 {#0}，实际是 {#1}。', expected, actual));
  };
  function expr(node: NestedExpr): DataType {
    switch (node.kind) {
      case 'literal':
        return typeof node.value === 'boolean' ? 'bool' : 'int';
      case 'name': {
        const found = variable(node, node.name);
        refs.set(node.id, found);
        return found.dataType;
      }
      case 'neg':
        expect(node.operand, expr(node.operand), 'int');
        return 'int';
      case 'binary': {
        const left = expr(node.left);
        const right = expr(node.right);
        if (node.operator === '==' || node.operator === '!=') expect(node, right, left);
        else {
          expect(node.left, left, 'int');
          expect(node.right, right, 'int');
        }
        return ['<', '<=', '>', '>=', '==', '!='].includes(node.operator) ? 'bool' : 'int';
      }
      case 'call': {
        const entry = find(node, node.name);
        if (entry.kind !== 'fn') return fail(node, T('{#0} 是变量，不能调用。', node.name));
        const target = entry.fn;
        if (target.params.length !== node.args.length)
          fail(node, T('函数 {#0} 需要 {#1} 个实参，实际传入 {#2} 个。', node.name, target.params.length, node.args.length));
        node.args.forEach((arg, index) => expect(arg, expr(arg), target.params[index].dataType));
        calls.set(node.id, target);
        return target.returnType;
      }
    }
  }
  function stmt(node: NestedStmt, fn: FnInfo): void {
    switch (node.kind) {
      case 'block':
        scopes.push(new Map());
        node.body.forEach((inner) => stmt(inner, fn));
        scopes.pop();
        return;
      case 'declare': {
        expect(node.value, expr(node.value), node.dataType);
        if (fn.locals.length === MAX_LOCALS) fail(node, T('函数 {#0} 的局部变量超过 {#1} 个。', fn.name, MAX_LOCALS));
        const local: VarInfo = { id: serial++, name: node.name, dataType: node.dataType, kind: 'local', owner: fn.id, offset: -(fn.locals.length + 1) };
        fn.locals.push(local);
        declare(node, node.name, { kind: 'var', variable: local });
        refs.set(node.id, local);
        return;
      }
      case 'assign': {
        const target = variable(node, node.name);
        expect(node.value, expr(node.value), target.dataType);
        refs.set(node.id, target);
        return;
      }
      case 'return':
        expect(node.value, expr(node.value), fn.returnType);
        return;
      case 'print':
      case 'discard':
        expr(node.value);
        return;
      case 'if':
        expect(node.condition, expr(node.condition), 'bool');
        stmt(node.then, fn);
        if (node.otherwise) stmt(node.otherwise, fn);
        return;
      case 'while':
        expect(node.condition, expr(node.condition), 'bool');
        stmt(node.body, fn);
        return;
      case 'function':
        define(node.fn, fn);
        return;
    }
  }
  function define(def: NestedFunction, parent: FnInfo | undefined) {
    const depth = (parent?.depth ?? 0) + 1;
    if (depth > MAX_DEPTH) fail(def.head, T('函数最多嵌套 {#0} 层。', MAX_DEPTH));
    const fn: FnInfo = { id: functions.length, name: def.name, returnType: def.returnType, depth, parent: parent?.id ?? -1, params: [], locals: [], def };
    const count = def.params.length;
    // Arguments are pushed left to right below the return-value slot, so the first parameter sits highest.
    fn.params = def.params.map((param, index) => ({
      id: serial++, name: param.name, dataType: param.dataType, kind: 'param' as const, owner: fn.id, offset: 3 + count - (index + 1),
    }));
    functions.push(fn);
    // The name is visible from its own header on: recursion works, calling a later function does not.
    declare(def.head, def.name, { kind: 'fn', fn });
    scopes.push(new Map());
    fn.params.forEach((param, index) => declare(def.params[index], param.name, { kind: 'var', variable: param }));
    scopes.push(new Map());
    def.body.forEach((inner) => stmt(inner, fn));
    scopes.pop();
    scopes.pop();
    if (!def.body.some(returns))
      fail(def.head, T('函数 {#0} 可能到达末尾而没有返回值；需要明确覆盖所有路径的 return。', def.name));
  }
  for (const item of items) {
    if (item.kind === 'function') {
      define(item.fn, undefined);
      continue;
    }
    if (globals.length === MAX_GLOBALS) fail(item, T('全局变量最多 {#0} 个。', MAX_GLOBALS));
    expect(item, typeof item.value === 'boolean' ? 'bool' : 'int', item.dataType);
    const global: VarInfo = { id: serial++, name: item.name, dataType: item.dataType, kind: 'global', owner: -1, offset: STATIC_BASE + globals.length, initial: item.value };
    globals.push(global);
    declare(item, item.name, { kind: 'var', variable: global });
  }
  const main = scopes[0].get('main');
  if (!main || main.kind !== 'fn') return fail({ start: source.length, end: source.length }, T('程序需要一个 int main()，从它开始执行。'));
  if (main.fn.params.length || main.fn.returnType !== 'int') fail(main.fn.def.head, T('main 要写成 int main()，不带形参。'));
  return { items, functions, globals, main: main.fn.id, refs, calls };
}

/* ------------------------------------------------------------------ code */

export type Machine = 'link' | 'display';
export const MACHINES: Machine[] = ['link', 'display'];
export type BinaryOp = 'ADD' | 'SUB' | 'MUL' | 'DIV' | 'LT' | 'LE' | 'GT' | 'GE' | 'EQ' | 'NE';
const OPS: Record<string, BinaryOp> = { '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '<': 'LT', '<=': 'LE', '>': 'GT', '>=': 'GE', '==': 'EQ', '!=': 'NE' };
const SYMBOLS: Record<BinaryOp, string> = { ADD: '+', SUB: '-', MUL: '*', DIV: '/', LT: '<', LE: '<=', GT: '>', GE: '>=', EQ: '==', NE: '!=' };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** One instruction; fn is the function it belongs to (-1 for the startup code), node the AST node it came from. */
export type Instr = { fn: number; node: number } & (
  | { op: 'PUSH'; value: Value }
  | { op: 'LOAD' | 'STORE'; offset: number; variable: number }
  | { op: 'LOADG' | 'STOREG'; address: number; variable: number }
  | { op: 'LOADUP' | 'STOREUP'; hops: number; offset: number; variable: number }
  | { op: 'LOADD' | 'STORED'; depth: number; offset: number; variable: number }
  | { op: BinaryOp | 'NEG' | 'PRINT' | 'POP' | 'RESERVE' | 'HALT' }
  | { op: 'JMP' | 'JF'; target: number }
  /** Push the callee's access link: follow this frame's link `hops` times; -1 when the callee has no outer function. */
  | { op: 'LINK'; hops: number }
  | { op: 'SAVED' | 'SETD' | 'RESTORED'; depth: number }
  | { op: 'CALL'; callee: number; target: number }
  | { op: 'ENTER'; size: number }
  | { op: 'RET'; params: number }
  | { op: 'DROP'; count: number }
);
export interface StaticSlot {
  address: number;
  kind: 'global' | 'display';
  /** Global variable id, or display level. */
  index: number;
}
export interface CodeImage {
  machine: Machine;
  code: Instr[];
  /** Entry address of each function. */
  entries: number[];
  statics: StaticSlot[];
  /** Address of d[1]; the display only exists on the display machine. */
  displayBase: number;
  levels: number;
}

export function generateCode(program: NestedProgram, machine: Machine): CodeImage {
  const levels = Math.max(...program.functions.map((fn) => fn.depth));
  const displayBase = STATIC_BASE + program.globals.length;
  const bodies = program.functions.map((fn) => {
    const out: Instr[] = [];
    const emit = (node: NodeBase, instr: DistributiveOmit<Instr, 'fn' | 'node'>) => {
      out.push({ ...instr, fn: fn.id, node: node.id } as Instr);
      return out.length - 1;
    };
    const access = (variable: VarInfo, store: boolean): DistributiveOmit<Instr, 'fn' | 'node'> => {
      if (variable.owner === -1) return { op: store ? 'STOREG' : 'LOADG', address: variable.offset, variable: variable.id };
      if (variable.owner === fn.id) return { op: store ? 'STORE' : 'LOAD', offset: variable.offset, variable: variable.id };
      const owner = program.functions[variable.owner];
      return machine === 'link'
        ? { op: store ? 'STOREUP' : 'LOADUP', hops: fn.depth - owner.depth, offset: variable.offset, variable: variable.id }
        : { op: store ? 'STORED' : 'LOADD', depth: owner.depth, offset: variable.offset, variable: variable.id };
    };
    const patch = (at: number) => {
      const instr = out[at];
      if (instr.op === 'JMP' || instr.op === 'JF') instr.target = out.length;
    };
    function expr(node: NestedExpr): void {
      switch (node.kind) {
        case 'literal':
          emit(node, { op: 'PUSH', value: node.value });
          return;
        case 'name':
          emit(node, access(program.refs.get(node.id)!, false));
          return;
        case 'neg':
          expr(node.operand);
          emit(node, { op: 'NEG' });
          return;
        case 'binary':
          expr(node.left);
          expr(node.right);
          emit(node, { op: OPS[node.operator] });
          return;
        case 'call': {
          const callee = program.calls.get(node.id)!;
          emit(node, { op: 'RESERVE' });
          node.args.forEach(expr);
          if (machine === 'link') emit(node, { op: 'LINK', hops: callee.depth === 1 ? -1 : fn.depth - callee.depth + 1 });
          else emit(node, { op: 'SAVED', depth: callee.depth });
          emit(node, { op: 'CALL', callee: callee.id, target: -1 });
          emit(node, { op: 'DROP', count: callee.params.length + 1 });
          return;
        }
      }
    }
    function stmt(node: NestedStmt): void {
      switch (node.kind) {
        case 'block':
          node.body.forEach(stmt);
          return;
        case 'declare':
        case 'assign':
          expr(node.value);
          emit(node, access(program.refs.get(node.id)!, true));
          return;
        case 'print':
          expr(node.value);
          emit(node, { op: 'PRINT' });
          return;
        case 'discard':
          expr(node.value);
          emit(node, { op: 'POP' });
          return;
        case 'return':
          expr(node.value);
          if (machine === 'display') emit(node, { op: 'RESTORED', depth: fn.depth });
          emit(node, { op: 'RET', params: fn.params.length });
          return;
        case 'if': {
          expr(node.condition);
          const branch = emit(node, { op: 'JF', target: -1 });
          stmt(node.then);
          if (node.otherwise) {
            const jump = emit(node, { op: 'JMP', target: -1 });
            patch(branch);
            stmt(node.otherwise);
            patch(jump);
          } else patch(branch);
          return;
        }
        case 'while': {
          const head = out.length;
          expr(node.condition);
          const branch = emit(node, { op: 'JF', target: -1 });
          stmt(node.body);
          emit(node, { op: 'JMP', target: head });
          patch(branch);
          return;
        }
        case 'function':
          // Its code is laid out on its own, after the startup code; nothing runs here.
          return;
      }
    }
    emit(fn.def, { op: 'ENTER', size: fn.locals.length });
    if (machine === 'display') emit(fn.def, { op: 'SETD', depth: fn.depth });
    fn.def.body.forEach(stmt);
    return out;
  });
  const main = program.functions[program.main];
  const start = { fn: -1, node: main.def.id };
  const code: Instr[] = [
    { ...start, op: 'RESERVE' },
    machine === 'link' ? { ...start, op: 'LINK', hops: -1 } : { ...start, op: 'SAVED', depth: 1 },
    { ...start, op: 'CALL', callee: main.id, target: -1 },
    { ...start, op: 'DROP', count: 1 },
    { ...start, op: 'HALT' },
  ];
  const entries: number[] = [];
  bodies.forEach((body, id) => {
    const base = code.length;
    entries[id] = base;
    for (const instr of body) code.push(instr.op === 'JMP' || instr.op === 'JF' ? { ...instr, target: instr.target + base } : instr);
  });
  for (const instr of code) if (instr.op === 'CALL') instr.target = entries[instr.callee];
  if (code.length > CODE_LIMIT)
    throw new CompileError({
      stage: 'activation',
      message: T('代码有 {#0} 条，本页的代码区只有 {#1} 格；请缩小程序。', code.length, CODE_LIMIT),
      start: 0,
      end: 0,
    });
  const statics: StaticSlot[] = program.globals.map((global, index) => ({ address: STATIC_BASE + index, kind: 'global', index: global.id }));
  if (machine === 'display')
    for (let level = 1; level <= levels; level++) statics.push({ address: displayBase + level - 1, kind: 'display', index: level });
  return { machine, code, entries, statics, displayBase, levels };
}

/* --------------------------------------------------------------- machine */

/** A memory word: a program value, a stack address (fp, links), a code address, empty, or never written. */
export type Cell =
  | { kind: 'value'; value: Value }
  | { kind: 'stack'; address: number }
  | { kind: 'code'; address: number }
  | { kind: 'none' }
  | { kind: 'unset' };
export interface ActiveFrame {
  fn: number;
  fp: number;
}
export interface Snapshot {
  pc: number;
  fp: number | null;
  sp: number;
  /** stack[i] is the word at address STACK_TOP - 1 - i, down to sp. */
  stack: Cell[];
  frames: ActiveFrame[];
  statics: Cell[];
  output: Value[];
}
export type MachineEvent = { pc: number; snapshot: Snapshot } & (
  /** link is the frame outer variables are found in (the access link, or d[depth - 1] on the display machine). */
  | { kind: 'call'; callee: number; caller: number; args: Value[]; fp: number; link: number | null; hops: number[]; saved?: Cell }
  | { kind: 'return'; fn: number; caller: number; value: Value }
  | { kind: 'outer'; fn: number; variable: number; write: boolean; value: Value; address: number; path: number[] }
  | { kind: 'global'; fn: number; variable: number; write: boolean; value: Value; address: number }
  | { kind: 'print'; fn: number; value: Value }
);
export interface MachineRun {
  machine: Machine;
  output: Value[];
  error?: string;
  overflow: boolean;
  limited: boolean;
  exit?: Value;
  executed: number;
  calls: number;
  maxFrames: number;
  maxWords: number;
  /** Reads and writes of outer variables, and the reads spent finding their frames. */
  outer: number;
  outerReads: number;
  /** Reads and writes that keep the links or the display up to date at calls and returns. */
  upkeepReads: number;
  upkeepWrites: number;
  globals: number;
  events: MachineEvent[];
  eventCount: number;
  final: Snapshot;
}

type EventData = DistributiveOmit<MachineEvent, 'snapshot'>;
class Overflow extends Error {}
class Trap extends Error {}
const internal = (what: string): never => {
  throw new Error(`activation machine: ${what}`);
};

export function runMachine(program: NestedProgram, image: CodeImage, budget = RUN_BUDGET): MachineRun {
  const memory = new Map<number, Cell>();
  for (const slot of image.statics)
    memory.set(slot.address, slot.kind === 'global' ? { kind: 'value', value: program.globals.find((global) => global.id === slot.index)!.initial! } : { kind: 'none' });
  let pc = 0;
  let fp: number | null = null;
  let sp = STACK_TOP;
  const frames: ActiveFrame[] = [];
  const output: Value[] = [];
  const events: MachineEvent[] = [];
  const run: Omit<MachineRun, 'final' | 'events'> = {
    machine: image.machine, output, overflow: false, limited: false, executed: 0, calls: 0, maxFrames: 0, maxWords: 0,
    outer: 0, outerReads: 0, upkeepReads: 0, upkeepWrites: 0, globals: 0, eventCount: 0,
  };
  const read = (address: number): Cell => memory.get(address) ?? { kind: 'unset' };
  const value = (cell: Cell): Value => (cell.kind === 'value' ? cell.value : internal(`expected a value, found ${cell.kind}`));
  const frameAt = (cell: Cell): number => (cell.kind === 'stack' ? cell.address : internal(`expected a frame address, found ${cell.kind}`));
  const here = (): number => (fp === null ? internal('no frame') : fp);
  const push = (cell: Cell) => {
    if (sp - 1 < STACK_FLOOR) throw new Overflow();
    sp--;
    memory.set(sp, cell);
    run.maxWords = Math.max(run.maxWords, STACK_TOP - sp);
  };
  const pop = (): Cell => {
    if (sp >= STACK_TOP) internal('pop from an empty stack');
    return read(sp++);
  };
  const compute = (op: () => Value): Cell => {
    try {
      return { kind: 'value', value: op() };
    } catch (error) {
      throw new Trap((error as Error).message);
    }
  };
  const snapshot = (at: number): Snapshot => {
    const stack: Cell[] = [];
    for (let address = STACK_TOP - 1; address >= sp; address--) stack.push(read(address));
    return { pc: at, fp, sp, stack, frames: frames.map((frame) => ({ ...frame })), statics: image.statics.map((slot) => read(slot.address)), output: [...output] };
  };
  const record = (event: EventData) => {
    run.eventCount++;
    if (events.length < RUN_FRAMES) events.push({ ...event, snapshot: snapshot(event.pc) } as MachineEvent);
  };
  const current = () => frames.at(-1)?.fn ?? -1;
  let pendingCall: Extract<EventData, { kind: 'call' }> | undefined;
  let pendingReturn: { fn: number; value: Value } | undefined;
  const linkHops: number[] = [];
  try {
    for (;;) {
      if (run.executed >= budget) {
        run.limited = true;
        break;
      }
      const instr = image.code[pc] ?? internal(`no instruction at ${pc}`);
      run.executed++;
      let next = pc + 1;
      switch (instr.op) {
        case 'PUSH':
          push({ kind: 'value', value: instr.value });
          break;
        case 'LOAD':
          push({ kind: 'value', value: value(read(here() + instr.offset)) });
          break;
        case 'STORE':
          memory.set(here() + instr.offset, { kind: 'value', value: value(pop()) });
          break;
        case 'LOADG':
        case 'STOREG': {
          const write = instr.op === 'STOREG';
          if (write) memory.set(instr.address, { kind: 'value', value: value(pop()) });
          else push({ kind: 'value', value: value(read(instr.address)) });
          run.globals++;
          record({ kind: 'global', pc, fn: current(), variable: instr.variable, write, value: value(read(instr.address)), address: instr.address });
          break;
        }
        case 'LOADUP':
        case 'STOREUP':
        case 'LOADD':
        case 'STORED': {
          const path: number[] = [];
          let frame = here();
          if ('hops' in instr) {
            for (let hop = 0; hop < instr.hops; hop++) {
              frame = frameAt(read(frame + 2));
              path.push(frame);
            }
            run.outerReads += instr.hops;
          } else {
            frame = frameAt(read(image.displayBase + instr.depth - 1));
            path.push(frame);
            run.outerReads++;
          }
          const address = frame + instr.offset;
          const write = instr.op === 'STOREUP' || instr.op === 'STORED';
          if (write) memory.set(address, { kind: 'value', value: value(pop()) });
          else push({ kind: 'value', value: value(read(address)) });
          run.outer++;
          record({ kind: 'outer', pc, fn: current(), variable: instr.variable, write, value: value(read(address)), address, path });
          break;
        }
        case 'NEG': {
          const operand = value(pop());
          push(compute(() => arithmetic('-', 0, operand)));
          break;
        }
        case 'JMP':
          next = instr.target;
          break;
        case 'JF': {
          const condition = value(pop());
          if (typeof condition !== 'boolean') internal('condition is not a bool');
          if (!condition) next = instr.target;
          break;
        }
        case 'PRINT': {
          const printed = value(pop());
          output.push(printed);
          record({ kind: 'print', pc, fn: current(), value: printed });
          break;
        }
        case 'POP':
          pop();
          break;
        case 'RESERVE':
          push({ kind: 'unset' });
          break;
        case 'LINK': {
          linkHops.length = 0;
          if (instr.hops < 0) push({ kind: 'none' });
          else {
            let frame = here();
            for (let hop = 0; hop < instr.hops; hop++) {
              frame = frameAt(read(frame + 2));
              linkHops.push(frame);
            }
            run.upkeepReads += instr.hops;
            push({ kind: 'stack', address: frame });
          }
          run.upkeepWrites++;
          break;
        }
        case 'SAVED':
          push(read(image.displayBase + instr.depth - 1));
          run.upkeepReads++;
          run.upkeepWrites++;
          break;
        case 'CALL':
          push({ kind: 'code', address: pc + 1 });
          next = instr.target;
          run.calls++;
          break;
        case 'ENTER': {
          const caller = current();
          push(fp === null ? { kind: 'none' } : { kind: 'stack', address: fp });
          fp = sp;
          for (let slot = 0; slot < instr.size; slot++) push({ kind: 'unset' });
          frames.push({ fn: instr.fn, fp });
          run.maxFrames = Math.max(run.maxFrames, frames.length);
          const callee = program.functions[instr.fn];
          const args = callee.params.map((param) => value(read(fp! + param.offset)));
          const slot = read(fp + 2);
          // On the display machine the outer frame is d[depth - 1]; the slot keeps d[depth]'s old value.
          const outer = image.machine === 'link' ? slot : callee.depth > 1 ? read(image.displayBase + callee.depth - 2) : { kind: 'none' as const };
          pendingCall = {
            kind: 'call', pc, callee: instr.fn, caller, args, fp,
            link: outer.kind === 'stack' ? outer.address : null,
            hops: image.machine === 'link' ? [...linkHops] : [],
            saved: image.machine === 'display' ? slot : undefined,
          };
          if (image.machine === 'link') {
            record(pendingCall);
            pendingCall = undefined;
          }
          break;
        }
        case 'SETD':
          memory.set(image.displayBase + instr.depth - 1, { kind: 'stack', address: here() });
          run.upkeepWrites++;
          if (pendingCall) {
            record({ ...pendingCall, pc });
            pendingCall = undefined;
          }
          break;
        case 'RESTORED':
          memory.set(image.displayBase + instr.depth - 1, read(here() + 2));
          run.upkeepReads++;
          run.upkeepWrites++;
          break;
        case 'RET': {
          const result = pop();
          const frame = here();
          memory.set(frame + 3 + instr.params, { kind: 'value', value: value(result) });
          sp = frame;
          const control = pop();
          fp = control.kind === 'none' ? null : frameAt(control);
          const back = pop();
          if (back.kind !== 'code') internal('return address is not a code address');
          next = (back as Extract<Cell, { kind: 'code' }>).address;
          const done = frames.pop() ?? internal('return without a frame');
          pendingReturn = { fn: done.fn, value: value(result) };
          break;
        }
        case 'DROP':
          sp += instr.count;
          if (pendingReturn) {
            record({ kind: 'return', pc, fn: pendingReturn.fn, caller: current(), value: pendingReturn.value });
            pendingReturn = undefined;
          }
          break;
        case 'HALT':
          run.exit = value(read(sp));
          return { ...run, events, final: snapshot(pc) };
        default: {
          const op = instr.op as BinaryOp;
          const right = value(pop());
          const left = value(pop());
          push(compute(() => evaluateBinary(SYMBOLS[op], left, right)));
        }
      }
      pc = next;
    }
  } catch (error) {
    if (error instanceof Overflow) {
      run.overflow = true;
      run.error = T('栈溢出：栈只有 {#0} 格（地址 {#1}–{#2}），这次调用放不下了。', STACK_WORDS, STACK_FLOOR, STACK_TOP - 1);
    } else if (error instanceof Trap) run.error = error.message;
    else throw error;
  }
  return { ...run, events, final: snapshot(pc) };
}

/* --------------------------------------------------------------- reference */

export interface ReferenceRun {
  output: Value[];
  error?: string;
  limited: boolean;
  exit?: Value;
}

/**
 * The same program read straight off the syntax tree: each block gets an environment that points to
 * the one it is written in, and a function remembers the environment it was defined in. No frames,
 * offsets or links, so it checks the machines independently.
 */
export function interpretNested(items: TopItem[]): ReferenceRun {
  type Binding = { kind: 'var'; value: Value } | { kind: 'fn'; def: NestedFunction; env: Env };
  class Env {
    readonly names = new Map<string, Binding>();
    constructor(readonly parent: Env | null) {}
    lookup(name: string): Binding {
      for (let env: Env | null = this; env; env = env.parent) {
        const found = env.names.get(name);
        if (found) return found;
      }
      return internal(`reference: ${name} is not bound`);
    }
  }
  class Limit extends Error {}
  const output: Value[] = [];
  let steps = 0;
  let depth = 0;
  const tick = () => {
    if (++steps > REFERENCE_STEPS) throw new Limit();
  };
  function evaluate(node: NestedExpr, env: Env): Value {
    tick();
    switch (node.kind) {
      case 'literal':
        return node.value;
      case 'name': {
        const found = env.lookup(node.name);
        return found.kind === 'var' ? found.value : internal('reference: a function used as a value');
      }
      case 'neg':
        return arithmetic('-', 0, evaluate(node.operand, env));
      case 'binary': {
        const left = evaluate(node.left, env);
        const right = evaluate(node.right, env);
        return evaluateBinary(node.operator, left, right);
      }
      case 'call': {
        const found = env.lookup(node.name);
        if (found.kind !== 'fn') return internal('reference: calling a variable');
        const args = node.args.map((arg) => evaluate(arg, env));
        return call(found, args);
      }
    }
  }
  function call(closure: Extract<Binding, { kind: 'fn' }>, args: Value[]): Value {
    if (++depth > REFERENCE_DEPTH) throw new Limit();
    const params = new Env(closure.env);
    closure.def.params.forEach((param, index) => params.names.set(param.name, { kind: 'var', value: args[index] }));
    const body = new Env(params);
    for (const stmt of closure.def.body) {
      const result = exec(stmt, body);
      if (result !== undefined) {
        depth--;
        return result;
      }
    }
    return internal('reference: fell off the end of a function');
  }
  function exec(node: NestedStmt, env: Env): Value | undefined {
    tick();
    switch (node.kind) {
      case 'declare':
        env.names.set(node.name, { kind: 'var', value: evaluate(node.value, env) });
        return undefined;
      case 'assign': {
        const value = evaluate(node.value, env);
        const found = env.lookup(node.name);
        if (found.kind !== 'var') internal('reference: assigning a function');
        (found as Extract<Binding, { kind: 'var' }>).value = value;
        return undefined;
      }
      case 'print':
        output.push(evaluate(node.value, env));
        return undefined;
      case 'discard':
        evaluate(node.value, env);
        return undefined;
      case 'return':
        return evaluate(node.value, env);
      case 'block': {
        const inner = new Env(env);
        for (const stmt of node.body) {
          const result = exec(stmt, inner);
          if (result !== undefined) return result;
        }
        return undefined;
      }
      case 'if':
        if (evaluate(node.condition, env) === true) return exec(node.then, env);
        return node.otherwise ? exec(node.otherwise, env) : undefined;
      case 'while':
        while (evaluate(node.condition, env) === true) {
          const result = exec(node.body, env);
          if (result !== undefined) return result;
        }
        return undefined;
      case 'function':
        env.names.set(node.fn.name, { kind: 'fn', def: node.fn, env });
        return undefined;
    }
  }
  const top = new Env(null);
  for (const item of items) {
    if (item.kind === 'global') top.names.set(item.name, { kind: 'var', value: item.value });
    else top.names.set(item.fn.name, { kind: 'fn', def: item.fn, env: top });
  }
  try {
    const main = top.lookup('main');
    if (main.kind !== 'fn') return internal('reference: main is not a function');
    return { output, limited: false, exit: call(main, []) };
  } catch (error) {
    if (error instanceof Limit) return { output, limited: true };
    if (error instanceof Error && !error.message.startsWith('activation machine')) return { output, error: error.message, limited: false };
    throw error;
  }
}

export type Verdict = 'same' | 'different' | 'unknown';
export function compareWithReference(run: MachineRun, reference: ReferenceRun): Verdict {
  if (run.limited || run.overflow || reference.limited) return 'unknown';
  const same =
    run.output.length === reference.output.length &&
    run.output.every((value, index) => value === reference.output[index]) &&
    run.error === reference.error &&
    run.exit === reference.exit;
  return same ? 'same' : 'different';
}

/* ---------------------------------------------------------------- display */

export type Role =
  | { kind: 'return' }
  | { kind: 'param'; variable: number }
  | { kind: 'link' }
  | { kind: 'saved'; depth: number }
  | { kind: 'address' }
  | { kind: 'control' }
  | { kind: 'local'; variable: number }
  | { kind: 'temp' };
export interface StackRow {
  address: number;
  cell: Cell;
  role: Role;
  /** Index into snapshot.frames of the frame this word belongs to; temporaries belong to the frame above them. */
  frame: number;
}

/** Name each stack word by the frame it belongs to and its place in that frame's layout. */
export function stackRows(program: NestedProgram, machine: Machine, snapshot: Snapshot): StackRow[] {
  const roles = new Map<number, { role: Role; frame: number }>();
  snapshot.frames.forEach((frame, index) => {
    const fn = program.functions[frame.fn];
    const count = fn.params.length;
    roles.set(frame.fp + 3 + count, { role: { kind: 'return' }, frame: index });
    fn.params.forEach((param) => roles.set(frame.fp + param.offset, { role: { kind: 'param', variable: param.id }, frame: index }));
    roles.set(frame.fp + 2, { role: machine === 'link' ? { kind: 'link' } : { kind: 'saved', depth: fn.depth }, frame: index });
    roles.set(frame.fp + 1, { role: { kind: 'address' }, frame: index });
    roles.set(frame.fp, { role: { kind: 'control' }, frame: index });
    fn.locals.forEach((local) => roles.set(frame.fp + local.offset, { role: { kind: 'local', variable: local.id }, frame: index }));
  });
  let owner = -1;
  return snapshot.stack.map((cell, index) => {
    const address = STACK_TOP - 1 - index;
    const known = roles.get(address);
    if (known) {
      owner = known.frame;
      return { address, cell, role: known.role, frame: known.frame };
    }
    return { address, cell, role: { kind: 'temp' }, frame: owner };
  });
}

export function variableOf(program: NestedProgram, id: number): VarInfo {
  for (const global of program.globals) if (global.id === id) return global;
  for (const fn of program.functions) for (const variable of [...fn.params, ...fn.locals]) if (variable.id === id) return variable;
  return internal(`unknown variable ${id}`);
}
export const functionName = (program: NestedProgram, id: number) => (id < 0 ? T('启动代码') : program.functions[id].name);

export function cellText(cell: Cell): string {
  switch (cell.kind) {
    case 'value':
      return String(cell.value);
    case 'stack':
      return `→ ${cell.address}`;
    case 'code':
      return T('代码 {#0}', cell.address);
    case 'none':
      return '—';
    case 'unset':
      return '?';
  }
}

export function instrText(instr: Instr, program: NestedProgram): string {
  switch (instr.op) {
    case 'PUSH':
      return `PUSH ${instr.value}`;
    case 'LOAD':
    case 'STORE':
      return `${instr.op} ${instr.offset >= 0 ? '+' : ''}${instr.offset}`;
    case 'LOADG':
    case 'STOREG':
      return `${instr.op} ${instr.address}`;
    case 'LOADUP':
    case 'STOREUP':
      return `${instr.op} ${instr.hops}, ${instr.offset >= 0 ? '+' : ''}${instr.offset}`;
    case 'LOADD':
    case 'STORED':
      return `${instr.op} ${instr.depth}, ${instr.offset >= 0 ? '+' : ''}${instr.offset}`;
    case 'JMP':
    case 'JF':
      return `${instr.op} ${instr.target}`;
    case 'LINK':
      return instr.hops < 0 ? 'LINK —' : `LINK ${instr.hops}`;
    case 'SAVED':
    case 'SETD':
    case 'RESTORED':
      return `${instr.op} ${instr.depth}`;
    case 'CALL':
      return `CALL ${program.functions[instr.callee].name}`;
    case 'ENTER':
      return `ENTER ${instr.size}`;
    case 'RET':
      return `RET ${instr.params}`;
    case 'DROP':
      return `DROP ${instr.count}`;
    default:
      return instr.op;
  }
}

/** A short plain-language note on what an instruction does. */
export function instrNote(instr: Instr, program: NestedProgram, machine: Machine): string {
  const name = (id: number) => variableOf(program, id).name;
  switch (instr.op) {
    case 'LOAD':
      return T('读本帧的 {#0}', name(instr.variable));
    case 'STORE':
      return T('写本帧的 {#0}', name(instr.variable));
    case 'LOADG':
      return T('读全局变量 {#0}', name(instr.variable));
    case 'STOREG':
      return T('写全局变量 {#0}', name(instr.variable));
    case 'LOADUP':
      return T('沿访问链接走 {#0} 步，读 {#1}', instr.hops, name(instr.variable));
    case 'STOREUP':
      return T('沿访问链接走 {#0} 步，写 {#1}', instr.hops, name(instr.variable));
    case 'LOADD':
      return T('查 d[{#0}]，读 {#1}', instr.depth, name(instr.variable));
    case 'STORED':
      return T('查 d[{#0}]，写 {#1}', instr.depth, name(instr.variable));
    case 'RESERVE':
      return T('留出返回值的格子');
    case 'LINK':
      return instr.hops < 0 ? T('压入空的访问链接') : instr.hops === 0 ? T('访问链接 = 本帧') : T('访问链接 = 本帧沿访问链接走 {#0} 步', instr.hops);
    case 'SAVED':
      return T('压入 d[{#0}] 的旧值', instr.depth);
    case 'CALL':
      return T('压入返回地址，跳到 {#0}', instr.target);
    case 'ENTER':
      return T('压入旧 fp，fp = sp，留出 {#0} 个局部变量', instr.size);
    case 'SETD':
      return `d[${instr.depth}] = fp`;
    case 'RESTORED':
      return T('d[{#0}] 恢复成旧值', instr.depth);
    case 'RET':
      return T('写返回值，恢复 fp，跳回返回地址');
    case 'DROP':
      if (machine === 'display') return instr.count === 1 ? T('丢掉存下的旧值，返回值留在栈顶') : T('丢掉实参和存下的旧值，返回值留在栈顶');
      return instr.count === 1 ? T('丢掉访问链接，返回值留在栈顶') : T('丢掉实参和访问链接，返回值留在栈顶');
    case 'POP':
      return T('丢掉用不上的返回值');
    case 'HALT':
      return T('main 的返回值在栈顶，程序结束');
    default:
      return '';
  }
}

/* --------------------------------------------------------------- analysis */

export interface FunctionLayout {
  fn: number;
  /** Frame words from the return-value slot down to the last local. */
  size: number;
  /** Variables of outer functions this function reaches, with the hops needed. */
  reaches: { variable: number; hops: number }[];
}
export type ActivationFrame =
  | { kind: 'memory'; message: string }
  | { kind: 'layout'; fn: number; message: string }
  | { kind: 'run'; index: number; link: MachineEvent; display: MachineEvent; message: string }
  | { kind: 'complete'; message: string };
export interface ActivationAnalysis {
  program: NestedProgram;
  images: Record<Machine, CodeImage>;
  runs: Record<Machine, MachineRun>;
  reference: ReferenceRun;
  verdicts: Record<Machine, Verdict>;
  layouts: FunctionLayout[];
  frames: ActivationFrame[];
  framesTruncated: boolean;
}

function layoutOf(program: NestedProgram, fn: FnInfo): FunctionLayout {
  const reaches = new Map<number, number>();
  const visit = (node: NestedExpr | NestedStmt) => {
    if ('fn' in node) return;
    const variable = program.refs.get(node.id);
    if (variable && variable.owner >= 0 && variable.owner !== fn.id)
      reaches.set(variable.id, fn.depth - program.functions[variable.owner].depth);
    for (const child of Object.values(node))
      if (Array.isArray(child)) child.forEach((item) => item && typeof item === 'object' && 'kind' in item && visit(item));
      else if (child && typeof child === 'object' && 'kind' in child) visit(child as NestedExpr);
  };
  fn.def.body.forEach(visit);
  return { fn: fn.id, size: 4 + fn.params.length + fn.locals.length, reaches: [...reaches].map(([variable, hops]) => ({ variable, hops })) };
}

function sameEvent(a: MachineEvent, b: MachineEvent) {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'call' && b.kind === 'call') return a.callee === b.callee && a.fp === b.fp && a.link === b.link;
  if (a.kind === 'return' && b.kind === 'return') return a.fn === b.fn && a.value === b.value;
  if ((a.kind === 'outer' && b.kind === 'outer') || (a.kind === 'global' && b.kind === 'global'))
    return a.variable === b.variable && a.write === b.write && a.value === b.value && a.address === b.address;
  return a.kind === 'print' && b.kind === 'print' && a.value === b.value;
}

function eventMessage(program: NestedProgram, link: MachineEvent, display: MachineEvent): string {
  const fnName = (id: number) => functionName(program, id);
  switch (link.kind) {
    case 'call': {
      const callee = program.functions[link.callee];
      const control = link.snapshot.frames.at(-2);
      const back = control ? T('控制链接指向调用者 {#0} 的栈帧（{#1}）', fnName(control.fn), control.fp) : T('控制链接为空：main 是启动代码调用的');
      const outer =
        callee.parent < 0
          ? T('访问链接为空：{#0} 写在最外层', callee.name)
          : T('访问链接指向 {#0} 的栈帧（{#1}）', program.functions[callee.parent].name, link.link ?? '—');
      const differs = control && callee.parent >= 0 && control.fp !== link.link ? T('两条链接指向不同的栈帧。') : '';
      const who = link.caller < 0 ? T('启动代码调用 {#0}', callee.name) : T('{#0} 调用 {#1}', fnName(link.caller), callee.name);
      return T('{#0}：新栈帧的 fp = {#1}。{#2}，{#3}。{#4}', who, link.fp, back, outer, differs);
    }
    case 'return':
      return link.caller < 0
        ? T('{#0} 返回 {#1}：栈帧拆掉，返回值留在栈顶，交给启动代码。', fnName(link.fn), String(link.value))
        : T('{#0} 返回 {#1}：栈帧拆掉，fp 回到 {#2} 的栈帧，返回值留在栈顶。', fnName(link.fn), String(link.value), fnName(link.caller));
    case 'outer': {
      const variable = variableOf(program, link.variable);
      const owner = program.functions[variable.owner].name;
      const hops = link.path.length;
      const verb = link.write ? T('写') : T('读');
      const displayRead = display.kind === 'outer' ? T('显示表只读 d[{#0}] 一次', program.functions[variable.owner].depth) : '';
      return T('{#0} {#1} {#2} 的变量 {#3} = {#4}：沿访问链接走 {#5} 步到 {#2} 的栈帧，地址 {#6}；{#7}。', fnName(link.fn), verb, owner, variable.name, String(link.value), hops, link.address, displayRead);
    }
    case 'global': {
      const variable = variableOf(program, link.variable);
      const verb = link.write ? T('写') : T('读');
      return T('{#0} {#1}全局变量 {#2} = {#3}：它在静态数据区的地址 {#4}，编译时就定了，不用找栈帧。', fnName(link.fn), verb, variable.name, String(link.value), link.address);
    }
    case 'print':
      return T('{#0} 打印 {#1}。', fnName(link.fn), String(link.value));
  }
}

export function analyzeActivationProgram(source: string): ActivationAnalysis {
  const items = parseNested(source);
  const program = checkNested(items, source);
  const images = { link: generateCode(program, 'link'), display: generateCode(program, 'display') };
  const runs = { link: runMachine(program, images.link), display: runMachine(program, images.display) };
  const reference = interpretNested(items);
  const verdicts = { link: compareWithReference(runs.link, reference), display: compareWithReference(runs.display, reference) };
  const layouts = program.functions.map((fn) => layoutOf(program, fn));
  const frames: ActivationFrame[] = [];
  const linkCode = images.link.code.length;
  frames.push({
    kind: 'memory',
    message: T(
      '先排内存：代码区从 0 开始放 {#0} 条指令（显示表的做法要 {#1} 条）；静态数据区从 {#2} 开始放 {#3} 个全局变量；栈从 {#4} 往下长，最多 {#5} 格。',
      linkCode, images.display.code.length, STATIC_BASE, program.globals.length, STACK_TOP - 1, STACK_WORDS,
    ),
  });
  for (const layout of layouts) {
    const fn = program.functions[layout.fn];
    const place = fn.parent < 0 ? T('写在最外层') : T('写在 {#0} 里面', program.functions[fn.parent].name);
    const reach = layout.reaches.length
      ? T('它用到外层的 {#0}。', layout.reaches.map(({ variable, hops }) => T('{#0}（走 {#1} 步）', variableOf(program, variable).name, hops)).join(T('、')))
      : T('它不用外层函数的变量。');
    frames.push({
      kind: 'layout',
      fn: fn.id,
      message: T('{#0}：深度 {#1}，{#2}；{#3} 个参数、{#4} 个局部变量，栈帧共 {#5} 格。{#6}', fn.name, fn.depth, place, fn.params.length, fn.locals.length, layout.size, reach),
    });
  }
  const shared = Math.min(runs.link.events.length, runs.display.events.length);
  let index = 0;
  for (; index < shared; index++) {
    const link = runs.link.events[index];
    const display = runs.display.events[index];
    if (!sameEvent(link, display)) internal(`event ${index} differs between the machines`);
    frames.push({ kind: 'run', index, link, display, message: eventMessage(program, link, display) });
  }
  const framesTruncated = Math.max(runs.link.eventCount, runs.display.eventCount) > shared;
  const stopped = runs.link.overflow || runs.display.overflow
    ? T('程序没有正常结束。{#0}', runs.link.error ?? runs.display.error ?? '')
    : runs.link.limited || runs.display.limited
      ? T('至少一种做法到达 {#0} 条指令的上限，结果未判定。', RUN_BUDGET)
      : runs.link.error
        ? T('两种做法都在同一处报错：{#0}', runs.link.error)
        : T('main 返回 {#0}。', String(runs.link.exit));
  frames.push({
    kind: 'complete',
    message: T(
      '{#0}找外层变量：访问链接一共走了 {#1} 步，显示表读了 {#2} 次；调用和返回时维护它们，访问链接读写 {#3} 次，显示表 {#4} 次。',
      stopped,
      runs.link.outerReads,
      runs.display.outerReads,
      runs.link.upkeepReads + runs.link.upkeepWrites,
      runs.display.upkeepReads + runs.display.upkeepWrites,
    ),
  });
  return { program, images, runs, reference, verdicts, layouts, frames, framesTruncated };
}

export function analyzeActivation(source: string) {
  try {
    return { ok: true as const, analysis: analyzeActivationProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
