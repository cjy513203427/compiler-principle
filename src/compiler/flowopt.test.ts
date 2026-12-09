import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { MAX_FLOW_CODE, UNROLL_FACTOR } from './flowopt';
import { instructionText } from './ir';
import { compareVmExecutions } from './outssa';
import type { Instruction } from './model';
import { flowOptPresets } from '../content/flowopt';
import { presets } from '../content/lessons';
import { seededRandom } from '../testing/random';

const options = { fold: false, propagate: false, dead: false };
const preset = (id: string) => flowOptPresets.find((item) => item.id === id)!.code;
const texts = (code: Instruction[]) => code.map(instructionText);

function verify(source: string) {
  const result = compile(source, options, { flowopt: true });
  if (!result.ir) throw new Error(result.diagnostic?.message);
  const analysis = result.flowopt!;
  expect(analysis.issues, source).toEqual([]);
  expect(analysis.valid, source).toBe(true);
  expect(analysis.versions.map((version) => version.pass)).toEqual(['original', 'unswitch', 'simplify', 'unroll', 'straighten']);
  expect(analysis.versions[0].code).toBe(result.ir);
  const [original, unswitched, simplified, unrolled, straight] = analysis.versions;
  for (const version of analysis.versions.slice(1)) {
    expect(version.code.length, source).toBeLessThanOrEqual(MAX_FLOW_CODE);
    for (const mark of version.marks) expect(version.code[mark], source).toBeDefined();
    const labels = version.code.flatMap((instruction) => (instruction.op === 'label' ? [instruction.name] : []));
    expect(new Set(labels).size, source).toBe(labels.length);
    const outcome = compareVmExecutions(original.run!.execution, version.run!.execution);
    if (outcome === 'unknown') expect(original.run!.execution.limited || version.run!.execution.limited, source).toBe(true);
    else expect(outcome, `${version.pass}\n${source}`).toBe('same');
  }
  // Loop simplification only ever drops tests.
  if (!unswitched.run!.execution.limited && !simplified.run!.execution.limited)
    expect(simplified.run!.branches, source).toBeLessThanOrEqual(unswitched.run!.branches);
  // Straightening only drops gotos and labels, and leaves nothing it should have merged.
  const work = (code: Instruction[]) => code.filter((instruction) => instruction.op !== 'label' && instruction.op !== 'jump');
  expect(work(straight.code)).toEqual(work(unrolled.code));
  expect(straight.blocks, source).toBeLessThanOrEqual(unrolled.blocks);
  if (!unrolled.run!.execution.limited && !straight.run!.execution.limited) {
    expect(straight.run!.branches, source).toBe(unrolled.run!.branches);
    expect(straight.run!.jumps, source).toBeLessThanOrEqual(unrolled.run!.jumps);
  }
  const targets = new Set(straight.code.flatMap((instruction) => (instruction.op === 'jump' || instruction.op === 'branch' ? [instruction.target] : [])));
  straight.code.forEach((instruction, index) => {
    const next = straight.code[index + 1];
    if (instruction.op === 'jump') expect(next?.op === 'label' && next.name === instruction.target, source).toBe(false);
    if (instruction.op === 'label') expect(targets.has(instruction.name) || straight.code[index - 1]?.op === 'jump', source).toBe(true);
  });
  expect(straight.code.length).toBe(unrolled.code.length - analysis.straightened.jumps.length - analysis.straightened.labels.length);
  expect(analysis.frames[0].kind).toBe('initial');
  expect(analysis.frames.at(-1)!.kind).toBe('complete');
  for (const frame of analysis.frames) {
    for (const mark of frame.marks) expect(frame.code[mark]).toBeDefined();
    if (frame.focus) expect(frame.focus[1]).toBeLessThan(frame.code.length);
  }
  return analysis;
}
const applied = (analysis: ReturnType<typeof verify>, pass: string) => analysis.decisions.filter((item) => item.pass === pass && item.applied);
const runs = (analysis: ReturnType<typeof verify>) => analysis.versions.map((version) => version.run!);

describe('control-flow optimization', () => {
  it('moves a test every round answers alike out of the loop, then unrolls both copies', () => {
    const analysis = verify(preset('unswitch-mode'));
    expect(applied(analysis, 'unswitch')).toMatchObject([{ loop: 'L2' }]);
    expect(applied(analysis, 'unroll').map((item) => item.loop)).toEqual(['L2a', 'L2b']);
    const unswitched = texts(analysis.versions[1].code);
    expect(unswitched).toContain('us0 = v0_mode > 0');
    // Each copy keeps one side of the if and no test of mode.
    expect(unswitched.filter((text) => text.includes('v0_mode > 0'))).toHaveLength(1);
    expect(runs(analysis).map((run) => run.branches)).toEqual([46, 27, 27, 13, 13]);
    expect(runs(analysis).map((run) => run.jumps)).toEqual([44, 25, 25, 10, 10]);
    expect(analysis.versions[0].run!.execution.output).toEqual([190]);
  });

  it('keeps an if whose variable changes inside the loop, and renames its labels in every unrolled copy', () => {
    const analysis = verify(preset('unswitch-varies'));
    expect(analysis.decisions.find((item) => item.pass === 'unswitch')).toMatchObject({ applied: false, reason: expect.stringContaining('v0_s') });
    expect(applied(analysis, 'unroll')).toHaveLength(1);
    const labels = texts(analysis.versions[3].code).filter((text) => text.endsWith(':'));
    expect(labels).toEqual(expect.arrayContaining(['L2_1:', 'L2_2:', 'L2_3:', 'L2_4:', 'L2:']));
    expect(texts(analysis.versions[3].code)).toContain('ur0 = v1_i < 7');
  });

  it('does not hoist a division the original program never reaches', () => {
    const analysis = verify(preset('unswitch-trap'));
    expect(analysis.decisions.find((item) => item.pass === 'unswitch')).toMatchObject({ applied: false, reason: expect.stringContaining('除零') });
    // The loop makes zero trips, so simplification leaves a goto to its exit and straightening removes it.
    expect(texts(analysis.versions[2].code)).toEqual(['v0_d = 0', 'v1_i = 5', 'L0:', 'goto L1', 'L1:', 'print 7']);
    expect(texts(analysis.versions[4].code)).toEqual(['v0_d = 0', 'v1_i = 5', 'print 7']);
    for (const run of runs(analysis)) {
      expect(run.execution.output).toEqual([7]);
      expect(run.execution.error).toBeUndefined();
    }
  });

  it('turns an empty counted loop into one assignment', () => {
    const analysis = verify(preset('simplify-empty'));
    expect(applied(analysis, 'simplify')).toHaveLength(1);
    expect(texts(analysis.versions[4].code)).toEqual(['v0_i = 0', 'v0_i = 100', 'print v0_i']);
    expect(runs(analysis).map((run) => run.branches)).toEqual([101, 101, 0, 0, 0]);
  });

  it('copies a four-round loop into straight-line code that straightening makes one block', () => {
    const analysis = verify(preset('simplify-short'));
    expect(analysis.versions.map((version) => version.blocks)).toEqual([4, 4, 6, 6, 1]);
    expect(texts(analysis.versions[2].code).filter((text) => text.startsWith('goto'))).toEqual(['goto L0_2', 'goto L0_3', 'goto L0_4', 'goto L1']);
    expect(texts(analysis.versions[4].code).filter((text) => text.includes(' * '))).toHaveLength(4);
    expect(analysis.straightened).toEqual({ jumps: ['L0_2', 'L0_3', 'L0_4', 'L1'], labels: ['L0', 'L0_2', 'L0_3', 'L0_4', 'L1'] });
    expect(runs(analysis).map((run) => run.jumps)).toEqual([4, 4, 4, 4, 0]);
    expect(analysis.versions[4].run!.execution.output).toEqual([30]);
  });

  it('unrolls the book loop by four and leaves two rounds to the original loop', () => {
    const analysis = verify(preset('unroll-book'));
    expect(applied(analysis, 'simplify')).toEqual([]);
    expect(texts(analysis.versions[3].code)).toContain(`ur0 = v1_i < ${50 - (UNROLL_FACTOR - 1)}`);
    // 12 rounds of the new loop plus its failing test, 2 rounds of the old one plus its failing test.
    expect(runs(analysis).map((run) => run.branches)).toEqual([51, 51, 51, 16, 16]);
    expect(runs(analysis).map((run) => run.jumps)).toEqual([50, 50, 50, 14, 14]);
    expect(analysis.versions[3].run!.execution.output).toEqual([1225]);
  });

  it('unrolls a loop whose start the analysis does not know, but does not copy it out', () => {
    const analysis = verify(preset('unroll-unknown'));
    expect(analysis.decisions.filter((item) => item.loop === 'L0').map((item) => item.reason)).toEqual([
      expect.stringContaining('新值不是“自己加减一个常数”'),
      expect.stringContaining('新值不是“自己加减一个常数”'),
    ]);
    expect(analysis.decisions.find((item) => item.pass === 'simplify' && item.loop === 'L2')!.reason).toContain('进入循环 L2 时');
    expect(texts(analysis.versions[3].code)).toContain('ur0 = v2_i < 32');
    expect(analysis.versions[4].run!.execution.output).toEqual([475]);
  });

  it('hoists a test out of the outermost loop it stays the same in, and resolves every copy of it', () => {
    const source = 'int k = 2;\nint s = 0;\nint i = 0;\nwhile (i < 3) {\n  int j = 0;\n  while (j < 2) {\n    if (k > 1) {\n      s = s + 2;\n    } else {\n      s = s + 1;\n    }\n    if (k > 1) {\n      print(s);\n    }\n    j = j + 1;\n  }\n  i = i + 1;\n}\nprint(s);';
    const analysis = verify(source);
    expect(applied(analysis, 'unswitch')).toMatchObject([{ loop: 'L0' }]);
    expect(texts(analysis.versions[1].code).filter((text) => text.includes('v0_k > 1'))).toEqual(['us0 = v0_k > 1']);
    // k is 2 everywhere, so the else copy can never run: the later steps leave it alone.
    expect(analysis.decisions.some((item) => item.loop === 'L0b' && item.reason.includes('走不到'))).toBe(true);
  });

  it('keeps a test reading a variable that an inner loop writes', () => {
    const source = 'int k = 0;\nint s = 0;\nint i = 0;\nwhile (i < 3) {\n  if (k < 2) {\n    s = s + 1;\n  }\n  int j = 0;\n  while (j < 2) {\n    k = k + 1;\n    j = j + 1;\n  }\n  i = i + 1;\n}\nprint(s);';
    const analysis = verify(source);
    expect(applied(analysis, 'unswitch')).toEqual([]);
    expect(analysis.decisions[0].reason).toContain('v0_k 在循环里会被赋值');
  });

  it('leaves constant tests to branch simplification and stops after four unswitches', () => {
    const constant = verify('int s = 0;\nint i = 0;\nwhile (i < 9) {\n  if (true) {\n    s = s + i;\n  }\n  i = i + 1;\n}\nprint(s);');
    expect(constant.decisions[0]).toMatchObject({ pass: 'unswitch', applied: false, reason: expect.stringContaining('只用到常数') });
    const many = ['a', 'b', 'c', 'd', 'e'];
    const source = [
      ...many.map((name, index) => `int ${name} = ${index};`),
      'int s = 0;',
      'int i = 0;',
      'while (i < 2) {',
      ...many.map((name) => `  if (${name} > 1) {\n    s = s + 1;\n  }`),
      '  i = i + 1;',
      '}',
      'print(s);',
    ].join('\n');
    const analysis = verify(source);
    expect(applied(analysis, 'unswitch')).toHaveLength(4);
    expect(analysis.decisions.filter((item) => item.pass === 'unswitch' && !item.applied).every((item) => item.reason.includes('4 次'))).toBe(true);
  });

  it('counts rounds exactly for <=, >= and steps larger than one', () => {
    const eight = verify('int i = 3;\nwhile (i <= 24) {\n  print(i);\n  i = i + 3;\n}');
    expect(applied(eight, 'simplify')).toHaveLength(1);
    expect(eight.decisions[0].reason).toContain('恰好转 8 轮');
    const nine = verify('int i = 3;\nwhile (i <= 27) {\n  print(i);\n  i = i + 3;\n}');
    expect(applied(nine, 'simplify')).toEqual([]);
    expect(nine.decisions[0].reason).toContain('一共转 9 轮');
    const down = verify('int i = 40;\nwhile (i >= 2) {\n  print(i);\n  i = i - 3;\n}');
    expect(texts(down.versions[3].code)).toContain('ur0 = v0_i >= 11');
    expect(down.versions[3].run!.execution.output).toEqual([40, 37, 34, 31, 28, 25, 22, 19, 16, 13, 10, 7, 4]);
    const mirrored = verify('int i = 0;\nwhile (12 > i) {\n  print(i);\n  i = i + 1;\n}');
    expect(texts(mirrored.versions[3].code)).toContain('ur0 = v0_i < 9');
  });

  it('keeps a loop whose last update leaves the safe integer range, and the error with it', () => {
    const analysis = verify('int i = 9007199254740990;\nwhile (i <= 9007199254740991) {\n  i = i + 1;\n}\nprint(i);');
    expect(analysis.decisions.find((item) => item.pass === 'simplify')!.reason).toContain('超出安全整数范围');
    for (const run of runs(analysis)) expect(run.execution.error?.message).toBe(analysis.versions[0].run!.execution.error?.message);
    expect(analysis.versions[0].run!.execution.error).toBeDefined();
  });

  it('does not count loops it cannot reason about', () => {
    const cases: [string, string][] = [
      ['int i = 0;\nwhile (i != 6) {\n  print(i);\n  i = i + 2;\n}', '不是一次大小比较'],
      ['int i = 0;\nwhile (i < 6) {\n  print(i);\n  i = i + 1;\n  i = i + 1;\n}', '有 2 处赋值'],
      ['int i = 0;\nwhile (i < 6) {\n  if (i < 3) {\n    i = i + 1;\n  } else {\n    i = i + 2;\n  }\n}', '有 2 处赋值'],
      ['int i = 0;\nwhile (i < 6) {\n  if (i < 3) {\n    print(i);\n  }\n  if (i >= 0) {\n    i = i + 1;\n  }\n}', '写在 if 或内层循环里'],
      ['int i = 6;\nwhile (i < 9) {\n  print(i);\n  i = i - 1;\n  if (i < 0) {\n    i = 10;\n  }\n}', '有 2 处赋值'],
      ['int n = 3;\nint i = 0;\nwhile (i < n) {\n  print(i);\n  i = i + 1;\n  n = n + 1;\n}', '不是拿一个在循环里变化的变量'],
    ];
    for (const [source, reason] of cases) {
      const analysis = verify(source);
      expect(analysis.decisions.find((item) => item.pass === 'simplify')!.reason, source).toContain(reason);
      expect(applied(analysis, 'simplify').length + applied(analysis, 'unroll').length, source).toBe(0);
    }
  });

  it('leaves a program without loops unchanged', () => {
    const analysis = verify('int x = 3;\nif (x > 2) {\n  print(x);\n}');
    expect(analysis.decisions).toEqual([]);
    expect(analysis.versions.slice(0, 4).every((version) => version.code === analysis.versions[0].code)).toBe(true);
  });

  it('holds for every Mini C preset', () => {
    for (const { code } of [...presets, ...flowOptPresets]) if (compile(code, options).ir) verify(code);
  });

  it('holds on seeded random programs with nested loops, invariant and trapping tests and zero trips', () => {
    const random = seededRandom(2030);
    const pick = <T,>(list: T[]) => list[random(list.length)];
    const totals = { unswitch: 0, simplify: 0, unroll: 0, straighten: 0, kept: 0, trap: 0 };
    for (let sample = 0; sample < 200; sample++) {
      let counters = 0;
      const tests = ['k > 1', 'f', 'a < b', 's < 20', 'x == 3', '12 / d > 1', 'a + b > 2', 'k == a', 'c0 < 2'];
      const statement = (depth: number): string[] => {
        const kind = random(depth >= 2 ? 3 : 7);
        if (kind === 0) return [`s = s + ${pick(['1', 'a', 'k', 'x', '3'])};`];
        if (kind === 1) return [`print(${pick(['s', 'x + 1', 'a * k', 's - x'])});`];
        if (kind === 2) return [pick(['x = s + 1;', 'k = k + 1;', 'f = s < 10;', 'x = x * 2;', 's = s - 1;'])];
        if (kind === 3 || kind === 4) {
          const then = [...statement(depth + 1), ...(random(2) ? statement(depth + 1) : [])];
          const otherwise = random(2) ? statement(depth + 1) : [];
          return [`if (${pick(tests)}) {`, ...then, ...(otherwise.length ? ['} else {', ...otherwise] : []), '}'];
        }
        if (counters >= 6) return [`s = s + ${pick(['2', 'k'])};`];
        const counter = `c${counters++}`;
        const up = random(4) !== 0;
        const step = 1 + random(3);
        const start = up ? pick(['0', '1', '-2', 'u']) : pick(['9', '12', 'u']);
        const bound = up ? pick(['0', '3', '6', '9']) : pick(['0', '-1', '2']);
        const relation = up ? pick(['<', '<=']) : pick(['>', '>=']);
        const body = random(5) === 0 ? [] : [...statement(depth + 1), ...(random(2) ? statement(depth + 1) : [])];
        return [`${counter} = ${start};`, `while (${counter} ${relation} ${bound}) {`, ...body, `  ${counter} = ${counter} ${up ? '+' : '-'} ${step};`, '}'];
      };
      const body = [...statement(0), ...statement(0), ...statement(0)];
      const source = [
        `int a = ${pick(['0', '1', '2', '4'])};`,
        `int b = ${pick(['1', '3'])};`,
        `int d = ${pick(['0', '2'])};`,
        `int k = ${pick(['1', '2'])};`,
        'int x = 3;',
        'int s = 0;',
        `bool f = ${pick(['true', 'false'])};`,
        'int u = 1;',
        'while (u < 5) {',
        '  u = u * 2;',
        '}',
        ...Array.from({ length: 6 }, (_, index) => `int c${index} = 0;`),
        ...body,
        'print(s + x);',
      ].join('\n');
      const analysis = verify(source);
      for (const decision of analysis.decisions) {
        if (decision.applied) totals[decision.pass]++;
        else totals.kept++;
        if (decision.reason.includes('除零')) totals.trap++;
      }
      totals.straighten += analysis.straightened.labels.length;
    }
    // The generator must reach every rewrite and the refusals, or the checks above prove little.
    expect(totals.unswitch).toBeGreaterThan(20);
    expect(totals.simplify).toBeGreaterThan(20);
    expect(totals.unroll).toBeGreaterThan(10);
    expect(totals.straighten).toBeGreaterThan(20);
    expect(totals.kept).toBeGreaterThan(50);
    expect(totals.trap).toBeGreaterThan(5);
  });
});
