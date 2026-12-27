import { T } from '../i18n';
import { CompileError } from './model';

// The language of lab 70: a small part of Erlang. Every program is also a valid Erlang module once `print/1`, a module
// line and the exports are added, so the tests can give the same text to the real compiler.

export const AC_LIMITS = { source: 4_000, functions: 10, instructions: 600, actors: 40, steps: 20_000, words: 20_000, slices: 60, budget: [2, 4_000], heap: [20, 2_000], nodes: 4, net: [0, 2_000] } as const;
export interface AcSpan { start: number; end: number }
export const acFail = (at: AcSpan, message: string): never => { throw new CompileError({ stage: 'actors', message, start: at.start, end: at.end }); };

export type AcArithmetic = '+' | '-' | '*' | 'div' | 'rem';
export type AcCompare = '<' | '=<' | '>' | '>=' | '=:=' | '=/=' | '==' | '/=';
/** `bound` marks a variable in a pattern that already has a value: it is compared, not set. */
export type AcExpr = AcSpan & (
  | { kind: 'int'; value: number }
  | { kind: 'atom'; name: string }
  | { kind: 'nil' }
  | { kind: 'var'; name: string; bound: boolean }
  | { kind: 'any' }
  | { kind: 'tuple'; items: AcExpr[] }
  | { kind: 'cons'; head: AcExpr; tail: AcExpr }
  | { kind: 'arithmetic'; operator: AcArithmetic; left: AcExpr; right: AcExpr }
  | { kind: 'compare'; operator: AcCompare; left: AcExpr; right: AcExpr }
  | { kind: 'match'; pattern: AcExpr; value: AcExpr }
  | { kind: 'send'; to: AcExpr; message: AcExpr }
  | { kind: 'call'; name: string; args: AcExpr[] }
  | { kind: 'self' }
  /** The machine an actor lives on; without `of`, the machine of the actor that asks. */
  | { kind: 'node'; of?: AcExpr }
  | { kind: 'halt' }
  | { kind: 'spawn'; tie?: 'monitor' | 'link'; node?: AcExpr; body: AcExpr[]; free: string[] }
  /** Functions of the runtime about actors: links, exit signals, monitors and names. */
  | { kind: 'runtime'; name: AcRuntime; args: AcExpr[] }
  | { kind: 'print'; value: AcExpr }
  | { kind: 'case'; value: AcExpr; clauses: AcClause[] }
  | { kind: 'receive'; clauses: AcClause[]; after?: AcAfter }
);
/** What a receive does when nothing that fits has come for `time` steps. */
export interface AcAfter extends AcSpan { time: AcExpr; body: AcExpr[] }
export interface AcClause extends AcSpan { pattern: AcExpr; guards: AcExpr[]; body: AcExpr[] }
export interface AcFunctionClause extends AcSpan { patterns: AcExpr[]; guards: AcExpr[]; body: AcExpr[] }
export interface AcFunction extends AcSpan { name: string; arity: number; clauses: AcFunctionClause[] }
/** The machines, the steps a letter spends on the way between two of them, and pairs with a way of their own. */
export interface AcNetwork { nodes: string[]; net: number; links: { from: string; to: string; net: number }[] }
export interface AcProgram extends AcNetwork { source: string; budget: number; heap: number; functions: AcFunction[] }

interface Token extends AcSpan { kind: 'atom' | 'variable' | 'number' | 'mark' | 'word' | 'eof'; text: string }
const WORDS = new Set(['case', 'of', 'end', 'receive', 'when', 'fun', 'div', 'rem', 'after', 'if', 'begin', 'catch', 'try', 'andalso', 'orelse', 'and', 'or', 'not', 'xor', 'band', 'bor', 'bnot', 'bxor', 'bsl', 'bsr', 'maybe', 'else']);
const MARKS = ['=:=', '=/=', '->', '=<', '>=', '==', '/=', '++', '--', '||', '<', '>', '=', '!', '|', ',', ';', '.', ':', '(', ')', '{', '}', '[', ']', '+', '-', '*', '/', '#', '?'];
const COMPARE = ['<', '=<', '>', '>=', '=:=', '=/=', '==', '/='];
const SPAWN = ['spawn', 'spawn_monitor', 'spawn_link'];
const RUNTIME = { link: [1, 1], unlink: [1, 1], exit: [1, 2], process_flag: [2, 2], monitor: [2, 2], demonitor: [1, 1], register: [2, 2], whereis: [1, 1] } as const;
export type AcRuntime = keyof typeof RUNTIME;
const isRuntime = (name: string): name is AcRuntime => Object.hasOwn(RUNTIME, name);
const BUILT_IN = new Set(['self', ...SPAWN, 'print', 'node', 'halt', ...Object.keys(RUNTIME)]);
/** What Erlang calls a machine that has not been given a name. */
const ALONE = 'nonode@nohost';

function scan(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const rest = source.slice(at);
    const skip = /^(\s+|%[^\n]*)/.exec(rest);
    if (skip) { at += skip[0].length; continue; }
    const quoted = /^'([^'\\\n]{1,40})'/.exec(rest);
    const atom = /^[a-z][A-Za-z0-9_@]*/.exec(rest)?.[0];
    const variable = /^[A-Z_][A-Za-z0-9_@]*/.exec(rest)?.[0];
    const number = /^\d+/.exec(rest)?.[0];
    const found = quoted?.[0] ?? atom ?? variable ?? number ?? MARKS.find((mark) => rest.startsWith(mark));
    if (!found) return acFail({ start: at, end: at + 1 }, T('不认识的字符「{#0}」。', Array.from(rest)[0]));
    tokens.push({ kind: quoted ? 'atom' : atom ? (WORDS.has(atom) ? 'word' : 'atom') : variable ? 'variable' : number ? 'number' : 'mark', text: quoted ? quoted[1] : found, start: at, end: at + found.length });
    at += found.length;
  }
  tokens.push({ kind: 'eof', text: T('文件结尾'), start: source.length, end: source.length });
  return tokens;
}

/** The names a body has given a value so far, and names that only some branch of an earlier case or receive has set. */
interface Scope { bound: Set<string>; unsafe: Set<string> }
const inner = (scope: Scope): Scope => ({ bound: new Set(scope.bound), unsafe: new Set(scope.unsafe) });

class Parser {
  private cursor = 0;
  private nesting = 0;
  private tokens: Token[];
  private calls: (AcSpan & { name: string; arity: number })[] = [];
  constructor(private readonly source: string) { this.tokens = scan(source); }

  private peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  private is(text: string, ahead = 0) { const token = this.peek(ahead); return token.text === text && (token.kind === 'mark' || token.kind === 'word'); }
  private take(expected?: string): Token {
    const token = this.peek();
    if (expected && !this.is(expected)) acFail(token, T('期望「{#0}」，实际读到「{#1}」。', expected, token.text));
    this.cursor++;
    return token;
  }
  private span(from: AcSpan): AcSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private nest<R>(read: () => R): R {
    if (++this.nesting > 40) acFail(this.peek(), T('语法嵌套超过 {#0} 层，请缩小示例。', 40));
    const result = read();
    this.nesting--;
    return result;
  }

  program(): AcProgram {
    const settings = this.settings();
    const functions: AcFunction[] = [];
    while (this.peek().kind !== 'eof') {
      const read = this.function();
      const twice = functions.find((item) => item.name === read.name && item.arity === read.arity);
      if (twice) acFail(read, T('函数 {#0} 已经写过了；同一个函数的几条子句之间用分号隔开。', `${read.name}/${read.arity}`));
      functions.push(read);
      if (functions.length > AC_LIMITS.functions) acFail(read, T('最多 {#0} 个函数。', AC_LIMITS.functions));
    }
    if (!functions.some((item) => item.name === 'main' && item.arity === 0)) acFail({ start: 0, end: 1 }, T('要有一个没有参数的函数 main，第一个 Actor 从它开始，例如“{#0}”。', 'main() -> print(hello).'));
    for (const call of this.calls) {
      if (functions.some((item) => item.name === call.name && item.arity === call.arity)) continue;
      const same = functions.find((item) => item.name === call.name);
      acFail(call, same ? T('函数 {#0} 有 {#1} 个参数，这里写了 {#2} 个。', call.name, same.arity, call.arity) : T('没有函数 {#0}。', `${call.name}/${call.arity}`));
    }
    return { source: this.source, ...settings, functions };
  }

  /** `% budget=12 heap=60 nodes=a@pc1,b@pc2 net=80 net(a@pc1,b@pc2)=200` in the first line; everything is optional. */
  private settings() {
    const first = /^\s*%([^\n]*)/.exec(this.source);
    const line = first?.[1] ?? '';
    const fail = (message: string) => acFail({ start: 0, end: first![0].length }, message);
    const inside = (name: 'budget' | 'heap' | 'net', text: string) => {
      const [least, most] = AC_LIMITS[name];
      const value = Number(text);
      if (value < least || value > most) fail(T('{#0} 要在 {#1} 到 {#2} 之间。', name, least, most));
      return value;
    };
    const read = (name: 'budget' | 'heap' | 'net', usual: number) => { const found = new RegExp(`\\b${name}\\s*=\\s*(\\d+)`).exec(line); return found ? inside(name, found[1]) : usual; };
    const listed = /\bnodes\s*=\s*([^\s=]+)/.exec(line)?.[1].split(',');
    const nodes = listed ?? [ALONE];
    if (nodes.length > AC_LIMITS.nodes) fail(T('最多 {#0} 台机器。', AC_LIMITS.nodes));
    for (const node of listed ?? []) if (!/^[a-z][a-z0-9_]{0,11}@[a-z][a-z0-9]{0,11}$/.test(node)) fail(T('机器的名字要写成 {#0} 这样，几台机器之间用逗号隔开，不加空格。', 'a@pc1'));
    if (new Set(nodes).size < nodes.length) fail(T('两台机器不能叫同一个名字。'));
    const links = [...line.matchAll(/\bnet\(([^,()]*),([^,()]*)\)\s*=\s*(\d+)/g)].map(([, from, to, net]) => {
      for (const node of [from, to]) if (!nodes.includes(node.trim())) fail(T('{#0} 不在 nodes 里。', node.trim()));
      return { from: from.trim(), to: to.trim(), net: inside('net', net) };
    });
    return { budget: read('budget', 20), heap: read('heap', 60), nodes, net: read('net', 60), links };
  }

  private function(): AcFunction {
    const from = this.peek();
    if (from.kind !== 'atom') acFail(from, T('这里需要一个函数，例如“{#0}”。', 'main() -> print(hello).'));
    const clauses: AcFunctionClause[] = [];
    let arity = 0;
    do {
      const start = this.peek();
      const name = this.take();
      if (name.kind !== 'atom' || name.text !== from.text) acFail(name, T('分号后面要接着写函数 {#0} 的下一条子句；函数写完了用句号结束。', from.text));
      if (BUILT_IN.has(name.text)) acFail(name, T('{#0} 是自带的函数，请换一个名字。', name.text));
      const scope: Scope = { bound: new Set(), unsafe: new Set() };
      this.take('(');
      const patterns: AcExpr[] = [];
      while (!this.is(')')) {
        patterns.push(this.pattern(scope));
        if (!this.is(')')) this.take(',');
      }
      this.take(')');
      if (patterns.length > 6) acFail(name, T('最多 {#0} 个参数。', 6));
      if (clauses.length && patterns.length !== arity) acFail(name, T('函数 {#0} 的每条子句都要有 {#1} 个参数。', name.text, arity));
      arity = patterns.length;
      const guards = this.guards(scope);
      this.take('->');
      const body = this.body(scope);
      clauses.push({ patterns, guards, body, ...this.span(start) });
    } while (this.is(';') && this.take());
    this.take('.');
    return { name: from.text, arity, clauses, ...this.span(from) };
  }

  private guards(scope: Scope): AcExpr[] {
    if (!this.is('when')) return [];
    this.take();
    const guards: AcExpr[] = [];
    do {
      const from = this.peek();
      const guard = this.compare(scope);
      if (guard.kind !== 'compare' || this.touchesWorld(guard)) acFail(this.span(from), T('when 后面只能写比较，例如 {#0}；几个条件用逗号隔开。', 'when N > 0'));
      guards.push(guard);
    } while (this.is(',') && this.take());
    return guards;
  }
  private touchesWorld(expr: AcExpr): boolean {
    if (['call', 'self', 'node', 'halt', 'spawn', 'print', 'runtime'].includes(expr.kind)) return true;
    if (expr.kind === 'tuple') return expr.items.some((item) => this.touchesWorld(item));
    if (expr.kind === 'cons') return this.touchesWorld(expr.head) || this.touchesWorld(expr.tail);
    if (expr.kind === 'arithmetic' || expr.kind === 'compare') return this.touchesWorld(expr.left) || this.touchesWorld(expr.right);
    return false;
  }

  private body(scope: Scope): AcExpr[] {
    const body = [this.statement(scope)];
    while (this.is(',')) { this.take(); body.push(this.statement(scope)); }
    return body;
  }

  /** One step of a body. `=`, `!`, case and receive are only allowed here, not in the middle of an expression. */
  private statement(scope: Scope): AcExpr {
    return this.nest(() => {
      const from = this.peek();
      if (this.is('case') || this.is('receive')) return this.branches(scope);
      const save = this.cursor;
      const pattern = this.assignment();
      if (pattern) {
        this.cursor = save;
        // The value cannot see the names that the pattern is about to set.
        const target = this.skipPattern();
        const value = this.is('case') || this.is('receive') ? this.branches(scope) : this.compare(scope);
        const after = this.cursor;
        this.cursor = save;
        const read = this.pattern(scope);
        this.cursor = after;
        if (this.is('=') || this.is('!')) acFail(this.peek(), T('一步只写一个 {#0}，请分成两步。', this.peek().text));
        return { kind: 'match', pattern: read, value, start: target.start, end: this.span(from).end };
      }
      const left = this.compare(scope);
      if (this.is('!')) {
        this.take();
        const message = this.compare(scope);
        if (this.is('!') || this.is('=')) acFail(this.peek(), T('一步只写一个 {#0}，请分成两步。', this.peek().text));
        return { kind: 'send', to: left, message, ...this.span(from) };
      }
      if (this.is('=')) acFail(this.peek(), T('等号左边要写成要匹配的样子：变量、原子、整数、元组或列表。'));
      return left;
    });
  }
  /** Looks ahead for `pattern =`, without touching the names. */
  private assignment(): boolean {
    let depth = 0;
    for (let ahead = 0; ; ahead++) {
      const token = this.peek(ahead);
      if (token.kind === 'eof' || token.kind === 'word') return false;
      if (token.kind !== 'mark') { if (depth === 0 && ahead > 0) return false; continue; }
      if (depth === 0 && token.text === '=') return ahead > 0;
      if (['{', '['].includes(token.text)) depth++;
      else if (['}', ']'].includes(token.text)) depth--;
      else if (depth === 0 || ![',', '|', '-'].includes(token.text)) return false;
    }
  }
  private skipPattern(): Token {
    const from = this.peek();
    while (!this.is('=')) this.take();
    this.take('=');
    return from;
  }

  private branches(scope: Scope): AcExpr {
    const from = this.take();
    const before = new Set(scope.bound);
    const value = from.text === 'case' ? this.compare(scope) : undefined;
    if (value) this.take('of');
    const clauses: AcClause[] = [];
    const set = new Set<string>();
    if (value || !this.is('after')) do {
      const start = this.peek();
      const own = inner(scope);
      const pattern = this.pattern(own);
      const guards = this.guards(own);
      this.take('->');
      const body = this.body(own);
      for (const name of [...own.bound, ...own.unsafe]) if (!before.has(name)) set.add(name);
      clauses.push({ pattern, guards, body, ...this.span(start) });
    } while (this.is(';') && this.take());
    let after: AcAfter | undefined;
    if (!value && this.is('after')) {
      const start = this.take();
      const time = this.compare(scope);
      this.take('->');
      const own = inner(scope);
      const body = this.body(own);
      for (const name of [...own.bound, ...own.unsafe]) if (!before.has(name)) set.add(name);
      after = { time, body, ...this.span(start) };
    }
    this.take('end');
    for (const name of set) scope.unsafe.add(name);
    return value ? { kind: 'case', value, clauses, ...this.span(from) } : { kind: 'receive', clauses, after, ...this.span(from) };
  }

  private pattern(scope: Scope): AcExpr {
    return this.nest(() => {
      const from = this.peek();
      if (from.kind === 'variable') {
        this.take();
        if (from.text === '_') return { kind: 'any', ...this.span(from) };
        this.safe(from, scope);
        const bound = scope.bound.has(from.text);
        scope.bound.add(from.text);
        return { kind: 'var', name: from.text, bound, ...this.span(from) };
      }
      return this.simple(from, () => this.pattern(scope), T('匹配的样子只能用变量、原子、整数、元组和列表来写。'));
    });
  }
  private safe(token: Token, scope: Scope) {
    if (scope.unsafe.has(token.text)) acFail(token, T('{#0} 只在前面某个分支里有值，出了 case 或 receive 就不能再用这个名字。请让分支返回这个值。', token.text));
  }

  /** What patterns and expressions share: numbers, atoms, tuples and lists. */
  private simple(from: Token, item: () => AcExpr, otherwise: string): AcExpr {
    if (from.kind === 'number' || (this.is('-') && this.peek(1).kind === 'number')) {
      const negative = this.is('-') && Boolean(this.take());
      const value = Number(this.take().text) * (negative ? -1 : 1);
      if (Math.abs(value) > 1_000_000) acFail(this.span(from), T('整数要在 −1000000 到 1000000 之间。'));
      return { kind: 'int', value: value === 0 ? 0 : value, ...this.span(from) };
    }
    if (from.kind === 'atom') { this.take(); return { kind: 'atom', name: from.text, ...this.span(from) }; }
    if (this.is('{')) {
      this.take();
      const items: AcExpr[] = [];
      while (!this.is('}')) {
        items.push(item());
        if (!this.is('}')) this.take(',');
      }
      this.take('}');
      if (items.length === 0 || items.length > 8) acFail(this.span(from), T('一个元组要有 {#0} 到 {#1} 项。', 1, 8));
      return { kind: 'tuple', items, ...this.span(from) };
    }
    if (this.is('[')) {
      this.take();
      const items: AcExpr[] = [];
      let tail: AcExpr | undefined;
      while (!this.is(']')) {
        items.push(item());
        if (this.is('|')) { this.take(); tail = item(); break; }
        if (!this.is(']')) this.take(',');
      }
      this.take(']');
      if (items.length > 40) acFail(this.span(from), T('一个列表最多写 {#0} 项。', 40));
      const span = this.span(from);
      return items.reduceRight<AcExpr>((rest, head) => ({ kind: 'cons', head, tail: rest, ...span }), tail ?? { kind: 'nil', ...span });
    }
    return acFail(from, otherwise);
  }

  private compare(scope: Scope): AcExpr {
    const from = this.peek();
    const left = this.sum(scope);
    if (!COMPARE.some((mark) => this.is(mark))) return left;
    const operator = this.take().text as AcCompare;
    const right = this.sum(scope);
    return { kind: 'compare', operator, left, right, ...this.span(from) };
  }
  private sum(scope: Scope): AcExpr { return this.level(['+', '-'], () => this.level(['*', 'div', 'rem'], () => this.primary(scope))); }
  private level(operators: string[], next: () => AcExpr): AcExpr {
    const from = this.peek();
    let left = next();
    let count = 0;
    while (operators.some((operator) => this.is(operator))) {
      if (++count > 40) acFail(this.peek(), T('一个算式最多接 {#0} 个运算。', 40));
      const operator = this.take().text as AcArithmetic;
      const right = next();
      left = { kind: 'arithmetic', operator, left, right, ...this.span(from) };
    }
    if (this.is('/')) acFail(this.peek(), T('这里只有整数，除法写 div，取余数写 rem。'));
    if (this.is('++') || this.is('--')) acFail(this.peek(), T('这里没有 {#0}，请自己写一个函数来接列表。', this.peek().text));
    return left;
  }

  private primary(scope: Scope): AcExpr {
    return this.nest(() => {
      const from = this.peek();
      if (from.kind === 'variable') {
        this.take();
        if (from.text === '_') acFail(from, T('_ 只能用在要匹配的样子里，它没有值。'));
        this.safe(from, scope);
        if (!scope.bound.has(from.text)) acFail(from, T('变量 {#0} 还没有值。', from.text));
        return { kind: 'var', name: from.text, bound: true, ...this.span(from) };
      }
      if (this.is('(')) {
        this.take();
        const value = this.compare(scope);
        this.take(')');
        return value;
      }
      if (from.kind === 'atom' && this.is('(', 1)) return this.call(from, scope);
      if (from.kind === 'atom' && this.is(':', 1)) acFail(this.peek(1), T('这里不能调用别的模块。可以用的自带函数有 {#0}。', [...BUILT_IN].join(', ')));
      if (this.is('case') || this.is('receive')) acFail(from, T('case 和 receive 要单独写成一步，或者写在等号右边。'));
      if (this.is('fun')) acFail(from, T('fun 只能写在 spawn、spawn_monitor 或 spawn_link 的括号里，例如 {#0}。', 'spawn(fun() -> work(3) end)'));
      return this.simple(from, () => this.compare(scope), T('这里需要一个表达式。'));
    });
  }

  private call(from: Token, scope: Scope): AcExpr {
    this.take();
    this.take('(');
    const { text: name } = from;
    if (SPAWN.includes(name)) {
      let node: AcExpr | undefined;
      if (!this.is('fun')) { node = this.compare(scope); this.take(','); }
      if (!this.is('fun')) acFail(this.peek(), T('fun 只能写在 spawn、spawn_monitor 或 spawn_link 的括号里，例如 {#0}。', 'spawn(fun() -> work(3) end)'));
      this.take();
      this.take('(');
      this.take(')');
      this.take('->');
      const body = this.body(inner(scope));
      this.take('end');
      this.take(')');
      const free = [...new Set(names(body))].filter((item) => scope.bound.has(item));
      return { kind: 'spawn', tie: name === 'spawn_monitor' ? 'monitor' : name === 'spawn_link' ? 'link' : undefined, node, body, free, ...this.span(from) };
    }
    const args: AcExpr[] = [];
    while (!this.is(')')) {
      args.push(this.compare(scope));
      if (!this.is(')')) this.take(',');
    }
    this.take(')');
    const span = this.span(from);
    if (name === 'self') { if (args.length) acFail(span, T('{#0} 要写 {#1} 个参数。', name, 0)); return { kind: 'self', ...span }; }
    if (name === 'halt') { if (args.length) acFail(span, T('{#0} 要写 {#1} 个参数。', name, 0)); return { kind: 'halt', ...span }; }
    if (name === 'node') { if (args.length > 1) acFail(span, T('{#0} 要写 {#1} 个参数。', name, '0–1')); return { kind: 'node', of: args[0], ...span }; }
    if (name === 'print') { if (args.length !== 1) acFail(span, T('{#0} 要写 {#1} 个参数。', name, 1)); return { kind: 'print', value: args[0], ...span }; }
    if (isRuntime(name)) {
      const [least, most] = RUNTIME[name];
      if (args.length < least || args.length > most) acFail(span, T('{#0} 要写 {#1} 个参数。', name, least === most ? least : `${least}–${most}`));
      const first = name === 'process_flag' ? 'trap_exit' : name === 'monitor' ? 'process' : undefined;
      if (first && !(args[0].kind === 'atom' && args[0].name === first)) acFail(args[0], T('这里 {#0} 的第一个参数只能写 {#1}。', name, first));
      return { kind: 'runtime', name, args, ...span };
    }
    this.calls.push({ name, arity: args.length, ...span });
    return { kind: 'call', name, args, ...span };
  }
}

/** Every variable name that appears in some expressions, in order. */
export function names(exprs: AcExpr[]): string[] {
  const clause = ({ pattern, guards, body }: AcClause) => names([pattern, ...guards, ...body]);
  return exprs.flatMap((expr): string[] => {
    switch (expr.kind) {
      case 'var': return [expr.name];
      case 'tuple': return names(expr.items);
      case 'cons': return names([expr.head, expr.tail]);
      case 'arithmetic': case 'compare': return names([expr.left, expr.right]);
      case 'match': return names([expr.value, expr.pattern]);
      case 'send': return names([expr.to, expr.message]);
      case 'call': case 'runtime': return names(expr.args);
      case 'node': return names(expr.of ? [expr.of] : []);
      case 'spawn': return names([...(expr.node ? [expr.node] : []), ...expr.body]);
      case 'print': return names([expr.value]);
      case 'case': return [...names([expr.value]), ...expr.clauses.flatMap(clause)];
      case 'receive': return [...expr.clauses.flatMap(clause), ...(expr.after ? names([expr.after.time, ...expr.after.body]) : [])];
      default: return [];
    }
  });
}

export const parseActors = (source: string): AcProgram => {
  if (source.length > AC_LIMITS.source) acFail({ start: AC_LIMITS.source, end: source.length }, T('代码最多 {#0} 个字符。', AC_LIMITS.source));
  return new Parser(source).program();
};
