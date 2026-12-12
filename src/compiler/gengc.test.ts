import { describe, expect, it } from 'vitest';
import {
  BLACK,
  COLLECTORS,
  WHITE,
  analyzeGenGcProgram,
  analyzeGenGcSource,
  maxPause,
  parseHeapConfig,
  pauseWork,
  type CollectorKind,
  type GenGcAnalysis,
} from './gengc';
import { randomObjectProgram } from './escape.random';
import { randomMutator } from './gengc.random';
import { gengcPresets } from '../content/gengc';
import { escapePresets } from '../content/escape';

const preset = (id: string) => gengcPresets.find((item) => item.id === `gengc-${id}`)!.code;
const analyze = (code: string) => analyzeGenGcProgram(code);
const pauses = (analysis: GenGcAnalysis, kind: CollectorKind) => analysis.runs[kind].pauses.map((pause) => `${pause.kind}:${pause.work}`);
const correct: CollectorKind[] = ['full', 'gen', 'inc'];
const issue = (source: string) => {
  const result = analyzeGenGcSource(source);
  if (result.ok) throw new Error('expected the program to be rejected');
  return result.issue.message;
};

describe('generational and incremental collection: presets', () => {
  it('keeps the behavior of a run without collection and never reclaims a reachable object', () => {
    for (const item of [...gengcPresets, ...escapePresets]) {
      const analysis = analyze(item.code);
      for (const kind of correct) {
        expect(['same', 'oom'], `${item.id} ${kind}`).toContain(analysis.verdicts[kind]);
        expect(analysis.runs[kind].violations, `${item.id} ${kind}`).toEqual([]);
        expect(analysis.runs[kind].audited, `${item.id} ${kind}`).toBe(true);
      }
    }
  });

  it('collects the young generation for a fraction of a full collection when most objects die young', () => {
    const analysis = analyze(preset('temps'));
    expect(analysis.total).toBe(768);
    expect(analysis.reference.output).toEqual([5310, 90]);
    expect(pauses(analysis, 'full')).toEqual(['full:35', 'full:37']);
    const gen = analysis.runs.gen;
    expect([gen.minor, gen.major, maxPause(gen), pauseWork(gen)]).toEqual([10, 0, 5, 25]);
    expect([gen.copied, gen.promoted]).toEqual([13, 6]);
    const inc = analysis.runs.inc;
    expect([inc.cycles, maxPause(inc), pauseWork(inc), inc.floating]).toEqual([5, 2, 30, 11]);
  });

  it('needs the remembered set for an old object that points to a young one', () => {
    const analysis = analyze(preset('remember'));
    const gen = analysis.runs.gen;
    expect([gen.minor, gen.barrierHits]).toEqual([3, 1]);
    const remember = gen.events.find((event) => event.kind === 'remember')!;
    expect(remember.line).toBe(19);
    expect(remember.message).toBe('写屏障：第 19 行把新生代的 Point#6 存进老年代 Box#1 的字段 p，把 Box#1 记进记忆集。下次新生代收集把它当作额外的根。');
    expect(analysis.verdicts.gen).toBe('same');
    expect(analysis.verdicts.genNoBarrier).toBe('broken');
    expect(analysis.runs.genNoBarrier.broken).toContain('回收了仍可达的 Point#6（老年代 Box#1 的字段 p 指向它）');
    expect(analysis.runs.genNoBarrier.events.map((event) => event.kind)).toEqual(['lost']);
  });

  it('promotes survivors and collects the old generation when promotion no longer fits', () => {
    const analysis = analyze(preset('promote'));
    const gen = analysis.runs.gen;
    expect([gen.minor, gen.major, gen.promoted]).toEqual([9, 1, 16]);
    expect(pauses(analysis, 'gen')).toEqual(['minor:6', 'minor:6', 'minor:0', 'minor:6', 'minor:6', 'minor:0', 'major:18', 'minor:0', 'minor:6', 'minor:6']);
    expect(gen.events.some((event) => event.message.includes('提前晋升'))).toBe(true);
    expect(analysis.reference.output).toEqual([88]);
  });

  it('marks the book example in the book order and leaves E, G and H white', () => {
    const analysis = analyze(preset('tricolor'));
    const inc = analysis.runs.inc;
    const start = inc.events.findIndex((event) => event.kind === 'start');
    expect(inc.events[start].snapshot.gray).toEqual([1, 6]);
    const slices = inc.events.slice(start + 1).filter((event) => event.kind === 'slice').slice(0, 5);
    expect(slices.map((event) => event.touched)).toEqual([[1], [6], [2], [3], [4]]);
    const finish = inc.events.find((event) => event.kind === 'finish')!;
    expect(finish.freed).toEqual(['Obj#5', 'Obj#7', 'Obj#8']);
    const colors = new Map(slices[4].snapshot.objects.map((item) => [item.id, item.color]));
    expect([1, 2, 3, 4, 6].map((id) => colors.get(id))).toEqual([BLACK, BLACK, BLACK, BLACK, BLACK]);
    expect([5, 7, 8].map((id) => colors.get(id))).toEqual([WHITE, WHITE, WHITE]);
    expect(analysis.reference.output).toEqual([8]);
  });

  it('loses a white object stored into a black one without the write barrier', () => {
    const analysis = analyze(preset('lost'));
    const inc = analysis.runs.inc;
    const shade = inc.events.find((event) => event.kind === 'shade')!;
    expect(shade.line).toBe(10);
    expect(shade.touched).toEqual([2]);
    expect(analysis.verdicts.inc).toBe('same');
    expect(inc.output).toEqual([3]);
    const broken = analysis.runs.incNoBarrier;
    expect(analysis.verdicts.incNoBarrier).toBe('broken');
    expect(broken.invariantBreaks).toBe(1);
    expect(broken.events.map((event) => event.kind)).toEqual(['unshaded', 'lost']);
    expect(broken.broken).toContain('第 1 轮标记结束时 Obj#2 还是白色');
  });

  it('trades a long pause for more total work', () => {
    const analysis = analyze(preset('pause'));
    const { full, gen, inc } = analysis.runs;
    expect([maxPause(full), pauseWork(full)]).toEqual([67, 201]);
    expect([maxPause(gen), pauseWork(gen)]).toEqual([6, 76]);
    expect([maxPause(inc), pauseWork(inc)]).toEqual([4, 365]);
    expect(inc.cycles).toBe(17);
    expect(inc.eventsTruncated).toBe(true);
  });

  it('runs out of memory, the generational collector first', () => {
    const analysis = analyze(preset('oom'));
    for (const kind of COLLECTORS) expect(analysis.verdicts[kind]).toBe('oom');
    expect(analysis.runs.full.oom).toBe('内存不够：收集之后存活的对象仍然占满了空间，申请 Node#9（32 字节）失败。');
    expect(analysis.runs.gen.oom).toContain('Node#7');
    expect(analysis.runs.gen.output).toEqual([0, 1, 2, 3, 4, 5]);
    expect(analysis.runs.inc.pauses.at(-1)!.kind).toBe('emergency');
  });

  it('writes the replay in a fixed order of collectors', () => {
    const analysis = analyze(preset('lost'));
    const order = analysis.frames.map((frame) => (frame.kind === 'collector' ? frame.collector : frame.kind === 'event' ? '.' : frame.kind));
    expect(order.filter((item) => item !== '.')).toEqual(['layout', 'gen', 'genNoBarrier', 'inc', 'incNoBarrier', 'full', 'complete']);
    expect(analysis.frames.at(-1)!.message).toBe('对照：最长一次停顿的工作量，整堆收集 13、分代收集 4、增量收集 2；停顿合计 13、15、9。');
  });
});

describe('generational and incremental collection: the heap setting', () => {
  const body = 'class Point {\n  int x;\n  int y;\n}\nint main() {\n  Point p = new Point(1, 2);\n  print(p.x);\n  return 0;\n}';
  it('reads the setting and falls back to the defaults', () => {
    expect(parseHeapConfig(body)).toEqual({ config: { young: 192, old: 384, age: 2, step: 2 }, line: undefined });
    expect(parseHeapConfig(`// heap old=96, step=3\n${body}`)).toEqual({ config: { young: 192, old: 96, age: 2, step: 3 }, line: 1 });
  });
  it('rejects settings it cannot use, with a message', () => {
    expect(issue(`// heap young=16\n${body}`)).toBe('young 需要在 32–2048 之间。');
    expect(issue(`// heap young=64 size=3\n${body}`)).toBe('堆的设置写成 // heap young=192 old=384 age=2 step=2，看不懂「size=3」。');
    expect(issue(`// heap age=2 age=3\n${body}`)).toBe('age 写了两次。');
    expect(issue(`// heap young=64\n// heap old=64\n${body}`)).toBe('堆的设置只能写一行 // heap …。');
    expect(issue('// heap young=32\nclass Trio {\n  Trio a;\n  Trio b;\n  Trio c;\n}\nint main() {\n  return 0;\n}')).toBe('新生代每半和老年代都要放得下最大的对象 Trio（40 字节）。');
    expect(issue('int main() {\n  print(1);\n}')).toBe('函数 main 可能到达末尾而没有返回值；需要明确覆盖所有路径的 return。');
  });
  it('stops runaway programs with a limit instead of a verdict', () => {
    const loop = analyze('class Point {\n  int x;\n}\nint main() {\n  int i = 0;\n  while (i < 1) {\n    Point p = new Point(i);\n  }\n  return 0;\n}');
    for (const kind of COLLECTORS) {
      expect(analysis(loop, kind)).toBe('unknown');
      expect(loop.runs[kind].limited).toBeDefined();
    }
  });
  const analysis = (result: GenGcAnalysis, kind: CollectorKind) => result.verdicts[kind];
});

describe('generational and incremental collection: soundness', () => {
  it('never reclaims a reachable object on random object programs', { timeout: 120_000 }, () => {
    let checked = 0;
    const totals = { minor: 0, major: 0, cycles: 0, genBroken: 0, incBroken: 0, shades: 0, remembered: 0 };
    for (let seed = 1; seed <= 300; seed++) {
      const young = 64 + (seed % 5) * 16;
      const source = `// heap young=${young} old=${64 + (seed % 7) * 32} age=${1 + (seed % 3)} step=${1 + (seed % 4)}\n${randomObjectProgram(seed)}`;
      const result = analyzeGenGcSource(source);
      expect(result.ok, `seed ${seed}`).toBe(true);
      if (!result.ok) continue;
      const analysis = result.analysis;
      checked++;
      for (const kind of correct) {
        expect(['same', 'oom', 'unknown'], `seed ${seed} ${kind}`).toContain(analysis.verdicts[kind]);
        expect(analysis.runs[kind].violations, `seed ${seed} ${kind}`).toEqual([]);
        const run = analysis.runs[kind];
        // Running out of memory stops the program early, but whatever it printed matches.
        expect(run.output, `seed ${seed} ${kind}`).toEqual(analysis.reference.output.slice(0, run.output.length));
      }
      totals.minor += analysis.runs.gen.minor;
      totals.major += analysis.runs.gen.major;
      totals.cycles += analysis.runs.inc.cycles;
      totals.shades += analysis.runs.inc.barrierHits;
      totals.remembered += analysis.runs.gen.barrierHits;
      if (analysis.runs.genNoBarrier.broken) totals.genBroken++;
      if (analysis.runs.incNoBarrier.broken) totals.incBroken++;
    }
    expect(checked).toBe(300);
    // The programs really exercise both collectors and both barriers.
    expect(totals.minor).toBeGreaterThan(300);
    expect(totals.major).toBeGreaterThan(10);
    expect(totals.cycles).toBeGreaterThan(100);
    expect(totals.remembered).toBeGreaterThan(10);
    expect(totals.genBroken).toBeGreaterThan(0);
  });

  it('keeps the barriers sound on random mutators that move references while the collector works', { timeout: 120_000 }, () => {
    const totals = { remembered: 0, shades: 0, genBroken: 0, incBroken: 0, breaks: 0, floating: 0, emergency: 0 };
    for (let seed = 1; seed <= 600; seed++) {
      const source = randomMutator(seed);
      const result = analyzeGenGcSource(source);
      expect(result.ok, `seed ${seed}`).toBe(true);
      if (!result.ok) continue;
      const analysis = result.analysis;
      for (const kind of correct) {
        expect(['same', 'oom', 'unknown'], `seed ${seed} ${kind}`).toContain(analysis.verdicts[kind]);
        expect(analysis.runs[kind].violations, `seed ${seed} ${kind}`).toEqual([]);
        const run = analysis.runs[kind];
        expect(run.output, `seed ${seed} ${kind}`).toEqual(analysis.reference.output.slice(0, run.output.length));
      }
      // Without its barrier a collector may be lucky, but when it is not, the check catches it.
      for (const kind of ['genNoBarrier', 'incNoBarrier'] as const) expect(['same', 'oom', 'unknown', 'broken']).toContain(analysis.verdicts[kind]);
      totals.remembered += analysis.runs.gen.barrierHits;
      totals.shades += analysis.runs.inc.barrierHits;
      totals.breaks += analysis.runs.incNoBarrier.invariantBreaks;
      totals.floating += analysis.runs.inc.floating;
      totals.emergency += analysis.runs.inc.pauses.filter((pause) => pause.kind === 'emergency').length;
      if (analysis.runs.genNoBarrier.broken) totals.genBroken++;
      if (analysis.runs.incNoBarrier.broken) totals.incBroken++;
    }
    // 600 seeds give 11925 remembered-set entries, 214 shaded objects, 301 and 5 broken runs.
    expect(totals.remembered).toBeGreaterThan(5000);
    expect(totals.shades).toBeGreaterThan(150);
    expect(totals.genBroken).toBeGreaterThan(100);
    expect(totals.floating).toBeGreaterThan(1000);
    expect(totals.emergency).toBeGreaterThan(100);
    // Most unshaded stores are harmless: a temporary still holds the object, or the black holder
    // drops it before the cycle ends. A few are not, and the check stops those runs.
    expect(totals.breaks).toBeGreaterThan(50);
    expect(totals.incBroken).toBeGreaterThan(2);
  });
});
