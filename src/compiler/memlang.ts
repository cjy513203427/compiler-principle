import { T } from '../i18n';
import { CompileError } from './model';

// The small language of lab 69: integer fields that every thread can see, a few threads, and one print at the end.
// Everything inside a thread is Java except that `x.compareAndSet(a, b)` works on a volatile int directly.

export const MM_LIMITS = { fields: 6, threads: 4, variables: 10, prints: 6, operations: 40, states: 8_000, window: 8 };
export interface MmSpan { start: number; end: number }
const fail = (at: MmSpan, message: string): never => { throw new CompileError({ stage: 'memmodel', message, start: at.start, end: at.end }); };

export type MmArithmetic = '+' | '-' | '*';
export type MmCompare = '<' | '<=' | '>' | '>=' | '==' | '!=';
export type MmExpr = MmSpan & (
  | { kind: 'literal'; value: number }
  | { kind: 'local'; name: string }
  | { kind: 'field'; name: string }
  | { kind: 'binary'; operator: MmArithmetic; left: MmExpr; right: MmExpr }
);
export type MmCondition = MmSpan & (
  | { kind: 'compare'; operator: MmCompare; left: MmExpr; right: MmExpr }
  | { kind: 'cas'; field: string; expected: MmExpr; next: MmExpr; negated: boolean }
);
export type MmStmt = MmSpan & (
  | { kind: 'set'; local: string; value: MmExpr }
  | { kind: 'store'; field: string; value: MmExpr }
  | { kind: 'cas'; condition: MmCondition & { kind: 'cas' } }
  | { kind: 'if'; condition: MmCondition; then: MmStmt[]; otherwise: MmStmt[] }
  | { kind: 'while'; condition: MmCondition; body: MmStmt[] }
  | { kind: 'synchronized'; lock: string; body: MmStmt[] }
);
export interface MmField extends MmSpan { name: string; value: number; volatile: boolean }
export interface MmThread extends MmSpan { name: string; locals: string[]; body: MmStmt[] }
export interface MmProgram { source: string; fields: MmField[]; threads: MmThread[]; prints: string[] }

interface Token extends MmSpan { kind: 'name' | 'number' | 'mark' | 'eof'; text: string }
const WORDS = new Set(['int', 'volatile', 'thread', 'if', 'else', 'while', 'synchronized', 'print', 'compareAndSet', 'for', 'return', 'static', 'public', 'void', 'class', 'new', 'boolean', 'true', 'false', 'do', 'break', 'continue', 'long', 'final', 'null', 'this']);
const MARKS = ['<=', '>=', '==', '!=', '+=', '-=', '*=', '++', '--', '+', '-', '*', '<', '>', '=', '(', ')', '{', '}', ',', ';', '.', '!'];
const COMPARE = ['<', '<=', '>', '>=', '==', '!='];
const LEVELS = [['+', '-'], ['*']];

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
  private fields: MmField[] = [];
  private threads: MmThread[] = [];
  /** Locals declared so far, with the thread they belong to. Their names differ across threads so that print can name them. */
  private locals = new Map<string, number>();
  private open: Set<string>[] = [];
  private tokens: Token[];
  constructor(private readonly source: string) { this.tokens = scan(source); }

  private peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  private is(text: string, ahead = 0) { return this.peek(ahead).text === text && this.peek(ahead).kind !== 'eof'; }
  private take(expected?: string): Token {
    const token = this.peek();
    if (expected && !this.is(expected)) fail(token, T('期望「{#0}」，实际读到「{#1}」。', expected, token.text));
    this.cursor++;
    return token;
  }
  private span(from: MmSpan): MmSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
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
  private fresh(): Token {
    const token = this.name();
    if (/^t\d+$/.test(token.text)) fail(token, T('t1、t2 这样的名字留给编译时的临时变量，请换一个。'));
    if (this.locals.has(token.text) || this.fields.some((field) => field.name === token.text)) fail(token, T('{#0} 已经声明过了；每个线程的局部变量也要用不同的名字。', token.text));
    return token;
  }

  program(): MmProgram {
    while (this.is('int') || this.is('volatile')) {
      const first = this.peek();
      const volatile = this.is('volatile');
      if (volatile) this.take();
      this.take('int');
      do {
        if (this.is(',')) this.take();
        const token = this.fresh();
        if (this.fields.length === MM_LIMITS.fields) fail(token, T('最多 {#0} 个字段。', MM_LIMITS.fields));
        const value = this.is('=') ? (this.take(), this.integer()) : 0;
        this.fields.push({ name: token.text, value, volatile, ...this.span(first) });
      } while (this.is(','));
      this.take(';');
    }
    while (this.is('thread')) {
      const first = this.take();
      const token = this.name();
      if (this.threads.some((thread) => thread.name === token.text)) fail(token, T('已经有一个线程叫 {#0} 了。', token.text));
      if (this.threads.length === MM_LIMITS.threads) fail(token, T('最多 {#0} 个线程。', MM_LIMITS.threads));
      this.open = [];
      const body = this.block();
      const mine = this.threads.length;
      this.threads.push({ name: token.text, body, locals: [...this.locals].filter(([, thread]) => thread === mine).map(([name]) => name), ...this.span(first) });
    }
    if (!this.threads.length) fail(this.peek(), T('这里需要一个线程，例如 {#0}。', 'thread A { x = 1; }'));
    if (!this.is('print')) fail(this.peek(), T('线程后面要有一行 print，写出要看的字段或局部变量，例如 {#0}。', `print(${this.fields[0]?.name ?? 'x'});`));
    this.take();
    this.take('(');
    const prints: string[] = [];
    do {
      if (this.is(',')) this.take();
      const token = this.name();
      if (!this.locals.has(token.text) && !this.fields.some((field) => field.name === token.text)) fail(token, T('{#0} 没有声明过。', token.text));
      if (prints.length === MM_LIMITS.prints) fail(token, T('print 最多写 {#0} 个名字。', MM_LIMITS.prints));
      if (!prints.includes(token.text)) prints.push(token.text);
    } while (this.is(','));
    this.take(')');
    this.take(';');
    if (this.peek().kind !== 'eof') fail(this.peek(), T('print 要写在最后，它等所有线程都结束才执行。'));
    return { source: this.source, fields: this.fields, threads: this.threads, prints };
  }
  private integer(): number {
    const first = this.peek();
    const negative = this.is('-');
    if (negative) this.take();
    const token = this.peek();
    if (token.kind !== 'number') fail(token, T('这里需要一个整数。'));
    this.take();
    const value = Number(token.text) * (negative ? -1 : 1);
    if (Math.abs(value) > 1_000_000) fail(this.span(first), T('整数要在 −1000000 和 1000000 之间。'));
    return value;
  }
  private block(): MmStmt[] {
    return this.nest(() => {
      const list: MmStmt[] = [];
      this.open.push(new Set());
      this.take('{');
      while (!this.is('}')) {
        if (this.peek().kind === 'eof') this.take('}');
        list.push(this.statement());
      }
      this.take('}');
      this.open.pop();
      return list;
    });
  }
  /** The body of if and while: a block or one statement. */
  private body(): MmStmt[] {
    if (this.is('{')) return this.block();
    if (this.is('int')) fail(this.peek(), T('声明变量要写在大括号里。'));
    if (this.is(';')) { this.take(); return []; }
    return this.nest(() => [this.statement()]);
  }
  private statement(): MmStmt {
    const first = this.peek();
    if (this.is('if')) {
      this.take();
      const condition = this.condition();
      const then = this.body();
      const otherwise = this.is('else') ? (this.take(), this.body()) : [];
      return { kind: 'if', condition, then, otherwise, ...this.span(first) };
    }
    if (this.is('while')) {
      this.take();
      const condition = this.condition();
      return { kind: 'while', condition, body: this.body(), ...this.span(first) };
    }
    if (this.is('synchronized')) {
      this.take();
      this.take('(');
      const lock = this.is('this') ? this.take().text : this.name().text;
      this.take(')');
      return { kind: 'synchronized', lock, body: this.block(), ...this.span(first) };
    }
    if (this.is('int')) {
      this.take();
      const token = this.fresh();
      if (this.locals.size === MM_LIMITS.variables) fail(token, T('所有线程一共最多 {#0} 个局部变量。', MM_LIMITS.variables));
      // Without a value it is 0 here; the language has no check for definite assignment.
      const value: MmExpr = this.is('=') ? (this.take(), this.expression()) : { kind: 'literal', value: 0, start: token.start, end: token.end };
      this.locals.set(token.text, this.threads.length);
      this.open[this.open.length - 1].add(token.text);
      this.take(';');
      return { kind: 'set', local: token.text, value, ...this.span(first) };
    }
    const token = this.name();
    if (this.is('.')) {
      const condition = this.cas(token, false);
      this.take(';');
      return { kind: 'cas', condition, ...this.span(first) };
    }
    const target = this.read(token);
    const sign = this.take();
    let value: MmExpr;
    if (sign.text === '=') value = this.expression();
    else if (sign.text === '++' || sign.text === '--') value = { kind: 'binary', operator: sign.text[0] as MmArithmetic, left: target, right: { kind: 'literal', value: 1, start: sign.start, end: sign.end }, ...this.span(token) };
    else if (['+=', '-=', '*='].includes(sign.text)) {
      const right = this.expression();
      value = { kind: 'binary', operator: sign.text[0] as MmArithmetic, left: target, right, ...this.span(token) };
    } else return fail(sign, T('期望「{#0}」，实际读到「{#1}」。', '=', sign.text));
    this.take(';');
    return target.kind === 'local' ? { kind: 'set', local: target.name, value, ...this.span(first) } : { kind: 'store', field: token.text, value, ...this.span(first) };
  }
  private read(token: Token): MmExpr & { kind: 'local' | 'field' } {
    if (this.open.some((scope) => scope.has(token.text))) return { kind: 'local', name: token.text, start: token.start, end: token.end };
    if (this.fields.some((field) => field.name === token.text)) return { kind: 'field', name: token.text, start: token.start, end: token.end };
    if (this.locals.has(token.text) && this.locals.get(token.text) !== this.threads.length) fail(token, T('{#0} 是另一个线程的局部变量，这里看不到它；要共用就声明成字段。', token.text));
    return fail(token, T('{#0} 没有声明过。', token.text));
  }
  private cas(token: Token, negated: boolean): MmCondition & { kind: 'cas' } {
    const field = this.fields.find((item) => item.name === token.text);
    this.take('.');
    this.take('compareAndSet');
    if (!field?.volatile) fail(token, T('compareAndSet 只能用在 volatile 字段上。'));
    this.take('(');
    const expected = this.expression();
    this.take(',');
    const next = this.expression();
    this.take(')');
    return { kind: 'cas', field: token.text, expected, next, negated, ...this.span(token) };
  }
  private condition(): MmCondition {
    this.take('(');
    const first = this.peek();
    const negated = this.is('!');
    if (negated) this.take();
    let condition: MmCondition;
    if (negated || this.is('.', 1)) {
      const token = this.name();
      if (!this.is('.')) fail(token, T('条件要写成一次比较或者 compareAndSet，例如 {#0}。', 'x == 0'));
      condition = { ...this.cas(token, negated), ...this.span(first) };
    } else {
      const left = this.expression();
      const sign = this.peek();
      if (!COMPARE.includes(sign.text)) fail(sign, T('条件要写成一次比较或者 compareAndSet，例如 {#0}。', 'x == 0'));
      this.take();
      const right = this.expression();
      condition = { kind: 'compare', operator: sign.text as MmCompare, left, right, ...this.span(first) };
    }
    this.take(')');
    return condition;
  }
  private expression(level = 0): MmExpr {
    if (level === LEVELS.length) return this.unary();
    let left = this.expression(level + 1);
    while (LEVELS[level].includes(this.peek().text)) {
      const operator = this.take().text as MmArithmetic;
      const right = this.expression(level + 1);
      left = { kind: 'binary', operator, left, right, ...this.span(left) };
    }
    return left;
  }
  private unary(): MmExpr {
    return this.nest((): MmExpr => {
      const token = this.peek();
      if (this.is('-') || token.kind === 'number') return { kind: 'literal', value: this.integer(), ...this.span(token) };
      if (this.is('(')) {
        this.take();
        const inner = this.expression();
        this.take(')');
        return { ...inner, ...this.span(token) };
      }
      return this.read(this.name());
    });
  }
}

export const parseMemory = (source: string): MmProgram => new Parser(source).program();
