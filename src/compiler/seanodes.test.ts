import { describe, expect, it } from 'vitest';
import { seaNodesLesson, seaNodesPresets } from '../content/seanodes';
import {
  analyzeSeaNodes, snDominators, snFloats, snSchedule, snText, snVerdict, SN_SHOWN,
  type SnAnalysis, type SnBlock, type SnGraph, type SnNode, type SnOp, type SnRuleOfPlace, type SnRun, type SnVersionId,
} from './seanodes';
import { SN_LIMITS } from './seanodeslang';
import recorded from './seanodes.graal.json';
import { randomSeaProgram } from './seanodes.random';

// seanodes.graal.json holds the graphs that Graal 23.1.2 built for the presets and the first random programs, the
// blocks its scheduler chose by three rules, and what the programs print on JDK 21.

const analyze = (code: string): SnAnalysis => {
  const result = analyzeSeaNodes(code);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
};
const run = (analysis: SnAnalysis, id: SnVersionId) => analysis.runs.find((item) => item.id === id)!;
const preset = (id: string) => seaNodesPresets.find((item) => item.id === id)!.code;
const text = ({ results, fields }: SnRun) => [
  ...results.map(({ call, output, value }) => `${call}:${output.map((item) => ` ${item}`).join('')}${value === undefined ? ' error' : ` -> ${value}`}`),
  `fields${fields.map(({ value }) => ` ${value}`).join('')}`,
];
const verdicts = (analysis: SnAnalysis) => analysis.runs.map((item) => snVerdict(analysis, item));
const operations = (analysis: SnAnalysis) => analysis.runs.slice(0, 4).map((item) => item.operations);
const loads = (analysis: SnAnalysis) => analysis.runs.slice(0, 4).map((item) => item.loads);
const messages = (analysis: SnAnalysis) => analysis.frames.map((frame) => frame.message);

/** Graal's graph in the shape of this lab. */
function graalGraph({ blocks, nodes }: { blocks: unknown[]; nodes: unknown[] }): SnGraph {
  const kinds: Record<string, SnOp> = { read: 'load', write: 'store', phi: 'phi', memory: 'memory', param: 'param', const: 'const', floating: '+', fixed: 'print', proxy: 'print' };
  const list = (nodes as [number, string, number, number[], string?, number?][]).map(([id, kind, home, inputs, field, memory]): SnNode => ({
    id, op: id === 0 ? 'start' : kinds[kind], inputs, field, memory, fixed: id !== 0 && ['fixed', 'write', 'proxy'].includes(kind), home, names: [],
  }));
  const states = new Set(list.filter((node) => node.op === 'memory').map((node) => node.id));
  const known = new Set(list.map((node) => node.id));
  for (const node of list) if (node.op !== 'memory') node.inputs = node.inputs.filter((id) => !states.has(id) && known.has(id));
  return {
    nodes: new Map(list.map((node) => [node.id, node])),
    blocks: (blocks as [number, number, number[], number[], number[]][]).map(([id, depth, from, to, fixed]): SnBlock => ({
      id, depth, from, fixed: fixed.filter((item) => item !== 0 && known.has(item)), order: [],
      end: to.length === 2 ? { kind: 'if', condition: 0, yes: to[0], no: to[1] } : to.length ? { kind: 'goto', to: to[0] } : { kind: 'return', value: 0 },
    })),
  };
}

describe('sea of nodes', () => {
  it('prints what Java prints', () => {
    expect(recorded.length).toBe(seaNodesPresets.length + 40);
    for (const { program, output } of recorded) {
      const analysis = analyze(typeof program === 'number' ? randomSeaProgram(program) : preset(program));
      for (const item of analysis.runs.slice(0, 4)) if (!item.limited) expect(text(item), `${program} ${item.id}`).toEqual(output);
    }
  });

  it('puts every floating node of Graal’s own graphs into the block Graal chooses', () => {
    let asked = 0;
    for (const { program, graph } of recorded) {
      if (!graph) continue;
      const mine = graalGraph(graph);
      for (const rule of ['early', 'late', 'middle'] as SnRuleOfPlace[]) {
        const places = snSchedule(mine, rule);
        for (const [node, block] of graph.places[rule]) { expect(places.get(node)?.place, `${program} ${rule} v${node}`).toBe(block); asked++; }
      }
    }
    expect(asked).toBeGreaterThan(300);
  });

  it('gives the right result in every version except the careless one, for random programs', () => {
    let wrong = 0;
    const saved = { operations: 0, loads: 0 };
    for (let seed = 1000; seed < 1400; seed++) {
      const analysis = analyze(randomSeaProgram(seed));
      if (analysis.runs.some((item) => item.limited)) continue;
      expect(verdicts(analysis).slice(0, 4), `${seed}`).toEqual(['same', 'same', 'same', 'same']);
      if (snVerdict(analysis, run(analysis, 'careless')) === 'different') wrong++;
      saved.operations += run(analysis, 'written').operations - run(analysis, 'middle').operations;
      saved.loads += run(analysis, 'written').loads - run(analysis, 'middle').loads;
      // Between the first and the last block that would do, along the dominator tree.
      const above = snDominators(analysis.graph.blocks);
      for (const { node, early, late, place } of run(analysis, 'middle').places.values()) {
        const path = [late];
        while (path[0] !== early) path.unshift(above.get(path[0])!);
        const depth = (id: number) => analysis.graph.blocks[id].depth;
        expect(path, `${seed} v${node}`).toContain(place);
        expect(depth(place)).toBe(Math.min(...path.map(depth)));
      }
    }
    expect(wrong).toBeGreaterThan(20);
    expect(saved.operations).toBeGreaterThan(0);
    expect(saved.loads).toBeGreaterThan(0);
  });

  it('keeps the promises of the presets', () => {
    for (const { id, code } of seaNodesPresets) {
      const wrong = ['sn-order', 'sn-fields', 'sn-guard'].includes(id);
      expect(verdicts(analyze(code)), id).toEqual(['same', 'same', 'same', 'same', wrong ? 'different' : 'same']);
    }
    const foo = analyze(preset('sn-foo'));
    expect(operations(foo)).toEqual([82, 68, 82, 64]);
    const double = [...foo.graph.nodes.values()].find((node) => node.names.includes('b'))!;
    expect(snText(foo.graph, double)).toBe('v1 << 1');
    expect(run(foo, 'middle').places.get(double.id)).toMatchObject({ early: 0, late: 2, place: 0, uses: [2] });

    expect(operations(analyze(preset('sn-doif')))).toEqual([4, 6, 4, 4]);

    const order = analyze(preset('sn-order'));
    expect(loads(order)).toEqual([4, 2, 2, 2]);
    expect(order.changes.map((change) => change.rule)).toEqual(['forward']);
    expect(run(order, 'careless').results.map((item) => item.value)).toEqual([0, 303]);
    expect(run(order, 'written').results.map((item) => item.value)).toEqual([3, 307]);

    const fields = analyze(preset('sn-fields'));
    expect(loads(fields)).toEqual([14, 10, 14, 10]);
    const scale = [...fields.graph.nodes.values()].find((node) => node.field === 'scale')!;
    expect(run(fields, 'middle').places.get(scale.id)).toMatchObject({ early: 0, late: 2, place: 0 });

    const guard = analyze(preset('sn-guard'));
    expect(run(guard, 'careless').error).toBe('除数是 0，程序停止。');
    expect([...guard.graph.nodes.values()].find((node) => node.op === '/')!.fixed).toBe(true);

    const canon = analyze(preset('sn-canon'));
    expect(operations(canon)).toEqual([16, 6, 6, 6]);
    expect([...canon.graph.nodes.values()].filter(snFloats).length).toBe(3);
    expect(new Set(canon.changes.map((change) => change.rule))).toEqual(new Set(['order', 'negate', 'shift', 'nothing', 'number']));

    // Outside the loop is not always better: the branch is taken once at most.
    expect(operations(analyze(preset('sn-rare')))).toEqual([47, 62, 45, 47]);

    const nested = analyze(preset('sn-nested'));
    const depths = [...run(nested, 'middle').places.values()].map(({ node, place }) => [snText(nested.graph, nested.graph.nodes.get(node)!), nested.graph.blocks[place].depth]);
    expect(depths).toContainEqual(['v6 × v1', 1]);
    expect(depths).toContainEqual(['v3 × v3', 0]);
    expect(operations(nested)).toEqual([94, 88, 94, 74]);

    // Lecture 29: three times a + b, but only one node, found while the graph is built and numbered.
    const copy = analyze(preset('sn-copy'));
    expect([...copy.graph.nodes.values()].filter((node) => node.op === '+').length).toBe(1);
    expect(operations(copy)).toEqual([6, 2, 2, 2]);
  });

  it('answers the challenge and the quiz', () => {
    const inside = analyze(preset('sn-fields').replace('    i++;', '    i++;\n    scale = scale + 1;'));
    const place = (analysis: SnAnalysis) => [...run(analysis, 'middle').places.values()].filter(({ node }) => analysis.graph.nodes.get(node)!.field === 'scale').map((item) => analysis.graph.blocks[item.place].depth);
    expect(place(inside)).toEqual([1]);
    const behind = analyze(preset('sn-fields').replace('  return total;', '  scale = scale + 1;\n  return total;'));
    expect(place(behind)).toEqual([0]);
    expect(verdicts(inside).slice(0, 4)).toEqual(['same', 'same', 'same', 'same']);
    expect(seaNodesLesson.quiz.correct).toBe(0);
    const doif = analyze(preset('sn-doif'));
    expect([...run(doif, 'early').places.values()].every((item) => item.place === 0)).toBe(true);
    expect([...run(doif, 'late').places.values()].map((item) => item.place).sort()).toEqual([0, 1, 2]);
  });

  it('explains every step', () => {
    const fields = messages(analyze(preset('sn-fields')));
    expect(fields[1]).toBe('循环的开头。循环里要改的变量，在这里各得到一个 φ：第一个输入来自循环前面，第二个来自上一轮。φ：v3。新的浮动节点：v5。浮动节点只记住自己的输入，不属于哪个块。');
    expect(fields).toContain('让读内存也浮动起来：v6、v7、v12。它们不再接在控制流上，只留一条内存边，指向最后写这个字段的节点。');
    expect(fields).toContain('v7（读取 scale）放在哪里？它不等任何运算，最早可以放在块 1。用到它的是块 3。能照顾到所有使用者的最晚位置是块 3。那里在循环里，往上退到循环外面的块 1，只算一次。');
    expect(messages(analyze(preset('sn-nested')))).toContain('v11（v6 × v1）放在哪里？输入在块 2 已经齐了，这是最早的位置。用到它的是块 5。能照顾到所有使用者的最晚位置是块 5。那里在更深的循环里，往上退到块 3，少算几遍。');
    // A read whose field is written before its value is used.
    const held = messages(analyze('int f = 1;\nint g(int a) {\n  int x = f;\n  if (a > 0) {\n    f = 5;\n    a = 2;\n  }\n  return x + a;\n}\ng(1);'));
    expect(held).toContain('让读内存也浮动起来：v2。它们不再接在控制流上，只留一条内存边，指向最后写这个字段的节点。');
    const kept = analyze('int f = 1;\nint g(int a) {\n  int x = f;\n  while (a > 0) {\n    a--;\n  }\n  f = 5;\n  if (a < 0) {\n    return x;\n  }\n  return 0;\n}\ng(1);');
    expect(messages(kept).some((message) => message.includes('再往下，f 就可能被改写，所以最晚只能放在块 4。'))).toBe(true);
    const div = messages(analyze('int g(int a) { return a / 4; }\ng(-7);'));
    expect(div).toContain('除数是不为 0 的常数，除法不会出错，也可以浮动：v3。');
    const last = messages(analyze('int g(int a) { return 8 / a; }\ng(0);')).pop()!;
    expect(last).toContain('正确的执行会在这里停下：除数是 0，程序停止。');
    expect(messages(analyze('int g(int a) { while (0 < 1) { a++; } return a; }\ng(0);')).pop()).toContain('没有执行完，下面的次数不能比较。');
    const long = analyze(`int g(int a) {\n${Array.from({ length: 20 }, (_, index) => `  a = a * 1 + ${index};`).join('\n')}\n  return a;\n}\ng(0);`);
    expect(long.frames.filter((frame) => frame.kind === 'build').length).toBe(SN_SHOWN.statements + 1);
    expect(long.frames.filter((frame) => frame.kind === 'change').length).toBe(SN_SHOWN.changes);
    expect(run(long, 'middle').operations).toBe(1);
  });

  it('says what is wrong with a program, and where', () => {
    const issue = (code: string) => { const result = analyzeSeaNodes(code); return result.ok ? undefined : [result.issue.message, code.slice(result.issue.start, result.issue.end)]; };
    expect(issue('')).toEqual(['这里需要一个函数，例如 int foo(int a) { … }。', '']);
    expect(issue('int f(int a) { return b; } f(1);')).toEqual(['b 没有声明过。', 'b']);
    expect(issue('int f(int a) { int z; return z; } f(1);')).toEqual(['走到这里时，z 可能还没有值。', 'z']);
    expect(issue('int f(int a) { if (a < 1) return 1; } f(1);')).toEqual(['函数有一条路走到结尾也没有 return。', 'if (a < 1) return 1;']);
    expect(issue('int f(int a) { return 1; return 2; } f(1);')).toEqual(['前面已经 return，这一句执行不到。', 'return 2;']);
    expect(issue('int f(int a) { if (a) return 1; return 2; } f(1);')).toEqual(['条件要写成一次比较，例如 a < b。', ')']);
    expect(issue('int f(int a) { return f(1); } f(1);')).toEqual(['函数里不能再调用函数。', 'f']);
    expect(issue('int f(int a) { return 1; }')).toEqual(['最后要至少调用一次，例如 f(2);。', '']);
    expect(issue('int f(int a) { return 1; } f(1, 2);')).toEqual(['f 有 1 个参数，这里给了 2 个。', 'f(1, 2)']);
    expect(issue('int f(int a) { return 2147483648; } f(1);')).toEqual(['整数要在 −2147483648 和 2147483647 之间。', '2147483648']);
    expect(analyze('int f() { return -2147483648; } f();').runs[0].results[0].value).toBe(-2147483648);
    expect(issue('int f(int a) { return a ? 1 : 2; } f(1);')).toEqual(['不认识的字符「?」。', '?']);
    expect(issue(`int f(int a) { ${Array.from({ length: 200 }, (_, index) => `a = a + ${index};`).join(' ')} return a; } f(1);`)![0]).toBe(`图超过 ${SN_LIMITS.nodes} 个节点，请缩小示例。`);
  });
});
