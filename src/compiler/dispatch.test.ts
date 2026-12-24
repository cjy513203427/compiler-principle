import { describe, expect, it } from 'vitest';
import { dispatchLesson, dispatchPresets } from '../content/dispatch';
import { analyzeDispatch, jdBest, jdMoreSpecific, jdPlaces, jdRun, jdVerdict, jlCallText, JD_VERSIONS, type JdAnalysis, type JdVersionId } from './dispatch';
import recorded from './dispatch.julia.json';
import { randomDispatch, randomValues } from './dispatch.random';
import { jlFloat, JL_LIMITS, parseJulia } from './julialang';

// The expected outputs come from Julia 1.13.5 itself (dispatch.julia.json): each program ran in a module of its own.

const analyze = (code: string): JdAnalysis => {
  const result = analyzeDispatch(code);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
};
const run = (analysis: JdAnalysis, id: JdVersionId) => analysis.runs.find((item) => item.id === id)!;
const preset = (id: string) => dispatchPresets.find((item) => item.id === id)!.code;
const issue = (code: string) => {
  const result = analyzeDispatch(code);
  if (result.ok) throw new Error('no issue');
  return { message: result.issue.message, text: code.slice(result.issue.start, result.issue.end) };
};
/** The kind of error Julia reports for each message of the page. */
const KINDS: [RegExp, string][] = [
  [/分不出哪个更具体/, 'Ambiguous'], [/没有合适的方法|不能变成/, 'NoMethod'], [/整数除以 0/, 'DivideError'], [/不能准确地变成/, 'InexactError'],
  [/sqrt 不能用于负数/, 'DomainError'], [/还没有定义|还没有值/, 'UndefVarError'], [/条件要是/, 'TypeError'], [/没有叫 .* 的字段/, 'FieldError'],
];
const kindOf = (message?: string) => message && (KINDS.find(([pattern]) => pattern.test(message))?.[1] ?? message);

describe('dispatch', () => {
  it('prints what Julia prints, stops where Julia stops and finds the same ambiguities', () => {
    const source = (name: string) => {
      const [kind, seed] = name.split(' ');
      return kind === 'random' ? randomDispatch(Number(seed)) : kind === 'values' ? randomValues(Number(seed)) : preset(name);
    };
    expect(recorded.length).toBe(dispatchPresets.length + 80);
    for (const item of recorded as { name: string; output: string[]; error?: string; ambiguous?: string[] }[]) {
      const analysis = analyze(source(item.name));
      for (const id of ['multi', 'cached'] as const) {
        expect(run(analysis, id).output, item.name).toEqual(item.output);
        expect(kindOf(run(analysis, id).error), item.name).toBe(item.error);
      }
      if (item.error) continue;
      const pairs = analysis.functions.flatMap(({ name, ambiguous }) => ambiguous.map(({ a, b }) => `${name} ${[a, b].map((method) => jlCallText('', method.types)).sort().join(' ')}`));
      expect(pairs.sort(), item.name).toEqual([...(item.ambiguous ?? [])].sort());
    }
  });

  it('keeps the promises of the presets', () => {
    const verdicts = (id: string) => {
      const analysis = analyze(preset(id));
      return JD_VERSIONS.map((version) => jdVerdict(analysis, run(analysis, version.id)));
    };
    expect(verdicts('jd-foo')).toEqual(['same', 'same', 'same', 'same', 'same']);
    expect(verdicts('jd-meet')).toEqual(['different', 'different', 'different', 'same', 'same']);
    expect(verdicts('jd-tie')).toEqual(['refused', 'different', 'different', 'same', 'same']);
    expect(verdicts('jd-vec')).toEqual(['same', 'same', 'same', 'same', 'same']);
    expect(verdicts('jd-order')).toEqual(['same', 'same', 'different', 'same', 'same']);
    expect(verdicts('jd-later')).toEqual(['refused', 'refused', 'different', 'same', 'same']);
    expect(verdicts('jd-twice')).toEqual(['different', 'same', 'different', 'same', 'same']);
    expect(verdicts('jd-loop')).toEqual(['refused', 'refused', 'same', 'same', 'same']);

    const meet = analyze(preset('jd-meet'));
    expect(run(meet, 'static').output).toEqual(['any two shapes', 'any two shapes', 'any two shapes']);
    expect(run(meet, 'single').output).toEqual(['a circle and a shape', 'a circle and a shape', 'any two shapes']);
    expect(run(meet, 'multi').output).toEqual(['two circles', 'a circle and a shape', 'any two shapes']);
    expect(jdPlaces(meet, run(meet, 'multi'))[0]).toMatchObject({ line: 16, text: 'meet(x, y)' });
    expect(jdPlaces(meet, run(meet, 'single'))[0].known!.map((type) => type.name)).toEqual(['Shape', 'Shape']);
    expect(jdPlaces(meet, run(meet, 'multi'))[0].ran.map((method) => method.id)).toEqual([3, 2, 1]);

    // 30 calls of area, two methods: looked at once per kind of argument.
    const loop = analyze(preset('jd-loop'));
    expect(run(loop, 'multi')).toMatchObject({ calls: 31, looked: 61, noted: 0 });
    expect(run(loop, 'cached')).toMatchObject({ calls: 31, looked: 5, noted: 28 });
    // The notes are dropped when a method is added.
    expect(run(analyze(preset('jd-later')), 'cached')).toMatchObject({ output: ['unknown', '8 bytes', '64 bits'], noted: 0 });
  });

  it('answers the challenge, the quiz and the examples of the walkthrough', () => {
    const tie = preset('jd-tie');
    const more = 'meet(x::Circle, y::Circle) = "two circles"\n';
    const last = tie.replace('\nprintln', `\n${more}\nprintln`);
    const first = tie.replace('meet(x::Circle, y::Shape)', `${more}meet(x::Circle, y::Shape)`);
    for (const code of [last, first]) expect(run(analyze(code), 'multi')).toMatchObject({ output: ['circle first', 'circle second', 'two circles'], error: undefined });
    expect(run(analyze(last), 'first').output[2]).toBe('circle first');
    expect(run(analyze(first), 'first').output[2]).toBe('two circles');
    expect(dispatchLesson.quiz.correct).toBe(0);
    const quiz = 'f(x::Real, y::Int64) = 1\nf(x::Int64, y::Real) = 2\n';
    expect(run(analyze(`${quiz}println(f(1, 2))`), 'multi').error).toBe('f(::Int64, ::Int64) 有几个方法都合适，分不出哪个更具体。');
    expect(run(analyze(`${quiz}f(x::Int64, y::Int64) = 3\nprintln(f(1, 2))`), 'multi').output).toEqual(['3']);
    const vec = analyze(preset('jd-vec').replace(/println[^]*/, 'println(2 * Vec(1, 2))'));
    expect(run(vec, 'multi').output).toEqual(['Vec(2.0, 4.0)']);
    expect(dispatchLesson.walkthrough![6].example).toContain('Vec(2.0, 4.0)');
  });

  it('shows every kind of call, but calls with known types only twice', () => {
    const loop = analyze(preset('jd-loop'));
    const calls = loop.frames.flatMap((frame) => (frame.kind === 'call' ? [frame.call] : []));
    expect(calls.map((call) => [call.name, call.types[0].name, call.known])).toEqual([['total', 'Int64', false], ['area', 'Square', false], ['area', 'Circle', false], ['area', 'Square', true], ['area', 'Circle', true]]);
    const tie = analyze(preset('jd-tie')).frames.flatMap((frame) => (frame.kind === 'call' ? [frame.call] : []));
    expect(tie[2]).toMatchObject({ chosen: undefined, tied: [{ id: 1 }, { id: 2 }] });
    expect(tie[0].rows.map((row) => row.fits)).toEqual([[true, true], [true, false]]);
    // A program that ends with an error still has its last frame.
    expect(analyze('f(x::Int64) = 1\nf("a")').frames.map((frame) => frame.kind)).toEqual(['types', 'methods', 'call', 'complete']);
    expect(analyze('println(1)').frames.map((frame) => frame.kind)).toEqual(['types', 'complete']);
  });

  it('decides by subtyping, argument by argument', () => {
    const { methods } = parseJulia('f(x::Int64, y) = 1\nf(x::Real, y::Real) = 2\nf(x::Real, y) = 3\nf(x::Real) = 4', 'dispatch');
    const types = methods.map((method) => method.types);
    expect(jdMoreSpecific(types[0], types[2])).toBe(true);
    expect(jdMoreSpecific(types[0], types[1])).toBe(false);
    expect(jdMoreSpecific(types[1], types[0])).toBe(false);
    expect(jdMoreSpecific(types[0], types[0])).toBe(false);
    expect(jdMoreSpecific(types[3], types[2])).toBe(false);
    expect(jdBest(methods.slice(0, 3))).toBeUndefined();
    expect(jdBest([methods[2], methods[0]])).toBe(methods[0]);
  });

  it('gives the same result with and without notes, for random programs', () => {
    for (let seed = 1000; seed < 1200; seed++) {
      const program = parseJulia(randomDispatch(seed), 'dispatch');
      const [multi, cached] = [jdRun(program, 'multi'), jdRun(program, 'cached')];
      expect([cached.output, cached.error, cached.calls], String(seed)).toEqual([multi.output, multi.error, multi.calls]);
      expect(cached.looked, String(seed)).toBeLessThanOrEqual(multi.looked);
    }
  });

  it('writes numbers the way Julia does', () => {
    expect([5, 0.1, 1e5, 123456, 1e6, 1234567, 0.0001, 0.00001, 1e22, -0, 5.300000000000001].map(jlFloat))
      .toEqual(['5.0', '0.1', '100000.0', '123456.0', '1.0e6', '1.234567e6', '0.0001', '1.0e-5', '1.0e22', '-0.0', '5.300000000000001']);
    expect(run(analyze('println(9223372036854775807 + 1)\nprintln(7 / 2)\nprintln(-7 % 3)\nprintln(div(-7, 2))\nprintln(1 == 1.0)'), 'multi').output)
      .toEqual(['-9223372036854775808', '3.5', '-1', '-3', 'true']);
  });

  it('reports what it does not support, at the right place', () => {
    expect(issue('f(x) = [x]')).toEqual({ message: '本页的方言没有 [ ]，请换一种写法。', text: '[' });
    expect(issue('f(x::Shape) = 1')).toEqual({ message: '还没有定义类型 Shape；Julia 要求类型先定义、后使用。', text: 'Shape' });
    expect(issue('struct A\n  x\nend\nstruct B <: A\n  y\nend')).toEqual({ message: 'A 是具体类型，不能再有子类型；Julia 只允许抽象类型有子类型。', text: 'A' });
    expect(issue('+(a::Int64, b::Int64) = 1').message).toContain('import Base: +');
    expect(issue('Base.:+(a::Int64, b::Int64) = 1').message).toContain('至少要有一个参数是你自己定义的类型');
    expect(issue('Base.:<(a, b) = 1').message).toBe('本页只能给 + - * / 加方法。');
    expect(issue('f(x) = 1\nprintln(g(1))')).toEqual({ message: '没有叫 g 的函数。', text: 'g' });
    expect(issue('println(x ? 1 : 2)').message).toBe('x 没有赋过值。');
    expect(issue('println(true ?1 : 2)').message).toBe('Julia 要求 ? 和 : 的两边都有空格。');
    expect(issue('x = 1\nf() = x').message).toBe('函数里不能用最外层的变量 x，请当作参数传进来。');
    expect(issue('function f(n)\n  while n > 0\n    t = n\n    n = n - 1\n  end\n  t\nend').message).toContain('出了循环就没有了');
    expect(issue('abstract type A end\nprintln(A())').message).toBe('A 是抽象类型，不能造出它的值。');
    expect(issue('println("$x")').message).toContain('不能用 $ 插入值');
    expect(issue('println(2x)').message).toContain('请写出 *');
    expect(issue('function f(x)\n  x').message).toBe('少了一个 end。');
    expect(issue('for i in 1').message).toBe('本页的方言没有 for，请换一种写法。');
    expect(run(analyze('println(1 isa Int64 && !(1.5 isa Integer))\nprintln(isa(2, Real))\nprintln(1 + 1 isa Float64)'), 'multi').output).toEqual(['true', 'true', 'false']);
    expect(issue('println(1 < 2 isa Bool)').message).toContain('连着写的比较');
    expect(issue('println(1 < 2 < 3)').message).toContain('连着写的比较');
    expect(issue(Array.from({ length: JL_LIMITS.methods + 1 }, (_, index) => `f${index}(x) = 1`).join('\n')).message).toBe('最多写 20 个方法。');
    expect(issue('x'.repeat(JL_LIMITS.source + 1)).message).toBe('程序最多 2000 个字符。');
  });

  it('stops endless programs and says so', () => {
    const endless = analyze('function f(n)\n  while true\n    n = n + 1\n  end\nend\nf(1)');
    expect(run(endless, 'multi')).toMatchObject({ limited: true, error: '执行超过 20000 步，已停止。检查循环和递归能不能结束。' });
    expect(run(analyze('f(n) = f(n + 1)\nf(1)'), 'multi')).toMatchObject({ limited: true, error: '函数调用超过 60 层，已停止。' });
    expect(jdVerdict(endless, run(endless, 'first'))).toBe('limited');
    expect(run(analyze('println(f(1))\nf(x) = x'), 'multi').error).toBe('f 这时还没有定义。');
    expect(run(analyze('f(x) = x ? 1 : 2\nf(3)'), 'multi').error).toBe('条件要是 true 或 false，得到的却是 3。');
    expect(run(analyze('struct A\n  x::Int64\nend\nprintln(A(2.0))\nprintln(A(1.5))'), 'multi')).toMatchObject({ output: ['A(2)'], error: '1.5 不能准确地变成 Int64。' });
  });
});
