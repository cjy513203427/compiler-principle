// Values of constants in Python and what CPython 3.8 computes with them while compiling. Pure functions only.
import { T } from '../i18n';
import { AutomataError } from './automata';
import type { PyBinary, PyConst, PyExpr, PyStmt, PyUnary } from './pylang';

const bits = (value: bigint) => (value < 0n ? -value : value).toString(2).length;
const size = (value: bigint) => (value === 0n ? 0 : bits(value));
const floorDiv = (a: bigint, b: bigint) => { const quotient = a / b; return a % b !== 0n && (a < 0n) !== (b < 0n) ? quotient - 1n : quotient; };
const floorMod = (a: bigint, b: bigint) => a - b * floorDiv(a, b);
const SAFE = 1n << 53n;
/** int / int, rounded once. */
export function pyTrueDivide(a: bigint, b: bigint): number | undefined {
  if (b === 0n) return undefined;
  const [x, y] = [a < 0n ? -a : a, b < 0n ? -b : b];
  const sign = (a < 0n) !== (b < 0n) ? -1 : 1;
  if (x < SAFE && y < SAFE) return x === 0n ? 0 : sign * (Number(x) / Number(y));
  const shift = Math.max(0, 66 - (bits(x) - bits(y)));
  const top = x << BigInt(shift);
  let quotient = top / y;
  if (top % y) quotient |= 1n;
  const result = Number(quotient) / 2 ** shift;
  return Number.isFinite(result) ? sign * result : undefined;
}
export function pyFloatDivmod(a: number, b: number): [number, number] {
  let mod = a % b;
  let div = (a - mod) / b;
  if (mod) { if ((b < 0) !== (mod < 0)) { mod += b; div -= 1; } } else mod = b < 0 ? -0 : 0;
  if (!div) return [a / b < 0 || Object.is(a / b, -0) ? -0 : 0, mod];
  const floor = Math.floor(div);
  return [div - floor > 0.5 ? floor + 1 : floor, mod];
}
/** The way Python writes a float. */
export function pyFloatText(value: number): string {
  if (Number.isNaN(value)) return 'nan';
  if (!Number.isFinite(value)) return value < 0 ? '-inf' : 'inf';
  if (Object.is(value, -0)) return '-0.0';
  const [mantissa, exponent] = value.toExponential().split('e');
  const power = Number(exponent);
  if (power < -4 || power >= 16) return `${mantissa}e${power < 0 ? '-' : '+'}${String(Math.abs(power)).padStart(2, '0')}`;
  const digits = mantissa.replace('-', '').replace('.', '');
  const sign = value < 0 ? '-' : '';
  if (power < 0) return `${sign}0.${'0'.repeat(-power - 1)}${digits}`;
  return `${sign}${digits.slice(0, power + 1).padEnd(power + 1, '0')}.${digits.slice(power + 1) || '0'}`;
}
export function pyStringText(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  const inner = [...value].map((char) => {
    if (char === '\\' || char === quote) return `\\${char}`;
    if (char === '\n') return '\\n';
    if (char === '\t') return '\\t';
    if (char === '\r') return '\\r';
    const code = char.codePointAt(0)!;
    return code < 32 || code === 127 ? `\\x${code.toString(16).padStart(2, '0')}` : char;
  }).join('');
  return `${quote}${inner}${quote}`;
}
export function pyRepr(value: PyConst): string {
  switch (value.t) {
    case 'none': return 'None';
    case 'bool': return value.v ? 'True' : 'False';
    case 'int': return String(value.v);
    case 'float': return pyFloatText(value.v);
    case 'str': return pyStringText(value.v);
    case 'tuple': return `(${value.items.map(pyRepr).join(', ')}${value.items.length === 1 ? ',' : ''})`;
  }
}
/** Equal keys share one place in the table of constants: 1, 1.0 and True stay apart. */
export const pyConstKey = (value: PyConst): string => (value.t === 'tuple' ? `(${value.items.map(pyConstKey).join()})` : `${value.t}:${pyRepr(value)}`);
export function pyTruth(value: PyConst): boolean {
  switch (value.t) {
    case 'none': return false;
    case 'bool': return value.v;
    case 'int': return value.v !== 0n;
    case 'float': return value.v !== 0;
    case 'str': return value.v !== '';
    case 'tuple': return value.items.length > 0;
  }
}

const whole = (value: PyConst) => (value.t === 'int' ? value.v : value.t === 'bool' ? (value.v ? 1n : 0n) : undefined);
const real = (value: PyConst) => (value.t === 'float' ? value.v : whole(value) === undefined ? undefined : Number(whole(value)));
const int = (v: bigint): PyConst => ({ t: 'int', v });
const float = (v: number | undefined): PyConst | undefined => (v === undefined ? undefined : { t: 'float', v });
const nested = (value: PyConst): number => (value.t === 'tuple' ? value.items.reduce((sum, item) => sum + 1 + nested(item), 0) : 0);

/** The limits keep constants small: 128 bits, 256 items, 4096 characters. Undefined: left for run time. */
export function pyFoldBinary(op: PyBinary, a: PyConst, b: PyConst): PyConst | undefined {
  const [x, y] = [whole(a), whole(b)];
  if (x !== undefined && y !== undefined) {
    if (a.t === 'bool' && b.t === 'bool' && '&|^'.includes(op)) return { t: 'bool', v: op === '&' ? a.v && b.v : op === '|' ? a.v || b.v : a.v !== b.v };
    switch (op) {
      case '+': return int(x + y);
      case '-': return int(x - y);
      case '*': return x && y && size(x) + size(y) > 128 ? undefined : int(x * y);
      case '/': return float(pyTrueDivide(x, y));
      case '//': return y ? int(floorDiv(x, y)) : undefined;
      case '%': return y ? int(floorMod(x, y)) : undefined;
      case '**':
        if (y < 0n) return undefined;
        if (x && y && (y >= 1n << 63n || size(x) > Math.floor(128 / Number(y)))) return undefined;
        return int(x === 0n ? (y ? 0n : 1n) : x ** y);
      case '<<': return y < 0n || (x && y && (y > 128n || size(x) > 128 - Number(y))) ? undefined : int(x ? x << y : 0n);
      case '>>': return y < 0n ? undefined : int(y > 100_000n ? (x < 0n ? -1n : 0n) : x >> y);
      case '&': return int(x & y);
      case '|': return int(x | y);
      case '^': return int(x ^ y);
    }
  }
  const [p, q] = [real(a), real(b)];
  if (p !== undefined && q !== undefined) {
    if (!Number.isFinite(p) && x !== undefined || !Number.isFinite(q) && y !== undefined) return undefined;
    switch (op) {
      case '+': return float(p + q);
      case '-': return float(p - q);
      case '*': return float(p * q);
      case '/': return q ? float(p / q) : undefined;
      case '//': return q ? float(pyFloatDivmod(p, q)[0]) : undefined;
      case '%': return q ? float(pyFloatDivmod(p, q)[1]) : undefined;
      default: return undefined;
    }
  }
  if (op === '+' && a.t === 'str' && b.t === 'str') return { t: 'str', v: a.v + b.v };
  if (op === '+' && a.t === 'tuple' && b.t === 'tuple') return { t: 'tuple', items: [...a.items, ...b.items] };
  if (op === '*' && (x === undefined) !== (y === undefined)) {
    const [count, many] = x === undefined ? [y!, a] : [x, b];
    if (many.t === 'str') return [...many.v].length && (count < 0n || count > BigInt(Math.floor(4096 / [...many.v].length))) ? undefined : { t: 'str', v: many.v && many.v.repeat(Number(count)) };
    if (many.t === 'tuple') {
      const length = many.items.length;
      if (length && (count < 0n || count > BigInt(Math.floor(256 / length)) || (count && nested(many) > Math.floor(1024 / Number(count))))) return undefined;
      return { t: 'tuple', items: length ? Array.from({ length: Number(count) }, () => many.items).flat() : [] };
    }
  }
  return undefined;
}
export function pyFoldUnary(op: PyUnary, a: PyConst): PyConst | undefined {
  if (op === 'not') return { t: 'bool', v: !pyTruth(a) };
  const x = whole(a);
  if (x !== undefined) return int(op === '-' ? -x : op === '~' ? ~x : x);
  if (a.t === 'float' && op !== '~') return float(op === '-' ? -a.v : a.v);
  return undefined;
}

export interface PyFolded { start: number; end: number; line: number; result: string }
/** What CPython 3.8 works out on the tree before it generates code (Python/ast_opt.c). */
export function pyFold(body: PyStmt[]): { body: PyStmt[]; folded: PyFolded[] } {
  const folded: PyFolded[] = [];
  const same = (expr: PyExpr) => ({ line: expr.line, start: expr.start, end: expr.end });
  const constant = (expr: PyExpr, value: PyConst): PyExpr => {
    folded.push({ ...same(expr), result: pyRepr(value) });
    return { kind: 'const', value, ...same(expr) };
  };
  const all = (items: PyExpr[]) => items.map((item) => visit(item));
  const constants = (items: PyExpr[]) => (items.every((item) => item.kind === 'const') ? items.map((item) => (item as { value: PyConst }).value) : undefined);
  /** A list that is only read is made as a tuple. */
  const iterated = (expr: PyExpr): PyExpr => {
    if (expr.kind !== 'list') return expr;
    const values = constants(expr.items);
    if (values) return constant(expr, { t: 'tuple', items: values });
    folded.push({ ...same(expr), result: '( … )' });
    return { kind: 'tuple', items: expr.items, ...same(expr) };
  };
  /** Inside a target only the parts that are read may be folded. */
  const target = (expr: PyExpr): PyExpr => {
    switch (expr.kind) {
      case 'attribute': return { ...expr, value: visit(expr.value) };
      case 'subscript': return { ...expr, value: visit(expr.value), index: visit(expr.index) };
      case 'tuple': case 'list': return { ...expr, items: expr.items.map(target) };
      default: return expr;
    }
  };
  function visit(expr: PyExpr): PyExpr {
    switch (expr.kind) {
      case 'const': case 'name': return expr;
      case 'binary': {
        const [left, right] = [visit(expr.left), visit(expr.right)];
        if (left.kind === 'const' && right.kind === 'const') {
          const powers = expr.op === '**' && real(left.value) !== undefined && real(right.value) !== undefined;
          const value = pyFoldBinary(expr.op, left.value, right.value);
          // Powers of floats differ in the last digit between C libraries.
          if (powers && !value && (left.value.t === 'float' || right.value.t === 'float' || (whole(right.value)! < 0n && whole(left.value)))) throw new AutomataError({ message: T('这一页不算小数的乘方，也不算负数次的乘方。'), start: expr.start, end: expr.end });
          if (value) return constant(expr, value);
        }
        return { ...expr, left, right };
      }
      case 'unary': {
        const value = visit(expr.value);
        if (value.kind === 'const') { const result = pyFoldUnary(expr.op, value.value); if (result) return constant(expr, result); }
        const opposite = ({ is: 'is not', 'is not': 'is', in: 'not in', 'not in': 'in' } as const);
        if (expr.op === 'not' && value.kind === 'compare' && value.ops.length === 1 && value.ops[0] in opposite) {
          const op = opposite[value.ops[0] as keyof typeof opposite];
          folded.push({ ...same(expr), result: op });
          return { ...value, ops: [op] };
        }
        return { ...expr, value };
      }
      case 'bool': return { ...expr, items: all(expr.items) };
      case 'compare': {
        const left = visit(expr.left);
        const items = all(expr.items);
        const last = expr.ops[expr.ops.length - 1];
        if (last === 'in' || last === 'not in') items.push(iterated(items.pop()!));
        return { ...expr, left, items };
      }
      case 'call': return { ...expr, callee: visit(expr.callee), args: all(expr.args) };
      case 'attribute': return { ...expr, value: visit(expr.value) };
      case 'subscript': {
        const [value, index] = [visit(expr.value), visit(expr.index)];
        if (value.kind === 'const' && index.kind === 'const') {
          const place = whole(index.value);
          const items: PyConst[] | undefined = value.value.t === 'tuple' ? value.value.items : value.value.t === 'str' ? [...value.value.v].map((v) => ({ t: 'str', v })) : undefined;
          const found = place === undefined ? undefined : items?.[Number(place < 0n ? BigInt(items.length) + place : place)];
          if (found) return constant(expr, found);
        }
        return { ...expr, value, index };
      }
      case 'tuple': {
        const items = all(expr.items);
        const values = constants(items);
        return values ? constant(expr, { t: 'tuple', items: values }) : { ...expr, items };
      }
      case 'list': return { ...expr, items: all(expr.items) };
      case 'lambda': return { ...expr, defaults: all(expr.defaults), body: visit(expr.body) };
      case 'if': return { ...expr, test: visit(expr.test), body: visit(expr.body), other: visit(expr.other) };
    }
  }
  const isDoc = (stmt: PyStmt | undefined) => stmt?.kind === 'expr' && stmt.value.kind === 'const' && stmt.value.value.t === 'str';
  /** A string that only came about by folding must not become a docstring. */
  const suite = (list: PyStmt[], outer = false): PyStmt[] => {
    const result = list.map(statement);
    const first = result[0];
    if (outer && isDoc(first) && !isDoc(list[0]) && first.kind === 'expr' && first.value.kind === 'const') result[0] = { ...first, value: { ...first.value, joined: true } };
    return result;
  };
  function statement(stmt: PyStmt): PyStmt {
    switch (stmt.kind) {
      case 'def': return { ...stmt, defaults: all(stmt.defaults), body: suite(stmt.body, true) };
      case 'class': return { ...stmt, bases: all(stmt.bases), body: suite(stmt.body, true) };
      case 'return': return { ...stmt, value: stmt.value && visit(stmt.value) };
      case 'assign': return { ...stmt, targets: stmt.targets.map(target), value: visit(stmt.value) };
      case 'augmented': return { ...stmt, target: target(stmt.target), value: visit(stmt.value) };
      case 'for': return { ...stmt, target: target(stmt.target), iter: iterated(visit(stmt.iter)), body: suite(stmt.body), other: suite(stmt.other) };
      case 'while': case 'if': return { ...stmt, test: visit(stmt.test), body: suite(stmt.body), other: suite(stmt.other) };
      case 'expr': return { ...stmt, value: visit(stmt.value) };
      default: return stmt;
    }
  }
  return { body: suite(body, true), folded };
}
