import { T, sentences } from '../i18n';
import { tokenize } from './lexer';
import { arithmetic, evaluateBinary } from './operations';
import { CompileError, type NodeBase } from './model';

// Lab 43: control-flow checks (chapter 04, "scene 1: control-flow checks"). A small dialect with
// functions, if / while, break / continue, return and `var x;` without a value. The checks follow the
// Java rules (JLS §14.22, §8.4.7 and chapter 16) restricted to this dialect: a statement is reachable
// only if the one before it can complete normally, a function whose body can complete normally is
// missing a return, a while whose condition is the constant true completes normally only through a
// reachable break, an if never looks at a constant condition for reachability, and a local variable
// must be definitely assigned on every path before it is read (here constant conditions do count,
// for if as well as while). break and continue must sit inside a loop of the same function, return
// inside a function. Three other ways of checking (one path is enough, no constant conditions, if
// uses constant conditions too) run on the same program, and all four are compared with a run.

export const FLOW_LIMITS = {
  functions: 12,
  params: 6,
  /** Parameters and variables of one function, or variables of the top level. */
  names: 24,
  steps: 20000,
  calls: 64,
  output: 60,
  /** Replay events recorded for the check this page uses. */
  events: 300,
  /** Errors kept for one way of checking. */
  issues: 20,
};

interface Span {
  start: number;
  end: number;
}

/* ------------------------------------------------------------------ syntax */

export type FExpr = NodeBase &
  (
    | { kind: 'literal'; value: number | boolean }
    | { kind: 'name'; name: string }
    | { kind: 'neg'; operand: FExpr }
    | { kind: 'binary'; operator: string; left: FExpr; right: FExpr }
    | { kind: 'call'; callee: string; at: Span; args: FExpr[] }
  );
export interface FBlock extends NodeBase {
  body: FStmt[];
}
export type FStmt = NodeBase &
  (
    | { kind: 'var'; name: string; at: Span; value: FExpr | null }
    | { kind: 'assign'; name: string; at: Span; value: FExpr }
    | { kind: 'print'; value: FExpr }
    | { kind: 'call'; value: FExpr }
    | { kind: 'return'; value: FExpr }
    | { kind: 'break' }
    | { kind: 'continue' }
    | { kind: 'if'; condition: FExpr; then: FBlock; otherwise: FBlock | null }
    | { kind: 'while'; condition: FExpr; body: FBlock }
    | { kind: 'block'; body: FBlock }
    | { kind: 'func'; fn: number }
  );
export interface FParam extends Span {
  name: string;
}
export interface FFunction extends Span {
  id: number;
  /** Empty for the top level (function 0). */
  name: string;
  params: FParam[];
  body: FBlock;
  head: Span;
}
export interface FlowSource {
  source: string;
  /** functions[0] is the top level; the others follow in source order. */
  functions: FFunction[];
}

const PRECEDENCE: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4 };
const RESERVED = new Set(['func', 'var', 'break', 'continue']);

export function parseFlow(source: string): FlowSource {
  const { tokens } = tokenize(source, { functions: true });
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  const functions: FFunction[] = [
    { id: 0, name: '', params: [], body: { id: serial++, body: [], start: 0, end: source.length }, head: { start: 0, end: 0 }, start: 0, end: source.length },
  ];
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const fail = (message: string, at: Span = peek()): never => {
    throw new CompileError({ stage: 'flowcheck', message, start: at.start, end: at.end });
  };
  const take = (expected?: string) => {
    if (expected && peek().text !== expected) fail(T('期望「{#0}」，实际读到「{#1}」。', expected, peek().text));
    return tokens[cursor++];
  };
  const isName = (ahead = 0) => peek(ahead).kind === 'identifier' && !RESERVED.has(peek(ahead).text);
  const name = () => {
    if (!isName()) fail(T('这里需要名字：ASCII 标识符，不能是 func、var、break 或 continue。'));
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

  function primary(): FExpr {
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
    if (isName()) {
      take();
      if (peek().text !== '(') return { kind: 'name', name: token.text, ...node(token.start) };
      take('(');
      const args: FExpr[] = [];
      if (peek().text !== ')') {
        for (;;) {
          if (args.length === FLOW_LIMITS.params) fail(T('一次调用最多传入 {#0} 个实参。', FLOW_LIMITS.params));
          args.push(nested(() => expression()));
          if (peek().text !== ',') break;
          take(',');
        }
      }
      take(')');
      return { kind: 'call', callee: token.text, at: span(token), args, ...node(token.start) };
    }
    if (token.text === '(') {
      take();
      const value = nested(() => expression());
      take(')');
      return value;
    }
    return fail(T('期望表达式，实际读到「{#0}」。', token.text));
  }
  function expression(min = 1): FExpr {
    let left = primary();
    while ((PRECEDENCE[peek().text] ?? 0) >= min) {
      const operator = take().text;
      const right = nested(() => expression(PRECEDENCE[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function block(fn: number): FBlock {
    const open = take('{');
    const body: FStmt[] = [];
    while (peek().text !== '}' && peek().kind !== 'eof') body.push(nested(() => statement(fn, false)));
    take('}');
    return { body, ...node(open.start) };
  }
  function braced(fn: number, what: string): FBlock {
    if (peek().text !== '{') fail(T('{#0} 的主体需要花括号。', what));
    return block(fn);
  }
  function definition(): number {
    const start = take('func').start;
    const id = name();
    if (functions.length - 1 === FLOW_LIMITS.functions) fail(T('最多定义 {#0} 个函数。', FLOW_LIMITS.functions), id);
    const index = functions.length;
    const fn: FFunction = { id: index, name: id.text, params: [], body: { id: -1, body: [], start: 0, end: 0 }, head: span(id), start, end: id.end };
    functions.push(fn);
    take('(');
    if (peek().text !== ')') {
      for (;;) {
        if (fn.params.length === FLOW_LIMITS.params) fail(T('每个函数最多 {#0} 个形参。', FLOW_LIMITS.params));
        const param = name();
        fn.params.push({ name: param.text, ...span(param) });
        if (peek().text !== ',') break;
        take(',');
      }
    }
    take(')');
    if (peek().text !== '{') fail(T('函数体需要花括号；不支持函数原型。'));
    fn.body = block(index);
    fn.end = fn.body.end;
    return index;
  }
  function statement(fn: number, outermost: boolean): FStmt {
    const token = peek();
    if (token.text === '{') {
      const body = block(fn);
      return { kind: 'block', body, ...node(token.start) };
    }
    if (token.text === 'func') {
      if (!outermost) fail(T('函数只能写在最外层，不能写在函数、语句块、if 或 while 里。'));
      const index = definition();
      return { kind: 'func', fn: index, ...node(token.start) };
    }
    if (token.text === 'var') {
      take();
      const id = name();
      let value: FExpr | null = null;
      if (peek().text === '=') {
        take();
        value = expression();
      }
      take(';');
      return { kind: 'var', name: id.text, at: span(id), value, ...node(token.start) };
    }
    if (token.text === 'if' || token.text === 'while') {
      take();
      take('(');
      const condition = expression();
      take(')');
      if (token.text === 'while') {
        const body = braced(fn, 'while');
        return { kind: 'while', condition, body, ...node(token.start) };
      }
      const then = braced(fn, 'if');
      let otherwise: FBlock | null = null;
      if (peek().text === 'else') {
        take();
        if (peek().text === 'if') {
          const inner = nested(() => statement(fn, false));
          otherwise = { body: [inner], id: serial++, start: inner.start, end: inner.end };
        } else if (peek().text === '{') otherwise = block(fn);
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
      take();
      const value = expression();
      take(';');
      return { kind: 'return', value, ...node(token.start) };
    }
    if (token.text === 'break' || token.text === 'continue') {
      take();
      take(';');
      return { kind: token.text as 'break' | 'continue', ...node(token.start) };
    }
    if (isName() && peek(1).text === '=') {
      take();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'assign', name: token.text, at: span(token), value, ...node(token.start) };
    }
    if (isName() || token.text === '(') {
      const value = expression();
      if (value.kind !== 'call') fail(T('独立表达式语句必须是函数调用。'), value);
      take(';');
      return { kind: 'call', value, ...node(token.start) };
    }
    return fail(T('这里需要 var、func、赋值、调用、return、break、continue、print、if、while 或语句块。'));
  }

  while (peek().kind !== 'eof') functions[0].body.body.push(nested(() => statement(0, true)));
  return { source, functions };
}

/* ---------------------------------------------------------- name resolution */

export interface FVar extends Span {
  id: number;
  name: string;
  owner: number;
  kind: 'param' | 'local';
  line: number;
  /** A parameter, or a variable declared with a value. */
  init: boolean;
}
export interface FlowProgram extends FlowSource {
  vars: FVar[];
  /** Name expression → variable. */
  useOf: Map<number, number>;
  /** Assignment → variable. */
  assignOf: Map<number, number>;
  /** Declaration → variable. */
  declOf: Map<number, number>;
  /** Call expression → function. */
  callOf: Map<number, number>;
  /** Parameters of each function, by function. */
  paramsOf: number[][];
  lineAt: (position: number) => number;
}

export function resolveFlow(parsed: FlowSource): FlowProgram {
  const { source, functions } = parsed;
  const lines = new Int32Array(source.length + 1);
  for (let i = 0, line = 1; i <= source.length; i++) {
    lines[i] = line;
    if (source[i] === '\n') line++;
  }
  const lineAt = (position: number) => lines[Math.max(0, Math.min(position, source.length))];
  const fail = (message: string, at: Span): never => {
    throw new CompileError({ stage: 'flowcheck', message, start: at.start, end: at.end });
  };
  const byName = new Map<string, number>();
  for (const fn of functions.slice(1)) {
    const seen = byName.get(fn.name);
    if (seen !== undefined) fail(T('函数 {#0} 已经在第 {#1} 行定义过。', fn.name, lineAt(functions[seen].head.start)), fn.head);
    byName.set(fn.name, fn.id);
  }
  const vars: FVar[] = [];
  const useOf = new Map<number, number>();
  const assignOf = new Map<number, number>();
  const declOf = new Map<number, number>();
  const callOf = new Map<number, number>();
  const paramsOf: number[][] = functions.map(() => []);
  const counts = functions.map(() => 0);
  const topNames = new Set<string>();
  const collect = (list: FStmt[]): void => {
    for (const s of list) {
      if (s.kind === 'var') topNames.add(s.name);
      else if (s.kind === 'block') collect(s.body.body);
      else if (s.kind === 'while') collect(s.body.body);
      else if (s.kind === 'if') {
        collect(s.then.body);
        if (s.otherwise) collect(s.otherwise.body);
      }
    }
  };
  collect(functions[0].body.body);

  // One scope per block; a function sees only its own parameters and variables.
  let scopes: Map<string, number>[] = [];
  let fn = 0;
  const lookup = (name: string) => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const found = scopes[i].get(name);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const declare = (name: string, at: Span, kind: FVar['kind'], init: boolean) => {
    if (byName.has(name)) fail(T('{#0} 已经是函数名，不能再当变量名。', name), at);
    const seen = lookup(name);
    if (seen !== undefined)
      fail(T('{#0} 已经在第 {#1} 行声明过；本页不允许同名的名字遮住外面的名字。', name, vars[seen].line), at);
    if (counts[fn] === FLOW_LIMITS.names)
      fail(fn === 0 ? T('顶层的变量最多 {#0} 个。', FLOW_LIMITS.names) : T('每个函数的形参和变量合起来最多 {#0} 个。', FLOW_LIMITS.names), at);
    counts[fn]++;
    const id = vars.length;
    vars.push({ id, name, owner: fn, kind, line: lineAt(at.start), start: at.start, end: at.end, init });
    scopes[scopes.length - 1].set(name, id);
    return id;
  };
  const find = (name: string, at: Span) => {
    const found = lookup(name);
    if (found !== undefined) return found;
    if (byName.has(name)) return fail(T('{#0} 是函数，只能调用，不能当值用。', name), at);
    if (fn !== 0 && topNames.has(name))
      return fail(T('函数里看不到顶层的变量 {#0}；本页的函数只能用自己的形参和变量。', name), at);
    return fail(T('{#0} 还没有声明；名字要先声明再使用。', name), at);
  };
  const expr = (e: FExpr): void => {
    switch (e.kind) {
      case 'literal':
        return;
      case 'name':
        useOf.set(e.id, find(e.name, e));
        return;
      case 'neg':
        return expr(e.operand);
      case 'binary':
        expr(e.left);
        return expr(e.right);
      case 'call': {
        const target = byName.get(e.callee);
        if (target === undefined)
          return fail(
            lookup(e.callee) !== undefined ? T('{#0} 是变量，不是函数；本页只能按函数名调用。', e.callee) : T('没有叫 {#0} 的函数。', e.callee),
            e.at,
          );
        const want = functions[target].params.length;
        if (want !== e.args.length) fail(T('{#0} 需要 {#1} 个实参，这里给了 {#2} 个。', e.callee, want, e.args.length), e);
        callOf.set(e.id, target);
        for (const arg of e.args) expr(arg);
      }
    }
  };
  const block = (b: FBlock) => {
    scopes.push(new Map());
    for (const s of b.body) stmt(s);
    scopes.pop();
  };
  const stmt = (s: FStmt): void => {
    switch (s.kind) {
      case 'var':
        if (s.value) expr(s.value);
        declOf.set(s.id, declare(s.name, s.at, 'local', !!s.value));
        return;
      case 'assign':
        expr(s.value);
        assignOf.set(s.id, find(s.name, s.at));
        return;
      case 'print':
      case 'call':
      case 'return':
        return expr(s.value);
      case 'break':
      case 'continue':
        return;
      case 'if':
        expr(s.condition);
        block(s.then);
        if (s.otherwise) block(s.otherwise);
        return;
      case 'while':
        expr(s.condition);
        return block(s.body);
      case 'block':
        return block(s.body);
      case 'func': {
        const g = functions[s.fn];
        const outer = { scopes, fn };
        scopes = [new Map()];
        fn = g.id;
        for (const p of g.params) paramsOf[g.id].push(declare(p.name, p, 'param', true));
        block(g.body);
        ({ scopes, fn } = outer);
      }
    }
  };
  block(functions[0].body);
  return { source, functions, vars, useOf, assignOf, declOf, callOf, paramsOf, lineAt };
}

/* ------------------------------------------------------------------ checks */

/** any: one path is enough; java: this page; noconst: no constant conditions; allconst: if uses them too. */
export type FlowMode = 'any' | 'java' | 'noconst' | 'allconst';
export const FLOW_MODES: FlowMode[] = ['any', 'java', 'noconst', 'allconst'];
export const flowModeName = (mode: FlowMode) =>
  mode === 'any' ? T('有一条路就算') : mode === 'java' ? T('本页的检查') : mode === 'noconst' ? T('不看常量条件') : T('if 也看常量条件');

interface Rules {
  /** Definite assignment meets paths with an intersection; otherwise with a union (assigned on some path). */
  all: boolean;
  /** Reachability treats a while condition that is the constant true or false as such. */
  loopConst: boolean;
  /** Reachability treats an if condition that is a constant as such. */
  ifConst: boolean;
  /** Definite assignment treats constant conditions as such (if and while). */
  daConst: boolean;
  /** Reports statements that cannot be reached. */
  unreachable: boolean;
  /** A function with one reachable return counts as returning. */
  anyReturn: boolean;
}
const RULES: Record<FlowMode, Rules> = {
  any: { all: false, loopConst: true, ifConst: false, daConst: true, unreachable: false, anyReturn: true },
  java: { all: true, loopConst: true, ifConst: false, daConst: true, unreachable: true, anyReturn: false },
  noconst: { all: true, loopConst: false, ifConst: false, daConst: false, unreachable: true, anyReturn: false },
  allconst: { all: true, loopConst: true, ifConst: true, daConst: true, unreachable: true, anyReturn: false },
};

export type IssueKind = 'unreachable' | 'return' | 'assign' | 'place';
export interface FlowIssue {
  kind: IssueKind;
  line: number;
  fn: number;
  /** The statement or block that cannot be reached, the name read, the function, or the misplaced statement. */
  node: number;
  /** The variable read, for kind assign. */
  var?: number;
  message: string;
}

/** Why the current point cannot be reached. */
export type Cause =
  | { kind: 'jump'; what: 'return' | 'break' | 'continue'; line: number }
  | { kind: 'both'; line: number }
  | { kind: 'forever'; line: number }
  | { kind: 'const'; line: number; value: boolean; loop: boolean };

interface State {
  /** Reachable by the reachability rules of this way of checking. */
  reach: boolean;
  /** Reachable when every constant condition counts; definite assignment is vacuous where this is false. */
  live: boolean;
  /** Definitely assigned variables (assigned on some path for the any way of checking). */
  da: Set<number>;
  why: Cause | null;
}

export type SnapState = 'yes' | 'no' | 'void';
export interface SnapVar {
  var: number;
  state: SnapState;
  /** New or different since the previous event. */
  changed: boolean;
}
type DistributiveOmit<E, K extends PropertyKey> = E extends unknown ? Omit<E, K> : never;
export type FlowEvent = { line: number; fn: number; reach: boolean; live: boolean; why: Cause | null; snapshot: SnapVar[] } & (
  | { kind: 'begin'; target: number }
  | { kind: 'declare'; var: number; assigned: boolean }
  | { kind: 'assign'; var: number }
  | { kind: 'branch'; constant: boolean | null; hasElse: boolean }
  | { kind: 'merge'; at: number; thenReach: boolean; elseReach: boolean; thenLive: boolean; elseLive: boolean; hasElse: boolean; dropped: number[] }
  | { kind: 'loop'; constant: boolean | null }
  | { kind: 'exit'; at: number; constant: boolean | null; breaks: number; dropped: number[] }
  | { kind: 'jump'; jump: 'return' | 'break' | 'continue' }
  | { kind: 'issue'; issue: FlowIssue }
  | { kind: 'end'; target: number; falls: boolean }
  | { kind: 'done'; issues: number }
);
type EventBody = DistributiveOmit<FlowEvent, 'line' | 'fn' | 'reach' | 'live' | 'why' | 'snapshot'>;

export interface FlowCheck {
  mode: FlowMode;
  issues: FlowIssue[];
  /** Errors found, including the ones past FLOW_LIMITS.issues. */
  total: number;
  events: FlowEvent[];
  hidden: number;
  /** For every function: can its end be reached, and was a reachable return seen. */
  ends: { fn: number; falls: boolean; returned: boolean }[];
}

/** The value of an expression made only of literals and operators; null if it has a name, a call or fails. */
export function constantOf(e: FExpr): number | boolean | null {
  switch (e.kind) {
    case 'literal':
      return e.value;
    case 'neg': {
      const value = constantOf(e.operand);
      if (typeof value !== 'number') return null;
      try {
        return arithmetic('-', 0, value);
      } catch {
        return null;
      }
    }
    case 'binary': {
      const left = constantOf(e.left);
      const right = constantOf(e.right);
      if (left === null || right === null) return null;
      try {
        return evaluateBinary(e.operator, left, right);
      } catch {
        return null;
      }
    }
    default:
      return null;
  }
}
const conditionOf = (e: FExpr) => {
  const value = constantOf(e);
  return typeof value === 'boolean' ? value : null;
};

function unreachableMessage(line: number, why: Cause | null): string {
  if (!why) return T('第 {#0} 行的语句执行不到。', line);
  switch (why.kind) {
    case 'jump':
      return T('第 {#0} 行的语句执行不到：前面第 {#1} 行的 {#2} 已经离开了这里。', line, why.line, why.what);
    case 'both':
      return T('第 {#0} 行的语句执行不到：第 {#1} 行的 if 两条路都没有走到后面。', line, why.line);
    case 'forever':
      return T('第 {#0} 行的语句执行不到：第 {#1} 行的 while 条件是常量 true，又没有能走到的 break，循环永远出不来。', line, why.line);
    case 'const':
      return why.loop
        ? T('第 {#0} 行的循环体执行不到：第 {#1} 行 while 的条件是常量 false。', line, why.line)
        : T('第 {#0} 行的分支执行不到：第 {#1} 行 if 的条件是常量 {#2}。', line, why.line, String(why.value));
  }
}

export function checkFlow(program: FlowProgram, mode: FlowMode, record = false): FlowCheck {
  const { functions, vars, useOf, assignOf, declOf, paramsOf, lineAt } = program;
  const rules = RULES[mode];
  const issues: FlowIssue[] = [];
  let total = 0;
  const events: FlowEvent[] = [];
  let hidden = 0;
  const ends: FlowCheck['ends'] = [];
  let cur: State = { reach: true, live: true, da: new Set(), why: null };
  let fn = 0;
  let line = 1;
  let visible: number[] = [];
  let loops: { breaks: State[]; continues: State[] }[] = [];
  let returned = false;
  let shown = new Map<number, SnapState>();

  const copy = (s: State): State => ({ ...s, da: new Set(s.da) });
  /** Variables assigned anywhere in a loop body, for the may analysis. */
  const assigned = new Map<number, Set<number>>();
  const assignedIn = (b: FBlock): Set<number> => {
    let found = assigned.get(b.id);
    if (found) return found;
    found = new Set();
    const walk = (list: FStmt[]): void => {
      for (const s of list) {
        if (s.kind === 'assign') found!.add(assignOf.get(s.id)!);
        else if (s.kind === 'block' || s.kind === 'while') walk(s.body.body);
        else if (s.kind === 'if') {
          walk(s.then.body);
          if (s.otherwise) walk(s.otherwise.body);
        }
      }
    };
    walk(b.body);
    assigned.set(b.id, found);
    return found;
  };
  const merge = (a: State, b: State): State => {
    const reach = a.reach || b.reach;
    const live = a.live || b.live;
    let da: Set<number>;
    if (!a.live) da = new Set(b.da);
    else if (!b.live) da = new Set(a.da);
    else if (rules.all) da = new Set([...a.da].filter((v) => b.da.has(v)));
    else da = new Set([...a.da, ...b.da]);
    return { reach, live, da, why: reach ? null : (a.why ?? b.why) };
  };
  const emit = (body: EventBody, force = false) => {
    if (!record) return;
    if (!force && events.length >= FLOW_LIMITS.events) {
      hidden++;
      return;
    }
    const snapshot = visible.map((v) => {
      const state: SnapState = !cur.live ? 'void' : cur.da.has(v) ? 'yes' : 'no';
      return { var: v, state, changed: shown.get(v) !== state };
    });
    shown = new Map(snapshot.map((s) => [s.var, s.state]));
    events.push({ line, fn, reach: cur.reach, live: cur.live, why: cur.reach ? null : cur.why, snapshot, ...body } as FlowEvent);
  };
  const report = (issue: FlowIssue) => {
    if (issues.some((i) => i.kind === issue.kind && i.node === issue.node)) return;
    total++;
    if (issues.length === FLOW_LIMITS.issues) return;
    issues.push(issue);
    const at = line;
    line = issue.line;
    emit({ kind: 'issue', issue }, true);
    line = at;
  };

  const reads = (e: FExpr): void => {
    switch (e.kind) {
      case 'literal':
        return;
      case 'name': {
        const v = useOf.get(e.id)!;
        if (cur.live && !cur.da.has(v)) {
          const at = lineAt(e.start);
          report({
            kind: 'assign', line: at, fn, node: e.id, var: v,
            message: rules.all
              ? T('第 {#0} 行读 {#1}，可有的路径走到这里时还没给它赋值。', at, vars[v].name)
              : T('第 {#0} 行读 {#1}，可走到这里的路径都没给它赋值。', at, vars[v].name),
          });
        }
        return;
      }
      case 'neg':
        return reads(e.operand);
      case 'binary':
        reads(e.left);
        return reads(e.right);
      case 'call':
        for (const arg of e.args) reads(arg);
    }
  };
  const misplaced = (s: FStmt, what: 'return' | 'break' | 'continue') => {
    const at = lineAt(s.start);
    report({
      kind: 'place', line: at, fn, node: s.id,
      message: what === 'return'
        ? T('第 {#0} 行：顶层不能写 return；return 只能写在函数里。', at)
        : T('第 {#0} 行的 {#1} 不在循环里；break 和 continue 只能写在本函数的循环里。', at, what),
    });
  };
  const jump = (what: 'return' | 'break' | 'continue', s: FStmt) => {
    cur = { reach: false, live: false, da: cur.da, why: { kind: 'jump', what, line: lineAt(s.start) } };
    emit({ kind: 'jump', jump: what });
  };

  const block = (b: FBlock) => {
    const mark = visible.length;
    if (!cur.reach && rules.unreachable) {
      // Only a constant condition leads into a block that cannot be reached.
      report({ kind: 'unreachable', line: lineAt(b.start), fn, node: b.id, message: unreachableMessage(lineAt(b.start), cur.why) });
    } else {
      let reported = false;
      for (const s of b.body) {
        if (s.kind === 'func') {
          analyzeFunction(s.fn);
          continue;
        }
        if (!cur.reach && rules.unreachable) {
          // Everything after the first unreachable statement of a block is unreachable too.
          if (!reported) report({ kind: 'unreachable', line: lineAt(s.start), fn, node: s.id, message: unreachableMessage(lineAt(s.start), cur.why) });
          reported = true;
          continue;
        }
        stmt(s);
      }
    }
    for (const v of visible.splice(mark)) cur.da.delete(v);
  };

  const ifStatement = (s: Extract<FStmt, { kind: 'if' }>) => {
    reads(s.condition);
    const at = lineAt(s.start);
    const k = conditionOf(s.condition);
    const before = copy(cur);
    const enter = (taken: boolean): State => {
      const never = k !== null && k !== taken;
      const cut = rules.ifConst && never;
      return {
        reach: before.reach && !cut,
        live: before.live && !(rules.daConst && never),
        da: new Set(before.da),
        why: cut ? { kind: 'const', line: at, value: k!, loop: false } : before.why,
      };
    };
    emit({ kind: 'branch', constant: k, hasElse: !!s.otherwise });
    cur = enter(true);
    block(s.then);
    const thenOut = cur;
    cur = enter(false);
    if (s.otherwise) block(s.otherwise);
    const elseOut = cur;
    cur = merge(thenOut, elseOut);
    if (!cur.reach) cur.why = { kind: 'both', line: at };
    line = lineAt(s.end - 1);
    const dropped =
      cur.live && thenOut.live && elseOut.live ? [...new Set([...thenOut.da, ...elseOut.da])].filter((v) => !cur.da.has(v) && visible.includes(v)) : [];
    emit({
      kind: 'merge', at, thenReach: thenOut.reach, elseReach: elseOut.reach, thenLive: thenOut.live, elseLive: elseOut.live,
      hasElse: !!s.otherwise, dropped,
    });
  };

  const whileStatement = (s: Extract<FStmt, { kind: 'while' }>) => {
    const at = lineAt(s.start);
    const k = conditionOf(s.condition);
    const before = copy(cur);
    const never = k === false;
    const bodyIn = (da: Set<number>): State => ({
      reach: before.reach && !(rules.loopConst && never),
      live: before.live && !(rules.daConst && never),
      da: new Set(da),
      why: rules.loopConst && never ? { kind: 'const', line: at, value: false, loop: true } : before.why,
    });
    // Must analysis: the body starts with what is assigned before the loop, because a later round only
    // adds assignments. May analysis: whatever the body assigns comes back to the loop head.
    const head = new Set(before.da);
    if (!rules.all) for (const v of assignedIn(s.body)) if (visible.includes(v)) head.add(v);
    cur = { ...before, da: new Set(head) };
    reads(s.condition);
    emit({ kind: 'loop', constant: k });
    cur = bodyIn(head);
    loops.push({ breaks: [], continues: [] });
    block(s.body);
    const loop = loops.pop()!;
    const bodyEnd = cur;
    const forever = k === true;
    let out: State = {
      reach: before.reach && !(rules.loopConst && forever),
      live: before.live && !(rules.daConst && forever),
      da: new Set(head),
      why: null,
    };
    for (const b of loop.breaks) out = merge(out, b);
    out.da = new Set([...out.da].filter((v) => visible.includes(v)));
    cur = out;
    if (!cur.reach) cur.why = { kind: 'forever', line: at };
    line = lineAt(s.end - 1);
    const seen = new Set<number>();
    for (const st of [bodyEnd, ...loop.breaks, ...loop.continues]) if (st.live) for (const v of st.da) if (visible.includes(v)) seen.add(v);
    const dropped = cur.live ? [...seen].filter((v) => !cur.da.has(v)) : [];
    emit({ kind: 'exit', at, constant: k, breaks: loop.breaks.filter((b) => b.reach).length, dropped });
  };

  const stmt = (s: FStmt): void => {
    line = lineAt(s.start);
    switch (s.kind) {
      case 'var': {
        if (s.value) reads(s.value);
        const v = declOf.get(s.id)!;
        visible.push(v);
        if (s.value) cur.da.add(v);
        else cur.da.delete(v);
        emit({ kind: 'declare', var: v, assigned: !!s.value });
        return;
      }
      case 'assign': {
        reads(s.value);
        const v = assignOf.get(s.id)!;
        const fresh = !cur.da.has(v);
        cur.da.add(v);
        if (fresh && cur.live) emit({ kind: 'assign', var: v });
        return;
      }
      case 'print':
      case 'call':
        reads(s.value);
        return;
      case 'return':
        reads(s.value);
        if (fn === 0) return misplaced(s, 'return');
        if (cur.reach) returned = true;
        return jump('return', s);
      case 'break':
      case 'continue': {
        const loop = loops.at(-1);
        if (!loop) return misplaced(s, s.kind);
        (s.kind === 'break' ? loop.breaks : loop.continues).push(copy(cur));
        return jump(s.kind, s);
      }
      case 'block':
        return block(s.body);
      case 'if':
        return ifStatement(s);
      case 'while':
        return whileStatement(s);
      case 'func':
        return;
    }
  };

  const analyzeFunction = (f: number) => {
    const outer = { cur, fn, visible, loops, returned, shown, line };
    const g = functions[f];
    fn = f;
    visible = [...paramsOf[f]];
    loops = [];
    returned = false;
    shown = new Map();
    cur = { reach: true, live: true, da: new Set(paramsOf[f]), why: null };
    line = lineAt(g.head.start);
    emit({ kind: 'begin', target: f });
    block(g.body);
    line = lineAt(g.body.end - 1);
    const falls = cur.reach;
    emit({ kind: 'end', target: f, falls });
    if (falls && !(rules.anyReturn && returned))
      report({ kind: 'return', line, fn: f, node: f, message: T('函数 {#0} 有的路径走到末尾也没有 return；每条路径都要返回一个值。', g.name) });
    ends.push({ fn: f, falls, returned });
    ({ cur, fn, visible, loops, returned, shown, line } = outer);
    // The top level's rows are shown again after the function.
    shown = new Map();
  };

  emit({ kind: 'begin', target: 0 });
  block(functions[0].body);
  emit({ kind: 'done', issues: total }, true);
  return { mode, issues, total, events, hidden, ends };
}

/* ------------------------------------------------------------------ runtime */

export type FlowStop =
  | { kind: 'done' }
  | { kind: 'error'; message: string; line: number; flow: IssueKind | null; node: number }
  | { kind: 'limit'; what: 'steps' | 'calls' | 'output' };
export interface FlowRun {
  output: string[];
  stop: FlowStop;
  /** Variable reads, each checked for a value at run time. */
  reads: number;
  /** Calls that came back through a return. */
  returns: number;
}

const UNSET = Symbol('unset');
type Cell = number | boolean | typeof UNSET;
class Halt {
  constructor(public stop: FlowStop) {}
}
class Jump {
  constructor(public what: 'break' | 'continue') {}
}
class Returned {
  constructor(public value: number | boolean) {}
}

/** Runs the program and stops at the first error; control-flow errors are marked with their kind. */
export function runFlow(program: FlowProgram): FlowRun {
  const { functions, vars, useOf, assignOf, declOf, callOf, paramsOf, lineAt } = program;
  const output: string[] = [];
  let steps = 0;
  let depth = 0;
  let reads = 0;
  let returns = 0;
  const tick = () => {
    if (++steps > FLOW_LIMITS.steps) throw new Halt({ kind: 'limit', what: 'steps' });
  };
  const error = (message: string, line: number, flow: IssueKind | null = null, node = -1) =>
    new Halt({ kind: 'error', message, line, flow, node });
  const evaluate = (e: FExpr, frame: Map<number, Cell>): number | boolean => {
    switch (e.kind) {
      case 'literal':
        return e.value;
      case 'name': {
        const v = useOf.get(e.id)!;
        const value = frame.get(v);
        reads++;
        if (value === undefined || value === UNSET) throw error(T('读 {#0} 时它还没有值。', vars[v].name), lineAt(e.start), 'assign', e.id);
        return value;
      }
      case 'neg': {
        const value = evaluate(e.operand, frame);
        try {
          return arithmetic('-', 0, value);
        } catch (failure) {
          if (failure instanceof Error) throw error(failure.message, lineAt(e.start));
          throw failure;
        }
      }
      case 'binary': {
        const left = evaluate(e.left, frame);
        const right = evaluate(e.right, frame);
        try {
          return evaluateBinary(e.operator, left, right);
        } catch (failure) {
          if (failure instanceof Error) throw error(failure.message, lineAt(e.start));
          throw failure;
        }
      }
      case 'call': {
        const args = e.args.map((arg) => evaluate(arg, frame));
        return call(callOf.get(e.id)!, args);
      }
    }
  };
  const call = (f: number, args: (number | boolean)[]): number | boolean => {
    if (depth === FLOW_LIMITS.calls) throw new Halt({ kind: 'limit', what: 'calls' });
    depth++;
    const g = functions[f];
    const frame = new Map<number, Cell>(paramsOf[f].map((v, i) => [v, args[i]]));
    try {
      run(g.body, frame, f, 0);
    } catch (signal) {
      if (!(signal instanceof Returned)) throw signal;
      depth--;
      returns++;
      return signal.value;
    }
    throw error(T('函数 {#0} 执行到末尾也没有遇到 return，调用它的地方拿不到返回值。', g.name), lineAt(g.body.end - 1), 'return', f);
  };
  const condition = (e: FExpr, frame: Map<number, Cell>) => {
    const value = evaluate(e, frame);
    if (typeof value !== 'boolean') throw error(T('条件必须是真假值（true 或 false）。'), lineAt(e.start));
    return value;
  };
  const run = (b: FBlock, frame: Map<number, Cell>, fn: number, loops: number) => {
    for (const s of b.body) exec(s, frame, fn, loops);
  };
  const exec = (s: FStmt, frame: Map<number, Cell>, fn: number, loops: number): void => {
    if (s.kind === 'func') return;
    tick();
    const at = lineAt(s.start);
    switch (s.kind) {
      case 'var':
        frame.set(declOf.get(s.id)!, s.value ? evaluate(s.value, frame) : UNSET);
        return;
      case 'assign':
        frame.set(assignOf.get(s.id)!, evaluate(s.value, frame));
        return;
      case 'print': {
        const value = evaluate(s.value, frame);
        if (output.length === FLOW_LIMITS.output) throw new Halt({ kind: 'limit', what: 'output' });
        output.push(String(value));
        return;
      }
      case 'call':
        evaluate(s.value, frame);
        return;
      case 'return': {
        const value = evaluate(s.value, frame);
        if (fn === 0) throw error(T('顶层的 return 不知道该回到哪里。'), at, 'place', s.id);
        throw new Returned(value);
      }
      case 'break':
      case 'continue':
        if (!loops) throw error(T('{#0} 不在循环里，运行到这里不知道该跳到哪里。', s.kind), at, 'place', s.id);
        throw new Jump(s.kind);
      case 'block':
        return run(s.body, frame, fn, loops);
      case 'if':
        if (condition(s.condition, frame)) run(s.then, frame, fn, loops);
        else if (s.otherwise) run(s.otherwise, frame, fn, loops);
        return;
      case 'while':
        for (;;) {
          if (!condition(s.condition, frame)) return;
          try {
            run(s.body, frame, fn, loops + 1);
          } catch (signal) {
            if (!(signal instanceof Jump)) throw signal;
            if (signal.what === 'break') return;
          }
          tick();
        }
    }
  };
  let stop: FlowStop = { kind: 'done' };
  try {
    run(functions[0].body, new Map(), 0, 0);
  } catch (signal) {
    if (signal instanceof Halt) stop = signal.stop;
    else throw signal;
  }
  return { output, stop, reads, returns };
}

export function flowStopText(stop: FlowStop): string {
  if (stop.kind === 'done') return T('正常结束');
  if (stop.kind === 'error') return T('第 {#0} 行报错：{#1}', stop.line, stop.message);
  return stop.what === 'steps'
    ? T('执行超过 {#0} 条语句，停止', FLOW_LIMITS.steps)
    : stop.what === 'calls'
      ? T('调用超过 {#0} 层，停止', FLOW_LIMITS.calls)
      : T('输出超过 {#0} 行，停止', FLOW_LIMITS.output);
}

/* ------------------------------------------------------------- comparison */

/** caught: rejected, and the run hits a control-flow error; conservative: rejected, the run ends without
 *  any error; unknown: rejected, the run stops for another reason; missed: accepted, the run hits one. */
export type FlowVerdict = 'caught' | 'conservative' | 'unknown' | 'missed' | 'passed';
export const isFlowError = (stop: FlowStop) => stop.kind === 'error' && stop.flow !== null;
export function flowVerdictOf(check: FlowCheck, stop: FlowStop): FlowVerdict {
  const flow = isFlowError(stop);
  if (check.total) return flow ? 'caught' : stop.kind === 'done' ? 'conservative' : 'unknown';
  return flow ? 'missed' : 'passed';
}
export const flowVerdictText = (verdict: FlowVerdict) =>
  verdict === 'caught'
    ? T('提前发现')
    : verdict === 'conservative'
      ? T('拒绝，运行没出错')
      : verdict === 'unknown'
        ? T('拒绝，没法对照')
        : verdict === 'missed'
          ? T('漏掉')
          : T('通过');

/* ------------------------------------------------------------ presentation */

export type FlowFrame =
  | { kind: 'event'; index: number; event: FlowEvent; message: string }
  | { kind: 'issues'; message: string }
  | { kind: 'compare'; message: string };

const list = (items: string[]) => items.join(T('、'));

export function causeText(why: Cause): string {
  switch (why.kind) {
    case 'jump':
      return T('第 {#0} 行的 {#1} 已经离开了这里', why.line, why.what);
    case 'both':
      return T('第 {#0} 行的 if 两条路都没有走到后面', why.line);
    case 'forever':
      return T('第 {#0} 行的 while 条件是常量 true，又没有能走到的 break', why.line);
    case 'const':
      return why.loop ? T('第 {#0} 行 while 的条件是常量 false', why.line) : T('第 {#0} 行 if 的条件是常量 {#1}', why.line, String(why.value));
  }
}

function eventMessage(program: FlowProgram, event: FlowEvent): string {
  const { functions, vars } = program;
  const names = (ids: number[]) => list(ids.map((v) => vars[v].name));
  const vacuous = event.reach && !event.live && T('这一点只有在常量条件下才走不到：判断能不能走到时不看 if 的常量条件，确定赋值却看，所以这里所有变量都算有值。');
  switch (event.kind) {
    case 'begin': {
      if (event.target === 0) return T('从顶层代码开始检查。开头能走到，还没有声明任何变量。');
      const g = functions[event.target];
      return sentences([
        T('开始检查函数 {#0}，开头能走到。', g.name),
        g.params.length ? T('形参 {#0} 一进来就有值。', list(g.params.map((p) => p.name))) : T('它没有形参。'),
        T('它要返回一个值，所以每条路径都要以 return 结束，不能走到函数末尾。'),
      ]);
    }
    case 'declare':
      return sentences([
        event.assigned
          ? T('第 {#0} 行声明 {#1}，同时给了值：从这里往后 {#1} 一定有值。', event.line, vars[event.var].name)
          : T('第 {#0} 行声明 {#1}，没有给值。以后读 {#1} 时，每条走到那里的路径都要先给它赋过值。', event.line, vars[event.var].name),
        vacuous,
      ]);
    case 'assign':
      return T('第 {#0} 行给 {#1} 赋值：沿着这条路往后走，{#1} 一定有值。', event.line, vars[event.var].name);
    case 'branch':
      return sentences([
        event.hasElse
          ? T('第 {#0} 行的 if 把路分成两条：条件成立走 then，不成立走 else。两条路开头一定有值的变量都和 if 之前一样。', event.line)
          : T('第 {#0} 行的 if 把路分成两条：条件成立走 then，不成立直接走到 if 后面。两条路开头一定有值的变量都和 if 之前一样。', event.line),
        event.constant === true &&
          T('条件是常量 true。判断能不能走到时，if 不看常量条件，两条路都算能走到；确定赋值却看常量条件：条件不成立的那条路永远不会走，那里所有变量都算有值。'),
        event.constant === false &&
          T('条件是常量 false。判断能不能走到时，if 不看常量条件，两条路都算能走到；确定赋值却看常量条件：条件成立的那条路永远不会走，那里所有变量都算有值。'),
      ]);
    case 'merge': {
      const ends = !event.thenReach && !event.elseReach;
      return sentences([
        T('第 {#0} 行那个 if 的两条路在这里汇合。', event.at),
        ends
          ? T('两条路都没有走到这里（都 return、break 或 continue 了），if 后面的语句执行不到。')
          : !event.thenReach
            ? T('then 那条路没有走到这里，if 后面能不能走到看另一条路：能走到。')
            : !event.elseReach
              ? event.hasElse
                ? T('else 那条路没有走到这里，if 后面能不能走到看 then：能走到。')
                : T('条件不成立的那条路没有走到这里，if 后面能不能走到看 then：能走到。')
              : T('两条路都走到了这里，if 后面能走到。'),
        event.thenReach && event.elseReach && event.thenLive !== event.elseLive &&
          (!event.thenLive
            ? T('不过条件是常量 false，then 那条路其实永远不会走；确定赋值不看它，一定有值的变量按另一条路算。')
            : event.hasElse
              ? T('不过条件是常量 true，else 那条路其实永远不会走；确定赋值不看它，一定有值的变量按另一条路算。')
              : T('不过条件是常量 true，条件不成立的那条路其实永远不会走；确定赋值不看它，一定有值的变量按另一条路算。')),
        event.dropped.length > 0 && T('{#0} 只在一条路上赋过值，汇合以后不算一定有值：两条路都赋过值才算。', names(event.dropped)),
        vacuous,
      ]);
    }
    case 'loop':
      return sentences([
        T('第 {#0} 行进入 while 循环。第一次判断条件时循环体还一次都没执行，所以进入循环体时，一定有值的变量和进循环之前一样。', event.line),
        event.constant === true && T('条件是常量 true：只有 break 能离开这个循环。'),
        event.constant === false && T('条件是常量 false：循环体一次也不会执行。'),
      ]);
    case 'exit':
      return sentences([
        event.constant === true
          ? event.breaks
            ? T('离开第 {#0} 行的循环：条件是常量 true，不会因为条件为假而离开，只能从 {#1} 个能走到的 break 出来。', event.at, event.breaks)
            : T('第 {#0} 行的循环永远出不来：条件是常量 true，循环里又没有能走到的 break。循环后面的语句执行不到。', event.at)
          : event.breaks
            ? T('离开第 {#0} 行的循环：可以在条件为假时离开，也可以从 {#1} 个能走到的 break 出来，几个出口在这里汇合。', event.at, event.breaks)
            : T('离开第 {#0} 行的循环：只能在条件为假时离开，循环里没有能走到的 break。', event.at),
        event.dropped.length > 0 &&
          T('{#0} 只在循环里的部分路径上赋过值：循环可能一轮也不走，或者从没赋值的出口出来，所以出了循环不算一定有值。', names(event.dropped)),
      ]);
    case 'jump':
      return event.jump === 'break'
        ? T('第 {#0} 行 break：跳出循环，把此时一定有值的变量带到循环后面。这条路到这里就断了，同一块里后面的语句走不到。', event.line)
        : event.jump === 'continue'
          ? T('第 {#0} 行 continue：回到循环开头再判断条件。这条路到这里就断了，同一块里后面的语句走不到。', event.line)
          : T('第 {#0} 行 return：带着值离开函数。这条路到这里就断了，同一块里后面的语句走不到。', event.line);
    case 'issue':
      return sentences([event.issue.message, T('Java 编译器遇到这种错误会拒绝编译；本页记下它，接着检查后面的代码。')]);
    case 'end':
      return event.falls
        ? T('走到函数 {#0} 的末尾：有的路径执行完函数体还没有 return，调用它的地方会拿不到返回值。', functions[event.target].name)
        : T('函数 {#0} 的末尾走不到：每条路径都在末尾之前 return 了，或者永远出不来。', functions[event.target].name);
    case 'done':
      return event.issues
        ? T('检查完成，本页的规则一共报出 {#0} 个错误。', event.issues)
        : T('检查完成，没有发现控制流错误。');
  }
}

export interface FlowAnalysis {
  program: FlowProgram;
  checks: Record<FlowMode, FlowCheck>;
  run: FlowRun;
  verdicts: Record<FlowMode, FlowVerdict>;
  frames: FlowFrame[];
  summary: { functions: number; unset: number; issues: number };
}

function issuesMessage(analysis: Omit<FlowAnalysis, 'frames' | 'summary'>): string {
  const java = analysis.checks.java;
  const falls = java.ends.filter((e) => e.falls).length;
  return sentences([
    java.total
      ? T('本页的检查一共报出 {#0} 个错误，按出现的先后列在下面。', java.total)
      : T('本页的检查没有报错：每个函数的末尾都走不到，读变量之前都一定赋过值，没有执行不到的语句，break、continue 和 return 都写在该写的地方。'),
    java.ends.length === 1 &&
      (falls
        ? T('函数 {#0} 的末尾能走到。', analysis.program.functions[java.ends[0].fn].name)
        : T('函数 {#0} 的末尾走不到。', analysis.program.functions[java.ends[0].fn].name)),
    java.ends.length > 1 &&
      (falls ? T('{#0} 个函数里有 {#1} 个的末尾能走到。', java.ends.length, falls) : T('{#0} 个函数的末尾都走不到。', java.ends.length)),
  ]);
}

function compareMessage(analysis: Omit<FlowAnalysis, 'frames' | 'summary'>): string {
  const { run, verdicts, checks } = analysis;
  const stop = run.stop;
  const java = verdicts.java;
  return sentences([
    T('同一个程序用四种做法检查，再真的执行一遍，看运行时有没有出控制流错误：函数走到末尾没有返回值、读到还没赋值的变量，或者 break、continue、return 写错了地方。'),
    stop.kind === 'error'
      ? stop.flow
        ? T('运行时第 {#0} 行出了控制流错误：{#1}', stop.line, stop.message)
        : T('运行时第 {#0} 行报错：{#1}', stop.line, stop.message)
      : stop.kind === 'done'
        ? T('运行时：正常结束，没有控制流错误。')
        : T('运行时：{#0}。', flowStopText(stop)),
    java === 'caught'
      ? T('本页的检查在运行之前就拒绝了这个程序。')
      : java === 'conservative'
        ? T('本页的检查拒绝了这个程序，这次运行却没出错：检查看的是所有路径，除了常量条件，不计算条件的值，也不管这一次实际走了哪条路；执行不到的语句运行时不会出错，是 Java 规定它算错误。')
        : java === 'unknown'
          ? T('本页的检查拒绝了这个程序；运行没有正常结束，没法对照。')
          : java === 'missed'
            ? T('本页的检查通过了，运行时却出了控制流错误，说明检查有错误。')
            : run.reads && run.returns
              ? T('本页的检查通过了。运行时读变量 {#0} 次，每次都已经有值；函数返回 {#1} 次，每次都是遇到 return。检查保证了这些，编译器就不用在运行时检查。', run.reads, run.returns)
              : run.reads
                ? T('本页的检查通过了。运行时读变量 {#0} 次，每次都已经有值。检查保证了这一点，编译器就不用在运行时检查。', run.reads)
                : run.returns
                  ? T('本页的检查通过了。运行时函数返回 {#0} 次，每次都是遇到 return。检查保证了这一点，编译器就不用在运行时检查。', run.returns)
                  : T('本页的检查通过了。这次运行没有读变量，也没有函数返回。'),
    verdicts.any === 'missed' && T('“{#0}”通过了，运行时却出了控制流错误：有一条路 return 或赋过值，不等于每条路都有。', flowModeName('any')),
    checks.noconst.total > 0 && !checks.java.total &&
      T('“{#0}”拒绝了这个程序：它不认常量条件，以为 while (true) 也可能因为条件为假而离开，if (false) 里的语句也可能执行。', flowModeName('noconst')),
    checks.allconst.total > 0 && !checks.java.total &&
      T('“{#0}”拒绝了这个程序：它按 if 的常量条件判断能不能走到，把一些语句当成执行不到。Java 不这样做，是为了让 if (DEBUG) 这样的条件编译不报错。', flowModeName('allconst')),
    !checks.allconst.total && checks.java.total > 0 &&
      T('“{#0}”通过了：它按 if 的常量条件判断，知道这些函数走不到末尾。Java 的可达规则不看 if 的常量条件，所以本页报错。', flowModeName('allconst')),
  ]);
}

export function analyzeFlowProgram(source: string): FlowAnalysis {
  const program = resolveFlow(parseFlow(source));
  const checks = Object.fromEntries(FLOW_MODES.map((mode) => [mode, checkFlow(program, mode, mode === 'java')])) as Record<FlowMode, FlowCheck>;
  const run = runFlow(program);
  const verdicts = Object.fromEntries(FLOW_MODES.map((mode) => [mode, flowVerdictOf(checks[mode], run.stop)])) as Record<FlowMode, FlowVerdict>;
  const base = { program, checks, run, verdicts };
  const frames: FlowFrame[] = checks.java.events.map((event, index) => ({ kind: 'event', index, event, message: eventMessage(program, event) }));
  frames.push({ kind: 'issues', message: issuesMessage(base) }, { kind: 'compare', message: compareMessage(base) });
  return {
    ...base,
    frames,
    summary: { functions: program.functions.length - 1, unset: program.vars.filter((v) => !v.init).length, issues: checks.java.total },
  };
}

export function analyzeFlow(source: string) {
  try {
    return { ok: true as const, analysis: analyzeFlowProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
