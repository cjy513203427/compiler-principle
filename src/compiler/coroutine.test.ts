import { describe, expect, it } from 'vitest';
import { coroutineLesson, coroutinePresets } from '../content/coroutine';
import { CO_LIMITS, coText, lowerCoroutines, parseCoroutines } from './colang';
import { analyzeCoroutines, CO_VERSIONS, machineText, TRACE_LIMIT, type CoAnalysis, type CoVersionId } from './coroutine';
import { randomCoSource } from './coroutine.random';

function analyze(source: string): CoAnalysis {
  const result = analyzeCoroutines(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (source: string) => {
  const result = analyzeCoroutines(source);
  if (result.ok) throw new Error('expected a mistake');
  return { message: result.issue.message, text: source.slice(result.issue.start, result.issue.end) };
};
const preset = (id: string) => analyze(coroutinePresets.find((item) => item.id === id)!.code);
const run = (analysis: CoAnalysis, id: CoVersionId) => analysis.runs.find((item) => item.id === id)!;
const slots = (analysis: CoAnalysis, id: Exclude<CoVersionId, 'stack'>) => analysis.functions.map((item) => item.machines[id].layout.slots.length);
const CORRECT = CO_VERSIONS.filter((id) => id !== 'careless');

/** Everything that has to hold for any program at all. */
function verify(source: string) {
  const analysis = analyze(source);
  const base = run(analysis, 'stack');
  for (const id of CORRECT) {
    const other = run(analysis, id);
    expect({ id, output: other.output, error: other.error, resumes: other.resumes, created: other.created })
      .toEqual({ id, output: base.output, error: base.error, resumes: base.resumes, created: base.created });
    expect(other.lost, id).toBeUndefined();
  }
  if (!base.limited) expect({ output: analysis.reference.output, error: analysis.reference.error }).toEqual({ output: base.output, error: base.error });
  expect(run(analysis, 'live').stores).toBeLessThanOrEqual(run(analysis, 'all').stores);
  expect(run(analysis, 'share').stores).toBe(run(analysis, 'live').stores);
  expect(run(analysis, 'once').stores).toBeLessThanOrEqual(run(analysis, 'share').stores);
  expect(run(analysis, 'once').loads).toBe(run(analysis, 'live').loads);
  expect(run(analysis, 'share').peak).toBeLessThanOrEqual(run(analysis, 'live').peak);
  for (const { fn, points, reasons, machines, most } of analysis.functions) {
    expect(machines.share.layout.slots.length).toBeGreaterThanOrEqual(most);
    for (const point of points) {
      // Two registers that survive the same suspension never share a slot.
      const taken = point.live.map((name) => machines.share.layout.slotOf.get(name));
      expect(new Set(taken).size).toBe(point.live.length);
      // The explanation shown for each register, found by walking forward, agrees with the backward analysis.
      expect(reasons[point.id].filter((reason) => reason.use !== undefined).map((reason) => reason.name), `${fn.name} ${point.id}`).toEqual(point.live);
      expect(point.hasty.every((name) => point.live.includes(name))).toBe(true);
    }
  }
  return analysis;
}

describe('coroutines as state machines', () => {
  it('runs every preset the same way in all correct versions', () => {
    const expected: Record<string, number[]> = {
      'co-intro': [10, 22, 36],
      'co-fib': [0, 1, 1, 2, 3, 5, 8],
      'co-report': [200, 238, 119, 119],
      'co-phases': [0, 1, 2, 30, 21, 12, 3],
      'co-send': [10, 15, 30, 3, 9007],
      'co-tree': [0, 1, 2, 3, 4, 5, 6],
      'co-sieve': [2, 3, 5, 7, 11, 13],
      'co-tasks': [100, 200, 102, 201, 104, 202, 203],
    };
    for (const { id, code } of coroutinePresets) expect(run(verify(code), 'once').output, id).toEqual(expected[id]);
  });

  it('counts what each version keeps', () => {
    const numbers = (id: string) => {
      const analysis = preset(id);
      return CO_VERSIONS.map((version) => [run(analysis, version).stores, run(analysis, version).loads, run(analysis, version).peak]);
    };
    expect(numbers('co-intro')).toEqual([[0, 0, 8], [28, 24, 8], [16, 14, 6], [16, 14, 4], [10, 14, 4], [6, 5, 6]]);
    expect(numbers('co-tasks').slice(0, 5)).toEqual([[0, 0, 18], [69, 69, 18], [34, 34, 8], [34, 34, 8], [13, 34, 8]]);
    expect([slots(preset('co-report'), 'all'), slots(preset('co-report'), 'live'), slots(preset('co-report'), 'share')]).toEqual([[8], [4], [2]]);
    expect([slots(preset('co-phases'), 'live'), slots(preset('co-phases'), 'share')]).toEqual([[4], [3]]);
    expect(run(preset('co-tree'), 'stack')).toMatchObject({ resumes: 32, fromMain: 8, created: 15 });
  });

  it('keeps a variable that is only read after going round the loop', () => {
    const analysis = preset('co-intro');
    const { fn, points, reasons, passes } = analysis.functions[0];
    expect(fn.code.map(coText)).toEqual(['i = from', 'L1:', 't1 = i < to', 'if not t1 goto L2', 'yield i', 'i = i + 1', 'goto L1', 'L2:', 'finish']);
    expect(points.map((point) => [point.live, point.hasty])).toEqual([[['from', 'to'], ['from', 'to']], [['to', 'i'], ['i']]]);
    expect(reasons[1]).toEqual([
      { name: 'from', dropped: 'unused' },
      { name: 'to', use: 2, loops: true },
      { name: 'i', use: 5, loops: false },
      { name: 't1', dropped: 'rewritten' },
    ]);
    expect(passes).toBe(3);
    expect(run(analysis, 'careless')).toMatchObject({ output: [10], lost: { name: 'to', fn: 'range' } });
    // Without a loop a single pass is enough.
    expect(run(preset('co-report'), 'careless').lost).toBeUndefined();
  });

  it('writes the state machine that the lesson prints', () => {
    const { fn, machines } = preset('co-intro').functions[0];
    const listing = (version: 'live' | 'once') => machines[version].code.map((inst) => (inst.op === 'dispatch' || inst.op === 'label' ? '' : '  ') + machineText(inst, fn.points)).join('\n');
    expect(listing('live')).toBe(coroutineLesson.walkthrough![3].example);
    // Shared slots, and `to` is not stored again.
    expect(listing('once')).toContain('L1:\n  t1 = i < to\n  if not t1 goto L2\n  frame[0] = i\n  state = 1\n  return i\nS1:\n  to = frame[1]\n  i = frame[0]');
  });

  it('gives the answer of the challenge', () => {
    const { code } = coroutinePresets.find((item) => item.id === 'co-report')!;
    const changed = verify(code.replace('  yield total - half;', '  print(net);\n  yield total - half;'));
    expect(slots(preset('co-report'), 'share')).toEqual([2]);
    expect(slots(changed, 'share')).toEqual([3]);
    expect(changed.functions[0].points[3].live).toEqual(['net', 'total', 'half']);
  });

  it('keeps the value of a half-finished expression and receives what is sent', () => {
    const analysis = preset('co-send');
    expect(analysis.functions[0].points[3].live).toEqual(['t3']);
    expect(run(analysis, 'once').events.at(-1)).toMatchObject({ kind: 'suspend', value: 9007 });
    // The first value has no `yield` waiting for it, so it is dropped; next sends 0.
    const echo = verify('gen echo() { int got = yield 1; while (1) { got = yield got; } }\ngen e = echo();\nsend(e, 5); print(value(e)); send(e, 6); print(value(e)); next(e); print(value(e));');
    expect(run(echo, 'once').output).toEqual([1, 6, 0]);
  });

  it('stores a variable again when only one way to the suspension leaves it unchanged', () => {
    const analysis = verify('gen f(int a, int b) {\n  while (b > 0) {\n    yield a;\n    if (b == 2) { a = a + 1; }\n    b = b - 1;\n  }\n}\ngen g = f(5, 4);\nwhile (next(g)) { print(value(g)); }');
    expect(analysis.functions[0].machines.once.points[1]).toMatchObject({ saved: ['a', 'b'], skipped: [] });
    const constant = verify('gen f(int a, int b) {\n  while (b > 0) {\n    yield a;\n    if (b == 2) { print(a); }\n    b = b - 1;\n  }\n}\ngen g = f(5, 4);\nwhile (next(g)) { print(value(g)); }');
    expect(constant.functions[0].machines.once.points[1]).toMatchObject({ saved: ['b'], skipped: ['a'] });
  });

  it('keeps two variables of the same name apart', () => {
    const analysis = verify('gen f() {\n  int x = 1;\n  { int x = 2; yield x; yield x + 1; }\n  yield x;\n  int t1 = 7;\n  yield t1 * (x + 1);\n}\ngen g = f();\nwhile (next(g)) { print(value(g)); }');
    expect(run(analysis, 'once').output).toEqual([2, 3, 1, 14]);
    expect(analysis.functions[0].fn.registers).toContain('x.2');
    expect(new Set(analysis.functions[0].fn.registers).size).toBe(analysis.functions[0].fn.registers.length);
  });

  it('stops at the same mistake with the same output', () => {
    const wrong = (body: string) => run(verify(`gen f(int n) { yield 6 / n; yield 9007199254740991 + n; }\n${body}`), 'once');
    expect(wrong('gen g = f(0); print(1); next(g);')).toMatchObject({ output: [1], error: '整数除法的除数不能为 0。' });
    expect(wrong('gen g = f(3); next(g); print(value(g)); next(g);')).toMatchObject({ output: [2], error: '计算结果超出安全整数范围。' });
    expect(wrong('gen g = f(3); print(value(g));').error).toBe('这个协程现在没有值：还没恢复过，或者已经结束了。');
    expect(wrong('gen g = f(-9); next(g); next(g); next(g); print(next(g)); print(value(g));')).toMatchObject({ output: [0] });
    expect(wrong('print(5 % 0);').error).toBe('整数除法的除数不能为 0。');
  });

  it('stops endless work, nesting and creation at the same place in every version', () => {
    const tick = 'gen tick(int n) { while (1) { yield n; n = n + 1; } }\n';
    expect(run(verify(`${tick}gen g = tick(0);\nwhile (1) { next(g); }`), 'once')).toMatchObject({ limited: true, error: `执行的指令超过 ${CO_LIMITS.work} 条，已停止。检查循环能不能结束。` });
    expect(run(verify(`${tick}while (1) { gen g = tick(0); }`), 'once').created).toBe(CO_LIMITS.coroutines);
    expect(run(verify(`${tick}while (1) { print(1); }`), 'once').output).toHaveLength(CO_LIMITS.prints);
    expect(run(verify('gen deep(int n) { gen inner = deep(n + 1); next(inner); yield n; }\ngen g = deep(0);\nnext(g);'), 'once').error).toBe(`协程一个恢复一个，超过了 ${CO_LIMITS.depth} 层。`);
  });

  it('shows at most a bounded number of events', () => {
    const analysis = verify('gen f() { while (1) { yield 1; } }\ngen g = f();\nint n = 0;\nwhile (n < 60) { next(g); n = n + 1; }');
    expect(run(analysis, 'once').events).toHaveLength(TRACE_LIMIT);
    expect(run(analysis, 'once').hidden).toBe(1 + 120 - TRACE_LIMIT);
    expect(analysis.frames.filter((frame) => frame.kind === 'event')).toHaveLength(TRACE_LIMIT);
  });

  it('explains what cannot be written, pointing at the place', () => {
    const one = 'gen one() { yield 1; }\n';
    expect(issue('yield 1;')).toEqual({ message: 'yield 只能写在 gen 函数里：主程序不是协程，没有谁来恢复它。', text: 'yield' });
    expect(issue(`${one}return;`).message).toBe('return 只能写在 gen 函数里。');
    expect(issue('gen f() { yield 1; return 2; } print(1);')).toEqual({ message: '协程用 yield 给出值，return 后面直接写分号，表示到此结束。', text: '2' });
    expect(issue('gen f() { int x = 1 + yield 2; } print(1);').message).toBe('yield 写在式子中间时要加括号，例如 total + (yield 1)。');
    expect(issue('gen f() { print(1); } gen g = f();').message).toBe('gen 函数 f 里没有 yield，不需要做成协程。');
    expect(issue(one).message).toBe('还没有主程序：在 gen 函数外面创建协程，再用 next 恢复它。');
    expect(issue('print(1);').message).toBe('至少写一个 gen 函数，例如 gen one() { yield 1; }。');
    expect(issue(`${one}int x = one();`)).toEqual({ message: '这里需要整数，得到的是协程。用 value(…) 取它给出的值。', text: 'one()' });
    expect(issue(`${one}next(3);`)).toEqual({ message: '这里需要一个协程，例如 range(1, 4) 或者 gen 变量。', text: '3' });
    expect(issue(`${one}gen g = two();`).message).toBe('没有叫 two 的 gen 函数。');
    expect(issue(`${one}gen g = one(1);`).message).toBe('one 需要 0 个实参，这里写了 1 个。');
    expect(issue('gen f() { yield n; } int n = 1;')).toEqual({ message: '变量 n 没有在这个函数里声明；gen 函数读不到主程序的变量。', text: 'n' });
    expect(issue(`${one}value(one());`).message).toBe('单独成句的式子只能是 yield、next(…) 或 send(…)。');
    expect(issue('int f() { }').message).toBe('本页只有 gen 函数，没有普通函数。');
    expect(issue(`${one}${one}print(1);`).message).toBe('函数 one 重复定义；不支持重载。');
    expect(issue(`${one}int x = 1; int x = 2;`).message).toBe('同一作用域内重复声明 x。');
    expect(issue(`${one}int x = 1 && 2;`)).toEqual({ message: '本页的协程方言没有 &&，请换一种写法。', text: '&&' });
    expect(issue(' '.repeat(CO_LIMITS.source + 1)).message).toBe('教学程序最多 2000 个字符，请缩小示例。');
    expect(issue(`gen f() { ${'yield 1 + 2 * 3;'.repeat(60)} } print(1);`).message).toBe(`一个函数的中间代码最多 ${CO_LIMITS.code} 条，请缩小示例。`);
  });

  it('numbers suspension points in the order they are reached inside an expression', () => {
    const { functions } = lowerCoroutines(parseCoroutines('gen f() { int x = yield (yield 1) + (yield 2); print(x); } print(1);'));
    expect(functions.get('f')!.code.map(coText)).toEqual(['t1 = yield 1', 't2 = yield 2', 't3 = t1 + t2', 'x = yield t3', 'print x', 'finish']);
    expect(functions.get('f')!.code.flatMap((inst) => (inst.op === 'yield' ? [inst.id] : []))).toEqual([1, 2, 3]);
  });

  it('agrees with the syntax-tree interpreter on seeded random programs', { timeout: 60_000 }, () => {
    let lost = 0;
    let resumed = 0;
    let shared = 0;
    let skipped = 0;
    for (let seed = 1; seed <= 1200; seed++) {
      const analysis = verify(randomCoSource(seed));
      if (run(analysis, 'careless').lost) lost++;
      if (run(analysis, 'once').resumes > 3) resumed++;
      if (slots(analysis, 'share').join() !== slots(analysis, 'live').join()) shared++;
      if (run(analysis, 'once').stores < run(analysis, 'share').stores) skipped++;
    }
    // The programs are not trivial: coroutines are resumed, slots are shared, stores are saved and the careless version fails.
    expect(lost).toBeGreaterThan(60);
    expect(resumed).toBeGreaterThan(500);
    expect(shared).toBeGreaterThan(300);
    expect(skipped).toBeGreaterThan(400);
  });
});
