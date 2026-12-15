import { describe, expect, it } from 'vitest';
import { devirtPresets } from '../content/devirt';
import { checkClasses, parseClasses, runReference, subtree } from './classlang';
import { randomClassProgram } from './classlang.random';
import {
  DV_CORRECT, DV_DEFAULTS, DV_VERSIONS, MAX_CODE, analyzeDevirt, analyzeDevirtProgram, decisionText, insText, totalOf,
  type DevirtAnalysis, type DvVersion,
} from './devirt';
import { checkObjects, parseObjects, runObjects } from './escape';
import { randomObjectProgram } from './escape.random';

const preset = (id: string) => analyzeDevirtProgram(devirtPresets.find((item) => item.id === id)!.code);
const code = (analysis: DevirtAnalysis, version: DvVersion, unit = 'main') => {
  const own = analysis.compiled[version].units.find((item) => item.name === unit)!;
  return own.code.map((ins) => insText(analysis.program, own, ins));
};
const issue = (source: string) => {
  const result = analyzeDevirt(source);
  expect(result.ok, source).toBe(false);
  return result.ok ? '' : result.issue.message;
};
const main = (body: string) => `int main() { ${body} return 0; }`;

describe('virtual calls and inlining', () => {
  it('runs every preset the same way in all correct versions', () => {
    const rows = devirtPresets.map(({ id, code: source }) => {
      const { runs, verdicts } = analyzeDevirtProgram(source);
      expect(DV_CORRECT.map((version) => verdicts[version])).toEqual(DV_CORRECT.map(() => 'same'));
      return [id, DV_VERSIONS.map((version) => runs[version].indirect), verdicts.nofallback];
    });
    expect(rows).toEqual([
      ['dv-shapes', [60, 60, 20, 0, 0, 0], 'same'],
      ['dv-getter', [90, 0, 0, 0, 0, 0], 'same'],
      ['dv-template', [100, 0, 0, 0, 0, 0], 'same'],
      ['dv-drift', [30, 30, 10, 10, 10, 0], 'different'],
      ['dv-inherit', [60, 60, 40, 20, 0, 0], 'different'],
      ['dv-many', [50, 50, 40, 30, 30, 0], 'different'],
      ['dv-big', [40, 40, 10, 0, 0, 0], 'same'],
      ['dv-null', [30, 30, 15, 0, 0, 0], 'same'],
    ]);
  });

  it('lays out method tables so a slot means the same method in every subclass', () => {
    const source = `class A { int f() { return 1; } int g() { return 2; } }
class B extends A { int h() { return 3; } int f() { return 4; } }
class C extends B { private int p() { return 5; } int h() { return p(); } }
${main('A a = new C(); print(a.f() + a.g());')}`;
    const program = checkClasses(parseClasses(source), source);
    expect(program.classes.map((cls) => cls.table.map((unit) => program.units[unit].name))).toEqual([
      ['A.f', 'A.g'],
      ['B.f', 'A.g', 'B.h'],
      ['B.f', 'A.g', 'C.h'],
    ]);
    expect(subtree(program, 1)).toEqual([1, 2]);
    expect(runReference(program, 5).output).toEqual([6]);
  });

  it('turns the book’s add2 into two field reads', () => {
    const own = code(preset('dv-getter'), 'cha');
    expect(own.filter((text) => text.includes('call') || text.includes('table'))).toEqual([]);
    expect(own.slice(own.indexOf('check p'), own.indexOf('check p') + 7)).toEqual([
      'check p', '内联 Point.add2', '内联 Point.getX', 't3 = p.x', '内联 Point.getY', 't4 = p.y', 't2 = t3 + t4',
    ]);
  });

  it('tests the classes in order and keeps the virtual call as the way out', () => {
    const own = code(preset('dv-shapes'), 'poly');
    expect(own.slice(own.indexOf('t5 = table(s)'), own.indexOf('sum = sum + t6'))).toEqual([
      't5 = table(s)', 'if t5 != Square goto L3', '内联 Square.area', 't7 = s.w', 't8 = s.w', 't6 = t7 * t8', 'goto L5',
      'L3:', 'if t5 != Rect goto L4', '内联 Rect.area', 't9 = s.w', 't10 = s.h', 't6 = t9 * t10', 'goto L5',
      'L4:', 't11 = t5[0]', 't6 = call *t11(s)', 'L5:',
    ]);
  });

  it('knows the class of `this` inside an inlined body', () => {
    const analysis = preset('dv-template');
    const step = analysis.program.sites.find((site) => site.text === 'step()')!;
    // In run itself step() has three implementations; in the two copies inside main it has one.
    expect(analysis.compiled.cha.decisions[step.id]).toMatchObject({ kind: 'virtual', reason: 'many' });
    expect(code(analysis, 'cha').filter((text) => text.startsWith('内联'))).toEqual([
      '内联 Task.run', '内联 Task.before', '内联 Add.step', '内联 Task.run', '内联 Task.before', '内联 Twice.step',
    ]);
    expect(analysis.runs.cha.sites[step.id]).toEqual({ indirect: 0, fallback: 0, direct: 0, inlined: 50 });
  });

  it('recognizes classes that share a method with one method test', () => {
    const { program, compiled, runs } = preset('dv-inherit');
    expect(decisionText(program, 'poly', compiled.poly.decisions[0])).toBe('是 Book 就内联 Item.total；是 Pen 就内联 Item.total；否则虚分派');
    expect(decisionText(program, 'method', compiled.method.decisions[0])).toBe('是 Item.total 就内联 Item.total；是 Food.total 就内联 Food.total；否则虚分派');
    expect([runs.poly.fallbacks, runs.method.fallbacks]).toEqual([20, 0]);
    expect([runs.poly.loads, runs.method.loads]).toEqual([80, 120]);
  });

  it('runs the wrong method when the way out is dropped and a new class arrives', () => {
    const { program, runs, reference } = preset('dv-drift');
    const { wrong, firstWrong, output } = runs.nofallback;
    expect(wrong).toBe(10);
    expect([program.classes[firstWrong!.cls].name, program.units[firstWrong!.unit].name, firstWrong!.line]).toEqual(['Disc', 'Square.area', 22]);
    expect([output, reference.output]).toEqual([[120], [200]]);
  });

  it('stops on null in the same place even when the body reads nothing', () => {
    const { runs } = preset('dv-null');
    for (const version of DV_VERSIONS) expect(runs[version].error).toEqual({ line: 23, message: '空引用：调用方法 code 时对象是 null。' });
    const source = `class A { int one() { return 1; } }\n${main('A a = null;\n print(a.one());')}`;
    const single = analyzeDevirtProgram(source);
    expect(code(single, 'cha')).toContain('check a');
    expect(single.runs.cha.error?.line).toBe(3);
  });

  it('calls a large or recursive method directly instead of inlining it', () => {
    const big = preset('dv-big');
    expect(decisionText(big.program, 'poly', big.compiled.poly.decisions[0])).toBe('是 Job 就内联 Job.cost；是 Loop 就直接调用 Loop.cost（太大，不内联）；否则虚分派');
    const source = `// inline hot=1 kinds=1 size=40\nclass A { int f(int n) { if (n < 2) { return n; } return f(n - 1) + f(n - 2); } }\n${main('A a = new A(); print(a.f(10));')}`;
    const recursive = analyzeDevirtProgram(source);
    expect(recursive.runs.cha.output).toEqual([55]);
    expect(code(recursive, 'cha').filter((text) => text.includes('call A.f'))).toHaveLength(2);
    expect(recursive.compiled.cha.decisions.map((decision) => decision.targets[0].why)).toEqual(['recursive', 'recursive', undefined]);
  });

  it('stops inlining when a function has grown too large', () => {
    const calls = (name: string) => Array.from({ length: 6 }, () => `${name}(a)`).join(' + ');
    const source = `// inline hot=1 kinds=1 size=60
class A { int f(int a) { return a * a + a - 1; } int g(int a) { return ${calls('f')}; } int h(int a) { return ${calls('g')}; } int k(int a) { return ${calls('h')}; } }
${main('A a = new A(); print(a.k(2));')}`;
    const analysis = analyzeDevirtProgram(source);
    expect(analysis.verdicts.cha).toBe('same');
    expect(Math.max(...analysis.compiled.cha.units.map((unit) => unit.size))).toBeLessThanOrEqual(MAX_CODE + 60);
    expect(analysis.compiled.cha.units.some((unit) => unit.code.some((ins) => ins.op === 'call' && ins.site !== undefined))).toBe(true);
  });

  it('copies an argument only when the body changes the parameter', () => {
    const source = `class A { int up(int n) { n = n + 1; return n; } int same(int n) { return n; } }\n${main('A a = new A(); int x = 4; int y = a.up(x); print(x); print(y); print(a.same(x));')}`;
    const analysis = analyzeDevirtProgram(source);
    expect(analysis.runs.cha.output).toEqual([4, 5, 4]);
    expect(code(analysis, 'cha').filter((text) => text.includes('n@'))).toEqual(['n@1 = x', 'n@1 = n@1 + 1', 'y = n@1']);
  });

  it('uses a profile only when a call site is hot', () => {
    const cold = analyzeDevirtProgram(devirtPresets[0].code.replace('hot=20', 'hot=61'));
    expect(cold.compiled.poly.decisions[0]).toEqual({ kind: 'virtual', reason: 'cold', targets: [] });
    expect(cold.runs.poly.steps).toBe(cold.runs.virtual.steps);
    expect(totalOf(cold.reference.sampled[0])).toBe(60);
    expect([...preset('dv-shapes').reference.sampled[0].values()]).toEqual([7, 13]);
  });

  it('tells a lucky output from a correct one', () => {
    const source = `// inline hot=2 kinds=1 size=12\nclass A { int f() { return 1; } }\nclass B extends A { int f() { return 2 - 1; } }
${main('A s = new A(); int i = 0; int sum = 0; while (i < 4) { if (i == 3) { s = new B(); } sum = sum + s.f(); i = i + 1; } print(sum);')}`;
    const { verdicts, runs } = analyzeDevirtProgram(source);
    expect([verdicts.poly, verdicts.nofallback, runs.nofallback.wrong]).toEqual(['same', 'lucky', 1]);
  });

  it('stops a wrong body that reads a field the object does not have', () => {
    const source = `// inline hot=2 kinds=1 size=12\nclass A { int f() { return 1; } }\nclass B extends A { int v; int f() { return v; } }\nclass C extends A { int f() { return 3; } }
${main('A s = new B(5); int i = 0; int sum = 0; while (i < 4) { if (i == 3) { s = new C(); } sum = sum + s.f(); i = i + 1; } print(sum);')}`;
    const { verdicts, runs } = analyzeDevirtProgram(source);
    expect(verdicts.nofallback).toBe('broken');
    expect(runs.nofallback.broken).toEqual({ line: 3, message: '把 C 对象当成 B 访问字段 v，那个位置上没有这样的字段。' });
  });

  it('gives up on programs that go past a limit instead of judging them', () => {
    const { reference, verdicts, frames } = analyzeDevirtProgram(main('int i = 0; while (i < 1) { i = 0; }'));
    expect(reference.limit).toContain('步数');
    expect(new Set(Object.values(verdicts))).toEqual(new Set(['limit']));
    expect(frames.at(-1)!.message).toContain('没有比较');
  });

  it('checks inheritance, overriding and visibility', () => {
    expect(issue(`class B extends A {} class A {} ${main('')}`)).toBe('父类 A 要写在子类的前面。');
    expect(issue(`class A extends A {} ${main('')}`)).toBe('父类 A 要写在子类的前面。');
    expect(issue(`class A { final int f() { return 1; } } class B extends A { int f() { return 2; } } ${main('')}`)).toBe('A.f 是 final 方法，子类不能覆盖。');
    expect(issue(`class A { private int f() { return 1; } } class B extends A { int f() { return 2; } } ${main('')}`)).toContain('private 方法 A.f');
    expect(issue(`class A { int f() { return 1; } } class B extends A { private int f() { return 2; } } ${main('')}`)).toBe('覆盖 A.f 的方法不能写成 private。');
    expect(issue(`class A { int f() { return 1; } } class B extends A { bool f() { return true; } } ${main('')}`)).toContain('要完全相同');
    expect(issue(`class A { private int f() { return 1; } } ${main('A a = new A(); print(a.f());')}`)).toBe('A.f 是 private 方法，只能在它自己的类里调用。');
    expect(issue(`class A { int v; } class B extends A { int v; } ${main('')}`)).toContain('已经有字段 v');
    expect(issue(`class A { int f() { return 1; } } ${main('A a = new A(); print(a.g());')}`)).toBe('类 A 没有方法 g。');
    expect(issue(`class A {} class B extends A {} ${main('B b = new A();')}`)).toBe('类型不匹配：需要 B，实际是 A。');
    expect(issue(`class A { final int v; } ${main('')}`)).toContain('只能写在方法前面');
    expect(issue(`class A {} ${main('A a = this;')}`)).toBe('this 只能写在方法里。');
    expect(issue(main('int final = 1;'))).toBe('final 是关键字，不能当名字。');
    expect(issue(`class A { int f() { print(1); } } ${main('')}`)).toContain('函数 A.f 可能到达末尾');
  });

  it('reads the setting line', () => {
    expect(analyzeDevirtProgram(main('')).config).toEqual(DV_DEFAULTS);
    expect(analyzeDevirtProgram(`// inline size=0, hot=3\n${main('')}`)).toMatchObject({ config: { hot: 3, kinds: 2, size: 0 }, configLine: 1 });
    expect(issue(`// inline kinds=5\n${main('')}`)).toBe('kinds 需要在 1–4 之间。');
    expect(issue(`// inline warm=5\n${main('')}`)).toContain('看不懂「warm=5」');
    expect(issue(`// inline hot=5 hot=6\n${main('')}`)).toBe('hot 写了两次。');
    expect(issue(`// inline hot=5\n// inline hot=6\n${main('')}`)).toContain('只能写一行');
  });

  it('agrees with the lab 34 interpreter on programs without methods', () => {
    let compared = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const source = randomObjectProgram(seed);
      const mine = analyzeDevirt(source);
      // Lab 34 allows more functions and parameters than this lab.
      if (!mine.ok || mine.analysis.reference.limit) continue;
      const program = checkObjects(parseObjects(source), source);
      const old = runObjects(program, program.functions.map((fn) => fn.def.body));
      expect([mine.analysis.reference.output, mine.analysis.reference.error?.message], source).toEqual([old.output, old.error]);
      compared++;
    }
    expect(compared).toBeGreaterThan(80);
  });

  it('keeps random programs unchanged in every correct version', () => {
    const seen = { judged: 0, errors: 0, tests: 0, fallbacks: 0, wrong: 0 };
    for (let seed = 1; seed <= 500; seed++) {
      const source = randomClassProgram(seed);
      if (source.length > 2000) continue;
      const result = analyzeDevirt(source);
      expect(result.ok, source).toBe(true);
      if (!result.ok || result.analysis.reference.limit) continue;
      const { program, reference, runs, verdicts } = result.analysis;
      seen.judged++;
      if (reference.error) seen.errors++;
      if (runs.poly.tests) seen.tests++;
      if (runs.poly.fallbacks) seen.fallbacks++;
      for (const version of DV_CORRECT) {
        expect([verdicts[version], runs[version].wrong], `${version}\n${source}`).toEqual(['same', 0]);
        // Every call still happens, in one of the three ways.
        for (const site of program.sites) {
          const { indirect, direct, inlined } = runs[version].sites[site.id];
          expect(indirect + direct + inlined, `${version} ${site.text}\n${source}`).toBe(totalOf(reference.met[site.id]));
        }
      }
      expect(runs.cha.indirect).toBeLessThanOrEqual(runs.virtual.indirect);
      expect(runs.mono.indirect).toBeLessThanOrEqual(runs.cha.indirect);
      expect(runs.poly.indirect).toBeLessThanOrEqual(runs.mono.indirect);
      if (runs.nofallback.wrong) seen.wrong++;
      else expect(verdicts.nofallback, source).toBe('same');
    }
    expect(seen.judged).toBeGreaterThan(450);
    expect(seen.errors).toBeGreaterThan(40);
    expect(seen.tests).toBeGreaterThan(200);
    expect(seen.fallbacks).toBeGreaterThan(60);
    expect(seen.wrong).toBeGreaterThan(40);
  });
});
