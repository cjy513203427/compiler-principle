import { describe, expect, it } from 'vitest';
import { memoryModelLesson, memoryModelPresets } from '../content/memmodel';
import { MM_LIMITS, parseMemory } from './memlang';
import { analyzeMemory, mmBarriers, mmExplore, mmCompile, mmExtra, mmInstruction, MM_WAYS, type MmWayId } from './memmodel';
import { axiomaticResults } from './memmodel.axioms';
import { randomMemoryProgram } from './memmodel.random';

const analyze = (source: string) => { const result = analyzeMemory(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const preset = (id: string) => memoryModelPresets.find((item) => item.id === id)!.code;
const texts = (source: string) => Object.fromEntries(analyze(source).runs.map((run) => [run.id, run.outcomes.map((outcome) => outcome.text)])) as Record<MmWayId, string[]>;
const all = (list: string[]) => Object.fromEntries(MM_WAYS.map(({ id }) => [id, list]));

describe('threads and the memory model', () => {
  it('gives the results the lesson speaks of for every preset', () => {
    const count = analyze(preset('mm-count'));
    expect(count.runs[0].orders).toBe(6n);
    expect(texts(preset('mm-count'))).toEqual(all(['value = 1', 'value = 2']));
    expect(count.shown.outcome.text).toBe('value = 1');
    expect(count.runs[0].races.map((race) => race.field)).toEqual(['value', 'value', 'value']);

    expect(texts(preset('mm-sync'))).toEqual({ ...all(['value = 2']), arm: ['value = 1', 'value = 2'] });
    expect(texts(preset('mm-foo'))).toEqual({ ...all(['i = 0, j = 0', 'i = 0, j = 7', 'i = 1, j = 7']), arm: ['i = 0, j = 0', 'i = 0, j = 7', 'i = 1, j = 0', 'i = 1, j = 7'] });
    // The reader may miss one of the two changes, or both.
    expect(texts(preset('mm-watch'))).toEqual(all(['local = 2, changes = 0', 'local = 2, changes = 1', 'local = 2, changes = 2']));

    // Nothing is volatile, so the barriers have nowhere to go.
    const buffer = analyze(preset('mm-buffer'));
    expect(buffer.runs.map((run) => mmExtra(buffer.runs, run).map((outcome) => outcome.text))).toEqual([[], ...Array(4).fill(['r1 = 0, r2 = 0'])]);
    const raise = analyze(preset('mm-raise'));
    expect(raise.runs.map((run) => mmExtra(raise.runs, run).map((outcome) => outcome.text))).toEqual([[], ['value = 2'], [], ['value = 2'], []]);
    expect(raise.runs[0].races).toEqual([]);

    expect(texts(preset('mm-spin'))).toEqual(all(['value = 1', 'value = 2']));
    expect(texts(preset('mm-cas'))).toEqual({ ...all(['value = 2']), arm: ['value = 1', 'value = 2'] });
    expect(texts(preset('mm-hoist'))).toEqual(all(['stop = 1', '有线程永远停不下来']));
  });

  it('keeps what the challenge, the quiz and the misconception say', () => {
    const plain = analyze(preset('mm-foo').replace('volatile int a', 'int a'));
    const extra = (id: MmWayId) => mmExtra(plain.runs, plain.runs.find((run) => run.id === id)!).map((outcome) => outcome.text);
    expect([extra('x86'), extra('x86-barriers'), extra('arm'), extra('arm-barriers')]).toEqual([[], [], ['i = 1, j = 0'], ['i = 1, j = 0']]);
    expect(new Set(plain.runs[0].races.map((race) => race.field))).toEqual(new Set(['a', 'b']));

    const volatile = analyze(preset('mm-count').replace('int value', 'volatile int value'));
    expect(volatile.runs[0].races).toEqual([]);
    expect(volatile.runs.map((run) => run.outcomes.map((outcome) => outcome.text))).toEqual(Array(5).fill(['value = 1', 'value = 2']));
    expect(memoryModelLesson.quiz.correct).toBe(0);
    const retry = 'volatile int value = 0;\nthread A { int old = value; while (!value.compareAndSet(old, old + 1)) { old = value; } }\nthread B { int seen = value; while (!value.compareAndSet(seen, seen + 1)) { seen = value; } }\nprint(value);';
    expect(texts(retry)).toEqual(all(['value = 2']));
  });

  it('puts the barriers where the lesson says and picks the instructions', () => {
    const { codes } = analyze(preset('mm-foo'));
    const barriers = (thread: number) => codes[thread].ops.flatMap((op, index) => (op.kind === 'fence' ? [[op.needs.join(' + '), mmInstruction(codes[thread].ops, index, 'x86'), mmInstruction(codes[thread].ops, index, 'arm')]] : []));
    expect(barriers(0)).toEqual([['LoadStore + StoreStore', undefined, 'dmb ish'], ['StoreLoad', 'mfence', 'dmb ish']]);
    expect(barriers(1)).toEqual([['LoadLoad + LoadStore', undefined, 'dmb ishld']]);
    // compareAndSet and taking a lock empty the store buffer by themselves.
    const lock = analyze(preset('mm-sync')).codes[0];
    expect([mmBarriers(lock, 'x86'), mmBarriers(lock, 'arm')]).toEqual([1, 3]);
    const swap = analyze('volatile int x; thread A { x.compareAndSet(0, 1); } print(x);').codes[0];
    expect([mmBarriers(swap, 'x86'), mmBarriers(swap, 'arm')]).toEqual([0, 2]);
  });

  it('orders what a processor must not reorder', () => {
    const arm = (source: string) => { const program = parseMemory(source); return mmExplore(program, program.threads.map((thread) => mmCompile(program, thread)), 'arm').outcomes.map((outcome) => outcome.text); };
    // A read and a later write change places, unless the write needs the value or waits for a test.
    expect(arm('int x, y; thread A { int a = x; y = 1; } thread B { int b = y; x = 1; } print(a, b);')).toContain('a = 1, b = 1');
    expect(arm('int x, y; thread A { int a = x; y = a; } thread B { int b = y; x = b; } print(a, b);')).toEqual(['a = 0, b = 0']);
    expect(arm('int x, y; thread A { int a = x; if (a == 1) { y = 1; } } thread B { int b = y; if (b == 1) { x = 1; } } print(a, b);')).toEqual(['a = 0, b = 0']);
    // A read may run ahead of a test it depends on.
    expect(arm('int data, ready; thread A { synchronized (this) { data = 7; } ready = 1; } thread B { int got = 0; int seen = ready; if (seen == 1) { got = data; } } print(seen, got);')).toContain('seen = 1, got = 0');
    // Two reads of the same variable never go back in time.
    expect(arm('int x; thread A { x = 1; } thread B { int a = x; int b = x; } print(a, b);')).not.toContain('a = 1, b = 0');
    // A thread reads its own write even while that write is waiting.
    expect(arm('int x; thread A { x = 1; int a = x; } thread B { x = 2; } print(a);')).toEqual(['a = 1', 'a = 2']);
  });

  it('finds the same results as the rules written down as axioms', () => {
    let [compared, weak] = [0, 0];
    for (let seed = 1; seed <= 160; seed++) {
      const source = randomMemoryProgram(seed);
      const expected = axiomaticResults(source, 4000);
      if (!expected) continue;
      compared++;
      const { runs } = analyze(source);
      for (const run of runs) {
        expect(run.outcomes.map((outcome) => outcome.values.join()).sort(), `${seed} ${run.id}\n${source}`).toEqual([...expected[run.id]].sort());
        weak += mmExtra(runs, run).length;
      }
    }
    expect(compared).toBeGreaterThan(35);
    expect(weak).toBeGreaterThan(20);
  }, 30_000);

  it('gives race-free programs only the results of taking turns once the barriers are there', () => {
    let [free, repaired] = [0, 0];
    for (let seed = 100; seed <= 220; seed++) {
      const { runs } = analyze(randomMemoryProgram(seed, seed % 2 === 0));
      if (runs[0].races.length || runs.some((run) => run.limited)) continue;
      free++;
      const [turns, x86, x86Barriers, arm, armBarriers] = runs.map((run) => run.outcomes.map((outcome) => outcome.text));
      expect(x86Barriers).toEqual(turns);
      expect(armBarriers).toEqual(turns);
      if (x86.length > turns.length || arm.length > turns.length) repaired++;
    }
    expect(free).toBeGreaterThan(30);
    expect(repaired).toBeGreaterThan(5);
  }, 30_000);

  it('replays a path that really ends in the result it shows', () => {
    for (const { code } of memoryModelPresets) {
      const { runs, program, codes, frames } = analyze(code);
      expect(frames[0].kind).toBe('code');
      expect(frames[frames.length - 1].kind).toBe('complete');
      for (const run of runs) for (const outcome of run.outcomes) {
        expect(outcome.moments).toHaveLength(outcome.events.length + 1);
        const last = outcome.moments[outcome.moments.length - 1];
        if (outcome.stuck) continue;
        expect(last.threads.every((thread) => thread.ended && !thread.buffer.length)).toBe(true);
        expect(program.prints.map((name) => last.memory[name] ?? last.threads[program.threads.findIndex((thread) => thread.locals.includes(name))].locals[name])).toEqual(outcome.values);
        for (const event of outcome.events) if (event.op >= 0) expect(codes[event.thread].ops[event.op].kind).not.toBe('fence');
      }
    }
  });

  it('notices a deadlock and says when it had to stop', () => {
    const dead = analyze('int n = 0;\nthread A { synchronized (a) { synchronized (b) { n += 1; } } }\nthread B { synchronized (b) { synchronized (a) { n += 1; } } }\nprint(n);');
    expect(dead.runs[4].outcomes.map((outcome) => outcome.text)).toEqual(['n = 2', '有线程永远停不下来']);
    // Taking a lock twice only counts.
    expect(texts('int n = 0;\nthread A { synchronized (a) { synchronized (a) { n += 1; } } }\nprint(n);')).toEqual(all(['n = 1']));
    const big = analyze(`int n = 0;\n${['A', 'B', 'C', 'D'].map((name) => `thread ${name} { n += 1; n += 1; n += 1; n += 1; }`).join('\n')}\nprint(n);`);
    expect(big.runs.some((run) => run.limited)).toBe(true);
    expect(big.frames[big.frames.length - 1].message).toContain(String(MM_LIMITS.states));
    const endless = analyze('int n = 0;\nthread A { while (n == 0) { } }\nprint(n);');
    expect(endless.runs[0].outcomes.map((outcome) => outcome.text)).toEqual(['有线程永远停不下来']);
  });

  it('points at what it cannot read', () => {
    const issue = (source: string) => { const result = analyzeMemory(source); if (result.ok) throw new Error('no issue'); return [source.slice(result.issue.start, result.issue.end), result.issue.message]; };
    expect(issue('int x; thread A { y = 1; } print(x);')).toEqual(['y', 'y 没有声明过。']);
    expect(issue('int x; thread A { int a = 1; } thread B { x = a; } print(x);')[1]).toContain('a 是另一个线程的局部变量');
    expect(issue('int x; thread A { x.compareAndSet(0, 1); } print(x);')).toEqual(['x', 'compareAndSet 只能用在 volatile 字段上。']);
    expect(issue('int x; thread A { x = 1; }')[1]).toContain('线程后面要有一行 print');
    expect(issue('int x; print(x);')[1]).toContain('这里需要一个线程');
    expect(issue('int x; thread A { int t1 = x; } print(x);')[0]).toBe('t1');
    expect(issue('int x; thread A { if (x) { x = 1; } } print(x);')[1]).toContain('条件要写成一次比较');
    expect(issue(`int x; ${['A', 'B', 'C', 'D', 'E'].map((name) => `thread ${name} { x = 1; }`).join(' ')} print(x);`)).toEqual(['E', '最多 4 个线程。']);
    expect(issue(`int x; thread A { ${'x += 1; '.repeat(30)} } print(x);`)[1]).toContain('超过 40 行');
    expect(issue('int x; thread A { x = 9999999; } print(x);')[1]).toContain('1000000');
    expect(issue('int x; thread A { x = 1 % 2; } print(x);')[0]).toBe('%');
  });
});
