import { describe, expect, it } from 'vitest';
import { macroLesson, macroPresets } from '../content/macro';
import {
  analyzeMacros, codeLines, codeSize, expandText, expandTree, foldCode, lineText, MA_VERSIONS, maOutput, maVerdict, maVersionName, tokensOutside,
  type MaAnalysis, type MaVersionId,
} from './macro';
import gcc from './macro.gcc.json';
import { randomMacroProgram } from './macro.random';
import { checkCode, MA_LIMITS, parseMacros, runMacros } from './macrolang';

function analyze(source: string): MaAnalysis {
  const result = analyzeMacros(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (source: string) => {
  const result = analyzeMacros(source);
  if (result.ok) throw new Error('expected a mistake');
  return { message: result.issue.message, text: source.slice(result.issue.start, result.issue.end) };
};
const code = (id: string) => macroPresets.find((item) => item.id === id)!.code;
const run = (analysis: MaAnalysis, id: MaVersionId) => analysis.runs.find((item) => item.id === id)!;
const outputs = (analysis: MaAnalysis) => analysis.runs.map((item) => (item.result ? item.result.output.join(' ') + (item.result.error ? ' !' : '') : 'blocked'));
const verdicts = (analysis: MaAnalysis) => analysis.runs.map((item) => maVerdict(item, analysis.reference));
const written = (analysis: MaAnalysis, id: MaVersionId) => codeLines(run(analysis, id).code!).map(lineText).join('\n');
const bits = (list?: { text: string }[]) => list?.map((bit) => bit.text).join('');
const words = (source: string, careful: boolean) => {
  const program = parseMacros(source);
  return expandText(tokensOutside(program), program.macros, careful).tokens.filter((token) => token.kind !== 'eof').map((token) => token.text).join(' ');
};

describe('macros', () => {
  it('replaces text exactly as gcc -E does for every preset', () => {
    expect(Object.keys(gcc).sort()).toEqual(macroPresets.map((item) => item.id).sort());
    for (const { id, code: source } of macroPresets) {
      expect(words(source, false), id).toBe(gcc[id as keyof typeof gcc].text);
      expect(words(source, true), id).toBe(gcc[id as keyof typeof gcc].paren);
    }
  });

  it('gives the presets the outcomes that the lesson talks about', () => {
    const table = Object.fromEntries(macroPresets.map((item) => [item.id, outputs(analyze(item.code))]));
    expect(table).toEqual({
      'mc-swap': ['2 !', '2 !', '2 !', '2 4 3', '2 !'],
      'mc-mul': ['6 7 12', '6 9 30', '6 9 30', '6 9 30', '6 9 30'],
      'mc-twice': ['20 2 30 3', '20 2 30 3', '20 2 30 3', '20 2 50 3', '20 2 30 3'],
      'mc-global': ['107 5', '107 5', '107 5', '100 12', '107 5'],
      'mc-fact': ['blocked', 'blocked', '120 126', '120 126', '120 126'],
      'mc-op': ['8 3', '8 3', '8 3', '8 3', '8 3'],
      'mc-loop': ['0 1 2 10', '0 1 2 10', '0 1 2 10', '10 10 10 10', '0 1 2 10'],
      'mc-stop': ['blocked', 'blocked', 'blocked', 'blocked', '3 6'],
    });
    for (const { id, code: source } of macroPresets) expect(verdicts(analyze(source))[3], id).toBe(id === 'mc-stop' ? 'blocked' : 'same');
  });

  it('shows each use in five ways', () => {
    const analysis = analyze(code('mc-mul'));
    const [, sum, product] = analysis.sites;
    expect([bits(sum.text), bits(sum.careful), bits(sum.tree![0].bits), bits(sum.built)]).toEqual(['(1 + 2 * 3)', '(((1 + 2) * (3)))', '(1 + 2) * 3', '(((1 + 2) * (3)))']);
    expect(sum.readAs).toMatchObject({ text: '+', children: [{ text: '1' }, { text: '*' }] });
    expect(sum.grownAs).toMatchObject({ text: '*', children: [{ text: '+' }, { text: '3' }] });
    // On its own the text of add is read correctly; it goes wrong where it stands.
    expect(bits(product.text)).toBe('1 + 2');
    expect(written(analysis, 'text')).toBe('print(2 * 3);\nprint(1 + 2 * 3);\nprint(10 * 1 + 2);');
    expect(written(analysis, 'tree')).toBe('print(2 * 3);\nprint((1 + 2) * 3);\nprint(10 * (1 + 2));');
    expect(analysis.worked.map((item) => item.value)).toEqual([6, 9, 3]);
    // What a macro wrote is told apart from what the program wrote.
    expect(sum.tree![0].bits).toEqual([{ text: '(1 + 2)', mark: 0 }, { text: ' * ', mark: 2 }, { text: '3', mark: 0 }]);
  });

  it('keeps names of the macro and names of the program apart, in both directions', () => {
    const swap = analyze(code('mc-swap'));
    expect(swap.renamed.map((item) => item.to)).toEqual(['tmp$1', 'tmp$2']);
    expect(written(swap, 'hygienic')).toContain('  int tmp$2 = tmp;\n  tmp = other;\n  other = tmp$2;');
    expect(swap.captured.map(({ name, line, mark, by }) => ({ name, line, mark, by }))).toEqual(Array(2).fill({ name: 'tmp', line: 14, mark: 0, by: 'macro' }));
    const outer = analyze(code('mc-global'));
    expect(outer.renamed).toEqual([]);
    expect(outer.captured.map(({ name, line, by }) => ({ name, line, by }))).toEqual(Array(2).fill({ name: 'total', line: 3, by: 'program' }));
    // Nothing is caught when nothing clashes.
    expect(analyze(code('mc-op')).captured).toEqual([]);
    // A macro that hands its own variable to another macro: three owners of one name.
    const nested = analyze('macro one(a) { int t = a; t + 1 }\nmacro two(a) { int t = 10 * a; one(t) + t }\nint t = 3;\nprint(two(t));');
    expect(outputs(nested)).toEqual([' !', ' !', ' !', '61', ' !']);
  });

  it('works out choices while expanding, and stops when there is nothing to choose', () => {
    const fact = analyze(code('mc-fact'));
    expect(fact.instances.map((item) => item.before).slice(0, 5)).toEqual(['fact(5)', 'fact(5 - 1)', 'fact(5 - 1 - 1)', 'fact(5 - 1 - 1 - 1)', 'fact(5 - 1 - 1 - 1 - 1)']);
    expect(fact.instances.flatMap((item) => item.settled.map((choice) => choice.value))).toEqual([false, false, false, false, true, false, false, true]);
    expect(codeLines(foldCode(run(fact, 'hygienic').code!)).map(lineText)).toEqual(['int b = 120;', 'print(b);', 'print(6 + b);']);
    expect(run(fact, 'text').blocked!.message).toContain('没有声明过叫 fact 的函数');
    const endless = analyze(code('mc-stop'));
    expect(run(endless, 'tree').blocked!.message).toContain('宏里套宏超过 40 层');
    expect(run(endless, 'eval').result!.compiled).toBe(4);
    expect(run(analyze('macro f(n) => when (n) 1 else 2;\nint x = 1;\nprint(f(x));'), 'tree').blocked!.message).toContain('when 的条件在展开时就要有结果');
  });

  it('hands over code, so an argument is worked out as often as it is written', () => {
    const analysis = analyze('int n = 0;\nint next() { n = n + 1; return n; }\nmacro none(a) => 5;\nmacro twice(a) => a + a;\nprint(none(next()));\nprint(n);\nprint(twice(next()));\nprint(n);');
    expect(outputs(analysis)).toEqual(Array(5).fill('5 0 3 2'));
    expect(analysis.runs.map((item) => item.result!.calls)).toEqual(Array(5).fill(2));
    expect(analysis.instances.map((item) => item.pasted[0].times)).toEqual([0, 2]);
    // In a loop, text is compiled again in every round.
    const loop = analyze('macro sq(a) => a * a;\nint i = 0;\nwhile (i < 9) { i = i + 1; print(sq(i)); }');
    expect(loop.runs.map((item) => item.result!.compiled)).toEqual([0, 0, 0, 0, 9]);
  });

  it('accepts the answer of the challenge and the example that breaks the short one', () => {
    const fixed = code('mc-mul').replace('=> (a * b)', '=> ((a) * (b))').replace('=> a + b', '=> (a + b)');
    expect(verdicts(analyze(fixed))[0]).toBe('same');
    expect(verdicts(analyze(`${fixed}\nint x = 3;\nprint(add(x > 2 ? 1 : 2, 5));`))[0]).toBe('wrong');
    expect(verdicts(analyze(`${fixed.replace('=> (a + b)', '=> ((a) + (b))')}\nint x = 3;\nprint(add(x > 2 ? 1 : 2, 5));`))[0]).toBe('same');
    // The quiz.
    expect(macroLesson.quiz.correct).toBe(1);
  });

  it('agrees with a run that never expands anything, on random programs', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 1500; seed++) {
      const source = randomMacroProgram(seed, { recursive: seed % 3 === 0, division: seed % 2 === 0, logic: seed % 5 < 2 });
      const result = analyzeMacros(source);
      if (!result.ok) {
        expect(result.issue.message).toContain('程序里还没有用到宏');
        continue;
      }
      const { analysis } = result;
      const verdict = Object.fromEntries(analysis.runs.map((item) => [item.id, maVerdict(item, analysis.reference)]));
      Object.entries(verdict).forEach((entry) => seen.add(entry.join()));
      expect(['same', 'limited'], source).toContain(verdict.hygienic);
      const text = (id: MaVersionId) => outputs(analysis)[MA_VERSIONS.indexOf(id)];
      // Parentheses everywhere mean the same as whole trees, unless a macro uses itself.
      if (verdict.paren !== 'blocked') expect(text('paren'), source).toBe(text('tree'));
      if (verdict.eval !== 'limited' && verdict.tree !== 'limited') expect(text('eval'), source).toBe(text('tree'));
      // Without a name that could be caught, whole trees are enough.
      if (!analysis.captured.length && verdict.tree !== 'limited') expect(verdict.tree, source).toBe('same');
      // Folding changes no result, and no macro is left behind.
      const { code: grown } = run(analysis, 'hygienic');
      expect(() => checkCode(grown!)).not.toThrow();
      const slow = runMacros({ source, macros: new Map(), ...grown! });
      expect(slow.output).toEqual(run(analysis, 'hygienic').result!.output);
      expect(codeSize(foldCode(grown!))).toBeLessThanOrEqual(codeSize(grown!));
    }
    for (const id of ['text', 'paren', 'tree', 'eval']) expect([...seen]).toEqual(expect.arrayContaining([`${id},same`, `${id},wrong`]));
  });

  it('reports mistakes where they are', () => {
    expect(issue('print(1);').message).toContain('程序里还没有用到宏');
    expect(issue('macro f(a) => a;\nprint(f(1, 2));')).toMatchObject({ message: 'f 需要 1 个实参，这里写了 2 个。', text: 'f(1, 2)' });
    expect(issue('macro f(a) { a = 1; }\nf(2);')).toMatchObject({ message: 'f 会给 a 赋值，这里要写一个变量。', text: '2' });
    expect(issue('macro f(a) { a = 1; }\nmacro g(b) { f(b); }\ng(2 + 3);')).toMatchObject({ text: '2 + 3' });
    expect(issue('macro f(op) => (1 op 2);\nprint(f(3));')).toMatchObject({ message: 'f 的 op 要一个运算符，例如 < 或者 +。', text: '3' });
    expect(issue('macro f(b) { b; }\nf(3);').message).toContain('要一段语句');
    expect(issue('macro f(a) => a;\nprint(f(+));').message).toContain('要一个式子');
    expect(issue('macro f(a) => a + z;\nprint(f(1));')).toMatchObject({ message: '没有声明过叫 z 的变量。', text: 'z' });
    expect(issue('macro f(a) { print(a); }\nint x = f(1);').message).toContain('没有值，不能放在式子里');
    expect(issue('macro f(a) { int a = 1; }\nf(1);').message).toContain('已经是这个宏的参数');
    expect(issue('macro f(a) { return a; }\nf(1);').message).toContain('不能写 return');
    expect(issue('macro f(a) => a;\nint f = 1;\nprint(f(1));').message).toContain('已经是宏或者函数的名字');
    expect(issue('macro f(a) => a;\nprint(f(y));')).toMatchObject({ message: '没有声明过叫 y 的变量。', text: 'y' });
    expect(issue('int x = when (1) 2 else 3;').message).toContain('when 只能写在宏的定义里');
    expect(issue('macro f(a) => a;\nf(1) += 2;')).toMatchObject({ text: '+=' });
    expect(issue(`${' '.repeat(MA_LIMITS.source)}x`).message).toContain('2000');
    // A program stops, it never hangs or fills the stack.
    expect(run(analyze('macro f(a) => a + a;\nprint(f(f(f(f(f(f(f(f(f(f(f(f(f(1))))))))))))));'), 'tree').blocked!.message).toMatch(/太大|超过/);
    expect(analyze('macro f(a) => a;\nint g(int n) { return g(f(n) + 1); }\nprint(g(1));').reference).toMatchObject({ limited: true });
    expect(analyze('macro f(a) => a;\nwhile (f(1)) { }').reference).toMatchObject({ limited: true });
    const deep = `macro f(a) => ${'-('.repeat(30)}a > 0 ? f(a - 1) : 0${')'.repeat(30)};\nint n = 39;\nint g(int n) { return n > 0 ? g(n - 1) + f(n) : 0; }\nprint(g(n));`;
    expect(() => analyze(deep)).not.toThrow();
  });

  it('names every version and explains every step', () => {
    expect(new Set(MA_VERSIONS.map(maVersionName)).size).toBe(5);
    for (const preset of macroPresets) {
      const analysis = analyze(preset.code);
      expect(analysis.frames[0].kind).toBe('macros');
      expect(analysis.frames.at(-1)!.kind).toBe('complete');
      for (const frame of analysis.frames) expect(frame.message.length, preset.id).toBeGreaterThan(10);
      expect(maOutput(analysis.reference)).not.toBe('');
      expect(preset.code.length).toBeLessThanOrEqual(MA_LIMITS.source);
      if (preset.id !== 'mc-stop') expect(expandTree(analysis.program).instances).toEqual(analysis.instances);
    }
  });
});
