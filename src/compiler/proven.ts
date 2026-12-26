import { T, sentences } from '../i18n';
import { BITS_LIMITS, signed, SIZE, TooLarge, wrap, Words, type Bit, type Sum } from './bits';
import { PV_REGS, readRules, showExpr, sizeOf, type PvBinary, type PvCondition, type PvConst, type PvExpr, type PvGuard, type PvIssue, type PvItem, type PvOperand, type PvPattern, type PvProgram, type PvReg, type PvRule } from './exprules';

/**
 * Lab 92: is a compiler right? Every rule is run once with unknown words in place of the values of the parts
 * (they may be taken for right, by induction), and the result is compared with what the expression means.
 */
export const PV_LIMITS_RUN = { code: 4000, trace: 200, tries: 3000, work: 300_000, tests: 1000, ways: 16 };

/* ----------------------------------------------------------- what an expression means */

/** Undefined where the program stops: a division by 0. */
export function evaluate(one: PvExpr): bigint | undefined {
  switch (one.kind) {
    case 'number': return wrap(one.value);
    case 'unary': { const of = evaluate(one.of); return of === undefined ? undefined : wrap(one.op === '-' ? -of : ~of); }
    case 'choose': { const when = evaluate(one.when); return when === undefined ? undefined : evaluate(when ? one.yes : one.no); }
    case 'binary': {
      const [left, right] = [evaluate(one.left), evaluate(one.right)];
      return left === undefined || right === undefined ? undefined : calculate(one.op, left, right);
    }
  }
}
export function calculate(op: PvBinary, left: bigint, right: bigint): bigint | undefined {
  switch (op) {
    case '+': return wrap(left + right);
    case '-': return wrap(left - right);
    case '*': return wrap(left * right);
    case '/': return right ? wrap(signed(left) / signed(right)) : undefined;
    case '&': return left & right;
    case '|': return left | right;
    case '^': return left ^ right;
    case '<': return signed(left) < signed(right) ? 1n : 0n;
    case '==': return left === right ? 1n : 0n;
  }
}

/* ------------------------------------------------------------ the compiler: rules at work */

type Env = Map<string, PvExpr>;
const fold = (one: PvConst, env: Env): bigint => {
  switch (one.kind) {
    case 'number': return wrap(one.value);
    case 'const': return wrap((env.get(one.name) as { value: bigint }).value);
    case 'negate': return wrap(-fold(one.of, env));
    case 'not': return wrap(~fold(one.of, env));
    case 'math': { const [left, right] = [fold(one.left, env), fold(one.right, env)]; return one.op === '&' ? left & right : one.op === '|' ? left | right : one.op === '^' ? left ^ right : wrap(one.op === '+' ? left + right : one.op === '-' ? left - right : left * right); }
  }
};
const compare = (op: PvGuard['op'], left: bigint, right: bigint) => (op === '<' ? left < right : op === '<=' ? left <= right : op === '>' ? left > right : op === '>=' ? left >= right : op === '==' ? left === right : left !== right);
function fits(pattern: PvPattern, one: PvExpr, env: Env): boolean {
  switch (pattern.kind) {
    case 'any': case 'const': {
      // The same letter twice stands for the same expression, letter by letter.
      const old = env.get(pattern.name);
      if (old ? showExpr(old) !== showExpr(one) : pattern.kind === 'const' && one.kind !== 'number') return false;
      env.set(pattern.name, one);
      return true;
    }
    case 'number': return one.kind === 'number' && one.value === pattern.value;
    case 'unary': return one.kind === 'unary' && one.op === pattern.op && fits(pattern.of, one.of, env);
    case 'binary': return one.kind === 'binary' && one.op === pattern.op && fits(pattern.left, one.left, env) && fits(pattern.right, one.right, env);
    case 'choose': return one.kind === 'choose' && fits(pattern.when, one.when, env) && fits(pattern.yes, one.yes, env) && fits(pattern.no, one.no, env);
  }
}
/** The first rule that fits. */
export function ruleFor(rules: PvRule[], one: PvExpr): { rule: PvRule; env: Env } | undefined {
  for (const rule of rules) {
    const env: Env = new Map();
    if (fits(rule.pattern, one, env) && rule.guards.every(({ op, left, right }) => compare(op, signed(fold(left, env)), signed(fold(right, env))))) return { rule, env };
  }
  return undefined;
}
type Operand = Exclude<PvOperand, { kind: 'imm' | 'address' | 'label' }> | { kind: 'imm'; value: bigint } | { kind: 'label'; to: number } | { kind: 'address'; base?: PvReg; index?: PvReg; scale: number; offset: bigint };
export type PvInstruction = { op: string; cc?: PvCondition; args: Operand[]; text: string; line: number; labels: string[] };
class Missing extends Error { constructor(readonly of: PvExpr) { super(); } }
class Long extends Error {}

export type PvCode = { code: PvInstruction[]; /** Labels behind the last instruction. */ end: string[] };
export function compile(program: Pick<PvProgram, 'rules'>, whole: PvExpr): PvCode {
  const code: PvInstruction[] = [];
  const ends = new Map<number, string[]>();
  let labels = 0;
  const visit = (one: PvExpr) => {
    const found = ruleFor(program.rules, one);
    if (!found) throw new Missing(one);
    const { rule, env } = found;
    const names = new Map<string, { text: string; at?: number }>();
    const waiting: { arg: { to: number }; name: string }[] = [];
    for (const item of rule.code) if (item.kind === 'label') names.set(item.name, { text: `${item.name}${++labels}` });
    for (const item of rule.code) {
      if (code.length > PV_LIMITS_RUN.code) throw new Long();
      if (item.kind === 'visit') { visit(env.get(item.name)!); continue; }
      if (item.kind === 'label') { names.get(item.name)!.at = code.length; continue; }
      const args = item.args.map((arg): Operand => {
        if (arg.kind === 'imm') return { kind: 'imm', value: fold(arg.value, env) };
        if (arg.kind === 'address') return { kind: 'address', ...(arg.base ? { base: arg.base } : {}), ...(arg.index ? { index: arg.index } : {}), scale: arg.scale, offset: fold(arg.offset, env) };
        if (arg.kind === 'label') { const to = { kind: 'label' as const, to: -1 }; waiting.push({ arg: to, name: arg.name }); return to; }
        return arg;
      });
      code.push({ op: item.op, ...(item.cc ? { cc: item.cc } : {}), args, line: item.line, labels: [], text: textOf(item, args, names) });
    }
    for (const { arg, name } of waiting) arg.to = names.get(name)!.at!;
    for (const { text, at } of names.values()) ends.set(at!, [...(ends.get(at!) ?? []), text]);
  };
  visit(whole);
  for (const [at, names] of ends) code[at]?.labels.push(...names);
  return { code, end: ends.get(code.length) ?? [] };
}
const SMALL_NAMES: Record<PvReg, [string, string]> = { rax: ['eax', 'al'], rbx: ['ebx', 'bl'], rcx: ['ecx', 'cl'], rdx: ['edx', 'dl'], rsi: ['esi', 'sil'], rdi: ['edi', 'dil'] };
export const regName = (reg: PvReg, bits: number) => (bits === 64 ? reg : SMALL_NAMES[reg][bits === 32 ? 0 : 1]);
function textOf(item: Extract<PvItem, { kind: 'op' }>, args: Operand[], names: Map<string, { text: string }>): string {
  const wide = item.op === 'mov' && item.args[0]!.kind === 'reg' && item.args[0]!.bits === 64;
  const show = (arg: Operand, at: number) => {
    if (arg.kind === 'reg') return regName(arg.reg, arg.bits);
    if (arg.kind === 'imm') return String(wide || ['shl', 'shr', 'sar'].includes(item.op) ? signed(arg.value) : small(arg.value));
    if (arg.kind === 'label') return names.get((item.args[at] as { name: string }).name)!.text;
    const offset = small(arg.offset);
    return `[${[arg.base, arg.index && (arg.scale === 1 && arg.base ? arg.index : `${arg.index}*${arg.scale}`)].filter(Boolean).join(' + ')}${offset ? ` ${offset < 0n ? '-' : '+'} ${offset < 0n ? -offset : offset}` : ''}]`;
  };
  return `${item.op}${item.cc ?? ''} ${args.map(show).join(', ')}`.trim();
}
/** Most instructions have room for 32 bits of a number and stretch them by the sign. */
const small = (value: bigint) => BigInt.asIntN(32, value);

/* -------------------------------------------------------------------------- the machine */

export type PvState = { regs: Record<PvReg, bigint>; stack: bigint[] };
export type PvTrace = { text: string; line: number; labels: string[]; regs: Record<PvReg, bigint>; stack: bigint[]; changed: (PvReg | 'stack')[] };
export type PvOutcome = { state: PvState; fault: boolean; steps: number; trace: PvTrace[] };
/** What was there before the code began: numbers that nobody should rely on. */
export const PV_START: PvState = { regs: { rax: 7001n, rbx: 7002n, rcx: 7003n, rdx: 7004n, rsi: 7005n, rdi: 7006n }, stack: [9001n, 9002n, 9003n] };
const MASK32 = (1n << 32n) - 1n;

export function execute(code: PvInstruction[], keepTrace: boolean, start: PvState = PV_START): PvOutcome {
  const regs = { ...start.regs };
  const stack = [...start.stack];
  const trace: PvTrace[] = [];
  let flags: [bigint, bigint] = [0n, 0n];
  let steps = 0;
  const holds = (cc: PvCondition) => { const [left, right] = [signed(flags[0]), signed(flags[1])]; return cc === 'e' ? left === right : cc === 'ne' ? left !== right : cc === 'l' ? left < right : cc === 'le' ? left <= right : cc === 'g' ? left > right : left >= right; };
  for (let at = 0; at < code.length;) {
    const { op, cc, args, text, line, labels } = code[at]!;
    at++;
    steps++;
    const bits = args[0]?.kind === 'reg' ? args[0].bits : 64;
    const get = (index: number): bigint => {
      const arg = args[index]!;
      if (arg.kind === 'reg') return arg.bits === 64 ? regs[arg.reg] : regs[arg.reg] & (arg.bits === 32 ? MASK32 : 255n);
      if (arg.kind === 'imm') return op === 'mov' && bits === 64 ? arg.value : wrap(small(arg.value)) & (bits === 32 ? MASK32 : SIZE - 1n);
      if (arg.kind === 'address') return wrap((arg.base ? regs[arg.base] : 0n) + (arg.index ? regs[arg.index] * BigInt(arg.scale) : 0n) + small(arg.offset));
      return 0n;
    };
    const changed: (PvReg | 'stack')[] = [];
    const put = (value: bigint, index = 0) => { const arg = args[index] as Extract<Operand, { kind: 'reg' }>; regs[arg.reg] = arg.bits === 8 ? (regs[arg.reg] & ~255n) | value : arg.bits === 32 ? value & MASK32 : wrap(value); changed.push(arg.reg); };
    let fault = false;
    switch (op) {
      case 'mov': case 'movzx': case 'lea': put(get(1)); break;
      case 'push': stack.push(get(0)); changed.push('stack'); break;
      case 'pop': put(stack.pop() ?? 0n); changed.push('stack'); break;
      case 'xchg': { const [left, right] = [get(0), get(1)]; put(right); put(left, 1); break; }
      case 'add': put(get(0) + get(1)); break;
      case 'sub': flags = [get(0), get(1)]; put(get(0) - get(1)); break;
      case 'and': case 'or': case 'xor': { const value = op === 'and' ? get(0) & get(1) : op === 'or' ? get(0) | get(1) : get(0) ^ get(1); put(value); flags = [value, 0n]; break; }
      case 'cmp': flags = [get(0), get(1)]; break;
      case 'test': flags = [get(0) & get(1), 0n]; break;
      case 'imul': put(args.length === 3 ? get(1) * get(2) : get(0) * get(1)); break;
      case 'neg': flags = [0n, get(0)]; put(-get(0)); break;
      case 'not': put(~get(0)); break;
      case 'inc': put(get(0) + 1n); break;
      case 'dec': put(get(0) - 1n); break;
      case 'shl': put(get(0) << (get(1) & 63n)); break;
      case 'shr': put(get(0) >> (get(1) & 63n)); break;
      case 'sar': put(signed(get(0)) >> (get(1) & 63n)); break;
      case 'cqo': regs.rdx = regs.rax >> 63n ? SIZE - 1n : 0n; changed.push('rdx'); break;
      case 'idiv': {
        // Divides the 128 bits of rdx and rax. A result that doesn't fit stops the program like a division by 0.
        const by = signed(get(0));
        const top = (signed(regs.rdx) << 64n) + regs.rax;
        if (!by || signed(top / by) !== top / by) { fault = true; break; }
        [regs.rax, regs.rdx] = [wrap(top / by), wrap(top % by)];
        changed.push('rax', 'rdx');
        break;
      }
      case 'set': put(holds(cc!) ? 1n : 0n); break;
      case 'cmov': if (holds(cc!)) put(get(1)); break;
      case 'jmp': at = (args[0] as { to: number }).to; break;
      case 'j': if (holds(cc!)) at = (args[0] as { to: number }).to; break;
    }
    if (keepTrace && trace.length < PV_LIMITS_RUN.trace) trace.push({ text, line, labels, regs: { ...regs }, stack: [...stack], changed });
    if (fault) return { state: { regs, stack }, fault: true, steps, trace };
  }
  return { state: { regs, stack }, fault: false, steps, trace };
}

/** Numbers worth a try, the simplest first. */
const EDGES = [0n, 1n, 2n, -1n, 3n, 7n, -7n, 10n, 255n, 256n, (1n << 31n) - 1n, 1n << 31n, (1n << 32n) - 1n, 1n << 32n, -(1n << 31n) - 1n, (1n << 63n) - 1n, -(1n << 63n)];

export type PvClaim = 'value' | 'stop' | 'go' | 'stack' | PvReg;
export type PvCheck = { expr: string; of: PvExpr; want?: bigint; outcome: PvOutcome; code: number; /** The first promise that it breaks. */ broken?: PvClaim };
/** Compiles one expression, runs the code and holds it against the promises. */
export function check(program: Pick<PvProgram, 'rules' | 'keeps'>, one: PvExpr, keepTrace: boolean): PvCheck {
  const { code } = compile(program, one);
  const outcome = execute(code, keepTrace);
  const want = evaluate(one);
  const { state, fault } = outcome;
  const broken: PvClaim | undefined = fault ? (want === undefined ? undefined : 'stop') : want === undefined ? 'go' : state.regs.rax !== want ? 'value'
    : program.keeps.find(({ name }) => (name === 'stack' ? state.stack.join() !== PV_START.stack.join() : state.regs[name] !== PV_START.regs[name]))?.name;
  return { expr: showExpr(one), of: one, ...(want === undefined ? {} : { want }), outcome, code: code.length, ...(broken ? { broken } : {}) };
}

/* ------------------------------------------------------- one rule, for all values at once */

export type PvRow = { line: number; kind: PvItem['kind']; text: string; regs: Partial<Record<PvReg, string>>; stack: string[]; changed: (PvReg | 'stack')[]; /** When the machine stops here. */ stops?: string };
export type PvAnswer = 'proved' | 'refuted' | 'unknown';
export type PvWay = {
  taken: string[]; rows: PvRow[]; verdict: PvAnswer; method: 'sums' | 'bits';
  /** Every promise, held against the end of this way. */
  claims: { claim: PvClaim; verdict: PvAnswer }[];
  /** The first promise that is not kept, and what stands against it. */
  broken?: { claim: PvClaim; got: string; want: string; model: { name: string; value: string }[] };
  got: string; want: string;
};
/** `open`: no proof, and no expression that goes wrong either. `never`: earlier rules take everything. */
export type PvVerdict = 'proved' | 'wrong' | 'open' | 'never';
export type PvProof = {
  rule: PvRule; regs: PvReg[]; ways: PvWay[]; verdict: PvVerdict; nodes: number; tooLarge?: boolean; tried: number;
  /** A whole expression for which this rule, and no rule below it, breaks a promise. */
  example?: PvCheck;
  /** The same expression inside a larger one that comes out wrong. */
  outer?: PvCheck;
};
export type PvTests = { count: number; passed: number; first?: PvCheck };
export type PvFrame = { line: number; rule: number; way: number; message: string };
export type PvAnalysis = {
  program: PvProgram; proofs: PvProof[]; /** Kinds of expressions without a rule. */ missing: string[]; proven: boolean; frames: PvFrame[];
  run: { code: PvInstruction[]; end: string[]; check?: PvCheck; problem?: string };
  tests: { small: PvTests; wide: PvTests };
};
class Unclear extends Error { constructor(readonly issue: PvIssue) { super(); } }

type Way = { at: number; /** Words of the caller that it has taken from the stack. */ borrowed: number; alive: Bit; regs: Partial<Record<PvReg, Sum>>; stack: Sum[]; taken: string[]; rows: PvRow[]; flags?: { left: Sum; right: Sum }; stopped: Bit };
const subscript = (count: number) => [...String(count)].map((digit) => '₀₁₂₃₄₅₆₇₈₉'[Number(digit)]!).join('');

class Prover {
  readonly words: Words;
  readonly values = new Map<string, Sum>();
  /** When computing a part stops the program. */
  private stops = new Map<string, { bit: Bit; level: number }>();
  private unknowns = 0;
  readonly regs: PvReg[];
  private start: Partial<Record<PvReg, Sum>> = {};
  private below: Sum[] = [];
  constructor(private program: PvProgram, private rule: PvRule, limit = BITS_LIMITS.nodes) {
    this.words = new Words(limit);
    const used = new Set<PvReg>(['rax']);
    for (const item of rule.code) if (item.kind === 'op') {
      for (const arg of item.args) { if (arg.kind === 'reg') used.add(arg.reg); if (arg.kind === 'address') { if (arg.base) used.add(arg.base); if (arg.index) used.add(arg.index); } }
      if (item.op === 'cqo' || item.op === 'idiv') used.add('rdx');
    }
    for (const { name } of program.keeps) if (name !== 'stack') used.add(name);
    this.regs = PV_REGS.filter((reg) => used.has(reg));
    // Only a division stops, and nothing with a division gets compiled where no rule has one.
    const divides = program.rules.some(({ pattern }) => hasDivision(pattern));
    const name = (pattern: PvPattern) => {
      if ((pattern.kind === 'any' || pattern.kind === 'const') && this.values.has(pattern.name)) return;
      if (pattern.kind === 'any' || pattern.kind === 'const') this.values.set(pattern.name, this.words.unknown(pattern.name));
      if (pattern.kind === 'any') this.stops.set(pattern.name, divides ? this.words.flag() : { bit: 0, level: -1 });
      for (const one of partsOf(pattern)) name(one);
    };
    name(rule.pattern);
  }
  private get bits() { return this.words.bits; }
  private garbage(): Sum { return this.words.unknown(`?${subscript(++this.unknowns)}`); }

  private constant(one: PvConst): Sum {
    const { words } = this;
    switch (one.kind) {
      case 'number': return words.constant(one.value);
      case 'const': return this.values.get(one.name)!;
      case 'negate': return words.negate(this.constant(one.of));
      case 'not': return words.not(this.constant(one.of));
      case 'math': {
        const [left, right] = [this.constant(one.left), this.constant(one.right)];
        return one.op === '+' ? words.plus(left, right) : one.op === '-' ? words.plus(left, right, -1n) : one.op === '*' ? words.times(left, right) : words.combine(({ '&': 'and', '|': 'or', '^': 'xor' } as const)[one.op], left, right);
      }
    }
  }
  /** The part of a number that fits an instruction. */
  private narrow(sum: Sum, text: string): Sum {
    const value = this.words.constantOf(sum);
    if (value !== undefined) return this.words.constant(small(value));
    const word = this.words.word(sum);
    return this.words.sum(word.map((bit, at) => (at < 32 ? bit : word[31]!)), T('({#0} 的低 32 位)', text));
  }
  private order(op: PvGuard['op'] | PvCondition, left: Sum, right: Sum): Bit {
    const { bits } = this;
    const [a, b] = [this.words.word(left), this.words.word(right)];
    switch (op) {
      case '<': case 'l': return bits.less(a, b);
      case '>=': case 'ge': return bits.not(bits.less(a, b));
      case '>': case 'g': return bits.less(b, a);
      case '<=': case 'le': return bits.not(bits.less(b, a));
      case '==': case 'e': return bits.equal(a, b);
      default: return bits.not(bits.equal(a, b));
    }
  }

  /** What the left side means, and when it stops the program. */
  private meaning(one: PvPattern): { value: Sum; stops: Bit } {
    const { words, bits } = this;
    switch (one.kind) {
      case 'number': return { value: words.constant(one.value), stops: 0 };
      case 'const': return { value: this.values.get(one.name)!, stops: 0 };
      case 'any': return { value: this.values.get(one.name)!, stops: this.stops.get(one.name)!.bit };
      case 'unary': { const { value, stops } = this.meaning(one.of); return { value: one.op === '-' ? words.negate(value) : words.not(value), stops }; }
      case 'choose': {
        const [when, yes, no] = [this.meaning(one.when), this.meaning(one.yes), this.meaning(one.no)];
        const zero = bits.isZero(words.word(when.value));
        const value = zero === 0 ? yes.value : zero === 1 ? no.value : words.sum(bits.pick(zero, words.word(no.value), words.word(yes.value)), `(${words.show(when.value)} ? ${words.show(yes.value)} : ${words.show(no.value)})`);
        return { value, stops: bits.or(when.stops, bits.choose(zero, no.stops, yes.stops)) };
      }
      case 'binary': {
        const [left, right] = [this.meaning(one.left), this.meaning(one.right)];
        const stops = bits.or(left.stops, right.stops);
        const [a, b] = [left.value, right.value];
        if (one.op === '/') return { value: words.divide(a, b), stops: bits.or(stops, bits.isZero(words.word(b))) };
        const value = one.op === '+' ? words.plus(a, b) : one.op === '-' ? words.plus(a, b, -1n) : one.op === '*' ? words.times(a, b)
          : one.op === '<' || one.op === '==' ? words.truth(this.order(one.op, a, b), `(${words.show(a)} ${one.op} ${words.show(b)})`) : words.combine(({ '&': 'and', '|': 'or', '^': 'xor' } as const)[one.op], a, b);
        return { value, stops };
      }
    }
  }
  /** Numbers for which an earlier rule was chosen never get here. */
  private taken(earlier: PvRule): Bit | undefined {
    const { bits } = this;
    const bound = new Map<string, Sum>();
    const same = (theirs: PvPattern, ours: PvPattern): Bit | undefined => {
      if (theirs.kind === 'any') return 1;
      if (ours.kind === 'any') return undefined;
      if (theirs.kind === 'const') { if (ours.kind !== 'const' && ours.kind !== 'number') return 0; bound.set(theirs.name, this.meaning(ours).value); return 1; }
      if (theirs.kind === 'number') return ours.kind === 'const' || ours.kind === 'number' ? this.order('==', this.meaning(ours).value, this.words.constant(theirs.value)) : 0;
      if (theirs.kind !== ours.kind || ((theirs.kind === 'unary' || theirs.kind === 'binary') && theirs.op !== (ours as { op: string }).op)) return 0;
      const mine = partsOf(ours);
      let all: Bit | undefined = 1;
      for (const [at, part] of partsOf(theirs).entries()) { const one = same(part, mine[at]!); if (one === 0) return 0; all = one === undefined || all === undefined ? undefined : bits.and(all, one); }
      return all;
    };
    let result = same(earlier.pattern, this.rule.pattern);
    if (!result) return result;
    const names = leavesOf(earlier.pattern).map(({ name }) => name);
    if (new Set(names).size < names.length) return undefined;
    const saved = [...this.values];
    for (const [name, value] of bound) this.values.set(name, value);
    for (const { op, left, right } of earlier.guards) result = bits.and(result, this.order(op, this.constant(left), this.constant(right)));
    this.values.clear();
    for (const [name, value] of saved) this.values.set(name, value);
    return result;
  }

  /** For which numbers does the compiler get to this rule? */
  private reaches(): Bit {
    let known: Bit = 1;
    for (const { op, left, right } of this.rule.guards) known = this.bits.and(known, this.order(op, this.constant(left), this.constant(right)));
    for (const earlier of this.program.rules) { if (earlier === this.rule) break; const taken = this.taken(earlier); if (taken !== undefined) known = this.bits.and(known, this.bits.not(taken)); }
    return known;
  }
  get reached() { return this.reaches() !== 0; }
  run(): PvWay[] {
    const { words, rule } = this;
    for (const reg of this.regs) this.start[reg] = words.unknown(`${reg}₀`);
    const known = this.reaches();
    if (known === 0) return [];
    const meaning = this.meaning(rule.pattern);
    const open: Way[] = [{ at: 0, borrowed: 0, alive: known, regs: { ...this.start }, stack: [], taken: [], rows: [], stopped: 0 }];
    const done: PvWay[] = [];
    while (open.length) {
      const way = open.pop()!;
      if (way.at < rule.code.length) { open.push(...this.step(way).reverse()); if (open.length + done.length > PV_LIMITS_RUN.ways) throw new TooLarge(); continue; }
      done.push(this.finish(way, meaning));
    }
    return done;
  }
  private step(way: Way): Way[] {
    const { words, bits } = this;
    const item = this.rule.code[way.at]!;
    const regs = { ...way.regs };
    const stack = [...way.stack];
    let { alive, borrowed, flags, stopped } = way;
    let stops: string | undefined;
    const changed: (PvReg | 'stack')[] = [];
    const next = (more: Partial<Way> = {}): Way => ({
      ...way, at: way.at + 1, alive, borrowed, regs, stack, stopped, ...(flags ? { flags } : { flags: undefined }),
      rows: [...way.rows, { line: item.line, kind: item.kind, text: item.text, regs: Object.fromEntries(this.regs.map((reg) => [reg, words.display(regs[reg]!)])), stack: stack.map((one) => words.show(one)), changed, ...(stops ? { stops } : {}) }], ...more,
    });
    const stop = (when: Bit, text: string) => { stopped = bits.or(stopped, bits.and(alive, when)); alive = bits.and(alive, bits.not(when)); if (when) stops = text; };
    if (item.kind === 'label') return [next()];
    if (item.kind === 'visit') {
      // By induction the code for the smaller part does what is promised for all code, and nothing more is known.
      const kept = new Set(this.program.keeps.map(({ name }) => name));
      const when = this.stops.get(item.name)?.bit ?? 0;
      stop(when, T('算 {#0} 时可能停下', item.name));
      for (const reg of this.regs) if (reg === 'rax') { regs.rax = this.values.get(item.name)!; changed.push('rax'); } else if (!kept.has(reg)) { regs[reg] = this.garbage(); changed.push(reg); }
      if (!kept.has('stack')) { stack.forEach((_, at) => { stack[at] = this.garbage(); }); changed.push('stack'); }
      flags = undefined;
      return [next()];
    }
    const { op, cc, args } = item;
    const width = args[0]?.kind === 'reg' ? args[0].bits : 64;
    const low = (sum: Sum, count: number, text: string) => { const word = words.word(sum); return words.sum(word.map((bit, at) => (at < count ? bit : 0)), text); };
    const get = (index: number): Sum => {
      const arg = args[index]!;
      if (arg.kind === 'reg') return arg.bits === 64 ? regs[arg.reg]! : low(regs[arg.reg]!, arg.bits, T('({#0} 的低 {#1} 位)', words.show(regs[arg.reg]!), arg.bits));
      if (arg.kind === 'imm') return op === 'mov' || width === 32 || ['shl', 'shr', 'sar'].includes(op) ? this.constant(arg.value) : this.narrow(this.constant(arg.value), arg.text.replace(/^\{|\}$/g, ''));
      if (arg.kind !== 'address') throw new Error('no value');
      let sum = arg.base ? regs[arg.base]! : words.constant(0n);
      if (arg.index) sum = words.plus(sum, regs[arg.index]!, BigInt(arg.scale));
      return words.plus(sum, this.narrow(this.constant(arg.offset), arg.text));
    };
    const put = (value: Sum, index = 0) => {
      const arg = args[index] as Extract<PvOperand, { kind: 'reg' }>;
      changed.push(arg.reg);
      if (arg.bits === 64) { regs[arg.reg] = value; return; }
      if (arg.bits === 32) { const constant = words.constantOf(value); regs[arg.reg] = constant !== undefined ? words.constant(constant & MASK32) : low(value, 32, T('({#0} 的低 32 位，前面补 0)', words.show(value))); return; }
      const [old, bit] = [words.word(regs[arg.reg]!), words.word(value)];
      regs[arg.reg] = words.sum(old.map((one, at) => (at < 8 ? bit[at]! : one)), T('({#0}，最低 8 位换成 {#1})', words.show(regs[arg.reg]!), words.show(value)));
    };
    const condition = (): Bit => {
      if (!flags) throw new Unclear({ message: T('这里不知道标志位是什么。{#0} 前面要紧跟 cmp、test、sub、and、or、xor 或 neg，中间不能再算别的。', `${op}${cc}`), start: item.start, end: item.end });
      return this.order(cc!, flags.left, flags.right);
    };
    const compared = (left: Sum, right: Sum) => { flags = width === 64 ? { left, right } : undefined; };
    switch (op) {
      case 'mov': case 'lea': put(get(1)); break;
      case 'movzx': put(get(1)); break;
      case 'push': stack.push(get(0)); changed.push('stack'); break;
      case 'pop': {
        // Below its own words lies what the caller has put there.
        put(stack.pop() ?? (this.below[borrowed++] ??= words.unknown(T('原来栈里的第 {#0} 个数', borrowed))));
        changed.push('stack');
        break;
      }
      case 'xchg': { const [left, right] = [get(0), get(1)]; put(right); put(left, 1); break; }
      case 'add': put(words.plus(get(0), get(1))); flags = undefined; break;
      case 'sub': { const [left, right] = [get(0), get(1)]; put(words.plus(left, right, -1n)); compared(left, right); break; }
      case 'and': case 'or': case 'xor': {
        const same = args[1]!.kind === 'reg' && args[0]!.kind === 'reg' && args[0]!.reg === args[1]!.reg;
        const value = same ? (op === 'xor' ? words.constant(0n) : get(0)) : words.combine(op, get(0), get(1));
        put(value);
        compared(value, words.constant(0n));
        break;
      }
      case 'cmp': compared(get(0), get(1)); break;
      case 'test': compared(args[1]!.kind === 'reg' && args[0]!.kind === 'reg' && args[0]!.reg === args[1]!.reg ? get(0) : words.combine('and', get(0), get(1)), words.constant(0n)); break;
      case 'imul': put(args.length === 3 ? words.times(get(1), get(2)) : words.times(get(0), get(1))); flags = undefined; break;
      case 'neg': { const old = get(0); put(words.negate(old)); compared(words.constant(0n), old); break; }
      case 'not': put(words.not(get(0))); break;
      case 'inc': case 'dec': put(words.plus(get(0), words.constant(op === 'inc' ? 1n : -1n))); flags = undefined; break;
      case 'shl': case 'shr': case 'sar': {
        const [value, count] = [get(0), get(1)];
        const fixed = words.constantOf(count);
        const label = `(${words.show(value)} ${{ shl: '<<', shr: '>>>', sar: '>>' }[op]} ${words.show(count)})`;
        flags = undefined;
        if (op === 'shl' && fixed !== undefined) { put(words.times(value, words.constant(1n << (fixed & 63n)))); break; }
        const word = words.word(value);
        const fill = op === 'sar' ? word[63]! : 0;
        put(words.sum(fixed !== undefined ? bits.shift(word, Number(fixed & 63n), fill) : bits.shiftBy(word, words.word(count), op === 'shl' ? -1 : 1, fill), label));
        break;
      }
      case 'cqo': { const word = words.word(regs.rax!); regs.rdx = words.sum(word.map(() => word[63]!), T('({#0} 的符号)', words.show(regs.rax!))); changed.push('rdx'); break; }
      case 'idiv': {
        const [value, by] = [regs.rax!, get(0)];
        const word = words.word(value);
        const top = words.word(regs.rdx!);
        // Only with the sign of rax in rdx are the two one number.
        const ready = bits.equal(top, word.map(() => word[63]!));
        const zero = bits.isZero(words.word(by));
        const over = bits.and(bits.equal(word, bits.number(1n << 63n)), bits.equal(words.word(by), bits.number(-1n)));
        const strange = ready === 1 ? 0 : bits.and(bits.not(ready), words.flag().bit);
        stop(bits.or(zero, bits.or(bits.and(ready, over), strange)), zero === 0 && ready === 1 ? T('结果放不下时在这里停下') : T('除数是 0 或结果放不下时在这里停下'));
        const quotient = words.divide(value, by);
        regs.rax = ready === 1 ? quotient : words.sum(bits.pick(ready, words.word(quotient), words.word(this.garbage())), T('(rdx 和 rax 合起来除以 {#0})', words.show(by)));
        regs.rdx = ready === 1 ? words.plus(value, words.times(quotient, by), -1n) : this.garbage();
        changed.push('rax', 'rdx');
        flags = undefined;
        break;
      }
      case 'set': put(words.truth(condition(), `(${words.show(flags!.left)} ${sign(cc!)} ${words.show(flags!.right)})`)); break;
      case 'cmov': { const when = condition(); const [old, other] = [get(0), get(1)]; put(when === 1 ? other : when === 0 ? old : words.sum(bits.pick(when, words.word(other), words.word(old)), `(${words.show(flags!.left)} ${sign(cc!)} ${words.show(flags!.right)} ? ${words.show(other)} : ${words.show(old)})`)); break; }
      case 'jmp': case 'j': {
        const to = this.rule.code.findIndex((one) => one.kind === 'label' && one.name === (args[0] as { name: string }).name);
        if (op === 'jmp') return [next({ at: to })];
        const when = condition();
        const [left, right] = [words.show(flags!.left), words.show(flags!.right)];
        const all = alive;
        return [
          { ...next({ at: way.at + 1 }), alive: bits.and(all, bits.not(when)), taken: [...way.taken, `${left} ${sign(OPPOSITE[cc!])} ${right}`] },
          { ...next({ at: to }), alive: bits.and(all, when), taken: [...way.taken, `${left} ${sign(cc!)} ${right}`] },
        ].filter((one) => one.alive);
      }
    }
    return [next()];
  }

  /** Holds the end of one way against every promise. */
  private finish(way: Way, meaning: { value: Sum; stops: Bit }): PvWay {
    const { words, bits, program } = this;
    const result: PvWay = { taken: way.taken, rows: way.rows, got: words.display(way.regs.rax!), want: words.display(meaning.value), verdict: 'proved', method: 'sums', claims: [] };
    const settle = (claim: PvClaim, verdict: PvAnswer, broken?: Omit<NonNullable<PvWay['broken']>, 'claim'>) => {
      result.claims.push({ claim, verdict });
      if (verdict === 'proved' || result.verdict === 'refuted') return;
      // A promise that is broken for sure says more than one that nobody can judge.
      if (verdict === 'refuted' || result.verdict === 'proved') { result.verdict = verdict; result.broken = { claim, ...broken! }; }
    };
    const against = (claim: PvClaim, found: Bit, got: string, want: string) => {
      if (!found) { settle(claim, 'proved'); return; }
      const model = words.simplify(found, bits.model(found)!, EDGES);
      const names: { name: string; value: string }[] = [];
      for (const [name, value] of this.values) names.push({ name, value: this.stops.has(name) && model.get(this.stops.get(name)!.level) ? T('没有值，程序在这里停下') : String(signed(words.value(value, model))) });
      for (const { label, sum } of words.matter(found)) if (!this.values.has(label) && names.length < 6) names.push({ name: label, value: String(signed(words.value(sum, model))) });
      settle(claim, words.guesses(found) ? 'unknown' : 'refuted', { got, want, model: names });
    };
    const compare = (claim: PvClaim, left: Sum, right: Sum): boolean => {
      if (words.key(left) === words.key(right)) return true;
      result.method = 'bits';
      const found = words.differ(left, right, way.alive);
      if (found) against(claim, found, words.display(left), words.display(right));
      return !found;
    };
    if (way.stopped || meaning.stops) {
      against('stop', words.possible(bits.and(way.stopped, bits.not(meaning.stops))), T('机器停下'), T('有结果'));
      against('go', words.possible(bits.and(way.alive, meaning.stops)), T('机器继续算'), T('程序在这里停下'));
    }
    if (compare('value', way.regs.rax!, meaning.value)) settle('value', 'proved');
    for (const { name } of program.keeps) {
      if (name !== 'stack') { if (compare(name, way.regs[name]!, this.start[name]!)) settle(name, 'proved'); continue; }
      const extra = way.stack.length - way.borrowed;
      if (extra) { settle('stack', 'refuted', { got: extra > 0 ? T('多出 {#0} 个数', extra) : T('少了 {#0} 个数', -extra), want: T('和开始时一样'), model: [] }); continue; }
      if (way.stack.every((one, at) => compare('stack', one, this.below[way.borrowed - 1 - at]!))) settle('stack', 'proved');
    }
    return result;
  }
}
const OPPOSITE: Record<PvCondition, PvCondition> = { e: 'ne', ne: 'e', l: 'ge', ge: 'l', g: 'le', le: 'g' };
export const sign = (cc: PvCondition) => ({ e: '==', ne: '!=', l: '<', le: '<=', g: '>', ge: '>=' })[cc];
const leavesOf = (one: PvPattern): Extract<PvPattern, { name: string }>[] => (one.kind === 'any' || one.kind === 'const' ? [one] : partsOf(one).flatMap(leavesOf));
const hasDivision = (one: PvPattern): boolean => (one.kind === 'binary' && one.op === '/') || partsOf(one).some(hasDivision);
const partsOf = (one: PvPattern): PvPattern[] => (one.kind === 'unary' ? [one.of] : one.kind === 'binary' ? [one.left, one.right] : one.kind === 'choose' ? [one.when, one.yes, one.no] : []);

/* ------------------------------------------------------------- looking for an expression that goes wrong */

const literal = (value: bigint): PvExpr => ({ kind: 'number', value: signed(value) });
/** Every letter once. */
const namesOf = (one: PvPattern) => leavesOf(one).filter(({ name }, at, all) => all.findIndex((other) => other.name === name) === at);
function build(pattern: PvPattern, values: Map<string, PvExpr>): PvExpr {
  switch (pattern.kind) {
    case 'number': return pattern;
    case 'any': case 'const': return values.get(pattern.name)!;
    case 'unary': return { ...pattern, of: build(pattern.of, values) };
    case 'binary': return { ...pattern, left: build(pattern.left, values), right: build(pattern.right, values) };
    case 'choose': return { kind: 'choose', when: build(pattern.when, values), yes: build(pattern.yes, values), no: build(pattern.no, values) };
  }
}
/** All ways to take one from each list, those near the front first. */
function* choices<X>(lists: X[][]): Generator<X[]> {
  if (!lists.length) { yield []; return; }
  const last = lists.reduce((sum, { length }) => sum + length - 1, 0);
  const pick = function* (at: number, sum: number): Generator<X[]> {
    const list = lists[at]!;
    if (at === lists.length - 1) { if (sum < list.length) yield [list[sum]!]; return; }
    for (let index = 0; index <= Math.min(sum, list.length - 1); index++) for (const rest of pick(at + 1, sum - index)) yield [list[index]!, ...rest];
  };
  for (let sum = 0; sum <= last; sum++) yield* pick(0, sum);
}
const attempt = (program: PvProgram, one: PvExpr): PvCheck | undefined => { try { return check(program, one, false); } catch (error) { if (error instanceof Missing || error instanceof Long) return undefined; throw error; } };

/** Small expressions that use every rule once and keep all promises: something to put where a rule says `a`. */
function samples(program: PvProgram): PvExpr[] {
  const found: PvExpr[] = [];
  for (const rule of program.rules) {
    let left = 40;
    for (const values of choices(namesOf(rule.pattern).map(({ kind }, at) => (kind === 'any' ? [BigInt(at + 1), 0n] : EDGES)))) {
      if (!left--) break;
      const one = build(rule.pattern, new Map(namesOf(rule.pattern).map(({ name }, at) => [name, literal(values[at]!)])));
      if (ruleFor(program.rules, one)?.rule !== rule) continue;
      const checked = attempt(program, one);
      if (checked && !checked.broken) { found.push(one); break; }
    }
  }
  const stop = attempt(program, { kind: 'binary', op: '/', left: literal(1n), right: literal(0n) });
  if (stop && !stop.broken) found.push(stop.of);
  return found;
}
function search(program: PvProgram, proof: PvProof, ready: PvExpr[]) {
  const { rule } = proof;
  const names = namesOf(rule.pattern);
  const models = proof.ways.flatMap(({ broken }) => (broken ? [broken.model] : []));
  const lists = names.map(({ name, kind }) => {
    const numbers = [...new Set([...models.flatMap((model) => model.filter((one) => one.name === name && /^-?\d+$/.test(one.value)).map(({ value }) => BigInt(value))), ...EDGES])].map(literal);
    if (kind === 'const') return numbers;
    const usable = numbers.filter((one) => { const checked = attempt(program, one); return checked && !checked.broken; });
    // Numbers first, then code that does more, in turns.
    return [...usable.slice(0, 3), ...ready, ...usable.slice(3)];
  });
  if (names.length && lists.some(({ length }) => !length)) return;
  let work = PV_LIMITS_RUN.work;
  for (const values of choices(lists)) {
    if (proof.tried >= PV_LIMITS_RUN.tries || work < 0) break;
    proof.tried++;
    const one = build(rule.pattern, new Map(names.map(({ name }, at) => [name, values[at]!])));
    if (ruleFor(program.rules, one)?.rule !== rule) continue;
    const checked = attempt(program, one);
    work -= checked?.code ?? PV_LIMITS_RUN.code;
    if (!checked?.broken) continue;
    proof.example = checked;
    // The same mistake with the simplest numbers.
    const simple = [...values];
    names.forEach(({ kind }, at) => {
      for (const value of EDGES) {
        const old = simple[at]!;
        if (old.kind === 'number' && old.value === value) break;
        simple[at] = literal(value);
        const other = build(rule.pattern, new Map(names.map(({ name }, index) => [name, simple[index]!])));
        const again = (kind === 'const' || !attempt(program, simple[at]!)?.broken) && ruleFor(program.rules, other)?.rule === rule ? attempt(program, other) : undefined;
        if (again?.broken === checked.broken) { proof.example = again; break; }
        simple[at] = old;
      }
    });
    break;
  }
  if (proof.example) proof.example = check(program, proof.example.of, true);
  const { example } = proof;
  if (!example || !['stack', ...PV_REGS].includes(example.broken!)) return;
  // The value is right, but the code around it relies on what was lost.
  for (const outer of program.rules) for (const { name, kind } of namesOf(outer.pattern)) {
    if (kind !== 'any') continue;
    for (const fill of [literal(1n), literal(5n), ...ready.slice(0, 1)]) {
      let at = 1n;
      const one = build(outer.pattern, new Map(namesOf(outer.pattern).map((other) => [other.name, other.name === name ? example.of : other.kind === 'const' ? literal(at++) : fill])));
      const checked = ruleFor(program.rules, one)?.rule === outer ? attempt(program, one) : undefined;
      if (checked && ['value', 'stop', 'go'].includes(checked.broken ?? '')) { proof.outer = check(program, one, true); return; }
    }
  }
}

/* ----------------------------------------------------------------------- tests, for comparison */

/** The same numbers every time, so that everybody sees the same page. */
function dice(seed: number) { let state = seed >>> 0; return (count: number) => { state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; const mixed = Math.imul(state ^ (state >>> 12), 0x297a2d39) >>> 0; return ((mixed ^ (mixed >>> 15)) >>> 0) % count; }; }
const KINDS: PvPattern[] = [
  { kind: 'const', name: 'n' },
  ...(['-', '~'] as const).map((op): PvPattern => ({ kind: 'unary', op, of: { kind: 'any', name: 'a' } })),
  ...(['+', '-', '*', '/', '&', '|', '^', '<', '=='] as const).map((op): PvPattern => ({ kind: 'binary', op, left: { kind: 'any', name: 'a' }, right: { kind: 'any', name: 'b' } })),
  { kind: 'choose', when: { kind: 'any', name: 'a' }, yes: { kind: 'any', name: 'b' }, no: { kind: 'any', name: 'c' } },
];
export function randomExpr(roll: (count: number) => number, kinds: PvPattern[], number: () => bigint, depth: number): PvExpr {
  if (!depth || !roll(5) || !kinds.length) return literal(number());
  const pattern = kinds[roll(kinds.length)]!;
  return build(pattern, new Map(namesOf(pattern).map(({ name, kind }) => [name, kind === 'const' ? literal(number()) : randomExpr(roll, kinds, number, depth - 1)])));
}
function tests(program: PvProgram, kinds: PvPattern[], wide: boolean): PvTests {
  const roll = dice(wide ? 92 : 29);
  const number = () => (!wide || roll(3) ? BigInt(roll(10)) : roll(3) ? EDGES[roll(EDGES.length)]! : signed((BigInt(roll(0x7fffffff)) << 33n) ^ BigInt(roll(0x7fffffff))));
  const result: PvTests = { count: 0, passed: 0 };
  for (let at = 0; at < PV_LIMITS_RUN.tests; at++) {
    const checked = attempt(program, randomExpr(roll, kinds, number, 1 + (at % 3)));
    if (!checked) continue;
    result.count++;
    if (!checked.broken) result.passed++; else if (!result.first || sizeOf(checked.of) < sizeOf(result.first.of)) result.first = checked;
  }
  return result;
}

/* ------------------------------------------------------------------------------------- lesson */

export function tellClaim(claim: PvClaim): string {
  return claim === 'value' ? T('rax 要等于左边的值') : claim === 'stop' ? T('有结果时不能停下') : claim === 'go' ? T('没有结果时要停下') : claim === 'stack' ? T('栈要和开始时一样') : T('{#0} 要和开始时一样', claim);
}
function tell(proof: PvProof, way: PvWay | undefined): string {
  if (!way) return proof.tooLarge ? T('这条规则太复杂，在限定的步数里算不完。') : T('前面的规则已经接走了所有这样的表达式，轮不到这一条。');
  const place = proof.ways.length > 1 ? T('这条规则有 {#0} 条路，这是第 {#1} 条。', proof.ways.length, proof.ways.indexOf(way) + 1) : '';
  const result = way.verdict === 'proved' ? (way.method === 'sums' ? T('最后 rax 和左边的意思化成了同一个式子，其余承诺也都做到了。') : T('把两边拆成 64 位逐位比较，没有一组数能让它们不同，其余承诺也都做到了。'))
    : way.verdict === 'refuted' ? T('有一组数让承诺不成立：{#0}。', tellClaim(way.broken!.claim)) : T('乘积或商拆成位以后看不出是不是相等，这里不知道。');
  return sentences([place, result].filter(Boolean));
}

export function analyzeProven(source: string): { ok: true; analysis: PvAnalysis } | { ok: false; issue: PvIssue } {
  const read = readRules(source);
  if (!read.ok) return read;
  const { program } = read;
  const proofs: PvProof[] = [];
  let nodes = BITS_LIMITS.all;
  try {
    for (const rule of program.rules) {
      const prover = new Prover(program, rule, Math.min(BITS_LIMITS.nodes, nodes));
      let ways: PvWay[] = [];
      let tooLarge = false;
      try { ways = prover.run(); } catch (error) { if (!(error instanceof TooLarge)) throw error; tooLarge = true; }
      const verdict = tooLarge ? 'open' : !ways.length ? 'never' : ways.every((way) => way.verdict === 'proved') ? 'proved' : 'open';
      proofs.push({ rule, regs: prover.regs, ways, verdict, nodes: prover.words.bits.size, ...(tooLarge ? { tooLarge } : {}), tried: 0 });
      nodes = Math.max(10_000, nodes - prover.words.bits.size);
    }
  } catch (error) {
    if (error instanceof Unclear) return { ok: false, issue: error.issue };
    throw error;
  }
  const covered = KINDS.filter((pattern) => { try { return !new Prover(program, { pattern, guards: [], code: [] } as unknown as PvRule).reached; } catch (error) { if (error instanceof TooLarge) return false; throw error; } });
  const ready = samples(program);
  for (const proof of proofs) if (proof.verdict === 'open') { search(program, proof, ready); if (proof.example) proof.verdict = 'wrong'; }
  const run: PvAnalysis['run'] = { code: [], end: [] };
  try { Object.assign(run, compile(program, program.run)); run.check = check(program, program.run, true); } catch (error) {
    if (error instanceof Missing) run.problem = T('没有规则能编译 {#0}。', showExpr(error.of));
    else if (error instanceof Long) run.problem = T('编译出来的指令超过 {#0} 条，已停止。', PV_LIMITS_RUN.code);
    else throw error;
  }
  // Everything that has a rule, and every rule's own left side.
  const kinds = [...covered, ...program.rules.map(({ pattern }) => pattern)].filter(({ kind }) => kind !== 'const' && kind !== 'number');
  const frames = proofs.flatMap((proof, rule): PvFrame[] => (proof.ways.length ? proof.ways.map((way, at) => ({ line: proof.rule.line, rule, way: at, message: tell(proof, way) })) : [{ line: proof.rule.line, rule, way: -1, message: tell(proof, undefined) }]));
  return { ok: true, analysis: { program, proofs, missing: KINDS.filter((pattern) => !covered.includes(pattern)).map((pattern) => showExpr(pattern)), proven: proofs.every(({ verdict }) => verdict === 'proved' || verdict === 'never'), frames, run, tests: { small: tests(program, kinds, false), wide: tests(program, kinds, true) } } };
}
