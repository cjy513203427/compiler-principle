import { describe, expect, it } from 'vitest';
import {
  CORRECT_LOCK_VERSIONS,
  LOCK_VERSIONS,
  analyzeLocks,
  analyzeLocksProgram,
  atomicOps,
  isWrongLockVersion,
  parseLockConfig,
  type LockAnalysis,
  type LockVersion,
  type SyncFate,
} from './locks';
import { randomLockProgram } from './locks.random';
import { analyzeConcurrentProgram } from './concurrent';
import { analyzeEscape, checkObjects, parseObjects } from './escape';
import { locksPresets } from '../content/locks';
import { concurrentPresets } from '../content/concurrent';

const preset = (id: string) => locksPresets.find((item) => item.id === `locks-${id}`)!.code;
const analyze = (code: string) => analyzeLocksProgram(code);
const ops = (analysis: LockAnalysis) => LOCK_VERSIONS.map((version) => atomicOps(analysis.runs[version]));
const fates = (analysis: LockAnalysis, version: LockVersion) => analysis.blocks.map((block) => analysis.plans[version][block.id].fate);
const reasons = (analysis: LockAnalysis, version: LockVersion) => analysis.blocks.map((block) => analysis.plans[version][block.id].reasons.join(' / '));
const kinds = (analysis: LockAnalysis, version: LockVersion) => analysis.runs[version].events.map((event) => event.kind);
const issue = (source: string) => {
  const result = analyzeLocks(source);
  if (result.ok) throw new Error('expected the program to be rejected');
  return result.issue.message;
};
/** Every correct version runs exactly like the one that keeps every lock. */
const expectFaithful = (analysis: LockAnalysis) => {
  for (const version of CORRECT_LOCK_VERSIONS) {
    expect(analysis.verdicts[version], version).toBe('same');
    expect(analysis.sameOrder[version], version).toBe(true);
    expect(analysis.runs[version].overlaps, version).toEqual([]);
    expect(analysis.runs[version].leaks, version).toEqual([]);
  }
};

describe('lock elimination: presets', () => {
  it('removes the locks only one thread takes, and loses an update when spawn is taken for a call', () => {
    const analysis = analyze(preset('intro'));
    expectFaithful(analysis);
    expect(analysis.runs.keep.output).toEqual([406, 8, 6]);
    expect(analysis.runs.keep.threads).toBe(2);
    expect(analysis.blocks.map((block) => `${analysis.program.functions[block.fn].name}:${block.line}:${block.text}`)).toEqual(['add:10:b', 'work:21:c', 'work:29:mine']);
    expect(ops(analysis)).toEqual([36, 36, 32, 16, 16, 0]);
    expect(fates(analysis, 'local')).toEqual<SyncFate[]>(['kept', 'kept', 'kept']);
    expect(fates(analysis, 'escape')).toEqual<SyncFate[]>(['kept', 'kept', 'local']);
    expect(fates(analysis, 'params')).toEqual<SyncFate[]>(['local', 'kept', 'local']);
    expect(fates(analysis, 'spawnCall')).toEqual<SyncFate[]>(['local', 'local', 'local']);
    expect(reasons(analysis, 'local')[2]).toBe('Buffer#1（第 17 行）：全局逃逸，第 20 行传给 add 的参数 b，不看 add 里面做了什么，只好算它逃逸');
    expect(reasons(analysis, 'escape')[2]).toBe('Buffer#1（第 17 行）：参数逃逸，只是传给别的函数用一下，没被存起来');
    expect(reasons(analysis, 'params')[1]).toBe('work 的形参 c 指向的对象：第 36 行用 spawn 启动 work，对象来自另一个线程');
    expect(analysis.verdicts.spawnCall).toBe('different');
    expect(analysis.runs.spawnCall.output).toEqual([406, 6]);
    expect(kinds(analysis, 'keep')).toEqual(['wait']);
    expect(kinds(analysis, 'spawnCall')).toEqual(['leak', 'overlap', 'lost']);
    const lost = analysis.runs.spawnCall.events[2];
    expect(lost.message).toBe('main 在第 22 行写 Counter@1.n = 3：它在第 22 行读到的是 2，之后 T1 已经把它改成 3，T1 的这次更新被覆盖了。');
    expect(lost.before.slice(-3).map((action) => `${action.thread}:${action.text}`)).toEqual(['T1:写 Counter@1.n = 3', 'T1:读 Counter@1.n，得到 3', 'main:写 Counter@1.n = 3']);
    const wait = analysis.runs.keep.events[0];
    expect(wait.message).toBe('main 要进第 21 行的 synchronized 块，可 Counter@1 的锁在 T1 手里，只好等它解锁。');
    expect(wait.snapshot.threads).toEqual([
      { name: 'main', fn: 'work', line: 21, state: 'waiting', waitingFor: 'Counter@1', held: [] },
      { name: 'T1', fn: 'work', line: 22, state: 'running', held: [{ object: 'Counter@1', line: 21, how: 'real' }] },
    ]);
    expect(wait.snapshot.objects).toEqual([{ name: 'Counter@1', owner: 'T1', count: 1, fields: ['n = 0'], waiters: ['main'] }]);
  });

  it('keeps the locks of objects that escape, even with one thread', () => {
    const analysis = analyze(preset('single'));
    expectFaithful(analysis);
    expect(analysis.runs.keep.threads).toBe(1);
    expect(ops(analysis)).toEqual([24, 18, 12, 12, 12, 12]);
    expect(fates(analysis, 'local')).toEqual<SyncFate[]>(['local', 'kept', 'kept', 'kept']);
    expect(fates(analysis, 'escape')).toEqual<SyncFate[]>(['local', 'kept', 'kept', 'local']);
    expect(reasons(analysis, 'escape')).toEqual([
      'Log#2（第 18 行）：不逃逸，只在 main 里用',
      'Log#3（第 19 行）：全局逃逸，第 20 行传给 save 的参数 k',
      '外部对象：从全局变量、调用结果或外部对象的字段拿到的，不知道还有谁拿着',
      'Log#4（第 22 行）：参数逃逸，只是传给别的函数用一下，没被存起来',
    ]);
    expect(analysis.verdicts.spawnCall).toBe('same');
    expect(analysis.frames.at(-1)!.message).toContain('这段程序里，把 spawn 当成普通调用不影响哪把锁能去掉。');
  });

  it('keeps a lock on a parameter while one caller passes a shared object, and drops it once none does', () => {
    const analysis = analyze(preset('params'));
    expectFaithful(analysis);
    expect(ops(analysis)).toEqual([20, 20, 20, 20, 20, 0]);
    expect(analysis.params.params).toEqual([
      { fn: 'append', name: 'b', local: false, uncalled: false, why: '第 16 行 fill 调用 append 时传入 fill 的形参 b 指向的对象，它也不是线程私有的' },
      { fn: 'fill', name: 'b', local: false, uncalled: false, why: '第 32 行 main 调用 fill 时传入 Buffer#2（第 30 行），它全局逃逸：第 31 行交给 spawn 启动的线程（worker 的参数 shared），别的线程拿到了它' },
      { fn: 'worker', name: 'shared', local: false, uncalled: false, why: '第 31 行用 spawn 启动 worker，对象来自另一个线程' },
    ]);
    expect(analysis.params.escape).toBeUndefined();
    expect(analysis.runs.spawnCall.output).toEqual([6, 3, 3]);
    // Without the spawn, worker is never called and every caller of append passes its own buffer.
    const alone = analyze(preset('params').replace('  spawn worker(both);\n', ''));
    expectFaithful(alone);
    expect(ops(alone)).toEqual([14, 14, 14, 0, 0, 0]);
    expect(alone.params.params!.find((row) => row.fn === 'worker')).toEqual({ fn: 'worker', name: 'shared', local: true, uncalled: true, why: undefined });
    expect(reasons(alone, 'params')).toEqual(['append 的形参 b 指向的对象：每个调用者传进来的都是线程私有的对象']);
  });

  it('drops a nested lock of the same variable: it only re-enters', () => {
    const analysis = analyze(preset('nested'));
    expectFaithful(analysis);
    expect(ops(analysis)).toEqual([32, 32, 32, 32, 16, 0]);
    expect(analysis.runs.keep.reentrant).toBe(8);
    expect(analysis.runs.merge.reentrant).toBe(0);
    expect(fates(analysis, 'merge')).toEqual<SyncFate[]>(['kept', 'nested']);
    const inner = analysis.blocks[1];
    expect(analysis.plans.merge[inner.id]).toMatchObject({ outer: analysis.blocks[0].id, lockReal: false, endReal: false, returnReal: false });
    expect(reasons(analysis, 'merge')[1]).toBe('外面第 7 行的 synchronized (a) 已经拿着同一个对象的锁，a 在里面没被重新赋值：再加一次只是重入');
    expect(analysis.runs.keep.events[0].snapshot.threads[1].held).toEqual([
      { object: 'Account@1', line: 7, how: 'real' },
      { object: 'Account@1', line: 9, how: 'real' },
    ]);
    expect(analysis.runs.keep.output).toEqual([44]);
    expect(analysis.runs.spawnCall.output).toEqual([]);
  });

  it('merges two blocks right next to each other on the same variable', () => {
    const analysis = analyze(preset('coarsen'));
    expectFaithful(analysis);
    expect(ops(analysis)).toEqual([32, 32, 32, 32, 16, 0]);
    expect([analysis.runs.keep.waits, analysis.runs.merge.waits]).toEqual([5, 4]);
    expect(fates(analysis, 'merge')).toEqual<SyncFate[]>(['merged', 'merged']);
    const [first, second] = analysis.blocks;
    expect(analysis.plans.merge[first.id]).toMatchObject({ chain: [first.id, second.id], lockReal: true, endReal: false, returnReal: true });
    expect(analysis.plans.merge[second.id]).toMatchObject({ lockReal: false, endReal: true, returnReal: true });
    expect([analysis.runs.merge.perSync[first.id], analysis.runs.merge.perSync[second.id]]).toEqual([
      { enters: 8, locks: 8, unlocks: 0 },
      { enters: 8, locks: 0, unlocks: 8 },
    ]);
  });

  it('catches two threads in one critical section even when the output happens to be right', () => {
    const analysis = analyze(preset('bank'));
    expectFaithful(analysis);
    expect(analysis.runs.keep.output).toEqual([100, 100, 100, 100, 100, 100]);
    expect(analysis.verdicts.spawnCall).toBe('race');
    expect(analysis.runs.spawnCall.output).toEqual([100, 100, 100, 100, 100, 100]);
    expect(analysis.runs.spawnCall.overlaps).toEqual(['T1 进了第 10 行锁 Bank@3 的块，main 还在第 10 行锁 Bank@3 的块里：两个线程同时在临界区里。']);
    expect(analysis.runs.spawnCall.lost).toEqual(['main 在第 11 行写 Account@1.balance = 90：它在第 11 行读到的是 100，之后 T1 已经把它改成 90，T1 的这次更新被覆盖了。']);
    const four = analyze(preset('bank').replace('quantum=3', 'quantum=4'));
    expectFaithful(four);
    expect(four.verdicts.spawnCall).toBe('different');
    expect(four.runs.spawnCall.output).toEqual([90, 90, 100, 100, 90, 90]);
  });

  it('writes the replay in a fixed order of versions', () => {
    const analysis = analyze(preset('intro'));
    const order = analysis.frames.filter((frame) => frame.kind !== 'event').map((frame) => (frame.kind === 'version' ? frame.version : frame.kind));
    expect(order).toEqual(['blocks', ...LOCK_VERSIONS, 'complete']);
    expect(analysis.frames.filter((frame) => frame.kind === 'event').length).toBe(4);
    expect(analysis.frames[0].message).toBe(
      '这段程序有 3 个 synchronized 块。先做实验 34 的逃逸分析，看每个块锁住的对象会不会被别的线程拿到。一共跑了 2 个线程。调度器让每个线程连续执行 3 条指令再轮到下一个；加锁、解锁不算指令，先后顺序每次都一样。照写加锁的执行进出 synchronized 块 18 次，加锁、解锁一共 36 次原子操作，线程等锁 2 次，输出 406, 8, 6。',
    );
    expect(analysis.frames.at(-1)!.message).toBe(
      '对照：4 个正确的优化版本里，4 个执行的指令和先后顺序都与照写加锁完全相同。原子操作：照写加锁 36 次，只看本函数 36 次，逃逸分析 32 次，看形参从哪里来 16 次，再合并相邻与嵌套的锁 16 次。把 spawn 当成普通调用的版本去掉了别的线程也要用的锁，输出变了。',
    );
  });
});

describe('lock elimination: the program and the setting', () => {
  const body = 'class Box {\n  int v;\n}\nBox g = null;\nint main() {\n  Box b = new Box(1);\n  print(b.v);\n  return 0;\n}';
  const withMain = (statement: string) => body.replace('print(b.v);', statement);

  it('reads the setting and falls back to the default', () => {
    expect(parseLockConfig(body)).toEqual({ config: { quantum: 4 }, line: undefined });
    expect(parseLockConfig(`// threads quantum=9\n${body}`)).toEqual({ config: { quantum: 9 }, line: 1 });
    expect(issue(`// threads quantum=0\n${body}`)).toBe('quantum 需要在 1–50 之间。');
    expect(issue(`// threads quantum=4 speed=2\n${body}`)).toBe('线程的设置写成 // threads quantum=4，看不懂「speed=2」。');
    expect(issue(`// threads quantum=4 quantum=5\n${body}`)).toBe('quantum 写了两次。');
    expect(issue(`// threads quantum=4\n// threads quantum=5\n${body}`)).toBe('线程的设置只能写一行 // threads …。');
  });

  it('parses synchronized blocks and rejects what is not one', () => {
    expect(issue(withMain('synchronized (b) print(1);'))).toBe('synchronized 的主体需要花括号。');
    expect(issue(withMain('synchronized (b.v) {\n    print(1);\n  }'))).toBe('synchronized 的括号里要写一个对象，这里是 int。');
    expect(issue(withMain('3;'))).toBe('这里需要声明、赋值、写字段、调用、spawn、synchronized、return、print、if、while 或语句块。');
    // synchronized stays an ordinary name where it is not followed by a parenthesis.
    expect(analyze(withMain('int synchronized = 2;\n  synchronized = synchronized + 1;\n  print(synchronized);')).runs.keep.output).toEqual([3]);
    // The labs before this one do not know the keyword.
    expect(() => parseObjects(withMain('synchronized (b) {\n    print(1);\n  }'))).toThrow();
  });

  it('keeps the null check of a removed lock', () => {
    const analysis = analyze(withMain('b = null;\n  synchronized (b) {\n    print(1);\n  }'));
    for (const version of LOCK_VERSIONS) expect(analysis.runs[version].error, version).toBe('第 8 行 synchronized 的对象是 null。');
    expect(fates(analysis, 'escape')).toEqual<SyncFate[]>(['local']);
  });

  it('releases every lock on the way out of a return', () => {
    const analysis = analyze(
      'class Box {\n  int v;\n}\nBox g = null;\nint f(Box b, int n) {\n  synchronized (b) {\n    synchronized (g) {\n      if (n > 1) {\n        return n;\n      }\n      b.v = b.v + n;\n    }\n  }\n  return 0;\n}\nint main() {\n  g = new Box(0);\n  Box mine = new Box(0);\n  print(f(mine, 1) + f(mine, 2) + f(g, 3));\n  return 0;\n}',
    );
    expectFaithful(analysis);
    expect(analysis.runs.keep.output).toEqual([5]);
    expect([analysis.runs.keep.locks, analysis.runs.keep.unlocks, analysis.runs.keep.reentrant]).toEqual([6, 6, 1]);
  });

  it('reports a deadlock the same way in every correct version', () => {
    const analysis = analyze(
      '// threads quantum=2\nclass Box {\n  int v;\n}\nint cross(Box x, Box y) {\n  synchronized (x) {\n    x.v = x.v + 1;\n    synchronized (y) {\n      y.v = y.v + 1;\n    }\n  }\n  return 0;\n}\nint main() {\n  Box p = new Box(0);\n  Box q = new Box(0);\n  spawn cross(q, p);\n  cross(p, q);\n  print(p.v + q.v);\n  return 0;\n}',
    );
    expectFaithful(analysis);
    expect(analysis.runs.keep.error).toBe('死锁：main 等 Box@2（T1 拿着）、T1 等 Box@1（main 拿着），谁也走不下去。');
    expect(kinds(analysis, 'keep')).toEqual(['wait', 'deadlock']);
    // Without the locks there is no deadlock, and no mutual exclusion either.
    expect(analysis.runs.spawnCall.output).toEqual([4]);
    expect(analysis.verdicts.spawnCall).toBe('different');
  });

  it('merges a run of blocks until the variable is assigned', () => {
    const analysis = analyze(
      'class Box {\n  int v;\n}\nBox g = null;\nint main() {\n  Box b = new Box(0);\n  g = b;\n  synchronized (b) {\n    b.v = 1;\n  }\n  synchronized (b) {\n    b.v = b.v + 1;\n  }\n  synchronized (b) {\n    b.v = b.v + 1;\n    b = new Box(5);\n  }\n  synchronized (b) {\n    b.v = b.v + 1;\n  }\n  print(g.v + b.v);\n  return 0;\n}',
    );
    expectFaithful(analysis);
    expect(fates(analysis, 'merge')).toEqual<SyncFate[]>(['merged', 'merged', 'merged', 'kept']);
    expect(ops(analysis)).toEqual([8, 8, 8, 8, 4, 4]);
    expect(analysis.runs.keep.output).toEqual([9]);
  });

  it('does not change lab 49, which has no synchronized blocks', () => {
    const analysis = analyzeConcurrentProgram(concurrentPresets[0].code);
    expect(analysis.functions.flatMap((fn) => fn.code).some((ins) => ins.op === 'lock' || ins.op === 'unlock')).toBe(false);
    expect(analysis.reference.output).toEqual([1266, 66]);
  });

  it('lets the escape analysis treat calls as opaque, or spawn as a call', () => {
    const source = 'class Box {\n  int v;\n}\nint peek(Box k) {\n  return k.v;\n}\nint main() {\n  Box a = new Box(1);\n  Box b = new Box(2);\n  print(peek(a));\n  spawn peek(b);\n  return 0;\n}';
    const program = checkObjects(parseObjects(source, { threads: true }), source);
    const states = (options: Parameters<typeof analyzeEscape>[1]) => analyzeEscape(program, options).siteStates;
    expect(states({})).toEqual([1, 2]);
    expect(states({ calls: 'opaque' })).toEqual([2, 2]);
    expect(states({ spawn: 'call' })).toEqual([1, 1]);
    const graph = analyzeEscape(program).graphs[program.main];
    expect(graph.calls.map((call) => ({ spawn: call.spawn, line: call.line, args: call.args }))).toEqual([
      { spawn: false, line: 10, args: [['s0']] },
      { spawn: true, line: 11, args: [['s1']] },
    ]);
  });
});

describe('lock elimination: soundness', () => {
  it('never removes a lock another thread needs, on random threaded programs', { timeout: 120_000 }, () => {
    const totals = { threads: 0, blocks: 0, deadlocks: 0, removed: 0, nested: 0, merged: 0 };
    const wrong: Record<string, number> = {};
    for (let seed = 1; seed <= 600; seed++) {
      const source = randomLockProgram(seed);
      const result = analyzeLocks(source);
      expect(result.ok, `seed ${seed}`).toBe(true);
      if (!result.ok) continue;
      const analysis = result.analysis;
      expect(analysis.runs.keep.limited, `seed ${seed}`).toBeUndefined();
      expectFaithful(analysis);
      const counts = CORRECT_LOCK_VERSIONS.map((version) => atomicOps(analysis.runs[version]));
      for (let index = 1; index < counts.length; index++) expect(counts[index], `seed ${seed}`).toBeLessThanOrEqual(counts[index - 1]);
      for (const version of LOCK_VERSIONS) if (isWrongLockVersion(version)) wrong[analysis.verdicts[version]] = (wrong[analysis.verdicts[version]] ?? 0) + 1;
      totals.threads += analysis.runs.keep.threads;
      totals.blocks += analysis.blocks.length;
      if (analysis.runs.keep.error?.startsWith('死锁')) totals.deadlocks++;
      for (const block of analysis.blocks) {
        const fate = analysis.plans.merge[block.id].fate;
        if (fate === 'local') totals.removed++;
        if (fate === 'nested') totals.nested++;
        if (fate === 'merged') totals.merged++;
      }
    }
    // The programs run several threads, remove, nest and merge locks, and the wrong version gets caught.
    expect(totals.threads).toBeGreaterThan(1000);
    expect(totals.blocks).toBeGreaterThan(2500);
    expect(totals.removed).toBeGreaterThan(200);
    expect(totals.nested).toBeGreaterThan(50);
    expect(totals.merged).toBeGreaterThan(200);
    expect(totals.deadlocks).toBeGreaterThan(0);
    expect(wrong.race + wrong.different).toBeGreaterThan(100);
  });
});
