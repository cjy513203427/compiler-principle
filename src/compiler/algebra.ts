import { T } from '../i18n';
import { constant, type Instruction, type Operand, type Value } from './model';

type Binary = Extract<Instruction, { op: 'binary' }>;
export interface AlgebraRewrite {
  /** The identity that justifies the rewrite, written with x for the variable operand. */
  rule: string;
  result: Extract<Instruction, { op: 'move' }>;
}
export interface AlgebraRecord {
  before: string;
  after?: string;
  rule?: string;
  /** Set when the instruction looks simplifiable but is kept: the reason it is not. */
  kept?: string;
}

const text = (operand: Operand) => (operand.kind === 'constant' ? String(operand.value) : operand.name);
const binaryText = (instruction: Binary) =>
  `${instruction.dest} = ${text(instruction.left)} ${instruction.operator} ${text(instruction.right)}`;
const is = (operand: Operand, value: Value) => operand.kind === 'constant' && operand.value === value;
const sameName = (left: Operand, right: Operand) =>
  left.kind === 'ref' && right.kind === 'ref' && left.name === right.name;
const ALWAYS_TRUE = new Set(['==', '<=', '>=']);
const ALWAYS_FALSE = new Set(['!=', '<', '>']);

/**
 * Algebraic identities that hold for every value the operand can take, including the ones where
 * the original would stop with an error: the result is never computed differently, and a rewrite
 * never removes a division by zero or an out-of-range result. Operands are names or constants, so
 * reading them cannot fail; the computation of a temporary operand stays where it is.
 */
export function simplifyAlgebra(instruction: Binary): AlgebraRewrite | undefined {
  const { operator, left, right } = instruction;
  // The optimizer folds two constants first; with folding off, 5 * 1 still is 5.
  const to = (value: Operand, rule: string): AlgebraRewrite => ({
    rule,
    result: { op: 'move', dest: instruction.dest, value, nodeId: instruction.nodeId },
  });
  if (operator === '+' && is(right, 0)) return to(left, 'x + 0 = x');
  if (operator === '+' && is(left, 0)) return to(right, '0 + x = x');
  if (operator === '-' && is(right, 0)) return to(left, 'x - 0 = x');
  if (operator === '*' && is(right, 1)) return to(left, 'x * 1 = x');
  if (operator === '*' && is(left, 1)) return to(right, '1 * x = x');
  if (operator === '/' && is(right, 1)) return to(left, 'x / 1 = x');
  if (operator === '*' && is(right, 0)) return to(constant(0), 'x * 0 = 0');
  if (operator === '*' && is(left, 0)) return to(constant(0), '0 * x = 0');
  if (sameName(left, right)) {
    if (operator === '-') return to(constant(0), 'x - x = 0');
    if (ALWAYS_TRUE.has(operator)) return to(constant(true), `x ${operator} x = true`);
    if (ALWAYS_FALSE.has(operator)) return to(constant(false), `x ${operator} x = false`);
  }
  return undefined;
}

/** Why a rewrite that looks like an identity would change the program; undefined if none applies. */
export function unsafeAlgebra(instruction: Binary): string | undefined {
  const { operator, left, right } = instruction;
  if (operator !== '/' || right.kind !== 'ref') return undefined;
  if (sameName(left, right))
    return T('{#0} 为 0 时原程序在这里报除零错误，所以不能化成 1。', right.name);
  if (is(left, 0)) return T('{#0} 为 0 时原程序在这里报除零错误，所以不能化成 0。', right.name);
  return undefined;
}

/** Records one instruction that algebra rewrote or deliberately kept. */
export function algebraRecord(instruction: Binary, rewrite: AlgebraRewrite | undefined): AlgebraRecord | undefined {
  if (rewrite) {
    const { result } = rewrite;
    return { before: binaryText(instruction), after: `${result.dest} = ${text(result.value)}`, rule: rewrite.rule };
  }
  const kept = unsafeAlgebra(instruction);
  return kept ? { before: binaryText(instruction), kept } : undefined;
}

/** One sentence per step detail: what was rewritten by which identity, and what was kept and why. */
export function algebraSummary(records: AlgebraRecord[]): string {
  const rewritten = records.filter((record) => record.after);
  const kept = records.filter((record) => record.kept);
  const parts: string[] = [];
  if (rewritten.length)
    parts.push(
      T(
        '代数化简 {#0} 处：{#1}。',
        rewritten.length,
        rewritten.map((record) => T('{#0} → {#1}（{#2}）', record.before, record.after!, record.rule!)).join(T('；')),
      ),
    );
  else parts.push(T('没有可以按代数恒等式化简的运算。'));
  for (const record of kept) parts.push(T('保留 {#0}：{#1}', record.before, record.kept!));
  return parts.reduce((all, part) => T('{#0}{#1}', all, part));
}
