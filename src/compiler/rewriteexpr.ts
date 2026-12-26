import { T } from '../i18n';
import { opByName, type AuxKind } from './rewriteops';

// The Go expressions inside a rewrite rule: the condition behind && and the numbers in [ ]. In Go's compiler this text
// is copied into the generated file and compiled there. The lab reads it itself: it checks the types and computes.

/** What a name inside a rule can stand for. */
export interface RuleValue {
  readonly op: string;
  readonly type: string;
  readonly aux: bigint;
  readonly uses: number;
  readonly args: readonly RuleValue[];
}
/** An integer type, `bool`, a constant without a type yet, or one of the three things only the compiler knows. */
export type ExprType = string;
export type Computed = bigint | boolean | string | RuleValue;
export type Names = ReadonlyMap<string, ExprType>;
export type Scope = ReadonlyMap<string, Computed>;

interface Part {
  readonly type: ExprType;
  /** The value, when it is known without running the rule. */
  readonly constant?: bigint;
}
export type Expr = Part & (
  | { readonly kind: 'number'; readonly text: string }
  | { readonly kind: 'name'; readonly text: string }
  | { readonly kind: 'truth'; readonly value: boolean }
  | { readonly kind: 'op'; readonly op: string; readonly text: string }
  | { readonly kind: 'field'; readonly of: Expr; readonly field: string }
  | { readonly kind: 'method'; readonly of: Expr; readonly field: string }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly Expr[] }
  | { readonly kind: 'group'; readonly inner: Expr }
  | { readonly kind: 'unary'; readonly operator: string; readonly operand: Expr }
  | { readonly kind: 'binary'; readonly operator: string; readonly left: Expr; readonly right: Expr }
);

/** Thrown while a rule runs, where Go's compiler itself would crash. */
export class RulePanic extends Error {}

const INTEGER: Readonly<Record<string, readonly [number, boolean]>> = {
  int8: [8, true], int16: [16, true], int32: [32, true], int64: [64, true], int: [64, true],
  uint8: [8, false], uint16: [16, false], uint32: [32, false], uint64: [64, false], uint: [64, false],
};
const CONST = 'constant';
export const isInteger = (type: ExprType) => type in INTEGER;
export function fit(value: bigint, type: ExprType): bigint {
  const [width, signed] = INTEGER[type] ?? [64, true];
  return signed ? BigInt.asIntN(width, value) : BigInt.asUintN(width, value);
}

const bitLength = (value: bigint, width: number) => value === 0n ? 0 : BigInt.asUintN(width, value).toString(2).length;
const trailing = (value: bigint, width: number) => {
  let count = 0;
  while (count < width && ((value >> BigInt(count)) & 1n) === 0n) count++;
  return count;
};
export function isNonNegative(value: RuleValue): boolean {
  const { op, args } = value;
  if (/^Const\d+$/.test(op)) return value.aux >= 0n;
  if (/^Rsh(64|32)Ux64$/.test(op)) return args[1]!.op === 'Const64' && args[1]!.aux > 0n;
  if (/^Rsh\d+x64$/.test(op)) return isNonNegative(args[0]!);
  if (/^And\d+$/.test(op)) return isNonNegative(args[0]!) || isNonNegative(args[1]!);
  if (/^(Mod|Div|Or|Xor)\d+$/.test(op)) return isNonNegative(args[0]!) && isNonNegative(args[1]!);
  return false;
}
interface Helper { readonly params: readonly ExprType[]; readonly result: ExprType; readonly run: (...args: never[]) => Computed }
const log = (width: number): Helper => ({ params: [`int${width}`], result: 'int64', run: (n: bigint) => BigInt(bitLength(n, width) - 1) });
const small = (width: number): Helper => ({ params: ['int64'], result: 'bool', run: (n: bigint) => BigInt.asIntN(width, n) === n });
/** The helpers of Go's rewrite.go that the lab knows. */
export const helpers: Readonly<Record<string, Helper>> = {
  isPowerOfTwo: { params: ['signed'], result: 'bool', run: (n: bigint) => n > 0n && (n & (n - 1n)) === 0n },
  log64: log(64), log32: log(32), log16: log(16), log8: log(8), is32Bit: small(32), is16Bit: small(16), is8Bit: small(8),
  ntz64: { params: ['int64'], result: 'int', run: (n: bigint) => BigInt(trailing(n, 64)) },
  nlz64: { params: ['int64'], result: 'int', run: (n: bigint) => BigInt(64 - bitLength(n, 64)) },
  oneBit: { params: ['int64'], result: 'bool', run: (n: bigint) => n !== 0n && (BigInt.asUintN(64, n) & BigInt.asUintN(64, n - 1n)) === 0n },
  b2i: { params: ['bool'], result: 'int64', run: (value: boolean) => value ? 1n : 0n },
  b2i32: { params: ['bool'], result: 'int32', run: (value: boolean) => value ? 1n : 0n },
  isNonNegative: { params: ['value'], result: 'bool', run: (value: RuleValue) => isNonNegative(value) },
  shiftIsBounded: { params: ['value'], result: 'bool', run: (value: RuleValue) => value.aux !== 0n },
};
const FIELDS: Readonly<Record<string, readonly [ExprType, (value: RuleValue) => Computed]>> = {
  Op: ['op', (value) => value.op], Uses: ['int32', (value) => BigInt(value.uses)], Type: ['type', (value) => value.type], AuxInt: ['int64', (value) => value.aux],
};
const METHODS: Readonly<Record<string, readonly [ExprType, (type: string) => Computed]>> = {
  IsSigned: ['bool', (type) => INTEGER[type]?.[1] ?? false], IsInteger: ['bool', (type) => type in INTEGER], IsBoolean: ['bool', (type) => type === 'bool'],
  Size: ['int64', (type) => BigInt(type in INTEGER ? INTEGER[type]![0] / 8 : type === 'bool' ? 1 : 0)],
};

const LEVELS: Readonly<Record<string, number>> = {
  '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 3, '<=': 3, '>': 3, '>=': 3, '+': 4, '-': 4, '|': 4, '^': 4,
  '*': 5, '/': 5, '%': 5, '<<': 5, '>>': 5, '&': 5, '&^': 5,
};
const TOKEN = /\s+|0[xX][0-9a-fA-F]+|\d+|[A-Za-z_]\w*|<<|>>|&\^|&&|\|\||[=!<>]=|[-+*/%&|^<>!().,]/y;

/** `fail` reports a mistake at the place of the rule. */
export function parseExpr(text: string, names: Names, fail: (message: string) => never): Expr {
  const tokens: string[] = [];
  for (let at = 0; at < text.length;) {
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(text);
    if (!match) fail(T('条件和方括号里写的是 Go 的表达式，这里读不懂：{#0}', text[at]!));
    if (match[0].trim()) tokens.push(match[0]);
    at += match[0].length;
  }
  let at = 0;
  let depth = 0;
  const peek = () => tokens[at];
  const expect = (token: string) => {
    if (tokens[at] !== token) fail(T('表达式 {#0} 里缺少 {#1}。', text.trim(), token));
    at++;
  };
  const wrongTypes = (operator: string, left: ExprType, right: ExprType): never =>
    fail(T('{#0} 两边的类型对不上：{#1} 和 {#2}。Go 不会自动换类型，要写明，例如 int64(c)。', operator, shown(left), shown(right)));
  const inRange = (value: bigint, type: ExprType) => {
    if (fit(value, type) !== value) fail(T('常数 {#0} 放不进 {#1}。', value.toString(), type));
  };
  const settle = (node: Expr, type: ExprType): Expr => {
    if (node.type !== CONST) return node;
    inRange(node.constant!, type);
    return { ...node, type } as Expr;
  };
  function primary(): Expr {
    const token = tokens[at++];
    if (token === undefined) return fail(T('表达式 {#0} 没有写完。', text.trim()));
    if (token === '(') {
      const inner = binary(1);
      expect(')');
      return { kind: 'group', inner, type: inner.type, constant: inner.constant };
    }
    if (/^\d/.test(token)) return { kind: 'number', text: token, type: CONST, constant: BigInt(token) };
    if (!/^[A-Za-z_]/.test(token)) return fail(T('表达式 {#0} 里，这个位置不能写 {#1}。', text.trim(), token));
    if (token === 'true' || token === 'false') return { kind: 'truth', value: token === 'true', type: 'bool' };
    if (peek() === '(') {
      at++;
      const args: Expr[] = [];
      while (peek() !== ')') {
        args.push(binary(1));
        if (peek() !== ')') expect(',');
      }
      at++;
      return call(token, args);
    }
    let node: Expr;
    const known = names.get(token);
    if (known !== undefined) node = { kind: 'name', text: token, type: known };
    else {
      const op = /^Op(AMD64)?(\w+)$/.exec(token);
      const info = op && opByName.get(op[2]!);
      if (!info || (info.file === 'AMD64') !== Boolean(op[1])) return fail(T('条件里用到的 {#0} 没有定义：它既不是规则左边出现过的名字，也不是这里认识的函数或操作码。', token));
      node = { kind: 'op', op: info.name, text: token, type: 'op' };
    }
    while (peek() === '.') {
      const field = tokens[at + 1] ?? '';
      at += 2;
      if (node.type === 'value' && field in FIELDS) node = { kind: 'field', of: node, field, type: FIELDS[field]![0] };
      else if (node.type === 'type' && field in METHODS) {
        expect('(');
        expect(')');
        node = { kind: 'method', of: node, field, type: METHODS[field]![0] };
      } else return fail(T('{#0} 后面不能写 .{#1}。值可以问 Op、Uses、Type、AuxInt，类型可以问 IsSigned()、Size()。', token, field));
    }
    return node;
  }
  function call(name: string, args: Expr[]): Expr {
    if (name in INTEGER) {
      const [value] = args;
      if (args.length !== 1 || !value || !(value.type === CONST || isInteger(value.type))) return fail(T('{#0}(…) 要一个整数。', name));
      if (value.constant !== undefined) inRange(value.constant, name);
      return { kind: 'call', name, args: [settle(value, name)], type: name, constant: value.constant };
    }
    const helper = Object.hasOwn(helpers, name) ? helpers[name]! : undefined;
    if (!helper) return fail(T('这里不认识函数 {#0}。可以用的有：{#1}。', name, [...Object.keys(helpers), 'int8', 'int32', 'int64', 'uint64'].join(', ')));
    if (args.length !== helper.params.length) fail(T('函数 {#0} 要一个参数。', name));
    const typed = args.map((arg, index) => {
      const wanted = helper.params[index]!;
      if (wanted === 'signed') {
        if (!/^int\d+$/.test(arg.type)) return fail(T('函数 {#0} 要 {#1}，这里给的是 {#2}。', name, 'int8/int16/int32/int64', shown(arg.type)));
        return arg;
      }
      const ready = isInteger(wanted) ? settle(arg, wanted) : arg;
      if (ready.type !== wanted) return fail(T('函数 {#0} 要 {#1}，这里给的是 {#2}。', name, shown(wanted), shown(arg.type)));
      return ready;
    });
    return { kind: 'call', name, args: typed, type: helper.result };
  }
  function unary(): Expr {
    if (++depth > 40) fail(T('表达式套得太深。'));
    try {
      const token = peek();
      if (token !== '-' && token !== '+' && token !== '^' && token !== '!') return primary();
      at++;
      const operand = unary();
      if (token === '!') {
        if (operand.type !== 'bool') fail(T('! 后面要一个真假值，这里是 {#0}。', shown(operand.type)));
        return { kind: 'unary', operator: token, operand, type: 'bool' };
      }
      if (operand.type !== CONST && !isInteger(operand.type)) fail(T('{#0} 后面要一个整数，这里是 {#1}。', token, shown(operand.type)));
      const constant = operand.constant === undefined ? undefined : token === '-' ? -operand.constant : token === '^' ? operand.type === CONST ? ~operand.constant : fit(~operand.constant, operand.type) : operand.constant;
      if (constant !== undefined && operand.type !== CONST) inRange(constant, operand.type);
      return { kind: 'unary', operator: token, operand, type: operand.type, constant };
    } finally {
      depth--;
    }
  }
  function binary(lowest: number): Expr {
    let left = unary();
    for (;;) {
      const operator = peek();
      const level = operator === undefined ? 0 : LEVELS[operator] ?? 0;
      if (level < lowest || level === 0) return left;
      at++;
      left = join(operator!, left, binary(level + 1));
    }
  }
  function join(operator: string, first: Expr, second: Expr): Expr {
    let left = first;
    let right = second;
    if (operator === '&&' || operator === '||') {
      if (left.type !== 'bool' || right.type !== 'bool') wrongTypes(operator, left.type, right.type);
      return { kind: 'binary', operator, left, right, type: 'bool' };
    }
    if (operator === '<<' || operator === '>>') {
      if (left.type !== CONST && !isInteger(left.type) || right.type !== CONST && !isInteger(right.type)) wrongTypes(operator, left.type, right.type);
      if (right.constant !== undefined && (right.constant < 0n || right.constant > 200n)) fail(T('移位的位数 {#0} 不行。', right.constant.toString()));
      if (left.type === CONST && right.constant === undefined) left = settle(left, 'int64');
    } else {
      if (left.type === CONST && isInteger(right.type)) left = settle(left, right.type);
      if (right.type === CONST && isInteger(left.type)) right = settle(right, left.type);
      if (left.type !== right.type) wrongTypes(operator, left.type, right.type);
    }
    const number = left.type === CONST || isInteger(left.type);
    if (LEVELS[operator] === 3) {
      if (!number && operator !== '==' && operator !== '!=') wrongTypes(operator, left.type, right.type);
      return { kind: 'binary', operator, left, right, type: 'bool' };
    }
    if (!number) wrongTypes(operator, left.type, right.type);
    if ((operator === '/' || operator === '%') && right.constant === 0n) fail(T('表达式 {#0} 里除以了 0。', text.trim()));
    const constant = left.constant === undefined || right.constant === undefined ? undefined : compute(operator, left.constant, right.constant);
    if (constant !== undefined && left.type !== CONST) inRange(constant, left.type);
    return { kind: 'binary', operator, left, right, type: left.type, constant };
  }
  const result = binary(1);
  if (at < tokens.length) fail(T('表达式 {#0} 里多出了 {#1}。', text.trim(), tokens[at]!));
  return result;
}

const shown = (type: ExprType) => type === CONST ? T('没写类型的常数') : type === 'value' ? T('一个值') : type === 'type' ? T('一个类型') : type === 'op' ? T('一个操作码') : type;
export const typeText = shown;
/** The type an expression gets in the place for the number of an operation. */
export function assignable(expr: Expr, aux: AuxKind | 'int32'): boolean {
  const wanted = aux === 'off' ? 'int32' : aux;
  if (wanted === 'bool') return expr.type === 'bool';
  return expr.type === wanted || expr.type === CONST && fit(expr.constant!, wanted) === expr.constant;
}

function compute(operator: string, a: bigint, b: bigint): bigint {
  switch (operator) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return a / b;
    case '%': return a % b;
    case '&': return a & b;
    case '|': return a | b;
    case '^': return a ^ b;
    case '&^': return a & ~b;
    case '<<': return a << b;
    default: return a >> b;
  }
}

export function evaluate(expr: Expr, scope: Scope): Computed {
  if (expr.constant !== undefined) return expr.constant;
  switch (expr.kind) {
    case 'number': return expr.constant!;
    case 'truth': return expr.value;
    case 'op': return expr.op;
    case 'name': return scope.get(expr.text)!;
    case 'group': return evaluate(expr.inner, scope);
    case 'field': return FIELDS[expr.field]![1](evaluate(expr.of, scope) as RuleValue);
    case 'method': return METHODS[expr.field]![1](evaluate(expr.of, scope) as string);
    case 'call': {
      const args = expr.args.map((arg) => evaluate(arg, scope));
      return expr.name in INTEGER ? fit(args[0] as bigint, expr.name) : (helpers[expr.name]!.run as (...values: Computed[]) => Computed)(...args);
    }
    case 'unary': {
      const value = evaluate(expr.operand, scope);
      if (expr.operator === '!') return !value;
      const number = value as bigint;
      return fit(expr.operator === '-' ? -number : expr.operator === '^' ? ~number : number, expr.type);
    }
    case 'binary': {
      const { operator } = expr;
      const left = evaluate(expr.left, scope);
      if (operator === '&&') return left && evaluate(expr.right, scope);
      if (operator === '||') return left || evaluate(expr.right, scope);
      const right = evaluate(expr.right, scope);
      if (operator === '==') return left === right;
      if (operator === '!=') return left !== right;
      const [a, b] = [left as bigint, right as bigint];
      if (operator === '<') return a < b;
      if (operator === '<=') return a <= b;
      if (operator === '>') return a > b;
      if (operator === '>=') return a >= b;
      if ((operator === '/' || operator === '%') && b === 0n) throw new RulePanic('divide');
      if (operator === '<<' || operator === '>>') {
        if (b < 0n) throw new RulePanic('shift');
        const width = BigInt(INTEGER[expr.type]![0]);
        if (b >= width) return operator === '<<' || a >= 0n ? 0n : -1n;
      }
      return fit(compute(operator, a, b), expr.type);
    }
  }
}

/** Names of the rule that an expression uses. */
export function namesIn(expr: Expr, found: string[] = []): string[] {
  switch (expr.kind) {
    case 'name': found.push(expr.text); break;
    case 'group': namesIn(expr.inner, found); break;
    case 'field': case 'method': namesIn(expr.of, found); break;
    case 'call': expr.args.forEach((arg) => namesIn(arg, found)); break;
    case 'unary': namesIn(expr.operand, found); break;
    case 'binary': namesIn(expr.left, found); namesIn(expr.right, found); break;
    default:
  }
  return found;
}

/* The spaces around operators follow gofmt: they depend on how deep an operator stands and on its neighbours. */
function mix(expr: Expr & { kind: 'binary' }): [boolean, boolean, number] {
  let [four, five, problem] = [LEVELS[expr.operator] === 4, LEVELS[expr.operator] === 5, 0];
  const add = (part: Expr) => {
    if (part.kind !== 'binary') return;
    const [a, b, c] = mix(part);
    [four, five, problem] = [four || a, five || b, Math.max(problem, c)];
  };
  add(expr.left);
  add(expr.right);
  if (expr.right.kind === 'unary') {
    const pair = expr.operator + expr.right.operator;
    if (pair === '&^') problem = 5;
    else if (pair === '++' || pair === '--') problem = Math.max(problem, 4);
  }
  return [four, five, problem];
}
export function printExpr(expr: Expr, depth = 1): string {
  switch (expr.kind) {
    case 'number': case 'name': case 'op': return expr.text;
    case 'truth': return String(expr.value);
    // Go's printer writes only one pair of parentheses around another.
    case 'group': return expr.inner.kind === 'group' ? printExpr(expr.inner, depth) : `(${printExpr(expr.inner, Math.max(1, depth - 1))})`;
    case 'field': return `${printExpr(expr.of)}.${expr.field}`;
    case 'method': return `${printExpr(expr.of)}.${expr.field}()`;
    case 'call': return `${expr.name}(${expr.args.map((arg) => printExpr(arg, depth)).join(', ')})`;
    case 'unary': return expr.operator + printExpr(expr.operand, depth);
    case 'binary': {
      const level = LEVELS[expr.operator]!;
      const [four, five, problem] = mix(expr);
      const cutoff = problem > 0 ? problem + 1 : four && five ? depth === 1 ? 5 : 4 : depth === 1 ? 6 : 4;
      const space = level < cutoff ? ' ' : '';
      const same = expr.left.kind === 'binary' && LEVELS[expr.left.operator] === level;
      return `${printExpr(expr.left, depth + (same ? 0 : 1))}${space}${expr.operator}${space}${printExpr(expr.right, depth + 1)}`;
    }
  }
}
