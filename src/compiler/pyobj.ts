// Python objects as CPython 3.8 keeps them on a 64-bit machine (原书第 19 讲): head, type, size, references.
// Pure functions only.
import { pyFloatText, pyStringText } from './pyconst';
import type { PyCode } from './pycomp';

interface Head {
  /** What the program makes is numbered 1, 2, 3 …; constants and what belongs to the interpreter count downwards from −1. */
  id: number;
  cls: PyTypeObj;
  /** Used all over the interpreter, so its count says nothing about the program. */
  shared?: boolean;
}
export type PyTypeObj = Head & {
  k: 'type'; name: string; qualname: string; user: boolean;
  bases?: PyObj; base?: PyTypeObj; mro: PyTypeObj[]; /** The same order as a tuple of the program. */ order?: PyObj; dict: Map<string, PyObj>;
};
export type PyFuncObj = Head & { k: 'func'; code: PyCodeObj; defaults?: PyTupleObj; closure?: PyTupleObj; name: string; qualname: string; doc?: PyObj; dict: Map<string, PyObj> };
export type PyCodeObj = Head & { k: 'code'; code: PyCode; /** Code objects with equal constants share one table. */ table: PyTupleObj };
export type PyTupleObj = Head & { k: 'tuple'; items: PyObj[] };
export type PyCellObj = Head & { k: 'cell'; value?: PyObj };
export type PyIterObj = Head & { k: 'iter'; of?: PyObj; next: number; stop: number; step: number };
export type PyInstance = Head & { k: 'instance'; dict: Map<string, PyObj> };
export type PyObj =
  | PyTypeObj | PyFuncObj | PyCodeObj | PyTupleObj | PyCellObj | PyIterObj | PyInstance
  | Head & (
    | { k: 'int'; v: bigint } | { k: 'bool'; v: boolean } | { k: 'float'; v: number } | { k: 'str'; v: string } | { k: 'none' } | { k: 'notimpl' }
    | { k: 'list'; items: PyObj[]; allocated: number }
    | { k: 'range'; start: PyObj; stop: PyObj; step: PyObj }
    | { k: 'builtin'; name: string; self?: PyObj }
    | { k: 'method'; func: PyObj; self: PyObj }
    | { k: 'super'; start: PyTypeObj; self: PyObj; selfType: PyTypeObj }
  );

/** The first user class above `object` brings the fields for the dictionary and for weak references. */
const bringsFields = (type: PyTypeObj) => type.user && !type.base?.user;

/** Everything an object points to and counts, as often as it does. */
export function pyRefs(object: PyObj): PyObj[] {
  switch (object.k) {
    case 'tuple': case 'list': return object.items;
    case 'range': return [object.start, object.stop, object.step];
    case 'iter': return object.of ? [object.of] : [];
    case 'func': return [object.code, ...(object.defaults ? [object.defaults] : []), ...(object.closure ? [object.closure] : []), ...(object.doc ? [object.doc] : []), ...object.dict.values()];
    case 'code': return [object.table];
    case 'builtin': return object.self ? [object.self] : [];
    case 'method': return [object.func, object.self];
    case 'cell': return object.value ? [object.value] : [];
    case 'instance': return [object.cls, ...object.dict.values()];
    // Two descriptors, __dict__ and __weakref__, point back to the class that brings the fields.
    case 'type': return [...(object.bases ? [object.bases] : []), ...(object.base ? [object.base] : []), ...(object.order ? [object.order] : []), ...object.dict.values(), ...(bringsFields(object) ? [object, object] : [])];
    case 'super': return [object.start, object.self, object.selfType];
    default: return [];
  }
}

export const PY_DIGIT = 30n;
/** An int is written in digits of 30 bits, the lowest first. */
export function pyDigits(value: bigint): bigint[] {
  const digits: bigint[] = [];
  for (let rest = value < 0n ? -value : value; rest; rest >>= PY_DIGIT) digits.push(rest & ((1n << PY_DIGIT) - 1n));
  return digits;
}
const widest = (text: string) => [...text].reduce((max, char) => Math.max(max, char.codePointAt(0)!), 0);

export interface PyField { name: string; bytes: number; value: string; /** Before the address the pointers use. */ before?: boolean; /** Kept somewhere else in memory. */ apart?: boolean }
const GC: PyField = { name: 'PyGC_Head', bytes: 16, value: '', before: true };
const head = (object: PyObj, count: string): PyField[] => [{ name: 'ob_refcnt', bytes: 8, value: count }, { name: 'ob_type', bytes: 8, value: `→ ${object.cls.name}` }];
/** The fields of the kinds whose layout the page draws; together they are as long as sys.getsizeof says. */
export function pyLayout(object: PyObj, count: string): PyField[] | undefined {
  const start = head(object, count);
  switch (object.k) {
    case 'none': case 'notimpl': return start;
    case 'int': case 'bool': {
      const value = object.k === 'int' ? object.v : object.v ? 1n : 0n;
      const digits = pyDigits(value);
      return [...start, { name: 'ob_size', bytes: 8, value: String(value < 0n ? -digits.length : digits.length) }, ...digits.map((digit, index) => ({ name: `ob_digit[${index}]`, bytes: 4, value: String(digit) }))];
    }
    case 'float': return [...start, { name: 'ob_fval', bytes: 8, value: pyFloatText(object.v) }];
    case 'str': {
      const top = widest(object.v);
      const [wide, length] = [top < 256 ? 1 : top < 65536 ? 2 : 4, [...object.v].length];
      return [...start, { name: 'length', bytes: 8, value: String(length) }, { name: 'hash', bytes: 8, value: '' }, { name: 'state', bytes: 8, value: '' }, { name: 'wstr', bytes: 8, value: '' },
        ...(top < 128 ? [] : [{ name: 'utf8_length', bytes: 8, value: '' }, { name: 'utf8', bytes: 8, value: '' }, { name: 'wstr_length', bytes: 8, value: '' }]),
        { name: 'data', bytes: (length + 1) * wide, value: pyStringText(object.v) }];
    }
    case 'tuple': return [GC, ...start, { name: 'ob_size', bytes: 8, value: String(object.items.length) }, ...object.items.map((item, index) => ({ name: `ob_item[${index}]`, bytes: 8, value: pyPointer(item) }))];
    case 'list': return [GC, ...start, { name: 'ob_size', bytes: 8, value: String(object.items.length) }, { name: 'ob_item', bytes: 8, value: '→' }, { name: 'allocated', bytes: 8, value: String(object.allocated) },
      ...Array.from({ length: object.allocated }, (_, index) => ({ name: `[${index}]`, bytes: 8, value: object.items[index] ? pyPointer(object.items[index]) : '', apart: true }))];
    case 'instance': return !object.cls.user ? start : [GC, ...start, { name: '__dict__', bytes: 8, value: `{${[...object.dict].map(([name, value]) => `${name}: ${pyPointer(value)}`).join(', ')}}` }, { name: '__weakref__', bytes: 8, value: '' }];
    default: return undefined;
  }
}
/** sys.getsizeof: the object itself, without what it points to. */
export function pySize(object: PyObj): number {
  switch (object.k) {
    case 'func': return 136;
    case 'method': return 64;
    case 'builtin': return 72;
    case 'type': return object.user ? 1064 : 416;
    case 'range': case 'iter': return 48;
    case 'cell': return 40;
    case 'super': return 56;
    case 'code': return 0;
    default: return pyLayout(object, '')!.reduce((sum, field) => sum + field.bytes, 0);
  }
}

const pyTupleText = (object: PyTupleObj): string => `(${object.items.map(pyPointer).join(', ')}${object.items.length === 1 ? ',' : ''})`;
const cut = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);
/** A pointer as the page writes it: small values as themselves, the rest by type and number. */
export function pyPointer(object: PyObj): string {
  switch (object.k) {
    case 'none': return 'None';
    case 'notimpl': return 'NotImplemented';
    case 'bool': return object.v ? 'True' : 'False';
    case 'int': return cut(String(object.v), 22);
    case 'float': return pyFloatText(object.v);
    case 'str': return cut(pyStringText(object.v), 24);
    case 'type': return object.name;
    case 'builtin': return `${object.name}()`;
    case 'tuple': return cut(pyTupleText(object), 24);
    case 'code': return `<code ${object.code.name}>`;
    default: { const text = object.k === 'func' ? `${object.qualname}()` : object.cls.name; return object.id > 0 ? `${text} #${object.id}` : text; }
  }
}
/** What is inside, one level deep and without running any method of the program. */
export function pyInside(object: PyObj): string {
  switch (object.k) {
    case 'tuple': return pyTupleText(object);
    case 'list': return `[${object.items.map(pyPointer).join(', ')}]`;
    case 'instance': return [...object.dict].map(([name, value]) => `${name} = ${pyPointer(value)}`).join(', ');
    case 'func': return `${object.qualname}()`;
    case 'method': return `${object.func.k === 'func' ? object.func.qualname : pyPointer(object.func)} + ${pyPointer(object.self)}`;
    case 'cell': return object.value ? pyPointer(object.value) : '';
    case 'super': return `${object.start.name}, ${pyPointer(object.self)}`;
    case 'range': return `${pyPointer(object.start)}, ${pyPointer(object.stop)}`;
    case 'iter': return object.of ? pyPointer(object.of) : '';
    case 'type': return object.bases?.k === 'tuple' ? `(${object.bases.items.map((base) => (base as PyTypeObj).name).join(', ')})` : '';
    default: return pyPointer(object);
  }
}

/** The order in which classes are searched (C3); undefined when there is none. */
export function pyLinearize(type: PyTypeObj, bases: PyTypeObj[]): PyTypeObj[] | undefined {
  const lists = [...bases.map((base) => [...base.mro]), [...bases]];
  const order = [type];
  while (lists.some((list) => list.length)) {
    const next = lists.find((list) => list.length && !lists.some((other) => other.indexOf(list[0]) > 0))?.[0];
    if (!next) return undefined;
    order.push(next);
    for (const list of lists) if (list[0] === next) list.shift();
  }
  return order;
}
