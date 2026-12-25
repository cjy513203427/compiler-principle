// The slots of the built-in types that this page uses, with the names of their C functions in CPython 3.8. Pure data and lookups.
import type { PyBinary, PyCompare, PyUnary } from './pylang';
import type { PyObj, PyTypeObj } from './pyobj';

export interface PyOperator { slot: string; dunder: string; reflected: string; inplace: string }
const operator = (slot: string, name: string): PyOperator => ({ slot: `nb_${slot}`, dunder: `__${name}__`, reflected: `__r${name}__`, inplace: `__i${name}__` });
export const PY_OPERATORS: Record<PyBinary, PyOperator> = {
  '+': operator('add', 'add'), '-': operator('subtract', 'sub'), '*': operator('multiply', 'mul'), '/': operator('true_divide', 'truediv'), '//': operator('floor_divide', 'floordiv'), '%': operator('remainder', 'mod'),
  '**': operator('power', 'pow'), '<<': operator('lshift', 'lshift'), '>>': operator('rshift', 'rshift'), '&': operator('and', 'and'), '|': operator('or', 'or'), '^': operator('xor', 'xor'),
};
export const PY_UNARIES: Record<Exclude<PyUnary, 'not'>, { slot: string; dunder: string }> = { '-': { slot: 'nb_negative', dunder: '__neg__' }, '+': { slot: 'nb_positive', dunder: '__pos__' }, '~': { slot: 'nb_invert', dunder: '__invert__' } };
export const PY_COMPARISONS: Partial<Record<PyCompare, { dunder: string; swapped: PyCompare }>> = {
  '<': { dunder: '__lt__', swapped: '>' }, '<=': { dunder: '__le__', swapped: '>=' }, '==': { dunder: '__eq__', swapped: '==' }, '!=': { dunder: '__ne__', swapped: '!=' }, '>': { dunder: '__gt__', swapped: '<' }, '>=': { dunder: '__ge__', swapped: '<=' },
};

const LONG: Record<string, string> = Object.fromEntries(['add', 'sub', 'mul', 'mod', 'pow', 'lshift', 'rshift', 'and', 'or', 'xor'].map((name) => [`__${name}__`, `long_${name}`]));
const NUMBERS: Record<string, Record<string, string>> = {
  int: { ...LONG, __truediv__: 'long_true_divide', __floordiv__: 'long_div' },
  float: { __add__: 'float_add', __sub__: 'float_sub', __mul__: 'float_mul', __truediv__: 'float_div', __floordiv__: 'float_floor_div', __mod__: 'float_rem', __pow__: 'float_pow' },
  str: { __mod__: 'unicode_mod' },
};
NUMBERS.bool = { ...NUMBERS.int, __and__: 'bool_and', __or__: 'bool_or', __xor__: 'bool_xor' };
const SEQUENCES: Record<string, { concat: string; repeat: string }> = { str: { concat: 'PyUnicode_Concat', repeat: 'unicode_repeat' }, list: { concat: 'list_concat', repeat: 'list_repeat' }, tuple: { concat: 'tupleconcat', repeat: 'tuplerepeat' } };
const COMPARE: Record<string, string> = { int: 'long_richcompare', bool: 'long_richcompare', float: 'float_richcompare', str: 'PyUnicode_RichCompare', list: 'list_richcompare', tuple: 'tuplerichcompare', range: 'range_richcompare', method: 'method_richcompare', builtin_function_or_method: 'meth_richcompare' };
const CALL: Record<string, string> = { function: 'function_call', type: 'type_call', method: 'method_call', builtin_function_or_method: 'PyCFunction_Call', method_descriptor: 'PyVectorcall_Call', wrapper_descriptor: 'wrapperdescr_call', 'method-wrapper': 'wrapper_call' };
export const pySequence = (type: PyTypeObj) => (type.user ? undefined : SEQUENCES[type.name]);
export const pyCompareSlot = (type: PyTypeObj) => COMPARE[type.name] ?? 'object_richcompare';

/** What the class or one of its bases defines under this name; built-in types keep their methods in the slots. */
export function pyLookup(type: PyTypeObj, name: string): { found: PyObj; from: PyTypeObj } | undefined {
  for (const from of type.mro) { const found = from.dict.get(name); if (found) return { found, from }; }
  return undefined;
}
export const pyDefines = (type: PyTypeObj, name: string) => type.user && pyLookup(type, name) !== undefined;
export const pyIsSubtype = (type: PyTypeObj, of: PyTypeObj) => type.mro.includes(of);

/** The C function in the slot of a binary operator. Classes of the program have one and the same function there. */
export function pyBinarySlot(type: PyTypeObj, op: PyBinary): string | undefined {
  const { slot, dunder, reflected } = PY_OPERATORS[op];
  if (type.user) return pyDefines(type, dunder) || pyDefines(type, reflected) ? `slot_${slot}` : undefined;
  return NUMBERS[type.name]?.[dunder];
}
export const pyCallSlot = (type: PyTypeObj) => (type.user ? (pyDefines(type, '__call__') ? 'slot_tp_call' : undefined) : CALL[type.name]);

/** Special methods a class of the program may define here. */
export const PY_SPECIAL = new Set(['__init__', '__new__', '__call__', '__str__', '__repr__', '__bool__', '__len__', '__getitem__', '__setitem__', '__contains__', '__iter__', '__next__', '__abs__', '__doc__', '__module__', '__qualname__',
  ...Object.values(PY_UNARIES).map(({ dunder }) => dunder), ...Object.values(PY_COMPARISONS).map((entry) => entry!.dunder), ...Object.values(PY_OPERATORS).flatMap(({ dunder, reflected, inplace }) => [dunder, reflected, inplace])]);

const words = (text: string) => new Set(text.split(' '));
/** Names that exist in Python 3.8 but not on this page: they stop the program with a remark, not with an error of Python. */
export const PY_BUILTIN_NAMES = words('ArithmeticError AssertionError AttributeError BaseException BlockingIOError BrokenPipeError BufferError BytesWarning ChildProcessError ConnectionAbortedError ConnectionError ConnectionRefusedError ConnectionResetError DeprecationWarning EOFError Ellipsis EnvironmentError Exception FileExistsError FileNotFoundError FloatingPointError FutureWarning GeneratorExit IOError ImportError ImportWarning IndentationError IndexError InterruptedError IsADirectoryError KeyError KeyboardInterrupt LookupError MemoryError ModuleNotFoundError NameError NotADirectoryError NotImplementedError OSError OverflowError PendingDeprecationWarning PermissionError ProcessLookupError RecursionError ReferenceError ResourceWarning RuntimeError RuntimeWarning StopAsyncIteration StopIteration SyntaxError SyntaxWarning SystemError SystemExit TabError TimeoutError TypeError UnboundLocalError UnicodeDecodeError UnicodeEncodeError UnicodeError UnicodeTranslateError UnicodeWarning UserWarning ValueError Warning ZeroDivisionError __build_class__ __import__ __loader__ __package__ __spec__ all any ascii bin breakpoint bytearray bytes callable chr classmethod compile complex copyright credits delattr dict dir divmod enumerate eval exec exit filter format frozenset getattr globals hasattr hash help hex input license locals map max memoryview min oct open ord pow property quit reversed round set setattr slice sorted staticmethod sum vars zip __doc__');
const OBJECT = '__class__ __delattr__ __dir__ __doc__ __eq__ __format__ __ge__ __getattribute__ __gt__ __hash__ __init__ __init_subclass__ __le__ __lt__ __ne__ __new__ __reduce__ __reduce_ex__ __repr__ __setattr__ __sizeof__ __str__ __subclasshook__';
const NUMBER = '__abs__ __add__ __bool__ __divmod__ __float__ __floordiv__ __getnewargs__ __int__ __mod__ __mul__ __neg__ __pos__ __pow__ __radd__ __rdivmod__ __rfloordiv__ __rmod__ __rmul__ __round__ __rpow__ __rsub__ __rtruediv__ __sub__ __truediv__ __trunc__ as_integer_ratio conjugate imag real';
const WHOLE = `${NUMBER} __and__ __ceil__ __floor__ __index__ __invert__ __lshift__ __or__ __rand__ __rlshift__ __ror__ __rrshift__ __rshift__ __rxor__ __xor__ bit_length denominator from_bytes numerator to_bytes`;
const ATTRIBUTES: Record<string, Set<string>> = {
  object: words(OBJECT), int: words(WHOLE), bool: words(WHOLE), float: words(`${NUMBER} __getformat__ __set_format__ fromhex hex is_integer`),
  str: words('__add__ __contains__ __getitem__ __getnewargs__ __iter__ __len__ __mod__ __mul__ __rmod__ __rmul__ capitalize casefold center count encode endswith expandtabs find format format_map index isalnum isalpha isascii isdecimal isdigit isidentifier islower isnumeric isprintable isspace istitle isupper join ljust lower lstrip maketrans partition replace rfind rindex rjust rpartition rsplit rstrip split splitlines startswith strip swapcase title translate upper zfill'),
  list: words('__add__ __contains__ __delitem__ __getitem__ __iadd__ __imul__ __iter__ __len__ __mul__ __reversed__ __rmul__ __setitem__ append clear copy count extend index insert pop remove reverse sort'),
  tuple: words('__add__ __contains__ __getitem__ __getnewargs__ __iter__ __len__ __mul__ __rmul__ count index'),
  range: words('__bool__ __contains__ __getitem__ __iter__ __len__ __reversed__ count index start step stop'),
  type: words('__abstractmethods__ __annotations__ __basicsize__ __call__ __dict__ __dictoffset__ __flags__ __instancecheck__ __itemsize__ __module__ __prepare__ __qualname__ __subclasscheck__ __subclasses__ __text_signature__ __weakrefoffset__ mro'),
  function: words('__annotations__ __call__ __closure__ __code__ __defaults__ __dict__ __get__ __globals__ __kwdefaults__ __module__ __qualname__'),
  method: words('__call__ __func__ __get__ __self__'), NoneType: words('__bool__'),
};
/** Does the real type have an attribute that this page leaves out? */
export const pyLeftOut = (type: PyTypeObj, name: string) => type.mro.some((base) => (base.user ? ['__dict__', '__weakref__', '__module__', '__annotations__'].includes(name) : (ATTRIBUTES[base.name] ? ATTRIBUTES[base.name].has(name) : name.startsWith('__'))));
