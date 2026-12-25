// A small part of Python 3.8 for labs 76 and 77 (原书第 18、19 讲): syntax tree and parser. Pure functions only.
import { T } from '../i18n';
import { AutomataError } from './automata';
import { pgTokenize, type PgToken } from './pgentoken';

export type PyConst =
  | { t: 'none' }
  | { t: 'bool'; v: boolean }
  | { t: 'int'; v: bigint }
  | { t: 'float'; v: number }
  | { t: 'str'; v: string }
  | { t: 'tuple'; items: PyConst[] };
export type PyBinary = '+' | '-' | '*' | '/' | '//' | '%' | '**' | '<<' | '>>' | '&' | '|' | '^';
export type PyUnary = '-' | '+' | '~' | 'not';
export type PyCompare = '<' | '<=' | '==' | '!=' | '>' | '>=' | 'in' | 'not in' | 'is' | 'is not';
interface At { /** Line of the first token. */ line: number; start: number; end: number }
export interface PyParam { name: string; start: number; end: number }
export type PyExpr = At & (
  | { kind: 'const'; value: PyConst; /** A string made by folding is never a docstring. */ joined?: boolean }
  | { kind: 'name'; name: string }
  | { kind: 'binary'; op: PyBinary; left: PyExpr; right: PyExpr }
  | { kind: 'unary'; op: PyUnary; value: PyExpr }
  | { kind: 'bool'; op: 'and' | 'or'; items: PyExpr[] }
  | { kind: 'compare'; left: PyExpr; ops: PyCompare[]; items: PyExpr[] }
  | { kind: 'call'; callee: PyExpr; args: PyExpr[] }
  | { kind: 'attribute'; value: PyExpr; name: string }
  | { kind: 'subscript'; value: PyExpr; index: PyExpr }
  | { kind: 'tuple' | 'list'; items: PyExpr[] }
  | { kind: 'lambda'; params: PyParam[]; defaults: PyExpr[]; body: PyExpr }
  | { kind: 'if'; test: PyExpr; body: PyExpr; other: PyExpr }
);
export interface PyFunction { kind: 'def'; name: string; params: PyParam[]; defaults: PyExpr[]; body: PyStmt[] }
export interface PyClass { kind: 'class'; name: string; bases: PyExpr[]; body: PyStmt[] }
export type PyStmt = At & (
  | PyFunction
  | PyClass
  | { kind: 'return'; value?: PyExpr }
  | { kind: 'assign'; targets: PyExpr[]; value: PyExpr }
  | { kind: 'augmented'; op: PyBinary; target: PyExpr; value: PyExpr }
  | { kind: 'for'; target: PyExpr; iter: PyExpr; body: PyStmt[]; other: PyStmt[] }
  | { kind: 'while'; test: PyExpr; body: PyStmt[]; other: PyStmt[] }
  | { kind: 'if'; test: PyExpr; body: PyStmt[]; other: PyStmt[] }
  | { kind: 'global' | 'nonlocal'; names: string[] }
  | { kind: 'expr'; value: PyExpr }
  | { kind: 'pass' | 'break' | 'continue' }
);
export interface PyModule { source: string; body: PyStmt[]; lines: number }

export const PY_LIMITS = { source: 2_000, lines: 80, depth: 60, blocks: 20 } as const;

const KEYWORDS = ['False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield'];
const MISSING = ['as', 'assert', 'async', 'await', 'del', 'except', 'finally', 'from', 'import', 'raise', 'try', 'with', 'yield'];
/** From loose to tight, below the comparisons. */
const LEVELS: PyBinary[][] = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '//', '%']];
const COMPARES = ['<', '<=', '==', '!=', '>', '>='];
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '\n': '', a: '\x07', b: '\b', f: '\f', v: '\v' };

export function pyParse(source: string): PyModule {
  const text = source.replace(/\r\n?/g, '\n');
  const fail = (message: string, start: number, end: number): never => { throw new AutomataError({ message, start, end: Math.max(start + 1, end) }); };
  if (text.length > PY_LIMITS.source) fail(T('程序最多 {#0} 个字符。', PY_LIMITS.source), PY_LIMITS.source, text.length);
  const starts = [0];
  for (let index = 0; index < text.length; index++) if (text[index] === '\n') starts.push(index + 1);
  const lines = text.trimEnd().split('\n').length;
  if (lines > PY_LIMITS.lines) fail(T('程序最多 {#0} 行。', PY_LIMITS.lines), starts[PY_LIMITS.lines], text.length);
  const tokens = pgTokenize(text);
  if (tokens.length === 1) fail(T('先写几行程序，例如 a = 2。'), 0, 1);
  const lineAt = (offset: number) => { let low = 0; let high = starts.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= offset) low = mid; else high = mid - 1; } return low + 1; };
  let at = 0;
  let depth = 0;
  const peek = () => tokens[at];
  const word = (token: PgToken = peek()) => (token.type === 'NAME' && KEYWORDS.includes(token.text) ? token.text : token.type === 'OP' ? token.text : '');
  const shown = (token: PgToken) => (token.type === 'NEWLINE' ? T('行尾') : token.type === 'INDENT' || token.type === 'DEDENT' ? T('缩进') : token.type === 'ENDMARKER' ? T('程序结尾') : token.text);
  const stop = (message: string, token: PgToken = peek()): never => fail(message, token.start, token.end);
  const refuse = (token: PgToken): never => stop(MISSING.includes(token.text) || token.text === '__debug__' ? T('这一页的 Python 没有 {#0}。', token.text) : T('这里不能写 {#0}。', shown(token)), token);
  const accept = (...texts: string[]) => (texts.includes(word()) ? tokens[at++] : undefined);
  const expect = (text: string) => accept(text) ?? stop(T('这里应该是 {#0}，不是 {#1}。', text, shown(peek())));
  const name = () => {
    const token = peek();
    if (token.type !== 'NAME') stop(T('这里应该是一个名字，不是 {#0}。', shown(token)));
    if (KEYWORDS.includes(token.text)) stop(MISSING.includes(token.text) ? T('这一页的 Python 没有 {#0}。', token.text) : T('{#0} 是关键字，不能当名字用。', token.text));
    if (token.text === '__debug__') refuse(token);
    at++;
    return token;
  };
  const deeper = <R,>(parse: () => R): R => {
    if (++depth > PY_LIMITS.depth) stop(T('嵌套得太深了，最多 {#0} 层。', PY_LIMITS.depth));
    const result = parse();
    depth--;
    return result;
  };
  /** From the first token of the node to the last one read. */
  const from = (first: PgToken): At => ({ line: lineAt(first.start), start: first.start, end: tokens[at - 1].end });

  function literal(token: PgToken): PyExpr {
    at++;
    if (token.type === 'STRING') {
      const [, prefix, quote] = /^([a-zA-Z]*)('''|"""|'|")/.exec(token.text)!;
      if (prefix) stop(T('字符串前面不能加 {#0}。', prefix), token);
      if (peek().type === 'STRING') stop(T('两个字符串之间要写 +。'));
      const inner = token.text.slice(quote.length, -quote.length);
      const value = inner.replace(/\\([^])/g, (all, char: string) => ESCAPES[char] ?? (/[0-7xuUN]/.test(char) ? stop(T('字符串里不能写 {#0}。', all), token) : all));
      return { kind: 'const', value: { t: 'str', v: value }, ...from(token) };
    }
    const digits = token.text.replace(/_/g, '');
    if (/[jJ]$/.test(digits)) stop(T('这一页没有复数。'), token);
    if (/^0[xXbBoO]/.test(digits)) return { kind: 'const', value: { t: 'int', v: BigInt(digits.toLowerCase()) }, ...from(token) };
    if (/^\d+$/.test(digits)) {
      if (/^0+[1-9]/.test(digits)) stop(T('整数不能用 0 开头。'), token);
      return { kind: 'const', value: { t: 'int', v: BigInt(digits) }, ...from(token) };
    }
    return { kind: 'const', value: { t: 'float', v: Number(digits) }, ...from(token) };
  }
  function atom(): PyExpr {
    const token = peek();
    if (token.type === 'NUMBER' || token.type === 'STRING') return literal(token);
    if (token.type === 'NAME' && !KEYWORDS.includes(token.text)) {
      if (token.text === '__debug__') refuse(token);
      at++; return { kind: 'name', name: token.text, ...from(token) };
    }
    if (accept('None')) return { kind: 'const', value: { t: 'none' }, ...from(token) };
    if (accept('True', 'False')) return { kind: 'const', value: { t: 'bool', v: token.text === 'True' }, ...from(token) };
    if (accept('(')) {
      if (accept(')')) return { kind: 'tuple', items: [], ...from(token) };
      const inner = list(')');
      expect(')');
      // Brackets belong to a tuple, but not to any other expression.
      return Array.isArray(inner) ? { kind: 'tuple', items: inner, ...from(token) } : inner;
    }
    if (accept('[')) {
      const items: PyExpr[] = [];
      while (word() !== ']') { items.push(expression()); if (!accept(',')) break; }
      if (word() === 'for') stop(T('这一页没有列表推导，请写成 for 循环。'));
      expect(']');
      return { kind: 'list', items, ...from(token) };
    }
    if (token.text === '{') stop(T('这一页没有字典和集合。'));
    return refuse(token);
  }
  /** Items up to `close`; one item without a comma is itself. */
  function list(...close: string[]): PyExpr | PyExpr[] {
    const first = expression();
    if (word() === 'for') stop(T('这一页没有生成器表达式。'));
    if (word() !== ',') return first;
    const items = [first];
    while (accept(',')) { if (close.includes(word()) || peek().type === 'NEWLINE') break; items.push(expression()); }
    return items;
  }
  function trailers(): PyExpr {
    const first = peek();
    let result = atom();
    for (;;) {
      if (accept('.')) { const { text: field } = name(); result = { kind: 'attribute', value: result, name: field, ...from(first) }; continue; }
      if (accept('(')) {
        const args: PyExpr[] = [];
        while (word() !== ')') {
          if (word() === '*' || word() === '**' || (peek().type === 'NAME' && word(tokens[at + 1]) === '=')) stop(T('参数只能按位置写。'));
          args.push(expression());
          if (word() === 'for') stop(T('这一页没有生成器表达式。'));
          if (!accept(',')) break;
        }
        expect(')');
        result = { kind: 'call', callee: result, args, ...from(first) };
        continue;
      }
      if (accept('[')) {
        if (word() === ':') stop(T('这一页没有切片。'));
        const start = peek();
        const inner = list(']');
        if (word() === ':') stop(T('这一页没有切片。'));
        const index: PyExpr = Array.isArray(inner) ? { kind: 'tuple', items: inner, ...from(start) } : inner;
        expect(']');
        result = { kind: 'subscript', value: result, index, ...from(first) };
        continue;
      }
      return result;
    }
  }
  function power(): PyExpr {
    const first = peek();
    const left = trailers();
    if (!accept('**')) return left;
    const right = deeper(factor);
    return { kind: 'binary', op: '**', left, right, ...from(first) };
  }
  function factor(): PyExpr {
    const token = accept('-', '+', '~');
    if (!token) return power();
    const value = deeper(factor);
    return { kind: 'unary', op: token.text as PyUnary, value, ...from(token) };
  }
  function binary(level = 0): PyExpr {
    if (level === LEVELS.length) return factor();
    const first = peek();
    let left = binary(level + 1);
    for (let token = accept(...LEVELS[level]); token; token = accept(...LEVELS[level])) {
      const right = binary(level + 1);
      left = { kind: 'binary', op: token.text as PyBinary, left, right, ...from(first) };
    }
    return left;
  }
  function comparison(): PyExpr {
    const first = peek();
    const left = binary();
    const ops: PyCompare[] = [];
    const items: PyExpr[] = [];
    for (;;) {
      const token = accept(...COMPARES, 'in', 'is', 'not');
      if (!token) break;
      if (token.text === 'not') { expect('in'); ops.push('not in'); }
      else if (token.text === 'is' && accept('not')) ops.push('is not');
      else ops.push(token.text as PyCompare);
      items.push(binary());
    }
    return ops.length ? { kind: 'compare', left, ops, items, ...from(first) } : left;
  }
  function negation(): PyExpr {
    const token = accept('not');
    if (!token) return comparison();
    const value = deeper(negation);
    return { kind: 'unary', op: 'not', value, ...from(token) };
  }
  function logic(op: 'and' | 'or'): PyExpr {
    const next = () => (op === 'or' ? logic('and') : negation());
    const first = peek();
    const items = [next()];
    while (accept(op)) items.push(next());
    return items.length > 1 ? { kind: 'bool', op, items, ...from(first) } : items[0];
  }
  function parameters(close: string): { params: PyParam[]; defaults: PyExpr[] } {
    const params: PyParam[] = [];
    const defaults: PyExpr[] = [];
    while (word() !== close) {
      if (word() === '*' || word() === '**' || word() === '/') stop(T('参数只能是名字，后面可以写默认值。'));
      const { text: param, start, end } = name();
      params.push({ name: param, start, end });
      if (word() === ':' && close !== ':') stop(T('这一页没有类型标注。'));
      if (accept('=')) defaults.push(expression());
      else if (defaults.length) stop(T('有默认值的参数后面，每个参数都要有默认值。'), tokens[at - 1]);
      if (!accept(',')) break;
    }
    return { params, defaults };
  }
  function expression(): PyExpr {
    return deeper(() => {
      const first = peek();
      if (accept('lambda')) {
        const { params, defaults } = parameters(':');
        expect(':');
        const body = expression();
        return { kind: 'lambda', params, defaults, body, ...from(first) };
      }
      const body = logic('or');
      if (word() === ':=') stop(T('这一页没有 :=。'));
      if (!accept('if')) return body;
      const test = logic('or');
      expect('else');
      const other = expression();
      return { kind: 'if', test, body, other, ...from(first) };
    });
  }
  /** Several expressions without brackets are a tuple. */
  function expressions(...close: string[]): PyExpr {
    const first = peek();
    const result = list('=', ...close);
    return Array.isArray(result) ? { kind: 'tuple', items: result, ...from(first) } : result;
  }
  function target(expr: PyExpr, many = true): PyExpr {
    if (expr.kind === 'name' || expr.kind === 'attribute' || expr.kind === 'subscript') return expr;
    if (many && (expr.kind === 'tuple' || expr.kind === 'list')) { expr.items.forEach((item) => target(item)); return expr; }
    return fail(T('不能给这个写法赋值，左边只能是名字、属性或下标。'), expr.start, expr.end);
  }
  function simple(): PyStmt {
    const first = peek();
    if (accept('pass')) return { kind: 'pass', ...from(first) };
    if (accept('break')) return { kind: 'break', ...from(first) };
    if (accept('continue')) return { kind: 'continue', ...from(first) };
    if (accept('return')) {
      const value = peek().type === 'NEWLINE' || word() === ';' ? undefined : expressions(';');
      return { kind: 'return', value, ...from(first) };
    }
    const scope = accept('global', 'nonlocal');
    if (scope) {
      const names = [name().text];
      while (accept(',')) names.push(name().text);
      return { kind: scope.text as 'global' | 'nonlocal', names, ...from(first) };
    }
    const value = expressions(';');
    const augmented = peek().type === 'OP' && /^(\*\*|\/\/|>>|<<|[-+*/%&|^])=$/.test(peek().text) ? tokens[at++] : undefined;
    if (augmented) {
      target(value, false);
      const right = expressions(';');
      return { kind: 'augmented', op: augmented.text.slice(0, -1) as PyBinary, target: value, value: right, ...from(first) };
    }
    if (word() === ':') stop(T('这一页没有类型标注。'));
    if (word() !== '=') return { kind: 'expr', value, ...from(first) };
    const parts = [value];
    while (accept('=')) parts.push(expressions(';'));
    const right = parts.pop()!;
    parts.forEach((part) => target(part));
    return { kind: 'assign', targets: parts, value: right, ...from(first) };
  }
  function line(into: PyStmt[]) {
    do { if (peek().type === 'NEWLINE') break; into.push(simple()); } while (accept(';'));
    if (peek().type !== 'NEWLINE') refuse(peek());
    at++;
  }
  let nesting = 0;
  function suite(): PyStmt[] {
    expect(':');
    const body: PyStmt[] = [];
    if (peek().type !== 'NEWLINE') { line(body); return body; }
    at++;
    if (peek().type !== 'INDENT') stop(T('冒号后面要有缩进的语句。'));
    at++;
    if (++nesting > PY_LIMITS.blocks) stop(T('嵌套得太深了，最多 {#0} 层。', PY_LIMITS.blocks));
    while (peek().type !== 'DEDENT') statement(body);
    nesting--;
    at++;
    return body;
  }
  const otherwise = () => (accept('else') ? suite() : []);
  function branch(first: PgToken): PyStmt {
    const test = expression();
    const body = suite();
    const next = accept('elif');
    const other = next ? [branch(next)] : otherwise();
    return { kind: 'if', test, body, other, ...from(first) };
  }
  function statement(into: PyStmt[]) {
    const first = peek();
    if (first.type === 'INDENT') stop(T('这里不该缩进。'));
    if (accept('if')) { into.push(branch(first)); return; }
    if (accept('while')) {
      const test = expression();
      const body = suite();
      const other = otherwise();
      into.push({ kind: 'while', test, body, other, ...from(first) });
      return;
    }
    if (accept('for')) {
      const start = peek();
      // The target ends before `in`, which would otherwise be read as a comparison.
      const items = [binary()];
      let comma = false;
      while (accept(',')) { comma = true; if (word() === 'in') break; items.push(binary()); }
      const variable: PyExpr = comma ? { kind: 'tuple', items, ...from(start) } : items[0];
      target(variable);
      expect('in');
      const iter = expressions(':');
      const body = suite();
      const other = otherwise();
      into.push({ kind: 'for', target: variable, iter, body, other, ...from(first) });
      return;
    }
    if (accept('def')) {
      const { text: label } = name();
      expect('(');
      const { params, defaults } = parameters(')');
      expect(')');
      if (word() === '->') stop(T('这一页没有类型标注。'));
      const body = suite();
      into.push({ kind: 'def', name: label, params, defaults, body, ...from(first) });
      return;
    }
    if (accept('class')) {
      const { text: label } = name();
      const bases: PyExpr[] = [];
      if (accept('(')) {
        while (word() !== ')') { bases.push(expression()); if (word() === '=') stop(T('参数只能按位置写。')); if (!accept(',')) break; }
        expect(')');
      }
      const body = suite();
      into.push({ kind: 'class', name: label, bases, body, ...from(first) });
      return;
    }
    if (word() === '@') stop(T('这一页没有装饰器。'));
    line(into);
  }
  const body: PyStmt[] = [];
  while (peek().type !== 'ENDMARKER') statement(body);
  return { source: text, body, lines };
}
