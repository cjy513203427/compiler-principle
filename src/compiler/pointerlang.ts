import { T } from '../i18n';
import { evaluateBinary } from './operations';
import { CompileError, type NodeBase } from './model';

// The pointer dialect of lab 47: C-like programs with int variables, int arrays, int * and int **.
// Only global variables live in memory and have an address; parameters and locals are registers, so
// there are no dangling pointers. This file holds the scanner, the parser, the checker and a reference
// interpreter that walks the syntax tree and reads memory every time. It also notes which variables
// each dereference really reached, so every points-to analysis can be checked against it.

export const MAX_SOURCE = 2000;
export const MAX_GLOBALS = 12;
export const MAX_ELEMENTS = 64;
export const MAX_FUNCTIONS = 8;
export const MAX_PARAMS = 4;
export const MAX_LOCALS = 16;
/** Expression nodes plus statements the reference run may evaluate. */
export const RUN_WORK = 100_000;
export const RUN_DEPTH = 64;

/* ------------------------------------------------------------------ syntax */

/** A type a variable can have: the number of stars. */
export type Stars = 0 | 1 | 2;
export type PExpr = NodeBase &
  (
    | { kind: 'literal'; value: number }
    | { kind: 'null' }
    | { kind: 'name'; name: string }
    | { kind: 'index'; name: string; index: PExpr }
    | { kind: 'addr'; name: string; index?: PExpr }
    | { kind: 'deref'; operand: PExpr }
    | { kind: 'call'; name: string; args: PExpr[] }
    | { kind: 'binary'; operator: string; left: PExpr; right: PExpr }
    | { kind: 'neg'; operand: PExpr }
  );
export type PTarget = Extract<PExpr, { kind: 'name' | 'index' | 'deref' }>;
export type PStmt = NodeBase &
  (
    | { kind: 'declare'; type: Stars; name: string; value: PExpr }
    | { kind: 'assign'; target: PTarget; value: PExpr }
    | { kind: 'print'; value: PExpr }
    | { kind: 'return'; value?: PExpr }
    | { kind: 'discard'; value: PExpr }
    | { kind: 'block'; body: PStmt[] }
    | { kind: 'if'; condition: PExpr; then: PStmt; otherwise?: PStmt }
    | { kind: 'while'; condition: PExpr; body: PStmt }
  );
interface Param extends NodeBase {
  name: string;
  type: Stars;
}
interface FunctionDef extends NodeBase {
  name: string;
  returns: Stars | 'void';
  params: Param[];
  body: PStmt[];
  head: { start: number; end: number };
}
interface GlobalDef extends NodeBase {
  name: string;
  type: Stars;
  /** Number of elements, for an array. */
  length?: number;
  init: PExpr[];
}

const fail = (at: { start: number; end: number }, message: string): never => {
  throw new CompileError({ stage: 'alias', message, start: at.start, end: at.end });
};

/* ----------------------------------------------------------------- scanner */

interface Tok {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
  start: number;
  end: number;
}
const SYMBOLS = ['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '+', '-', '*', '/', '&', '=', '<', '>', '(', ')', '[', ']', '{', '}', ',', ';'];
const MISSING = new Set(['&&', '||', '++', '--', '+=', '-=', '*=']);
const KEYWORDS = new Set(['int', 'void', 'null', 'if', 'else', 'while', 'return', 'print']);

function scan(source: string): Tok[] {
  if (source.length > MAX_SOURCE) fail({ start: MAX_SOURCE, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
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
    if (MISSING.has(found)) fail(token, T('本页的指针方言没有 {#0}，请换一种写法。', found));
    if (token.kind === 'number' && /[A-Za-z_]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && !Number.isSafeInteger(Number(found))) fail(token, T('整数字面量超出安全整数范围。'));
    tokens.push(token);
    at = token.end;
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* ------------------------------------------------------------------ parser */

const precedence: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4 };

export interface PointerSource {
  globals: GlobalDef[];
  functions: FunctionDef[];
}

export function parsePointers(source: string): PointerSource {
  const tokens = scan(source);
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  const globals: GlobalDef[] = [];
  const functions: FunctionDef[] = [];
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const is = (text: string, ahead = 0) => peek(ahead).text === text && peek(ahead).kind !== 'eof';
  const bad = (message: string, at: { start: number; end: number } = peek()): never => fail(at, message);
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
  const type = (): Stars => {
    take('int');
    let stars = 0;
    while (is('*')) {
      const star = take();
      if (++stars > 2) bad(T('本页最多写两个星号：int、int * 和 int **。'), star);
    }
    return stars as Stars;
  };

  function unary(): PExpr {
    const token = peek();
    if (is('-') || is('*')) {
      take();
      const operand = nested(unary);
      return token.text === '-' ? { kind: 'neg', operand, ...node(token.start) } : { kind: 'deref', operand, ...node(token.start) };
    }
    if (is('&')) {
      take();
      const variable = name();
      if (is('(')) bad(T('& 后面写变量名或数组元素，例如 &x、&a[2]。'), variable);
      const index = is('[') ? subscript() : undefined;
      return { kind: 'addr', name: variable.text, index, ...node(token.start) };
    }
    if (token.kind === 'number') {
      take();
      return { kind: 'literal', value: Number(token.text), ...node(token.start) };
    }
    if (is('null')) {
      take();
      return { kind: 'null', ...node(token.start) };
    }
    if (is('(')) {
      take();
      const value = nested(() => expression());
      take(')');
      return value;
    }
    if (token.kind === 'name' && isName()) {
      take();
      if (is('[')) return { kind: 'index', name: token.text, index: subscript(), ...node(token.start) };
      if (!is('(')) return { kind: 'name', name: token.text, ...node(token.start) };
      take('(');
      const args: PExpr[] = [];
      while (!is(')')) {
        if (args.length) take(',');
        if (args.length === MAX_PARAMS) bad(T('一次调用最多写 {#0} 个实参。', MAX_PARAMS));
        args.push(nested(() => expression()));
      }
      take(')');
      return { kind: 'call', name: token.text, args, ...node(token.start) };
    }
    return bad(T('期望表达式，实际读到「{#0}」。', token.text));
  }
  function subscript(): PExpr {
    take('[');
    const index = nested(() => expression());
    take(']');
    return index;
  }
  function expression(min = 1): PExpr {
    let left = unary();
    while ((precedence[peek().text] ?? 0) >= min) {
      const operator = take().text;
      const right = nested(() => expression(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function braced(word: string): PStmt {
    if (!is('{')) bad(T('{#0} 的主体需要花括号。', word));
    return nested(statement);
  }
  function statement(): PStmt {
    const token = peek();
    if (is('{')) {
      take();
      const body: PStmt[] = [];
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
      let otherwise: PStmt | undefined;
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
      take();
      const value = is(';') ? undefined : expression();
      take(';');
      return { kind: 'return', value, ...node(token.start) };
    }
    if (is('int')) {
      const declared = type();
      const variable = name();
      if (is('[')) bad(T('数组只能声明成全局变量。'));
      if (!is('=')) bad(T('声明局部变量时要写初值，例如 int i = 0;'));
      take('=');
      const value = expression();
      if (is(',')) bad(T('一条声明只写一个变量。'));
      take(';');
      return { kind: 'declare', type: declared, name: variable.text, value, ...node(token.start) };
    }
    if (is('*') || is('(') || isName()) {
      // `*p = …` starts like an expression, so read one and see what follows.
      const value = unary();
      if (is('=')) {
        if (value.kind !== 'name' && value.kind !== 'index' && value.kind !== 'deref') return bad(T('等号左边只能是变量、数组元素或 *指针。'), value);
        take('=');
        const stored = expression();
        take(';');
        return { kind: 'assign', target: value, value: stored, ...node(token.start) };
      }
      if (value.kind !== 'call') bad(T('独立表达式语句必须是函数调用。'), value);
      take(';');
      return { kind: 'discard', value, ...node(token.start) };
    }
    return bad(T('这里需要声明、赋值、调用、return、print、if、while 或语句块。'));
  }
  function constant(): PExpr {
    const value = unary();
    const plain = value.kind === 'literal' || value.kind === 'null' || (value.kind === 'neg' && value.operand.kind === 'literal');
    if (!plain && !(value.kind === 'addr' && (!value.index || value.index.kind === 'literal')))
      bad(T('全局变量的初值只能是整数、null 或一个固定的地址，例如 &x、&a[2]。'), value);
    return value;
  }

  while (peek().kind !== 'eof') {
    const start = peek().start;
    if (!is('int') && !is('void')) bad(T('顶层只能写全局变量和函数定义；程序从 main 开始执行。'));
    const returns = is('void') ? (take(), 'void' as const) : type();
    const identifier = name();
    if (is('(')) {
      if (functions.length === MAX_FUNCTIONS) bad(T('最多定义 {#0} 个函数（含 main）。', MAX_FUNCTIONS));
      take('(');
      const params: Param[] = [];
      while (!is(')')) {
        if (params.length) take(',');
        if (params.length === MAX_PARAMS) bad(T('每个函数最多 {#0} 个形参。', MAX_PARAMS));
        const at = peek().start;
        const declared = type();
        params.push({ name: name().text, type: declared, ...node(at) });
      }
      take(')');
      if (!is('{')) bad(T('函数体需要花括号；不支持函数原型。'));
      take('{');
      const body: PStmt[] = [];
      while (!is('}') && peek().kind !== 'eof') body.push(nested(statement));
      take('}');
      functions.push({ name: identifier.text, returns, params, body, head: { start: identifier.start, end: identifier.end }, ...node(start) });
      continue;
    }
    if (returns === 'void') return bad(T('void 只能用作函数的返回类型。'), identifier);
    if (globals.length === MAX_GLOBALS) bad(T('全局变量最多 {#0} 个。', MAX_GLOBALS), identifier);
    let length: number | undefined;
    const init: PExpr[] = [];
    if (is('[')) {
      if (returns !== 0) bad(T('数组的元素只能是 int。'), identifier);
      take('[');
      const size = peek();
      if (size.kind !== 'number' || Number(size.text) < 1 || Number(size.text) > MAX_ELEMENTS) bad(T('数组长度要写成 1–{#0} 的整数。', MAX_ELEMENTS));
      length = Number(take().text);
      take(']');
      if (is('=')) {
        take();
        take('{');
        while (!is('}')) {
          if (init.length) take(',');
          const value = constant();
          if (value.kind !== 'literal' && value.kind !== 'neg') bad(T('数组元素的初值只能是整数。'), value);
          if (init.length === length) bad(T('初值比数组的长度还多。'), value);
          init.push(value);
        }
        take('}');
      }
    } else {
      if (!is('=')) bad(T('声明全局变量时要写初值，例如 int x = 0;'));
      take('=');
      init.push(constant());
    }
    if (is(',')) bad(T('一条声明只写一个变量。'));
    take(';');
    globals.push({ name: identifier.text, type: returns, length, init, ...node(start) });
  }
  return { globals, functions };
}

/* ---------------------------------------------------------------- checking */

export interface GlobalInfo {
  id: number;
  name: string;
  type: Stars;
  length?: number;
  line: number;
  initial: Cell[];
  /** `&x` or `&a[…]` is written somewhere, in a function or an initial value. */
  taken: boolean;
}
export interface VarInfo {
  name: string;
  type: Stars;
  /** Parameters first, then locals. */
  slot: number;
}
export interface FunctionInfo {
  id: number;
  name: string;
  returns: Stars | 'void';
  params: VarInfo[];
  variables: VarInfo[];
  def: FunctionDef;
}
/** What an expression can be; `null` fits every pointer type. */
type PType = Stars | 'bool' | 'null' | 'void';
export interface PointerProgram {
  source: string;
  globals: GlobalInfo[];
  functions: FunctionInfo[];
  main: number;
  /** Names, array accesses, address-of expressions and declarations → the variable meant. */
  names: Map<number, { global: GlobalInfo } | { variable: VarInfo }>;
  calls: Map<number, FunctionInfo>;
  types: Map<number, PType>;
  lineOf: (offset: number) => number;
}

const returnsAlways = (stmt: PStmt): boolean =>
  stmt.kind === 'return' ||
  (stmt.kind === 'block' && stmt.body.some(returnsAlways)) ||
  (stmt.kind === 'if' && !!stmt.otherwise && returnsAlways(stmt.then) && returnsAlways(stmt.otherwise));

export const typeText = (type: PType): string => (typeof type === 'number' ? (type ? `int ${'*'.repeat(type)}` : 'int') : type);

export function checkPointers(parsed: PointerSource, source: string): PointerProgram {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
  const lineOf = (offset: number) => {
    let low = 0;
    let high = starts.length;
    while (low < high - 1) {
      const mid = (low + high) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid;
    }
    return low + 1;
  };
  const names: PointerProgram['names'] = new Map();
  const calls: PointerProgram['calls'] = new Map();
  const types: PointerProgram['types'] = new Map();
  const globals = new Map<string, GlobalInfo>();
  const functions = new Map<string, FunctionInfo>();
  const same = (at: NodeBase, type: PType, wanted: Stars) => {
    if (type === wanted || (type === 'null' && wanted > 0)) return;
    fail(at, T('这里需要 {#0}，实际是 {#1}。', typeText(wanted), typeText(type)));
  };

  for (const def of parsed.globals) {
    if (globals.has(def.name)) fail(def, T('名字 {#0} 已经用过。', def.name));
    const info: GlobalInfo = { id: globals.size, name: def.name, type: def.type, length: def.length, line: lineOf(def.start), initial: [], taken: false };
    const values = def.init.map((value): Cell => {
      if (value.kind === 'literal') return value.value;
      if (value.kind === 'neg') return value.operand.kind === 'literal' && value.operand.value ? -value.operand.value : 0;
      if (value.kind !== 'addr') return null;
      const target = globals.get(value.name) ?? fail(value, T('{#0} 还没有声明；全局变量的初值只能取前面的变量的地址。', value.name));
      const index = value.index?.kind === 'literal' ? value.index.value : undefined;
      addressable(value, target, index !== undefined);
      if (index !== undefined && index >= target.length!) fail(value, T('下标 {#0} 超出数组 {#1} 的范围 0–{#2}。', index, target.name, target.length! - 1));
      same(value, (target.type + 1) as Stars, def.type);
      return { global: target.id, index: index ?? 0 };
    });
    def.init.forEach((value) => {
      if (value.kind === 'null' || value.kind === 'literal' || value.kind === 'neg') same(value, value.kind === 'null' ? 'null' : 0, def.type);
    });
    info.initial = Array.from({ length: def.length ?? 1 }, (_, index) => values[index] ?? (def.type ? null : 0));
    globals.set(def.name, info);
  }
  function addressable(at: PExpr, target: GlobalInfo, indexed: boolean) {
    if (indexed && target.length === undefined) fail(at, T('{#0} 不是数组，不能写下标。', target.name));
    if (!indexed && target.length !== undefined) fail(at, T('{#0} 是数组：要写清楚是哪个元素，例如 &{#0}[0]。', target.name));
    if (target.type === 2) fail(at, T('本页最多写两个星号：int、int * 和 int **。'));
    target.taken = true;
  }
  for (const def of parsed.functions) {
    if (globals.has(def.name) || functions.has(def.name)) fail(def.head, T('名字 {#0} 已经用过。', def.name));
    functions.set(def.name, { id: functions.size, name: def.name, returns: def.returns, params: [], variables: [], def });
  }

  let current!: FunctionInfo;
  const scopes: Map<string, VarInfo>[] = [];
  const local = (name: string) => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name);
    return undefined;
  };
  const declare = (at: NodeBase, name: string, type: Stars): VarInfo => {
    if (local(name) || globals.has(name) || functions.has(name)) fail(at, T('名字 {#0} 已经用过。', name));
    const variable: VarInfo = { name, type, slot: current.variables.length };
    current.variables.push(variable);
    scopes.at(-1)!.set(name, variable);
    return variable;
  };
  const arrayOf = (node: PExpr & { name: string }): GlobalInfo => {
    const found = globals.get(node.name);
    if (found?.length !== undefined && !local(node.name)) return found;
    if (local(node.name)?.type || found?.type) return fail(node, T('{#0} 是指针：本页没有指针加减，下标只能用在数组名后面。', node.name));
    return fail(node, found || local(node.name) ? T('{#0} 不是数组，不能写下标。', node.name) : T('名字 {#0} 没有声明。', node.name));
  };

  const expr = (node: PExpr): PType => {
    const type = infer(node);
    types.set(node.id, type);
    return type;
  };
  const want = (node: PExpr, wanted: Stars) => same(node, expr(node), wanted);
  function infer(node: PExpr): PType {
    switch (node.kind) {
      case 'literal':
        return 0;
      case 'null':
        return 'null';
      case 'name': {
        const variable = local(node.name);
        if (variable) {
          names.set(node.id, { variable });
          return variable.type;
        }
        const global = globals.get(node.name) ?? fail(node, functions.has(node.name) ? T('{#0} 是函数，调用时要写括号。', node.name) : T('名字 {#0} 没有声明。', node.name));
        if (global.length !== undefined) fail(node, T('{#0} 是数组：要写清楚是哪个元素，例如 {#0}[0]。', node.name));
        names.set(node.id, { global });
        return global.type;
      }
      case 'index': {
        const global = arrayOf(node);
        names.set(node.id, { global });
        want(node.index, 0);
        return 0;
      }
      case 'addr': {
        if (local(node.name)) fail(node, T('{#0} 是局部变量：本页只能取全局变量的地址，这样就没有指向已经消失的变量的指针。', node.name));
        const global = globals.get(node.name) ?? fail(node, functions.has(node.name) ? T('本页没有函数指针，不能取函数 {#0} 的地址。', node.name) : T('名字 {#0} 没有声明。', node.name));
        addressable(node, global, !!node.index);
        names.set(node.id, { global });
        if (node.index) want(node.index, 0);
        return (global.type + 1) as Stars;
      }
      case 'deref': {
        const type = expr(node.operand);
        if (type === 'null') return fail(node, T('不能对 null 取值。'));
        if (typeof type !== 'number' || type === 0) return fail(node, T('* 后面要写指针，这里是 {#0}。', typeText(type)));
        return (type - 1) as Stars;
      }
      case 'call': {
        const callee = functions.get(node.name) ?? fail(node, T('函数 {#0} 没有定义。', node.name));
        if (callee.name === 'main') fail(node, T('main 只能由系统启动，不能再调用它。'));
        const { params } = callee.def;
        if (params.length !== node.args.length) fail(node, T('{#0} 需要 {#1} 个实参，实际写了 {#2} 个。', node.name, params.length, node.args.length));
        node.args.forEach((arg, index) => want(arg, params[index].type));
        calls.set(node.id, callee);
        return callee.returns;
      }
      case 'binary': {
        const left = expr(node.left);
        const right = expr(node.right);
        const pointer = (type: PType) => type === 'null' || (typeof type === 'number' && type > 0);
        if ((node.operator === '==' || node.operator === '!=') && (pointer(left) || pointer(right))) {
          if (left !== right && left !== 'null' && right !== 'null') fail(node, T('两边的类型不同，不能比较：{#0} 和 {#1}。', typeText(left), typeText(right)));
          if (!pointer(left) || !pointer(right)) fail(node, T('两边的类型不同，不能比较：{#0} 和 {#1}。', typeText(left), typeText(right)));
          return 'bool';
        }
        if (pointer(left) || pointer(right)) fail(node, T('本页没有指针加减，指针只能用 == 和 != 比较。'));
        same(node.left, left, 0);
        same(node.right, right, 0);
        return precedence[node.operator] < 3 ? 'bool' : 0;
      }
      case 'neg':
        want(node.operand, 0);
        return 0;
    }
  }
  function block(body: PStmt[]) {
    scopes.push(new Map());
    body.forEach((inner, index) => {
      if (index > 0 && returnsAlways(body[index - 1])) fail(inner, T('这条语句在 return 之后，永远执行不到；请删掉。'));
      stmt(inner);
    });
    scopes.pop();
  }
  const condition = (node: PExpr) => {
    if (expr(node) !== 'bool') fail(node, T('条件要写成比较，例如 i < 6、p != null。'));
  };
  function stmt(node: PStmt): void {
    switch (node.kind) {
      case 'block':
        block(node.body);
        return;
      case 'declare': {
        want(node.value, node.type);
        if (current.variables.length - current.params.length === MAX_LOCALS) fail(node, T('函数 {#0} 的局部变量超过 {#1} 个。', current.name, MAX_LOCALS));
        names.set(node.id, { variable: declare(node, node.name, node.type) });
        return;
      }
      case 'assign': {
        const type = expr(node.target);
        want(node.value, type as Stars);
        return;
      }
      case 'print':
        if (expr(node.value) !== 0) fail(node.value, T('print 只能打印 int。'));
        return;
      case 'return':
        if (current.returns === 'void') {
          if (node.value) fail(node, T('{#0} 的返回类型是 void，return 后面不能写值。', current.name));
        } else if (!node.value) fail(node, T('{#0} 要返回 {#1}，return 后面要写值。', current.name, typeText(current.returns)));
        else want(node.value, current.returns);
        return;
      case 'discard':
        expr(node.value);
        return;
      case 'if':
        condition(node.condition);
        stmt(node.then);
        if (node.otherwise) stmt(node.otherwise);
        return;
      case 'while':
        condition(node.condition);
        stmt(node.body);
        return;
    }
  }
  for (const info of functions.values()) {
    current = info;
    scopes.push(new Map());
    info.params = info.def.params.map((param) => declare(param, param.name, param.type));
    block(info.def.body);
    scopes.pop();
    if (info.returns !== 'void' && !info.def.body.some(returnsAlways)) fail(info.def.head, T('函数 {#0} 可能到达末尾而没有返回值；需要明确覆盖所有路径的 return。', info.name));
  }
  const main = functions.get('main') ?? fail({ start: source.length, end: source.length }, T('程序需要一个 int main()，从它开始执行。'));
  if (main.params.length || main.returns !== 0) fail(main.def.head, T('main 要写成 int main()，不带形参。'));
  return { source, globals: [...globals.values()], functions: [...functions.values()], main: main.id, names, calls, types, lineOf };
}

/* ----------------------------------------------------------- shared values */

export interface Address {
  global: number;
  index: number;
}
/** What a memory cell or a variable holds. */
export type Cell = number | null | Address;
export type RunValue = Cell | boolean;
export const isAddress = (value: unknown): value is Address => typeof value === 'object' && value !== null;
export const sameValue = (a: RunValue | undefined, b: RunValue | undefined) =>
  a === b || (isAddress(a) && isAddress(b) && a.global === b.global && a.index === b.index);

/** An error of the program itself: every correct version must stop in the same way. */
export class ProgramStop extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}
/** A limit of this page, not an error of the program. */
export class LimitStop extends Error {}
export const nullRead = () => T('空指针：读取时指针是 null。');
export const nullWrite = () => T('空指针：写入时指针是 null。');
export const outOfRange = (name: string, index: number, length: number) => T('下标 {#0} 超出数组 {#1} 的范围 0–{#2}。', index, name, length - 1);
export function binary(operator: string, left: RunValue, right: RunValue, line: number): RunValue {
  if (operator === '==') return sameValue(left, right);
  if (operator === '!=') return !sameValue(left, right);
  try {
    return evaluateBinary(operator, left as number, right as number);
  } catch (error) {
    throw new ProgramStop((error as Error).message, line);
  }
}

/* ---------------------------------------------------------- reference run */

export interface ReferenceRun {
  output: number[];
  error?: { message: string; line: number };
  limit?: string;
  result?: number;
  /** Dereference (node id) → variables it reached, in the order first met. */
  reached: Map<number, Set<number>>;
}

class ReturnSignal {
  constructor(readonly value: RunValue | undefined) {}
}

export function runReference(program: PointerProgram): ReferenceRun {
  const { globals, functions, names, calls } = program;
  const memory: Cell[][] = globals.map((global) => [...global.initial]);
  const run: ReferenceRun = { output: [], reached: new Map() };
  let work = 0;
  let depth = 0;
  let frame: RunValue[] = [];
  const line = (node: NodeBase) => program.lineOf(node.start);
  const tick = () => {
    if (++work > RUN_WORK) throw new LimitStop(T('执行的步数超过 {#0}，停下来不再判定。', RUN_WORK));
  };
  function call(info: FunctionInfo, args: RunValue[]): RunValue | undefined {
    if (depth === RUN_DEPTH) throw new LimitStop(T('调用超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
    const outer = frame;
    frame = args;
    depth++;
    try {
      info.def.body.forEach(stmt);
      return undefined;
    } catch (signal) {
      if (signal instanceof ReturnSignal) return signal.value;
      throw signal;
    } finally {
      depth--;
      frame = outer;
    }
  }
  const element = (node: PExpr, index: PExpr): Address => {
    const { global } = names.get(node.id) as { global: GlobalInfo };
    const at = expr(index) as number;
    if (at < 0 || at >= global.length!) throw new ProgramStop(outOfRange(global.name, at, global.length!), line(node));
    return { global: global.id, index: at };
  };
  const reach = (node: PExpr, address: RunValue, stop: string): Address => {
    if (!isAddress(address)) throw new ProgramStop(stop, line(node));
    run.reached.set(node.id, (run.reached.get(node.id) ?? new Set()).add(address.global));
    return address;
  };
  function expr(node: PExpr): RunValue {
    tick();
    switch (node.kind) {
      case 'literal':
        return node.value;
      case 'null':
        return null;
      case 'name': {
        const found = names.get(node.id)!;
        return 'variable' in found ? frame[found.variable.slot] : memory[found.global.id][0];
      }
      case 'index': {
        const { global, index } = element(node, node.index);
        return memory[global][index];
      }
      case 'addr':
        return node.index ? element(node, node.index) : { global: (names.get(node.id) as { global: GlobalInfo }).global.id, index: 0 };
      case 'deref': {
        const { global, index } = reach(node, expr(node.operand), nullRead());
        return memory[global][index];
      }
      case 'call':
        return call(calls.get(node.id)!, node.args.map(expr))!;
      case 'binary': {
        const left = expr(node.left);
        return binary(node.operator, left, expr(node.right), line(node));
      }
      case 'neg':
        return binary('-', 0, expr(node.operand), line(node));
    }
  }
  /** The address on the left is worked out first, then the value; a null pointer stops the write itself. */
  function assign(target: PTarget, value: PExpr) {
    if (target.kind === 'name') {
      const stored = expr(value);
      const found = names.get(target.id)!;
      if ('variable' in found) frame[found.variable.slot] = stored;
      else memory[found.global.id][0] = stored as Cell;
      return;
    }
    const address = target.kind === 'index' ? element(target, target.index) : expr(target.operand);
    const stored = expr(value);
    const { global, index } = target.kind === 'index' ? (address as Address) : reach(target, address, nullWrite());
    memory[global][index] = stored as Cell;
  }
  function stmt(node: PStmt): void {
    tick();
    switch (node.kind) {
      case 'declare':
        frame[(names.get(node.id) as { variable: VarInfo }).variable.slot] = expr(node.value);
        return;
      case 'assign':
        assign(node.target, node.value);
        return;
      case 'print':
        run.output.push(expr(node.value) as number);
        return;
      case 'return':
        throw new ReturnSignal(node.value && expr(node.value));
      case 'discard':
        expr(node.value);
        return;
      case 'block':
        node.body.forEach(stmt);
        return;
      case 'if':
        if (expr(node.condition)) stmt(node.then);
        else if (node.otherwise) stmt(node.otherwise);
        return;
      case 'while':
        while (expr(node.condition)) stmt(node.body);
        return;
    }
  }
  try {
    run.result = call(functions[program.main], []) as number;
  } catch (error) {
    if (error instanceof ProgramStop) run.error = { message: error.message, line: error.line };
    else if (error instanceof LimitStop) run.limit = error.message;
    else throw error;
  }
  return run;
}
