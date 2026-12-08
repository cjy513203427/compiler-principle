import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { instructionText } from './ir';
import { compareVmExecutions } from './outssa';
import { prePresets } from '../content/pre';
import { presets } from '../content/lessons';

const options = { fold: false, propagate: false, dead: false };
const preset = (id: string) => prePresets.find((item) => item.id === id)!.code;
const texts = (code: { op: string }[], marks: number[]) => marks.map((index) => instructionText(code[index] as never));

function verify(source: string) {
  const result = compile(source, options, { pre: true });
  if (!result.ir) throw new Error(result.diagnostic?.message);
  const analysis = result.pre!;
  expect(analysis.issues, source).toEqual([]);
  expect(analysis.valid, source).toBe(true);
  const { original, cse, pre, gvn } = analysis.runs!;
  expect(gvn, source).toBeDefined();
  const versions = [cse, pre, gvn!];
  for (const run of versions) {
    const outcome = compareVmExecutions(original.execution, run.execution);
    if (outcome === 'unknown') expect(original.execution.limited || run.execution.limited, source).toBe(true);
    else expect(outcome, source).toBe('same');
  }
  // On a run that ends normally no path computes more: a computation put on an edge replaces the one
  // the merge block would have made, and value numbering only turns computations into copies.
  if (!original.execution.error && ![original, ...versions].some((run) => run.execution.limited)) {
    expect(cse.operations, source).toBeLessThanOrEqual(original.operations);
    expect(pre.operations, source).toBeLessThanOrEqual(cse.operations);
    expect(gvn!.operations, source).toBeLessThanOrEqual(original.operations);
  }
  for (const mark of analysis.cseMarks) expect(analysis.afterCse[mark], source).toBeDefined();
  for (const mark of analysis.preMarks) expect(analysis.afterPre[mark], source).toBeDefined();
  for (const mark of analysis.gvn!.marks) expect(analysis.gvn!.lowered[mark], source).toBeDefined();
  for (const candidate of analysis.candidates) {
    const start = analysis.rounds.find((item) => item.round === candidate.round - 1)?.code ?? analysis.afterCse;
    expect(instructionText(start[candidate.line]), source).toBe(candidate.text);
  }
  expect(analysis.frames[0].kind).toBe('initial');
  expect(analysis.frames.at(-1)!.kind).toBe('complete');
  return analysis;
}

describe('partial redundancy elimination and global value numbering', () => {
  it('puts x + 4 into the empty else branch of the book example', () => {
    const analysis = verify(preset('pre-book'));
    expect(analysis.candidates).toMatchObject([{ round: 1, label: 'L1', expression: 'v0_x + 4', inserted: true,
      edges: [{ from: 'B1', available: true }, { from: 'B2', available: false, placement: 'end' }] }]);
    expect(texts(analysis.afterPre, analysis.preMarks)).toEqual(['cse0 = t1', 'pre0 = v0_x + 4', 'cse0 = pre0', 't2 = cse0']);
    const { original, cse, pre, gvn } = analysis.runs!;
    expect([original, cse, pre, gvn!].map((run) => run.operations)).toEqual([4, 4, 3, 4]);
    expect(original.execution.output).toEqual([18]);
  });

  it('splits the critical edge when the else branch is missing', () => {
    const analysis = verify(preset('pre-critical'));
    expect(analysis.candidates[0].edges).toMatchObject([{ from: 'B0', available: false, placement: 'split' }, { from: 'B1', available: true }]);
    expect(analysis.rounds).toMatchObject([{ round: 1, edges: 1, splits: ['Lp0'], replaced: 1 }]);
    const code = analysis.afterPre.map(instructionText);
    expect(code).toContain('ifFalse v1_c goto Lp0');
    // The then branch jumps over the new block, so it still computes x + 4 only once.
    expect(code.slice(code.indexOf('goto L0'), code.indexOf('L0:') + 1)).toEqual(['goto L0', 'Lp0:', 'pre0 = v0_x + 4', 'cse0 = pre0', 'L0:']);
    expect(analysis.runs!.pre.operations).toBe(3);
  });

  it('moves the loop condition invariant in front of the loop', () => {
    const analysis = verify(preset('pre-loop'));
    const code = analysis.afterPre.map(instructionText);
    expect(code.indexOf('pre0 = v0_limit * 2')).toBe(code.indexOf('L0:') - 1);
    expect(code[code.indexOf('L0:') + 1]).toBe('t0 = pre0');
    expect([analysis.runs!.original.operations, analysis.runs!.pre.operations]).toEqual([34, 26]);
  });

  it('does not move a division that may trap in front of a print', () => {
    const analysis = verify(preset('pre-trap'));
    expect(analysis.candidates).toMatchObject([{ inserted: false, expression: 'v0_a / v1_d' }]);
    expect(analysis.candidates[0].reason).toContain('print 1');
    expect(analysis.rounds).toEqual([]);
    expect(analysis.afterPre).toEqual(analysis.afterCse);
    expect(analysis.runs!.pre.execution).toMatchObject({ output: [1], error: { message: '整数除法的除数不能为 0。' } });
  });

  it('finds w + 4 = x + 4 by value, which name-based elimination misses', () => {
    const analysis = verify(preset('gvn-book'));
    expect(analysis.cseReplaced).toBe(0);
    expect(analysis.gvn!.replaced).toBe(1);
    const reuse = analysis.gvn!.records.find((item) => item.reuse && !item.phi)!;
    expect(reuse).toMatchObject({ block: 'B1', key: '#3 + #4', reuse: 't1.1' });
    expect(texts(analysis.gvn!.lowered, analysis.gvn!.marks)).toEqual(['t2.1 = t1.1']);
  });

  it('reuses a value computed in both branches only with available expressions', () => {
    const analysis = verify(preset('gvn-dominance'));
    expect(analysis.cseReplaced).toBe(1);
    expect(analysis.gvn!.replaced).toBe(0);
    expect([analysis.runs!.cse.operations, analysis.runs!.gvn!.operations]).toEqual([3, 4]);
  });

  it('gives a φ whose inputs carry one value number that number', () => {
    const analysis = verify(preset('gvn-phi'));
    expect(analysis.gvn!.records.filter((item) => item.uniform)).toMatchObject([{ block: 'B3', number: 't1.1' }]);
    expect(analysis.gvn!.replaced).toBe(2);
    expect([analysis.runs!.cse.operations, analysis.runs!.gvn!.operations]).toEqual([5, 4]);
  });

  it('lets each method find something in the comparison preset', () => {
    const analysis = verify(preset('pre-compare'));
    const { original, cse, pre, gvn } = analysis.runs!;
    expect([original, cse, pre, gvn!].map((run) => run.operations)).toEqual([9, 8, 7, 7]);
    expect(analysis.gvn!.records.filter((item) => item.reuse && !item.phi).map((item) => item.key)).toEqual(['#6 * #7', '#6 + #7']);
  });

  it('keeps output and errors on every Mini C preset', () => {
    for (const { code } of [...presets, ...prePresets]) {
      const result = compile(code, options, { pre: true });
      if (result.ir) verify(code);
    }
  });

  it('holds on seeded random programs with branches, loops, division by zero and overflow', () => {
    let seed = 2026;
    // Math.imul keeps the product exact (a plain float product passes 2^53 and drops its low bits); the low bits
    // of a power-of-two LCG still cycle quickly, so draw from the high ones.
    const random = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 16) % n; };
    const pick = <T,>(list: T[]) => list[random(list.length)];
    const names = ['a', 'b', 'c', 'd'];
    // Most writes go to x and y, which no expression reads, so computations stay available across blocks.
    const targets = ['x', 'y', 'x', 'y', 'x', ...names];
    const pool = ['a + b', 'b * c', 'a - d', 'c / d', 'b + 1', 'a * 2', 'd * d', 'c * a'];
    let inserted = 0, split = 0, blocked = 0, numbered = 0;
    for (let sample = 0; sample < 160; sample++) {
      let counters = 0;
      const hot = pick(pool);
      const expression = () => (random(2) ? hot : pick(pool));
      const statement = (depth: number): string[] => {
        const kind = random(depth > 1 ? 3 : 6);
        if (kind === 0) return [`${pick(targets)} = ${expression()};`];
        if (kind === 1) return [`print(${expression()});`];
        if (kind === 2) return [`${pick(targets)} = ${pick(names)};`];
        if (kind === 3 || kind === 4) {
          const body = [...statement(depth + 1), ...(random(2) ? statement(depth + 1) : [])];
          const other = random(2) ? [] : statement(depth + 1);
          return [`if (${pick(names)} < ${pick(names)}) {`, ...body, ...(other.length || random(2) ? ['} else {', ...other] : []), '}'];
        }
        const counter = `i${counters++}`;
        return [`${counter} = 0;`, `while (${counter} < ${1 + random(3)} + ${random(2) ? 'a * 0' : '0'}) {`, ...statement(depth + 1), ...statement(depth + 1), `  ${counter} = ${counter} + 1;`, '}'];
      };
      const body = [...statement(0), ...statement(0), ...statement(0), ...statement(0)];
      const values = () => pick(['0', '1', '2', '3', '7', '-4', '3000000000000000']);
      const source = [
        ...names.map((name) => `int ${name} = ${values()};`),
        'int x = 0;',
        'int y = 0;',
        ...Array.from({ length: counters }, (_, index) => `int i${index} = 0;`),
        ...body,
        `print(${expression()} + x + y);`,
      ].join('\n');
      const analysis = verify(source);
      inserted += analysis.rounds.reduce((sum, item) => sum + item.edges, 0);
      split += analysis.rounds.reduce((sum, item) => sum + item.splits.length, 0);
      blocked += analysis.candidates.filter((item) => !item.inserted).length;
      numbered += analysis.gvn!.replaced;
    }
    // A branch without else makes a critical edge; a print before the merge computation may block a division.
    for (let sample = 0; sample < 60; sample++) {
      const first = pick(pool);
      const second = random(3) ? first : pick(pool);
      const values = () => pick(['0', '1', '2', '7', '-4', '3000000000000000']);
      const source = [
        ...names.map((name) => `int ${name} = ${values()};`),
        'int x = 0;',
        'int y = 0;',
        `if (${pick(names)} < ${pick(names)}) {`,
        `  x = ${first};`,
        ...(random(3) ? [] : [`  print(${pick(pool)});`]),
        ...(random(4) ? [] : ['} else {', `  y = ${pick(names)};`]),
        '}',
        ...(random(2) ? [] : [`print(${random(2) ? 'x' : pick(pool)});`]),
        `y = ${second};`,
        'print(x + y);',
      ].join('\n');
      const analysis = verify(source);
      inserted += analysis.rounds.reduce((sum, item) => sum + item.edges, 0);
      split += analysis.rounds.reduce((sum, item) => sum + item.splits.length, 0);
      blocked += analysis.candidates.filter((item) => !item.inserted).length;
    }
    expect(inserted).toBeGreaterThan(100);
    expect(split).toBeGreaterThan(10);
    expect(blocked).toBeGreaterThan(10);
    expect(numbered).toBeGreaterThan(100);
  });
});
