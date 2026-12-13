import { sentences, T } from '../i18n';
import { CompileError } from './model';

/*
 * Lab 39: bounds-check elimination (lecture 07, “思路6：针对循环，重点优化”, the second kind,
 * Unnecessary Bounds-checking Elimination). A small array dialect declares inputs the compiler does
 * not know (// input n=12), int arrays whose length may be an input, scalars, and counted loops that
 * may nest and run up or down. Every array access needs two checks: the index is not below 0, and it
 * is below the length. What the loop headers and the declarations guarantee is written as difference
 * constraints x - y ≤ c; a check that is itself a difference constraint is proved when a path of known
 * facts adds up to it (shortest path in the constraint graph). Checks that cannot be proved but are
 * linear in the loop variable are handled by splitting the iteration space at run time, like LLVM's
 * inductive range check elimination: the main part runs without them, the rounds before and after keep
 * them, so an out-of-range access still stops the program in the same round. The same program runs four
 * ways: every check, proved checks removed, proved and split checks removed, and no checks at all (the
 * counterexample, where an index past one array lands in the next one).
 */

export const BOUNDS_LIMITS = {
  inputs: 4,
  input: 1024, // |value| of an input
  arrays: 6,
  scalars: 6,
  loops: 8,
  depth: 3,
  statements: 10, // directly in one loop body, nested loops included
  length: 1024, // elements of one array
  cells: 4096, // elements of all arrays
  literal: 9999,
  nodes: 40, // numbers, names and operators in one expression
  steps: 20000, // loop rounds plus assignments executed by one approach
};

export type Operator = '+' | '-' | '*' | '%';
export type Ref = { kind: 'input'; name: string } | { kind: 'length'; array: string } | { kind: 'var'; name: string; loop: number };
export type Expr =
  | { kind: 'num'; value: number }
  | { kind: 'index' }
  | { kind: 'ref'; ref: Ref }
  | { kind: 'scalar'; name: string }
  | { kind: 'load'; access: number }
  | { kind: 'neg'; operand: Expr }
  | { kind: 'binary'; op: Operator; left: Expr; right: Expr };

export interface Bound {
  ref?: Ref;
  offset: number;
}
export interface InputDecl {
  name: string;
  value: number;
}
export interface ArrayDecl {
  name: string;
  length: Bound;
  init: Expr;
  line: number;
}
export interface ScalarDecl {
  name: string;
  init: Expr;
  line: number;
}
export interface Access {
  id: number;
  loop: number;
  line: number;
  array: string;
  index: Expr;
  write: boolean;
  text: string;
  start: number;
  end: number;
}
export type AssignOp = '=' | '+=' | '-=' | '*=';
export type Statement =
  | {
      kind: 'assign';
      line: number;
      start: number;
      end: number;
      text: string;
      target: { kind: 'scalar'; name: string } | { kind: 'array'; access: number };
      op: AssignOp;
      value: Expr;
    }
  | { kind: 'loop'; loop: number };
export type Comparison = '<' | '<=' | '>' | '>=';
export interface BLoop {
  id: number;
  line: number;
  start: number;
  end: number;
  depth: number;
  parent?: number;
  variable: string;
  init: Bound;
  cond: Comparison;
  limit: Bound;
  step: 1 | -1;
  body: Statement[];
  header: string;
}
export interface BoundsProgram {
  inputs: InputDecl[];
  inputLine?: number;
  arrays: ArrayDecl[];
  scalars: ScalarDecl[];
  loops: BLoop[];
  top: number[];
  accesses: Access[];
}

/** One known inequality; each edge says x - y ≤ w (node '0' is the constant zero). */
export interface Edge {
  x: string;
  y: string;
  w: number;
  fact: number;
}
export interface Fact {
  id: number;
  line: number;
  text: string;
  reason: string;
  edges: Edge[];
}
export type Half = 'lower' | 'upper';
export interface Linear {
  terms: Map<string, number>;
  constant: number;
}
export type Verdict =
  | { kind: 'proved'; chain: string; facts: number[] }
  | { kind: 'unreachable' }
  | { kind: 'split'; why: string; condition: string; coef: -1 | 0 | 1; rest: Linear; bound: number }
  | { kind: 'kept'; why: string };
export interface CheckInfo {
  key: string;
  access: Access;
  half: Half;
  goal: string;
  verdict: Verdict;
}
export interface LoopInfo {
  loop: BLoop;
  facts: Fact[];
  infeasible: boolean;
  checks: CheckInfo[];
  split: CheckInfo[];
}

export type RunKind = 'checked' | 'proved' | 'split' | 'unchecked';
export const RUN_KINDS: RunKind[] = ['checked', 'proved', 'split', 'unchecked'];
export const runName = (kind: RunKind) =>
  kind === 'checked' ? T('每次都检查') : kind === 'proved' ? T('只靠证明') : kind === 'split' ? T('证明 + 拆分循环') : T('不检查');

export interface LoopStats {
  entries: number;
  rounds: number;
  checks: number;
  computations: number;
  pre: number;
  main: number;
  post: number;
  /** Main rounds run in the entry where a kept check then stopped the program (split run only). */
  stoppedAfterMain?: number;
}
export type StopState =
  | { kind: 'done' }
  | { kind: 'limit' }
  | { kind: 'error'; line: number; text: string; index: number; length: number; vars: string }
  | { kind: 'crash'; line: number; text: string; address: number; size: number; vars: string }
  | { kind: 'length'; line: number; name: string; length: number }
  | { kind: 'cells'; line: number; cells: number };
export interface Memory {
  arrays: Record<string, number[]>;
  scalars: Record<string, number>;
}
export interface BoundsRun {
  kind: RunKind;
  stop: StopState;
  memory: Memory;
  lengths: Record<string, number>;
  checks: number;
  computations: number;
  rounds: number;
  main: number;
  steps: number;
  loops: LoopStats[];
}
export type BoundsFrame =
  | { phase: 'setup'; message: string }
  | { phase: 'checks'; loop: number; message: string }
  | { phase: 'run'; loop: number; message: string }
  | { phase: 'complete'; message: string };
export interface BoundsAnalysis {
  source: string;
  program: BoundsProgram;
  loops: LoopInfo[];
  runs: Record<RunKind, BoundsRun>;
  same: Record<RunKind, boolean>;
  differences: Record<RunKind, string | undefined>;
  frames: BoundsFrame[];
}

const fail = (start: number, end: number, message: string): never => {
  throw new CompileError({ stage: 'bounds', message, start, end });
};

/* --------------------------------------------------------------- inputs */

const KEYWORDS = ['int', 'for', 'length'];
const NAME = /^[A-Za-z_]\w*$/;

export function parseInputs(source: string): { inputs: InputDecl[]; line?: number } {
  const inputs: InputDecl[] = [];
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*input\b(.*)$/);
    if (!match) return;
    const stop = (message: string) => fail(start, start + raw.length, message);
    if (found !== undefined) stop(T('输入只能写一行 // input …。'));
    found = index + 1;
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([A-Za-z_]\w*)=(-?\d{1,6})$/);
      if (!pair || !NAME.test(pair[1])) stop(T('输入写成 // input n=12 k=3，看不懂「{#0}」。', item));
      const [, name, text] = pair!;
      if (KEYWORDS.includes(name)) stop(T('{#0} 是关键字，不能当名字。', name));
      if (inputs.some((i) => i.name === name)) stop(T('{#0} 写了两次。', name));
      const value = Number(text);
      if (Math.abs(value) > BOUNDS_LIMITS.input) stop(T('输入的值要在 -{#0}–{#0} 之间。', BOUNDS_LIMITS.input));
      inputs.push({ name, value });
      if (inputs.length > BOUNDS_LIMITS.inputs) stop(T('输入最多 {#0} 个。', BOUNDS_LIMITS.inputs));
    }
  });
  return { inputs, line: found };
}

/* --------------------------------------------------------------- parsing */

interface Token {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
  start: number;
  end: number;
}
const SYMBOLS = ['++', '--', '+=', '-=', '*=', '<=', '>=', '[', ']', '(', ')', '{', '}', ';', '=', '+', '-', '*', '%', '<', '>', '.'];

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
      if (digits[0].length > 4 || Number(digits[0]) > BOUNDS_LIMITS.literal)
        fail(at, end, T('整数不能超过 {#0}。', BOUNDS_LIMITS.literal));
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

type Declared = { kind: 'input' } | { kind: 'array' } | { kind: 'scalar' } | { kind: 'var'; loop: number };
type ExprContext = { kind: 'init' } | { kind: 'scalar' } | { kind: 'body'; loop: number };

const lineAt = (source: string, offset: number) => source.slice(0, offset).split('\n').length;

export function parseBoundsProgram(source: string, inputs: InputDecl[]): BoundsProgram {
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
  const program: BoundsProgram = { inputs, arrays: [], scalars: [], loops: [], top: [], accesses: [] };
  const names = new Map<string, Declared>(inputs.map((i): [string, Declared] => [i.name, { kind: 'input' }]));
  const scope: Map<string, Declared>[] = [];
  const lookup = (name: string) => {
    for (let k = scope.length - 1; k >= 0; k--) if (scope[k].has(name)) return scope[k].get(name);
    return names.get(name);
  };

  const declare = (token: Token, entry: Declared) => {
    if (KEYWORDS.includes(token.text)) fail(token.start, token.end, T('{#0} 是关键字，不能当名字。', token.text));
    if (lookup(token.text)) fail(token.start, token.end, T('{#0} 已经声明过了。', token.text));
    names.set(token.text, entry);
  };

  const parseExpr = (context: ExprContext): Expr => {
    let nodes = 0;
    const count = (token: Token) => {
      if (++nodes > BOUNDS_LIMITS.nodes) fail(token.start, token.end, T('一个表达式最多 {#0} 个数字、名字和运算符。', BOUNDS_LIMITS.nodes));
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
      if (context.kind === 'init' && token.text === 'i') return { kind: 'index' };
      const entry = lookup(token.text);
      if (!entry) return fail(token.start, token.end, T('{#0} 还没有声明。', token.text));
      if (entry.kind === 'input') return { kind: 'ref', ref: { kind: 'input', name: token.text } };
      if (context.kind === 'init') return fail(token.start, token.end, T('数组的初值只能用下标 i、输入、整数和 + - * %。'));
      if (context.kind === 'scalar') return fail(token.start, token.end, T('标量的初值只能用输入、整数和 + - * %。'));
      if (entry.kind === 'var') return { kind: 'ref', ref: { kind: 'var', name: token.text, loop: entry.loop } };
      if (entry.kind === 'scalar') {
        if (is('[') || is('.')) fail(token.start, peek().end, T('{#0} 是标量，不能写下标。', token.text));
        return { kind: 'scalar', name: token.text };
      }
      if (accept('.')) {
        const word = expectName(T('数组后面只能写 [下标] 或 .length。'));
        if (word.text !== 'length') fail(word.start, word.end, T('数组后面只能写 [下标] 或 .length。'));
        return { kind: 'ref', ref: { kind: 'length', array: token.text } };
      }
      if (!is('[')) fail(token.start, token.end, T('{#0} 是数组，要写成 {#0}[下标] 或 {#0}.length。', token.text));
      return { kind: 'load', access: accessAt(token, context.loop, false) };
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

  /** name [ index ] — the name token has been read. */
  const accessAt = (name: Token, loop: number, write: boolean): number => {
    expect('[', T('这里少了 [。'));
    const index = parseExpr({ kind: 'body', loop });
    const close = expect(']', T('这里少了 ]。'));
    const access: Access = {
      id: program.accesses.length + 1,
      loop,
      line: lineAt(source, name.start),
      array: name.text,
      index,
      write,
      text: source.slice(name.start, close.end).replace(/\s+/g, ' '),
      start: name.start,
      end: close.end,
    };
    program.accesses.push(access);
    return access.id;
  };

  /** A loop bound or an array length: an integer, or a name plus or minus an integer. */
  const parseBound = (allowVars: boolean, message: string): Bound => {
    const minus = accept('-');
    if (peek().kind === 'number') return { offset: (minus ? -1 : 1) * expectNumber(message) };
    if (minus) fail(minus.start, minus.end, message);
    const token = expectName(message);
    const entry = lookup(token.text);
    if (!entry) fail(token.start, token.end, T('{#0} 还没有声明。', token.text));
    let ref: Ref;
    if (entry!.kind === 'input') ref = { kind: 'input', name: token.text };
    else if (entry!.kind === 'var' && allowVars) ref = { kind: 'var', name: token.text, loop: entry!.loop };
    else if (entry!.kind === 'array' && allowVars) {
      expect('.', message);
      const word = expectName(message);
      if (word.text !== 'length') fail(word.start, word.end, message);
      ref = { kind: 'length', array: token.text };
    } else return fail(token.start, token.end, message);
    let offset = 0;
    if (accept('+')) offset = expectNumber(message);
    else if (accept('-')) offset = -expectNumber(message);
    return { ref, offset };
  };

  const declaration = () => {
    const keyword = next();
    if (program.loops.length) fail(keyword.start, keyword.end, T('声明要写在所有循环前面。'));
    const name = expectName(T('int 后面要写名字。'));
    if (accept('[')) {
      const length = parseBound(false, T('数组长度要写整数或输入，例如 int a[16]; 或 int b[n + 1];'));
      expect(']', T('这里少了 ]。'));
      const init: Expr = accept('=') ? parseExpr({ kind: 'init' }) : { kind: 'num', value: 0 };
      expect(';', T('这里少了分号 ;。'));
      declare(name, { kind: 'array' });
      program.arrays.push({ name: name.text, length, init, line: lineAt(source, keyword.start) });
      if (program.arrays.length > BOUNDS_LIMITS.arrays) fail(name.start, name.end, T('数组最多 {#0} 个。', BOUNDS_LIMITS.arrays));
      return;
    }
    expect('=', T('标量要写初值，例如 int s = 0;'));
    const init = parseExpr({ kind: 'scalar' });
    expect(';', T('这里少了分号 ;。'));
    declare(name, { kind: 'scalar' });
    program.scalars.push({ name: name.text, init, line: lineAt(source, keyword.start) });
    if (program.scalars.length > BOUNDS_LIMITS.scalars) fail(name.start, name.end, T('标量最多 {#0} 个。', BOUNDS_LIMITS.scalars));
  };

  const loop = (parent?: BLoop): number => {
    const keyword = next();
    if (program.loops.length >= BOUNDS_LIMITS.loops) fail(keyword.start, keyword.end, T('循环最多 {#0} 个。', BOUNDS_LIMITS.loops));
    const depth = (parent?.depth ?? 0) + 1;
    if (depth > BOUNDS_LIMITS.depth) fail(keyword.start, keyword.end, T('循环最多套 {#0} 层。', BOUNDS_LIMITS.depth));
    const shape = T('循环要写成 for (i = 0; i < n; i++) { … } 或 for (i = n - 1; i >= 0; i--) { … }。');
    const boundMessage = T('循环的起点和终点只能是整数，或输入、外层循环变量、a.length 加减一个整数。');
    expect('(', shape);
    const variable = expectName(shape);
    if (KEYWORDS.includes(variable.text)) fail(variable.start, variable.end, shape);
    if (lookup(variable.text)) fail(variable.start, variable.end, T('{#0} 已经声明过了，循环变量要换个名字。', variable.text));
    expect('=', shape);
    const init = parseBound(true, boundMessage);
    expect(';', shape);
    const again = expectName(shape);
    if (again.text !== variable.text) fail(again.start, again.end, shape);
    const condToken = peek();
    const cond = (accept('<=') ?? accept('>=') ?? accept('<') ?? accept('>') ?? fail(condToken.start, condToken.end, shape)).text as Comparison;
    const limit = parseBound(true, boundMessage);
    expect(';', shape);
    const stepName = expectName(shape);
    if (stepName.text !== variable.text) fail(stepName.start, stepName.end, shape);
    const stepToken = accept('++') ?? accept('--') ?? fail(peek().start, peek().end, T('循环变量每轮只能 ++ 或 --。'));
    const step = stepToken.text === '++' ? 1 : -1;
    if ((step === 1) !== (cond === '<' || cond === '<='))
      fail(condToken.start, stepToken.end, step === 1 ? T('i++ 的循环要用 < 或 <= 判断。') : T('i-- 的循环要用 > 或 >= 判断。'));
    const close = expect(')', shape);
    const id = program.loops.length + 1;
    const result: BLoop = {
      id,
      line: lineAt(source, keyword.start),
      start: keyword.start,
      end: close.end,
      depth,
      parent: parent?.id,
      variable: variable.text,
      init,
      cond,
      limit,
      step,
      body: [],
      header: source.slice(keyword.start, close.end).replace(/\s+/g, ' '),
    };
    program.loops.push(result);
    expect('{', shape);
    scope.push(new Map<string, Declared>([[variable.text, { kind: 'var', loop: id }]]));
    while (!is('}')) {
      if (peek().kind === 'eof') fail(peek().start, peek().end, T('循环少了右花括号 }。'));
      if (result.body.length >= BOUNDS_LIMITS.statements)
        fail(peek().start, peek().end, T('一个循环最多 {#0} 条语句（内层循环算一条）。', BOUNDS_LIMITS.statements));
      if (is('for')) result.body.push({ kind: 'loop', loop: loop(result) });
      else result.body.push(statement(result));
    }
    scope.pop();
    result.end = next().end;
    return id;
  };

  const statement = (owner: BLoop): Statement => {
    const name = peek();
    if (name.kind !== 'name') fail(name.start, name.end, T('循环里只能写赋值语句或内层循环，例如 a[i] = b[i] + 1;'));
    next();
    if (name.text === 'int') fail(name.start, name.end, T('循环里不能再声明变量。'));
    const entry = lookup(name.text);
    if (!entry) fail(name.start, name.end, T('{#0} 还没有声明。', name.text));
    if (entry!.kind === 'var') fail(name.start, name.end, T('循环变量 {#0} 只能由 for 改变。', name.text));
    if (entry!.kind === 'input') fail(name.start, name.end, T('输入 {#0} 不能改。', name.text));
    let target: Extract<Statement, { kind: 'assign' }>['target'];
    let op: AssignOp;
    if (entry!.kind === 'scalar') {
      if (is('[') || is('.')) fail(name.start, peek().end, T('{#0} 是标量，不能写下标。', name.text));
      op = (accept('=') ?? accept('+=') ?? accept('-=') ?? accept('*=') ?? fail(peek().start, peek().end, T('这里应该是 =、+=、-= 或 *=。'))).text as AssignOp;
      target = { kind: 'scalar', name: name.text };
    } else {
      if (!is('[')) fail(name.start, name.end, T('{#0} 是数组，要写成 {#0}[下标] = …;', name.text));
      target = { kind: 'array', access: accessAt(name, owner.id, true) };
      op = expect('=', T('给数组元素赋值只能用 =。')).text as AssignOp;
    }
    const value = parseExpr({ kind: 'body', loop: owner.id });
    const semicolon = expect(';', T('这里少了分号 ;。'));
    return {
      kind: 'assign',
      line: lineAt(source, name.start),
      start: name.start,
      end: semicolon.end,
      text: source.slice(name.start, semicolon.end).replace(/\s+/g, ' '),
      target,
      op,
      value,
    };
  };

  while (peek().kind !== 'eof') {
    if (is('int')) declaration();
    else if (is('for')) program.top.push(loop());
    else fail(peek().start, peek().end, T('这里应该是声明（int …）或循环（for …）；顶层不能直接写赋值。'));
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

/* --------------------------------------------------------------- display */

export const nodeOf = (ref: Ref) =>
  ref.kind === 'input' ? `in:${ref.name}` : ref.kind === 'length' ? `len:${ref.array}` : `var:${ref.loop}`;

export function nodeName(program: BoundsProgram, node: string): string {
  if (node === '0') return '0';
  const [kind, rest] = [node.slice(0, node.indexOf(':')), node.slice(node.indexOf(':') + 1)];
  if (kind === 'in') return rest;
  if (kind === 'len') return `${rest}.length`;
  return program.loops[Number(rest) - 1].variable;
}

const PRECEDENCE: Record<Operator, number> = { '+': 1, '-': 1, '*': 2, '%': 2 };
export function exprText(program: BoundsProgram, expr: Expr, parent = 0, right = false): string {
  switch (expr.kind) {
    case 'num':
      return String(expr.value);
    case 'index':
      return 'i';
    case 'ref':
      return nodeName(program, nodeOf(expr.ref));
    case 'scalar':
      return expr.name;
    case 'load':
      return program.accesses[expr.access - 1].text;
    case 'neg':
      return `-${exprText(program, expr.operand, 3)}`;
    case 'binary': {
      const own = PRECEDENCE[expr.op];
      const text = `${exprText(program, expr.left, own)} ${expr.op} ${exprText(program, expr.right, own, true)}`;
      return own < parent || (right && own === parent) ? `(${text})` : text;
    }
  }
}

export function boundText(program: BoundsProgram, bound: Bound): string {
  if (!bound.ref) return String(bound.offset);
  return plusText(nodeName(program, nodeOf(bound.ref)), bound.offset);
}

const plusText = (name: string, offset: number) => (offset === 0 ? name : offset > 0 ? `${name} + ${offset}` : `${name} - ${-offset}`);
/** node + c, with the zero node printed as the bare constant. */
const termText = (program: BoundsProgram, node: string, c: number) => (node === '0' ? String(c) : plusText(nodeName(program, node), c));

/** A linear form as text: positive names first, then negative ones, then the constant. */
export function linearText(program: BoundsProgram, lin: Linear): string {
  const entries = [...lin.terms].filter(([, k]) => k !== 0);
  const ordered = [...entries.filter(([, k]) => k > 0), ...entries.filter(([, k]) => k < 0)];
  let text = '';
  for (const [node, k] of ordered) {
    const name = nodeName(program, node);
    const size = Math.abs(k) === 1 ? name : `${Math.abs(k)} * ${name}`;
    text = text ? `${text} ${k > 0 ? '+' : '-'} ${size}` : k > 0 ? size : `-${size}`;
  }
  if (!text) return String(lin.constant);
  return lin.constant === 0 ? text : `${text} ${lin.constant > 0 ? '+' : '-'} ${Math.abs(lin.constant)}`;
}

/** sum(terms) ≤ bound with the negative names moved to the right: k - a.length ≤ -1 reads k + 1 ≤ a.length. */
export function inequalityText(program: BoundsProgram, lin: Linear, bound: number): string {
  const side = (sign: 1 | -1, constant: number) =>
    linearText(program, {
      terms: new Map([...lin.terms].filter(([, k]) => k * sign > 0).map(([node, k]) => [node, Math.abs(k)])),
      constant,
    });
  return `${side(1, bound < 0 ? -bound : 0)} ≤ ${side(-1, bound > 0 ? bound : 0)}`;
}

/* --------------------------------------------------------------- linear forms */

type LinearResult = { ok: true; lin: Linear } | { ok: false; why: 'load' | 'scalar' | 'product'; text: string };

function linearOf(program: BoundsProgram, expr: Expr): LinearResult {
  switch (expr.kind) {
    case 'num':
      return { ok: true, lin: { terms: new Map(), constant: expr.value } };
    case 'index':
      throw new Error('index outside an initializer');
    case 'ref':
      return { ok: true, lin: { terms: new Map([[nodeOf(expr.ref), 1]]), constant: 0 } };
    case 'scalar':
      return { ok: false, why: 'scalar', text: expr.name };
    case 'load':
      return { ok: false, why: 'load', text: program.accesses[expr.access - 1].text };
    case 'neg': {
      const inner = linearOf(program, expr.operand);
      return inner.ok ? { ok: true, lin: scale(inner.lin, -1) } : inner;
    }
    case 'binary': {
      const left = linearOf(program, expr.left);
      if (!left.ok) return left;
      const right = linearOf(program, expr.right);
      if (!right.ok) return right;
      if (expr.op === '+') return { ok: true, lin: add(left.lin, right.lin) };
      if (expr.op === '-') return { ok: true, lin: add(left.lin, scale(right.lin, -1)) };
      return { ok: false, why: 'product', text: exprText(program, expr) };
    }
  }
}
const scale = (lin: Linear, k: number): Linear => ({
  terms: new Map([...lin.terms].map(([node, c]) => [node, c * k])),
  constant: lin.constant * k,
});
function add(a: Linear, b: Linear): Linear {
  const terms = new Map(a.terms);
  for (const [node, c] of b.terms) terms.set(node, (terms.get(node) ?? 0) + c);
  for (const [node, c] of terms) if (c === 0) terms.delete(node);
  return { terms, constant: a.constant + b.constant };
}

/* --------------------------------------------------------------- facts */

function factsFor(program: BoundsProgram, loop: BLoop): Fact[] {
  const facts: Fact[] = [];
  const push = (line: number, text: string, reason: string, edges: Omit<Edge, 'fact'>[]) => {
    const id = facts.length + 1;
    facts.push({ id, line, text, reason, edges: edges.map((e) => ({ ...e, fact: id })) });
  };
  for (const array of program.arrays) {
    const len = `len:${array.name}`;
    const ref = array.length.ref ? nodeOf(array.length.ref) : '0';
    push(array.line, `${array.name}.length = ${boundText(program, array.length)}`, T('第 {#0} 行声明 {#1}[{#2}]', array.line, array.name, boundText(program, array.length)), [
      { x: len, y: ref, w: array.length.offset },
      { x: ref, y: len, w: -array.length.offset },
    ]);
  }
  const chain: BLoop[] = [];
  for (let l: BLoop | undefined = loop; l; l = l.parent ? program.loops[l.parent - 1] : undefined) chain.unshift(l);
  for (const l of chain) {
    const v = `var:${l.id}`;
    const init = l.init.ref ? nodeOf(l.init.ref) : '0';
    const limit = l.limit.ref ? nodeOf(l.limit.ref) : '0';
    const first = boundText(program, l.init);
    if (l.step === 1) {
      push(l.line, `${l.variable} ≥ ${first}`, T('第 {#0} 行：{#1} 从 {#2} 开始，每轮加 1', l.line, l.variable, first), [{ x: init, y: v, w: -l.init.offset }]);
      const strict = l.cond === '<';
      const bound = strict ? { ...l.limit, offset: l.limit.offset - 1 } : l.limit;
      push(l.line, `${l.variable} ≤ ${boundText(program, bound)}`, T('第 {#0} 行：循环条件 {#1} {#2} {#3}', l.line, l.variable, l.cond, boundText(program, l.limit)), [
        { x: v, y: limit, w: bound.offset },
      ]);
    } else {
      push(l.line, `${l.variable} ≤ ${first}`, T('第 {#0} 行：{#1} 从 {#2} 开始，每轮减 1', l.line, l.variable, first), [{ x: v, y: init, w: l.init.offset }]);
      const strict = l.cond === '>';
      const bound = strict ? { ...l.limit, offset: l.limit.offset + 1 } : l.limit;
      push(l.line, `${l.variable} ≥ ${boundText(program, bound)}`, T('第 {#0} 行：循环条件 {#1} {#2} {#3}', l.line, l.variable, l.cond, boundText(program, l.limit)), [
        { x: limit, y: v, w: -bound.offset },
      ]);
    }
  }
  return facts;
}

const edgesOf = (facts: Fact[]) => facts.flatMap((f) => f.edges);
const nodesOf = (edges: Edge[]) => [...new Set(['0', ...edges.flatMap((e) => [e.x, e.y])])];

/** True when the facts contradict each other (a negative cycle): the loop body never runs. */
export function infeasible(facts: Fact[]): boolean {
  const edges = edgesOf(facts);
  const dist = new Map(nodesOf(edges).map((n) => [n, 0]));
  for (let round = 0; round <= dist.size; round++) {
    let changed = false;
    for (const e of edges)
      if (dist.get(e.y)! + e.w < dist.get(e.x)!) {
        dist.set(e.x, dist.get(e.y)! + e.w);
        changed = true;
      }
    if (!changed) return false;
  }
  return true;
}

/** Shortest paths from one node (Bellman-Ford); the facts are feasible, so there is no negative cycle. */
export function shortest(facts: Fact[], from: string): { dist: Map<string, number>; via: Map<string, Edge> } {
  const edges = edgesOf(facts);
  const dist = new Map<string, number>([[from, 0]]);
  const via = new Map<string, Edge>();
  for (let round = 0; round < nodesOf(edges).length; round++) {
    let changed = false;
    for (const e of edges) {
      const base = dist.get(e.y);
      if (base === undefined) continue;
      const known = dist.get(e.x);
      if (known === undefined || base + e.w < known) {
        dist.set(e.x, base + e.w);
        via.set(e.x, e);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { dist, via };
}

/* --------------------------------------------------------------- checks */

/** The check as  sum(terms) ≤ bound. */
function checkForm(program: BoundsProgram, access: Access, half: Half): { ok: true; lin: Linear; bound: number } | Extract<LinearResult, { ok: false }> {
  const index = linearOf(program, access.index);
  if (!index.ok) return index;
  if (half === 'lower') {
    const lin = scale(index.lin, -1); // -index ≤ 0
    return { ok: true, lin: { terms: lin.terms, constant: 0 }, bound: -lin.constant };
  }
  const lin = add(index.lin, { terms: new Map([[`len:${access.array}`, -1]]), constant: 0 }); // index - length ≤ -1
  return { ok: true, lin: { terms: lin.terms, constant: 0 }, bound: -1 - lin.constant };
}

function verdictFor(program: BoundsProgram, info: { loop: BLoop; facts: Fact[]; infeasible: boolean }, access: Access, half: Half): Verdict {
  if (info.infeasible) return { kind: 'unreachable' };
  const form = checkForm(program, access, half);
  if (!form.ok) {
    const why =
      form.why === 'load'
        ? T('下标里有数组元素 {#0}，它的值要到运行时才知道', form.text)
        : form.why === 'scalar'
          ? T('下标里有标量 {#0}，它的值在循环里会变', form.text)
          : T('下标里有乘法或取余 {#0}；本页只认“名字相加减，再加减常数”的下标', form.text);
    return { kind: 'kept', why };
  }
  const { lin, bound } = form;
  const terms = [...lin.terms];
  const plus = terms.filter(([, k]) => k === 1);
  const minus = terms.filter(([, k]) => k === -1);
  let why: string;
  if (terms.length === plus.length + minus.length && plus.length <= 1 && minus.length <= 1) {
    const x = plus[0]?.[0] ?? '0';
    const y = minus[0]?.[0] ?? '0';
    const goal = `${nodeName(program, x)} ≤ ${termText(program, y, bound)}`;
    if (x === y) {
      if (bound >= 0) return { kind: 'proved', chain: goal, facts: [] };
      return { kind: 'kept', why: T('{#0} 不成立：这个检查每次都会失败', goal) };
    } else {
      const { dist, via } = shortest(info.facts, y);
      const best = dist.get(x);
      if (best !== undefined && best <= bound) {
        const path: Edge[] = [];
        for (let node = x; node !== y; node = via.get(node)!.y) path.unshift(via.get(node)!);
        // x ≤ p(k-1) + w(k) ≤ p(k-2) + (w(k-1) + w(k)) ≤ … ≤ y + total
        const steps = [nodeName(program, x)];
        let total = 0;
        for (let k = path.length - 1; k >= 0; k--) {
          total += path[k].w;
          steps.push(termText(program, path[k].y, total));
        }
        if (total < bound) steps.push(termText(program, y, bound));
        return { kind: 'proved', chain: steps.join(' ≤ '), facts: [...new Set(path.map((e) => e.fact))].sort((a, b) => a - b) };
      }
      why =
        best === undefined
          ? T('已知的不等式里连不出从 {#0} 到 {#1} 的关系，推不出 {#2}', nodeName(program, y), nodeName(program, x), goal)
          : T('已知的不等式最多推出 {#0}，推不出 {#1}', `${nodeName(program, x)} ≤ ${termText(program, y, best)}`, goal);
    }
  } else {
    const names = terms.map(([node]) => nodeName(program, node));
    why = T('要证明的式子里同时有 {#0}，写不成“x ≤ y + 常数”的样子', names.join(T('、')));
  }
  const own = `var:${info.loop.id}`;
  const coef = lin.terms.get(own) ?? 0;
  if (coef !== 1 && coef !== -1 && coef !== 0)
    return { kind: 'kept', why: T('{#0}；循环变量 {#1} 前面的系数是 {#2}，拆分循环只处理 ±1', why, info.loop.variable, coef) };
  const rest: Linear = { terms: new Map([...lin.terms].filter(([node]) => node !== own)), constant: 0 };
  const v = info.loop.variable;
  const condition =
    coef === 1
      ? `${v} ≤ ${linearText(program, add({ terms: new Map(), constant: bound }, scale(rest, -1)))}`
      : coef === -1
        ? `${v} ≥ ${linearText(program, add(rest, { terms: new Map(), constant: -bound }))}`
        : inequalityText(program, rest, bound);
  return { kind: 'split', why, condition, coef, rest, bound };
}

export const halfName = (half: Half) => (half === 'lower' ? T('下界') : T('上界'));
function goalText(program: BoundsProgram, access: Access, half: Half) {
  const index = exprText(program, access.index);
  return half === 'lower' ? `0 ≤ ${index}` : `${index} < ${access.array}.length`;
}

function analyzeLoop(program: BoundsProgram, loop: BLoop): LoopInfo {
  const facts = factsFor(program, loop);
  const info = { loop, facts, infeasible: infeasible(facts) };
  const checks: CheckInfo[] = [];
  for (const access of program.accesses.filter((a) => a.loop === loop.id))
    for (const half of ['lower', 'upper'] as Half[])
      checks.push({ key: `${access.id}${half}`, access, half, goal: goalText(program, access, half), verdict: verdictFor(program, info, access, half) });
  return { ...info, checks, split: checks.filter((c) => c.verdict.kind === 'split') };
}

/* --------------------------------------------------------------- running */

class Halt {
  constructor(public stop: StopState) {}
}

function emptyStats(): LoopStats {
  return { entries: 0, rounds: 0, checks: 0, computations: 0, pre: 0, main: 0, post: 0 };
}

function run(program: BoundsProgram, infos: LoopInfo[], kind: RunKind): BoundsRun {
  const removed = new Set<string>();
  const splitKeys = new Set<string>();
  for (const info of infos)
    for (const check of info.checks) {
      if (check.verdict.kind === 'proved' || check.verdict.kind === 'unreachable') removed.add(check.key);
      if (check.verdict.kind === 'split') splitKeys.add(check.key);
    }
  const inputs = new Map(program.inputs.map((i) => [i.name, i.value]));
  const lengths: Record<string, number> = {};
  const bases: Record<string, number> = {};
  const memory: number[] = [];
  const scalars: Record<string, number> = {};
  const vars = new Map<number, number>();
  const inMain = new Map<number, boolean>();
  const mainSoFar = new Map<number, number>();
  const stats = program.loops.map(emptyStats);
  const result: BoundsRun = { kind, stop: { kind: 'done' }, memory: { arrays: {}, scalars: {} }, lengths, checks: 0, computations: 0, rounds: 0, main: 0, steps: 0, loops: stats };

  const refValue = (ref: Ref) =>
    ref.kind === 'input' ? inputs.get(ref.name)! : ref.kind === 'length' ? lengths[ref.array] : vars.get(ref.loop)!;
  const boundValue = (bound: Bound) => (bound.ref ? refValue(bound.ref) : 0) + bound.offset;
  const nodeValue = (node: string) => {
    const [tag, rest] = [node.slice(0, node.indexOf(':')), node.slice(node.indexOf(':') + 1)];
    return tag === 'in' ? inputs.get(rest)! : tag === 'len' ? lengths[rest] : vars.get(Number(rest))!;
  };
  const varsText = (loop: number) => {
    const parts: string[] = [];
    for (let l: BLoop | undefined = program.loops[loop - 1]; l; l = l.parent ? program.loops[l.parent - 1] : undefined)
      parts.unshift(`${l.variable} = ${vars.get(l.id)}`);
    return parts.join(', ');
  };

  const evaluate = (expr: Expr, index = 0): number => {
    switch (expr.kind) {
      case 'num':
        return expr.value;
      case 'index':
        return index;
      case 'ref':
        return refValue(expr.ref);
      case 'scalar':
        return scalars[expr.name];
      case 'load':
        return memory[locate(program.accesses[expr.access - 1], evaluate(program.accesses[expr.access - 1].index))];
      case 'neg':
        return -evaluate(expr.operand, index) | 0;
      case 'binary':
        return apply(expr.op, evaluate(expr.left, index), evaluate(expr.right, index));
    }
  };

  const locate = (access: Access, index: number): number => {
    const length = lengths[access.array];
    const loopStats = stats[access.loop - 1];
    for (const half of ['lower', 'upper'] as Half[]) {
      const key = `${access.id}${half}`;
      if (kind === 'unchecked' || (kind !== 'checked' && removed.has(key))) continue;
      if (kind === 'split' && splitKeys.has(key) && inMain.get(access.loop)) continue;
      result.checks++;
      loopStats.checks++;
      if (half === 'lower' ? index < 0 : index >= length) {
        if (kind === 'split' && splitKeys.has(key)) loopStats.stoppedAfterMain = mainSoFar.get(access.loop) ?? 0;
        throw new Halt({ kind: 'error', line: access.line, text: access.text, index, length, vars: varsText(access.loop) });
      }
    }
    const address = bases[access.array] + index;
    if (kind === 'unchecked') {
      if (address < 0 || address >= memory.length)
        throw new Halt({ kind: 'crash', line: access.line, text: access.text, address, size: memory.length, vars: varsText(access.loop) });
    } else if (index < 0 || index >= length) throw new Error(`unchecked out-of-range access ${access.text} (${kind})`);
    return address;
  };

  const tick = () => {
    if (++result.steps > BOUNDS_LIMITS.steps) throw new Halt({ kind: 'limit' });
  };
  const execute = (statement: Statement) => {
    if (statement.kind === 'loop') return runLoop(program.loops[statement.loop - 1]);
    tick();
    const { target } = statement;
    if (target.kind === 'array') {
      const access = program.accesses[target.access - 1];
      const index = evaluate(access.index);
      const value = evaluate(statement.value);
      memory[locate(access, index)] = value;
      return;
    }
    const value = evaluate(statement.value);
    const old = scalars[target.name];
    scalars[target.name] =
      statement.op === '=' ? value : apply(statement.op === '+=' ? '+' : statement.op === '-=' ? '-' : '*', old, value);
  };

  const runLoop = (loop: BLoop) => {
    const info = infos[loop.id - 1];
    const own = stats[loop.id - 1];
    const first = boundValue(loop.init);
    const limit = boundValue(loop.limit);
    const test = (v: number) => (loop.cond === '<' ? v < limit : loop.cond === '<=' ? v <= limit : loop.cond === '>' ? v > limit : v >= limit);
    own.entries++;
    let range: [number, number] | undefined;
    if (kind === 'split' && info.split.length && test(first)) {
      let lo = -Infinity;
      let hi = Infinity;
      for (const check of info.split) {
        const verdict = check.verdict as Extract<Verdict, { kind: 'split' }>;
        let rest = 0;
        for (const [node, k] of verdict.rest.terms) rest += k * nodeValue(node);
        if (verdict.coef === 1) hi = Math.min(hi, verdict.bound - rest);
        else if (verdict.coef === -1) lo = Math.max(lo, rest - verdict.bound);
        else if (rest > verdict.bound) lo = Infinity;
      }
      own.computations += info.split.length;
      result.computations += info.split.length;
      range = [lo, hi];
    }
    mainSoFar.set(loop.id, 0);
    for (let v = first; test(v); v += loop.step) {
      tick();
      own.rounds++;
      result.rounds++;
      vars.set(loop.id, v);
      if (range) {
        const inside = v >= range[0] && v <= range[1];
        inMain.set(loop.id, inside);
        if (inside) {
          own.main++;
          result.main++;
          mainSoFar.set(loop.id, mainSoFar.get(loop.id)! + 1);
        } else if (loop.step === 1 ? v < range[0] : v > range[1]) own.pre++;
        else own.post++;
      } else inMain.set(loop.id, false);
      for (const statement of loop.body) execute(statement);
    }
    vars.delete(loop.id);
    inMain.delete(loop.id);
  };

  try {
    let cells = 0;
    for (const array of program.arrays) {
      const length = boundValue(array.length);
      if (length < 0 || length > BOUNDS_LIMITS.length) throw new Halt({ kind: 'length', line: array.line, name: array.name, length });
      cells += length;
      if (cells > BOUNDS_LIMITS.cells) throw new Halt({ kind: 'cells', line: array.line, cells });
      lengths[array.name] = length;
      bases[array.name] = memory.length;
      for (let k = 0; k < length; k++) memory.push(evaluate(array.init, k));
    }
    for (const scalar of program.scalars) scalars[scalar.name] = evaluate(scalar.init);
    for (const id of program.top) runLoop(program.loops[id - 1]);
  } catch (error) {
    if (!(error instanceof Halt)) throw error;
    result.stop = error.stop;
  }
  for (const name of Object.keys(lengths)) result.memory.arrays[name] = memory.slice(bases[name], bases[name] + lengths[name]);
  result.memory.scalars = { ...scalars };
  return result;
}

/* --------------------------------------------------------------- messages */

export function stopText(stop: StopState): string {
  switch (stop.kind) {
    case 'done':
      return T('正常结束');
    case 'limit':
      return T('执行到 {#0} 步（每轮循环、每条赋值各算一步）还没结束，停了下来', BOUNDS_LIMITS.steps);
    case 'error':
      return stop.length
        ? T('第 {#0} 行 {#1} 越界：下标 {#2}，长度 {#3}（{#4}）', stop.line, stop.text, stop.index, stop.length, stop.vars)
        : T('第 {#0} 行 {#1} 越界：下标 {#2}，数组一个元素也没有（{#3}）', stop.line, stop.text, stop.index, stop.vars);
    case 'crash':
      return T('第 {#0} 行 {#1} 访问第 {#2} 格，越出了整块内存（共 {#3} 格），程序崩溃（{#4}）', stop.line, stop.text, stop.address, stop.size, stop.vars);
    case 'length':
      return T('第 {#0} 行 {#1} 的长度是 {#2}，不在 0–{#3} 之间', stop.line, stop.name, stop.length, BOUNDS_LIMITS.length);
    case 'cells':
      return T('第 {#0} 行声明以后数组一共 {#1} 个元素，超过了 {#2}', stop.line, stop.cells, BOUNDS_LIMITS.cells);
  }
}

const sameStop = (a: StopState, b: StopState) => stopText(a) === stopText(b);

function memoryDifference(expected: Memory, actual: Memory): string | undefined {
  for (const [name, values] of Object.entries(expected.arrays)) {
    const index = values.findIndex((value, k) => actual.arrays[name]?.[k] !== value);
    if (index >= 0) return T('{#0}[{#1}] 是 {#2}，每次都检查时是 {#3}', name, index, actual.arrays[name]?.[index], values[index]);
  }
  for (const [name, value] of Object.entries(expected.scalars))
    if (actual.scalars[name] !== value) return T('{#0} 是 {#1}，每次都检查时是 {#2}', name, actual.scalars[name], value);
  return undefined;
}

/** The stop state first, then the first array element or scalar that differs. */
export function firstDifference(expected: BoundsRun, actual: BoundsRun): string | undefined {
  const parts: string[] = [];
  if (!sameStop(expected.stop, actual.stop))
    parts.push(T('停在“{#0}”，每次都检查时停在“{#1}”', stopText(actual.stop), stopText(expected.stop)));
  const memory = memoryDifference(expected.memory, actual.memory);
  if (memory) parts.push(memory);
  return parts.length ? parts.join(T('；')) : undefined;
}

export const verdictName = (verdict: Verdict) =>
  verdict.kind === 'proved' || verdict.kind === 'unreachable' ? T('证明成立，去掉') : verdict.kind === 'split' ? T('交给拆分循环') : T('保留');

function checksMessage(info: LoopInfo): string {
  const { loop } = info;
  const parts = [
    T('循环 {#0}（第 {#1} 行）：{#2}。', loop.id, loop.line, loop.header),
    loop.depth > 1
      ? T('从数组声明和各层循环头能得到 {#0} 条已知的不等式，见下表。', info.facts.length)
      : T('从数组声明和循环头能得到 {#0} 条已知的不等式，见下表。', info.facts.length),
  ];
  if (info.infeasible) parts.push(T('这些不等式互相矛盾：循环体一次也不会执行，里面的检查都可以去掉。'));
  const accesses = new Set(info.checks.map((c) => c.access.id)).size;
  if (!accesses) parts.push(T('这一层没有直接读写数组。'));
  else {
    const proved = info.checks.filter((c) => c.verdict.kind === 'proved' || c.verdict.kind === 'unreachable').length;
    const kept = info.checks.filter((c) => c.verdict.kind === 'kept').length;
    parts.push(
      T('这一层直接读写数组 {#0} 处，每处两个检查，共 {#1} 个：证明成立 {#2} 个，交给拆分循环 {#3} 个，只能保留 {#4} 个。', accesses, info.checks.length, proved, info.split.length, kept),
    );
  }
  return sentences(parts);
}

function runMessage(analysis: Pick<BoundsAnalysis, 'runs'>, info: LoopInfo): string {
  const index = info.loop.id - 1;
  const checked = analysis.runs.checked.loops[index];
  const proved = analysis.runs.proved.loops[index];
  const split = analysis.runs.split.loops[index];
  if (!checked.entries) return T('这次运行没有进入这个循环。');
  const parts = [
    T('这个循环进入 {#0} 次，一共执行 {#1} 轮。', checked.entries, checked.rounds),
    info.checks.length
      ? T('这一层的边界检查：每次都检查 {#0} 次，只靠证明 {#1} 次，证明 + 拆分循环 {#2} 次。', checked.checks, proved.checks, split.checks)
      : T('这一层没有边界检查。'),
  ];
  if (info.split.length) {
    parts.push(
      T('拆分循环：每次进入先算出主体的范围（一共 {#0} 次计算），主体 {#1} 轮不做交给拆分的检查，前段 {#2} 轮、后段 {#3} 轮照常检查。', split.computations, split.main, split.pre, split.post),
    );
    if (split.stoppedAfterMain !== undefined)
      parts.push(
        split.stoppedAfterMain
          ? T('主体先不检查地执行了 {#0} 轮，接着在带检查的那一段照原样报错。要是在循环前算出会越界就直接报错，这 {#0} 轮的读写都不会发生，结果就和每次都检查不同了。', split.stoppedAfterMain)
          : T('还没进入主体就在带检查的前段照原样报错，和每次都检查停在同一个地方。'),
      );
  }
  return sentences(parts);
}

function completeMessage(analysis: Pick<BoundsAnalysis, 'runs' | 'same' | 'differences'>): string {
  const { runs, same, differences } = analysis;
  return sentences([
    T('边界检查一共执行：每次都检查 {#0} 次，只靠证明 {#1} 次，证明 + 拆分循环 {#2} 次（另有 {#3} 次拆分时的计算）。', runs.checked.checks, runs.proved.checks, runs.split.checks, runs.split.computations),
    T('每次都检查的这一遍：{#0}。', stopText(runs.checked.stop)),
    same.proved && same.split
      ? T('只靠证明、证明 + 拆分循环的结果和停下的位置都与每次都检查完全一样。')
      : T('注意：有做法的结果和每次都检查不同。'),
    same.unchecked ? T('不检查的那一遍结果也一样：这次没有越界。') : T('不检查的那一遍：{#0}。', differences.unchecked!),
  ]);
}

/* --------------------------------------------------------------- entry */

export function analyzeBoundsProgram(source: string): BoundsAnalysis {
  const { inputs } = parseInputs(source);
  const program = parseBoundsProgram(source, inputs);
  const loops = program.loops.map((loop) => analyzeLoop(program, loop));
  const runs = Object.fromEntries(RUN_KINDS.map((kind) => [kind, run(program, loops, kind)])) as Record<RunKind, BoundsRun>;
  const differences = Object.fromEntries(RUN_KINDS.map((kind) => [kind, firstDifference(runs.checked, runs[kind])])) as Record<RunKind, string | undefined>;
  const same = Object.fromEntries(RUN_KINDS.map((kind) => [kind, !differences[kind]])) as Record<RunKind, boolean>;
  const checks = program.accesses.length * 2;
  const frames: BoundsFrame[] = [
    {
      phase: 'setup',
      message: sentences([
        program.inputs.length
          ? T('编译时不知道的输入：{#0}；这一次运行时的值是 {#1}。', program.inputs.map((i) => i.name).join(T('、')), program.inputs.map((i) => `${i.name} = ${i.value}`).join(', '))
          : T('程序没有输入，数组长度和循环的起止都是常数。'),
        T('数组：{#0}；标量：{#1}；循环：{#2}。', program.arrays.length, program.scalars.length, program.loops.length),
        checks
          ? T('程序里读写数组元素的地方有 {#0} 处。每次读写都要检查两件事：下标不小于 0（下界），下标小于数组长度（上界）。下面逐个循环看哪些检查可以去掉。', program.accesses.length)
          : T('程序里没有读写数组元素的地方，也就没有边界检查。'),
        runs.checked.stop.kind === 'length' || runs.checked.stop.kind === 'cells'
          ? T('运行时声明数组就出错了：{#0}。', stopText(runs.checked.stop))
          : '',
      ]),
    },
  ];
  for (const info of loops) {
    frames.push({ phase: 'checks', loop: info.loop.id, message: checksMessage(info) });
    frames.push({ phase: 'run', loop: info.loop.id, message: runMessage({ runs }, info) });
  }
  frames.push({ phase: 'complete', message: completeMessage({ runs, same, differences }) });
  return { source, program, loops, runs, same, differences, frames };
}

export function analyzeBounds(source: string) {
  try {
    return { ok: true as const, analysis: analyzeBoundsProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
