import { T } from '../i18n';
import { CompileError } from './model';
import { auxGoType, blockKinds, ops, typeNames, type AuxKind, type OpInfo } from './rewriteops';
import { assignable, parseExpr, printExpr, typeText, type Expr, type ExprType } from './rewriteexpr';

// The language of rewrite rules, as Go's rulegen.go reads it: (op <type> [number] arg …) && condition => result.
// A rule becomes a short list of statements. The same list is printed as Go code and carried out by rewriterun.ts,
// so what the page shows is what it runs.

export const RW_LIMITS = { source: 2000, rules: 60, variants: 160, depth: 8, params: 4, statements: 40, nesting: 6, values: 400, iterations: 40, name: 24, shown: 160 };

export type RuleFile = 'generic' | 'AMD64';
export interface Span { readonly start: number; readonly end: number }

/** The test of one line in the generated code; if it is true, the rule does not match. */
export type Test =
  | { readonly kind: 'op'; readonly name: string; readonly op: string }
  | { readonly kind: 'aux'; readonly name: string; readonly aux: AuxKind; readonly expr: Expr }
  | { readonly kind: 'type'; readonly name: string; readonly type: TypeText }
  | { readonly kind: 'same'; readonly name: string; readonly from: Place }
  | { readonly kind: 'condition'; readonly expr: Expr };
/** Where a name gets its value. */
export type Place =
  | { readonly kind: 'arg'; readonly of: string; readonly index: number }
  | { readonly kind: 'name'; readonly text: string }
  | { readonly kind: 'control' }
  | { readonly kind: 'aux'; readonly of: string; readonly aux: AuxKind }
  | { readonly kind: 'type'; readonly of: string };
export type Statement =
  | { readonly kind: 'declare'; readonly name: string; readonly from: Place }
  | { readonly kind: 'touch'; readonly of: string; readonly index: number }
  | { readonly kind: 'break'; readonly tests: readonly Test[] }
  | { readonly kind: 'commute'; readonly of: string; readonly depth: number };
export type Action =
  | { readonly kind: 'copy'; readonly of: string }
  | { readonly kind: 'reset'; readonly op: string }
  | { readonly kind: 'retype'; readonly type: TypeText }
  | { readonly kind: 'new'; readonly name: string; readonly op: string; readonly type: TypeText; readonly at: string }
  | { readonly kind: 'number'; readonly name: string; readonly aux: AuxKind; readonly expr: Expr }
  | { readonly kind: 'args'; readonly name: string; readonly args: readonly string[] }
  | { readonly kind: 'block'; readonly block: string; readonly controls: readonly string[] }
  | { readonly kind: 'swap' };
/** `<t>`, `<x.Type>` or `<typ.Int64>`. */
export interface TypeText { readonly text: string; readonly name?: string; readonly fixed?: string }

export interface Rule {
  readonly file: RuleFile;
  /** Line of the source that holds the arrow. */
  readonly line: number;
  readonly span: Span;
  /** A rule with (A|B) stands for several; this is number `variant` of `variants`. */
  readonly variant: number;
  readonly variants: number;
  readonly match: string;
  readonly condition: string;
  readonly result: string;
  /** The operation or the kind of block at the top of the pattern. */
  readonly op: string;
  readonly block: boolean;
  /** `(Foo …) => (Bar …)` with three dots: only the operation changes. */
  readonly ellipsis?: string;
  readonly statements: readonly Statement[];
  readonly actions: readonly Action[];
  /** Whether the pattern can fail at all. */
  readonly canFail: boolean;
  readonly commutes: number;
  /** For a block rule: the operation its control must have. */
  readonly control?: string;
}
export interface RuleSet {
  readonly file: RuleFile;
  readonly rules: readonly Rule[];
  /** The rules of each operation, in the order of the file. */
  readonly byOp: ReadonlyMap<string, readonly Rule[]>;
  readonly byBlock: ReadonlyMap<string, readonly Rule[]>;
}

/* ------------------------------------------------------------ reading the file */

const spaces = (text: string) => text.trim().split(/\s+/).join(' ');
const tight = (text: string) => spaces(text).replaceAll('( ', '(').replaceAll(' )', ')').replaceAll('[ ', '[').replaceAll(' ]', ']').replaceAll(')=>', ') =>');
function balance(text: string): number {
  let open = 0;
  for (const char of text) {
    if (char === '(') open++;
    else if (char === ')' && --open < 0) return -1;
  }
  return open;
}
const issue = (message: string, span: Span): never => { throw new CompileError({ stage: 'parse', message, ...span }); };

interface Raw { readonly text: string; readonly line: number; readonly span: Span }
function readRaw(text: string, offset: number, firstLine: number): Raw[] {
  const raws: Raw[] = [];
  let rule = '';
  let start = offset;
  let line = firstLine - 1;
  let arrow = 0;
  let at = offset;
  let end = offset;
  for (const full of text.split('\n')) {
    line++;
    const code = full.includes('//') ? full.slice(0, full.indexOf('//')) : full;
    if (!rule && code.trim()) start = at + code.length - code.trimStart().length;
    if (code.trim()) end = at + code.trimEnd().length;
    at += full.length + 1;
    rule = `${rule} ${code}`.trim();
    if (!rule) continue;
    if (!rule.includes('=>')) continue;
    if (!arrow) arrow = line;
    if (rule.endsWith('=>')) continue;
    const open = balance(rule);
    if (open > 0) continue;
    if (open < 0) issue(T('这条规则的右括号比左括号多。'), { start, end });
    raws.push({ text: rule, line: arrow, span: { start, end } });
    rule = '';
    arrow = 0;
  }
  if (rule) issue(rule.includes('=>') ? T('这条规则没有写完，括号没有配上对。') : T('这里不是一条完整的规则：规则要写成（模式）=>（结果）。'), { start, end });
  return raws;
}

const CHOICE = /\((?:\w+\|)+\w+\)/g;
/** One rule with (A|B) stands for several rules that take the first, the second … of every list. */
function expand(text: string, span: Span): string[] {
  const places = [...text.matchAll(CHOICE)].map((match) => ({ start: match.index, end: match.index + match[0].length })).filter(({ start, end }) => {
    const left = text.slice(0, start);
    return !(left.lastIndexOf('[') > left.lastIndexOf(']')) && !(left.includes('&&') && text.slice(end).includes('=>'));
  });
  let count = 1;
  for (const { start, end } of places) {
    const size = text.slice(start, end).split('|').length;
    if (count > 1 && count !== size) issue(T('竖线两边的个数对不上：前面有 {#0} 个，这里有 {#1} 个。每个括号里要一样多。', count, size), span);
    count = size;
  }
  return Array.from({ length: count }, (_, index) => {
    let result = '';
    let at = 0;
    for (const { start, end } of places) {
      result += text.slice(at, start) + text.slice(start + 1, end - 1).split('|')[index]!;
      at = end;
    }
    return result + text.slice(at);
  });
}

/** Splits at spaces, but not inside a pair of brackets. Only the kind of bracket that was opened first is counted. */
function split(text: string, fail: (message: string) => never): string[] {
  const parts: string[] = [];
  let depth = 0;
  let [open, close] = ['', ''];
  let part = '';
  const pairs: Readonly<Record<string, string>> = { '(': ')', '<': '>', '[': ']', '{': '}' };
  for (const char of text) {
    if (depth === 0 && pairs[char]) { [open, close] = [char, pairs[char]!]; depth = 1; }
    else if (depth === 0 && (char === ' ' || char === '\t')) {
      if (part.trim()) parts.push(part.trim());
      part = '';
      continue;
    } else if (depth > 0 && char === open) depth++;
    else if (depth > 0 && char === close) depth--;
    part += char;
  }
  if (depth !== 0) fail(T('{#0} 里的括号没有配上对。', text));
  if (part.trim()) parts.push(part.trim());
  return parts;
}
interface Shape { readonly op: string; readonly type?: string; readonly number?: string; readonly args: readonly string[] }
function extract(text: string, fail: (message: string) => never): Shape {
  if (!text.startsWith('(') || !text.endsWith(')')) fail(T('这里要写带括号的式子，例如 (Add64 x y)，现在是 {#0}。', text));
  const [op, ...rest] = split(text.slice(1, -1), fail);
  if (!op) fail(T('括号里是空的，至少要写一个操作码。'));
  const args: string[] = [];
  let type: string | undefined;
  let number: string | undefined;
  for (const part of rest) {
    if (part.startsWith('<')) type = part.slice(1, -1);
    else if (part.startsWith('[')) number = part.slice(1, -1);
    else if (part.startsWith('{')) fail(T('花括号里的辅助信息（aux，比如符号的名字）这里没有做。'));
    else args.push(part);
  }
  return { op: op!, type, number, args };
}
const IDENTIFIER = /^[A-Za-z_]\w*$/;
function nameAndRest(text: string): [string, string] {
  const colon = text.indexOf(':');
  const paren = text.indexOf('(');
  return colon < 0 || paren < 0 || colon > paren ? ['', text] : [text.slice(0, colon), text.slice(colon + 1)];
}

/* ------------------------------------------------------------ one rule becomes statements */

const RESERVED = new Set(['v', 'b', 'config', 'fe', 'typ', 'types', 'nil', 'true', 'false', 'for', 'if', 'func', 'return', 'break', 'continue', 'range', 'var', 'type', 'switch', 'case', 'const', 'go', 'map', 'chan', 'defer', 'else', 'select', 'struct', 'package', 'import', 'default', 'goto', 'interface', 'fallthrough']);
const PREDECLARED = new Set(['nil', 'true', 'false']);

class RuleBuilder {
  readonly statements: Statement[] = [];
  readonly actions: Action[] = [];
  readonly names = new Map<string, ExprType>([['v', 'value']]);
  canFail = false;
  commutes = 0;
  private made = 0;
  private readonly same = new Map<string, string>();

  constructor(private readonly file: RuleFile, private readonly fail: (message: string) => never) {}

  private breakIf(test: Test): void {
    this.canFail = true;
    const last = this.statements.at(-1);
    if (last?.kind === 'break') this.statements[this.statements.length - 1] = { kind: 'break', tests: [...last.tests, test] };
    else this.statements.push({ kind: 'break', tests: [test] });
  }
  declare(name: string, from: Place, type: ExprType): void {
    this.statements.push({ kind: 'declare', name, from });
    this.names.set(name, type);
  }
  /** A name the rule itself brings in. */
  private check(name: string): void {
    if (RESERVED.has(name) || /^_i\d|^v_?\d/.test(name)) this.fail(T('名字 {#0} 不能用，生成的代码里已经有它了。', name));
    if (name.length > RW_LIMITS.name) this.fail(T('名字太长，最多 {#0} 个字符。', RW_LIMITS.name));
  }
  private isDeclared = (name: string) => this.names.has(name) && name !== 'v' || PREDECLARED.has(name);

  lookUp(shape: Shape, text: string): OpInfo {
    const info = ops.get(`generic.${shape.op}`) ?? (this.file === 'AMD64' ? ops.get(`AMD64.${shape.op}`) : undefined);
    if (!info) {
      const machine = ops.has(`AMD64.${shape.op}`);
      return this.fail(machine ? T('{#0} 是机器的操作码，只能写在第二段（AMD64.rules）里。', shape.op) : T('这里没有操作码 {#0}。可以用的操作码列在说明里。', shape.op));
    }
    if (info.argLength >= 0 && info.argLength !== shape.args.length && !(shape.args.length === 1 && shape.args[0] === '...')) {
      this.fail(T('{#0} 要 {#1} 个参数，{#2} 里写了 {#3} 个。', shape.op, info.argLength, text, shape.args.length));
    }
    if (shape.number !== undefined && (info.aux === 'none' || info.aux === 'name')) this.fail(T('{#0} 不带数字，不能写方括号。', shape.op));
    return info;
  }
  /** The checks for one pair of parentheses of the pattern; `at` is the name of the value it is compared with. */
  match(text: string, at: string, counts: ReadonlyMap<string, number> | undefined, named: boolean, depth = 0): string {
    if (depth > RW_LIMITS.depth) this.fail(T('模式套得太深，最多 {#0} 层。', RW_LIMITS.depth));
    const shape = extract(text, this.fail);
    const info = this.lookUp(shape, text);
    if (info.argLength === -1 || info.aux === 'name') this.fail(T('模式里不能写 {#0}：它的参数个数不固定，或者带着名字，这里没有做。', shape.op));
    if (shape.type !== undefined) {
      if (IDENTIFIER.test(shape.type) && !this.isDeclared(shape.type)) {
        this.check(shape.type);
        this.declare(shape.type, { kind: 'type', of: at }, 'type');
      } else this.breakIf({ kind: 'type', name: at, type: this.typeOf(shape.type) });
    }
    if (shape.number !== undefined) {
      if (IDENTIFIER.test(shape.number) && !this.isDeclared(shape.number)) {
        this.check(shape.number);
        this.declare(shape.number, { kind: 'aux', of: at, aux: info.aux }, auxGoType(info.aux));
      } else this.breakIf({ kind: 'aux', name: at, aux: info.aux, expr: this.number(shape.number, info) });
    }
    let args = [...shape.args];
    const plain = args[0] !== args[1] && !(counts?.get(args[0]!) === 1 && counts.get(args[1]!) === 1);
    const commutes = info.commutative && plain;
    if (!named) {
      // The last argument is read first, so that Go checks the length of the list only once.
      for (let index = args.length - 1; index > 0; index--) {
        const arg = args[index]!;
        if (arg === '_') continue;
        if (!this.isDeclared(arg) && IDENTIFIER.test(arg) && !(commutes && args.length === 2)) {
          this.check(arg);
          this.declare(arg, { kind: 'arg', of: at, index }, 'value');
          args = args.slice(0, index);
        } else this.statements.push({ kind: 'touch', of: at, index });
        break;
      }
    }
    if (commutes) {
      if (!named) for (const index of [0, 1]) this.declare(`${at}_${index}`, { kind: 'arg', of: at, index }, 'value');
      this.statements.push({ kind: 'commute', of: at, depth: this.commutes++ });
    }
    args.forEach((arg, index) => {
      if (arg === '_') return;
      const from: Place = commutes || named ? { kind: 'name', text: `${at}_${index}` } : { kind: 'arg', of: at, index };
      if (!arg.includes('(')) {
        if (!IDENTIFIER.test(arg)) this.fail(T('参数 {#0} 读不懂：这里要写名字、下划线或者带括号的式子。', arg));
        if (this.isDeclared(arg)) {
          if (this.names.get(arg) !== 'value') this.fail(T('{#0} 前面已经当作{#1}用过，不能再当作一个值。', arg, typeText(this.names.get(arg) ?? 'bool')));
          this.breakIf({ kind: 'same', name: arg, from });
        } else {
          this.check(arg);
          this.declare(arg, from, 'value');
        }
        return;
      }
      const [name, inner] = nameAndRest(arg);
      const own = name || `${at}_${index}`;
      if (name) {
        if (!IDENTIFIER.test(name)) this.fail(T('名字 {#0} 写得不对。', name));
        this.check(name);
        if (this.isDeclared(name)) this.fail(T('名字 {#0} 出现过两次。', name));
      }
      if (!(from.kind === 'name' && from.text === own)) this.declare(own, from, 'value');
      else this.names.set(own, 'value');
      // The number of arguments and the operation are tested before anything inside.
      const place = this.statements.length;
      this.breakIf({ kind: 'op', name: own, op: '' });
      const joined = this.statements.length === place;
      const index2 = joined ? (this.statements[place - 1] as unknown as { tests: Test[] }).tests.length - 1 : 0;
      const target = joined ? place - 1 : place;
      const op = this.match(inner, own, counts, false, depth + 1);
      const statement = this.statements[target] as unknown as { tests: Test[] };
      statement.tests[index2] = { kind: 'op', name: own, op };
    });
    return info.name;
  }
  condition(text: string): void {
    if (!text) return;
    const expr = this.expr(text);
    if (expr.type !== 'bool') this.fail(T('&& 后面的条件要是真假值，这里是 {#0}。', typeText(expr.type)));
    this.breakIf({ kind: 'condition', expr });
  }
  private expr = (text: string) => parseExpr(text, this.names, this.fail);
  private number(text: string, info: OpInfo): Expr {
    const expr = this.expr(text);
    if (!assignable(expr, info.aux)) this.fail(T('{#0} 的方括号里要 {#1}，这里写的是 {#2}（{#3}）。', info.name, auxGoType(info.aux), text.trim(), typeText(expr.type)));
    return expr;
  }
  private typeOf(text: string): TypeText {
    const fixed = /^typ\.(\w+)$/.exec(text);
    if (fixed && Object.hasOwn(typeNames, fixed[1]!)) return { text, fixed: typeNames[fixed[1]!] };
    if (text === 'types.TypeFlags') return { text, fixed: 'flags' };
    if (this.names.get(text) === 'type') return { text, name: text };
    const field = /^(\w+)\.Type$/.exec(text);
    if (field && this.names.get(field[1]!) === 'value') return { text, name: text };
    return this.fail(T('类型 {#0} 不认识。可以写左边出现过的 <t>、<x.Type>，或者 <typ.Int64>、<typ.UInt64>、<typ.Bool>。', text));
  }
  /** Code that builds the result; returns the name of the value it made. */
  build(text: string, top: boolean, at: string, depth = 0): string {
    if (depth > RW_LIMITS.depth) this.fail(T('结果套得太深，最多 {#0} 层。', RW_LIMITS.depth));
    if (text.startsWith('@')) this.fail(T('把结果放进别的基本块（@x.Block）这里没有做。'));
    const [name, inner] = nameAndRest(text);
    if (!inner.startsWith('(')) {
      if (this.names.get(inner) !== 'value') this.fail(T('结果里用到的 {#0} 在规则左边没有出现过。', inner));
      if (top) this.actions.push({ kind: 'copy', of: inner });
      return inner;
    }
    const key = tight(inner);
    const before = this.same.get(key);
    if (before) return before;
    const shape = extract(inner, this.fail);
    const info = this.lookUp(shape, inner);
    if (info.argLength === -1 || info.aux === 'name') this.fail(T('结果里不能造 {#0}。', shape.op));
    let own = 'v';
    if (top) {
      this.actions.push({ kind: 'reset', op: info.name });
      if (shape.type !== undefined) this.actions.push({ kind: 'retype', type: this.typeOf(shape.type) });
    } else {
      const type = shape.type !== undefined ? this.typeOf(shape.type) : info.type ? { text: info.type === 'Flags' ? 'types.TypeFlags' : `typ.${info.type}`, fixed: typeNames[info.type] } : undefined;
      if (!type) return this.fail(T('{#0} 是新造的值，要写明类型，例如 ({#1} <t> …)。只有最外面一层可以省，它沿用原来的类型。', inner, shape.op));
      if (name) this.check(name);
      own = name || `v${this.made}`;
      this.made++;
      this.actions.push({ kind: 'new', name: own, op: info.name, type, at });
      this.names.set(own, 'value');
    }
    if (shape.number !== undefined) this.actions.push({ kind: 'number', name: own, aux: info.aux, expr: this.number(shape.number, info) });
    const args = shape.args.map((arg) => arg === '_' ? this.fail(T('结果里不能写下划线。')) : this.build(arg, false, at, depth + 1));
    if (args.length > 0) this.actions.push({ kind: 'args', name: own, args });
    this.same.set(key, own);
    return own;
  }
}

/** How often each name of the pattern and the condition occurs; it decides whether both orders must be tried. */
function countNames(match: string, condition: string, fail: (message: string) => never): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);
  const visit = (text: string) => {
    if (/^[<[{]/.test(text)) return;
    if (IDENTIFIER.test(text)) return add(text);
    const [name, inner] = nameAndRest(text);
    if (name) add(name);
    if (!inner.startsWith('(') || !inner.endsWith(')')) fail(T('参数 {#0} 读不懂：这里要写名字、下划线或者带括号的式子。', text));
    split(inner.slice(1, -1), fail).slice(1).forEach(visit);
  };
  visit(match);
  // Every identifier of the condition counts, also the names of functions and fields.
  for (const found of condition.matchAll(/[A-Za-z_]\w*/g)) if (!/^\d/.test(found[0]) && !/[0-9]$/.test(condition.slice(0, found.index))) add(found[0]);
  return counts;
}

function buildRule(file: RuleFile, raw: Raw, text: string, variant: number, variants: number): Rule {
  const fail = (message: string): never => issue(message, raw.span);
  const [left, right, ...more] = text.split('=>');
  if (more.length > 0) fail(T('一条规则里只能有一个箭头。'));
  let match = spaces(left!);
  const result = spaces(right!);
  let condition = '';
  const and = match.indexOf('&&');
  if (and >= 0) {
    condition = spaces(match.slice(and + 2));
    match = spaces(match.slice(0, and));
    if (!condition) fail(T('&& 后面没有写条件。'));
  }
  const builder = new RuleBuilder(file, fail);
  const common = { file, line: raw.line, span: raw.span, variant, variants, match, condition, result };
  const finish = (op: string, block: boolean, extra: Partial<Rule> = {}): Rule =>
    ({ ...common, op, block, statements: builder.statements, actions: builder.actions, canFail: builder.canFail, commutes: builder.commutes, ...extra });
  const shape = extract(match, fail);
  const kind = blockKinds.get(shape.op);
  if (kind) return blockRule();
  const target = result.startsWith('(') ? extract(result, fail) : undefined;
  if (shape.args.length === 1 && shape.args[0] === '...' || target?.args.length === 1 && target.args[0] === '...') {
    if (condition || shape.args[0] !== '...' || target?.args[0] !== '...' || [shape.type, shape.number, target.type, target.number].some((part) => part !== undefined)) {
      fail(T('三个点只能两边都写，而且不带条件、类型和数字，意思是“参数照搬，只换操作码”。'));
    }
    const [from, to] = [builder.lookUp(shape, match), builder.lookUp(target!, result)];
    if (from.aux !== to.aux) fail(T('三个点要求两个操作码带同样的数字，{#0} 和 {#1} 不一样。', from.name, to.name));
    return finish(from.name, false, { ellipsis: to.name, canFail: false });
  }
  if (builder.lookUp(shape, match).argLength === -1) fail(T('模式里不能写 {#0}：它的参数个数不固定，或者带着名字，这里没有做。', shape.op));
  const op = builder.match(match, 'v', countNames(match, condition, fail), true);
  builder.condition(condition);
  builder.build(result, true, 'v.Pos');
  return finish(op, false);

  function blockRule(): Rule {
    if (shape.type !== undefined || shape.number !== undefined) fail(T('基本块的规则不带类型和数字。'));
    const { controls } = kind!;
    if (kind!.file === 'AMD64' && file === 'generic') fail(T('{#0} 是机器的操作码，只能写在第二段（AMD64.rules）里。', shape.op));
    if (shape.op === 'Ret') fail(T('这里不能改写 Ret：它后面没有基本块可以换。'));
    if (shape.args.length < controls) fail(T('基本块 {#0} 前面要写一个控制值。', shape.op));
    let control: string | undefined;
    let position = '';
    const [first] = shape.args;
    if (controls === 1) {
      if (first!.includes('(')) {
        const [name, inner] = nameAndRest(first!);
        const own = name || 'v_0';
        builder.declare(own, { kind: 'control' }, 'value');
        control = builder.match(inner, own, undefined, false);
        position = `${own}.Pos`;
      } else {
        if (!IDENTIFIER.test(first!) || RESERVED.has(first!)) fail(T('参数 {#0} 读不懂：这里要写名字、下划线或者带括号的式子。', first!));
        builder.declare(first!, { kind: 'control' }, 'value');
        position = `${first}.Pos`;
      }
    }
    builder.condition(condition);
    const out = extract(result, fail);
    const to = blockKinds.get(out.op);
    if (!to || out.op === 'Ret' || to.file === 'AMD64' && file === 'generic') return fail(T('结果里的 {#0} 不是这里能用的基本块种类。', out.op));
    if (out.args.length < to.controls) fail(T('基本块 {#0} 前面要写一个控制值。', out.op));
    const [before, after] = [shape.args.slice(controls), out.args.slice(to.controls)];
    const successors = shape.op === 'Plain' ? 1 : 2;
    if (before.length !== successors || new Set(before).size !== before.length || before.some((name) => !IDENTIFIER.test(name))) fail(T('基本块 {#0} 后面要写 {#1} 个不同的名字，代表它的后继。', shape.op, successors));
    if (after.length !== before.length || after.some((name) => !before.includes(name)) || new Set(after).size !== after.length) fail(T('结果里的后继只能是左边那几个换一换顺序。'));
    if ((out.op === 'Plain' ? 1 : 2) !== successors) fail(T('结果里的后继只能是左边那几个换一换顺序。'));
    const made = to.controls === 1 ? [builder.build(out.args[0]!, false, position || 'b.Pos')] : [];
    builder.actions.push({ kind: 'block', block: out.op, controls: made });
    if (before[0] !== after[0]) builder.actions.push({ kind: 'swap' });
    return finish(shape.op, true, { control, canFail: builder.canFail || control !== undefined });
  }
}

/** The left side of a rule as a tree, for trying the rule out. A leaf has no operation. */
export interface Pattern { readonly name?: string; readonly op?: OpInfo; readonly number?: string; readonly args: readonly Pattern[] }
export function patternOf(file: RuleFile, text: string): Pattern {
  const quiet = (): never => { throw new Error('unreachable'); };
  if (!text.includes('(')) return { name: text === '_' ? undefined : text, args: [] };
  const [name, inner] = nameAndRest(text);
  const shape = extract(inner, quiet);
  const op = ops.get(`generic.${shape.op}`) ?? ops.get(`${file}.${shape.op}`)!;
  return { name: name || undefined, op, number: shape.number, args: shape.args.map((arg) => patternOf(file, arg)) };
}
/** The values that control the block of a block rule. */
export const controlsOf = (rule: Rule): Pattern[] => extract(rule.match, () => { throw new Error('unreachable'); }).args.slice(0, blockKinds.get(rule.op)!.controls).map((arg) => patternOf(rule.file, arg));

/** The pattern without spaces and with the arguments of commutative operations in order: it finds rules that say the same. */
function normal(text: string): string {
  const quiet = (): never => { throw new Error('unreachable'); };
  if (!text.startsWith('(')) return text;
  const shape = extract(text, quiet);
  let args = [...shape.args];
  if (ops.get(`generic.${shape.op}`)?.commutative || ops.get(`AMD64.${shape.op}`)?.commutative) args = args[1]! < args[0]! ? [args[1]!, args[0]!, ...args.slice(2)] : args;
  return `${shape.op} <${shape.type ?? ''}> [${shape.number ?? ''}] ${args.map((arg) => { const [name, inner] = nameAndRest(arg); return `${name} ${normal(inner)}`; }).join(' ')}`;
}

export function parseRules(file: RuleFile, text: string, offset: number, firstLine: number): RuleSet {
  const raws = readRaw(text, offset, firstLine);
  if (raws.length > RW_LIMITS.rules) issue(T('规则太多，最多 {#0} 条。', RW_LIMITS.rules), raws.at(-1)!.span);
  const rules: Rule[] = [];
  for (const raw of raws) {
    const variants = expand(raw.text, raw.span);
    variants.forEach((variant, index) => rules.push(buildRule(file, raw, variant, index, variants.length)));
    if (rules.length > RW_LIMITS.variants) issue(T('竖线展开以后规则太多，最多 {#0} 条。', RW_LIMITS.variants), raw.span);
  }
  const byOp = new Map<string, Rule[]>();
  const byBlock = new Map<string, Rule[]>();
  const seen = new Map<string, Rule>();
  for (const rule of rules) {
    const target = rule.block ? byBlock : byOp;
    const list = target.get(rule.op) ?? [];
    target.set(rule.op, list);
    const previous = list.at(-1);
    if (!rule.block) {
      if (previous && (previous.ellipsis || rule.ellipsis)) issue(T('{#0} 已经有别的规则（第 {#1} 行）。带三个点的规则必须是这个操作码唯一的一条。', rule.op, previous.line), rule.span);
      if (previous && !previous.canFail) issue(T('第 {#0} 行的规则对任何 {#1} 都匹配，后面的规则永远轮不到，生成器不接受。', previous.line, rule.op), rule.span);
      const key = [normal(rule.match), tight(rule.condition), tight(rule.result)].join('\n');
      const twin = seen.get(key);
      if (twin) issue(T('这条规则和第 {#0} 行的重复了。', twin.line), rule.span);
      seen.set(key, rule);
    }
    list.push(rule);
  }
  return { file, rules, byOp, byBlock };
}

/* ------------------------------------------------------------ the generated file */

const conversion = (aux: AuxKind) => { const type = auxGoType(aux); return type[0]!.toUpperCase() + type.slice(1); };
export const opConstant = (op: string) => ops.has(`generic.${op}`) ? `Op${op}` : `OpAMD64${op}`;
const blockConstant = (block: string) => blockKinds.get(block)!.file === 'generic' ? `Block${block}` : `BlockAMD64${block}`;
export const placeText = (place: Place): string => {
  switch (place.kind) {
    case 'arg': return `${place.of}.Args[${place.index}]`;
    case 'name': return place.text;
    case 'control': return 'b.Controls[0]';
    case 'aux': return `auxIntTo${conversion(place.aux)}(${place.of}.AuxInt)`;
    case 'type': return `${place.of}.Type`;
  }
};
function testText(test: Test): string {
  switch (test.kind) {
    case 'op': return `${test.name}.Op != ${opConstant(test.op)}`;
    case 'aux': return `auxIntTo${conversion(test.aux)}(${test.name}.AuxInt) != ${printExpr(test.expr, 2)}`;
    case 'type': return `${test.name}.Type != ${test.type.text}`;
    case 'same': return `${test.name} != ${placeText(test.from)}`;
    case 'condition': return test.expr.kind === 'group' ? `!${printExpr(test.expr)}` : `!(${printExpr(test.expr)})`;
  }
}
function actionText(action: Action): string {
  switch (action.kind) {
    case 'copy': return `v.copyOf(${action.of})`;
    case 'reset': return `v.reset(${opConstant(action.op)})`;
    case 'retype': return `v.Type = ${action.type.text}`;
    case 'new': return `${action.name} := b.NewValue0(${action.at}, ${opConstant(action.op)}, ${action.type.text})`;
    case 'number': return `${action.name}.AuxInt = ${auxGoType(action.aux)}ToAuxInt(${printExpr(action.expr)})`;
    case 'args': return `${action.name}.AddArg${action.args.length > 1 ? action.args.length : ''}(${action.args.join(', ')})`;
    case 'block': return action.controls.length ? `b.resetWithControl(${blockConstant(action.block)}, ${action.controls[0]})` : `b.Reset(${blockConstant(action.block)})`;
    case 'swap': return 'b.swapSuccessors()';
  }
}

export interface CodeLine {
  readonly text: string;
  /** The rule this line comes from. */
  readonly rule?: Rule;
}
/** Names that lines use after them, so that a name nobody reads can be left out, as rulegen does. */
const words = (text: string): string[] => text.match(/(?<![.\w])[A-Za-z_]\w*/g) ?? [];

function ruleLines(rule: Rule, depth: number): CodeLine[] {
  const tab = '\t'.repeat(depth);
  interface Draft { text: string; declares?: string; keep: boolean }
  const body: Draft[] = [];
  let loops = 0;
  const pad = () => '\t'.repeat(depth + 1 + loops);
  for (const statement of rule.statements) {
    if (statement.kind === 'declare') body.push({ text: `${pad()}${statement.name} := ${placeText(statement.from)}`, declares: statement.name, keep: true });
    else if (statement.kind === 'touch') body.push({ text: `${pad()}_ = ${statement.of}.Args[${statement.index}]`, keep: true });
    else if (statement.kind === 'commute') {
      const [i, v] = [`_i${statement.depth}`, statement.of];
      body.push({ text: `${pad()}for ${i} := 0; ${i} <= 1; ${i}, ${v}_0, ${v}_1 = ${i}+1, ${v}_1, ${v}_0 {`, keep: true });
      loops++;
    } else {
      body.push({ text: `${pad()}if ${statement.tests.map(testText).join(' || ')} {`, keep: true }, { text: `${pad()}\t${loops ? 'continue' : 'break'}`, keep: true }, { text: `${pad()}}`, keep: true });
    }
  }
  for (const action of rule.actions) body.push({ text: `${pad()}${actionText(action)}`, declares: action.kind === 'new' ? action.name : undefined, keep: true });
  body.push({ text: `${pad()}return true`, keep: true });
  // From the end to the beginning: a name that no kept line below reads is not declared.
  const used = new Set<string>();
  for (const line of [...body].reverse()) {
    if (line.declares && !used.has(line.declares)) { line.keep = false; continue; }
    const text = line.declares ? line.text.slice(line.text.indexOf(':=')) : line.text;
    words(text).forEach((word) => used.add(word));
  }
  const lines = [`${tab}// match: ${rule.match}`, ...(rule.condition ? [`${tab}// cond: ${rule.condition}`] : []), `${tab}// result: ${rule.result}`,
    `${tab}for ${rule.control ? `b.Controls[0].Op == ${opConstant(rule.control)} ` : ''}{`, ...body.filter((line) => line.keep).map((line) => line.text)];
  while (loops > 0) lines.push('\t'.repeat(depth + loops--) + '}');
  if (rule.commutes > 0 && rule.statements.some((statement) => statement.kind === 'break')) lines.push(`${tab}\tbreak`);
  return [...lines, `${tab}}`].map((text) => ({ text, rule }));
}

/** The function that rulegen writes for one operation. */
export function opCode(set: RuleSet, op: string): CodeLine[] {
  const rules = set.byOp.get(op)!;
  if (rules[0]!.ellipsis) return [];
  const body = rules.flatMap((rule) => ruleLines(rule, 1));
  const heads: CodeLine[] = [];
  const used = new Set(body.flatMap((line) => line.text.trimStart().startsWith('//') ? [] : words(line.text)));
  const info = ops.get(`generic.${op}`) ?? ops.get(`AMD64.${op}`)!;
  for (let index = info.argLength - 1; index >= 0; index--) if (used.has(`v_${index}`)) heads.push({ text: `\tv_${index} := v.Args[${index}]` });
  if (used.has('b')) heads.push({ text: '\tb := v.Block' });
  if (used.has('typ')) heads.push({ text: '\ttyp := &b.Func.Config.Types' });
  if (used.has('typ') && !used.has('b')) heads.splice(-1, 0, { text: '\tb := v.Block' });
  return [{ text: `func rewriteValue${set.file}_${opConstant(op)}(v *Value) bool {` }, ...heads, ...body, ...(rules.at(-1)!.canFail ? [{ text: '\treturn false' }] : []), { text: '}' }];
}

/** The whole file: first the switch over the operations, then a function for each, last the one for blocks. */
export function fileCode(set: RuleSet): CodeLine[] {
  const names = [...set.byOp.keys()].sort((a, b) => opConstant(a) < opConstant(b) ? -1 : 1);
  const lines: CodeLine[] = [{ text: `func rewriteValue${set.file}(v *Value) bool {` }];
  if (names.length > 0) {
    lines.push({ text: '\tswitch v.Op {' });
    for (const op of names) {
      const [first] = set.byOp.get(op)!;
      lines.push({ text: `\tcase ${opConstant(op)}:` });
      if (first!.ellipsis) lines.push({ text: `\t\tv.Op = ${opConstant(first!.ellipsis)}`, rule: first }, { text: '\t\treturn true', rule: first });
      else lines.push({ text: `\t\treturn rewriteValue${set.file}_${opConstant(op)}(v)` });
    }
    lines.push({ text: '\t}' });
  }
  lines.push({ text: '\treturn false' }, { text: '}' });
  for (const op of names) lines.push(...opCode(set, op));
  lines.push({ text: `func rewriteBlock${set.file}(b *Block) bool {` });
  const kinds = [...set.byBlock.keys()].sort();
  const bodies = kinds.map((kind) => [{ text: `\tcase ${blockConstant(kind)}:` }, ...set.byBlock.get(kind)!.flatMap((rule) => ruleLines(rule, 2))]);
  if (bodies.flat().some((line) => !line.text.trimStart().startsWith('//') && words(line.text).includes('typ'))) lines.push({ text: '\ttyp := &b.Func.Config.Types' });
  if (kinds.length > 0) lines.push({ text: '\tswitch b.Kind {' }, ...bodies.flat(), { text: '\t}' });
  lines.push({ text: '\treturn false' }, { text: '}' });
  return lines;
}
