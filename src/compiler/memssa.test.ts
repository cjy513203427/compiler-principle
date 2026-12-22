import { describe, expect, it } from 'vitest';
import { memssaPresets } from '../content/memssa';
import { analyzeAliasProgram, counts, insText } from './alias';
import {
  MS_CORRECT, MS_VERSIONS, accessText, analyzeMemssa, analyzeMemssaProgram, msFateText, useText,
  type MemssaAnalysis, type MsVersion,
} from './memssa';
import { randomPointerProgram } from './pointerlang.random';

const source = (id: string) => memssaPresets.find((item) => item.id === id)!.code;
const preset = (id: string) => analyzeMemssaProgram(source(id));
const unitOf = (analysis: MemssaAnalysis, name = 'main') => analysis.units.findIndex((unit) => unit.name === name);
/** The function as a listing with its versions, one line per instruction or φ that touches memory. */
const listing = (analysis: MemssaAnalysis, name = 'main') => {
  const fn = unitOf(analysis, name);
  const [unit, graph] = [analysis.units[fn], analysis.graphs[fn]];
  return unit.code.flatMap((ins, pc) => {
    const phi = graph.accesses.find((access) => access.kind === 'phi' && access.pc === pc);
    const use = graph.uses.find((item) => item.pc === pc);
    const def = graph.at.get(pc);
    return [
      ...(phi ? [accessText(phi)] : []),
      ...(def !== undefined ? [`${insText(analysis.program, unit, ins)} ; ${accessText(graph.accesses[def])}`] : []),
      ...(use ? [`${insText(analysis.program, unit, ins)} ; ${useText(use.access)}`] : []),
    ];
  });
};
/** What each rule answers for the reads on a line: version, walk, phi, oneEdge. */
const answers = (analysis: MemssaAnalysis, line: number, text: string) => {
  const query = analysis.queries.find((item) => analysis.sites[item.site].line === line && analysis.sites[item.site].text === text)!;
  return [query.walks.version, query.walks.walk, query.walks.phi, query.walks.oneEdge].map((walk) => walk.result);
};
const fate = (analysis: MemssaAnalysis, version: MsVersion, line: number, text: string, write = false) => {
  const site = analysis.sites.find((item) => item.line === line && item.text === text && item.write === write)!;
  return msFateText(site, analysis.compiled[version].fates[site.id]);
};
const code = (analysis: MemssaAnalysis, version: MsVersion, name = 'main') => {
  const own = analysis.compiled[version].units.find((unit) => unit.name === name)!;
  return own.code.filter(counts).map((ins) => insText(analysis.program, own, ins));
};
const reads = ({ runs }: MemssaAnalysis) => MS_VERSIONS.map((version) => runs[version].reads);
const writes = ({ runs }: MemssaAnalysis) => MS_VERSIONS.map((version) => runs[version].writes);

describe('Memory SSA', () => {
  it('runs every preset the same way in all correct versions, and never finds a version that is too old', () => {
    const rows = memssaPresets.map(({ id, code: text }) => {
      const analysis = analyzeMemssaProgram(text);
      expect(MS_CORRECT.map((version) => analysis.verdicts[version])).toEqual(MS_CORRECT.map(() => 'same'));
      const { version, walk, phi, oneEdge } = analysis.audit.late;
      expect([version, walk, phi]).toEqual([0, 0, 0]);
      expect(analysis.audit.reads).toBe(analysis.runs.plain.reads);
      return [id, reads(analysis), writes(analysis), analysis.reference.output, analysis.runs.oneEdge.output, oneEdge];
    });
    expect(rows).toEqual([
      ['ms-ladder', [17, 10, 9, 5, 5, 1], [5, 5, 5, 5, 4, 5], [5, 5, 8, 6], [5, 5, 5, 6], 3],
      ['ms-branch', [5, 5, 5, 3, 3, 2], [3, 3, 3, 3, 3, 3], [7, 8, 3], [7, 7, 3], 1],
      ['ms-nested', [31, 30, 30, 16, 16, 16], [12, 12, 12, 12, 12, 12], [31, 34, 3], [31, 34, 3], 10],
      ['ms-overlap', [19, 19, 19, 19, 19, 13], [8, 8, 8, 8, 8, 8], [8, 16, 96], [8, 16, 24], 2],
      ['ms-call', [19, 19, 19, 15, 15, 11], [8, 8, 8, 8, 8, 8], [22, 4], [0, 4], 5],
      ['ms-dead', [4, 3, 3, 2, 2, 2], [4, 4, 4, 4, 2, 4], [4, 5], [4, 5], 1],
      ['ms-null', [3, 3, 3, 3, 3, 3], [6, 6, 6, 6, 6, 6], [1, 2, 3], [1, 2, 3], 0],
      ['ms-long', [13, 3, 1, 1, 1, 1], [8, 8, 8, 8, 0, 8], [9, 16, 9], [9, 16, 9], 0],
    ]);
  });

  it('numbers all of memory as one variable, with a φ where versions meet', () => {
    expect(listing(preset('ms-ladder'))).toEqual([
      'x = 5 ; 1 = MemoryDef(0)',
      'y = 6 ; 2 = MemoryDef(1)',
      't1 = x ; MemoryUse(2)',
      't2 = x ; MemoryUse(2)',
      '3 = MemoryPhi(2, 4)',
      't3 = limit ; MemoryUse(3)',
      't5 = p ; MemoryUse(3)',
      't6 = p ; MemoryUse(3)',
      't7 = *t6 ; MemoryUse(3)',
      '*t5 = t8 ; 4 = MemoryDef(3)',
      't10 = x ; MemoryUse(3)',
      't11 = y ; MemoryUse(3)',
    ]);
  });

  it('treats a call as a write, a read or neither', () => {
    const analysis = preset('ms-call');
    expect(listing(analysis).filter((line) => line.includes('call'))).toEqual(['t4 = call bonus(i) ; MemoryUse(1)', 'call note() ; 3 = MemoryDef(2)']);
    // A callee's return is a read: its caller may look at anything it wrote.
    expect(listing(analysis, 'note').at(-1)).toBe('return ; MemoryUse(1)');
    const pure = analyzeMemssaProgram('int x = 1;\nint twice(int n) {\n  return n + n;\n}\nint main() {\n  print(twice(x));\n  print(x);\n  return 0;\n}');
    expect(listing(pure)).toEqual(['t1 = x ; MemoryUse(0)', 't3 = x ; MemoryUse(0)']);
    expect(fate(pure, 'version', 7, 'x')).toBe('不用读：值和第 6 行的一样');
    // One variable needs one φ here; numbering total and count apart needs two.
    expect(analysis.splits[unitOf(analysis)]).toEqual({ defs: 2, phis: 2, widest: 1 });
    expect(analysis.graphs[unitOf(analysis)].accesses.filter((access) => access.kind === 'phi')).toHaveLength(1);
  });

  it('counts one version per possible target when variables are numbered apart', () => {
    const analysis = analyzeMemssaProgram('int x = 1;\nint y = 2;\nint z = 3;\nint *p = &x;\nint main() {\n  if (x == 2) {\n    p = &y;\n  }\n  if (x == 3) {\n    p = &z;\n  }\n  *p = 9;\n  print(x + y + z);\n  return 0;\n}');
    expect(analysis.splits[0]).toEqual({ defs: 5, phis: 2, widest: 3 });
    expect(analysis.graphs[0].accesses.filter((access) => access.kind === 'def')).toHaveLength(3);
  });

  it('walks past writes that cannot matter and through a φ whose edges agree', () => {
    const ladder = preset('ms-ladder');
    expect(answers(ladder, 10, 'x')).toEqual([2, 1, 1, 1]);
    expect(answers(ladder, 12, 'limit')).toEqual([3, 3, 0, 0]);
    expect(answers(ladder, 13, '*p')).toEqual([3, 3, 3, 1]);
    expect(answers(ladder, 17, 'y')).toEqual([3, 3, 2, 2]);
    expect(fate(ladder, 'walk', 12, 'limit')).toBe('要读：往回找，停在第 12 行的 φ');
    expect(fate(ladder, 'phi', 12, 'limit')).toBe('提到循环外面读一次');
    const branch = preset('ms-branch');
    expect([answers(branch, 12, 'x'), answers(branch, 16, 'x')]).toEqual([[4, 4, 1, 1], [6, 6, 6, 1]]);
    // Two loops, two φs that name each other: nobody writes step, so the answer is the entry, not the outer φ.
    const nested = preset('ms-nested');
    expect(answers(nested, 10, 'step')).toEqual([2, 2, 0, 0]);
    expect(answers(nested, 15, 'a[0]')).toEqual([1, 1, 1, 0]);
    const steps = nested.queries.find((query) => nested.sites[query.site].text === 'step')!.walks.phi.steps;
    expect(steps.map((step) => `${step.access} ${step.verdict}`)).toEqual(['2 enter', '1 enter', '0 entry', '3 skip']);
  });

  it('looks at versions instead of instructions', () => {
    const analysis = preset('ms-long');
    const last = analysis.queries.find((query) => analysis.sites[query.site].line === 16 && analysis.sites[query.site].text === 'p')!;
    expect([last.access, last.walks.phi.result, last.walks.phi.steps.length, last.scanned]).toEqual([8, 0, 9, 28]);
  });

  it('keeps the value of a local that changes after it was stored', () => {
    const analysis = analyzeMemssaProgram('int x = 0;\nint main() {\n  int i = 4;\n  x = i;\n  i = i + 1;\n  print(x + i);\n  return 0;\n}');
    expect(code(analysis, 'version')).toEqual(['i = 4', 'm1 = i', 'x = i', 't1 = i + 1', 'i = t1', 't3 = m1 + i', 'print t3', 'return 0']);
    expect(analysis.runs.version.output).toEqual([9]);
  });

  it('removes stores nobody reads, except one that may fail', () => {
    const dead = preset('ms-dead');
    expect(dead.compiled.dse.checks.map(({ site, dead: unused, reader, over }) => [dead.sites[site].line, unused, reader, over])).toEqual([
      [8, false, 14, []], [10, true, undefined, [13, 16]], [11, false, 14, []], [13, false, 14, []], [16, false, 19, []], [18, true, undefined, []],
    ]);
    expect(fate(dead, 'dse', 10, 'x', true)).toBe('不写了：后面没有人从内存里读它');
    expect(fate(preset('ms-null'), 'dse', 13, '*p', true)).toBe('照写：没有人从内存里读它，可指针可能是 null，删掉会漏报错误');
    // The caller may read what a function leaves behind.
    expect(fate(preset('ms-call'), 'dse', 6, 'count', true)).toBe('照写：返回以后，调用者可能读它');
  });

  it('does not take the next element for the same address when a loop comes round', () => {
    const analysis = analyzeMemssaProgram('int a[4];\nint main() {\n  int i = 0;\n  while (i < 4) {\n    a[i] = i + 1;\n    i = i + 1;\n  }\n  print(a[0]);\n  print(a[3]);\n  return 0;\n}');
    expect(analysis.runs.dse.output).toEqual([1, 4]);
    expect(analysis.compiled.dse.checks).toMatchObject([{ dead: false, reader: 8 }]);
  });

  it('reads again at a φ even when both sides stored the same value, which lab 47 sees', () => {
    const text = 'int x = 1;\nint on = 1;\nint main() {\n  if (on == 1) {\n    x = 5;\n  } else {\n    x = 5;\n  }\n  print(x);\n  return 0;\n}';
    expect(analyzeMemssaProgram(text).runs.dse.reads).toBe(2);
    expect(analyzeAliasProgram(text).runs.andersen.reads).toBe(1);
  });

  it('changes as the challenge says', () => {
    const analysis = analyzeMemssaProgram(source('ms-branch').replace('x = 8;', 'y = 8;'));
    expect([reads(analysis), writes(analysis)]).toEqual([[5, 5, 5, 2, 2, 2], [3, 3, 3, 3, 2, 3]]);
    expect(fate(analysis, 'dse', 6, 'x', true)).toBe('不写了：后面没有人从内存里读它');
  });

  it('explains the frames and reports bad programs', () => {
    const { frames } = preset('ms-ladder');
    expect(frames.map((frame) => (frame.kind === 'version' ? frame.version : frame.kind === 'walk' ? `walk ${frame.rule}` : frame.kind))).toEqual([
      'accesses', 'number', 'version', 'walk walk', 'walk', 'walk phi', 'phi', 'stores', 'dse', 'oneEdge', 'compare',
    ]);
    expect(frames[5].message).toContain('第 12 行读 limit，看到的是版本 3（第 12 行的 φ）。往回走，跳过 3 次碰不到它的写。');
    expect(frames[9].message).toContain('这样用了 2 次旧值。');
    expect(frames[10].message).toContain('给 8 处读找答案，沿版本链一共看 30 个版本；没有版本号、一条条指令往回找，要看 106 条指令。');
    // Too old an answer that did no harm is still reported.
    expect(preset('ms-nested').frames[9].message).toContain('按这种走法，有 10 次读找到的版本太旧；这次碰巧没有因此用错值。');
    expect(preset('ms-null').frames[9].message).toContain('这次没有出错：没有哪次读因此找到太旧的版本。');
    const bad = analyzeMemssa('int main() {\n  int x = 1;\n  int *p = &x;\n  return 0;\n}');
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.issue.message).toContain('只能取全局变量的地址');
    expect(analyzeMemssa('int main() {\n  return 0;\n}').ok).toBe(true);
  });

  it('agrees with the reference on random programs, and every answer covers the last real write', { timeout: 60_000 }, () => {
    const total = { reads: 0, late: 0, lateOneEdge: 0, wrongOneEdge: 0, looked: 0, scanned: 0 };
    for (let seed = 1; seed <= 200; seed++) {
      const analysis = analyzeMemssaProgram(randomPointerProgram(seed));
      for (const version of MS_CORRECT) expect(analysis.verdicts[version], `seed ${seed} ${version}`).toBe('same');
      const { late } = analysis.audit;
      total.reads += analysis.audit.reads;
      total.late += late.version + late.walk + late.phi;
      total.lateOneEdge += late.oneEdge;
      if (analysis.verdicts.oneEdge !== 'same') total.wrongOneEdge++;
      for (const query of analysis.queries) {
        total.looked += query.walks.phi.steps.length;
        total.scanned += query.scanned;
      }
    }
    expect(total.late).toBe(0);
    expect(total).toMatchInlineSnapshot(`
      {
        "late": 0,
        "lateOneEdge": 909,
        "looked": 30571,
        "reads": 7967,
        "scanned": 136682,
        "wrongOneEdge": 76,
      }
    `);
  });
});
