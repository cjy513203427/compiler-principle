import { T } from '../i18n';
import { CompileError } from './model';

// The small Java of lab 68: fields that hold an integer, one static method and the calls that run it. It has just
// what the examples of lecture 14 need, and every program is also a Java program once `static` is added, so that
// Graal can compile the same text.

export const SN_LIMITS = { fields: 6, params: 4, variables: 16, calls: 8, nodes: 160, steps: 20_000, prints: 60 };
export interface SnSpan { start: number; end: number }
const fail = (at: SnSpan, message: string): never => { throw new CompileError({ stage: 'seanodes', message, start: at.start, end: at.end }); };

export type SnArithmetic = '+' | '-' | '*' | '/' | '%' | '<<' | '>>';
export type SnCompare = '<' | '<=' | '>' | '>=' | '==' | '!=';
export interface SnVariable extends SnSpan { name: string; param: boolean }
export type SnExpr = SnSpan & (
  | { kind: 'literal'; value: number }
  | { kind: 'variable'; variable: SnVariable }
  | { kind: 'field'; name: string }
  | { kind: 'negate'; operand: SnExpr }
  | { kind: 'binary'; operator: SnArithmetic; left: SnExpr; right: SnExpr }
);
export interface SnCondition extends SnSpan { operator: SnCompare; left: SnExpr; right: SnExpr }
export type SnStmt = SnSpan & (
  | { kind: 'assign'; variable: SnVariable; value?: SnExpr }
  | { kind: 'store'; field: string; value: SnExpr }
  | { kind: 'if'; condition: SnCondition; then: SnStmt[]; otherwise: SnStmt[] }
  | { kind: 'loop'; condition: SnCondition; body: SnStmt[] }
  | { kind: 'return'; value: SnExpr }
  | { kind: 'print'; value: SnExpr }
);
export interface SnProgram {
  fields: { name: string; value: number }[];
  name: string;
  params: SnVariable[];
  body: SnStmt[];
  calls: { args: number[]; text: string }[];
}

interface Token extends SnSpan { kind: 'name' | 'number' | 'mark' | 'eof'; text: string }
const WORDS = new Set(['int', 'if', 'else', 'while', 'for', 'return', 'print', 'static', 'public', 'void', 'class', 'new', 'this', 'boolean', 'true', 'false', 'do', 'break', 'continue', 'long', 'byte', 'char', 'short', 'float', 'double', 'final', 'switch', 'case', 'default', 'null']);
const MARKS = ['<<', '>>', '<=', '>=', '==', '!=', '+=', '-=', '*=', '++', '--', '+', '-', '*', '/', '%', '<', '>', '=', '(', ')', '{', '}', ',', ';'];
const COMPARE = ['<', '<=', '>', '>=', '==', '!='];
const LEVELS = [['<<', '>>'], ['+', '-'], ['*', '/', '%']];

function scan(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const rest = source.slice(at);
    const skip = /^(\s+|\/\/[^\n]*)/.exec(rest);
    if (skip) { at += skip[0].length; continue; }
    const word = /^[A-Za-z_]\w*/.exec(rest)?.[0];
    const number = /^\d+/.exec(rest)?.[0];
    const text = word ?? number ?? MARKS.find((mark) => rest.startsWith(mark));
    if (!text) return fail({ start: at, end: at + 1 }, T('不认识的字符「{#0}」。', Array.from(rest)[0]));
    tokens.push({ kind: word ? 'name' : number ? 'number' : 'mark', text, start: at, end: at + text.length });
    at += text.length;
  }
  tokens.push({ kind: 'eof', text: T('文件结尾'), start: source.length, end: source.length });
  return tokens;
}

class Parser {
  private cursor = 0;
  private nesting = 0;
  private scopes: Map<string, SnVariable>[] = [];
  private fields = new Map<string, number>();
  private count = 0;
  private tokens: Token[];
  constructor(source: string) { this.tokens = scan(source); }

  private peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  private is(text: string, ahead = 0) { return this.peek(ahead).text === text && this.peek(ahead).kind !== 'eof'; }
  private take(expected?: string): Token {
    const token = this.peek();
    if (expected && !this.is(expected)) fail(token, T('期望「{#0}」，实际读到「{#1}」。', expected, token.text));
    this.cursor++;
    return token;
  }
  private span(from: SnSpan): SnSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private nest<R>(read: () => R): R {
    if (++this.nesting > 40) fail(this.peek(), T('语法嵌套超过 {#0} 层，请缩小示例。', 40));
    const result = read();
    this.nesting--;
    return result;
  }
  private name(): Token {
    const token = this.peek();
    if (token.kind !== 'name') fail(token, T('这里需要 ASCII 标识符。'));
    if (WORDS.has(token.text)) fail(token, T('{#0} 是关键字，不能当名字。', token.text));
    return this.take();
  }
  private find(name: string) {
    for (let index = this.scopes.length - 1; index >= 0; index--) {
      const found = this.scopes[index].get(name);
      if (found) return found;
    }
    return undefined;
  }
  private declare(param: boolean): SnVariable {
    const token = this.name();
    if (this.find(token.text) || this.fields.has(token.text)) fail(token, T('{#0} 已经声明过了。', token.text));
    if (!param && ++this.count > SN_LIMITS.variables) fail(token, T('一个函数最多 {#0} 个变量。', SN_LIMITS.variables));
    const variable = { name: token.text, param, start: token.start, end: token.end };
    this.scopes[this.scopes.length - 1].set(token.text, variable);
    return variable;
  }
  private integer(): number {
    const minus = this.is('-') ? this.take() : undefined;
    const token = this.peek();
    if (token.kind !== 'number') fail(token, T('这里需要一个整数。'));
    return this.value(this.take(), minus);
  }
  private value(token: Token, minus?: Token): number {
    const value = Number(token.text) * (minus ? -1 : 1);
    if (value !== (value | 0)) fail(minus ? { start: minus.start, end: token.end } : token, T('整数要在 −2147483648 和 2147483647 之间。'));
    return value === 0 ? 0 : value;
  }

  program(): SnProgram {
    while (this.is('int') && !this.is('(', 2)) {
      this.take();
      const token = this.name();
      if (this.fields.has(token.text)) fail(token, T('{#0} 已经声明过了。', token.text));
      if (this.fields.size === SN_LIMITS.fields) fail(token, T('最多 {#0} 个字段。', SN_LIMITS.fields));
      let value = 0;
      if (this.is('=')) { this.take(); value = this.integer(); }
      this.take(';');
      this.fields.set(token.text, value);
    }
    if (!this.is('int')) fail(this.peek(), T('这里需要一个函数，例如 int foo(int a) {#0}。', '{ … }'));
    this.take();
    const name = this.name();
    if (this.fields.has(name.text)) fail(name, T('{#0} 已经声明过了。', name.text));
    this.scopes = [new Map()];
    const params: SnVariable[] = [];
    this.take('(');
    while (!this.is(')')) {
      if (params.length) this.take(',');
      if (params.length === SN_LIMITS.params) fail(this.peek(), T('最多 {#0} 个参数。', SN_LIMITS.params));
      this.take('int');
      params.push(this.declare(true));
    }
    this.take(')');
    const body = this.block();
    const calls: SnProgram['calls'] = [];
    while (this.peek().kind !== 'eof') {
      const token = this.peek();
      if (token.text === 'int') fail(token, T('这一页只有一个函数，字段要写在它前面。'));
      if (token.text !== name.text) fail(token, T('函数后面只能写对它的调用，例如 {#0}。', `${name.text}(${params.map((_, index) => index + 2).join(', ')});`));
      if (calls.length === SN_LIMITS.calls) fail(token, T('最多 {#0} 次调用。', SN_LIMITS.calls));
      this.take();
      this.take('(');
      const args: number[] = [];
      while (!this.is(')')) {
        if (args.length) this.take(',');
        args.push(this.integer());
      }
      this.take(')');
      if (args.length !== params.length) fail(this.span(token), T('{#0} 有 {#1} 个参数，这里给了 {#2} 个。', name.text, params.length, args.length));
      calls.push({ args, text: `${name.text}(${args.join(', ')})` });
      this.take(';');
    }
    if (!calls.length) fail(this.peek(), T('最后要至少调用一次，例如 {#0}。', `${name.text}(${params.map((_, index) => index + 2).join(', ')});`));
    return { fields: [...this.fields].map(([field, value]) => ({ name: field, value })), name: name.text, params, body, calls };
  }

  private block(): SnStmt[] {
    return this.nest(() => {
      this.take('{');
      this.scopes.push(new Map());
      const list: SnStmt[] = [];
      while (!this.is('}')) {
        if (this.peek().kind === 'eof') this.take('}');
        list.push(...this.statement());
      }
      this.take('}');
      this.scopes.pop();
      return list;
    });
  }
  private body(): SnStmt[] {
    if (this.is('{')) return this.block();
    if (this.is('int')) fail(this.peek(), T('声明变量要写在大括号里。'));
    return this.nest(() => this.statement());
  }
  private statement(): SnStmt[] {
    const first = this.peek();
    if (this.is('{')) return this.block();
    if (this.is('if')) {
      this.take();
      const condition = this.condition();
      const then = this.body();
      let otherwise: SnStmt[] = [];
      if (this.is('else')) { this.take(); otherwise = this.body(); }
      return [{ kind: 'if', condition, then, otherwise, ...this.span(first) }];
    }
    if (this.is('while')) {
      this.take();
      const condition = this.condition();
      return [{ kind: 'loop', condition, body: this.body(), ...this.span(first) }];
    }
    if (this.is('for')) {
      this.take();
      this.take('(');
      this.scopes.push(new Map());
      const start = this.is(';') ? [] : this.simple();
      this.take(';');
      const condition = this.compare();
      this.take(';');
      const next = this.is(')') ? [] : this.simple();
      this.take(')');
      const body = this.body();
      this.scopes.pop();
      return [...start, { kind: 'loop', condition, body: [...body, ...next], ...this.span(first) }];
    }
    if (this.is('return') || this.is('print')) {
      const { text } = this.take();
      const value = text === 'print' ? this.nest(() => { this.take('('); const inner = this.expression(); this.take(')'); return inner; }) : this.expression();
      this.take(';');
      return [{ kind: text as 'return' | 'print', value, ...this.span(first) }];
    }
    const list = this.simple();
    this.take(';');
    return list;
  }
  /** A declaration or an assignment, without the semicolon. */
  private simple(): SnStmt[] {
    const first = this.peek();
    if (this.is('int')) {
      this.take();
      // The new name is not visible in its own value.
      const token = this.peek();
      const variable = this.declare(false);
      const scope = this.scopes[this.scopes.length - 1];
      let value: SnExpr | undefined;
      if (this.is('=')) { this.take(); scope.delete(token.text); value = this.expression(); scope.set(token.text, variable); }
      return [{ kind: 'assign', variable, value, ...this.span(first) }];
    }
    const token = this.name();
    const target = this.read(token);
    const sign = this.take();
    let value: SnExpr;
    if (sign.text === '=') value = this.expression();
    else if (sign.text === '++' || sign.text === '--') value = { kind: 'binary', operator: sign.text[0] as SnArithmetic, left: target, right: { kind: 'literal', value: 1, start: sign.start, end: sign.end }, ...this.span(token) };
    else if (['+=', '-=', '*='].includes(sign.text)) {
      const right = this.expression();
      value = { kind: 'binary', operator: sign.text[0] as SnArithmetic, left: target, right, ...this.span(token) };
    } else return fail(sign, T('期望「{#0}」，实际读到「{#1}」。', '=', sign.text));
    return [target.kind === 'variable' ? { kind: 'assign', variable: target.variable, value, ...this.span(first) } : { kind: 'store', field: token.text, value, ...this.span(first) }];
  }
  private read(token: Token): SnExpr & { kind: 'variable' | 'field' } {
    const variable = this.find(token.text);
    if (variable) return { kind: 'variable', variable, start: token.start, end: token.end };
    if (this.fields.has(token.text)) return { kind: 'field', name: token.text, start: token.start, end: token.end };
    return fail(token, T('{#0} 没有声明过。', token.text));
  }
  private condition(): SnCondition {
    this.take('(');
    const condition = this.compare();
    this.take(')');
    return condition;
  }
  private compare(): SnCondition {
    const left = this.expression();
    const sign = this.peek();
    if (!COMPARE.includes(sign.text)) fail(sign, T('条件要写成一次比较，例如 a < b。'));
    this.take();
    const right = this.expression();
    return { operator: sign.text as SnCompare, left, right, ...this.span(left) };
  }
  private expression(level = 0): SnExpr {
    if (level === LEVELS.length) return this.unary();
    let left = this.expression(level + 1);
    while (LEVELS[level].includes(this.peek().text)) {
      const operator = this.take().text as SnArithmetic;
      const right = this.expression(level + 1);
      left = { kind: 'binary', operator, left, right, ...this.span(left) };
    }
    return left;
  }
  private unary(): SnExpr {
    return this.nest((): SnExpr => {
      const token = this.peek();
      if (this.is('-')) {
        this.take();
        if (this.peek().kind === 'number') return { kind: 'literal', value: this.value(this.take(), token), ...this.span(token) };
        const operand = this.unary();
        return { kind: 'negate', operand, ...this.span(token) };
      }
      if (this.is('(')) {
        this.take();
        const inner = this.expression();
        this.take(')');
        return { ...inner, ...this.span(token) };
      }
      if (token.kind === 'number') return { kind: 'literal', value: this.value(this.take()), start: token.start, end: token.end };
      const name = this.name();
      if (this.is('(')) fail(name, T('函数里不能再调用函数。'));
      return this.read(name);
    });
  }
}

export const parseSeaNodes = (source: string): SnProgram => new Parser(source).program();
