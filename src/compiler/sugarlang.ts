import { T } from '../i18n';
import { CompileError, type NodeBase } from './model';

// The dialect of lab 61, a small subset of Java: int, boolean, Integer, arrays and List<Integer>, with the sugar
// that javac removes before it writes bytecode: the enhanced for loop, varargs, boxing, compound assignment and
// ++ on boxed values, and assert. This file holds the scanner, the parser, the types with constant folding, the
// rules about unreachable statements, and a reference interpreter that gives every form its meaning directly.

export const SU_LIMITS = {
  source: 2000,
  functions: 8,
  params: 4,
  locals: 16,
  items: 8,
  cells: 64,
  turns: 3000,
  depth: 40,
  prints: 200,
};
export const SU_INT = 2 ** 31;

export type SuType = 'int' | 'boolean' | 'Integer' | 'int[]' | 'Integer[]' | 'List<Integer>' | 'void' | 'null' | 'Object' | 'Iterator' | 'AssertionError';
export const elementOf = (type: SuType): 'int' | 'Integer' | undefined => (type === 'int[]' ? 'int' : type === 'Integer[]' || type === 'List<Integer>' ? 'Integer' : undefined);
export const isRef = (type: SuType) => type !== 'int' && type !== 'boolean' && type !== 'void';

export interface SuVar {
  name: string;
  type: SuType;
  final: boolean;
  /** A final variable whose value is known while compiling; it never gets a place at run time. */
  constant?: number;
  /** Made by the compiler. */
  made?: boolean;
}
type Base = NodeBase & {
  type: SuType;
  /** Known while compiling; booleans are 0 and 1. */
  constant?: number;
  /** The number of the rewriting step that made this node. */
  made?: number;
};
export type SuExpr = Base & (
  | { kind: 'literal'; value: number }
  | { kind: 'null' }
  | { kind: 'name'; name: string; ref: SuVar }
  | { kind: 'unary'; operator: '-' | '!'; operand: SuExpr }
  | { kind: 'step'; operator: '+' | '-'; prefix: boolean; target: SuTarget }
  | { kind: 'binary'; operator: string; left: SuExpr; right: SuExpr; on: 'int' | 'boolean' | 'ref' }
  | { kind: 'choose'; condition: SuExpr; then: SuExpr; otherwise: SuExpr }
  | { kind: 'assign'; target: SuTarget; operator?: string; value: SuExpr }
  | { kind: 'index'; array: SuExpr; index: SuExpr }
  | { kind: 'length'; array: SuExpr }
  | { kind: 'call'; name: string; args: SuExpr[]; params: SuType[]; /** The element type when the last arguments still have to be packed. */ pack?: 'int' | 'Integer' }
  | { kind: 'array'; of: 'int' | 'Integer'; items: SuExpr[] }
  | { kind: 'fresh'; of: 'int' | 'Integer'; size: SuExpr }
  | { kind: 'listof'; items: SuExpr[] }
  | { kind: 'method'; object: SuExpr; name: 'size' | 'get' | 'iterator' | 'hasNext' | 'next'; args: SuExpr[] }
  // Only the compiler writes these.
  | { kind: 'box'; value: SuExpr }
  | { kind: 'unbox'; value: SuExpr }
  | { kind: 'cast'; value: SuExpr }
  | { kind: 'let'; defs: SuStmt[]; value: SuExpr }
  | { kind: 'assertsoff' }
);
export type SuTarget = SuExpr & ({ kind: 'name' } | { kind: 'index' });
export type SuStmt = NodeBase & { made?: number } & (
  | { kind: 'declare'; variable: SuVar; value: SuExpr }
  | { kind: 'run'; value: SuExpr }
  | { kind: 'block'; body: SuStmt[] }
  | { kind: 'if'; condition: SuExpr; then: SuStmt; otherwise?: SuStmt }
  | { kind: 'while'; condition: SuExpr; body: SuStmt }
  | { kind: 'for'; init: SuStmt[]; condition?: SuExpr; step: SuStmt[]; body: SuStmt }
  | { kind: 'foreach'; variable: SuVar; from: SuExpr; body: SuStmt }
  | { kind: 'break' }
  | { kind: 'continue' }
  | { kind: 'return'; value?: SuExpr }
  | { kind: 'assert'; condition: SuExpr }
  /** Throws an AssertionError; only the compiler writes it. */
  | { kind: 'throw' }
);
export interface SuFunction {
  name: string;
  params: SuVar[];
  varargs: boolean;
  result: SuType;
  body: SuStmt[];
  start: number;
  end: number;
}
export interface SuProgram {
  source: string;
  functions: SuFunction[];
}
export const SU_MAIN = 'run';

interface Span {
  start: number;
  end: number;
}
export const suFail = (at: Span, message: string): never => {
  throw new CompileError({ stage: 'desugar', message, start: at.start, end: at.end });
};
const fail = suFail;

/* -------------------------------------------------------------- arithmetic */

/** What int arithmetic gives in Java: 32 bits, wrapping around. Nothing for a division by 0. */
export function suArithmetic(operator: string, a: number, b: number): number | undefined {
  switch (operator) {
    case '+': return (a + b) | 0;
    case '-': return (a - b) | 0;
    case '*': return Math.imul(a, b);
    case '/': return b === 0 ? undefined : (a / b) | 0;
    case '%': return b === 0 ? undefined : (a % b) | 0;
    case '<': return +(a < b);
    case '<=': return +(a <= b);
    case '>': return +(a > b);
    case '>=': return +(a >= b);
    case '==': return +(a === b);
    default: return +(a !== b);
  }
}

/* ----------------------------------------------------------------- scanner */

interface Tok extends Span {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
}
const SYMBOLS = ['...', '>>', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '->', '+', '-', '*', '/', '%', '=', '<', '>', '!', '?', ':', '(', ')', '{', '}', '[', ']', ',', ';', '.', '&', '|', '^', '~'];
const MISSING = new Set(['->', '&', '|', '^', '~', '>>']);
const KEYWORDS = new Set(['int', 'boolean', 'Integer', 'List', 'void', 'final', 'if', 'else', 'while', 'for', 'break', 'continue', 'return', 'assert', 'new', 'null', 'true', 'false', 'print', 'class', 'static', 'do', 'switch', 'try', 'throw', 'long', 'double', 'float', 'char', 'byte', 'short', 'String', 'var', 'this']);
const ABSENT = new Set(['class', 'static', 'do', 'switch', 'try', 'throw', 'long', 'double', 'float', 'char', 'byte', 'short', 'String', 'var', 'this']);

function scan(source: string): Tok[] {
  if (source.length > SU_LIMITS.source) fail({ start: SU_LIMITS.source, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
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
    if (MISSING.has(found) || ABSENT.has(found)) fail(token, T('本页的方言没有 {#0}，请换一种写法。', found));
    if (token.kind === 'number' && /[A-Za-z_]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && Number(found) >= SU_INT) fail(token, T('int 只有 32 位，最大是 2147483647。'));
    if (token.kind === 'number' && /^0\d/.test(found)) fail(token, T('整数前面不要写 0：在 Java 里那表示八进制。'));
    tokens.push(token);
    at = token.end;
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* ------------------------------------------------------------------ parser */

/** The tree before names and types are known: `ref`, `type` and the like still hold these. */
const UNKNOWN: SuVar = { name: '?', type: 'void', final: false };
interface RawFunction {
  name: Tok;
  params: { type: SuType; name: Tok }[];
  varargs: boolean;
  result: SuType;
  body: SuStmt[];
  start: number;
  end: number;
}
const precedence: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
const ASSIGNS = new Set(['=', '+=', '-=', '*=', '/=', '%=']);

function parse(source: string): { functions: RawFunction[]; main: SuStmt[] } {
  const tokens = scan(source);
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  const functions: RawFunction[] = [];
  const main: SuStmt[] = [];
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
  const typed = (start: number) => ({ ...node(start), type: 'void' as SuType });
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
  const startsType = () => is('int') || is('boolean') || is('Integer') || (is('List') && !is('.', 1)) || is('void') || is('final');
  function type(result = false): SuType {
    const token = peek();
    if (is('void') && result) return take(), 'void';
    if (is('List')) {
      take();
      if (!is('<') || !is('Integer', 1) || !is('>', 2)) bad(T('本页的列表只有 List<Integer>；List<int> 在 Java 里不能写，要写成 Integer。'), { start: token.start, end: peek().end });
      cursor += 3;
      return 'List<Integer>';
    }
    if (!is('int') && !is('boolean') && !is('Integer')) bad(T('这里需要一个类型：int、boolean、Integer、int[]、Integer[] 或者 List<Integer>。'));
    const word = take().text as 'int' | 'boolean' | 'Integer';
    if (!is('[')) return word;
    if (word === 'boolean') return bad(T('本页没有 boolean[]，数组里只能放 int 或者 Integer。'), token);
    take();
    take(']');
    if (is('[')) bad(T('本页没有数组的数组。'));
    return `${word}[]`;
  }

  const items = () => separated('}', SU_LIMITS.items, T('一次最多直接写 {#0} 个元素。', SU_LIMITS.items), () => expression());
  const args = () => {
    take('(');
    const found = separated(')', SU_LIMITS.items, T('一次调用最多写 {#0} 个实参。', SU_LIMITS.items), () => expression());
    take(')');
    return found;
  };
  function primary(): SuExpr {
    const token = peek();
    if (is('-') || is('!')) {
      take();
      const operand = nested(primary);
      return { kind: 'unary', operator: token.text as '-' | '!', operand, ...typed(token.start) };
    }
    if (is('++') || is('--')) {
      take();
      const target = asTarget(nested(primary));
      return { kind: 'step', operator: token.text[0] as '+' | '-', prefix: true, target, ...typed(token.start) };
    }
    let value: SuExpr;
    if (token.kind === 'number') {
      take();
      value = { kind: 'literal', value: Number(token.text), ...typed(token.start), type: 'int' };
    } else if (is('true') || is('false')) {
      take();
      value = { kind: 'literal', value: +(token.text === 'true'), ...typed(token.start), type: 'boolean' };
    } else if (is('null')) {
      take();
      value = { kind: 'null', ...typed(token.start), type: 'null' };
    } else if (is('(')) {
      take();
      value = nested(() => expression());
      take(')');
      value = { ...value, start: token.start, end: tokens[cursor - 1].end };
    } else if (is('new')) {
      take();
      const of = is('Integer') ? 'Integer' : 'int';
      if (!is('int') && !is('Integer')) bad(T('new 后面只能写 int[…] 或者 Integer[…]。'));
      take();
      take('[');
      if (is(']')) {
        take();
        take('{');
        const found = items();
        take('}');
        value = { kind: 'array', of, items: found, ...typed(token.start) };
      } else {
        const size = nested(() => expression());
        take(']');
        value = { kind: 'fresh', of, size, ...typed(token.start) };
      }
    } else if (is('List')) {
      take();
      take('.');
      if (!is('of')) bad(T('列表只能用 List.of(…) 新建。'));
      take();
      value = { kind: 'listof', items: args(), ...typed(token.start) };
    } else if (is('print') || (isName() && is('(', 1))) {
      take();
      value = { kind: 'call', name: token.text, args: args(), params: [], ...typed(token.start) };
    } else if (isName()) {
      take();
      value = { kind: 'name', name: token.text, ref: UNKNOWN, ...typed(token.start) };
    } else return bad(T('期望表达式，实际读到「{#0}」。', token.text));
    for (;;) {
      if (is('.')) {
        take();
        const member = peek();
        if (is('length')) {
          take();
          value = { kind: 'length', array: value, ...typed(token.start) };
        } else if (is('size') || is('get')) {
          take();
          const found = args();
          if (found.length !== (member.text === 'get' ? 1 : 0)) bad(member.text === 'get' ? T('get 要写一个下标，例如 list.get(0)。') : T('size() 的括号里不写东西。'), member);
          value = { kind: 'method', object: value, name: member.text as 'size' | 'get', args: found, ...typed(token.start) };
        } else bad(T('点号后面只能是数组的 length，或者列表的 size() 和 get(…)。'));
      } else if (is('[')) {
        take();
        const index = nested(() => expression());
        take(']');
        value = { kind: 'index', array: value, index, ...typed(token.start) };
      } else if (is('++') || is('--')) {
        const { text } = take();
        value = { kind: 'step', operator: text[0] as '+' | '-', prefix: false, target: asTarget(value), ...typed(token.start) };
      } else return value;
    }
  }
  function asTarget(value: SuExpr): SuTarget {
    if (value.kind !== 'name' && value.kind !== 'index') bad(T('只能改变量或者数组的一格。'), value);
    return value as SuTarget;
  }
  function binary(min: number): SuExpr {
    let left = primary();
    while ((precedence[peek().text] ?? 0) >= min && peek().kind === 'symbol') {
      const operator = take().text;
      const right = nested(() => binary(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, on: 'int', ...typed(left.start) };
    }
    return left;
  }
  function expression(): SuExpr {
    const left = binary(1);
    if (is('?')) {
      take();
      const then = nested(expression);
      take(':');
      const otherwise = nested(expression);
      return { kind: 'choose', condition: left, then, otherwise, ...typed(left.start) };
    }
    if (peek().kind === 'symbol' && ASSIGNS.has(peek().text)) {
      const target = asTarget(left);
      const operator = take().text.slice(0, -1) || undefined;
      const value = nested(expression);
      return { kind: 'assign', target, operator, value, ...typed(left.start) };
    }
    return left;
  }
  const body = (word: string) => {
    if (!is('{')) bad(T('{#0} 的主体需要花括号。', word));
    return nested(statement);
  };
  function declaration(): SuStmt {
    const { start } = peek();
    const final = is('final');
    if (final) take();
    const declared = type();
    const variable = name();
    if (is('(')) bad(T('函数只能写在最外层。'), variable);
    if (!is('=')) bad(T('声明变量时要写初值，例如 int i = 0;'));
    take('=');
    let value: SuExpr;
    if (is('{')) {
      const at = take();
      const found = items();
      take('}');
      if (!declared.endsWith('[]')) bad(T('花括号里的初值只能给数组。'), at);
      value = { kind: 'array', of: declared === 'int[]' ? 'int' : 'Integer', items: found, ...typed(at.start) };
    } else value = expression();
    if (is(',')) bad(T('一条声明只写一个变量。'));
    return { kind: 'declare', variable: { name: variable.text, type: declared, final }, value, ...node(start) };
  }
  function effect(): SuStmt {
    const { start } = peek();
    const value = expression();
    if (value.kind !== 'call' && value.kind !== 'assign' && value.kind !== 'step') bad(T('单独成句的式子只能是调用、赋值、++ 或者 --。'), value);
    return { kind: 'run', value, ...node(start) };
  }
  function statement(): SuStmt {
    const token = peek();
    if (is('{')) {
      take();
      const found: SuStmt[] = [];
      while (!is('}') && peek().kind !== 'eof') found.push(nested(statement));
      take('}');
      return { kind: 'block', body: found, ...node(token.start) };
    }
    if (is('if') || is('while')) {
      take();
      take('(');
      const condition = expression();
      take(')');
      const then = body(token.text);
      if (token.text === 'while') return { kind: 'while', condition, body: then, ...node(token.start) };
      let otherwise: SuStmt | undefined;
      if (is('else')) {
        take();
        otherwise = is('if') ? nested(statement) : body('else');
      }
      return { kind: 'if', condition, then, otherwise, ...node(token.start) };
    }
    if (is('for')) {
      take();
      take('(');
      const mark = cursor;
      if (startsType()) {
        const final = is('final');
        if (final) take();
        const declared = type();
        const variable = name();
        if (is(':')) {
          take();
          const from = expression();
          take(')');
          return { kind: 'foreach', variable: { name: variable.text, type: declared, final }, from, body: body('for'), ...node(token.start) };
        }
        cursor = mark;
      }
      const init = is(';') ? [] : [startsType() ? declaration() : effect()];
      take(';');
      const condition = is(';') ? undefined : expression();
      take(';');
      const step = is(')') ? [] : separated(')', 3, T('for 的最后一部分最多写 3 个式子。'), effect);
      take(')');
      return { kind: 'for', init, condition, step, body: body('for'), ...node(token.start) };
    }
    if (is('break') || is('continue')) {
      take();
      take(';');
      return { kind: token.text as 'break' | 'continue', ...node(token.start) };
    }
    if (is('return')) {
      take();
      const value = is(';') ? undefined : expression();
      take(';');
      return { kind: 'return', value, ...node(token.start) };
    }
    if (is('assert')) {
      take();
      const condition = expression();
      if (is(':')) bad(T('本页的 assert 只写条件，不写后面的说明。'));
      take(';');
      return { kind: 'assert', condition, ...node(token.start) };
    }
    const found = startsType() ? declaration() : effect();
    take(';');
    return { ...found, end: tokens[cursor - 1].end };
  }

  while (peek().kind !== 'eof') {
    const { start } = peek();
    const mark = cursor;
    if (startsType() && !is('final')) {
      const result = type(true);
      if (isName() && is('(', 1)) {
        const identifier = name();
        take('(');
        let varargs = false;
        const params = separated(')', SU_LIMITS.params, T('每个函数最多 {#0} 个形参。', SU_LIMITS.params), () => {
          if (varargs) bad(T('个数不定的形参要写在最后。'));
          let declared = type();
          if (is('...')) {
            if (declared !== 'int' && declared !== 'Integer') bad(T('… 前面只能写 int 或者 Integer。'));
            take();
            varargs = true;
            declared = `${declared as 'int' | 'Integer'}[]`;
          }
          return { type: declared, name: name() };
        });
        take(')');
        if (!is('{')) bad(T('函数体需要花括号；不支持函数原型。'));
        take('{');
        const found: SuStmt[] = [];
        while (!is('}') && peek().kind !== 'eof') found.push(nested(statement));
        take('}');
        if (functions.push({ name: identifier, params, varargs, result, body: found, start, end: tokens[cursor - 1].end }) > SU_LIMITS.functions) bad(T('函数最多写 {#0} 个。', SU_LIMITS.functions), identifier);
        continue;
      }
      if (result === 'void') bad(T('void 只能写在函数的返回类型上。'), { start, end: peek().end });
      cursor = mark;
    }
    main.push(statement());
  }
  if (!main.length) bad(T('还没有主程序：在函数外面写要执行的语句，例如 print(1);'), { start: source.length, end: source.length });
  return { functions, main };
}

/* --------------------------------------------------------- names and types */

export const typeWord = (type: SuType) => (type === 'null' ? 'null' : type);
/** Whether a value of one type may be handed over where another is wanted, boxing and unboxing included. */
const fits = (from: SuType, to: SuType) =>
  from === to || (from === 'null' && isRef(to)) || (from === 'int' && to === 'Integer') || (from === 'Integer' && to === 'int');

export function parseSugar(source: string): SuProgram {
  const raw = parse(source);
  const signatures = new Map<string, RawFunction>();
  for (const fn of raw.functions) {
    if (signatures.has(fn.name.text)) fail(fn.name, T('{#0} 已经声明过了。', fn.name.text));
    signatures.set(fn.name.text, fn);
  }

  function attribute(name: string, params: SuVar[], places: Tok[], result: SuType, nodes: SuStmt[], at: Span) {
    let count = 0;
    const declare = (variable: SuVar, scopes: Map<string, SuVar>[], where: Span) => {
      if (signatures.has(variable.name) || scopes.some((scope) => scope.has(variable.name))) fail(where, T('{#0} 已经声明过了。', variable.name));
      if (++count > SU_LIMITS.locals) fail(where, T('一个函数最多 {#0} 个变量，请拆开。', SU_LIMITS.locals));
      scopes[0].set(variable.name, variable);
    };
    const want = (expr: SuExpr, type: SuType) => {
      if (expr.type === 'void') fail(expr, T('{#0} 没有返回值，不能当值用。', source.slice(expr.start, expr.end)));
      if (!fits(expr.type, type)) fail(expr, T('这里要 {#0}，{#1} 的类型却是 {#2}。', type, source.slice(expr.start, expr.end), typeWord(expr.type)));
    };
    /** Fills in the type, the variable behind a name, and the value when it is already known. */
    function use(expr: SuExpr, scopes: Map<string, SuVar>[]): SuExpr {
      switch (expr.kind) {
        case 'literal': expr.constant = expr.value; break;
        case 'null': break;
        case 'name': {
          const found = scopes.find((scope) => scope.has(expr.name))?.get(expr.name);
          if (!found) return fail(expr, name === SU_MAIN ? T('没有声明过叫 {#0} 的变量。', expr.name) : T('没有声明过叫 {#0} 的变量；函数里看不到主程序的变量。', expr.name));
          expr.ref = found;
          expr.type = found.type;
          expr.constant = found.constant;
          break;
        }
        case 'unary':
          use(expr.operand, scopes);
          expr.type = expr.operator === '-' ? 'int' : 'boolean';
          want(expr.operand, expr.type);
          if (expr.operand.constant !== undefined) expr.constant = expr.operator === '-' ? -expr.operand.constant | 0 : +!expr.operand.constant;
          break;
        case 'step':
          change(expr.target, scopes);
          if (expr.target.type !== 'int' && expr.target.type !== 'Integer') fail(expr.target, T('这里要 {#0}，{#1} 的类型却是 {#2}。', 'int', source.slice(expr.target.start, expr.target.end), typeWord(expr.target.type)));
          expr.type = expr.target.type;
          break;
        case 'binary': {
          const { left, right, operator } = expr;
          use(left, scopes);
          use(right, scopes);
          expr.type = /^(?:[-+*/%])$/.test(operator) ? 'int' : 'boolean';
          if (operator === '&&' || operator === '||') {
            expr.on = 'boolean';
            want(left, 'boolean');
            want(right, 'boolean');
            if (left.constant !== undefined && right.constant !== undefined) expr.constant = operator === '&&' ? left.constant && right.constant : left.constant || right.constant;
            break;
          }
          const equality = operator === '==' || operator === '!=';
          if (equality && left.type === 'boolean') {
            expr.on = 'boolean';
            want(right, 'boolean');
          } else if (equality && isRef(left.type) && isRef(right.type)) {
            // Two references: whether it is the same object, not the same number.
            expr.on = 'ref';
            if (left.type !== right.type && left.type !== 'null' && right.type !== 'null') fail(expr, T('{#0} 和 {#1} 不能比较是不是同一个。', typeWord(left.type), typeWord(right.type)));
          } else {
            expr.on = 'int';
            want(left, 'int');
            want(right, 'int');
          }
          if (expr.on !== 'ref' && left.constant !== undefined && right.constant !== undefined) expr.constant = suArithmetic(operator, left.constant, right.constant);
          break;
        }
        case 'choose': {
          const { condition, then, otherwise } = expr;
          use(condition, scopes);
          want(condition, 'boolean');
          use(then, scopes);
          use(otherwise, scopes);
          for (const part of [then, otherwise]) if (part.type === 'void') want(part, 'int');
          const [a, b] = [then.type, otherwise.type];
          // Java's rule: one side int and the other Integer gives int, so the Integer is unboxed; with null it is Integer.
          if (a === b) expr.type = a;
          else if ((a === 'int' && b === 'Integer') || (a === 'Integer' && b === 'int')) expr.type = 'int';
          else if (a === 'null' || b === 'null') expr.type = a === 'null' ? (b === 'int' ? 'Integer' : b) : a === 'int' ? 'Integer' : a;
          else fail(expr, T('冒号两边一个是 {#0}，一个是 {#1}，合不成一个类型。', typeWord(a), typeWord(b)));
          if (expr.type === 'null' || (expr.type === 'Integer' && (a === 'null' || b === 'null') && (a === 'boolean' || b === 'boolean'))) fail(expr, T('冒号两边一个是 {#0}，一个是 {#1}，合不成一个类型。', typeWord(a), typeWord(b)));
          if (!isRef(expr.type) && condition.constant !== undefined && then.constant !== undefined && otherwise.constant !== undefined) expr.constant = condition.constant ? then.constant : otherwise.constant;
          break;
        }
        case 'assign':
          change(expr.target, scopes);
          use(expr.value, scopes);
          expr.type = expr.target.type;
          if (expr.operator) {
            want(expr.target, 'int');
            want(expr.value, 'int');
          } else want(expr.value, expr.type);
          break;
        case 'index':
          use(expr.array, scopes);
          use(expr.index, scopes);
          if (expr.array.type !== 'int[]' && expr.array.type !== 'Integer[]') fail(expr.array, T('{#0} 的类型是 {#1}，不是数组。', source.slice(expr.array.start, expr.array.end), typeWord(expr.array.type)));
          want(expr.index, 'int');
          expr.type = elementOf(expr.array.type)!;
          break;
        case 'length':
          use(expr.array, scopes);
          if (expr.array.type !== 'int[]' && expr.array.type !== 'Integer[]') fail(expr.array, T('{#0} 的类型是 {#1}，不是数组。', source.slice(expr.array.start, expr.array.end), typeWord(expr.array.type)));
          expr.type = 'int';
          break;
        case 'call': {
          for (const arg of expr.args) use(arg, scopes);
          if (expr.name === 'print') {
            if (expr.args.length !== 1) fail(expr, T('print 的括号里写一个值。'));
            const [arg] = expr.args;
            expr.params = [arg.type === 'boolean' ? 'boolean' : 'int'];
            want(arg, expr.params[0]);
            expr.type = 'void';
            break;
          }
          const fn = signatures.get(expr.name);
          if (!fn) return fail(expr, T('没有声明过叫 {#0} 的函数。', expr.name));
          expr.params = fn.params.map((param) => param.type);
          expr.type = fn.result;
          const fixed = fn.params.length - (fn.varargs ? 1 : 0);
          const last = expr.args.at(-1);
          const whole = !fn.varargs || (expr.args.length === fn.params.length && !!last && (last.type === expr.params[fixed] || last.type === 'null'));
          if (whole ? expr.args.length !== fn.params.length : expr.args.length < fixed) {
            fail(expr, fn.varargs ? T('{#0} 至少要 {#1} 个实参，这里写了 {#2} 个。', expr.name, fixed, expr.args.length) : T('{#0} 需要 {#1} 个实参，这里写了 {#2} 个。', expr.name, fn.params.length, expr.args.length));
          }
          if (!whole) expr.pack = elementOf(expr.params[fixed])!;
          expr.args.forEach((arg, index) => want(arg, !whole && index >= fixed ? expr.pack! : expr.params[index]));
          break;
        }
        case 'array':
        case 'listof':
          for (const item of expr.items) {
            use(item, scopes);
            want(item, expr.kind === 'array' ? expr.of : 'Integer');
            if (expr.kind === 'listof' && item.type === 'null') fail(item, T('List.of 里不能放 null。'));
          }
          expr.type = expr.kind === 'array' ? `${expr.of}[]` : 'List<Integer>';
          break;
        case 'fresh':
          use(expr.size, scopes);
          want(expr.size, 'int');
          expr.type = `${expr.of}[]`;
          break;
        case 'method':
          use(expr.object, scopes);
          if (expr.object.type !== 'List<Integer>') fail(expr.object, T('{#0} 的类型是 {#1}，不是列表。', source.slice(expr.object.start, expr.object.end), typeWord(expr.object.type)));
          for (const arg of expr.args) {
            use(arg, scopes);
            want(arg, 'int');
          }
          expr.type = expr.name === 'size' ? 'int' : 'Integer';
          break;
        default: throw new Error(`Not written by the reader: ${expr.kind}`);
      }
      return expr;
    }
    function change(target: SuTarget, scopes: Map<string, SuVar>[]) {
      use(target, scopes);
      if (target.kind === 'name' && target.ref.final) fail(target, T('{#0} 写了 final，不能再改。', target.name));
    }
    function walk(list: SuStmt[], scopes: Map<string, SuVar>[], loops: number) {
      for (const stmt of list) {
        switch (stmt.kind) {
          case 'declare': {
            const { variable } = stmt;
            use(stmt.value, scopes);
            want(stmt.value, variable.type);
            if (variable.final && !isRef(variable.type) && !isRef(stmt.value.type)) variable.constant = stmt.value.constant;
            declare(variable, scopes, stmt);
            break;
          }
          case 'run': use(stmt.value, scopes); break;
          case 'block': walk(stmt.body, [new Map(), ...scopes], loops); break;
          case 'if':
            use(stmt.condition, scopes);
            want(stmt.condition, 'boolean');
            walk([stmt.then], scopes, loops);
            if (stmt.otherwise) walk([stmt.otherwise], scopes, loops);
            break;
          case 'while':
            use(stmt.condition, scopes);
            want(stmt.condition, 'boolean');
            walk([stmt.body], scopes, loops + 1);
            break;
          case 'for': {
            const inner = [new Map<string, SuVar>(), ...scopes];
            walk(stmt.init, inner, loops);
            if (stmt.condition) {
              use(stmt.condition, inner);
              want(stmt.condition, 'boolean');
            }
            walk(stmt.step, inner, loops);
            walk([stmt.body], inner, loops + 1);
            break;
          }
          case 'foreach': {
            use(stmt.from, scopes);
            const of = elementOf(stmt.from.type);
            if (!of) fail(stmt.from, T('冒号后面要一个数组或者列表，{#0} 的类型却是 {#1}。', source.slice(stmt.from.start, stmt.from.end), typeWord(stmt.from.type)));
            if (!fits(of!, stmt.variable.type)) fail(stmt, T('取出来的是 {#0}，不能放进类型是 {#1} 的 {#2}。', of!, stmt.variable.type, stmt.variable.name));
            const inner = [new Map<string, SuVar>(), ...scopes];
            declare(stmt.variable, inner, stmt);
            walk([stmt.body], inner, loops + 1);
            break;
          }
          case 'break':
          case 'continue':
            if (!loops) fail(stmt, T('{#0} 只能写在循环里。', stmt.kind));
            break;
          case 'return':
            if (name === SU_MAIN) fail(stmt, T('return 只能写在函数里。'));
            if (stmt.value && result === 'void') fail(stmt, T('{#0} 没有返回值，return 后面不能写式子。', name));
            if (!stmt.value && result !== 'void') fail(stmt, T('{#0} 要返回 {#1}，return 后面不能空着。', name, result));
            if (stmt.value) {
              use(stmt.value, scopes);
              want(stmt.value, result);
            }
            break;
          case 'assert':
            use(stmt.condition, scopes);
            want(stmt.condition, 'boolean');
        }
      }
    }
    const outer = new Map<string, SuVar>();
    params.forEach((param, index) => declare(param, [outer], places[index]));
    walk(nodes, [outer], 0);
    if (completes(nodes) && result !== 'void') fail(at, T('{#0} 有的路走到最后也没有 return。', name));
  }

  /** Java's rules for whether a statement can finish normally. A statement that cannot be reached is an error. */
  function completes(nodes: SuStmt[]): boolean {
    let alive = true;
    for (const stmt of nodes) {
      if (!alive) fail(stmt, T('这一句永远执行不到，Java 不让它通过编译。'));
      alive = finishes(stmt);
    }
    return alive;
  }
  function finishes(stmt: SuStmt): boolean {
    switch (stmt.kind) {
      case 'block': return completes(stmt.body);
      case 'if': {
        const then = finishes(stmt.then);
        const otherwise = stmt.otherwise ? finishes(stmt.otherwise) : true;
        return then || otherwise;
      }
      case 'while':
      case 'for': {
        const known = stmt.condition ? stmt.condition.constant : 1;
        if (known === 0) fail(stmt.body, T('这一句永远执行不到，Java 不让它通过编译。'));
        finishes(stmt.body);
        return known === undefined || breaks([stmt.body]);
      }
      case 'foreach': finishes(stmt.body); return true;
      case 'break':
      case 'continue':
      case 'return': return false;
      default: return true;
    }
  }
  /** Whether a `break` in here leaves the loop around these statements. */
  const breaks = (nodes: SuStmt[]): boolean => nodes.some((stmt) =>
    stmt.kind === 'break' || (stmt.kind === 'block' && breaks(stmt.body)) || (stmt.kind === 'if' && breaks(stmt.otherwise ? [stmt.then, stmt.otherwise] : [stmt.then])));

  const functions = raw.functions.map((fn): SuFunction => ({
    name: fn.name.text, params: fn.params.map((param) => ({ name: param.name.text, type: param.type, final: false })), varargs: fn.varargs, result: fn.result, body: fn.body, start: fn.start, end: fn.end,
  }));
  if (signatures.has(SU_MAIN)) fail(signatures.get(SU_MAIN)!.name, T('{#0} 留给主程序用，请换一个名字。', SU_MAIN));
  functions.forEach((fn, index) => attribute(fn.name, fn.params, raw.functions[index].params.map((param) => param.name), fn.result, fn.body, raw.functions[index].name));
  attribute(SU_MAIN, [], [], 'void', raw.main, { start: 0, end: source.length });
  return { source, functions: [...functions, { name: SU_MAIN, params: [], varargs: false, result: 'void', body: raw.main, start: 0, end: source.length }] };
}

/* --------------------------------------------------------------- reference */

export class SuStop extends Error {
  constructor(message: string, readonly at?: Span, readonly limit = false) {
    super(message);
  }
}
export const SU_MESSAGES = {
  turns: () => T('调用和循环一共超过 {#0} 次，已停止。检查循环和递归能不能结束。', SU_LIMITS.turns),
  depth: () => T('函数调用超过 {#0} 层，已停止。', SU_LIMITS.depth),
  prints: () => T('输出超过 {#0} 项，已停止。', SU_LIMITS.prints),
  cells: () => T('一个数组最多 {#0} 格。', SU_LIMITS.cells),
  negative: (size: number) => T('数组的长度不能是 {#0}。', size),
  index: (index: number, length: number) => T('下标 {#0} 超出范围：一共 {#1} 格。', index, length),
  zero: () => T('除数是 0。'),
  nothing: () => T('这里是 null，取不出值（NullPointerException）。'),
  assertion: () => T('assert 的条件不成立（AssertionError）。'),
};
export interface SuOutcome {
  output: string[];
  error?: string;
  limited?: boolean;
}
/** A boxed number is an object of its own: two of them can hold the same number and still not be the same. */
export interface SuBox { box: number }
export interface SuArray { of: 'int' | 'Integer'; cells: SuValue[]; fixed?: boolean }
export interface SuIterator { list: SuArray; at: number }
export type SuValue = number | null | SuBox | SuArray | SuIterator | { thrown: true } | { ready: false };

const cache = new Map<number, SuBox>();
/** Integer.valueOf: numbers from −128 to 127 always give the same object. */
export function boxed(value: number): SuBox {
  if (value < -128 || value > 127) return { box: value };
  if (!cache.has(value)) cache.set(value, { box: value });
  return cache.get(value)!;
}
export function unboxed(value: SuValue, at?: Span): number {
  if (value === null) throw new SuStop(SU_MESSAGES.nothing(), at);
  return (value as SuBox).box;
}
export function newArray(of: 'int' | 'Integer', size: number, at?: Span): SuArray {
  if (size < 0) throw new SuStop(SU_MESSAGES.negative(size), at);
  if (size > SU_LIMITS.cells) throw new SuStop(SU_MESSAGES.cells(), at, true);
  return { of, cells: Array.from({ length: size }, () => (of === 'int' ? 0 : null)) };
}
/** The cells of an array or a list, once it is certain that there is one and that the index lies inside. */
export function cellsOf(value: SuValue, index?: number, at?: Span): SuValue[] {
  if (value === null) throw new SuStop(SU_MESSAGES.nothing(), at);
  const { cells } = value as SuArray;
  if (index !== undefined && (index < 0 || index >= cells.length)) throw new SuStop(SU_MESSAGES.index(index, cells.length), at);
  return cells;
}

/** Gives every form its meaning directly, without rewriting anything. */
export function runSugarReference(program: SuProgram): SuOutcome {
  const output: string[] = [];
  const functions = new Map(program.functions.map((fn) => [fn.name, fn]));
  let turns = 0;
  let depth = 0;
  type Slots = Map<SuVar, SuValue>;
  const turn = (at: Span) => {
    if (++turns > SU_LIMITS.turns) throw new SuStop(SU_MESSAGES.turns(), at, true);
  };
  const convert = (value: SuValue, from: SuType, to: SuType, at: Span): SuValue =>
    from === 'int' && to === 'Integer' ? boxed(value as number) : from === 'Integer' && to === 'int' ? unboxed(value, at) : value;
  const get = (expr: SuExpr, slots: Slots, to: SuType = expr.type) => convert(evaluate(expr, slots), expr.type, to, expr);
  const number = (expr: SuExpr, slots: Slots) => get(expr, slots, expr.type === 'Integer' ? 'int' : expr.type) as number;
  const calculate = (operator: string, a: number, b: number, at: Span) => {
    const value = suArithmetic(operator, a, b);
    if (value === undefined) throw new SuStop(SU_MESSAGES.zero(), at);
    return value;
  };
  /** Works out once where the target lies, and hands out ways to read and to change that place. */
  function place(target: SuTarget, slots: Slots) {
    if (target.kind === 'name') return { read: () => slots.get(target.ref)!, write: (value: SuValue) => void slots.set(target.ref, value) };
    const array = evaluate(target.array, slots);
    const index = number(target.index, slots);
    return { read: () => cellsOf(array, index, target)[index], write: (value: SuValue) => void (cellsOf(array, index, target)[index] = value) };
  }
  function evaluate(expr: SuExpr, slots: Slots): SuValue {
    switch (expr.kind) {
      case 'literal': return expr.value;
      case 'null': return null;
      case 'name': return slots.get(expr.ref)!;
      case 'unary': return expr.operator === '-' ? -number(expr.operand, slots) | 0 : +!number(expr.operand, slots);
      case 'step': {
        const { read, write } = place(expr.target, slots);
        const before = read();
        const after = convert(calculate(expr.operator, convert(before, expr.type, 'int', expr) as number, 1, expr), 'int', expr.type, expr);
        write(after);
        return expr.prefix ? after : before;
      }
      case 'binary': {
        const { operator, left, right, on } = expr;
        if (operator === '&&') return number(left, slots) && number(right, slots);
        if (operator === '||') return number(left, slots) || number(right, slots);
        if (on === 'ref') return +((evaluate(left, slots) === evaluate(right, slots)) === (operator === '=='));
        const a = number(left, slots);
        return calculate(operator, a, number(right, slots), expr);
      }
      case 'choose': return get(number(expr.condition, slots) ? expr.then : expr.otherwise, slots, expr.type);
      case 'assign': {
        const { read, write } = place(expr.target, slots);
        let value: SuValue;
        if (expr.operator) {
          const before = convert(read(), expr.type, 'int', expr.target) as number;
          value = convert(calculate(expr.operator, before, number(expr.value, slots), expr), 'int', expr.type, expr);
        } else value = get(expr.value, slots, expr.type);
        write(value);
        return value;
      }
      case 'index': {
        const array = evaluate(expr.array, slots);
        const index = number(expr.index, slots);
        return cellsOf(array, index, expr)[index];
      }
      case 'length': return cellsOf(evaluate(expr.array, slots), undefined, expr).length;
      case 'call': {
        const { pack, params } = expr;
        const args = expr.args.map((arg, index) => get(arg, slots, pack && index >= params.length - 1 ? pack : params[index]));
        if (expr.name === 'print') {
          if (output.length === SU_LIMITS.prints) throw new SuStop(SU_MESSAGES.prints(), expr, true);
          output.push(params[0] === 'boolean' ? String(!!args[0]) : String(args[0]));
          return 0;
        }
        const fn = functions.get(expr.name)!;
        const own: Slots = new Map();
        fn.params.forEach((param, index) => own.set(param, pack && index === params.length - 1 ? { of: pack, cells: args.slice(index) } : args[index]));
        turn(expr);
        if (++depth > SU_LIMITS.depth) throw new SuStop(SU_MESSAGES.depth(), expr, true);
        const left = run(fn.body, own, fn.result);
        depth--;
        return typeof left === 'object' ? left.value : 0;
      }
      case 'array': return { of: expr.of, cells: expr.items.map((item) => get(item, slots, expr.of)) };
      case 'listof': return { of: 'Integer', cells: expr.items.map((item) => get(item, slots, 'Integer')).map((item) => (item === null ? unboxed(null, expr) : item)), fixed: true };
      case 'fresh': return newArray(expr.of, number(expr.size, slots), expr);
      case 'method': {
        const list = evaluate(expr.object, slots);
        const args = expr.args.map((arg) => number(arg, slots));
        return expr.name === 'size' ? cellsOf(list, undefined, expr).length : cellsOf(list, args[0], expr)[args[0]];
      }
      default: throw new Error(`Not written by the reader: ${expr.kind}`);
    }
  }
  type Leave = 'break' | 'continue' | { value: SuValue } | undefined;
  function run(nodes: SuStmt[], slots: Slots, result: SuType): Leave {
    for (const stmt of nodes) {
      switch (stmt.kind) {
        case 'declare': slots.set(stmt.variable, get(stmt.value, slots, stmt.variable.type)); break;
        case 'run': evaluate(stmt.value, slots); break;
        case 'block': {
          const left = run(stmt.body, slots, result);
          if (left) return left;
          break;
        }
        case 'if': {
          const branch = number(stmt.condition, slots) ? stmt.then : stmt.otherwise;
          const left = branch && run([branch], slots, result);
          if (left) return left;
          break;
        }
        case 'while':
        case 'for': {
          if (stmt.kind === 'for') run(stmt.init, slots, result);
          while (!stmt.condition || number(stmt.condition, slots)) {
            const left = run([stmt.body], slots, result);
            if (left === 'break') break;
            if (typeof left === 'object') return left;
            if (stmt.kind === 'for') run(stmt.step, slots, result);
            turn(stmt);
          }
          break;
        }
        case 'foreach': {
          const from = evaluate(stmt.from, slots);
          const cells = cellsOf(from, undefined, stmt.from);
          for (let index = 0; index < cells.length; index++) {
            slots.set(stmt.variable, convert(cells[index], elementOf(stmt.from.type)!, stmt.variable.type, stmt));
            const left = run([stmt.body], slots, result);
            if (left === 'break') break;
            if (typeof left === 'object') return left;
            turn(stmt);
          }
          break;
        }
        case 'break':
        case 'continue': return stmt.kind;
        case 'return': return { value: stmt.value ? get(stmt.value, slots, result) : 0 };
        case 'assert': if (!number(stmt.condition, slots)) throw new SuStop(SU_MESSAGES.assertion(), stmt);
      }
    }
    return undefined;
  }
  try {
    run(functions.get(SU_MAIN)!.body, new Map(), 'void');
    return { output };
  } catch (error) {
    if (error instanceof SuStop) return { output, error: error.message, limited: error.limit || undefined };
    throw error;
  }
}
