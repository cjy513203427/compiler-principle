import { describe, expect, it } from 'vitest';
import { refcountPresets } from '../content/refcount';
import { randomObjectProgram } from './escape.random';
import {
  MAX_EVENTS,
  RC_LADDER,
  RC_VERSIONS,
  analyzeRefcount,
  analyzeRefcountProgram,
  lower,
  operations,
  opText,
  type RcAnalysis,
} from './refcount';
import { checkObjects, parseObjects } from './escape';

const preset = (id: string) => refcountPresets.find((item) => item.id === id)!.code;
const analyze = (source: string): RcAnalysis => analyzeRefcountProgram(source);
const counts = (analysis: RcAnalysis) => RC_VERSIONS.map((version) => operations(analysis.runs[version]));
const chips = (analysis: RcAnalysis, version: 'naive' | 'pairs' | 'borrow' | 'move' | 'unsafe', line: number) =>
  (analysis.listings[version].get(line) ?? []).map((chip) => `${chip.state === 'removed' ? '~' : chip.state === 'added' ? '+' : ''}${chip.text}`);

describe('reference counting presets', () => {
  it('keeps every safe version equal to the run without counts on every preset', () => {
    for (const { id, code } of refcountPresets) {
      const analysis = analyze(code);
      for (const version of RC_LADDER) {
        expect(analysis.verdicts[version], `${id} ${version}`).toBe('same');
        expect(analysis.runs[version].violations, `${id} ${version}`).toEqual([]);
        expect(analysis.later[version], `${id} ${version}`).toBe(0);
      }
      const ladder = RC_LADDER.map((version) => operations(analysis.runs[version]));
      expect(ladder, id).toEqual([...ladder].sort((a, b) => b - a));
      expect(analysis.verdicts.unsafe, id).toBe(id === 'rc-global' || id === 'rc-field' ? 'broken' : 'same');
    }
  });

  it('drops the counts around the call in the book example', () => {
    const analysis = analyze(preset('rc-book'));
    expect(analysis.plain.output).toEqual([60]);
    expect(counts(analysis)).toEqual([31, 11, 1, 1, 1]);
    expect(analysis.lowered.pairs.pairs).toHaveLength(2);
    expect(analysis.params).toEqual([{ fn: 0, index: 0, var: 0 }]);
    expect(chips(analysis, 'naive', 14)).toEqual(['+1 a（传给 area 的形参 r）']);
    expect(chips(analysis, 'borrow', 7)).toEqual(['~+1 r（暂存）', '~−1 r（用完）', '~+1 r（暂存）', '~−1 r（用完）', '~−1 r（形参，函数结束）']);
    expect(analysis.listings.borrow.get(7)!.map((chip) => chip.by)).toEqual(['pairs', 'pairs', 'pairs', 'pairs', 'borrow']);
    expect(analysis.runs.naive.events[0].message).toBe('第 10 行 new 出 Rect#1，计数从 1 开始：算出来的这个值拿着它。');
  });

  it('takes the new value before it lets go of the old one', () => {
    const analysis = analyze(preset('rc-chain'));
    expect(chips(analysis, 'naive', 10)).toEqual(['+1 n（暂存）', '+1 n.next', '−1 n（用完）', '−1 旧的 n']);
    expect(chips(analysis, 'pairs', 10)).toEqual(['~+1 n（暂存）', '+1 n.next', '~−1 n（用完）', '−1 旧的 n']);
    // sum reassigns n, so n stays owned; main's last use of list hands its count over.
    expect(analysis.params).toEqual([{ fn: 0, index: 0, var: 0, reassigned: 10 }]);
    expect(analysis.lowered.move.moves).toEqual([{ key: expect.any(String), var: expect.any(Number), line: 17 }]);
    expect(analysis.earlier.move).toBe(3);
    expect(counts(analysis)).toEqual([19, 7, 7, 5, 7]);
  });

  it('cannot pair the held base of a field store across the release of the old value', () => {
    const analysis = analyze(preset('rc-store'));
    expect(chips(analysis, 'pairs', 13)).toEqual(['+1 p（暂存）', '−1 旧的 p.left', '−1 p（用完）']);
    expect(chips(analysis, 'borrow', 13)).toEqual(['~+1 p（暂存）', '−1 旧的 p.left', '~−1 p（用完）']);
    expect(analysis.plain.output).toEqual([40]);
  });

  it('holds a global argument during the call, and breaks without it', () => {
    const analysis = analyze(preset('rc-global'));
    expect(chips(analysis, 'borrow', 12)).toEqual(['+1 cur（调用期间拿着）', '+−1 cur（调用结束）']);
    expect(analysis.runs.unsafe.broken).toBe('Box#1 已经回收，程序却还在读它的字段 v。');
    expect(analysis.runs.unsafe.output).toEqual([]);
    const broken = analysis.frames.filter((frame) => frame.kind === 'event' && frame.version === 'unsafe');
    expect(broken).toHaveLength(1);
    expect(analysis.runs.naive.atomic).toBe(operations(analysis.runs.naive));
  });

  it('holds a field argument during the call too', () => {
    const analysis = analyze(preset('rc-field'));
    expect(analysis.plain.output).toEqual([5, 0]);
    expect(analysis.runs.unsafe.broken).toBe('Box#1 已经回收，程序却还在读它的字段 v。');
    expect(chips(analysis, 'borrow', 14)).toEqual(['~+1 h（传给 take 的形参 h）', '~+1 h（暂存）', '+1 h.box（调用期间拿着）', '~−1 h（用完）', '+−1 h.box（调用结束）']);
  });

  it('moves a returned local and a variable overwritten right after its last use', () => {
    const analysis = analyze(preset('rc-move'));
    expect(analysis.lowered.move.moves.map((move) => move.line)).toEqual([8, 17]);
    expect(counts(analysis)).toEqual([27, 21, 15, 7, 15]);
    expect(chips(analysis, 'move', 8)).toEqual(['~+1 n（作为返回值）', '−1 n（离开作用域）', '~−1 head（形参，函数结束）']);
    expect(analysis.runs.move.counts[analysis.listings.move.get(8)![1].key] ?? 0).toBe(0);
  });

  it('reports the cycle it cannot reclaim, in every version', () => {
    const analysis = analyze(preset('rc-cycle'));
    for (const version of RC_VERSIONS) {
      expect(analysis.runs[version].cycles, version).toEqual(['Node#1', 'Node#2']);
      expect(analysis.runs[version].leaked, version).toEqual([]);
    }
    expect(analysis.runs.naive.events.at(-1)!.message).toContain('Node#1、Node#2 互相指着');
  });

  it('only locks counts on objects the escape analysis marks GlobalEscape', () => {
    const analysis = analyze(preset('rc-lock'));
    expect(analysis.plain.output).toEqual([97]);
    expect(operations(analysis.runs.move)).toBe(5);
    expect(analysis.runs.move.atomic).toBe(4);
    expect(analysis.frames.at(-1)!.message).toContain('转交后的一版里有 4 次要加锁，其余 1 次不用。');
  });

  it('builds the replay from the plain version, then one frame per rewrite and the comparison', () => {
    const analysis = analyze(preset('rc-chain'));
    const kinds = analysis.frames.map((frame) => (frame.kind === 'event' ? `event:${frame.version}` : frame.kind === 'version' ? frame.version : 'compare'));
    expect(kinds[0]).toBe('naive');
    expect(kinds.filter((kind) => kind === 'event:naive')).toHaveLength(analysis.runs.naive.events.length);
    expect(kinds.slice(-5)).toEqual(['pairs', 'borrow', 'move', 'unsafe', 'compare']);
    expect(analysis.runs.naive.events.length).toBeLessThanOrEqual(MAX_EVENTS);
    const freed = analysis.runs.naive.events.filter((event) => event.kind === 'free').map((event) => event.message);
    expect(freed).toEqual([
      'Node#3 的计数降到 0，立即回收；它的字段指着的对象各减 1。',
      'Node#2 跟着回收：Node#3 回收时它的计数降到 0。',
      'Node#1 跟着回收：Node#2 回收时它的计数降到 0。',
    ]);
  });
});

describe('reference counting rules', () => {
  it('keeps a lent variable alive until the call and the store, even when it is read last', () => {
    const source =
      'class Node {\n  int v;\n  Node next;\n}\nNode eat(Node q) {\n  q = null;\n  return new Node(9, null);\n}\nint both(Node a, Node b) {\n  return a.v + b.v;\n}\nint main() {\n  Node p = new Node(1, null);\n  print(both(p, eat(p)));\n  Node r = new Node(2, null);\n  r.next = eat(r);\n  return 0;\n}';
    const analysis = analyze(source);
    for (const version of RC_LADDER) expect(analysis.verdicts[version], version).toBe('same');
    expect(analysis.lowered.move.moves).toEqual([]);
    expect(analysis.plain.output).toEqual([10]);
  });

  it('moves a variable on its last read and reclaims what it pointed to earlier', () => {
    const source =
      'class Box {\n  int v;\n}\nint main() {\n  Box b = new Box(1);\n  Box c = b;\n  c = null;\n  print(7);\n  return 0;\n}';
    const analysis = analyze(source);
    expect(analysis.lowered.move.moves.map((move) => move.line)).toEqual([6]);
    expect(analysis.earlier.move).toBe(1);
    expect(analysis.runs.move.peak).toBe(1);
    expect(counts(analysis).slice(0, 4)).toEqual([3, 3, 3, 1]);
  });

  it('does not pair a retain with a release across a call', () => {
    const source =
      'class Box {\n  int v;\n}\nBox g = null;\nint reset() {\n  g = null;\n  return 1;\n}\nint main() {\n  g = new Box(5);\n  g.v = reset();\n  print(1);\n  return 0;\n}';
    const analysis = analyze(source);
    expect(chips(analysis, 'pairs', 11)).toEqual(['+1 g（暂存）', '−1 g（用完）']);
    for (const version of RC_LADDER) expect(analysis.verdicts[version], version).toBe('same');
    expect(analysis.verdicts.unsafe).toBe('broken');
    expect(analysis.runs.unsafe.broken).toBe('Box#1 已经回收，程序却还在写它的字段 v。');
  });

  it('keeps program errors and their output the same in every version', () => {
    const source = 'class Box {\n  int v;\n}\nint main() {\n  Box b = null;\n  print(1);\n  print(b.v);\n  return 0;\n}';
    const analysis = analyze(source);
    for (const version of RC_VERSIONS) {
      expect(analysis.runs[version].output, version).toEqual([1]);
      expect(analysis.runs[version].error, version).toBe('空引用：读字段 v 时对象是 null。');
      expect(analysis.verdicts[version], version).toBe('same');
    }
  });

  it('reports syntax and type errors as this lab', () => {
    const result = analyzeRefcount('int main() {\n  Point p = new Point(1, 2);\n  return 0;\n}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.stage).toBe('refcount');
  });

  it('lowers a parameter as owned only when its function reassigns it', () => {
    const program = checkObjects(parseObjects(preset('rc-chain')), preset('rc-chain'));
    expect(lower(program, 'naive').owned).toEqual([[true, null], []]);
    expect(lower(program, 'borrow').owned).toEqual([[true, null], []]);
    const book = checkObjects(parseObjects(preset('rc-book')), preset('rc-book'));
    expect(lower(book, 'pairs').owned).toEqual([[true], []]);
    expect(lower(book, 'borrow').owned).toEqual([[false], []]);
    expect(lower(book, 'naive').ops.map(opText)).toContain('−1 r（形参，函数结束）');
  });
});

describe('reference counting on random object programs', () => {
  it('never uses a reclaimed object, never leaks and never reclaims later in the safe versions', { timeout: 120_000 }, () => {
    let broken = 0;
    let earlier = 0;
    let completed = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const result = analyzeRefcount(randomObjectProgram(seed, { refcount: true }));
      expect(result.ok, `seed ${seed}`).toBe(true);
      if (!result.ok) continue;
      const analysis = result.analysis;
      for (const version of RC_LADDER) {
        expect(analysis.verdicts[version], `seed ${seed} ${version}`).toBe('same');
        expect(analysis.runs[version].violations, `seed ${seed} ${version}`).toEqual([]);
        expect(analysis.later[version], `seed ${seed} ${version}`).toBe(0);
      }
      expect(analysis.runs.unsafe.violations, `seed ${seed}`).toEqual([]);
      expect(['same', 'broken'], `seed ${seed}`).toContain(analysis.verdicts.unsafe);
      const ladder = RC_LADDER.map((version) => operations(analysis.runs[version]));
      if (!analysis.plain.error) {
        completed++;
        expect(ladder, `seed ${seed}`).toEqual([...ladder].sort((a, b) => b - a));
      }
      if (analysis.verdicts.unsafe === 'broken') broken++;
      earlier += analysis.earlier.move;
    }
    expect(completed).toBeGreaterThan(200);
    expect(broken).toBeGreaterThan(10);
    expect(earlier).toBeGreaterThan(0);
  });
});
