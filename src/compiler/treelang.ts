import { T } from '../i18n';
import { CompileError, type NodeBase } from './model';

// The dialect of lab 48: straight-line programs with int variables and global int arrays, plus two
// settings about the machines (`without lea;`, `cost imul 1;`). This file holds the scanner, the parser,
// the checker, the lowering of each statement to one expression tree, and a reference interpreter that
// walks the syntax tree. Arithmetic wraps at 32 bits, as the add and multiply instructions of both
// machines do, so a tree may be covered in any way without changing the result.

export const MAX_SOURCE = 2000;
export const MAX_ARRAYS = 4;
export const MAX_ELEMENTS = 16;
export const MAX_VARIABLES = 10;
export const MAX_STATEMENTS = 16;
export const MAX_TREE = 40;
export const MAX_COST = 20;
const MAX_INT = 2 ** 31 - 1;

/* ------------------------------------------------------------------ syntax */

export type TExpr = NodeBase &
  (
    | { kind: 'literal'; value: number }
    | { kind: 'name'; name: string }
    | { kind: 'index'; name: string; index: TExpr }
    | { kind: 'binary'; operator: '+' | '-' | '*'; left: TExpr; right: TExpr }
    | { kind: 'neg'; operand: TExpr }
  );
export type TStmt = NodeBase &
  (
    | { kind: 'set'; name: string; declare: boolean; value: TExpr }
    | { kind: 'store'; name: string; index: TExpr; value: TExpr }
    | { kind: 'print'; value: TExpr }
  );
export interface ArrayDef extends NodeBase {
  name: string;
  values: number[];
}
export interface Settings {
  /** Instructions the selector may not use. */
  without: string[];
  /** Changed costs, by instruction name; `memory` is the extra cost of one access. */
  cost: Record<string, number>;
}
export interface TreeProgram {
  source: string;
  settings: Settings;
  arrays: ArrayDef[];
  variables: string[];
  statements: TStmt[];
  /** Line of each statement, from 1. */
  lines: number[];
}

const fail = (at: { start: number; end: number }, message: string): never => {
  throw new CompileError({ stage: 'burs', message, start: at.start, end: at.end });
};

/* ----------------------------------------------------------------- scanner */

interface Tok {
  kind: 'name' | 'number' | 'symbol' | 'eof';
  text: string;
  start: number;
  end: number;
}
const SYMBOLS = ['<<', '>>', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '+', '-', '*', '/', '%', '&', '=', '<', '>', '(', ')', '[', ']', '{', '}', ',', ';'];
const KNOWN = new Set(['+', '-', '*', '=', '(', ')', '[', ']', '{', '}', ',', ';']);
const KEYWORDS = new Set(['int', 'print', 'without', 'cost', 'if', 'else', 'while', 'return']);

function scan(source: string): Tok[] {
  if (source.length > MAX_SOURCE) fail({ start: MAX_SOURCE, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
  const tokens: Tok[] = [];
  let at = 0;
  while (at < source.length) {
    if (/\s/.test(source[at])) {
      at++;
      continue;
    }
    if (source.startsWith('//', at)) {
      while (at < source.length && source[at] !== '\n') at++;
      continue;
    }
    const found = /^(?:[A-Za-z_]\w*|\d+)/.exec(source.slice(at))?.[0] ?? SYMBOLS.find((symbol) => source.startsWith(symbol, at));
    if (!found) return fail({ start: at, end: at + 1 }, T('看不懂字符「{#0}」。', source[at]));
    const token: Tok = { kind: /^\d/.test(found) ? 'number' : /^\w/.test(found) ? 'name' : 'symbol', text: found, start: at, end: at + found.length };
    if (token.kind === 'symbol' && !KNOWN.has(found)) fail(token, T('本页的算式只有 +、− 和 *，没有 {#0}。', found));
    if (token.kind === 'number' && /[A-Za-z_]/.test(source[token.end] ?? '')) fail({ start: at, end: token.end + 1 }, T('数字后面不能紧跟字母。'));
    if (token.kind === 'number' && Number(found) > MAX_INT) fail(token, T('本页的 int 是 32 位，整数最大写到 {#0}。', MAX_INT));
    tokens.push(token);
    at = token.end;
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* ------------------------------------------------------- parser and checker */

const precedence: Record<string, number> = { '+': 1, '-': 1, '*': 2 };

/** `instructions` and `required` come from the machine descriptions, for the two settings. */
export function parseTrees(source: string, instructions: readonly string[], required: readonly string[]): TreeProgram {
  const tokens = scan(source);
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  const settings: Settings = { without: [], cost: {} };
  const arrays: ArrayDef[] = [];
  const variables: string[] = [];
  const statements: TStmt[] = [];
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const is = (text: string, ahead = 0) => peek(ahead).text === text && peek(ahead).kind !== 'eof';
  const bad = (message: string, at: { start: number; end: number } = peek()): never => fail(at, message);
  const take = (expected?: string) => {
    if (expected && !is(expected)) bad(T('期望「{#0}」，实际读到「{#1}」。', expected, peek().text));
    return tokens[cursor++];
  };
  const name = () => {
    if (peek().kind === 'name' && KEYWORDS.has(peek().text)) bad(T('{#0} 是关键字，不能当名字。', peek().text));
    if (peek().kind !== 'name') bad(T('这里需要 ASCII 标识符。'));
    return take();
  };
  const node = (start: number) => ({ id: serial++, start, end: tokens[cursor - 1].end });
  function nested<R>(read: () => R): R {
    if (++nesting > 32) bad(T('语法嵌套超过 32 层，请缩小示例。'));
    try {
      return read();
    } finally {
      nesting--;
    }
  }

  function subscript(): TExpr {
    take('[');
    const index = nested(() => expression());
    take(']');
    return index;
  }
  function unary(): TExpr {
    const token = peek();
    if (is('-')) {
      take();
      const operand = nested(unary);
      return { kind: 'neg', operand, ...node(token.start) };
    }
    if (token.kind === 'number') {
      take();
      return { kind: 'literal', value: Number(token.text), ...node(token.start) };
    }
    if (is('(')) {
      take();
      const value = nested(() => expression());
      take(')');
      return value;
    }
    if (token.kind === 'name' && !KEYWORDS.has(token.text)) {
      take();
      const array = arrays.some((item) => item.name === token.text);
      if (is('(')) bad(T('本页没有函数，只能写变量、数组和算式。'), token);
      if (is('[')) {
        if (!array) bad(variables.includes(token.text) ? T('{#0} 不是数组，不能写下标。', token.text) : T('找不到数组 {#0}。数组要先声明再用。', token.text), token);
        return { kind: 'index', name: token.text, index: subscript(), ...node(token.start) };
      }
      if (array) bad(T('{#0} 是数组，要写出下标，例如 {#0}[0]。', token.text), token);
      if (!variables.includes(token.text)) bad(T('变量 {#0} 还没有声明。', token.text), token);
      return { kind: 'name', name: token.text, ...node(token.start) };
    }
    return bad(T('期望表达式，实际读到「{#0}」。', token.text));
  }
  function expression(min = 1): TExpr {
    let left = unary();
    while (peek().kind === 'symbol' && (precedence[peek().text] ?? 0) >= min) {
      const operator = take().text as '+' | '-' | '*';
      const right = nested(() => expression(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  const fresh = (identifier: Tok) => {
    if (variables.includes(identifier.text) || arrays.some((item) => item.name === identifier.text)) bad(T('{#0} 已经声明过了。', identifier.text), identifier);
  };
  function array(start: number, identifier: Tok) {
    if (arrays.length === MAX_ARRAYS) bad(T('数组最多 {#0} 个。', MAX_ARRAYS), identifier);
    take('[');
    const size = peek();
    if (size.kind !== 'number' || Number(size.text) < 1 || Number(size.text) > MAX_ELEMENTS) bad(T('数组长度要写成 1–{#0} 的整数。', MAX_ELEMENTS));
    const values = Array.from({ length: Number(take().text) }, () => 0);
    take(']');
    if (is('=')) {
      take();
      take('{');
      let count = 0;
      while (!is('}')) {
        if (count) take(',');
        if (count === values.length) bad(T('初值比数组长度 {#0} 还多。', values.length));
        const negative = is('-') && !!take();
        if (peek().kind !== 'number') bad(T('数组的初值只能是整数。'));
        const value = Number(take().text);
        values[count++] = negative ? -value : value;
      }
      take('}');
    }
    take(';');
    arrays.push({ name: identifier.text, values, ...node(start) });
  }
  const push = (statement: TStmt) => {
    if (statements.length === MAX_STATEMENTS) bad(T('最多写 {#0} 条语句，数组声明不算。', MAX_STATEMENTS), statement);
    statements.push(statement);
  };
  function setting() {
    const word = take();
    if (statements.length || arrays.length) bad(T('without 和 cost 要写在程序最前面。'), word);
    const instruction = peek();
    if (instruction.kind !== 'name') bad(T('这里需要一条指令的名字，例如 lea、mla。'));
    take();
    if (word.text === 'without') {
      if (!instructions.includes(instruction.text)) bad(T('两台机器都没有叫 {#0} 的指令。', instruction.text), instruction);
      if (required.includes(instruction.text)) bad(T('{#0} 不能去掉：没有它，有的树就盖不住了。', instruction.text), instruction);
      if (!settings.without.includes(instruction.text)) settings.without.push(instruction.text);
    } else {
      if (instruction.text !== 'memory' && !instructions.includes(instruction.text)) bad(T('两台机器都没有叫 {#0} 的指令。', instruction.text), instruction);
      const value = peek();
      if (value.kind !== 'number' || Number(value.text) < 1 || Number(value.text) > MAX_COST) bad(T('代价要写成 1–{#0} 的整数。', MAX_COST));
      settings.cost[instruction.text] = Number(take().text);
    }
    take(';');
  }

  while (peek().kind !== 'eof') {
    const token = peek();
    if (is('without') || is('cost')) {
      setting();
    } else if (is('int')) {
      take();
      if (is('*')) bad(T('本页没有指针，见实验 47。'));
      const identifier = name();
      fresh(identifier);
      if (is('[')) {
        array(token.start, identifier);
        continue;
      }
      if (variables.length === MAX_VARIABLES) bad(T('变量最多 {#0} 个。', MAX_VARIABLES), identifier);
      if (!is('=')) bad(T('声明变量时要写初值，例如 int i = 0;'));
      take('=');
      const value = expression();
      if (is(',')) bad(T('一条声明只写一个变量。'));
      take(';');
      variables.push(identifier.text);
      push({ kind: 'set', name: identifier.text, declare: true, value, ...node(token.start) });
    } else if (is('print')) {
      take();
      take('(');
      const value = expression();
      take(')');
      take(';');
      push({ kind: 'print', value, ...node(token.start) });
    } else if (is('if') || is('while') || is('else') || is('return') || is('{')) {
      bad(T('本页只有一条接一条执行的语句，没有 {#0}。', token.text));
    } else {
      const identifier = name();
      const known = arrays.some((item) => item.name === identifier.text);
      if (is('(')) bad(T('本页没有函数，只能写变量、数组和算式。'), identifier);
      if (!known && !variables.includes(identifier.text)) bad(T('变量 {#0} 还没有声明。', identifier.text), identifier);
      if (known && !is('[')) bad(T('{#0} 是数组，要写出下标，例如 {#0}[0]。', identifier.text), identifier);
      if (!known && is('[')) bad(T('{#0} 不是数组，不能写下标。', identifier.text), identifier);
      const index = known ? subscript() : undefined;
      take('=');
      const value = expression();
      take(';');
      push(index
        ? { kind: 'store', name: identifier.text, index, value, ...node(token.start) }
        : { kind: 'set', name: identifier.text, declare: false, value, ...node(token.start) });
    }
  }
  if (!statements.length) fail({ start: 0, end: source.length }, T('还没有语句。请写至少一条赋值或 print。'));
  const lines = statements.map((statement) => source.slice(0, statement.start).split('\n').length);
  return { source, settings, arrays, variables, statements, lines };
}

/* ------------------------------------------------------------------- trees */

export type TreeOp = 'VAR' | 'CONST' | 'ADDR' | 'ADD' | 'SUB' | 'MUL' | 'LOAD' | 'STORE' | 'SET' | 'PRINT';
export interface TreeNode {
  /** Position in a bottom-up, left-to-right walk of its own tree. */
  id: number;
  op: TreeOp;
  name?: string;
  value?: number;
  children: TreeNode[];
}
export interface StatementTree {
  statement: number;
  line: number;
  root: TreeNode;
  /** Children before their parents: the order in which nodes are labeled. */
  nodes: TreeNode[];
}

type Loose = Omit<TreeNode, 'id' | 'children'> & { children: Loose[] };
const constant = (value: number): Loose => ({ op: 'CONST', value: value | 0, children: [] });
const isConst = (node: Loose): node is Loose & { value: number } => node.op === 'CONST';
function add(left: Loose, right: Loose): Loose {
  if (isConst(left) && isConst(right)) return constant(left.value + right.value);
  if (isConst(left)) return add(right, left);
  return isConst(right) && right.value === 0 ? left : { op: 'ADD', children: [left, right] };
}
function multiply(left: Loose, right: Loose): Loose {
  if (isConst(left) && isConst(right)) return constant(Math.imul(left.value, right.value));
  if (isConst(left)) return multiply(right, left);
  return isConst(right) && right.value === 1 ? left : { op: 'MUL', children: [left, right] };
}
const subtract = (left: Loose, right: Loose): Loose =>
  isConst(right) ? add(left, constant(-right.value)) : { op: 'SUB', children: [left, right] };

const address = (name: string, index: TExpr): Loose => add({ op: 'ADDR', name, children: [] }, multiply(lower(index), constant(4)));
function lower(expr: TExpr): Loose {
  switch (expr.kind) {
    case 'literal':
      return constant(expr.value);
    case 'name':
      return { op: 'VAR', name: expr.name, children: [] };
    case 'index':
      return { op: 'LOAD', children: [address(expr.name, expr.index)] };
    case 'neg': {
      const operand = lower(expr.operand);
      return isConst(operand) ? constant(-operand.value) : { op: 'SUB', children: [constant(0), operand] };
    }
    case 'binary': {
      const left = lower(expr.left);
      const right = lower(expr.right);
      return expr.operator === '+' ? add(left, right) : expr.operator === '-' ? subtract(left, right) : multiply(left, right);
    }
  }
}

/** One tree per statement. Known constants are folded, and `x - 5` becomes `x + (-5)`. */
export function buildTrees(program: TreeProgram): StatementTree[] {
  return program.statements.map((statement, index) => {
    const value = lower(statement.value);
    const loose: Loose =
      statement.kind === 'store' ? { op: 'STORE', children: [address(statement.name, statement.index), value] }
        : statement.kind === 'set' ? { op: 'SET', name: statement.name, children: [value] }
          : { op: 'PRINT', children: [value] };
    const nodes: TreeNode[] = [];
    const number = (node: Loose): TreeNode => {
      const children = node.children.map(number);
      const numbered: TreeNode = { ...node, children, id: nodes.length };
      nodes.push(numbered);
      return numbered;
    };
    const root = number(loose);
    if (nodes.length > MAX_TREE) fail(statement, T('这条语句的树有 {#0} 个节点，超过本页的 {#1} 个，请拆成几条。', nodes.length, MAX_TREE));
    return { statement: index, line: program.lines[index], root, nodes };
  });
}

const symbol: Partial<Record<TreeOp, string>> = { ADD: '+', SUB: '-', MUL: '*' };
export function treeText(node: TreeNode, inside = 0): string {
  switch (node.op) {
    case 'VAR':
      return node.name!;
    case 'CONST':
      return inside && node.value! < 0 ? `(${node.value})` : String(node.value);
    case 'ADDR':
      return `&${node.name}`;
    case 'LOAD':
      return `[${treeText(node.children[0])}]`;
    case 'STORE':
      return `[${treeText(node.children[0])}] = ${treeText(node.children[1])}`;
    case 'SET':
      return `${node.name} = ${treeText(node.children[0])}`;
    case 'PRINT':
      return `print ${treeText(node.children[0])}`;
    default: {
      const level = node.op === 'MUL' ? 2 : 1;
      const text = `${treeText(node.children[0], level)} ${symbol[node.op]} ${treeText(node.children[1], level + 1)}`;
      return level < inside ? `(${text})` : text;
    }
  }
}

/* --------------------------------------------------- reference interpreter */

export interface ReferenceRun {
  output: number[];
  variables: Record<string, number>;
  arrays: Record<string, number[]>;
  /** Statements that finished. Smaller than the program when a subscript leaves its array. */
  done: number;
  error?: { line: number; array: string; index: number; length: number };
}

export function interpretTrees(program: TreeProgram): ReferenceRun {
  const run: ReferenceRun = { output: [], variables: {}, arrays: Object.fromEntries(program.arrays.map((array) => [array.name, array.values.map((value) => value | 0)])), done: 0 };
  class Outside extends Error {}
  const at = (name: string, index: number): number => {
    const cells = run.arrays[name];
    if (index >= 0 && index < cells.length) return index;
    run.error = { line: program.lines[run.done], array: name, index, length: cells.length };
    throw new Outside();
  };
  const value = (expr: TExpr): number => {
    switch (expr.kind) {
      case 'literal':
        return expr.value | 0;
      case 'name':
        return run.variables[expr.name];
      case 'index':
        return run.arrays[expr.name][at(expr.name, value(expr.index))];
      case 'neg':
        return -value(expr.operand) | 0;
      case 'binary': {
        const left = value(expr.left);
        const right = value(expr.right);
        return expr.operator === '+' ? (left + right) | 0 : expr.operator === '-' ? (left - right) | 0 : Math.imul(left, right);
      }
    }
  };
  try {
    for (const statement of program.statements) {
      if (statement.kind === 'store') {
        const index = at(statement.name, value(statement.index));
        run.arrays[statement.name][index] = value(statement.value);
      } else if (statement.kind === 'set') run.variables[statement.name] = value(statement.value);
      else run.output.push(value(statement.value));
      run.done++;
    }
  } catch (error) {
    if (!(error instanceof Outside)) throw error;
  }
  return run;
}
