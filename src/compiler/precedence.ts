// Operator-precedence parsing of expressions (原书第 03 讲的表达式文法之后的一步): one table of operators drives
// a strictly layered recursive descent (one function per level), precedence climbing with binding powers, the
// two-stack method and an SLR(1) table whose conflicts are settled by precedence declarations as in yacc / Bison.
// One more version forgets the "+ 1" on purpose. Every tree is checked against the definition of precedence and
// associativity, which knows nothing about how the tree was built. Pure functions only.
import { T, sentences } from '../i18n';
import { END, GrammarError, computeFirst, computeFollow, type GrammarIssue, type GrammarSpec } from './grammar';
import { buildItemSets, buildLrTable, type LrAction } from './lr';

export const PREC_LIMITS = { source: 2000, levels: 20, operators: 32, operatorLength: 8, tokens: 60, trace: 60, readings: 14 } as const;
const MANY = 1e12;

export type Fixity = 'left' | 'right' | 'nonassoc' | 'prefix' | 'postfix';
const FIXITIES: Fixity[] = ['left', 'right', 'nonassoc', 'prefix', 'postfix'];
export interface PrecLevel {
  /** 1 binds loosest. */
  id: number;
  fixity: Fixity;
  operators: string[];
}
export interface PrecToken {
  kind: 'number' | 'name' | 'operator' | '(' | ')';
  text: string;
}
export interface PrecSpec {
  levels: PrecLevel[];
  tokens: PrecToken[];
}
export interface ExprNode {
  kind: 'atom' | 'prefix' | 'postfix' | 'binary';
  /** The operator, or the number or name itself. */
  text: string;
  level?: PrecLevel;
  children: ExprNode[];
  /** Written in parentheses, so nothing outside can take it apart. */
  grouped?: boolean;
}

// ---------- the operator table and the expression ----------

const WORD = /^[A-Za-z_][A-Za-z0-9_]*/;
/** # starts a comment, because // is an operator in some languages. */
const SYMBOLS = /^[-+*/%<>=!&|^~?:.@$]+$/;

export function parsePrecSpec(source: string): PrecSpec {
  const fail = (message: string, start: number, end: number): never => {
    throw new GrammarError({ message, start, end });
  };
  if (source.length > PREC_LIMITS.source)
    fail(T('运算符表与表达式合计最多 {#0} 个字符。', PREC_LIMITS.source), PREC_LIMITS.source, source.length);
  const levels: PrecLevel[] = [];
  const roles = new Set<string>();
  let offset = 0;
  let separator = false;
  for (const line of source.split('\n')) {
    const [start, end] = [offset, offset + line.length];
    offset = end + 1;
    if (line.trim() === '%%') {
      separator = true;
      break;
    }
    const [fixity, ...operators] = line.replace(/#.*$/, '').trim().split(/\s+/);
    if (!fixity) continue;
    if (!FIXITIES.includes(fixity as Fixity))
      fail(T('一行以 left、right、nonassoc、prefix 或者 postfix 开头，后面写这一级的运算符；这里是「{#0}」。', fixity), start, end);
    if (!operators.length) fail(T('{#0} 后面至少写一个运算符，用空格隔开。', fixity), start, end);
    if (levels.length >= PREC_LIMITS.levels) fail(T('最多 {#0} 级。', PREC_LIMITS.levels), start, end);
    for (const operator of operators) {
      if (!SYMBOLS.test(operator) && WORD.exec(operator)?.[0] !== operator)
        fail(T('「{#0}」不能当运算符：要么全是符号，要么是一个单词，括号留给表达式用。', operator), start, end);
      if (operator.length > PREC_LIMITS.operatorLength) fail(T('一个运算符最多 {#0} 个字符。', PREC_LIMITS.operatorLength), start, end);
      const place = fixity === 'prefix' ? 'before' : 'after';
      if (roles.has(`${place} ${operator}`))
        fail(place === 'before' ? T('前缀 {#0} 写了两次。', operator) : T('{#0} 写了两次：跟在运算数后面的运算符，只能有一种读法。', operator), start, end);
      roles.add(`${place} ${operator}`);
    }
    if (roles.size > PREC_LIMITS.operators) fail(T('最多 {#0} 个运算符。', PREC_LIMITS.operators), start, end);
    levels.push({ id: levels.length + 1, fixity: fixity as Fixity, operators });
  }
  if (!separator) fail(T('缺少单独一行的 %%。上方写运算符表，下方写表达式。'), 0, source.length);
  if (!levels.length) fail(T('%% 上方至少写一级运算符。'), 0, Math.min(offset, source.length));

  const operators = [...new Set(levels.flatMap((level) => level.operators))].sort((a, b) => b.length - a.length);
  const tokens: PrecToken[] = [];
  for (let i = offset; i < source.length; ) {
    const rest = source.slice(i);
    const blank = /^(\s+|#[^\n]*)/.exec(rest)?.[0];
    if (blank) {
      i += blank.length;
      continue;
    }
    const word = WORD.exec(rest)?.[0];
    const digits = /^[0-9]+/.exec(rest)?.[0];
    const symbol = operators.find((operator) => SYMBOLS.test(operator) && rest.startsWith(operator));
    let token: PrecToken | undefined;
    if (word) token = { kind: operators.includes(word) ? 'operator' : 'name', text: word };
    else if (digits) token = { kind: 'number', text: digits };
    else if (rest[0] === '(' || rest[0] === ')') token = { kind: rest[0], text: rest[0] };
    else if (symbol) token = { kind: 'operator', text: symbol };
    if (!token) return fail(T('「{#0}」不在运算符表里。', rest[0]), i, i + 1);
    if (digits && digits.length > 9) fail(T('一个数最多 9 位。'), i, i + digits.length);
    tokens.push(token);
    i += token.text.length;
    if (tokens.length > PREC_LIMITS.tokens) fail(T('表达式最多 {#0} 个 Token。', PREC_LIMITS.tokens), i, source.length);
  }
  if (!tokens.length) fail(T('%% 下方写一个表达式。'), Math.min(offset, source.length), source.length);
  return { levels, tokens };
}

// ---------- binding powers ----------

/**
 * How strongly an operator holds on to each side. Level k gets 2k − 1 and 2k: the larger number is on the side that
 * wins against the same level, so left-associative operators have it on the right. 0 means no operand on that side.
 */
export function powers(level: PrecLevel): { left: number; right: number } {
  const [low, high] = [2 * level.id - 1, 2 * level.id];
  if (level.fixity === 'prefix') return { left: 0, right: high };
  if (level.fixity === 'postfix') return { left: low, right: 0 };
  return level.fixity === 'right' ? { left: high, right: low } : { left: low, right: high };
}
/** The level of a token that stands before an operand, or after one. */
function roleOf(spec: PrecSpec, position: number, place: 'before' | 'after') {
  const token = spec.tokens[position];
  if (token?.kind !== 'operator') return undefined;
  return spec.levels.find((level) => (level.fixity === 'prefix') === (place === 'before') && level.operators.includes(token.text));
}

const atom = (token: PrecToken): ExprNode => ({ kind: 'atom', text: token.text, children: [] });
const isAtom = (token?: PrecToken) => token?.kind === 'number' || token?.kind === 'name';
function node(level: PrecLevel, text: string, children: ExprNode[]): ExprNode {
  return { kind: level.fixity === 'prefix' || level.fixity === 'postfix' ? level.fixity : 'binary', text, level, children };
}
const group = (inner: ExprNode): ExprNode => ({ ...inner, grouped: true });

/** Fully parenthesized, so the shape of the tree can be read off the line. */
export function exprText(tree: ExprNode, outer = true): string {
  if (tree.kind === 'atom') return tree.text;
  const [a, b] = tree.children.map((child) => exprText(child, false));
  const gap = SYMBOLS.test(tree.text) ? '' : ' ';
  const text = tree.kind === 'prefix' ? `${tree.text}${gap}${a}` : tree.kind === 'postfix' ? `${a}${gap}${tree.text}` : `${a} ${tree.text} ${b}`;
  return outer ? text : `(${text})`;
}
export const tokenText = (spec: PrecSpec, position: number) => (position < spec.tokens.length ? spec.tokens[position].text : T('输入结束'));

// ---------- the definition ----------

/**
 * Whether a tree follows the table: on the edge where a subtree touches an operator, every operator of that
 * subtree must hold on more strongly than the operator does. Parentheses and operators without an operand on that
 * side end the edge. This looks at the finished tree only, so it can judge every parser.
 */
export function obeys(tree: ExprNode): boolean {
  if (!tree.children.every(obeys)) return false;
  if (!tree.level) return true;
  const own = powers(tree.level);
  const wins = (start: ExprNode, side: 'left' | 'right') => {
    let at: ExprNode | undefined = start;
    while (at?.level && !at.grouped) {
      const theirs = side === 'right' ? powers(at.level).right : powers(at.level).left;
      if (!theirs) return true;
      if (theirs <= (side === 'right' ? own.left : own.right)) return false;
      if (at.level === tree.level && at.level.fixity === 'nonassoc') return false;
      at = side === 'right' ? at.children.at(-1) : at.children[0];
    }
    return true;
  };
  if (own.left && !wins(tree.children[0], 'right')) return false;
  return !own.right || wins(tree.children.at(-1)!, 'left');
}

export interface Readings {
  /** Trees of the ambiguous grammar e → e op e | prefix e | e postfix | ( e ) | atom; capped at 1e12. */
  count: number;
  many: boolean;
  /** Some of them, always with the one that follows the table if there is one. */
  shown: { text: string; follows: boolean }[];
  /** How many follow the table; only known when all of them were looked at. */
  following?: number;
}
export function readings(spec: PrecSpec): Readings {
  const n = spec.tokens.length;
  const counts = new Map<number, number>();
  const count = (from: number, to: number): number => {
    if (to <= from) return 0;
    const key = from * 100 + to;
    const known = counts.get(key);
    if (known !== undefined) return known;
    let total = to - from === 1 && isAtom(spec.tokens[from]) ? 1 : 0;
    if (spec.tokens[from].kind === '(' && spec.tokens[to - 1].kind === ')') total += count(from + 1, to - 1);
    if (roleOf(spec, from, 'before')) total += count(from + 1, to);
    for (let k = from + 1; k < to; k++) {
      const level = roleOf(spec, k, 'after');
      if (!level) continue;
      if (level.fixity !== 'postfix') total += count(from, k) * count(k + 1, to);
      else if (k === to - 1) total += count(from, k);
    }
    counts.set(key, Math.min(total, MANY));
    return Math.min(total, MANY);
  };
  const trees = (from: number, to: number): ExprNode[] => {
    if (!count(from, to)) return [];
    const found: ExprNode[] = [];
    if (to - from === 1) found.push(atom(spec.tokens[from]));
    if (spec.tokens[from].kind === '(' && spec.tokens[to - 1].kind === ')') found.push(...trees(from + 1, to - 1).map(group));
    const before = roleOf(spec, from, 'before');
    if (before) found.push(...trees(from + 1, to).map((inner) => node(before, spec.tokens[from].text, [inner])));
    for (let k = to - 1; k > from; k--) {
      const level = roleOf(spec, k, 'after');
      if (!level) continue;
      if (level.fixity === 'postfix') {
        if (k === to - 1) found.push(...trees(from, k).map((inner) => node(level, spec.tokens[k].text, [inner])));
      } else for (const a of trees(from, k)) for (const b of trees(k + 1, to)) found.push(node(level, spec.tokens[k].text, [a, b]));
    }
    return found;
  };
  const total = count(0, n);
  if (total > 500) return { count: total, many: total >= MANY, shown: [] };
  const all = trees(0, n).map((tree) => ({ text: exprText(tree), follows: obeys(tree) }));
  const shown = all.slice(0, PREC_LIMITS.readings);
  const right = all.find((item) => item.follows);
  if (right && !shown.includes(right)) shown[shown.length - 1] = right;
  return { count: total, many: false, shown, following: all.filter((item) => item.follows).length };
}

// ---------- the value ----------

export type ExprValue = { value: number } | { error: string } | undefined;
/** Integer meaning of the usual operators; undefined as soon as a name or an unknown operator is involved. */
export function valueOf(tree: ExprNode): ExprValue {
  if (tree.kind === 'atom') return /^[0-9]/.test(tree.text) ? { value: Number(tree.text) } : undefined;
  const parts: number[] = [];
  for (const child of tree.children) {
    const part = valueOf(child);
    if (!part || 'error' in part) return part;
    parts.push(part.value);
  }
  const [a, b] = parts.map(BigInt);
  const truth = (value: boolean) => (value ? 1n : 0n);
  const compute = (): bigint | string | undefined => {
    if (tree.kind === 'prefix') {
      if (tree.text === '-') return -a;
      if (tree.text === '+') return a;
      if (tree.text === '~') return ~a;
      return tree.text === '!' || tree.text === 'not' ? truth(a === 0n) : undefined;
    }
    if (tree.kind === 'postfix') {
      if (tree.text !== '!') return undefined;
      if (a < 0n || a > 18n) return T('超出能算的范围');
      let product = 1n;
      for (let k = 2n; k <= a; k++) product *= k;
      return product;
    }
    switch (tree.text) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return b === 0n ? T('除以 0') : a / b;
      case '%': return b === 0n ? T('除以 0') : a % b;
      case '**': return b < 0n || b > 1000n ? T('超出能算的范围') : a ** b;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '<<': return b < 0n || b > 53n ? T('超出能算的范围') : a << b;
      case '>>': return b < 0n || b > 53n ? T('超出能算的范围') : a >> b;
      case '==': return truth(a === b);
      case '!=': return truth(a !== b);
      case '<': return truth(a < b);
      case '<=': return truth(a <= b);
      case '>': return truth(a > b);
      case '>=': return truth(a >= b);
      case '&&': case 'and': return truth(a !== 0n && b !== 0n);
      case '||': case 'or': return truth(a !== 0n || b !== 0n);
      default: return undefined;
    }
  };
  const result = compute();
  if (result === undefined) return undefined;
  if (typeof result === 'string') return { error: result };
  return Number.isSafeInteger(Number(result)) ? { value: Number(result) } : { error: T('超出能算的范围') };
}

// ---------- shared by the parsers ----------

export type PrecVersionId = 'layers' | 'climb' | 'stacks' | 'table' | 'careless';
export const PREC_VERSIONS: PrecVersionId[] = ['layers', 'climb', 'stacks', 'table', 'careless'];
export function precVersionName(id: PrecVersionId) {
  if (id === 'layers') return T('一级一个函数');
  if (id === 'climb') return T('绑定力');
  if (id === 'stacks') return T('两个栈');
  if (id === 'table') return T('带声明的 SLR(1) 表');
  return T('同级也往右收（故意写错）');
}

class ParseStop extends Error {
  position: number;
  constructor(message: string, position: number) {
    super(message);
    this.position = position;
  }
}
const needOperand = (spec: PrecSpec, position: number) => new ParseStop(T('这里应该是一个运算数，却是 {#0}。', tokenText(spec, position)), position);
const needOperator = (spec: PrecSpec, position: number) => new ParseStop(T('{#0} 前面少了一个运算符。', tokenText(spec, position)), position);
const unclosed = (position: number) => new ParseStop(T('有一个 ( 没有配对的 )。'), position);
const unopened = (position: number) => new ParseStop(T('多出来一个 )。'), position);
const chained = (spec: PrecSpec, position: number, before: string) =>
  new ParseStop(T('{#0} 和前面的 {#1} 同级，这一级写的是 nonassoc，不能连着用，要加括号。', tokenText(spec, position), before), position);
/** What a parser says when a complete operand is followed by something that is neither an operator nor ). */
function afterOperand(spec: PrecSpec, position: number, inParentheses: boolean) {
  if (position >= spec.tokens.length) return unclosed(position);
  if (spec.tokens[position].kind === ')' && !inParentheses) return unopened(position);
  return needOperator(spec, position);
}

export interface PrecRun {
  id: PrecVersionId;
  tree?: ExprNode;
  error?: { message: string; position: number };
  /** Function calls made, and how deep they or the stacks got. */
  calls: number;
  depth: number;
  value: ExprValue;
  /** Judged by the definition; "stopped" when the parser reported an error. */
  outcome: 'follows' | 'breaks' | 'stopped';
}
function finish(id: PrecVersionId, parse: () => ExprNode, counts: () => { calls: number; depth: number }): PrecRun {
  try {
    const tree = parse();
    return { id, tree, ...counts(), value: valueOf(tree), outcome: obeys(tree) ? 'follows' : 'breaks' };
  } catch (error) {
    if (!(error instanceof ParseStop)) throw error;
    return { id, error: { message: error.message, position: error.position }, ...counts(), value: undefined, outcome: 'stopped' };
  }
}

// ---------- one function per level ----------

export interface LayerRule {
  name: string;
  /** Undefined for the last function, which reads numbers, names and parentheses. */
  level?: PrecLevel;
  rule: string;
  calls: number;
}
function parseLayers(spec: PrecSpec): { run: PrecRun; layers: LayerRule[] } {
  const { levels, tokens } = spec;
  const nameOf = (k: number) => (k < levels.length ? `e${k + 1}` : 'operand');
  const layers: LayerRule[] = levels.map((level, k) => {
    const [self, next, ops] = [nameOf(k), nameOf(k + 1), level.operators.map((op) => `"${op}"`).join(' | ')];
    const rule = level.fixity === 'left' ? `${next} { (${ops}) ${next} }`
      : level.fixity === 'right' ? `${next} [ (${ops}) ${self} ]`
      : level.fixity === 'nonassoc' ? `${next} [ (${ops}) ${next} ]`
      : level.fixity === 'prefix' ? `(${ops}) ${self} | ${next}`
      : `${next} { ${ops} }`;
    return { name: self, level, rule, calls: 0 };
  });
  layers.push({ name: 'operand', rule: `NUMBER | NAME | "(" ${nameOf(0)} ")"`, calls: 0 });
  let at = 0;
  let calls = 0;
  let depth = 0;
  let deepest = 0;
  const mine = (level: PrecLevel, place: 'before' | 'after') => roleOf(spec, at, place) === level;
  const parse = (k: number): ExprNode => {
    layers[k].calls++;
    calls++;
    deepest = Math.max(deepest, ++depth);
    const result = body(k);
    depth--;
    return result;
  };
  const body = (k: number): ExprNode => {
    if (k === levels.length) {
      const token = tokens[at];
      if (isAtom(token)) return atom(tokens[at++]);
      if (token?.kind === '(') {
        at++;
        const inner = parse(0);
        if (tokens[at]?.kind !== ')') throw leftover(inner, true);
        at++;
        return group(inner);
      }
      if (roleOf(spec, at, 'before'))
        throw new ParseStop(T('前缀 {#0} 比左边的运算符松，分层文法在这个位置上不认它，要加括号。', token.text), at);
      throw needOperand(spec, at);
    }
    const level = levels[k];
    if (level.fixity === 'prefix') {
      if (!mine(level, 'before')) return parse(k + 1);
      const text = tokens[at++].text;
      return node(level, text, [parse(k)]);
    }
    let left = parse(k + 1);
    while (mine(level, 'after')) {
      const text = tokens[at++].text;
      if (level.fixity === 'postfix') left = node(level, text, [left]);
      else left = node(level, text, [left, parse(level.fixity === 'right' ? k : k + 1)]);
      if (level.fixity === 'right' || level.fixity === 'nonassoc') break;
    }
    return left;
  };
  /** The outermost function returned although input is left. */
  const leftover = (tree: ExprNode, inParentheses: boolean) => {
    const level = roleOf(spec, at, 'after');
    if (!level) return afterOperand(spec, at, inParentheses);
    if (level.fixity === 'nonassoc' && tree.level === level && !tree.grouped) return chained(spec, at, tree.text);
    return new ParseStop(T('{#0} 左边的表达式比它松，分层文法接不上，要加括号。', tokenText(spec, at)), at);
  };
  const run = finish('layers', () => {
    const tree = parse(0);
    if (at < tokens.length) throw leftover(tree, false);
    return tree;
  }, () => ({ calls, depth: deepest }));
  return { run, layers };
}

// ---------- precedence climbing / Pratt ----------

export interface ClimbCall {
  min: number;
  left?: string;
  /** The operator whose right operand the call above is reading. */
  waiting?: string;
}
export interface ClimbEvent {
  position: number;
  calls: ClimbCall[];
  message: string;
}
function parseClimbing(spec: PrecSpec, careless: boolean): { run: PrecRun; events: ClimbEvent[] } {
  const { tokens } = spec;
  const events: ClimbEvent[] = [];
  const open: ClimbCall[] = [];
  let at = 0;
  let calls = 0;
  let deepest = 0;
  /** What the call that has just returned led to, told together with the next event. */
  let news = '';
  const note = (message: string) => {
    events.push({ position: at, calls: open.map((call) => ({ ...call })), message: sentences([news, message]) });
    news = '';
  };
  const parse = (min: number): ExprNode => {
    calls++;
    const call: ClimbCall = { min };
    open.push(call);
    deepest = Math.max(deepest, open.length);
    let left = operand(call);
    call.left = exprText(left);
    for (;;) {
      const level = roleOf(spec, at, 'after');
      if (!level) {
        note(at < tokens.length ? T('{#0} 不是运算符，parse({#1}) 返回 {#2}。', tokens[at].text, min, call.left) : T('输入结束，parse({#0}) 返回 {#1}。', min, call.left));
        break;
      }
      const text = tokens[at].text;
      const power = powers(level);
      if (power.left < min) {
        note(T('{#0} 的左绑定力是 {#1}，比 {#2} 小，不归这一层：parse({#2}) 返回 {#3}。', text, power.left, min, call.left));
        break;
      }
      if (!careless && level.fixity === 'nonassoc' && left.level === level && !left.grouped) throw chained(spec, at, left.text);
      at++;
      if (level.fixity === 'postfix') {
        left = node(level, text, [left]);
        call.left = exprText(left);
        note(T('后缀 {#0} 的左绑定力 {#1} 不小于 {#2}，归这一层：直接套在左边外面，得到 {#3}。', text, power.left, min, call.left));
        continue;
      }
      const next = careless ? power.left : power.right;
      call.waiting = text;
      note(T('{#0} 的左绑定力 {#1} 不小于 {#2}，归这一层：左边是 {#3}，右边交给 parse({#4})。', text, power.left, min, call.left, next));
      const right = parse(next);
      left = node(level, text, [left, right]);
      call.left = exprText(left);
      call.waiting = undefined;
      news = T('外面一层接过来，合成 {#0}。', call.left);
    }
    open.pop();
    return left;
  };
  const operand = (call: ClimbCall): ExprNode => {
    const token = tokens[at];
    if (isAtom(token)) {
      at++;
      call.left = token.text;
      note(T('parse({#0})：先读一个运算数 {#1}。', call.min, token.text));
      return atom(token);
    }
    if (token?.kind === '(') {
      at++;
      call.waiting = '(';
      note(T('parse({#0})：读到 (，里面从头开始，交给 parse(0)。', call.min));
      const inner = parse(0);
      if (tokens[at]?.kind !== ')') throw afterOperand(spec, at, true);
      at++;
      call.waiting = undefined;
      news = T('读到 )，括号里的 {#0} 是一个整体。', exprText(inner));
      return group(inner);
    }
    const level = roleOf(spec, at, 'before');
    if (!level) throw needOperand(spec, at);
    at++;
    call.waiting = token.text;
    note(T('parse({#0})：读到前缀 {#1}，它的右绑定力是 {#2}，后面的运算数交给 parse({#2})。', call.min, token.text, powers(level).right));
    const inner = parse(powers(level).right);
    call.waiting = undefined;
    const result = node(level, token.text, [inner]);
    news = T('外面一层接过来，合成 {#0}。', exprText(result));
    return result;
  };
  const run = finish(careless ? 'careless' : 'climb', () => {
    const tree = parse(0);
    if (at < tokens.length) throw afterOperand(spec, at, false);
    return tree;
  }, () => ({ calls, depth: deepest }));
  if (run.error) {
    at = run.error.position;
    note(run.error.message);
  }
  return { run, events };
}

// ---------- two stacks ----------

export interface StackEvent {
  position: number;
  operands: string[];
  operators: string[];
  message: string;
}
function parseStacks(spec: PrecSpec): { run: PrecRun; events: StackEvent[] } {
  const { tokens } = spec;
  const operands: ExprNode[] = [];
  const operators: { text: string; level?: PrecLevel }[] = [];
  const events: StackEvent[] = [];
  let at = 0;
  let deepest = 0;
  const note = (message: string) => {
    deepest = Math.max(deepest, operands.length + operators.length);
    events.push({ position: at, operands: operands.map((tree) => exprText(tree)), operators: operators.map((item) => item.text), message });
  };
  /** Pops operators while they hold on more strongly than the new one; undefined pops down to ( or the bottom. */
  const settle = (incoming?: PrecLevel) => {
    const built: string[] = [];
    for (let top = operators.at(-1); top?.level; top = operators.at(-1)) {
      if (incoming?.fixity === 'nonassoc' && top.level === incoming) throw chained(spec, at, top.text);
      if (incoming && powers(top.level).right <= powers(incoming).left) break;
      operators.pop();
      const children = operands.splice(top.level.fixity === 'prefix' ? -1 : -2);
      operands.push(node(top.level, top.text, children));
      built.push(exprText(operands.at(-1)!));
    }
    return built.length ? T('先算栈里的，弹出来合成 {#0}。', built.join(T('，再合成 '))) : '';
  };
  const run = finish('stacks', () => {
    let ready = false;
    while (at < tokens.length) {
      const token = tokens[at];
      if (!ready) {
        const level = roleOf(spec, at, 'before');
        if (isAtom(token)) {
          operands.push(atom(token));
          ready = true;
          at++;
          note(T('{#0} 是运算数，放进运算数栈。', token.text));
        } else if (token.kind === '(' || level) {
          operators.push({ text: token.text, level });
          at++;
          note(level ? T('前缀 {#0} 左边没有运算数，直接放进运算符栈。', token.text) : T('( 放进运算符栈，把里面和外面隔开。'));
        } else throw needOperand(spec, at);
        continue;
      }
      const level = roleOf(spec, at, 'after');
      if (level) {
        const popped = settle(level);
        at++;
        if (level.fixity === 'postfix') {
          operands.push(node(level, token.text, [operands.pop()!]));
          note(sentences([popped, T('后缀 {#0} 直接套在运算数栈顶外面，得到 {#1}。', token.text, exprText(operands.at(-1)!))]));
        } else {
          const under = operators.at(-1);
          operators.push({ text: token.text, level });
          ready = false;
          note(sentences([popped, under?.level && !popped && T('栈顶的 {#0} 没有它紧，留着不动。', under.text), T('{#0} 放进运算符栈，等右边的运算数。', token.text)]));
        }
      } else if (token.kind === ')') {
        const popped = settle();
        if (!operators.length) throw unopened(at);
        operators.pop();
        operands.push(group(operands.pop()!));
        at++;
        note(sentences([popped, T('碰到 )，弹掉配对的 (，括号里的 {#0} 是一个整体。', exprText(operands.at(-1)!))]));
      } else throw needOperator(spec, at);
    }
    if (!ready) throw needOperand(spec, at);
    const popped = settle();
    if (operators.length) throw unclosed(at);
    note(sentences([T('输入结束。'), popped, T('运算数栈里只剩一棵树：{#0}。', exprText(operands[0]))]));
    return operands[0];
  }, () => ({ calls: 1, depth: deepest }));
  if (run.error) {
    at = run.error.position;
    note(run.error.message);
  }
  return { run, events };
}

// ---------- the SLR(1) table with precedence declarations ----------

export type Decision = 'shift' | 'reduce' | 'error';
export interface PrecTable {
  /** The grammar and its declarations as one would write them for Bison. */
  bison: string;
  productions: number;
  states: number;
  conflicts: number;
  decisions: Record<Decision, number>;
  /**
   * What the table does when a rule of one level is complete and an operator of another level comes next. All
   * operators of a level decide alike, so each cell stands for all of them; `uniform` says that this was the case.
   */
  rows: { rules: string[]; cells: Decision[] }[];
  columns: string[][];
  uniform: boolean;
  shifts: number;
  reductions: number;
}
const ATOM = 'ATOM';
interface Rule {
  level?: PrecLevel;
  text: string;
  rhs: string[];
}
function buildTable(spec: PrecSpec) {
  // Terminals are numbered so that an operator called ATOM or e cannot clash with the grammar's own symbols.
  const texts = [...new Set(spec.levels.flatMap((level) => level.operators))];
  const terminal = (text: string) => `t${texts.indexOf(text)}`;
  const rules: Rule[] = spec.levels.flatMap((level) => level.operators.map((text) => ({
    level, text,
    rhs: level.fixity === 'prefix' ? [terminal(text), 'e'] : level.fixity === 'postfix' ? ['e', terminal(text)] : ['e', terminal(text), 'e'],
  })));
  rules.push({ text: '( )', rhs: ['(', 'e', ')'] }, { text: ATOM, rhs: [ATOM] });
  const grammar = {
    productions: rules.map((rule, id) => ({ id, lhs: 'e', rhs: rule.rhs })), nonterminals: ['e'],
    terminals: [...texts.map(terminal), '(', ')', ATOM], start: 'e',
  };
  const grammarSpec: GrammarSpec = { grammar, input: [], inputText: '' };
  const { follow } = computeFollow(grammar, computeFirst(grammar).first);
  const { productions, states } = buildItemSets(grammarSpec);
  const { action, goto, conflicts } = buildLrTable(productions, states, grammar.terminals, Object.fromEntries([...follow].map(([name, set]) => [name, [...set]])));
  return { texts, terminal, rules, action, goto, conflicts, states };
}
function parseTable(spec: PrecSpec): { run: PrecRun; table: PrecTable } {
  const { texts, terminal, rules, action, goto, conflicts, states } = buildTable(spec);
  const after = (text: string) => spec.levels.find((level) => level.fixity !== 'prefix' && level.operators.includes(text));
  // Bison compares the precedence of the complete rule with that of the token; equal ones go by associativity.
  const decisions: Record<Decision, number> = { shift: 0, reduce: 0, error: 0 };
  const settled = new Map<string, Decision>();
  const cells: Record<string, LrAction | undefined>[] = action.map((row) => Object.fromEntries(Object.entries(row).map(([t, list]) => [t, list[0]])));
  for (const conflict of conflicts) {
    const reduce = conflict.actions.find((item) => item.kind === 'reduce') as Extract<LrAction, { kind: 'reduce' }>;
    const rule = rules[reduce.production - 1];
    const text = texts[Number(conflict.terminal.slice(1))];
    const [mine, theirs] = [rule.level!, after(text)!];
    const decision: Decision = mine === theirs ? (mine.fixity === 'left' ? 'reduce' : mine.fixity === 'right' ? 'shift' : 'error') : mine.id > theirs.id ? 'reduce' : 'shift';
    decisions[decision]++;
    settled.set(`${reduce.production - 1} ${text}`, decision);
    cells[conflict.state][conflict.terminal] = decision === 'error' ? undefined : conflict.actions.find((item) => item.kind === decision);
  }
  const followers = spec.levels.filter((level) => level.fixity !== 'prefix');
  const grid = spec.levels.filter((level) => level.fixity !== 'postfix').map((level) => {
    const mine = rules.flatMap((rule, index) => (rule.level === level ? [index] : []));
    return {
      rules: level.operators.map((text) => (level.fixity === 'prefix' ? `${text} e` : `e ${text} e`)),
      choices: followers.map((next) => [...new Set(mine.flatMap((index) => next.operators.map((text) => settled.get(`${index} ${text}`)!)))]),
    };
  });
  const table: PrecTable = {
    bison: bisonText(spec), productions: rules.length, states: states.length, conflicts: conflicts.length, decisions,
    columns: followers.map((level) => level.operators),
    rows: grid.map((row) => ({ rules: row.rules, cells: row.choices.map((choice) => choice[0]) })),
    uniform: grid.every((row) => row.choices.every((choice) => choice.length === 1 && choice[0])),
    shifts: 0, reductions: 0,
  };
  let deepest = 1;
  const run = finish('table', () => {
    /** complete: an operand ends here, so an operator may follow. */
    const stack: { state: number; tree?: ExprNode; token?: PrecToken; complete?: boolean }[] = [{ state: 0 }];
    for (let at = 0; ; ) {
      const token = spec.tokens[at];
      const lookahead = !token ? END : token.kind === 'operator' ? terminal(token.text) : isAtom(token) ? ATOM : token.text;
      const act = cells[stack.at(-1)!.state][lookahead];
      if (!act) throw tableError(at);
      if (act.kind === 'accept') return stack[1].tree!;
      if (act.kind === 'shift') {
        const complete = isAtom(token) || token.kind === ')' || (stack.at(-1)!.complete && after(token.text)?.fixity === 'postfix');
        stack.push({ state: act.target, token, complete });
        table.shifts++;
        at++;
      } else {
        const rule = rules[act.production - 1];
        const parts = stack.splice(-rule.rhs.length);
        const trees = parts.flatMap((part) => part.tree ?? []);
        const tree = rule.level ? node(rule.level, rule.text, trees) : trees.length ? group(trees[0]) : atom(parts[0].token!);
        stack.push({ state: goto[stack.at(-1)!.state].e, tree, complete: true });
        table.reductions++;
      }
      deepest = Math.max(deepest, stack.length - 1);
    }
    function tableError(at: number) {
      if (!stack.at(-1)!.complete) return needOperand(spec, at);
      const level = roleOf(spec, at, 'after');
      if (level?.fixity === 'nonassoc') return chained(spec, at, stack.at(-2)!.token!.text);
      return afterOperand(spec, at, stack.some((entry) => entry.token?.kind === '('));
    }
  }, () => ({ calls: 1, depth: deepest }));
  return { run, table };
}
function bisonText(spec: PrecSpec) {
  const quote = (text: string) => (text.length === 1 ? `'${text}'` : `"${text}"`);
  const declared = spec.levels.map((level) => (level.fixity === 'prefix' ? `%precedence PREFIX${level.id}`
    : `%${level.fixity === 'postfix' ? 'precedence' : level.fixity} ${level.operators.map(quote).join(' ')}`));
  const rules = spec.levels.flatMap((level) => level.operators.map((text) => (level.fixity === 'prefix' ? `${quote(text)} e %prec PREFIX${level.id}`
    : level.fixity === 'postfix' ? `e ${quote(text)}` : `e ${quote(text)} e`)));
  return [`%token ${ATOM}`, ...declared, '%%', `e: ${[...rules, "'(' e ')'", ATOM].join('\n | ')}`, ' ;'].join('\n');
}

// ---------- the replay ----------

export type PrecFrameKind = 'tokens' | 'layers' | 'power' | 'climb' | 'stacks' | 'table' | 'careless' | 'complete';
export interface PrecFrame {
  kind: PrecFrameKind;
  message: string;
  /** Index into the events of climbing or of the two stacks. */
  event?: number;
}
export interface PrecAnalysis {
  spec: PrecSpec;
  readings: Readings;
  layers: LayerRule[];
  climb: ClimbEvent[];
  stacks: StackEvent[];
  table: PrecTable;
  runs: PrecRun[];
  frames: PrecFrame[];
}
export type PrecOutcome = { ok: true; analysis: PrecAnalysis } | { ok: false; issue: GrammarIssue };

const resultText = (run: PrecRun) => (run.tree ? T('得到 {#0}。', exprText(run.tree)) : T('停在第 {#0} 个 Token：{#1}', run.error!.position + 1, run.error!.message));

function framesOf(analysis: Omit<PrecAnalysis, 'frames'>): PrecFrame[] {
  const { spec, readings: found, table } = analysis;
  const run = (id: PrecVersionId) => analysis.runs.find((item) => item.id === id)!;
  const [layers, climb, careless] = [run('layers'), run('climb'), run('careless')];
  const frames: PrecFrame[] = [];
  const trees = found.many ? T('一万亿种以上') : T('{#0} 种', found.count);
  frames.push({
    kind: 'tokens',
    message: sentences([
      T('表达式有 {#0} 个 Token，运算符表有 {#1} 级，越往下越紧。', spec.tokens.length, spec.levels.length),
      !found.count ? T('怎么加括号都读不通，这段输入本身有语法错误。')
        : found.count === 1 ? T('不看优先级，它也只有一种读法。')
        : T('不看优先级和结合性，它的读法，也就是加括号的办法，有 {#0}。', trees),
      found.count > 1 && found.following === 1 && T('符合表的只有一种。'),
      found.count > 0 && found.following === 0 && T('没有一种符合表：nonassoc 的运算符连着用了。'),
    ]),
  });
  frames.push({
    kind: 'layers',
    message: sentences([
      T('教科书的办法是把优先级写进文法：一级一个非终结符，一个非终结符一个函数，一共 {#0} 个函数。', analysis.layers.length),
      T('读一个运算数，要从当前这一级一路调到最里面，这段输入一共调用 {#0} 次。', layers.calls),
      resultText(layers),
    ]),
  });
  frames.push({
    kind: 'power',
    message: T('换个办法：不写进文法，给每个运算符两个数，表示它抓住左边和右边的运算数有多紧，叫绑定力。第 k 级用 2k − 1 和 2k，左结合的大数在右边，右结合的大数在左边。只写一个函数 parse(min)：左绑定力不小于 min 的运算符，才归这一层。'),
  });
  const replay = (kind: 'climb' | 'stacks', events: { message: string }[]) => {
    const kept = Math.min(events.length, PREC_LIMITS.trace);
    for (let event = 0; event < kept; event++)
      frames.push({
        kind, event,
        message: sentences([events[event].message, event === kept - 1 && kept < events.length && T('后面还有 {#0} 步没有放进回放，解析本身已经做完。', events.length - kept)]),
      });
  };
  replay('climb', analysis.climb);
  replay('stacks', analysis.stacks);
  frames.push({
    kind: 'table',
    message: sentences([
      T('yacc 和 Bison 又换一个办法：文法照有歧义的写，只有 {#0} 条产生式，SLR(1) 表里有 {#1} 处移进/规约冲突。', table.productions, table.conflicts),
      table.conflicts > 0 && T('拿已经完整的产生式和下一个 Token 比优先级，同级再看结合性：{#0} 处规约，{#1} 处移进，{#2} 处报错。', table.decisions.reduce, table.decisions.shift, table.decisions.error),
      T('解析这段输入移进 {#0} 次、规约 {#1} 次。', table.shifts, table.reductions),
      resultText(run('table')),
    ]),
  });
  frames.push({
    kind: 'careless',
    message: sentences([
      T('这一版故意写错：右边用左绑定力去读，而不是右绑定力，同级的运算符也被右边收走。'),
      resultText(careless),
      careless.tree && climb.tree && exprText(careless.tree) === exprText(climb.tree) && T('这一次碰巧对了：没有左结合的同级运算符连着用。'),
      careless.outcome === 'breaks' && T('这棵树不符合表。'),
    ]),
  });
  const agree = (['climb', 'stacks', 'table'] as const).map(run);
  frames.push({
    kind: 'complete',
    message: sentences([
      climb.tree
        ? T('绑定力、两个栈和 SLR(1) 表得到同一棵树：{#0}。它符合运算符表。', exprText(climb.tree))
        : T('绑定力、两个栈和 SLR(1) 表都停在第 {#0} 个 Token。', climb.error!.position + 1),
      layers.outcome === 'stopped' && climb.tree && T('一级一个函数的分层文法更严，不收这段输入。'),
      careless.outcome === 'breaks' && T('故意写错的一版得到的是另一棵树：{#0}。', exprText(careless.tree!)),
      agree.some((item) => item.outcome === 'breaks') && T('有版本与定义不符。'),
    ]),
  });
  return frames;
}

export function analyzePrecedence(source: string): PrecOutcome {
  try {
    const spec = parsePrecSpec(source);
    const layered = parseLayers(spec);
    const climbing = parseClimbing(spec, false);
    const stacked = parseStacks(spec);
    const tabled = parseTable(spec);
    const analysis = {
      spec, readings: readings(spec), layers: layered.layers, climb: climbing.events, stacks: stacked.events, table: tabled.table,
      runs: [layered.run, climbing.run, stacked.run, tabled.run, parseClimbing(spec, true).run],
    };
    return { ok: true, analysis: { ...analysis, frames: framesOf(analysis) } };
  } catch (error) {
    if (error instanceof GrammarError) return { ok: false, issue: error.issue };
    throw error;
  }
}
