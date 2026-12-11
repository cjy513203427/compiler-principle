import { describe, expect, it } from 'vitest';
import {
  ARG_ESCAPE,
  GLOBAL_ESCAPE,
  NO_ESCAPE,
  VERSIONS,
  analyzeEscape,
  analyzeEscapeProgram,
  analyzeEscapeSource,
  checkObjects,
  decide,
  parseObjects,
  rewrite,
  runObjects,
  type EscapeAnalysis,
  type Version,
} from './escape';
import { randomObjectProgram } from './escape.random';
import { escapePresets } from '../content/escape';

const preset = (id: string) => escapePresets.find((item) => item.id === `escape-${id}`)!.code;
const analyze = (code: string) => analyzeEscapeProgram(code);
const heap = (analysis: EscapeAnalysis) => VERSIONS.map((version) => analysis.runs[version].heapAllocs);
const code = (analysis: EscapeAnalysis, version: Version) =>
  analysis.versions[version].lines.map((line) => '  '.repeat(line.depth) + line.text);
const issue = (source: string) => {
  const result = analyzeEscapeSource(source);
  if (result.ok) throw new Error('expected the program to be rejected');
  return result.issue.message;
};
const wrap = (body: string, head = 'class Point {\n  int x;\n  int y;\n}\n') => `${head}int main() {\n${body}\n  return 0;\n}`;

describe('escape analysis: presets', () => {
  it('runs every preset with the same behavior in all four versions and no audit findings', () => {
    for (const item of escapePresets) {
      const analysis = analyze(item.code);
      for (const version of VERSIONS) {
        expect(analysis.verdicts[version], `${item.id} ${version}`).toBe('same');
        expect(analysis.runs[version].violations, `${item.id} ${version}`).toEqual([]);
      }
      expect(analysis.runs.original.audited, item.id).toBe(true);
      const counts = heap(analysis);
      expect(counts, item.id).toEqual([...counts].sort((a, b) => b - a));
    }
  });

  it('finds the book example NoEscape, puts it on the stack and then splits it', () => {
    const analysis = analyze(preset('book'));
    expect(analysis.escape.siteStates).toEqual([NO_ESCAPE]);
    expect(analysis.program.classes[0].bytes).toBe(24);
    expect(heap(analysis)).toEqual([2, 0, 0, 0]);
    expect(analysis.runs.original.heapBytes).toBe(48);
    expect(analysis.runs.stack.stackAllocs).toBe(2);
    expect(analysis.runs.stack.fieldReads + analysis.runs.stack.fieldWrites).toBe(6);
    expect(analysis.runs.scalar.fieldReads + analysis.runs.scalar.fieldWrites).toBe(0);
    expect(analysis.runs.original.output).toEqual([1, 2]);
    expect(code(analysis, 'scalar').slice(5, 11)).toEqual([
      'int escapeTest(int age) {',
      '  int p_age = age;',
      '  if (p_age < 20) {',
      '    return 1;',
      '  }',
      '  return 2;',
    ]);
    expect(analysis.versions.scalar.counts).toMatchObject({ scalarVariables: 1, droppedFields: 1 });
  });

  it('tells ArgEscape from GlobalEscape and keeps those objects on the heap', () => {
    const call = analyze(preset('call'));
    expect(call.escape.siteStates).toEqual([ARG_ESCAPE]);
    expect(heap(call)).toEqual([2, 2, 2, 2]);
    expect(call.escape.graphs[0].summary).toEqual([ARG_ESCAPE]);
    const global = analyze(preset('global'));
    expect(global.escape.siteStates).toEqual([GLOBAL_ESCAPE, GLOBAL_ESCAPE]);
    const make = global.escape.graphs[0].objects.get('s0')!;
    expect(make.reason).toEqual({ kind: 'return', line: 8 });
    expect(global.runs.original.output).toEqual([11]);
  });

  it('spreads GlobalEscape along a field and leaves the other pair alone', () => {
    const analysis = analyze(preset('contagion'));
    expect(analysis.escape.siteStates).toEqual([GLOBAL_ESCAPE, GLOBAL_ESCAPE, NO_ESCAPE, NO_ESCAPE]);
    const spread = analysis.frames.filter((frame) => frame.kind === 'spread');
    expect(spread.map((frame) => frame.message)).toEqual(['逃逸会传染：Box#2 是 GlobalEscape，它的字段 p 指向 Point#1，所以 Point#1 也变成 GlobalEscape。']);
    expect(heap(analysis)).toEqual([4, 2, 2, 2]);
    expect(code(analysis, 'scalar')).toContain('  Point d_p = c;');
    expect(analysis.runs.original.output).toEqual([5]);
  });

  it('needs a second round when a summary turns out worse than the optimistic guess', () => {
    const analysis = analyze(preset('summary'));
    expect(analysis.escape.rounds).toBe(2);
    expect(analysis.escape.siteStates).toEqual([ARG_ESCAPE, GLOBAL_ESCAPE]);
    const [look, keep] = analysis.escape.graphs;
    expect(look.summary).toEqual([ARG_ESCAPE]);
    expect(keep.summary).toEqual([GLOBAL_ESCAPE]);
    expect(analysis.runs.original.output).toEqual([3, 7]);
    expect(analyze(preset('book')).escape.rounds).toBe(1);
  });

  it('puts an aliased object on the stack but does not split it', () => {
    const analysis = analyze(preset('alias'));
    expect(analysis.escape.siteStates).toEqual([NO_ESCAPE]);
    expect(analysis.decisions[0].placements).toEqual({ stack: 'stack', scalar: 'stack', partial: 'stack' });
    expect(analysis.decisions[0].blocked).toEqual({ reason: 'aliased', variable: expect.any(Number) });
    expect(heap(analysis)).toEqual([1, 0, 0, 0]);
    expect(analysis.runs.original.output).toEqual([12]);
  });

  it('keeps loop objects off the stack but splits them', () => {
    const loop = analyze(preset('loop'));
    expect(loop.program.sites[0].inLoop).toBe(true);
    expect(heap(loop)).toEqual([10, 10, 0, 0]);
    expect(loop.runs.original.heapBytes).toBe(240);
    expect(loop.runs.original.output).toEqual([330]);
    const fib = analyze(preset('fib'));
    expect(heap(fib)).toEqual([11, 10, 0, 0]);
    expect(code(fib, 'scalar').slice(10, 15)).toEqual([
      '    int p_a_next = p_b;',
      '    int p_b_next = p_a + p_b;',
      '    p_a = p_a_next;',
      '    p_b = p_b_next;',
      '    i = i + 1;',
    ]);
    expect(fib.runs.scalar.output).toEqual([55]);
  });

  it('materializes a partially escaping object only on the path where it escapes', () => {
    const analysis = analyze(preset('partial'));
    expect(analysis.escape.siteStates).toEqual([GLOBAL_ESCAPE]);
    expect(analysis.escape.graphs[0].objects.get('s0')!.reason).toMatchObject({ kind: 'global', line: 13 });
    expect(heap(analysis)).toEqual([50, 50, 50, 1]);
    expect(analysis.runs.original.heapBytes).toBe(1200);
    expect(analysis.runs.partial.materialized).toBe(1);
    expect(analysis.runs.partial.output).toEqual([40425, 2401]);
    const lines = code(analysis, 'partial');
    const at = lines.indexOf('    if (p_x == 49) {');
    expect(lines.slice(at, at + 4)).toEqual(['    if (p_x == 49) {', '      p_obj = new Point(p_x, p_y);', '      last = p_obj;', '    }']);
  });

  it('keeps an unread field whose initial value may fail, and keeps null dereferences', () => {
    const unread = analyze(preset('unread'));
    expect(code(unread, 'scalar')).toContain('  int b_weight = 70 / d;');
    expect(code(unread, 'scalar').join('\n')).not.toContain('a_weight');
    for (const version of VERSIONS) {
      expect(unread.runs[version].output).toEqual([30]);
      expect(unread.runs[version].error).toBe('整数除法的除数不能为 0。');
    }
    const nullRead = analyze(preset('null'));
    for (const version of VERSIONS) expect(nullRead.runs[version].error).toBe('空引用：读字段 value 时对象是 null。');
    expect(code(nullRead, 'scalar')).toContain('  print(n_next.value);');
  });

  it('writes one replay step per function, spread and version', () => {
    const kinds = analyze(preset('contagion')).frames.map((frame) => frame.kind);
    expect(kinds).toEqual(['layout', 'graph', 'spread', 'result', 'decide', 'version', 'version', 'version', 'complete']);
  });
});

describe('escape analysis: the object dialect', () => {
  it('rejects programs it cannot analyze, with a message', () => {
    expect(issue(wrap('  Point p = new Point(1);'))).toBe('new Point 要按顺序给出 2 个字段的初值，实际给了 1 个。');
    expect(issue(wrap('  Point p = new Point(1, 2);\n  Point q = p;\n  print(p == q);'))).toBe('本页不比较对象引用：== 和 != 只用于 int 和 bool。');
    expect(issue(wrap('  Point p = new Point(1, 2);\n  print(p.z);'))).toBe('类 Point 没有字段 z。');
    expect(issue(wrap('  Point p = null;\n  print(p);'))).toBe('print 只能打印 int 或 bool。');
    expect(issue('class Point {\n  int x;\n}\nPoint g = 1;\nint main() {\n  return 0;\n}')).toBe('全局变量 g 存的是对象引用，初值只能写 null。');
    expect(issue('class Point {\n  int x = 1;\n}\nint main() {\n  return 0;\n}')).toBe('字段不写初值：new 的时候按字段顺序给出。');
    expect(issue('int f() {\n  return 1;\n  print(2);\n}\nint main() {\n  return f();\n}')).toBe('这条语句在 return 之后，永远执行不到；请删掉。');
    expect(issue('class Point {\n  int x;\n}\nint main() {\n  Shape s = null;\n  return 0;\n}')).toBe('没有叫 Shape 的类型：类型只能是 int、bool 或写过的类名。');
    expect(issue('int main() {\n  print(1);\n}')).toBe('函数 main 可能到达末尾而没有返回值；需要明确覆盖所有路径的 return。');
  });

  it('stops runaway programs with a limit instead of a verdict', () => {
    const analysis = analyze(wrap('  Point p = new Point(1, 2);\n  int i = 0;\n  while (i < 1) {\n    i = i - p.x;\n  }'));
    for (const version of VERSIONS) {
      expect(analysis.runs[version].limited).toBe('执行的语句超过 20000 条，停下来不再判定。');
      expect(analysis.verdicts[version]).toBe('unknown');
    }
    const many = analyze(wrap('  int i = 0;\n  while (i < 6000) {\n    Point p = new Point(i, 1);\n    i = i + p.y;\n  }'));
    expect(many.runs.original.limited).toBe('创建的对象超过 5000 个，停下来不再判定。');
    expect(many.runs.scalar.limited).toBeUndefined();
  });
});

describe('escape analysis: soundness', () => {
  it('keeps output, errors and the audit clean on random object programs', { timeout: 120_000 }, () => {
    let checked = 0;
    const states = [0, 0, 0];
    const plans = { scalar: 0, partial: 0 };
    for (let seed = 1; seed <= 400; seed++) {
      const source = randomObjectProgram(seed);
      const result = analyzeEscapeSource(source);
      expect(result.ok, `seed ${seed}`).toBe(true);
      if (!result.ok) continue;
      const analysis = result.analysis;
      checked++;
      analysis.escape.siteStates.forEach((state) => states[state]++);
      analysis.plans.forEach((plan) => plans[plan.kind]++);
      for (const version of VERSIONS) {
        expect(analysis.verdicts[version], `seed ${seed} ${version}`).not.toBe('different');
        expect(analysis.runs[version].violations, `seed ${seed} ${version}`).toEqual([]);
      }
      if (!analysis.runs.original.limited) {
        const counts = heap(analysis);
        expect(counts, `seed ${seed}`).toEqual([...counts].sort((a, b) => b - a));
      }
    }
    expect(checked).toBe(400);
    // The generator really exercises every state and both kinds of split.
    for (const count of states) expect(count).toBeGreaterThan(100);
    expect(plans.scalar).toBeGreaterThan(100);
    expect(plans.partial).toBeGreaterThan(100);
  });

  it('notices when the claims are wrong', () => {
    const source =
      'class Point {\n  int x;\n  int y;\n}\nPoint last = null;\nint use(Point p) {\n  return p.x;\n}\nPoint make() {\n  Point q = new Point(1, 2);\n  return q;\n}\nint main() {\n  Point a = new Point(3, 4);\n  last = a;\n  Point b = new Point(5, 6);\n  use(b);\n  Point c = make();\n  print(c.x);\n  return 0;\n}';
    const program = checkObjects(parseObjects(source), source);
    const everythingNoEscape = runObjects(program, program.functions.map((fn) => fn.def.body), program.sites.map(() => NO_ESCAPE));
    expect(everythingNoEscape.violations.length).toBeGreaterThanOrEqual(3);
    const escape = analyzeEscape(program);
    expect(runObjects(program, program.functions.map((fn) => fn.def.body), escape.siteStates).violations).toEqual([]);
    // Put every object on the stack, escaping or not: the run must catch the dangling ones.
    const { plans, decisions } = decide(program, escape);
    decisions.forEach((decision) => (decision.placements.stack = 'stack'));
    const forced = runObjects(program, rewrite(program, decisions, plans, 'stack').bodies);
    expect(forced.violations.some((item) => item.includes('used after its frame returned'))).toBe(true);
  });
});
