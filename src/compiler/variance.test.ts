import { describe, expect, it } from 'vitest';
import { varianceLesson, variancePresets } from '../content/variance';
import { analyzeVariance, outputText, RULE_SETS, VA_EVENT_LIMIT, VA_PLACE_LIMIT, VA_VERSIONS, vaVersionName, verdictName, verdictOf, type VaAnalysis, type VaVersionId } from './variance';
import { randomVarianceSource } from './variance.random';
import { compose, judge, parseVariance, substitute, typeText, VA_LIMITS, varianceKey, type RuleSet, type VaType, type Variance } from './variancelang';

function analyze(source: string): VaAnalysis {
  const result = analyzeVariance(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (source: string) => {
  const result = analyzeVariance(source);
  if (result.ok) throw new Error('expected a mistake');
  return { message: result.issue.message, text: source.slice(result.issue.start, result.issue.end) };
};
const code = (id: string) => variancePresets.find((item) => item.id === id)!.code;
const run = (analysis: VaAnalysis, id: VaVersionId) => analysis.runs.find((item) => item.id === id)!;
const variances = (analysis: VaAnalysis) => Object.fromEntries(analysis.table.params.map((item) => [`${item.owner}.${item.param}`, item.variance]));
const ANIMALS = 'class Animal { int weight; }\nclass Cat extends Animal { int lives; }\nclass Dog extends Animal { int tricks; }\n';

/** Everything that has to hold for any program at all. */
function verify(source: string) {
  const analysis = analyze(source);
  const { reference, checks, table, program } = analysis;
  const verdicts = Object.fromEntries(analysis.runs.map((item) => [item.id, verdictOf(item, reference)])) as Record<VaVersionId, ReturnType<typeof verdictOf>>;
  // What the static rules accept runs like the reference, and nothing ever lies where it does not belong.
  for (const id of ['exact', 'variance'] as const) {
    expect(['blocked', 'same', 'limited'], id).toContain(verdicts[id]);
    expect(run(analysis, id)).toMatchObject({ checks: 0, mixed: 0, misread: 0 });
  }
  if (verdicts.variance === 'same') {
    expect(['blocked', 'same']).toContain(verdicts.careless);
    for (const item of analysis.runs) expect({ id: item.id, mixed: item.mixed, misread: item.misread }).toEqual({ id: item.id, mixed: 0, misread: 0 });
    // The check on writing follows the covariant rule and may stop a value that is not out of place.
    if (verdicts.store === 'caught') expect(run(analysis, 'store').needless).toBe(true);
  }
  // A check never lets a wrong result out.
  expect([verdicts.store, verdicts.read]).not.toContain('wrong');
  // The three versions that take everything for covariant accept the same programs.
  expect(new Set(['store', 'read', 'careless'].map((id) => verdicts[id as VaVersionId] === 'blocked')).size).toBe(1);

  // The variances agree with the fields: each one is enough for every field, and nothing weaker would do.
  const by = { rules: 'variance' as const, classes: program.classes, variances: checks.variance.relation.variances };
  const [low, high] = ['Low', 'High'].map((name): VaType => ({ kind: 'param', name }));
  for (const { owner, param, variance, occurrences } of table.params) {
    const def = program.classes.get(owner)!;
    // Two stand-ins of which one is below the other: judged with a pair of classes that this program declares.
    const pair = [...program.classes.values()].find((item) => !item.typeParams.length && item.parent && !item.parent.args.length);
    if (!pair) continue;
    const below: VaType = { kind: 'class', name: pair.name, args: [] };
    const put = (type: VaType, by_: VaType) => substitute(type, new Map([[param, by_]]));
    const parts = [...def.fields.map((field) => ({ type: field.type, mutable: field.mutable })), ...(def.parent ? [{ type: def.parent as VaType, mutable: false }] : [])]
      .filter(({ type }) => typeText(put(type, low)) !== typeText(put(type, high)));
    const goes = (from: VaType, to: VaType) => parts.every(({ type, mutable }) => {
      const forth = judge(put(type, from), put(type, to), by).ok;
      return mutable ? forth && judge(put(type, to), put(type, from), by).ok : forth;
    });
    expect({ owner, param, up: goes(below, pair.parent!), down: goes(pair.parent!, below) }).toEqual({ owner, param, up: variance === 'out', down: variance === 'in' });
    expect(occurrences.every((item) => item.sign === item.turns.reduce<Variance>((sign, turn) => compose(sign, turn.sign), 'out'))).toBe(true);
  }
  return analysis;
}

describe('subtyping and variance', () => {
  it('gives every preset the same result under all five rules as worked out by hand', () => {
    const expected: Record<string, string[]> = {
      'va-adopt': ['编译不过 @10', '编译不过 @10', '写入时停下 @6 —', '读出时停下 @11 —', '结果错了 @11 3'],
      'va-total': ['编译不过 @17', '正常 9 20', '正常 9 20', '正常 9 20', '正常 9 20'],
      'va-fill': ['编译不过 @11', '正常 3 9', '编译不过 @11', '编译不过 @11', '编译不过 @11'],
      'va-weigh': ['编译不过 @21', '正常 16 9 5', '编译不过 @21', '编译不过 @21', '编译不过 @21'],
      'va-classes': ['编译不过 @12', '正常 4 5 1', '编译不过 @16', '编译不过 @16', '编译不过 @16'],
      'va-twice': ['编译不过 @13', '正常 4 5', '调用时停下 @14 —', '正常 4 5', '正常 4 5'],
      'va-safe': ['编译不过 @16', '编译不过 @16', '正常 6', '正常 6', '正常 6'],
      'va-cage': ['编译不过 @7', '编译不过 @7', '写入时停下 @8 —', '读出时停下 @10 1', '崩溃 @10 1'],
    };
    expect(variancePresets.map((item) => item.id)).toEqual(Object.keys(expected));
    for (const { id } of variancePresets) {
      const analysis = verify(code(id));
      expect(analysis.runs.map((item) => {
        const line = item.blocked?.line ?? item.line ?? item.misreadLine;
        return [verdictName(item, analysis.reference), line ? `@${line}` : '', item.blocked ? '' : outputText(item)].filter(Boolean).join(' ');
      }), id).toEqual(expected[id]);
    }
  });

  it('counts the checks and the values that are out of place', () => {
    const numbers = (id: string) => analyze(code(id)).runs.map((item) => [item.checks, item.mixed, item.misread]);
    expect(numbers('va-adopt')).toEqual([[0, 0, 0], [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 1]]);
    expect(numbers('va-total').map((item) => item[0])).toEqual([0, 0, 0, 3, 0]);
    expect(numbers('va-twice').map((item) => item[0])).toEqual([0, 0, 1, 8, 0]);
    expect(numbers('va-cage')).toEqual([[0, 0, 0], [0, 0, 0], [1, 0, 0], [2, 1, 0], [0, 1, 1]]);
  });

  it('works out variances from the fields, round by round', () => {
    expect(variances(analyze(code('va-classes')))).toEqual({ 'Box.T': 'out', 'Slot.T': 'exact', 'Judge.T': 'in' });
    const twice = analyze(code('va-twice'));
    expect(variances(twice)).toEqual({ 'Panel.T': 'out', 'Judge.T': 'in', 'Chain.T': 'out' });
    expect(twice.table.rounds.map((round) => [...round.values()].join(' '))).toEqual(['none none none', 'none in out', 'out in out', 'out in out']);
    expect(twice.frames.find((frame) => frame.kind === 'position')!.message).toContain('到第 2 轮才定下来');
    // One class in the other direction, one that inherits its variance, and two parameters of one class.
    expect(variances(analyze(`${ANIMALS}
      class Slot<T> { var T item; }
      class Hook<T> extends Slot<T> { int id; }
      class Maker<A, B> { fn(A): B make; }
      class Both<T> { T item; fn(T): int score; }
      class Drop<T> { List<in T> to; }
      class Once<T> { fn(fn(T): int): int ask; }
      print(1);`.replace('class Dog extends Animal { int tricks; }\n', '').replace('class Cat extends Animal { int lives; }\n', '')))).toEqual({ 'Slot.T': 'exact', 'Hook.T': 'exact', 'Maker.A': 'in', 'Maker.B': 'out', 'Both.T': 'exact', 'Drop.T': 'in', 'Once.T': 'out' });
    // Two classes that need each other turn each other invariant.
    expect(variances(analyze(`${ANIMALS}class Left<T> { List<out Right<T>> next; T item; }\nclass Right<T> { fn(Left<T>): int score; }\nprint(1);`))).toEqual({ 'Left.T': 'exact', 'Right.T': 'exact' });
  });

  it('decides what may stand in under each of the three rules', () => {
    const { program, checks } = analyze(`${ANIMALS}class Box<T> { T item; }\nclass Slot<T> { var T item; }\nclass Judge<T> { fn(T): int score; }\nclass Kennel extends Box<Dog> { int size; }\nprint(1);`);
    const type = (text: string): VaType => {
      const other = parseVariance(`${ANIMALS}class Box<T> { T item; }\nclass Slot<T> { var T item; }\nclass Judge<T> { fn(T): int score; }\nclass Kennel extends Box<Dog> { int size; }\nvoid probe(${text} it) { }\nprint(1);`);
      return other.functions.get('probe')!.params[0].type;
    };
    const ask = (left: string, right: string) => RULE_SETS.map((rules: RuleSet) => (judge(type(left), type(right), { rules, classes: program.classes, variances: checks.variance.relation.variances }).ok ? 'y' : '-')).join('');
    // In the order: only equal, by variance, all covariant.
    const table: [string, string, string][] = [
      ['Cat', 'Animal', 'yyy'], ['Animal', 'Cat', '---'], ['Cat', 'Any', 'yyy'], ['int', 'Any', '---'], ['List<int>', 'Any', 'yyy'],
      ['List<Cat>', 'List<Animal>', '--y'], ['List<Cat>', 'List<out Animal>', '-yy'], ['List<Animal>', 'List<in Cat>', '-y-'],
      ['List<out Cat>', 'List<Cat>', 'y-y'], ['List<out Cat>', 'List<in Cat>', 'y-y'], ['List<in Cat>', 'List<out Any>', '-yy'], ['List<in Cat>', 'List<out Cat>', 'y-y'],
      ['List<Any>', 'List<in Any>', 'yyy'], ['List<List<Cat>>', 'List<out List<out Animal>>', '-yy'], ['List<List<Cat>>', 'List<out List<Animal>>', '--y'],
      ['fn(Animal): Cat', 'fn(Cat): Animal', '-y-'], ['fn(Cat): Cat', 'fn(Animal): Animal', '--y'], ['fn(Cat): int', 'fn(Cat, Cat): int', '---'],
      ['fn(fn(Cat): int): int', 'fn(fn(Animal): int): int', '-yy'], ['fn(fn(Animal): int): int', 'fn(fn(Cat): int): int', '---'], ['Box<Cat>', 'Box<Animal>', '-yy'], ['Slot<Cat>', 'Slot<Animal>', '--y'], ['Judge<Animal>', 'Judge<Cat>', '-y-'],
      ['Kennel', 'Box<Dog>', 'yyy'], ['Kennel', 'Box<Animal>', '-yy'], ['Box<Dog>', 'Kennel', '---'], ['Judge<Box<Animal>>', 'Judge<Box<Cat>>', '-y-'],
    ];
    expect(table.map(([left, right]) => [left, right, ask(left, right)])).toEqual(table);
    // A partial order among these types: every type is below itself, and going on twice gives nothing new.
    const names = [...new Set(table.flatMap(([left, right]) => [left, right]))].filter((name) => name !== 'int');
    const types = names.map(type);
    const below = (a: VaType, b: VaType) => judge(a, b, { rules: 'variance', classes: program.classes, variances: checks.variance.relation.variances }).ok;
    for (const a of types) {
      expect(below(a, a)).toBe(true);
      for (const b of types) if (below(a, b)) for (const c of types) if (below(b, c) && !below(a, c)) throw new Error(`${typeText(a)} <: ${typeText(b)} <: ${typeText(c)}`);
    }
  });

  it('keeps its promises for random programs', () => {
    const seen = new Map<string, number>();
    let refused = 0;
    for (let seed = 40_000; seed < 41_200; seed++) {
      const source = randomVarianceSource(seed);
      const result = analyzeVariance(source);
      if (!result.ok) {
        // An empty list nested in a list for putting in: nothing says what it holds.
        expect(result.issue.message, source).toBe('空列表看不出放什么，请写出类型，例如 List<Cat> cats = [];');
        refused++;
        continue;
      }
      const analysis = verify(source);
      for (const item of analysis.runs) {
        const key = `${item.id} ${verdictOf(item, analysis.reference)}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
    }
    expect(refused).toBeLessThan(300);
    // The programs are varied enough to say something.
    for (const key of ['exact same', 'variance same', 'variance blocked', 'store caught', 'read caught', 'careless wrong', 'careless same']) expect(seen.get(key) ?? 0, key).toBeGreaterThan(15);
  });

  it('runs calls, branches, loops and changes', () => {
    const output = (body: string) => {
      const analysis = verify(`${ANIMALS}${body}`);
      const { variance } = Object.fromEntries(analysis.runs.map((item) => [item.id, item]));
      expect(variance.blocked).toBeUndefined();
      expect([variance.output, variance.error]).toEqual([analysis.reference.output, analysis.reference.error]);
      return variance.error ?? outputText(variance);
    };
    expect(output('List<Animal> all = [Cat(4, 9), Dog(20, 3)];\nall[0] = Dog(7, 1);\nprint(all[0].weight + all[1].weight);\nprint(len(all));')).toBe('27 2');
    expect(output('class Slot<T> { var T item; }\nSlot<Animal> slot = Slot(Cat(4, 9));\nslot.item = Dog(20, 3);\nprint(slot.item.weight);')).toBe('20');
    expect(output('int down(int n) { if (n < 1) { return 0; } else { return n + down(n - 1); } }\nfn(int): int f = down;\nprint(f(4));\nprint(-7 / 2);\nprint(1 - 2 * 3);')).toBe('10 -3 -5');
    expect(output('List<Cat> cats = [];\nprint(cats[0].lives);')).toBe('下标 0 超出范围：列表有 0 个元素。');
    expect(output('int i = 0;\nwhile (1) { i = i + 1; }')).toBe(`调用和循环一共超过 ${VA_LIMITS.turns} 次，已停止。检查循环和递归能不能结束。`);
    expect(output('int again(int n) { return again(n + 1); }\nprint(again(0));')).toBe(`函数调用超过 ${VA_LIMITS.depth} 层，已停止。`);
  });

  it('reports mistakes that have nothing to do with subtypes at their place', () => {
    const cases: [string, string, string][] = [
      ['class Box<T> { int size; }', 'Box 的类型参数 T 没有真正用到，请去掉它，或者加一个用到它的字段。', 'class Box<T> { int size; }'],
      ['class A extends B { }\nclass B extends A { }', '绕了一圈又继承了自己', ''],
      ['List<Bird> birds = [];', '没有声明过叫 Bird 的类。', 'List<Bird>'],
      ['List<out int> numbers = [];', 'int 没有子类型', ''],
      ['Cat cat = new Cat(4, 9);', '新建对象不用写 new', ''],
      ['Cat cat = Cat(4);', 'Cat 一共有 2 个字段，这里写了 1 个', ''],
      ['Cat cat = Cat(4, 9);\nprint(cat.tricks);', '没有字段 tricks', ''],
      ['Cat cat = Cat(4, 9);\ncat.lives = 8;', '字段 lives 没有写 var，只能读，不能改。', ''],
      ['int f(int a) { if (a) { return 1; } }\nprint(f(1));', '有的路走到最后也没有 return', ''],
      ['void f() { }\nint a = f();', 'f() 没有返回值，不能当值用。', ''],
      ['int a = 3;\nprint(a(1));', '不是函数，不能调用', ''],
      ['Any it = Cat(4, 9);\nprint(it.lives);', '的类型是 Any，什么都可能是，不能读字段 lives。', ''],
      ['class Box<out T> { T item; }', 'out 和 in 只能写在 List 的尖括号里', ''],
      ['int a = 1 && 2;', '本页的方言没有 &&', '&&'],
    ];
    for (const [source, message, text] of cases) {
      const found = issue(`${ANIMALS}${source}\nprint(1);`);
      expect(found.message, source).toContain(message);
      if (text) expect(found.text, source).toBe(text);
    }
  });

  it('keeps within its limits and says so', () => {
    expect(issue('x'.repeat(VA_LIMITS.source + 1)).message).toContain(String(VA_LIMITS.source));
    expect(issue(Array.from({ length: VA_LIMITS.classes + 1 }, (_, index) => `class C${index} { }`).join('\n')).message).toBe(`类最多写 ${VA_LIMITS.classes} 个。`);
    const deep = `${'List<'.repeat(VA_LIMITS.words + 2)}Cat${'>'.repeat(VA_LIMITS.words + 2)}`;
    expect(issue(`${ANIMALS}${deep} all = [];`).message).toBe(`一个类型最多写 ${VA_LIMITS.words} 个名字，请缩短。`);
    // More places and more events than the page lists are counted, not dropped without a word.
    const long = analyze(`${ANIMALS}void adopt(List<Animal> all) { push(all, Dog(20, 3)); }\nList<Cat> cats = [];\n${'adopt(cats);\n'.repeat(12)}print(len(cats));`);
    expect(long.places).toHaveLength(VA_PLACE_LIMIT);
    expect(long.hiddenPlaces).toBe(12 - VA_PLACE_LIMIT);
    expect(run(long, 'careless').events).toHaveLength(VA_EVENT_LIMIT);
    expect(run(long, 'careless')).toMatchObject({ mixed: 12, hidden: 12 - VA_EVENT_LIMIT });
  });

  it('answers the challenge and the quiz of the lesson by running them', () => {
    const changed = code('va-total').replace('  return sum;', '  push(all, Dog(20, 3));\n  return sum;');
    const analysis = verify(changed);
    expect(run(analysis, 'variance').blocked).toMatchObject({ line: 12 });
    expect(run(analysis, 'variance').blocked!.message).toContain('只能读，不能往里放');
    expect(run(analysis, 'store')).toMatchObject({ stopped: 'store', line: 12, output: [] });
    expect(varianceLesson.answer).toContain('一个数也没有输出');
    const fits = ['Cat f(Animal a) { return Cat(1, 2); }', 'Any f(Cat c) { return c; }', 'Cat f(Dog d) { return Cat(1, 2); }']
      .map((text) => !run(analyze(`${ANIMALS}${text}\nfn(Cat): Animal g = f;\nprint(g(Cat(4, 9)).weight);`), 'variance').blocked);
    expect(fits).toEqual([true, false, false]);
    expect(varianceLesson.quiz.correct).toBe(0);
  });

  it('tells the versions apart by name', () => {
    expect(new Set(VA_VERSIONS.map(vaVersionName)).size).toBe(VA_VERSIONS.length);
    const { checks } = analyze(code('va-classes'));
    expect(checks.variance.relation.variances.get(varianceKey('Judge', 'T'))).toBe('in');
  });
});
