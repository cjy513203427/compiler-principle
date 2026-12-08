import { describe, expect, it } from 'vitest';
import { algebraSummary, algebraRecord, simplifyAlgebra, unsafeAlgebra } from './algebra';
import { compile } from './index';
import { instructionText } from './ir';
import { presets } from '../content/lessons';
import type { Instruction, Operand, Value } from './model';
import { seededRandom } from '../testing/random';

type Binary = Extract<Instruction, { op: 'binary' }>;
const ref = (name: string): Operand => ({ kind: 'ref', name });
const lit = (value: Value): Operand => ({ kind: 'constant', value });
const binary = (left: Operand, operator: string, right: Operand): Binary => ({ op: 'binary', dest: 't0', operator, left, right, nodeId: 0 });
const after = (instruction: Binary) => {
  const rewrite = simplifyAlgebra(instruction);
  return rewrite && instructionText(rewrite.result);
};
const preset = (id: string) => presets.find((item) => item.id === id)!.code;
const final = (source: string, algebra = true) =>
  compile(source, { fold: true, propagate: true, dead: true, algebra }).optimization!.at(-1)!.instructions.map(instructionText);

describe('algebraic identities', () => {
  it('rewrites the identities that hold for every value', () => {
    const x = ref('x');
    expect(after(binary(x, '+', lit(0)))).toBe('t0 = x');
    expect(after(binary(lit(0), '+', x))).toBe('t0 = x');
    expect(after(binary(x, '-', lit(0)))).toBe('t0 = x');
    expect(after(binary(x, '*', lit(1)))).toBe('t0 = x');
    expect(after(binary(lit(1), '*', x))).toBe('t0 = x');
    expect(after(binary(x, '/', lit(1)))).toBe('t0 = x');
    expect(after(binary(x, '*', lit(0)))).toBe('t0 = 0');
    expect(after(binary(lit(0), '*', x))).toBe('t0 = 0');
    expect(after(binary(x, '-', x))).toBe('t0 = 0');
    for (const operator of ['==', '<=', '>=']) expect(after(binary(x, operator, x))).toBe('t0 = true');
    for (const operator of ['!=', '<', '>']) expect(after(binary(x, operator, x))).toBe('t0 = false');
  });
  it('leaves everything else alone, including unary minus and identities of another variable', () => {
    const x = ref('x');
    // 0 - x is how the IR writes -x; it is not x - 0.
    expect(after(binary(lit(0), '-', x))).toBeUndefined();
    expect(after(binary(lit(1), '/', x))).toBeUndefined();
    expect(after(binary(x, '-', ref('y')))).toBeUndefined();
    expect(after(binary(x, '*', lit(2)))).toBeUndefined();
    expect(after(binary(x, '+', x))).toBeUndefined();
  });
  it('keeps divisions that would hide a division by zero, and says why', () => {
    const x = ref('x');
    for (const instruction of [binary(x, '/', x), binary(lit(0), '/', x)]) {
      expect(simplifyAlgebra(instruction)).toBeUndefined();
      expect(unsafeAlgebra(instruction)).toContain('x 为 0');
      expect(algebraRecord(instruction, undefined)?.kept).toBeDefined();
    }
    expect(unsafeAlgebra(binary(x, '/', ref('y')))).toBeUndefined();
    expect(algebraSummary([algebraRecord(binary(x, '/', x), undefined)!])).toContain('保留 t0 = x / x');
  });
  it('still applies an identity to two constants when folding is off', () => {
    expect(after(binary(lit(5), '*', lit(1)))).toBe('t0 = 5');
    const steps = compile('int one = 1; int x = 5; x = x * one; print(x - x);', { fold: false, propagate: true, dead: false, algebra: true }).optimization!;
    // x * one → 5 * 1 → 5, which propagates on; 5 - 5 is left to folding, which is off.
    expect(steps[1].instructions.map(instructionText)).toEqual(['v0_one = 1', 'v1_x = 5', 't0 = 5', 'v1_x = 5', 't1 = 5 - 5', 'print t1']);
  });
});

describe('algebra in the optimizer', () => {
  it('simplifies what propagation cannot, and a branch it makes constant disappears', () => {
    const code = final(preset('algebra'));
    expect(code).toContain('t3 = v0_x');
    expect(code).toContain('t4 = v2_a');
    expect(code.some((line) => line.includes(' - v3_b'))).toBe(false);
    expect(code.some((line) => line.startsWith('ifFalse t6') || line === 'L2:')).toBe(false);
    const off = final(preset('algebra'), false);
    expect(off).toContain('t3 = v0_x * 1');
    expect(off).toContain('L2:');
    const steps = compile(preset('algebra'), { fold: true, propagate: true, dead: true, algebra: true }).optimization!;
    expect(steps[1].title).toBe('跨块传播、折叠与代数化简');
    expect(steps[1].detail).toContain('共 2 轮');
  });
  it('keeps x / x and reports the same division by zero', () => {
    const result = compile(preset('algebra-trap'), { fold: true, propagate: true, dead: true, algebra: true });
    expect(result.optimization!.at(-1)!.instructions.map(instructionText)).toContain('t3 = v0_x / v0_x');
    expect(result.optimization![1].detail).toContain('保留 t3 = v0_x / v0_x');
    expect(result.execution!.error?.message).toBe(result.baseline!.error?.message);
    expect(result.execution!.error?.message).toContain('除数不能为 0');
  });
  it('removes an unused x * 1 that the optimizer would otherwise keep as possibly trapping', () => {
    expect(final('int x = 0; int i = 0; while (i < 2) { x = x + 4; i = i + 1; } int unused = x * 1; print(x);', true))
      .not.toContain('t3 = v0_x * 1');
    expect(final('int x = 0; int i = 0; while (i < 2) { x = x + 4; i = i + 1; } int unused = x * 1; print(x);', false))
      .toContain('t3 = v0_x * 1');
  });
  it('matches the unoptimized program on random identities, including x = 0, under every option combination', () => {
    const random = seededRandom(20261208);
    const operators = ['+', '-', '*', '/', '<', '<=', '>', '>=', '==', '!='];
    const operands = ['x', 'y', '0', '1', '2'];
    for (let trial = 0; trial < 40; trial++) {
      const start = random(5) - 2;
      const step = random(3) - 1;
      const lines = Array.from({ length: 4 }, () => {
        const left = operands[random(operands.length)];
        const right = random(2) ? left : operands[random(operands.length)];
        return `print(${left} ${operators[random(operators.length)]} ${right});`;
      });
      // The loop makes x unknown to the analysis; it ends at start + 2 * step, which may be 0.
      const source = `int x = ${start}; int y = ${random(3)}; int i = 0; while (i < 2) { x = x + ${step}; i = i + 1; } ${lines.join(' ')}`;
      for (let flags = 0; flags < 16; flags++) {
        const result = compile(source, { fold: !!(flags & 1), propagate: !!(flags & 2), dead: !!(flags & 4), algebra: !!(flags & 8) });
        // A division by zero (0 / 0, or x / x with x = 0) comes back as a 'vm' diagnostic and is compared below;
        // any other stage would mean the program did not compile.
        if (result.diagnostic?.stage !== 'vm') expect(result.diagnostic, source).toBeUndefined();
        expect(result.execution!.output, source).toEqual(result.baseline!.output);
        expect(result.execution!.error?.message, source).toBe(result.baseline!.error?.message);
      }
    }
  });
});
