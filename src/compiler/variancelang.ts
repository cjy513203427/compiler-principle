import { T } from '../i18n';
import { coArithmetic } from './colang';
import { CompileError, type NodeBase } from './model';

// The dialect of lab 60: classes that extend each other, with type parameters, lists with `out` / `in` marks,
// and functions as values. This file holds the scanner, the parser, the binding of names, the inference of the
// variance of every type parameter, the subtype relation under three sets of rules, and a reference interpreter
// that looks fields up by name and never at a type.

export const VA_LIMITS = {
  source: 2000,
  classes: 8,
  typeParams: 2,
  fields: 4,
  functions: 8,
  params: 4,
  locals: 16,
  items: 8,
  /** Names written in one type. */
  words: 16,
  turns: 3000,
  pushes: 3000,
  depth: 40,
  prints: 200,
};

/* ------------------------------------------------------------------- types */

/** How a list may be used: read and written, only read, or only written. */
export type Mark = 'both' | 'out' | 'in';
export type VaType =
  | { kind: 'int' }
  | { kind: 'void' }
  | { kind: 'any' }
  /** Stands in after a mistake, so that one mistake is not reported twice. */
  | { kind: 'broken' }
  | { kind: 'param'; name: string }
  | { kind: 'class'; name: string; args: VaType[] }
  | { kind: 'list'; mark: Mark; of: VaType }
  | { kind: 'fn'; params: VaType[]; result: VaType };
export const INT: VaType = { kind: 'int' };
export const VOID: VaType = { kind: 'void' };
export const ANY: VaType = { kind: 'any' };
export const BROKEN: VaType = { kind: 'broken' };

export function typeText(type: VaType): string {
  switch (type.kind) {
    case 'any': return 'Any';
    case 'broken': return '?';
    case 'param': return type.name;
    case 'class': return type.args.length ? `${type.name}<${type.args.map(typeText).join(', ')}>` : type.name;
    case 'list': return `List<${type.mark === 'both' ? '' : `${type.mark} `}${typeText(type.of)}>`;
    case 'fn': return `fn(${type.params.map(typeText).join(', ')}): ${typeText(type.result)}`;
    default: return type.kind;
  }
}
export const sameType = (a: VaType, b: VaType): boolean => typeText(a) === typeText(b);
/** Whatever is allowed into a list that takes everything may also come out of it, so `List<in Any>` is `List<Any>`. */
const listType = (mark: Mark, of: VaType): VaType => ({ kind: 'list', mark: mark === 'in' && of.kind === 'any' ? 'both' : mark, of });
/** Rebuilds a type from the parts one level down. */
function mapParts(type: VaType, change: (part: VaType) => VaType): VaType {
  switch (type.kind) {
    case 'class': return type.args.length ? { ...type, args: type.args.map(change) } : type;
    case 'list': return listType(type.mark, change(type.of));
    case 'fn': return { ...type, params: type.params.map(change), result: change(type.result) };
    default: return type;
  }
}
export type Substitution = ReadonlyMap<string, VaType>;
export const substitute = (type: VaType, by: Substitution): VaType =>
  type.kind === 'param' ? by.get(type.name) ?? type : mapParts(type, (part) => substitute(part, by));
/** What a list type means to rules that do not know the marks. */
const withoutMarks = (type: VaType): VaType => {
  const inner = mapParts(type, withoutMarks);
  return inner.kind === 'list' ? { ...inner, mark: 'both' } : inner;
};
const words = (type: VaType): number =>
  1 + (type.kind === 'class' ? type.args.reduce((sum, arg) => sum + words(arg), 0) : type.kind === 'list' ? words(type.of) : type.kind === 'fn' ? type.params.reduce((sum, arg) => sum + words(arg), words(type.result)) : 0);
const paramsIn = (type: VaType): boolean =>
  type.kind === 'param' || (type.kind === 'class' ? type.args.some(paramsIn) : type.kind === 'list' ? paramsIn(type.of) : type.kind === 'fn' && (type.params.some(paramsIn) || paramsIn(type.result)));

/* ------------------------------------------------------------------- tree */

type Span = { start: number; end: number };
export type Variance = 'none' | 'out' | 'in' | 'exact';
export interface FieldDef {
  name: string;
  type: VaType;
  mutable: boolean;
}
export interface ClassDef extends Span {
  name: string;
  typeParams: string[];
  parent?: VaType & { kind: 'class' };
  /** The fields written in this class; those of the parent come before them in an object. */
  fields: FieldDef[];
}
export type VaExpr = NodeBase & (
  | { kind: 'literal'; value: number }
  /** A variable of the function (`slot`) or the name of a function. */
  | { kind: 'name'; name: string; slot?: number }
  | { kind: 'neg'; operand: VaExpr }
  | { kind: 'binary'; operator: string; left: VaExpr; right: VaExpr }
  | { kind: 'field'; object: VaExpr; name: string; at: Span }
  | { kind: 'call'; callee: VaExpr; args: VaExpr[] }
  | { kind: 'make'; name: string; args: VaExpr[]; at: Span }
  | { kind: 'list'; items: VaExpr[] }
  | { kind: 'index'; list: VaExpr; index: VaExpr }
  | { kind: 'length'; list: VaExpr }
);
export type VaStmt = NodeBase & (
  | { kind: 'declare'; type?: VaType; name: string; slot: number; value: VaExpr }
  | { kind: 'assign'; name: string; slot: number; value: VaExpr }
  | { kind: 'store'; target: VaExpr & { kind: 'index' }; value: VaExpr }
  | { kind: 'put'; target: VaExpr & { kind: 'field' }; value: VaExpr }
  | { kind: 'push'; list: VaExpr; value: VaExpr }
  | { kind: 'print'; value: VaExpr }
  | { kind: 'run'; value: VaExpr }
  | { kind: 'return'; value?: VaExpr }
  | { kind: 'block'; body: VaStmt[] }
  | { kind: 'if'; condition: VaExpr; then: VaStmt; otherwise?: VaStmt }
  | { kind: 'while'; condition: VaExpr; body: VaStmt }
);
export interface VaFunction extends Span {
  name: string;
  params: { name: string; type: VaType }[];
  result: VaType;
  body: VaStmt[];
}
export interface VaProgram {
  source: string;
  classes: Map<string, ClassDef>;
  functions: Map<string, VaFunction>;
  main: VaFunction;
}

const fail = (at: Span, message: string): never => {
  throw new CompileError({ stage: 'variance', message, start: at.start, end: at.end });
};

/* ----------------------------------------------------------------- scanner */

interface Tok extends Span {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
}
const SYMBOLS = ['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '->', '=>', '+', '-', '*', '/', '%', '=', '<', '>', '(', ')', '{', '}', '[', ']', ',', ';', '.', ':', '?'];
const MISSING = new Set(['&&', '||', '++', '--', '+=', '-=', '*=', '->', '=>', '?']);
const KEYWORDS = new Set(['int', 'void', 'var', 'class', 'extends', 'fn', 'List', 'Any', 'out', 'in', 'if', 'else', 'while', 'return', 'print', 'push', 'len', 'new', 'super']);

function scan(source: string): Tok[] {
  if (source.length > VA_LIMITS.source) fail({ start: VA_LIMITS.source, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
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
    if (MISSING.has(found)) fail(token, T('本页的方言没有 {#0}，请换一种写法。', found));
    if (token.kind === 'number' && /[A-Za-z_]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && !Number.isSafeInteger(Number(found))) fail(token, T('整数字面量超出安全整数范围。'));
    tokens.push(token);
    at = token.end;
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* ------------------------------------------------------------------ parser */

interface Tree {
  classes: (Span & { name: Tok; typeParams: Tok[]; parent?: { type: VaType; at: Span }; fields: { type: VaType; name: Tok; mutable: boolean; at: Span }[] })[];
  functions: { name: Tok; params: { type: VaType; name: Tok; at: Span }[]; result: VaType; at: Span; body: VaStmt[]; start: number; end: number }[];
  main: VaStmt[];
  /** Every type written in the program, to be checked once all classes are known. */
  written: { type: VaType; at: Span; inside?: Set<string>; result?: boolean }[];
}

const precedence: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4, '%': 4 };

function parse(source: string): Tree {
  const tokens = scan(source);
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  const tree: Tree = { classes: [], functions: [], main: [], written: [] };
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
  function separated<R>(close: string, limit: number, message: string, read: () => R): R[] {
    const items: R[] = [];
    while (!is(close) && peek().kind !== 'eof') {
      if (items.length) take(',');
      if (items.length === limit) bad(message);
      items.push(nested(read));
    }
    return items;
  }

  function type(): VaType {
    if (is('int')) return take(), INT;
    if (is('void')) return take(), VOID;
    if (is('Any')) return take(), ANY;
    if (is('fn')) {
      take();
      take('(');
      const params = separated(')', VA_LIMITS.params, T('每个函数最多 {#0} 个形参。', VA_LIMITS.params), type);
      take(')');
      take(':');
      return { kind: 'fn', params, result: nested(type) };
    }
    if (is('List')) {
      take();
      if (!is('<')) bad(T('列表要写出里面放什么，例如 List<Cat>。'));
      take();
      const mark: Mark = is('out') || is('in') ? (take().text as Mark) : 'both';
      const of = nested(type);
      take('>');
      return listType(mark, of);
    }
    if (!isName()) bad(T('这里需要一个类型，例如 int、Cat、List<Cat> 或者 fn(Cat): int。'));
    const found = take().text;
    let args: VaType[] = [];
    if (is('<')) {
      take();
      if (is('out') || is('in')) bad(T('out 和 in 只能写在 List 的尖括号里；类的类型参数能怎样换，由编译器从字段推出来。'));
      args = separated('>', VA_LIMITS.typeParams, T('类型实参最多写 {#0} 个。', VA_LIMITS.typeParams), type);
      take('>');
    }
    return { kind: 'class', name: found, args };
  }
  function typeHere(result = false): { type: VaType; at: Span } {
    const { start } = peek();
    const found = type();
    const at = { start, end: tokens[cursor - 1].end };
    tree.written.push({ type: found, at, result });
    return { type: found, at };
  }
  /** Whether the tokens from here on read `Type name`. */
  function startsType(): boolean {
    if (['int', 'void', 'List', 'Any', 'fn'].some((word) => is(word))) return true;
    if (!isName()) return false;
    let ahead = 1;
    if (is('<', ahead)) {
      let open = 0;
      do {
        if (is('<', ahead)) open++;
        else if (is('>', ahead)) open--;
        else if (peek(ahead).kind !== 'name' && ![',', '(', ')', ':'].some((symbol) => is(symbol, ahead))) return false;
        ahead++;
      } while (open && peek(ahead).kind !== 'eof');
    }
    return isName(ahead);
  }

  function primary(): VaExpr {
    const token = peek();
    if (is('-')) {
      take();
      return { kind: 'neg', operand: nested(primary), ...node(token.start) };
    }
    let value: VaExpr;
    if (is('new')) bad(T('新建对象不用写 new，写成 Cat(4, 9) 就行。'));
    if (token.kind === 'number') {
      take();
      value = { kind: 'literal', value: Number(token.text), ...node(token.start) };
    } else if (is('(')) {
      take();
      value = nested(() => expression());
      take(')');
    } else if (is('[')) {
      take();
      const items = separated(']', VA_LIMITS.items, T('一个列表最多直接写 {#0} 个元素，更多的用 push 添加。', VA_LIMITS.items), () => expression());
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
      value = { kind: 'name', name: token.text, ...node(token.start) };
    } else return bad(is('push') ? T('push 没有结果，要单独写成一句：push(items, x);') : T('期望表达式，实际读到「{#0}」。', token.text));
    for (;;) {
      if (is('.')) {
        take();
        const field = name();
        value = { kind: 'field', object: value, name: field.text, at: field, ...node(token.start) };
      } else if (is('[')) {
        take();
        const index = nested(() => expression());
        take(']');
        value = { kind: 'index', list: value, index, ...node(token.start) };
      } else if (is('(')) {
        take();
        const args = separated(')', VA_LIMITS.fields * 2, T('一次调用最多写 {#0} 个实参。', VA_LIMITS.fields * 2), () => expression());
        take(')');
        value = { kind: 'call', callee: value, args, ...node(token.start) };
      } else return value;
    }
  }
  function expression(min = 1): VaExpr {
    let left = primary();
    while ((precedence[peek().text] ?? 0) >= min && peek().kind === 'symbol') {
      const operator = take().text;
      if (operator === '<' && left.kind === 'name' && ['int', 'List', 'Any', 'fn', 'out', 'in'].some((word) => is(word))) bad(T('新建时不用写类型实参，编译器会推出来：写成 {#0}(…) 就行。', left.name), left);
      const right = nested(() => expression(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function braced(word: string): VaStmt {
    if (!is('{')) bad(T('{#0} 的主体需要花括号。', word));
    return nested(statement);
  }
  function statement(): VaStmt {
    const token = peek();
    if (is('{')) {
      take();
      const body: VaStmt[] = [];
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
      let otherwise: VaStmt | undefined;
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
    if (is('class')) bad(T('类只能写在最外层。'));
    if (is('var') || startsType()) {
      const declared = is('var') ? (take(), undefined) : typeHere().type;
      const variable = name();
      if (is('(')) bad(T('函数只能写在最外层。'), variable);
      if (!is('=')) bad(T('声明变量时要写初值，例如 int i = 0;'));
      take('=');
      const value = expression();
      if (is(',')) bad(T('一条声明只写一个变量。'));
      take(';');
      return { kind: 'declare', type: declared, name: variable.text, slot: -1, value, ...node(token.start) };
    }
    if (isName() || is('(')) {
      const target = expression();
      if (is('=')) {
        if (target.kind !== 'name' && target.kind !== 'index' && target.kind !== 'field') bad(T('等号左边只能是变量、列表的一格或者对象的字段。'), target);
        take();
        const value = expression();
        take(';');
        if (target.kind === 'name') return { kind: 'assign', name: target.name, slot: -1, value, ...node(token.start) };
        if (target.kind === 'index') return { kind: 'store', target, value, ...node(token.start) };
        return { kind: 'put', target: target as VaExpr & { kind: 'field' }, value, ...node(token.start) };
      }
      if (target.kind !== 'call') bad(T('单独成句的式子只能是函数调用。'), target);
      take(';');
      return { kind: 'run', value: target, ...node(token.start) };
    }
    return bad(T('这里需要声明、赋值、调用、push、print、if、while、return 或语句块。'));
  }
  /** `Type name (`: a function rather than a variable. */
  function startsFunction(): boolean {
    if (!startsType()) return false;
    const mark = cursor;
    type();
    const yes = isName() && is('(', 1);
    cursor = mark;
    return yes;
  }

  while (peek().kind !== 'eof') {
    const start = peek().start;
    if (is('class')) {
      take();
      const identifier = name();
      let typeParams: Tok[] = [];
      if (is('<')) {
        take();
        if (is('out') || is('in')) bad(T('out 和 in 只能写在 List 的尖括号里；类的类型参数能怎样换，由编译器从字段推出来。'));
        typeParams = separated('>', VA_LIMITS.typeParams, T('类型参数最多写 {#0} 个。', VA_LIMITS.typeParams), name);
        if (!typeParams.length) bad(T('尖括号里至少写一个类型参数，例如 <T>。'));
        take('>');
      }
      const first = tree.written.length;
      let parent: { type: VaType; at: Span } | undefined;
      if (is('extends')) {
        take();
        parent = typeHere();
        if (parent.type.kind !== 'class') bad(T('extends 后面只能写一个类。'), parent.at);
      }
      take('{');
      const fields: Tree['classes'][number]['fields'] = [];
      while (!is('}') && peek().kind !== 'eof') {
        if (fields.length === VA_LIMITS.fields) bad(T('一个类最多写 {#0} 个字段。', VA_LIMITS.fields));
        const mutable = is('var');
        if (mutable) take();
        const { type: declared, at } = typeHere();
        fields.push({ type: declared, name: name(), mutable, at });
        if (is('(')) bad(T('类里只能写字段，函数写在最外层。'));
        take(';');
      }
      take('}');
      const inside = new Set(typeParams.map((param) => param.text));
      for (const written of tree.written.slice(first)) written.inside = inside;
      if (tree.classes.push({ name: identifier, typeParams, parent, fields, start, end: tokens[cursor - 1].end }) > VA_LIMITS.classes) bad(T('类最多写 {#0} 个。', VA_LIMITS.classes), identifier);
    } else if (startsFunction()) {
      const { type: result, at } = typeHere(true);
      const identifier = name();
      take('(');
      const params = separated(')', VA_LIMITS.params, T('每个函数最多 {#0} 个形参。', VA_LIMITS.params), () => ({ ...typeHere(), name: name() }));
      take(')');
      if (!is('{')) bad(T('函数体需要花括号；不支持函数原型。'));
      take('{');
      const body: VaStmt[] = [];
      while (!is('}') && peek().kind !== 'eof') body.push(nested(statement));
      take('}');
      if (tree.functions.push({ name: identifier, params, result, at, body, start, end: tokens[cursor - 1].end }) > VA_LIMITS.functions) bad(T('函数最多写 {#0} 个。', VA_LIMITS.functions), identifier);
    } else tree.main.push(statement());
  }
  if (!tree.main.length) bad(T('还没有主程序：在函数外面写要执行的语句，例如 print(1);'), { start: source.length, end: source.length });
  return tree;
}

/* ------------------------------------------------------------------- names */

/** Replaces the names of type parameters, which the parser reads as classes without arguments. */
const withParams = (type: VaType, inside: ReadonlySet<string>): VaType =>
  type.kind === 'class' && !type.args.length && inside.has(type.name) ? { kind: 'param', name: type.name } : mapParts(type, (part) => withParams(part, inside));

export function parseVariance(source: string): VaProgram {
  const tree = parse(source);
  const classes = new Map<string, ClassDef>();
  const functions = new Map<string, VaFunction>();
  for (const found of tree.classes) {
    if (classes.has(found.name.text)) fail(found.name, T('{#0} 已经声明过了。', found.name.text));
    const inside = new Set<string>();
    for (const param of found.typeParams) {
      if (inside.has(param.text)) fail(param, T('{#0} 已经声明过了。', param.text));
      inside.add(param.text);
    }
    classes.set(found.name.text, {
      name: found.name.text, typeParams: [...inside], start: found.start, end: found.end,
      parent: found.parent && (withParams(found.parent.type, inside) as VaType & { kind: 'class' }),
      fields: found.fields.map((field) => ({ name: field.name.text, type: withParams(field.type, inside), mutable: field.mutable })),
    });
  }
  for (const { typeParams } of tree.classes) for (const param of typeParams) if (classes.has(param.text)) fail(param, T('{#0} 已经声明过了。', param.text));

  function known(type: VaType, at: Span, inside: ReadonlySet<string>): void {
    if (type.kind === 'void') fail(at, T('void 只能写在函数的返回类型上。'));
    if (type.kind === 'class') {
      if (inside.has(type.name)) {
        if (type.args.length) fail(at, T('{#0} 是类型参数，后面不能再写尖括号。', type.name));
        return;
      }
      const def = classes.get(type.name);
      if (!def) return fail(at, T('没有声明过叫 {#0} 的类。', type.name));
      if (def.typeParams.length !== type.args.length) fail(at, T('{#0} 需要 {#1} 个类型实参，这里写了 {#2} 个。', type.name, def.typeParams.length, type.args.length));
      type.args.forEach((arg) => known(arg, at, inside));
    } else if (type.kind === 'list') {
      known(type.of, at, inside);
      if (type.mark !== 'both' && type.of.kind === 'int') fail(at, T('int 没有子类型，List<int> 前面不用写 out 或 in。'));
    } else if (type.kind === 'fn') {
      type.params.forEach((param) => known(param, at, inside));
      if (type.result.kind !== 'void') known(type.result, at, inside);
    }
  }
  const none = new Set<string>();
  for (const { type, at, inside, result } of tree.written) {
    if (words(type) > VA_LIMITS.words) fail(at, T('一个类型最多写 {#0} 个名字，请缩短。', VA_LIMITS.words));
    if (!result || type.kind !== 'void') known(type, at, inside ?? none);
  }
  for (const found of tree.classes) {
    const def = classes.get(found.name.text)!;
    const above = [def.name];
    for (let up = def.parent; up; up = classes.get(up.name)!.parent) {
      if (above.includes(up.name)) fail(found.parent!.at, T('{#0} 绕了一圈又继承了自己。', def.name));
      above.push(up.name);
    }
    const inherited = new Set(above.slice(1).flatMap((name) => classes.get(name)!.fields.map((field) => field.name)));
    for (const [index, field] of found.fields.entries()) {
      if (inherited.has(field.name.text) || found.fields.slice(0, index).some((other) => other.name.text === field.name.text)) fail(field.name, T('{#0} 已经有字段 {#1} 了，请换一个名字。', def.name, field.name.text));
    }
  }
  for (const found of tree.functions) {
    if (functions.has(found.name.text) || classes.has(found.name.text)) fail(found.name, T('{#0} 已经声明过了。', found.name.text));
    functions.set(found.name.text, { name: found.name.text, params: found.params.map((param) => ({ name: param.name.text, type: param.type })), result: found.result, body: found.body, start: found.start, end: found.end });
  }

  /** Gives every variable a place and turns `Cat(…)` into the making of an object. */
  function bind(fn: VaFunction, params: Tok[]) {
    let count = 0;
    const declare = (name: string, scopes: Map<string, number>[], at: Span) => {
      if (functions.has(name) || classes.has(name) || scopes.some((scope) => scope.has(name))) fail(at, T('{#0} 已经声明过了。', name));
      if (count === VA_LIMITS.locals) fail(at, T('一个函数最多 {#0} 个变量，请拆开。', VA_LIMITS.locals));
      scopes[0].set(name, count);
      return count++;
    };
    const find = (name: string, scopes: Map<string, number>[]) => scopes.find((scope) => scope.has(name))?.get(name);
    function use(expr: VaExpr, scopes: Map<string, number>[]): VaExpr {
      switch (expr.kind) {
        case 'name': {
          expr.slot = find(expr.name, scopes);
          if (expr.slot !== undefined || functions.has(expr.name)) return expr;
          if (classes.has(expr.name)) fail(expr, T('{#0} 是一个类，新建对象要写成 {#0}(…)。', expr.name));
          return fail(expr, fn.name === VA_MAIN ? T('没有声明过叫 {#0} 的变量或函数。', expr.name) : T('没有声明过叫 {#0} 的变量或函数；函数里看不到主程序的变量。', expr.name));
        }
        case 'neg': expr.operand = use(expr.operand, scopes); return expr;
        case 'binary':
          expr.left = use(expr.left, scopes);
          expr.right = use(expr.right, scopes);
          return expr;
        case 'field':
          expr.object = use(expr.object, scopes);
          if (![...classes.values()].some((def) => def.fields.some((field) => field.name === expr.name))) fail(expr.at, T('没有一个类有字段 {#0}。', expr.name));
          return expr;
        case 'call': {
          const { callee } = expr;
          if (callee.kind === 'name' && classes.has(callee.name) && find(callee.name, scopes) === undefined) {
            const need = allFields(callee.name, classes).length;
            if (need !== expr.args.length) fail(expr, T('{#0} 一共有 {#1} 个字段，这里写了 {#2} 个。父类的字段写在前面。', callee.name, need, expr.args.length));
            return { kind: 'make', name: callee.name, args: expr.args.map((arg) => use(arg, scopes)), at: callee, id: expr.id, start: expr.start, end: expr.end };
          }
          expr.callee = use(callee, scopes);
          expr.args = expr.args.map((arg) => use(arg, scopes));
          return expr;
        }
        case 'list': expr.items = expr.items.map((item) => use(item, scopes)); return expr;
        case 'index':
          expr.list = use(expr.list, scopes);
          expr.index = use(expr.index, scopes);
          return expr;
        case 'length': expr.list = use(expr.list, scopes); return expr;
        default: return expr;
      }
    }
    function walk(nodes: VaStmt[], scopes: Map<string, number>[]) {
      for (const stmt of nodes) {
        switch (stmt.kind) {
          case 'declare':
            stmt.value = use(stmt.value, scopes);
            stmt.slot = declare(stmt.name, scopes, stmt);
            break;
          case 'assign': {
            stmt.value = use(stmt.value, scopes);
            const slot = find(stmt.name, scopes);
            if (slot === undefined) fail(stmt, T('没有声明过叫 {#0} 的变量，不能给它赋值。', stmt.name));
            stmt.slot = slot!;
            break;
          }
          case 'store':
          case 'put':
            stmt.target = use(stmt.target, scopes) as never;
            stmt.value = use(stmt.value, scopes);
            break;
          case 'push':
            stmt.list = use(stmt.list, scopes);
            stmt.value = use(stmt.value, scopes);
            break;
          case 'return':
            if (fn.name === VA_MAIN) fail(stmt, T('return 只能写在函数里。'));
            if (stmt.value && fn.result.kind === 'void') fail(stmt, T('{#0} 没有返回值，return 后面不能写式子。', fn.name));
            if (!stmt.value && fn.result.kind !== 'void') fail(stmt, T('{#0} 要返回 {#1}，return 后面不能空着。', fn.name, typeText(fn.result)));
            if (stmt.value) stmt.value = use(stmt.value, scopes);
            break;
          case 'print':
          case 'run':
            stmt.value = use(stmt.value, scopes);
            break;
          case 'block':
            walk(stmt.body, [new Map(), ...scopes]);
            break;
          case 'if':
            stmt.condition = use(stmt.condition, scopes);
            walk([stmt.then], scopes);
            if (stmt.otherwise) walk([stmt.otherwise], scopes);
            break;
          case 'while':
            stmt.condition = use(stmt.condition, scopes);
            walk([stmt.body], scopes);
        }
      }
    }
    const outer = new Map<string, number>();
    params.forEach((param) => declare(param.text, [outer], param));
    walk(fn.body, [outer]);
  }
  const returns = (nodes: VaStmt[]): boolean => nodes.some((stmt) =>
    stmt.kind === 'return' || (stmt.kind === 'block' && returns(stmt.body)) || (stmt.kind === 'if' && !!stmt.otherwise && returns([stmt.then]) && returns([stmt.otherwise])));
  for (const found of tree.functions) {
    const fn = functions.get(found.name.text)!;
    bind(fn, found.params.map((param) => param.name));
    if (fn.result.kind !== 'void' && !returns(fn.body)) fail(found.name, T('{#0} 有的路走到最后也没有 return。', fn.name));
  }
  const main: VaFunction = { name: VA_MAIN, params: [], result: VOID, body: tree.main, start: 0, end: source.length };
  bind(main, []);
  return { source, classes, functions, main };
}
export const VA_MAIN = 'main';

/* ----------------------------------------------------------------- classes */

export type ClassType = VaType & { kind: 'class' };
/** The parent of a class type, with its type arguments put in. */
export function parentOf(type: ClassType, classes: ReadonlyMap<string, ClassDef>): ClassType | undefined {
  const { parent, typeParams } = classes.get(type.name)!;
  return parent && (substitute(parent, new Map(typeParams.map((name, index) => [name, type.args[index]]))) as ClassType);
}
/** The type itself, its parent, and so on up to `goal`; undefined when `goal` is not above it. */
export function climb(type: ClassType, goal: string, classes: ReadonlyMap<string, ClassDef>): ClassType[] | undefined {
  const path = [type];
  while (path.at(-1)!.name !== goal) {
    const up = parentOf(path.at(-1)!, classes);
    if (!up) return undefined;
    path.push(up);
  }
  return path;
}
export interface FieldPlace extends FieldDef {
  owner: string;
  slot: number;
  /** The type as written in the class mentions one of its type parameters. */
  open: boolean;
}
/** Every field of an object in the order of its cells: the parent's first. */
export function allFields(name: string, classes: ReadonlyMap<string, ClassDef>): FieldPlace[] {
  const def = classes.get(name)!;
  return fieldsOf({ kind: 'class', name, args: def.typeParams.map((param) => ({ kind: 'param', name: param })) }, classes);
}
export function fieldsOf(type: ClassType, classes: ReadonlyMap<string, ClassDef>): FieldPlace[] {
  const up = parentOf(type, classes);
  const before = up ? fieldsOf(up, classes) : [];
  const { typeParams, fields } = classes.get(type.name)!;
  const by = new Map(typeParams.map((param, index) => [param, type.args[index]]));
  return [...before, ...fields.map((field, index) => ({ ...field, type: substitute(field.type, by), owner: type.name, slot: before.length + index, open: paramsIn(field.type) }))];
}

/* ---------------------------------------------------------------- variance */

export const compose = (outer: Variance, inner: Variance): Variance =>
  outer === 'none' || inner === 'none' ? 'none' : outer === 'exact' || inner === 'exact' ? 'exact' : outer === inner ? 'out' : 'in';
export const join = (a: Variance, b: Variance): Variance => (a === 'none' || a === b ? b : b === 'none' ? a : 'exact');

/** One turn on the way from a field to a type parameter. */
export type Turn =
  | { kind: 'read' | 'write' | 'parent' | 'param' | 'result' | 'list'; sign: Variance }
  | { kind: 'out' | 'in'; sign: Variance }
  | { kind: 'arg'; of: string; param: string; sign: Variance };
export interface Occurrence {
  /** The field, or nothing for the `extends` clause. */
  field?: string;
  mutable?: boolean;
  type: VaType;
  turns: Turn[];
  sign: Variance;
}
export interface ParamVariance {
  owner: string;
  param: string;
  variance: Variance;
  occurrences: Occurrence[];
}
export interface VarianceTable {
  params: ParamVariance[];
  /** The assumption at the start of every round; the last two are equal. */
  rounds: Map<string, Variance>[];
}
export const varianceKey = (owner: string, param: string) => `${owner}.${param}`;

function occurrences(def: ClassDef, param: string, assumed: ReadonlyMap<string, Variance>, classes: ReadonlyMap<string, ClassDef>): Occurrence[] {
  const found: Occurrence[] = [];
  function walk(type: VaType, turns: Turn[], from: Omit<Occurrence, 'turns' | 'sign'>) {
    const go = (part: VaType, turn: Turn) => walk(part, [...turns, turn], from);
    if (type.kind === 'param' && type.name === param) found.push({ ...from, turns, sign: turns.reduce<Variance>((sign, turn) => compose(sign, turn.sign), 'out') });
    if (type.kind === 'list') go(type.of, type.mark === 'both' ? { kind: 'list', sign: 'exact' } : { kind: type.mark, sign: type.mark });
    if (type.kind === 'fn') {
      type.params.forEach((part) => go(part, { kind: 'param', sign: 'in' }));
      go(type.result, { kind: 'result', sign: 'out' });
    }
    if (type.kind === 'class') {
      const { typeParams } = classes.get(type.name)!;
      type.args.forEach((part, index) => go(part, { kind: 'arg', of: type.name, param: typeParams[index], sign: assumed.get(varianceKey(type.name, typeParams[index]))! }));
    }
  }
  if (def.parent) walk(def.parent, [{ kind: 'parent', sign: 'out' }], { type: def.parent });
  for (const field of def.fields) walk(field.type, [field.mutable ? { kind: 'write', sign: 'exact' } : { kind: 'read', sign: 'out' }], { field: field.name, mutable: field.mutable, type: field.type });
  return found;
}

/** Starts from "never used" and repeats until nothing changes, because classes may mention each other. */
export function inferVariance(classes: ReadonlyMap<string, ClassDef>): VarianceTable {
  const all = [...classes.values()].flatMap((def) => def.typeParams.map((param) => ({ def, param })));
  const rounds: Map<string, Variance>[] = [new Map(all.map(({ def, param }) => [varianceKey(def.name, param), 'none']))];
  for (;;) {
    const before = rounds.at(-1)!;
    const after = new Map(all.map(({ def, param }) => [varianceKey(def.name, param), occurrences(def, param, before, classes).reduce<Variance>((sum, item) => join(sum, item.sign), 'none')]));
    rounds.push(after);
    if ([...after].every(([key, value]) => before.get(key) === value)) break;
  }
  const last = rounds.at(-1)!;
  const params = all.map(({ def, param }) => ({ owner: def.name, param, variance: last.get(varianceKey(def.name, param))!, occurrences: occurrences(def, param, last, classes) }));
  const unused = params.find((item) => item.variance === 'none');
  if (unused) fail(classes.get(unused.owner)!, T('{#0} 的类型参数 {#1} 没有真正用到，请去掉它，或者加一个用到它的字段。', unused.owner, unused.param));
  return { params, rounds };
}

/* ----------------------------------------------------------------- subtype */

/** Only equal type arguments; as worked out from the positions; or every type argument taken for `out`. */
export type RuleSet = 'exact' | 'variance' | 'loose';
export interface Judgement {
  /** `=` where only the same type will do. */
  relation: '<:' | '=';
  left: VaType;
  right: VaType;
  ok: boolean;
  rule: 'same' | 'any' | 'climb' | 'args' | 'list' | 'mark' | 'fn' | 'count' | 'none' | 'equal';
  /** The classes on the way up from the left side. */
  path?: ClassType[];
  parts: (Judgement & { role: { kind: 'arg'; name: string; variance: Variance } | { kind: 'element'; mark: Mark } | { kind: 'param'; index: number } | { kind: 'result' } })[];
}
export interface Relation {
  rules: RuleSet;
  classes: ReadonlyMap<string, ClassDef>;
  variances: ReadonlyMap<string, Variance>;
}
const reference = (type: VaType) => type.kind !== 'int' && type.kind !== 'void';

/** Only the rules that follow the positions know the marks; to the others `List<out T>` is a plain `List<T>`. */
export const judge = (left: VaType, right: VaType, by: Relation): Judgement =>
  by.rules === 'variance' ? compare(left, right, by) : compare(withoutMarks(left), withoutMarks(right), by);
function compare(left: VaType, right: VaType, by: Relation): Judgement {
  const base = { relation: '<:' as const, left, right, parts: [] };
  if (left.kind === 'broken' || right.kind === 'broken' || sameType(left, right)) return { ...base, ok: true, rule: 'same' };
  if (right.kind === 'any') return { ...base, ok: reference(left), rule: reference(left) ? 'any' : 'none' };
  /** Compares one part the way its position asks for. */
  const part = <R extends Judgement['parts'][number]['role']>(a: VaType, b: VaType, sign: Variance, role: R): Judgement['parts'][number] => {
    if (sign === 'exact') return { relation: '=', left: a, right: b, ok: a.kind === 'broken' || b.kind === 'broken' || sameType(a, b), rule: 'equal', parts: [], role };
    return { ...(sign === 'in' ? compare(b, a, by) : compare(a, b, by)), role };
  };
  const positions = (sign: Variance): Variance => (by.rules === 'variance' ? sign : by.rules === 'exact' ? 'exact' : 'out');
  const all = (rule: Judgement['rule'], parts: Judgement['parts'], more: Partial<Judgement> = {}): Judgement => ({ ...base, ...more, rule, parts, ok: parts.every((item) => item.ok) });
  if (left.kind === 'class' && right.kind === 'class') {
    const path = climb(left, right.name, by.classes);
    if (!path) return { ...base, ok: false, rule: 'none' };
    const { typeParams } = by.classes.get(right.name)!;
    if (!typeParams.length) return { ...base, path, ok: true, rule: 'climb' };
    const top = path.at(-1)!;
    return all('args', typeParams.map((name, index) => {
      const variance = positions(by.variances.get(varianceKey(right.name, name))!);
      return part(top.args[index], right.args[index], variance, { kind: 'arg', name, variance });
    }), { path });
  }
  if (left.kind === 'list' && right.kind === 'list') {
    if (by.rules !== 'variance') return all('list', [part(left.of, right.of, positions('exact'), { kind: 'element', mark: 'both' })]);
    // What the right side promises must be something the left side can do.
    if (right.mark === 'both' && left.mark !== 'both') return { ...base, ok: false, rule: 'mark' };
    if (right.mark === 'in' && left.mark === 'out') return { ...base, ok: false, rule: 'mark' };
    const role = { kind: 'element', mark: right.mark } as const;
    if (right.mark === 'both') return all('list', [part(left.of, right.of, 'exact', role)]);
    return all('list', [part(right.mark === 'out' && left.mark === 'in' ? ANY : left.of, right.of, right.mark, role)]);
  }
  if (left.kind === 'fn' && right.kind === 'fn') {
    if (left.params.length !== right.params.length) return { ...base, ok: false, rule: 'count' };
    return all('fn', [
      ...left.params.map((param, index) => part(param, right.params[index], positions('in'), { kind: 'param', index } as const)),
      part(left.result, right.result, positions('out'), { kind: 'result' } as const),
    ]);
  }
  return { ...base, ok: false, rule: 'none' };
}

/* --------------------------------------------------------------- reference */

export class VaStop extends Error {
  constructor(message: string, readonly at: Span, readonly limit = false) {
    super(message);
  }
}
export const VA_MESSAGES = {
  turns: () => T('调用和循环一共超过 {#0} 次，已停止。检查循环和递归能不能结束。', VA_LIMITS.turns),
  depth: () => T('函数调用超过 {#0} 层，已停止。', VA_LIMITS.depth),
  prints: () => T('输出超过 {#0} 项，已停止。', VA_LIMITS.prints),
  pushes: () => T('一次运行最多往列表里添加 {#0} 个元素。', VA_LIMITS.pushes),
  index: (index: number, length: number) => T('下标 {#0} 超出范围：列表有 {#1} 个元素。', index, length),
};
export const vaArithmetic = coArithmetic;

export interface VaOutcome {
  output: number[];
  error?: string;
  limited?: boolean;
}
/** The control flow both interpreters share the limits of: a turn is a call or a round of a loop. */
type Thing = number | Thing[] | { made: string; fields: Map<string, Thing> } | { fn: string };

/** Walks the tree with JavaScript values. Fields are looked up by name in the object at hand; no type is looked at. */
export function runVarianceReference(program: VaProgram): VaOutcome {
  const output: number[] = [];
  let turns = 0;
  let pushes = 0;
  let depth = 0;
  const turn = (at: Span) => {
    if (++turns > VA_LIMITS.turns) throw new VaStop(VA_MESSAGES.turns(), at, true);
  };
  const fieldIn = (thing: Thing, name: string, at: Span) => {
    const { made, fields } = thing as { made?: string; fields?: Map<string, Thing> };
    if (!fields?.has(name)) throw new VaStop(made ? T('{#0} 没有字段 {#1}。', made, name) : T('这个值不是对象，没有字段 {#0}。', name), at);
    return fields;
  };
  function evaluate(expr: VaExpr, slots: Thing[]): Thing {
    switch (expr.kind) {
      case 'literal': return expr.value;
      case 'name': return expr.slot === undefined ? { fn: expr.name } : slots[expr.slot];
      case 'neg': {
        const value = evaluate(expr.operand, slots) as number;
        return value === 0 ? 0 : -value;
      }
      case 'binary': {
        const a = evaluate(expr.left, slots) as number;
        const b = evaluate(expr.right, slots) as number;
        try {
          return vaArithmetic(expr.operator, a, b);
        } catch (error) {
          throw new VaStop((error as Error).message, expr);
        }
      }
      case 'field': return fieldIn(evaluate(expr.object, slots), expr.name, expr).get(expr.name)!;
      case 'make': {
        const places = allFields(expr.name, program.classes);
        return { made: expr.name, fields: new Map(expr.args.map((arg, index) => [places[index].name, evaluate(arg, slots)])) };
      }
      case 'call': {
        const target = evaluate(expr.callee, slots) as { fn?: string };
        const args = expr.args.map((arg) => evaluate(arg, slots));
        if (target.fn === undefined) throw new VaStop(T('这个值不是函数，不能调用。'), expr);
        turn(expr);
        if (++depth > VA_LIMITS.depth) throw new VaStop(VA_MESSAGES.depth(), expr, true);
        const result = run(program.functions.get(target.fn)!.body, args);
        depth--;
        return result?.value ?? 0;
      }
      case 'list': return expr.items.map((item) => evaluate(item, slots));
      case 'index': {
        const list = evaluate(expr.list, slots) as Thing[];
        const index = evaluate(expr.index, slots) as number;
        if (index < 0 || index >= list.length) throw new VaStop(VA_MESSAGES.index(index, list.length), expr);
        return list[index];
      }
      case 'length': return (evaluate(expr.list, slots) as Thing[]).length;
    }
  }
  function run(nodes: VaStmt[], slots: Thing[]): { value?: Thing } | undefined {
    for (const stmt of nodes) {
      switch (stmt.kind) {
        case 'declare':
        case 'assign':
          slots[stmt.slot] = evaluate(stmt.value, slots);
          break;
        case 'store': {
          const list = evaluate(stmt.target.list, slots) as Thing[];
          const index = evaluate(stmt.target.index, slots) as number;
          const value = evaluate(stmt.value, slots);
          if (index < 0 || index >= list.length) throw new VaStop(VA_MESSAGES.index(index, list.length), stmt);
          list[index] = value;
          break;
        }
        case 'put': {
          const object = evaluate(stmt.target.object, slots);
          const value = evaluate(stmt.value, slots);
          fieldIn(object, stmt.target.name, stmt).set(stmt.target.name, value);
          break;
        }
        case 'push': {
          const list = evaluate(stmt.list, slots) as Thing[];
          const value = evaluate(stmt.value, slots);
          if (++pushes > VA_LIMITS.pushes) throw new VaStop(VA_MESSAGES.pushes(), stmt, true);
          list.push(value);
          break;
        }
        case 'print': {
          const value = evaluate(stmt.value, slots) as number;
          if (output.length === VA_LIMITS.prints) throw new VaStop(VA_MESSAGES.prints(), stmt, true);
          output.push(value);
          break;
        }
        case 'run':
          evaluate(stmt.value, slots);
          break;
        case 'return': return { value: stmt.value && evaluate(stmt.value, slots) };
        case 'block': {
          const result = run(stmt.body, slots);
          if (result) return result;
          break;
        }
        case 'if': {
          const branch = evaluate(stmt.condition, slots) ? stmt.then : stmt.otherwise;
          const result = branch && run([branch], slots);
          if (result) return result;
          break;
        }
        case 'while':
          while (evaluate(stmt.condition, slots)) {
            const result = run([stmt.body], slots);
            if (result) return result;
            turn(stmt);
          }
      }
    }
    return undefined;
  }
  try {
    run(program.main.body, []);
    return { output };
  } catch (error) {
    if (error instanceof VaStop) return { output, error: error.message, limited: error.limit || undefined };
    throw error;
  }
}
