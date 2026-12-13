import { T, sentences } from '../i18n';
import { tokenize } from './lexer';
import { evaluateBinary } from './operations';
import { CompileError, type NodeBase } from './model';

// Lab 41: closures and free variables (chapter 04, "closure analysis"). Functions can be written
// inside functions, passed around and returned. Name resolution finds, for every function, the
// variables of outer functions it uses (its free variables, including the ones it only carries for
// the functions inside it). A captured variable that is assigned after its declaration is boxed:
// it lives in a heap cell that the frame and every closure share; a captured variable that is never
// assigned is copied into each closure. Four storage strategies then run for real on an explicit
// stack and heap, and every run is compared with a reference interpreter that looks names up in
// environment chains, where each variable is its own cell.

export const CLOSURE_LIMITS = {
  functions: 16,
  depth: 4,
  params: 6,
  slots: 24,
  globals: 16,
  steps: 20000,
  calls: 64,
  output: 60,
  events: 200,
  heapShown: 24,
};

interface Span {
  start: number;
  end: number;
}

/* ------------------------------------------------------------------ syntax */

export type CExpr = NodeBase &
  (
    | { kind: 'literal'; value: number | boolean }
    | { kind: 'name'; name: string }
    | { kind: 'neg'; operand: CExpr }
    | { kind: 'binary'; operator: string; left: CExpr; right: CExpr }
    | { kind: 'call'; callee: CExpr; args: CExpr[] }
  );
export type CStmt = NodeBase &
  (
    | { kind: 'var'; name: string; at: Span; value: CExpr }
    | { kind: 'assign'; name: string; at: Span; value: CExpr }
    | { kind: 'func'; fn: number }
    | { kind: 'print'; value: CExpr }
    | { kind: 'return'; value: CExpr }
    | { kind: 'call'; value: CExpr }
    | { kind: 'if'; condition: CExpr; then: CStmt[]; otherwise?: CStmt[] }
    | { kind: 'while'; condition: CExpr; body: CStmt[] }
    | { kind: 'block'; body: CStmt[] }
  );
export interface CParam extends Span {
  name: string;
}
export interface CFunction extends Span {
  id: number;
  /** Empty for the top level (function 0). */
  name: string;
  params: CParam[];
  body: CStmt[];
  /** -1 for the top level, 0 for a function written at the top level. */
  parent: number;
  /** 0 for the top level, 1 for a function written there, 2 for one inside that, … */
  depth: number;
  head: Span;
  /** Written inside a while loop of its parent function. */
  inLoop: boolean;
}
export interface ClosureSource {
  source: string;
  /** functions[0] is the top level; the others follow in source order, parents before children. */
  functions: CFunction[];
}

const PRECEDENCE: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4 };
const RESERVED = new Set(['func', 'var']);

export function parseClosures(source: string): ClosureSource {
  const { tokens } = tokenize(source, { functions: true });
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  const functions: CFunction[] = [
    { id: 0, name: '', params: [], body: [], parent: -1, depth: 0, head: { start: 0, end: 0 }, inLoop: false, start: 0, end: source.length },
  ];
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const fail = (message: string, at: Span = peek()): never => {
    throw new CompileError({ stage: 'closure', message, start: at.start, end: at.end });
  };
  const take = (expected?: string) => {
    if (expected && peek().text !== expected) fail(T('期望「{#0}」，实际读到「{#1}」。', expected, peek().text));
    return tokens[cursor++];
  };
  const name = () => {
    if (peek().kind !== 'identifier' || RESERVED.has(peek().text)) fail(T('这里需要名字：ASCII 标识符，不能是 func 或 var。'));
    return take();
  };
  const span = (token: Span): Span => ({ start: token.start, end: token.end });
  const node = (start: number) => ({ id: serial++, start, end: tokens[cursor - 1].end });
  function nested<R>(read: () => R): R {
    if (++nesting > 64) fail(T('语法嵌套超过 64 层，请缩小示例。'));
    try {
      return read();
    } finally {
      nesting--;
    }
  }

  function primary(): CExpr {
    const token = peek();
    if (token.text === '-') {
      take();
      const operand = nested(postfix);
      return { kind: 'neg', operand, ...node(token.start) };
    }
    if (token.kind === 'number' || token.text === 'true' || token.text === 'false') {
      take();
      const value = token.kind === 'number' ? Number(token.text) : token.text === 'true';
      if (typeof value === 'number' && !Number.isSafeInteger(value)) fail(T('整数字面量超出安全整数范围。'), token);
      return { kind: 'literal', value, ...node(token.start) };
    }
    if (token.kind === 'identifier' && !RESERVED.has(token.text)) {
      take();
      return { kind: 'name', name: token.text, ...node(token.start) };
    }
    if (token.text === '(') {
      take();
      const value = nested(() => expression());
      take(')');
      return value;
    }
    return fail(T('期望表达式，实际读到「{#0}」。', token.text));
  }
  function postfix(): CExpr {
    let value = primary();
    while (peek().text === '(') {
      take();
      const args: CExpr[] = [];
      if (peek().text !== ')') {
        for (;;) {
          if (args.length === CLOSURE_LIMITS.params) fail(T('一次调用最多传入 {#0} 个实参。', CLOSURE_LIMITS.params));
          args.push(nested(() => expression()));
          if (peek().text !== ',') break;
          take(',');
        }
      }
      take(')');
      value = { kind: 'call', callee: value, args, ...node(value.start) };
    }
    return value;
  }
  function expression(min = 1): CExpr {
    let left = postfix();
    while ((PRECEDENCE[peek().text] ?? 0) >= min) {
      const operator = take().text;
      const right = nested(() => expression(PRECEDENCE[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function block(fn: number, loop: boolean): CStmt[] {
    take('{');
    const body: CStmt[] = [];
    while (peek().text !== '}' && peek().kind !== 'eof') body.push(nested(() => statement(fn, loop)));
    take('}');
    return body;
  }
  function braced(fn: number, loop: boolean): CStmt[] {
    if (peek().text !== '{') fail(T('if / while 的主体需要花括号。'));
    return block(fn, loop);
  }
  function definition(parent: number, loop: boolean): number {
    const start = take('func').start;
    const id = name();
    if (functions.length - 1 === CLOSURE_LIMITS.functions) fail(T('最多定义 {#0} 个函数。', CLOSURE_LIMITS.functions), id);
    const depth = functions[parent].depth + 1;
    if (depth > CLOSURE_LIMITS.depth) fail(T('函数最多套 {#0} 层。', CLOSURE_LIMITS.depth), id);
    const index = functions.length;
    const fn: CFunction = { id: index, name: id.text, params: [], body: [], parent, depth, head: span(id), inLoop: loop, start, end: id.end };
    functions.push(fn);
    take('(');
    if (peek().text !== ')') {
      for (;;) {
        if (fn.params.length === CLOSURE_LIMITS.params) fail(T('每个函数最多 {#0} 个形参。', CLOSURE_LIMITS.params));
        const param = name();
        fn.params.push({ name: param.text, ...span(param) });
        if (peek().text !== ',') break;
        take(',');
      }
    }
    take(')');
    if (peek().text !== '{') fail(T('函数体需要花括号；不支持函数原型。'));
    fn.body = block(index, false);
    fn.end = tokens[cursor - 1].end;
    return index;
  }
  function statement(fn: number, loop: boolean): CStmt {
    const token = peek();
    if (token.text === '{') {
      const body = block(fn, loop);
      return { kind: 'block', body, ...node(token.start) };
    }
    if (token.text === 'func') {
      const index = definition(fn, loop);
      return { kind: 'func', fn: index, ...node(token.start) };
    }
    if (token.text === 'var') {
      take();
      const id = name();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'var', name: id.text, at: span(id), value, ...node(token.start) };
    }
    if (token.text === 'if' || token.text === 'while') {
      take();
      take('(');
      const condition = expression();
      take(')');
      if (token.text === 'while') {
        const body = braced(fn, true);
        return { kind: 'while', condition, body, ...node(token.start) };
      }
      const then = braced(fn, loop);
      let otherwise: CStmt[] | undefined;
      if (peek().text === 'else') {
        take();
        if (peek().text === 'if') otherwise = [nested(() => statement(fn, loop))];
        else if (peek().text === '{') otherwise = block(fn, loop);
        else fail(T('else 的主体需要花括号。'));
      }
      return { kind: 'if', condition, then, otherwise, ...node(token.start) };
    }
    if (token.text === 'print') {
      take();
      take('(');
      const value = expression();
      take(')');
      take(';');
      return { kind: 'print', value, ...node(token.start) };
    }
    if (token.text === 'return') {
      if (fn === 0) fail(T('顶层不能写 return；return 只能写在函数里。'));
      take();
      const value = expression();
      take(';');
      return { kind: 'return', value, ...node(token.start) };
    }
    if (token.kind === 'identifier' && !RESERVED.has(token.text) && peek(1).text === '=') {
      take();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'assign', name: token.text, at: span(token), value, ...node(token.start) };
    }
    if ((token.kind === 'identifier' && !RESERVED.has(token.text)) || token.text === '(') {
      const value = expression();
      if (value.kind !== 'call') fail(T('独立表达式语句必须是函数调用。'), value);
      take(';');
      return { kind: 'call', value, ...node(token.start) };
    }
    return fail(T('这里需要 var、func、赋值、调用、return、print、if、while 或语句块。'));
  }

  while (peek().kind !== 'eof') functions[0].body.push(nested(() => statement(0, false)));
  return { source, functions };
}

/* ---------------------------------------------------------- name resolution */

export type VarKind = 'param' | 'local' | 'function' | 'global';
/** Where the variable lives in the analysed strategy. */
export type Mode = 'static' | 'frame' | 'copy' | 'box';
export interface VarInfo extends Span {
  id: number;
  name: string;
  /** The function whose frame holds it; 0 for a global. */
  owner: number;
  kind: VarKind;
  slot: number;
  line: number;
  /** The function a `func` declaration binds to this name. */
  fnRef: number | null;
  /** Assignments after the declaration, in source order. */
  assigns: { fn: number; line: number }[];
  /** Functions that carry it in their closure. */
  capturedBy: number[];
  mode: Mode;
}
export type UseHow = 'own' | 'outer' | 'global' | 'self';
export interface NameUse {
  node: number;
  name: string;
  var: number;
  fn: number;
  line: number;
  how: UseHow;
  write: boolean;
}
export interface FnInfo {
  /** Variables in its frame, by slot. */
  vars: number[];
  /** Outer variables its own body uses. */
  direct: number[];
  /** Its free variables: what a closure of it must carry, in variable order. */
  free: number[];
  children: number[];
  params: number[];
}
export interface ClosureProgram {
  source: string;
  functions: CFunction[];
  info: FnInfo[];
  vars: VarInfo[];
  uses: NameUse[];
  useOf: Map<number, NameUse>;
  declOf: Map<number, number>;
  lineAt: (position: number) => number;
}

const returns = (list: CStmt[]): boolean =>
  list.some(
    (s) =>
      s.kind === 'return' ||
      (s.kind === 'block' && returns(s.body)) ||
      (s.kind === 'if' && !!s.otherwise && returns(s.then) && returns(s.otherwise)),
  );

export function checkClosures(parsed: ClosureSource): ClosureProgram {
  const { source, functions } = parsed;
  const lines = new Int32Array(source.length + 1);
  for (let i = 0, line = 1; i <= source.length; i++) {
    lines[i] = line;
    if (source[i] === '\n') line++;
  }
  const lineAt = (position: number) => lines[Math.max(0, Math.min(position, source.length))];
  const vars: VarInfo[] = [];
  const uses: NameUse[] = [];
  const useOf = new Map<number, NameUse>();
  const declOf = new Map<number, number>();
  const info: FnInfo[] = functions.map(() => ({ vars: [], direct: [], free: [], children: [], params: [] }));
  for (const fn of functions) if (fn.parent >= 0) info[fn.parent].children.push(fn.id);
  const fail = (message: string, at: Span): never => {
    throw new CompileError({ stage: 'closure', message, start: at.start, end: at.end });
  };
  interface Scope {
    names: Map<string, number>;
    parent: Scope | null;
  }
  const child = (parent: Scope): Scope => ({ names: new Map(), parent });
  const lookup = (scope: Scope, name: string) => {
    for (let s: Scope | null = scope; s; s = s.parent) {
      const found = s.names.get(name);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const declare = (scope: Scope, name: string, owner: number, kind: VarKind, at: Span, fnRef: number | null = null) => {
    const seen = lookup(scope, name);
    if (seen !== undefined)
      fail(T('{#0} 已经在第 {#1} 行声明过；本页不允许同名的名字遮住外面的名字。', name, vars[seen].line), at);
    if (owner === 0 && info[0].vars.length === CLOSURE_LIMITS.globals)
      fail(T('顶层的变量和函数最多 {#0} 个。', CLOSURE_LIMITS.globals), at);
    if (owner !== 0 && info[owner].vars.length === CLOSURE_LIMITS.slots)
      fail(T('每个函数的形参、变量和内层函数合起来最多 {#0} 个。', CLOSURE_LIMITS.slots), at);
    const id = vars.length;
    vars.push({
      id, name, owner, kind, slot: info[owner].vars.length, line: lineAt(at.start), start: at.start, end: at.end,
      fnRef, assigns: [], capturedBy: [], mode: 'frame',
    });
    info[owner].vars.push(id);
    scope.names.set(name, id);
    return id;
  };
  const use = (id: number, name: string, at: Span, scope: Scope, fn: number, write: boolean) => {
    const found = lookup(scope, name);
    if (found === undefined) return fail(T('{#0} 还没有声明；名字要先声明再使用。', name), at);
    const v = vars[found];
    const how: UseHow = v.owner === 0 ? 'global' : v.fnRef === fn ? 'self' : v.owner === fn ? 'own' : 'outer';
    if (write) {
      if (v.kind === 'function') fail(T('{#0} 是函数，不能给它赋值。', name), at);
      v.assigns.push({ fn, line: lineAt(at.start) });
    }
    const record: NameUse = { node: id, name, var: found, fn, line: lineAt(at.start), how, write };
    uses.push(record);
    useOf.set(id, record);
    if (how === 'outer' && !info[fn].direct.includes(found)) info[fn].direct.push(found);
  };
  const expr = (e: CExpr, scope: Scope, fn: number): void => {
    switch (e.kind) {
      case 'literal':
        return;
      case 'name':
        return use(e.id, e.name, e, scope, fn, false);
      case 'neg':
        return expr(e.operand, scope, fn);
      case 'binary':
        expr(e.left, scope, fn);
        return expr(e.right, scope, fn);
      case 'call':
        expr(e.callee, scope, fn);
        for (const arg of e.args) expr(arg, scope, fn);
    }
  };
  const stmts = (list: CStmt[], scope: Scope, fn: number) => {
    for (const s of list) stmt(s, scope, fn);
  };
  const stmt = (s: CStmt, scope: Scope, fn: number): void => {
    switch (s.kind) {
      case 'var':
        expr(s.value, scope, fn);
        declOf.set(s.id, declare(scope, s.name, fn, fn === 0 ? 'global' : 'local', s.at));
        return;
      case 'assign':
        expr(s.value, scope, fn);
        return use(s.id, s.name, s.at, scope, fn, true);
      case 'func': {
        const g = functions[s.fn];
        declOf.set(s.id, declare(scope, g.name, fn, 'function', g.head, g.id));
        const inner = child(scope);
        for (const p of g.params) info[g.id].params.push(declare(inner, p.name, g.id, 'param', p));
        stmts(g.body, inner, g.id);
        if (!returns(g.body)) fail(T('函数 {#0} 有的路径走到末尾也没有 return；每条路径都要返回一个值。', g.name), g.head);
        return;
      }
      case 'print':
      case 'return':
      case 'call':
        return expr(s.value, scope, fn);
      case 'if':
        expr(s.condition, scope, fn);
        stmts(s.then, child(scope), fn);
        if (s.otherwise) stmts(s.otherwise, child(scope), fn);
        return;
      case 'while':
        expr(s.condition, scope, fn);
        return stmts(s.body, child(scope), fn);
      case 'block':
        return stmts(s.body, child(scope), fn);
    }
  };
  stmts(functions[0].body, { names: new Map(), parent: null }, 0);

  // Children come after their parents, so walking backwards sees every child first.
  for (let f = functions.length - 1; f >= 1; f--) {
    const free = new Set(info[f].direct);
    for (const c of info[f].children)
      for (const v of info[c].free) if (vars[v].owner !== f && vars[v].fnRef !== f) free.add(v);
    info[f].free = [...free].sort((a, b) => a - b);
    info[f].direct.sort((a, b) => a - b);
    for (const v of info[f].free) vars[v].capturedBy.push(f);
  }
  for (const v of vars)
    v.mode = v.owner === 0 ? 'static' : !v.capturedBy.length ? 'frame' : v.assigns.length ? 'box' : 'copy';
  return { source, functions, info, vars, uses, useOf, declOf, lineAt };
}

/* ------------------------------------------------------------------ values */

export interface FnValue {
  kind: 'fn';
  fn: number;
  /** Heap object of the closure; -1 for a function written at the top level, which needs none. */
  obj: number;
}
export type RValue = number | boolean | FnValue;
interface BoxRef {
  kind: 'box';
  box: number;
}
type Cell = RValue | BoxRef;
const isBox = (cell: Cell | undefined): cell is BoxRef => typeof cell === 'object' && cell.kind === 'box';
const isFn = (value: unknown): value is { kind: 'fn' } => typeof value === 'object' && value !== null && (value as { kind?: string }).kind === 'fn';

export const fnName = (program: ClosureProgram, fn: number) => (fn === 0 ? T('顶层') : program.functions[fn].name);
export function valueText(program: ClosureProgram, value: RValue): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return value.obj < 0 ? program.functions[value.fn].name : `${program.functions[value.fn].name}#${value.obj}`;
}

export type RunStop =
  | { kind: 'done' }
  | { kind: 'error'; message: string; line: number }
  | { kind: 'limit'; what: 'steps' | 'calls' | 'output' };
class Halt {
  constructor(public stop: RunStop) {}
}
class Return {
  constructor(public value: unknown) {}
}
const limitHalt = (what: 'steps' | 'calls' | 'output') => new Halt({ kind: 'limit', what });
const errorHalt = (message: string, line: number) => new Halt({ kind: 'error', message, line });

/** Operators on any value; functions only compare equal to themselves. */
function binary(op: string, left: unknown, right: unknown, same: (a: unknown, b: unknown) => boolean, line: number) {
  if (typeof left === 'object' || typeof right === 'object') {
    if (op === '==') return same(left, right);
    if (op === '!=') return !same(left, right);
    throw errorHalt(['<', '<=', '>', '>='].includes(op) ? T('比较操作数不是整数。') : T('算术操作数不是整数。'), line);
  }
  try {
    return evaluateBinary(op, left as number | boolean, right as number | boolean);
  } catch (error) {
    if (error instanceof Error) throw errorHalt(error.message, line);
    throw error;
  }
}
const callError = (program: ClosureProgram, fn: number | undefined, count: number, line: number) =>
  fn === undefined
    ? errorHalt(T('被调用的不是函数。'), line)
    : errorHalt(T('{#0} 需要 {#1} 个实参，这里给了 {#2} 个。', program.functions[fn].name, program.functions[fn].params.length, count), line);
const conditionError = (line: number) => errorHalt(T('条件必须是真假值（true 或 false）。'), line);
const printError = (line: number) => errorHalt(T('print 只能输出整数和真假值，不能输出函数。'), line);

/* -------------------------------------------------------- reference interpreter */

interface RefCell {
  value: unknown;
  /** The activation that declared it; 0 for the top level. */
  activation: number;
}
interface RefScope {
  cells: Map<string, RefCell>;
  parent: RefScope | null;
}
interface RefFn {
  kind: 'fn';
  fn: number;
  env: RefScope;
}
/** What the reference interpreter reports to an observer; values are as the program sees them. */
export type ReferenceEvent =
  | { kind: 'bind'; var: number; value: unknown; line: number }
  | { kind: 'read'; var: number; value: unknown; line: number }
  | { kind: 'return'; fn: number; value: unknown; line: number }
  /** A check the interpreter makes on a value's kind: operands, a condition, a callee, a printed value. */
  | { kind: 'check'; line: number };
/** The function a value is a closure of, or null for an integer or a truth value. */
export const functionOf = (value: unknown): number | null => (isFn(value) ? (value as RefFn).fn : null);
export interface ReferenceRun {
  output: string[];
  stop: RunStop;
  steps: number;
  calls: number;
  /** Disagreements between the static analysis and what really happened; empty when they agree. */
  violations: string[];
}

/** Every declaration makes a fresh cell, closures keep the scope they were made in, names are looked up by walking scopes. */
export function runReference(program: ClosureProgram, observe?: (event: ReferenceEvent) => void): ReferenceRun {
  const { functions, useOf, vars, declOf, info } = program;
  const output: string[] = [];
  const violations: string[] = [];
  let steps = 0;
  let calls = 0;
  let depth = 0;
  let activations = 0;
  const audit = (message: string) => {
    if (violations.length < 20 && !violations.includes(message)) violations.push(message);
  };
  const find = (scope: RefScope, name: string) => {
    for (let s: RefScope | null = scope; s; s = s.parent) {
      const cell = s.cells.get(name);
      if (cell) return cell;
    }
    throw new Error(`unresolved ${name}`);
  };
  const check = (node: number, cell: RefCell, activation: number, fn: number) => {
    const use = useOf.get(node)!;
    if (cell.activation === 0 || cell.activation === activation) {
      if (use.how === 'outer') audit(T('{#0} 在 {#1} 里被判为自由变量，实际是本地的。', use.name, fnName(program, fn)));
      return;
    }
    if (use.how === 'own' || use.how === 'global') audit(T('{#0} 在 {#1} 里实际来自外层，却没有被判为自由变量。', use.name, fnName(program, fn)));
    if (use.how === 'outer' && !program.info[fn].free.includes(use.var))
      audit(T('{#0} 不在 {#1} 的自由变量里。', use.name, fnName(program, fn)));
    if (use.write && vars[use.var].mode !== 'box') audit(T('{#0} 在 {#1} 里被赋值，却没有装箱。', use.name, fnName(program, fn)));
  };
  interface Ctx {
    scope: RefScope;
    activation: number;
    fn: number;
  }
  const evaluate = (e: CExpr, ctx: Ctx): unknown => {
    const line = program.lineAt(e.start);
    switch (e.kind) {
      case 'literal':
        return e.value;
      case 'name': {
        const cell = find(ctx.scope, e.name);
        check(e.id, cell, ctx.activation, ctx.fn);
        observe?.({ kind: 'read', var: useOf.get(e.id)!.var, value: cell.value, line });
        return cell.value;
      }
      case 'neg': {
        const operand = evaluate(e.operand, ctx);
        observe?.({ kind: 'check', line });
        return binary('-', 0, operand, Object.is, line);
      }
      case 'binary': {
        const left = evaluate(e.left, ctx);
        const right = evaluate(e.right, ctx);
        if (e.operator !== '==' && e.operator !== '!=') observe?.({ kind: 'check', line });
        return binary(e.operator, left, right, Object.is, line);
      }
      case 'call': {
        const callee = evaluate(e.callee, ctx);
        const args = e.args.map((arg) => evaluate(arg, ctx));
        observe?.({ kind: 'check', line });
        if (!isFn(callee)) throw callError(program, undefined, args.length, line);
        const target = callee as RefFn;
        const g = functions[target.fn];
        if (args.length !== g.params.length) throw callError(program, g.id, args.length, line);
        if (depth === CLOSURE_LIMITS.calls) throw limitHalt('calls');
        calls++;
        depth++;
        const activation = ++activations;
        const scope: RefScope = { cells: new Map(), parent: target.env };
        g.params.forEach((p, i) => {
          scope.cells.set(p.name, { value: args[i], activation });
          observe?.({ kind: 'bind', var: info[g.id].params[i], value: args[i], line });
        });
        try {
          list(g.body, { scope, activation, fn: g.id });
        } catch (signal) {
          if (signal instanceof Return) {
            depth--;
            observe?.({ kind: 'return', fn: g.id, value: signal.value, line });
            return signal.value;
          }
          throw signal;
        }
        throw new Error('function ended without return');
      }
    }
  };
  const list = (body: CStmt[], ctx: Ctx) => {
    for (const s of body) exec(s, ctx);
  };
  const inner = (ctx: Ctx): Ctx => ({ ...ctx, scope: { cells: new Map(), parent: ctx.scope } });
  const exec = (s: CStmt, ctx: Ctx): void => {
    if (++steps > CLOSURE_LIMITS.steps) throw limitHalt('steps');
    const line = program.lineAt(s.start);
    switch (s.kind) {
      case 'var': {
        const value = evaluate(s.value, ctx);
        ctx.scope.cells.set(s.name, { value, activation: ctx.activation });
        observe?.({ kind: 'bind', var: declOf.get(s.id)!, value, line });
        return;
      }
      case 'func': {
        const value: RefFn = { kind: 'fn', fn: s.fn, env: ctx.scope };
        ctx.scope.cells.set(functions[s.fn].name, { value, activation: ctx.activation });
        observe?.({ kind: 'bind', var: declOf.get(s.id)!, value, line });
        return;
      }
      case 'assign': {
        const value = evaluate(s.value, ctx);
        const cell = find(ctx.scope, s.name);
        check(s.id, cell, ctx.activation, ctx.fn);
        cell.value = value;
        observe?.({ kind: 'bind', var: useOf.get(s.id)!.var, value, line });
        return;
      }
      case 'print': {
        const value = evaluate(s.value, ctx);
        observe?.({ kind: 'check', line });
        if (isFn(value)) throw printError(line);
        if (output.length === CLOSURE_LIMITS.output) throw limitHalt('output');
        output.push(String(value));
        return;
      }
      case 'return':
        throw new Return(evaluate(s.value, ctx));
      case 'call':
        evaluate(s.value, ctx);
        return;
      case 'if': {
        const condition = evaluate(s.condition, ctx);
        observe?.({ kind: 'check', line });
        if (typeof condition !== 'boolean') throw conditionError(line);
        if (condition) list(s.then, inner(ctx));
        else if (s.otherwise) list(s.otherwise, inner(ctx));
        return;
      }
      case 'while':
        for (;;) {
          const condition = evaluate(s.condition, ctx);
          observe?.({ kind: 'check', line });
          if (typeof condition !== 'boolean') throw conditionError(line);
          if (!condition) return;
          list(s.body, inner(ctx));
          if (++steps > CLOSURE_LIMITS.steps) throw limitHalt('steps');
        }
      case 'block':
        return list(s.body, inner(ctx));
    }
  };
  let stop: RunStop = { kind: 'done' };
  try {
    list(functions[0].body, { scope: { cells: new Map(), parent: null }, activation: 0, fn: 0 });
  } catch (signal) {
    if (!(signal instanceof Halt)) throw signal;
    stop = signal.stop;
  }
  return { output, stop, steps, calls, violations };
}

/* ------------------------------------------------------------- strategies */

export type Strategy = 'link' | 'copy' | 'analysis' | 'boxall';
export const STRATEGIES: Strategy[] = ['link', 'copy', 'analysis', 'boxall'];
export const strategyName = (strategy: Strategy) =>
  strategy === 'link' ? T('只用访问链接') : strategy === 'copy' ? T('全部按值捕获') : strategy === 'analysis' ? T('本页的闭包分析') : T('全部装箱');

export interface RunCounts {
  steps: number;
  calls: number;
  closures: number;
  boxes: number;
  /** Values copied into closures. */
  copied: number;
  /** Box references put into closures. */
  shared: number;
  /** Words allocated on the heap: one for each closure's code, one for its access link, one per captured slot, one per box. */
  heapCells: number;
  boxAccesses: number;
  linkSteps: number;
  /** Variable reads and writes that went through a frame that had already returned. */
  dangling: number;
}
type DistributiveOmit<E, K extends PropertyKey> = E extends unknown ? Omit<E, K> : never;
type EventBody = DistributiveOmit<RunEvent, 'snapshot' | 'counts'>;
const zeroCounts = (): RunCounts => ({
  steps: 0, calls: 0, closures: 0, boxes: 0, copied: 0, shared: 0, heapCells: 0, boxAccesses: 0, linkSteps: 0, dangling: 0,
});

/** The first thing that went wrong in a strategy, whether or not the output shows it. */
export type Incident =
  | { kind: 'dangling'; var: number; fn: number; line: number; frame: number; text: string }
  | { kind: 'reuse'; var: number; fn: number; line: number }
  | { kind: 'split'; var: number; fn: number; line: number };

export interface SnapCell {
  var: number;
  text: string;
  box?: number;
}
export interface SnapFrame {
  /** 0 is the globals. */
  fn: number;
  cells: SnapCell[];
}
export type SnapObject =
  | { kind: 'closure'; id: number; fn: number; cells: SnapCell[] }
  | { kind: 'box'; id: number; var: number; text: string };
export interface Snapshot {
  frames: SnapFrame[];
  heap: SnapObject[];
  heapHidden: number;
  output: string[];
}
export type RunEvent = { line: number; fn: number; snapshot: Snapshot; counts: RunCounts } & (
  | { kind: 'call'; callee: number; obj: number; args: string[] }
  | { kind: 'box'; var: number; box: number; text: string }
  | { kind: 'closure'; target: number; obj: number; captures: { var: number; how: 'copy' | 'box'; text: string }[] }
  | { kind: 'return'; callee: number; text: string; closure: boolean }
  | { kind: 'print'; text: string }
  | { kind: 'stop'; stop: RunStop }
);
export interface ClosureRun {
  strategy: Strategy;
  output: string[];
  stop: RunStop;
  counts: RunCounts;
  incident?: Incident;
  events: RunEvent[];
  hidden: number;
}

interface HeapClosure {
  kind: 'closure';
  id: number;
  fn: number;
  link: FrameRec | null;
  slots: Cell[];
}
interface HeapBox {
  kind: 'box';
  id: number;
  var: number;
  value: RValue;
}
interface FrameRec {
  fn: number;
  base: number;
  link: FrameRec | null;
  closure: HeapClosure | null;
  self: FnValue;
  alive: boolean;
  written: Set<number>;
  /** Link strategy: variables of this frame that closures made since can reach. */
  linked: Set<number>;
}
type Loc =
  | { kind: 'global'; slot: number }
  | { kind: 'self' }
  | { kind: 'stack'; addr: number; origin: string }
  | { kind: 'slot'; obj: HeapClosure; index: number; origin: string };

/**
 * Runs the program on a stack of frames and a heap of closures and boxes.
 * - link: closures only remember the frame they were made in and reach outer variables through access links;
 * - copy: closures copy every free variable;
 * - analysis: captured variables that are assigned are boxed and shared, the others copied;
 * - boxall: every variable that is not global is boxed.
 */
export function runStrategy(program: ClosureProgram, strategy: Strategy, trace = false): ClosureRun {
  const { functions, info, vars, useOf, declOf } = program;
  const stack: Cell[] = [];
  const globals: Cell[] = [];
  const globalsWritten = new Set<number>();
  const heap: (HeapClosure | HeapBox)[] = [];
  const live: FrameRec[] = [];
  const counts = zeroCounts();
  const output: string[] = [];
  const events: RunEvent[] = [];
  let hidden = 0;
  let incident: Incident | undefined;
  let sp = 0;
  // Copy strategy: each copy of a variable remembers which declaration it came from.
  const origin = new Map<string, number>();
  const holders = new Map<number, number>();
  let origins = 0;

  const boxed = (v: VarInfo) => v.owner !== 0 && (strategy === 'boxall' || (strategy === 'analysis' && v.mode === 'box'));
  const peekCell = (cell: Cell | undefined): RValue => {
    if (cell === undefined) return 0;
    return isBox(cell) ? (heap[cell.box - 1] as HeapBox).value : cell;
  };
  const deref = (cell: Cell | undefined): RValue => {
    if (isBox(cell)) counts.boxAccesses++;
    return peekCell(cell);
  };
  const text = (value: RValue) => valueText(program, value);
  const snapCell = (v: number, cell: Cell | undefined): SnapCell =>
    isBox(cell) ? { var: v, text: text(peekCell(cell)), box: cell.box } : { var: v, text: text(peekCell(cell)) };
  const snapshot = (): Snapshot => {
    const frames: SnapFrame[] = [
      { fn: 0, cells: info[0].vars.filter((v) => globalsWritten.has(vars[v].slot)).map((v) => snapCell(v, globals[vars[v].slot])) },
    ];
    for (const frame of live)
      frames.push({
        fn: frame.fn,
        cells: info[frame.fn].vars.filter((v) => frame.written.has(vars[v].slot)).map((v) => snapCell(v, stack[frame.base + vars[v].slot])),
      });
    const shown = heap.slice(-CLOSURE_LIMITS.heapShown).map((object): SnapObject =>
      object.kind === 'box'
        ? { kind: 'box', id: object.id, var: object.var, text: text(object.value) }
        : { kind: 'closure', id: object.id, fn: object.fn, cells: object.slots.map((cell, i) => snapCell(info[object.fn].free[i], cell)) },
    );
    return { frames, heap: shown, heapHidden: Math.max(0, heap.length - CLOSURE_LIMITS.heapShown), output: [...output] };
  };
  const record = (event: EventBody) => {
    if (!trace) return;
    if (events.length >= CLOSURE_LIMITS.events) {
      hidden++;
      return;
    }
    events.push({ ...event, snapshot: snapshot(), counts: { ...counts } } as RunEvent);
  };
  const note = (found: Incident) => {
    incident ??= found;
  };

  const locate = (v: VarInfo, ctx: FrameRec | null, fn: number, line: number): Loc => {
    if (v.owner === 0) return { kind: 'global', slot: v.slot };
    const frame = ctx!;
    if (v.fnRef === frame.fn) return { kind: 'self' };
    if (v.owner === frame.fn) return { kind: 'stack', addr: frame.base + v.slot, origin: `s${frame.base + v.slot}` };
    if (strategy === 'link') {
      let at = frame;
      let popped: FrameRec | undefined;
      for (let i = functions[frame.fn].depth - functions[v.owner].depth; i > 0; i--) {
        at = at.link!;
        counts.linkSteps++;
        if (!at.alive) popped ??= at;
      }
      if (popped) {
        counts.dangling++;
        note({ kind: 'dangling', var: v.id, fn, line, frame: popped.fn, text: text(peekCell(stack[at.base + v.slot])) });
      }
      return { kind: 'stack', addr: at.base + v.slot, origin: '' };
    }
    const index = info[frame.fn].free.indexOf(v.id);
    return { kind: 'slot', obj: frame.closure!, index, origin: `c${frame.closure!.id}:${index}` };
  };
  const rawCell = (loc: Loc, ctx: FrameRec | null): Cell =>
    loc.kind === 'global' ? (globals[loc.slot] ?? 0) : loc.kind === 'self' ? ctx!.self : loc.kind === 'stack' ? (stack[loc.addr] ?? 0) : loc.obj.slots[loc.index];
  const read = (loc: Loc, ctx: FrameRec | null) => (loc.kind === 'self' ? ctx!.self : deref(rawCell(loc, ctx)));
  const write = (loc: Loc, value: RValue, v: VarInfo, fn: number, line: number) => {
    const current = loc.kind === 'global' ? globals[loc.slot] : loc.kind === 'stack' ? stack[loc.addr] : loc.kind === 'slot' ? loc.obj.slots[loc.index] : undefined;
    if (isBox(current)) {
      counts.boxAccesses++;
      (heap[current.box - 1] as HeapBox).value = value;
      return;
    }
    if (strategy === 'copy' && loc.kind !== 'global' && loc.kind !== 'self') {
      const from = origin.get(loc.origin);
      if (from !== undefined && (holders.get(from) ?? 0) > 1) {
        note({ kind: 'split', var: v.id, fn, line });
        holders.set(from, holders.get(from)! - 1);
        const fresh = ++origins;
        holders.set(fresh, 1);
        origin.set(loc.origin, fresh);
      }
    }
    if (loc.kind === 'global') globals[loc.slot] = value;
    else if (loc.kind === 'stack') stack[loc.addr] = value;
    else if (loc.kind === 'slot') loc.obj.slots[loc.index] = value;
  };
  const declare = (v: VarInfo, value: RValue, ctx: FrameRec | null, line: number) => {
    if (v.owner === 0) {
      globals[v.slot] = value;
      globalsWritten.add(v.slot);
      return;
    }
    const frame = ctx!;
    const addr = frame.base + v.slot;
    if (strategy === 'link' && frame.linked.has(v.id)) note({ kind: 'reuse', var: v.id, fn: frame.fn, line });
    if (boxed(v)) {
      const id = heap.length + 1;
      heap.push({ kind: 'box', id, var: v.id, value });
      counts.boxes++;
      counts.heapCells++;
      stack[addr] = { kind: 'box', box: id };
      frame.written.add(v.slot);
      record({ kind: 'box', fn: frame.fn, line, var: v.id, box: id, text: text(value) });
      return;
    }
    stack[addr] = value;
    frame.written.add(v.slot);
    if (strategy === 'copy') {
      // A new declaration is a new variable: the copy the frame held so far is no longer its own.
      const old = origin.get(`s${addr}`);
      if (old !== undefined) holders.set(old, holders.get(old)! - 1);
      const fresh = ++origins;
      holders.set(fresh, 1);
      origin.set(`s${addr}`, fresh);
    }
  };
  const makeClosure = (g: number, ctx: FrameRec | null, line: number): FnValue => {
    if (!ctx) return { kind: 'fn', fn: g, obj: -1 };
    const id = heap.length + 1;
    counts.closures++;
    if (strategy === 'link') {
      heap.push({ kind: 'closure', id, fn: g, link: ctx, slots: [] });
      counts.heapCells += 2;
      // Remember which frames this closure reaches, to notice when a loop overwrites what it captured.
      for (const v of info[g].free) {
        let at: FrameRec | null = ctx;
        for (let i = functions[ctx.fn].depth - functions[vars[v].owner].depth; i > 0 && at; i--) at = at.link;
        if (vars[v].fnRef !== ctx.fn) at?.linked.add(v);
      }
      record({ kind: 'closure', fn: ctx.fn, line, target: g, obj: id, captures: [] });
      return { kind: 'fn', fn: g, obj: id };
    }
    const slots: Cell[] = [];
    const captures: { var: number; how: 'copy' | 'box'; text: string }[] = [];
    for (const v of info[g].free) {
      const loc = locate(vars[v], ctx, ctx.fn, line);
      const raw = rawCell(loc, ctx);
      if (isBox(raw)) {
        slots.push(raw);
        counts.shared++;
        captures.push({ var: v, how: 'box', text: `#${raw.box}` });
      } else {
        slots.push(raw);
        counts.copied++;
        captures.push({ var: v, how: 'copy', text: text(raw) });
        if (strategy === 'copy' && loc.kind !== 'self' && loc.kind !== 'global') {
          const from = origin.get(loc.origin);
          if (from !== undefined) {
            origin.set(`c${id}:${slots.length - 1}`, from);
            holders.set(from, (holders.get(from) ?? 0) + 1);
          }
        }
      }
    }
    heap.push({ kind: 'closure', id, fn: g, link: null, slots });
    counts.heapCells += 1 + slots.length;
    record({ kind: 'closure', fn: ctx.fn, line, target: g, obj: id, captures });
    return { kind: 'fn', fn: g, obj: id };
  };
  const same = (a: unknown, b: unknown) =>
    isFn(a) && isFn(b) ? (a as FnValue).fn === (b as FnValue).fn && (a as FnValue).obj === (b as FnValue).obj : Object.is(a, b);

  const call = (callee: RValue, args: RValue[], line: number, ctx: FrameRec | null): RValue => {
    const caller = ctx?.fn ?? 0;
    if (!isFn(callee)) throw callError(program, undefined, args.length, line);
    const g = functions[callee.fn];
    if (args.length !== g.params.length) throw callError(program, g.id, args.length, line);
    if (live.length === CLOSURE_LIMITS.calls) throw limitHalt('calls');
    counts.calls++;
    const closure = callee.obj > 0 ? (heap[callee.obj - 1] as HeapClosure) : null;
    const frame: FrameRec = {
      fn: g.id, base: sp, link: closure?.link ?? null, closure, self: callee, alive: true,
      written: new Set(), linked: new Set(),
    };
    sp += info[g.id].vars.length;
    live.push(frame);
    record({ kind: 'call', fn: caller, line, callee: g.id, obj: callee.obj, args: args.map(text) });
    info[g.id].params.forEach((p, i) => declare(vars[p], args[i], frame, line));
    let result: RValue | undefined;
    try {
      list(g.body, frame);
    } catch (signal) {
      if (!(signal instanceof Return)) throw signal;
      result = signal.value as RValue;
    }
    if (result === undefined) throw new Error('function ended without return');
    frame.alive = false;
    live.pop();
    sp = frame.base;
    for (const slot of frame.written) {
      const key = `s${frame.base + slot}`;
      const o = origin.get(key);
      if (o !== undefined) holders.set(o, holders.get(o)! - 1);
      origin.delete(key);
    }
    record({ kind: 'return', fn: g.id, line, callee: g.id, text: text(result), closure: isFn(result) && (result as FnValue).obj > 0 });
    return result;
  };
  const evaluate = (e: CExpr, ctx: FrameRec | null): RValue => {
    const line = program.lineAt(e.start);
    switch (e.kind) {
      case 'literal':
        return e.value;
      case 'name': {
        const use = useOf.get(e.id)!;
        return read(locate(vars[use.var], ctx, ctx?.fn ?? 0, line), ctx);
      }
      case 'neg':
        return binary('-', 0, evaluate(e.operand, ctx), same, line) as RValue;
      case 'binary': {
        const left = evaluate(e.left, ctx);
        const right = evaluate(e.right, ctx);
        return binary(e.operator, left, right, same, line) as RValue;
      }
      case 'call': {
        const callee = evaluate(e.callee, ctx);
        const args = e.args.map((arg) => evaluate(arg, ctx));
        return call(callee, args, line, ctx);
      }
    }
  };
  const list = (body: CStmt[], ctx: FrameRec | null) => {
    for (const s of body) exec(s, ctx);
  };
  const exec = (s: CStmt, ctx: FrameRec | null): void => {
    if (++counts.steps > CLOSURE_LIMITS.steps) throw limitHalt('steps');
    const line = program.lineAt(s.start);
    const fn = ctx?.fn ?? 0;
    switch (s.kind) {
      case 'var':
        declare(vars[declOf.get(s.id)!], evaluate(s.value, ctx), ctx, line);
        return;
      case 'func':
        declare(vars[declOf.get(s.id)!], makeClosure(s.fn, ctx, line), ctx, line);
        return;
      case 'assign': {
        const value = evaluate(s.value, ctx);
        const v = vars[useOf.get(s.id)!.var];
        write(locate(v, ctx, fn, line), value, v, fn, line);
        return;
      }
      case 'print': {
        const value = evaluate(s.value, ctx);
        if (isFn(value)) throw printError(line);
        if (output.length === CLOSURE_LIMITS.output) throw limitHalt('output');
        output.push(String(value));
        record({ kind: 'print', fn, line, text: String(value) });
        return;
      }
      case 'return':
        throw new Return(evaluate(s.value, ctx));
      case 'call':
        evaluate(s.value, ctx);
        return;
      case 'if': {
        const condition = evaluate(s.condition, ctx);
        if (typeof condition !== 'boolean') throw conditionError(line);
        if (condition) list(s.then, ctx);
        else if (s.otherwise) list(s.otherwise, ctx);
        return;
      }
      case 'while':
        for (;;) {
          const condition = evaluate(s.condition, ctx);
          if (typeof condition !== 'boolean') throw conditionError(line);
          if (!condition) return;
          list(s.body, ctx);
          if (++counts.steps > CLOSURE_LIMITS.steps) throw limitHalt('steps');
        }
      case 'block':
        return list(s.body, ctx);
    }
  };

  let stop: RunStop = { kind: 'done' };
  try {
    list(functions[0].body, null);
  } catch (signal) {
    if (!(signal instanceof Halt)) throw signal;
    stop = signal.stop;
  }
  record({ kind: 'stop', fn: live.at(-1)?.fn ?? 0, line: stop.kind === 'error' ? stop.line : 0, stop });
  return { strategy, output, stop, counts, incident, events, hidden };
}

/* --------------------------------------------------------------- comparing */

export type Verdict = 'same' | 'different' | 'unknown';
const stopKey = (stop: RunStop) =>
  stop.kind === 'done' ? 'done' : stop.kind === 'error' ? `error:${stop.line}:${stop.message}` : `limit:${stop.what}`;
export function compareWithReference(reference: { output: string[]; stop: RunStop }, run: { output: string[]; stop: RunStop }): Verdict {
  const shared = Math.min(reference.output.length, run.output.length);
  for (let i = 0; i < shared; i++) if (reference.output[i] !== run.output[i]) return 'different';
  if (reference.stop.kind === 'limit') return 'unknown';
  if (reference.output.length !== run.output.length) return 'different';
  return stopKey(reference.stop) === stopKey(run.stop) ? 'same' : 'different';
}
/** Index of the first output line that differs, or -1. */
export function firstDifference(reference: string[], other: string[]) {
  for (let i = 0; i < Math.max(reference.length, other.length); i++) if (reference[i] !== other[i]) return i;
  return -1;
}

/* ------------------------------------------------------------ presentation */

export function stopText(stop: RunStop): string {
  if (stop.kind === 'done') return T('正常结束');
  if (stop.kind === 'error') return T('第 {#0} 行报错：{#1}', stop.line, stop.message);
  return stop.what === 'steps'
    ? T('执行超过 {#0} 条语句，停止', CLOSURE_LIMITS.steps)
    : stop.what === 'calls'
      ? T('调用超过 {#0} 层，停止', CLOSURE_LIMITS.calls)
      : T('输出超过 {#0} 行，停止', CLOSURE_LIMITS.output);
}
export const modeText = (mode: Mode) =>
  mode === 'static' ? T('静态数据区') : mode === 'frame' ? T('留在栈帧') : mode === 'copy' ? T('按值捕获') : T('装箱，放到堆上');
const list = (items: string[]) => items.join(T('、'));
const varList = (program: ClosureProgram, ids: number[]) => list(ids.map((v) => program.vars[v].name));

export type ClosureFrame =
  | { kind: 'resolve'; fn: number; message: string }
  | { kind: 'free'; fn: number; message: string }
  | { kind: 'decide'; message: string }
  | { kind: 'run'; index: number; event: RunEvent; message: string }
  | { kind: 'compare'; message: string };

function resolveMessage(program: ClosureProgram, f: number): string {
  const seen = new Map<number, NameUse>();
  for (const use of program.uses) if (use.fn === f && !seen.has(use.var)) seen.set(use.var, use);
  const name = fnName(program, f);
  if (!seen.size) return T('{#0} 里没有用到任何名字。', name);
  const of = (how: UseHow) => [...seen.values()].filter((use) => use.how === how).map((use) => use.var);
  const owners = [...new Set(of('outer').map((v) => program.vars[v].owner))];
  return sentences([
    T('引用消解：{#0} 里用到 {#1} 个名字，逐个找到它们的声明。', name, seen.size),
    of('own').length > 0 && T('{#0} 是它自己的形参、变量或内层函数，放在它自己的栈帧里。', varList(program, of('own'))),
    ...owners.map((owner) =>
      T('{#0} 是外层函数 {#1} 的，这样的名字叫自由变量。', varList(program, of('outer').filter((v) => program.vars[v].owner === owner)), fnName(program, owner)),
    ),
    of('global').length > 0 && T('{#0} 写在顶层，放在静态数据区，一直都在，不用捕获。', varList(program, of('global'))),
    of('self').length > 0 && T('{#0} 是它自己的名字：调用自己时用的就是正在执行的这个闭包，不用捕获。', name),
  ]);
}

function freeMessage(program: ClosureProgram, f: number): string {
  const { info } = program;
  const name = fnName(program, f);
  const carried = info[f].free.filter((v) => !info[f].direct.includes(v));
  const needs = info[f].children.filter((c) => info[c].free.some((v) => carried.includes(v))).map((c) => program.functions[c].name);
  return sentences([
    info[f].direct.length
      ? T('{#0} 直接用到外层的 {#1}。', name, varList(program, info[f].direct))
      : T('{#0} 自己没有直接用到外层的变量。', name),
    carried.length > 0 &&
      T('它里面的 {#0} 要用 {#1}；创建 {#0} 的闭包时只能从 {#2} 这里拿，所以 {#2} 也要带上。', list(needs), varList(program, carried), name),
    T('合起来，{#0} 的自由变量是 {#1}。外层函数返回以后，{#0} 还可能被调用，所以创建它的闭包时要把这些变量一起带走。', name, varList(program, info[f].free)),
  ]);
}

function decideMessage(program: ClosureProgram): string {
  const captured = program.vars.filter((v) => v.capturedBy.length);
  const frame = program.vars.filter((v) => v.mode === 'frame').length;
  if (!captured.length) return T('没有变量被闭包捕获，所有变量都留在栈帧里，不需要装箱，也不需要拷贝。');
  const boxes = captured.filter((v) => v.mode === 'box');
  const copies = captured.filter((v) => v.mode === 'copy');
  return sentences([
    T('被闭包捕获的变量有 {#0} 个。', captured.length),
    boxes.length > 0 &&
      T(
        '声明以后还会被赋值的有 {#0}，要装箱：在堆上放一个箱子，栈帧和闭包里都只放指向箱子的引用，谁改了大家都看得到。',
        list(boxes.map((v) => T('{#0}（{#1} 第 {#2} 行）', v.name, fnName(program, v.assigns[0].fn), v.assigns[0].line))),
      ),
    copies.length > 0 && T('{#0} 声明以后再没被赋值，创建闭包时拷贝一份值就够了。', list(copies.map((v) => v.name))),
    frame > 0 && T('其余 {#0} 个变量没有被捕获，留在栈帧里。', frame),
  ]);
}

function eventMessage(program: ClosureProgram, event: RunEvent): string {
  const { vars } = program;
  switch (event.kind) {
    case 'call':
      return sentences([
        T('调用 {#0}({#1})，在栈上压入它的栈帧。', program.functions[event.callee].name, event.args.join(', ')),
        event.obj > 0 && program.info[event.callee].free.length > 0 && T('它的自由变量从闭包 #{#0} 里拿。', event.obj),
      ]);
    case 'box':
      return T('声明 {#0}：它被闭包捕获，以后还会被赋值，所以在堆上分配箱子 #{#1}，放进 {#2}；栈帧里只放指向箱子的引用。', vars[event.var].name, event.box, event.text);
    case 'closure': {
      const copies = event.captures.filter((c) => c.how === 'copy');
      const boxes = event.captures.filter((c) => c.how === 'box');
      return sentences([
        T('执行到 func {#0}，在堆上创建它的闭包 #{#1}。', program.functions[event.target].name, event.obj),
        !event.captures.length && T('它没有自由变量，闭包里只有代码。'),
        copies.length > 0 && T('拷贝 {#0}。', list(copies.map((c) => `${vars[c.var].name} = ${c.text}`))),
        boxes.length > 0 && T('{#0} 只放箱子的引用，和外面共用同一个箱子。', list(boxes.map((c) => `${vars[c.var].name} → ${c.text}`))),
      ]);
    }
    case 'return':
      return sentences([
        T('{#0} 返回 {#1}，它的栈帧拆掉。', program.functions[event.callee].name, event.text),
        event.closure && T('返回的闭包在堆上，它用到的变量要么拷贝进了闭包，要么在箱子里，不会跟着栈帧消失。'),
      ]);
    case 'print':
      return T('输出 {#0}。', event.text);
    case 'stop':
      return event.stop.kind === 'done' ? T('程序执行完毕，共输出 {#0} 行。', event.snapshot.output.length) : stopText(event.stop);
  }
}

function incidentText(program: ClosureProgram, incident: Incident): string {
  const v = program.vars[incident.var].name;
  const fn = fnName(program, incident.fn);
  if (incident.kind === 'dangling')
    return T('{#0} 第 {#1} 行要用 {#2}，沿访问链接要经过 {#3} 的栈帧，可它已经拆掉了，读到的是 {#4}。', fn, incident.line, v, fnName(program, incident.frame), incident.text);
  if (incident.kind === 'reuse')
    return T('第 {#0} 行再次声明 {#1}，写进的还是栈帧里同一格，之前创建的闭包看到的也跟着变了。', incident.line, v);
  return T('{#0} 第 {#1} 行改了自己那份 {#2}，别处拷贝的那份不会跟着变。', fn, incident.line, v);
}

function compareMessage(analysis: Omit<ClosureAnalysis, 'frames' | 'summary'>): string {
  const { runs, verdicts, program } = analysis;
  const about = (strategy: 'link' | 'copy') => {
    const run = runs[strategy];
    const name = strategyName(strategy);
    if (verdicts[strategy] === 'unknown') return T('{#0}：参考解释器没有正常结束，暂不能判定。', name);
    if (verdicts[strategy] === 'same')
      return run.incident
        ? T('{#0}：输出碰巧一致，但有隐患：{#1}', name, incidentText(program, run.incident))
        : strategy === 'link'
          ? T('{#0}：这次一致，闭包都在外层函数返回之前用完了，栈帧还在。', name)
          : T('{#0}：这次一致，没有哪个被拷贝的变量在一处改了、又在另一处读。', name);
    return run.incident ? T('{#0}：结果不同。{#1}', name, incidentText(program, run.incident)) : T('{#0}：结果不同。', name);
  };
  const a = runs.analysis.counts;
  const b = runs.boxall.counts;
  return sentences([
    T('同一个程序按四种做法各执行一遍，再和参考解释器对照；参考解释器每声明一次就新开一个变量，按名字一层层往外找。'),
    verdicts.analysis === 'same'
      ? T('本页的闭包分析与参考解释器一致：装箱 {#0} 个，拷贝 {#1} 个值，堆上 {#2} 格；全部装箱要 {#3} 个箱子、堆上 {#4} 格。', a.boxes, a.copied, a.heapCells, b.boxes, b.heapCells)
      : verdicts.analysis === 'unknown'
        ? T('参考解释器没有正常结束，本页的闭包分析暂不能判定。')
        : T('本页的闭包分析与参考解释器不一致，说明分析有错误。'),
    about('link'),
    about('copy'),
  ]);
}

export interface ClosureAnalysis {
  program: ClosureProgram;
  reference: ReferenceRun;
  runs: Record<Strategy, ClosureRun>;
  verdicts: Record<Strategy, Verdict>;
  frames: ClosureFrame[];
  summary: { functions: number; nested: number; captured: number; boxed: number; copied: number };
}

export function analyzeClosureProgram(source: string): ClosureAnalysis {
  const program = checkClosures(parseClosures(source));
  const reference = runReference(program);
  const runs = Object.fromEntries(STRATEGIES.map((s) => [s, runStrategy(program, s, s === 'analysis')])) as Record<Strategy, ClosureRun>;
  const verdicts = Object.fromEntries(STRATEGIES.map((s) => [s, compareWithReference(reference, runs[s])])) as Record<Strategy, Verdict>;
  const { functions, info, vars } = program;
  const frames: ClosureFrame[] = [];
  for (let f = 1; f < functions.length; f++) frames.push({ kind: 'resolve', fn: f, message: resolveMessage(program, f) });
  // Innermost first: a function's free variables include what its inner functions need.
  for (let f = functions.length - 1; f >= 1; f--) if (info[f].free.length) frames.push({ kind: 'free', fn: f, message: freeMessage(program, f) });
  frames.push({ kind: 'decide', message: decideMessage(program) });
  runs.analysis.events.forEach((event, index) => frames.push({ kind: 'run', index, event, message: eventMessage(program, event) }));
  frames.push({ kind: 'compare', message: compareMessage({ program, reference, runs, verdicts }) });
  return {
    program, reference, runs, verdicts, frames,
    summary: {
      functions: functions.length - 1,
      nested: functions.filter((f) => f.depth > 1).length,
      captured: vars.filter((v) => v.capturedBy.length).length,
      boxed: vars.filter((v) => v.mode === 'box').length,
      copied: vars.filter((v) => v.mode === 'copy').length,
    },
  };
}

export function analyzeClosures(source: string) {
  try {
    return { ok: true as const, analysis: analyzeClosureProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
