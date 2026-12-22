import { T } from '../i18n';
import { CompileError, type NodeBase } from './model';
import { DIVIDE_BY_ZERO, evaluateBinary } from './operations';

// The coroutine dialect of lab 58. `gen` functions may yield; the statements outside them are the main
// program, which creates coroutines and resumes them with next / send. This file holds the scanner, the
// parser, the checker, the lowering to three-address code and a reference interpreter that walks the
// syntax tree and keeps every coroutine alive with a JavaScript generator, so the state machines of
// coroutine.ts can be checked against something that never saves a variable.

export const CO_LIMITS = {
  source: 2000,
  functions: 6,
  params: 4,
  /** Variables of one function, before temporaries. */
  locals: 16,
  /** Three-address instructions of one function. */
  code: 120,
  /** Three-address instructions one run may execute, not counting what a state machine adds. */
  work: 20_000,
  /** Expression nodes and statements the reference run may evaluate. */
  reference: 200_000,
  coroutines: 120,
  /** Coroutines that resume each other, one inside the other. */
  depth: 30,
  prints: 200,
};

/* ------------------------------------------------------------------ syntax */

export type CoType = 'int' | 'gen';
export type CoExpr = NodeBase &
  (
    | { kind: 'literal'; value: number }
    | { kind: 'name'; name: string }
    | { kind: 'neg'; operand: CoExpr }
    | { kind: 'binary'; operator: string; left: CoExpr; right: CoExpr }
    | { kind: 'create'; name: string; args: CoExpr[] }
    | { kind: 'resume'; gen: CoExpr; sent?: CoExpr }
    | { kind: 'value'; gen: CoExpr }
    | { kind: 'yield'; operand: CoExpr }
  );
export type CoStmt = NodeBase &
  (
    | { kind: 'declare'; type: CoType; name: string; value: CoExpr }
    | { kind: 'assign'; name: string; value: CoExpr }
    | { kind: 'print'; value: CoExpr }
    | { kind: 'discard'; value: CoExpr }
    | { kind: 'return' }
    | { kind: 'block'; body: CoStmt[] }
    | { kind: 'if'; condition: CoExpr; then: CoStmt; otherwise?: CoStmt }
    | { kind: 'while'; condition: CoExpr; body: CoStmt }
  );
interface CoParam extends NodeBase {
  name: string;
  type: CoType;
}
export interface CoFunctionDef extends NodeBase {
  name: string;
  params: CoParam[];
  body: CoStmt[];
}
export interface CoSource {
  functions: CoFunctionDef[];
  main: CoStmt[];
}

type Span = { start: number; end: number };
const fail = (at: Span, message: string): never => {
  throw new CompileError({ stage: 'coroutine', message, start: at.start, end: at.end });
};

/* ----------------------------------------------------------------- scanner */

interface Tok extends Span {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
}
const SYMBOLS = ['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '+', '-', '*', '/', '%', '=', '<', '>', '(', ')', '{', '}', ',', ';'];
const MISSING = new Set(['&&', '||', '++', '--', '+=', '-=', '*=']);
const KEYWORDS = new Set(['int', 'gen', 'if', 'else', 'while', 'return', 'print', 'yield', 'next', 'send', 'value']);

function scan(source: string): Tok[] {
  if (source.length > CO_LIMITS.source) fail({ start: CO_LIMITS.source, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
  const tokens: Tok[] = [];
  let at = 0;
  while (at < source.length) {
    if (/\s/.test(source[at])) {
      at++;
      continue;
    }
    if (source.startsWith('//', at)) {
      while (at < source.length && source[at] !== '\n') at++;
      continue;
    }
    const found = /^(?:[A-Za-z_]\w*|\d+)/.exec(source.slice(at))?.[0] ?? SYMBOLS.find((symbol) => source.startsWith(symbol, at));
    if (!found) return fail({ start: at, end: at + 1 }, T('看不懂字符「{#0}」。', source[at]));
    const token: Tok = { kind: /^\d/.test(found) ? 'number' : /^\w/.test(found) ? 'name' : 'symbol', text: found, start: at, end: at + found.length };
    if (MISSING.has(found)) fail(token, T('本页的协程方言没有 {#0}，请换一种写法。', found));
    if (token.kind === 'number' && /[A-Za-z_]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && !Number.isSafeInteger(Number(found))) fail(token, T('整数字面量超出安全整数范围。'));
    tokens.push(token);
    at = token.end;
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* ------------------------------------------------------------------ parser */

const precedence: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4, '%': 4 };

export function parseCoroutines(source: string): CoSource {
  const tokens = scan(source);
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  /** The gen function being read; undefined in the main program. */
  let inside: string | undefined;
  const functions: CoFunctionDef[] = [];
  const main: CoStmt[] = [];
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const is = (text: string, ahead = 0) => peek(ahead).text === text && peek(ahead).kind !== 'eof';
  const bad = (message: string, at: Span = peek()): never => fail(at, message);
  const take = (expected?: string) => {
    if (expected && !is(expected)) bad(T('期望「{#0}」，实际读到「{#1}」。', expected, peek().text));
    return tokens[cursor++];
  };
  const isName = (ahead = 0) => peek(ahead).kind === 'name' && !KEYWORDS.has(peek(ahead).text);
  const name = () => {
    if (peek().kind === 'name' && KEYWORDS.has(peek().text)) bad(T('{#0} 是关键字，不能当名字。', peek().text));
    if (!isName()) bad(T('这里需要 ASCII 标识符。'));
    return take();
  };
  const node = (start: number) => ({ id: serial++, start, end: tokens[cursor - 1].end });
  function nested<R>(read: () => R): R {
    if (++nesting > 64) bad(T('语法嵌套超过 64 层，请缩小示例。'));
    try {
      return read();
    } finally {
      nesting--;
    }
  }

  function unary(): CoExpr {
    const token = peek();
    if (is('-')) {
      take();
      return { kind: 'neg', operand: nested(unary), ...node(token.start) };
    }
    if (is('yield')) bad(T('yield 写在式子中间时要加括号，例如 total + (yield 1)。'));
    if (token.kind === 'number') {
      take();
      return { kind: 'literal', value: Number(token.text), ...node(token.start) };
    }
    if (is('(')) {
      take();
      const value = nested(() => expression());
      take(')');
      return value;
    }
    if (is('next') || is('send') || is('value')) {
      take();
      take('(');
      const gen = nested(() => expression());
      let sent: CoExpr | undefined;
      if (token.text === 'send') {
        take(',');
        sent = nested(() => expression());
      }
      take(')');
      return token.text === 'value' ? { kind: 'value', gen, ...node(token.start) } : { kind: 'resume', gen, sent, ...node(token.start) };
    }
    if (token.kind === 'name' && isName()) {
      take();
      if (!is('(')) return { kind: 'name', name: token.text, ...node(token.start) };
      take('(');
      const args: CoExpr[] = [];
      while (!is(')')) {
        if (args.length) take(',');
        if (args.length === CO_LIMITS.params) bad(T('一次调用最多写 {#0} 个实参。', CO_LIMITS.params));
        args.push(nested(() => expression()));
      }
      take(')');
      return { kind: 'create', name: token.text, args, ...node(token.start) };
    }
    return bad(T('期望表达式，实际读到「{#0}」。', token.text));
  }
  function expression(min = 0): CoExpr {
    const start = peek().start;
    if (min === 0 && is('yield')) {
      if (!inside) bad(T('yield 只能写在 gen 函数里：主程序不是协程，没有谁来恢复它。'));
      take();
      return { kind: 'yield', operand: nested(() => expression()), ...node(start) };
    }
    let left = unary();
    while ((precedence[peek().text] ?? -1) >= Math.max(1, min)) {
      const operator = take().text;
      const right = nested(() => expression(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function braced(word: string): CoStmt {
    if (!is('{')) bad(T('{#0} 的主体需要花括号。', word));
    return nested(statement);
  }
  function statement(): CoStmt {
    const token = peek();
    if (is('{')) {
      take();
      const body: CoStmt[] = [];
      while (!is('}') && peek().kind !== 'eof') body.push(nested(statement));
      take('}');
      return { kind: 'block', body, ...node(token.start) };
    }
    if (is('if') || is('while')) {
      take();
      take('(');
      const condition = expression();
      take(')');
      const body = braced(token.text);
      if (token.text === 'while') return { kind: 'while', condition, body, ...node(token.start) };
      let otherwise: CoStmt | undefined;
      if (is('else')) {
        take();
        otherwise = braced('else');
      }
      return { kind: 'if', condition, then: body, otherwise, ...node(token.start) };
    }
    if (is('print')) {
      take();
      take('(');
      const value = expression();
      take(')');
      take(';');
      return { kind: 'print', value, ...node(token.start) };
    }
    if (is('return')) {
      if (!inside) bad(T('return 只能写在 gen 函数里。'));
      take();
      if (!is(';')) bad(T('协程用 yield 给出值，return 后面直接写分号，表示到此结束。'));
      take(';');
      return { kind: 'return', ...node(token.start) };
    }
    if (is('int') || is('gen')) {
      const type = take().text as CoType;
      const variable = name();
      if (is('(')) bad(T('gen 函数只能写在最外层，不能写在语句块或者别的函数里。'), variable);
      if (!is('=')) bad(T('声明变量时要写初值，例如 int i = 0;'));
      take('=');
      const value = expression();
      if (is(',')) bad(T('一条声明只写一个变量。'));
      take(';');
      return { kind: 'declare', type, name: variable.text, value, ...node(token.start) };
    }
    if (isName() && is('=', 1)) {
      take();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'assign', name: token.text, value, ...node(token.start) };
    }
    if (isName() || is('yield') || is('next') || is('send') || is('value') || is('(')) {
      const value = expression();
      if (value.kind !== 'yield' && value.kind !== 'resume') bad(T('单独成句的式子只能是 yield、next(…) 或 send(…)。'), value);
      take(';');
      return { kind: 'discard', value, ...node(token.start) };
    }
    return bad(T('这里需要声明、赋值、yield、next、send、print、if、while、return 或语句块。'));
  }

  while (peek().kind !== 'eof') {
    const start = peek().start;
    if ((is('gen') || is('int')) && isName(1) && is('(', 2)) {
      if (is('int')) bad(T('本页只有 gen 函数，没有普通函数。'));
      if (functions.length === CO_LIMITS.functions) bad(T('gen 函数最多写 {#0} 个。', CO_LIMITS.functions));
      take();
      const identifier = name();
      take('(');
      const params: CoParam[] = [];
      while (!is(')')) {
        if (params.length) take(',');
        if (params.length === CO_LIMITS.params) bad(T('每个函数最多 {#0} 个形参。', CO_LIMITS.params));
        const at = peek().start;
        if (!is('int') && !is('gen')) bad(T('形参的类型只能是 int 或 gen。'));
        const type = take().text as CoType;
        params.push({ name: name().text, type, ...node(at) });
      }
      take(')');
      if (!is('{')) bad(T('函数体需要花括号；不支持函数原型。'));
      take('{');
      inside = identifier.text;
      const body: CoStmt[] = [];
      while (!is('}') && peek().kind !== 'eof') body.push(nested(statement));
      take('}');
      inside = undefined;
      functions.push({ name: identifier.text, params, body, ...node(start) });
    } else main.push(statement());
  }
  if (!functions.length) bad(T('至少写一个 gen 函数，例如 gen one() { yield 1; }。'), { start: 0, end: Math.min(1, source.length) });
  if (!main.length) bad(T('还没有主程序：在 gen 函数外面创建协程，再用 next 恢复它。'), { start: source.length, end: source.length });
  return { functions, main };
}

/* ---------------------------------------------------- three-address code */

/** A constant or the name of a register. */
export type CoOperand = number | string;
export type CoOp =
  | { op: 'label'; name: string }
  | { op: 'copy'; to: string; from: CoOperand }
  | { op: 'binary'; to: string; operator: string; a: CoOperand; b: CoOperand }
  | { op: 'create'; to: string; callee: string; args: CoOperand[] }
  | { op: 'resume'; to?: string; gen: string; sent?: CoOperand }
  | { op: 'value'; to: string; gen: string }
  | { op: 'print'; from: CoOperand }
  | { op: 'yield'; id: number; from: CoOperand; to?: string }
  | { op: 'goto'; target: string }
  | { op: 'unless'; from: CoOperand; target: string }
  | { op: 'finish' };
export type CoInstruction = CoOp & Span;
export interface CoFunction {
  name: string;
  params: string[];
  /** Every register in order of appearance: parameters, variables, temporaries. */
  registers: string[];
  temporaries: string[];
  code: CoInstruction[];
  /** Number of `yield`s; suspension points are numbered from 1, 0 is the start. */
  points: number;
}
export interface CoProgram {
  functions: Map<string, CoFunction>;
  main: CoFunction;
}

export function usesOf(inst: CoOp): string[] {
  const operands: (CoOperand | undefined)[] =
    inst.op === 'copy' || inst.op === 'print' || inst.op === 'yield' || inst.op === 'unless' ? [inst.from]
      : inst.op === 'binary' ? [inst.a, inst.b]
        : inst.op === 'create' ? inst.args
          : inst.op === 'resume' ? [inst.gen, inst.sent]
            : inst.op === 'value' ? [inst.gen] : [];
  return [...new Set(operands.filter((operand): operand is string => typeof operand === 'string'))];
}
export const defOf = (inst: CoOp): string | undefined => ('to' in inst ? inst.to : undefined);

export function coText(inst: CoOp): string {
  switch (inst.op) {
    case 'label': return `${inst.name}:`;
    case 'copy': return `${inst.to} = ${inst.from}`;
    case 'binary': return `${inst.to} = ${inst.a} ${inst.operator} ${inst.b}`;
    case 'create': return `${inst.to} = new ${inst.callee}(${inst.args.join(', ')})`;
    case 'resume': {
      const call = inst.sent === undefined ? `next ${inst.gen}` : `send ${inst.gen}, ${inst.sent}`;
      return inst.to ? `${inst.to} = ${call}` : call;
    }
    case 'value': return `${inst.to} = value ${inst.gen}`;
    case 'print': return `print ${inst.from}`;
    case 'yield': return inst.to ? `${inst.to} = yield ${inst.from}` : `yield ${inst.from}`;
    case 'goto': return `goto ${inst.target}`;
    case 'unless': return `if not ${inst.from} goto ${inst.target}`;
    case 'finish': return 'finish';
  }
}

function lowerFunction(source: CoSource, name: string, params: CoParam[], body: CoStmt[], end: Span): CoFunction {
  const code: CoInstruction[] = [];
  const registers: string[] = [];
  const temporaries: string[] = [];
  const scopes: Map<string, { register: string; type: CoType }>[] = [new Map()];
  let labels = 0;
  let points = 0;
  let locals = 0;
  const signature = new Map(source.functions.map((fn) => [fn.name, fn]));
  const emit = (at: Span, op: CoOp) => {
    if (code.length === CO_LIMITS.code) fail(at, T('一个函数的中间代码最多 {#0} 条，请缩小示例。', CO_LIMITS.code));
    code.push({ ...op, start: at.start, end: at.end });
  };
  const label = () => `L${++labels}`;
  const temporary = () => {
    const register = `t${temporaries.length + 1}`;
    temporaries.push(register);
    registers.push(register);
    return register;
  };
  const declare = (at: Span, variable: string, type: CoType) => {
    const scope = scopes.at(-1)!;
    if (scope.has(variable)) fail(at, T('同一作用域内重复声明 {#0}。', variable));
    if (++locals > CO_LIMITS.locals) fail(at, T('一个函数里最多声明 {#0} 个变量（含形参）。', CO_LIMITS.locals));
    // `t1` is a temporary, and a second `i` in another block is another register.
    let register = /^t\d+$/.test(variable) ? `${variable}_` : variable;
    for (let copy = 2; registers.includes(register); copy++) register = `${variable}.${copy}`;
    registers.push(register);
    scope.set(variable, { register, type });
    return register;
  };
  const lookup = (at: Span, variable: string) => {
    for (let level = scopes.length - 1; level >= 0; level--) {
      const found = scopes[level].get(variable);
      if (found) return found;
    }
    return fail(at, T('变量 {#0} 没有在这个函数里声明；gen 函数读不到主程序的变量。', variable));
  };
  const expect = (at: Span, actual: CoType, expected: CoType) => {
    if (actual === expected) return;
    fail(at, expected === 'gen' ? T('这里需要一个协程，例如 range(1, 4) 或者 gen 变量。') : T('这里需要整数，得到的是协程。用 value(…) 取它给出的值。'));
  };

  /** Lowers an expression; the result lands in `into` when given. */
  function lower(node: CoExpr, into?: string): { operand: CoOperand; type: CoType } {
    switch (node.kind) {
      case 'literal':
        if (into) emit(node, { op: 'copy', to: into, from: node.value });
        return { operand: into ?? node.value, type: 'int' };
      case 'name': {
        const { register, type } = lookup(node, node.name);
        if (into) emit(node, { op: 'copy', to: into, from: register });
        return { operand: into ?? register, type };
      }
      case 'neg': {
        if (node.operand.kind === 'literal') {
          const value = node.operand.value === 0 ? 0 : -node.operand.value;
          if (into) emit(node, { op: 'copy', to: into, from: value });
          return { operand: into ?? value, type: 'int' };
        }
        const operand = integer(node.operand);
        const to = into ?? temporary();
        emit(node, { op: 'binary', to, operator: '-', a: 0, b: operand });
        return { operand: to, type: 'int' };
      }
      case 'binary': {
        const a = integer(node.left);
        const b = integer(node.right);
        const to = into ?? temporary();
        emit(node, { op: 'binary', to, operator: node.operator, a, b });
        return { operand: to, type: 'int' };
      }
      case 'create': {
        const callee = signature.get(node.name);
        if (!callee) return fail(node, T('没有叫 {#0} 的 gen 函数。', node.name));
        if (callee.params.length !== node.args.length) fail(node, T('{#0} 需要 {#1} 个实参，这里写了 {#2} 个。', node.name, callee.params.length, node.args.length));
        const args = node.args.map((arg, index) => {
          const value = lower(arg);
          expect(arg, value.type, callee.params[index].type);
          return value.operand;
        });
        const to = into ?? temporary();
        emit(node, { op: 'create', to, callee: node.name, args });
        return { operand: to, type: 'gen' };
      }
      case 'resume': {
        const gen = coroutine(node.gen);
        const sent = node.sent && integer(node.sent);
        const to = into ?? temporary();
        emit(node, { op: 'resume', to, gen, sent });
        return { operand: to, type: 'int' };
      }
      case 'value': {
        const gen = coroutine(node.gen);
        const to = into ?? temporary();
        emit(node, { op: 'value', to, gen });
        return { operand: to, type: 'int' };
      }
      case 'yield': {
        const from = integer(node.operand);
        const to = into ?? temporary();
        emit(node, { op: 'yield', id: ++points, from, to });
        return { operand: to, type: 'int' };
      }
    }
  }
  function integer(node: CoExpr): CoOperand {
    const { operand, type } = lower(node);
    expect(node, type, 'int');
    return operand;
  }
  function coroutine(node: CoExpr): string {
    const { operand, type } = lower(node);
    expect(node, type, 'gen');
    return operand as string;
  }
  function statement(node: CoStmt): void {
    switch (node.kind) {
      case 'block':
        scopes.push(new Map());
        node.body.forEach(statement);
        scopes.pop();
        break;
      case 'declare': {
        // The initial value cannot see the new name, so it is lowered first; the register is reserved after.
        const mark = code.length;
        const value = lower(node.value, '\0');
        expect(node.value, value.type, node.type);
        const register = declare(node, node.name, node.type);
        for (let index = mark; index < code.length; index++) {
          const inst = code[index];
          if (defOf(inst) === '\0') (inst as { to: string }).to = register;
        }
        break;
      }
      case 'assign': {
        const { register, type } = lookup(node, node.name);
        expect(node.value, lower(node.value, register).type, type);
        break;
      }
      case 'print':
        emit(node, { op: 'print', from: integer(node.value) });
        break;
      case 'discard':
        // Nobody reads the result, so it gets no register at all.
        if (node.value.kind === 'yield') emit(node, { op: 'yield', from: integer(node.value.operand), id: ++points });
        else if (node.value.kind === 'resume') {
          const gen = coroutine(node.value.gen);
          emit(node, { op: 'resume', gen, sent: node.value.sent && integer(node.value.sent) });
        }
        break;
      case 'return':
        emit(node, { op: 'finish' });
        break;
      case 'if': {
        const otherwise = label();
        emit(node.condition, { op: 'unless', from: integer(node.condition), target: otherwise });
        statement(node.then);
        if (node.otherwise) {
          const done = label();
          emit(node, { op: 'goto', target: done });
          emit(node, { op: 'label', name: otherwise });
          statement(node.otherwise);
          emit(node, { op: 'label', name: done });
        } else emit(node, { op: 'label', name: otherwise });
        break;
      }
      case 'while': {
        const head = label();
        const done = label();
        emit(node, { op: 'label', name: head });
        emit(node.condition, { op: 'unless', from: integer(node.condition), target: done });
        statement(node.body);
        emit(node, { op: 'goto', target: head });
        emit(node, { op: 'label', name: done });
        break;
      }
    }
  }
  const parameters = params.map((param) => declare(param, param.name, param.type));
  body.forEach(statement);
  emit(end, { op: 'finish' });
  return { name, params: parameters, registers, temporaries, code, points };
}

export const CO_MAIN = 'main';
export function lowerCoroutines(source: CoSource): CoProgram {
  const functions = new Map<string, CoFunction>();
  for (const fn of source.functions) {
    if (functions.has(fn.name) || fn.name === CO_MAIN) fail(fn, fn.name === CO_MAIN ? T('main 是主程序的名字，请换一个。') : T('函数 {#0} 重复定义；不支持重载。', fn.name));
    functions.set(fn.name, lowerFunction(source, fn.name, fn.params, fn.body, { start: fn.end - 1, end: fn.end }));
    if (!functions.get(fn.name)!.points) fail(fn, T('gen 函数 {#0} 里没有 yield，不需要做成协程。', fn.name));
  }
  const last = source.main.at(-1)!.end;
  return { functions, main: lowerFunction(source, CO_MAIN, [], source.main, { start: last, end: last }) };
}

/* ------------------------------------------------------------ evaluation */

/** Raised by both machines when the program itself goes wrong. */
export class CoStop extends Error {
  constructor(message: string, readonly at: Span, readonly limit = false) {
    super(message);
  }
}
export function coArithmetic(operator: string, a: number, b: number): number {
  if (operator === '%') {
    if (b === 0) throw new Error(DIVIDE_BY_ZERO);
    const rest = a % b;
    return rest === 0 ? 0 : rest;
  }
  return Number(evaluateBinary(operator, a, b));
}
export const NO_VALUE = () => T('这个协程现在没有值：还没恢复过，或者已经结束了。');
export const TOO_MANY = () => T('一次运行最多创建 {#0} 个协程。', CO_LIMITS.coroutines);
export const TOO_DEEP = () => T('协程一个恢复一个，超过了 {#0} 层。', CO_LIMITS.depth);
export const TOO_LONG = () => T('执行的指令超过 {#0} 条，已停止。检查循环能不能结束。', CO_LIMITS.work);
export const TOO_MUCH_OUTPUT = () => T('输出超过 {#0} 项，已停止。', CO_LIMITS.prints);

export interface CoOutcome {
  output: number[];
  error?: string;
  /** The run hit a limit of this page, not a mistake of the program. */
  limited?: boolean;
}

/** Walks the syntax tree. Every coroutine is a JavaScript generator, so no variable is ever moved. */
export function runReference(source: CoSource): CoOutcome & { resumes: number; created: number } {
  interface Co {
    body: Generator<number, void, number>;
    started: boolean;
    done: boolean;
    value?: number;
  }
  type Cell = { value: number | Co };
  const output: number[] = [];
  const functions = new Map(source.functions.map((fn) => [fn.name, fn]));
  let work = 0;
  let created = 0;
  let resumes = 0;
  let depth = 0;
  const tick = (at: Span) => {
    if (++work > CO_LIMITS.reference) throw new CoStop(TOO_LONG(), at, true);
  };
  const find = (scopes: Map<string, Cell>[], name: string) => {
    for (let level = scopes.length - 1; ; level--) {
      const cell = scopes[level].get(name);
      if (cell) return cell;
    }
  };
  function resume(at: Span, co: Co, sent: number): number {
    resumes++;
    if (co.done) return 0;
    if (++depth > CO_LIMITS.depth) throw new CoStop(TOO_DEEP(), at, true);
    const next = co.started ? co.body.next(sent) : co.body.next(0);
    depth--;
    co.started = true;
    co.done = !!next.done;
    co.value = next.done ? undefined : (next.value as number);
    return next.done ? 0 : 1;
  }
  function* evaluate(node: CoExpr, scopes: Map<string, Cell>[]): Generator<number, number | Co, number> {
    tick(node);
    switch (node.kind) {
      case 'literal': return node.value;
      case 'name': return find(scopes, node.name).value;
      case 'neg': {
        const value = (yield* evaluate(node.operand, scopes)) as number;
        return value === 0 ? 0 : -value;
      }
      case 'binary': {
        const a = (yield* evaluate(node.left, scopes)) as number;
        const b = (yield* evaluate(node.right, scopes)) as number;
        try {
          return coArithmetic(node.operator, a, b);
        } catch (error) {
          throw new CoStop((error as Error).message, node);
        }
      }
      case 'create': {
        const fn = functions.get(node.name)!;
        const scope = new Map<string, Cell>();
        for (const [index, arg] of node.args.entries()) scope.set(fn.params[index].name, { value: yield* evaluate(arg, scopes) });
        if (++created > CO_LIMITS.coroutines) throw new CoStop(TOO_MANY(), node, true);
        return { body: run(fn.body, [scope]), started: false, done: false };
      }
      case 'resume': {
        const co = (yield* evaluate(node.gen, scopes)) as Co;
        const sent = node.sent ? ((yield* evaluate(node.sent, scopes)) as number) : 0;
        return resume(node, co, sent);
      }
      case 'value': {
        const co = (yield* evaluate(node.gen, scopes)) as Co;
        if (co.value === undefined) throw new CoStop(NO_VALUE(), node);
        return co.value;
      }
      case 'yield':
        return yield (yield* evaluate(node.operand, scopes)) as number;
    }
  }
  const RETURN = Symbol('return');
  function* execute(node: CoStmt, scopes: Map<string, Cell>[]): Generator<number, typeof RETURN | undefined, number> {
    tick(node);
    switch (node.kind) {
      case 'declare':
        scopes.at(-1)!.set(node.name, { value: yield* evaluate(node.value, scopes) });
        return;
      case 'assign':
        find(scopes, node.name).value = yield* evaluate(node.value, scopes);
        return;
      case 'print':
        if (output.push((yield* evaluate(node.value, scopes)) as number) > CO_LIMITS.prints) {
          output.pop();
          throw new CoStop(TOO_MUCH_OUTPUT(), node, true);
        }
        return;
      case 'discard':
        yield* evaluate(node.value, scopes);
        return;
      case 'return': return RETURN;
      case 'block':
        scopes = [...scopes, new Map<string, Cell>()];
        for (const item of node.body) if ((yield* execute(item, scopes)) === RETURN) return RETURN;
        return;
      case 'if':
        if (yield* evaluate(node.condition, scopes)) return yield* execute(node.then, scopes);
        return node.otherwise ? yield* execute(node.otherwise, scopes) : undefined;
      case 'while':
        while (yield* evaluate(node.condition, scopes)) if ((yield* execute(node.body, scopes)) === RETURN) return RETURN;
        return;
    }
  }
  function* run(body: CoStmt[], scopes: Map<string, Cell>[]): Generator<number, void, number> {
    for (const node of body) if ((yield* execute(node, scopes)) === RETURN) return;
  }
  try {
    run(source.main, [new Map()]).next();
    return { output, resumes, created };
  } catch (error) {
    if (error instanceof CoStop) return { output, error: error.message, limited: error.limit || undefined, resumes, created };
    throw error;
  }
}
