import { describe, expect, it } from 'vitest';
import { levelsLesson, levelsPresets } from '../content/levels';
import { translate } from './levelback';
import { generateBytecode } from './levelcode';
import { allowedOps, measure } from './levelir';
import { parseLevels } from './levellang';
import {
  LV_LEVELS, LV_LIMITS, LV_MODES, LV_ROUTES, analyzeLevels, bodyLines, instrComment, instrText, lvAllowedCount, lvAtLine, lvBusiest, lvChecks, lvLines, lvMangled, lvNesting, lvOps, lvPairs, lvRows, lvShape, lvSourceRows, lvTally,
  type LvAnalysis, type LvLevel, type LvModeId, type LvRouteId, type LvUnit,
} from './levels';
import { randomLevelsProgram } from './levels.random';

const analyze = (source: string) => { const result = analyzeLevels(source); if (!result.ok) throw new Error(`${result.issue.message}\n${source}`); return result.analysis; };
const problem = (source: string) => { const result = analyzeLevels(source); if (result.ok) throw new Error(`no problem in ${source}`); return `${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`; };
const preset = (id: string) => levelsPresets.find((item) => item.id === id)!.code;
const unitOf = (analysis: LvAnalysis, name: string) => analysis.units.find((unit) => unit.name.endsWith(`.${name}`))!;
const text = (unit: LvUnit, level: LvLevel) => lvRows(unit, level).map((row) => '  '.repeat(row.indent) + row.text);
const restoredText = (unit: LvUnit) => bodyLines(unit.restored.fn.body, 'high').map((row) => '  '.repeat(row.indent) + row.text);
const count = (analysis: LvAnalysis, route: LvRouteId, mode: LvModeId, what: 'statements' | 'checks' | 'reads' | 'indirect' = 'statements') => analysis.table[route][mode].count[what];
const main = (body: string, before = '') => `class Main {\n${before}  static void main() {\n${body}  }\n}\n`;
/** FNV-1a over the listing, so that thirty programs' worth of javap output fits here. */
const hash = (listing: string) => { let value = 0x811c9dc5; for (let at = 0; at < listing.length; at++) value = Math.imul(value ^ listing.charCodeAt(at), 0x01000193) >>> 0; return value.toString(16); };
/** The way `javap -v` lists a method: depth of the stack, number of locals, then the instructions. */
const listing = ({ bytecode }: LvUnit) => [`stack=${bytecode.stack} locals=${bytecode.locals}`, ...bytecode.code.map((instr) => `${instr.pc}: ${instrText(instr)}`)].join('\n');

/** What JDK 21.0.x prints for the presets, and the exception that ends them. */
const REAL: Record<string, [prints: string, why?: string]> = {
  'lv-loop': ['12'],
  'lv-book': ['10 12 12'],
  'lv-virtual': ['36'],
  'lv-short': ['2 0'],
  'lv-boolean': ['true true false'],
  'lv-leave': ['2 -1'],
  'lv-calls': ['9 9 4 4 2 2 3'],
  'lv-order': ['6'],
  'lv-sort': ['1 2 4 5'],
  'lv-shape': ['2 11'],
  'lv-trap': ['3 9', 'ArithmeticException: / by zero'],
};
/** Random programs on the same JDK: prints, exception, and a hash of what javap shows for all methods. */
const REAL_RANDOM: [seed: number, prints: string, end: string, code: string][] = [
  [10001, '32633 6 129 2 0', '', '8deef662'],
  [10002, '-147', '', '8523d234'],
  [10003, '0 true 30 -130 0 true -3 -12 -14 0 -1 -40100 3 0 -40100 3 0', '', 'bae2053f'],
  [10004, '2', 'ArithmeticException: / by zero', '1ea7ed84'],
  [10005, '0 6 0', 'ArithmeticException: / by zero', 'de68edad'],
  [10006, '3 false 3 false 3 false 3 false 3 true 0 0 3 -8 0 30 0', '', '12d60c6'],
  [10007, '6 true', '', '91cda149'],
  [10008, '-2 1 true -1 -1 0 0 0 0 -1 -1 0 0 0 0 -1 0 false 6', '', 'cbb76d7b'],
  [10009, '1 0 0 5', 'ArithmeticException: / by zero', 'dca17902'],
  [10011, '-8 false', '', '343e3092'],
  [10012, '6 0 true 0 0 0 6 4 2 0 -2 false', '', '76af6c7c'],
  [10013, '-3', 'ArithmeticException: / by zero', '125f3063'],
  [10014, '0 3 2 1 0 0 0 -4 0 0 -4 0 0 -4 0 0 -4 0 0 -4', '', '74e5b1ad'],
  [10015, '-7 0 -7 -2 -5 -1 false 120 0 -7 1 -7 2 -7 3 -7 4 -7 -3 0 -3 -2 -5 -1 6', '', '619ea08f'],
  [10016, '', '', '1e05cb59'],
  [10017, '5 -1 2 5 5 5 false -7 0 0', '', '2f89c807'],
  [10018, '2 4 -2 -1 0 0 0 0 1 0 2', '', 'd0f6965b'],
  [10019, '715827881 -3', '', '4a54590d'],
  [10020, '', 'ArithmeticException: / by zero', 'be047403'],
  [10021, '', 'ArrayIndexOutOfBoundsException: Index 3 out of bounds for length 2', '2e4e55fb'],
  [10022, '-8 5 true', '', 'f3adbe7'],
  [10023, 'false -1 0 false 3 2 false 7 4 5 true false false -34 4', '', '841499c9'],
  [10024, '-3', '', '97f67bb5'],
  [10025, '18 4 4 3 3 2 2 1 1 0 0 -3', '', 'cc93ce7d'],
  [10026, '', 'ArithmeticException: / by zero', '23d8ec13'],
  [10027, '0 0 6', '', '3fca1b4c'],
  [10028, '0 -1 -2 -3 0 -800 -800', '', '5683e2db'],
  [10029, '', 'ArrayIndexOutOfBoundsException: Index -1 out of bounds for length 1', '883366cb'],
  [10030, '3', 'ArithmeticException: / by zero', '38a759c3'],
  [10031, '-10 false false false false false 6', '', '8f8474af'],
  [10032, '6 0 6 0 6 0 2 5 6 0 true', '', 'a31ab43b'],
  [10033, 'false 0 0 0 0 0 4', '', '201ca20'],
  [10034, 'true 0 true', '', 'a17816a2'],
  [10035, 'true true 0', 'ArithmeticException: / by zero', '6881738f'],
  [10036, '0 0 0 0 0 0', 'ArrayIndexOutOfBoundsException: Index 129 out of bounds for length 3', '9ca82a24'],
  [10037, '4 3 2 1 0 3 0 0 4 3 2 1 0 0 -3 0 -2 0 -1 0 0 4 3 2 1 0 13 20 10 4 3 2 1 0 6 6 3 4 3 2 1 0 3 0 0 4 3 2 1 0 -12', '', '88d644fc'],
  [10038, '-1 0 0 -1 1 1 -1 2 2 -1 3 3 -1 4 4 5 4 3 2 1', 'ArithmeticException: / by zero', '512f8c32'],
  [10039, 'false 0 0', '', '2c8ab364'],
  [10042, '6 0 0 2 0 1 0 1 0 1 0 1 1 1', 'ArithmeticException: / by zero', '9b07497c'],
  [10043, '-4 -4 4 0 -4', 'ArrayIndexOutOfBoundsException: Index -1 out of bounds for length 0', 'fbfe8d09'],
];

describe('the results of JDK 21', () => {
  it('are those of every preset on every route, level and mode', () => {
    expect(Object.keys(REAL)).toEqual(levelsPresets.map((item) => item.id));
    for (const { id, code } of levelsPresets) {
      const analysis = analyze(code);
      const outcomes = [...Object.values(analysis.runs), ...Object.values(analysis.table).flatMap((row) => Object.values(row))];
      expect(outcomes).toHaveLength(LV_LEVELS.length + LV_ROUTES.length * LV_MODES.length);
      for (const { prints, why } of outcomes) expect([prints.join(' '), why], id).toEqual([REAL[id][0], REAL[id][1]]);
      expect(analysis.same).toBe(true);
    }
  });

  it('are those of random programs, down to the last bytecode instruction', () => {
    for (const [seed, prints, end, code] of REAL_RANDOM) {
      const source = randomLevelsProgram(seed);
      const analysis = analyze(source);
      const { high } = analysis.runs;
      expect([high.prints.join(' '), high.why ?? ''], `${seed}\n${source}`).toEqual([prints, end]);
      expect(analysis.same, `${seed}`).toBe(true);
      expect(hash(analysis.units.map(listing).join('\n')), `${seed}\n${source}`).toBe(code);
    }
  });
});

describe('the four levels', () => {
  it('allow fewer opcodes each time and are kept to', () => {
    expect(LV_LEVELS.map(lvAllowedCount)).toEqual([48, 42, 34, 32]);
    LV_LEVELS.slice(1).forEach((level, index) => { const before = new Set(allowedOps(LV_LEVELS[index])); expect(allowedOps(level).every((op) => before.has(op))).toBe(true); });
    for (let seed = 1; seed <= 150; seed++) {
      const result = analyzeLevels(randomLevelsProgram(seed));
      if (!result.ok) continue;
      expect(result.analysis.same, `${seed}`).toBe(true);
      for (const unit of result.analysis.units) {
        for (const level of LV_LEVELS) for (const op of unit.sizes[level].ops.keys()) expect(allowedOps(level), `${seed} ${level}`).toContain(op);
        // Lowering never loses a line, and the lowest level is a list.
        expect(lvLines(unit).length).toBeGreaterThan(0);
        expect(unit.sizes.flat.depth).toBeLessThanOrEqual(3);
        expect(unit.sizes.flat.statements).toBe(unit.levels.flat.body.length);
        expect(lvNesting(unit.levels.flow.body).blocks + lvNesting(unit.straight.body).blocks).toBe(0);
      }
    }
  });

  it('write an array read as in the lesson', () => {
    const analysis = analyze(preset('lv-loop'));
    const unit = analysis.units[analysis.focus];
    expect(unit.name).toBe('Main.positive');
    expect(text(unit, 'high')).toEqual([
      '  dassign %sum 0 (constval i32 0)',
      '  doloop %i (constval i32 0, lt u1 i32 (dread i32 %i, length 1 i32 (dread ref %a)), 1) {',
      '    if (gt u1 i32 (array 1 i32 (dread ref %a, dread i32 %i), constval i32 0)) {',
      '      dassign %sum 0 (add i32 (dread i32 %sum, array 1 i32 (dread ref %a, dread i32 %i)))',
      '    }',
      '  }',
      '  return (dread i32 %sum)',
    ]);
    expect(text(unit, 'flow').slice(1, 5)).toEqual(['  dassign %i 0 (constval i32 0)', '@L0', '  brfalse @L1 (lt u1 i32 (dread i32 %i, length 1 i32 (dread ref %a)))', '  brfalse @L2 (gt u1 i32 (array 1 i32 (dread ref %a, dread i32 %i), constval i32 0))']);
    expect(text(unit, 'flat').slice(7, 13)).toEqual([
      '  assertnonnull (regread ref %a)',
      '  regassign i32 %3 (iread i32 8 (regread ref %a))',
      '  assertbounds (regread i32 %i, regread i32 %3)',
      '  regassign ptr %4 (cvt ptr (regread i32 %i))',
      '  regassign ptr %5 (mul ptr (regread ptr %4, constval ptr 4))',
      '  regassign ptr %6 (add ptr (regread ref %a, regread ptr %5))',
    ]);
    // The snippets of the lesson are cut from these texts.
    const snippets = levelsLesson.walkthrough!.map((item) => item.example ?? '').join('\n');
    expect(snippets).toContain(text(unit, 'flat').slice(8, 13).map((row) => row.trim()).join('\n'));
    expect(LV_LEVELS.map((level) => [unit.sizes[level].statements, unit.sizes[level].depth])).toEqual([[5, 6], [11, 4], [16, 7], [29, 3]]);
    expect(lvBusiest(unit)).toBe(5);
    expect(LV_LEVELS.map((level) => lvAtLine(unit, level, 5).length)).toEqual([2, 3, 7, 18]);
    expect(lvSourceRows(analysis.source, unit.method).map((row) => `${row.line} ${row.text}`)).toEqual(['2 static int positive(int[] a) {', '3   int sum = 0;', '4   for (int i = 0; i < a.length; i++) {', '5     if (a[i] > 0) sum += a[i];', '6   }', '7   return sum;', '8 }']);
  });

  it('take a virtual call apart into two reads and an indirect call', () => {
    const analysis = analyze(preset('lv-virtual'));
    const twice = text(unitOf(analysis, 'twice'), 'flat').join('\n');
    expect(twice).toMatch(/iread ptr 0 \(regread ref %_this\)[\s\S]*iread ptr \d+ \(regread ptr %\d+\)[\s\S]*icallassigned/);
    const ops = lvOps(analysis).flatMap((group) => group.rows);
    const row = (op: string) => ops.find((item) => item.op === op)!.counts.map(({ count: times, allowed }) => (allowed ? times : 'x'));
    expect(row('virtualcall')).toEqual([3, 3, 'x', 'x', 3]);
    expect(row('icall')).toEqual([0, 0, 3, 3, 0]);
    expect(row('doloop')).toEqual([2, 'x', 'x', 'x', 0]);
  });

  it('evaluate a call in a condition before the loop and again at the end of each round', () => {
    const analysis = analyze(preset('lv-calls'));
    const depth = unitOf(analysis, 'depth');
    expect(text(depth, 'high').filter((row) => row.includes('&Main.half'))).toHaveLength(3);
    expect(lvNesting(depth.levels.high.body)).toEqual({ blocks: 3, jumps: 0 });
    expect(analysis.frames[0].message).toContain('循环的条件里有方法调用');
  });
});

describe('from bytecode', () => {
  it('gives the book’s statements for exp and atLeastTen', () => {
    const analysis = analyze(preset('lv-book'));
    const show = (name: string) => { const unit = unitOf(analysis, name); return [lvMangled(unit.method), ...unit.bytecode.code.map(instrComment).map((line) => line.trim()), ...bodyLines(unit.straight.body, 'flow').map((row) => row.text)]; };
    expect(show('exp')).toEqual([
      'LFoo_3B_7Cexp_7C_28II_29I',
      '#INSTIDX : 0||0000:  iload_1', '#INSTIDX : 1||0001:  iconst_3', '#INSTIDX : 2||0002:  imul', '#INSTIDX : 3||0003:  iload_2', '#INSTIDX : 4||0004:  iadd', '#INSTIDX : 5||0005:  iconst_1', '#INSTIDX : 6||0006:  iadd', '#INSTIDX : 7||0007:  ireturn',
      'dassign %Reg2_R 0 (dread ref %_this)',
      'dassign %Reg0_I 0 (constval i32 3)',
      'dassign %Reg0_I 0 (mul i32 (dread i32 %Reg3_I, dread i32 %Reg0_I))',
      'dassign %Reg0_I 0 (add i32 (dread i32 %Reg0_I, dread i32 %Reg4_I))',
      'dassign %Reg1_I 0 (constval i32 1)',
      'dassign %Reg0_I 0 (add i32 (dread i32 %Reg0_I, dread i32 %Reg1_I))',
      'return (dread i32 %Reg0_I)',
    ]);
    expect(show('atLeastTen')).toEqual([
      'LFoo_3B_7CatLeastTen_7C_28I_29I',
      '#INSTIDX : 0||0000:  iload_1', '#INSTIDX : 1||0001:  bipush', '#INSTIDX : 3||0003:  if_icmpge', '#INSTIDX : 6||0006:  bipush', '#INSTIDX : 8||0008:  ireturn', '#INSTIDX : 9||0009:  iload_1', '#INSTIDX : 10||000a:  ireturn',
      'dassign %Reg2_R 0 (dread ref %_this)',
      'dassign %Reg0_I 0 (constval i32 10)',
      'brtrue @label0 (ge i32 i32 (dread i32 %Reg3_I, dread i32 %Reg0_I))',
      'dassign %Reg0_I 0 (constval i32 10)',
      'return (dread i32 %Reg0_I)',
      '@label0',
      'return (dread i32 %Reg3_I)',
    ]);
    expect(restoredText(unitOf(analysis, 'exp')).at(-1)).toBe('  return (add i32 (add i32 (mul i32 (dread i32 %Reg3_I, constval i32 3), dread i32 %Reg4_I), constval i32 1))');
  });

  it('puts every instruction next to its statements', () => {
    for (const { code } of levelsPresets) for (const unit of analyze(code).units) {
      const pairs = lvPairs(unit);
      expect(pairs.flatMap((pair) => pair.instrs)).toEqual(unit.bytecode.code);
      expect(pairs.flatMap((pair) => pair.rows).map((row) => row.text)).toEqual(bodyLines(unit.straight.body, 'flow').map((row) => row.text));
    }
  });

  it('finds loops, conditions and trees again, but no names', () => {
    const shapes = (id: string, name: string) => { const unit = unitOf(analyze(preset(id)), name); return [bodyLines(unit.restored.fn.body, 'high').map(lvShape), lvRows(unit, 'high').map(lvShape)]; };
    for (const [id, name] of [['lv-loop', 'positive'], ['lv-book', 'exp'], ['lv-virtual', 'total'], ['lv-short', 'count'], ['lv-sort', 'sort'], ['lv-trap', 'mean']]) {
      const [again, first] = shapes(id, name);
      expect(again, id).toEqual(first);
    }
    // After a return an else makes no difference, and bytecode does not say whether there was one.
    expect(restoredText(unitOf(analyze(preset('lv-book')), 'atLeastTen'))).toEqual(['  if (lt i32 i32 (dread i32 %Reg3_I, constval i32 10)) {', '    return (constval i32 10)', '  }', '  return (dread i32 %Reg3_I)']);
    const leave = unitOf(analyze(preset('lv-leave')), 'search');
    expect([lvNesting(leave.levels.high.body), lvNesting(leave.restored.fn.body)]).toEqual([{ blocks: 3, jumps: 2 }, { blocks: 2, jumps: 2 }]);
    const depth = unitOf(analyze(preset('lv-calls')), 'depth');
    expect(lvNesting(depth.restored.fn.body)).toEqual({ blocks: 1, jumps: 1 });
    for (const { code } of levelsPresets) for (const unit of analyze(code).units) expect(restoredText(unit).join('\n')).not.toMatch(/\bu1\b/);
  });
});

describe('the optimizations', () => {
  const loop = (head: string, body = 's += a[i];') => main('    int[] a = {1, 2, 3, 4};\n    print(f(a, a, 0, 4));\n', `  static int f(int[] a, int[] b, int k, int n) {\n    int s = 0;\n    ${head} { ${body} }\n    return s;\n  }\n`);
  const outcome = (source: string) => { const analysis = analyze(source); const { high, levels } = unitOf(analysis, 'f'); expect(analysis.same).toBe(true); return `${lvChecks(levels.high.body)}->${lvChecks(high.fn.body)} ${high.kept.map((item) => (item.kind === 'loop' ? item.reason : item.kind)).join(' ')}`.trim(); };

  it('drop bounds checks only when the loop proves them', () => {
    expect(outcome(loop('for (int i = 0; i < a.length; i++)'))).toBe('1->0');
    expect(outcome(loop('for (int i = 2; i < a.length; i++)'))).toBe('1->0');
    expect(outcome(loop('for (int i = 0; i < a.length; i++)', 's += a[i] + b[i];'))).toBe('2->1 index');
    expect(outcome(loop('for (int i = 0; i < a.length; i++)', 'a[i] = a[i] + 1; s += a[a.length - 1 - i];'))).toBe('3->1 index');
    expect(outcome(loop('for (int i = 0; i < n; i++)'))).toBe('1->1 bound');
    expect(outcome(loop('for (int i = 0; i <= a.length - 1; i++)'))).toBe('1->1 bound');
    expect(outcome(loop('for (int i = 0; i < a.length; i += 2)'))).toBe('1->1 step');
    expect(outcome(loop('for (int i = k; i < a.length; i++)'))).toBe('1->1 start');
    expect(outcome(loop('for (int i = 0; i < a.length; i++)', 's += a[i]; a = b;'))).toBe('1->1 writes');
    expect(outcome(loop('while (k < a.length)', 's += a[k]; k++;'))).toBe('1->1 shape');
  });

  it('call directly only when a single method can be meant', () => {
    const analysis = analyze(preset('lv-virtual'));
    expect(unitOf(analysis, 'total').high.notes.map((note) => note.kind)).toEqual(['bounds', 'direct']);
    expect(unitOf(analysis, 'total').high.kept).toMatchObject([{ kind: 'many', count: 2 }]);
    expect(LV_MODES.map((mode) => count(analysis, 'source', mode, 'indirect'))).toEqual([9, 6, 9, 6]);
    // Class names survive in bytecode, so this one also works without the structure.
    expect(LV_MODES.map((mode) => count(analysis, 'straight', mode, 'indirect'))).toEqual([9, 6, 9, 6]);
    // A direct call still has to notice null.
    expect(problemFree('class C { int f() { return 1; } }\nclass Main { static void main() { C c = null; print(c.f()); } }').why).toBe('NullPointerException');
  });
  const problemFree = (source: string) => { const analysis = analyze(source); expect(analysis.same).toBe(true); return analysis.runs.high; };

  it('share repeated work at the low level, but read again after a call', () => {
    const first = unitOf(analyze(preset('lv-order')), 'first');
    expect([lvTally(first.levels.flat.body), lvTally(first.low.fn.body)]).toEqual([{ checks: 4, reads: 4, computes: 8, others: 2 }, { checks: 2, reads: 3, computes: 5, others: 2 }]);
    const sort = unitOf(analyze(preset('lv-sort')), 'sort');
    expect([sort.levels.flat.body.length, sort.low.fn.body.length, sort.low.shared > 0]).toEqual([64, 34, true]);
    for (let seed = 200; seed <= 260; seed++) { const result = analyzeLevels(randomLevelsProgram(seed)); if (result.ok) for (const unit of result.analysis.units) expect(unit.low.fn.body.length).toBeLessThanOrEqual(unit.levels.flat.body.length); }
  });
});

describe('the lesson', () => {
  it('quotes numbers that the page computes', () => {
    const analysis = analyze(preset('lv-loop'));
    const both = LV_ROUTES.map((route) => count(analysis, route, 'both'));
    expect(levelsLesson.misconception).toContain(`执行 ${both[0]} 条语句；从字节码逐条译来的，要 ${both[1]} 条`);
    expect(levelsLesson.misconception).toContain(`又降到 ${both[2]} 条`);
    expect(count(analysis, 'straight', 'high', 'checks')).toBe(count(analysis, 'straight', 'none', 'checks'));
    const changed = analyze(preset('lv-loop').replace('int sum = 0;', 'int sum = 0;\n    int n = a.length;').replace('i < a.length', 'i < n'));
    expect(changed.runs.high.prints).toEqual(analysis.runs.high.prints);
    expect(levelsLesson.answer).toContain(`从 ${count(analysis, 'source', 'high', 'checks')} 次变成 ${count(changed, 'source', 'high', 'checks')} 次`);
    expect(changed.units[0].high.kept).toMatchObject([{ reason: 'bound' }]);
  });

  it('walks through eleven steps for every preset', () => {
    for (const { code } of levelsPresets) {
      const { frames } = analyze(code);
      expect(frames.map((frame) => frame.kind)).toEqual(['high', 'flow', 'memory', 'flat', 'line', 'ops', 'bytecode', 'restored', 'better', 'shared', 'complete']);
      for (const { message } of frames) expect(message).not.toMatch(/undefined|NaN|\{#/);
    }
  });
});

describe('mistakes and limits', () => {
  it('are reported where they are', () => {
    const cases: [source: string, message: string][] = [
      ['', '先写一个类，方法都写在类里。 []'],
      ['class A { }', '要有一个而且只有一个 static 方法 main，程序从它开始。'],
      [main('    int x = 1\n'), '这里应该是「;」'],
      [main('    print(y);\n'), '没有叫 y 的变量或字段。 [y]'],
      [main('    int x;\n'), '声明时就要给初值：'],
      [main('    boolean b = 1;\n'), '需要 boolean，得到的是 int。 [1]'],
      [main('    int x = 2147483648;\n'), '2147483648 超出了 int 的范围。 [2147483648]'],
      [main('    print(010);\n'), '0 开头的数在 Java 里是八进制'],
      [main('    return;\n    print(1);\n'), '这条语句永远执行不到，Java 不允许。'],
      [main('    while (false) { print(1); }\n'), '条件总是 false，循环体永远执行不到'],
      [main('    print(f(1));\n', '  static int f(int a) { if (a > 0) return 1; }\n'), 'f 要返回 int，可是有一条路走到了末尾也没有 return。'],
      [main('    print(f(1, 2));\n', '  static int f(int a) { return a; }\n'), 'f 要 1 个参数，这里给了 2 个。'],
      [main('    A a = new A();\n').replace('class Main', 'abstract class A { abstract int f(); }\nclass Main'), 'A 是 abstract，不能 new。'],
      [`class A extends B { }\nclass B extends A { }\n${main('')}`, '绕了一圈继承了自己'],
      [`abstract class A { abstract int f(); }\nclass B extends A { }\n${main('')}`, 'B 还没有实现 f'],
      [main('    A[] a = new B[2];\n').replace('class Main', 'class A { }\nclass B extends A { }\nclass Main'), '见实验 60'],
      [main('    String s = null;\n'), '没有叫 String 的类。 [String]'],
      [main('    print("a");\n'), '这里没有字符串和字符。'],
      [main('    int x = 1 > 0 ? 1 : 2;\n'), '这里没有条件表达式，请用 if。'],
      [main(`    print(${'('.repeat(LV_LIMITS.depth + 5)}1${')'.repeat(LV_LIMITS.depth + 5)});\n`), '嵌套得太深了'],
    ];
    for (const [source, message] of cases) expect(problem(source), source).toContain(message);
  });

  it('end programs that run too long, always in the same way', () => {
    const cases: [string, string][] = [
      [main('    int i = 0;\n    while (true) i++;\n'), `循环转了超过 ${LV_LIMITS.turns} 圈，停在这里。`],
      [main('    print(f(1));\n', '  static int f(int n) { return f(n + 1); }\n'), `调用嵌套超过 ${LV_LIMITS.frames} 层，停在这里。`],
      [main('    int[] a = new int[100000];\n'), `程序申请的内存超过了 ${LV_LIMITS.bytes} 字节，停在这里。`],
      [main('    for (int i = 0; i < 500; i++) print(i);\n'), `输出超过 ${LV_LIMITS.prints} 个，停在这里。`],
    ];
    for (const [source, why] of cases) { const { runs, same } = analyze(source); expect([runs.high.end, runs.high.why, same], source).toEqual(['limit', why, true]); }
    expect(problem(`${main('')}${' '.repeat(LV_LIMITS.source)}`)).toContain(String(LV_LIMITS.source));
  });

  it('keep Java’s arithmetic and its exceptions', () => {
    const one = (body: string) => { const { runs, same } = analyze(main(body)); expect(same, body).toBe(true); return [runs.high.prints.join(' '), runs.high.why]; };
    expect(one('    int x = 2147483647;\n    x++;\n    print(x);\n    print(-7 / 2);\n    print(-7 % 2);\n    print(x / -1);\n')).toEqual(['-2147483648 -3 -1 -2147483648', undefined]);
    expect(one('    int[] a = new int[2];\n    print(1);\n    print(a[-1]);\n')).toEqual(['1', 'ArrayIndexOutOfBoundsException: Index -1 out of bounds for length 2']);
    expect(one('    int n = -3;\n    int[] a = new int[n];\n')).toEqual(['', 'NegativeArraySizeException: -3']);
    expect(one('    int[] a = null;\n    a[1 / 0] = 2;\n')).toEqual(['', 'ArithmeticException: / by zero']);
  });
});

it('measures what it prints', () => {
  const source = preset('lv-sort');
  const program = parseLevels(source);
  for (const method of program.classes.flatMap((cls) => cls.methods)) {
    const { body } = translate(generateBytecode(method, source));
    expect(measure(body, 'flow').statements).toBe(bodyLines(body, 'flow').length);
  }
});
