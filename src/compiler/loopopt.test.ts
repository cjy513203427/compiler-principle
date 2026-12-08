import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { instructionText } from './ir';
import { compareVmExecutions } from './outssa';
import { loopOptPresets } from '../content/loopopt';
import { presets } from '../content/lessons';

const options = { fold: false, propagate: false, dead: false };
const preset = (id: string) => loopOptPresets.find((item) => item.id === id)!.code;

function verify(source: string) {
  const result = compile(source, options, { loopopt: true });
  if (!result.ir) throw new Error(result.diagnostic?.message);
  const analysis = result.loopopt!;
  expect(analysis.issues, source).toEqual([]);
  expect(analysis.valid, source).toBe(true);
  const { original, reduced, inverted } = analysis.runs!;
  for (const run of [reduced, inverted]) {
    const outcome = compareVmExecutions(original.execution, run.execution);
    if (outcome === 'unknown') expect(original.execution.limited || run.execution.limited, source).toBe(true);
    else expect(outcome, source).toBe('same');
  }
  // Strength reduction adds no multiplication or division apart from the one that starts each holder before
  // its loop (that one still runs when the loop makes zero trips or the program stops before reaching the old
  // product), and inversion never changes how many conditional tests run (it only moves them).
  if (!original.execution.limited && !reduced.execution.limited && !inverted.execution.limited) {
    const holders = new Set(analysis.loops.flatMap((loop) => loop.candidates.flatMap((candidate) => (candidate.reduced && candidate.holder ? [candidate.holder] : []))));
    const starts = new Set(analysis.reduced.flatMap((instruction, index) => (instruction.op === 'binary' && instruction.operator === '*' && holders.has(instruction.dest) ? [index] : [])));
    const startRuns = reduced.execution.steps.filter((step) => step.pc >= 0 && reduced.bytecode[step.pc]?.op === 'MUL' && starts.has(reduced.bytecode[step.pc].irIndex ?? -1)).length;
    expect(reduced.multiplications - startRuns, source).toBeLessThanOrEqual(original.multiplications);
    expect(inverted.multiplications, source).toBe(reduced.multiplications);
    expect(inverted.branches, source).toBe(reduced.branches);
    expect(inverted.jumps, source).toBeLessThanOrEqual(reduced.jumps);
  }
  for (const mark of analysis.reducedMarks) expect(analysis.reduced[mark], source).toBeDefined();
  for (const mark of analysis.invertedMarks) expect(analysis.inverted[mark], source).toBeDefined();
  expect(analysis.frames[0].kind).toBe('initial');
  expect(analysis.frames.at(-1)!.kind).toBe('complete');
  return analysis;
}

describe('induction variables, strength reduction and loop inversion', () => {
  it('replaces 2 * i in the book example with an addition per round, then drops the goto', () => {
    const analysis = verify(preset('iv-book'));
    const [loop] = analysis.loops;
    const i = loop.variables.find((item) => item.name.endsWith('_i'))!;
    const j = loop.variables.find((item) => item.name.endsWith('_j'))!;
    expect(i).toMatchObject({ basic: true, step: 1, range: { start: 1, bound: 10, relation: '<', low: 1, high: 10 } });
    expect(j.basic).toBe(false);
    expect(loop.candidates).toMatchObject([{ reduced: true, factor: 2, holder: 'sr0' }]);
    expect(loop.inversion?.inverted).toBe(true);
    const { original, reduced, inverted } = analysis.runs!;
    expect([original.multiplications, reduced.multiplications, inverted.multiplications]).toEqual([9, 1, 1]);
    expect([original.additions, reduced.additions, inverted.additions]).toEqual([9, 18, 18]);
    expect([original.jumps, reduced.jumps, inverted.jumps]).toEqual([9, 9, 0]);
    expect(original.execution.output).toEqual([18]);
    // The page's notes say strength reduction makes this VM run more bytecode, inversion fewer.
    expect(reduced.execution.steps.length).toBeGreaterThan(original.execution.steps.length);
    expect(inverted.execution.steps.length).toBeLessThan(reduced.execution.steps.length);
    const texts = analysis.reducedMarks.map((index) => instructionText(analysis.reduced[index]));
    expect(texts).toEqual([`sr0 = ${i.name} * 2`, expect.stringMatching(/^t\d+ = sr0$/), 'sr0 = sr0 + 2']);
    const kinds = analysis.invertedMarks.map((index) => analysis.inverted[index].op);
    expect(kinds).toEqual(['label', 'binary', 'branch']);
  });

  it('attributes i * 3 in an inner loop to the outer loop, where i changes', () => {
    const analysis = verify(preset('iv-nested'));
    const [outer, inner] = analysis.loops;
    expect(outer.candidates).toMatchObject([{ reduced: true, factor: 3 }]);
    expect(inner.candidates).toEqual([]);
    expect(analysis.loops.every((loop) => loop.inversion?.inverted)).toBe(true);
    expect(analysis.runs!.original.multiplications - analysis.runs!.reduced.multiplications).toBe(12 - 1);
  });

  it('subtracts the increment when the variable counts down', () => {
    const analysis = verify(preset('iv-down'));
    expect(analysis.loops[0].variables.find((item) => item.basic)).toMatchObject({ step: -2, range: { low: -1, high: 10 } });
    expect(analysis.reduced.map(instructionText)).toContain('sr0 = sr0 - 8');
  });

  it('keeps a multiplication whose last saved value would leave the safe integer range', () => {
    const analysis = verify(preset('iv-overflow'));
    expect(analysis.loops[0].candidates).toMatchObject([{ reduced: false, factor: 1000000000000000 }]);
    expect(analysis.reducedMarks).toEqual([]);
    // One more digit of headroom and it would be reduced.
    const smaller = verify(preset('iv-overflow').replace('1000000000000000', '100000000000000'));
    expect(smaller.loops[0].candidates[0].reduced).toBe(true);
  });

  it('keeps a multiplication when the loop bound is not a compile-time constant', () => {
    const analysis = verify(preset('iv-unknown'));
    const second = analysis.loops[1];
    expect(second.candidates).toMatchObject([{ reduced: false, factor: 5 }]);
    expect(second.variables.find((item) => item.name.endsWith('_i'))).toMatchObject({ basic: true, range: undefined });
  });

  it('does not invert a loop whose condition is a plain boolean variable', () => {
    const analysis = verify(preset('inv-bool'));
    expect(analysis.loops[0].inversion?.inverted).toBe(false);
    expect(analysis.inverted).toEqual(analysis.reduced);
  });

  it('keeps the division by zero in the condition at the same moment after inversion', () => {
    const analysis = verify(preset('inv-trap'));
    expect(analysis.loops[0].inversion?.inverted).toBe(true);
    expect(analysis.runs!.inverted.execution.output).toEqual([0, 1, 2]);
    expect(analysis.runs!.inverted.execution.error?.message).toBe(analysis.runs!.original.execution.error?.message);
  });

  it('does not reduce in a loop that never runs when the saved value would leave the range', () => {
    const source = 'int i = 9007199254740991;\nwhile (i < 0) {\n  print(i * 2);\n  i = i + 1;\n}\nprint(7);';
    const analysis = verify(source);
    expect(analysis.loops[0].candidates[0].reduced).toBe(false);
    expect(analysis.runs!.reduced.execution.output).toEqual([7]);
  });

  it('still pays the starting multiplication before a loop that makes zero trips', () => {
    // The note “次数不等于时间” says so; the multiplication before the loop runs even though no round does.
    const analysis = verify('int i = 10;\nint s = 0;\nwhile (i < 5) {\n  s = s + i * 3;\n  i = i + 1;\n}\nprint(s);');
    expect(analysis.loops[0].candidates[0].reduced).toBe(true);
    const { original, reduced, inverted } = analysis.runs!;
    expect([original.multiplications, reduced.multiplications, inverted.multiplications]).toEqual([0, 1, 1]);
    expect(reduced.execution.output).toEqual([0]);
  });

  it('needs a single constant update outside inner loops and a bound it can reason about', () => {
    const twice = verify('int i = 0;\nwhile (i < 6) {\n  print(i * 4);\n  i = i + 1;\n  i = i + 1;\n}');
    expect(twice.loops[0].variables[0].basic).toBe(false);
    const inner = verify('int i = 0;\nint j = 0;\nwhile (i < 6) {\n  print(i * 4);\n  while (j < 1) {\n    i = i + 1;\n    j = j + 1;\n  }\n  i = i + 1;\n  j = 0;\n}');
    expect(inner.loops[0].variables.find((item) => item.name.endsWith('_i'))?.basic).toBe(false);
    const unequal = verify('int i = 0;\nwhile (i != 6) {\n  print(i * 4);\n  i = i + 2;\n}');
    expect(unequal.loops[0].candidates[0].reduced).toBe(false);
  });

  it('leaves a program without loops unchanged', () => {
    const analysis = verify('int x = 3;\nprint(x * 4);');
    expect(analysis.loops).toEqual([]);
    expect(analysis.reduced).toEqual(analysis.inverted);
    expect(analysis.reducedMarks).toEqual([]);
  });

  it('holds for every Mini C preset', () => {
    for (const { code } of [...presets, ...loopOptPresets]) if (compile(code, options).ir) verify(code);
  });

  it('holds on seeded random loops with large factors, nested loops, zero trips and trapping conditions', () => {
    let seed = 2026;
    // Math.imul keeps the product exact (a plain float product passes 2^53 and drops its low bits); the low bits
    // of a power-of-two LCG still cycle quickly, so draw from the high ones.
    const random = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 16) % n; };
    const factors = ['2', '3', '-4', '1000', '1000000000000', '4503599627370496', '0', '1'];
    let reducedAny = 0;
    let keptAny = 0;
    for (let round = 0; round < 80; round++) {
      const up = random(2) === 0;
      const step = 1 + random(3);
      const start = up ? random(4) - 1 : 6 + random(5);
      const bound = up ? 3 + random(6) : random(3);
      const relation = up ? ['<', '<=', '!='][random(3)] : ['>', '>=', '!='][random(3)];
      const lines = ['int d = 3;', 'int s = 0;', `int i = ${start};`, 'int k = 0;'];
      if (random(4) === 0) lines.push('while (k < 2) {', '  d = d + 1;', '  k = k + 1;', '}');
      const limit = random(5) === 0 ? 'd + 4' : random(6) === 0 ? `${bound} + 12 / (d - 3)` : String(bound);
      lines.push(`while (i ${relation} ${limit}) {`);
      lines.push(`  s = s + i * ${factors[random(factors.length)]};`);
      if (random(2)) lines.push(`  print(${factors[random(factors.length)]} * i);`);
      if (random(3) === 0) lines.push('  int j = 0;', '  while (j < 2) {', `    s = s + i * ${factors[random(factors.length)]} + j;`, '    j = j + 1;', '  }');
      lines.push(`  i = i ${up ? '+' : '-'} ${step};`, '}', 'print(s);');
      const analysis = verify(lines.join('\n'));
      for (const loop of analysis.loops)
        for (const candidate of loop.candidates) candidate.reduced ? reducedAny++ : keptAny++;
    }
    // The generator must reach both decisions, or the check above proves little.
    expect(reducedAny).toBeGreaterThan(10);
    expect(keptAny).toBeGreaterThan(10);
  });
});
