import { describe, expect, it } from 'vitest';
import { genericsLesson, genericsPresets } from '../content/generics';
import { GEN_LIMITS } from './genericlang';
import {
  agrees, analyzeGenerics, GEN_COPY_LIMIT, GEN_ENDLESS_LIMIT, GEN_SITE_LIMIT, GEN_TRACE_LIMIT, GEN_VERSIONS, genText, shortKey, sizeText,
  type GenAnalysis, type GenVersionId,
} from './generics';
import { randomGenericSource } from './generics.random';

function analyze(source: string): GenAnalysis {
  const result = analyzeGenerics(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (source: string) => {
  const result = analyzeGenerics(source);
  if (result.ok) throw new Error('expected a mistake');
  return { message: result.issue.message, text: source.slice(result.issue.start, result.issue.end) };
};
const code = (id: string) => genericsPresets.find((item) => item.id === id)!.code;
const preset = (id: string) => verify(code(id));
const run = (analysis: GenAnalysis, id: GenVersionId) => analysis.runs.find((item) => item.id === id)!;
const CORRECT = GEN_VERSIONS.filter((id) => id !== 'careless');
const listing = (analysis: GenAnalysis, id: GenVersionId, unit: string) => analysis.compilations[id].units.get(unit)!.code.map(genText);

/** Everything that has to hold for any program at all. The simulator itself throws when a correct version reads a wrong cell. */
function verify(source: string) {
  const analysis = analyze(source);
  const { reference, compilations } = analysis;
  for (const id of CORRECT) {
    const other = run(analysis, id);
    if (other.blocked) expect(['mono', 'shape']).toContain(id);
    else if (!reference.limited && !other.limited) expect({ id, output: other.output, error: other.error }).toEqual({ id, output: reference.output, error: reference.error });
  }
  const [mono, shape, dict, erase] = CORRECT.map((id) => run(analysis, id));
  expect(mono).toMatchObject({ boxes: 0, objects: 0, casts: 0, indirect: 0, dictReads: 0, dictsBuilt: 0 });
  expect(erase).toMatchObject({ dictReads: 0, dictsBuilt: 0 });
  expect(dict).toMatchObject({ boxes: 0, objects: 0, casts: 0 });
  expect(dict.copies).toBeLessThanOrEqual(analysis.generic.length);
  if (!mono.blocked && !shape.blocked) {
    expect(shape.copies).toBeLessThanOrEqual(mono.copies);
    // Every copy made for a type has exactly one place among the copies made for a layout.
    expect(analysis.groups.flatMap((group) => group.members).sort()).toEqual([...compilations.mono.units.values()].filter((unit) => unit.kind === 'generic').map((unit) => unit.key).sort());
    // Moving values takes the same instructions, whoever knows the sizes.
    if (!mono.limited) expect([shape.instructions, shape.moved, dict.moved]).toEqual([mono.instructions, mono.moved, mono.moved]);
  }
  return analysis;
}

describe('how generics are compiled', () => {
  it('runs every preset the same way in all correct versions', () => {
    const expected: Record<string, [number[], number[]]> = {
      'gen-larger': [[5, 5, 1], [5, 5, 0]],
      'gen-swap': [[2, 1, 5, 3, 4], [2, 1, 4, 3, 0]],
      'gen-sort': [[10, 30, 2, 3, 1], [10, 30, 5, 2, 3]],
      'gen-shape': [[3, 2, 250], [3, 2, 250]],
      'gen-chain': [[7, 8, 2, 3], [0, 8, 0, 3]],
      'gen-boxes': [[7, -1], [7, -1]],
      'gen-turn': [[5, 4], [5, 4]],
      'gen-nest': [[3], [3]],
    };
    expect(genericsPresets.map((item) => item.id)).toEqual(Object.keys(expected));
    for (const { id } of genericsPresets) {
      const analysis = preset(id);
      expect([run(analysis, 'dict').output, run(analysis, 'careless').output], id).toEqual(expected[id]);
    }
  });

  it('counts copies, lines, instructions, moved cells, boxes and casts', () => {
    const numbers = (id: string) => preset(id).runs.map((item) => [item.copies, item.lines, item.instructions, item.moved, item.boxes, item.objects, item.casts, item.indirect, item.dictReads, item.dictsBuilt]);
    expect(numbers('gen-larger')).toEqual([
      [2, 36, 34, 31, 0, 0, 0, 0, 0, 0],
      [2, 36, 34, 31, 0, 0, 0, 2, 2, 0],
      [1, 33, 36, 31, 0, 0, 0, 2, 4, 0],
      [1, 45, 47, 37, 2, 2, 4, 2, 0, 0],
      [1, 32, 34, 28, 0, 0, 0, 2, 2, 0],
    ]);
    expect(numbers('gen-chain').map((row) => row[0])).toEqual([7, 6, 3, 3, 3]);
    expect(run(preset('gen-chain'), 'dict').dictsBuilt).toBe(2);
    expect(run(preset('gen-boxes'), 'erase')).toMatchObject({ boxes: 12, objects: 0, casts: 18, indirect: 18 });
    expect(run(preset('gen-turn'), 'mono').copies).toBe(2);
  });

  it('writes the listings that the lesson prints', () => {
    const steps = genericsLesson.walkthrough!;
    const heading = (analysis: GenAnalysis, id: GenVersionId, key: string) => {
      const unit = analysis.compilations[id].units.get(key)!;
      const params = unit.params.map(({ name, size }) => (size === 1 ? name : `${name}:${size}`)).join(', ');
      return `${key}(${unit.dicts.length ? `${unit.dicts.join(', ')}; ` : ''}${params}):`;
    };
    const whole = (analysis: GenAnalysis, id: GenVersionId, key: string) => [heading(analysis, id, key), ...listing(analysis, id, key).map((line) => (line.endsWith(':') ? line : `  ${line}`))];
    const larger = preset('gen-larger');
    const [left, right] = ['larger<int>', 'larger<Point>'].map((key) => whole(larger, 'mono', key));
    expect(left.map((line, index) => `${line.padEnd(30)}${right[index]}`).join('\n')).toBe(steps[2].example);
    const shown = (example: string) => example.split('\n').map((line) => line.replace(/\s*\/\/.*/, '')).join('\n');
    expect(whole(preset('gen-shape'), 'shape', 'larger[int int]').join('\n')).toBe(shown(steps[3].example!));
    expect(whole(preset('gen-swap'), 'dict', 'swap').join('\n')).toBe(steps[4].example);
    expect(listing(larger, 'erase', 'main').slice(0, 5).join('\n')).toBe(shown(steps[5].example!));
  });

  it('works through the list of copies and never makes one twice', () => {
    const { mono } = preset('gen-chain').compilations;
    expect(mono.steps.map((step) => step.unit)).toEqual([
      'main', 'four<int>', 'twice<int>', 'four<Point>', 'count<Pair<Pair<int, int>, Pair<int, int>>>',
      'twice<Pair<int, int>>', 'twice<Point>', 'twice<Pair<Point, Point>>',
    ]);
    expect(mono.steps[1].found.map((item) => [item.unit, item.fresh])).toEqual([['twice<int>', false], ['twice<Pair<int, int>>', true]]);
    expect(mono.steps.at(-1)!.waiting).toEqual([]);
    // Swapping the arguments back and forth comes to an end by itself.
    expect(preset('gen-turn').compilations.mono.steps.map((step) => step.unit)).toEqual(['main', 'turn<int, Point>', 'turn<Point, int>']);
  });

  it('shares a copy between types with the same layout and tells the methods apart', () => {
    const analysis = preset('gen-shape');
    expect(analysis.groups).toEqual([
      { unit: 'larger[int int]', members: ['larger<Version>', 'larger<Box>'] },
      { unit: 'larger[int]', members: ['larger<Price>'] },
    ]);
    expect(run(analysis, 'shape').calls.map((call) => call.dicts.map((item) => item.type))).toEqual([['Version'], ['Box'], ['Price']]);
    // A reference is not an integer, although both take one cell.
    const lists = verify('T same<T>(T x) { return x; }\nprint(same(4));\nList<int> items = same([1, 2]);\nprint(items[1]);');
    expect(lists.groups.map((group) => group.unit)).toEqual(['same[int]', 'same[ref]']);
  });

  it('gives the answer of the challenge', () => {
    const changed = verify(code('gen-shape').replace('int cents;', 'int cents; int tax;').replace('Price(250)', 'Price(250, 0)').replace('Price(199)', 'Price(199, 0)'));
    expect([run(changed, 'mono').copies, run(changed, 'shape').copies]).toEqual([3, 1]);
    expect(run(changed, 'dict').output).toEqual([3, 2, 250]);
    expect(genericsLesson.answer).toContain('larger[int int]');
  });

  it('stops when the copies have no end, while one copy still runs', () => {
    const analysis = preset('gen-nest');
    for (const id of ['mono', 'shape'] as const) {
      expect(run(analysis, id).blocked).toMatchObject({ endless: true, message: '每一份 nest 都要一份类型更大的 nest，副本永远做不完。' });
      expect(agrees(run(analysis, id), analysis.reference)).toBe(false);
    }
    const copies = analysis.frames.filter((frame) => frame.kind === 'copy');
    expect(copies).toHaveLength(GEN_ENDLESS_LIMIT + 1);
    expect(copies.at(-1)!.message).toBe('从清单里取出 nest<Wrap<Wrap<Wrap<…>>>>，编译它。每一份 nest 都要一份类型更大的 nest，副本永远做不完。编译停在这里。');
    expect(run(analysis, 'dict')).toMatchObject({ output: [3], dictsBuilt: 3 });
    expect(run(analysis, 'erase').output).toEqual([3]);
    // Two functions that take turns in wrapping are noticed too.
    const both = verify('struct Box<T> { T value; }\nint ping<T>(T x, int n) { if (n < 1) { return 0; } return pong(Box(x), n - 1); }\nint pong<T>(T x, int n) { if (n < 1) { return 1; } return ping(Box(x), n - 1); }\nprint(ping(5, 3));');
    expect(run(both, 'mono').blocked?.endless).toBe(true);
    expect(run(both, 'dict').output).toEqual([1]);
  });

  it('says how big a variable is as far as the body can know', () => {
    const { program } = verify('struct Pair<A, B> { A first; B second; }\nstruct Tag<T> { int id; T value; }\nint f<A, B>(Pair<A, B> p, Pair<A, A> q, Tag<B> t, List<A> items) { return 3; }\nprint(f(Pair(1, 2), Pair(1, 2), Tag(1, 2), [1]));');
    expect(program.functions.get('f')!.slots.map((slot) => sizeText(slot.type, program))).toEqual(['size(A) + size(B)', '2 × size(A)', 'size(B) + 1', '1']);
  });

  it('erases to references, casts on the way out and bridges the methods', () => {
    const analysis = preset('gen-larger');
    expect(listing(analysis, 'erase', 'int.before~bridge')).toEqual(['t1 = unbox a', 't2 = (Int) b', 't3 = unbox t2', 't4 = int.before(t1, t3)', 'return t4']);
    expect(listing(analysis, 'erase', 'Point.before~bridge')).toEqual(['t1 = (Point) b', 't2 = Point.before(a, t1)', 'return t2']);
    // A value that is only handed on inside generic code is neither checked nor unboxed.
    const handed = verify('T id<T>(T x) { return x; }\nT again<T>(T x) { return id(id(x)); }\nprint(again(3));');
    expect(run(handed, 'erase')).toMatchObject({ boxes: 1, casts: 1 });
  });

  it('is wrong without sizes, sometimes silently and sometimes with a crash', () => {
    expect(preset('gen-swap').frames.find((frame) => frame.kind === 'careless')!.message).toContain('输出就错了，而且不会报错');
    expect(preset('gen-boxes').frames.find((frame) => frame.kind === 'careless')!.message).toContain('都只占一格，所以它碰巧没有出错');
    expect(preset('gen-turn').frames.find((frame) => frame.kind === 'careless')!.message).toContain('丢掉的格子后来没有用到');
    const crash = verify('struct Row { int id; List<int> items; }\nT id<T>(T x) { return x; }\nRow row = id(Row(4, [7]));\nprint(row.items[0]);');
    expect(run(crash, 'dict').output).toEqual([7]);
    expect(run(crash, 'careless')).toMatchObject({ output: [], error: '这一格里放的不是要找的东西：大小算错以后，读到了别的数据。' });
  });

  it('stops at the same mistake with the same output', () => {
    const wrong = (body: string) => run(verify(`T pick<T>(List<T> items, int at) { return items[at]; }\n${body}`), 'dict');
    expect(wrong('print(1); print(pick([1, 2], 2));')).toMatchObject({ output: [1], error: '下标 2 超出范围：列表有 2 个元素。' });
    expect(wrong('print(6 / pick([0], 0));').error).toBe('整数除法的除数不能为 0。');
    expect(wrong('print(9007199254740991 + pick([1], 0));').error).toBe('计算结果超出安全整数范围。');
  });

  it('stops endless loops, recursion, output and growth', () => {
    const id = 'T id<T>(T x) { return x; }\n';
    const all = (source: string) => analyze(source).runs.map((item) => [item.error, item.limited]);
    const same = (source: string, message: string) => expect(all(source)).toEqual(GEN_VERSIONS.map(() => [message, true]));
    same(`${id}while (1) { id(1); }`, `调用和循环一共超过 ${GEN_LIMITS.turns} 次，已停止。检查循环和递归能不能结束。`);
    same('int down<T>(T x) { return down(x); }\nprint(down(1));', `函数调用超过 ${GEN_LIMITS.depth} 层，已停止。`);
    const printed = analyze(`${id}while (1) { print(id(1)); }`);
    expect(run(printed, 'mono').output).toHaveLength(GEN_LIMITS.prints);
    expect(run(printed, 'mono').limited).toBe(true);
  });

  it('shows a bounded number of steps', () => {
    const analysis = verify('T id<T>(T x) { return x; }\nint n = 0;\nwhile (n < 30) { id(n); n = n + 1; }\n' + 'print(id(1));\n'.repeat(12));
    const count = (kind: string) => analysis.frames.filter((frame) => frame.kind === kind).length;
    expect(count('site')).toBe(GEN_SITE_LIMIT);
    expect(count('call')).toBe(GEN_TRACE_LIMIT);
    expect(run(analysis, 'mono').hidden).toBe(42 - GEN_TRACE_LIMIT);
    expect(analysis.frames.filter((frame) => frame.kind === 'call').at(-1)!.message).toContain(`后面还有 ${42 - GEN_TRACE_LIMIT} 次`);
    for (const { id } of genericsPresets) expect(preset(id).frames.filter((frame) => frame.kind === 'copy').length).toBeLessThanOrEqual(GEN_COPY_LIMIT + 1);
    expect(shortKey('f<A<B<C<D<int>>>>, int>')).toBe('f<A<B<C<…>>>, int>');
  });

  it('explains what cannot be written, pointing at the place', () => {
    const id = 'T id<T>(T x) { return x; }\n';
    const order = 'trait O { int before(Self a, Self b); }\n';
    expect(issue('print(1);').message).toBe('至少写一个带类型参数的函数，例如 T same<T>(T x) { return x; }。');
    expect(issue(id).message).toBe('还没有主程序：在函数外面写要执行的语句，例如 print(1);');
    expect(issue('T a<T>(T x) { return x + 1; }\nprint(a(1));')).toEqual({ message: '只知道它的类型是 T，不知道能不能做 +。把这个运算写成 trait 的方法，再给 T 加约束。', text: 'x' });
    expect(issue(`${order}int f<T>(T a) { return before(a, a); }\nprint(f(1));`)).toEqual({ message: 'before 需要 O，可是类型参数 T 没有写这个约束。写成 <T: O>。', text: 'before(a, a)' });
    expect(issue(`${order}int f<T: O>(T a) { return before(a, a); }\nstruct P { int x; }\nprint(f(P(1)));`)).toEqual({ message: 'f 需要 O，可是 P 没有实现它。', text: 'f(P(1))' });
    expect(issue('T f<T>(T a, T b) { return a; }\nstruct P { int x; }\nprint(f(1, P(2)));')).toEqual({ message: 'T 前面已经是 int，这里却是 P。', text: 'P(2)' });
    expect(issue(`${id}print(id<int>(1));`).message).toBe('类型实参不用写出来，编译器会从实参看出来：写成 id(…) 就行。');
    expect(issue('int f<T>(int a) { return a; }\nprint(f(1));').message).toBe('没有形参用到类型参数 T，调用时看不出它是什么。');
    expect(issue(`struct N { int v; N next; }\n${id}print(1);`).message).toBe('N 里面又放了一个 N，大小算不完。改用 List<N>，它只是一个引用。');
    expect(issue(`struct W<T> { int x; }\n${id}print(1);`).message).toBe('没有字段用到类型参数 T，构造时看不出它是什么。');
    expect(issue(`struct P { int x; }\n${id}P p = P(1); p.x = 2;`)).toEqual({ message: '结构体的字段不能单独改，请重新构造一个，例如 p = Point(1, p.y);', text: 'p.x' });
    expect(issue(`struct P { int x; }\n${id}print(P(1));`).message).toBe('print 只能输出整数，得到的是 P。');
    expect(issue(`${id}var a = [];`).message).toBe('空列表看不出元素的类型，要写在声明里，例如 List<int> items = [];');
    expect(issue(`${order}impl O for int { int before(int a) { return 1; } }\n${id}print(1);`).message).toBe('before 的形参或返回类型和 trait 里写的不一样，应该是 int before(int, int)。');
    expect(issue(`${order}impl O for int { }\n${id}print(1);`).message).toBe('impl O for int 还缺方法 before。');
    expect(issue('int f<T>(T a) { while (0) { return 1; } }\nprint(f(1));').message).toBe('f 有的路径走到末尾也没有返回值。');
    expect(issue(`${id}print(1 && 2);`)).toEqual({ message: '本页的泛型方言没有 &&，请换一种写法。', text: '&&' });
    expect(issue(`${id}int x = 1; int x = 2;`).message).toBe('同一作用域内重复声明 x。');
    expect(issue(`${id}print(id(1, 2));`).message).toBe('id 需要 1 个实参，这里写了 2 个。');
    expect(issue(`${id}return;`).message).toBe('主程序里不能写 return。');
    expect(issue(' '.repeat(GEN_LIMITS.source + 1)).message).toBe('教学程序最多 2000 个字符，请缩小示例。');
  });

  it('agrees with the syntax-tree interpreter on seeded random programs', { timeout: 60_000 }, () => {
    const seen = { errors: 0, wrong: 0, shared: 0, built: 0, casts: 0, copies: 0 };
    for (let seed = 1; seed <= 2400; seed++) {
      const analysis = verify(randomGenericSource(seed));
      if (analysis.reference.error) seen.errors++;
      if (!agrees(run(analysis, 'careless'), analysis.reference)) seen.wrong++;
      if (run(analysis, 'shape').copies < run(analysis, 'mono').copies) seen.shared++;
      if (run(analysis, 'dict').dictsBuilt) seen.built++;
      seen.casts += run(analysis, 'erase').casts;
      seen.copies += run(analysis, 'mono').copies;
    }
    // The programs are not trivial: copies are made and shared, dictionaries built, and ignoring sizes often goes wrong.
    expect(seen.errors).toBeGreaterThan(150);
    expect(seen.wrong).toBeGreaterThan(400);
    expect(seen.shared).toBeGreaterThan(100);
    expect(seen.built).toBeGreaterThan(20);
    expect(seen.casts).toBeGreaterThan(20000);
    expect(seen.copies).toBeGreaterThan(4000);
  });
});
