import { T } from '../i18n';
import { coArithmetic } from './colang';
import { CompileError, type NodeBase } from './model';

// The generic dialect of lab 59: structs and functions with type parameters, traits with one implementation
// per concrete type, and lists. This file holds the scanner, the parser, the checker (which checks a generic
// body once and infers the type arguments of every call) and a reference interpreter that never looks at a
// type, so the five ways of compiling generics in generics.ts can be checked against it.

export const GEN_LIMITS = {
  source: 2000,
  structs: 6,
  traits: 3,
  functions: 10,
  typeParams: 3,
  params: 4,
  fields: 4,
  methods: 3,
  /** Variables of one function, before temporaries. */
  locals: 16,
  items: 8,
  /** Calls and rounds of loops in one run. */
  turns: 3000,
  /** Elements added with `push` in one run. */
  pushes: 3000,
  depth: 40,
  prints: 200,
  /** Cells of one value, and names in one type. */
  size: 64,
  /** Copies the compiler may make of the functions before it gives up. */
  units: 40,
  /** How many copies of one function may lead to each other. */
  nesting: 8,
};

/* ------------------------------------------------------------------- types */

export type GenType =
  | { kind: 'int' }
  | { kind: 'void' }
  | { kind: 'param'; name: string }
  | { kind: 'struct'; name: string; args: GenType[] }
  | { kind: 'list'; of: GenType };
export const INT: GenType = { kind: 'int' };
export const VOID: GenType = { kind: 'void' };

export function typeText(type: GenType): string {
  switch (type.kind) {
    case 'param': return type.name;
    case 'struct': return type.args.length ? `${type.name}<${type.args.map(typeText).join(', ')}>` : type.name;
    case 'list': return `List<${typeText(type.of)}>`;
    default: return type.kind;
  }
}
export const sameType = (a: GenType, b: GenType): boolean =>
  a.kind === b.kind &&
  (a.kind === 'param' ? a.name === (b as typeof a).name
    : a.kind === 'struct' ? a.name === (b as typeof a).name && a.args.every((arg, index) => sameType(arg, (b as typeof a).args[index]))
      : a.kind === 'list' ? sameType(a.of, (b as typeof a).of) : true);
export type Substitution = ReadonlyMap<string, GenType>;
export function substitute(type: GenType, by: Substitution): GenType {
  if (type.kind === 'param') return by.get(type.name) ?? type;
  if (type.kind === 'struct') return type.args.length ? { ...type, args: type.args.map((arg) => substitute(arg, by)) } : type;
  return type.kind === 'list' ? { kind: 'list', of: substitute(type.of, by) } : type;
}
/** Names written in a type; used to stop types that only grow. */
export const typeWords = (type: GenType): number =>
  1 + (type.kind === 'struct' ? type.args.reduce((sum, arg) => sum + typeWords(arg), 0) : type.kind === 'list' ? typeWords(type.of) : 0);
/** Cells of a value stored inline; a type parameter counts as `each` cells. */
export function cellsOf(type: GenType, structs: ReadonlyMap<string, StructDef>, each = 1): number {
  if (type.kind === 'param') return each;
  if (type.kind !== 'struct') return 1;
  const { typeParams, fields } = structs.get(type.name)!;
  const by: Substitution = new Map(typeParams.map((name, index) => [name, type.args[index]]));
  return fields.reduce((sum, field) => sum + cellsOf(substitute(field.type, by), structs, each), 0);
}
export const paramsIn = (type: GenType): string[] =>
  type.kind === 'param' ? [type.name] : type.kind === 'struct' ? [...new Set(type.args.flatMap(paramsIn))] : type.kind === 'list' ? paramsIn(type.of) : [];

/* ------------------------------------------------------------ checked tree */

type Span = { start: number; end: number };
export interface TypeParam {
  name: string;
  bounds: string[];
}
export interface StructDef {
  name: string;
  typeParams: string[];
  fields: { name: string; type: GenType }[];
}
export interface MethodDef {
  trait: string;
  name: string;
  /** `Self` is the type parameter called Self. */
  params: { name: string; type: GenType }[];
  result: GenType;
}
export type GenExpr = Span & { type: GenType } & (
  | { kind: 'literal'; value: number }
  | { kind: 'name'; slot: number }
  | { kind: 'neg'; operand: GenExpr }
  | { kind: 'binary'; operator: string; left: GenExpr; right: GenExpr }
  /** `declared` is the type written in the struct, which may be one of its type parameters. */
  | { kind: 'field'; object: GenExpr; index: number; declared: GenType }
  | { kind: 'make'; struct: string; typeArgs: GenType[]; args: GenExpr[] }
  | { kind: 'call'; callee: string; typeArgs: GenType[]; args: GenExpr[] }
  | { kind: 'method'; method: string; self: GenType; args: GenExpr[] }
  | { kind: 'list'; of: GenType; items: GenExpr[] }
  | { kind: 'index'; list: GenExpr; index: GenExpr }
  | { kind: 'length'; list: GenExpr }
);
export type GenStmt = Span & (
  | { kind: 'set'; slot: number; value: GenExpr; fresh: boolean }
  | { kind: 'store'; list: GenExpr; index: GenExpr; value: GenExpr }
  | { kind: 'push'; list: GenExpr; value: GenExpr }
  | { kind: 'print'; value: GenExpr }
  | { kind: 'run'; value: GenExpr }
  | { kind: 'return'; value?: GenExpr }
  | { kind: 'block'; body: GenStmt[] }
  | { kind: 'if'; condition: GenExpr; then: GenStmt; otherwise?: GenStmt }
  | { kind: 'while'; condition: GenExpr; body: GenStmt }
);
export interface GenFunction extends Span {
  name: string;
  typeParams: TypeParam[];
  /** The first `params` slots are the parameters. */
  params: number;
  slots: { name: string; type: GenType }[];
  result: GenType;
  body: GenStmt[];
  /** Set for the methods of an `impl`. */
  impl?: { method: string; self: GenType };
}
/** One generic call as written, with the type arguments the checker found. */
export interface CallSite extends Span {
  inside: string;
  text: string;
  callee: string;
  args: { text: string; name: string; declared: GenType; actual: GenType }[];
  typeArgs: { name: string; type: GenType; bounds: string[] }[];
}
export interface GenProgram {
  structs: Map<string, StructDef>;
  traits: Map<string, MethodDef[]>;
  methods: Map<string, MethodDef>;
  functions: Map<string, GenFunction>;
  /** `before for Point` → the function that implements it. */
  impls: Map<string, GenFunction>;
  main: GenFunction;
  calls: CallSite[];
}
export const GEN_MAIN = 'main';
/** The key of the implementation of a method for a concrete type. */
export const implKey = (method: string, self: GenType) => `${typeText(self)}.${method}`;

const fail = (at: Span, message: string): never => {
  throw new CompileError({ stage: 'generics', message, start: at.start, end: at.end });
};

/* ----------------------------------------------------------------- scanner */

interface Tok extends Span {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
}
const SYMBOLS = ['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '::', '->', '+', '-', '*', '/', '%', '=', '<', '>', '(', ')', '{', '}', '[', ']', ',', ';', '.', ':'];
const MISSING = new Set(['&&', '||', '++', '--', '+=', '-=', '*=', '::', '->']);
const KEYWORDS = new Set(['int', 'void', 'var', 'struct', 'trait', 'impl', 'for', 'if', 'else', 'while', 'return', 'print', 'push', 'len', 'List', 'Self']);

function scan(source: string): Tok[] {
  if (source.length > GEN_LIMITS.source) fail({ start: GEN_LIMITS.source, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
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
    if (MISSING.has(found)) fail(token, T('本页的泛型方言没有 {#0}，请换一种写法。', found));
    if (token.kind === 'number' && /[A-Za-z_]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && !Number.isSafeInteger(Number(found))) fail(token, T('整数字面量超出安全整数范围。'));
    tokens.push(token);
    at = token.end;
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* ------------------------------------------------------------------ parser */

interface TypeNode extends Span {
  name: string;
  args: TypeNode[];
}
type Expr = NodeBase & (
  | { kind: 'literal'; value: number }
  | { kind: 'name'; name: string }
  | { kind: 'neg'; operand: Expr }
  | { kind: 'binary'; operator: string; left: Expr; right: Expr }
  | { kind: 'field'; object: Expr; name: string; at: Span }
  | { kind: 'call'; name: string; args: Expr[]; at: Span }
  | { kind: 'list'; items: Expr[] }
  | { kind: 'index'; list: Expr; index: Expr }
  | { kind: 'length'; list: Expr }
);
type Stmt = NodeBase & (
  | { kind: 'declare'; type?: TypeNode; name: Tok; value: Expr }
  | { kind: 'assign'; name: Tok; value: Expr }
  | { kind: 'store'; target: Expr & { kind: 'index' }; value: Expr }
  | { kind: 'push'; list: Expr; value: Expr }
  | { kind: 'print'; value: Expr }
  | { kind: 'run'; value: Expr }
  | { kind: 'return'; value?: Expr }
  | { kind: 'block'; body: Stmt[] }
  | { kind: 'if'; condition: Expr; then: Stmt; otherwise?: Stmt }
  | { kind: 'while'; condition: Expr; body: Stmt }
);
interface ParamNode {
  type: TypeNode;
  name: Tok;
}
interface Header {
  result: TypeNode;
  name: Tok;
  typeParams: { name: Tok; bounds: Tok[] }[];
  params: ParamNode[];
}
type FunctionNode = Header & Span & { body: Stmt[] };
interface Tree {
  structs: { name: Tok; typeParams: Tok[]; fields: ParamNode[] }[];
  traits: { name: Tok; methods: Header[] }[];
  impls: { trait: Tok; type: TypeNode; methods: FunctionNode[]; end: Span }[];
  functions: FunctionNode[];
  main: Stmt[];
}

const precedence: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4, '%': 4 };

function parse(source: string): Tree {
  const tokens = scan(source);
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  const tree: Tree = { structs: [], traits: [], impls: [], functions: [], main: [] };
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
  /** Reads items separated by commas up to `close`, which is not consumed. */
  function separated<R>(close: string, limit: number, message: string, read: () => R): R[] {
    const items: R[] = [];
    while (!is(close) && peek().kind !== 'eof') {
      if (items.length) take(',');
      if (items.length === limit) bad(message);
      items.push(nested(read));
    }
    return items;
  }

  function type(): TypeNode {
    const start = peek().start;
    if (peek().kind !== 'name' || (KEYWORDS.has(peek().text) && !['int', 'void', 'List', 'Self'].includes(peek().text))) bad(T('这里需要一个类型，例如 int、Point 或者 List<int>。'));
    const found = take().text;
    let args: TypeNode[] = [];
    if (is('<')) {
      take();
      args = separated('>', GEN_LIMITS.typeParams, T('类型实参最多写 {#0} 个。', GEN_LIMITS.typeParams), type);
      take('>');
    }
    return { name: found, args, start, end: tokens[cursor - 1].end };
  }
  /** Whether the tokens from here on read `Type name`. */
  function startsType(): boolean {
    if (is('int') || is('List') || is('void') || is('Self')) return true;
    if (!isName()) return false;
    let ahead = 1;
    if (is('<', ahead)) {
      let open = 0;
      do {
        if (is('<', ahead)) open++;
        else if (is('>', ahead)) open--;
        else if (peek(ahead).kind !== 'name' && !is(',', ahead)) return false;
        ahead++;
      } while (open && peek(ahead).kind !== 'eof');
    }
    return isName(ahead);
  }

  function primary(): Expr {
    const token = peek();
    if (is('-')) {
      take();
      return { kind: 'neg', operand: nested(primary), ...node(token.start) };
    }
    let value: Expr;
    if (token.kind === 'number') {
      take();
      value = { kind: 'literal', value: Number(token.text), ...node(token.start) };
    } else if (is('(')) {
      take();
      value = nested(() => expression());
      take(')');
    } else if (is('[')) {
      take();
      const items = separated(']', GEN_LIMITS.items, T('一个列表最多直接写 {#0} 个元素，更多的用 push 添加。', GEN_LIMITS.items), () => expression());
      take(']');
      value = { kind: 'list', items, ...node(token.start) };
    } else if (is('len')) {
      take();
      take('(');
      const list = nested(() => expression());
      take(')');
      value = { kind: 'length', list, ...node(token.start) };
    } else if (isName()) {
      take();
      if (is('(')) {
        take();
        const args = separated(')', GEN_LIMITS.params, T('一次调用最多写 {#0} 个实参。', GEN_LIMITS.params), () => expression());
        take(')');
        value = { kind: 'call', name: token.text, args, at: token, ...node(token.start) };
      } else value = { kind: 'name', name: token.text, ...node(token.start) };
    } else return bad(is('push') ? T('push 没有结果，要单独写成一句：push(items, x);') : T('期望表达式，实际读到「{#0}」。', token.text));
    while (is('.') || is('[')) {
      if (take().text === '.') {
        const field = name();
        value = { kind: 'field', object: value, name: field.text, at: field, ...node(token.start) };
      } else {
        const index = nested(() => expression());
        take(']');
        value = { kind: 'index', list: value, index, ...node(token.start) };
      }
    }
    return value;
  }
  function expression(min = 1): Expr {
    let left = primary();
    while ((precedence[peek().text] ?? 0) >= min && peek().kind === 'symbol') {
      const operator = take().text;
      if (operator === '<' && left.kind === 'name' && (is('int') || is('List'))) bad(T('类型实参不用写出来，编译器会从实参看出来：写成 {#0}(…) 就行。', left.name), left);
      const right = nested(() => expression(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function braced(word: string): Stmt {
    if (!is('{')) bad(T('{#0} 的主体需要花括号。', word));
    return nested(statement);
  }
  function statement(): Stmt {
    const token = peek();
    if (is('{')) {
      take();
      const body: Stmt[] = [];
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
      let otherwise: Stmt | undefined;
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
    if (is('push')) {
      take();
      take('(');
      const list = expression();
      take(',');
      const value = expression();
      take(')');
      take(';');
      return { kind: 'push', list, value, ...node(token.start) };
    }
    if (is('return')) {
      take();
      const value = is(';') ? undefined : expression();
      take(';');
      return { kind: 'return', value, ...node(token.start) };
    }
    if (is('var') || startsType()) {
      const declared = is('var') ? (take(), undefined) : type();
      const variable = name();
      if (is('(') || is('<')) bad(T('函数只能写在最外层。'), variable);
      if (!is('=')) bad(T('声明变量时要写初值，例如 int i = 0;'));
      take('=');
      const value = expression();
      if (is(',')) bad(T('一条声明只写一个变量。'));
      take(';');
      return { kind: 'declare', type: declared, name: variable, value, ...node(token.start) };
    }
    if (isName() && is('=', 1)) {
      take();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'assign', name: token, value, ...node(token.start) };
    }
    if (isName() || is('(')) {
      const target = expression();
      if (is('=')) {
        if (target.kind !== 'index') bad(target.kind === 'field' ? T('结构体的字段不能单独改，请重新构造一个，例如 p = Point(1, p.y);') : T('等号左边只能是变量或者列表的一格。'), target);
        take();
        const value = expression();
        take(';');
        return { kind: 'store', target: target as Expr & { kind: 'index' }, value, ...node(token.start) };
      }
      if (target.kind !== 'call') bad(T('单独成句的式子只能是函数调用。'), target);
      take(';');
      return { kind: 'run', value: target, ...node(token.start) };
    }
    return bad(T('这里需要声明、赋值、调用、push、print、if、while、return 或语句块。'));
  }
  function typeParameters() {
    const found: { name: Tok; bounds: Tok[] }[] = [];
    if (!is('<')) return found;
    take();
    found.push(...separated('>', GEN_LIMITS.typeParams, T('类型参数最多写 {#0} 个。', GEN_LIMITS.typeParams), () => {
      const parameter = name();
      const bounds: Tok[] = [];
      if (is(':')) {
        do {
          take();
          bounds.push(name());
        } while (is('+'));
      }
      return { name: parameter, bounds };
    }));
    if (!found.length) bad(T('尖括号里至少写一个类型参数，例如 <T>。'));
    take('>');
    return found;
  }
  function header(): Header {
    const result = type();
    const identifier = name();
    const typeParams = typeParameters();
    take('(');
    const params = separated(')', GEN_LIMITS.params, T('每个函数最多 {#0} 个形参。', GEN_LIMITS.params), () => ({ type: type(), name: name() }));
    take(')');
    return { result, name: identifier, typeParams, params };
  }
  function body(): Stmt[] {
    if (!is('{')) bad(T('函数体需要花括号；不支持函数原型。'));
    take('{');
    const found: Stmt[] = [];
    while (!is('}') && peek().kind !== 'eof') found.push(nested(statement));
    take('}');
    return found;
  }
  /** `Type name (` or `Type name <`: a function rather than a variable. */
  function startsFunction(): boolean {
    if (!startsType()) return false;
    const mark = cursor;
    type();
    const yes = isName() && (is('(', 1) || is('<', 1));
    cursor = mark;
    return yes;
  }

  while (peek().kind !== 'eof') {
    const start = peek().start;
    if (is('struct')) {
      take();
      const identifier = name();
      const typeParams = typeParameters();
      const bounded = typeParams.find((parameter) => parameter.bounds.length);
      if (bounded) bad(T('结构体的类型参数不写约束，约束写在用到方法的函数上。'), bounded.bounds[0]);
      take('{');
      const fields: ParamNode[] = [];
      while (!is('}') && peek().kind !== 'eof') {
        if (fields.length === GEN_LIMITS.fields) bad(T('一个结构体最多 {#0} 个字段。', GEN_LIMITS.fields));
        fields.push({ type: type(), name: name() });
        take(';');
      }
      take('}');
      if (!fields.length) bad(T('结构体至少要有一个字段。'), identifier);
      if (tree.structs.push({ name: identifier, typeParams: typeParams.map((parameter) => parameter.name), fields }) > GEN_LIMITS.structs) bad(T('结构体最多写 {#0} 个。', GEN_LIMITS.structs), identifier);
    } else if (is('trait')) {
      take();
      const identifier = name();
      take('{');
      const methods: Header[] = [];
      while (!is('}') && peek().kind !== 'eof') {
        if (methods.length === GEN_LIMITS.methods) bad(T('一个 trait 最多 {#0} 个方法。', GEN_LIMITS.methods));
        const method = header();
        if (method.typeParams.length) bad(T('trait 的方法不能再带类型参数。'), method.typeParams[0].name);
        methods.push(method);
        take(';');
      }
      take('}');
      if (!methods.length) bad(T('trait 至少要有一个方法。'), identifier);
      if (tree.traits.push({ name: identifier, methods }) > GEN_LIMITS.traits) bad(T('trait 最多写 {#0} 个。', GEN_LIMITS.traits), identifier);
    } else if (is('impl')) {
      take();
      const trait = name();
      take('for');
      const target = type();
      take('{');
      const methods: FunctionNode[] = [];
      while (!is('}') && peek().kind !== 'eof') {
        const from = peek().start;
        const head = header();
        methods.push({ ...head, body: body(), start: from, end: tokens[cursor - 1].end });
      }
      take('}');
      tree.impls.push({ trait, type: target, methods, end: tokens[cursor - 1] });
    } else if (startsFunction()) {
      const head = header();
      if (tree.functions.push({ ...head, body: body(), start, end: tokens[cursor - 1].end }) > GEN_LIMITS.functions) bad(T('函数最多写 {#0} 个。', GEN_LIMITS.functions), head.name);
    } else tree.main.push(statement());
  }
  if (!tree.main.length) bad(T('还没有主程序：在函数外面写要执行的语句，例如 print(1);'), { start: source.length, end: source.length });
  return tree;
}

/* ----------------------------------------------------------------- checker */

export function parseGenerics(source: string): GenProgram {
  const tree = parse(source);
  const structs = new Map<string, StructDef>();
  const traits = new Map<string, MethodDef[]>();
  const methods = new Map<string, MethodDef>();
  const functions = new Map<string, GenFunction>();
  const impls = new Map<string, GenFunction>();
  const calls: CallSite[] = [];
  const taken = new Map<string, string>();
  const claim = (at: Tok, what: string) => {
    if (at.text === GEN_MAIN) fail(at, T('main 是主程序的名字，请换一个。'));
    if (taken.has(at.text)) fail(at, T('{#0} 这个名字已经用过了；函数不能重载。', at.text));
    taken.set(at.text, what);
  };
  for (const item of tree.structs) claim(item.name, 'struct');
  for (const item of tree.traits) {
    claim(item.name, 'trait');
    for (const method of item.methods) claim(method.name, 'method');
  }
  for (const item of tree.functions) claim(item.name, 'function');

  const names = (items: Tok[]) => {
    items.forEach((item, index) => {
      if (taken.has(item.text)) fail(item, T('{#0} 这个名字已经用过了；函数不能重载。', item.text));
      if (items.findIndex((other) => other.text === item.text) < index) fail(item, T('类型参数 {#0} 写了两次。', item.text));
    });
    return items.map((item) => item.text);
  };
  function resolve(at: TypeNode, params: readonly string[], allowVoid = false): GenType {
    const plain = (type: GenType) => (at.args.length ? fail(at, T('{#0} 不带类型参数。', at.name)) : type);
    if (at.name === 'int') return plain(INT);
    if (at.name === 'void') return allowVoid ? plain(VOID) : fail(at, T('void 只能当函数的返回类型。'));
    if (at.name === 'Self' && !params.includes('Self')) fail(at, T('Self 只能写在 trait 里，表示实现它的那个类型。'));
    if (params.includes(at.name)) return plain({ kind: 'param', name: at.name });
    const args = at.args.map((arg) => resolve(arg, params));
    if (at.name === 'List') return args.length === 1 ? { kind: 'list', of: args[0] } : fail(at, T('List 要写一个元素类型，例如 List<int>。'));
    const def = tree.structs.find((item) => item.name.text === at.name);
    if (!def) return fail(at, taken.get(at.name) === 'trait' ? T('{#0} 是 trait，不能当类型用；写成约束，例如 <T: {#0}>。', at.name) : T('没有叫 {#0} 的类型。', at.name));
    if (def.typeParams.length !== args.length) fail(at, T('{#0} 需要 {#1} 个类型实参，这里写了 {#2} 个。', at.name, def.typeParams.length, args.length));
    return { kind: 'struct', name: at.name, args };
  }

  for (const item of tree.structs) {
    const typeParams = names(item.typeParams);
    const fields = item.fields.map((field, index) => {
      if (item.fields.findIndex((other) => other.name.text === field.name.text) < index) fail(field.name, T('字段 {#0} 写了两次。', field.name.text));
      return { name: field.name.text, type: resolve(field.type, typeParams) };
    });
    const unused = item.typeParams.find((parameter) => !fields.some((field) => paramsIn(field.type).includes(parameter.text)));
    if (unused) fail(unused, T('没有字段用到类型参数 {#0}，构造时看不出它是什么。', unused.text));
    structs.set(item.name.text, { name: item.name.text, typeParams, fields });
  }
  // A struct holds its fields inside itself, so it cannot contain itself; a list is only a reference.
  const within = (type: GenType): string[] => (type.kind === 'struct' ? [type.name, ...type.args.flatMap(within)] : []);
  for (const item of tree.structs) {
    const seen = new Set<string>();
    const visit = (name: string) => structs.get(name)!.fields.flatMap((field) => within(field.type)).forEach((next) => {
      if (next === item.name.text) fail(item.name, T('{#0} 里面又放了一个 {#0}，大小算不完。改用 List<{#0}>，它只是一个引用。', next));
      if (!seen.has(next)) {
        seen.add(next);
        visit(next);
      }
    });
    visit(item.name.text);
  }
  for (const item of tree.traits) {
    const found = item.methods.map((method): MethodDef => {
      const params = method.params.map((param) => ({ name: param.name.text, type: resolve(param.type, ['Self']) }));
      if (!params.some((param) => param.type.kind === 'param')) fail(method.name, T('方法 {#0} 至少要有一个 Self 形参，不然看不出该用哪个实现。', method.name.text));
      return { trait: item.name.text, name: method.name.text, params, result: resolve(method.result, ['Self'], true) };
    });
    traits.set(item.name.text, found);
    for (const method of found) methods.set(method.name, method);
  }
  const traitOf = (at: Tok) => (traits.has(at.text) ? at.text : fail(at, T('没有叫 {#0} 的 trait。', at.text)));

  /** The signature only, so that functions can call each other in any order. */
  function signature(item: FunctionNode, outer: readonly string[] = []): GenFunction {
    const typeParams = names(item.typeParams.map((parameter) => parameter.name)).map((text, index) => ({ name: text, bounds: [...new Set(item.typeParams[index].bounds.map(traitOf))] }));
    const scope = [...outer, ...typeParams.map((parameter) => parameter.name)];
    const slots = item.params.map((param) => ({ name: param.name.text, type: resolve(param.type, scope) }));
    const hidden = item.typeParams.find((parameter) => !slots.some((slot) => paramsIn(slot.type).includes(parameter.name.text)));
    if (hidden) fail(hidden.name, T('没有形参用到类型参数 {#0}，调用时看不出它是什么。', hidden.name.text));
    return { name: item.name.text, typeParams, params: slots.length, slots, result: resolve(item.result, scope, true), body: [], start: item.start, end: item.end };
  }
  for (const item of tree.functions) functions.set(item.name.text, signature(item));
  const bodies: [FunctionNode, GenFunction][] = tree.functions.map((item) => [item, functions.get(item.name.text)!]);
  for (const item of tree.impls) {
    const trait = traits.get(traitOf(item.trait))!;
    const self = resolve(item.type, []);
    if (self.kind === 'list' || (self.kind === 'struct' && self.args.length)) fail(item.type, T('impl 只能写给 int 或者不带类型参数的结构体。'));
    for (const method of item.methods) {
      const wanted = trait.find((candidate) => candidate.name === method.name.text);
      if (!wanted) return fail(method.name, T('{#0} 里没有方法 {#1}。', item.trait.text, method.name.text));
      if (method.typeParams.length) fail(method.typeParams[0].name, T('trait 的方法不能再带类型参数。'));
      const key = implKey(wanted.name, self);
      if (impls.has(key)) fail(method.name, T('{#0} 已经实现过 {#1} 了。', typeText(self), wanted.name));
      const found: GenFunction = { ...signature(method), name: key, impl: { method: wanted.name, self } };
      const by: Substitution = new Map([['Self', self]]);
      const fits = found.params === wanted.params.length && wanted.params.every((param, index) => sameType(substitute(param.type, by), found.slots[index].type)) && sameType(substitute(wanted.result, by), found.result);
      if (!fits) fail(method.name, T('{#0} 的形参或返回类型和 trait 里写的不一样，应该是 {#1}。', wanted.name, `${typeText(substitute(wanted.result, by))} ${wanted.name}(${wanted.params.map((param) => typeText(substitute(param.type, by))).join(', ')})`));
      impls.set(key, found);
      bodies.push([method, found]);
    }
    const missing = trait.find((method) => !impls.has(implKey(method.name, self)));
    if (missing) fail(item.trait, T('{#0} 还缺方法 {#1}。', `impl ${item.trait.text} for ${typeText(self)}`, missing.name));
  }
  const implements_ = (type: GenType, trait: string) => traits.get(trait)!.every((method) => impls.has(implKey(method.name, type)));

  /** Checks a body once, for all type arguments together. */
  function check(statements: Stmt[], fn: GenFunction): void {
    const scopes: Map<string, number>[] = [new Map()];
    const typeNames = fn.typeParams.map((parameter) => parameter.name);
    const inside = fn.name;
    const declare = (at: Tok, type: GenType) => {
      const scope = scopes.at(-1)!;
      if (scope.has(at.text)) fail(at, T('同一作用域内重复声明 {#0}。', at.text));
      if (fn.slots.length === GEN_LIMITS.locals) fail(at, T('一个函数里最多声明 {#0} 个变量（含形参）。', GEN_LIMITS.locals));
      let unique = /^t\d+$/.test(at.text) ? `${at.text}_` : at.text;
      for (let copy = 2; fn.slots.some((slot) => slot.name === unique); copy++) unique = `${at.text}.${copy}`;
      scope.set(at.text, fn.slots.length);
      fn.slots.push({ name: unique, type });
      return fn.slots.length - 1;
    };
    const lookup = (at: Span, text: string) => {
      for (let level = scopes.length - 1; level >= 0; level--) if (scopes[level].has(text)) return scopes[level].get(text)!;
      return fail(at, T('变量 {#0} 没有在这个函数里声明。', text));
    };
    const want = (at: GenExpr, type: GenType) => {
      if (!sameType(at.type, type)) fail(at, T('这里需要 {#0}，得到的是 {#1}。', typeText(type), typeText(at.type)));
      return at;
    };
    /** Matches a declared type against the type of an argument and collects what the parameters stand for. */
    function match(declared: GenType, actual: GenType, found: Map<string, GenType>, at: GenExpr): void {
      if (declared.kind === 'param') {
        const known = found.get(declared.name);
        if (known && !sameType(known, actual)) fail(at, T('{#0} 前面已经是 {#1}，这里却是 {#2}。', declared.name, typeText(known), typeText(actual)));
        found.set(declared.name, actual);
      } else if (declared.kind === 'list' && actual.kind === 'list') match(declared.of, actual.of, found, at);
      else if (declared.kind === 'struct' && actual.kind === 'struct' && declared.name === actual.name) declared.args.forEach((arg, index) => match(arg, actual.args[index], found, at));
      else if (!sameType(declared, actual)) fail(at, T('这里需要 {#0}，得到的是 {#1}。', typeText(substitute(declared, found)), typeText(at.type)));
    }
    /** `T: Order` holds for a type that implements Order, or for a parameter with the same bound. */
    function satisfies(at: Span, type: GenType, trait: string, user: string) {
      if (type.kind === 'param' ? fn.typeParams.find((parameter) => parameter.name === type.name)!.bounds.includes(trait) : implements_(type, trait)) return;
      fail(at, type.kind === 'param'
        ? T('{#0} 需要 {#1}，可是类型参数 {#2} 没有写这个约束。写成 <{#2}: {#1}>。', user, trait, type.name)
        : T('{#0} 需要 {#1}，可是 {#2} 没有实现它。', user, trait, typeText(type)));
    }
    const span = (at: Span) => ({ start: at.start, end: at.end });
    function expression(node: Expr, wanted?: GenType): GenExpr {
      const found = typed(node, wanted);
      if (typeWords(found.type) > GEN_LIMITS.size || cellsOf(found.type, structs) > GEN_LIMITS.size) fail(node, T('这个类型太大了，一个值最多占 {#0} 格。', GEN_LIMITS.size));
      return found;
    }
    function typed(node: Expr, wanted?: GenType): GenExpr {
      switch (node.kind) {
        case 'literal': return { kind: 'literal', value: node.value, type: INT, ...span(node) };
        case 'name': {
          const slot = lookup(node, node.name);
          return { kind: 'name', slot, type: fn.slots[slot].type, ...span(node) };
        }
        case 'neg': return { kind: 'neg', operand: want(expression(node.operand), INT), type: INT, ...span(node) };
        case 'binary': {
          const left = expression(node.left);
          const right = expression(node.right);
          for (const side of [left, right]) {
            if (side.type.kind === 'param') fail(side, T('只知道它的类型是 {#0}，不知道能不能做 {#1}。把这个运算写成 trait 的方法，再给 {#0} 加约束。', side.type.name, node.operator));
            want(side, INT);
          }
          return { kind: 'binary', operator: node.operator, left, right, type: INT, ...span(node) };
        }
        case 'field': {
          const object = expression(node.object);
          if (object.type.kind !== 'struct') return fail(node.at, T('{#0} 没有字段 {#1}。', typeText(object.type), node.name));
          const def = structs.get(object.type.name)!;
          const index = def.fields.findIndex((field) => field.name === node.name);
          if (index < 0) fail(node.at, T('{#0} 没有字段 {#1}。', typeText(object.type), node.name));
          const declared = def.fields[index].type;
          const args = object.type.args;
          return { kind: 'field', object, index, declared, type: substitute(declared, new Map(def.typeParams.map((name, at) => [name, args[at]]))), ...span(node) };
        }
        case 'list': {
          if (!node.items.length) {
            if (wanted?.kind !== 'list') return fail(node, T('空列表看不出元素的类型，要写在声明里，例如 List<int> items = [];'));
            return { kind: 'list', of: wanted.of, items: [], type: wanted, ...span(node) };
          }
          const items = node.items.map((item) => expression(item));
          items.forEach((item) => want(item, items[0].type));
          return { kind: 'list', of: items[0].type, items, type: { kind: 'list', of: items[0].type }, ...span(node) };
        }
        case 'index': {
          const list = expression(node.list);
          if (list.type.kind !== 'list') return fail(list, T('这里需要一个列表，得到的是 {#0}。', typeText(list.type)));
          return { kind: 'index', list, index: want(expression(node.index), INT), type: list.type.of, ...span(node) };
        }
        case 'length': {
          const list = expression(node.list);
          if (list.type.kind !== 'list') fail(list, T('这里需要一个列表，得到的是 {#0}。', typeText(list.type)));
          return { kind: 'length', list, type: INT, ...span(node) };
        }
        case 'call': {
          const args = node.args.map((arg) => expression(arg));
          const count = (needed: number) => {
            if (needed !== args.length) fail(node, T('{#0} 需要 {#1} 个实参，这里写了 {#2} 个。', node.name, needed, args.length));
          };
          const found = new Map<string, GenType>();
          const struct = structs.get(node.name);
          if (struct) {
            count(struct.fields.length);
            args.forEach((arg, index) => match(struct.fields[index].type, arg.type, found, arg));
            const typeArgs = struct.typeParams.map((name) => found.get(name)!);
            return { kind: 'make', struct: node.name, typeArgs, args, type: { kind: 'struct', name: node.name, args: typeArgs }, ...span(node) };
          }
          const method = methods.get(node.name);
          if (method) {
            count(method.params.length);
            args.forEach((arg, index) => match(method.params[index].type, arg.type, found, arg));
            const self = found.get('Self')!;
            satisfies(node, self, method.trait, node.name);
            return { kind: 'method', method: node.name, self, args, type: substitute(method.result, found), ...span(node) };
          }
          const callee = functions.get(node.name);
          if (!callee) return fail(node.at, T('没有叫 {#0} 的函数或者结构体。', node.name));
          count(callee.params);
          args.forEach((arg, index) => match(callee.slots[index].type, arg.type, found, arg));
          const typeArgs = callee.typeParams.map((parameter) => found.get(parameter.name)!);
          callee.typeParams.forEach((parameter, index) => parameter.bounds.forEach((trait) => satisfies(node, typeArgs[index], trait, node.name)));
          if (typeArgs.length) calls.push({ inside, text: source.slice(node.start, node.end), callee: node.name, args: args.map((arg, index) => ({ text: source.slice(arg.start, arg.end), name: callee.slots[index].name, declared: callee.slots[index].type, actual: arg.type })), typeArgs: callee.typeParams.map((parameter, index) => ({ name: parameter.name, type: typeArgs[index], bounds: parameter.bounds })), ...span(node) });
          return { kind: 'call', callee: node.name, typeArgs, args, type: substitute(callee.result, found), ...span(node) };
        }
      }
    }
    const value = (node: Expr, wanted?: GenType) => {
      const found = expression(node, wanted);
      if (found.type.kind === 'void') fail(node, T('这个函数没有返回值，不能用在式子里。'));
      return wanted ? want(found, wanted) : found;
    };
    /** Returns the checked statement and whether control can run past it. */
    function statement(node: Stmt): [GenStmt, boolean] {
      switch (node.kind) {
        case 'declare': {
          const type = node.type && resolve(node.type, typeNames);
          const initial = value(node.value, type);
          return [{ kind: 'set', slot: declare(node.name, type ?? initial.type), value: initial, fresh: true, ...span(node) }, true];
        }
        case 'assign': {
          const slot = lookup(node.name, node.name.text);
          return [{ kind: 'set', slot, value: value(node.value, fn.slots[slot].type), fresh: false, ...span(node) }, true];
        }
        case 'store': {
          const target = expression(node.target) as GenExpr & { kind: 'index' };
          return [{ kind: 'store', list: target.list, index: target.index, value: value(node.value, target.type), ...span(node) }, true];
        }
        case 'push': {
          const list = expression(node.list);
          if (list.type.kind !== 'list') return fail(list, T('这里需要一个列表，得到的是 {#0}。', typeText(list.type)));
          return [{ kind: 'push', list, value: value(node.value, list.type.of), ...span(node) }, true];
        }
        case 'print': {
          const printed = value(node.value);
          if (printed.type.kind !== 'int') fail(printed, T('print 只能输出整数，得到的是 {#0}。', typeText(printed.type)));
          return [{ kind: 'print', value: printed, ...span(node) }, true];
        }
        case 'run': return [{ kind: 'run', value: expression(node.value), ...span(node) }, true];
        case 'return': {
          if (fn.name === GEN_MAIN) fail(node, T('主程序里不能写 return。'));
          if (fn.result.kind === 'void') {
            if (node.value) fail(node.value, T('返回类型是 void，return 后面直接写分号。'));
            return [{ kind: 'return', ...span(node) }, false];
          }
          if (!node.value) return fail(node, T('这里要返回一个 {#0}。', typeText(fn.result)));
          return [{ kind: 'return', value: value(node.value, fn.result), ...span(node) }, false];
        }
        case 'block': {
          scopes.push(new Map());
          const [body, open] = sequence(node.body);
          scopes.pop();
          return [{ kind: 'block', body, ...span(node) }, open];
        }
        case 'if': {
          const condition = value(node.condition, INT);
          const [then, a] = statement(node.then);
          const [otherwise, b] = node.otherwise ? statement(node.otherwise) : [undefined, true];
          return [{ kind: 'if', condition, then, otherwise, ...span(node) }, a || b];
        }
        case 'while': return [{ kind: 'while', condition: value(node.condition, INT), body: statement(node.body)[0], ...span(node) }, true];
      }
    }
    function sequence(nodes: Stmt[]): [GenStmt[], boolean] {
      let open = true;
      return [nodes.map((node) => {
        const [checked, after] = statement(node);
        open &&= after;
        return checked;
      }), open];
    }
    const parameters = fn.slots.splice(0);
    parameters.forEach((slot, index) => {
      if (scopes[0].has(slot.name)) fail(fn, T('同一作用域内重复声明 {#0}。', slot.name));
      scopes[0].set(slot.name, index);
      fn.slots.push({ ...slot, name: /^t\d+$/.test(slot.name) ? `${slot.name}_` : slot.name });
    });
    const [body, open] = sequence(statements);
    if (open && fn.result.kind !== 'void') fail({ start: fn.end - 1, end: fn.end }, T('{#0} 有的路径走到末尾也没有返回值。', fn.name));
    fn.body = body;
  }
  for (const [item, fn] of bodies) check(item.body, fn);
  const main: GenFunction = { name: GEN_MAIN, typeParams: [], params: 0, slots: [], result: VOID, body: [], start: tree.main[0].start, end: tree.main.at(-1)!.end };
  check(tree.main, main);
  return { structs, traits, methods, functions, impls, main, calls };
}

/* --------------------------------------------------------------- reference */

/** Raised when the program itself goes wrong, or when it hits a limit of this page. */
export class GenStop extends Error {
  constructor(message: string, readonly at: Span, readonly limit = false) {
    super(message);
  }
}
export const TOO_MANY_TURNS = () => T('调用和循环一共超过 {#0} 次，已停止。检查循环和递归能不能结束。', GEN_LIMITS.turns);
export const TOO_DEEP_CALLS = () => T('函数调用超过 {#0} 层，已停止。', GEN_LIMITS.depth);
export const TOO_MANY_PRINTS = () => T('输出超过 {#0} 项，已停止。', GEN_LIMITS.prints);
export const TOO_MANY_PUSHES = () => T('一次运行最多往列表里添加 {#0} 个元素。', GEN_LIMITS.pushes);
export const TOO_BIG = () => T('有一个值超过 {#0} 格，已停止。', GEN_LIMITS.size);
export const BAD_INDEX = (index: number, length: number) => T('下标 {#0} 超出范围：列表有 {#1} 个元素。', index, length);
export const genArithmetic = coArithmetic;

export interface GenOutcome {
  output: number[];
  error?: string;
  limited?: boolean;
}
type Value = number | { struct: string; fields: Value[] } | Value[];
/** Walks the checked tree with JavaScript values. A struct knows its name; nothing else about types is used. */
export function runGenericReference(program: GenProgram): GenOutcome {
  const output: number[] = [];
  let turns = 0;
  let pushes = 0;
  let depth = 0;
  const turn = (at: Span) => {
    if (++turns > GEN_LIMITS.turns) throw new GenStop(TOO_MANY_TURNS(), at, true);
  };
  function call(fn: GenFunction, args: Value[], at: Span): Value {
    turn(at);
    if (++depth > GEN_LIMITS.depth) throw new GenStop(TOO_DEEP_CALLS(), at, true);
    const slots = [...args];
    const result = run(fn.body, slots);
    depth--;
    return result?.value ?? 0;
  }
  const element = (list: Value[], index: number, at: Span) => {
    if (index < 0 || index >= list.length) throw new GenStop(BAD_INDEX(index, list.length), at);
    return index;
  };
  function evaluate(node: GenExpr, slots: Value[]): Value {
    switch (node.kind) {
      case 'literal': return node.value;
      case 'name': return slots[node.slot];
      case 'neg': {
        const value = evaluate(node.operand, slots) as number;
        return value === 0 ? 0 : -value;
      }
      case 'binary': {
        const a = evaluate(node.left, slots) as number;
        const b = evaluate(node.right, slots) as number;
        try {
          return genArithmetic(node.operator, a, b);
        } catch (error) {
          throw new GenStop((error as Error).message, node);
        }
      }
      case 'field': return (evaluate(node.object, slots) as { fields: Value[] }).fields[node.index];
      case 'make': return { struct: node.struct, fields: node.args.map((arg) => evaluate(arg, slots)) };
      case 'call': return call(program.functions.get(node.callee)!, node.args.map((arg) => evaluate(arg, slots)), node);
      case 'method': {
        const args = node.args.map((arg) => evaluate(arg, slots));
        const self = args[program.methods.get(node.method)!.params.findIndex((param) => param.type.kind === 'param')];
        const name = typeof self === 'number' ? 'int' : (self as { struct: string }).struct;
        return call(program.impls.get(`${name}.${node.method}`)!, args, node);
      }
      case 'list': return node.items.map((item) => evaluate(item, slots));
      case 'index': {
        const list = evaluate(node.list, slots) as Value[];
        return list[element(list, evaluate(node.index, slots) as number, node)];
      }
      case 'length': return (evaluate(node.list, slots) as Value[]).length;
    }
  }
  function run(nodes: GenStmt[], slots: Value[]): { value?: Value } | undefined {
    for (const node of nodes) {
      switch (node.kind) {
        case 'set':
          slots[node.slot] = evaluate(node.value, slots);
          break;
        case 'store': {
          const list = evaluate(node.list, slots) as Value[];
          const index = evaluate(node.index, slots) as number;
          const value = evaluate(node.value, slots);
          list[element(list, index, node)] = value;
          break;
        }
        case 'push': {
          const list = evaluate(node.list, slots) as Value[];
          const value = evaluate(node.value, slots);
          if (++pushes > GEN_LIMITS.pushes) throw new GenStop(TOO_MANY_PUSHES(), node, true);
          list.push(value);
          break;
        }
        case 'print':
          if (output.push(evaluate(node.value, slots) as number) > GEN_LIMITS.prints) {
            output.pop();
            throw new GenStop(TOO_MANY_PRINTS(), node, true);
          }
          break;
        case 'run':
          evaluate(node.value, slots);
          break;
        case 'return': return { value: node.value && evaluate(node.value, slots) };
        case 'block': {
          const result = run(node.body, slots);
          if (result) return result;
          break;
        }
        case 'if': {
          const branch = evaluate(node.condition, slots) ? node.then : node.otherwise;
          const result = branch && run([branch], slots);
          if (result) return result;
          break;
        }
        case 'while':
          while (evaluate(node.condition, slots)) {
            const result = run([node.body], slots);
            if (result) return result;
            turn(node);
          }
      }
    }
    return undefined;
  }
  try {
    run(program.main.body, []);
    return { output };
  } catch (error) {
    if (error instanceof GenStop) return { output, error: error.message, limited: error.limit || undefined };
    throw error;
  }
}
