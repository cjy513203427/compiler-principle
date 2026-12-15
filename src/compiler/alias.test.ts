import { describe, expect, it } from 'vitest';
import { aliasPresets } from '../content/alias';
import {
  AL_CORRECT, AL_VERSIONS, analyzeAlias, analyzeAliasProgram, constraintText, counts, fateText, insText, reachedMask, setText, staleText,
  type AliasAnalysis, type AlVersion,
} from './alias';
import { checkPointers, parsePointers, runReference } from './pointerlang';
import { randomPointerProgram } from './pointerlang.random';

const source = (id: string) => aliasPresets.find((item) => item.id === id)!.code;
const preset = (id: string) => analyzeAliasProgram(source(id));
const code = (analysis: AliasAnalysis, version: AlVersion, unit = 'main') => {
  const own = analysis.compiled[version].units.find((item) => item.name === unit)!;
  return own.code.filter(counts).map((ins) => insText(analysis.program, own, ins));
};
const sets = (analysis: AliasAnalysis, kind: 'steens' | 'andersen') =>
  Object.fromEntries(analysis.pointers.map((node) => [analysis.nodes[node].name, setText(analysis.program.globals, analysis.sets[kind][node])]));
/** What one version does with the access `text` on `line`. */
const fate = (analysis: AliasAnalysis, version: AlVersion, line: number, text: string, write = false) => {
  const site = analysis.sites.find((item) => item.line === line && item.text === text && item.write === write)!;
  return fateText(analysis.program, site, analysis.compiled[version].fates[site.id]);
};
const reads = ({ runs }: AliasAnalysis) => AL_VERSIONS.map((version) => runs[version].reads);
const writes = ({ runs }: AliasAnalysis) => AL_VERSIONS.map((version) => runs[version].writes);
const issue = (text: string) => {
  const result = analyzeAlias(text);
  expect(result.ok, text).toBe(false);
  return result.ok ? '' : result.issue.message;
};
const main = (body: string) => `int main() {\n${body}\nreturn 0;\n}`;

describe('alias analysis', () => {
  it('runs every preset the same way in all correct versions', () => {
    const rows = aliasPresets.map(({ id, code: text }) => {
      const analysis = analyzeAliasProgram(text);
      expect(AL_CORRECT.map((version) => analysis.verdicts[version])).toEqual(AL_CORRECT.map(() => 'same'));
      return [id, reads(analysis), writes(analysis), analysis.reference.output, analysis.runs.noalias.output];
    });
    expect(rows).toEqual([
      ['al-ladder', [11, 7, 5, 4, 0, 2], [6, 5, 3, 3, 0, 0], [10, 20, 30, 30, 50], [10, 15, 2, 30, 3]],
      ['al-add2', [8, 8, 8, 8, 8, 6], [4, 4, 4, 4, 4, 2], [11, 16], [11, 12]],
      ['al-loop', [26, 26, 16, 16, 16, 16], [12, 12, 12, 12, 12, 12], [20, 120], [20, 120]],
      ['al-overlap', [26, 26, 26, 26, 26, 16], [12, 12, 12, 12, 12, 12], [600, 36000], [600, 1200]],
      ['al-order', [2, 2, 2, 2, 0, 1], [1, 1, 1, 1, 0, 0], [5, 7], [1, 7]],
      ['al-double', [8, 5, 5, 3, 0, 1], [4, 4, 4, 3, 1, 1], [30, 20, 50], [10, 2, 50]],
      ['al-null', [3, 3, 3, 3, 3, 1], [6, 6, 6, 6, 6, 6], [1, 2, 3], [0, 0, 0]],
      ['al-call', [19, 12, 11, 11, 11, 12], [8, 8, 8, 8, 8, 8], [6, 4], [6, 4]],
    ]);
  });

  it('merges sets for Steensgaard and only includes them for Andersen', () => {
    const analysis = preset('al-ladder');
    expect(sets(analysis, 'steens')).toEqual({ p: '{x, y}', q: '{x, y}', r: '{z}', 'main.t': '{x, y}' });
    expect(sets(analysis, 'andersen')).toEqual({ p: '{x}', q: '{y}', r: '{z}', 'main.t': '{x, y}' });
    expect(fate(analysis, 'taken', 18, 'z')).toBe('要读：第 14 行可能改过它');
    expect(fate(analysis, 'steens', 18, 'z')).toBe('不用读：值和第 14 行的一样');
    expect(fate(analysis, 'andersen', 21, '*p')).toBe('只可能是 x，直接访问它；要读：第 20 行可能改过它');
    expect(fate(analysis, 'flow', 21, '*p')).toBe('只可能是 x，直接访问它；不用读：值和第 15 行的一样');
  });

  it('collects assignments through pointers and repeats until nothing grows', () => {
    const analysis = preset('al-double');
    expect(analysis.constraints.map((item) => constraintText(analysis.program, analysis.nodes, item))).toEqual([
      'p = &x', 'q = &x', '*aim.where = aim.to', 'aim.where = &p', 'aim.to = &y',
    ]);
    expect(analysis.rounds).toHaveLength(2);
    expect(sets(analysis, 'andersen')).toEqual({ p: '{x, y}', q: '{x}', 'aim.where': '{p}', 'aim.to': '{y}' });
    expect(sets(analysis, 'steens').q).toBe('{x, y}');
    const load = analyzeAliasProgram(`int x = 1;\nint *p = &x;\nint **pp = &p;\n${main('int *r = *pp;\nprint(*r);')}`);
    expect(load.constraints.map((item) => constraintText(load.program, load.nodes, item))).toContain('main.r = *pp');
    expect(sets(load, 'andersen')['main.r']).toBe('{x}');
  });

  it('shares one body between two calls, until one of the calls is gone', () => {
    const both = preset('al-add2');
    expect(sets(both, 'andersen')).toEqual({ 'add2.p': '{a, b}', 'add2.q': '{b}' });
    expect(code(both, 'flow', 'add2')).toEqual(['t1 = *p', 't2 = b', 't3 = t1 + t2', '*p = t3', 't5 = b', 't6 = t3 + t5', '*p = t6', 'return']);
    const one = analyzeAliasProgram(source('al-add2').replace('  add2(&b, &b);\n  print(b);\n', ''));
    expect([reads(one).slice(0, 5), writes(one).slice(0, 5)]).toEqual([[4, 4, 3, 3, 3], [2, 2, 1, 1, 1]]);
  });

  it('moves a load out of a loop only when no store in the loop can reach it', () => {
    expect(fate(preset('al-loop'), 'steens', 8, '*k')).toBe('提到循环外面读一次');
    const overlap = preset('al-overlap');
    expect(fate(overlap, 'flow', 7, '*k')).toBe('要读：第 7 行可能改过它');
    expect(staleText(overlap.program, overlap.sites, overlap.runs.noalias.firstStale!)).toBe('第 7 行的 *k 用了 30，内存里应该是 900');
    expect(overlap.runs.noalias.stale).toBe(3);
  });

  it('never moves a load that may fail in front of its own null test', () => {
    const text = (start: string) => `int x = 7;\nint *p = ${start};\n${main('int i = 0;\nint s = 0;\nwhile (i < 3) {\nif (p != null) {\ns = s + *p;\n}\ni = i + 1;\n}\nprint(s);')}`;
    const empty = analyzeAliasProgram(text('null'));
    expect([empty.reference.output, empty.reference.error]).toEqual([[0], undefined]);
    for (const version of AL_CORRECT) {
      expect(empty.verdicts[version]).toBe('same');
      expect(fate(empty, version, 8, '*p')).not.toContain('提到循环外面');
    }
    // Without null in the set the load cannot fail, so reading it early is safe.
    const full = analyzeAliasProgram(text('&x'));
    expect(fate(full, 'taken', 8, '*p')).toBe('要读');
    expect(fate(full, 'andersen', 8, '*p')).toBe('只可能是 x，直接访问它；提到循环外面读一次');
  });

  it('keeps a useless store when the pointer may be null', () => {
    const analysis = preset('al-null');
    expect(fate(analysis, 'flow', 13, '*p', true)).toBe('照写：没有人从内存里读它，可指针可能是 null，删掉会漏报错误');
    for (const version of AL_VERSIONS) expect(analysis.runs[version].error).toEqual({ line: 13, message: '空指针：写入时指针是 null。' });
  });

  it('replaces a set only when the store surely hits that one pointer', () => {
    const text = (body: string) => `int x = 1;\nint y = 2;\nint *p = &x;\nint *q = &x;\n${main(`${body}\n*pp = &y;\n*p = 9;\nprint(x);\nprint(y);`)}`;
    const site = (analysis: AliasAnalysis) => setText(analysis.program.globals, analysis.facts.flow.sites[analysis.sites.find((item) => item.text === '*p')!.id]);
    const strong = analyzeAliasProgram(text('int **pp = &p;'));
    expect([site(strong), strong.runs.flow.output]).toEqual(['{y}', [1, 9]]);
    const weak = analyzeAliasProgram(text('int **pp = &p;\nif (x == 1) {\npp = &q;\n}'));
    expect([site(weak), weak.runs.flow.output, weak.verdicts.flow]).toEqual(['{x, y}', [9, 2], 'same']);
  });

  it('adds up what a call may write and read, callees included', () => {
    const { program, facts } = analyzeAliasProgram(
      `int a = 1;\nint b = 2;\nint c = 3;\nint *p = &a;\nvoid inner() { *p = b; }\nvoid outer(int n) { if (n > 0) { outer(n - 1); } inner(); }\n${main('outer(2);\nprint(c);\nprint(a);')}`,
    );
    const of = (version: AlVersion, name: string) => {
      const fn = program.functions.find((item) => item.name === name)!.id;
      return [setText(program.globals, facts[version].writes[fn]), setText(program.globals, facts[version].reads[fn])];
    };
    expect(of('andersen', 'inner')).toEqual(['{a}', '{b, p}']);
    expect(of('andersen', 'outer')).toEqual(['{a}', '{b, p}']);
    expect(of('none', 'outer')).toEqual(['{a, b, c, p}', '{a, b, c, p}']);
  });

  it('counts a stale value even when the output happens to match', () => {
    const analysis = analyzeAliasProgram(`int a = 5;\nvoid same(int *p, int *q) {\nint old = *p;\n*q = 6;\nif (*p > old - 1) {\nprint(1);\n}\n}\n${main('same(&a, &a);')}`);
    expect(analysis.runs.noalias).toMatchObject({ output: [1], stale: 1 });
    expect(analysis.verdicts.noalias).toBe('lucky');
  });

  it('agrees with the reference run on random programs, and no set misses a variable', { timeout: 60_000 }, () => {
    let compared = 0;
    let stopped = 0;
    let wrong = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const analysis = analyzeAliasProgram(randomPointerProgram(seed));
      if (analysis.reference.limit) continue;
      compared++;
      if (analysis.reference.error) stopped++;
      if (analysis.verdicts.noalias !== 'same') wrong++;
      for (const version of AL_CORRECT) {
        expect(analysis.verdicts[version], `seed ${seed}, ${version}`).toBe('same');
        expect(analysis.runs[version].stale, `seed ${seed}, ${version}`).toBe(0);
      }
      const { none, taken, steens, andersen, flow } = analysis.facts;
      for (const site of analysis.sites) {
        const chain = [reachedMask(analysis, site), ...[flow, andersen, steens, taken, none].map((facts) => facts.sites[site.id])];
        for (let level = 1; level < chain.length; level++) expect(chain[level - 1] & ~chain[level], `seed ${seed}, line ${site.line}, level ${level}`).toBe(0);
      }
      // The rounds on the page leave out helper values, yet end at the same sets.
      const last = analysis.rounds.at(-1) ?? [];
      for (const node of analysis.pointers) expect(last[node] ?? 0, `seed ${seed}`).toBe(analysis.sets.andersen[node]);
    }
    expect(compared).toBeGreaterThan(380);
    expect(stopped).toBeGreaterThan(20);
    expect(wrong).toBeGreaterThan(100);
  });

  it('keeps the variables each dereference reached in the reference run', () => {
    const text = source('al-overlap');
    const { reached, output } = runReference(checkPointers(parsePointers(text), text));
    expect(output).toEqual([600, 36000]);
    expect([...reached.values()].map((globals) => [...globals].sort())).toContainEqual([0, 1]);
  });

  it('explains what this small language leaves out', () => {
    expect(issue(main('int x = 1;\nint *p = &x;'))).toBe('x 是局部变量：本页只能取全局变量的地址，这样就没有指向已经消失的变量的指针。');
    expect(issue(`int a[3];\n${main('print(a);')}`)).toBe('a 是数组：要写清楚是哪个元素，例如 a[0]。');
    expect(issue(`int x = 1;\nint *p = &x;\n${main('p = p + 1;')}`)).toBe('本页没有指针加减，指针只能用 == 和 != 比较。');
    expect(issue(`int x = 1;\nint *p = &x;\n${main('print(p[0]);')}`)).toBe('p 是指针：本页没有指针加减，下标只能用在数组名后面。');
    expect(issue(`int x = 1;\nint *p = x;\n${main('print(1);')}`)).toBe('全局变量的初值只能是整数、null 或一个固定的地址，例如 &x、&a[2]。');
    expect(issue(`int a[3];\nint *p = &a[3];\n${main('print(*p);')}`)).toBe('下标 3 超出数组 a 的范围 0–2。');
    expect(issue(`int x = 1;\n${main('print(*x);')}`)).toBe('* 后面要写指针，这里是 int。');
    expect(issue('int x = 1;')).toBe('程序需要一个 int main()，从它开始执行。');
    expect(issue(`int ***p = null;\n${main('print(1);')}`)).toBe('本页最多写两个星号：int、int * 和 int **。');
    expect(issue(' '.repeat(2001))).toBe('教学程序最多 2000 个字符，请缩小示例。');
  });

  it('gives up on a program that runs too long and does not judge it', () => {
    const analysis = analyzeAliasProgram(main('int i = 0;\nwhile (i < 1) {\ni = i * 2;\n}'));
    expect(analysis.reference.limit).toContain('执行的步数超过');
    expect(AL_VERSIONS.map((version) => analysis.verdicts[version])).toEqual(AL_VERSIONS.map(() => 'limit'));
    expect(analysis.frames).toHaveLength(11);
  });
});
