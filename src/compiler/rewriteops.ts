/** The operations that values of the lab can have: a part of Go's genericOps.go and AMD64Ops.go. */

export type AuxKind = 'none' | 'bool' | 'int8' | 'int16' | 'int32' | 'int64' | 'off' | 'name';
export type ArgKind = 'int' | 'bool' | 'flags' | 'mem';
/** A number, a truth value, or the two operands of a comparison (this is what the flags remember). */
export type Datum = bigint | boolean | readonly [bigint, bigint, 'cmp' | 'test'];

export interface OpInfo {
  readonly name: string;
  readonly file: 'generic' | 'AMD64';
  /** -1 means any number of arguments. */
  readonly argLength: number;
  readonly commutative: boolean;
  /** Type that a value gets when a rule does not name one. */
  readonly type: string;
  readonly aux: AuxKind;
  /** Bits of the operands; 64 for everything a program of the lab can contain. */
  readonly width: number;
  readonly args: ArgKind;
  readonly result: ArgKind;
  /** Undefined means that the operation promises nothing for these operands. */
  readonly evaluate?: (args: readonly Datum[], aux: bigint) => Datum | undefined;
}

export const wrap = (value: bigint, width: number) => BigInt.asIntN(width, value);
const unsigned = (value: bigint, width: number) => BigInt.asUintN(width, value);

const table = new Map<string, OpInfo>();
type Numbers = (a: bigint, b: bigint, aux: bigint) => bigint | undefined;
type Tests = (a: bigint, b: bigint) => boolean;

function define(info: OpInfo): void { table.set(`${info.file}.${info.name}`, info); }

function numeric(file: OpInfo['file'], name: string, argLength: number, width: number, run: Numbers, extra: Partial<OpInfo> = {}): void {
  define({ name, file, argLength, commutative: false, type: '', aux: 'none', width, args: 'int', result: 'int',
    evaluate: (args, aux) => {
      const value = run(args[0] as bigint, args[1] as bigint, aux);
      return value === undefined ? undefined : wrap(value, width);
    }, ...extra });
}

function comparison(name: string, width: number, run: Tests, commutative = false): void {
  define({ name, file: 'generic', argLength: 2, commutative, type: 'Bool', aux: 'none', width, args: 'int', result: 'bool',
    evaluate: (args) => run(args[0] as bigint, args[1] as bigint) });
}

function logical(name: string, argLength: number, run: (a: boolean, b: boolean) => boolean): void {
  define({ name, file: 'generic', argLength, commutative: argLength === 2, type: 'Bool', aux: 'none', width: 1, args: 'bool', result: 'bool',
    evaluate: (args) => run(args[0] as boolean, args[1] as boolean) });
}

/** Go's shifts: a count of the width or more gives 0, or the sign. A bounded shift promises that this never happens. */
const shift = (width: number, run: (a: bigint, count: bigint) => bigint, large: (a: bigint) => bigint): Numbers => (a, b, aux) => {
  const count = unsigned(b, 64);
  if (count < BigInt(width)) return run(a, count);
  return aux !== 0n ? undefined : large(a);
};

for (const width of [64, 32, 16, 8]) {
  const both = { commutative: true };
  numeric('generic', `Add${width}`, 2, width, (a, b) => a + b, both);
  numeric('generic', `Sub${width}`, 2, width, (a, b) => a - b);
  numeric('generic', `Mul${width}`, 2, width, (a, b) => a * b, both);
  numeric('generic', `And${width}`, 2, width, (a, b) => a & b, both);
  numeric('generic', `Or${width}`, 2, width, (a, b) => a | b, both);
  numeric('generic', `Xor${width}`, 2, width, (a, b) => a ^ b, both);
  numeric('generic', `Neg${width}`, 1, width, (a) => -a);
  numeric('generic', `Com${width}`, 1, width, (a) => ~a);
  numeric('generic', `Const${width}`, 0, width, (_a, _b, aux) => aux, { aux: `int${width}` as AuxKind });
  // The division checks for 0 before it gets here, so nothing is promised for 0.
  const division: Partial<OpInfo> = width === 8 ? {} : { aux: 'bool' };
  numeric('generic', `Div${width}`, 2, width, (a, b) => b === 0n ? undefined : a / b, division);
  numeric('generic', `Mod${width}`, 2, width, (a, b) => b === 0n ? undefined : a % b, division);
  numeric('generic', `Div${width}u`, 2, width, (a, b) => b === 0n ? undefined : unsigned(a, width) / unsigned(b, width));
  numeric('generic', `Mod${width}u`, 2, width, (a, b) => b === 0n ? undefined : unsigned(a, width) % unsigned(b, width));
  numeric('generic', `Lsh${width}x64`, 2, width, shift(width, (a, n) => a << n, () => 0n), { aux: 'bool' });
  numeric('generic', `Rsh${width}x64`, 2, width, shift(width, (a, n) => a >> n, (a) => a < 0n ? -1n : 0n), { aux: 'bool' });
  numeric('generic', `Rsh${width}Ux64`, 2, width, shift(width, (a, n) => unsigned(a, width) >> n, () => 0n), { aux: 'bool' });
  comparison(`Eq${width}`, width, (a, b) => a === b, true);
  comparison(`Neq${width}`, width, (a, b) => a !== b, true);
  comparison(`Less${width}`, width, (a, b) => a < b);
  comparison(`Leq${width}`, width, (a, b) => a <= b);
  comparison(`Less${width}U`, width, (a, b) => unsigned(a, width) < unsigned(b, width));
  comparison(`Leq${width}U`, width, (a, b) => unsigned(a, width) <= unsigned(b, width));
}
logical('Not', 1, (a) => !a);
logical('AndB', 2, (a, b) => a && b);
logical('OrB', 2, (a, b) => a || b);
logical('EqB', 2, (a, b) => a === b);
logical('NeqB', 2, (a, b) => a !== b);
const plain = { file: 'generic', commutative: false, type: '', aux: 'none', width: 64, args: 'int', result: 'int' } as const;
define({ ...plain, name: 'ConstBool', argLength: 0, aux: 'bool', result: 'bool', width: 1, evaluate: (_args, aux) => aux !== 0n });
define({ ...plain, name: 'Phi', argLength: -1 });
define({ ...plain, name: 'Copy', argLength: 1 });
define({ ...plain, name: 'Arg', argLength: 0, aux: 'name' });
define({ ...plain, name: 'InitMem', argLength: 0, result: 'mem' });
define({ ...plain, name: 'MakeResult', argLength: -1, result: 'mem' });

const machine = (name: string, argLength: number, run: Numbers, extra: Partial<OpInfo> = {}) => numeric('AMD64', name, argLength, 64, run, extra);
const immediate = { aux: 'int32' } as const;
machine('ADDQ', 2, (a, b) => a + b, { commutative: true });
machine('ADDQconst', 1, (a, _b, c) => a + c, { ...immediate, type: 'UInt64' });
machine('SUBQ', 2, (a, b) => a - b);
machine('SUBQconst', 1, (a, _b, c) => a - c, immediate);
machine('MULQ', 2, (a, b) => a * b, { commutative: true });
machine('MULQconst', 1, (a, _b, c) => a * c, immediate);
machine('ANDQ', 2, (a, b) => a & b, { commutative: true });
machine('ANDQconst', 1, (a, _b, c) => a & c, immediate);
machine('ORQ', 2, (a, b) => a | b, { commutative: true });
machine('ORQconst', 1, (a, _b, c) => a | c, immediate);
machine('XORQ', 2, (a, b) => a ^ b, { commutative: true });
machine('XORQconst', 1, (a, _b, c) => a ^ c, immediate);
machine('NEGQ', 1, (a) => -a);
machine('NOTQ', 1, (a) => ~a);
// The processor looks at the lowest six bits of the count only.
machine('SHLQ', 2, (a, b) => a << (b & 63n));
machine('SHLQconst', 1, (a, _b, c) => a << (c & 63n), { aux: 'int8' });
machine('SHRQ', 2, (a, b) => unsigned(a, 64) >> (b & 63n));
machine('SHRQconst', 1, (a, _b, c) => unsigned(a, 64) >> (c & 63n), { aux: 'int8' });
machine('SARQ', 2, (a, b) => a >> (b & 63n));
machine('SARQconst', 1, (a, _b, c) => a >> (c & 63n), { aux: 'int8' });
machine('MOVQconst', 0, (_a, _b, c) => c, { aux: 'int64', type: 'UInt64' });
machine('LEAQ1', 2, (a, b, c) => a + b + c, { commutative: true, aux: 'off' });
machine('LEAQ2', 2, (a, b, c) => a + 2n * b + c, { aux: 'off' });
machine('LEAQ4', 2, (a, b, c) => a + 4n * b + c, { aux: 'off' });
machine('LEAQ8', 2, (a, b, c) => a + 8n * b + c, { aux: 'off' });
const flags = (name: string, argLength: number, extra: Partial<OpInfo>, run: NonNullable<OpInfo['evaluate']>) =>
  define({ ...plain, file: 'AMD64', name, argLength, type: 'Flags', result: 'flags', evaluate: run, ...extra });
flags('CMPQ', 2, {}, (args) => [args[0] as bigint, args[1] as bigint, 'cmp']);
flags('CMPQconst', 1, { aux: 'int32' }, (args, aux) => [args[0] as bigint, aux, 'cmp']);
flags('TESTQ', 2, { commutative: true }, (args) => [(args[0] as bigint) & (args[1] as bigint), 0n, 'test']);

/** What each condition code reads from the flags. */
export const conditionCodes: Readonly<Record<string, (a: bigint, b: bigint) => boolean>> = {
  EQ: (a, b) => a === b, NE: (a, b) => a !== b, LT: (a, b) => a < b, LE: (a, b) => a <= b, GT: (a, b) => a > b, GE: (a, b) => a >= b,
};
for (const [name, code] of [['SETEQ', 'EQ'], ['SETNE', 'NE'], ['SETL', 'LT'], ['SETLE', 'LE'], ['SETG', 'GT'], ['SETGE', 'GE']] as const) {
  define({ ...plain, file: 'AMD64', name, argLength: 1, args: 'flags', result: 'bool', width: 1,
    evaluate: (args) => { const pair = args[0] as readonly [bigint, bigint, string]; return conditionCodes[code]!(pair[0], pair[1]); } });
}
define({ ...plain, file: 'AMD64', name: 'TESTB', argLength: 2, commutative: true, type: 'Flags', args: 'bool', result: 'flags',
  evaluate: (args) => [args[0] && args[1] ? 1n : 0n, 0n, 'test'] });

export const ops: ReadonlyMap<string, OpInfo> = table;
/** The two files share no name, so a value only needs the name. */
export const opByName: ReadonlyMap<string, OpInfo> = new Map([...table.values()].map((info) => [info.name, info]));

interface BlockInfo { readonly file: OpInfo['file']; readonly controls: number }
/** Kinds of basic blocks, with the number of values that control them. */
export const blockKinds: ReadonlyMap<string, BlockInfo> = new Map([
  ...([['Plain', 0], ['If', 1], ['Ret', 1], ['First', 0]] as const).map(([name, controls]) => [name, { file: 'generic', controls }] as [string, BlockInfo]),
  ...Object.keys(conditionCodes).map((name) => [name, { file: 'AMD64', controls: 1 }] as [string, BlockInfo]),
]);

/** The Go types a rule can name with typ.X, and how they are printed. */
export const typeNames: Readonly<Record<string, string>> = {
  Int64: 'int64', Int32: 'int32', Int16: 'int16', Int8: 'int8', UInt64: 'uint64', UInt32: 'uint32', UInt16: 'uint16', UInt8: 'uint8',
  Bool: 'bool', Flags: 'flags', UInt: 'uint', Int: 'int',
};

export const auxGoType = (aux: AuxKind): string => aux === 'off' ? 'int32' : aux;
