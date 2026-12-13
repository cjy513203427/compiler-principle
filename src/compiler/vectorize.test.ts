import { describe, expect, it } from 'vitest';
import {
  analyzeVectorization,
  analyzeVectorProgram,
  codeCost,
  legalAt,
  parseSimdConfig,
  SIMD_WIDTHS,
  type VectorAnalysis,
} from './vectorize';
import { vectorizePresets } from '../content/vectorize';

const analyze = (code: string): VectorAnalysis => {
  const result = analyzeVectorization(code);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
};
const preset = (id: string) => analyze(vectorizePresets.find((p) => p.id === id)!.code);
const issue = (code: string) => {
  const result = analyzeVectorization(code);
  expect(result.ok, code).toBe(false);
  return result.ok ? '' : result.issue.message;
};
const texts = (lines: { text: string }[]) => lines.map((line) => line.text);

describe('presets', () => {
  it('the book example: 160 integers summed 16 at a time', () => {
    const a = preset('vec-book');
    expect(a.config.width).toBe(16);
    const [loop] = a.loops;
    expect(loop.scalars).toMatchObject([{ name: 's', kind: 'reduction', op: '+' }]);
    expect(a.runs.vector.loops[0]).toMatchObject({ mode: 'vector', groups: 10, scalarIterations: 0 });
    expect(a.runs.scalar.instructions).toBe(320);
    // acc init, 10 × (vload + add), 15 lane additions
    expect(a.runs.vector.instructions).toBe(1 + 10 * 2 + 15);
    expect(a.same).toEqual({ scalar: true, vector: true, checked: true, forced: true });
  });

  it('a remainder loop runs what does not fill a group', () => {
    const a = preset('vec-add');
    expect(a.runs.vector.loops[0]).toMatchObject({ mode: 'vector', groups: 4, scalarIterations: 2 });
    expect(a.runs.vector.instructions).toBe(4 * 4 + 2 * 4);
    expect(a.runs.scalar.instructions).toBe(18 * 4);
  });

  it('distance 1: blocked at every width, and forcing it is wrong', () => {
    const a = preset('vec-carried');
    const [loop] = a.loops;
    expect(loop.deps.map((d) => [d.kind, d.distance])).toEqual([['flow', 1]]);
    expect(loop.maxWidth).toBe(1);
    expect(loop.verdict.blocker?.kind).toBe('self');
    expect(a.runs.vector.vectorized).toBe(0);
    expect(a.same.forced).toBe(false);
  });

  it('distance 8 is safe up to width 8', () => {
    const a = preset('vec-far');
    const [loop] = a.loops;
    expect(loop.widths.map((w) => w.ok)).toEqual([true, true, true, false]);
    expect(loop.maxWidth).toBe(8);
    expect(a.runs.vector.vectorized).toBe(1);
  });

  it('reading ahead is an anti-dependence, which a vector statement keeps', () => {
    const a = preset('vec-anti');
    expect(a.loops[0].deps.every((d) => d.kind === 'anti')).toBe(true);
    expect(a.loops[0].maxWidth).toBe(16);
    expect(a.same.forced).toBe(true);
  });

  it('a backward dependence is fixed by reordering; a cycle is not', () => {
    const a = preset('vec-reorder');
    const [first, second] = a.loops;
    expect(first.verdict).toMatchObject({ ok: true, reordered: true, order: [2, 1] });
    expect(second.verdict.ok).toBe(false);
    expect(second.verdict.blocker).toMatchObject({ kind: 'cycle', statements: [1, 2] });
    expect(a.same.vector).toBe(true);
    expect(a.same.forced).toBe(false);
  });

  it('private temporaries and reductions vectorize; a running total does not', () => {
    const a = preset('vec-scalars');
    const [first, second] = a.loops;
    expect(first.scalars.map((s) => [s.name, s.kind])).toEqual([['t', 'private'], ['s', 'reduction']]);
    expect(second.scalars.map((s) => [s.name, s.kind])).toEqual([['s', 'carried']]);
    expect(texts((first.plans.vector as { code: { postlude: { text: string }[] } }).code.postlude)).toEqual([
      's = <s>[0] + <s>[1] + <s>[2] + <s>[3]',
      't = <t>[3]',
    ]);
    expect(a.runs.vector.loops.map((l) => l.mode)).toEqual(['vector', 'scalar']);
    expect(a.same.forced).toBe(false);
  });

  it('pointers: alias analysis finds the distance, a runtime check only finds an overlap', () => {
    const a = preset('vec-alias');
    expect(a.loops.map((l) => l.deps.filter((d) => d.alias).map((d) => d.distance))).toEqual([[8], [1], []]);
    expect(a.runs.vector.loops.map((l) => l.mode)).toEqual(['vector', 'scalar', 'vector']);
    expect(a.runs.checked.loops.map((l) => l.mode)).toEqual(['fallback', 'fallback', 'vector']);
    expect(a.runs.checked.instructions).toBeGreaterThan(a.runs.vector.instructions);
    expect(a.same).toMatchObject({ vector: true, checked: true, forced: false });
  });

  it('every preset runs, and the safe runs match the scalar one', () => {
    for (const p of vectorizePresets) {
      const a = analyze(p.code);
      expect(a.same.vector && a.same.checked, p.id).toBe(true);
      expect(a.frames.at(-1)!.phase, p.id).toBe('complete');
    }
  });
});

describe('dialect', () => {
  it('reads // simd and rejects bad settings', () => {
    expect(parseSimdConfig('// simd width=8\nint a[4];').config.width).toBe(8);
    expect(parseSimdConfig('int a[4];').config.width).toBe(4);
    expect(issue('// simd width=3\nint a[4];')).toMatch(/width/);
    expect(issue('// simd lanes=4\nint a[4];')).toMatch(/lanes=4/);
    expect(issue('// simd width=4\n// simd width=8\nint a[4];')).toMatch(/simd/);
  });

  it('checks indices against the loop bounds before running', () => {
    expect(issue('int a[8];\nfor (i = 0; i < 8; i++) { a[i + 1] = 1; }')).toMatch(/8/);
    expect(issue('int a[8];\nint *p = a + 2;\nfor (i = 0; i < 8; i++) { p[i] = 1; }')).toMatch(/p/);
    expect(issue('int a[8];\nfor (i = 0; i < 8; i++) { a[i - 1] = 1; }')).toMatch(/-1/);
    // An empty loop touches nothing.
    expect(analyze('int a[8];\nfor (i = 5; i < 5; i++) { a[i + 9] = 1; }').runs.scalar.instructions).toBe(0);
  });

  it('rejects what it cannot analyze', () => {
    issue('int a[8];\nfor (i = 0; i < 8; i++) { a[2 * i] = 1; }');
    issue('int a[8];\nfor (i = 0; i < 8; i++) { a[i] = a; }');
    issue('int s = 0;\nfor (i = 0; i < 8; i++) { s[i] = 1; }');
    issue('int a[8];\nfor (i = 0; i < 8; i++) { i = 1; }');
    issue('int a[8];\nfor (i = 0; i < 8; i++) { a[i] = b[i]; }');
    issue('int a[8];\nfor (i = 0; i < 8; i++) { a[i] = a[i] % 0; }');
    issue('int a[8];\nint *p = a - 1;');
    issue('int a[8];\nint a[4];');
    issue('int a[2000];');
    issue('int a[8] = s;');
  });

  it('wraps like 32-bit int', () => {
    const a = analyze('int a[4] = 2147483647;\nfor (i = 0; i < 4; i++) { a[i] = a[i] + 1; }');
    expect(a.runs.scalar.memory.arrays.a).toEqual([-2147483648, -2147483648, -2147483648, -2147483648]);
    const m = analyze('int s = 1;\nint a[40] = 7;\nfor (i = 0; i < 40; i++) { s *= a[i]; }');
    expect(m.same.vector).toBe(true);
    expect(m.runs.vector.loops[0].mode).toBe('vector');
  });

  it('counts the runtime check even when it sends the loop to the scalar version', () => {
    const a = analyze('int a[20] = i;\nint *p = a + 1;\nfor (i = 0; i < 16; i++) { p[i] = a[i]; }');
    const [loop] = a.runs.checked.loops;
    expect(loop.mode).toBe('fallback');
    expect(loop.instructions).toBe(1 + 16 * codeCost(a.loops[0].scalarCode));
  });
});

/* ------------------------------------------------------------ random programs */

function random(seed: number) {
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T,>(items: T[]) => items[int(0, items.length - 1)];
  return { int, pick, chance: (p: number) => next() < p };
}

function randomProgram(seed: number): string {
  const r = random(seed);
  const lines = [`// simd width=${r.pick(SIMD_WIDTHS)}`];
  const arrays = ['a', 'b', 'c'].slice(0, r.int(1, 3));
  for (const name of arrays) lines.push(`int ${name}[40] = ${r.pick(['i', 'i * 3 + 1', 'i % 5', '7 - i', '2'])};`);
  const pointers: string[] = [];
  for (const name of ['p', 'q'].slice(0, r.int(0, 2))) {
    lines.push(`int *${name} = ${r.pick(arrays)} + ${r.int(0, 6)};`);
    pointers.push(name);
  }
  const scalars = ['s', 't', 'u'].slice(0, r.int(0, 3));
  for (const name of scalars) lines.push(`int ${name} = ${r.int(0, 3)};`);
  const names = [...arrays, ...pointers];
  const index = () => {
    const offset = r.int(-4, 4);
    return offset === 0 ? 'i' : offset > 0 ? `i + ${offset}` : `i - ${-offset}`;
  };
  const leaf = (): string =>
    r.chance(0.5) ? `${r.pick(names)}[${index()}]` : r.chance(0.4) && scalars.length ? r.pick(scalars) : r.chance(0.5) ? 'i' : String(r.int(0, 9));
  const expr = (depth: number): string =>
    depth > 0 && r.chance(0.6) ? `${expr(depth - 1)} ${r.pick(['+', '-', '*'])} ${expr(depth - 1)}` : leaf();
  for (let k = r.int(1, 3); k > 0; k--) {
    const lo = r.int(4, 8);
    lines.push(`for (i = ${lo}; i < ${r.int(lo, 28)}; i++) {`);
    for (let n = r.int(1, 4); n > 0; n--) {
      if (scalars.length && r.chance(0.4)) {
        const name = r.pick(scalars);
        lines.push(r.chance(0.5) ? `  ${name} ${r.pick(['+=', '-=', '*='])} ${expr(1)};` : `  ${name} = ${expr(2)};`);
      } else lines.push(`  ${r.pick(names)}[${index()}] = ${expr(2)};`);
    }
    lines.push('}');
  }
  return lines.join('\n');
}

describe('random programs', () => {
  it('vectorized runs, with or without alias analysis, end exactly like the scalar run', () => {
    const stats = { programs: 0, loops: 0, vectorized: 0, reordered: 0, blocked: 0, checked: 0, fallback: 0, forcedWrong: 0, reductions: 0, privates: 0 };
    for (let seed = 1; stats.programs < 600; seed++) {
      const code = randomProgram(seed);
      const result = analyzeVectorization(code);
      if (!result.ok) continue;
      const a = result.analysis;
      stats.programs++;
      expect(a.same.vector, code).toBe(true);
      expect(a.same.checked, code).toBe(true);
      if (!a.same.forced) stats.forcedWrong++;
      for (const info of a.loops) {
        stats.loops++;
        // A wider vector never makes a loop legal again.
        const ok = info.widths.map((w) => w.ok);
        expect(ok.indexOf(false) < 0 || ok.slice(ok.indexOf(false)).every((x) => !x), code).toBe(true);
        // Without the pointer dependences the verdict can only get better.
        if (info.verdict.ok) expect(info.optimistic.ok, code).toBe(true);
        expect(legalAt(info.loop, info.deps, info.scalars, a.config.width)).toEqual(info.verdict);
        if (info.verdict.ok && info.verdict.reordered) stats.reordered++;
        if (!info.verdict.ok) stats.blocked++;
        stats.reductions += info.scalars.filter((s) => s.kind === 'reduction').length;
        stats.privates += info.scalars.filter((s) => s.kind === 'private').length;
      }
      stats.vectorized += a.runs.vector.vectorized;
      stats.checked += a.runs.checked.loops.filter((l) => l.mode === 'vector' && a.loops[l.loop - 1].unknown.length).length;
      stats.fallback += a.runs.checked.loops.filter((l) => l.mode === 'fallback').length;
    }
    // The generator has to reach every case for the check to mean something. (seeds up to 600 kept
    // programs: 1230 loops, 729 vectorized, 99 of them reordered, 420 blocked; without alias analysis
    // 78 loops pass the runtime check and 272 fall back; 190 reductions, 248 per-lane temporaries;
    // vectorizing without checking dependences changes the result of 307 programs)
    expect(stats.vectorized).toBeGreaterThan(100);
    expect(stats.reordered).toBeGreaterThan(5);
    expect(stats.blocked).toBeGreaterThan(100);
    expect(stats.checked).toBeGreaterThan(5);
    expect(stats.fallback).toBeGreaterThan(20);
    expect(stats.forcedWrong).toBeGreaterThan(50);
    expect(stats.reductions).toBeGreaterThan(20);
    expect(stats.privates).toBeGreaterThan(20);
  });

  it('analyzes a program at the size limits quickly', () => {
    const body = Array.from({ length: 12 }, (_, k) => `  a${k % 4}[i] = a${(k + 1) % 4}[i + 1] * 3 + a${(k + 2) % 4}[i] - i;`).join('\n');
    const loops = Array.from({ length: 6 }, () => `for (i = 0; i < 1000; i++) {\n${body}\n}`).join('\n');
    const code = `// simd width=16\nint a0[1024] = i;\nint a1[1024] = i * 2;\nint a2[1024] = 3;\nint a3[1024] = i % 7;\n${loops}`;
    const started = performance.now();
    const a = analyzeVectorProgram(code);
    expect(a.same.vector).toBe(true);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
