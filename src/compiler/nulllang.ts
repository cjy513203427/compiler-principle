import { T } from '../i18n';
import { CompileError } from './model';

// The dialect of lab 82: a small strict subset of Kotlin in one file. Classes that only hold properties, and functions.
// This file holds the scanner and the parser; names, types and what is known about null are worked out in nullflow.ts.

export const NS_LIMITS = { source: 2000, name: 24, classes: 8, properties: 6, functions: 12, params: 5, depth: 14, statements: 90, steps: 4000, calls: 40, prints: 60, frames: 260 };

export interface Span { start: number; end: number }
export interface Name extends Span { text: string }
/** `String?` and the like. The type of the literal null is `Nothing?`. */
export interface NsType { readonly name: string; readonly nullable: boolean }
export interface TypeName extends Span { type: NsType }
export type NsExpr = Span & (
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }
  | { kind: 'name'; name: string }
  | { kind: 'member'; object: NsExpr; safe: boolean; dot: Span; name: Name }
  | { kind: 'call'; name: Name; args: NsExpr[] }
  | { kind: 'assert'; operand: NsExpr; at: Span }
  | { kind: 'not' | 'minus'; operand: NsExpr; at: Span }
  | { kind: 'binary'; operator: string; left: NsExpr; right: NsExpr; at: Span }
  | { kind: 'elvis'; left: NsExpr; right: NsExpr; at: Span }
  | { kind: 'if'; condition: NsExpr; then: NsExpr; other: NsExpr }
  | { kind: 'return'; value?: NsExpr }
);
export type Of<K extends NsExpr['kind']> = Extract<NsExpr, { kind: K }>;
export type NsStmt = Span & (
  | { kind: 'declare'; fixed: boolean; name: Name; type?: TypeName; value: NsExpr }
  | { kind: 'assign'; target: Of<'name'> | Of<'member'>; at: Span; value: NsExpr }
  | { kind: 'run'; value: NsExpr }
  | { kind: 'if'; condition: NsExpr; then: NsBlock; other?: NsBlock }
  | { kind: 'while'; condition: NsExpr; body: NsBlock }
  | { kind: 'return'; value?: NsExpr }
);
export interface NsBlock extends Span { body: NsStmt[] }
export interface NsProperty { fixed: boolean; name: Name; type: TypeName }
export interface NsClass extends Span { name: Name; properties: NsProperty[] }
export interface NsParam { name: Name; type: TypeName }
export interface NsFunction extends Span { name: Name; params: NsParam[]; result?: TypeName; body: NsBlock; /** Written with `=` and one expression. */ short: boolean; close: Span }
export interface NsProgram { source: string; classes: NsClass[]; functions: NsFunction[] }

const HARD = new Set('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while'.split(' '));
const BUILT_IN = new Set(['Int', 'String', 'Boolean', 'Unit', 'Nothing', 'Any', 'println']);
const SYMBOLS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '?.', '?:', '!!', '++', '--', '+=', '-=', '*=', '/=', '%=', '->', '..', '::', '!', '+', '-', '*', '/', '%', '=', '<', '>', '(', ')', '{', '}', '[', ']', ',', ';', '.', ':', '?', '&', '|', '@'];

export const fail = (at: Span, message: string): never => {
  throw new CompileError({ stage: 'nullsafe', message, start: at.start, end: at.end });
};
export const typeText = (type: NsType) => type.name + (type.nullable ? '?' : '');

interface Tok extends Span { kind: 'name' | 'number' | 'string' | 'symbol' | 'eof'; text: string; /** A line break stands before it. */ fresh: boolean }
function scan(source: string): Tok[] {
  const tokens: Tok[] = [];
  let at = 0;
  let fresh = false;
  const add = (kind: Tok['kind'], text: string) => {
    tokens.push({ kind, text, start: at, end: at + text.length, fresh });
    at += text.length;
    fresh = false;
  };
  while (at < source.length) {
    const rest = source.slice(at);
    const blank = /^(?:\s+|\/\/[^\n]*)/.exec(rest)?.[0];
    if (blank) {
      if (blank.includes('\n')) fresh = true;
      at += blank.length;
      continue;
    }
    if (rest.startsWith('/*')) {
      // Kotlin's comments nest: every /* needs its own */.
      let depth = 0;
      let end = at;
      do {
        const next = /\/\*|\*\//g;
        next.lastIndex = end;
        const found = next.exec(source) ?? fail({ start: at, end: at + 2 }, T('注释没有结束：在 Kotlin 里，每个 /* 都要有自己的 */。'));
        depth += found[0] === '/*' ? 1 : -1;
        end = found.index + 2;
      } while (depth);
      if (source.slice(at, end).includes('\n')) fresh = true;
      at = end;
      continue;
    }
    if (rest[0] === '"') {
      const text = /^"[^"\\\n$]*"/.exec(rest)?.[0] ?? fail({ start: at, end: at + 1 }, T('字符串要在同一行里结束，里面不能写反斜杠和 $。'));
      if (rest.startsWith('"""')) fail({ start: at, end: at + 3 }, T('这里不能写多行的字符串。'));
      add('string', text);
      continue;
    }
    const number = /^\d\w*/.exec(rest)?.[0];
    if (number) {
      if (!/^(?:0|[1-9]\d*)$/.test(number) || Number(number) > 2147483647) fail({ start: at, end: at + number.length }, T('整数只写十进制，最大 2147483647。'));
      add('number', number);
      continue;
    }
    const name = /^[A-Za-z_]\w*/.exec(rest)?.[0];
    if (name) {
      if (name.length > NS_LIMITS.name) fail({ start: at, end: at + name.length }, T('名字最多 {#0} 个字符。', NS_LIMITS.name));
      add('name', name);
      continue;
    }
    add('symbol', SYMBOLS.find((text) => rest.startsWith(text)) ?? fail({ start: at, end: at + 1 }, T('看不懂字符「{#0}」。', source[at]!)));
  }
  tokens.push({ kind: 'eof', text: '', start: source.length, end: source.length, fresh: true });
  return tokens;
}

export function parseNullsafe(source: string): NsProgram {
  if (source.length > NS_LIMITS.source) fail({ start: NS_LIMITS.source, end: source.length }, T('源程序最多 {#0} 个字符。', NS_LIMITS.source));
  const tokens = scan(source);
  let index = 0;
  let statements = 0;
  let depth = 0;
  const here = () => tokens[index]!;
  const before = () => tokens[index - 1]!.end;
  const is = (text: string, ahead = 0) => {
    const token = tokens[Math.min(index + ahead, tokens.length - 1)]!;
    return token.text === text && token.kind !== 'string';
  };
  const show = (token: Tok) => (token.kind === 'eof' ? T('程序的结尾') : token.text);
  const take = (text: string) => (is(text) ? tokens[index++] : undefined);
  const expect = (text: string) => take(text) ?? fail(here(), T('这里应该是 {#0}，却遇到 {#1}。', text, show(here())));
  const span = (token: Span): Span => ({ start: token.start, end: token.end });

  function name(what: string): Name {
    const token = here();
    if (token.kind !== 'name' || HARD.has(token.text)) fail(token, T('这里应该是{#0}，却遇到 {#1}。', what, show(token)));
    index++;
    return { text: token.text, start: token.start, end: token.end };
  }
  function declared(what: string): Name {
    const found = name(what);
    if (BUILT_IN.has(found.text)) fail(found, T('{#0} 是 Kotlin 自己的名字，请换一个。', found.text));
    return found;
  }
  function type(): TypeName {
    const at = name(T('类型'));
    const nullable = is('?') || is('?.') || is('?:');
    if (nullable && !is('?')) fail(here(), T('这里应该是 {#0}，却遇到 {#1}。', '?', show(here())));
    if (nullable) index++;
    return { start: at.start, end: before(), type: { name: at.text, nullable } };
  }
  function deeper<R>(work: () => R): R {
    if (++depth > NS_LIMITS.depth) fail(here(), T('套得太深，最多 {#0} 层。', NS_LIMITS.depth));
    const result = work();
    depth--;
    return result;
  }

  /* ---------------------------------------------------------- expressions */

  const LEVELS: string[][] = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['?:'], ['+', '-'], ['*', '/', '%']];
  function binary(level: number): NsExpr {
    if (level === LEVELS.length) return prefix();
    let left = binary(level + 1);
    for (;;) {
      const token = here();
      // An operator on a new line starts a new statement, except for && || and ?:, which cannot start one.
      if (token.kind !== 'symbol' || !LEVELS[level]!.includes(token.text) || (token.fresh && level !== 0 && level !== 1 && level !== 4)) return left;
      index++;
      const right = token.text === '?:' && is('return') ? jump() : deeper(() => binary(level + 1));
      const at = span(token);
      left = token.text === '?:' ? { kind: 'elvis', left, right, at, start: left.start, end: right.end } : { kind: 'binary', operator: token.text, left, right, at, start: left.start, end: right.end };
      if ((level === 2 || level === 3) && LEVELS[level]!.includes(here().text) && here().kind === 'symbol' && level === 3) fail(here(), T('比较不能连着写，例如 a < b < c。'));
    }
  }
  function jump(): NsExpr {
    const token = expect('return')!;
    const empty = here().fresh || here().kind === 'eof' || [')', '}', ',', ';'].some((text) => is(text));
    const value = empty ? undefined : expression();
    return { kind: 'return', value, start: token.start, end: before() };
  }
  function prefix(): NsExpr {
    const token = here();
    if (is('!') || is('-') || is('!!')) {
      index++;
      const at = { start: token.start, end: token.start + 1 };
      if (token.text === '!!') fail(token, T('连着写两个 ! 没有用处。'));
      const operand = deeper(prefix);
      return { kind: token.text === '!' ? 'not' : 'minus', operand, at, start: token.start, end: operand.end };
    }
    return postfix();
  }
  function postfix(): NsExpr {
    let left = primary();
    for (let links = 0; ; links++) {
      if (links > NS_LIMITS.depth) fail(here(), T('套得太深，最多 {#0} 层。', NS_LIMITS.depth));
      const token = here();
      if (token.kind !== 'symbol') return left;
      if (token.text === '!!' && !token.fresh) {
        index++;
        left = { kind: 'assert', operand: left, at: span(token), start: left.start, end: token.end };
      } else if (token.text === '.' || token.text === '?.') {
        index++;
        const member = name(T('属性名'));
        if (is('(') && !here().fresh) fail(here(), T('这里的类只有属性，没有方法。'));
        left = { kind: 'member', object: left, safe: token.text === '?.', dot: span(token), name: member, start: left.start, end: member.end };
      } else return left;
    }
  }
  function primary(): NsExpr {
    const token = here();
    const at = span(token);
    if (token.kind === 'number') {
      index++;
      return { kind: 'number', value: Number(token.text), ...at };
    }
    if (token.kind === 'string') {
      index++;
      return { kind: 'string', value: token.text.slice(1, -1), ...at };
    }
    if (take('(')) {
      const inner = deeper(expression);
      expect(')');
      return inner;
    }
    if (take('true') || take('false')) return { kind: 'boolean', value: token.text === 'true', ...at };
    if (take('null')) return { kind: 'null', ...at };
    if (take('if')) {
      const condition = parentheses();
      const then = deeper(branch);
      if (!take('else')) fail(here(), T('当作值来用的 if 必须有 else。'));
      const other = deeper(branch);
      return { kind: 'if', condition, then, other, start: token.start, end: before() };
    }
    if (is('return')) fail(token, T('这里的 return 只能单独写成一条语句，或者写在 ?: 右边。'));
    const found = name(T('表达式'));
    if (!is('(') || here().fresh) return { kind: 'name', name: found.text, ...at };
    index++;
    const args: NsExpr[] = [];
    while (!is(')')) {
      args.push(deeper(expression));
      if (!take(',')) break;
    }
    expect(')');
    return { kind: 'call', name: found, args, start: token.start, end: before() };
  }
  function branch(): NsExpr {
    if (is('{')) fail(here(), T('当作值来用的 if，两边各写一个表达式，不写花括号。'));
    return expression();
  }
  function parentheses(): NsExpr {
    expect('(');
    const inner = deeper(expression);
    expect(')');
    return inner;
  }
  const expression = (): NsExpr => binary(0);

  /* ----------------------------------------------------------- statements */

  function block(): NsBlock {
    const start = expect('{')!.start;
    const body: NsStmt[] = [];
    while (!is('}')) {
      if (here().kind === 'eof') expect('}');
      if (take(';')) continue;
      body.push(statement());
      if (!is('}') && !is(';') && !here().fresh) fail(here(), T('一条语句写完要换行，或者写分号；这里多出了 {#0}。', show(here())));
    }
    index++;
    return { body, start, end: before() };
  }
  /** `if (x) println(x)`: one statement counts as a block. */
  function body(): NsBlock {
    if (is('{')) return deeper(block);
    const only = deeper(statement);
    if (only.kind === 'declare') fail(only, T('这里要写花括号：只有一条声明没有意义。'));
    return { body: [only], start: only.start, end: only.end };
  }
  function statement(): NsStmt {
    if (++statements > NS_LIMITS.statements) fail(here(), T('语句太多，最多 {#0} 条。', NS_LIMITS.statements));
    const token = here();
    const start = token.start;
    if (is('val') || is('var')) {
      index++;
      const own = declared(T('变量名'));
      const wanted = take(':') ? type() : undefined;
      if (!is('=')) fail(here(), T('这里的变量在声明时就要给初值。'));
      index++;
      const value = expression();
      return { kind: 'declare', fixed: token.text === 'val', name: own, type: wanted, value, start, end: before() };
    }
    if (take('if')) {
      const condition = parentheses();
      take(';');
      const then = body();
      if (is(';') && is('else', 1)) index++;
      const other = take('else') ? body() : undefined;
      return { kind: 'if', condition, then, other, start, end: before() };
    }
    if (take('while')) {
      const condition = parentheses();
      return { kind: 'while', condition, body: body(), start, end: before() };
    }
    if (is('return')) {
      const value = jump() as Of<'return'>;
      return { ...value };
    }
    if (['for', 'do', 'when', 'try', 'throw', 'break', 'continue', 'fun', 'class', 'object'].includes(token.text) && token.kind === 'name') fail(token, T('这里没有 {#0}。', token.text));
    const value = expression();
    const sign = here();
    if (is('=') && !sign.fresh) {
      if (value.kind !== 'name' && value.kind !== 'member') fail(value, T('等号左边要写变量或属性。'));
      index++;
      const right = expression();
      return { kind: 'assign', target: value as Of<'name'> | Of<'member'>, at: span(sign), value: right, start, end: before() };
    }
    if (sign.kind === 'symbol' && /^(?:[-+*/%]=|\+\+|--)$/.test(sign.text) && !sign.fresh) fail(sign, T('这里只有 = 这一种赋值。'));
    if (value.kind !== 'call' && value.kind !== 'elvis' && value.kind !== 'assert' && value.kind !== 'member') fail(value, T('这条语句什么也没有做。'));
    return { kind: 'run', value, start, end: value.end };
  }

  /* --------------------------------------------------------- declarations */

  const classes: NsClass[] = [];
  const functions: NsFunction[] = [];
  const once = (list: readonly { name: Name }[], own: Name) => { if (list.some((item) => item.name.text === own.text)) fail(own, T('名字 {#0} 用了两次。', own.text)); };
  while (here().kind !== 'eof') {
    if (take(';')) continue;
    const start = here().start;
    if (take('class')) {
      const own = declared(T('类名'));
      once(classes, own);
      once(functions, own);
      if (classes.length === NS_LIMITS.classes) fail(own, T('类太多，最多 {#0} 个。', NS_LIMITS.classes));
      const properties: NsProperty[] = [];
      expect('(');
      while (!is(')')) {
        const word = here();
        if (!take('val') && !take('var')) fail(word, T('这里要写 val 或 var，让参数成为属性。'));
        const property = declared(T('属性名'));
        once(properties, property);
        expect(':');
        properties.push({ fixed: word.text === 'val', name: property, type: type() });
        if (properties.length > NS_LIMITS.properties) fail(property, T('属性太多，最多 {#0} 个。', NS_LIMITS.properties));
        if (!take(',')) break;
      }
      expect(')');
      if (is('{')) fail(here(), T('这里的类没有花括号，只有圆括号里的属性。'));
      classes.push({ name: own, properties, start, end: before() });
    } else if (take('fun')) {
      const own = declared(T('函数名'));
      once(functions, own);
      once(classes, own);
      if (functions.length === NS_LIMITS.functions) fail(own, T('函数太多，最多 {#0} 个。', NS_LIMITS.functions));
      const params: NsParam[] = [];
      expect('(');
      while (!is(')')) {
        const param = declared(T('参数名'));
        once(params, param);
        expect(':');
        params.push({ name: param, type: type() });
        if (params.length > NS_LIMITS.params) fail(param, T('参数太多，最多 {#0} 个。', NS_LIMITS.params));
        if (!take(',')) break;
      }
      expect(')');
      const result = take(':') ? type() : undefined;
      statements = 0;
      if (take('=')) {
        if (!result) fail(own, T('用等号写的函数也要写明返回类型。'));
        const value = expression();
        const only: NsStmt = { kind: 'return', value, start: value.start, end: value.end };
        functions.push({ name: own, params, result, short: true, body: { body: [only], start: value.start, end: value.end }, start, end: before(), close: { start: value.end, end: value.end } });
      } else {
        const inner = block();
        functions.push({ name: own, params, result, short: false, body: inner, start, end: before(), close: { start: inner.end - 1, end: inner.end } });
      }
    } else fail(here(), T('最外层只能写 class 和 fun，这里是 {#0}。', show(here())));
    if (here().kind !== 'eof' && !here().fresh && !is(';')) fail(here(), T('一条语句写完要换行，或者写分号；这里多出了 {#0}。', show(here())));
  }
  if (!functions.length) fail({ start: 0, end: Math.min(source.length, 1) }, T('至少要写一个函数。'));
  return { source, classes, functions };
}
