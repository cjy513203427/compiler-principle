import { describe, expect, it } from 'vitest';
import {
  CONC_VERSIONS,
  SAFE_VERSIONS,
  analyzeConcurrent,
  analyzeConcurrentProgram,
  isWrongVersion,
  maxPause,
  maxStackPause,
  parseConcConfig,
  pauseWork,
  type ConcAnalysis,
  type ConcVersion,
  type Verdict,
} from './concurrent';
import { randomThreads } from './concurrent.random';
import { concurrentPresets } from '../content/concurrent';
import { escapePresets } from '../content/escape';

const preset = (id: string) => concurrentPresets.find((item) => item.id === `concurrent-${id}`)!.code;
const analyze = (code: string) => analyzeConcurrentProgram(code);
const verdicts = (analysis: ConcAnalysis) => CONC_VERSIONS.map((version) => `${version}:${analysis.verdicts[version]}`);
/** Every version agrees with the run without collection, except the ones named here. */
const expectOnly = (analysis: ConcAnalysis, broken: ConcVersion[]) =>
  expect(verdicts(analysis)).toEqual(CONC_VERSIONS.map((version) => `${version}:${broken.includes(version) ? 'broken' : 'same'}`));
const kinds = (analysis: ConcAnalysis, version: ConcVersion) => analysis.runs[version].events.map((event) => event.kind);
const issue = (source: string) => {
  const result = analyzeConcurrent(source);
  if (result.ok) throw new Error('expected the program to be rejected');
  return result.issue.message;
};

describe('concurrent collection: presets', () => {
  it('builds two lists in two threads with short pauses, and loses a node without the stacks scanned at the start', () => {
    const analysis = analyze(preset('intro'));
    expect(analysis.reference.output).toEqual([1266, 66]);
    expect(analysis.reference.threads).toBe(2);
    expectOnly(analysis, ['deleteLate']);
    const { stw, hybrid, insert, snapshot } = analysis.runs;
    expect([stw.pauses.length, maxPause(stw), pauseWork(stw)]).toEqual([10, 32, 271]);
    expect([hybrid.pauses.length, maxPause(hybrid), hybrid.stackPauses.length, maxStackPause(hybrid)]).toEqual([6, 0, 6, 3]);
    expect([maxPause(insert), maxPause(snapshot)]).toEqual([4, 4]);
    expect(analysis.runs.deleteLate.broken).toBe('第 1 轮标记结束时 Node#21 还是白色，要被回收，可程序还拿得到它：T1 · build 的 list → Node#29.next → Node#25.next → Node#21。');
  });

  it('hides a white object in a black one when there is no barrier', () => {
    const analysis = analyze(preset('nobarrier'));
    expectOnly(analysis, ['none']);
    expect(kinds(analysis, 'none')).toEqual(['start', 'unshaded', 'broken']);
    const unshaded = analysis.runs.none.events[1];
    expect(unshaded.line).toBe(13);
    expect(unshaded.touched).toEqual([2]);
    expect(unshaded.message).toBe('第 13 行往 Obj#5.next 写入白色的 Obj#2：Obj#5 已经标完，收集器不会再回头看它，这一版又没有屏障把 Obj#2 涂灰。');
    expect(analysis.runs.none.broken).toContain('main 的 box → Obj#5.next → Obj#2');
    // The deletion barrier shades the overwritten Obj#2; the insertion barrier sees it written into the black box.
    expect(analysis.runs.snapshot.events.find((event) => event.kind === 'shade')!.touched).toEqual([2]);
  });

  it('needs the stacks scanned again when the insertion barrier lets a local variable hide an object', () => {
    const analysis = analyze(preset('rescan'));
    expectOnly(analysis, ['insertNoRescan']);
    expect(kinds(analysis, 'insertNoRescan')).toEqual(['start', 'stack', 'unshaded', 'broken']);
    expect(analysis.runs.insertNoRescan.broken).toContain('main 的 b → Obj#2');
    const finish = analysis.runs.insert.events.find((event) => event.kind === 'finish')!;
    expect(finish.message).toContain('又找到 1 个白色对象');
    expect(finish.work).toBe(5);
    expect(analysis.runs.insert.pauses.slice(0, 2)).toEqual([{ kind: 'start', work: 2 }, { kind: 'finish', work: 5 }]);
  });

  it('needs every stack scanned at the start for the deletion barrier, and the hybrid barrier shades the new value instead', () => {
    const analysis = analyze(preset('late'));
    expectOnly(analysis, ['deleteLate']);
    expect(kinds(analysis, 'deleteLate')).toEqual(['start', 'unshaded', 'stack', 'broken']);
    expect(analysis.runs.deleteLate.broken).toContain('main 的 box → Obj#5.next → Obj#2');
    const shade = analysis.runs.hybrid.events.find((event) => event.kind === 'shade')!;
    expect([shade.line, shade.touched]).toEqual([12, [2]]);
    expect(shade.message).toBe('第 12 行往 Obj#5.next 写引用：这个线程的栈还没扫，插入屏障也起作用，涂灰了写进去的 Obj#2。');
    expect(analysis.runs.hybrid.events[2].message).toContain('找到 3 个引用');
    // Scanning every stack in the first pause sees w before it is cleared.
    expect(analysis.runs.snapshot.pauses[0]).toEqual({ kind: 'start', work: 4 });
  });

  it('shades what a grey stack hands to a new thread', () => {
    const analysis = analyze(preset('spawn'));
    expect(analysis.reference.output).toEqual([3]);
    expectOnly(analysis, ['insertNoRescan', 'deleteLate']);
    const shade = analysis.runs.hybrid.events.find((event) => event.kind === 'shade')!;
    expect([shade.line, shade.touched, shade.message]).toEqual([21, [2], '第 21 行启动新线程：父线程的栈还没扫，交给新线程的 Box#2 先涂灰。']);
    for (const version of ['insertNoRescan', 'deleteLate'] as const) {
      expect(kinds(analysis, version)).toEqual(['start', 'unshaded', 'stack', 'broken']);
      expect(analysis.runs[version].broken).toContain('T1 · use 的 b → Box#2');
    }
  });

  it('keeps every pause short with the hybrid barrier when the stacks are deep', () => {
    const analysis = analyze(preset('stacks'));
    expect(analysis.reference.output).toEqual([435, 1435, 2435]);
    expectOnly(analysis, []);
    const { stw, insert, snapshot, hybrid } = analysis.runs;
    expect([maxPause(stw), maxPause(insert), maxPause(snapshot), maxPause(hybrid)]).toEqual([120, 79, 79, 0]);
    expect([hybrid.stackPauses.length, maxStackPause(hybrid)]).toEqual([21, 27]);
    // Rescanning moves the stack work to the end; the deletion barrier does it at the start.
    expect(insert.pauses.filter((pause) => pause.kind === 'start').every((pause) => pause.work === 0)).toBe(true);
    expect(snapshot.pauses.filter((pause) => pause.kind === 'finish').every((pause) => pause.work === 0)).toBe(true);
    expect(hybrid.eventsTruncated).toBe(true);
  });

  it('leaves floating garbage with the deletion barrier', () => {
    const analysis = analyze(preset('floating'));
    expectOnly(analysis, []);
    for (const version of ['snapshot', 'deleteLate', 'hybrid'] as const) expect([analysis.runs[version].floating, analysis.runs[version].freed], version).toEqual([15, 0]);
    for (const version of ['none', 'insertNoRescan', 'insert'] as const) expect([analysis.runs[version].floating, analysis.runs[version].freed], version).toEqual([0, 15]);
    const finish = analysis.runs.hybrid.events.find((event) => event.kind === 'finish')!;
    expect(finish.message).toContain('15 个对象已经没人指着，却因为是黑色留到了下一轮：浮动垃圾。');
  });

  it('stops every thread when the collector falls behind the allocation', () => {
    const code = preset('pressure');
    const slow = analyze(code);
    const emergencies = (analysis: ConcAnalysis) => analysis.runs.hybrid.pauses.filter((pause) => pause.kind === 'emergency').map((pause) => pause.work);
    expect(emergencies(slow)).toEqual([3, 4, 7]);
    expect(slow.runs.hybrid.events.some((event) => event.kind === 'emergency')).toBe(true);
    expect(slow.verdicts.hybrid).toBe('same');
    const fast = analyze(code.replace('every=20', 'every=3'));
    expect(emergencies(fast)).toEqual([]);
  });

  it('stays sound under every schedule of the presets', { timeout: 60_000 }, () => {
    const broken: Partial<Record<ConcVersion, number>> = {};
    for (const item of concurrentPresets)
      for (let every = 1; every <= 8; every++)
        for (let quantum = 1; quantum <= 8; quantum++) {
          const analysis = analyze(item.code.replace(/every=\d+ quantum=\d+/, `every=${every} quantum=${quantum}`));
          for (const version of SAFE_VERSIONS) {
            expect(['same', 'oom'], `${item.id} every=${every} quantum=${quantum} ${version}`).toContain(analysis.verdicts[version]);
            expect(analysis.runs[version].violations).toEqual([]);
          }
          for (const version of CONC_VERSIONS) if (analysis.verdicts[version] === 'broken') broken[version] = (broken[version] ?? 0) + 1;
        }
    // Each wrong version loses an object under some schedule; no correct one ever does.
    expect(Object.keys(broken).sort()).toEqual(['deleteLate', 'insertNoRescan', 'none']);
  });

  it('runs the programs of lab 34 unchanged', () => {
    for (const item of escapePresets) {
      const analysis = analyze(item.code);
      expect(analysis.reference.threads, item.id).toBe(1);
      for (const version of SAFE_VERSIONS) expect(['same', 'oom'], `${item.id} ${version}`).toContain(analysis.verdicts[version]);
    }
  });

  it('writes the replay in a fixed order of versions', () => {
    const analysis = analyze(preset('late'));
    const order = analysis.frames.filter((frame) => frame.kind !== 'event').map((frame) => (frame.kind === 'version' ? frame.version : frame.kind));
    expect(order).toEqual(['threads', ...CONC_VERSIONS, 'complete']);
    const events = analysis.frames.filter((frame) => frame.kind === 'event');
    expect(events.length).toBe(CONC_VERSIONS.reduce((sum, version) => sum + analysis.runs[version].events.length, 0));
    expect(analysis.frames.at(-1)!.message).toBe(
      '对照：4 个正确的版本里，4 个和不收集的执行一致。停下所有线程的最长一次停顿：停下整个世界 11，插入屏障 + 重扫 8，删除屏障 + 开始时扫栈 11，混合屏障 4。收错了对象的版本：删除屏障，栈一个一个扫。',
    );
  });
});

describe('concurrent collection: the program and the setting', () => {
  const body = 'class Point {\n  int x;\n  int y;\n}\nint f(Point p) {\n  return p.x;\n}\nint main() {\n  Point p = new Point(1, 2);\n  print(p.x);\n  return 0;\n}';
  const withMain = (statement: string) => body.replace('print(p.x);', statement);

  it('reads the setting and falls back to the defaults', () => {
    expect(parseConcConfig(body)).toEqual({ config: { size: 512, trigger: 50, every: 3, quantum: 4 }, line: undefined });
    expect(parseConcConfig(`// heap quantum=7, trigger=30\n${body}`)).toEqual({ config: { size: 512, trigger: 30, every: 3, quantum: 7 }, line: 1 });
  });

  it('rejects settings it cannot use, with a message', () => {
    expect(issue(`// heap size=12\n${body}`)).toBe('size 需要在 64–8192 之间。');
    expect(issue(`// heap young=12\n${body}`)).toBe('堆的设置写成 // heap size=512 trigger=50 every=3 quantum=4，看不懂「young=12」。');
    expect(issue(`// heap every=2 every=3\n${body}`)).toBe('every 写了两次。');
    expect(issue(`// heap every=2\n// heap quantum=3\n${body}`)).toBe('堆的设置只能写一行 // heap …。');
  });

  it('starts threads with spawn and rejects anything but a call after it', () => {
    const ok = analyze(withMain('spawn f(p);'));
    expect(ok.reference.threads).toBe(2);
    expect(ok.functions[0].code.some((ins) => ins.op === 'spawn')).toBe(false);
    expect(ok.functions[1].code.some((ins) => ins.op === 'spawn')).toBe(true);
    for (const wrong of ['spawn 3;', 'spawn p;', 'spawn new Point(1, 2);', 'spawn p.x;']) expect(issue(withMain(wrong)), wrong).toBe('spawn 后面写一次函数调用，例如 spawn worker(list);');
    expect(issue(withMain('spawn g(p);'))).toBe('没有叫 g 的函数。');
    expect(issue(withMain('spawn f(p, 1);'))).toBe('函数 f 需要 1 个实参，实际传入 2 个。');
    // spawn is still an ordinary name where it is assigned.
    expect(analyze(withMain('int spawn = 1;\n  spawn = spawn + 1;\n  print(spawn);')).reference.output).toEqual([2]);
  });

  it('limits the threads and stops runaway programs with a limit instead of a verdict', () => {
    const many = analyze(withMain('spawn f(p);\n  spawn f(p);\n  spawn f(p);\n  spawn f(p);'));
    expect(many.reference.error).toBe('线程 main：同时最多 4 个线程（含 main）。');
    expect(many.verdicts.hybrid).toBe('same');
    const serial = analyze('int f(int k) {\n  return k;\n}\nint main() {\n  int i = 0;\n  while (i < 40) {\n    spawn f(i);\n    i = i + 1;\n  }\n  return 0;\n}');
    expect(serial.reference.error).toBe('线程 main：一次运行最多用 spawn 启动 32 个线程。');
    const loop = analyze(withMain('while (true) {\n    p = new Point(1, 2);\n  }'));
    for (const version of CONC_VERSIONS) {
      expect(loop.verdicts[version]).toBe('unknown' satisfies Verdict);
      expect(loop.runs[version].limited).toBe('创建的对象超过 5000 个，停下来不再判定。');
    }
  });

  it('runs out of memory only when the live objects fill the heap', () => {
    const analysis = analyze(`// heap size=128\n${withMain('Point a = new Point(1, 1);\n  Point b = new Point(2, 2);\n  Point c = new Point(3, 3);\n  Point d = new Point(4, 4);\n  Point e = new Point(5, 5);')}`);
    for (const version of CONC_VERSIONS) expect(analysis.verdicts[version], version).toBe('oom');
    expect(analysis.runs.stw.oom).toBe('第 15 行申请 Point 要 24 字节：收集以后活着的对象还占 120 字节，堆只有 128 字节。');
  });
});

describe('concurrent collection: soundness', () => {
  it('never reclaims a reachable object on random threaded mutators', { timeout: 120_000 }, () => {
    const totals = { threads: 0, cycles: 0, emergencies: 0, shades: 0, stackPauses: 0 };
    const broken: Partial<Record<ConcVersion, number>> = {};
    for (let seed = 1; seed <= 600; seed++) {
      const source = randomThreads(seed);
      const result = analyzeConcurrent(source);
      expect(result.ok, `seed ${seed}`).toBe(true);
      if (!result.ok) continue;
      const analysis = result.analysis;
      expect(analysis.reference.error, `seed ${seed}`).toBeUndefined();
      for (const version of SAFE_VERSIONS) {
        expect(['same', 'oom'], `seed ${seed} ${version}`).toContain(analysis.verdicts[version]);
        expect(analysis.runs[version].violations, `seed ${seed} ${version}`).toEqual([]);
        expect(analysis.runs[version].audited, `seed ${seed} ${version}`).toBe(true);
        const run = analysis.runs[version];
        expect(run.output, `seed ${seed} ${version}`).toEqual(analysis.reference.output.slice(0, run.output.length));
      }
      for (const version of CONC_VERSIONS) if (analysis.verdicts[version] === 'broken') broken[version] = (broken[version] ?? 0) + 1;
      totals.threads += analysis.reference.threads;
      totals.cycles += analysis.runs.hybrid.cycles;
      totals.emergencies += analysis.runs.hybrid.pauses.filter((pause) => pause.kind === 'emergency').length;
      totals.shades += analysis.runs.hybrid.barrierShades;
      totals.stackPauses += analysis.runs.hybrid.stackPauses.length;
    }
    // The programs really run several threads, mark concurrently and exercise every wrong version.
    expect(totals.threads).toBeGreaterThan(1200);
    expect(totals.cycles).toBeGreaterThan(1000);
    expect(totals.stackPauses).toBeGreaterThan(1000);
    expect(totals.shades).toBeGreaterThan(100);
    expect(totals.emergencies).toBeGreaterThan(0);
    for (const version of CONC_VERSIONS) expect(!!broken[version], version).toBe(isWrongVersion(version));
  });
});
