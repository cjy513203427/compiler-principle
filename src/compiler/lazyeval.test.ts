import { describe, expect, it } from 'vitest';
import { lazyevalLesson, lazyevalPresets } from '../content/lazyeval';
import { HS_LIBRARY } from './hslibrary';
import { HS_LIMITS, HS_WAYS, analyzeLazyEval, hsJudged, hsListing, hsPieces, hsPrinted, hsRunOf, hsUnit, hsVerdict, hsWhy, type HsAnalysis, type HsRun, type HsWayId } from './lazyeval';
import { randomHsProgram } from './lazyeval.random';

const analyze = (source: string) => { const result = analyzeLazyEval(source); if (!result.ok) throw new Error(`${result.issue.message}\n${source}`); return result.analysis; };
const problem = (source: string) => { const result = analyzeLazyEval(source); if (result.ok) throw new Error(`no problem in ${source}`); return `${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`; };
const preset = (id: string) => lazyevalPresets.find((item) => item.id === id)!.code;
const prints = (run: HsRun | undefined) => run && hsPrinted(run).join(' | ');
const traces = (run: HsRun | undefined) => run && run.log.filter((item) => item.kind === 'trace').map((item) => item.text).join(' ');
const each = <X>(source: string | HsAnalysis, look: (run: HsRun) => X) => { const analysis = typeof source === 'string' ? analyze(source) : source; return Object.fromEntries(HS_WAYS.map(({ id }) => { const run = hsRunOf(analysis, id); return [id, run && look(run)]; })) as Record<HsWayId, X | undefined>; };
const need = (source: string) => hsRunOf(analyze(source), 'need')!;
/** What a run printed, and how it ended. */
const whole = (run: HsRun) => [...hsPrinted(run), ...(run.end ? [`!! ${run.end.message}`] : [])].join(' | ');
/** Which parameters are certainly used: S, or L where they stay suspended. */
const letters = (analysis: HsAnalysis, name: string) => analysis.strictness.global(name)!.strict.map((is) => (is ? 'S' : 'L')).join('');
const code = (analysis: HsAnalysis, way: HsWayId, owner: string) => { const unit = hsUnit(analysis, way); return hsPieces(unit, owner).map((piece) => hsListing(unit, piece).map((line) => line.text)); };
/** The states of all suspensions at an event, e.g. `f 4=16`. */
const shown = (run: HsRun, event: number) => run.events[event].suspended.map((item) => `${item.text}${item.state === 'done' ? `=${item.value}` : item.state === 'busy' ? '…' : ''}`);

/** The presets, unchanged except for an import, compiled by GHC 9.4.7 without optimization: what they print, and their traces. */
const REAL: Record<string, [string, string]> = {
  'hs-g': ['0 | 32', ''],
  'hs-unless': ['3 | 0', ''],
  'hs-squares': ['[1,4,9] | 9', ''],
  'hs-fibs': ['5 | [0,1,1,2,3,5]', ''],
  'hs-sum': ['15', ''],
  'hs-fact': ['120 | 120', ''],
  'hs-sorted': ['1', ''],
  'hs-tree': ['Node (Node Leaf 3 Leaf) 5 (Node Leaf 7 Leaf) | Node (Node Leaf 3 Leaf) 5 (Node (Node Leaf 6 Leaf) 7 Leaf)', ''],
  'hs-trace': ['22 | 5', 'twice g f'],
  'hs-loop': ['[1,1,1]', '<<loop>>'],
};
/** Random programs, compiled in the same way with operators that look at their left operand first. */
const REAL_RANDOM: [number, string, string][] = [
  [30001, 'Pair 4 9 | True | 5', '6 2 2 2 1'],
  [30004, 'Pair 5 0 | -1 | Node (Node (Node Leaf 0 Leaf) 5 Leaf) 5 (Node (Node Leaf 0 Leaf) 0 Leaf)', '2 3 4 5'],
  [30009, 'False | 4 | 1', '3 7 5 6'],
  [30012, 'Pair (-8) (-8) | Pair 1 1 | Node (Node (Node Leaf 4 Leaf) 0 (Node Leaf 0 Leaf)) 2 (Node Leaf 1 Leaf)', '4 5 6 7'],
  [30021, 'Node (Node Leaf (-1) (Node Leaf 1 Leaf)) 3 (Node Leaf (-1) (Node Leaf 4 Leaf)) | Pair 2 0 | [-2,2]', '3 4 5 1 2 7'],
  [30022, '0 | Node (Node Leaf 2 Leaf) 0 (Node Leaf 0 (Node Leaf 0 Leaf))', '5 6 7 8 9'],
  [30023, 'Node (Node Leaf 10 Leaf) 0 (Node Leaf (-1) Leaf) | Node (Node Leaf 2 Leaf) 2 (Node Leaf 5 Leaf)', '5 4 4 4 7 8 9'],
  [30024, 'Pair 0 0 | 2 | True', '2 2 6 7'],
  [30025, 'Pair 0 0 | Pair (-1) 3 | False', '6 1 1 8 4 9 1 1 1 10'],
  [30038, 'Node (Node Leaf 1 Leaf) 0 Leaf | False | Node Leaf 0 Leaf', '4 2 3 8 11 2 3'],
  [30046, '0 | [2] | Node (Node Leaf 4 Leaf) 2 (Node Leaf 5 Leaf)', '8 6 7 9'],
  [30049, 'Pair (-1) (-1) | Node (Node Leaf 0 (Node (Node Leaf 3 Leaf) 8 (Node Leaf 3 Leaf))) 2 Leaf', '5 6 7 4 2 2 8 9'],
  [30050, '4 | Node (Node (Node Leaf 1 Leaf) (-2) (Node Leaf 4 Leaf)) 2 Leaf', '10 11 2 3 12 9'],
  [30057, '5 | Node (Node Leaf 2 Leaf) (-2) Leaf', '9 10 3 4 5'],
  [30065, 'Pair 1 3 | 4 | True', '6 7 8 4 9 10'],
  [30066, '[1,0] | [-1,-1,-1,-1,-1] | Node (Node (Node Leaf 4 Leaf) 1 Leaf) 3 (Node (Node Leaf 0 Leaf) 1 Leaf)', '3 6 7 8'],
  [30086, '[] | [-1,9,7] | Pair 3 3', '2 5 3 4 6 7'],
  [30093, 'True | 2 | Pair 2 4', '8 7 9 10 11'],
  [30103, 'Node (Node (Node Leaf 1 Leaf) 0 Leaf) 0 (Node (Node Leaf 2 Leaf) (-2) Leaf) | True | True', '2 3 4 5'],
  [30119, '4 | [0,0,0,0] | Pair 4 1', '11 5 12 14 13 15 16 5 6'],
  [30123, 'Node (Node Leaf 1 Leaf) 1 (Node Leaf 1 (Node Leaf 1 Leaf)) | 1', '4 1 1 1'],
  [30124, 'Pair 5 2 | 0 | Node Leaf 0 (Node (Node Leaf 0 Leaf) 0 Leaf)', '3 4 5 6 7'],
  [30127, 'Pair 0 0 | 0 | []', '2 3 2 3 4'],
  [30134, '-3', '4 5 3 2 2 3'],
];
/** What GHC finds about the parameters of random programs with -O1 and -ddump-str-signatures. */
const REAL_STRICT: [number, string][] = [
  [31001, 'f1:SLL f2:SL f3:SL f4:LL'],
  [31002, 'f1:LS f2:L f3:LSLL f4:SS'],
  [31003, 'f1:SL f2:LS f3:S f4:SLLL'],
  [31004, 'f1:SLL f2:S f3:SSL f4:SLL f5:LSL'],
  [31005, 'f1:SSL f2:LSL f3:LS f4:SL f5:LSLL'],
  [31006, 'f1:LSL f2:LSLS f3:LSLS f4:SLL f5:SLL'],
  [31007, 'f1:LS f2:S f3:SLLL f4:SS f5:SLL'],
  [31008, 'f1:LS f2:LS f3:SL f4:SS f5:S'],
  [31009, 'f1:S f2:SLL f3:LS'],
  [31010, 'f1:LLL f2:SLL f3:LSS f4:SS f5:SLLL'],
  [31011, 'f1:SL f2:LSL f3:LLSS'],
  [31012, 'f1:LSLL f2:SLLL f3:SLS f4:LS'],
  [31013, 'f1:SLL f2:SLS'],
  [31014, 'f1:SLS f2:SLLL f3:SSL f4:LS'],
  [31015, 'f1:SL f2:SLLL'],
  [31016, 'f1:LL f2:SL f3:LS'],
  [31017, 'f1:S f2:LSLL f3:SL f4:LLS f5:L'],
  [31018, 'f1:SL f2:LL f3:LS'],
  [31019, 'f1:LL f2:SL f3:SL f4:LLS f5:SS'],
  [31021, 'f1:SL f2:SS f3:LL f4:LS'],
  [31022, 'f1:SLL f2:LLL'],
  [31023, 'f1:LSLS f2:SL f3:LS f4:SLSL'],
  [31024, 'f1:LLS f2:SLS f3:LSS f4:SS'],
  [31025, 'f1:SLS f2:LSL f3:LLS f4:S'],
];

describe('lazy evaluation', () => {
  it('prints what GHC prints, in the same order', () => {
    expect(lazyevalPresets.map((item) => item.id)).toEqual(Object.keys(REAL));
    for (const { id, code: source } of lazyevalPresets) {
      const run = need(source);
      expect(prints(run), id).toBe(REAL[id][0]);
      expect(run.end ? run.end.message.slice(0, 8) : traces(run), id).toBe(REAL[id][1]);
    }
    for (const [seed, text, marks] of REAL_RANDOM) {
      const run = need(randomHsProgram(seed));
      expect([prints(run), traces(run), run.end], `${seed}`).toEqual([text, marks, undefined]);
    }
  });

  it('calls a parameter certainly used only where GHC does', () => {
    let same = 0;
    let weaker = 0;
    for (const [seed, text] of REAL_STRICT) {
      const analysis = analyze(randomHsProgram(seed, false));
      for (const [name, real] of text.split(' ').map((item) => item.split(':'))) [...letters(analysis, name)].forEach((letter, index) => {
        if (letter === real[index]) same++;
        else { expect(letter, `${seed} ${name}`).toBe('L'); weaker++; }
      });
    }
    expect([same, weaker]).toEqual([235, 5]);
  });

  it('gives the numbers the lesson speaks of', () => {
    const g = analyze(preset('hs-g'));
    expect(each(g, (run) => [run.steps, run.suspended, run.touched, run.evaluations])).toEqual({ value: [58, 0, 0, 0], name: [134, 10, 9, 22], need: [58, 6, 5, 5], strict: [39, 2, 1, 1] });
    expect(letters(g, 'g')).toBe('SL');
    // Only the second f 4 is computed: once by need, and twice by name.
    const count = (run: HsRun) => run.events.filter((event) => event.kind === 'done' && event.suspended[event.about! - 1].text === 'f 4').length;
    expect(count(hsRunOf(g, 'need')!)).toBe(1);

    const unless = each(preset('hs-unless'), whole);
    expect(unless).toEqual({ value: '3 | !! 除数是 0。', name: '3 | 0', need: '3 | 0', strict: '3 | 0' });

    // Three squares are computed, and the third is not computed again.
    expect(each(preset('hs-squares').replace('x * x', 'trace "square" (x * x)'), traces)).toMatchObject({ name: 'square square square square', need: 'square square square', strict: 'square square square' });
    expect(hsVerdict(analyze(preset('hs-squares')), 'value')).toBe('endless');

    const fibs = analyze(preset('hs-fibs'));
    expect(hsUnit(fibs, 'value').impossible).toBeTruthy();
    expect(hsRunOf(fibs, 'need')!.ring).toBe(true);

    const sum = analyze(preset('hs-sum'));
    expect(each(sum, (run) => [run.steps, run.suspended, run.evaluations, run.depth])).toEqual({ value: [26, 0, 0, 2], name: [127, 10, 30, 7], need: [67, 10, 10, 11], strict: [26, 0, 0, 2] });
    expect(code(sum, 'strict', 'sumTo').flat().some((line) => line.includes('suspend'))).toBe(false);
    // The stack grows with n by need, and stays as it is with the analysis.
    const deep = (n: number) => { const all = each(preset('hs-sum').replace('sumTo 0 5', `sumTo 0 ${n}`), (run) => run.depth); return [all.need! - 2 * n, all.strict]; };
    expect([deep(5), deep(50), deep(200)]).toEqual([[1, 2], [1, 2], [1, 2]]);
    expect(each(preset('hs-fact').replace('  print (fact 5)\n', ''), (run) => run.depth).strict).toBe(2);

    const sorted = need(preset('hs-sorted'));
    expect([sorted.suspended, sorted.touched]).toEqual([9, 6]);

    const [text, numbers] = [JSON.stringify(lazyevalLesson), [26, 67, 10, 5, 3]];
    for (const number of numbers) expect(text).toContain(String(number));
  });

  it('answers the challenge and the quiz', () => {
    const changed = preset('hs-sum').replace('then acc', 'then 0');
    const analysis = analyze(changed);
    expect(letters(analysis, 'sumTo')).toBe('LS');
    expect(each(analysis, (run) => [run.suspended, run.touched])).toMatchObject({ need: [10, 5], strict: [5, 0] });
    expect(lazyevalLesson.answer).toContain('10');
    expect(lazyevalLesson.answer).toContain('5');
    expect(lazyevalLesson.quiz.correct).toBe(0);
    const once = need('g :: Bool -> Int -> Int\ng c x = if c then x + x else 0\nf y = trace "f" (y * 4)\nmain = print (g True (f 4))');
    expect([traces(once), prints(once)]).toEqual(['f', '32']);
  });

  it('computes only as far as somebody asks', () => {
    const run = need('main = do\n  let xs = map (* 2) [1..]\n  print (head (tail xs))\n  print (length [undefined, undefined])');
    expect(whole(run)).toBe('4 | 2');
    const at = run.events.findIndex((event) => event.kind === 'print');
    expect(run.events[at].names).toEqual([{ name: 'xs', value: '_ : 4 : _' }]);
    // Shared parts of a tree are the same object, so they are computed once.
    const tree = need(preset('hs-tree'));
    expect(tree.events.filter((event) => event.kind === 'again').length + tree.hidden).toBeGreaterThan(0);
    expect(tree.younger).toBe(8);
    // seq and ! ask for a value at once.
    for (const line of ['go acc n = acc `seq` if n == 0 then acc else go (acc + n) (n - 1)', 'go !acc n = if n == 0 then acc else go (acc + n) (n - 1)', "go acc n = foldl' (+) acc [1..n]"]) expect(need(`${line}\nmain = print (go 0 60)`).depth, line).toBeLessThan(12);
    expect(whole(need('f !x = 1\nmain = print (f undefined)'))).toBe('!! undefined');
    expect(whole(need('f x = 1\nmain = print (f undefined)'))).toBe('1');
  });

  it('writes results back, which makes old objects point to new ones and rings', () => {
    const ones = need('main = do\n  let ones = 1 : ones\n  print (take 3 ones)');
    expect([ones.ring, prints(ones)]).toEqual([true, '[1,1,1]']);
    expect(need('main = do\n  let ones = [1..]\n  print (take 3 ones)').ring).toBe(false);
    const sum = need(preset('hs-sum'));
    expect([sum.ring, sum.younger]).toEqual([false, 0]);
    // Without writing back there is nothing for the write barrier to do.
    for (const { code: source } of lazyevalPresets) expect(hsRunOf(analyze(source), 'name')!.younger).toBe(0);
  });

  it('follows every event', () => {
    const run = need(preset('hs-g'));
    expect(run.events.map((event) => event.kind).join(' ')).toMatch(/^suspend print suspend start /);
    const done = run.events.findIndex((event) => event.kind === 'done' && event.text === '16');
    expect(shown(run, done)[0]).toBe('f 4');
    expect(shown(run, done)[1]).toBe('f 4=16');
    for (const { code: source } of lazyevalPresets) {
      const { frames } = analyze(source);
      expect(frames[0].kind).toBe('function');
      expect(frames.at(-1)!.kind).toBe('complete');
      expect(frames.filter((frame) => frame.kind === 'event').length).toBeLessThanOrEqual(HS_LIMITS.events);
    }
  });

  it('explains the strictness of every function', () => {
    const analysis = analyze(preset('hs-tree'));
    const [insert] = hsJudged(analysis);
    const reasons = hsWhy(analysis, insert);
    expect(reasons[0].depth).toBe(0);
    expect(reasons.map((item) => item.text)).toContain('Node Leaf x Leaf');
    expect(reasons.find((item) => item.text === 'x < y')!.needs).toEqual(['x']);
    // A branch that fails does not count, and neither does a loop without end.
    expect(letters(analyze('f x y = if x > 0 then y else error "no"\nmain = print (f 1 2)'), 'f')).toBe('SS');
    expect(letters(analyze('f x y = if x > 0 then y else 3\nmain = print (f 1 2)'), 'f')).toBe('SL');
    expect(letters(analyze('f x y = if x > 0 then y else f x y\nmain = print (f 1 2)'), 'f')).toBe('SS');
  });

  it('reads the notations of Haskell', () => {
    const cases: [string, string][] = [
      ['print (let f x | x > 9 = 1 | otherwise = 2 in f 3 + f 10)', '3'], ['print $ (`div` 2) 9 + (2 -) 7', '-1'], ['print ((subtract 3 . (* 2)) 5)', '7'],
      ['print ((-7) `div` 2, 1)'.replace(', 1', ''), '-4'], ['print ((-7) `mod` 2)', '1'], ['print (case [1, 2] of { (x:_) -> x; [] -> 0 })', '1'],
      ['print (foldr (:) [] [3, 2, 1] ++ [0])', '[3,2,1,0]'], ['print (Just2 (-1))', 'Just2 (-1)'], ['print (zipWith3 1)', ''], ['print (not True || 2 /= 3 && 1 <= 1)', 'True'], ['print [[1], []]', '[[1],[]]'],
      ['print (sum (filter even [1..10]))', '30'], ['print (takeWhile (< 20) (iterate (* 2) 1))', '[1,2,4,8,16]'],
    ];
    for (const [line, result] of cases.filter(([, result]) => result)) expect(whole(need(`data T = Just2 Int deriving Show\nmain = do\n  ${line}`)), line).toBe(result);
    for (const name of Object.keys(HS_LIBRARY)) expect(problem(`main = print (${name} "x")`).length, name).toBeGreaterThan(0);
  });

  it('says what is wrong, and where', () => {
    const M = '\nmain = print 1';
    expect(problem('')).toBe('要有 main = do，后面写要打印什么。 []');
    expect(problem('main = print (1 + True)')).toBe('这里需要 Int，给的是 Bool。 [True]');
    expect(problem(`f x = y${M}`)).toBe('y 没有定义。 [y]');
    expect(problem(`f x = x x${M}`)).toBe('这里的类型要包含它自己，写不出来。 [x]');
    expect(problem(`f :: a -> a\nf x = x + 1${M}`)).toBe('声明里的类型 a 可以是任何类型，这里却当成了 Int。 [x]');
    expect(problem(`f 1 = 2\nf x y = 3${M}`)).toBe('f 的每一行要有同样多的参数。 [f]');
    expect(problem(`f 1 = 2\ng 1 = 3\nf 2 = 3${M}`)).toBe('f 已经声明过了；同一个函数的几行要挨在一起。 [f]');
    expect(problem(`if = 3${M}`)).toBe('if 是关键字，不能当名字。 [if]');
    expect(problem(`seq x y = 3${M}`)).toBe('seq 是自带的函数，请换一个名字。 [seq]');
    expect(problem('data T = A | B\nmain = print A')).toBe('要打印 T，请在它的声明后面写 deriving Show。 [A]');
    expect(problem('main = print []')).toBe('看不出要打印的是什么类型；请给它写上类型。 [[]]');
    expect(problem('main = print (\\x -> x)')).toBe('函数不能打印。 [\\x -> x]');
    expect(problem('main = print (1 < 2 < 3)')).toBe('这两个比较不能连着写，请加上括号。 [<]');
    expect(problem('main = do\n  let x = 1\n    y = 2\n  print x')).toBe('这里不该有「y」。 [y]');
    expect(problem('main = do\n\tprint 1')).toBe('缩进请用空格，不要用制表符。 [\t]');
    expect(problem('main = putStrLn "x"')).toBe('main 里只能写 print 和 let。 [putStrLn]');
    expect(problem('main = print "x"')).toBe('这里没有字符；双引号的文字只能写在 trace 和 error 后面。 ["x"]');
    expect(problem('main = print [x | x <- [1..3]]')).toBe('这里没有列表推导，请用 map 和 filter。 [|]');
    expect(problem('main = print 99999999999')).toBe('整数要写成十进制，最大 2147483647。 [99999999999]');
    expect(problem(`main = print 1${' '.repeat(HS_LIMITS.source)}`)).toContain(String(HS_LIMITS.source));
    // Nothing nested deeply may get as far as the call stack.
    for (const text of ['('.repeat(1400), '['.repeat(1400), '\\x -> '.repeat(400), 'let x = '.repeat(300), 'if True then '.repeat(200), '- '.repeat(1200), '1 : '.repeat(700), 'f $ '.repeat(700)]) expect(analyzeLazyEval(`main = print (${text}`).ok).toBe(false);
  });

  it('stops a run in time and shows how far it came', () => {
    expect(whole(need('main = do\n  print 1\n  print (5 `div` (1 - 1))'))).toBe('1 | !! 除数是 0。');
    expect(whole(need('main = print (product [1..30])'))).toContain('太大');
    expect(whole(need('main = print (error "no" + 1)'))).toBe('!! no');
    expect(whole(need('f 1 = 2\nmain = print (f 3)'))).toBe('!! f 的几行都对不上');
    expect(need('main = print (length [1..])').end!.kind).toBe('steps');
    const list = need('main = print [1..]');
    expect([list.end!.kind, list.half.startsWith('[1,2,3,')]).toEqual(['text', true]);
    // A long list is no trouble for the stack; by name every number is counted up from 1 again, which takes too long.
    expect(each('main = print (sum [1..400])', prints)).toEqual({ value: '80200', name: '', need: '80200', strict: '80200' });
    expect(each('main = print (sum [1..20])', prints)).toEqual({ value: '210', name: '210', need: '210', strict: '210' });
  });

  it('gives the same results in all four ways, whatever the program', { timeout: 30_000 }, () => {
    const seen: Record<string, number> = {};
    let saved = 0;
    let open = 0;
    for (let seed = 1000; seed < 1300; seed++) {
      // Some of these programs print something whose type stays open; GHC does not take them either.
      const result = analyzeLazyEval(randomHsProgram(seed));
      if (!result.ok) { expect(result.issue.message).toBe('看不出要打印的是什么类型；请给它写上类型。'); open++; continue; }
      const { analysis } = result;
      const real = hsRunOf(analysis, 'need')!;
      for (const { id } of HS_WAYS) { const verdict = hsVerdict(analysis, id); seen[`${id} ${verdict}`] = (seen[`${id} ${verdict}`] ?? 0) + 1; }
      const strict = hsRunOf(analysis, 'strict')!;
      expect(strict.suspended, `${seed}`).toBeLessThanOrEqual(real.suspended);
      saved += real.suspended - strict.suspended;
      expect(real.evaluations, `${seed}`).toBe(real.touched);
      expect(analysis.frames.at(-1)!.kind).toBe('complete');
    }
    expect(open).toBeLessThan(30);
    expect(saved).toBeGreaterThan(100);
    // By name nothing is lost but time; only call by value may compute something that nobody asked for.
    expect(Object.keys(seen).filter((key) => /different|impossible/.test(key)).every((key) => key.startsWith('value')), JSON.stringify(seen)).toBe(true);
    expect(seen['strict endless']).toBeUndefined();
  });
});
