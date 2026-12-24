import { describe, expect, it } from 'vitest';
import { objectsLesson, objectsPresets } from '../content/objects';
import { CP_LIMITS, CP_WAYS, analyzeObjects, cpCallCode, cpGaps, cpMade, cpTableBytes, cpTableName, cpThunks, type CpAnalysis, type CpRun, type CpWayId } from './cppobjects';
import { randomClassProgram } from './cppobjects.random';

const analyze = (source: string) => { const result = analyzeObjects(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const problem = (source: string) => { const result = analyzeObjects(source); if (result.ok) throw new Error(`no problem in ${source}`); return `${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`; };
const preset = (id: string) => objectsPresets.find((item) => item.id === id)!.code;
const prints = (run: CpRun | undefined) => run?.prints.join(' ');
const each = <X>(source: string, look: (run: CpRun) => X) => { const { runs } = analyze(source); return Object.fromEntries(CP_WAYS.map(({ id }, index) => [id, runs[index] && look(runs[index]!)])) as Record<CpWayId, X | undefined>; };
/** The size of every class with the offset of every field whose name is unique in it. */
const layouts = ({ checked: { world } }: CpAnalysis) => world.program.classes.map(({ name }) => {
  const fields = [...new Set(world.subobjects(name).flatMap((part) => world.fields(part.name).map((field) => field.name)))].filter((field) => world.lookup(name, field).length === 1);
  return `${name}:${world.layout(name).size}${fields.map((field) => { const [{ path, owner }] = world.lookup(name, field); return `,${field}@${world.offset(name, path) + world.layout(owner).fields.get(field)!}`; }).join('')}`;
}).join(' ');
const cells = (analysis: CpAnalysis, name: string, way = 0) => analysis.units[way].cells(name).map((cell) => `${cell.offset} ${cell.kind === 'pointer' ? 'vptr' : cell.name}`).join(', ');
const tables = ({ checked: { world } }: CpAnalysis, name: string) => world.tables(name).map((table) => `${table.offset}: ${table.entries.map((entry) => `${entry.adjust || ''}${entry.method.owner}::${entry.method.name}`).join(' ')}`);
const code = (analysis: CpAnalysis, call: string, way = 0) => {
  const { sites, world } = analysis.checked;
  const site = sites.findIndex((item) => world.program.source.slice(item.start, item.end) === call);
  if (site < 0) throw new Error(call);
  return cpCallCode(analysis, analysis.units[way], site).map((line) => line.text);
};
/** How far each pointer conversion moves the address, in the order in which they happen. */
const moves = ({ runs }: CpAnalysis) => runs[0]!.events.flatMap(({ detail }) => (detail.kind === 'convert' ? [detail.after - detail.before] : []));
const main = (body: string) => `int main() { ${body} return 0; }`;

/** What the presets print when g++ 13.3 has compiled them. */
const REAL: Record<string, string> = {
  'ob-derived': '17 16 0 151', 'ob-two': '1 1 1', 'ob-tables': '30 29 3', 'ob-first': '72 7 72', 'ob-padding': '6 6 12',
  'ob-twice': '2 20 22', 'ob-binding': '4 2 2 207 9', 'ob-cast': '6 80 0', 'ob-compose': '1239 1239 1',
};
/** Random programs, compiled by g++ 13.3: what they print, and sizeof and the field offsets of their classes. */
const REAL_RANDOM: [number, string, string][] = [
  [5, '6 40 40 40 40 8 1 40 1 1 1 40 40 1 40 40 40 1 40 7 1 1 1 7 1 7', 'A:1 B:16,b0@8 C:4,c0@0'],
  [10, '57 57 57 92 61 201 7 7 7 6 197 95 61 211 14 7 6 197 98 92 61 201 7 7 7 6 197 96 61 211 14 7 6 197 1 1 92 61 201 7 7 7 6 197 93 57 57 1 1 57 57 57', 'A:8 B:16,b0@8,b1@12,b2@13 C:8 D:16,d0@14,b0@8,b1@12,b2@13'],
  [12, '73 73 79 1 1 1 1 1 1 1 1 1 1 1', 'A:1 B:16,b0@8 C:16,c0@8'],
  [14, '104 100 99 41 41 46 104 100 101 41 41 45 2 104 100 49 55 133 348 6 14 165 1 1 55 133 348 6 14 165 104 100 49', 'A:8 B:8 C:24,c0@8,c1@16,c2@20'],
  [17, '59 147 146 59 59 147 146 59 2 1 2 1 2 91 103 7 1 99 1 1 91 103 7 1 99 91 6 91 59 147 146 1 1 127 59 146 7 124 131', 'A:16,a0@0,a1@8 B:1 C:24,c0@0,c1@8,c2@16 D:8,d0@0 E:24,e0@17,d0@0,a0@8,a1@16'],
  [24, '23 6 6 28 23 6 6 28 102 20 20 1 1 20 20 20 20 20 102 8 102 20 20 1 1 102 20 7 6 102 102 23 6 6 28 43', 'A:16,a0@0,a1@8,a2@12 B:16,b0@8 C:40,c0@32,a0@16,a1@24,a2@28,b0@8'],
  [28, '62 3 8 4 62 62 62 3 8 4 62 1 1 62 3 8 4 62 67 8 1 1 1 8 1 8 8 1 8 86 171 86 85 3 85', 'A:3,a0@0,a1@1,a2@2 B:4,b0@0 C:8 D:8'],
  [34, '28 21 1 1 28 21 22 4 5 1 1 1 60 27 20 4 5 60 60 6 30 4 5 1 1 1 60 27 20 4 5 60 60 7 1 1 7 23 4 5 1 4 5 1 4', 'A:16,a0@0,a1@8,a2@12 B:8 C:8 D:32,a0@16,a1@24,a2@28'],
  [35, '89 89 89 64 64 1 1 64 64 64 64 64 1 1 169 64 117 6 64 169 169 64 117 6 64 1 1 169 64 117 6 64 169 89 89 89 117 174 6 170 175', 'A:8 B:8 C:16,c0@8 D:48,d0@24,d1@40,c0@8 E:24,c0@16'],
  [36, '27 92 9 97 42 27 92 9 97 72 72 167 24 172 1 1 87 192 29 197 110 5 1 1 5 86 0 110 89 64 70 6 6 84 1 1 89 64 70 6 6 84 91', 'A:16,a0@8 B:16,b0@8,b1@12 C:16,c0@8,c1@12'],
  [39, '24 31 31 24 24 31 31 24 0 1 33 36 31 1 38 36 31 1 1 36 31 1 33 36 31 1 1 36 31 37', 'A:8 B:8,b0@0 C:16,c0@8 D:40,d0@24,d1@28,d2@32,b0@16,c0@8'],
  [41, '126 48 5 128 130 49 42 44 1 1 1 1 48 126 48 5 128 132 49 42 1 1 49 42 47 49 42 126', 'A:16,a0@8 B:24,b0@16,a0@8 C:24,c0@8,c1@16,c2@20 D:64,d0@40,d1@48,d2@56,a0@8,c0@24,c1@32,c2@36'],
  [43, '8 3 1 8 3 1 8 8 3 1 8 8 3 1 8 8 3 1 8 0 1 1 0 4 8 3 1 1 1 8 3 1 8 3 1 8', 'A:16,a0@0,a1@8,a2@12 B:32,b0@24,a0@8,a1@16,a2@20 C:16,c0@0,c1@8'],
  [50, '1 1 122 84 96 94 2 6 88 87 1 1 1 86 96 94 2 6 88 85 1 1 1 117 144 84 94 7 4 1 7 115 114', 'A:24,a0@8,a1@16,a2@20 B:16,b0@8,b1@12 C:4,c0@0 D:72,d0@48,d1@56,d2@64,c0@24,a0@8,a1@16,a2@20,b0@40,b1@44'],
  [53, '104 14 100 1 1 131 23 127 146 173 37 169 1 1 200 46 196 215 98 7 96 1 1 98 7 96 98 7 96 103 242 60 238 1 1 269 69 265 280 4 1 1 4 284 98 7 96 1 1 98 7 96 100', 'A:16,a0@8 B:16,b0@0,b1@8 C:1 D:24,b0@8,b1@16'],
  [54, '103 63 118 4 113 106 112 186 98 3 186 109 112 186 98 3 186 114 106 64 122 5 117 109 112 186 98 3 186 115 4 112', 'A:16,a0@8 B:56,b0@16,b1@32,b2@40,a0@8 C:16,a0@8 D:16,a0@8 E:16,a0@8'],
  [55, '8 1 1 1 66 5 0 8 5 65 66 8 1 37 66 5 0 8 5 65 67 8 1 37 8 1 37 8 1 37', 'A:16,a0@0,a1@8 B:16,b0@0,b1@8 C:40,c0@25,c1@32,b0@0,b1@8,a0@16,a1@24 D:24,b0@8,b1@16 E:24,e0@16,b0@0,b1@8'],
];

describe('object layout and multiple inheritance', () => {
  it('prints and lays out what g++ does', () => {
    expect(objectsPresets.map((item) => item.id)).toEqual(Object.keys(REAL));
    for (const { id, code: source } of objectsPresets) for (const run of analyze(source).runs) if (run) expect(prints(run), id).toBe(REAL[id]);
    for (const [seed, text, layout] of REAL_RANDOM) {
      const analysis = analyze(randomClassProgram(seed));
      for (const run of analysis.runs) if (run) expect(prints(run), `${seed}`).toBe(text);
      expect(layouts(analysis), `${seed}`).toBe(layout);
    }
  });

  it('gives the numbers the lesson speaks of', () => {
    const derived = analyze(preset('ob-derived'));
    expect(['Base', 'DerivedA', 'DerivedB'].map((name) => cells(derived, name))).toEqual(['0 vptr, 8 id', '0 vptr, 8 id, 12 side', '0 vptr, 8 id, 12 width, 16 height']);
    const two = analyze(preset('ob-two'));
    expect(cells(two, 'c')).toBe('0 a_, 4 b_');
    // Each comparison converts pc as well.
    expect(moves(two)).toEqual([0, 4, 0, 4, -4]);

    const tile = analyze(preset('ob-tables'));
    expect(cells(tile, 'Tile')).toBe('0 vptr, 8 side, 16 vptr, 24 price, 28 count');
    expect(tables(tile, 'Tile')).toEqual(['0: Shape::area Tile::cost', '16: -16Tile::cost Priced::tax']);
    expect(cpThunks(tile.checked.world, 'Tile')).toMatchObject([{ signature: 'cost()', adjust: -16 }]);
    expect(tile.units.map((unit) => unit.size('Tile'))).toEqual([32, 24, 12]);
    expect(tile.units.map(cpTableBytes)).toEqual([120, 152, 96]);
    expect(each(preset('ob-tables'), (run) => [run.steps, run.loads, run.reads, run.most, run.tests, run.adjusted])).toEqual({ cxx: [67, 23, 12, 2, 0, 1], search: [100, 50, 24, 5, 4, 0], fat: [59, 17, 6, 1, 0, 1] });

    // The first base class with virtual methods moves to the front; the fields before it do not.
    const first = analyze(preset('ob-first'));
    expect(cells(first, 'Handle')).toMatch(/^0 vptr, 8 /);
    expect(first.units.map((unit) => Boolean(unit.impossible))).toEqual([false, false, true]);
    expect(first.runs[2]).toBeUndefined();

    const padding = analyze(preset('ob-padding'));
    const [loose, tight] = ['Loose', 'Tight'].map((name) => padding.units[0].size(name));
    expect([loose, tight]).toEqual([24, 16]);
    expect(cpGaps(loose, padding.units[0].cells('Loose')).reduce((sum, gap) => sum + gap.size, 0) - cpGaps(tight, padding.units[0].cells('Tight')).reduce((sum, gap) => sum + gap.size, 0)).toBe(8);

    const twice = analyze(preset('ob-twice'));
    expect(twice.checked.world.subobjects('File').filter((part) => part.name === 'Counter')).toHaveLength(2);
    expect(twice.units.map((unit) => Boolean(unit.impossible))).toEqual([false, true, false]);
  });

  it('keeps what the challenge and the quiz say', () => {
    const before = preset('ob-tables');
    const after = before.replace('public Shape, public Priced', 'public Priced, public Shape');
    expect(after).not.toBe(before);
    const [old, swapped] = [analyze(before), analyze(after)];
    expect([old, swapped].map(({ runs }) => [runs[0]!.steps, runs[0]!.adjusted, prints(runs[0])])).toEqual([[67, 1, '30 29 3'], [66, 0, '30 29 3']]);
    expect([old, swapped].map(({ units }) => units[0].size('Tile'))).toEqual([32, 32]);
    expect(cpThunks(swapped.checked.world, 'Tile')).toEqual([]);
    expect(tables(swapped, 'Tile')).toEqual(['0: Tile::cost Priced::tax', '16: Shape::area']);
    for (const number of ['16', '32', '67', '66']) expect(objectsLesson.answer).toContain(number);
    expect(objectsLesson.quiz.correct).toBe(0);
  });

  it('writes the code of a call in three ways', () => {
    const tile = analyze(preset('ob-tables'));
    expect(code(tile, 'p->cost()')).toEqual(['t1 = [p]', 't2 = [t1]', 'call t2(p)']);
    expect(code(tile, 'p->cost()', 1)).toEqual(['t1 = [p]', 't2 = [t1]', 'L1:', 't3 = [t2]', 'if t3 == 2 goto L2', 't2 = t2 + 16', 'goto L1', 'L2:', 't4 = [t2 + 8]', 't5 = [t4 + 8]', 'call t5(p)']);
    expect(code(tile, 'p->cost()', 2)).toHaveLength(2);
    expect(cpTableName(tile.checked, 'cxx', [...tile.units[0].tables.keys()].find((id) => id.includes('Tile'))!)).toContain('Tile');
    // Known at compile time: one ordinary call, no table.
    const plain = analyze(`class A { public: virtual int f() { return 1; } int g() { return 2; } };\nclass B final : public A { public: int f() override { return 3; } };\n${main('A a; B* b = new B; A* p = b; print(a.f()); print(p->g()); print(b->f()); print(p->f());')}`);
    expect(['a.f()', 'p->g()', 'b->f()', 'p->f()'].map((call) => code(plain, call).length)).toEqual([1, 1, 1, 3]);
    expect(plain.runs.map(prints)).toEqual(['1 2 3 3', '1 2 3 3', '1 2 3 3']);
  });

  it('moves pointers, and leaves null pointers alone', () => {
    const source = (body: string) => `class A { public: int a = 1; };\nclass B { public: int b = 2; };\nclass C : public A, public B { public: int c = 3; };\n${main(body)}`;
    expect(each(source('C c; B* b = &c; print(b->b); C* back = static_cast<C*>(b); print(back == &c); print(back->c);'), prints)).toMatchObject({ cxx: '2 1 3' });
    expect(each(source('C* c = nullptr; B* b = c; print(b == nullptr); C* back = static_cast<C*>(b); print(back == nullptr);'), prints)).toMatchObject({ cxx: '1 1', fat: '1 1' });
    expect(moves(analyze(source('C c; C* p = &c; B* b = p; print(b == p);')))[0]).toBe(4);
  });

  it('says what is wrong, and where', () => {
    const A = 'class A { public: int x = 1; virtual int f() { return x; } private: int s = 3; };\n';
    const B = 'class B : public A { public: int y = 2; };\n';
    expect(problem(A + main('A a; print(a.s);'))).toBe('A::s 是 private，只有 A 自己的方法能用。 [s]');
    expect(problem(A + main('A a; print(a.y);'))).toBe('A 和它的父类里没有 y。 [y]');
    expect(problem(A + main('A a; print(a->x);'))).toBe('-> 左边要是指针，这里是 A。 [a]');
    expect(problem(A + main('A* p = nullptr; print(p->x);'))).toBe('这个指针是 nullptr，后面没有对象。 [p->x]');
    expect(problem(A + B + main('A a; B* b = &a;'))).toBe('从 A* 到 B* 要写明：static_cast<B*>(…)。 [&a]');
    expect(problem(A + B + main('A a; B* b = static_cast<B*>(&a); print(b->y);'))).toBe('static_cast 不检查对象：这里的对象其实是 A，不是 B。 [static_cast<B*>(&a)]');
    expect(problem(A + main('A a; a = a;'))).toBe('复制对象会只留下声明的那一截；这里请用指针 A*。 [a = a;]');
    expect(problem(`${A}A* f() { A a; return &a; }\n${main('print(f()->x);')}`)).toBe('对象 a 已经不在了，指针还指着它。 [f()->x]');
    expect(problem(`class A { public: virtual int f() = 0; };\n${main('A a;')}`)).toBe('A 是抽象类，A::f() 还没有方法体，造不出对象。 [A a;]');
    expect(problem(`class A { public: int f() { return 1; } };\nclass B : public A { public: int f() override { return 2; } };\n${main('')}`)).toContain('父类里没有虚方法 f()，不能写 override。');
    expect(problem(`class A final { };\nclass B : public A { };\n${main('')}`)).toBe('A 是 final，不能再有子类。 [A]');
    expect(problem(`class A { public: int x = 1; };\nclass B { public: int x = 2; };\nclass C : public A, public B { };\n${main('C c; print(c.x);')}`)).toBe('C 从 A, B 都得到了 x，要写明是哪一个，例如 A::x。 [x]');
    expect(problem(`class A { };\nclass B : public virtual A { };\n${main('')}`)).toBe('这里没有虚继承，父类出现几次就有几份。 [virtual]');
    expect(problem(`class A { public: virtual ~A() { } };\n${main('')}`)).toBe('这里没有析构函数。 [~]');
    expect(problem(main('A* p = nullptr;'))).toBe('没有叫 A 的类；类要先写出来，再使用。 [A]');
    expect(problem(main('while (1) { }'))).toBe('执行超过 20000 步，请缩小示例。 [1]');
    expect(problem(`int f(int x) { return f(x + 1); }\n${main('print(f(1));')}`)).toBe('调用超过 60 层，请缩小示例。 [f(x + 1)]');
    expect(problem(main('int x = 2147483647; x = x + 1;'))).toBe('结果 2147483648 超出了 int 的范围，C++ 没有规定结果。 [x + 1]');
    expect(problem(`${main('')}${' '.repeat(CP_LIMITS.source)}`)).toContain(String(CP_LIMITS.source));
    // Nothing nested deeply may get as far as the call stack.
    for (const text of ['('.repeat(1200), '-'.repeat(1200), '!'.repeat(1200), '{'.repeat(1200), 'if (1) '.repeat(300)]) expect(analyzeObjects(main(text)).ok).toBe(false);
  });

  it('gives the same results in all three ways, whatever the program', { timeout: 30_000 }, () => {
    let adjusted = 0;
    const missing = [0, 0, 0];
    for (let seed = 1000; seed < 1300; seed++) {
      const source = randomClassProgram(seed);
      const analysis = analyze(source);
      const [cxx] = analysis.runs;
      analysis.runs.forEach((run, way) => {
        if (run) expect(prints(run), `${seed} ${way}`).toBe(prints(cxx));
        else { missing[way]++; expect(analysis.units[way].impossible, `${seed}`).toBeTruthy(); }
      });
      adjusted += cxx!.adjusted;
      for (const name of cpMade(analysis)) for (const unit of analysis.units) {
        if (unit.impossible) continue;
        // Cells and gaps fill the object exactly once.
        const placed = unit.cells(name);
        const pieces = [...placed, ...cpGaps(unit.size(name), placed)].sort((a, b) => a.offset - b.offset);
        let at = 0;
        for (const piece of pieces) { expect(piece.offset, `${seed} ${name}`).toBe(at); at += piece.size; }
        expect(at, `${seed} ${name}`).toBe(unit.size(name));
      }
      expect(analysis.frames.at(-1)!.kind).toBe('complete');
    }
    expect(adjusted).toBeGreaterThan(20);
    expect(missing[0]).toBe(0);
    expect(missing[1]).toBeLessThan(60);
    expect(missing[2]).toBeLessThan(90);
  });
});
