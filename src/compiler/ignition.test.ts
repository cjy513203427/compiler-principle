import { describe, expect, it } from 'vitest';
import { ignitionLesson, ignitionPresets } from '../content/ignition';
import { randomIgnitionProgram } from './ignition.random';
import { analyzeIgnition, IG_SHOWN, igBeside, igMnemonic, igReading, igVerdict, type IgAnalysis, type IgCode, type IgVersionId } from './ignition';
import { igAll, ignitionCode } from './ignitioncode';
import { IG_LIMITS, parseIgnition } from './ignitionlang';
import v8 from './ignition.v8.json';

function analyze(source: string): IgAnalysis {
  const result = analyzeIgnition(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (source: string) => {
  const result = analyzeIgnition(source);
  if (result.ok) throw new Error('expected a message');
  return { message: result.issue.message, text: source.slice(result.issue.start, result.issue.end) };
};
const code = (id: string) => ignitionPresets.find((item) => item.id === id)!.code;
const run = (analysis: IgAnalysis, id: IgVersionId) => analysis.runs.find((item) => item.id === id)!;
const memory = (analysis: IgAnalysis, id: IgVersionId) => run(analysis, id).counts.reads + run(analysis, id).counts.writes;
const listing = (analysis: IgAnalysis, id: IgVersionId, name: string) => run(analysis, id).listings.find((item) => item.code.fn.name === name)!.code as IgCode;
const texts = (made: IgCode) => made.list.map(igMnemonic);
const hex = (made: IgCode) => made.list.map((item) => item.bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')).join(' ');

describe('bytecode', () => {
  // Recorded with Node 22 (V8 12.4): node --no-lazy --print-bytecode, the outermost code wrapped in a function main;
  // "plain" adds --no-ignition-reo --no-ignition-elide-noneffectful-bytecodes. Functions got names of their own for that.
  it('is the same as that of V8, byte for byte', () => {
    expect(Object.keys(v8).filter((id) => id.startsWith('ig-')).sort()).toEqual(ignitionPresets.map((item) => item.id).sort());
    expect(Object.keys(v8)).toHaveLength(32);
    for (const [id, recorded] of Object.entries(v8)) {
      const source = id.startsWith('ig-') ? code(id) : randomIgnitionProgram(Number(id.slice(7)));
      const analysis = analyze(source);
      expect(analysis.right.output.join(' '), id).toBe(recorded.output);
      const functions = recorded.functions as Record<string, Record<'v8' | 'plain', { registers: number; bytes: string; text?: string }>>;
      expect(Object.keys(functions).sort()).toEqual(igAll(analysis.program).map((fn) => fn.name ?? 'main').sort());
      for (const fn of igAll(analysis.program)) {
        for (const mode of ['v8', 'plain'] as const) {
          const made = ignitionCode(fn, { optimize: mode === 'v8' });
          const real = functions[fn.name ?? 'main'][mode];
          expect(hex(made), `${id} ${fn.name} ${mode}`).toBe(real.bytes);
          expect(made.registers).toBe(real.registers);
          if (real.text) expect(texts(made).join(' | ')).toBe(real.text);
        }
      }
    }
  });

  it('gives the listings the lesson shows', () => {
    const add = listing(analyze(code('ig-add')), 'v8', 'add');
    expect(texts(add)).toEqual(['Ldar a1', 'Add a0, [0]', 'Return']);
    expect(hex(add)).toBe('0b04 3b0300 ae');
    expect(texts(listing(analyze(code('ig-add')), 'plain', 'add'))).toEqual(['Ldar a0', 'Star0', 'Ldar a1', 'Add r0, [0]', 'Return']);
    expect(texts(listing(analyze(code('ig-change')), 'v8', 'change'))).toEqual(['Mov a0, r0', 'Mov a1, a0', 'Ldar a0', 'Sub r0, [0]', 'Return']);
    const wide = hex(listing(analyze(code('ig-wide')), 'v8', 'bytes')).split(' ');
    for (const bytes of ['0c', '0d64', '000de803', '010d409c0000']) expect(wide).toContain(bytes);
    // r20 is the 27th word below the frame pointer, and only r0 to r15 have an opcode of their own.
    const many = `function f(a) {\n${Array.from({ length: 21 }, (_, index) => `let v${index} = a;`).join('\n')}\nreturn v20 - 3;\n}\nprint(f(1));`;
    const plain = hex(listing(analyze(many), 'plain', 'f')).split(' ');
    expect(plain).toContain('18e5');
    expect(plain).toContain('ba');
    expect(texts(listing(analyze(many), 'v8', 'f')).slice(-2)).toEqual(['SubSmi [3], [0]', 'Return']);
    expect(texts(listing(analyze('function f(a) {\n  return f(a);\n}\nprint(1);'), 'v8', 'f'))).toContain('CallUndefinedReceiver1 r0, a0, [2]');
  });

  it('never gets longer by leaving out moves', () => {
    let shorter = 0;
    for (let seed = 1; seed <= 600; seed++) {
      let program;
      try {
        program = parseIgnition(randomIgnitionProgram(seed));
      } catch {
        continue;
      }
      for (const fn of igAll(program)) {
        const [plain, optimized] = [ignitionCode(fn, { optimize: false }), ignitionCode(fn, { optimize: true })];
        expect(optimized.list.length).toBeLessThanOrEqual(plain.list.length);
        expect(optimized.registers).toBeLessThanOrEqual(plain.registers);
        if (optimized.list.length < plain.list.length) shorter++;
        // Side by side, every instruction appears once and in order.
        const rows = igBeside(plain, optimized);
        expect(rows.flatMap((row) => row.plain)).toEqual(plain.list);
        expect(rows.flatMap((row) => row.v8)).toEqual(optimized.list);
      }
    }
    expect(shorter).toBeGreaterThan(800);
  });
});

describe('five machines', () => {
  it('all compute what the program says, except the careless one', () => {
    let wrong = 0;
    const sum = { stack: 0, three: 0, plain: 0, v8: 0 };
    for (let seed = 1; seed <= 900; seed++) {
      const result = analyzeIgnition(randomIgnitionProgram(seed));
      if (!result.ok || result.analysis.right.limited) continue;
      const { analysis } = result;
      for (const item of analysis.runs) {
        if (item.id !== 'careless') expect(['same', 'limited'], `${item.id} ${analysis.source}`).toContain(igVerdict(item, analysis.right));
        else if (igVerdict(item, analysis.right) === 'different') wrong++;
      }
      if (analysis.right.error || analysis.runs.some((item) => item.result.limited)) continue;
      // The machine with three operands needs the fewest instructions, the accumulator the fewest accesses to the frame.
      expect(run(analysis, 'three').counts.steps).toBeLessThanOrEqual(Math.min(run(analysis, 'stack').counts.steps, run(analysis, 'v8').counts.steps));
      expect(memory(analysis, 'v8')).toBeLessThanOrEqual(Math.min(memory(analysis, 'stack'), memory(analysis, 'three')));
      for (const id of ['stack', 'three', 'plain', 'v8'] as const) sum[id] += memory(analysis, id);
    }
    expect(wrong).toBeGreaterThan(2);
    expect(sum.v8 * 2).toBeLessThan(sum.stack);
    expect(sum.v8).toBeLessThan(sum.plain);
  });

  it('shows what the presets promise', () => {
    const all = Object.fromEntries(ignitionPresets.map(({ id, code: source }) => [id, analyze(source)]));
    for (const [id, analysis] of Object.entries(all)) {
      expect(analysis.right.error, id).toBeUndefined();
      for (const item of analysis.runs) expect(igVerdict(item, analysis.right), `${id} ${item.id}`).toBe(id === 'ig-change' && item.id === 'careless' ? 'different' : 'same');
      expect(analysis.frames[0].kind).toBe('layout');
      expect(analysis.trace.length).toBeGreaterThan(2);
      expect(analysis.trace.length).toBeLessThanOrEqual(IG_SHOWN.steps);
    }
    expect(run(all['ig-change'], 'careless').result.output).toEqual(['0', '4']);
    // Counts named in the notes: as many instructions as a stack machine, less than half of its accesses.
    for (const id of ['ig-loop', 'ig-fib']) expect(memory(all[id], 'v8') * 2).toBeLessThan(memory(all[id], 'stack'));
    const count = (id: string, version: IgVersionId, name: string) => run(all[id], version).listings.find((item) => item.code.fn.name === name)!.code;
    expect([count('ig-add', 'stack', 'add').list.length, count('ig-add', 'stack', 'add').bytes]).toEqual([4, 6]);
    expect([count('ig-add', 'three', 'add').list.length, count('ig-add', 'three', 'add').bytes]).toEqual([2, 6]);
    expect(texts(listing(all['ig-swap'], 'v8', 'swap')).slice(0, 3)).toEqual(['Mov a0, r0', 'Mov a1, a0', 'Mov r0, a1']);
    // Conditions become jumps: no true or false is ever put into the accumulator, and there is no code for ! or &&.
    expect(texts(listing(all['ig-logic'], 'v8', 'inside')).join(' ')).not.toMatch(/LdaTrue|LdaFalse|LogicalNot|ToBoolean/);
    expect(texts(listing(all['ig-logic'], 'v8', 'inside')).filter((text) => text.startsWith('Jump')).map((text) => text.split(' ')[0])).toEqual(['JumpIfFalse', 'JumpIfTrue']);
  });

  it('answers the challenge and the quiz as the lesson does', () => {
    const analysis = analyze(code('ig-change').replace('a - (a = b)', 'a - (b = a)'));
    expect(texts(listing(analysis, 'v8', 'change'))).toEqual(['Mov a0, a1', 'Ldar a1', 'Sub a0, [0]', 'Return']);
    expect(igVerdict(run(analysis, 'careless'), analysis.right)).toBe('same');
    expect(texts(listing(analyze('function f(a) {\n  return a - 3;\n}\nprint(f(9));'), 'v8', 'f'))).toEqual(['Ldar a0', 'SubSmi [3], [0]', 'Return']);
    const made = listing(analyze(code('ig-change')), 'v8', 'change');
    expect(igReading(made, made.list[3])).toBe('累加器 = r0 - 累加器');
    expect(ignitionLesson.quiz.correct).toBe(0);
  });
});

describe('replay', () => {
  it('follows the first call with the values of the accumulator and the registers', () => {
    const { trace, frames } = analyze(code('ig-swap'));
    expect(trace.map((item) => [igMnemonic(item.code.list[item.index]), item.acc, ...item.params, ...item.registers])).toEqual([
      ['Mov a0, r0', undefined, 1, 2, 1, undefined], ['Mov a1, a0', undefined, 2, 2, 1, undefined], ['Mov r0, a1', undefined, 2, 1, 1, undefined],
      ['Ldar a0', 2, 2, 1, 1, undefined], ['MulSmi [10], [1]', 20, 2, 1, 1, undefined], ['Star1', 20, 2, 1, 1, 20],
      ['Ldar r0', 1, 2, 1, 1, 20], ['Add r1, [0]', 21, 2, 1, 1, 20], ['Return', 21, 2, 1, 1, 20],
    ]);
    expect(frames.filter((frame) => frame.kind === 'step').at(-1)!.message).toContain('返回 21。');
  });

  it('goes into calls and comes back', () => {
    const { trace, frames } = analyze(code('ig-wide'));
    // four calls bytes.
    expect(Math.max(...trace.map((item) => item.depth))).toBe(1);
    const { trace: fib, frames: shown } = analyze(code('ig-fib'));
    expect(Math.max(...fib.map((item) => item.depth))).toBeGreaterThan(3);
    expect(fib).toHaveLength(IG_SHOWN.steps);
    expect(shown.some((frame) => frame.message.startsWith('进入第 2 层调用'))).toBe(true);
    expect(frames.length).toBeGreaterThan(trace.length);
    const back = analyze('function one() {\n  return 1;\n}\nfunction two() {\n  return one() + 1;\n}\nprint(two());');
    expect(back.frames.some((frame) => frame.message.startsWith('回到第 1 层：函数 two。累加器里是返回值 1。'))).toBe(true);
  });

  it('works without any function, and with an error in the middle', () => {
    const { trace, runs, right } = analyze('let x = 2;\nprint(x * 3);');
    expect(right.output).toEqual(['6']);
    expect(trace[0].fn.name).toBeUndefined();
    expect(trace.length).toBeGreaterThan(4);
    const wrong = analyze('function f(a) {\n  let b;\n  return a + b;\n}\nprint(1);\nprint(f(1));');
    expect(wrong.right.error).toBeTruthy();
    expect(wrong.right.output).toEqual(['1']);
    for (const item of [...runs.map((entry) => [entry, right] as const), ...wrong.runs.map((entry) => [entry, wrong.right] as const)]) expect(igVerdict(...item)).toBe('same');
    expect(analyze('print(0 * -1);').right.output).toEqual(['0']);
  });
});

describe('limits and messages', () => {
  it('stops programs that do not end', () => {
    const endless = analyze('while (true) {\n  let a = 1;\n}');
    for (const item of endless.runs) expect(igVerdict(item, endless.right)).toBe('limited');
    expect(run(endless, 'v8').counts.steps).toBe(IG_LIMITS.steps);
    const deep = analyze('function f(n) {\n  return f(n + 1);\n}\nprint(f(0));');
    expect(deep.right.limited).toBe(true);
    expect(deep.right.error).toContain(String(IG_LIMITS.calls));
    const loud = analyze('while (true) {\n  print(1);\n}');
    expect(loud.right.output).toHaveLength(IG_LIMITS.prints);
  });

  it('says where a program goes beyond the dialect', () => {
    expect(issue('print(x);').text).toBe('x');
    expect(issue('const a = 1;\na = 2;').text).toBe('a');
    expect(issue('function f(a) {\n  return a;\n}\nprint(f());').message).toContain('1');
    expect(issue('print(2147483648);').text).toBe('2147483648');
    expect(issue(Array.from({ length: IG_LIMITS.functions + 1 }, (_, index) => `function f${index}() {\n}`).join('\n')).message).toContain(String(IG_LIMITS.functions));
    expect(issue('let x = 1;\nfunction f() {\n  return x;\n}\nprint(f());').text).toBe('x');
    expect(issue(`function f(a) {\n${'  a = a * a + a - 1;\n'.repeat(40)}  return a;\n}\nprint(f(1));`).message).toContain(String(IG_LIMITS.code));
    expect(issue('function f() {\n}\nlet g = f;').message).toBe('f 是函数，本页只能调用它。');
    expect(analyze('').right.output).toEqual([]);
    for (const bad of ['let', 'let a = 1', 'print(1', 'if (1) print(2);', 'f(1);', 'let a = [1];', 'let a = "x";', '}', 'function f(a, a) {\n}\nprint(1);', 'let a = 1;\nlet a = 2;']) expect(analyzeIgnition(bad).ok, bad).toBe(false);
  });
});
