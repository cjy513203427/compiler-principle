import { sentences, T } from '../i18n';
import { CompileError } from './model';

/*
 * Lab 51: SLP vectorization (lecture 07, “思路4：化零为整，向量计算”: superword-level parallelism packs
 * several variables of one basic block into a vector, no loop needed). A straight-line array dialect is
 * lowered into scalar instructions in SSA form. Seeds are stores to adjacent elements of one array;
 * from each group of W stores a tree is built bottom-up along the use-def chains, as LLVM's SLP
 * vectorizer does: lanes that do the same thing become one vector instruction, adjacent loads one
 * vector load, and anything else is gathered lane by lane. Every bundle must be schedulable: putting
 * its members at one point must not close a cycle in the dependence graph. A cost model counts the
 * instructions a tree saves and the ones gathering and extracting add; only trees that save something
 * are vectorized. The same program runs six ways, each version generating real code for a small SIMD
 * machine and running it against the scalar execution.
 */

export interface SlpConfig {
  width: number;
}
export const SLP_WIDTHS = [2, 4, 8];
export const SLP_DEFAULTS: SlpConfig = { width: 4 };
export const SLP_LIMITS = {
  arrays: 8,
  length: 64, // elements of one array
  cells: 256, // elements of all arrays
  scalars: 16,
  statements: 40,
  nodes: 24, // numbers, names and operators in one expression
};

export type SlpOperator = '+' | '-' | '*';
type InitOperator = SlpOperator | '%';
export type InitExpr =
  | { kind: 'num'; value: number }
  | { kind: 'index' }
  | { kind: 'binary'; op: InitOperator; left: InitExpr; right: InitExpr };
export type SlpExpr =
  | { kind: 'num'; value: number }
  | { kind: 'scalar'; name: string }
  | { kind: 'load'; array: string; index: number }
  | { kind: 'binary'; op: SlpOperator; left: SlpExpr; right: SlpExpr };

export interface SlpArray {
  name: string;
  length: number;
  init: InitExpr;
  line: number;
}
interface StatementBase {
  line: number;
  start: number;
  end: number;
  text: string;
}
export type SlpStatement = StatementBase &
  (
    | { kind: 'store'; array: string; index: number; value: SlpExpr }
    | { kind: 'assign'; name: string; declare: boolean; value: SlpExpr }
    | { kind: 'print'; value: SlpExpr }
  );
type StatementBody = SlpStatement extends infer S ? (S extends SlpStatement ? Omit<S, keyof StatementBase> : never) : never;
export interface SlpProgram {
  arrays: SlpArray[];
  statements: SlpStatement[];
}

/* --------------------------------------------------------------- errors and settings */

const fail = (start: number, end: number, message: string): never => {
  throw new CompileError({ stage: 'slp', message, start, end });
};

export function parseSlpConfig(source: string): { config: SlpConfig; line?: number } {
  const config = { ...SLP_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*simd\b(.*)$/);
    if (!match) return;
    const stop = (message: string) => fail(start, start + raw.length, message);
    if (found !== undefined) stop(T('向量的设置只能写一行 // simd …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([a-z]+)=(\d{1,6})$/);
      if (!pair || pair[1] !== 'width') stop(T('向量的设置写成 // simd width=4，看不懂「{#0}」。', item));
      if (seen.has(pair![1])) stop(T('{#0} 写了两次。', pair![1]));
      seen.add(pair![1]);
      const value = Number(pair![2]);
      if (!SLP_WIDTHS.includes(value)) stop(T('width 只能是 {#0}。', SLP_WIDTHS.join(' / ')));
      config.width = value;
    }
  });
  return { config, line: found };
}

/* --------------------------------------------------------------- parsing */

interface Token {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
  start: number;
  end: number;
}
const SYMBOLS = ['[', ']', '(', ')', ';', '=', '+', '-', '*', '%'];
const MAX_INT = 2147483647;
const KEYWORDS = ['int', 'print'];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const ch = source[at];
    if (/\s/.test(ch)) {
      at++;
      continue;
    }
    if (source.startsWith('//', at)) {
      while (at < source.length && source[at] !== '\n') at++;
      continue;
    }
    const word = /^[A-Za-z_]\w*/.exec(source.slice(at, at + 64));
    if (word) {
      tokens.push({ kind: 'name', text: word[0], start: at, end: at + word[0].length });
      at += word[0].length;
      continue;
    }
    const digits = /^\d+/.exec(source.slice(at, at + 32));
    if (digits) {
      const end = at + digits[0].length;
      if (/[A-Za-z_]/.test(source[end] ?? '')) fail(at, end + 1, T('数字后面不能紧跟字母。'));
      if (digits[0].length > 10 || Number(digits[0]) > MAX_INT) fail(at, end, T('整数不能超过 {#0}。', MAX_INT));
      tokens.push({ kind: 'number', text: digits[0], start: at, end });
      at = end;
      continue;
    }
    const symbol = SYMBOLS.find((s) => source.startsWith(s, at));
    if (!symbol) fail(at, at + 1, T('看不懂字符「{#0}」。', ch));
    tokens.push({ kind: 'symbol', text: symbol!, start: at, end: at + symbol!.length });
    at += symbol!.length;
  }
  tokens.push({ kind: 'eof', text: '', start: source.length, end: source.length });
  return tokens;
}

const lineAt = (source: string, offset: number) => source.slice(0, offset).split('\n').length;

export function parseSlpProgram(source: string): SlpProgram {
  const tokens = tokenize(source);
  let at = 0;
  const peek = () => tokens[at];
  const next = () => tokens[at++];
  const is = (text: string) => peek().kind !== 'eof' && peek().kind !== 'number' && peek().text === text;
  const accept = (text: string) => (is(text) ? next() : undefined);
  const expect = (text: string, message: string) => accept(text) ?? fail(peek().start, peek().end, message);
  const expectName = (message: string) => (peek().kind === 'name' ? next() : fail(peek().start, peek().end, message));
  const expectNumber = (message: string) => (peek().kind === 'number' ? Number(next().text) : fail(peek().start, peek().end, message));
  const program: SlpProgram = { arrays: [], statements: [] };
  const arrays = new Map<string, SlpArray>();
  const scalars = new Set<string>();
  let cells = 0;

  const fresh = (token: Token) => {
    if (KEYWORDS.includes(token.text)) fail(token.start, token.end, T('{#0} 是关键字，不能当名字。', token.text));
    if (arrays.has(token.text) || scalars.has(token.text)) fail(token.start, token.end, T('{#0} 已经声明过了。', token.text));
  };

  const counter = () => {
    let nodes = 0;
    return (token: Token) => {
      if (++nodes > SLP_LIMITS.nodes) fail(token.start, token.end, T('一个表达式最多 {#0} 个数字、名字和运算符。', SLP_LIMITS.nodes));
    };
  };

  /** The initial contents of an array: integers, the index i and + - * %. */
  const parseInit = (): InitExpr => {
    const count = counter();
    const primary = (): InitExpr => {
      const token = peek();
      count(token);
      if (token.kind === 'number') {
        next();
        return { kind: 'num', value: Number(token.text) };
      }
      if (accept('(')) {
        const inner = sum();
        expect(')', T('这里少了右括号 )。'));
        return inner;
      }
      if (accept('-')) return { kind: 'binary', op: '-', left: { kind: 'num', value: 0 }, right: primary() };
      if (token.kind !== 'name') return fail(token.start, token.end, T('这里应该是数字、名字或左括号。'));
      next();
      if (token.text !== 'i') fail(token.start, token.end, T('数组的初值只能用下标 i、整数和 + - * %。'));
      return { kind: 'index' };
    };
    const product = (): InitExpr => {
      let left = primary();
      while (is('*') || is('%')) {
        const op = next();
        count(op);
        const right = primary();
        if (op.text === '%' && !(right.kind === 'num' && right.value > 0)) fail(op.start, tokens[at - 1].end, T('% 右边只能是正整数。'));
        left = { kind: 'binary', op: op.text as InitOperator, left, right };
      }
      return left;
    };
    const sum = (): InitExpr => {
      let left = product();
      while (is('+') || is('-')) {
        const op = next();
        count(op);
        left = { kind: 'binary', op: op.text as InitOperator, left, right: product() };
      }
      return left;
    };
    return sum();
  };

  const parseIndex = (array: SlpArray, name: Token) => {
    expect('[', T('这里少了 [。'));
    const token = peek();
    const index = expectNumber(T('下标只能写整数，例如 {#0}[2]。', array.name));
    expect(']', T('这里少了 ]。'));
    if (index >= array.length) fail(name.start, tokens[at - 1].end, T('{#0} 只有 {#1} 个元素，下标 {#2} 越界了。', array.name, array.length, index));
    return { index, token };
  };

  /** A statement's expression: integers, scalars, array elements with an integer index, + - *. */
  const parseExpr = (): SlpExpr => {
    const count = counter();
    const primary = (): SlpExpr => {
      const token = peek();
      count(token);
      if (token.kind === 'number') {
        next();
        return { kind: 'num', value: Number(token.text) };
      }
      if (accept('(')) {
        const inner = sum();
        expect(')', T('这里少了右括号 )。'));
        return inner;
      }
      if (accept('-')) {
        const operand = primary();
        if (operand.kind === 'num') return { kind: 'num', value: -operand.value | 0 };
        return { kind: 'binary', op: '-', left: { kind: 'num', value: 0 }, right: operand };
      }
      if (token.kind !== 'name') return fail(token.start, token.end, T('这里应该是数字、名字或左括号。'));
      next();
      const array = arrays.get(token.text);
      if (array) {
        if (!is('[')) fail(token.start, token.end, T('{#0} 是数组，要写成 {#0}[下标]。', token.text));
        return { kind: 'load', array: array.name, index: parseIndex(array, token).index };
      }
      if (!scalars.has(token.text)) return fail(token.start, token.end, T('{#0} 还没有声明。', token.text));
      if (is('[')) fail(token.start, peek().end, T('{#0} 是标量，不能写下标。', token.text));
      return { kind: 'scalar', name: token.text };
    };
    const product = (): SlpExpr => {
      let left = primary();
      while (is('*') || is('%')) {
        const op = next();
        if (op.text === '%') fail(op.start, op.end, T('这一页的语句只能用 + - *。'));
        count(op);
        left = { kind: 'binary', op: '*', left, right: primary() };
      }
      return left;
    };
    const sum = (): SlpExpr => {
      let left = product();
      while (is('+') || is('-')) {
        const op = next();
        count(op);
        left = { kind: 'binary', op: op.text as SlpOperator, left, right: product() };
      }
      return left;
    };
    return sum();
  };

  const finish = (first: Token, statement: StatementBody) => {
    const semicolon = expect(';', T('这里少了分号 ;。'));
    if (program.statements.length >= SLP_LIMITS.statements) fail(first.start, semicolon.end, T('最多 {#0} 条语句。', SLP_LIMITS.statements));
    program.statements.push({
      ...statement,
      line: lineAt(source, first.start),
      start: first.start,
      end: semicolon.end,
      text: source.slice(first.start, semicolon.end).replace(/\s+/g, ' '),
    } as SlpStatement);
  };

  while (peek().kind !== 'eof') {
    const first = peek();
    if (accept('int')) {
      const name = expectName(T('int 后面要写名字。'));
      fresh(name);
      if (accept('[')) {
        if (program.statements.length) fail(first.start, name.end, T('数组要声明在所有语句前面。'));
        const lengthToken = peek();
        const length = expectNumber(T('数组长度要写整数，例如 int a[16];'));
        if (length < 1 || length > SLP_LIMITS.length) fail(lengthToken.start, lengthToken.end, T('数组长度要在 1–{#0} 之间。', SLP_LIMITS.length));
        expect(']', T('这里少了 ]。'));
        const init: InitExpr = accept('=') ? parseInit() : { kind: 'num', value: 0 };
        expect(';', T('这里少了分号 ;。'));
        cells += length;
        if (cells > SLP_LIMITS.cells) fail(name.start, name.end, T('所有数组加起来最多 {#0} 个元素。', SLP_LIMITS.cells));
        if (program.arrays.length >= SLP_LIMITS.arrays) fail(name.start, name.end, T('最多声明 {#0} 个数组。', SLP_LIMITS.arrays));
        const array: SlpArray = { name: name.text, length, init, line: lineAt(source, first.start) };
        arrays.set(name.text, array);
        program.arrays.push(array);
        continue;
      }
      expect('=', T('标量要写初值，例如 int t = b[0] + 1;'));
      const value = parseExpr();
      if (scalars.size >= SLP_LIMITS.scalars) fail(name.start, name.end, T('标量最多 {#0} 个。', SLP_LIMITS.scalars));
      scalars.add(name.text);
      finish(first, { kind: 'assign', name: name.text, declare: true, value });
      continue;
    }
    if (accept('print')) {
      expect('(', T('print 要写成 print(表达式);'));
      const value = parseExpr();
      expect(')', T('这里少了右括号 )。'));
      finish(first, { kind: 'print', value });
      continue;
    }
    const name = expectName(T('这里应该是声明（int …）、赋值或 print。'));
    const array = arrays.get(name.text);
    if (array) {
      if (!is('[')) fail(name.start, name.end, T('{#0} 是数组，要写成 {#0}[下标]。', name.text));
      const { index } = parseIndex(array, name);
      expect('=', T('这里应该是 =。'));
      finish(first, { kind: 'store', array: array.name, index, value: parseExpr() });
      continue;
    }
    if (!scalars.has(name.text)) fail(name.start, name.end, T('{#0} 还没有声明。', name.text));
    if (is('[')) fail(name.start, peek().end, T('{#0} 是标量，不能写下标。', name.text));
    expect('=', T('这里应该是 =。'));
    finish(first, { kind: 'assign', name: name.text, declare: false, value: parseExpr() });
  }
  if (!program.statements.length) fail(source.length, source.length, T('至少写一条语句，例如 a[0] = b[0] + 1;'));
  return program;
}

/* --------------------------------------------------------------- arithmetic */

export function slpApply(op: SlpOperator | InitOperator, left: number, right: number): number {
  switch (op) {
    case '+':
      return (left + right) | 0;
    case '-':
      return (left - right) | 0;
    case '*':
      return Math.imul(left, right);
    case '%':
      return (left % right) | 0;
  }
}

function initValue(expr: InitExpr, index: number): number {
  switch (expr.kind) {
    case 'num':
      return expr.value;
    case 'index':
      return index;
    case 'binary':
      return slpApply(expr.op, initValue(expr.left, index), initValue(expr.right, index));
  }
}

export type SlpMemory = Record<string, number[]>;
export function initialSlpMemory(program: SlpProgram): SlpMemory {
  return Object.fromEntries(program.arrays.map((a) => [a.name, Array.from({ length: a.length }, (_, i) => initValue(a.init, i))]));
}

/** The reference: run the statements one by one, straight from the syntax tree. */
export function interpretSlp(program: SlpProgram): { output: number[]; memory: SlpMemory } {
  const memory = initialSlpMemory(program);
  const scalars = new Map<string, number>();
  const output: number[] = [];
  const evaluate = (e: SlpExpr): number => {
    switch (e.kind) {
      case 'num':
        return e.value;
      case 'scalar':
        return scalars.get(e.name)!;
      case 'load':
        return memory[e.array][e.index];
      case 'binary': {
        const left = evaluate(e.left);
        return slpApply(e.op, left, evaluate(e.right));
      }
    }
  };
  for (const s of program.statements) {
    if (s.kind === 'store') memory[s.array][s.index] = evaluate(s.value);
    else if (s.kind === 'assign') scalars.set(s.name, evaluate(s.value));
    else output.push(evaluate(s.value));
  }
  return { output, memory };
}

/* --------------------------------------------------------------- lowering to SSA */

export type SlpValue =
  | { id: number; kind: 'const'; value: number }
  | { id: number; kind: 'load'; array: string; index: number; stmt: number; line: number; order: number; name?: string }
  | { id: number; kind: 'op'; op: SlpOperator; args: [number, number]; stmt: number; line: number; order: number; name?: string }
  | { id: number; kind: 'store'; array: string; index: number; arg: number; stmt: number; line: number; order: number }
  | { id: number; kind: 'print'; arg: number; stmt: number; line: number; order: number };
export type SlpInstruction = Exclude<SlpValue, { kind: 'const' }>;

export interface Lowered {
  values: SlpValue[];
  /** Instructions in program order. */
  instructions: number[];
  /** Instructions of each statement. */
  byStatement: number[][];
  users: number[][];
}

export function lowerSlp(program: SlpProgram): Lowered {
  const values: SlpValue[] = [];
  const instructions: number[] = [];
  const consts = new Map<number, number>();
  const scalars = new Map<string, number>();
  const assigned = new Map<string, number>();
  const byStatement: number[][] = [];
  const constant = (value: number) => {
    let id = consts.get(value);
    if (id === undefined) {
      id = values.length;
      values.push({ id, kind: 'const', value });
      consts.set(value, id);
    }
    return id;
  };
  program.statements.forEach((s, stmt) => {
    const mine: number[] = [];
    const add = (value: SlpInstruction) => {
      values.push(value);
      instructions.push(value.id);
      mine.push(value.id);
      return value.id;
    };
    const lower = (e: SlpExpr): number => {
      switch (e.kind) {
        case 'num':
          return constant(e.value);
        case 'scalar':
          return scalars.get(e.name)!;
        case 'load':
          return add({ id: values.length, kind: 'load', array: e.array, index: e.index, stmt, line: s.line, order: instructions.length });
        case 'binary': {
          const left = lower(e.left);
          const right = lower(e.right);
          return add({ id: values.length, kind: 'op', op: e.op, args: [left, right], stmt, line: s.line, order: instructions.length });
        }
      }
    };
    if (s.kind === 'store') {
      const arg = lower(s.value);
      add({ id: values.length, kind: 'store', array: s.array, index: s.index, arg, stmt, line: s.line, order: instructions.length });
    } else if (s.kind === 'print') {
      const arg = lower(s.value);
      add({ id: values.length, kind: 'print', arg, stmt, line: s.line, order: instructions.length });
    } else {
      const value = lower(s.value);
      scalars.set(s.name, value);
      assigned.set(s.name, (assigned.get(s.name) ?? 0) + 1);
      const v = values[value];
      if ((v.kind === 'op' || v.kind === 'load') && v.stmt === stmt && v.name === undefined) v.name = s.name;
    }
    byStatement.push(mine);
  });
  // A name assigned more than once is told apart by its line.
  for (const v of values) if ((v.kind === 'op' || v.kind === 'load') && v.name && assigned.get(v.name)! > 1) v.name = T('{#0}（第 {#1} 行）', v.name, v.line);
  const users: number[][] = values.map(() => []);
  for (const v of values) {
    const args = v.kind === 'op' ? v.args : v.kind === 'store' || v.kind === 'print' ? [v.arg] : [];
    for (const arg of new Set(args)) if (values[arg].kind !== 'const') users[arg].push(v.id);
  }
  return { values, instructions, byStatement, users };
}

const PRECEDENCE: Record<SlpOperator, number> = { '+': 1, '-': 1, '*': 2 };
const element = (array: string, index: number) => `${array}[${index}]`;
export const rangeText = (array: string, first: number, width: number) => `${array}[${first} .. ${first + width - 1}]`;

/** How a value reads in the source: a number, an element, a scalar's name or a short expression. */
export function valueLabel(lowered: Lowered, id: number, parent = 0, right = false): string {
  const v = lowered.values[id];
  switch (v.kind) {
    case 'const':
      return v.value < 0 && parent ? `(${v.value})` : String(v.value);
    case 'load':
      return v.name && parent ? v.name : element(v.array, v.index);
    case 'store':
      return element(v.array, v.index);
    case 'print':
      return 'print';
    case 'op': {
      if (v.name && parent) return v.name;
      const own = PRECEDENCE[v.op];
      const text = `${valueLabel(lowered, v.args[0], own)} ${v.op} ${valueLabel(lowered, v.args[1], own, true)}`;
      return own < parent || (right && own === parent) ? `(${text})` : text;
    }
  }
}

/** A lane in a tree: a value assigned to a scalar shows the scalar's name. */
export const laneLabel = (lowered: Lowered, id: number) => {
  const v = lowered.values[id];
  return (v.kind === 'op' || v.kind === 'load') && v.name ? v.name : valueLabel(lowered, id);
};

export function instructionText(lowered: Lowered, id: number): string {
  const v = lowered.values[id];
  switch (v.kind) {
    case 'load':
      return T('第 {#0} 行读 {#1}', v.line, element(v.array, v.index));
    case 'store':
      return T('第 {#0} 行写 {#1}', v.line, element(v.array, v.index));
    case 'op':
      return T('第 {#0} 行的 {#1}', v.line, valueLabel(lowered, id));
    case 'print':
      return T('第 {#0} 行的 print', v.line);
    case 'const':
      return String(v.value);
  }
}

/* --------------------------------------------------------------- dependences */

export type SlpDepKind = 'data' | 'flow' | 'anti' | 'output' | 'print';
export interface SlpDep {
  from: number;
  to: number;
  kind: SlpDepKind;
}

export function slpDependences(lowered: Lowered): SlpDep[] {
  const deps: SlpDep[] = [];
  const { values, instructions } = lowered;
  for (const id of instructions) for (const user of lowered.users[id]) deps.push({ from: id, to: user, kind: 'data' });
  const memory = instructions.filter((id) => values[id].kind === 'load' || values[id].kind === 'store');
  memory.forEach((a, i) => {
    const x = values[a] as Extract<SlpValue, { kind: 'load' | 'store' }>;
    for (const b of memory.slice(i + 1)) {
      const y = values[b] as Extract<SlpValue, { kind: 'load' | 'store' }>;
      if (x.array !== y.array || x.index !== y.index) continue;
      if (x.kind === 'load' && y.kind === 'load') continue;
      deps.push({ from: a, to: b, kind: x.kind === 'store' ? (y.kind === 'store' ? 'output' : 'flow') : 'anti' });
    }
  });
  const prints = instructions.filter((id) => values[id].kind === 'print');
  for (let i = 1; i < prints.length; i++) deps.push({ from: prints[i - 1], to: prints[i], kind: 'print' });
  return deps;
}

/* --------------------------------------------------------------- seeds */

export interface StoreChain {
  array: string;
  first: number;
  /** Store instructions, one per element, by element. */
  stores: number[];
}

export function storeChains(lowered: Lowered): { chains: StoreChain[]; repeated: string[] } {
  const { values, instructions } = lowered;
  const stores = instructions.map((id) => values[id]).filter((v): v is Extract<SlpValue, { kind: 'store' }> => v.kind === 'store');
  const count = new Map<string, number>();
  for (const s of stores) count.set(element(s.array, s.index), (count.get(element(s.array, s.index)) ?? 0) + 1);
  const repeated = [...count].filter(([, n]) => n > 1).map(([key]) => key);
  const once = stores.filter((s) => count.get(element(s.array, s.index)) === 1);
  const chains: StoreChain[] = [];
  const arrays = [...new Set(once.map((s) => s.array))];
  for (const array of arrays) {
    const mine = once.filter((s) => s.array === array).sort((a, b) => a.index - b.index);
    let run: typeof mine = [];
    const flush = () => {
      if (run.length >= 2) chains.push({ array, first: run[0].index, stores: run.map((s) => s.id) });
      run = [];
    };
    for (const s of mine) {
      if (run.length && s.index !== run[run.length - 1].index + 1) flush();
      run.push(s);
    }
    flush();
  }
  const firstOrder = (chain: StoreChain) => Math.min(...chain.stores.map((id) => (values[id] as SlpInstruction).order));
  chains.sort((a, b) => firstOrder(a) - firstOrder(b));
  return { chains, repeated };
}

/* --------------------------------------------------------------- versions */

export type SlpVersion = 'scalar' | 'whole' | 'narrow' | 'reorder' | 'nocost' | 'nomem';
export const SLP_VERSIONS: SlpVersion[] = ['scalar', 'whole', 'narrow', 'reorder', 'nocost', 'nomem'];
export const CORRECT_SLP_VERSIONS: SlpVersion[] = ['scalar', 'whole', 'narrow', 'reorder', 'nocost'];
export const isWrongSlpVersion = (version: SlpVersion) => !CORRECT_SLP_VERSIONS.includes(version);

export interface SlpOptions {
  /** Try W, then W / 2, … down to 2; otherwise only W. */
  halve: boolean;
  /** Swap the operands of + and * so that the lanes line up. */
  reorder: boolean;
  /** Vectorize a tree only when it saves instructions. */
  cost: boolean;
  /** Respect reads and writes of the same element when packing (wrong when false). */
  memory: boolean;
}
const OPTIONS: Record<Exclude<SlpVersion, 'scalar'>, SlpOptions> = {
  whole: { halve: false, reorder: false, cost: true, memory: true },
  narrow: { halve: true, reorder: false, cost: true, memory: true },
  reorder: { halve: true, reorder: true, cost: true, memory: true },
  nocost: { halve: true, reorder: true, cost: false, memory: true },
  nomem: { halve: true, reorder: true, cost: true, memory: false },
};
export const slpVersionOptions = (version: Exclude<SlpVersion, 'scalar'>) => OPTIONS[version];

export function slpVersionName(version: SlpVersion) {
  switch (version) {
    case 'scalar':
      return T('只用标量');
    case 'whole':
      return T('只试整组');
    case 'narrow':
      return T('也试更窄的组');
    case 'reorder':
      return T('再调换操作数');
    case 'nocost':
      return T('不看代价');
    case 'nomem':
      return T('不检查内存依赖');
  }
}

/* --------------------------------------------------------------- trees */

export type NodeKind = 'store' | 'load' | 'op' | 'splat' | 'const' | 'gather' | 'reuse';
/**
 * A chain of dependences from one member of a bundle back to another. `joined` lists the positions i
 * where ids[i] and ids[i + 1] are not linked by a dependence but already run as one vector instruction.
 */
export interface DepPath {
  ids: number[];
  joined: number[];
}
export type GatherWhy =
  | { kind: 'kinds' }
  | { kind: 'ops'; ops: SlpOperator[] }
  | { kind: 'arrays' }
  | { kind: 'gap' }
  | { kind: 'used'; value: number; earlier: boolean }
  | { kind: 'repeat' }
  | { kind: 'cycle'; path: DepPath };

export interface TreeNode {
  id: number;
  depth: number;
  parent: number;
  /** Which operand of the parent this node supplies. */
  operand: number;
  kind: NodeKind;
  lanes: number[];
  op?: SlpOperator;
  /** Lanes whose operands were swapped to line up. */
  swapped?: boolean[];
  reuse?: number;
  why?: GatherWhy;
  cost: number;
}
export interface Extraction {
  value: number;
  node: number;
  lane: number;
  users: number[];
}
export type AttemptDecision = 'vectorized' | 'forced' | 'unprofitable' | 'blocked';
export interface TreeAttempt {
  width: number;
  array: string;
  first: number;
  stores: number[];
  nodes: TreeNode[];
  extracts: Extraction[];
  cost: number;
  /** The stores themselves cannot be put together. */
  blocked?: DepPath;
  decision: AttemptDecision;
}
export interface SlpPlan {
  attempts: TreeAttempt[];
  /** Attempts that were vectorized, in the order they were committed. */
  trees: number[];
  predicted: number;
}

const COMMUTATIVE = new Set<SlpOperator>(['+', '*']);
export const isVectorNode = (kind: NodeKind) => kind === 'store' || kind === 'load' || kind === 'op';
const sameLanes = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

interface Scheduler {
  /** Instruction → the vector instruction it already belongs to. */
  group: Map<number, number>;
  members: Map<number, number[]>;
  next: number;
}

/** The dependences leaving each instruction; without memory, only values and the order of print. */
function successors(lowered: Lowered, deps: SlpDep[], memory: boolean): SlpDep[][] {
  const out: SlpDep[][] = lowered.values.map(() => []);
  for (const d of deps) if (memory || d.kind === 'data' || d.kind === 'print') out[d.from].push(d);
  return out;
}

/**
 * Can the members run as one instruction? Not if a chain of dependences leads from one member to
 * another through instructions outside the bundle: those would have to run both after and before it.
 * The members of a vector instruction formed earlier run together, so reaching one reaches them all.
 */
function findCycle(graph: SlpDep[][], scheduler: Scheduler, members: number[]): DepPath | undefined {
  const inBundle = new Set(members);
  for (const m of members) for (const d of graph[m]) if (inBundle.has(d.to)) return { ids: [d.from, d.to], joined: [] };
  // How each instruction was reached: a dependence, or another member of its vector instruction.
  const parent = new Map<number, SlpDep | number>();
  const queue: number[] = [];
  const visit = (id: number, via: SlpDep | number) => {
    if (inBundle.has(id) || parent.has(id)) return;
    parent.set(id, via);
    queue.push(id);
  };
  for (const m of members) for (const d of graph[m]) visit(d.to, d);
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head];
    const group = scheduler.group.get(id);
    if (group !== undefined) for (const other of scheduler.members.get(group)!) visit(other, id);
    for (const d of graph[id]) {
      if (!inBundle.has(d.to)) {
        visit(d.to, d);
        continue;
      }
      // Walk back to the member the chain started from.
      const ids = [d.to, id];
      const together: boolean[] = [false];
      let at = id;
      while (!inBundle.has(at)) {
        const via = parent.get(at)!;
        const from = typeof via === 'number' ? via : via.from;
        together.push(typeof via === 'number');
        ids.push(from);
        at = from;
      }
      ids.reverse();
      together.reverse();
      // together[k] (after reversing) tells whether ids[k] and ids[k + 1] run as one instruction.
      const joined = together.flatMap((flag, k) => (flag ? [k] : []));
      return { ids, joined };
    }
  }
  return undefined;
}

interface Built {
  attempt: TreeAttempt;
  bundles: number[][];
}

function buildTree(
  lowered: Lowered,
  graph: SlpDep[][],
  scheduler: Scheduler,
  committed: Set<number>,
  stores: number[],
  options: SlpOptions,
): Built {
  const { values } = lowered;
  const width = stores.length;
  const first = values[stores[0]] as Extract<SlpValue, { kind: 'store' }>;
  const nodes: TreeNode[] = [];
  const inTree = new Set<number>();
  const bundles: number[][] = [];
  // The bundles of this tree are scheduled with the committed ones.
  const local: Scheduler = { group: new Map(scheduler.group), members: new Map(scheduler.members), next: scheduler.next };
  const bind = (members: number[]) => {
    const id = local.next++;
    for (const m of members) local.group.set(m, id);
    local.members.set(id, members);
    bundles.push(members);
  };
  const attempt: TreeAttempt = { width, array: first.array, first: first.index, stores, nodes, extracts: [], cost: 0, decision: 'blocked' };
  const root = findCycle(graph, local, stores);
  if (root) {
    attempt.blocked = root;
    return { attempt, bundles: [] };
  }
  nodes.push({ id: 0, depth: 0, parent: -1, operand: 0, kind: 'store', lanes: stores, cost: 1 - width });
  for (const s of stores) inTree.add(s);
  bind(stores);

  /** Which way to put the two operands of each lane so they look most like the lane before. */
  const reorder = (left: number[], right: number[]) => {
    const score = (a: number, b: number) => {
      const x = values[a];
      const y = values[b];
      if (a === b) return 2;
      if (x.kind === 'load' && y.kind === 'load' && x.array === y.array && x.index === y.index + 1) return 4;
      if (x.kind === 'const' && y.kind === 'const') return 2;
      if (x.kind === 'op' && y.kind === 'op' && x.op === y.op) return 1;
      if (x.kind === 'load' && y.kind === 'load') return 1;
      return 0;
    };
    const swapped = left.map(() => false);
    for (let j = 1; j < left.length; j++) {
      const keep = score(left[j], left[j - 1]) + score(right[j], right[j - 1]);
      const swap = score(right[j], left[j - 1]) + score(left[j], right[j - 1]);
      if (swap > keep) {
        [left[j], right[j]] = [right[j], left[j]];
        swapped[j] = true;
      }
    }
    return swapped;
  };

  const build = (lanes: number[], parent: number, operand: number, depth: number) => {
    const node: TreeNode = { id: nodes.length, depth, parent, operand, kind: 'gather', lanes, cost: width };
    nodes.push(node);
    const gather = (why: GatherWhy) => {
      node.kind = 'gather';
      node.why = why;
      node.cost = width;
    };
    const same = nodes.find((n) => n !== node && n.kind !== 'reuse' && n.kind !== 'store' && sameLanes(n.lanes, lanes));
    if (same) {
      node.kind = 'reuse';
      node.reuse = same.id;
      node.cost = 0;
      return;
    }
    const vals = lanes.map((id) => values[id]);
    if (lanes.every((id) => id === lanes[0])) {
      node.kind = 'splat';
      node.cost = 1;
      return;
    }
    if (vals.every((v) => v.kind === 'const')) {
      node.kind = 'const';
      node.cost = 1;
      return;
    }
    const used = lanes.find((id) => inTree.has(id) || committed.has(id));
    if (used !== undefined) return gather({ kind: 'used', value: used, earlier: committed.has(used) });
    if (new Set(lanes).size < lanes.length) return gather({ kind: 'repeat' });
    if (!vals.every((v) => v.kind === vals[0].kind)) return gather({ kind: 'kinds' });
    const v0 = vals[0];
    if (v0.kind === 'load') {
      const loads = vals as Extract<SlpValue, { kind: 'load' }>[];
      if (!loads.every((v) => v.array === v0.array)) return gather({ kind: 'arrays' });
      if (!loads.every((v, j) => v.index === v0.index + j)) return gather({ kind: 'gap' });
      const cycle = findCycle(graph, local, lanes);
      if (cycle) return gather({ kind: 'cycle', path: cycle });
      node.kind = 'load';
      node.cost = 1 - width;
      for (const id of lanes) inTree.add(id);
      bind(lanes);
      return;
    }
    if (v0.kind === 'op') {
      const ops = vals as Extract<SlpValue, { kind: 'op' }>[];
      if (!ops.every((v) => v.op === v0.op)) return gather({ kind: 'ops', ops: ops.map((v) => v.op) });
      const cycle = findCycle(graph, local, lanes);
      if (cycle) return gather({ kind: 'cycle', path: cycle });
      node.kind = 'op';
      node.op = v0.op;
      node.cost = 1 - width;
      for (const id of lanes) inTree.add(id);
      bind(lanes);
      const left = ops.map((v) => v.args[0]);
      const right = ops.map((v) => v.args[1]);
      if (options.reorder && COMMUTATIVE.has(v0.op)) {
        const swapped = reorder(left, right);
        if (swapped.some(Boolean)) node.swapped = swapped;
      }
      build(left, node.id, 0, depth + 1);
      build(right, node.id, 1, depth + 1);
      return;
    }
    return gather({ kind: 'kinds' });
  };
  build(stores.map((id) => (values[id] as Extract<SlpValue, { kind: 'store' }>).arg), 0, 0, 1);

  // A lane value that someone outside the vector instructions still reads has to be extracted.
  const provider = (id: number) => (nodes[id].kind === 'reuse' ? nodes[nodes[id].reuse!] : nodes[id]);
  const internal = new Set<string>();
  for (const m of nodes) {
    if (!isVectorNode(m.kind) || m.kind === 'load') continue;
    for (const child of nodes.filter((n) => n.parent === m.id)) {
      const p = provider(child.id);
      if (!isVectorNode(p.kind)) continue;
      m.lanes.forEach((user, j) => internal.add(`${p.lanes[j]}>${user}`));
    }
  }
  for (const n of nodes) {
    if (n.kind !== 'load' && n.kind !== 'op') continue;
    n.lanes.forEach((value, lane) => {
      const users = lowered.users[value].filter((user) => !internal.has(`${value}>${user}`));
      if (users.length) attempt.extracts.push({ value, node: n.id, lane, users });
    });
  }
  attempt.cost = nodes.reduce((sum, n) => sum + n.cost, 0) + attempt.extracts.length;
  attempt.decision = attempt.cost < 0 ? 'vectorized' : options.cost ? 'unprofitable' : 'forced';
  return { attempt, bundles };
}

export function planSlp(lowered: Lowered, deps: SlpDep[], chains: StoreChain[], width: number, options: SlpOptions): SlpPlan {
  const plan: SlpPlan = { attempts: [], trees: [], predicted: 0 };
  const scheduler: Scheduler = { group: new Map(), members: new Map(), next: 0 };
  const graph = successors(lowered, deps, options.memory);
  const committed = new Set<number>();
  const widths: number[] = [];
  for (let w = width; w >= 2; w /= 2) {
    widths.push(w);
    if (!options.halve) break;
  }
  for (const chain of chains) {
    const done = chain.stores.map(() => false);
    for (const w of widths) {
      let i = 0;
      while (i + w <= chain.stores.length) {
        if (done.slice(i, i + w).some(Boolean)) {
          i++;
          continue;
        }
        const built = buildTree(lowered, graph, scheduler, committed, chain.stores.slice(i, i + w), options);
        plan.attempts.push(built.attempt);
        const { decision } = built.attempt;
        if (decision === 'vectorized' || decision === 'forced') {
          plan.trees.push(plan.attempts.length - 1);
          plan.predicted -= built.attempt.cost;
          for (const members of built.bundles) {
            const id = scheduler.next++;
            scheduler.members.set(id, members);
            for (const m of members) {
              scheduler.group.set(m, id);
              committed.add(m);
            }
          }
          for (let k = i; k < i + w; k++) done[k] = true;
          i += w;
        } else i++;
      }
    }
  }
  return plan;
}

/* --------------------------------------------------------------- code generation and execution */

export type LineKind = 'scalar' | 'vector' | 'build' | 'extract';
export interface MachineLine {
  text: string;
  cost: number;
  kind: LineKind;
  lines: number[];
}
export interface SlpCounts {
  scalar: number;
  vector: number;
  build: number;
  extract: number;
  total: number;
}
export interface SlpRun {
  code: MachineLine[];
  counts: SlpCounts;
  output: number[];
  memory: SlpMemory;
  difference?: string;
}

type Unit =
  | { kind: 'scalar'; id: number; position: number }
  | { kind: 'vector'; tree: number; node: number; position: number }
  | { kind: 'build'; tree: number; node: number; position: number }
  | { kind: 'extract'; tree: number; extract: Extraction; position: number };

const unitKey = (tree: number, node: number) => `${tree}:${node}`;

export function runSlp(program: SlpProgram, lowered: Lowered, deps: SlpDep[], plan?: SlpPlan, options?: SlpOptions): SlpRun {
  const { values } = lowered;
  const trees = plan ? plan.trees.map((index) => plan.attempts[index]) : [];
  const units: Unit[] = [];
  const order = (id: number) => (values[id] as SlpInstruction).order;
  // Which unit computes each instruction, and which vector each extracted value comes from.
  const unitOf = new Map<number, number>();
  const extractOf = new Map<number, number>();
  const nodeUnit = new Map<string, number>();
  const resolveNode = (tree: number, id: number) => (trees[tree].nodes[id].kind === 'reuse' ? trees[tree].nodes[id].reuse! : id);
  trees.forEach((attempt, tree) => {
    for (const node of attempt.nodes) {
      if (node.kind === 'reuse') continue;
      const position = isVectorNode(node.kind) ? Math.max(...node.lanes.map(order)) : 0;
      nodeUnit.set(unitKey(tree, node.id), units.length);
      units.push({ kind: isVectorNode(node.kind) ? 'vector' : 'build', tree, node: node.id, position });
      if (isVectorNode(node.kind)) for (const id of node.lanes) unitOf.set(id, units.length - 1);
    }
    for (const extract of attempt.extracts) {
      extractOf.set(extract.value, units.length);
      units.push({ kind: 'extract', tree, extract, position: 0 });
    }
  });
  for (const id of lowered.instructions)
    if (!unitOf.has(id)) {
      unitOf.set(id, units.length);
      units.push({ kind: 'scalar', id, position: order(id) });
    }
  // Where a scalar value can be read: its own instruction, or the extract that takes it out of a vector.
  const scalarSource = (id: number) => (values[id].kind === 'const' ? undefined : (extractOf.get(id) ?? unitOf.get(id)));
  const preds: Set<number>[] = units.map(() => new Set());
  const needs = (unit: number, source: number | undefined) => {
    if (source !== undefined && source !== unit) preds[unit].add(source);
  };
  units.forEach((unit, u) => {
    if (unit.kind === 'scalar') {
      const v = values[unit.id];
      const args = v.kind === 'op' ? v.args : v.kind === 'store' || v.kind === 'print' ? [v.arg] : [];
      for (const arg of args) needs(u, scalarSource(arg));
    } else if (unit.kind === 'extract') needs(u, nodeUnit.get(unitKey(unit.tree, unit.extract.node)));
    else {
      const attempt = trees[unit.tree];
      const node = attempt.nodes[unit.node];
      if (unit.kind === 'build') for (const id of node.lanes) needs(u, scalarSource(id));
      else for (const child of attempt.nodes.filter((n) => n.parent === node.id)) needs(u, nodeUnit.get(unitKey(unit.tree, resolveNode(unit.tree, child.id))));
    }
  });
  for (const d of deps) {
    if (d.kind === 'data' || (d.kind !== 'print' && options && !options.memory)) continue;
    needs(unitOf.get(d.to)!, unitOf.get(d.from));
  }
  // Builds go right before the first vector that uses them, extracts right after their vector.
  const consumers = units.map(() => [] as number[]);
  preds.forEach((set, u) => set.forEach((p) => consumers[p].push(u)));
  const position = (u: number): number => {
    const unit = units[u];
    if (unit.kind === 'scalar' || unit.kind === 'vector') return unit.position;
    if (unit.kind === 'extract') return position([...preds[u]][0]) + 0.1;
    return Math.min(...consumers[u].map(position)) - 0.1;
  };
  const priority = units.map((_, u) => position(u));
  const remaining = preds.map((set) => set.size);
  const ready = units.map((_, u) => u).filter((u) => !remaining[u]);
  const schedule: number[] = [];
  while (ready.length) {
    ready.sort((a, b) => priority[a] - priority[b] || a - b);
    const u = ready.shift()!;
    schedule.push(u);
    for (const c of consumers[u]) if (--remaining[c] === 0) ready.push(c);
  }
  if (schedule.length !== units.length) throw new Error('SLP schedule has a cycle');

  // Run the schedule and write it out.
  const memory = initialSlpMemory(program);
  const output: number[] = [];
  const scalarValue = new Map<number, number>();
  const scalarName = new Map<number, string>();
  const vectorValue = new Map<number, number[]>();
  const vectorName = new Map<number, string>();
  let temps = 0;
  let vectors = 0;
  const read = (id: number) => {
    const v = values[id];
    return v.kind === 'const' ? v.value : scalarValue.get(id)!;
  };
  const operand = (id: number) => {
    const v = values[id];
    return v.kind === 'const' ? String(v.value) : scalarName.get(id)!;
  };
  const define = (id: number, value: number) => {
    scalarValue.set(id, value);
    scalarName.set(id, `t${++temps}`);
    return scalarName.get(id)!;
  };
  const code: MachineLine[] = [];
  const counts: SlpCounts = { scalar: 0, vector: 0, build: 0, extract: 0, total: 0 };
  const emit = (text: string, kind: LineKind, cost: number, lines: number[]) => {
    code.push({ text, kind, cost, lines: [...new Set(lines)].sort((a, b) => a - b) });
    counts[kind] += cost;
    counts.total += cost;
  };
  const lineOf = (id: number) => (values[id] as SlpInstruction).line;
  for (const u of schedule) {
    const unit = units[u];
    if (unit.kind === 'scalar') {
      const v = values[unit.id] as SlpInstruction;
      switch (v.kind) {
        case 'load': {
          const name = define(v.id, memory[v.array][v.index]);
          emit(`${name} = load ${element(v.array, v.index)}`, 'scalar', 1, [v.line]);
          break;
        }
        case 'op': {
          const text = `${operand(v.args[0])} ${v.op} ${operand(v.args[1])}`;
          const name = define(v.id, slpApply(v.op, read(v.args[0]), read(v.args[1])));
          emit(`${name} = ${text}`, 'scalar', 1, [v.line]);
          break;
        }
        case 'store':
          memory[v.array][v.index] = read(v.arg);
          emit(`store ${element(v.array, v.index)}, ${operand(v.arg)}`, 'scalar', 1, [v.line]);
          break;
        case 'print':
          output.push(read(v.arg));
          emit(`print ${operand(v.arg)}`, 'scalar', 1, [v.line]);
          break;
      }
      continue;
    }
    if (unit.kind === 'extract') {
      const source = nodeUnit.get(unitKey(unit.tree, unit.extract.node))!;
      const value = vectorValue.get(source)![unit.extract.lane];
      const from = `${vectorName.get(source)}[${unit.extract.lane}]`;
      const name = define(unit.extract.value, value);
      emit(`${name} = ${from}`, 'extract', 1, [lineOf(unit.extract.value)]);
      continue;
    }
    const attempt = trees[unit.tree];
    const node = attempt.nodes[unit.node];
    const name = node.kind === 'store' ? '' : `v${++vectors}`;
    if (name) vectorName.set(u, name);
    const childVector = (operandIndex: number) => {
      const child = attempt.nodes.find((n) => n.parent === node.id && n.operand === operandIndex)!;
      const source = nodeUnit.get(unitKey(unit.tree, resolveNode(unit.tree, child.id)))!;
      return { value: vectorValue.get(source)!, name: vectorName.get(source)! };
    };
    const lines = node.lanes.map(lineOf);
    switch (node.kind) {
      case 'store': {
        const data = childVector(0);
        data.value.forEach((value, j) => (memory[attempt.array][attempt.first + j] = value));
        emit(`vstore ${rangeText(attempt.array, attempt.first, attempt.width)}, ${data.name}`, 'vector', 1, lines);
        break;
      }
      case 'load': {
        const first = values[node.lanes[0]] as Extract<SlpValue, { kind: 'load' }>;
        vectorValue.set(u, node.lanes.map((_, j) => memory[first.array][first.index + j]));
        emit(`${name} = vload ${rangeText(first.array, first.index, node.lanes.length)}`, 'vector', 1, lines);
        break;
      }
      case 'op': {
        const left = childVector(0);
        const right = childVector(1);
        vectorValue.set(u, left.value.map((x, j) => slpApply(node.op!, x, right.value[j])));
        emit(`${name} = ${left.name} ${node.op} ${right.name}`, 'vector', 1, lines);
        break;
      }
      case 'splat':
        vectorValue.set(u, node.lanes.map(read));
        emit(`${name} = splat ${operand(node.lanes[0])}`, 'build', 1, []);
        break;
      case 'const':
        vectorValue.set(u, node.lanes.map(read));
        emit(`${name} = [${node.lanes.map(operand).join(', ')}]`, 'build', 1, []);
        break;
      case 'gather':
        vectorValue.set(u, node.lanes.map(read));
        emit(`${name} = [${node.lanes.map(operand).join(', ')}]`, 'build', node.lanes.length, node.lanes.filter((id) => values[id].kind !== 'const').map(lineOf));
        break;
      case 'reuse':
        break;
    }
  }
  return { code, counts, output, memory };
}

export function firstSlpDifference(expected: { output: number[]; memory: SlpMemory }, actual: { output: number[]; memory: SlpMemory }): string | undefined {
  const length = Math.max(expected.output.length, actual.output.length);
  for (let i = 0; i < length; i++)
    if (expected.output[i] !== actual.output[i])
      return T('输出的第 {#0} 个数：标量执行是 {#1}，这一版是 {#2}。', i + 1, expected.output[i] ?? T('无'), actual.output[i] ?? T('无'));
  for (const [name, values] of Object.entries(expected.memory))
    for (let i = 0; i < values.length; i++)
      if (values[i] !== actual.memory[name][i]) return T('{#0}：标量执行是 {#1}，这一版是 {#2}。', element(name, i), values[i], actual.memory[name][i]);
  return undefined;
}

/* --------------------------------------------------------------- analysis and replay */

export type SlpFrame =
  | { kind: 'program'; message: string }
  | { kind: 'trees'; version: Exclude<SlpVersion, 'scalar'>; message: string }
  | { kind: 'code'; version: Exclude<SlpVersion, 'scalar'>; message: string }
  | { kind: 'complete'; message: string };

export interface SlpAnalysis {
  source: string;
  program: SlpProgram;
  config: SlpConfig;
  configLine?: number;
  lowered: Lowered;
  deps: SlpDep[];
  chains: StoreChain[];
  repeated: string[];
  plans: Record<Exclude<SlpVersion, 'scalar'>, SlpPlan>;
  /** The attempt each version's replay opens with: the first one this version decides differently. */
  focus: Record<Exclude<SlpVersion, 'scalar'>, number>;
  runs: Record<SlpVersion, SlpRun>;
  reference: { output: number[]; memory: SlpMemory };
  frames: SlpFrame[];
}

const PLANNED: Exclude<SlpVersion, 'scalar'>[] = ['whole', 'narrow', 'reorder', 'nocost', 'nomem'];

export function analyzeSlpProgram(source: string): SlpAnalysis {
  const { config, line: configLine } = parseSlpConfig(source);
  const program = parseSlpProgram(source);
  const lowered = lowerSlp(program);
  const deps = slpDependences(lowered);
  const { chains, repeated } = storeChains(lowered);
  const reference = interpretSlp(program);
  const plans = Object.fromEntries(PLANNED.map((version) => [version, planSlp(lowered, deps, chains, config.width, OPTIONS[version])])) as SlpAnalysis['plans'];
  const focus = {} as SlpAnalysis['focus'];
  PLANNED.forEach((version, index) => {
    const { attempts } = plans[version];
    const before = index ? new Map(plans[PLANNED[index - 1]].attempts.map((t) => [t.stores.join(','), t.decision])) : undefined;
    const changed = before ? attempts.findIndex((t) => before.get(t.stores.join(',')) !== t.decision) : -1;
    const done = attempts.findIndex((t) => t.decision === 'vectorized' || t.decision === 'forced');
    focus[version] = changed >= 0 ? changed : Math.max(done, 0);
  });
  const runs = {} as Record<SlpVersion, SlpRun>;
  for (const version of SLP_VERSIONS) {
    const run = version === 'scalar' ? runSlp(program, lowered, deps) : runSlp(program, lowered, deps, plans[version], OPTIONS[version]);
    run.difference = firstSlpDifference(reference, run);
    runs[version] = run;
  }
  const base: Omit<SlpAnalysis, 'frames'> = { source, program, config, configLine, lowered, deps, chains, repeated, plans, focus, runs, reference };
  const frames: SlpFrame[] = [{ kind: 'program', message: programSummary(base) }];
  for (const version of PLANNED) {
    frames.push({ kind: 'trees', version, message: treesSummary(base, version) });
    frames.push({ kind: 'code', version, message: codeSummary(base, version) });
  }
  frames.push({ kind: 'complete', message: completeSummary(base) });
  return { ...base, frames };
}

export function analyzeSlp(source: string) {
  try {
    return { ok: true as const, analysis: analyzeSlpProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}

/* --------------------------------------------------------------- explanations */

export const chainText = (lowered: Lowered, chain: StoreChain) => {
  const lines = chain.stores.map((id) => (lowered.values[id] as SlpInstruction).line);
  return T('{#0}（第 {#1} 行）', rangeText(chain.array, chain.first, chain.stores.length), lines.join(T('、')));
};

export function pathText(lowered: Lowered, path: DepPath): string {
  const parts: string[] = [];
  for (let i = 0; i < path.ids.length; i++) {
    const text = instructionText(lowered, path.ids[i]);
    if (path.joined.includes(i)) {
      parts.push(T('{#0}（和{#1} 已经合成同一条向量指令）', text, instructionText(lowered, path.ids[i + 1])));
      i++;
    } else parts.push(text);
  }
  return parts.join(' → ');
}

export function gatherText(lowered: Lowered, why: GatherWhy): string {
  switch (why.kind) {
    case 'kinds':
      return T('各条通道做的事不一样');
    case 'ops':
      return T('运算不同：{#0}', why.ops.join(' '));
    case 'arrays':
      return T('读的不是同一个数组');
    case 'gap':
      return T('读的元素不挨着，或者顺序不对');
    case 'used':
      return why.earlier ? T('{#0} 已经在前面向量化的树里', laneLabel(lowered, why.value)) : T('{#0} 已经在这棵树里', laneLabel(lowered, why.value));
    case 'repeat':
      return T('有几条通道是同一个值');
    case 'cycle':
      return T('放在一起会成环：{#0}', pathText(lowered, why.path));
  }
}

export function nodeText(attempt: TreeAttempt, node: TreeNode, lowered: Lowered): string {
  switch (node.kind) {
    case 'store':
      return T('向量写 {#0}', rangeText(attempt.array, attempt.first, attempt.width));
    case 'load': {
      const first = lowered.values[node.lanes[0]] as Extract<SlpValue, { kind: 'load' }>;
      return T('向量读 {#0}', rangeText(first.array, first.index, node.lanes.length));
    }
    case 'op':
      return T('向量运算 {#0}', node.op!);
    case 'splat':
      return T('广播');
    case 'const':
      return T('常数向量');
    case 'gather':
      return T('拼起来（{#0} 条）', node.lanes.length);
    case 'reuse':
      return T('同 #{#0}', node.reuse! + 1);
  }
}

export function decisionText(attempt: TreeAttempt, lowered: Lowered): string {
  switch (attempt.decision) {
    case 'vectorized':
      return T('代价 {#0} < 0，向量化。', signedText(attempt.cost));
    case 'forced':
      return T('代价 {#0}，并不划算；这一版不看代价，照样向量化。', signedText(attempt.cost, true));
    case 'unprofitable':
      return T('代价 {#0} ≥ 0，不划算，保留标量。', signedText(attempt.cost, true));
    case 'blocked':
      return T('这几条写不能放在一起执行：{#0}', pathText(lowered, attempt.blocked!));
  }
}

/** A number with a real minus sign, and a plus sign when asked. */
export const signedText = (n: number, plus = false) => (n < 0 ? `−${-n}` : plus && n > 0 ? `+${n}` : String(n));
export const costText = (node: TreeNode) => (isVectorNode(node.kind) ? `1 − ${1 - node.cost} = ${signedText(node.cost)}` : signedText(node.cost, true));

function programSummary({ lowered, chains, repeated, config, runs }: Omit<SlpAnalysis, 'frames'>) {
  const kinds = { load: 0, op: 0, store: 0, print: 0 };
  for (const id of lowered.instructions) kinds[lowered.values[id].kind as keyof typeof kinds]++;
  return sentences([
    T('程序先降低成 {#0} 条标量指令：读数组 {#1} 条、运算 {#2} 条、写数组 {#3} 条、print {#4} 条；常数直接写在指令里，不另算。', runs.scalar.counts.total, kinds.load, kinds.op, kinds.store, kinds.print),
    T('向量宽度是 {#0}：一条向量指令一次读、算或写 {#0} 个 int。', config.width),
    chains.length
      ? T('SLP 从写数组的指令找起：写同一个数组、元素挨着的几条写连成一串，叫种子。这里有 {#0} 串：{#1}。', chains.length, chains.map((chain) => chainText(lowered, chain)).join(T('；')))
      : T('没有两条写同一个数组相邻元素的语句，找不到种子，每个版本都和标量执行一样。'),
    repeated.length > 0 && T('{#0} 写了不止一次，不拿它当种子。', repeated.join(T('、'))),
  ]);
}

function versionIntro(version: Exclude<SlpVersion, 'scalar'>, width: number) {
  switch (version) {
    case 'whole':
      return T('只试整组：每串种子从头开始，按 {#0} 个一组试，这一组不划算就往后挪一条。每组从这几条写开始，顺着它们用到的值往上建一棵树，每一层有 {#0} 条通道：都读挨着的元素，就是一条向量读；做同样的运算，就是一条向量运算，再往下看两个操作数；其他情况只能把标量值一个一个拼进向量。代价小于 0 才向量化。', width);
    case 'narrow': {
      if (width === 2) return T('也试更窄的组：宽度已经是 2，没有更窄的组，和只试整组一样。');
      const narrower: number[] = [];
      for (let w = width / 2; w >= 2; w /= 2) narrower.push(w);
      return T('也试更窄的组：{#0} 个一组试完以后，再把还没向量化的写按 {#1} 个一组去试；LLVM 也是这样把宽度一半一半地减。', width, narrower.join(T('、')));
    }
    case 'reorder':
      return T('再调换操作数：+ 和 * 两边换过来结果不变。建树时一条一条通道地看，把每条通道的两个操作数摆成和前一条通道最像的样子，挨着的读就能凑到同一边。- 不能换。');
    case 'nocost':
      return T('不看代价：只要这组写能放在一起执行，就把整棵树向量化，不管拼起来、取出来要多花多少条指令。');
    case 'nomem':
      return T('不检查内存依赖（故意做错）：判断一组指令能不能放在一起执行时，只看值从哪条指令传到哪条指令，不看读写同一个数组元素的先后。');
  }
}

function treesSummary(base: Omit<SlpAnalysis, 'frames'>, version: Exclude<SlpVersion, 'scalar'>) {
  const plan = base.plans[version];
  const forced = plan.trees.filter((index) => plan.attempts[index].decision === 'forced').length;
  return sentences([
    versionIntro(version, base.config.width),
    !base.chains.length
      ? T('没有种子，这一版什么也没做。')
      : !plan.trees.length
        ? T('这一版试了 {#0} 组，一组也没有向量化。', plan.attempts.length)
        : plan.predicted > 0
          ? T('这一版试了 {#0} 组，向量化了 {#1} 组，代价模型算出一共省下 {#2} 条指令。', plan.attempts.length, plan.trees.length, plan.predicted)
          : plan.predicted < 0
            ? T('这一版试了 {#0} 组，向量化了 {#1} 组，代价模型算出反而多执行 {#2} 条指令。', plan.attempts.length, plan.trees.length, -plan.predicted)
            : T('这一版试了 {#0} 组，向量化了 {#1} 组，代价模型算出省下的和多花的正好抵消。', plan.attempts.length, plan.trees.length),
    forced > 0 && T('其中 {#0} 组并不划算。', forced),
  ]);
}

function codeSummary(base: Omit<SlpAnalysis, 'frames'>, version: Exclude<SlpVersion, 'scalar'>) {
  const run = base.runs[version];
  const scalar = base.runs.scalar.counts.total;
  const saved = scalar - run.counts.total;
  return sentences([
    T('{#0}的代码一共执行 {#1} 条指令：标量 {#2} 条，向量 {#3} 条，拼起来、广播和常数向量 {#4} 条，从向量里取出 {#5} 条。', slpVersionName(version), run.counts.total, run.counts.scalar, run.counts.vector, run.counts.build, run.counts.extract),
    saved > 0
      ? T('比标量执行少 {#0} 条，和代价模型算的一样。', saved)
      : saved < 0
        ? T('比标量执行多 {#0} 条：不划算的树也向量化了。', -saved)
        : T('和标量执行的条数一样。'),
    run.difference ? T('和标量执行不一致：{#0}', run.difference) : T('输出和最后的数组都和标量执行一致。'),
  ]);
}

function completeSummary(base: Omit<SlpAnalysis, 'frames'>) {
  const { runs } = base;
  const correct = CORRECT_SLP_VERSIONS.filter((version) => !runs[version].difference).length;
  return sentences([
    T('对照：{#0} 个正确的版本里，{#1} 个的输出和最后的数组与标量执行完全一致。', CORRECT_SLP_VERSIONS.length, correct),
    T('执行的指令：只用标量 {#0} 条，只试整组 {#1} 条，也试更窄的组 {#2} 条，再调换操作数 {#3} 条，不看代价 {#4} 条。', runs.scalar.counts.total, runs.whole.counts.total, runs.narrow.counts.total, runs.reorder.counts.total, runs.nocost.counts.total),
    runs.nomem.difference
      ? T('不检查内存依赖的一版把不能放在一起的指令放在了一起，算错了：{#0}', runs.nomem.difference)
      : sameTrees(base.plans.nomem, base.plans.reorder)
        ? T('这段程序里，不检查内存依赖和再调换操作数选的组一样。')
        : T('不检查内存依赖的一版多放了几组在一起，这次碰巧没算错。'),
  ]);
}

const treeKey = (plan: SlpPlan) => plan.trees.map((index) => plan.attempts[index].stores.join(',')).join(';');
const sameTrees = (a: SlpPlan, b: SlpPlan) => treeKey(a) === treeKey(b);
