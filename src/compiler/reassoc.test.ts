import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { instructionText } from './ir';
import { decisionText, RA_VERSIONS, runWrapped, treeText, type RaVersionId, type ReassocAnalysis } from './reassoc';
import { randomReassocProgram } from './reassoc.random';
import { reassocPresets } from '../content/reassoc';
import { presets } from '../content/lessons';

const options = { fold: false, propagate: false, dead: false };
const preset = (id: string) => reassocPresets.find((item) => item.id === `reassoc-${id}`)!.code;
const version = (analysis: ReassocAnalysis, id: RaVersionId) => analysis.versions.find((item) => item.id === id)!;
const operations = (analysis: ReassocAnalysis) => RA_VERSIONS.map((id) => version(analysis, id).run.operations);
const lines = (analysis: ReassocAnalysis, id: RaVersionId) => version(analysis, id).code.map(instructionText);
/** The order a version chose for the chain the page shows first. */
const order = (analysis: ReassocAnalysis, id: RaVersionId, chain = analysis.focus) => treeText(version(analysis, id).decisions[chain].tree);
const PROVEN = ['clean', 'rank', 'pairs', 'factor'] as const;

function verify(source: string) {
  const result = compile(source, options, { reassoc: true });
  if (!result.ir) throw new Error(`${result.diagnostic?.message}\n${source}`);
  const analysis = result.reassoc!;
  expect(analysis.issues, source).toEqual([]);
  expect(analysis.versions.map((item) => item.id)).toEqual(RA_VERSIONS);
  const original = version(analysis, 'original');
  for (const id of PROVEN) {
    const run = version(analysis, id);
    if (run.outcome === 'unknown') expect(original.run.execution.limited || run.run.execution.limited, source).toBe(true);
    else expect(run.outcome, `${id}\n${source}`).toBe('same');
  }
  for (const item of analysis.versions) {
    // Where results wrap around, every order is right, the careless one included.
    expect(item.wrapped, `${item.id} wrapped\n${source}`).not.toBe('different');
    expect(item.marks.length).toBe(item.code.length);
    expect(item.decisions.length).toBe(analysis.chains.length);
    for (const decision of item.decisions) {
      if (decision.rule === 'proved') expect([...decision.before, ...decision.after].every((step) => step.fits), source).toBe(true);
      if (decision.changed) expect(item.id !== 'original' && item.id !== 'clean', source).toBe(true);
    }
  }
  return analysis;
}

describe('reassociation', () => {
  it('adds up what a loop does not change first, so that part runs once', () => {
    const analysis = verify(preset('loop'));
    expect(operations(analysis)).toEqual([37, 37, 27, 27, 27, 27]);
    expect(analysis.chains[analysis.focus].terms.map((term) => term.rank)).toEqual([1, 2, 1, 0]);
    expect(order(analysis, 'rank')).toBe('((base + gap) + 3) + (i * 4)');
    expect(lines(analysis, 'rank').slice(3, 6)).toEqual(['r0 = v0_base + v1_gap', 'r1 = r0 + 3', 'L0:']);
    expect(version(analysis, 'rank').marks.slice(3, 6)).toEqual(['moved', 'moved', undefined]);
  });

  it('gives each loop its own part', () => {
    const analysis = verify(preset('nested'));
    expect(operations(analysis)).toEqual([82, 73, 53, 53, 53, 53]);
    expect(analysis.chains[analysis.focus].terms.map((term) => term.rank)).toEqual([3, 1, 2, 1]);
    expect(order(analysis, 'rank')).toBe('((base + gap) + (i * 10)) + j');
    const code = lines(analysis, 'rank');
    expect(code.indexOf('r0 = v0_base + v1_gap')).toBeLessThan(code.indexOf('L0:'));
    const inner = code.findIndex((line) => line.startsWith('r1 = r0 + '));
    expect(inner).toBeGreaterThan(code.indexOf('L0:'));
    expect(inner).toBeLessThan(code.indexOf('L2:'));
  });

  it('refuses an order with a partial sum beyond the exact integers; without the proof the program stops', () => {
    const analysis = verify(preset('overflow'));
    expect(operations(analysis)).toEqual([16, 14, 14, 14, 14, 1]);
    const decision = version(analysis, 'rank').decisions[analysis.focus];
    expect(decision.changed).toBe(false);
    expect(treeText(decision.refused!)).toBe('((extra + limit) - used) + i');
    expect(decision.before.every((step) => step.fits)).toBe(true);
    expect(decision.after.filter((step) => !step.fits).map((step) => step.text)).toEqual(['extra + limit']);
    expect(decisionText(decision)).toContain('凭空报错');
    const careless = version(analysis, 'careless');
    expect(careless.outcome).toBe('different');
    expect(careless.wrapped).toBe('same');
    expect(careless.run.execution.output).toEqual([]);
    expect(careless.run.execution.error?.message).toBe('计算结果超出安全整数范围。');
    expect(version(analysis, 'original').run.execution.output).toEqual([9007199254740980, 9007199254740981, 9007199254740982]);
    // The challenge: 6 still fits exactly, 7 is one too many.
    const six = verify(preset('overflow').replace('extra = 15', 'extra = 6'));
    for (const id of ['rank', 'pairs', 'factor'] as const) expect(order(six, id)).toBe('((extra + limit) - used) + i');
    const seven = verify(preset('overflow').replace('extra = 15', 'extra = 7'));
    for (const id of PROVEN) expect(version(seven, id).decisions[seven.focus].changed).toBe(false);
    expect(version(seven, 'careless').run.execution.output).toEqual([]);
  });

  it('reorders an unbounded sum when all summands have the same sign, and only then', () => {
    const analysis = verify(preset('sum'));
    expect(operations(analysis)).toEqual([26, 26, 22, 22, 22, 22]);
    expect(version(analysis, 'rank').decisions[analysis.focus].rule).toBe('sign');
    const mixed = verify(preset('sum').replace('base + i', 'base - i'));
    const decision = version(mixed, 'rank').decisions[mixed.focus];
    expect([decision.changed, !!decision.refused]).toEqual([false, true]);
    expect(operations(mixed)).toEqual([26, 26, 26, 26, 26, 22]);
    // Both orders do overflow here, after the same output.
    const over = verify('int a = 9007199254740000; int b = 1; int s = 0; int i = 0; while (i < 3) { print(i); s = s + (a + i + b); i = i + 1; } print(s);');
    expect(version(over, 'rank').decisions.some((item) => item.rule === 'sign')).toBe(true);
    expect(version(over, 'rank').run.execution.error?.message).toBe('计算结果超出安全整数范围。');
    expect(version(over, 'rank').run.execution.output).toEqual([0, 1]);
  });

  it('keeps a frequent pair together, which sorting alone tears apart', () => {
    const analysis = verify(preset('pairs'));
    expect(operations(analysis)).toEqual([7, 5, 6, 4, 4, 4]);
    expect(analysis.pairs[0]).toEqual({ text: 'm + n', count: 4 });
    expect(analysis.chains.map((chain) => order(analysis, 'rank', chain.id))).toEqual(['m + n', '(a + m) + n', '(b + m) + n', '(m + n) + z']);
    expect(analysis.chains.map((chain) => order(analysis, 'pairs', chain.id))).toEqual(['m + n', '(m + n) + a', '(m + n) + b', '(m + n) + z']);
  });

  it('takes a common factor out of products of the same rank', () => {
    const analysis = verify(preset('factor'));
    expect(operations(analysis)).toEqual([36, 36, 36, 36, 18, 18]);
    expect(order(analysis, 'factor')).toBe('((fee - off) + price) * n');
    expect(version(analysis, 'factor').decisions.filter((item) => item.absorbed).length).toBe(3);
    // Products of different ranks stay apart: a * b can leave the loop on its own.
    const ranks = verify('int a = 2; int b = 3; int i = 0; while (i < 4) { print(a * b + a * i); i = i + 1; }');
    expect(version(ranks, 'factor').decisions.some((item) => item.absorbed)).toBe(false);
  });

  it('merges constants, drops x - x and leaves constants alone that overflow together', () => {
    const tree = (expression: string) => {
      const analysis = verify(`int x = 5; int y = 8; print(${expression});`);
      return treeText(version(analysis, 'rank').decisions[analysis.chains.length - 1].tree);
    };
    expect(tree('4 + (x + 5)')).toBe('x + 9');
    expect(tree('(x + 5) - 3')).toBe('x + 2');
    expect(tree('x + 3 - 3')).toBe('x');
    expect(tree('x + y - x')).toBe('y');
    expect(tree('2 - x - y')).toBe('2 - (x + y)');
    expect(tree('-x - y')).toBe('0 - (x + y)');
    expect(tree('2 * x * 3')).toBe('x * 6');
    expect(tree('x * 0 * y')).toBe('0');
    const constants = verify('int x = 5; print(9007199254740990 - x + 9);');
    expect(decisionText(version(constants, 'rank').decisions[0])).toContain('几个常数合起来就超出');
  });

  it('does not let a sum that may overflow change places with a division by zero', () => {
    // s + a may overflow before b / i is reached; sorted, the division comes first and its error would win.
    const source = (divisor: string) => `int a = 5; int b = 7; int s = 0; int i = 0; while (i < 3) { s = s + a + b / ${divisor}; i = i + 1; } print(s);`;
    const sum = (analysis: ReassocAnalysis) => version(analysis, 'rank').decisions.find((_, index) => analysis.chains[index].terms.length === 3)!;
    const refused = sum(verify(source('i')));
    expect([refused.changed, refused.division]).toEqual([false, true]);
    expect(decisionText(refused)).toContain('除零');
    expect(sum(verify(source('(i + 1)'))).rule).toBe('sign');
  });

  it('wraps results at 32 bits like int in Java', () => {
    const wrapped = (source: string) => runWrapped(compile(source, options).ir!);
    expect(wrapped('int x = 2147483647; print(x + 1); print(x * 2); print(0 - x - 2); print(x > 0);').output).toEqual(['-2147483648', '-2', '2147483647', 'true']);
    expect(wrapped('int z = 0; print(1); print(1 / z);')).toEqual({ output: ['1'], stopped: 'zero' });
    expect(wrapped('int i = 0; while (i < 1) { }').stopped).toBe('limit');
  });

  it('needs the exactness: floating-point sums depend on the order', () => {
    // The note quotes these two values and the example from GCC's manual.
    expect([(0.1 + 0.2) + 0.3, 0.1 + (0.2 + 0.3)]).toEqual([0.6000000000000001, 0.6]);
    expect((0.4 + 2 ** 52) - 2 ** 52).toBe(0);
  });

  it('holds for the programs of the other labs', { timeout: 60_000 }, () => {
    for (const { code } of [...reassocPresets, ...presets]) if (compile(code, options).ir) verify(code);
  });

  it('holds on seeded random programs with nested loops, divisions and values next to the limit', { timeout: 60_000 }, () => {
    const seen = { proved: 0, sign: 0, refused: 0, absorbed: 0, careless: 0, errors: 0, better: 0, worse: 0 };
    for (let seed = 1; seed <= 300; seed++) {
      const analysis = verify(randomReassocProgram(seed));
      for (const decision of version(analysis, 'factor').decisions) {
        if (decision.rule === 'proved') seen.proved++;
        if (decision.rule === 'sign') seen.sign++;
        if (decision.refused) seen.refused++;
        if (decision.absorbed) seen.absorbed++;
      }
      if (version(analysis, 'careless').outcome === 'different') seen.careless++;
      const [original, clean, , , factor] = operations(analysis);
      if (version(analysis, 'original').run.execution.error) seen.errors++;
      else if (factor !== clean && original) seen[factor < clean ? 'better' : 'worse']++;
    }
    // Every rule fires, skipping the proof goes wrong, and the orders pay off far more often than not.
    for (const [name, count] of Object.entries(seen)) if (name !== 'worse') expect(count, name).toBeGreaterThan(0);
    expect(seen.better).toBeGreaterThan(10 * seen.worse);
  });
});
