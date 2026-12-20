import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { analyzeLazyCodeMotion, LCM_VERSIONS, lcmLine, type LcmAnalysis, type LcmVersionId } from './lcm';
import { randomLcmProgram } from './lcm.random';
import { lcmPresets } from '../content/lcm';
import { presets } from '../content/lessons';

const options = { fold: false, propagate: false, dead: false };
const preset = (id: string) => lcmPresets.find((item) => item.id === `lcm-${id}`)!.code;
const version = (analysis: LcmAnalysis, id: LcmVersionId) => analysis.versions.find((item) => item.id === id)!;
const operations = (analysis: LcmAnalysis) => LCM_VERSIONS.map((id) => version(analysis, id).run.operations);
const lines = (analysis: LcmAnalysis, id: LcmVersionId) => version(analysis, id).code.map(lcmLine);
const expression = (analysis: LcmAnalysis, text: string) => analysis.expressions.find((item) => item.text === text)!;
const line = (analysis: LcmAnalysis, text: string) => analysis.code.findIndex((item) => lcmLine(item) === text);

function verify(source: string) {
  const result = compile(source, options, { lcm: true });
  if (!result.ir) throw new Error(result.diagnostic?.message);
  const analysis = result.lcm!;
  expect(analysis.issues, source).toEqual([]);
  expect(analysis.valid, source).toBe(true);
  const original = version(analysis, 'original');
  for (const id of ['hoist', 'pre', 'busy', 'lazy'] as const) {
    const run = version(analysis, id);
    if (run.outcome === 'unknown') expect(original.run.execution.limited || run.run.execution.limited, source).toBe(true);
    else expect(run.outcome, `${id}\n${source}`).toBe('same');
  }
  // On a run that ends normally no version computes more than the original, and both placements reach the minimum.
  if (!original.run.execution.error && !analysis.versions.some((item) => item.run.execution.limited)) {
    const [base, hoist, pre, busy, lazy] = operations(analysis);
    expect(lazy, source).toBe(busy);
    expect(lazy, source).toBeLessThanOrEqual(pre);
    expect(pre, source).toBeLessThanOrEqual(base);
    expect(lazy, source).toBeLessThanOrEqual(hoist);
    expect(hoist, source).toBeLessThanOrEqual(base);
  }
  expect(version(analysis, 'lazy').lifetime, source).toBeLessThanOrEqual(version(analysis, 'busy').lifetime);
  expect(version(analysis, 'hoist').written, source).toBeLessThanOrEqual(original.written);
  for (const id of ['hoist', 'busy', 'lazy', 'speculate'] as const) {
    const item = version(analysis, id);
    // Every computation put in or kept fills a temporary that some later line reads.
    item.code.forEach((instruction, index) => {
      if ((item.origins[index] === 'insert' || item.origins[index] === 'kept') && instruction.op === 'binary')
        expect(item.live[index], `${id} line ${index}\n${source}`).toContain(instruction.dest);
    });
    expect(item.origins.length).toBe(item.code.length);
  }
  for (const hoist of analysis.hoists) expect(hoist.lacking, source).toBe(0);
  expect(analysis.frames.map((frame) => frame.kind)).toEqual(['program', 'anticipated', 'hoist', 'available', 'earliest', 'busy', 'later', 'lazy', 'pre', 'speculate', 'complete']);
  return analysis;
}

describe('code hoisting and lazy code motion', () => {
  it('moves a * b past an intervening if, where lab 26 finds nothing, and splits the critical edge', () => {
    const analysis = verify(preset('intro'));
    expect(operations(analysis)).toEqual([6, 5, 6, 5, 5, 5]);
    expect(analysis.expressions[analysis.focus].text).toBe('v0_a * v1_b');
    const product = expression(analysis, 'v0_a * v1_b');
    const branch = line(analysis, 'ifFalse v4_p goto L0');
    expect(product.anticipated[branch]).toBe(true);
    expect(product.available[branch]).toBe(false);
    // Earliest right after b is set; latest on the jump to L0, which needs a block of its own.
    expect(product.earliest[line(analysis, 'v2_x = 0')]).toEqual([{ from: 1, kind: 'next', placement: 'before' }]);
    expect(product.inserted[line(analysis, 'L0:')]).toEqual([{ from: branch, kind: 'jump', placement: 'split' }]);
    expect(product.instances.map((node) => (product.deleted[node] ? 'delete' : product.kept[node] ? 'keep' : '-'))).toEqual(['keep', 'delete']);
    expect(analysis.lazy).toEqual({ inserted: 1, copies: 2, kept: 1, splits: 1 });
    const lazy = lines(analysis, 'lazy');
    expect(lazy.slice(lazy.indexOf('ifFalse v4_p goto Lm0'), lazy.indexOf('L0:') + 1)).toEqual([
      'ifFalse v4_p goto Lm0', 'h0 = v0_a * v1_b', 't2 = h0', 'v2_x = t2', 'goto L0', 'Lm0:', 'h0 = v0_a * v1_b', 'L0:',
    ]);
    expect(lazy).toContain('t3 = h0');
    expect(version(analysis, 'busy').lifetime).toBe(27);
    expect(version(analysis, 'lazy').lifetime).toBe(9);
    expect(version(analysis, 'original').run.execution.output).toEqual([84]);
    expect(analysis.frames.find((frame) => frame.kind === 'pre')!.message).toContain('比最晚放置多 1 次');
  });

  it('makes no path compute more when the program takes the other branch', () => {
    const analysis = verify(preset('intro').replace('bool p = a < b;', 'bool p = a > b;'));
    expect(operations(analysis)).toEqual([5, 5, 5, 5, 5, 5]);
  });

  it('hoists x + y out of both branches of the book example: smaller code, same work', () => {
    const analysis = verify(preset('hoist'));
    expect(analysis.hoists).toEqual([{ expression: 'v0_x + v1_y', temp: 'h0', branch: 6, copies: [7, 12], lacking: 0 }]);
    expect(lines(analysis, 'hoist').slice(5, 8)).toEqual(['h0 = v0_x + v1_y', 'ifFalse v2_c goto L0', 't1 = h0']);
    expect(LCM_VERSIONS.map((id) => version(analysis, id).written)).toEqual([4, 3, 4, 3, 4, 3]);
    expect(operations(analysis)).toEqual([2, 2, 2, 2, 2, 2]);
    // Nothing is redundant on any path, so the latest placement leaves the code alone.
    expect(version(analysis, 'lazy').origins.every((origin) => origin === 'same')).toBe(true);
    expect(version(analysis, 'original').run.execution.output).toEqual([7, 7]);
    expect(analysis.frames.find((frame) => frame.kind === 'speculate')!.message).toContain('和代码提升一样');
  });

  it('takes a * b out of the loop because the loop exit computes it too', () => {
    const analysis = verify(preset('loop'));
    expect(operations(analysis)).toEqual([15, 15, 15, 12, 12, 15]);
    const product = expression(analysis, 'v0_a * v1_b');
    expect(product.inserted[line(analysis, 'L0:')]).toEqual([{ from: 3, kind: 'next', placement: 'before' }]);
    expect(product.instances.every((node) => product.deleted[node])).toBe(true);
    const lazy = lines(analysis, 'lazy');
    expect(lazy.slice(3, 6)).toEqual(['v3_s = 0', 'h0 = v0_a * v1_b', 'L0:']);
    expect(version(analysis, 'lazy').lifetime).toBeLessThan(version(analysis, 'busy').lifetime);
    // Without the computation after the loop, a round-free run never computes a * b: nothing may move.
    const inside = verify(preset('loop').replace('print(s + a * b);', 'print(s);'));
    const kept = expression(inside, 'v0_a * v1_b');
    expect(kept.anticipated[line(inside, 'L0:')]).toBe(false);
    expect(operations(inside)).toEqual([13, 13, 13, 13, 13, 14]);
  });

  it('does loop-invariant code motion for an invariant in the loop condition', () => {
    const analysis = verify('int limit = 4;\nint i = 0;\nint sum = 0;\nwhile (i < limit * 2) {\n  sum = sum + i;\n  i = i + 1;\n}\nprint(sum);');
    expect(operations(analysis)).toEqual([34, 34, 26, 26, 26, 36]);
    expect(lines(analysis, 'lazy').slice(3, 6)).toEqual(['h0 = v0_limit * 2', 'L0:', 't0 = h0']);
  });

  it('shows the earliest placement keeping values alive across the loop', () => {
    const analysis = verify(preset('lifetime'));
    expect(analysis.expressions[analysis.focus].text).toBe('v1_b < v0_a');
    const busy = version(analysis, 'busy');
    expect(lines(analysis, 'busy').slice(0, 4)).toEqual(['v0_a = 2', 'v1_b = 3', 'h0 = v0_a < v1_b', 'h1 = v1_b < v0_a']);
    expect(busy.live[lines(analysis, 'busy').indexOf('goto L0')]).toEqual(['h0', 'h1', 'h2']);
    expect([busy.lifetime, busy.pressure]).toEqual([39, 7]);
    const lazy = version(analysis, 'lazy');
    expect([lazy.lifetime, lazy.pressure, version(analysis, 'original').pressure]).toEqual([0, 5, 5]);
    expect(lazy.code).toEqual(analysis.code);
    // a + b may overflow, and prints stand between it and anything earlier.
    expect(lines(analysis, 'busy').slice(-2)).toEqual(['t5 = v0_a + v1_b', 'print t5']);
    expect(operations(analysis)).toEqual([16, 16, 16, 16, 16, 26]);
    expect(analysis.frames.find((frame) => frame.kind === 'speculate')!.message).toContain('从 16 次变成 26 次');
  });

  it('moves a comparison before print(1) but leaves a * b, which may overflow, behind it', () => {
    const analysis = verify(preset('print'));
    const print = line(analysis, 'print 1');
    expect(expression(analysis, 'v0_a < v1_b').anticipated[print]).toBe(true);
    expect(expression(analysis, 'v0_a * v1_b').anticipated[print]).toBe(false);
    const lazy = lines(analysis, 'lazy');
    expect(lazy.indexOf('Lm0:')).toBeLessThan(lazy.indexOf('print 1'));
    expect(lazy.indexOf('t4 = v0_a * v1_b')).toBeGreaterThan(lazy.indexOf('print 1'));
    const original = version(analysis, 'original').run.execution;
    expect([original.output, original.error?.message]).toEqual([[1, false], '计算结果超出安全整数范围。']);
    const wrong = version(analysis, 'speculate');
    expect(wrong.outcome).toBe('different');
    expect(wrong.run.execution.output).toEqual([]);
    expect(analysis.speculations.filter((item) => item.lacking > 0).map((item) => item.expression)).toEqual(['v0_a * v1_b']);
    expect(analysis.frames.find((frame) => frame.kind === 'complete')!.message).toContain('一边要算就提前');
  });

  it('divides by zero once a guarded division is hoisted above its guard', () => {
    const analysis = verify(preset('guard'));
    const division = expression(analysis, 'v0_a / v1_d');
    expect(division.anticipated[line(analysis, 'ifFalse v3_ok goto L0')]).toBe(false);
    expect(operations(analysis).slice(0, 5)).toEqual([1, 1, 1, 1, 1]);
    const wrong = version(analysis, 'speculate');
    expect(wrong.outcome).toBe('different');
    expect(wrong.run.execution.error?.message).toBe('整数除法的除数不能为 0。');
    expect(version(analysis, 'original').run.execution.output).toEqual([0]);
    expect(analysis.frames.find((frame) => frame.kind === 'speculate')!.message).toContain('执行结果与原始代码不同');
  });

  it('keeps a division after a loop that might never end, while a comparison may move before it', () => {
    const source = 'int a = 10;\nint d = 0;\nbool p = true;\nwhile (p) {\n  p = a < 5;\n}\nbool q = a < d;\nint x = a / d;\nprint(x);';
    const analysis = verify(source);
    const header = line(analysis, 'L0:');
    expect(expression(analysis, 'v0_a < v1_d').anticipated[header]).toBe(true);
    expect(expression(analysis, 'v0_a / v1_d').anticipated[header]).toBe(false);
    const busy = lines(analysis, 'busy');
    expect(busy.findIndex((text) => text.endsWith('= v0_a < v1_d'))).toBeLessThan(busy.indexOf('L0:'));
    expect(busy.findIndex((text) => text.endsWith('= v0_a / v1_d'))).toBeGreaterThan(busy.indexOf('L1:'));
    // If the loop never ends the program never divides; moving the division up would make it fail instead.
    const endless = verify(source.replace('int a = 10;', 'int a = 3;'));
    expect(version(endless, 'original').run.execution.limited).toBe(true);
    expect(version(endless, 'busy').run.execution.error).toBeUndefined();
  });

  it('does not move a computation that may fail across another one', () => {
    const source = 'int a = 7;\nint d = 0;\nint m = 3000000000000000;\nbool c = a < 3;\nint y = 0;\nif (c) {\n  y = a / d;\n}\nint w = m * 4;\nint z = a / d;\nprint(z + w);';
    const analysis = verify(source);
    expect(expression(analysis, 'v0_a / v1_d').anticipated[line(analysis, 't2 = v2_m * 4')]).toBe(false);
    expect(version(analysis, 'lazy').code).toEqual(analysis.code);
    expect(version(analysis, 'original').run.execution.error?.message).toBe('计算结果超出安全整数范围。');
  });

  it('keeps the lab 26 version unchanged when dominance is missing', () => {
    const result = compile(preset('intro'), options);
    const analysis = analyzeLazyCodeMotion(result.ir!);
    expect(analysis.valid).toBe(false);
    expect(analysis.issues).toEqual(['支配分析没有收敛，实验 26 的版本保留原始代码。']);
    expect(version(analysis, 'pre').code).toEqual(result.ir);
  });

  it('handles a program without binary operations', () => {
    const analysis = verify('int a = 1;\nprint(a);');
    expect(analysis.focus).toBe(-1);
    expect(analysis.frames[1].message).toContain('没有二元运算');
    expect(analysis.versions.every((item) => item.code.length === 2)).toBe(true);
  });

  it('keeps output and errors on every Mini C preset', () => {
    for (const { code } of [...presets, ...lcmPresets]) {
      const result = compile(code, options, { lcm: true });
      if (result.ir) verify(code);
    }
  });

  it('holds on seeded random programs with branches, loops, guarded division and overflow', () => {
    let saved = 0, hoisted = 0, split = 0, wrong = 0, smaller = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const analysis = verify(randomLcmProgram(seed));
      const [base, , pre, , lazy] = operations(analysis);
      if (!version(analysis, 'original').run.execution.error && lazy < pre && pre <= base) saved++;
      hoisted += analysis.hoists.length;
      split += analysis.lazy.splits;
      if (version(analysis, 'speculate').outcome === 'different') wrong++;
      if (version(analysis, 'hoist').written < version(analysis, 'original').written) smaller++;
    }
    expect(saved).toBeGreaterThan(20);
    expect(hoisted).toBeGreaterThan(100);
    expect(split).toBeGreaterThan(40);
    expect(wrong).toBeGreaterThan(20);
    expect(smaller).toBeGreaterThan(100);
  });
});
