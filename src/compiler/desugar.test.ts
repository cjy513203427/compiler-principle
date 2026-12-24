import { describe, expect, it } from 'vitest';
import { desugarLesson, desugarPresets } from '../content/desugar';
import { analyzeSugar, lowerProgram, printFunction, SU_PLACE_LIMIT, SU_VERSIONS, suOutput, suVerdict, suVersionName, type Rewrite, type SuAnalysis, type SuVersionId } from './desugar';
import javap from './desugar.javap.json';
import { randomSugarSource } from './desugar.random';
import { instrText } from './desugarcode';
import { boxed, parseSugar, SU_LIMITS } from './sugarlang';

function analyze(source: string): SuAnalysis {
  const result = analyzeSugar(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (source: string) => {
  const result = analyzeSugar(source);
  if (result.ok) throw new Error('expected a mistake');
  return { message: result.issue.message, text: source.slice(result.issue.start, result.issue.end) };
};
const code = (id: string) => desugarPresets.find((item) => item.id === id)!.code;
const run = (analysis: SuAnalysis, id: SuVersionId) => analysis.runs.find((item) => item.id === id)!;
const outputs = (analysis: SuAnalysis) => analysis.runs.map((item) => (item.result ? suOutput(item.result) : 'blocked'));
const verdicts = (analysis: SuAnalysis) => analysis.runs.map((item) => suVerdict(item, analysis.reference));
const listing = (analysis: SuAnalysis, name = 'run', id: SuVersionId = 'javac') => run(analysis, id).code!.get(name)!.code.map(instrText);
/** The rewritten main program as text. */
const lowered = (source: string, id: SuVersionId = 'javac') => {
  const fn = lowerProgram(parseSugar(source), id).functions.at(-1)!;
  return printFunction(fn, { fresh: id === 'fresh' }).map((line) => line.text).join('\n');
};

/** Everything that has to hold for any program at all. */
function verify(source: string) {
  const analysis = analyze(source);
  const verdict = Object.fromEntries(analysis.runs.map((item) => [item.id, suVerdict(item, analysis.reference)])) as Record<SuVersionId, string>;
  expect(['same', 'limited']).toContain(verdict.javac);
  expect(['same', 'limited']).toContain(verdict.basic);
  for (const { code: methods, bytes, result } of analysis.runs) {
    if (!methods) continue;
    expect(bytes).toBe([...methods.values()].reduce((sum, method) => sum + method.bytes, 0));
    // An object made with `new` exists before its number is known; the program may stop in between.
    if (!result!.error) expect(result!.allocated).toBeLessThanOrEqual(result!.boxed);
    for (const method of methods.values()) {
      // Every jump lands on an instruction, and every slot lies inside the frame.
      const starts = new Set(method.code.map((instr) => instr.pc));
      for (const instr of method.code) if (instr.target !== undefined) expect(starts.has(instr.target), `${method.name} ${instr.pc}`).toBe(true);
      expect(Math.max(-1, ...method.slots.map((slot) => slot.slot))).toBeLessThan(Math.max(1, method.locals));
    }
  }
  // Nothing sweet is left in the plain version: only assignments, steps of its own loops and basic loops.
  const plain = lowerProgram(parseSugar(source), 'basic').functions.flatMap((fn) => printFunction(fn).map((line) => line.text)).join('\n');
  expect(plain.split('\n').filter((line) => /\+\+|--(?!\d)|[-+*/%]=|\bassert\b|for \([^;]*\) \{/.test(line))).toEqual([]);
  // The names a compiler adds carry a $ in every version but the careless one.
  for (const id of ['javac', 'basic', 'twice'] as const) {
    for (const rewrite of lowerProgram(parseSugar(source), id).rewrites) for (const temp of rewrite.temps) expect(temp.name).toContain('$');
  }
  return analysis;
}

describe('lowering syntactic sugar', () => {
  it('writes the same bytecode as javac 21 for every preset', () => {
    expect(Object.keys(javap).sort()).toEqual(desugarPresets.map((item) => item.id).sort());
    for (const [id, methods] of Object.entries(javap)) {
      const own = run(analyze(code(id)), 'javac').code!;
      expect([...own.keys()].sort(), id).toEqual(Object.keys(methods).sort());
      for (const [name, text] of Object.entries(methods)) expect(own.get(name)!.code.map((instr) => `${instr.pc}: ${instrText(instr)}`).join(' | '), `${id} ${name}`).toBe(text);
    }
  });

  it('gives every preset the results its question is about', () => {
    const table = Object.fromEntries(desugarPresets.map((item) => {
      const analysis = verify(item.code);
      expect(analysis.frames.length, item.id).toBeLessThanOrEqual(SU_PLACE_LIMIT + 10);
      expect(analysis.frames.at(-1)!.kind).toBe('complete');
      return [item.id, [outputs(analysis), verdicts(analysis).map((word, index) => (word === 'same' ? '' : analysis.runs[index].id)).filter(Boolean)]];
    }));
    const same = (text: string) => Array.from({ length: 5 }, () => text);
    expect(table).toEqual({
      'de-target': [['25 30 10', '25 30 10', '35 30 10', '25 30 10', '25 30 10'], ['twice']],
      'de-loop': [['115', '115', '115', '100', '115'], ['clash']],
      'de-list': [['3 4 5 3', '3 4 5 3', '3 4 5 3', 'blocked', '3 4 5 3'], ['clash']],
      'de-load': [['3 3', '3 3', '3 3 3 3 3 3 3 3', '3 3', '3 3'], ['twice']],
      'de-box': [['true false true true', 'true false true true', 'true false true true', 'true false true true', 'false false true true'], ['fresh']],
      'de-varargs': [same('6 7 16'), []],
      'de-assert': [same('32 5'), []],
      'de-width': [same('-386 32500'), []],
    });
    expect(desugarPresets[0].id).toBe('de-target');
  });

  it('counts what each way costs', () => {
    const cost = (id: string) => analyze(code(id)).runs.map((item) => [item.result?.steps, item.bytes, item.temps]);
    expect(cost('de-target')).toEqual([[61, 74, 0], [78, 94, 5], [79, 82, 1], [61, 74, 0], [61, 74, 0]]);
    expect(cost('de-loop')).toEqual([[67, 51, 3], [76, 52, 3], [153, 61, 1], [41, 51, 3], [67, 51, 3]]);
    expect(analyze(code('de-box')).runs.map((item) => [item.result!.boxed, item.result!.allocated])).toEqual([[6, 4], [6, 4], [6, 4], [6, 4], [6, 6]]);
  });

  it('rewrites a loop over an array and a loop over a list', () => {
    expect(lowered('int[] a = {1};\nfor (int x : a) { print(x); }')).toBe(
      'int[] a = new int[]{1};\nfor (int[] arr$ = a, int len$ = arr$.length, int i$ = 0; i$ < len$; ++i$) {\n  int x = arr$[i$];\n  {\n    print(x);\n  }\n}');
    expect(lowered('for (Integer x : List.of(1)) { print(x); }')).toContain('for (Iterator i$ = List.of(Integer.valueOf(1)).iterator(); i$.hasNext();) {\n  Integer x = (Integer)i$.next();');
    // The step of a javac loop stays an iinc; the plain version writes it out.
    expect(lowered('int[] a = {1};\nfor (int x : a) { print(x); }', 'basic')).toContain('i$ = i$ + 1');
  });

  it('keeps what one instruction can do and rewrites the rest', () => {
    // An int cell stays for dup2; an Integer cell needs its number taken out, so the place goes into variables.
    expect(lowered('int[] a = {1};\na[0] += 2;')).toContain('a[0] += 2;');
    expect(listing(analyze('int[] a = {1};\na[0] += 2;'))).toContain('dup2');
    expect(lowered('Integer[] a = {1};\na[a.length - 1] += 2;')).toContain('(let Integer[] arr$ = a; int idx$ = a.length - 1');
    // A constant index can be written twice without harm.
    expect(lowered('Integer[] a = {1};\na[0] += 2;')).not.toContain('idx$');
    expect(listing(analyze('int i = 0;\ni += 100;\ni -= 200;\ni += 40000;\nprint(i);'))).toEqual(expect.arrayContaining(['iinc 0, 100', 'iinc_w 0, -200', 'ldc int 40000']));
  });

  it('settles constant parts and conditions before any code is written', () => {
    const analysis = analyze(code('de-assert'));
    expect(listing(analysis)).not.toContain('sipush 1000');
    expect(analysis.simplified.map((item) => item.rule).sort()).toEqual(['fold', 'fold', 'fold', 'fold', 'fold', 'prune', 'prune', 'prune']);
    expect(analysis.places.map((place) => place.rewrite.after.join(' '))).toEqual([
      ';', 'if (!$assertionsDisabled && !(total > 3 && check(total))) throw new AssertionError();', 'if (!$assertionsDisabled && !(total > 9)) throw new AssertionError();',
    ]);
    expect(run(analysis, 'javac').result).toMatchObject({ output: ['32', '5'], error: 'assert 的条件不成立（AssertionError）。', line: 10 + 3 });
    // Work that has to happen keeps its place even when its result is known.
    expect(outputs(analyze('int next(int x) { print(x); return x; }\nprint(next(1) * 0);\nif (next(2) > 0 || true) { print(3); }'))[0]).toBe('1 0 2 3');
  });

  it('puts numbers in and takes them out where the types say so', () => {
    const boxing = (source: string) => analyze(source).boxing.map((item: Rewrite) => `${item.before} → ${item.after.join(' ')}`);
    expect(boxing('Integer a = 5;\nint b = a;\nprint(a + b);')).toEqual(['5 → Integer.valueOf(5)', 'a → a.intValue()', 'a → a.intValue()']);
    expect(boxing('Integer a = 5;\nprint(a == 5);\nprint(a == a);')).toEqual(['5 → Integer.valueOf(5)', 'a → a.intValue()']);
    expect([-129, -128, 127, 128].map((value) => boxed(value) === boxed(value))).toEqual([false, true, true, false]);
    // null has nothing to take out, in every version.
    const broken = analyze('Integer a = null;\nprint(1);\nprint(a + 1);');
    for (const item of broken.runs) expect(item.result, item.id).toMatchObject({ output: ['1'], error: expect.stringContaining('NullPointerException'), line: 3 });
  });

  it('collects the arguments whose number is not fixed', () => {
    const sum = 'int sum(int... xs) {\n  int total = 0;\n  for (int x : xs) { total += x; }\n  return total;\n}\n';
    expect(lowered(`${sum}print(sum());\nprint(sum(1, 2));\nint[] a = {3};\nprint(sum(a));`)).toBe('print(sum(new int[]{}));\nprint(sum(new int[]{1, 2}));\nint[] a = new int[]{3};\nprint(sum(a));');
    // An int[] is not an array of Integer, but null alone is taken for the array itself, as in Java.
    expect(issue('int count(Integer... xs) { return xs.length; }\nint[] a = {3};\nprint(count(a));').message).toContain('int[]');
    expect(run(analyze('int count(Integer... xs) { return xs.length; }\nprint(count(null));'), 'javac').result!.error).toContain('NullPointerException');
  });

  it('shows how each wrong way goes wrong', () => {
    // Twice: a step inside the brackets happens twice, just as javac 9 did it for strings.
    const twice = analyze('int[] a = {10, 20, 30};\nint i = 0;\na[i++] += 5;\nprint(a[0]);\nprint(i);');
    expect(outputs(twice)).toEqual(['15 1', '15 1', '25 2', '15 1', '15 1']);
    // Clash: only names inside the loop can be caught, and only when they are the ones the compiler used.
    const clash = (source: string) => run(analyze(source), 'clash').lowered.captured.map((item) => `${item.name}@${item.line}`);
    expect(clash(code('de-loop'))).toEqual(['i@3']);
    expect(clash(code('de-loop').replace(/\bi\b/g, 'j'))).toEqual([]);
    expect(run(analyze(code('de-list')), 'clash').blocked!.message).toContain('第 5 行的 i 本来是 int');
    // Fresh: numbers compared as numbers still come out right.
    expect(verdicts(analyze('Integer a = 5;\nInteger b = 5;\nprint(a + 0 == b);\nprint(a <= b);'))).toEqual(['same', 'same', 'same', 'same', 'same']);
    expect(SU_VERSIONS.map(suVersionName)).toEqual(['javac 的做法', '全部改成基本写法', '照抄两遍（故意写错）', '临时变量用普通名字（故意写错）', '装箱每次都新建（故意写错）']);
  });

  it('answers the challenge the way the notebook says', () => {
    const changed = analyze(code('de-target').replace('int[] cells', 'Integer[] cells'));
    expect(run(changed, 'javac').temps).toBe(4);
    const [, second, third] = changed.places.map((place) => place.rewrite);
    expect(second.temps.map((temp) => temp.name)).toEqual(['arr$', 'idx$']);
    expect(third.temps.map((temp) => temp.name)).toEqual(['arr$2', 'old$']);
    expect(changed.places[0].rewrite.kept).toBe(true);
    expect(desugarLesson.answer).toContain('一共 4 个');
    expect(outputs(changed)[0]).toBe('25 30 10');
    // The quiz: the expression after the colon is worked out once.
    expect(outputs(analyze(code('de-load')))[0].split(' ')).toHaveLength(2);
    expect(desugarLesson.quiz.correct).toBe(0);
  });

  it('explains mistakes at the place where they are', () => {
    expect(issue('int x = 1;\nprint(y);')).toMatchObject({ message: '没有声明过叫 y 的变量。', text: 'y' });
    expect(issue('List<int> a = List.of(1);\nprint(1);').message).toContain('List<Integer>');
    expect(issue('for (int x : 5) { print(x); }')).toMatchObject({ message: '冒号后面要一个数组或者列表，5 的类型却是 int。', text: '5' });
    expect(issue('final int x = 1;\nx += 1;').message).toBe('x 写了 final，不能再改。');
    expect(issue('while (true) { print(1); }\nprint(2);')).toMatchObject({ message: '这一句永远执行不到，Java 不让它通过编译。', text: 'print(2);' });
    expect(issue('int f(int x) { if (x > 0) { return 1; } }\nprint(f(1));').message).toBe('f 有的路走到最后也没有 return。');
    expect(issue('Integer a = 1;\nboolean b = true;\nprint(a == b);')).toMatchObject({ message: '这里要 int，b 的类型却是 boolean。', text: 'b' });
    expect(issue('Integer a = 1;\nint[] b = {1};\nprint(a == b);').message).toBe('Integer 和 int[] 不能比较是不是同一个。');
    expect(issue('int f() { return 1; }').message).toContain('还没有主程序');
    expect(issue('print(1)').message).toBe('期望「;」，实际读到「EOF」。');
    expect(issue(`print(1);${' '.repeat(SU_LIMITS.source)}`).message).toContain('2000');
    expect(issue('print(9999999999);').message).toContain('2147483647');
  });

  it('stops programs that would not end', () => {
    for (const source of ['while (true) { int x = 1; }', 'int f(int x) { return f(x + 1); }\nprint(f(0));', 'for (int i = 0; i < 300; i++) { print(i); }', 'int[] a = new int[65];\nprint(a.length);']) {
      const analysis = analyze(source);
      expect(analysis.reference.limited, source).toBe(true);
      expect(verdicts(analysis), source).toEqual(['limited', 'limited', 'limited', 'limited', 'limited']);
    }
    // A negative size is a mistake of the program and not a limit of this page.
    expect(analyze('int n = -1;\nint[] a = new int[n];\nprint(a.length);').reference).toMatchObject({ error: '数组的长度不能是 -1。' });
  });

  it('keeps the meaning of 1500 random programs', { timeout: 60_000 }, () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 1500; seed++) {
      const analysis = verify(randomSugarSource(seed));
      verdicts(analysis).forEach((word, index) => seen.add(`${analysis.runs[index].id} ${word}`));
      for (const item of [...analysis.places.map((place) => place.rewrite), ...analysis.boxing, ...analysis.simplified]) seen.add(item.rule);
    }
    // The programs are varied enough to meet every rule and every way to go wrong.
    expect([...seen]).toEqual(expect.arrayContaining(['array-loop', 'list-loop', 'varargs', 'compound', 'step', 'assert', 'prune', 'fold', 'box', 'unbox', 'twice wrong', 'clash wrong', 'clash blocked', 'fresh wrong']));
  });
});
