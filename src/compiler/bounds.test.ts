import { describe, expect, it } from 'vitest';
import { analyzeBounds, analyzeBoundsProgram, BOUNDS_LIMITS, RUN_KINDS, stopText, type BoundsAnalysis, type CheckInfo } from './bounds';
import { boundsPresets } from '../content/bounds';

const analyze = (code: string): BoundsAnalysis => {
  const result = analyzeBounds(code);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
};
const preset = (id: string) => analyze(boundsPresets.find((p) => p.id === id)!.code);
const issue = (code: string) => {
  const result = analyzeBounds(code);
  expect(result.ok, code).toBe(false);
  return result.ok ? '' : result.issue.message;
};
const verdicts = (checks: CheckInfo[]) => checks.map((c) => `${c.access.text} ${c.half} ${c.verdict.kind}`);
const chain = (a: BoundsAnalysis, loop: number, text: string, half: 'lower' | 'upper') => {
  const check = a.loops[loop - 1].checks.find((c) => c.access.text === text && c.half === half)!;
  const { verdict } = check;
  return verdict.kind === 'proved' ? verdict.chain : verdict.kind === 'split' ? verdict.condition : verdict.kind === 'kept' ? verdict.why : verdict.kind;
};

describe('presets', () => {
  it('three arrays of length n: every check is proved without knowing n', () => {
    const a = preset('bounds-basic');
    expect(a.loops[0].facts.map((f) => f.text)).toEqual(['a.length = n', 'b.length = n', 'c.length = n', 'i ≥ 0', 'i ≤ n - 1']);
    expect(a.loops[0].checks.every((c) => c.verdict.kind === 'proved')).toBe(true);
    expect(chain(a, 1, 'a[i]', 'upper')).toBe('i ≤ n - 1 ≤ a.length - 1');
    expect(chain(a, 1, 'c[i]', 'lower')).toBe('0 ≤ i');
    expect([a.runs.checked.checks, a.runs.proved.checks, a.runs.split.checks]).toEqual([72, 0, 0]);
    expect(a.same).toEqual({ checked: true, proved: true, split: true, unchecked: true });
  });

  it('a chain through the constant lengths', () => {
    const a = preset('bounds-chain');
    expect(chain(a, 1, 'b[i + 4]', 'upper')).toBe('i ≤ a.length - 1 ≤ 15 ≤ b.length - 5');
    expect(chain(a, 1, 'b[i + 4]', 'lower')).toBe('0 ≤ i ≤ i + 4');
    expect(a.runs.proved.checks).toBe(0);
  });

  it('reading backwards and counting down', () => {
    const a = preset('bounds-reverse');
    expect(chain(a, 1, 'a[a.length - 1 - i]', 'lower')).toBe('i ≤ n - 1 ≤ a.length - 1');
    expect(chain(a, 1, 'a[a.length - 1 - i]', 'upper')).toBe('0 ≤ i');
    expect(a.loops[1].facts.slice(-2).map((f) => f.text)).toEqual(['i ≤ n - 1', 'i ≥ 0']);
    expect(a.loops.every((l) => l.checks.every((c) => c.verdict.kind === 'proved'))).toBe(true);
    expect(a.runs.checked.memory.arrays.b).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  });

  it('the inner loop starts at the outer variable', () => {
    const a = preset('bounds-triangle');
    expect(a.loops[0].checks).toEqual([]);
    expect(chain(a, 2, 'm[j]', 'lower')).toBe('0 ≤ i ≤ j');
    expect(a.runs.checked.loops[1]).toMatchObject({ entries: 6, rounds: 21 });
    expect(a.runs.proved.checks).toBe(0);
  });

  it('an offset from an input is split, not proved', () => {
    const a = preset('bounds-offset');
    expect(verdicts(a.loops[0].checks)).toEqual([
      'b[i] lower proved',
      'b[i] upper proved',
      'a[i + k] lower split',
      'a[i + k] upper split',
      'a[i] lower proved',
      'a[i] upper proved',
    ]);
    expect(chain(a, 1, 'a[i + k]', 'upper')).toBe('i ≤ a.length - k - 1');
    expect(chain(a, 1, 'a[i + k]', 'lower')).toBe('i ≥ -k');
    expect(chain(a, 1, 'a[i]', 'upper')).toBe('i ≤ n - 1 ≤ a.length - 5 ≤ a.length - 1');
    expect(a.runs.proved.checks).toBe(24);
    expect(a.runs.split).toMatchObject({ checks: 0, computations: 2, main: 12 });
    // k = 5: the last round is outside the main part and stops at the same place.
    const b = analyze(boundsPresets.find((p) => p.id === 'bounds-offset')!.code.replace('k=2', 'k=5'));
    expect(stopText(b.runs.split.stop)).toBe('第 5 行 a[i + k] 越界：下标 16，长度 16（i = 11）');
    expect(b.runs.split.loops[0]).toMatchObject({ main: 11, pre: 0, post: 1, stoppedAfterMain: 11 });
    expect(b.same.split).toBe(true);
    const c = analyze(boundsPresets.find((p) => p.id === 'bounds-offset')!.code.replace('k=2', 'k=-1'));
    expect(stopText(c.runs.split.stop)).toBe('第 5 行 a[i + k] 越界：下标 -1，长度 16（i = 0）');
    expect(c.runs.split.loops[0]).toMatchObject({ main: 0, pre: 1, stoppedAfterMain: 0 });
  });

  it('one round too many writes into the next array when nothing checks', () => {
    const a = preset('bounds-off-by-one');
    expect(chain(a, 1, 'a[i]', 'upper')).toBe('i ≤ a.length - 1');
    expect(a.loops[0].checks[1].verdict).toMatchObject({ kind: 'split', why: '已知的不等式最多推出 i ≤ a.length，推不出 i ≤ a.length - 1' });
    expect(stopText(a.runs.checked.stop)).toBe('第 4 行 a[i] 越界：下标 8，长度 8（i = 8）');
    expect(a.runs.split.loops[0].stoppedAfterMain).toBe(8);
    expect(a.runs.unchecked.stop.kind).toBe('done');
    expect(a.runs.unchecked.memory.arrays.b[0]).toBe(80);
    expect(a.differences.unchecked).toBe('停在“正常结束”，每次都检查时停在“第 4 行 a[i] 越界：下标 8，长度 8（i = 8）”；b[0] 是 80，每次都检查时是 100');
  });

  it('reading past the end leaks the neighbour', () => {
    const a = preset('bounds-overread');
    expect(a.runs.checked.memory.arrays.out).toEqual([1, 2, 3, 4, 5, 6, 0, 0]);
    expect(a.runs.unchecked.memory.arrays.out).toEqual([1, 2, 3, 4, 5, 6, 7000, 7001]);
    expect(a.same.split).toBe(true);
  });

  it('indirect and multiplied indices are kept', () => {
    const a = preset('bounds-indirect');
    expect(a.loops[0].checks.filter((c) => c.verdict.kind === 'kept').map((c) => c.verdict)).toEqual([
      { kind: 'kept', why: '下标里有数组元素 idx[i]，它的值要到运行时才知道' },
      { kind: 'kept', why: '下标里有数组元素 idx[i]，它的值要到运行时才知道' },
    ]);
    expect(a.loops[2].checks.map((c) => c.verdict.kind)).toEqual(['kept', 'kept']);
    expect([a.runs.checked.checks, a.runs.proved.checks, a.runs.split.checks]).toEqual([68, 44, 44]);
  });

  it('every preset runs, and removing checks never changes the result', () => {
    for (const p of boundsPresets) {
      const a = analyze(p.code);
      expect(a.same.proved, p.id).toBe(true);
      expect(a.same.split, p.id).toBe(true);
      expect(a.frames.length, p.id).toBe(2 + 2 * a.program.loops.length);
    }
  });
});

describe('dialect', () => {
  it('reads // input and rejects bad ones', () => {
    expect(analyze('// input n=3 k=-2\nint a[n];\nfor (i = 0; i < n; i++) {\n  a[i] = k;\n}').runs.checked.memory.arrays.a).toEqual([-2, -2, -2]);
    expect(issue('// input n=3\n// input k=1\nint a[n];')).toBe('输入只能写一行 // input …。');
    expect(issue('// input n:3')).toBe('输入写成 // input n=12 k=3，看不懂「n:3」。');
    expect(issue('// input for=3')).toBe('for 是关键字，不能当名字。');
    expect(issue('// input n=3 n=4')).toBe('n 写了两次。');
    expect(issue('// input n=2000')).toBe('输入的值要在 -1024–1024 之间。');
    expect(issue('// input a=1 b=2 c=3 d=4 e=5')).toBe('输入最多 4 个。');
  });

  it('rejects what it cannot analyze', () => {
    const loop = (body: string) => `int a[4];\nint s = 0;\nfor (i = 0; i < 4; i++) {\n  ${body}\n}`;
    expect(issue('for (i = 0; i < 4; i++) {\n}\nint a[4];')).toBe('声明要写在所有循环前面。');
    expect(issue('int a[4];\na[0] = 1;')).toBe('这里应该是声明（int …）或循环（for …）；顶层不能直接写赋值。');
    expect(issue(loop('b[i] = 1;'))).toBe('b 还没有声明。');
    expect(issue(loop('a = 1;'))).toBe('a 是数组，要写成 a[下标] = …;');
    expect(issue(loop('s[i] = 1;'))).toBe('s 是标量，不能写下标。');
    expect(issue(loop('i = 1;'))).toBe('循环变量 i 只能由 for 改变。');
    expect(issue(loop('a[i] += 1;'))).toBe('给数组元素赋值只能用 =。');
    expect(issue(loop('a[i] = s % i;'))).toBe('% 右边只能是正整数。');
    expect(issue(loop('int t = 0;'))).toBe('循环里不能再声明变量。');
    expect(issue(loop('a[i] = 10000;'))).toBe('整数不能超过 9999。');
    expect(issue(loop('a[i] = 3x;'))).toBe('数字后面不能紧跟字母。');
    expect(issue(loop(`s = ${Array.from({ length: 21 }, () => '1').join(' + ')};`))).toBe('一个表达式最多 40 个数字、名字和运算符。');
    expect(issue('int a[4];\nfor (i = 0; i > 4; i++) {\n}')).toBe('i++ 的循环要用 < 或 <= 判断。');
    expect(issue('int a[4];\nfor (i = 3; i < 0; i--) {\n}')).toBe('i-- 的循环要用 > 或 >= 判断。');
    expect(issue('int a[4];\nfor (i = 0; i < 4; i += 2) {\n}')).toBe('循环变量每轮只能 ++ 或 --。');
    expect(issue('int a[4];\nint s = 1;\nfor (i = 0; i < s; i++) {\n}')).toBe(
      '循环的起点和终点只能是整数，或输入、外层循环变量、a.length 加减一个整数。',
    );
    expect(issue('int a[4];\nfor (i = 0; i < 4; i++) {\n  for (i = 0; i < 4; i++) {\n  }\n}')).toBe('i 已经声明过了，循环变量要换个名字。');
    expect(issue('int a[4];\nint b[a.length];')).toBe('数组长度要写整数或输入，例如 int a[16]; 或 int b[n + 1];');
    expect(issue('int a[4] = s;')).toBe('s 还没有声明。');
    expect(issue('int a[4];\nint s = a[0];')).toBe('标量的初值只能用输入、整数和 + - * %。');
    expect(issue('int a[4];\nint a[2];')).toBe('a 已经声明过了。');
    const deep = 'int a[4];\nfor (i = 0; i < 2; i++) {\nfor (j = 0; j < 2; j++) {\nfor (k = 0; k < 2; k++) {\nfor (l = 0; l < 2; l++) {\n}\n}\n}\n}';
    expect(issue(deep)).toBe('循环最多套 3 层。');
    expect(issue(Array.from({ length: 9 }, () => 'for (i = 0; i < 2; i++) {\n}').join('\n'))).toBe('循环最多 8 个。');
    expect(issue(loop(Array.from({ length: 11 }, () => 's += 1;').join('\n')))).toBe('一个循环最多 10 条语句（内层循环算一条）。');
    expect(issue(Array.from({ length: 7 }, (_, k) => `int a${k}[1];`).join('\n'))).toBe('数组最多 6 个。');
  });

  it('stops at run time the same way in every approach', () => {
    const negative = analyze('// input n=-1\nint a[n];\nfor (i = 0; i < 4; i++) {\n  a[i] = 1;\n}');
    expect(stopText(negative.runs.checked.stop)).toBe('第 2 行 a 的长度是 -1，不在 0–1024 之间');
    expect(negative.same).toEqual({ checked: true, proved: true, split: true, unchecked: true });
    const cells = analyze('int a[1024];\nint b[1024];\nint c[1024];\nint d[1024];\nint e[1];');
    expect(stopText(cells.runs.checked.stop)).toBe('第 5 行声明以后数组一共 4097 个元素，超过了 4096');
    const empty = analyze('int a[0];\nfor (i = 0; i < 2; i++) {\n  a[i] = 1;\n}');
    expect(stopText(empty.runs.checked.stop)).toBe('第 3 行 a[i] 越界：下标 0，数组一个元素也没有（i = 0）');
    const long = analyze('int s = 0;\nfor (i = 0; i < 9999; i++) {\n  for (j = 0; j < 9999; j++) {\n  }\n}');
    expect(long.runs.checked.stop.kind).toBe('limit');
    expect(long.runs.checked.steps).toBe(BOUNDS_LIMITS.steps + 1);
    expect(RUN_KINDS.every((kind) => long.same[kind])).toBe(true);
  });

  it('wraps like 32-bit int', () => {
    const a = analyze('int s = 1;\nfor (i = 0; i < 4; i++) {\n  s *= 9999;\n}');
    expect(a.runs.checked.memory.scalars.s).toBe(Math.imul(Math.imul(9999 * 9999, 9999), 9999));
  });

  it('evaluates the target index, then the value, then checks the target', () => {
    const a = analyze('int a[4] = i;\nint b[2];\nfor (i = 0; i < 4; i++) {\n  b[i] = a[i + 1];\n}');
    // i = 2: b[2] would be out of range, but a[3] is read first; i = 3 then fails on a[4] before b[3].
    expect(stopText(a.runs.checked.stop)).toBe('第 4 行 b[i] 越界：下标 2，长度 2（i = 2）');
    const b = analyze('int a[4] = i;\nint b[8];\nfor (i = 0; i < 8; i++) {\n  b[i] = a[i];\n}');
    expect(stopText(b.runs.checked.stop)).toBe('第 4 行 a[i] 越界：下标 4，长度 4（i = 4）');
  });

  it('crashes without checks when the index leaves the whole block', () => {
    const a = analyze('int a[4];\nfor (i = 0; i < 4; i++) {\n  a[i - 2] = 1;\n}');
    expect(stopText(a.runs.unchecked.stop)).toBe('第 3 行 a[i - 2] 访问第 -2 格，越出了整块内存（共 4 格），程序崩溃（i = 0）');
    expect(stopText(a.runs.checked.stop)).toBe('第 3 行 a[i - 2] 越界：下标 -2，长度 4（i = 0）');
  });

  it('finds contradictory loop headers and constant indices', () => {
    const a = analyze('// input n=4\nint a[n];\nfor (i = 0; i < n; i++) {\n  for (j = i + 1; j < i; j++) {\n    a[j + 100] = 1;\n  }\n}');
    expect(a.loops[1].infeasible).toBe(true);
    expect(a.loops[1].checks.map((c) => c.verdict.kind)).toEqual(['unreachable', 'unreachable']);
    const b = analyze('int a[4];\nfor (i = 0; i < 2; i++) {\n  a[3] = a[-1];\n}');
    expect(b.loops[0].checks.map((c) => `${c.access.text} ${c.half} ${c.verdict.kind}`)).toEqual([
      'a[3] lower proved',
      'a[3] upper proved',
      'a[-1] lower kept',
      'a[-1] upper proved',
    ]);
    expect(chain(b, 1, 'a[-1]', 'lower')).toBe('0 ≤ -1 不成立：这个检查每次都会失败');
    const c = analyze('// input k=2\nint a[4];\nfor (i = 0; i < 2; i++) {\n  a[k] = 1;\n  a[i + i] = 2;\n}');
    expect(chain(c, 1, 'a[k]', 'upper')).toBe('k + 1 ≤ a.length');
    expect(chain(c, 1, 'a[i + i]', 'upper')).toBe(
      '要证明的式子里同时有 i、a.length，写不成“x ≤ y + 常数”的样子；循环变量 i 前面的系数是 2，拆分循环只处理 ±1',
    );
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

const plus = (name: string, c: number) => (c === 0 ? name : c > 0 ? `${name} + ${c}` : `${name} - ${-c}`);

function randomProgram(seed: number): string {
  const r = random(seed);
  const inputs = ['n', 'k', 'm'].slice(0, r.int(0, 3));
  const lines: string[] = [];
  if (inputs.length) lines.push(`// input ${inputs.map((name) => `${name}=${r.int(-1, 12)}`).join(' ')}`);
  const arrays = ['a', 'b', 'c', 'd'].slice(0, r.int(1, 4));
  for (const name of arrays) {
    const length = inputs.length && r.chance(0.5) ? plus(r.pick(inputs), r.int(-1, 3)) : String(r.int(1, 14));
    lines.push(`int ${name}[${length}] = ${r.pick(['i', 'i * 3 + 1', 'i % 4', '7 - i', '2', 'i % 3 - 1'])};`);
  }
  const scalars = ['s', 't'].slice(0, r.int(0, 2));
  for (const name of scalars) lines.push(`int ${name} = ${r.int(0, 3)};`);
  const loopVars = ['i', 'j', 'l'];
  let loops = 0;
  const loop = (depth: number, outer: string[], indent: string) => {
    loops++;
    const v = loopVars[depth - 1];
    // Mostly a low start and a high end, sometimes the other way round (an empty or contradictory loop).
    const low = (): string => {
      const choice = r.int(0, 2);
      if (choice === 1 && outer.length) return plus(r.pick(outer), r.int(-1, 1));
      if (choice === 2 && inputs.length) return plus(r.pick(inputs), r.int(-6, -2));
      return String(r.int(-1, 2));
    };
    const high = (): string => {
      const choice = r.int(0, 3);
      if (choice === 1 && inputs.length) return plus(r.pick(inputs), r.int(-1, 1));
      if (choice === 2 && outer.length) return plus(r.pick(outer), r.int(1, 3));
      if (choice === 3) return plus(`${r.pick(arrays)}.length`, r.int(-2, 0));
      return String(r.int(3, 12));
    };
    const [from, to] = r.chance(0.1) ? [high, low] : [low, high];
    if (r.chance(0.7)) lines.push(`${indent}for (${v} = ${from()}; ${v} ${r.pick(['<', '<=', '<'])} ${to()}; ${v}++) {`);
    else lines.push(`${indent}for (${v} = ${to()}; ${v} ${r.pick(['>', '>=', '>='])} ${from()}; ${v}--) {`);
    const scope = [...outer, v];
    const index = (): string => {
      const choice = r.int(0, 9);
      const name = r.pick(scope);
      if (choice <= 3) return plus(name, r.int(-2, 2));
      if (choice === 4 && inputs.length) return `${name} + ${r.pick(inputs)}`;
      if (choice === 5) return `${r.pick(arrays)}.length - 1 - ${name}`;
      if (choice === 6 && scope.length > 1) return `${scope[0]} + ${scope[scope.length - 1]} - ${r.int(0, 3)}`;
      if (choice === 7) return `${r.pick(arrays)}[${name}] % 4`;
      if (choice === 8) return r.chance(0.5) ? `${name} * 2` : `${name} + ${name}`;
      if (choice === 9 && scalars.length) return `${r.pick(scalars)} % 4`;
      return String(r.int(-1, 5));
    };
    const leaf = () => (r.chance(0.5) ? `${r.pick(arrays)}[${index()}]` : r.chance(0.5) ? r.pick(scope) : String(r.int(0, 9)));
    const expr = (depth: number): string => (depth > 0 && r.chance(0.5) ? `${expr(depth - 1)} ${r.pick(['+', '-', '*'])} ${expr(depth - 1)}` : leaf());
    for (let n = r.int(1, 3); n > 0; n--) {
      if (depth < 3 && loops < 8 && r.chance(0.3)) loop(depth + 1, scope, `${indent}  `);
      else if (scalars.length && r.chance(0.3)) lines.push(`${indent}  ${r.pick(scalars)} ${r.pick(['=', '+=', '-='])} ${expr(1)};`);
      else lines.push(`${indent}  ${r.pick(arrays)}[${index()}] = ${expr(1)};`);
    }
    lines.push(`${indent}}`);
  };
  for (let k = r.int(1, 2); k > 0 && loops < 8; k--) loop(1, [], '');
  return lines.join('\n');
}

describe('random programs', () => {
  it('removing proved checks, and splitting loops, never changes where or how a program stops', () => {
    const stats = { programs: 0, rejected: 0, proved: 0, unreachable: 0, split: 0, kept: 0, errors: 0, mainThenError: 0, splitMain: 0, uncheckedWrong: 0, crashes: 0 };
    for (let seed = 1; stats.programs < 600; seed++) {
      const code = randomProgram(seed);
      const result = analyzeBounds(code);
      if (!result.ok) {
        stats.rejected++;
        continue;
      }
      const a = result.analysis;
      stats.programs++;
      // run() throws if an access outside its array runs without a check in these two approaches.
      expect(a.same.proved, code).toBe(true);
      expect(a.same.split, code).toBe(true);
      expect(a.runs.proved.checks, code).toBeLessThanOrEqual(a.runs.checked.checks);
      expect(a.runs.split.checks, code).toBeLessThanOrEqual(a.runs.proved.checks);
      for (const info of a.loops)
        for (const check of info.checks) stats[check.verdict.kind]++;
      if (a.runs.checked.stop.kind === 'error') stats.errors++;
      if (a.runs.split.loops.some((l) => (l.stoppedAfterMain ?? 0) > 0)) stats.mainThenError++;
      if (a.runs.split.main > 0) stats.splitMain++;
      if (!a.same.unchecked) stats.uncheckedWrong++;
      if (a.runs.unchecked.stop.kind === 'crash') stats.crashes++;
    }
    // The generator has to reach every case for the check to mean something. (seeds up to 600 kept
    // programs, none rejected: 3604 checks proved, 1688 in loops whose headers contradict each other, 2058 split, 1838 kept;
    // 505 programs stop at an out-of-range access, 95 finish; 148 split runs skip checks in a main part,
    // 64 of them then stop in a checked round after it; without checks 415 programs crash)
    expect(stats.rejected).toBe(0);
    expect(stats.proved).toBeGreaterThan(1500);
    expect(stats.unreachable).toBeGreaterThan(500);
    expect(stats.split).toBeGreaterThan(1000);
    expect(stats.kept).toBeGreaterThan(800);
    expect(stats.errors).toBeGreaterThan(200);
    expect(stats.programs - stats.errors).toBeGreaterThan(50);
    expect(stats.splitMain).toBeGreaterThan(70);
    expect(stats.mainThenError).toBeGreaterThan(30);
    expect(stats.uncheckedWrong).toBeGreaterThan(200);
    expect(stats.crashes).toBeGreaterThan(150);
  });

  it('analyzes a program at the size limits quickly', () => {
    const body = (v: string) =>
      Array.from({ length: 9 }, (_, k) => `a${k % 4}[${v} + k] = a${(k + 1) % 4}[a${(k + 2) % 4}.length - 1 - ${v}] + a${k % 4}[${v}] * 3;`).join('\n');
    const code = `// input n=1000 k=3 m=2 q=1\nint a0[n + 3] = i;\nint a1[n + 3] = i * 2;\nint a2[n + 3] = 3;\nint a3[n + 3] = i % 7;\nint s = 0;\nint t = 1;\n${Array.from(
      { length: 8 },
      () => `for (i = 0; i < n; i++) {\n${body('i')}\n}`,
    ).join('\n')}`;
    const started = performance.now();
    const a = analyzeBoundsProgram(code);
    expect(a.runs.checked.stop.kind).toBe('limit');
    expect(a.same.split).toBe(true);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
