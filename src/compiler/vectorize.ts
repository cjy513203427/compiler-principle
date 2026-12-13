import { sentences, T } from '../i18n';
import { CompileError } from './model';

/*
 * Lab 38: loop vectorization (lecture 07, “思路4：化零为整，向量计算”, loop vectorization, dependence
 * analysis and alias analysis). A small array dialect declares int arrays, pointers into them and
 * scalars, followed by counted loops whose bodies are straight-line assignments. Every array index is
 * the loop variable plus a constant, so the distance of every dependence is known exactly. A loop is
 * strip-mined by the vector width W: each group of W iterations runs statement by statement, every
 * statement loading all lanes before storing any, and the iterations that do not fill a group run in a
 * scalar remainder loop. Dependences shorter than W must point forward in that statement order;
 * statements are reordered when that helps. Scalars are privatized per lane, reductions keep one
 * partial result per lane, and a scalar carried from one iteration to the next blocks vectorization.
 * The same program runs four ways: scalar only, with dependence and alias analysis, without alias
 * analysis (pointers get a runtime overlap check) and with no dependence check at all.
 */

export interface SimdConfig {
  width: number;
}
export const SIMD_WIDTHS = [2, 4, 8, 16];
export const SIMD_DEFAULTS: SimdConfig = { width: 4 };
export const VECTOR_LIMITS = {
  names: 8, // arrays and pointers together
  scalars: 8,
  loops: 6,
  statements: 12, // in one loop
  length: 1024, // elements of one array
  cells: 4096, // elements of all arrays
  bound: 1024, // loop bounds
  nodes: 40, // numbers, names and operators in one expression
};

export type Operator = '+' | '-' | '*' | '%';
export type Expr =
  | { kind: 'num'; value: number }
  | { kind: 'index' }
  | { kind: 'scalar'; name: string }
  | { kind: 'load'; name: string; offset: number; start: number; end: number }
  | { kind: 'neg'; operand: Expr }
  | { kind: 'binary'; op: Operator; left: Expr; right: Expr };

export interface ArrayDecl {
  name: string;
  length: number;
  init: Expr;
  line: number;
}
export interface PointerDecl {
  name: string;
  target: string;
  base: string;
  offset: number;
  line: number;
}
export interface ScalarDecl {
  name: string;
  value: number;
  line: number;
}
export interface VStatement {
  id: number;
  line: number;
  start: number;
  end: number;
  text: string;
  target: { kind: 'array'; name: string; offset: number; start: number; end: number } | { kind: 'scalar'; name: string };
  value: Expr;
}
export interface VLoop {
  id: number;
  line: number;
  start: number;
  end: number;
  variable: string;
  lo: number;
  hi: number;
  trip: number;
  body: VStatement[];
}
export interface VectorProgram {
  arrays: ArrayDecl[];
  pointers: PointerDecl[];
  scalars: ScalarDecl[];
  loops: VLoop[];
}

export interface Access {
  stmt: number;
  write: boolean;
  name: string;
  base: string;
  offset: number;
  text: string;
}
export type DepKind = 'flow' | 'anti' | 'output';
export interface Dependence {
  source: Access;
  sink: Access;
  kind: DepKind;
  distance: number;
  occurs: boolean;
  alias: boolean;
}
export type ScalarKind = 'invariant' | 'private' | 'reduction' | 'carried';
export interface ScalarUse {
  name: string;
  kind: ScalarKind;
  op?: '+' | '*';
  statements: number[];
}
export interface ReductionTerm {
  name: string;
  op: '+' | '-' | '*';
  expr: Expr;
}
export type Blocker =
  | { kind: 'scalar'; name: string }
  | { kind: 'self'; dep: Dependence }
  | { kind: 'cycle'; statements: number[]; links: string[] };
export interface WidthVerdict {
  width: number;
  ok: boolean;
  order: number[];
  reordered: boolean;
  blocker?: Blocker;
}
export interface CheckPair {
  left: string;
  right: string;
}
export interface CodeLine {
  text: string;
  cost: number;
  stmt?: number;
}
export interface VectorCode {
  order: number[];
  checks: CodeLine[];
  prelude: CodeLine[];
  body: CodeLine[];
  postlude: CodeLine[];
}
export type RunKind = 'scalar' | 'vector' | 'checked' | 'forced';
export const RUN_KINDS: RunKind[] = ['scalar', 'vector', 'checked', 'forced'];
export const runName = (kind: RunKind) =>
  kind === 'scalar'
    ? T('只用标量')
    : kind === 'vector'
      ? T('依赖分析 + 别名分析')
      : kind === 'checked'
        ? T('不做别名分析，运行时检查')
        : T('不检查依赖');
export type LoopPlan = { mode: 'scalar'; blocker?: Blocker } | { mode: 'vector'; code: VectorCode; checks: CheckPair[] };
export interface LoopAnalysis {
  loop: VLoop;
  accesses: Access[];
  deps: Dependence[];
  scalars: ScalarUse[];
  terms: Map<number, ReductionTerm>;
  unknown: CheckPair[];
  widths: WidthVerdict[];
  verdict: WidthVerdict;
  optimistic: WidthVerdict;
  maxWidth: number;
  scalarCode: CodeLine[];
  plans: Record<RunKind, LoopPlan>;
}
export type LoopMode = 'scalar' | 'vector' | 'fallback' | 'short';
export interface LoopRun {
  loop: number;
  mode: LoopMode;
  groups: number;
  scalarIterations: number;
  instructions: number;
  overlaps: CheckPair[];
}
export interface Memory {
  arrays: Record<string, number[]>;
  scalars: Record<string, number>;
}
export interface VectorRun {
  kind: RunKind;
  loops: LoopRun[];
  memory: Memory;
  instructions: number;
  vectorized: number;
  groups: number;
  scalarIterations: number;
}
export type VectorFrame =
  | { phase: 'setup'; message: string }
  | { phase: 'deps'; loop: number; message: string }
  | { phase: 'code'; loop: number; message: string }
  | { phase: 'complete'; message: string };
export interface VectorAnalysis {
  source: string;
  config: SimdConfig;
  configLine?: number;
  program: VectorProgram;
  initial: Memory;
  loops: LoopAnalysis[];
  runs: Record<RunKind, VectorRun>;
  same: Record<RunKind, boolean>;
  differences: Record<RunKind, string | undefined>;
  frames: VectorFrame[];
}

const fail = (start: number, end: number, message: string): never => {
  throw new CompileError({ stage: 'vectorize', message, start, end });
};

/* --------------------------------------------------------------- settings */

export function parseSimdConfig(source: string): { config: SimdConfig; line?: number } {
  const config = { ...SIMD_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*simd\b(.*)$/);
    if (!match) return;
    const stop = (message: string) => fail(start, start + raw.length, message);
    if (found !== undefined) stop(T('向量的设置只能写一行 // simd …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([a-z]+)=(\d{1,6})$/);
      if (!pair || pair[1] !== 'width') stop(T('向量的设置写成 // simd width=4，看不懂「{#0}」。', item));
      if (seen.has(pair![1])) stop(T('{#0} 写了两次。', pair![1]));
      seen.add(pair![1]);
      const value = Number(pair![2]);
      if (!SIMD_WIDTHS.includes(value)) stop(T('width 只能是 {#0}。', SIMD_WIDTHS.join(' / ')));
      config.width = value;
    }
  });
  return { config, line: found };
}

/* --------------------------------------------------------------- parsing */

interface Token {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
  start: number;
  end: number;
}
const SYMBOLS = ['++', '+=', '-=', '*=', '[', ']', '(', ')', '{', '}', ';', '=', '+', '-', '*', '%', '<'];
const MAX_INT = 2147483647;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const ch = source[at];
    if (/\s/.test(ch)) {
      at++;
      continue;
    }
    if (source.startsWith('//', at)) {
      while (at < source.length && source[at] !== '\n') at++;
      continue;
    }
    const word = /^[A-Za-z_]\w*/.exec(source.slice(at, at + 64));
    if (word) {
      tokens.push({ kind: 'name', text: word[0], start: at, end: at + word[0].length });
      at += word[0].length;
      continue;
    }
    const digits = /^\d+/.exec(source.slice(at, at + 32));
    if (digits) {
      const end = at + digits[0].length;
      if (/[A-Za-z_]/.test(source[end] ?? '')) fail(at, end + 1, T('数字后面不能紧跟字母。'));
      if (digits[0].length > 10 || Number(digits[0]) > MAX_INT) fail(at, end, T('整数不能超过 {#0}。', MAX_INT));
      tokens.push({ kind: 'number', text: digits[0], start: at, end });
      at = end;
      continue;
    }
    const symbol = SYMBOLS.find((s) => source.startsWith(s, at));
    if (!symbol) fail(at, at + 1, T('看不懂字符「{#0}」。', ch));
    tokens.push({ kind: 'symbol', text: symbol!, start: at, end: at + symbol!.length });
    at += symbol!.length;
  }
  tokens.push({ kind: 'eof', text: '', start: source.length, end: source.length });
  return tokens;
}

type Declared = { kind: 'array'; decl: ArrayDecl } | { kind: 'pointer'; decl: PointerDecl } | { kind: 'scalar'; decl: ScalarDecl };
type ExprContext = { kind: 'init' } | { kind: 'const' } | { kind: 'body'; variable: string };

const lineAt = (source: string, offset: number) => source.slice(0, offset).split('\n').length;

export function resolve(program: VectorProgram, name: string): { base: string; offset: number; length: number } {
  const pointer = program.pointers.find((p) => p.name === name);
  const base = pointer ? pointer.base : name;
  const length = program.arrays.find((a) => a.name === base)!.length;
  return { base, offset: pointer?.offset ?? 0, length: length - (pointer?.offset ?? 0) };
}

export function parseVectorProgram(source: string): VectorProgram {
  const tokens = tokenize(source);
  let at = 0;
  const peek = () => tokens[at];
  const next = () => tokens[at++];
  const is = (text: string) => peek().kind !== 'eof' && peek().text === text && peek().kind !== 'number';
  const accept = (text: string) => (is(text) ? next() : undefined);
  const expect = (text: string, message: string) => accept(text) ?? fail(peek().start, peek().end, message);
  const expectName = (message: string) => (peek().kind === 'name' ? next() : fail(peek().start, peek().end, message));
  const expectNumber = (message: string) =>
    peek().kind === 'number' ? Number(next().text) : fail(peek().start, peek().end, message);
  const program: VectorProgram = { arrays: [], pointers: [], scalars: [], loops: [] };
  const names = new Map<string, Declared>();
  let cells = 0;

  const declare = (token: Token, entry: Declared) => {
    if (token.text === 'int' || token.text === 'for') fail(token.start, token.end, T('{#0} 是关键字，不能当名字。', token.text));
    if (names.has(token.text)) fail(token.start, token.end, T('{#0} 已经声明过了。', token.text));
    names.set(token.text, entry);
  };

  const parseExpr = (context: ExprContext): Expr => {
    let nodes = 0;
    const count = (token: Token) => {
      if (++nodes > VECTOR_LIMITS.nodes) fail(token.start, token.end, T('一个表达式最多 {#0} 个数字、名字和运算符。', VECTOR_LIMITS.nodes));
    };
    const primary = (): Expr => {
      const token = peek();
      count(token);
      if (token.kind === 'number') {
        next();
        return { kind: 'num', value: Number(token.text) };
      }
      if (accept('(')) {
        const inner = sum();
        expect(')', T('这里少了右括号 )。'));
        return inner;
      }
      if (token.kind !== 'name') return fail(token.start, token.end, T('这里应该是数字、名字或左括号。'));
      next();
      if (context.kind === 'const') return fail(token.start, token.end, T('标量的初值只能用整数和 + - * %。'));
      if (context.kind === 'init') {
        if (token.text !== 'i') fail(token.start, token.end, T('数组的初值只能用下标 i、整数和 + - * %。'));
        return { kind: 'index' };
      }
      if (token.text === context.variable) return { kind: 'index' };
      const entry = names.get(token.text);
      if (!entry) return fail(token.start, token.end, T('{#0} 还没有声明。', token.text));
      if (entry.kind === 'scalar') {
        if (is('[')) fail(token.start, peek().end, T('{#0} 是标量，不能写下标。', token.text));
        return { kind: 'scalar', name: token.text };
      }
      if (!is('[')) fail(token.start, token.end, T('{#0} 是数组或指针，要写成 {#0}[{#1}]。', token.text, context.variable));
      const offset = parseIndex(context.variable);
      return { kind: 'load', name: token.text, offset, start: token.start, end: tokens[at - 1].end };
    };
    const unary = (): Expr => {
      const minus = accept('-');
      if (minus) {
        count(minus);
        return { kind: 'neg', operand: unary() };
      }
      return primary();
    };
    const product = (): Expr => {
      let left = unary();
      while (is('*') || is('%')) {
        const op = next();
        count(op);
        const right = unary();
        if (op.text === '%' && !(right.kind === 'num' && right.value > 0))
          fail(op.start, tokens[at - 1].end, T('% 右边只能是正整数。'));
        left = { kind: 'binary', op: op.text as Operator, left, right };
      }
      return left;
    };
    const sum = (): Expr => {
      let left = product();
      while (is('+') || is('-')) {
        const op = next();
        count(op);
        left = { kind: 'binary', op: op.text as Operator, left, right: product() };
      }
      return left;
    };
    return sum();
  };

  const parseIndex = (variable: string): number => {
    expect('[', T('这里少了 [。'));
    const name = peek();
    if (name.kind !== 'name' || name.text !== variable)
      fail(name.start, name.end, T('下标只能写成 {#0}、{#0} + 常数或 {#0} - 常数。', variable));
    next();
    let offset = 0;
    if (accept('+')) offset = expectNumber(T('下标只能写成 {#0}、{#0} + 常数或 {#0} - 常数。', variable));
    else if (accept('-')) offset = -expectNumber(T('下标只能写成 {#0}、{#0} + 常数或 {#0} - 常数。', variable));
    expect(']', T('下标只能写成 {#0}、{#0} + 常数或 {#0} - 常数。', variable));
    return offset;
  };

  const declaration = () => {
    const keyword = next();
    if (accept('*')) {
      const name = expectName(T('int * 后面要写指针的名字。'));
      expect('=', T('指针要写成 int *p = a + 2;'));
      const target = expectName(T('指针要指向一个已经声明的数组，例如 int *p = a + 2;'));
      const entry = names.get(target.text);
      if (!entry || entry.kind === 'scalar') fail(target.start, target.end, T('{#0} 不是已经声明的数组或指针。', target.text));
      let offset = 0;
      if (accept('+')) offset = expectNumber(T('+ 后面要写整数。'));
      else if (is('-')) fail(peek().start, peek().end, T('指针只能指向数组开头或后面的位置，不能减。'));
      expect(';', T('这里少了分号 ;。'));
      const base = entry!.kind === 'pointer' ? entry!.decl.base : target.text;
      const total = offset + (entry!.kind === 'pointer' ? entry!.decl.offset : 0);
      const length = program.arrays.find((a) => a.name === base)!.length;
      if (total >= length) fail(target.start, tokens[at - 2].end, T('{#0} 只有 {#1} 个元素，指针不能指到第 {#2} 个。', base, length, total));
      const decl: PointerDecl = { name: name.text, target: target.text, base, offset: total, line: lineAt(source, keyword.start) };
      declare(name, { kind: 'pointer', decl });
      program.pointers.push(decl);
      if (program.arrays.length + program.pointers.length > VECTOR_LIMITS.names)
        fail(name.start, name.end, T('数组和指针加起来最多 {#0} 个。', VECTOR_LIMITS.names));
      return;
    }
    const name = expectName(T('int 后面要写名字。'));
    if (accept('[')) {
      const lengthToken = peek();
      const length = expectNumber(T('数组长度要写整数，例如 int a[16];'));
      if (length < 1 || length > VECTOR_LIMITS.length)
        fail(lengthToken.start, lengthToken.end, T('数组长度要在 1–{#0} 之间。', VECTOR_LIMITS.length));
      expect(']', T('这里少了 ]。'));
      const init: Expr = accept('=') ? parseExpr({ kind: 'init' }) : { kind: 'num', value: 0 };
      expect(';', T('这里少了分号 ;。'));
      cells += length;
      if (cells > VECTOR_LIMITS.cells) fail(name.start, name.end, T('所有数组加起来最多 {#0} 个元素。', VECTOR_LIMITS.cells));
      const decl: ArrayDecl = { name: name.text, length, init, line: lineAt(source, keyword.start) };
      declare(name, { kind: 'array', decl });
      program.arrays.push(decl);
      if (program.arrays.length + program.pointers.length > VECTOR_LIMITS.names)
        fail(name.start, name.end, T('数组和指针加起来最多 {#0} 个。', VECTOR_LIMITS.names));
      return;
    }
    expect('=', T('标量要写初值，例如 int s = 0;'));
    const value = evaluate(parseExpr({ kind: 'const' }), 0, () => 0, () => 0);
    expect(';', T('这里少了分号 ;。'));
    const decl: ScalarDecl = { name: name.text, value, line: lineAt(source, keyword.start) };
    declare(name, { kind: 'scalar', decl });
    program.scalars.push(decl);
    if (program.scalars.length > VECTOR_LIMITS.scalars) fail(name.start, name.end, T('标量最多 {#0} 个。', VECTOR_LIMITS.scalars));
  };

  const loop = () => {
    const keyword = next();
    if (program.loops.length >= VECTOR_LIMITS.loops) fail(keyword.start, keyword.end, T('循环最多 {#0} 个。', VECTOR_LIMITS.loops));
    const shape = T('循环要写成 for (i = 0; i < 16; i++) { … }。');
    expect('(', shape);
    const variable = expectName(shape);
    if (names.has(variable.text)) fail(variable.start, variable.end, T('{#0} 已经声明过了，循环变量要换个名字。', variable.text));
    if (variable.text === 'int' || variable.text === 'for') fail(variable.start, variable.end, shape);
    expect('=', shape);
    const loToken = peek();
    const lo = expectNumber(T('循环的起点和终点只能是整数。'));
    expect(';', shape);
    const again = expectName(shape);
    if (again.text !== variable.text) fail(again.start, again.end, shape);
    expect('<', shape);
    const hiToken = peek();
    const hi = expectNumber(T('循环的起点和终点只能是整数。'));
    for (const [value, token] of [[lo, loToken], [hi, hiToken]] as const)
      if (value > VECTOR_LIMITS.bound) fail(token.start, token.end, T('循环的起点和终点要在 0–{#0} 之间。', VECTOR_LIMITS.bound));
    expect(';', shape);
    if (accept('++')) {
      if (expectName(shape).text !== variable.text) fail(tokens[at - 1].start, tokens[at - 1].end, shape);
    } else {
      if (expectName(shape).text !== variable.text) fail(tokens[at - 1].start, tokens[at - 1].end, shape);
      if (accept('+=')) {
        if (expectNumber(shape) !== 1) fail(tokens[at - 1].start, tokens[at - 1].end, T('循环每轮只能加 1。'));
      } else if (accept('=')) {
        if (expectName(shape).text !== variable.text) fail(tokens[at - 1].start, tokens[at - 1].end, shape);
        expect('+', shape);
        if (expectNumber(shape) !== 1) fail(tokens[at - 1].start, tokens[at - 1].end, T('循环每轮只能加 1。'));
      } else expect('++', shape);
    }
    expect(')', shape);
    expect('{', shape);
    const body: VStatement[] = [];
    while (!is('}')) {
      if (peek().kind === 'eof') fail(peek().start, peek().end, T('循环少了右花括号 }。'));
      if (body.length >= VECTOR_LIMITS.statements)
        fail(peek().start, peek().end, T('一个循环最多 {#0} 条语句。', VECTOR_LIMITS.statements));
      body.push(statement(variable.text, body.length + 1));
    }
    const close = next();
    const trip = Math.max(0, hi - lo);
    const result: VLoop = { id: program.loops.length + 1, line: lineAt(source, keyword.start), start: keyword.start, end: close.end, variable: variable.text, lo, hi, trip, body };
    if (trip) checkBounds(result);
    program.loops.push(result);
  };

  const statement = (variable: string, id: number): VStatement => {
    const name = peek();
    if (name.kind !== 'name') fail(name.start, name.end, T('循环里只能写赋值语句，例如 a[i] = b[i] + 1;'));
    next();
    if (name.text === variable) fail(name.start, name.end, T('循环变量 {#0} 只能由 for 改变。', variable));
    if (name.text === 'int' || name.text === 'for') fail(name.start, name.end, T('循环里不能再声明变量或嵌套循环。'));
    const entry = names.get(name.text);
    if (!entry) fail(name.start, name.end, T('{#0} 还没有声明。', name.text));
    let target: VStatement['target'];
    let value: Expr;
    if (entry!.kind === 'scalar') {
      if (is('[')) fail(name.start, peek().end, T('{#0} 是标量，不能写下标。', name.text));
      const op = accept('=') ?? accept('+=') ?? accept('-=') ?? accept('*=') ?? fail(peek().start, peek().end, T('这里应该是 =、+=、-= 或 *=。'));
      target = { kind: 'scalar', name: name.text };
      const right = parseExpr({ kind: 'body', variable });
      value = op.text === '=' ? right : { kind: 'binary', op: op.text[0] as Operator, left: { kind: 'scalar', name: name.text }, right };
    } else {
      if (!is('[')) fail(name.start, name.end, T('{#0} 是数组或指针，要写成 {#0}[{#1}]。', name.text, variable));
      const offset = parseIndex(variable);
      target = { kind: 'array', name: name.text, offset, start: name.start, end: tokens[at - 1].end };
      expect('=', T('这里应该是 =。'));
      value = parseExpr({ kind: 'body', variable });
    }
    const semicolon = expect(';', T('这里少了分号 ;。'));
    return {
      id,
      line: lineAt(source, name.start),
      start: name.start,
      end: semicolon.end,
      text: source.slice(name.start, semicolon.end).replace(/\s+/g, ' '),
      target: target!,
      value: value!,
    };
  };

  const checkBounds = (l: VLoop) => {
    const check = (name: string, offset: number, start: number, end: number) => {
      const { length } = resolve(program, name);
      for (const i of [l.lo, l.hi - 1]) {
        const index = i + offset;
        if (index < 0 || index >= length)
          fail(start, end, T('{#0} = {#1} 时 {#2} 的下标是 {#3}，超出了 0–{#4}。', l.variable, i, name, index, length - 1));
      }
    };
    const walk = (e: Expr) => {
      if (e.kind === 'load') check(e.name, e.offset, e.start, e.end);
      else if (e.kind === 'neg') walk(e.operand);
      else if (e.kind === 'binary') {
        walk(e.left);
        walk(e.right);
      }
    };
    for (const s of l.body) {
      walk(s.value);
      if (s.target.kind === 'array') check(s.target.name, s.target.offset, s.target.start, s.target.end);
    }
  };

  while (peek().kind !== 'eof') {
    if (is('int')) declaration();
    else if (is('for')) loop();
    else fail(peek().start, peek().end, T('这里应该是声明（int …）或循环（for …）。'));
  }
  return program;
}

/* --------------------------------------------------------------- arithmetic */

export function apply(op: Operator, left: number, right: number): number {
  switch (op) {
    case '+':
      return (left + right) | 0;
    case '-':
      return (left - right) | 0;
    case '*':
      return Math.imul(left, right);
    case '%':
      return (left % right) | 0;
  }
}

function evaluate(expr: Expr, index: number, scalar: (name: string) => number, load: (name: string, offset: number) => number): number {
  switch (expr.kind) {
    case 'num':
      return expr.value;
    case 'index':
      return index;
    case 'scalar':
      return scalar(expr.name);
    case 'load':
      return load(expr.name, expr.offset);
    case 'neg':
      return -evaluate(expr.operand, index, scalar, load) | 0;
    case 'binary':
      return apply(expr.op, evaluate(expr.left, index, scalar, load), evaluate(expr.right, index, scalar, load));
  }
}

/* --------------------------------------------------------------- display */

export const indexText = (variable: string, offset: number) =>
  offset === 0 ? variable : offset > 0 ? `${variable} + ${offset}` : `${variable} - ${-offset}`;
export const accessText = (name: string, variable: string, offset: number) => `${name}[${indexText(variable, offset)}]`;
export const rangeText = (name: string, variable: string, offset: number, width: number) =>
  `${name}[${indexText(variable, offset)} .. ${indexText(variable, offset + width - 1)}]`;

const PRECEDENCE: Record<Operator, number> = { '+': 1, '-': 1, '*': 2, '%': 2 };
export function exprText(expr: Expr, variable: string, parent = 0, right = false): string {
  switch (expr.kind) {
    case 'num':
      return String(expr.value);
    case 'index':
      return variable;
    case 'scalar':
      return expr.name;
    case 'load':
      return accessText(expr.name, variable, expr.offset);
    case 'neg':
      return `-${exprText(expr.operand, variable, 3)}`;
    case 'binary': {
      const own = PRECEDENCE[expr.op];
      const text = `${exprText(expr.left, variable, own)} ${expr.op} ${exprText(expr.right, variable, own, true)}`;
      return own < parent || (right && own === parent) ? `(${text})` : text;
    }
  }
}

const statementName = (id: number) => `S${id}`;
export const depKindName = (kind: DepKind) =>
  kind === 'flow' ? T('真依赖') : kind === 'anti' ? T('反依赖') : T('输出依赖');
export const scalarKindName = (kind: ScalarKind) =>
  kind === 'invariant' ? T('只读') : kind === 'private' ? T('每轮先写后读') : kind === 'reduction' ? T('归约') : T('跨轮传值');

/* --------------------------------------------------------------- analysis */

function uses(expr: Expr, name: string): boolean {
  if (expr.kind === 'scalar') return expr.name === name;
  if (expr.kind === 'neg') return uses(expr.operand, name);
  if (expr.kind === 'binary') return uses(expr.left, name) || uses(expr.right, name);
  return false;
}

function reductionTerm(statement: VStatement, name: string): ReductionTerm | undefined {
  const value = statement.value;
  if (statement.target.kind !== 'scalar' || statement.target.name !== name || value.kind !== 'binary') return undefined;
  const self = (e: Expr) => e.kind === 'scalar' && e.name === name;
  if ((value.op === '+' || value.op === '*') && self(value.left) && !uses(value.right, name))
    return { name, op: value.op, expr: value.right };
  if ((value.op === '+' || value.op === '*') && self(value.right) && !uses(value.left, name))
    return { name, op: value.op, expr: value.left };
  if (value.op === '-' && self(value.left) && !uses(value.right, name)) return { name, op: '-', expr: value.right };
  return undefined;
}

/** Reads in evaluation order. */
function reads(expr: Expr, out: Expr[] = []): Expr[] {
  if (expr.kind === 'load' || expr.kind === 'scalar') out.push(expr);
  else if (expr.kind === 'neg') reads(expr.operand, out);
  else if (expr.kind === 'binary') {
    reads(expr.left, out);
    reads(expr.right, out);
  }
  return out;
}

interface ScalarAccess {
  stmt: number;
  write: boolean;
}

function scalarAccesses(loop: VLoop, name: string): ScalarAccess[] {
  const out: ScalarAccess[] = [];
  for (const s of loop.body) {
    for (const r of reads(s.value)) if (r.kind === 'scalar' && r.name === name) out.push({ stmt: s.id, write: false });
    if (s.target.kind === 'scalar' && s.target.name === name) out.push({ stmt: s.id, write: true });
  }
  return out;
}

function classifyScalars(program: VectorProgram, loop: VLoop): { scalars: ScalarUse[]; terms: Map<number, ReductionTerm> } {
  const scalars: ScalarUse[] = [];
  const terms = new Map<number, ReductionTerm>();
  for (const { name } of program.scalars) {
    const list = scalarAccesses(loop, name);
    if (!list.length) continue;
    const statements = [...new Set(list.map((a) => a.stmt))];
    if (!list.some((a) => a.write)) {
      scalars.push({ name, kind: 'invariant', statements });
      continue;
    }
    const found = statements.map((id) => reductionTerm(loop.body[id - 1], name));
    const families = new Set(found.map((t) => (t?.op === '*' ? '*' : '+')));
    if (found.every(Boolean) && families.size === 1) {
      scalars.push({ name, kind: 'reduction', op: [...families][0] as '+' | '*', statements });
      found.forEach((t, k) => terms.set(statements[k], t!));
      continue;
    }
    scalars.push({ name, kind: list[0].write ? 'private' : 'carried', statements });
  }
  return { scalars, terms };
}

function arrayAccesses(program: VectorProgram, loop: VLoop): Access[] {
  const out: Access[] = [];
  const add = (stmt: number, write: boolean, name: string, offset: number) => {
    const target = resolve(program, name);
    out.push({ stmt, write, name, base: target.base, offset: offset + target.offset, text: accessText(name, loop.variable, offset) });
  };
  for (const s of loop.body) {
    for (const r of reads(s.value)) if (r.kind === 'load') add(s.id, false, r.name, r.offset);
    if (s.target.kind === 'array') add(s.id, true, s.target.name, s.target.offset);
  }
  return out;
}

function dependences(accesses: Access[], trip: number): Dependence[] {
  const deps: Dependence[] = [];
  const seen = new Set<string>();
  for (let x = 0; x < accesses.length; x++)
    for (let y = x + 1; y < accesses.length; y++) {
      const a = accesses[x];
      const b = accesses[y];
      if ((!a.write && !b.write) || a.base !== b.base) continue;
      const delta = a.offset - b.offset;
      const [source, sink] = delta >= 0 ? [a, b] : [b, a];
      const distance = Math.abs(delta);
      const kind: DepKind = source.write ? (sink.write ? 'output' : 'flow') : 'anti';
      const key = `${source.stmt}${source.write}${source.text}|${sink.stmt}${sink.write}${sink.text}|${distance}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deps.push({ source, sink, kind, distance, occurs: distance < trip, alias: a.name !== b.name });
    }
  return deps;
}

/** Pairs of names whose overlap is unknown without alias analysis: one is a pointer and one is written. */
function uncheckedPairs(program: VectorProgram, accesses: Access[]): CheckPair[] {
  const pointer = (name: string) => program.pointers.some((p) => p.name === name);
  const used = [...new Set(accesses.map((a) => a.name))];
  const written = new Set(accesses.filter((a) => a.write).map((a) => a.name));
  const pairs: CheckPair[] = [];
  for (let x = 0; x < used.length; x++)
    for (let y = x + 1; y < used.length; y++)
      if ((pointer(used[x]) || pointer(used[y])) && (written.has(used[x]) || written.has(used[y])))
        pairs.push({ left: used[x], right: used[y] });
  return pairs;
}

/**
 * Whether groups of `width` iterations can run statement by statement. A dependence shorter than the
 * width must go from an earlier to a later statement of that order; inside one statement all lanes
 * load before any lane stores, so only a flow dependence there is lost. Statements are reordered
 * (topologically, keeping the written order where possible) when that satisfies every dependence.
 */
export function legalAt(loop: VLoop, deps: Dependence[], scalars: ScalarUse[], width: number): WidthVerdict {
  const original = loop.body.map((s) => s.id);
  const carried = scalars.find((s) => s.kind === 'carried');
  if (carried) return { width, ok: false, order: original, reordered: false, blocker: { kind: 'scalar', name: carried.name } };
  // Each edge keeps a description of the first dependence that put it there, for the cycle message.
  const edges = new Map<number, Map<number, string>>(original.map((id) => [id, new Map()]));
  for (const dep of deps) {
    if (!dep.occurs || dep.distance >= width) continue;
    if (dep.source.stmt === dep.sink.stmt) {
      if (dep.distance > 0 && dep.kind === 'flow')
        return { width, ok: false, order: original, reordered: false, blocker: { kind: 'self', dep } };
      continue;
    }
    if (!edges.get(dep.source.stmt)!.has(dep.sink.stmt)) edges.get(dep.source.stmt)!.set(dep.sink.stmt, depText(dep));
  }
  for (const s of scalars) {
    if (s.kind !== 'private') continue;
    const list = scalarAccesses(loop, s.name);
    for (let x = 0; x < list.length; x++)
      for (let y = x + 1; y < list.length; y++)
        if (list[x].stmt !== list[y].stmt && (list[x].write || list[y].write) && !edges.get(list[x].stmt)!.has(list[y].stmt))
          edges
            .get(list[x].stmt)!
            .set(list[y].stmt, T('{#0} 的 {#1} → {#2} 的 {#1}（同一轮里先后执行）', statementName(list[x].stmt), s.name, statementName(list[y].stmt)));
  }
  const indegree = new Map(original.map((id) => [id, 0]));
  for (const targets of edges.values()) for (const to of targets.keys()) indegree.set(to, indegree.get(to)! + 1);
  const order: number[] = [];
  const ready = original.filter((id) => !indegree.get(id));
  while (ready.length) {
    ready.sort((p, q) => p - q);
    const id = ready.shift()!;
    order.push(id);
    for (const to of edges.get(id)!.keys()) {
      indegree.set(to, indegree.get(to)! - 1);
      if (!indegree.get(to)) ready.push(to);
    }
  }
  if (order.length === original.length)
    return { width, ok: true, order, reordered: order.some((id, k) => id !== original[k]) };
  // Every statement left over still waits for another one left over, so walking backwards along
  // those edges must repeat a statement: that stretch, read forwards, is a cycle.
  const left = original.filter((id) => !order.includes(id));
  const before = (id: number) => left.find((from) => edges.get(from)!.has(id))!;
  const path: number[] = [];
  let current = left[0];
  while (!path.includes(current)) {
    path.push(current);
    current = before(current);
  }
  const cycle = path.slice(path.indexOf(current)).reverse();
  const first = cycle.indexOf(Math.min(...cycle));
  const statements = [...cycle.slice(first), ...cycle.slice(0, first)];
  const links = statements.map((from, k) => edges.get(from)!.get(statements[(k + 1) % statements.length])!);
  return { width, ok: false, order: original, reordered: false, blocker: { kind: 'cycle', statements, links } };
}

/* --------------------------------------------------------------- code */

function freshPrefix(program: VectorProgram, choices: string[]): string {
  const taken = [...program.arrays, ...program.pointers, ...program.scalars].map((d) => d.name).concat(program.loops.map((l) => l.variable));
  return choices.find((prefix) => !taken.some((name) => new RegExp(`^${prefix}\\d+$`).test(name)))!;
}

export function scalarCode(program: VectorProgram, loop: VLoop): CodeLine[] {
  const prefix = freshPrefix(program, ['t', 'tmp', 't_']);
  const lines: CodeLine[] = [];
  let count = 0;
  for (const s of loop.body) {
    const emit = (text: string) => lines.push({ text, cost: 1, stmt: s.id });
    const operand = (e: Expr): string => {
      switch (e.kind) {
        case 'num':
          return String(e.value);
        case 'index':
          return loop.variable;
        case 'scalar':
          return e.name;
        default: {
          const text = e.kind === 'load' ? `load ${accessText(e.name, loop.variable, e.offset)}` : e.kind === 'neg' ? `-${operand(e.operand)}` : `${operand(e.left)} ${e.op} ${operand(e.right)}`;
          const temp = `${prefix}${++count}`;
          emit(`${temp} = ${text}`);
          return temp;
        }
      }
    };
    const v = s.value;
    if (s.target.kind === 'array') {
      const value = operand(v);
      emit(`store ${accessText(s.target.name, loop.variable, s.target.offset)}, ${value}`);
    } else if (v.kind === 'binary') {
      const left = operand(v.left);
      const right = operand(v.right);
      emit(`${s.target.name} = ${left} ${v.op} ${right}`);
    } else if (v.kind === 'neg') emit(`${s.target.name} = -${operand(v.operand)}`);
    else if (v.kind === 'load') emit(`${s.target.name} = load ${accessText(v.name, loop.variable, v.offset)}`);
    else emit(`${s.target.name} = ${operand(v)}`);
  }
  return lines;
}

const laneList = (variable: string, width: number) =>
  width <= 4
    ? `[${Array.from({ length: width }, (_, k) => indexText(variable, k)).join(', ')}]`
    : `[${variable}, ${indexText(variable, 1)}, …, ${indexText(variable, width - 1)}]`;

export function vectorCode(
  program: VectorProgram,
  loop: VLoop,
  scalars: ScalarUse[],
  terms: Map<number, ReductionTerm>,
  order: number[],
  width: number,
  checks: CheckPair[],
): VectorCode {
  const prefix = freshPrefix(program, ['v', 'vec', 'v_']);
  const kinds = new Map(scalars.map((s) => [s.name, s]));
  const prelude: CodeLine[] = [];
  const body: CodeLine[] = [];
  const postlude: CodeLine[] = [];
  const splats = new Set<string>();
  const lanes = new Set<string>();
  let count = 0;
  let indexed = false;
  for (const s of scalars)
    if (s.kind === 'reduction') {
      const identity = s.op === '*' ? '1' : '0';
      const lanes = width <= 4 ? [s.name, ...Array(width - 1).fill(identity)] : [s.name, identity, '…', identity];
      prelude.push({ text: `<${s.name}> = [${lanes.join(', ')}]`, cost: 1 });
    }
  for (const id of order) {
    const s = loop.body[id - 1];
    const emit = (text: string) => body.push({ text, cost: 1, stmt: id });
    const splat = (key: string) => {
      if (!splats.has(key)) {
        splats.add(key);
        prelude.push({ text: `<${key}> = splat ${key}`, cost: 1 });
      }
      return `<${key}>`;
    };
    const operand = (e: Expr): string => {
      switch (e.kind) {
        case 'num':
          return splat(String(e.value));
        case 'index':
          if (!indexed) {
            indexed = true;
            body.unshift({ text: `<${loop.variable}> = ${laneList(loop.variable, width)}`, cost: 1 });
          }
          return `<${loop.variable}>`;
        case 'scalar':
          if (kinds.get(e.name)?.kind === 'invariant') return splat(e.name);
          if (!lanes.has(e.name)) {
            lanes.add(e.name);
            emit(`<${e.name}> = splat ${e.name}`);
          }
          return `<${e.name}>`;
        default: {
          const text = e.kind === 'load' ? `vload ${rangeText(e.name, loop.variable, e.offset, width)}` : e.kind === 'neg' ? `-${operand(e.operand)}` : `${operand(e.left)} ${e.op} ${operand(e.right)}`;
          const temp = `${prefix}${++count}`;
          emit(`${temp} = ${text}`);
          return temp;
        }
      }
    };
    const term = terms.get(id);
    const v = s.value;
    if (s.target.kind === 'array') {
      const value = operand(v);
      emit(`vstore ${rangeText(s.target.name, loop.variable, s.target.offset, width)}, ${value}`);
    } else if (term) {
      emit(`<${term.name}> = <${term.name}> ${term.op} ${operand(term.expr)}`);
    } else {
      const name = s.target.name;
      if (v.kind === 'binary') {
        const left = operand(v.left);
        const right = operand(v.right);
        emit(`<${name}> = ${left} ${v.op} ${right}`);
      } else if (v.kind === 'neg') emit(`<${name}> = -${operand(v.operand)}`);
      else if (v.kind === 'load') emit(`<${name}> = vload ${rangeText(v.name, loop.variable, v.offset, width)}`);
      else emit(`<${name}> = ${operand(v)}`);
      lanes.add(name);
    }
  }
  for (const s of scalars)
    if (s.kind === 'reduction') {
      const op = s.op === '*' ? '*' : '+';
      const parts = width <= 4 ? Array.from({ length: width }, (_, k) => `<${s.name}>[${k}]`) : [`<${s.name}>[0]`, `<${s.name}>[1]`, '…', `<${s.name}>[${width - 1}]`];
      postlude.push({ text: `${s.name} = ${parts.join(` ${op} `)}`, cost: width - 1 });
    }
  for (const name of lanes) postlude.push({ text: `${name} = <${name}>[${width - 1}]`, cost: 1 });
  const checkLines = checks.map(({ left, right }) => ({ text: `overlap(${left}, ${right})?`, cost: 1 }));
  return { order, checks: checkLines, prelude, body, postlude };
}

export const codeCost = (lines: CodeLine[]) => lines.reduce((sum, line) => sum + line.cost, 0);

/* --------------------------------------------------------------- execution */

function initialMemory(program: VectorProgram): Memory {
  const arrays: Record<string, number[]> = {};
  for (const a of program.arrays)
    arrays[a.name] = Array.from({ length: a.length }, (_, i) => evaluate(a.init, i, () => 0, () => 0));
  const scalars: Record<string, number> = {};
  for (const s of program.scalars) scalars[s.name] = s.value;
  return { arrays, scalars };
}

const copyMemory = (memory: Memory): Memory => ({
  arrays: Object.fromEntries(Object.entries(memory.arrays).map(([name, values]) => [name, [...values]])),
  scalars: { ...memory.scalars },
});

/** The element range a name covers in the loop, in its base array. */
function span(program: VectorProgram, loop: VLoop, accesses: Access[], name: string) {
  const offsets = accesses.filter((a) => a.name === name).map((a) => a.offset);
  return { base: resolve(program, name).base, from: loop.lo + Math.min(...offsets), to: loop.hi - 1 + Math.max(...offsets) };
}

function runLoop(program: VectorProgram, info: LoopAnalysis, plan: LoopPlan, width: number, memory: Memory): LoopRun {
  const { loop } = info;
  const scalarCost = codeCost(info.scalarCode);
  const load = (name: string, offset: number, index: number) => {
    const target = resolve(program, name);
    return memory.arrays[target.base][target.offset + index + offset];
  };
  const store = (name: string, offset: number, index: number, value: number) => {
    const target = resolve(program, name);
    memory.arrays[target.base][target.offset + index + offset] = value;
  };
  const scalarIteration = (i: number) => {
    for (const s of loop.body) {
      const value = evaluate(s.value, i, (name) => memory.scalars[name], (name, offset) => load(name, offset, i));
      if (s.target.kind === 'array') store(s.target.name, s.target.offset, i, value);
      else memory.scalars[s.target.name] = value;
    }
  };
  const scalarLoop = (from: number) => {
    for (let i = from; i < loop.hi; i++) scalarIteration(i);
    return Math.max(0, loop.hi - from);
  };
  const result: LoopRun = { loop: loop.id, mode: 'scalar', groups: 0, scalarIterations: 0, instructions: 0, overlaps: [] };
  const groups = Math.floor(loop.trip / width);
  if (plan.mode === 'scalar' || !groups) {
    result.mode = plan.mode === 'scalar' ? 'scalar' : 'short';
    result.scalarIterations = scalarLoop(loop.lo);
    result.instructions = result.scalarIterations * scalarCost;
    return result;
  }
  const { code } = plan;
  if (plan.checks.length) {
    result.instructions += codeCost(code.checks);
    for (const pair of plan.checks) {
      const left = span(program, loop, info.accesses, pair.left);
      const right = span(program, loop, info.accesses, pair.right);
      if (left.base === right.base && left.from <= right.to && right.from <= left.to) result.overlaps.push(pair);
    }
    if (result.overlaps.length) {
      result.mode = 'fallback';
      result.scalarIterations = scalarLoop(loop.lo);
      result.instructions += result.scalarIterations * scalarCost;
      return result;
    }
  }
  result.mode = 'vector';
  const kinds = new Map(info.scalars.map((s) => [s.name, s]));
  const accumulators = new Map<string, number[]>();
  for (const s of info.scalars)
    if (s.kind === 'reduction')
      accumulators.set(s.name, Array.from({ length: width }, (_, lane) => (lane ? (s.op === '*' ? 1 : 0) : memory.scalars[s.name])));
  for (let group = 0; group < groups; group++) {
    const base = loop.lo + group * width;
    const lanes = new Map<string, number[]>();
    for (const id of code.order) {
      const s = loop.body[id - 1];
      const term = info.terms.get(id);
      const expr = term ? term.expr : s.value;
      const values = Array.from({ length: width }, (_, lane) =>
        evaluate(
          expr,
          base + lane,
          (name) => lanes.get(name)?.[lane] ?? memory.scalars[name],
          (name, offset) => load(name, offset, base + lane),
        ),
      );
      if (term) {
        const acc = accumulators.get(term.name)!;
        values.forEach((value, lane) => (acc[lane] = apply(term.op, acc[lane], value)));
      } else if (s.target.kind === 'array') {
        const target = s.target;
        values.forEach((value, lane) => store(target.name, target.offset, base + lane, value));
      } else lanes.set(s.target.name, values);
    }
    for (const [name, values] of lanes) if (kinds.get(name)?.kind !== 'reduction') memory.scalars[name] = values[width - 1];
  }
  for (const [name, acc] of accumulators) {
    const op = kinds.get(name)!.op === '*' ? '*' : '+';
    memory.scalars[name] = acc.reduce((total, value) => apply(op, total, value));
  }
  result.groups = groups;
  result.scalarIterations = scalarLoop(loop.lo + groups * width);
  result.instructions += codeCost(code.prelude) + groups * codeCost(code.body) + codeCost(code.postlude) + result.scalarIterations * scalarCost;
  return result;
}

function runProgram(program: VectorProgram, loops: LoopAnalysis[], kind: RunKind, width: number, initial: Memory): VectorRun {
  const memory = copyMemory(initial);
  const runs = loops.map((info) => runLoop(program, info, info.plans[kind], width, memory));
  return {
    kind,
    loops: runs,
    memory,
    instructions: runs.reduce((sum, r) => sum + r.instructions, 0),
    vectorized: runs.filter((r) => r.mode === 'vector').length,
    groups: runs.reduce((sum, r) => sum + r.groups, 0),
    scalarIterations: runs.reduce((sum, r) => sum + r.scalarIterations, 0),
  };
}

export function firstDifference(expected: Memory, actual: Memory): string | undefined {
  for (const [name, values] of Object.entries(expected.arrays)) {
    const index = values.findIndex((value, k) => actual.arrays[name][k] !== value);
    if (index >= 0) return T('{#0}[{#1}] 是 {#2}，只用标量时是 {#3}', name, index, actual.arrays[name][index], values[index]);
  }
  for (const [name, value] of Object.entries(expected.scalars))
    if (actual.scalars[name] !== value) return T('{#0} 是 {#1}，只用标量时是 {#2}', name, actual.scalars[name], value);
  return undefined;
}

/* --------------------------------------------------------------- messages */

export function blockerText(blocker: Blocker, width: number): string {
  if (blocker.kind === 'scalar')
    return T('{#0} 在这一轮写它之前就被读了，读到的是上一轮留下的值：每一轮都要等上一轮算完，不能几轮一起算。', blocker.name);
  if (blocker.kind === 'self') {
    const { dep } = blocker;
    return T(
      '{#0} 读 {#1} 时，要用 {#2} 轮之前 {#3} 写下的值；距离 {#2} 小于宽度 {#4}，这两轮可能落在同一组里，而一条向量指令先读完所有通道才写。',
      statementName(dep.sink.stmt),
      dep.sink.text,
      dep.distance,
      dep.source.text,
      width,
    );
  }
  return T(
    '{#0} 之间的依赖绕成了环：{#1}。不管先执行哪一条，都有一个依赖被违反。',
    blocker.statements.map(statementName).join(T('、')),
    blocker.links.join(T('；')),
  );
}

export function depText(dep: Dependence): string {
  return T(
    '{#0} 的 {#1} → {#2} 的 {#3}（{#4}，距离 {#5}）',
    statementName(dep.source.stmt),
    dep.source.text,
    statementName(dep.sink.stmt),
    dep.sink.text,
    depKindName(dep.kind),
    dep.distance,
  );
}

/** What a dependence means for the given width. */
export function depVerdict(dep: Dependence, width: number): string {
  if (!dep.occurs) return T('距离不小于循环轮数，碰不上');
  if (dep.distance === 0)
    return dep.source.stmt === dep.sink.stmt ? T('同一条语句先读后写，没问题') : T('同一轮里先后执行，按顺序排就行');
  if (dep.distance >= width) return T('距离 ≥ {#0}，落在不同的组里', width);
  if (dep.source.stmt === dep.sink.stmt)
    return dep.kind === 'flow' ? T('同一组里后面的通道要读前面通道写的值：不能向量化') : T('先读完再写，没问题');
  return dep.source.stmt < dep.sink.stmt
    ? T('{#0} 在 {#1} 前面执行就行', statementName(dep.source.stmt), statementName(dep.sink.stmt))
    : T('要把 {#0} 挪到 {#1} 前面', statementName(dep.source.stmt), statementName(dep.sink.stmt));
}

function depsMessage(info: LoopAnalysis, width: number): string {
  const { loop } = info;
  const parts = [
    loop.trip
      ? T('循环 {#0}（第 {#1} 行）：{#2} 从 {#3} 到 {#4}，轮数 {#5}。', loop.id, loop.line, loop.variable, loop.lo, loop.hi - 1, loop.trip)
      : T('循环 {#0}（第 {#1} 行）一轮也不执行。', loop.id, loop.line),
  ];
  const occurring = info.deps.filter((d) => d.occurs);
  parts.push(
    occurring.length
      ? T('读写同一块内存、而且至少一次是写的访问有 {#0} 对，下标之差就是依赖距离，见下表。', occurring.length)
      : T('没有两次访问会碰到同一个元素（至少一次是写），数组之间没有依赖。'),
  );
  if (info.deps.some((d) => d.alias && d.occurs))
    parts.push(T('其中有的依赖经过指针：要先做别名分析，知道指针指向哪个数组的哪个位置，才算得出距离。'));
  for (const s of info.scalars)
    if (s.kind === 'private') parts.push(T('{#0} 每轮先写后读，每条通道各用一份（标量扩展）。', s.name));
    else if (s.kind === 'reduction') parts.push(T('{#0} 是归约：每条通道各自累加一份，循环结束再合起来。', s.name));
  const { verdict } = info;
  if (!verdict.ok) parts.push(T('宽度 {#0} 下不能向量化。', width), blockerText(verdict.blocker!, width));
  else if (verdict.reordered)
    parts.push(T('宽度 {#0} 下可以向量化，但要把语句排成 {#1}。', width, verdict.order.map(statementName).join(' → ')));
  else parts.push(T('宽度 {#0} 下可以向量化。', width));
  parts.push(
    info.maxWidth > 1
      ? T('试过的宽度里，最大的安全宽度是 {#0}。', info.maxWidth)
      : T('试过的宽度（{#0}）都不行。', SIMD_WIDTHS.join(' / ')),
  );
  return sentences(parts);
}

function codeMessage(info: LoopAnalysis, runs: Record<RunKind, VectorRun>, width: number): string {
  const index = info.loop.id - 1;
  const vector = runs.vector.loops[index];
  const checked = runs.checked.loops[index];
  const parts: string[] = [];
  if (vector.mode === 'vector')
    parts.push(
      T('向量化以后：{#0} 组向量循环，每组 {#1} 条指令，代替 {#2} 轮标量循环。', vector.groups, codeCost((info.plans.vector as { code: VectorCode }).code.body), vector.groups * width),
      vector.scalarIterations
        ? T('剩下 {#0} 轮凑不满一组，交给标量的收尾循环。', vector.scalarIterations)
        : T('轮数正好分完，不需要收尾循环。'),
    );
  else if (vector.mode === 'short') parts.push(T('轮数 {#0} 凑不满一组（宽度 {#1}），直接走标量循环。', info.loop.trip, width));
  else parts.push(T('不能向量化，保留标量循环。'));
  if (info.unknown.length) {
    if (info.plans.checked.mode === 'scalar') parts.push(T('不做别名分析时同样不能向量化。'));
    else if (checked.mode === 'fallback')
      parts.push(T('不做别名分析时，编译器不知道指针指向哪里，只好在循环前检查 {#0} 对名字是否重叠；这次检查发现重叠，整个循环走标量版本。', info.unknown.length));
    else if (checked.mode === 'vector')
      parts.push(T('不做别名分析时，编译器不知道指针指向哪里，只好在循环前检查 {#0} 对名字是否重叠；这次没有重叠，走向量版本。', info.unknown.length));
  }
  const forced = runs.forced.loops[index];
  if (forced.mode === 'vector' && vector.mode !== 'vector') parts.push(T('“不检查依赖”的那一遍照样按原来的语句顺序向量化了这个循环。'));
  return sentences(parts);
}

function completeMessage(analysis: Pick<VectorAnalysis, 'runs' | 'same' | 'differences'>): string {
  const { runs, same, differences } = analysis;
  const parts = [
    T('只用标量执行 {#0} 条指令；依赖分析 + 别名分析执行 {#1} 条，向量化的循环：{#2} 个。', runs.scalar.instructions, runs.vector.instructions, runs.vector.vectorized),
  ];
  if (runs.checked.instructions !== runs.vector.instructions)
    parts.push(T('不做别名分析执行 {#0} 条，向量化的循环：{#1} 个。', runs.checked.instructions, runs.checked.vectorized));
  parts.push(same.vector && same.checked ? T('这两种做法的结果都和只用标量完全一样。') : T('注意：有做法的结果和只用标量不同。'));
  parts.push(
    same.forced
      ? runs.forced.vectorized > runs.vector.vectorized
        ? T('“不检查依赖”多向量化了循环，这次结果碰巧没变。')
        : T('“不检查依赖”的结果也一样。')
      : T('“不检查依赖”算错了：{#0}。', differences.forced!),
  );
  return sentences(parts);
}

/* --------------------------------------------------------------- entry */

export function analyzeVectorProgram(source: string): VectorAnalysis {
  const { config, line } = parseSimdConfig(source);
  const program = parseVectorProgram(source);
  const width = config.width;
  const loops: LoopAnalysis[] = program.loops.map((loop) => {
    const accesses = arrayAccesses(program, loop);
    const deps = dependences(accesses, loop.trip);
    const { scalars, terms } = classifyScalars(program, loop);
    const unknown = uncheckedPairs(program, accesses);
    const widths = SIMD_WIDTHS.map((w) => legalAt(loop, deps, scalars, w));
    const verdict = widths.find((w) => w.width === width)!;
    const optimistic = legalAt(loop, deps.filter((d) => !d.alias), scalars, width);
    const okWidths = widths.filter((w) => w.ok).map((w) => w.width);
    const code = (order: number[], checks: CheckPair[]) => vectorCode(program, loop, scalars, terms, order, width, checks);
    const info: LoopAnalysis = {
      loop,
      accesses,
      deps,
      scalars,
      terms,
      unknown,
      widths,
      verdict,
      optimistic,
      maxWidth: okWidths.length ? Math.max(...okWidths) : 1,
      scalarCode: scalarCode(program, loop),
      plans: {
        scalar: { mode: 'scalar' },
        vector: verdict.ok ? { mode: 'vector', code: code(verdict.order, []), checks: [] } : { mode: 'scalar', blocker: verdict.blocker },
        checked: optimistic.ok
          ? { mode: 'vector', code: code(optimistic.order, unknown), checks: unknown }
          : { mode: 'scalar', blocker: optimistic.blocker },
        forced: { mode: 'vector', code: code(loop.body.map((s) => s.id), []), checks: [] },
      },
    };
    return info;
  });
  const initial = initialMemory(program);
  const runs = Object.fromEntries(RUN_KINDS.map((kind) => [kind, runProgram(program, loops, kind, width, initial)])) as Record<RunKind, VectorRun>;
  const differences = Object.fromEntries(RUN_KINDS.map((kind) => [kind, firstDifference(runs.scalar.memory, runs[kind].memory)])) as Record<RunKind, string | undefined>;
  const same = Object.fromEntries(RUN_KINDS.map((kind) => [kind, !differences[kind]])) as Record<RunKind, boolean>;
  const frames: VectorFrame[] = [
    {
      phase: 'setup',
      message: sentences([
        T('数组：{#0}；指针：{#1}；标量：{#2}；循环：{#3}。', program.arrays.length, program.pointers.length, program.scalars.length, program.loops.length),
        T('向量宽度是 {#0}：一条向量指令同时算 {#0} 个 int。', width),
        program.loops.length
          ? T('下面逐个循环做依赖分析，看能不能把每 {#0} 轮合成一组，用向量指令一起算。', width)
          : T('程序里没有循环，没有可以向量化的地方。'),
      ]),
    },
  ];
  for (const info of loops) {
    frames.push({ phase: 'deps', loop: info.loop.id, message: depsMessage(info, width) });
    frames.push({ phase: 'code', loop: info.loop.id, message: codeMessage(info, runs, width) });
  }
  frames.push({ phase: 'complete', message: completeMessage({ runs, same, differences }) });
  return { source, config, configLine: line, program, initial, loops, runs, same, differences, frames };
}

export function analyzeVectorization(source: string) {
  try {
    return { ok: true as const, analysis: analyzeVectorProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
