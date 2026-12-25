// Numbers and strings while a Python program runs: what the C functions behind the slots compute in CPython 3.8. Pure functions only.
import { pyFloatDivmod, pyTrueDivide } from './pyconst';
import type { PyBinary } from './pylang';

/** An exception of Python, with the text CPython gives it. */
export class PyRaise extends Error {
  /** Where it came up first. */
  line?: number;
  constructor(readonly kind: string, readonly text: string) { super(`${kind}: ${text}`); }
}
/** The page does not go on here, though Python would. */
export class PyStop extends Error {}
export const PY_BITS = 4096;

const zero = (text: string) => new PyRaise('ZeroDivisionError', text);
const floorDiv = (a: bigint, b: bigint) => { const quotient = a / b; return a % b !== 0n && (a < 0n) !== (b < 0n) ? quotient - 1n : quotient; };
const floorMod = (a: bigint, b: bigint) => { const rest = a % b; return rest !== 0n && (a < 0n) !== (b < 0n) ? rest + b : rest; };
const bits = (value: bigint) => (value < 0n ? -value : value).toString(2).length;
export const pyBits = bits;

/** A float result comes back as a number, an int result as a bigint; undefined when the page gives up. */
export function pyWhole(op: PyBinary, a: bigint, b: bigint): bigint | number | undefined {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return bits(a) + bits(b) > PY_BITS + 1 ? undefined : a * b;
    case '/': { if (!b) throw zero('division by zero'); const result = pyTrueDivide(a, b); if (result === undefined) throw new PyRaise('OverflowError', 'integer division result too large for a float'); return result; }
    case '//': if (!b) throw zero('integer division or modulo by zero'); return floorDiv(a, b);
    case '%': if (!b) throw zero('integer division or modulo by zero'); return floorMod(a, b);
    case '**': if (b < 0n) return pyReal('**', pyToFloat(a), pyToFloat(b)); return (a === 0n || a === 1n || a === -1n) ? (b ? (a === -1n && b % 2n === 0n ? 1n : a) : 1n) : b > BigInt(PY_BITS) || BigInt(bits(a)) * b > BigInt(PY_BITS) ? undefined : a ** b;
    case '<<': if (b < 0n) throw new PyRaise('ValueError', 'negative shift count'); return !a ? 0n : b > BigInt(PY_BITS) ? undefined : a << b;
    case '>>': if (b < 0n) throw new PyRaise('ValueError', 'negative shift count'); return b > 100_000n ? (a < 0n ? -1n : 0n) : a >> b;
    case '&': return a & b;
    case '|': return a | b;
    case '^': return a ^ b;
  }
}
export function pyToFloat(value: bigint): number {
  const result = Number(value);
  if (!Number.isFinite(result)) throw new PyRaise('OverflowError', 'int too large to convert to float');
  return result;
}
/** A float as a fraction with a power of two below. */
function fraction(value: number): [bigint, bigint] {
  let [top, below] = [value, 1n];
  while (!Number.isInteger(top)) { top *= 2; below *= 2n; }
  return [BigInt(top), below];
}
export function pyReal(op: PyBinary, a: number, b: number): number | undefined {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': if (!b) throw zero('float division by zero'); return a / b;
    case '//': if (!b) throw zero('float divmod()'); return Number.isFinite(a) && Number.isFinite(b) ? pyFloatDivmod(a, b)[0] : undefined;
    case '%': if (!b) throw zero('float modulo'); return Number.isFinite(a) && Number.isFinite(b) ? pyFloatDivmod(a, b)[1] : undefined;
    case '**': {
      if (b === 0 || a === 1) return 1;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined;
      if (a === 0 && b < 0) throw zero('0.0 cannot be raised to a negative power');
      if (a === 0) return Object.is(a, -0) && Number.isInteger(b) && b % 2 ? -0 : 0;
      // Only where the last digit does not depend on the math library of C.
      if (b === 0.5 && a > 0) return Math.sqrt(a);
      if (!Number.isInteger(b) || Math.abs(b) > 64) return undefined;
      const [top, below] = fraction(a);
      const power = BigInt(Math.abs(b));
      if (Number(power) * Math.max(bits(top), bits(below)) > 3000) return undefined;
      return b > 0 ? pyTrueDivide(top ** power, below ** power) : pyTrueDivide(top < 0n && power % 2n ? -(below ** power) : below ** power, (top < 0n ? -top : top) ** power);
    }
    default: return undefined;
  }
}

/** value with that many digits behind the point; ties go to the even digit, as in C. */
export function pyFixed(value: number, places: number): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'nan' : value < 0 ? '-inf' : 'inf';
  const [top, below] = fraction(Math.abs(value));
  const scaled = top * 10n ** BigInt(places);
  let whole = scaled / below;
  const twice = (scaled % below) * 2n;
  if (twice > below || (twice === below && whole % 2n)) whole += 1n;
  const digits = String(whole).padStart(places + 1, '0');
  return `${value < 0 || Object.is(value, -0) ? '-' : ''}${digits.slice(0, digits.length - places)}${places ? `.${digits.slice(-places)}` : ''}`;
}
export function pyCompareText(a: string, b: string): number {
  const [x, y] = [[...a], [...b]];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i].codePointAt(0)! - y[i].codePointAt(0)!;
  return x.length - y.length;
}
