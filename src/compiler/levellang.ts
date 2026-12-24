import { T } from '../i18n';
import { CompileError } from './model';

// The language of lab 74: a small part of Java with classes, int fields and methods, arrays, loops and `print`.
// Apart from `print`, every program accepted here is one the real javac accepts.

export const LV_LIMITS = { source: 3_000, classes: 10, members: 12, params: 4, locals: 20, depth: 40, statements: 160, literal: 16, turns: 2_000, calls: 1_000, frames: 60, bytes: 8_000, prints: 60 } as const;
export interface LvSpan { start: number; end: number }
export const lvFail = (at: LvSpan, message: string): never => { throw new CompileError({ stage: 'levels', message, start: at.start, end: at.end }); };

export type LvType = { kind: 'void' } | { kind: 'int' } | { kind: 'boolean' } | { kind: 'null' } | { kind: 'class'; name: string } | { kind: 'array'; of: LvType };
export type LvArithmetic = '+' | '-' | '*' | '/' | '%';
export type LvCompare = '<' | '<=' | '>' | '>=' | '==' | '!=';
/** A local variable or a parameter; two variables with one name in different blocks are two of these. */
export interface LvLocal { name: string; type: LvType; param: boolean }
export type LvAst = LvSpan & { type: LvType; /** The value when it is known while compiling; booleans are 0 and 1. */ constant?: number } & (
  | { kind: 'number' | 'truth' | 'null' | 'this' }
  | { kind: 'local'; local: LvLocal }
  | { kind: 'field'; object: LvAst; field: LvFieldInfo; /** The class the bytecode names. */ site: LvClassInfo }
  | { kind: 'element'; array: LvAst; index: LvAst }
  | { kind: 'length'; array: LvAst }
  | { kind: 'call'; method: LvMethodInfo; object?: LvAst; args: LvAst[]; site: LvClassInfo }
  | { kind: 'new'; cls: LvClassInfo }
  | { kind: 'newarray'; of: LvType; size?: LvAst; items?: LvAst[] }
  | { kind: 'negate' | 'not'; value: LvAst }
  | { kind: 'binary'; operator: LvArithmetic; left: LvAst; right: LvAst }
  | { kind: 'compare'; operator: LvCompare; left: LvAst; right: LvAst }
  | { kind: 'logic'; operator: '&&' | '||'; left: LvAst; right: LvAst }
);
export type LvTarget = LvAst & { kind: 'local' | 'field' | 'element' };
export type LvAstStmt = LvSpan & (
  | { kind: 'declare'; local: LvLocal; value: LvAst }
  | { kind: 'assign'; target: LvTarget; operator?: LvArithmetic; value: LvAst; /** Written as `++` or `--`. */ step?: boolean }
  | { kind: 'call'; value: LvAst & { kind: 'call' } }
  | { kind: 'print'; value: LvAst }
  | { kind: 'if'; condition: LvAst; then: LvAstStmt; otherwise?: LvAstStmt }
  | { kind: 'while'; condition: LvAst; body: LvAstStmt }
  | { kind: 'dowhile'; condition: LvAst; body: LvAstStmt }
  | { kind: 'for'; init?: LvAstStmt; condition?: LvAst; step?: LvAstStmt; body: LvAstStmt }
  | { kind: 'break' | 'continue' | 'empty' }
  | { kind: 'return'; value?: LvAst }
  | { kind: 'block'; body: LvAstStmt[] }
);
export interface LvFieldInfo extends LvSpan { name: string; type: LvType; owner: LvClassInfo }
export interface LvMethodInfo extends LvSpan {
  name: string; type: LvType; params: LvLocal[]; owner: LvClassInfo; static: boolean; abstract: boolean; final: boolean;
  body: LvAstStmt[]; /** Control can run off the end of the body. */ falls: boolean; /** Where the closing brace is. */ stop: number;
}
export interface LvClassInfo extends LvSpan { name: string; parent?: LvClassInfo; abstract: boolean; final: boolean; fields: LvFieldInfo[]; methods: LvMethodInfo[] }
export interface LvProgram { source: string; classes: LvClassInfo[]; main: LvMethodInfo }

export const INT: LvType = { kind: 'int' };
export const BOOLEAN: LvType = { kind: 'boolean' };
const VOID: LvType = { kind: 'void' };
export const typeText = (type: LvType): string => (type.kind === 'class' ? type.name : type.kind === 'array' ? `${typeText(type.of)}[]` : type.kind);
export const isRef = (type: LvType) => type.kind === 'class' || type.kind === 'array' || type.kind === 'null';
export const NEGATED: Record<LvCompare, LvCompare> = { '<': '>=', '>=': '<', '>': '<=', '<=': '>', '==': '!=', '!=': '==' };
export function arithmetic(operator: LvArithmetic, a: number, b: number): number | undefined {
  switch (operator) {
    case '+': return (a + b) | 0;
    case '-': return (a - b) | 0;
    case '*': return Math.imul(a, b);
    case '/': return b === 0 ? undefined : (a / b) | 0;
    case '%': return b === 0 ? undefined : (a % b) | 0;
  }
}
export function comparison(operator: LvCompare, a: number, b: number): boolean {
  switch (operator) {
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '==': return a === b;
    case '!=': return a !== b;
  }
}
/** `true && x` is just `x`, and `false && x` is `false`: javac takes the shortcut although neither is a constant for the language. */
export function settle(ast: LvAst): LvAst {
  if (ast.kind !== 'logic' || ast.constant !== undefined) return ast;
  const left = settle(ast.left);
  if (left.constant === undefined) return ast;
  return (ast.operator === '&&') === (left.constant === 1) ? settle(ast.right) : left;
}
/** The class itself first, then its parents. */
export function lineage(cls: LvClassInfo): LvClassInfo[] {
  const list: LvClassInfo[] = [];
  for (let at: LvClassInfo | undefined = cls; at; at = at.parent) list.push(at);
  return list;
}
export const inherits = (cls: LvClassInfo, from: LvClassInfo) => lineage(cls).includes(from);

/* ---------- scanner ---------- */

interface Token extends LvSpan { kind: 'name' | 'word' | 'number' | 'mark' | 'eof'; text: string }
const WORDS = new Set(['class', 'extends', 'abstract', 'final', 'static', 'public', 'private', 'protected', 'void', 'int', 'boolean', 'long', 'short', 'byte', 'char', 'float', 'double', 'if', 'else', 'while', 'do', 'for', 'break', 'continue', 'return', 'new', 'this', 'super', 'null', 'true', 'false', 'interface', 'implements', 'switch', 'case', 'default', 'try', 'catch', 'finally', 'throw', 'throws', 'instanceof', 'import', 'package', 'enum', 'synchronized', 'volatile', 'transient', 'native', 'assert', 'goto', 'const', 'strictfp']);
const MARKS = ['==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '++', '--', '+', '-', '*', '/', '%', '<', '>', '=', '!', '(', ')', '{', '}', '[', ']', ',', ';', '.', '?', ':', '&', '|', '^', '~', '"', "'", '@'];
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
    if (!found) return lvFail({ start: at, end: at + 1 }, T('不认识的字符「{#0}」。', Array.from(rest)[0]));
    tokens.push({ kind: name ? (WORDS.has(name) ? 'word' : 'name') : number ? 'number' : 'mark', text: found, start: at, end: at + found.length });
    at += found.length;
  }
  tokens.push({ kind: 'eof', text: T('文件结尾'), start: source.length, end: source.length });
  return tokens;
}

/* ---------- parser and checker ---------- */

interface Pending { method: LvMethodInfo; body: number }

class Parser {
  private cursor = 0;
  private nesting = 0;
  private count = 0;
  private readonly tokens: Token[];
  private readonly classes: LvClassInfo[] = [];
  private scopes: LvLocal[][] = [];
  private method!: LvMethodInfo;
  /** One entry per loop around the statement; it notes whether a `break` leaves that loop. */
  private loops: { left: boolean }[] = [];
  constructor(private readonly source: string) { this.tokens = scan(source); }

  private peek(ahead = 0): Token { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  private is(text: string, ahead = 0) { const token = this.peek(ahead); return token.kind !== 'eof' && token.text === text; }
  private accept(text: string) { if (!this.is(text)) return false; this.cursor++; return true; }
  private take(text?: string): Token {
    const token = this.peek();
    if (text !== undefined && !this.is(text)) lvFail(token.kind === 'eof' ? { start: Math.max(0, token.start - 1), end: token.end } : token, T('这里应该是「{#0}」，看到的是「{#1}」。', text, token.text));
    this.cursor++;
    return token;
  }
  private name(): Token {
    const token = this.peek();
    if (token.kind !== 'name') lvFail(token.kind === 'eof' ? { start: Math.max(0, token.start - 1), end: token.end } : token, T('这里需要一个名字，看到的是「{#0}」。', token.text));
    this.cursor++;
    return token;
  }
  private span(from: LvSpan): LvSpan { return { start: from.start, end: this.tokens[Math.max(0, this.cursor - 1)].end }; }
  private nest<R>(work: () => R): R {
    if (++this.nesting > LV_LIMITS.depth) lvFail(this.peek(), T('嵌套得太深了，最多 {#0} 层。', LV_LIMITS.depth));
    const result = work();
    this.nesting--;
    return result;
  }

  program(): LvProgram {
    if (this.source.length > LV_LIMITS.source) lvFail({ start: LV_LIMITS.source, end: this.source.length }, T('程序最多 {#0} 个字符。', LV_LIMITS.source));
    this.headers();
    const pending: Pending[] = [];
    this.cursor = 0;
    for (const cls of this.classes) this.members(cls, pending);
    this.overrides();
    for (const { method, body } of pending) {
      this.cursor = body;
      this.method = method;
      this.scopes = [method.params];
      this.loops = [];
      const block = this.block();
      method.body = block.body;
      method.falls = block.falls;
      method.stop = block.end;
      if (block.falls && method.type.kind !== 'void') lvFail({ start: block.end - 1, end: block.end }, T('{#0} 要返回 {#1}，可是有一条路走到了末尾也没有 return。', method.name, typeText(method.type)));
    }
    const mains = this.classes.flatMap((cls) => cls.methods.filter((method) => method.name === 'main' && method.static));
    if (mains.length !== 1) return lvFail(mains[1] ?? { start: 0, end: 1 }, T('要有一个而且只有一个 static 方法 main，程序从它开始。'));
    if (mains[0].params.length || mains[0].type.kind !== 'void') lvFail(mains[0], T('main 写成 {#0}：没有参数，也不返回值。', 'static void main()'));
    return { source: this.source, classes: this.classes, main: mains[0] };
  }

  /** Java allows a class to be used before it is written, so the names come first. */
  private headers() {
    const parents: { cls: LvClassInfo; parent: Token }[] = [];
    while (this.peek().kind !== 'eof') {
      const flags = this.flags(['public', 'abstract', 'final']);
      if (this.is('interface') || this.is('enum') || this.is('import') || this.is('package') || this.is('@')) lvFail(this.peek(), T('这里只有类：没有接口、枚举、包和注解。'));
      this.take('class');
      const name = this.name();
      if (this.is('<')) lvFail(this.peek(), T('这里没有泛型。'));
      if (this.classes.some((item) => item.name === name.text) || name.text === 'print') lvFail(name, T('{#0} 已经声明过了。', name.text));
      if (this.classes.length === LV_LIMITS.classes) lvFail(name, T('最多 {#0} 个类。', LV_LIMITS.classes));
      if (flags.has('abstract') && flags.has('final')) lvFail(name, T('一个类不能既是 abstract 又是 final。'));
      const cls: LvClassInfo = { name: name.text, abstract: flags.has('abstract'), final: flags.has('final'), fields: [], methods: [], start: name.start, end: name.end };
      this.classes.push(cls);
      if (this.accept('extends')) parents.push({ cls, parent: this.name() });
      if (this.is('implements')) lvFail(this.peek(), T('这里只有类：没有接口、枚举、包和注解。'));
      const open = this.take('{');
      for (let depth = 1; depth > 0;) {
        const token = this.peek();
        if (token.kind === 'eof') lvFail(open, T('这个大括号没有配对的「{#0}」。', '}'));
        depth += this.is('{') ? 1 : this.is('}') ? -1 : 0;
        this.cursor++;
      }
    }
    if (!this.classes.length) lvFail({ start: 0, end: 1 }, T('先写一个类，方法都写在类里。'));
    for (const { cls, parent } of parents) {
      const found = this.classes.find((item) => item.name === parent.text);
      if (!found) return lvFail(parent, T('没有叫 {#0} 的类。', parent.text));
      if (found.final) lvFail(parent, T('{#0} 是 final，不能再有子类。', parent.text));
      if (inherits(found, cls)) lvFail(parent, T('{#0} 绕了一圈继承了自己。', cls.name));
      cls.parent = found;
    }
  }

  private flags(allowed: string[]): Set<string> {
    const flags = new Set<string>();
    for (;;) {
      const token = this.peek();
      if (['private', 'protected', 'synchronized', 'native', 'volatile', 'transient', 'strictfp'].includes(token.text) && token.kind === 'word') lvFail(token, T('这里没有 {#0}。', token.text));
      if (!['public', 'abstract', 'final', 'static'].includes(token.text) || token.kind !== 'word') return flags;
      if (!allowed.includes(token.text)) lvFail(token, T('{#0} 不能写在这里。', token.text));
      if (flags.has(token.text)) lvFail(token, T('{#0} 已经写过了。', token.text));
      flags.add(this.take().text);
    }
  }

  private type(allowVoid = false): LvType {
    const token = this.peek();
    let type: LvType;
    if (token.kind === 'word') {
      if (token.text === 'void' && allowVoid) { this.take(); return VOID; }
      if (token.text !== 'int' && token.text !== 'boolean') return lvFail(token, T('这里的类型只有 int、boolean、类和它们的数组（boolean 除外）。'));
      type = token.text === 'int' ? INT : BOOLEAN;
      this.take();
    } else {
      const name = this.name();
      if (!this.classes.some((item) => item.name === name.text)) lvFail(name, T('没有叫 {#0} 的类。', name.text));
      type = { kind: 'class', name: name.text };
    }
    if (this.is('[') && this.is(']', 1)) {
      if (type.kind === 'boolean') lvFail(this.span(token), T('这里没有 boolean 的数组。'));
      this.take(); this.take();
      if (this.is('[')) lvFail(this.peek(), T('这里没有数组的数组。'));
      return { kind: 'array', of: type };
    }
    return type;
  }

  private members(cls: LvClassInfo, pending: Pending[]) {
    this.flags(['public', 'abstract', 'final']);
    this.take('class'); this.name();
    if (this.accept('extends')) this.name();
    this.take('{');
    while (!this.accept('}')) {
      const from = this.peek();
      const flags = this.flags(['public', 'static', 'abstract', 'final']);
      if (this.is(cls.name) && this.is('(', 1)) lvFail(this.peek(), T('这里没有构造函数，也不能给字段写初值：对象刚建好时字段都是 0。'));
      if (this.is('{')) lvFail(this.peek(), T('这里没有初始化块。'));
      const type = this.type(true);
      const name = this.name();
      if (cls.fields.length + cls.methods.length === LV_LIMITS.members) lvFail(name, T('一个类最多 {#0} 个成员。', LV_LIMITS.members));
      if (this.is('(')) {
        if (name.text === 'print') lvFail(name, T('{#0} 是自带的，请换一个名字。', 'print'));
        if (cls.methods.some((item) => item.name === name.text)) lvFail(name, T('{#0} 里已经有 {#1} 了；这里没有重载。', cls.name, name.text));
        const params = this.parameters();
        const method: LvMethodInfo = { name: name.text, type, params, owner: cls, static: flags.has('static'), abstract: flags.has('abstract'), final: flags.has('final'), body: [], falls: true, start: name.start, end: name.end, stop: name.end };
        cls.methods.push(method);
        if (method.abstract) {
          if (method.static || method.final) lvFail(name, T('abstract 方法不能同时是 static 或 final。'));
          if (!cls.abstract) lvFail(name, T('只有 abstract 类里才能有 abstract 方法。'));
          this.take(';');
          continue;
        }
        pending.push({ method, body: this.cursor });
        const open = this.take('{');
        for (let depth = 1; depth > 0; this.cursor++) {
          if (this.peek().kind === 'eof') lvFail(open, T('这个大括号没有配对的「{#0}」。', '}'));
          depth += this.is('{') ? 1 : this.is('}') ? -1 : 0;
        }
        continue;
      }
      if (type.kind === 'void') lvFail(name, T('字段的类型不能是 void。'));
      if (flags.has('static') || flags.has('abstract') || flags.has('final')) lvFail(from, T('这里的字段都是普通字段：没有 static、final。'));
      if (cls.fields.some((item) => item.name === name.text) || lineage(cls).slice(1).some((base) => this.fieldsOf(base).includes(name.text))) lvFail(name, T('{#0} 或它的父类里已经有字段 {#1} 了。', cls.name, name.text));
      if (this.is('=')) lvFail(this.peek(), T('这里没有构造函数，也不能给字段写初值：对象刚建好时字段都是 0。'));
      if (this.is(',')) lvFail(this.peek(), T('一行声明一个字段。'));
      this.take(';');
      cls.fields.push({ name: name.text, type, owner: cls, start: name.start, end: name.end });
    }
  }
  /** Parents may be written later in the file, so their fields are looked up in the tokens. */
  private fieldsOf(cls: LvClassInfo): string[] { return cls.fields.map((field) => field.name); }

  private parameters(): LvLocal[] {
    const params: LvLocal[] = [];
    this.take('(');
    if (!this.is(')')) do {
      if (this.is('final')) lvFail(this.peek(), T('{#0} 不能写在这里。', 'final'));
      const type = this.type();
      const name = this.name();
      if (params.some((item) => item.name === name.text)) lvFail(name, T('{#0} 已经声明过了。', name.text));
      if (params.length === LV_LIMITS.params) lvFail(name, T('最多 {#0} 个参数。', LV_LIMITS.params));
      params.push({ name: name.text, type, param: true });
    } while (this.accept(','));
    this.take(')');
    return params;
  }

  private overrides() {
    const same = (a: LvType, b: LvType) => typeText(a) === typeText(b);
    for (const cls of this.classes) {
      for (const field of cls.fields) if (lineage(cls).slice(1).some((base) => base.fields.some((item) => item.name === field.name))) lvFail(field, T('{#0} 或它的父类里已经有字段 {#1} 了。', cls.name, field.name));
      for (const method of cls.methods) {
        const above = lineage(cls).slice(1).flatMap((base) => base.methods).find((item) => item.name === method.name);
        if (!above) continue;
        if (above.static || method.static) lvFail(method, T('父类里已经有 {#0} 了；static 方法不能被覆盖。', method.name));
        if (above.final) lvFail(method, T('父类里的 {#0} 是 final，不能覆盖。', method.name));
        if (!same(above.type, method.type) || above.params.length !== method.params.length || above.params.some((item, k) => !same(item.type, method.params[k].type))) lvFail(method, T('覆盖 {#0} 时，参数和返回类型要和父类里的一样。', method.name));
      }
      if (cls.abstract) continue;
      const seen = new Set<string>();
      for (const base of lineage(cls)) for (const method of base.methods) {
        if (!seen.has(method.name) && method.abstract) lvFail(cls, T('{#0} 还没有实现 {#1}，要么写出来，要么把类标成 abstract。', cls.name, method.name));
        seen.add(method.name);
      }
    }
  }

  /* ---- statements; each reports whether control can come out at its end */

  private block(): { body: LvAstStmt[]; falls: boolean; end: number } {
    return this.nest(() => {
      this.take('{');
      this.scopes.push([]);
      const body: LvAstStmt[] = [];
      let falls = true;
      while (!this.is('}')) {
        if (this.peek().kind === 'eof') this.take('}');
        const token = this.peek();
        if (!falls) lvFail(token, T('这条语句永远执行不到，Java 不允许。'));
        const { statement, falls: next } = this.statement(true);
        body.push(statement);
        falls = next;
      }
      this.scopes.pop();
      return { body, falls, end: this.take('}').end };
    });
  }

  private statement(inBlock = false): { statement: LvAstStmt; falls: boolean } {
    if (++this.count > LV_LIMITS.statements) lvFail(this.peek(), T('最多 {#0} 条语句。', LV_LIMITS.statements));
    return this.nest(() => {
      const from = this.peek();
      if (this.is('{')) {
        const { body, falls } = this.block();
        return { statement: { kind: 'block', body, ...this.span(from) }, falls };
      }
      if (this.accept(';')) return { statement: { kind: 'empty', ...this.span(from) }, falls: true };
      if (this.accept('if')) {
        const condition = this.condition();
        const then = this.statement();
        const otherwise = this.accept('else') ? this.statement() : undefined;
        return { statement: { kind: 'if', condition, then: then.statement, otherwise: otherwise?.statement, ...this.span(from) }, falls: !otherwise || then.falls || otherwise.falls };
      }
      if (this.accept('while')) {
        const condition = this.condition();
        if (condition.constant === 0) lvFail(condition, T('条件总是 false，循环体永远执行不到，Java 不允许。'));
        const { statement, left } = this.loop();
        return { statement: { kind: 'while', condition, body: statement, ...this.span(from) }, falls: condition.constant !== 1 || left };
      }
      if (this.accept('do')) {
        const { statement, falls, left, again } = this.loop();
        this.take('while');
        const condition = this.condition();
        this.take(';');
        return { statement: { kind: 'dowhile', condition, body: statement, ...this.span(from) }, falls: ((falls || again) && condition.constant !== 1) || left };
      }
      if (this.accept('for')) return this.for(from);
      if (this.is('break') || this.is('continue')) {
        const kind = this.take().text as 'break';
        if (this.peek().kind === 'name') lvFail(this.peek(), T('这里没有带标签的 break 和 continue。'));
        if (!this.loops.length) lvFail(from, T('{#0} 只能写在循环里。', kind));
        const loop = this.loops[this.loops.length - 1] as { left: boolean; again?: boolean };
        if (kind === 'break') loop.left = true;
        else loop.again = true;
        this.take(';');
        return { statement: { kind, ...this.span(from) }, falls: false };
      }
      if (this.accept('return')) {
        let value: LvAst | undefined;
        if (!this.is(';')) {
          value = this.expression();
          if (this.method.type.kind === 'void') lvFail(value, T('{#0} 不返回值，return 后面不能有表达式。', this.method.name));
          this.fits(value, this.method.type);
        } else if (this.method.type.kind !== 'void') lvFail(from, T('{#0} 要返回一个 {#1}。', this.method.name, typeText(this.method.type)));
        this.take(';');
        return { statement: { kind: 'return', value, ...this.span(from) }, falls: false };
      }
      const statement = this.simple(inBlock);
      this.take(';');
      statement.end = this.span(from).end;
      return { statement, falls: true };
    });
  }

  private condition(): LvAst {
    this.take('(');
    const value = this.expression();
    this.take(')');
    return this.needs(value, 'boolean');
  }
  private loop(): { statement: LvAstStmt; falls: boolean; left: boolean; again: boolean } {
    const loop: { left: boolean; again?: boolean } = { left: false };
    this.loops.push(loop);
    const { statement, falls } = this.statement();
    this.loops.pop();
    return { statement, falls, left: loop.left, again: !!loop.again };
  }
  private for(from: LvSpan): { statement: LvAstStmt; falls: boolean } {
    this.take('(');
    this.scopes.push([]);
    const init = this.is(';') ? undefined : this.simple(true);
    if (this.is(':')) lvFail(this.peek(), T('这里没有增强 for；它在字节码里也是普通循环，见实验 61。'));
    if (this.is(',')) lvFail(this.peek(), T('这里每一段只能写一条语句。'));
    this.take(';');
    const condition = this.is(';') ? undefined : this.needs(this.expression(), 'boolean');
    if (condition?.constant === 0) lvFail(condition, T('条件总是 false，循环体永远执行不到，Java 不允许。'));
    this.take(';');
    const step = this.is(')') ? undefined : this.simple(false);
    if (this.is(',')) lvFail(this.peek(), T('这里每一段只能写一条语句。'));
    this.take(')');
    const { statement, left } = this.loop();
    this.scopes.pop();
    return { statement: { kind: 'for', init, condition, step, body: statement, ...this.span(from) }, falls: (condition !== undefined && condition.constant !== 1) || left };
  }

  /** A declaration, an assignment, a step or a call, without the semicolon. */
  private simple(declare: boolean): LvAstStmt {
    const from = this.peek();
    if (this.is('final')) lvFail(from, T('{#0} 不能写在这里。', 'final'));
    const typed = (from.kind === 'word' && ['int', 'boolean', 'long', 'char', 'double', 'float', 'short', 'byte', 'void'].includes(from.text))
      || (from.kind === 'name' && (this.peek(1).kind === 'name' || (this.is('[', 1) && this.is(']', 2))));
    if (typed) {
      if (!declare) lvFail(from, T('声明要放在大括号里或 for 的开头。'));
      const type = this.type();
      const name = this.name();
      if (this.scopes.some((scope) => scope.some((item) => item.name === name.text))) lvFail(name, T('{#0} 已经声明过了。', name.text));
      if (!this.is('=')) lvFail(name, T('声明时就要给初值：{#0}。', `${typeText(type)} ${name.text} = …;`));
      this.take('=');
      let value: LvAst;
      if (this.is('{') && type.kind === 'array') {
        const open = this.peek();
        const items = this.items(type.of);
        value = { kind: 'newarray', of: type.of, items, type, ...this.span(open) };
      } else value = this.fits(this.expression(), type);
      const local: LvLocal = { name: name.text, type, param: false };
      const scope = this.scopes[this.scopes.length - 1];
      if (this.scopes.flat().length >= LV_LIMITS.locals) lvFail(name, T('一个方法里最多 {#0} 个变量。', LV_LIMITS.locals));
      scope.push(local);
      return { kind: 'declare', local, value, ...this.span(from) };
    }
    if (this.is('print') && this.is('(', 1)) {
      this.take(); this.take('(');
      const value = this.expression();
      this.take(')');
      if (value.type.kind !== 'int' && value.type.kind !== 'boolean') lvFail(value, T('print 只能输出 int 和 boolean，这里是 {#0}。', typeText(value.type)));
      return { kind: 'print', value, ...this.span(from) };
    }
    if (this.is('++') || this.is('--')) {
      const operator = this.take().text === '++' ? '+' : '-';
      return this.step(this.unary(), operator, from);
    }
    const target = this.unary();
    if (this.is('++') || this.is('--')) return this.step(target, this.take().text === '++' ? '+' : '-', from);
    const sign = this.peek();
    if (['=', '+=', '-=', '*=', '/=', '%='].includes(sign.text) && sign.kind === 'mark') {
      this.take();
      this.assignable(target);
      const value = this.expression();
      if (this.is('=')) lvFail(this.peek(), T('赋值在这里只能单独成一条语句。'));
      if (sign.text === '=') return { kind: 'assign', target: target as LvTarget, value: this.fits(value, target.type), ...this.span(from) };
      this.needs(target, 'int');
      return { kind: 'assign', target: target as LvTarget, operator: sign.text[0] as LvArithmetic, value: this.needs(value, 'int'), ...this.span(from) };
    }
    if (target.kind !== 'call') return lvFail(target, T('这不是一条语句；这里能写声明、赋值、++、-- 和方法调用。'));
    return { kind: 'call', value: target, ...this.span(from) };
  }
  private assignable(target: LvAst) {
    if (target.kind !== 'local' && target.kind !== 'field' && target.kind !== 'element') lvFail(target, target.kind === 'length' ? T('数组的 length 不能改。') : T('只能给变量、字段和数组元素赋值。'));
  }
  private step(target: LvAst, operator: LvArithmetic, from: LvSpan): LvAstStmt {
    this.assignable(target);
    this.needs(target, 'int');
    const value: LvAst = { kind: 'number', type: INT, constant: 1, ...this.span(from) };
    return { kind: 'assign', target: target as LvTarget, operator, value, step: true, ...this.span(from) };
  }

  /* ---- expressions */

  private needs(value: LvAst, kind: 'int' | 'boolean'): LvAst {
    if (value.type.kind !== kind) lvFail(value, T('这里需要 {#0}，得到的是 {#1}。', kind, typeText(value.type)));
    return value;
  }
  private fits(value: LvAst, type: LvType): LvAst {
    const from = value.type;
    if (typeText(from) === typeText(type) && from.kind !== 'void') return value;
    if (from.kind === 'null' && isRef(type)) return value;
    if (from.kind === 'class' && type.kind === 'class' && inherits(this.classOf(from), this.classOf(type))) return value;
    if (from.kind === 'array' && type.kind === 'array' && from.of.kind === 'class' && type.of.kind === 'class' && inherits(this.classOf(from.of), this.classOf(type.of))) return lvFail(value, T('Java 允许把 {#0} 当作 {#1}，可是每次写元素都要多做检查；这里不允许，见实验 60。', typeText(from), typeText(type)));
    return lvFail(value, T('需要 {#0}，得到的是 {#1}。', typeText(type), typeText(from)));
  }
  private classOf(type: LvType) { return this.classes.find((item) => type.kind === 'class' && item.name === type.name)!; }

  private expression(): LvAst {
    const value = this.nest(() => this.level(0));
    if (this.is('?')) lvFail(this.peek(), T('这里没有条件表达式，请用 if。'));
    if (this.is('&') || this.is('|') || this.is('^') || this.is('instanceof')) lvFail(this.peek(), T('这里没有运算符 {#0}。', this.peek().text));
    return value;
  }
  private level(depth: number): LvAst {
    if (depth === LEVELS.length) return this.unary();
    let left = this.level(depth + 1);
    while (LEVELS[depth].some((operator) => this.is(operator))) {
      const { text } = this.take();
      const right = this.level(depth + 1);
      left = this.binary(text, left, right);
    }
    return left;
  }
  private binary(operator: string, left: LvAst, right: LvAst): LvAst {
    const span = { start: left.start, end: right.end };
    const known = left.constant !== undefined && right.constant !== undefined;
    if (operator === '&&' || operator === '||') {
      this.needs(left, 'boolean'); this.needs(right, 'boolean');
      return { kind: 'logic', operator, left, right, type: BOOLEAN, constant: known ? (operator === '&&' ? left.constant! & right.constant! : left.constant! | right.constant!) : undefined, ...span };
    }
    if (operator in NEGATED) {
      const equality = operator === '==' || operator === '!=';
      if (!equality) { this.needs(left, 'int'); this.needs(right, 'int'); }
      else if (isRef(left.type) || isRef(right.type)) {
        const related = isRef(left.type) && isRef(right.type) && (left.type.kind === 'null' || right.type.kind === 'null' || typeText(left.type) === typeText(right.type)
          || (left.type.kind === 'class' && right.type.kind === 'class' && (inherits(this.classOf(left.type), this.classOf(right.type)) || inherits(this.classOf(right.type), this.classOf(left.type)))));
        if (!related) lvFail(span, T('{#0} 和 {#1} 不能比较。', typeText(left.type), typeText(right.type)));
        if (left.type.kind === 'null' && right.type.kind === 'null') lvFail(span, T('两边都是 null，不用比较。'));
      } else if (left.type.kind !== right.type.kind || left.type.kind === 'void') lvFail(span, T('{#0} 和 {#1} 不能比较。', typeText(left.type), typeText(right.type)));
      return { kind: 'compare', operator: operator as LvCompare, left, right, type: BOOLEAN, constant: known ? Number(comparison(operator as LvCompare, left.constant!, right.constant!)) : undefined, ...span };
    }
    this.needs(left, 'int'); this.needs(right, 'int');
    return { kind: 'binary', operator: operator as LvArithmetic, left, right, type: INT, constant: known ? arithmetic(operator as LvArithmetic, left.constant!, right.constant!) : undefined, ...span };
  }
  private unary(): LvAst {
    const from = this.peek();
    if (this.accept('-')) {
      const digits = this.peek();
      if (digits.kind === 'number') {
        this.take();
        if (Number(digits.text) > 2 ** 31) lvFail(digits, T('{#0} 超出了 int 的范围。', `-${digits.text}`));
        return { kind: 'number', type: INT, constant: -Number(digits.text) | 0, ...this.span(from) };
      }
      const value = this.needs(this.nest(() => this.unary()), 'int');
      return { kind: 'negate', value, type: INT, constant: value.constant === undefined ? undefined : -value.constant | 0, ...this.span(from) };
    }
    if (this.accept('!')) {
      const value = this.needs(this.nest(() => this.unary()), 'boolean');
      return { kind: 'not', value, type: BOOLEAN, constant: value.constant === undefined ? undefined : 1 - value.constant, ...this.span(from) };
    }
    if (this.is('+') || this.is('~')) lvFail(from, T('这里没有运算符 {#0}。', from.text));
    return this.postfix();
  }
  private postfix(): LvAst {
    const from = this.peek();
    let value: LvAst | LvClassInfo = this.primary();
    for (;;) {
      if (this.is('[')) {
        if ('fields' in value || value.type.kind !== 'array') return lvFail(this.span(from), T('这不是数组，不能取下标。'));
        this.take();
        const index = this.needs(this.expression(), 'int');
        this.take(']');
        value = { kind: 'element', array: value, index, type: value.type.of, ...this.span(from) };
      } else if (this.is('.')) {
        this.take();
        const name = this.name();
        if ('fields' in value) {
          if (!this.is('(')) lvFail(name, T('类名后面只能调用 static 方法。'));
          value = this.call(name, value, undefined, from);
        } else if (value.type.kind === 'array') {
          if (name.text !== 'length' || this.is('(')) lvFail(name, T('数组只有 length。'));
          value = { kind: 'length', array: value, type: INT, ...this.span(from) };
        } else {
          if (value.type.kind !== 'class') return lvFail(this.span(from), T('{#0} 没有字段和方法。', typeText(value.type)));
          const cls = this.classOf(value.type);
          if (this.is('(')) value = this.call(name, cls, value, from);
          else value = this.field(cls, value, name, from) ?? lvFail(name, T('{#0} 里没有字段 {#1}。', cls.name, name.text));
        }
      } else break;
    }
    if ('fields' in value) return lvFail(this.span(from), T('类名后面只能调用 static 方法。'));
    return value;
  }
  private field(cls: LvClassInfo, object: LvAst, name: Token, from: LvSpan): LvAst | undefined {
    const field = lineage(cls).flatMap((base) => base.fields).find((item) => item.name === name.text);
    return field && { kind: 'field', object, field, site: cls, type: field.type, ...this.span(from) };
  }
  private self(at: LvSpan): LvAst { return { kind: 'this', type: { kind: 'class', name: this.method.owner.name }, start: at.start, end: at.end }; }

  private call(name: Token, cls: LvClassInfo, object: LvAst | undefined, from: LvSpan, bare = false): LvAst {
    const method = lineage(cls).flatMap((base) => base.methods).find((item) => item.name === name.text);
    if (!method) return lvFail(name, T('{#0} 里没有方法 {#1}。', cls.name, name.text));
    let receiver = object;
    if (method.static) {
      if (object) lvFail(name, T('{#0} 是 static 方法，请写 {#1}。', name.text, `${method.owner.name}.${name.text}(…)`));
    } else if (bare) {
      if (this.method.static) lvFail(name, T('static 方法里没有 this，不能直接调用 {#0}。', name.text));
      receiver = this.self(name);
    } else if (!object) lvFail(name, T('{#0} 要用一个对象来调用。', name.text));
    if (name.text === 'main') lvFail(name, T('main 由系统调用，这里不要自己调用。'));
    const args: LvAst[] = [];
    this.take('(');
    if (!this.is(')')) do args.push(this.expression()); while (this.accept(','));
    const close = this.take(')');
    if (args.length !== method.params.length) lvFail({ start: name.start, end: close.end }, T('{#0} 要 {#1} 个参数，这里给了 {#2} 个。', name.text, method.params.length, args.length));
    args.forEach((arg, k) => this.fits(arg, method.params[k].type));
    return { kind: 'call', method, object: receiver, args, site: cls, type: method.type, ...this.span(from) };
  }

  private items(of: LvType): LvAst[] {
    const open = this.take('{');
    const items: LvAst[] = [];
    if (!this.is('}')) do {
      if (this.is('}')) break;
      items.push(this.fits(this.expression(), of));
    } while (this.accept(','));
    this.take('}');
    if (items.length > LV_LIMITS.literal) lvFail(this.span(open), T('数组最多直接写出 {#0} 个元素。', LV_LIMITS.literal));
    return items;
  }

  private primary(): LvAst | LvClassInfo {
    const token = this.peek();
    if (token.kind === 'number') {
      this.take();
      if (/^0\d/.test(token.text)) lvFail(token, T('0 开头的数在 Java 里是八进制，请去掉前面的 0。'));
      if (Number(token.text) > 2 ** 31 - 1) lvFail(token, T('{#0} 超出了 int 的范围。', token.text));
      return { kind: 'number', type: INT, constant: Number(token.text), start: token.start, end: token.end };
    }
    if (this.accept('true') || this.accept('false')) return { kind: 'truth', type: BOOLEAN, constant: Number(token.text === 'true'), start: token.start, end: token.end };
    if (this.accept('null')) return { kind: 'null', type: { kind: 'null' }, start: token.start, end: token.end };
    if (this.accept('this')) {
      if (this.method.static) lvFail(token, T('static 方法里没有 this。'));
      return this.self(token);
    }
    if (this.accept('(')) {
      if (this.peek().kind === 'word' && ['int', 'boolean'].includes(this.peek().text)) lvFail(this.peek(), T('这里没有强制类型转换。'));
      const value = this.expression();
      this.take(')');
      return { ...value, ...this.span(token) };
    }
    if (this.accept('new')) {
      const word = this.peek();
      let of: LvType;
      if (this.accept('int')) of = INT;
      else if (word.text === 'boolean') return lvFail(word, T('这里没有 boolean 的数组。'));
      else {
        const name = this.name();
        const cls = this.classes.find((item) => item.name === name.text) ?? lvFail(name, T('没有叫 {#0} 的类。', name.text));
        if (this.is('(')) {
          this.take();
          if (!this.is(')')) lvFail(this.peek(), T('这里没有构造函数，new {#0}() 不能带参数。', name.text));
          this.take(')');
          if (cls.abstract) lvFail(name, T('{#0} 是 abstract，不能 new。', name.text));
          return { kind: 'new', cls, type: { kind: 'class', name: cls.name }, ...this.span(token) };
        }
        of = { kind: 'class', name: cls.name };
      }
      this.take('[');
      const type: LvType = { kind: 'array', of };
      if (this.accept(']')) return { kind: 'newarray', of, items: this.items(of), type, ...this.span(token) };
      const size = this.needs(this.expression(), 'int');
      this.take(']');
      if (this.is('[')) lvFail(this.peek(), T('这里没有数组的数组。'));
      return { kind: 'newarray', of, size, type, ...this.span(token) };
    }
    if (this.is('super')) lvFail(token, T('这里没有 super。'));
    if (this.is('++') || this.is('--')) lvFail(token, T('++ 和 -- 在这里只能单独成一条语句。'));
    if (this.is('"') || this.is("'")) lvFail(token, T('这里没有字符串和字符。'));
    const name = this.name();
    if (this.is('(')) {
      if (name.text === 'print') lvFail(name, T('print 不返回值，只能单独成一条语句。'));
      return this.call(name, this.method.owner, undefined, name, true);
    }
    const local = this.scopes.flat().find((item) => item.name === name.text);
    if (local) return { kind: 'local', local, type: local.type, start: name.start, end: name.end };
    const own = lineage(this.method.owner).some((base) => base.fields.some((item) => item.name === name.text));
    if (own) {
      if (this.method.static) lvFail(name, T('static 方法里没有 this，不能直接用字段 {#0}。', name.text));
      return this.field(this.method.owner, this.self(name), name, name)!;
    }
    return this.classes.find((item) => item.name === name.text) ?? lvFail(name, T('没有叫 {#0} 的变量或字段。', name.text));
  }
}

export const parseLevels = (source: string): LvProgram => new Parser(source).program();
