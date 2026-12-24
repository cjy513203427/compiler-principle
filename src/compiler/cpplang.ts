import { T } from '../i18n';
import { CompileError } from './model';

// The language of lab 71: a small part of C++ with classes, fields, methods and several bases, but no constructors,
// references or templates. With a definition of `print` in front, every program is one the real g++ accepts.

export const CP_LIMITS = { source: 4_000, classes: 12, bases: 4, members: 12, functions: 12, subobjects: 24, parts: 60, depth: 60, instructions: 2_000, steps: 20_000, objects: 24, events: 24 } as const;
export interface CpSpan { start: number; end: number }
export const cpFail = (at: CpSpan, message: string): never => { throw new CompileError({ stage: 'objects', message, start: at.start, end: at.end }); };

export type CpType = { kind: 'void' } | { kind: 'char' } | { kind: 'int' } | { kind: 'long' } | { kind: 'null' } | { kind: 'pointer'; to: string } | { kind: 'object'; name: string };
export type CpArithmetic = '+' | '-' | '*' | '/' | '%';
export type CpCompare = '<' | '<=' | '>' | '>=' | '==' | '!=';
export type CpExpr = CpSpan & (
  | { kind: 'number'; value: number }
  | { kind: 'null' }
  | { kind: 'this' }
  | { kind: 'name'; name: string }
  | { kind: 'member'; object: CpExpr; arrow: boolean; qualifier?: string; name: string; at: CpSpan }
  | { kind: 'call'; callee: CpExpr; args: CpExpr[] }
  | { kind: 'address'; of: CpExpr }
  | { kind: 'negate'; value: CpExpr }
  | { kind: 'not'; value: CpExpr }
  | { kind: 'binary'; operator: CpArithmetic; left: CpExpr; right: CpExpr }
  | { kind: 'compare'; operator: CpCompare; left: CpExpr; right: CpExpr }
  | { kind: 'logic'; operator: '&&' | '||'; left: CpExpr; right: CpExpr }
  | { kind: 'new'; name: string }
  | { kind: 'cast'; to: CpType; value: CpExpr }
);
export type CpStmt = CpSpan & (
  | { kind: 'declare'; type: CpType; name: string; value?: CpExpr }
  | { kind: 'assign'; target: CpExpr; operator?: CpArithmetic; value: CpExpr }
  | { kind: 'evaluate'; value: CpExpr }
  | { kind: 'print'; value: CpExpr }
  | { kind: 'if'; condition: CpExpr; then: CpStmt[]; otherwise: CpStmt[] }
  | { kind: 'while'; condition: CpExpr; body: CpStmt[] }
  | { kind: 'return'; value?: CpExpr }
  | { kind: 'block'; body: CpStmt[] }
);
export interface CpParameter extends CpSpan { name: string; type: CpType }
export interface CpField extends CpSpan { kind: 'field'; name: string; type: CpType; private: boolean; initial?: number }
export interface CpFunction extends CpSpan { kind: 'function'; name: string; type: CpType; params: CpParameter[]; body: CpStmt[] }
export interface CpMethod extends CpSpan {
  kind: 'method'; name: string; type: CpType; params: CpParameter[]; private: boolean;
  /** `virtual` also holds for a method that only overrides one; `pure` methods have no body. */
  virtual: boolean; override: boolean; final: boolean; pure: boolean; body: CpStmt[]; owner: string;
}
export interface CpClass extends CpSpan { name: string; final: boolean; bases: string[]; members: (CpField | CpMethod)[] }
export interface CpProgram { source: string; classes: CpClass[]; functions: CpFunction[] }

interface Token extends CpSpan { kind: 'name' | 'word' | 'number' | 'mark' | 'eof'; text: string }
const WORDS = new Set(['class', 'struct', 'public', 'private', 'protected', 'virtual', 'override', 'final', 'void', 'char', 'int', 'long', 'bool', 'double', 'float', 'short', 'unsigned', 'auto', 'const', 'static', 'if', 'else', 'while', 'for', 'do', 'break', 'continue', 'switch', 'return', 'this', 'new', 'delete', 'nullptr', 'true', 'false', 'static_cast', 'dynamic_cast', 'reinterpret_cast', 'const_cast', 'template', 'typename', 'using', 'namespace', 'operator', 'friend', 'explicit', 'enum', 'union', 'sizeof', 'typedef', 'goto', 'try', 'catch', 'throw']);
const MARKS = ['::', '->', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '++', '--', '+', '-', '*', '/', '%', '<', '>', '=', '!', '~', '&', '(', ')', '{', '}', '[', ']', ',', ';', ':', '.', '#', '"', "'"];
const LEVELS: string[][] = [['||'], ['&&'], ['==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']];

function scan(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const rest = source.slice(at);
    const skip = /^(\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(rest);
    if (skip) { at += skip[0].length; continue; }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)?.[0];
    const number = /^\d+/.exec(rest)?.[0];
    const found = name ?? number ?? MARKS.find((mark) => rest.startsWith(mark));
    if (!found) return cpFail({ start: at, end: at + 1 }, T('不认识的字符「{#0}」。', Array.from(rest)[0]));
    tokens.push({ kind: name ? (WORDS.has(name) ? 'word' : 'name') : number ? 'number' : 'mark', text: found, start: at, end: at + found.length });
    at += found.length;
  }
  tokens.push({ kind: 'eof', text: T('文件结尾'), start: source.length, end: source.length });
  return tokens;
}

class Parser {
  private cursor = 0;
  private nesting = 0;
  private readonly tokens: Token[];
  private readonly classes: CpClass[] = [];
  constructor(private readonly source: string) { this.tokens = scan(source); }

  private peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  private is(text: string, ahead = 0) { const token = this.peek(ahead); return token.text === text && token.kind !== 'eof'; }
  private take(expected?: string): Token {
    const token = this.peek();
    if (expected && !this.is(expected)) cpFail(token, T('期望「{#0}」，实际读到「{#1}」。', expected, token.text));
    this.cursor++;
    return token;
  }
  private accept(text: string) { if (!this.is(text)) return false; this.cursor++; return true; }
  private span(from: CpSpan): CpSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private nest<R>(read: () => R): R {
    if (++this.nesting > 40) cpFail(this.peek(), T('语法嵌套超过 {#0} 层，请缩小示例。', 40));
    const result = read();
    this.nesting--;
    return result;
  }
  private name(): Token {
    const token = this.peek();
    if (token.kind !== 'name') cpFail(token, T('这里需要一个名字。'));
    return this.take();
  }

  program(): CpProgram {
    const functions: CpFunction[] = [];
    while (this.peek().kind !== 'eof') {
      if (this.is('class') || this.is('struct')) {
        if (this.classes.length === CP_LIMITS.classes) cpFail(this.peek(), T('最多 {#0} 个类。', CP_LIMITS.classes));
        this.class();
        continue;
      }
      const from = this.peek();
      const type = this.type();
      const name = this.name();
      if (functions.some((item) => item.name === name.text) || this.classes.some((item) => item.name === name.text)) cpFail(name, T('{#0} 已经声明过了。', name.text));
      if (name.text === 'print') cpFail(name, T('{#0} 是自带的函数，请换一个名字。', 'print'));
      const params = this.parameters();
      if (functions.length === CP_LIMITS.functions) cpFail(name, T('最多 {#0} 个函数。', CP_LIMITS.functions));
      functions.push({ kind: 'function', name: name.text, type, params, body: this.block(), ...this.span(from) });
    }
    const main = functions.find((item) => item.name === 'main');
    if (!main || main.params.length) cpFail(main ?? { start: 0, end: 1 }, T('要有一个没有参数的函数 main，程序从它开始。'));
    if (main!.type.kind !== 'int') cpFail(main!, T('main 的返回类型要写 int。'));
    return { source: this.source, classes: this.classes, functions };
  }

  private type(): CpType {
    const token = this.peek();
    if (token.kind === 'word' && ['void', 'char', 'int', 'long'].includes(token.text)) {
      this.take();
      if (this.is('*')) cpFail(this.peek(), T('这里只有指向对象的指针。'));
      return { kind: token.text as 'int' };
    }
    if (token.kind === 'word') cpFail(token, T('这里的类型只有 char、int、long、类和指向类的指针。'));
    const name = this.name();
    if (!this.classes.some((item) => item.name === name.text)) cpFail(name, T('没有叫 {#0} 的类；类要先写出来，再使用。', name.text));
    return this.accept('*') ? { kind: 'pointer', to: name.text } : { kind: 'object', name: name.text };
  }

  private class() {
    const from = this.take();
    const name = this.name();
    if (this.classes.some((item) => item.name === name.text) || name.text === 'print') cpFail(name, T('{#0} 已经声明过了。', name.text));
    const made: CpClass = { name: name.text, final: this.accept('final'), bases: [], members: [], start: from.start, end: name.end };
    if (this.accept(':')) {
      do {
        if (this.is('virtual')) cpFail(this.peek(), T('这里没有虚继承，父类出现几次就有几份。'));
        if (this.is('private') || this.is('protected') || (from.text === 'class' && !this.is('public'))) cpFail(this.peek(), T('这里只有公开的继承，请写 public；class 不写就是 private。'));
        this.accept('public');
        if (this.is('virtual')) cpFail(this.peek(), T('这里没有虚继承，父类出现几次就有几份。'));
        const base = this.name();
        const known = this.classes.find((item) => item.name === base.text);
        if (!known) cpFail(base, T('没有叫 {#0} 的类；类要先写出来，再使用。', base.text));
        if (known!.final) cpFail(base, T('{#0} 是 final，不能再有子类。', base.text));
        if (made.bases.includes(base.text)) cpFail(base, T('{#0} 已经写过了。', base.text));
        made.bases.push(base.text);
      } while (this.accept(','));
      if (made.bases.length > CP_LIMITS.bases) cpFail(this.span(name), T('一个类最多 {#0} 个父类。', CP_LIMITS.bases));
    }
    // The class is known inside itself, for pointers.
    this.classes.push(made);
    this.take('{');
    let hidden = from.text === 'class';
    while (!this.is('}')) {
      if (this.is('protected')) cpFail(this.peek(), T('这里只有 public 和 private。'));
      if (this.is('public') || this.is('private')) { hidden = this.take().text === 'private'; this.take(':'); continue; }
      const member = this.member(made, hidden);
      if (member.name === made.name) cpFail(member, T('这里没有构造函数，字段的初值写在声明里，例如 {#0}。', 'int a = 1;'));
      if (made.members.some((item) => item.name === member.name)) cpFail(member, T('{#0} 里已经有 {#1} 了；这里一个名字只能用一次，没有重载。', made.name, member.name));
      if (made.members.length === CP_LIMITS.members) cpFail(member, T('一个类最多 {#0} 个成员。', CP_LIMITS.members));
      made.members.push(member);
    }
    this.take('}');
    made.end = this.take(';').end;
  }

  private member(owner: CpClass, hidden: boolean): CpField | CpMethod {
    const from = this.peek();
    if (this.is('~')) cpFail(from, T('这里没有析构函数。'));
    if (from.text === owner.name && this.is('(', 1)) cpFail(from, T('这里没有构造函数，字段的初值写在声明里，例如 {#0}。', 'int a = 1;'));
    const virtual = this.accept('virtual');
    if (this.is('~')) cpFail(this.peek(), T('这里没有析构函数。'));
    const type = this.type();
    const name = this.name();
    if (this.is('(')) {
      const params = this.parameters();
      const method: CpMethod = { kind: 'method', name: name.text, type, params, private: hidden, virtual, override: false, final: false, pure: false, body: [], owner: owner.name, start: from.start, end: name.end };
      while (this.is('override') || this.is('final')) method[this.take().text as 'override' | 'final'] = true;
      if (this.is('const')) cpFail(this.peek(), T('这里没有 const，请去掉。'));
      if (this.accept('=')) {
        const zero = this.take();
        if (zero.text !== '0') cpFail(zero, T('没有方法体的虚方法写成 {#0}。', '= 0;'));
        this.take(';');
        method.pure = true;
      } else method.body = this.block();
      method.end = this.span(from).end;
      return method;
    }
    if (virtual) cpFail(name, T('只有方法能写 virtual。'));
    if (type.kind === 'void') cpFail(name, T('字段的类型不能是 void。'));
    if (type.kind === 'object' && type.name === owner.name) cpFail(name, T('一个对象里放不下另一个同类的对象，请用指针 {#0}。', `${owner.name}*`));
    let initial: number | undefined;
    if (this.accept('=')) {
      if (type.kind === 'object') cpFail(this.peek(), T('这里需要一个数。'));
      if (type.kind === 'pointer') { this.take('nullptr'); initial = 0; }
      else { const minus = this.accept('-'); initial = this.number().value * (minus ? -1 : 1); }
      if (initial === 0) initial = 0;
      if (type.kind === 'char' && (initial < -128 || initial > 127)) cpFail(this.tokens[this.cursor - 1], T('char 只放得下 −128 到 127。'));
    }
    if (this.is('[')) cpFail(this.peek(), T('这里没有数组。'));
    this.take(';');
    return { kind: 'field', name: name.text, type, private: hidden, initial, ...this.span(from) };
  }

  private parameters(): CpParameter[] {
    const params: CpParameter[] = [];
    this.take('(');
    if (!this.is(')')) do {
      const from = this.peek();
      const type = this.type();
      if (type.kind === 'void') cpFail(from, T('参数的类型不能是 void。'));
      if (type.kind === 'object') cpFail(from, T('按值传对象会复制一份，只留下父类那一截；这里请用指针 {#0}。', `${type.name}*`));
      const name = this.name();
      if (params.some((item) => item.name === name.text)) cpFail(name, T('{#0} 已经写过了。', name.text));
      params.push({ name: name.text, type, ...this.span(from) });
    } while (this.accept(','));
    this.take(')');
    if (params.length > 4) cpFail(params[4], T('最多 {#0} 个参数。', 4));
    return params;
  }

  private block(): CpStmt[] {
    return this.nest(() => {
      const list: CpStmt[] = [];
      this.take('{');
      while (!this.is('}')) { if (this.peek().kind === 'eof') this.take('}'); list.push(this.statement()); }
      this.take('}');
      return list;
    });
  }
  private body(): CpStmt[] { return this.is('{') ? this.block() : this.nest(() => [this.statement()]); }

  private statement(): CpStmt {
    const from = this.peek();
    if (this.is('{')) return { kind: 'block', body: this.block(), ...this.span(from) };
    if (this.accept('if')) {
      this.take('(');
      const condition = this.expression();
      this.take(')');
      const then = this.body();
      const otherwise = this.accept('else') ? this.body() : [];
      return { kind: 'if', condition, then, otherwise, ...this.span(from) };
    }
    if (this.accept('while')) {
      this.take('(');
      const condition = this.expression();
      this.take(')');
      return { kind: 'while', condition, body: this.body(), ...this.span(from) };
    }
    if (this.accept('return')) {
      const value = this.is(';') ? undefined : this.expression();
      this.take(';');
      return { kind: 'return', value, ...this.span(from) };
    }
    if (this.is('for') || this.is('do')) cpFail(from, T('这里的循环只有 while。'));
    if (this.is('delete')) cpFail(from, T('这里没有 delete，用 new 造出来的对象留到程序结束。'));
    if (from.kind === 'name' && from.text === 'print' && this.is('(', 1)) {
      this.take();
      this.take('(');
      const value = this.expression();
      this.take(')');
      this.take(';');
      return { kind: 'print', value, ...this.span(from) };
    }
    const declares = (from.kind === 'word' && ['void', 'char', 'int', 'long', 'bool', 'double', 'float', 'short', 'unsigned', 'auto', 'const', 'static'].includes(from.text))
      || (from.kind === 'name' && (this.peek(1).kind === 'name' || ((this.is('*', 1) || this.is('&', 1)) && this.peek(2).kind === 'name' && this.is('=', 3))));
    if (declares) {
      const type = this.type();
      if (this.is('&')) cpFail(this.peek(), T('这里没有引用，请用指针。'));
      const name = this.name();
      if (type.kind === 'void') cpFail(name, T('变量的类型不能是 void。'));
      let value: CpExpr | undefined;
      if (this.is('=')) {
        if (type.kind === 'object') cpFail(this.peek(), T('复制对象会只留下声明的那一截；这里请用指针 {#0}。', `${type.name}*`));
        this.take();
        value = this.expression();
      } else if (type.kind !== 'object') cpFail(name, T('变量 {#0} 要有初值。', name.text));
      this.take(';');
      return { kind: 'declare', type, name: name.text, value, ...this.span(from) };
    }
    if (this.is('++') || this.is('--')) {
      const operator = this.take().text[0] as '+' | '-';
      const target = this.postfix();
      this.take(';');
      return { kind: 'assign', target, operator, value: { kind: 'number', value: 1, ...this.span(from) }, ...this.span(from) };
    }
    const target = this.expression();
    if (this.is('++') || this.is('--')) {
      const mark = this.take();
      this.take(';');
      return { kind: 'assign', target, operator: mark.text[0] as '+' | '-', value: { kind: 'number', value: 1, start: mark.start, end: mark.end }, ...this.span(from) };
    }
    const mark = ['=', '+=', '-=', '*=', '/=', '%='].find((text) => this.is(text));
    if (mark) {
      this.take();
      const value = this.expression();
      if (this.is('=')) cpFail(this.peek(), T('一个语句里只能赋值一次。'));
      this.take(';');
      return { kind: 'assign', target, operator: mark.length > 1 ? (mark[0] as CpArithmetic) : undefined, value, ...this.span(from) };
    }
    if (target.kind !== 'call') cpFail(target, T('这个语句什么也没有做；这里需要赋值或者调用。'));
    this.take(';');
    return { kind: 'evaluate', value: target, ...this.span(from) };
  }

  private expression(level = 0): CpExpr {
    if (level === 0) return this.nest(() => this.chain(0));
    return this.chain(level);
  }
  private chain(level: number): CpExpr {
    if (level === LEVELS.length) return this.unary();
    let left = this.chain(level + 1);
    let length = 0;
    while (LEVELS[level].some((text) => this.is(text))) {
      if (++length > 40) cpFail(this.peek(), T('一个算式最多接 {#0} 个运算。', 40));
      const operator = this.take().text;
      const right = this.chain(level + 1);
      const at = { start: left.start, end: right.end };
      if (level < 2) left = { kind: 'logic', operator: operator as '&&', left, right, ...at };
      else if (level < 4) left = { kind: 'compare', operator: operator as CpCompare, left, right, ...at };
      else left = { kind: 'binary', operator: operator as CpArithmetic, left, right, ...at };
    }
    return left;
  }

  private unary(): CpExpr {
    const from = this.peek();
    if (this.is('-') || this.is('!') || this.is('&')) {
      const mark = this.take().text;
      const value = this.nest(() => this.unary());
      if (mark === '&') return { kind: 'address', of: value, ...this.span(from) };
      return { kind: mark === '-' ? 'negate' : 'not', value, ...this.span(from) };
    }
    if (this.is('*')) cpFail(from, T('这里不写 *，用 {#0} 直接取成员。', 'p->x'));
    return this.postfix();
  }

  private number() {
    const token = this.peek();
    if (token.kind !== 'number') cpFail(token, T('这里需要一个数。'));
    if (Number(token.text) > 2 ** 31 - 1 || (token.text.length > 1 && token.text[0] === '0')) cpFail(token, T('整数要写成十进制，最大 {#0}。', 2 ** 31 - 1));
    this.take();
    return { value: Number(token.text), start: token.start, end: token.end };
  }

  private args(): CpExpr[] {
    const args: CpExpr[] = [];
    this.take('(');
    if (!this.is(')')) do args.push(this.expression()); while (this.accept(','));
    this.take(')');
    return args;
  }

  private postfix(): CpExpr {
    const from = this.peek();
    let value = this.primary();
    for (;;) {
      if (this.is('(')) {
        if (value.kind !== 'name' && value.kind !== 'member') cpFail(this.peek(), T('这里不能调用。'));
        value = { kind: 'call', callee: value, args: this.args(), ...this.span(from) };
      } else if (this.is('.') || this.is('->')) {
        const arrow = this.take().text === '->';
        const { qualifier, name } = this.qualified();
        value = { kind: 'member', object: value, arrow, qualifier, name: name.text, at: { start: name.start, end: name.end }, ...this.span(from) };
      } else return value;
    }
  }
  private qualified() {
    const first = this.name();
    if (!this.accept('::')) return { name: first };
    if (!this.classes.some((item) => item.name === first.text)) cpFail(first, T('没有叫 {#0} 的类；类要先写出来，再使用。', first.text));
    return { qualifier: first.text, name: this.name() };
  }

  private primary(): CpExpr {
    const from = this.peek();
    if (from.kind === 'number') return { kind: 'number', ...this.number() };
    if (this.accept('(')) {
      if (this.peek().kind === 'word' && ['char', 'int', 'long'].includes(this.peek().text)) cpFail(this.peek(), T('类型转换请写成 {#0}。', 'static_cast<int>(x)'));
      const value = this.expression();
      this.take(')');
      return { ...value, ...this.span(from) };
    }
    if (this.accept('nullptr')) return { kind: 'null', ...this.span(from) };
    if (this.accept('this')) return { kind: 'this', ...this.span(from) };
    if (this.accept('new')) {
      const name = this.name();
      if (!this.classes.some((item) => item.name === name.text)) cpFail(name, T('没有叫 {#0} 的类；类要先写出来，再使用。', name.text));
      if (this.is('(') || this.is('{')) cpFail(this.peek(), T('这里没有构造函数，写成 {#0} 就可以了。', `new ${name.text}`));
      return { kind: 'new', name: name.text, ...this.span(from) };
    }
    if (this.accept('static_cast')) {
      this.take('<');
      const to = this.type();
      if (to.kind === 'void' || to.kind === 'object') cpFail(this.span(from), T('只能转换成整数或者指针。'));
      this.take('>');
      this.take('(');
      const value = this.expression();
      this.take(')');
      return { kind: 'cast', to, value, ...this.span(from) };
    }
    if (this.is('dynamic_cast')) cpFail(from, T('这里没有 dynamic_cast，用 static_cast，由写程序的人保证类型对。'));
    if (from.kind !== 'name') cpFail(from, T('这里需要一个表达式。'));
    if (from.text === 'print' && this.is('(', 1)) cpFail(from, T('print 要单独写成一个语句。'));
    if (this.is('::', 1)) {
      const { qualifier, name } = this.qualified();
      const own: CpExpr = { kind: 'this', start: from.start, end: from.end };
      return { kind: 'member', object: own, arrow: true, qualifier, name: name.text, at: { start: name.start, end: name.end }, ...this.span(from) };
    }
    this.take();
    return { kind: 'name', name: from.text, start: from.start, end: from.end };
  }
}

export function parseCpp(source: string): CpProgram {
  if (source.length > CP_LIMITS.source) cpFail({ start: CP_LIMITS.source, end: source.length }, T('代码最多 {#0} 个字符。', CP_LIMITS.source));
  return new Parser(source).program();
}
