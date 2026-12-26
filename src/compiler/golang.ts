import { T } from '../i18n';

/**
 * The input of lab 87: a small part of Go. Functions, `go`, channels of int, loops and conditions, and four calls that
 * stand for what a real program does with its time:
 *
 *   work(3)     compute for 3 ticks
 *   fetch(6)    ask another machine and wait 6 ticks for the answer
 *   syscall(6)  a system call that keeps its thread for 6 ticks
 *   Gosched()   let others go first
 */

export type GoType = 'int' | 'bool' | 'chan';
export type GoSpan = { line: number; start: number; end: number };
/** `constant` is set where the value is known without running the program. */
export type GoExpr = GoSpan & { type?: GoType; constant?: bigint } & (
  | { kind: 'number'; value: number }
  | { kind: 'bool'; value: boolean }
  | { kind: 'name'; name: string }
  | { kind: 'binary'; op: string; left: GoExpr; right: GoExpr }
  | { kind: 'unary'; op: '-' | '!' | '+'; of: GoExpr }
  | { kind: 'receive'; of: GoExpr }
  | { kind: 'call'; name: string; args: GoExpr[] }
  | { kind: 'make'; size?: GoExpr });
export type GoWait = 'work' | 'fetch' | 'syscall';
export type GoStatement = GoSpan & (
  | { kind: 'define' | 'assign'; names: string[]; value: GoExpr }
  | { kind: 'send'; to: GoExpr; value: GoExpr }
  | { kind: 'expression'; value: GoExpr }
  | { kind: 'go'; name: string; args: GoExpr[] }
  | { kind: 'close'; of: GoExpr }
  | { kind: 'print'; args: GoExpr[] }
  | { kind: 'spend'; how: GoWait; ticks: GoExpr }
  | { kind: 'yield' }
  | { kind: 'if'; test: GoExpr; yes: GoStatement[]; no: GoStatement[] }
  | { kind: 'for'; first?: GoStatement; test?: GoExpr; next?: GoStatement; body: GoStatement[] }
  | { kind: 'range'; name?: string; over: GoExpr; body: GoStatement[] }
  | { kind: 'return'; value?: GoExpr }
  | { kind: 'break' | 'continue' });
export type GoFunction = { name: string; params: { name: string; type: GoType }[]; result?: 'int'; body: GoStatement[]; line: number };
export type GoIssue = { message: string; start: number; end: number };
export type GoProgram = { source: string; lines: string[]; functions: Map<string, GoFunction>; procs: number; slice: number };

export const GO_LIMITS = { source: 2000, procs: 4, slice: 50, wait: 60, buffer: 16, constant: 1_000_000, nesting: 40 };
const BUILTIN = ['work', 'fetch', 'syscall', 'Gosched', 'println', 'close', 'make'];
const KEYWORDS = ['func', 'go', 'chan', 'if', 'else', 'for', 'range', 'return', 'break', 'continue', 'int', 'bool', 'true', 'false',
  'var', 'const', 'type', 'struct', 'map', 'select', 'switch', 'case', 'default', 'defer', 'package', 'import', 'interface', 'goto', 'fallthrough'];

class Refusal extends Error {
  constructor(public issue: GoIssue) { super(issue.message); }
}
type Token = GoSpan & { text: string; kind: 'name' | 'number' | 'sign' | 'semicolon' | 'end' };

/** As in Go, a line that ends in a name, a number, `)`, `}`, `++` or `--` ends its statement. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  let line = 1;
  const endLine = () => {
    const last = tokens.at(-1);
    if (!last || last.line !== line) return;
    if (last.kind === 'number' || (last.kind === 'name' && (!KEYWORDS.includes(last.text) || ['return', 'break', 'continue', 'int', 'bool', 'true', 'false'].includes(last.text))) || [')', '}', '++', '--'].includes(last.text)) {
      tokens.push({ text: '\n', kind: 'semicolon', line, start: at, end: at + 1 });
    }
  };
  while (at < source.length) {
    if (source[at] === '\n') { endLine(); at++; line++; continue; }
    const rest = source.slice(at);
    const blank = /^(?:[ \t\r]+|\/\/[^\n]*)/.exec(rest);
    if (blank) { at += blank[0].length; continue; }
    const found = /^(?:[A-Za-z_]\w*|\d+|<-|:=|\+\+|--|\+=|-=|\*=|<=|>=|==|!=|&&|\|\||[-+*/%<>=!(){},;])/.exec(rest);
    if (!found) {
      const letter = String.fromCodePoint(rest.codePointAt(0)!);
      throw new Refusal({ message: T('这里不认得 {#0}。', letter), start: at, end: at + letter.length });
    }
    const [text] = found;
    tokens.push({ text, line, start: at, end: at + text.length, kind: text === ';' ? 'semicolon' : /^\d/.test(text) ? 'number' : /^\w/.test(text) ? 'name' : 'sign' });
    at += text.length;
  }
  endLine();
  tokens.push({ text: '', kind: 'end', line, start: source.length, end: source.length });
  return tokens;
}

type Variable = { type: GoType; used: boolean; token: Token };
const LEVELS = [['||'], ['&&'], ['==', '!=', '<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']];

class Parser {
  private at = 0;
  private scopes: Map<string, Variable>[] = [];
  private loops = 0;
  private depth = 0;
  private result?: 'int';
  readonly functions = new Map<string, GoFunction>();
  /** Calls are checked at the end, when all functions are known. */
  private calls: { name: Token; args: GoExpr[]; use: 'value' | 'statement' | 'go' }[] = [];
  constructor(private tokens: Token[]) {}

  private get next() { return this.tokens[this.at]!; }
  private is(...texts: string[]) { return this.next.kind !== 'end' && texts.includes(this.next.text); }
  private take() { return this.tokens[this.at++]!; }
  private show(token: Token) { return token.kind === 'end' ? T('程序的结尾') : token.text === '\n' ? T('行尾') : token.text; }
  fail(message: string, token: { start: number; end: number } = this.next): never {
    throw new Refusal({ message, start: token.start, end: Math.max(token.end, token.start + 1) });
  }
  private expect(text: string) {
    if (!this.is(text)) this.fail(T('这里要写 {#0}，现在是 {#1}。', text, this.show(this.next)));
    return this.take();
  }
  private end() {
    if (this.is(')', '}')) return;
    if (this.next.kind === 'semicolon') { this.take(); return; }
    this.fail(T('一条语句到这里应该结束了，现在是 {#0}。', this.show(this.next)));
  }
  private semicolon() {
    if (this.next.kind !== 'semicolon') this.fail(T('这里要写 {#0}，现在是 {#1}。', ';', this.show(this.next)));
    this.take();
  }
  private blanks() { while (this.next.kind === 'semicolon') this.take(); }
  private name(what: string) {
    const token = this.next;
    if (token.kind !== 'name' || KEYWORDS.includes(token.text)) this.fail(T('这里要写{#0}，现在是 {#1}。', what, this.show(token)));
    return this.take();
  }
  private span(from: { line: number; start: number }): GoSpan { return { line: from.line, start: from.start, end: this.tokens[this.at - 1]!.end }; }

  /* ---------------------------------------------------------------- names */

  private find(name: string) {
    for (let index = this.scopes.length - 1; index >= 0; index--) { const found = this.scopes[index]!.get(name); if (found) return found; }
    return undefined;
  }
  private declare(token: Token, type: GoType) {
    if (token.text !== '_') this.scopes.at(-1)!.set(token.text, { type, used: false, token });
  }
  private scope<X>(inside: () => X): X {
    if (++this.depth > GO_LIMITS.nesting) this.fail(T('花括号和圆括号套得太深。'));
    this.scopes.push(new Map());
    const result = inside();
    for (const { used, token } of this.scopes.pop()!.values()) if (!used) this.fail(T('变量 {#0} 声明了却没有用到，Go 不接受这样的程序。', token.text), token);
    this.depth--;
    return result;
  }

  /* ---------------------------------------------------------- expressions */

  private expression(level = 0): GoExpr {
    if (level === LEVELS.length) return this.unary();
    let left = this.expression(level + 1);
    while (this.is(...LEVELS[level]!)) {
      const op = this.take();
      const right = this.expression(level + 1);
      const wants: GoType = level < 2 ? 'bool' : 'int';
      const equal = op.text === '==' || op.text === '!=';
      if (equal ? left.type !== right.type : left.type !== wants || right.type !== wants) this.fail(T('{#0} 两边的类型不对。', op.text), op);
      left = { ...this.span(left), kind: 'binary', op: op.text, left, right, type: level < 3 ? 'bool' : 'int', constant: level < 3 ? undefined : this.fold(op, left, right) };
    }
    return left;
  }
  /** Go works out constants while compiling and refuses those that divide by zero or do not fit an int. */
  private fold(op: Token, left: GoExpr, right: GoExpr) {
    if ((op.text === '/' || op.text === '%') && right.constant === 0n) this.fail(T('除数是常数 0，Go 在编译时就拒绝。'), op);
    if (left.constant === undefined || right.constant === undefined) return undefined;
    const [a, b] = [left.constant, right.constant];
    const value = op.text === '+' ? a + b : op.text === '-' ? a - b : op.text === '*' ? a * b : op.text === '/' ? a / b : a % b;
    if (BigInt.asIntN(64, value) !== value) this.fail(T('这个常数超出了 64 位整数的范围。'), op);
    return value;
  }
  private typed(type: GoType, what: string) {
    const from = this.next;
    const value = this.expression();
    if (value.type !== type) this.fail(T('这里要写{#0}。', what), { start: from.start, end: this.tokens[this.at - 1]!.end });
    return value;
  }
  private number() { return this.typed('int', T('一个整数')); }
  private channel() {
    const from = this.next;
    const value = this.unary();
    if (value.type !== 'chan') this.fail(T('这里要写一个通道。'), { start: from.start, end: this.tokens[this.at - 1]!.end });
    return value;
  }
  private unary(): GoExpr {
    if (++this.depth > GO_LIMITS.nesting) this.fail(T('花括号和圆括号套得太深。'));
    const token = this.next;
    let result: GoExpr;
    if (this.is('<-')) { this.take(); const of = this.channel(); result = { ...this.span(token), kind: 'receive', of, type: 'int' }; }
    else if (this.is('-', '!', '+')) {
      const op = this.take().text as '-' | '!' | '+';
      const of = this.unary();
      if (of.type !== (op === '!' ? 'bool' : 'int')) this.fail(T('{#0} 后面的类型不对。', op), token);
      result = { ...this.span(token), kind: 'unary', op, of, type: of.type, constant: op === '-' && of.constant !== undefined ? -of.constant : of.constant };
    } else result = this.atom();
    this.depth--;
    return result;
  }
  private atom(): GoExpr {
    const token = this.next;
    if (token.kind === 'number') {
      this.take();
      if (!/^(?:0|[1-9]\d*)$/.test(token.text) || Number(token.text) > GO_LIMITS.constant) this.fail(T('整数要写成 0 到 {#0}，前面不加 0。', GO_LIMITS.constant), token);
      return { ...this.span(token), kind: 'number', value: Number(token.text), type: 'int', constant: BigInt(token.text) };
    }
    if (this.is('(')) { this.take(); const inner = this.expression(); this.expect(')'); return { ...inner, ...this.span(token) }; }
    if (this.is('true', 'false')) { this.take(); return { ...this.span(token), kind: 'bool', value: token.text === 'true', type: 'bool' }; }
    if (token.kind !== 'name' || KEYWORDS.includes(token.text)) this.fail(T('这里要写一个值，现在是 {#0}。', this.show(token)));
    this.take();
    if (token.text === 'make') {
      this.expect('('); this.expect('chan'); this.expect('int');
      let size: GoExpr | undefined;
      if (this.is(',')) {
        this.take();
        size = this.number();
        if (size.constant !== undefined && size.constant < 0n) this.fail(T('缓冲的格数不能是负数。'), size);
      }
      this.expect(')');
      return { ...this.span(token), kind: 'make', size, type: 'chan' };
    }
    if (this.is('(')) {
      if (BUILTIN.includes(token.text)) this.fail(T('{#0} 没有结果，不能当值用。', token.text), token);
      const args = this.args();
      this.calls.push({ name: token, args, use: 'value' });
      return { ...this.span(token), kind: 'call', name: token.text, args, type: 'int' };
    }
    const variable = this.find(token.text);
    if (!variable) this.fail(T('没有声明过变量 {#0}。', token.text), token);
    variable.used = true;
    return { ...this.span(token), kind: 'name', name: token.text, type: variable.type };
  }
  private args() {
    this.expect('(');
    const args: GoExpr[] = [];
    while (!this.is(')')) { args.push(this.expression()); if (!this.is(')')) this.expect(','); }
    this.expect(')');
    return args;
  }

  /* ----------------------------------------------------------- statements */

  private block(): GoStatement[] {
    this.expect('{');
    return this.scope(() => this.rest());
  }
  /** The statements up to the closing brace. */
  private rest() {
    const list: GoStatement[] = [];
    for (this.blanks(); !this.is('}'); this.blanks()) {
      if (this.next.kind === 'end') this.fail(T('还缺一个 }。'));
      list.push(this.statement());
      this.end();
    }
    this.take();
    return list;
  }
  private statement(): GoStatement {
    const token = this.next;
    switch (token.kind === 'name' ? token.text : '') {
      case 'go': {
        this.take();
        const name = this.name(T('函数的名字'));
        if (BUILTIN.includes(name.text)) this.fail(T('go 后面只能写自己定义的函数。'), name);
        const args = this.args();
        this.calls.push({ name, args, use: 'go' });
        return { ...this.span(token), kind: 'go', name: name.text, args };
      }
      case 'if': return this.condition();
      case 'for': return this.loop();
      case 'return': {
        this.take();
        const value = this.next.kind === 'semicolon' || this.is('}') ? undefined : this.number();
        if (Boolean(value) !== Boolean(this.result)) this.fail(this.result ? T('这个函数要返回一个整数。') : T('这个函数没有写返回类型，不能返回值。'), token);
        return { ...this.span(token), kind: 'return', value };
      }
      case 'break': case 'continue':
        this.take();
        if (!this.loops) this.fail(T('{#0} 只能写在循环里。', token.text), token);
        return { ...this.span(token), kind: token.text as 'break' | 'continue' };
      case 'close': { this.take(); this.expect('('); const of = this.channel(); this.expect(')'); return { ...this.span(token), kind: 'close', of }; }
      case 'println': {
        this.take();
        const args = this.args();
        const wrong = args.find((arg) => arg.type === 'chan');
        if (wrong) this.fail(T('通道不能打印。'), wrong);
        return { ...this.span(token), kind: 'print', args };
      }
      case 'Gosched': this.take(); this.expect('('); this.expect(')'); return { ...this.span(token), kind: 'yield' };
      case 'work': case 'fetch': case 'syscall': {
        this.take(); this.expect('(');
        const ticks = this.number();
        this.expect(')');
        return { ...this.span(token), kind: 'spend', how: token.text as GoWait, ticks };
      }
      default: return this.simple();
    }
  }
  /** Assignments, sending, and expressions that stand alone. */
  private simple(): GoStatement {
    const token = this.next;
    if (token.kind === 'name' && !KEYWORDS.includes(token.text)) {
      const after = this.tokens[this.at + 1]!;
      if (after.text === ':=' || after.text === ',') return this.define();
      if (['=', '+=', '-=', '*=', '++', '--'].includes(after.text)) {
        this.take(); this.take();
        const variable = this.find(token.text);
        if (!variable) this.fail(T('没有声明过变量 {#0}。', token.text), token);
        if (after.text === '=') {
          const value = this.expression();
          if (value.type !== variable.type) this.fail(T('{#0} 两边的类型不对。', '='), after);
          return { ...this.span(token), kind: 'assign', names: [token.text], value };
        }
        if (variable.type !== 'int') this.fail(T('{#0} 只能用在整数上。', after.text), after);
        variable.used = true;
        const left: GoExpr = { ...token, kind: 'name', name: token.text, type: 'int' };
        const right: GoExpr = after.text === '++' || after.text === '--' ? { ...after, kind: 'number', value: 1, type: 'int' } : this.number();
        return { ...this.span(token), kind: 'assign', names: [token.text], value: { ...this.span(token), kind: 'binary', op: after.text[0]!, left, right, type: 'int' } };
      }
    }
    // A call in front of its own line may be to a function without a result.
    const alone = token.kind === 'name' && this.tokens[this.at + 1]!.text === '(' && !BUILTIN.includes(token.text);
    const value = this.expression();
    if (this.is('<-')) {
      const arrow = this.take();
      if (value.type !== 'chan') this.fail(T('<- 的左边要写一个通道。'), arrow);
      return { ...this.span(token), kind: 'send', to: value, value: this.number() };
    }
    if (value.kind === 'call' && alone) { this.calls.at(-1)!.use = 'statement'; return { ...this.span(token), kind: 'expression', value }; }
    if (value.kind !== 'receive') this.fail(T('这个值没有用到。'), { start: token.start, end: this.tokens[this.at - 1]!.end });
    return { ...this.span(token), kind: 'expression', value };
  }
  private define(): GoStatement {
    const first = this.name(T('变量的名字'));
    const names = [first];
    if (this.is(',')) { this.take(); names.push(this.name(T('变量的名字'))); }
    this.expect(':=');
    const value = this.expression();
    if (names.length === 2 && value.kind !== 'receive') this.fail(T('两个变量只能从通道里收：v, ok := <-c。'), first);
    const here = this.scopes.at(-1)!;
    if (names.every(({ text }) => text === '_' || here.has(text))) this.fail(T(':= 左边没有新的变量，要改用 =。'), first);
    names.forEach((token, index) => {
      const type: GoType = index ? 'bool' : value.type!;
      const known = here.get(token.text);
      if (!known) this.declare(token, type);
      else if (known.type !== type) this.fail(T('{#0} 两边的类型不对。', ':='), token);
    });
    return { ...this.span(first), kind: 'define', names: names.map(({ text }) => text), value };
  }
  private condition(): GoStatement {
    const token = this.take();
    const test = this.typed('bool', T('一个条件'));
    const span = this.span(token);
    const yes = this.block();
    let no: GoStatement[] = [];
    if (this.is('else')) { this.take(); no = this.is('if') ? [this.condition()] : this.block(); }
    return { ...span, kind: 'if', test, yes, no };
  }
  private loop(): GoStatement {
    const token = this.take();
    const body = () => { this.loops++; const list = this.block(); this.loops--; return list; };
    if (this.is('{')) return { ...this.span(token), kind: 'for', body: body() };
    return this.scope(() => {
      const ahead = (count: number) => this.tokens[Math.min(this.at + count, this.tokens.length - 1)]!;
      const [one, two, three] = [this.next, ahead(1), ahead(2)];
      if (one.text === 'range' || (two.text === ':=' && three.text === 'range')) {
        if (one.text !== 'range') { this.name(T('变量的名字')); this.take(); }
        this.take();
        const over = this.channel();
        if (one.text !== 'range') this.declare(one, 'int');
        return { ...this.span(token), kind: 'range', name: one.text === 'range' ? undefined : one.text, over, body: body() };
      }
      if (two.text !== ':=' && this.next.kind !== 'semicolon') {
        const test = this.typed('bool', T('一个条件'));
        return { ...this.span(token), kind: 'for', test, body: body() };
      }
      const first = this.next.kind === 'semicolon' ? undefined : this.define();
      this.semicolon();
      const test = this.next.kind === 'semicolon' ? undefined : this.typed('bool', T('一个条件'));
      this.semicolon();
      const next = this.is('{') ? undefined : this.simple();
      const span = this.span(token);
      return { ...span, kind: 'for', first, test, next, body: body() };
    });
  }

  /* ------------------------------------------------------------ functions */

  program() {
    const over = () => this.next.kind === 'end';
    while (!over()) {
      const token = this.next;
      if (!this.is('func')) this.fail(T('函数外面只能写函数，这里是 {#0}。', this.show(token)));
      this.take();
      const name = this.name(T('函数的名字'));
      if (BUILTIN.includes(name.text) || this.functions.has(name.text)) this.fail(T('{#0} 已经有了，换一个名字。', name.text), name);
      this.expect('(');
      const params: { token: Token; type: GoType }[] = [];
      while (!this.is(')')) {
        const group = [this.name(T('参数的名字'))];
        while (this.is(',')) { this.take(); group.push(this.name(T('参数的名字'))); }
        const type: GoType = this.is('chan') ? 'chan' : this.is('bool') ? 'bool' : 'int';
        if (type === 'chan') this.take();
        this.expect(type === 'bool' ? 'bool' : 'int');
        params.push(...group.map((one) => ({ token: one, type })));
        if (!this.is(')')) this.expect(',');
      }
      this.take();
      this.result = this.is('int') ? 'int' : undefined;
      if (this.result) this.take();
      if (name.text === 'main' && (params.length || this.result)) this.fail(T('main 没有参数，也没有返回值。'), name);
      this.functions.set(name.text, { name: name.text, params: params.map(({ token: one, type }) => ({ name: one.text, type })), result: this.result, body: [], line: name.line });
      this.expect('{');
      const body = this.scope(() => {
        for (const { token: one, type } of params) {
          if (this.scopes.at(-1)!.has(one.text)) this.fail(T('{#0} 已经有了，换一个名字。', one.text), one);
          this.declare(one, type);
          if (one.text !== '_') this.scopes.at(-1)!.get(one.text)!.used = true;
        }
        return this.rest();
      });
      this.functions.get(name.text)!.body = body;
      if (!over()) this.end();
      const last = body.at(-1);
      if (this.result && last?.kind !== 'return' && !(last?.kind === 'for' && !last.test)) this.fail(T('这个函数要返回一个整数，最后一条语句要写 return。'), name);
    }
    for (const { name, args, use } of this.calls) {
      const target = this.functions.get(name.text);
      if (!target) this.fail(T('没有叫 {#0} 的函数。', name.text), name);
      if (args.length !== target.params.length || args.some(({ type }, index) => type !== target.params[index]!.type)) this.fail(T('调用 {#0} 时，参数的个数或类型不对。', name.text), name);
      if (use === 'value' && !target.result) this.fail(T('{#0} 没有结果，不能当值用。', name.text), name);
    }
    if (!this.functions.has('main')) this.fail(T('程序要有一个 main 函数。'), { start: 0, end: 1 });
  }
}

/** Reads the first line `// GOMAXPROCS=2 slice=10`, if there is one, and the program. */
export function readGo(source: string): { ok: true; program: GoProgram } | { ok: false; issue: GoIssue } {
  try {
    if (source.length > GO_LIMITS.source) throw new Refusal({ message: T('程序太长，最多 {#0} 个字符。', GO_LIMITS.source), start: GO_LIMITS.source, end: source.length });
    const settings = { GOMAXPROCS: 2, slice: 10 };
    const head = /^\/\/[ \t]*(?=[A-Za-z]+[ \t]*=)/.exec(source);
    if (head) {
      const line = source.split('\n', 1)[0]!;
      let at = head[0].length;
      while (at < line.trimEnd().length) {
        const found = /^([A-Za-z]+)=(\d+)[ \t]*/.exec(line.slice(at));
        const limit = found?.[1] === 'GOMAXPROCS' ? GO_LIMITS.procs : found?.[1] === 'slice' ? GO_LIMITS.slice : 0;
        const value = Number(found?.[2]);
        if (!found || !limit || value < 1 || value > limit) {
          throw new Refusal({ message: T('第一行只能写 GOMAXPROCS=1 到 {#0} 和 slice=1 到 {#1}。', GO_LIMITS.procs, GO_LIMITS.slice), start: at, end: Math.max(line.length, at + 1) });
        }
        settings[found[1] as 'GOMAXPROCS' | 'slice'] = value;
        at += found[0].length;
      }
    }
    const parser = new Parser(tokenize(source));
    parser.program();
    return { ok: true, program: { source, lines: source.split('\n'), functions: parser.functions, procs: settings.GOMAXPROCS, slice: settings.slice } };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, issue: error.issue };
    throw error;
  }
}
