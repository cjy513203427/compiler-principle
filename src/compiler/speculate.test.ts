import { describe, expect, it } from 'vitest';
import { speculatePresets } from '../content/speculate';
import {
  analyzeSpeculation,
  decide,
  jirText,
  parseJitConfig,
  JIT_DEFAULTS,
  type CompileEvent,
  type DeoptEvent,
  type SpecAnalysis,
} from './speculate';

const preset = (id: string) => speculatePresets.find((item) => item.id === id)!.code;
const ok = (source: string): SpecAnalysis => {
  const outcome = analyzeSpeculation(source);
  if (!outcome.ok) throw new Error(outcome.issue.message);
  return outcome.analysis;
};
const compiles = (a: SpecAnalysis) => a.runs.spec.events.filter((e): e is CompileEvent => e.kind === 'compile');
const deopts = (a: SpecAnalysis) => a.runs.spec.events.filter((e): e is DeoptEvent => e.kind === 'deopt');
const code = (a: SpecAnalysis, event: CompileEvent) => {
  const names = a.functions.find((info) => info.name === event.fn)!.names;
  return event.compiled.code.map((instruction) => jirText(instruction, names));
};

describe('presets', () => {
  it('the book example: only the taken side is compiled, and 25 deoptimizes', () => {
    const a = ok(preset('spec-book'));
    expect(a.config).toEqual({ hot: 100, rare: 0 });
    for (const kind of ['interp', 'plain', 'spec'] as const) expect(a.runs[kind].output).toEqual([3000, 25]);
    const [compile] = compiles(a);
    expect(compile).toMatchObject({ fn: 'atLeastTen', version: 1, call: 101 });
    expect(compile.profile.map((p) => [p.counts, p.decision])).toEqual([[[100, 0], 'true']]);
    expect(code(a, compile)).toEqual(['t0 = a < 10', 'guard t0 == true else deopt #0', 'return 10']);
    expect(compile.plain.size).toBe(4);
    expect(compile.compiled.size).toBe(3);
    const [deopt] = deopts(a);
    expect(deopt).toMatchObject({ call: 301, expect: true, actual: false });
    expect(deopt.state.resume).toBe(7);
    expect(deopt.restored).toEqual([{ key: 'a#0', name: 'a', from: { kind: 'ref', name: 'a#0' }, value: 25, kept: true }]);
    expect(a.runs.spec).toMatchObject({ compiles: 1, deopts: 1, compiledCalls: 201 });
    expect(a.frames.map((f) => f.phase)).toEqual(['setup', 'compile', 'deopt', 'complete']);
  });

  it('9 of 1000 is below rare=1%: the a < 10 side is not compiled', () => {
    const a = ok(preset('spec-rare'));
    const [compile] = compiles(a);
    expect(compile.profile[0]).toMatchObject({ counts: [9, 991], decision: 'false' });
    expect(code(a, compile)).toEqual(['t0 = a < 10', 'guard t0 == false else deopt #0', 'return a']);
    expect(a.runs.spec).toMatchObject({ output: [2001045], deopts: 0, compiledCalls: 1000 });
  });

  it('a debug-only branch generates no code', () => {
    const a = ok(preset('spec-debug'));
    const [compile] = compiles(a);
    expect(code(a, compile).some((line) => line.startsWith('print'))).toBe(false);
    expect([compile.plain.size, compile.compiled.size]).toEqual([7, 5]);
    expect(a.runs.spec.output).toEqual([59900]);
  });

  it('pruning makes rate constant; the frame state keeps it, the lossy variant loses it', () => {
    const a = ok(preset('spec-constant'));
    const [compile] = compiles(a);
    expect(code(a, compile)).toEqual(['guard vip == false else deopt #0', 't1 = qty * 10', 'return t1']);
    expect(compile.compiled.stats.removed).toEqual(['rate = 10']);
    expect(compile.compiled.states[0].locals.find((entry) => entry.key === 'rate#3')!.from).toEqual({ kind: 'constant', value: 10 });
    expect(code(a, { ...compile, compiled: compile.plain })).toContain('t1 = qty * rate');
    expect(a.frames[1].message).toContain('rate 在后面只剩一个可能的值');
    expect(a.runs.spec.output).toEqual([50500, 40]);
    expect(a.same.spec).toBe(true);
    expect(a.runs.lossy.error?.message).toContain('rate#3');
    expect(a.same.lossy).toBe(false);
  });

  it('after a failed guard the site is never speculated on again', () => {
    const a = ok(preset('spec-recompile'));
    const [first, second] = compiles(a);
    expect(first.profile[0].decision).toBe('false');
    expect(deopts(a)[0]).toMatchObject({ call: 101, actual: true });
    expect(second).toMatchObject({ version: 2, call: 152 });
    // 50 non-negative calls, the deoptimized call, then 50 negative calls in the interpreter.
    expect(second.profile[0]).toMatchObject({ decision: 'failed', counts: [51, 50] });
    expect(second.compiled.speculative).toBe(false);
    expect(code(a, second)).toEqual(code(a, { ...second, compiled: second.plain }));
    expect(a.runs.spec).toMatchObject({ output: [19900], compiles: 2, deopts: 1 });
  });

  it('with rare=5 the loop exit looks cold and the first compiled call deoptimizes at it', () => {
    const a = ok(preset('spec-loop'));
    const [first, second] = compiles(a);
    expect(first.profile[0]).toMatchObject({ counts: [600, 20], decision: 'true' });
    const [deopt] = deopts(a);
    expect(deopt).toMatchObject({ call: 21, actual: false });
    expect(deopt.state.resume).toBe(17);
    expect(deopt.restored.map((entry) => [entry.name, entry.value])).toEqual([['n', 30], ['s', 465], ['k', 30]]);
    expect(second.compiled.speculative).toBe(false);
    expect(a.runs.spec.output).toEqual([27900]);
  });

  it('when both sides are common nothing is speculated', () => {
    const a = ok(preset('spec-both'));
    const [compile] = compiles(a);
    expect(compile.profile[0]).toMatchObject({ counts: [17, 13], decision: 'both' });
    expect(code(a, compile)).toEqual(code(a, { ...compile, compiled: compile.plain }));
    expect(a.runs.spec.output).toEqual([111]);
  });
});

describe('settings and rules', () => {
  it('parses // jit and reports bad settings', () => {
    expect(parseJitConfig('print(1);').config).toEqual(JIT_DEFAULTS);
    expect(parseJitConfig('// jit hot=7\nprint(1);')).toEqual({ config: { hot: 7, rare: 0 }, line: 1 });
    expect(analyzeSpeculation('// jit hot=0\nprint(1);')).toMatchObject({ ok: false, issue: { message: 'hot 需要在 1–5000 之间。' } });
    expect(analyzeSpeculation('// jit rare=30\nprint(1);')).toMatchObject({ ok: false, issue: { message: 'rare 需要在 0–20 之间。' } });
    expect(analyzeSpeculation('// jit speed=3\nprint(1);')).toMatchObject({ ok: false });
    expect(analyzeSpeculation('// jit hot=3\n// jit hot=4\nprint(1);')).toMatchObject({ ok: false });
    expect(analyzeSpeculation('int f(int a) {\n  return a\n}')).toMatchObject({ ok: false });
  });
  it('decides from the profile', () => {
    expect(decide([0, 0], false, 0)).toBe('unseen');
    expect(decide([5, 0], false, 0)).toBe('true');
    expect(decide([0, 5], false, 0)).toBe('false');
    expect(decide([5, 1], false, 0)).toBe('both');
    expect(decide([99, 1], false, 1)).toBe('true');
    expect(decide([98, 2], false, 1)).toBe('both');
    expect(decide([5, 0], true, 0)).toBe('failed');
  });
  it('keeps errors at the same place in every run', () => {
    const a = ok('// jit hot=2\nint f(int a) {\n  if (a > 3) {\n    return 10 / (a - 5);\n  }\n  return a;\n}\nint i = 0;\nwhile (i < 8) {\n  print(f(i));\n  i = i + 1;\n}');
    for (const kind of ['interp', 'plain', 'spec', 'lossy'] as const) {
      expect(a.runs[kind].output).toEqual([0, 1, 2, 3, -10]);
      expect(a.runs[kind].error?.message).toBe('整数除法的除数不能为 0。');
    }
  });
  it('a program without functions is only interpreted', () => {
    const a = ok('int i = 0;\nwhile (i < 3) {\n  i = i + 1;\n}\nprint(i);');
    expect(a.functions).toHaveLength(0);
    expect(a.runs.spec).toMatchObject({ output: [3], compiles: 0 });
    expect(a.frames.map((f) => f.phase)).toEqual(['setup', 'complete']);
  });
});

/* ---------------------------------------------------------------- random */

function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Small typed programs in the function dialect whose arguments change behaviour halfway through. */
function randomProgram(seed: number): string {
  const r = random(seed);
  const int = (low: number, high: number) => low + Math.floor(r() * (high - low + 1));
  const pick = <T,>(items: T[]) => items[Math.floor(r() * items.length)];
  let serial = 0;
  type Scope = { name: string; type: 'int' | 'bool'; mutable: boolean }[];
  const sigs: { name: string; params: ('int' | 'bool')[] }[] = [];
  const lines: string[] = [`// jit hot=${int(1, 8)} rare=${pick([0, 0, 0, 2, 5, 10])}`];
  const intExpr = (scope: Scope, depth: number): string => {
    const ints = scope.filter((v) => v.type === 'int');
    if (depth <= 0 || r() < 0.35) return ints.length && r() < 0.7 ? pick(ints).name : String(int(0, 9));
    const op = pick(['+', '-', '*', '+', '-', '/']);
    const left = intExpr(scope, depth - 1);
    const right = op === '/' ? (r() < 0.85 ? String(int(1, 5)) : intExpr(scope, 0)) : intExpr(scope, depth - 1);
    return `(${left} ${op} ${right})`;
  };
  const cond = (scope: Scope): string => {
    const bools = scope.filter((v) => v.type === 'bool');
    if (bools.length && r() < 0.3) return pick(bools).name;
    return `${intExpr(scope, 1)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${intExpr(scope, 1)}`;
  };
  const block = (scope: Scope, depth: number, fnIndex: number, indent: string, out: string[]) => {
    const local: Scope = [...scope];
    const count = int(1, depth > 0 ? 3 : 2);
    for (let s = 0; s < count; s++) {
      const kind = pick(['declare', 'assign', 'if', 'if', 'while', 'print', 'call', 'return']);
      if (kind === 'declare' || (kind === 'assign' && !local.some((v) => v.mutable))) {
        const name = `v${serial++}`;
        out.push(`${indent}int ${name} = ${intExpr(local, 2)};`);
        local.push({ name, type: 'int', mutable: true });
      } else if (kind === 'assign') {
        const target = pick(local.filter((v) => v.mutable));
        out.push(`${indent}${target.name} = ${intExpr(local, 2)};`);
      } else if (kind === 'if' && depth > 0) {
        out.push(`${indent}if (${cond(local)}) {`);
        block(local, depth - 1, fnIndex, `${indent}  `, out);
        if (r() < 0.5) {
          out.push(`${indent}} else {`);
          block(local, depth - 1, fnIndex, `${indent}  `, out);
        }
        out.push(`${indent}}`);
      } else if (kind === 'while' && depth > 0) {
        const k = `k${serial++}`;
        out.push(`${indent}int ${k} = 0;`, `${indent}while (${k} < ${int(0, 3)}) {`);
        block([...local, { name: k, type: 'int', mutable: false }], depth - 1, fnIndex, `${indent}  `, out);
        out.push(`${indent}  ${k} = ${k} + 1;`, `${indent}}`);
        local.push({ name: k, type: 'int', mutable: false });
      } else if (kind === 'print' && r() < 0.4) {
        out.push(`${indent}print(${intExpr(local, 1)});`);
      } else if (kind === 'call' && fnIndex > 0) {
        const callee = sigs[int(0, fnIndex - 1)];
        const args = callee.params.map((type) => (type === 'int' ? intExpr(local, 1) : cond(local)));
        const name = `v${serial++}`;
        out.push(`${indent}int ${name} = ${callee.name}(${args.join(', ')});`);
        local.push({ name, type: 'int', mutable: true });
      } else if (kind === 'return' && indent.length > 2) {
        out.push(`${indent}return ${intExpr(local, 1)};`);
        return;
      }
    }
  };
  const functions = int(1, 3);
  for (let f = 0; f < functions; f++) {
    const params: ('int' | 'bool')[] = ['int', ...Array.from({ length: int(0, 2) }, () => (r() < 0.3 ? 'bool' as const : 'int' as const))];
    const name = `g${f}`;
    const scope: Scope = params.map((type, index) => ({ name: `p${index}`, type, mutable: type === 'int' }));
    const body: string[] = [];
    block(scope, 2, f, '  ', body);
    lines.push(`int ${name}(${params.map((type, index) => `${type} p${index}`).join(', ')}) {`, ...body, `  return ${intExpr(scope, 1)};`, '}');
    sigs.push({ name, params });
  }
  const rounds = int(15, 50);
  const phase = int(0, rounds);
  lines.push('int i = 0;', 'int acc = 0;', `while (i < ${rounds}) {`, `  int x = ${pick(['i', 'i / 3', 'i - 4', '7'])};`);
  lines.push(`  if (i >= ${phase}) {`, `    x = ${pick(['0 - i', 'i * 3', '9 - i', '20'])};`, '  }');
  lines.push(`  bool b = i ${pick(['>=', '<'])} ${int(0, rounds)};`);
  for (const sig of sigs.slice(-2)) {
    const args = sig.params.map((type, index) => (type === 'bool' ? 'b' : pick(index ? ['i', 'x', '3'] : ['x', 'x', 'i'])));
    lines.push(`  acc = acc + ${sig.name}(${args.join(', ')});`);
  }
  lines.push(`  if (i == ${int(0, rounds)}) {`, '    print(acc);', '  }', '  i = i + 1;', '}', 'print(acc);');
  return lines.join('\n');
}

describe('random programs', () => {
  it('compiled runs, with and without speculation, behave exactly like the interpreter', () => {
    const seen = { programs: 0, compiles: 0, speculative: 0, deopts: 0, recompiled: 0, gained: 0, errors: 0, lossy: 0, constants: 0 };
    for (let seed = 1; seed <= 400; seed++) {
      const source = randomProgram(seed);
      const outcome = analyzeSpeculation(source);
      if (!outcome.ok) throw new Error(`seed ${seed}: ${outcome.issue.message}\n${source}`);
      const a = outcome.analysis;
      if (a.runs.interp.limited) continue;
      seen.programs++;
      const tag = `seed ${seed}\n${source}`;
      expect(a.same.plain, tag).toBe(true);
      expect(a.same.spec, tag).toBe(true);
      // The plain run never speculates, so it never deoptimizes.
      expect(a.runs.plain.deopts, tag).toBe(0);
      for (const event of a.runs.spec.events) {
        const info = a.functions.find((item) => item.name === event.fn)!;
        if (event.kind === 'compile') {
          seen.compiles++;
          if (event.compiled.speculative) seen.speculative++;
          if (event.version > 1) seen.recompiled++;
          if (event.compiled.stats.substituted.some((use) => !event.plain.stats.substituted.includes(use))) seen.gained++;
          for (const state of event.compiled.states) {
            const site = info.fn.code[state.site];
            expect(site.op, tag).toBe('BR_FALSE');
            expect(state.resume, tag).toBe(state.expect ? (site as { target: number }).target : state.site + 1);
          }
          // Every guard is the bet on a site the profile showed one-sided; failed sites are never bet on again.
          for (const entry of event.profile)
            if (entry.decision === 'failed') expect(event.compiled.states.some((s) => s.site === entry.site.pc), tag).toBe(false);
        } else {
          seen.deopts++;
          expect(event.expect, tag).not.toBe(event.actual);
          if (event.restored.some((entry) => entry.from.kind === 'constant')) seen.constants++;
        }
      }
      if (a.runs.interp.error) seen.errors++;
      if (!a.same.lossy) seen.lossy++;
    }
    // (seeds 1–400: 817 compilations, 427 speculative, 135 deoptimizations, 118 recompilations, 11 versions
    // that fold a constant only after pruning, 32 programs that fail, 14 deopts that restore a constant,
    // 7 programs the lossy variant gets wrong)
    expect(seen.programs).toBeGreaterThan(350);
    expect(seen.speculative).toBeGreaterThan(300);
    expect(seen.deopts).toBeGreaterThan(100);
    expect(seen.recompiled).toBeGreaterThan(80);
    expect(seen.gained).toBeGreaterThan(5);
    expect(seen.errors).toBeGreaterThan(20);
    expect(seen.constants).toBeGreaterThan(8);
    expect(seen.lossy).toBeGreaterThan(2);
  });
});
