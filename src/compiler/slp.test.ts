import { describe, expect, it } from 'vitest';
import {
  CORRECT_SLP_VERSIONS,
  SLP_VERSIONS,
  analyzeSlp,
  analyzeSlpProgram,
  costText,
  decisionText,
  gatherText,
  interpretSlp,
  laneLabel,
  nodeText,
  parseSlpConfig,
  parseSlpProgram,
  pathText,
  type SlpAnalysis,
  type SlpVersion,
  type TreeAttempt,
} from './slp';
import { randomSlpProgram } from './slp.random';
import { slpPresets } from '../content/slp';

const preset = (id: string) => slpPresets.find((item) => item.id === `slp-${id}`)!.code;
const totals = (analysis: SlpAnalysis) => SLP_VERSIONS.map((version) => analysis.runs[version].counts.total);
const range = (attempt: TreeAttempt) => `${attempt.array}[${attempt.first} .. ${attempt.first + attempt.width - 1}]`;
/** Each attempt of a version: the stores it tried, its cost and what was decided. */
const attempts = (analysis: SlpAnalysis, version: Exclude<SlpVersion, 'scalar'>) =>
  analysis.plans[version].attempts.map((attempt) => `${range(attempt)} ${attempt.cost} ${attempt.decision}`);
/** A tree, one line per node: what it does, its lanes and its cost. */
const tree = (analysis: SlpAnalysis, attempt: TreeAttempt) =>
  attempt.nodes.map((node) => `${'  '.repeat(node.depth)}${nodeText(attempt, node, analysis.lowered)} | ${node.lanes.map((id) => laneLabel(analysis.lowered, id)).join(', ')} | ${costText(node)}`);
const code = (analysis: SlpAnalysis, version: SlpVersion) => analysis.runs[version].code.map((line) => line.text);
const issue = (source: string) => {
  const result = analyzeSlp(source);
  if (result.ok) throw new Error('expected the program to be rejected');
  return result.issue.message;
};
/** Every correct version computes what the scalar code computes, and saves what the cost model said. */
const expectFaithful = (analysis: SlpAnalysis) => {
  for (const version of CORRECT_SLP_VERSIONS) {
    expect(analysis.runs[version].difference, version).toBeUndefined();
    expect(analysis.runs[version].output, version).toEqual(analysis.reference.output);
    expect(analysis.runs[version].memory, version).toEqual(analysis.reference.memory);
  }
  for (const version of SLP_VERSIONS) {
    if (version === 'scalar') continue;
    expect(analysis.runs.scalar.counts.total - analysis.runs[version].counts.total, version).toBe(analysis.plans[version].predicted);
  }
};

describe('SLP vectorization: presets', () => {
  it('vectorizes the four additions once the swapped one is turned around', () => {
    const analysis = analyzeSlpProgram(preset('intro'));
    expectFaithful(analysis);
    expect(analysis.reference.output).toEqual([13]);
    expect(totals(analysis)).toEqual([26, 26, 20, 12, 12, 12]);
    expect(attempts(analysis, 'whole')).toEqual(['a[0 .. 3] 2 unprofitable', 'a[1 .. 4] 1 unprofitable', 'a[2 .. 5] 1 unprofitable']);
    expect(attempts(analysis, 'narrow')).toEqual([
      'a[0 .. 3] 2 unprofitable', 'a[1 .. 4] 1 unprofitable', 'a[2 .. 5] 1 unprofitable',
      'a[0 .. 1] -4 vectorized', 'a[2 .. 3] 2 unprofitable', 'a[3 .. 4] 1 unprofitable', 'a[4 .. 5] -2 vectorized',
    ]);
    expect(attempts(analysis, 'reorder')).toEqual(['a[0 .. 3] -12 vectorized', 'a[4 .. 5] -2 vectorized']);
    const whole = analysis.plans.whole.attempts[0];
    expect(tree(analysis, whole)).toEqual([
      '向量写 a[0 .. 3] | a[0], a[1], a[2], a[3] | 1 − 4 = −3',
      '  向量运算 + | b[0] + c[0], b[1] + c[1], c[2] + b[2], b[3] + c[3] | 1 − 4 = −3',
      '    拼起来（4 条） | b[0], b[1], c[2], b[3] | +4',
      '    拼起来（4 条） | c[0], c[1], b[2], c[3] | +4',
    ]);
    expect(gatherText(analysis.lowered, whole.nodes[2].why!)).toBe('读的不是同一个数组');
    expect(gatherText(analysis.lowered, analysis.plans.whole.attempts[1].nodes[1].why!)).toBe('运算不同：+ + + *');
    const reordered = analysis.plans.reorder.attempts[0];
    expect(reordered.nodes[1].swapped).toEqual([false, false, true, false]);
    expect(tree(analysis, reordered).slice(2)).toEqual(['    向量读 b[0 .. 3] | b[0], b[1], b[2], b[3] | 1 − 4 = −3', '    向量读 c[0 .. 3] | c[0], c[1], c[2], c[3] | 1 − 4 = −3']);
    expect(code(analysis, 'reorder')).toEqual([
      'v1 = vload b[0 .. 3]', 'v2 = vload c[0 .. 3]', 'v3 = v1 + v2', 'vstore a[0 .. 3], v3',
      'v4 = vload b[4 .. 5]', 'v5 = splat 2', 'v6 = v4 * v5', 'vstore a[4 .. 5], v6',
      't1 = load a[0]', 't2 = load a[5]', 't3 = t1 + t2', 'print t3',
    ]);
    // Each version's replay opens where it first decides differently from the version before.
    expect(analysis.focus).toEqual({ whole: 0, narrow: 3, reorder: 0, nocost: 0, nomem: 0 });
    expect(decisionText(whole, analysis.lowered)).toBe('代价 +2 ≥ 0，不划算，保留标量。');
    expect(decisionText(reordered, analysis.lowered)).toBe('代价 −12 < 0，向量化。');
  });

  it('gathers what is not adjacent, and loses instructions when the cost is ignored', () => {
    const analysis = analyzeSlpProgram(preset('gather'));
    expectFaithful(analysis);
    expect(totals(analysis)).toEqual([36, 31, 31, 31, 33, 31]);
    expect(attempts(analysis, 'whole')).toEqual(['a[0 .. 3] -5 vectorized', 'a[4 .. 7] 2 unprofitable']);
    expect(attempts(analysis, 'narrow').slice(2)).toEqual(['a[4 .. 5] 2 unprofitable', 'a[5 .. 6] 2 unprofitable', 'a[6 .. 7] 2 unprofitable']);
    expect(attempts(analysis, 'nocost')).toEqual(['a[0 .. 3] -5 vectorized', 'a[4 .. 7] 2 forced']);
    const first = analysis.plans.whole.attempts[0];
    expect(tree(analysis, first)[3]).toBe('    拼起来（4 条） | c[5], c[2], c[7], c[0] | +4');
    expect(gatherText(analysis.lowered, first.nodes[3].why!)).toBe('读的元素不挨着，或者顺序不对');
    expect(code(analysis, 'whole').slice(0, 8)).toEqual([
      't1 = load c[5]', 't2 = load c[2]', 't3 = load c[7]', 'v1 = vload b[0 .. 3]', 't4 = load c[0]', 'v2 = [t1, t2, t3, t4]', 'v3 = v1 * v2', 'vstore a[0 .. 3], v3',
    ]);
    expect(analysis.runs.whole.counts).toEqual({ scalar: 24, vector: 3, build: 4, extract: 0, total: 31 });
    expect(decisionText(analysis.plans.nocost.attempts[1], analysis.lowered)).toBe('代价 +2，并不划算；这一版不看代价，照样向量化。');
  });

  it('counts the values needed outside the tree', () => {
    const analysis = analyzeSlpProgram(preset('extract'));
    expectFaithful(analysis);
    expect(totals(analysis)).toEqual([14, 12, 12, 12, 12, 12]);
    expect(attempts(analysis, 'whole')).toEqual(['a[0 .. 1] 0 unprofitable', 'c[0 .. 1] -2 vectorized']);
    const [a] = analysis.plans.whole.attempts;
    expect(a.extracts.map((item) => laneLabel(analysis.lowered, item.value))).toEqual(['x', 'y']);
    expect(code(analysis, 'nocost').slice(0, 6)).toEqual(['v1 = vload b[0 .. 1]', 't1 = v1[0]', 't2 = v1[1]', 'v2 = splat 1', 'v3 = v1 + v2', 'vstore a[0 .. 1], v3']);
    // Without the print, x and y stay inside the tree.
    const quiet = analyzeSlpProgram(preset('extract').replace('\nprint(x * y);', ''));
    expectFaithful(quiet);
    expect(attempts(quiet, 'whole')).toEqual(['a[0 .. 1] -2 vectorized', 'c[0 .. 1] -2 vectorized']);
    expect(totals(quiet)).toEqual([12, 8, 8, 8, 8, 8]);
  });

  it('keeps two stores apart when a chain of memory dependences runs between them', () => {
    const analysis = analyzeSlpProgram(preset('memory'));
    expectFaithful(analysis);
    expect(totals(analysis)).toEqual([19, 17, 17, 17, 17, 15]);
    expect(attempts(analysis, 'reorder')).toEqual(['c[0 .. 1] -2 vectorized', 'a[0 .. 1] 0 blocked']);
    expect(decisionText(analysis.plans.reorder.attempts[1], analysis.lowered)).toBe(
      '这几条写不能放在一起执行：第 7 行写 a[0] → 第 8 行读 a[0] → 第 8 行的 a[0] * 2 → 第 8 行写 b[1] → 第 9 行读 b[1] → 第 9 行的 b[1] + 1 → 第 9 行写 a[1]',
    );
    expect(attempts(analysis, 'nomem')).toEqual(['c[0 .. 1] -2 vectorized', 'a[0 .. 1] -2 vectorized']);
    expect(analysis.reference.output).toEqual([11]);
    expect(analysis.runs.nomem.output).toEqual([7]);
    expect(analysis.runs.nomem.difference).toBe('输出的第 1 个数：标量执行是 11，这一版是 7。');
    expect(code(analysis, 'nomem').slice(4, 8)).toEqual(['t1 = load a[0]', 't2 = t1 * 2', 'store b[1], t2', 'v4 = vload b[0 .. 1]']);
  });

  it('gathers repeated lanes in the example from the LLVM documentation, and reuses the same gather', () => {
    const analysis = analyzeSlpProgram(preset('llvm'));
    expectFaithful(analysis);
    expect(totals(analysis)).toEqual([20, 19, 19, 19, 19, 19]);
    const [attempt] = analysis.plans.whole.attempts;
    expect(tree(analysis, attempt)).toEqual([
      '向量写 A[0 .. 3] | A[0], A[1], A[2], A[3] | 1 − 4 = −3',
      '  向量运算 * | a1 * (a1 + b1), a2 * (a2 + b2), a1 * (a1 + b1), a2 * (a2 + b2) | 1 − 4 = −3',
      '    拼起来（4 条） | a1, a2, a1, a2 | +4',
      '    向量运算 + | a1 + b1, a2 + b2, a1 + b1, a2 + b2 | 1 − 4 = −3',
      '      同 #3 | a1, a2, a1, a2 | 0',
      '      拼起来（4 条） | b1, b2, b1, b2 | +4',
    ]);
    expect(gatherText(analysis.lowered, attempt.nodes[2].why!)).toBe('有几条通道是同一个值');
    expect(analysis.reference.output).toEqual([27]);
  });

  it('turns an unrolled loop into two vector groups, or one when the vector is wide enough', () => {
    const analysis = analyzeSlpProgram(preset('unrolled'));
    expectFaithful(analysis);
    expect(totals(analysis)).toEqual([45, 17, 17, 17, 17, 17]);
    expect(attempts(analysis, 'whole')).toEqual(['y[0 .. 3] -14 vectorized', 'y[4 .. 7] -14 vectorized']);
    expect(tree(analysis, analysis.plans.whole.attempts[0]).map((line) => line.split(' | ')[0])).toEqual([
      '向量写 y[0 .. 3]', '  向量运算 +', '    向量运算 *', '      广播', '      向量读 x[0 .. 3]', '    向量读 y[0 .. 3]',
    ]);
    expect(code(analysis, 'whole').slice(0, 3)).toEqual(['t1 = load s[0]', 'v1 = vload x[0 .. 3]', 'v2 = splat t1']);
    const wide = analyzeSlpProgram(preset('unrolled').replace('width=4', 'width=8'));
    expectFaithful(wide);
    expect(totals(wide)).toEqual([45, 11, 11, 11, 11, 11]);
  });

  it('replays the program, then the trees and code of each version, then the comparison', () => {
    const analysis = analyzeSlpProgram(preset('intro'));
    expect(analysis.frames.map((frame) => (frame.kind === 'trees' || frame.kind === 'code' ? `${frame.kind}:${frame.version}` : frame.kind))).toEqual([
      'program',
      'trees:whole', 'code:whole', 'trees:narrow', 'code:narrow', 'trees:reorder', 'code:reorder', 'trees:nocost', 'code:nocost', 'trees:nomem', 'code:nomem',
      'complete',
    ]);
    expect(analysis.frames[0].message).toBe(
      '程序先降低成 26 条标量指令：读数组 12 条、运算 7 条、写数组 6 条、print 1 条；常数直接写在指令里，不另算。向量宽度是 4：一条向量指令一次读、算或写 4 个 int。SLP 从写数组的指令找起：写同一个数组、元素挨着的几条写连成一串，叫种子。这里有 1 串：a[0 .. 5]（第 5、6、7、8、9、10 行）。',
    );
    expect(analysis.frames[3].message).toBe('也试更窄的组：4 个一组试完以后，再把还没向量化的写按 2 个一组去试；LLVM 也是这样把宽度一半一半地减。这一版试了 7 组，向量化了 2 组，代价模型算出一共省下 6 条指令。');
    expect(analysis.frames[4].message).toBe('也试更窄的组的代码一共执行 20 条指令：标量 12 条，向量 7 条，拼起来、广播和常数向量 1 条，从向量里取出 0 条。比标量执行少 6 条，和代价模型算的一样。输出和最后的数组都和标量执行一致。');
    expect(analysis.frames[11].message).toBe('对照：5 个正确的版本里，5 个的输出和最后的数组与标量执行完全一致。执行的指令：只用标量 26 条，只试整组 26 条，也试更窄的组 20 条，再调换操作数 12 条，不看代价 12 条。这段程序里，不检查内存依赖和再调换操作数选的组一样。');
    const memory = analyzeSlpProgram(preset('memory'));
    expect(memory.frames[11].message).toContain('不检查内存依赖的一版把不能放在一起的指令放在了一起，算错了：输出的第 1 个数：标量执行是 11，这一版是 7。');
    const narrow = analyzeSlpProgram(preset('memory')).frames[3].message;
    expect(narrow).toContain('也试更窄的组：宽度已经是 2，没有更窄的组，和只试整组一样。');
    expect(analyzeSlpProgram(preset('unrolled').replace('width=4', 'width=8')).frames[3].message).toContain('再把还没向量化的写按 4、2 个一组去试');
  });
});

describe('SLP vectorization: the program and the setting', () => {
  it('reads the width and falls back to 4', () => {
    expect(parseSlpConfig('int a[2];\na[0] = 1;')).toEqual({ config: { width: 4 }, line: undefined });
    expect(parseSlpConfig('// simd width=8\nint a[2];')).toEqual({ config: { width: 8 }, line: 1 });
    expect(issue('// simd width=3\nint a[2];\na[0] = 1;')).toBe('width 只能是 2 / 4 / 8。');
    expect(issue('// simd width=4 width=4\nint a[2];\na[0] = 1;')).toBe('width 写了两次。');
    expect(issue('// simd height=4\nint a[2];\na[0] = 1;')).toBe('向量的设置写成 // simd width=4，看不懂「height=4」。');
    expect(issue('// simd width=4\n// simd width=2\nint a[2];\na[0] = 1;')).toBe('向量的设置只能写一行 // simd …。');
  });

  it('accepts only straight-line code on arrays and scalars, and says where it stops', () => {
    expect(issue('int a[2];\na[2] = 1;')).toBe('a 只有 2 个元素，下标 2 越界了。');
    expect(issue('int a[2];\na[i] = 1;')).toBe('下标只能写整数，例如 a[2]。');
    expect(issue('int a[2];\na = 1;')).toBe('a 是数组，要写成 a[下标]。');
    expect(issue('int a[2];\na[0] = a[0] % 2;')).toBe('这一页的语句只能用 + - *。');
    expect(issue('int a[2];\na[0] = a[0] / 2;')).toBe('看不懂字符「/」。');
    expect(issue('int a[2];\nint t = 1;\nint b[2];')).toBe('数组要声明在所有语句前面。');
    expect(issue('int a[65];')).toBe('数组长度要在 1–64 之间。');
    expect(issue('int a[64]; int b[64]; int c[64]; int d[64]; int e[1];')).toBe('所有数组加起来最多 256 个元素。');
    expect(issue('int a[2];\nint t;')).toBe('标量要写初值，例如 int t = b[0] + 1;');
    expect(issue('int a[2];\nprint a[0];')).toBe('print 要写成 print(表达式);');
    expect(issue('int a[2];\nt = 1;')).toBe('t 还没有声明。');
    expect(issue('int a[2];\nint a = 1;')).toBe('a 已经声明过了。');
    expect(issue('int a[2];\nint int = 1;')).toBe('int 是关键字，不能当名字。');
    expect(issue('int a[2];\nint t = 1;\nt[0] = 2;')).toBe('t 是标量，不能写下标。');
    expect(issue('int a[2];')).toBe('至少写一条语句，例如 a[0] = b[0] + 1;');
    expect(issue('int a[2] = j;')).toBe('数组的初值只能用下标 i、整数和 + - * %。');
    expect(issue('int a[2] = i % 0;')).toBe('% 右边只能是正整数。');
    expect(issue('int a[2];\na[0] = 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1;')).toBe('一个表达式最多 24 个数字、名字和运算符。');
    expect(issue('int a[2];\nwhile (1) {}')).toBe('看不懂字符「{」。');
    const many = Array.from({ length: 41 }, (_, k) => `a[${k % 2}] = ${k};`).join('\n');
    expect(issue(`int a[2];\n${many}`)).toBe('最多 40 条语句。');
    const scalars = Array.from({ length: 17 }, (_, k) => `int t${k} = ${k};`).join('\n');
    expect(issue(`int a[2];\n${scalars}`)).toBe('标量最多 16 个。');
    const result = analyzeSlp('int a[2];\na[0] = 1 +;');
    expect(result.ok ? undefined : [result.issue.stage, result.issue.start, result.issue.end]).toEqual(['slp', 20, 21]);
  });

  it('wraps int arithmetic at 32 bits and turns a scalar holding a constant into the constant', () => {
    const program = parseSlpProgram('int a[2] = 2147483647 + i;\nint k = 3;\na[0] = a[0] + 1;\na[1] = a[1] * k;\nprint(-a[0]);');
    // a[1] starts at 2147483647 + 1, which wraps to -2147483648; times 3 it wraps back to itself.
    expect(interpretSlp(program)).toEqual({ output: [-2147483648], memory: { a: [-2147483648, -2147483648] } });
    const analysis = analyzeSlpProgram('int a[2] = 2147483647 + i;\nint k = 3;\na[0] = a[0] + 1;\na[1] = a[1] * k;\nprint(-a[0]);');
    expectFaithful(analysis);
    expect(code(analysis, 'scalar')).toEqual(['t1 = load a[0]', 't2 = t1 + 1', 'store a[0], t2', 't3 = load a[1]', 't4 = t3 * 3', 'store a[1], t4', 't5 = load a[0]', 't6 = 0 - t5', 'print t6']);
  });

  it('names a value after its scalar, and tells a reassigned scalar apart by its line', () => {
    const analysis = analyzeSlpProgram('// simd width=2\nint a[2];\nint b[2] = i + 1;\nint t = b[0] * 3;\nt = t + 1;\nint u = b[1] * 3;\na[0] = t;\na[1] = u + 1;\nb[0] = 7;\nprint(-t);\nprint(a[0] - (b[1] - 2));');
    expectFaithful(analysis);
    const [attempt] = analysis.plans.whole.attempts;
    expect(tree(analysis, attempt)).toEqual([
      '向量写 a[0 .. 1] | a[0], a[1] | 1 − 2 = −1',
      '  向量运算 + | t（第 5 行）, u + 1 | 1 − 2 = −1',
      '    向量运算 * | t（第 4 行）, u | 1 − 2 = −1',
      '      向量读 b[0 .. 1] | b[0], b[1] | 1 − 2 = −1',
      '      广播 | 3, 3 | +1',
      '    广播 | 1, 1 | +1',
    ]);
    // t on line 5 is printed too, so it is taken out of the vector.
    expect(attempt.extracts.map((item) => laneLabel(analysis.lowered, item.value))).toEqual(['t（第 5 行）']);
    expect(attempt.cost).toBe(-1);
    expect(analysis.deps.filter((dep) => dep.kind !== 'data').map((dep) => dep.kind)).toEqual(['anti', 'flow', 'print']);
    expect(code(analysis, 'whole').slice(0, 7)).toEqual(['v1 = vload b[0 .. 1]', 'v2 = splat 3', 'v3 = v1 * v2', 'v4 = splat 1', 'v5 = v3 + v4', 't1 = v5[0]', 'vstore a[0 .. 1], v5']);
    expect(analysis.reference.output).toEqual([-4, 4]);
  });

  it('does not take an element written twice for a seed', () => {
    const analysis = analyzeSlpProgram('int a[4];\na[0] = 1;\na[1] = 2;\na[1] = 3;\na[2] = 4;\na[3] = 5;\nprint(a[1]);');
    expect(analysis.repeated).toEqual(['a[1]']);
    expect(analysis.chains.map((chain) => `${chain.array}[${chain.first}] × ${chain.stores.length}`)).toEqual(['a[2] × 2']);
    expect(analysis.frames[0].message).toContain('a[1] 写了不止一次，不拿它当种子。');
    expectFaithful(analysis);
    // Storing two constants saves one store and costs one constant vector.
    expect(attempts(analysis, 'narrow')).toEqual(['a[2 .. 3] 0 unprofitable']);
  });

  it('explains a program without seeds', () => {
    const analysis = analyzeSlpProgram('int a[4] = i;\nint t = a[0] + a[1];\nprint(t);');
    expect(analysis.chains).toEqual([]);
    expect(analysis.frames[0].message).toContain('没有两条写同一个数组相邻元素的语句，找不到种子，每个版本都和标量执行一样。');
    expect(new Set(totals(analysis)).size).toBe(1);
  });

  it('says so when ignoring the cost loses instructions', () => {
    const analysis = analyzeSlpProgram('// simd width=2\nint a[2];\nint b[2] = i + 1;\nint c[2] = i + 3;\na[0] = b[0] + c[1];\na[1] = c[0] * b[1];\nprint(a[0] + a[1]);');
    expectFaithful(analysis);
    expect(attempts(analysis, 'reorder')).toEqual(['a[0 .. 1] 1 unprofitable']);
    expect(attempts(analysis, 'nocost')).toEqual(['a[0 .. 1] 1 forced']);
    expect(analysis.frames[7].message).toContain('这一版试了 1 组，向量化了 1 组，代价模型算出反而多执行 1 条指令。其中 1 组并不划算。');
    expect(analysis.frames[8].message).toContain('比标量执行多 1 条：不划算的树也向量化了。');
  });

  it('describes a chain that passes through a vector instruction formed earlier', () => {
    // b[0 .. 1] is loaded as one vector; a[1] = … waits for the store to b[1], which reads that vector.
    const analysis = analyzeSlpProgram('// simd width=2\nint a[2];\nint b[2] = i;\nint c[2];\nc[0] = b[0] * 2;\nc[1] = b[1] * 2;\nb[1] = 5;\na[0] = b[1] + 1;\nprint(a[0]);');
    expectFaithful(analysis);
    expect(attempts(analysis, 'whole')).toEqual(['c[0 .. 1] -2 vectorized']);
    const path = { ids: [analysis.lowered.instructions[0], analysis.lowered.instructions[3], analysis.lowered.instructions[6]], joined: [0] };
    expect(pathText(analysis.lowered, path)).toBe('第 5 行读 b[0]（和第 6 行读 b[1] 已经合成同一条向量指令） → 第 7 行写 b[1]');
  });
});

describe('SLP vectorization: soundness', () => {
  it('never changes what a program computes, and saves exactly what the cost model predicts, on random programs', { timeout: 120_000 }, () => {
    let wrong = 0;
    let vectorized = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const source = randomSlpProgram(seed);
      const result = analyzeSlp(source);
      if (!result.ok) throw new Error(`seed ${seed}: ${result.issue.message}\n${source}`);
      const analysis = result.analysis;
      for (const version of CORRECT_SLP_VERSIONS) expect(analysis.runs[version].difference, `seed ${seed} ${version}`).toBeUndefined();
      for (const version of SLP_VERSIONS) {
        if (version === 'scalar') continue;
        const saved = analysis.runs.scalar.counts.total - analysis.runs[version].counts.total;
        expect(saved, `seed ${seed} ${version}`).toBe(analysis.plans[version].predicted);
        // Only the version that ignores the cost may vectorize a tree that does not pay.
        const forced = analysis.plans[version].attempts.some((attempt) => attempt.decision === 'forced');
        expect(forced, `seed ${seed} ${version}`).toBe(version === 'nocost' && forced);
      }
      expect(analysis.runs.reorder.counts.total, `seed ${seed}`).toBeLessThanOrEqual(analysis.runs.scalar.counts.total);
      if (analysis.runs.nomem.difference) wrong++;
      if (analysis.plans.reorder.trees.length) vectorized++;
    }
    // The wrong version is caught, and the generator gives the vectorizer real work.
    expect(wrong).toBeGreaterThan(20);
    expect(vectorized).toBeGreaterThan(300);
  });
});
