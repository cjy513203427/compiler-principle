import { describe, expect, it } from 'vitest';
import { specializeLesson, specializePresets } from '../content/specialize';
import { jdRun } from './dispatch';
import { BOOL, FLOAT, INT, JL_BUILTIN, JL_LIMITS, parseJulia, type JlLibrary, type JlOperator, type JlProgram } from './julialang';
import { Inference, spLower, spName, spOf, type SpMode } from './juliainfer';
import { analyzeSpecialize, spEndText, spIntrinsics, spMade, spRun, spText, spVerdict, SP_SHOWN, SP_SMALL, SP_VERSIONS, type SpAnalysis, type SpCompiled, type SpVersionId } from './specialize';
import recorded from './specialize.julia.json';
import { randomSpecialize } from './specialize.random';

// The outputs, the inferred types and the intrinsic functions come from Julia 1.13.5 itself (specialize.julia.json).

const analyze = (code: string): SpAnalysis => {
  const result = analyzeSpecialize(code);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
};
const run = (analysis: SpAnalysis, id: SpVersionId) => analysis.runs.find((item) => item.id === id)!;
const preset = (id: string) => specializePresets.find((item) => item.id === id)!.code;
const listing = (code: SpCompiled) => code.blocks.flatMap((block) => [...block.lines.map((line) => `${spText(line)}: ${spMade(line, code.lines.get(line.id)!)}`), spEndText(block.end)]);
const made = (analysis: SpAnalysis, id: SpVersionId, name: string) => listing(run(analysis, id).compiled.find((code) => code.instance.method.name === name)!);
/** The function `name` inferred for arguments of these types. */
const infer = (program: JlProgram, name: string, types: string[], mode: SpMode = 'julia') => {
  const table = (wanted: string) => program.methods.filter((method) => method.name === wanted);
  const args = types.map((type) => spOf([...JL_BUILTIN, ...program.types].find((item) => item.name === type)!));
  return new Inference(mode, table).infer(table(name).find((method) => method.types.length === args.length)!, args);
};

describe('specialize', () => {
  it('prints and infers what Julia does', () => {
    expect(recorded.programs.length).toBe(specializePresets.length + 40);
    let asked = 0;
    for (const { name, output, types } of recorded.programs) {
      const source = name.startsWith('random') ? randomSpecialize(Number(name.split(' ')[1])) : preset(name);
      const program = parseJulia(source, 'specialize');
      expect(spRun(program, 'types').output, name).toEqual(output);
      for (const line of types) {
        const [, method, list, answer] = line.match(/^(\w+)\((.*?)\) (.*)$/)!;
        const { result, variables } = infer(program, method, list.split(', '));
        const mine = [...variables].filter(([variable]) => variable.index >= 0).map(([variable, known]) => `${variable.name}::${spName(known)}`).sort((a, b) => (a < b ? -1 : 1));
        expect([spName(result), ...mine].join(' '), `${name}: ${line}`).toBe(answer);
        asked++;
      }
    }
    expect(asked).toBeGreaterThan(150);
  });

  it('knows the intrinsic functions behind the operators', () => {
    const byName = { Int64: INT, Float64: FLOAT, Bool: BOOL };
    expect(Object.keys(recorded.intrinsics).length).toBe(37);
    for (const [question, answer] of Object.entries(recorded.intrinsics)) {
      const [, name, list] = question.match(/^(.+)\((.*)\)$/)!;
      expect(spIntrinsics(name as JlOperator | JlLibrary, list.split(',').map((type) => byName[type as keyof typeof byName])), question).toEqual(answer ? answer.split(',') : []);
    }
    expect(spIntrinsics('+', [BOOL, INT])).toBeUndefined();
  });

  it('gives the right result in every version except the careless one, for random programs', () => {
    let wrong = 0;
    for (let seed = 2000; seed < 2150; seed++) {
      const program = parseJulia(randomSpecialize(seed), 'specialize');
      const right = jdRun(program, 'multi');
      for (const { id } of SP_VERSIONS) {
        const mine = spRun(program, id);
        if (right.limited || mine.limited) continue;
        const same = JSON.stringify([mine.output, mine.error]) === JSON.stringify([right.output, right.error]);
        if (id === 'careless') wrong += same ? 0 : 1;
        else expect(same, `${seed} ${id}`).toBe(true);
      }
    }
    expect(wrong).toBeGreaterThan(0);
  });

  it('keeps the promises of the presets', () => {
    for (const { id, code } of specializePresets) {
      const analysis = analyze(code);
      expect(analysis.runs.map((item) => spVerdict(analysis, item)), id).toEqual(['same', 'same', id === 'sp-total' ? 'different' : 'same', 'same', 'same']);
    }
    const foo = analyze(preset('sp-foo'));
    expect(run(foo, 'types')).toMatchObject({ calls: 4, checks: 0, lookups: 4, dropped: 0 });
    expect(run(foo, 'types').compiled.map(listing)).toEqual([['x + y: add_int', 'return %1'], ['x + y: add_float', 'return %1'], ['x + y: sitofp → add_float', 'return %1']]);
    expect(run(foo, 'one')).toMatchObject({ dropped: 1, compiled: [{}, {}] });

    const total = analyze(preset('sp-total'));
    expect(run(total, 'careless').output).toEqual(['6', '4886673877607907328']);
    expect(run(total, 'types')).toMatchObject({ output: ['6', '7.5'], checks: 3 });
    expect(run(total, 'types').compiled.map((code) => spName(code.instance.result))).toEqual(['Int64', 'Union{Float64, Int64}']);
    expect(run(analyze(preset('sp-stable')), 'types')).toMatchObject({ output: ['6', '7.5'], checks: 0 });

    // Only one of the two branches is left, and the small function disappears.
    const half = analyze(preset('sp-isa'));
    expect(run(half, 'types').compiled.slice(1).map(listing)).toEqual([['x isa Int64: 已经知道是 true，不用算', 'div(x, 2): checked_sdiv_int', 'return %2'], ['x isa Int64: 已经知道是 false，不用算', 'x / 2.0: div_float', 'return %3']]);
    expect(run(half, 'inline')).toMatchObject({ calls: 1, compiled: [{ copied: ['half'], size: 4 }] });

    const field = analyze(preset('sp-field'));
    expect(run(field, 'types').compiled.map((code) => listing(code)[2])).toEqual(['%1 + %2: 运行时按类型查方法', '%1 + %2: add_float']);
    const root = analyze(preset('sp-root'));
    expect(made(root, 'types', 'use')[1]).toBe('%1 * 2.0: 看一眼类型，2 种情况各有一段代码');
    expect(made(root, 'types', 'better')[1]).toBe('%1 * 2.0: mul_float');
    const inline = analyze(preset('sp-inline'));
    expect([run(inline, 'types').calls, run(inline, 'inline').calls]).toEqual([16, 1]);
    expect(made(inline, 'inline', 'sum_norms').join('\n')).not.toContain('直接调用');
  });

  it('answers the challenge and the quiz', () => {
    const changed = (type: string) => analyze(preset('sp-field').replace('Loose\n  value\n', `Loose\n  value::${type}\n`));
    expect(run(changed('Real'), 'types').compiled.map((code) => listing(code)[2])[0]).toBe('%1 + %2: 运行时按类型查方法');
    expect(spName(run(changed('Real'), 'types').compiled[0].instance.result)).toBe('Any');
    const [loose, tight] = run(changed('Float64'), 'types').compiled.map(listing);
    expect(loose).toEqual(tight);
    expect(specializeLesson.quiz.correct).toBe(0);
    expect(run(analyze(preset('sp-foo')), 'types').compiled.length).toBe(3);
  });

  it('looks at a loop until nothing changes', () => {
    const visits = run(analyze(preset('sp-total')), 'types').compiled[1].instance.visits;
    expect(visits.map((visit) => [visit.block + 1, visit.time])).toEqual([[1, 1], [2, 1], [3, 1], [2, 2], [3, 2], [4, 1]]);
    const at = (index: number) => [...visits[index].before].map(([variable, known]) => `${variable.name}::${spName(known)}`).find((item) => item.startsWith('s'));
    expect([at(1), at(3)]).toEqual(['s::Int64', 's::Union{Float64, Int64}']);
    // A function that calls itself is gone through again with what the first time found.
    const countdown = run(analyze(preset('sp-countdown')), 'types').compiled[0].instance;
    expect([countdown.rounds, spName(countdown.result)]).toEqual([2, 'Nothing']);
    const program = parseJulia('f(n) = n <= 0 ? 0 : 0.5 + f(n - 1)', 'specialize');
    expect(infer(program, 'f', ['Int64'])).toMatchObject({ rounds: 3 });
    expect(spName(infer(program, 'f', ['Int64']).result)).toBe('Union{Float64, Int64}');
    expect(spName(infer(program, 'f', ['Int64'], 'once').result)).toBe('Int64');
  });

  it('lowers if, while, && and ? to blocks', () => {
    const [method] = parseJulia('function f(x, y)\n  while x > 0 && y > 0\n    x = x - 1\n  end\n  x > y ? x : y\nend', 'specialize').methods;
    const { blocks } = spLower(method.body, method.variables);
    expect(blocks.map((block) => [...block.lines.map(spText), spEndText(block.end)])).toEqual([
      ['goto #2'], ['x > 0', '%1 ? goto #3 : goto #5'], ['y > 0', '%2 ? goto #4 : goto #5'], ['x = x - 1', 'goto #2'],
      ['x > y', '%4 ? goto #6 : goto #7'], ['t1 = x', 'goto #8'], ['t1 = y', 'goto #8'], ['return t1'],
    ]);
  });

  it('copies only small functions, and none into itself', () => {
    const big = `big(x) = ${Array.from({ length: SP_SMALL + 2 }, () => 'x').join(' + ')}\nuse(x) = big(x)\nprintln(use(1))`;
    expect(run(analyze(big), 'inline').compiled.map((code) => code.copied)).toEqual([[], []]);
    expect(run(analyze(preset('sp-countdown')), 'inline').compiled).toMatchObject([{ copied: [] }]);
    // Printing inside a copied function still happens, in the same order.
    const talk = analyze('function say(x)\n  println(x)\n  x + 1\nend\nf(x) = say(say(x)) * say(10)\nprintln(f(1))');
    expect(run(talk, 'inline')).toMatchObject({ output: ['1', '2', '10', '33'], calls: 1 });
    // A copied function with a loop and a return in the middle.
    const find = analyze('function first(n)\n  i = 1\n  while i < 9\n    if i * i > n\n      return i\n    end\n    i = i + 1\n  end\n  0\nend\nf(n) = first(n) + first(n * 2)\nprintln(f(10))');
    expect(run(find, 'inline').output).toEqual(run(find, 'interpret').output);
  });

  it('shows a limited number of steps and ends well in every case', () => {
    const { frames } = analyze(preset('sp-total'));
    expect(frames.map((frame) => frame.kind)).toEqual(['lowered', ...Array(6).fill('visit'), 'version', ...Array(6).fill('visit'), 'version', 'complete']);
    const many = analyze(`f(x, y) = x + y\n${['1', '1.5', 'true'].flatMap((a) => ['1', '1.5', 'true'].map((b) => `println(f(${a}, ${b}))`)).join('\n')}`);
    expect(run(many, 'types').compiled.length).toBe(9);
    expect(many.frames.filter((frame) => frame.kind === 'version').length).toBe(SP_SHOWN.versions);
    expect(analyze('println(1)').frames.map((frame) => frame.kind)).toEqual(['complete']);
    const stopped = analyze('f(x) = div(x, 0)\nprintln(1)\nprintln(f(2))');
    expect(run(stopped, 'types')).toMatchObject({ output: ['1'], error: expect.stringContaining('整数除以 0') });
    expect(analyze('function f(n)\n  while true\n    n = n + 1\n  end\nend\nf(1)').runs.every((item) => item.limited)).toBe(true);
    expect(run(analyze('f(n) = f(n + 1)\nf(1)'), 'types').limited).toBe(true);
    expect(analyzeSpecialize('x'.repeat(JL_LIMITS.source + 1))).toMatchObject({ ok: false, issue: { stage: 'specialize', message: '程序最多 2000 个字符。' } });
  });

  it('forgets compiled code when a method is added', () => {
    const later = analyze('g(x) = 1\nf(x) = g(x)\nprintln(f(2))\ng(x) = 2\nprintln(f(2))\ng(x::Int64) = 3\nprintln(f(2))');
    for (const item of later.runs) expect(item.output, item.id).toEqual(['1', '2', '3']);
  });
});
