import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { IVELIM_VERSIONS, ivelimLine, tripCount, type IvelimAnalysis, type IvelimVersionId } from './ivelim';
import { randomIvelimProgram } from './ivelim.random';
import { ivelimPresets } from '../content/ivelim';
import { loopOptPresets } from '../content/loopopt';
import { presets } from '../content/lessons';

const options = { fold: false, propagate: false, dead: false };
const preset = (id: string) => ivelimPresets.find((item) => item.id === `ive-${id}`)!.code;
const version = (analysis: IvelimAnalysis, id: IvelimVersionId) => analysis.versions.find((item) => item.id === id)!;
const executed = (analysis: IvelimAnalysis) => IVELIM_VERSIONS.map((id) => version(analysis, id).executed);
const lines = (analysis: IvelimAnalysis, id: IvelimVersionId) => version(analysis, id).code.map(ivelimLine);

function verify(source: string) {
  const result = compile(source, options, { ivelim: true });
  if (!result.ir) throw new Error(result.diagnostic?.message);
  const analysis = result.ivelim!;
  expect(analysis.issues, source).toEqual([]);
  expect(analysis.valid, source).toBe(true);
  expect(analysis.versions.map((item) => item.id)).toEqual(IVELIM_VERSIONS);
  const original = version(analysis, 'original');
  for (const id of ['reduced', 'lftr', 'liveness', 'adce'] as const) {
    const run = version(analysis, id);
    if (run.outcome === 'unknown') expect(original.run.execution.limited || run.run.execution.limited, source).toBe(true);
    else expect(run.outcome, `${id}\n${source}`).toBe('same');
  }
  for (const item of analysis.versions) expect(item.origins.length).toBe(item.code.length);
  expect(analysis.status.length).toBe(analysis.prepared.length);
  expect(analysis.status.filter((status) => status === 'dead').length).toBe(analysis.marking.removed.length);
  expect(analysis.ivLive.length).toBe(version(analysis, 'liveness').code.length);
  for (const loop of analysis.loops) {
    if (!loop.replaced) continue;
    // Deleting by liveness never takes an update that reads its own variable.
    expect(loop.keptByLiveness, source).toBe(true);
    // Once the test and the uses after the loop are gone, nothing useful reads the counter.
    if (!loop.otherUses.length) expect(loop.eliminated, `${loop.label}\n${source}`).toBe(true);
    else expect(loop.eliminated, `${loop.label}\n${source}`).toBe(false);
    expect(loop.final).toBe(loop.range!.start + loop.trips! * loop.step!);
  }
  if (!analysis.loops.some((loop) => loop.replaced && loop.factor! < 0))
    expect(lines(analysis, 'unsigned'), source).toEqual(lines(analysis, 'adce'));
  const kinds = ['program', ...analysis.loops.flatMap((loop) => (loop.replaced ? ['test', 'exit'] : ['test'])), 'liveness', 'mark', 'adce', 'unsigned', 'complete'];
  expect(analysis.frames.map((frame) => frame.kind)).toEqual(kinds);
  return analysis;
}

describe('induction variable elimination', () => {
  it('replaces the test with the strength-reduced holder and deletes the counter that only feeds itself', () => {
    const analysis = verify(preset('intro'));
    expect(executed(analysis)).toEqual([256, 280, 280, 280, 220, 220]);
    expect(IVELIM_VERSIONS.map((id) => version(analysis, id).pressure)).toEqual([3, 4, 4, 4, 3, 3]);
    const [loop] = analysis.loops;
    expect(loop).toMatchObject({ variable: 'v0_i', holder: 'sr0', factor: 4, before: 't0 = v0_i < 10', after: 't0 = sr0 < 40', replaced: true, usedAfter: false, eliminated: true });
    expect(lines(analysis, 'liveness')).toContain('v0_i = t3');
    expect(lines(analysis, 'adce')).not.toContain('v0_i = t3');
    expect(lines(analysis, 'adce')).not.toContain('t3 = v0_i + 1');
    expect(version(analysis, 'adce').removed).toEqual(['t0 = v0_i < 10', 't3 = v0_i + 1', 'v0_i = t3']);
    // The print, the branch, the goto, two labels and the sum that may overflow.
    expect(analysis.marking.roots).toBe(6);
    expect(analysis.marking.safe).toEqual(['sr0 = v0_i * 4', 't3 = v0_i + 1', 'sr0 = sr0 + 4']);
  });

  it('turns the comparison around for a negative factor, and copying it runs the loop zero times', () => {
    const analysis = verify(preset('negative'));
    const [loop] = analysis.loops;
    expect(loop).toMatchObject({ factor: -3, after: 't1 = sr0 > -30', wrong: 't1 = sr0 < -30' });
    expect(version(analysis, 'adce').run.execution.output).toEqual([-60]);
    expect(version(analysis, 'unsigned').outcome).toBe('different');
    expect(version(analysis, 'unsigned').run.execution.output).toEqual([0]);
    expect(analysis.frames.find((frame) => frame.kind === 'unsigned')!.message).toContain('t1 = sr0 < -30');
  });

  it('puts the exit value after the loop when the counter is read there', () => {
    const analysis = verify(preset('after'));
    const [loop] = analysis.loops;
    expect(loop).toMatchObject({ usedAfter: true, trips: 4, final: -2, after: 't0 = sr0 > 0', eliminated: true });
    expect(lines(analysis, 'adce')).toContain('v0_i = -2');
    expect(version(analysis, 'adce').run.execution.output).toEqual([110, -2]);
    // The exit value alone, with the update kept, costs two more bytecodes.
    expect(executed(analysis)).toEqual([114, 126, 126, 128, 104, 104]);
  });

  it('keeps a counter the loop still prints', () => {
    const analysis = verify(preset('used'));
    const [loop] = analysis.loops;
    expect(loop).toMatchObject({ replaced: true, otherUses: ['print v0_i'], eliminated: false });
    expect(version(analysis, 'adce').executed).toBe(version(analysis, 'lftr').executed);
  });

  it('eliminates both counters of a nested loop', () => {
    const analysis = verify(preset('nested'));
    expect(analysis.loops.map((loop) => [loop.variable, loop.eliminated])).toEqual([['v1_i', true], ['v2_j', true]]);
    expect(version(analysis, 'adce').run.execution.output).toEqual(version(analysis, 'original').run.execution.output);
  });

  it('leaves a counter alone when strength reduction made no holder for it', () => {
    const analysis = verify(preset('counter'));
    expect(analysis.loops[0]).toMatchObject({ variable: 'v0_i', replaced: false });
    expect(lines(analysis, 'adce')).toEqual(lines(analysis, 'original'));
  });

  it('counts the rounds up to the first value that fails the test', () => {
    expect(tripCount({ start: 0, bound: 10, relation: '<', low: 0, high: 11 }, 2)).toBe(5);
    expect(tripCount({ start: 0, bound: 10, relation: '<=', low: 0, high: 12 }, 2)).toBe(6);
    expect(tripCount({ start: 10, bound: 0, relation: '>', low: -2, high: 10 }, -3)).toBe(4);
    expect(tripCount({ start: 10, bound: 0, relation: '>=', low: -2, high: 10 }, -5)).toBe(3);
    expect(tripCount({ start: 3, bound: 2, relation: '<', low: 3, high: 3 }, 1)).toBe(0);
  });

  it('holds for every Mini C preset', () => {
    for (const { code } of [...presets, ...loopOptPresets]) if (compile(code, options).ir) verify(code);
  });

  it('holds on seeded random loops with negative factors, uses after the loop, partial updates and traps', { timeout: 60_000 }, () => {
    const counts = { replaced: 0, eliminated: 0, exits: 0, kept: 0, negative: 0, wrong: 0 };
    for (let seed = 1; seed <= 600; seed++) {
      const analysis = verify(randomIvelimProgram(seed));
      for (const loop of analysis.loops) {
        if (!loop.replaced) continue;
        counts.replaced++;
        if (loop.eliminated) counts.eliminated++;
        if (loop.usedAfter) counts.exits++;
        if (loop.otherUses.length) counts.kept++;
        if (loop.factor! < 0) counts.negative++;
      }
      if (version(analysis, 'unsigned').outcome === 'different') counts.wrong++;
    }
    // The generator must reach every case, or the checks above prove little.
    expect(counts.replaced).toBeGreaterThan(150);
    expect(counts.eliminated).toBeGreaterThan(60);
    expect(counts.exits).toBeGreaterThan(60);
    expect(counts.kept).toBeGreaterThan(60);
    expect(counts.negative).toBeGreaterThan(30);
    expect(counts.wrong).toBeGreaterThan(20);
  });
});
