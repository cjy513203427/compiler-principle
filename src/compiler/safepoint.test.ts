import { describe, expect, it } from 'vitest';
import { safepointPresets } from '../content/safepoint';
import { randomObjectProgram } from './escape.random';
import { checkObjects, parseObjects, runObjects } from './escape';
import {
  MAX_EVENTS,
  SP_LADDER,
  SP_VERSIONS,
  analyzeSafepoint,
  analyzeSafepointProgram,
  entryText,
  insText,
  mapOf,
  parseSpConfig,
  pointsOf,
  type SafepointAnalysis,
} from './safepoint';

const preset = (id: string) => safepointPresets.find((item) => item.id === id)!.code;
const analyze = (source: string): SafepointAnalysis => analyzeSafepointProgram(source);
const waits = (analysis: SafepointAnalysis) => SP_LADDER.map((version) => analysis.runs[version].maxWait);
const polls = (analysis: SafepointAnalysis) => SP_LADDER.map((version) => analysis.runs[version].polls);
const verdicts = (analysis: SafepointAnalysis) => SP_VERSIONS.map((version) => analysis.verdicts[version]);
/** The stack map of each safepoint on a line, as text. */
const maps = (analysis: SafepointAnalysis, version: 'alloc' | 'poll' | 'live', line: number) =>
  pointsOf(analysis, version)
    .filter((sp) => sp.line === line)
    .map((sp) => mapOf(sp, version).map((entry) => entryText(analysis.functions[sp.fn], entry)).join(' '));

describe('safepoint presets', () => {
  it('keeps every safe version equal to the run that never collects, unless the heap runs out', () => {
    const expected: Record<string, string[]> = {
      'sp-book': ['same', 'same', 'same', 'same', 'broken'],
      'sp-loop': ['same', 'same', 'same', 'same', 'same'],
      'sp-recursion': ['same', 'same', 'same', 'same', 'same'],
      'sp-dead': ['oom', 'oom', 'same', 'same', 'oom'],
      'sp-frames': ['same', 'same', 'same', 'same', 'same'],
      'sp-global': ['same', 'same', 'same', 'same', 'same'],
      'sp-strip': ['same', 'same', 'same', 'same', 'broken'],
      'sp-anywhere': ['same', 'same', 'same', 'same', 'broken'],
    };
    expect(safepointPresets.map((item) => item.id)).toEqual(Object.keys(expected));
    for (const { id, code } of safepointPresets) {
      const analysis = analyze(code);
      expect(verdicts(analysis), id).toEqual(expected[id]);
      for (const version of SP_LADDER) {
        expect(analysis.runs[version].missed, `${id} ${version}`).toBe(0);
        expect(analysis.runs[version].broken, `${id} ${version}`).toBeUndefined();
      }
      // Polls only add places to stop, so no request waits longer than without them.
      expect(analysis.runs.poll.maxWait, id).toBeLessThanOrEqual(analysis.runs.alloc.maxWait);
      expect(analysis.runs.live.retained, id).toBe(0);
    }
  });

  it('moves the field address with its object in the book example', () => {
    const analysis = analyze(preset('sp-book'));
    expect(analysis.config).toEqual({ size: 192, every: 30, poll: 8 });
    expect(analysis.configLine).toBe(1);
    expect(analysis.reference.output).toEqual([1010]);
    expect(analysis.crossing).toBe(1);
    const main = analysis.functions[0];
    const line13 = main.code.filter((ins) => ins.line === 13).map((ins) => insText(main, ins, analysis.program));
    expect(line13).toEqual(['t11 = p + 24', 't12 = junk + 16', 't13 = [t12]', 't14 = i + t13', 't15 = null', 't16 = new Node(t14, t15)', '[t11] = t16']);
    expect(maps(analysis, 'alloc', 13)).toEqual(['head p junk t11（&p.next，基址 p）']);
    expect(maps(analysis, 'live', 13)).toEqual(['head p t11（&p.next，基址 p）']);
    // The second collection stops at that allocation and recomputes t11 from p's new address.
    const second = analysis.runs.live.events[1];
    expect(second.message).toBe(
      '第 2 次收集：别的线程请求收集，这个线程等了 4 条指令，停在第 13 行申请对象 new Node(i + junk.v, …。搬走 3 个对象，回收 2 个，按栈图改了 3 个位置。其中 1 个是字段地址：按它的基址重新算出，偏移量不变。',
    );
    expect(second.frames[0].roots.map((root) => [root.name, root.before, root.after])).toEqual([
      ['head', 2000, 1000],
      ['p', 2096, 1032],
      ['t11', 2120, 1056],
    ]);
    expect(second.moved.map((item) => `${item.label} ${item.from}→${item.to}`)).toEqual(['Node#1 2000→1000', 'Node#5 2096→1032', 'Node#3 2032→1064']);
    // Stopping anywhere: the collector only knows the variables, so t11 keeps the old address.
    const anywhere = analysis.runs.anywhere;
    expect(anywhere.broken).toBe('第 13 行：t11 = &p.next 还是旧地址 @2120，可 Node#5 早已搬走（现在在 @1032），这里没有跟着改。');
    const missed = anywhere.events.find((item) => item.frames.some((frame) => frame.roots.some((root) => root.missed)))!;
    expect(missed.frames[0].roots.filter((root) => root.missed).map((root) => [root.name, root.before])).toEqual([['t11', 2120]]);
    expect(analysis.frames.filter((frame) => frame.kind === 'event' && frame.version === 'anywhere')).toHaveLength(2);
    expect(analysis.runs.poll.retained).toBe(8);
  });

  it('lets other threads wait until the loop ends without polls', () => {
    const analysis = analyze(preset('sp-loop'));
    expect(waits(analysis)).toEqual([2310, 10, 10, 94]);
    expect(polls(analysis)).toEqual([0, 201, 201, 26]);
    expect(analysis.runs.alloc.requests).toBe(1);
    expect(analysis.runs.poll.requested).toBe(24);
    expect(analysis.stats.alloc).toEqual({ stops: 2, polls: 0, maps: 2, entries: 1 });
    expect(analysis.stats.poll).toEqual({ stops: 4, polls: 2, maps: 4, entries: 2 });
    const recursion = analyze(preset('sp-recursion'));
    // fib has neither a loop nor an allocation: only its entry poll can stop it.
    expect(waits(recursion)).toEqual([3436, 10, 10, 10]);
    expect(recursion.runs.poll.polls).toBe(466);
    expect(recursion.reference.output).toEqual([144]);
  });

  it('frees what dead variables point at once the maps list only live references', () => {
    const analysis = analyze(preset('sp-dead'));
    expect(analysis.runs.alloc.oom).toBe('第 11 行申请 Node 要 32 字节：收集以后活着的对象还占 256 字节，堆的一半只有 256 字节。');
    expect(analysis.runs.poll.oomLine).toBe(11);
    expect(analysis.runs.live.collections).toBe(3);
    expect(analysis.runs.live.freed).toBe(18);
    expect(analysis.runs.poll.retained).toBe(6);
    expect(analysis.stats.poll.entries).toBe(4);
    expect(analysis.stats.live.entries).toBe(2);
    expect(analysis.frames.find((frame) => frame.kind === 'version' && frame.version === 'live')!.message).toContain('按作用域记的两版在第 11 行内存不够，这一版没有。');
  });

  it('uses the call-site map for every frame waiting in a call', () => {
    const analysis = analyze(preset('sp-frames'));
    const [gc] = analysis.runs.live.events;
    expect(gc.frames.map((frame) => [frame.fn, frame.where, frame.roots.map((root) => root.name).join(' ')])).toEqual([
      ['main', '调用 walk(new Node(100, nu…', ''],
      ['walk', '调用 walk(mine, n - 1)', 'mine'],
      ['walk', '调用 walk(mine, n - 1)', 'mine'],
      ['walk', '第 13 行申请对象 new Pair(new Node(7, …', 't5 t7'],
    ]);
    expect(gc.freed).toEqual(['Node#1']);
    expect(maps(analysis, 'alloc', 17)).toEqual(['keep mine']);
    expect(maps(analysis, 'live', 17)).toEqual(['mine']);
    expect(maps(analysis, 'live', 13)).toEqual(['keep', 'keep t5（new Node(7, null)）', 't5（new Node(7, null)） t7（new Node(8, keep)）']);
    expect(analysis.runs.alloc.updated).toBe(7);
    expect(analysis.runs.live.updated).toBe(4);
  });

  it('trades fewer checks for longer waits when it polls every few iterations', () => {
    const analysis = analyze(preset('sp-strip'));
    expect(polls(analysis)).toEqual([0, 401, 401, 26]);
    expect(waits(analysis)).toEqual([4613, 8, 8, 188]);
    expect(analysis.runs.alloc.unserved).toBe(4613);
    const anywhere = analyze(preset('sp-anywhere'));
    expect(anywhere.runs.anywhere.broken).toBe('第 12 行：t8 = &a.x 还是旧地址 @2016，可 Point#1 早已搬走（现在在 @1000），这里没有跟着改。');
    expect(anywhere.runs.anywhere.maxWait).toBe(0);
    expect(anywhere.runs.anywhere.polls).toBe(0);
  });

  it('keeps a field address and its base together in every map', () => {
    for (const { id, code } of safepointPresets) {
      const analysis = analyze(code);
      for (const sp of analysis.points)
        for (const map of [sp.scope, sp.live])
          for (const entry of map)
            if (entry.base !== undefined) expect(map.some((other) => other.slot === entry.base), id).toBe(true);
    }
  });
});

describe('heap setting', () => {
  it('reads the defaults and reports bad settings on their line', () => {
    expect(parseSpConfig('int main() { return 0; }')).toEqual({ config: { size: 256, every: 40, poll: 8 } });
    expect(parseSpConfig('\n// heap every=0').config).toEqual({ size: 256, every: 0, poll: 8 });
    const bad = (source: string) => {
      const result = analyzeSafepoint(`${source}\nint main() { return 0; }`);
      return result.ok ? '' : result.issue.message;
    };
    expect(bad('// heap size=32')).toBe('size 需要在 64–8192 之间。');
    expect(bad('// heap poll=1')).toBe('poll 需要在 2–64 之间。');
    expect(bad('// heap young=64')).toBe('堆的设置写成 // heap size=256 every=40 poll=8，看不懂「young=64」。');
    expect(bad('// heap size=64 size=96')).toBe('size 写了两次。');
    expect(bad('// heap size=64\n// heap poll=4')).toBe('堆的设置只能写一行 // heap …。');
    const result = analyzeSafepoint('// heap size=64\nint main() { return x; }');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.stage).toBe('safepoint');
  });

  it('stops at the run limits and does not judge', () => {
    const forever = analyze('// heap every=10\nint main() {\n  int i = 0;\n  while (i < 1) {\n    i = i * 1;\n  }\n  return i;\n}');
    for (const version of SP_VERSIONS) expect(forever.verdicts[version]).toBe('unknown');
    expect(forever.runs.alloc.limited).toBe('执行的指令超过 100000 条，停下来不再判定。');
    const deep = analyze('int down(int n) {\n  return down(n + 1);\n}\nint main() {\n  return down(0);\n}');
    expect(deep.reference.limited).toBe('调用深度超过 64 层，停下来不再判定。');
    expect(MAX_EVENTS).toBe(12);
  });
});

describe('random object programs', () => {
  it('never uses an old address in the safe versions and matches the lab 34 interpreter', { timeout: 120_000 }, () => {
    const headers = ['', '// heap size=64 every=7 poll=4\n', '// heap size=96 every=13 poll=8\n', '// heap size=160 every=3 poll=2\n'];
    let programs = 0;
    let broken = 0;
    let crossing = 0;
    let retained = 0;
    let rescued = 0;
    for (let seed = 1; seed <= 400; seed++)
      for (const header of headers) {
        const code = header + randomObjectProgram(seed, { refcount: seed % 2 === 0 });
        const result = analyzeSafepoint(code);
        expect(result.ok, `seed ${seed}`).toBe(true);
        if (!result.ok) continue;
        const analysis = result.analysis;
        programs++;
        const program = checkObjects(parseObjects(code), code);
        const plain = runObjects(program, program.functions.map((fn) => fn.def.body));
        if (!plain.limited && !analysis.reference.limited) {
          expect([analysis.reference.output, analysis.reference.error, analysis.reference.exit], `seed ${seed} ${header}`).toEqual([plain.output, plain.error, plain.exit]);
        }
        for (const version of SP_LADDER) {
          expect(['same', 'oom', 'unknown'], `seed ${seed} ${header}${version}`).toContain(analysis.verdicts[version]);
          expect(analysis.runs[version].missed).toBe(0);
        }
        // Live maps list a subset of what the scope maps list, so they never run out where those did not.
        expect(analysis.verdicts.alloc === 'oom', `seed ${seed}`).toBe(analysis.verdicts.poll === 'oom');
        expect(analysis.verdicts.live === 'oom', `seed ${seed}`).toBe(analysis.verdicts.sparse === 'oom');
        if (analysis.verdicts.live === 'oom') expect(analysis.verdicts.poll, `seed ${seed}`).toBe('oom');
        if (analysis.verdicts.poll === 'oom' && analysis.verdicts.live === 'same') rescued++;
        if (analysis.verdicts.alloc === 'same' && analysis.verdicts.poll === 'same')
          expect(analysis.runs.poll.maxWait, `seed ${seed}`).toBeLessThanOrEqual(analysis.runs.alloc.maxWait);
        expect(['same', 'oom', 'broken', 'unknown']).toContain(analysis.verdicts.anywhere);
        if (analysis.verdicts.anywhere === 'broken') broken++;
        if (analysis.crossing) crossing++;
        retained += analysis.runs.poll.retained;
      }
    expect(programs).toBe(1600);
    expect(broken).toBeGreaterThan(500);
    expect(crossing).toBeGreaterThan(500);
    expect(retained).toBeGreaterThan(1000);
    expect(rescued).toBeGreaterThan(50);
  });
});
