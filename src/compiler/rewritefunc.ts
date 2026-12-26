import { T } from '../i18n';
import { CompileError } from './model';
import { addArgs, addEdge, deadCode, Func, joinBlocks, reachable, removeCopies, setControl, type Block, type Value } from './rewritessa';
import type { Span } from './rewritelang';

// A small part of Go: one function on int64 with declarations, assignments, if and return. It becomes SSA in the same
// order as in Go's compiler, so the numbers of the values are the same as in its ssa.html.

export type GoExpr = Span & (
  | { readonly kind: 'number'; readonly value: bigint }
  | { readonly kind: 'name'; readonly name: Variable }
  | { readonly kind: 'unary'; readonly operator: string; readonly operand: GoExpr }
  | { readonly kind: 'binary'; readonly operator: string; readonly left: GoExpr; readonly right: GoExpr }
);
export interface Variable { readonly name: string; readonly at: Span; used: boolean }
export interface Condition extends Span { readonly operator: string; readonly left: GoExpr; readonly right: GoExpr }
export type GoStatement = Span & (
  | { readonly kind: 'assign'; readonly target: Variable; readonly value: GoExpr }
  | { readonly kind: 'if'; readonly condition: Condition; readonly then: GoStatement[]; readonly otherwise: GoStatement[] }
  | { readonly kind: 'return'; readonly value: GoExpr }
);
export interface GoFunction { readonly name: string; readonly params: readonly Variable[]; readonly body: GoStatement[]; readonly span: Span }

const LEVELS: Readonly<Record<string, number>> = { '+': 4, '-': 4, '|': 4, '^': 4, '*': 5, '/': 5, '%': 5, '<<': 5, '>>': 5, '&': 5, '&^': 5 };
const OPS: Readonly<Record<string, string>> = { '+': 'Add64', '-': 'Sub64', '*': 'Mul64', '/': 'Div64', '%': 'Mod64', '&': 'And64', '|': 'Or64', '^': 'Xor64', '<<': 'Lsh64x64', '>>': 'Rsh64x64' };
const KEYWORDS = new Set(['break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range', 'return', 'select', 'struct', 'switch', 'type', 'var', 'int64']);
const MAX = 9223372036854775807n;
const LIMITS = { params: 4, statements: 40, nesting: 5, depth: 14, name: 24 };

interface Token extends Span { readonly text: string; readonly line: number }
const TOKEN = /(\s+|\/\/[^\n]*|\/\*[^]*?\*\/)|0[xX][0-9a-fA-F]+|\d+|[A-Za-z_]\w*|&\^=|<<=|>>=|:=|&\^|<<|>>|[-+*/%&|^=!<>]=|[-+*/%&|^=<>(){},!;]/y;

export function parseFunction(source: string, from: number): GoFunction {
  const fail = (message: string, span: Span): never => { throw new CompileError({ stage: 'parse', message, start: span.start, end: Math.max(span.end, span.start + 1) }); };
  const tokens: Token[] = [];
  let line = 0;
  for (let at = from; at < source.length;) {
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(source);
    if (!match) fail(T('函数里不能写 {#0}。', source[at]!), { start: at, end: at + 1 });
    const text = match![0];
    if (match![1] === undefined) {
      if (/^0\d/.test(text)) fail(T('这里只认十进制和 0x 开头的十六进制数。'), { start: at, end: at + text.length });
      tokens.push({ text, line, start: at, end: at + text.length });
    }
    line += text.split('\n').length - 1;
    at += text.length;
  }
  const end: Token = { text: '', line, start: source.length, end: source.length };
  let at = 0;
  let count = 0;
  let depth = 0;
  const peek = (ahead = 0) => tokens[at + ahead] ?? end;
  const next = () => tokens[at++] ?? end;
  const expect = (text: string) => {
    const token = next();
    if (token.text !== text) fail(token === end ? T('函数没有写完，这里缺少 {#0}。', text) : T('这里要写 {#0}，现在是 {#1}。', text, token.text), token);
    return token;
  };
  const nameToken = () => {
    const token = next();
    if (!/^[A-Za-z_]/.test(token.text) || KEYWORDS.has(token.text) || token.text === '_') fail(token === end ? T('函数没有写完，这里缺少一个名字。') : T('这里要写一个名字，现在是 {#0}。', token.text), token);
    if (token.text.length > LIMITS.name) fail(T('名字太长，最多 {#0} 个字符。', LIMITS.name), token);
    return token;
  };
  const scopes: Map<string, Variable>[] = [new Map()];
  const all: Variable[] = [];
  const declare = (token: Token): Variable => {
    const scope = scopes.at(-1)!;
    if (scope.has(token.text)) fail(T('{#0} 在这个花括号里已经声明过了，再赋值用 =。', token.text), token);
    const variable: Variable = { name: token.text, at: token, used: false };
    scope.set(token.text, variable);
    all.push(variable);
    return variable;
  };
  const find = (token: Token): Variable => [...scopes].reverse().find((scope) => scope.has(token.text))?.get(token.text) ?? fail(T('{#0} 没有声明过。', token.text), token);

  const literal = (value: bigint, span: Span): GoExpr => {
    if (value > MAX || value < -MAX - 1n) fail(T('常数 {#0} 放不进 {#1}。', value.toString(), 'int64'), span);
    return { kind: 'number', value, ...span };
  };
  function primary(): GoExpr {
    const token = next();
    if (/^\d/.test(token.text)) return { kind: 'number', value: BigInt(token.text), start: token.start, end: token.end };
    if (token.text === '(') {
      const inner = expression();
      const close = expect(')');
      return { ...inner, start: token.start, end: close.end };
    }
    if (/^[A-Za-z_]/.test(token.text) && !KEYWORDS.has(token.text)) {
      const variable = find(token);
      variable.used = true;
      return { kind: 'name', name: variable, start: token.start, end: token.end };
    }
    return fail(token === end ? T('函数没有写完，这里缺少一个表达式。') : T('这里要写表达式，现在是 {#0}。', token.text), token);
  }
  function unary(): GoExpr {
    if (++depth > LIMITS.depth) fail(T('表达式套得太深。'), peek());
    const token = peek();
    let result: GoExpr;
    if (token.text === '-' || token.text === '^' || token.text === '+') {
      at++;
      const operand = unary();
      const span = { start: token.start, end: operand.end };
      if (operand.kind === 'number') result = { kind: 'number', value: token.text === '-' ? -operand.value : token.text === '^' ? ~operand.value : operand.value, ...span };
      else result = token.text === '+' ? { ...operand, ...span } : { kind: 'unary', operator: token.text, operand, ...span };
    } else result = primary();
    depth--;
    return result;
  }
  function expression(lowest = 1): GoExpr {
    let left = unary();
    for (;;) {
      const token = peek();
      const level = LEVELS[token.text] ?? 0;
      if (level < lowest || level === 0) return left;
      at++;
      left = join(token, left, expression(level + 1));
    }
  }
  function join(token: Token, left: GoExpr, right: GoExpr): GoExpr {
    const operator = token.text;
    const span = { start: left.start, end: right.end };
    const shift = operator === '<<' || operator === '>>';
    if ((operator === '/' || operator === '%') && !(right.kind === 'number' && right.value !== 0n)) fail(right.kind === 'number' ? T('除数不能是 0。') : T('除数这里只能写不是 0 的常数：除以变量时，Go 会多生成一段检查 0 的代码。'), right);
    if (shift && !(right.kind === 'number' && right.value >= 0n && right.value <= 200n)) fail(T('移位的位数这里只能写 0 到 200 的常数。'), right);
    if (left.kind === 'number' && right.kind === 'number') {
      const [a, b] = [left.value, right.value];
      const value = operator === '+' ? a + b : operator === '-' ? a - b : operator === '*' ? a * b : operator === '/' ? a / b : operator === '%' ? a % b
        : operator === '&' ? a & b : operator === '|' ? a | b : operator === '^' ? a ^ b : operator === '&^' ? a & ~b : operator === '<<' ? a << b : a >> b;
      return literal(value, span);
    }
    if (left.kind === 'number') literal(left.value, left);
    if (right.kind === 'number') literal(right.value, right);
    return { kind: 'binary', operator, left, right, ...span };
  }
  const checked = (value: GoExpr): GoExpr => value.kind === 'number' ? literal(value.value, value) : value;
  function condition(): Condition {
    const left = expression();
    const token = next();
    if (!['==', '!=', '<', '<=', '>', '>='].includes(token.text)) fail(T('if 后面这里只能写一个比较，例如 a > 10。'), token);
    const right = expression();
    if (left.kind === 'number' && right.kind === 'number') fail(T('比较的两边至少要有一个变量。'), { start: left.start, end: right.end });
    return { operator: token.text, left: checked(left), right: checked(right), start: left.start, end: right.end };
  }
  function ends(statements: readonly GoStatement[]): boolean {
    const last = statements.at(-1);
    return last !== undefined && (last.kind === 'return' || last.kind === 'if' && last.otherwise.length > 0 && ends(last.then) && ends(last.otherwise));
  }
  function block(): GoStatement[] {
    expect('{');
    if (scopes.length > LIMITS.nesting) fail(T('花括号套得太深，最多 {#0} 层。', LIMITS.nesting), peek());
    scopes.push(new Map());
    const statements: GoStatement[] = [];
    while (peek().text !== '}') {
      if (peek().text === ';') { at++; continue; }
      if (ends(statements)) fail(T('前面已经 return，这条语句永远执行不到。'), peek());
      const before = peek();
      statements.push(statement());
      // Go ends a statement at the end of the line.
      const after = peek();
      if (after.text !== ';' && after.text !== '}' && after !== end && after.line === (tokens[at - 1] ?? before).line) fail(T('一条语句写完要换行，或者写分号；这里多出了 {#0}。', after.text), after);
    }
    at++;
    scopes.pop();
    return statements;
  }
  function statement(): GoStatement {
    if (++count > LIMITS.statements) fail(T('语句太多，最多 {#0} 条。', LIMITS.statements), peek());
    const token = peek();
    if (token.text === 'return') {
      at++;
      if (peek().line !== token.line) fail(T('return 后面要写返回值，而且写在同一行。'), token);
      const value = checked(expression());
      return { kind: 'return', value, start: token.start, end: value.end };
    }
    if (token.text === 'if') {
      at++;
      const test = condition();
      const then = block();
      let otherwise: GoStatement[] = [];
      if (peek().text === 'else') {
        if (peek().line !== tokens[at - 1]!.line) fail(T('else 要和前面的右花括号写在同一行。'), peek());
        at++;
        otherwise = peek().text === 'if' ? [statement()] : block();
      }
      return { kind: 'if', condition: test, then, otherwise, start: token.start, end: test.end };
    }
    if (token.text === 'var') {
      at++;
      const name = nameToken();
      if (peek().text === 'int64') at++;
      const typed = tokens[at - 1]!.text === 'int64';
      if (peek().text === '=') {
        at++;
        const value = checked(expression());
        if (!typed && value.kind === 'number') fail(T('没写 int64 的话，常数的类型是 int，不是 int64。请写 var x int64 = …，或者先用参数算。'), name);
        return { kind: 'assign', target: declare(name), value, start: token.start, end: value.end };
      }
      if (!typed) fail(T('这里只有 int64 这一种类型。'), peek());
      return { kind: 'assign', target: declare(name), value: { kind: 'number', value: 0n, start: name.start, end: name.end }, start: token.start, end: tokens[at - 1]!.end };
    }
    const name = nameToken();
    const operator = next();
    if (operator.text === ':=') {
      const value = checked(expression());
      if (value.kind === 'number') fail(T('没写 int64 的话，常数的类型是 int，不是 int64。请写 var x int64 = …，或者先用参数算。'), name);
      return { kind: 'assign', target: declare(name), value, start: name.start, end: value.end };
    }
    const target = find(name);
    if (operator.text === '=') {
      const value = checked(expression());
      return { kind: 'assign', target, value, start: name.start, end: value.end };
    }
    const compound = operator.text.endsWith('=') && LEVELS[operator.text.slice(0, -1)] ? operator.text.slice(0, -1) : '';
    if (!compound) fail(T('这里要写 := 、= 或者 += 这样的赋值，现在是 {#0}。', operator.text), operator);
    const right = checked(expression());
    const value = join({ ...operator, text: compound }, { kind: 'name', name: target, start: name.start, end: name.end }, right);
    return { kind: 'assign', target, value, start: name.start, end: right.end };
  }

  const start = expect('func');
  const name = nameToken();
  expect('(');
  const params: Variable[] = [];
  while (peek().text !== ')') {
    const group = [nameToken()];
    while (peek().text === ',') { at++; group.push(nameToken()); }
    if (peek().text !== 'int64') fail(T('这里只有 int64 这一种类型。'), peek());
    at++;
    params.push(...group.map(declare));
    if (peek().text !== ')') expect(',');
  }
  at++;
  if (params.length === 0 || params.length > LIMITS.params) fail(T('参数要有 1 到 {#0} 个。', LIMITS.params), name);
  if (peek().text !== 'int64') fail(T('函数要返回一个 int64。'), peek());
  at++;
  const body = block();
  if (peek() !== end) fail(T('这里只写一个函数，后面多出了 {#0}。', peek().text), peek());
  if (!ends(body)) fail(T('函数末尾缺少 return。'), tokens.at(-1)!);
  for (const variable of all) if (!variable.used && !params.includes(variable)) fail(T('{#0} 声明了却没有用过，Go 不接受。', variable.name), variable.at);
  return { name: name.text, params, body, span: { start: start.start, end: tokens.at(-1)!.end } };
}

/** Assignments whose value nobody reads. Go's compiler throws them away before it makes SSA, but only simple ones. */
function deadAssignments(body: readonly GoStatement[]): Set<GoStatement> {
  const defs = new Map<Variable, { node: GoStatement; value: GoExpr }[] | null>();
  const visit = (node: GoExpr): void => {
    if (node.kind === 'unary') visit(node.operand);
    else if (node.kind === 'binary') { visit(node.left); visit(node.right); }
    else if (node.kind === 'name') {
      const left = defs.get(node.name) ?? [];
      defs.set(node.name, null);
      for (const { value } of left) visit(value);
    }
  };
  const walk = (statements: readonly GoStatement[]): void => statements.forEach((node) => {
    if (node.kind === 'assign') {
      const known = defs.get(node.target);
      if (known === null || node.value.kind !== 'name' && node.value.kind !== 'number') visit(node.value);
      else defs.set(node.target, [...known ?? [], { node, value: node.value }]);
    } else if (node.kind === 'return') visit(node.value);
    else { visit(node.condition.left); visit(node.condition.right); walk(node.then); walk(node.otherwise); }
  });
  walk(body);
  return new Set([...defs.values()].flatMap((list) => (list ?? []).map((item) => item.node)));
}

/** The state of the function in SSA form before the first pass, and after the passes that need no rules. */
export function buildFunc(source: GoFunction): Func {
  const func = new Func();
  const result: Variable = { name: '~r0', at: source.span, used: true };
  const memory: Variable = { name: '.mem', at: source.span, used: true };
  const dead = deadAssignments(source.body);
  type Vars = Map<Variable, Value>;
  const defined = new Map<Block, Vars>();
  const pending = new Map<Value, Variable>();
  const entry = func.newBlock('Plain');
  let current: Block | undefined = entry;
  let vars: Vars = new Map();
  let waiting: Vars = new Map();
  const start = (block: Block) => { current = block; vars = new Map(); waiting = new Map(); };
  const finish = (): Block | undefined => {
    const block = current;
    if (block) defined.set(block, vars);
    current = undefined;
    return block;
  };
  const fresh = (op: string, type: string, args: readonly Value[] = [], aux = 0n) => func.newValue(current!, op, type, args, aux);
  const forward = (block: Block, variable: Variable) => {
    const value = func.newValue(block, 'FwdRef', variable === memory ? 'mem' : 'int64');
    pending.set(value, variable);
    return value;
  };
  const read = (variable: Variable): Value => {
    const known = vars.get(variable) ?? waiting.get(variable);
    if (known) return known;
    const value = forward(current!, variable);
    waiting.set(variable, value);
    return value;
  };
  const name = (value: Value, variable: Variable) => { if (!value.names.includes(variable.name)) value.names.push(variable.name); };
  function expr(node: GoExpr): Value {
    switch (node.kind) {
      case 'number': return func.constant('int64', node.value);
      case 'name': return read(node.name);
      case 'unary': return fresh(node.operator === '-' ? 'Neg64' : 'Com64', 'int64', [expr(node.operand)]);
      case 'binary': {
        const left = expr(node.left);
        const { right } = node;
        if (node.operator === '<<' || node.operator === '>>') return fresh(OPS[node.operator]!, 'int64', [left, func.constant('uint', (right as { value: bigint }).value)]);
        if (node.operator === '&^') return fresh('And64', 'int64', [left, fresh('Com64', 'int64', [expr(right)])]);
        const other = expr(right);
        return fresh(OPS[node.operator]!, 'int64', [left, other]);
      }
    }
  }
  function exit(): void {
    const value = read(result);
    const state = read(memory);
    const made = fresh('MakeResult', 'int64,mem', [value, state]);
    const block = finish()!;
    block.kind = 'Ret';
    setControl(block, made);
  }
  function run(statements: readonly GoStatement[]): void {
    for (const node of statements) {
      if (node.kind === 'assign') {
        if (dead.has(node)) { func.constant('int', 0n); continue; }
        if (node.value.kind === 'name' && node.value.name === node.target) continue;
        const value = expr(node.value);
        vars.set(node.target, value);
        name(value, node.target);
      } else if (node.kind === 'return') {
        vars.set(result, expr(node.value));
        exit();
      } else {
        const after = func.newBlock('Plain');
        const then = node.then.length ? func.newBlock('Plain') : after;
        const otherwise = node.otherwise.length ? func.newBlock('Plain') : after;
        const { operator } = node.condition;
        const [left, right] = [expr(node.condition.left), expr(node.condition.right)];
        const op = { '==': 'Eq64', '!=': 'Neq64', '<': 'Less64', '>': 'Less64', '<=': 'Leq64', '>=': 'Leq64' }[operator]!;
        const test = fresh(op, 'bool', operator.startsWith('>') ? [right, left] : [left, right]);
        const block = finish()!;
        block.kind = 'If';
        setControl(block, test);
        addEdge(block, then);
        addEdge(block, otherwise);
        for (const [target, body] of [[then, node.then], [otherwise, node.otherwise]] as const) {
          if (target === after) continue;
          start(target);
          run(body);
          const done = finish();
          if (done) addEdge(done, after);
        }
        start(after);
      }
    }
  }
  const memoryStart = fresh('InitMem', 'mem');
  const [pointer] = [fresh('SP', 'uintptr'), fresh('SB', 'uintptr')];
  vars.set(memory, memoryStart);
  for (const _ of [...source.params, result]) fresh('LocalAddr', '*int64', [pointer!, memoryStart]);
  for (const param of source.params) {
    const value = fresh('Arg', 'int64');
    value.symbol = param.name;
    vars.set(param, value);
    name(value, param);
  }
  vars.set(result, func.constant('int64', 0n));
  run(source.body);
  if (current) exit();

  // Every read that crossed the start of a block becomes a phi, or a copy when there is only one candidate.
  const blocks = reachable(func);
  const work: Value[] = [];
  for (const block of func.blocks) {
    for (const value of block.values) {
      const variable = pending.get(value);
      if (!variable) continue;
      work.push(value);
      const known = defined.get(block)!;
      if (!known.has(variable)) known.set(variable, value);
    }
  }
  const outgoing = (from: Block, variable: Variable): Value => {
    let block = from;
    for (;;) {
      const known = defined.get(block)!.get(variable);
      if (known) return known;
      if (block.preds.length !== 1) break;
      block = block.preds[0]!.block;
      if (!blocks.has(block)) break;
    }
    const value = forward(block, variable);
    defined.get(block)!.set(variable, value);
    work.push(value);
    return value;
  };
  for (let value = work.pop(); value; value = work.pop()) {
    const variable = pending.get(value)!;
    if (variable !== memory && variable !== result) name(value, variable);
    if (!blocks.has(value.block)) { value.op = 'Unknown'; continue; }
    const args = value.block.preds.map((edge) => outgoing(edge.block, variable));
    const others = new Set(args.filter((arg) => arg !== value));
    value.op = others.size > 1 ? 'Phi' : 'Copy';
    addArgs(value, others.size > 1 ? args : [...others]);
  }
  removeCopies(func);
  deadCode(func);
  joinBlocks(func);
  deadCode(func);
  return func;
}
