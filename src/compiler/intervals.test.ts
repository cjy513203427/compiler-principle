import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { analyzeIntervals, combine, EVERYTHING, fits, LIMIT, rangesAt } from './intervals';
import { randomReassocProgram } from './reassoc.random';

const plain = { fold: false, propagate: false, dead: false };
function analyzed(source: string) {
  const { ir, execution, bytecode, diagnostic } = compile(source, plain);
  if (!ir || !execution || !bytecode) throw new Error(diagnostic?.message);
  return { ir, execution, bytecode, analysis: analyzeIntervals(ir) };
}
/** The ranges at the only print of a program. */
function atPrint(source: string) {
  const { ir, analysis } = analyzed(source);
  const ranges = rangesAt(analysis, ir, ir.findIndex((instruction) => instruction.op === 'print'));
  return ranges && Object.fromEntries([...ranges].filter(([name]) => name.startsWith('v')).map(([name, range]) => [name.replace(/^v\d+_/, ''), range]));
}

describe('interval analysis', () => {
  it('combines ranges, and never calls a result safe that is not', () => {
    expect(combine('+', [1, 2], [10, 20])).toEqual([11, 22]);
    expect(combine('-', [1, 2], [10, 20])).toEqual([-19, -8]);
    expect(combine('*', [-2, 3], [-5, 4])).toEqual([-15, 12]);
    expect(combine('*', [0, 0], [-5, -4])).toEqual([0, 0]);
    // The divisor 0 stops the program, so −1 and 1 are the nearest that count.
    expect(combine('/', [-7, 9], [-2, 3])).toEqual([-9, 9]);
    expect(combine('/', [7, 9], [2, 3])).toEqual([0, 4]);
    expect(combine('/', [7, 9], [0, 0])).toEqual([0, 0]);
    expect(fits(combine('+', [LIMIT, LIMIT], [0, 0]))).toBe(true);
    for (const by of [1, 2, 3, LIMIT]) expect(fits(combine('+', EVERYTHING, [by, by]))).toBe(false);
    expect(fits(combine('*', [94906266, 94906266], [94906266, 94906266]))).toBe(false);
  });

  it('bounds a loop counter by the loop test, and what depends on it', () => {
    expect(atPrint('int i = 0; int k = 0; while (i < 10) { k = i * 4; print(k); i = i + 1; }')).toEqual({ i: [0, 9], k: [0, 36] });
    expect(atPrint('int i = 10; while (i > 0) { i = i - 3; } print(i);')).toEqual({ i: [-2, 0] });
    // Nothing bounds the sum, but it never goes below 0.
    expect(atPrint('int i = 0; int s = 0; while (i < 10) { s = s + i; i = i + 1; } print(s);')).toEqual({ i: [10, 10], s: [0, LIMIT] });
  });

  it('joins branches, and leaves out a branch that cannot be taken', () => {
    expect(atPrint('int a = 3; int x = 0; if (a < 5) { x = 1; } else { x = 100; } print(x);')).toEqual({ a: [3, 3], x: [1, 1] });
    expect(atPrint('int i = 0; int x = 0; while (i < 4) { if (i == 2) { x = 50; } else { x = i; } i = i + 1; } print(x);')).toEqual({ i: [4, 4], x: [0, 50] });
    expect(atPrint('int a = 3; if (a > 5) { print(a); }')).toBeUndefined();
  });

  it('contains every value a random program really computes', { timeout: 60_000 }, () => {
    let checked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const source = randomReassocProgram(seed);
      const { ir, execution, bytecode, analysis } = analyzed(source);
      expect(analysis.converged, source).toBe(true);
      const known = new Map<number, ReturnType<typeof rangesAt>>();
      for (const step of execution.steps) {
        const at = bytecode[step.nextPc]?.irIndex;
        if (at === undefined || at >= ir.length || bytecode[step.nextPc - 1]?.irIndex === at) continue;
        if (!known.has(at)) known.set(at, rangesAt(analysis, ir, at));
        const ranges = known.get(at);
        if (!ranges) throw new Error(`instruction ${at} was reached\n${source}`);
        for (const [name, value] of Object.entries(step.memory)) {
          const range = ranges.get(name);
          if (typeof value !== 'number' || !range) continue;
          checked++;
          if (value < range[0] || value > range[1]) throw new Error(`${name} = ${value} outside ${range} at ${at}\n${source}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(20_000);
  });
});
