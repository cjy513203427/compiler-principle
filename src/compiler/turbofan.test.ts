import { describe, expect, it } from 'vitest';
import { turbofanPresets } from '../content/turbofan';
import { analyzeTurbofan, tfHintName, tfSame, type TfAnalysis } from './turbofan';
import { addCases } from './turboadd.cases';
import { callCases, sizeCases } from './turbocall.cases';
import { equalCases, equalSizes } from './turboequal.cases';
import { methodCases } from './turbomethod.cases';
import { freshCases } from './turbofresh.cases';
import { flowCases } from './turboflow.cases';
import { loopCases } from './turboloop.cases';
import { storeCases } from './turbostore.cases';
import { turboCases } from './turbofan.cases';
import { tfLabel, tfSchedule, tfSequence, tfTypeText, type TfGraph, type TfNode } from './turbograph';
import { tfAccesses, tfCacheAdd, tfFieldRep, tfIsThing, TfMaps, type TfCache, type TfThing } from './turboshape';
import { tfSize } from './turbosize';
import { parseTurbo, TF_LIMITS, tfOperate, tfText, type TfOperator, type TfValue } from './turbolang';

const preset = (id: string) => turbofanPresets.find((item) => item.id === id)!.code;
function read(code: string): TfAnalysis {
  const result = analyzeTurbofan(code);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (code: string) => { const result = analyzeTurbofan(code); return result.ok ? '' : result.issue.message; };
const program = (params: string, body: string, warm: string[], later: string[], more = '') =>
  `${more}\nfunction f(${params}) { ${body} }\n${warm.map((args) => `f(${args});`).join('\n')}\n%OptimizeFunctionOnNextCall(f);\n${later.map((args) => `f(${args});`).join('\n')}\n`;
const labels = (graph: TfGraph) => tfSequence(graph).filter((node) => !/Constant$|^Parameter$/.test(node.op)).map(tfLabel);
const graphOf = (analysis: TfAnalysis, kind: 'build' | 'typed' | 'lowered' | 'generic') => { const frame = analysis.frames.find((item) => item.kind === kind)!; return 'graph' in frame ? frame.graph : undefined!; };
const outcome = (analysis: TfAnalysis, why: boolean) => analysis.calls.map((run) => `${run.crash ?? tfText(run.value!)} | ${run.optimized && !run.deopt ? 'opt' : 'int'}${why && run.deopt ? ` | ${run.deopt.reason}` : ''}`);

describe('lowering as V8 does it', () => {
  it('agrees with Node 22 on values, deoptimizations and the lowered graph', () => {
    for (const [params, body, warm, later, first, node, , nodes] of turboCases) {
      const analysis = read(program(params, body, warm, later));
      expect(analysis.warm.map((item) => tfText(item.run.value!)), body).toEqual(first);
      expect(outcome(analysis, true), body).toEqual(node);
      expect(labels(graphOf(analysis, 'lowered')).sort(), body).toEqual(nodes);
    }
  });
  it('agrees with Chromium on 31-bit Smis', () => {
    for (const [params, body, warm, later, first, , chrome] of turboCases) {
      const analysis = read(program(params, body, warm, later, '// smi 31'));
      expect(analysis.warm.map((item) => tfText(item.run.value!)), body).toEqual(first);
      expect(outcome(analysis, false), body).toEqual(chrome);
    }
  });
  it('gives the three graphs of the lecture for an addition of integers', () => {
    const analysis = read(preset('tf-add'));
    expect(labels(graphOf(analysis, 'build'))).toEqual(['SpeculativeSafeIntegerAdd[SignedSmall]']);
    expect(labels(graphOf(analysis, 'lowered'))).toEqual(['CheckedTaggedSignedToInt32', 'CheckedTaggedSignedToInt32', 'CheckedInt32Add', 'ChangeInt32ToTagged']);
    const names = analysis.compiles[0].code.blocks.flatMap((block) => block.nodes).map((id) => analysis.compiles[0].code.nodes.get(id)!.op);
    expect(names.filter((name) => name === 'TruncateInt64ToInt32')).toHaveLength(4);
    expect(names).toContain('Int32AddWithOverflow');
    const short = read(preset('tf-compressed'));
    expect(short.compiles[0].code.blocks.flatMap((block) => block.nodes).map((id) => short.compiles[0].code.nodes.get(id)!.op)).toContain('Word32Sar');
  });
  it('knows ranges, and what is certain needs no guess', () => {
    const analysis = read(program('a', 'return ((a >>> 28) + 1) < 17;', ['3'], ['-1', '5']));
    const typed = graphOf(analysis, 'typed');
    expect([...typed.nodes.values()].map((node) => tfTypeText(node.type!))).toContain('0 到 15 的整数');
    expect(typed.nodes.get((typed.blocks[0].end as { value: number }).value)!.value).toBe(true);
    expect(analysis.calls.map((run) => run.value)).toEqual([true, true]);
    const plain = read(program('a, b', 'return (a | 0) + (b | 0);', ['1, 2'], ['3, 4']));
    expect(labels(graphOf(plain, 'lowered')).filter((name) => name.startsWith('Checked'))).toEqual(['CheckedTaggedSignedToInt32', 'CheckedTaggedSignedToInt32', 'CheckedInt32Add']);
  });
});

describe('the presets', () => {
  const costs = (id: string) => read(preset(id)).calls.map(({ count, plain }) => [count.nodes, plain.nodes, count.allocations, plain.allocations, count.calls, plain.calls]);
  it('run as the lesson says', () => {
    expect(outcome(read(preset('tf-add')), true)).toEqual(['11 | opt', '2147483648 | int | overflow', '3 | int']);
    expect(outcome(read(preset('tf-truncate')), true)).toEqual(['11 | opt', '-2147483648 | opt']);
    expect(outcome(read(preset('tf-zero')), true)).toEqual(['56 | opt', '-0 | int | minus zero']);
    expect(outcome(read(preset('tf-string')), true)).toEqual(['"sea of nodes" | opt', '"lab 94" | int | Smi']);
    expect(outcome(read(preset('tf-mixed')), true)).toEqual(['11 | opt', '"lab 94" | opt', '0.5 | opt']);
    expect(outcome(read(preset('tf-compressed')), true)).toEqual(['11 | opt', '1073741824 | opt', '2147483649 | int | not a Smi']);
    // One addition costs the same in both; three operations on fractions need one new object instead of three.
    expect(costs('tf-add')[0]).toEqual([12, 12, 0, 0, 0, 1]);
    expect(costs('tf-float')[0].slice(2)).toEqual([1, 3, 0, 3]);
    expect(labels(graphOf(read(preset('tf-repeat')), 'generic')).filter((name) => name.includes('Add'))).toEqual(['CheckedInt32Add']);
  });
  it('go on in the interpreter behind the last call', () => {
    const resumed = read(preset('tf-resume')).calls.find((run) => run.deopt)!;
    expect(resumed.deopt).toEqual({ reason: 'not a Smi', site: 1, resume: 1, rounds: 0, from: [], path: [] });
    expect(read(preset('tf-repeat')).calls[1].deopt).toEqual({ reason: 'overflow', site: 2, resume: 0, rounds: 0, from: [], path: [] });
  });
  it('run builtins of one’s own, right and wrong ones', () => {
    const tagged = read(preset('tf-tagged'));
    expect(tagged.calls.map((run) => run.value)).toEqual([11, 2147483648, 1]);
    expect(costs('tf-tagged')[2][1]).toBeLessThan(costs('tf-add')[2][1]);
    const careless = read(preset('tf-careless'));
    expect(careless.calls.map((run) => run.value)).toEqual([11, -2147483648, 1.5, undefined]);
    expect(careless.calls[3].crash).toContain('字符串 "a"');
    // The same trick needs another width where a tagged value has 32 bits.
    expect(read(`// smi 31\n${preset('tf-tagged')}`.replace('add(2147483647, 1)', 'add(1073741823, 1)')).calls[1].value).toBe(1073741824);
    expect(read(`// smi 31\n${preset('tf-tagged')}`.replace('add(-3, 4)', 'add(1073741823, 1)')).calls[2].value).toBe(-1073741824);
  });
  it('solve the exercise', () => {
    const solved = read(preset('tf-zero').replace('a * b', '(a * b) | 0'));
    expect(outcome(solved, true)).toEqual(['56 | opt', '0 | opt']);
    expect(labels(graphOf(solved, 'lowered'))).toContain('CheckedInt32Mul[dont-check-for-minus-zero]');
  });
});

const several = (params: string, body: string, warm: string[], rounds: string[][], more = '') =>
  `${more}\nfunction f(${params}) { ${body} }\n${warm.map((args) => `f(${args});`).join('\n')}\n${rounds.map((round) => `%OptimizeFunctionOnNextCall(f);\n${round.map((args) => `f(${args});`).join('\n')}`).join('\n')}\n`;
const outcomes = (analysis: TfAnalysis) => analysis.calls.map((run) => `${tfText(run.value!)} | ${run.optimized && !run.deopt ? 'opt' : 'int'}${run.deopt ? ` | ${run.deopt.reason} @${run.deopt.resume}` : ''}${run.broken ? ' | broken' : ''}`);
const graphsOf = (analysis: TfAnalysis, kind: 'build' | 'access' | 'typed' | 'peeled' | 'lowered') => analysis.frames.flatMap((frame) => (frame.kind === kind && 'graph' in frame ? [frame.graph] : []));
const said = (analysis: TfAnalysis, kind: string) => analysis.frames.filter((frame) => frame.kind === kind).map((frame) => frame.message).join(' ');

/** As the kept cases write them: without the names of properties, maps in alphabetical order. */
const stored = (node: TfNode): string => (node.op === 'StoreField' ? `StoreField[${node.value === 'HeapNumber.value' ? 'box' : node.barrier}]` : plain(node));
const plain = (node: TfNode) => (node.maps ? `${node.op}[${[...node.maps].sort().join(', ')}]`
  : node.op === 'LoadField' ? (node.value === 'HeapNumber.value' ? 'LoadField[box]' : 'LoadField')
    : node.op === 'Phi' ? (node.rep && !/tagged|pointer|smi/.test(node.rep) ? `Phi[${node.rep}]` : 'Phi') : tfLabel(node));

describe('conditions, properties, loops and compiling again', () => {
  it('agrees with Node 22 on values, deoptimizations, thrown away code and every lowered graph', () => {
    for (const [params, body, warm, rounds, first, node, , nodes] of [...flowCases, ...loopCases]) {
      const analysis = read(several(params, body, warm, rounds));
      expect(analysis.warm.map((item) => tfText(item.run.value!)), body).toEqual(first);
      expect(outcomes(analysis), body).toEqual(node);
      const lowered = graphsOf(analysis, 'lowered').map((graph) => tfSequence(graph).filter(({ op }) => !/Constant$|^(Parameter|Deoptimize)$/.test(op)).map(plain).sort());
      expect(lowered, body).toEqual(nodes);
    }
  });
  it('agrees with Chromium on 31-bit Smis', () => {
    for (const [params, body, warm, rounds, first, , chrome] of [...flowCases, ...loopCases]) {
      const analysis = read(several(params, body, warm, rounds, '// smi 31'));
      expect(analysis.warm.map((item) => tfText(item.run.value!)), body).toEqual(first);
      expect(outcome(analysis, false), body).toEqual(chrome);
    }
  });
  it('runs the presets as Node does', () => {
    const run = (id: string) => outcomes(read(preset(id)));
    expect(run('tf-branch')).toEqual(['8 | opt', '3 | opt', '2.5 | int | not a Smi @0']);
    expect(run('tf-cold')).toEqual(['40 | opt', '36 | int | Insufficient type feedback for binary operation @2', '54 | opt', '60 | opt']);
    expect(run('tf-point')).toEqual(['83 | opt', '83 | int | wrong map @0']);
    expect(run('tf-poly')).toEqual(['42 | opt', '72 | opt', '2 | int | wrong map @0', '9 | opt']);
    expect(run('tf-widen')).toEqual(['4 | opt', '1.5 | int | wrong map @0', '5 | opt', '"lab 1" | int | broken', '6 | int']);
    expect(run('tf-mega')).toEqual(['7 | opt', '8 | opt']);
    expect(run('tf-loop')).toEqual(['45 | opt', '21 | int | not a Smi @0']);
    expect(run('tf-loop-range')).toEqual(['390625 | opt', '25600000000 | int | overflow @0']);
    expect(run('tf-loop-peel')).toEqual(['24 | opt', '8 | int | wrong map @0']);
    expect(run('tf-loop-nested')).toEqual(['15 | opt']);
    expect(run('tf-loop-gcd')).toEqual(['7 | opt', '7 | opt']);
    expect(run('tf-store')).toEqual(['6 | opt', '6.5 | int | not a Smi @0', '7.5 | opt']);
    expect(run('tf-alias')).toEqual(['55 | opt', '51 | opt']);
    expect(run('tf-loop-store')).toEqual(['71 | opt']);
    expect(run('tf-const')).toEqual(['22 | opt', '9 | int | Insufficient type feedback for generic named access @1', '12 | opt']);
    expect(run('tf-barrier')).toEqual(['4 | opt', '5 | opt']);
    expect(run('tf-lazy')).toEqual(['4 | opt', '"lab 1" | int | lazy @0']);
    expect(run('tf-grow')).toEqual(['5 | opt', '0 | int | wrong map @0']);
    expect([run('tf-room'), run('tf-again')]).toEqual([['41 | opt', '7 | opt'], ['41 | opt', '7 | opt']]);
    expect(run('tf-optional')).toEqual(['7 | opt', '30 | opt']);
    expect(run('tf-memo')).toEqual(['24 | opt', '21 | opt']);
    expect(run('tf-box')).toEqual(['10 | opt', '5 | int | not a Smi @0', '10 | opt', '3 | opt']);
  });
  it('draws a condition as blocks, and a value from two ways as a Phi', () => {
    const [built] = graphsOf(read(preset('tf-branch')), 'build');
    expect(built.blocks.map((block) => [block.from.map((edge) => [edge.block, edge.side]), block.end.kind])).toEqual([[[], 'branch'], [[[0, 'yes']], 'goto'], [[[0, 'no']], 'goto'], [[[1, undefined], [2, undefined]], 'return']]);
    expect(labels(built).filter((name) => name === 'Phi')).toHaveLength(1);
    const phi = [...graphsOf(read(preset('tf-branch')), 'lowered')[0].nodes.values()].find((node) => node.op === 'Phi')!;
    expect(phi.rep).toBe('word32');
    // The test of a branch needs no true or false object.
    expect(labels(graphsOf(read(preset('tf-branch')), 'lowered')[0])).not.toContain('ChangeBitToTagged');
  });
  it('compiles only what has run, and all of it the second time', () => {
    const analysis = read(preset('tf-cold'));
    const [first, second] = graphsOf(analysis, 'build').map(labels);
    expect(first).toContain('Deoptimize[Insufficient type feedback for binary operation]');
    expect(second).toEqual(['SpeculativeNumberMultiply[SignedSmall]', 'SpeculativeNumberLessThan[SignedSmall]', 'SpeculativeSafeIntegerSubtract[SignedSmall]']);
    expect(analysis.compiles).toHaveLength(2);
    // Code that still holds is kept.
    const kept = read(preset('tf-cold').replace('price(4, 1);\n', 'price(4, 0);\n'));
    expect(kept.compiles).toHaveLength(1);
    expect(said(kept, 'kept')).toContain('接着用原来的');
    expect(outcomes(kept).at(-2)).toBe('54 | int | Insufficient type feedback for binary operation @2');
  });
  it('checks an object once and reads the properties from their places', () => {
    const analysis = read(preset('tf-point'));
    const [access] = graphsOf(analysis, 'access');
    const [typed] = graphsOf(analysis, 'typed');
    expect(labels(access).filter((name) => name.startsWith('CheckMaps'))).toHaveLength(4);
    expect(labels(typed).filter((name) => name.startsWith('CheckMaps'))).toHaveLength(2);
    expect(said(analysis, 'typed')).toContain('后面又查的 2 次去掉了');
    const [poly, wider] = graphsOf(read(preset('tf-poly')), 'access').map(labels);
    expect(poly.filter((name) => /Maps/.test(name))).toEqual(['CompareMaps[M1]', 'CheckMaps[M2]', 'CompareMaps[M1]', 'CheckMaps[M2]']);
    // The third shape keeps w and h where the first one does.
    expect(wider.filter((name) => /Maps/.test(name)).join()).toMatch(/M3, M1|M1, M3/);
    expect(labels(graphOf(read(preset('tf-mega')), 'generic'))).toContain('Call[LoadIC_Megamorphic]');
  });
  it('tidies the ways through a function', () => {
    const after = (body: string) => said(read(several('a, b', body, ['1, 2', '2, 1', '5, 5'], [['1, 2', '2, 1']])), 'typed');
    expect(after('if (a < b) return a + 1; return b;')).not.toContain('会合');
    expect(after('let r = a; if (a < b) r = a + 1; return r;')).toContain('把 Return 搬回会合以前的每条路上');
    expect(after('let r = 0; if (a < b) r = 1; return a + b;')).toContain('两条路做的事一样');
    expect(after('if ((a >>> 1) < 0) return a + 1; return b;')).toContain('有一个条件成了常数');
    expect(after('const t = a < b; let r = 0; if (t) { r = a + 1; if (t) r = r + b; } return r + 1;')).toContain('前面已经判断过');
    expect(after('const t = a < b; let r = 0; if (t) r = a + 1; else r = b + 2; if (t) r = r + a; return r + 1;')).toContain('用 Phi 选出真假');
    expect(after('const t = a < b; let r = 0; if (!t) { if (t) r = b; } if (t) r = a; else r = 2; return r + 1;')).toContain('每条路直接走到它该去的地方');
  });
});

/** Makes an object with these properties. */
const put = (maps: TfMaps, fields: [string, TfValue][]) => maps.create(fields.map(([name]) => name), fields.map(([, value]) => ({ rep: tfFieldRep(value, maps.smi) })));
describe('hidden classes', () => {
  it('make a tree in which a wider number starts a new branch', () => {
    const maps = new TfMaps(32);
    const make = (...fields: [string, TfValue][]) => { const { map, changes } = put(maps, fields); return [map.id, ...changes.map((change) => `${change.map}.${change.field} ${change.from}-${change.to}${change.dead ? ' dead' : ''}${change.next ? ` ${change.next}` : ''}`)]; };
    expect(make(['x', 1], ['y', 2])).toEqual(['M1']);
    expect(make(['x', 5], ['y', -7])).toEqual(['M1']);
    expect(make(['y', 1], ['x', 2])).toEqual(['M2']);
    expect(make(['x', 1], ['z', 2])).toEqual(['M3']);
    // x is the same step on the way to M1 and M3, so both go.
    expect(make(['x', 0.5], ['y', 2])).toEqual(['M4', 'M1.x Smi-Double dead M4', 'M3.x Smi-Double dead']);
    expect(make(['x', 'a'], ['y', 2])).toEqual(['M4', 'M4.x Double-Tagged']);
    expect(make(['x', 1])).toEqual(['M5']);
    expect(maps.get('M4').reps).toEqual(['Tagged', 'Smi']);
    expect(maps.current('M1')!.id).toBe('M4');
    expect(maps.current('M3')).toBeUndefined();
  });
  it('are kept in the feedback up to four, and those out of use do not count', () => {
    const maps = new TfMaps(32);
    let cache: TfCache | undefined;
    const see = (...fields: [string, TfValue][]) => { cache = tfCacheAdd(cache, put(maps, fields).map.id, maps); return tfHintName(cache); };
    expect(see(['x', 1])).toBe('M1');
    expect(see(['x', 2])).toBe('M1');
    expect(see(['x', 0.5])).toBe('M2');
    expect(see(['x', 1], ['a', 1])).toBe('M2, M3');
    expect(see(['x', 1], ['b', 1])).toBe('M2, M3, M4');
    expect(see(['x', 1], ['c', 1])).toBe('M2, M3, M4, M5');
    expect(tfAccesses(cache!.maps, 'x', maps).map((way) => [way.maps.length, way.index, way.rep])).toEqual([[1, 0, 'Double'], [3, 0, 'Smi']]);
    expect(see(['x', 1], ['d', 1])).toBe('megamorphic');
  });
});

describe('writing properties', () => {
  const several3 = (setup: string[], params: string, body: string, warm: string[], rounds: string[][]) => {
    // `const o = { … }; # arguments` stands for an object made just before the call.
    const line = (args: string) => (args.includes(' # ') ? args.replace(' # ', '\nf(') : `f(${args}`) + ');';
    return `${setup.join('\n')}\nfunction f(${params}) { ${body} }\n${warm.map(line).join('\n')}\n${rounds.map((list) => `%OptimizeFunctionOnNextCall(f);\n${list.map(line).join('\n')}`).join('\n')}\n`;
  };
  const shown = ({ fields }: TfThing) => `{ ${fields.map(([name, { value }]) => `${name}: ${tfText(value as TfValue)}`).join(', ')} }`;
  /** As in the kept cases, where a deoptimization behind a call is called lazy and its code is thrown away. */
  const runs = (analysis: TfAnalysis) => outcomes(analysis).map((text, index) => text + (analysis.calls[index].deopt?.change ? ' | broken' : ''));
  it('agrees with Node 22 on values, objects, deoptimizations and every lowered graph', () => {
    for (const [setup, params, body, warm, rounds, first, node, , objects, nodes] of [...storeCases, ...addCases]) {
      const analysis = read(several3(setup, params, body, warm, rounds));
      expect(analysis.warm.map((item) => tfText(item.run.value!)), body).toEqual(first);
      expect(runs(analysis), body).toEqual(node);
      expect([...analysis.warm, ...analysis.calls].map(({ made }) => made.map((item) => shown(item.left!)).join(' ')), body).toEqual(objects);
      expect(graphsOf(analysis, 'lowered').map((graph) => tfSequence(graph).filter(({ op }) => !/Constant$|^(Parameter|Deoptimize)$/.test(op)).map(stored).sort()), body).toEqual(nodes);
    }
  });
  it('agrees with Chromium on 31-bit Smis', () => {
    for (const [setup, params, body, warm, rounds, first, , chrome, objects] of [...storeCases, ...addCases]) {
      const analysis = read(`// smi 31\n${several3(setup, params, body, warm, rounds)}`);
      expect(analysis.warm.map((item) => tfText(item.run.value!)), body).toEqual(first);
      expect(outcome(analysis, false), body).toEqual(chrome);
      expect([...analysis.warm, ...analysis.calls].map(({ made }) => made.map((item) => shown(item.left!)).join(' ')), body).toEqual(objects);
    }
  });
  it('checks the value, stores it, and knows it from then on', () => {
    const analysis = read(preset('tf-store'));
    const names = labels(graphOf(analysis, 'typed'));
    expect(names).toEqual(['CheckMaps[M1]', 'LoadField[count]', 'SpeculativeSafeIntegerAdd[SignedSmall]', 'CheckSmi', 'StoreField[count]']);
    const [, second] = graphsOf(analysis, 'typed');
    expect(labels(second)).toContain('StoreField[HeapNumber.value]');
    expect(analysis.calls.map((run) => run.made[0].left!.map)).toEqual(['M1', 'M2', 'M2']);
  });
  it('forgets what another name may have changed', () => {
    const reads = (body: string) => labels(graphOf(read(several3([], 'p, q, n', body, ['{ x: 1, y: 2 }, { x: 3, y: 4 }, 5'], [['{ x: 1, y: 2 }, { x: 3, y: 4 }, 5']])), 'typed')).filter((name) => /^LoadField/.test(name));
    expect(reads('p.x = n; q.y = 1; return p.x + 1;')).toEqual([]);
    expect(reads('p.x = n; q.x = 1; return p.x + 1;')).toEqual(['LoadField[x]']);
    expect(reads('p.x = n; q.x = 1; return q.x + p.y;')).toEqual(['LoadField[y]']);
  });
  it('reads and writes in every round what a round changes', () => {
    const analysis = read(preset('tf-loop-store'));
    const peeled = labels(graphsOf(analysis, 'peeled')[0]);
    // The first round and the later ones have a read and a write each; the last read belongs to the return.
    expect([peeled.filter((name) => name === 'StoreField[sum]').length, peeled.filter((name) => name === 'LoadField[sum]').length]).toEqual([2, 3]);
    expect(peeled.filter((name) => name.startsWith('CheckMaps'))).toHaveLength(2);
  });
  it('keeps a constant property across calls until somebody writes it', () => {
    const [first, second] = graphsOf(read(preset('tf-const')), 'typed').map((graph) => labels(graph).filter((name) => name === 'LoadField[limit]').length);
    expect([first, second]).toEqual([1, 2]);
    // Writing it for the first time is left to the interpreter.
    const analysis = read(several3(['const o = { x: 1 };'], 'p, q, n', 'let r = p.x; if (n > 1) q.x = n; return r;', ['{ x: 1 }, { x: 1, a: 0 }, 2'], [['o, o, 0']]));
    expect(runs(analysis)).toEqual(['1 | opt']);
  });
  it('chooses the write barrier by what is known of the value', () => {
    const graph = graphOf(read(preset('tf-barrier')), 'lowered');
    expect(tfSequence(graph).filter((node) => node.op === 'StoreField').map((node) => [node.value, node.barrier])).toEqual([['label', 'pointer'], ['size', 'none'], ['last', 'full']]);
    const fixed = graphOf(read(several3([], 'p, n', "p.x = 'b'; p.x = ''; return n + 1;", ["{ x: 'a' }, 1"], [["{ x: 'b' }, 1"]])), 'lowered');
    expect(tfSequence(fixed).filter((node) => node.op === 'StoreField').map((node) => node.barrier)).toEqual(['pointer', 'none']);
  });
  it('counts true and false read back from a property as 1 and 0', () => {
    const analysis = read(several3([], 'p, n', 'p.x = n < 3; return p.x + n;', ['{ x: true }, 1', '{ x: true }, 5'], [['{ x: false }, 2', '{ x: false }, 4']]));
    expect(runs(analysis)).toEqual(['3 | opt', '4 | opt']);
    expect(labels(graphOf(analysis, 'lowered'))).toEqual(expect.arrayContaining(['ChangeBitToTagged', 'ChangeUint32ToFloat64']));
  });
  it('sees a read miss once there is no box of its own for the number any more', () => {
    const maps = new TfMaps(32);
    const made = (y: TfValue) => put(maps, [['y', y]]).map.id;
    const map = made(1.5);
    const first = tfCacheAdd(undefined, map, maps, 'Double');
    expect(made('a')).toBe(map);
    expect(tfCacheAdd(first, map, maps)).toBe(first);
    expect(tfCacheAdd(first, map, maps, 'Tagged').reps).toEqual(['Tagged']);
  });
  it('does not take over a value from ways that keep the property differently', () => {
    const setup = ["const o = { x: '', y: 0 };", 'const q = { x: 0, y: 7, z: 0.5 };'];
    const graph = graphOf(read(several3(setup, 'p, n', 'p.x = 100 > p.z; return p.x + n;', ['o, 1', 'q, 1'], [['o, 2']])), 'typed');
    expect(labels(graph).filter((name) => name === 'LoadField[x]')).toHaveLength(1);
  });
  it('goes on behind a write that changed what the running code relied on', () => {
    const { calls } = read(preset('tf-lazy'));
    const { deopt, made } = calls[1];
    expect([deopt!.reason, deopt!.site, deopt!.change]).toEqual(['lazy', 0, expect.objectContaining({ map: 'M1', field: 'v', from: 'Smi', to: 'Tagged' })]);
    expect(made.map((item) => shown(item.left!))).toEqual(['{ v: "lab " }', '{ v: "lab " }']);
  });
  it('gives an object the next map with every new property, and knows it from then on', () => {
    const analysis = read(preset('tf-grow'));
    expect(labels(graphOf(analysis, 'typed'))).toEqual(['CheckMaps[M1]', 'CheckSmi', 'StoreField[JSObject.map → M2]', 'StoreField[x]', 'CheckSmi', 'StoreField[JSObject.map → M3]', 'StoreField[y]', 'SpeculativeSafeIntegerSubtract[SignedSmall]']);
    expect(tfSequence(graphOf(analysis, 'lowered')).filter(({ op }) => op === 'StoreField').map(({ barrier }) => barrier)).toEqual(['map', 'none', 'map', 'none']);
    // The same names in the same order, but made with fewer places: another map.
    expect(analysis.calls.map((run) => [run.made[0].before.map, run.made[0].left!.map])).toEqual([['M1', 'M3'], ['M4', 'M4']]);
  });
  it('puts into a property array what has no place in the object', () => {
    const analysis = read(preset('tf-room'));
    expect(labels(graphOf(analysis, 'typed')).filter((name) => name.startsWith('Allocate'))).toEqual(['Allocate[PropertyArray 3]']);
    expect(analysis.calls.map(({ count }) => count.allocations)).toEqual([1, 1]);
    // The fourth of them needs a longer array, and what the first one held is still there.
    const four = read(several3([], 'p, n', 'p.a = n; p.b = 2; p.c = 3; p.d = 4; return p.a + p.d;', ['{ x: 1 }, 1', '{ x: 1 }, 2'], [['{ x: 1 }, 5']]));
    expect(labels(graphOf(four, 'typed')).filter((name) => name.startsWith('Allocate'))).toEqual(['Allocate[PropertyArray 3]', 'Allocate[PropertyArray 6]']);
    expect([runs(four), shown(four.calls[0].made[0].left!)]).toEqual([['9 | opt'], '{ x: 1, a: 5, b: 2, c: 3, d: 4 }']);
  });
  it('does not know the next map once one piece of feedback has seen the object before and after', () => {
    const [apart, twice] = ['tf-room', 'tf-again'].map((id) => labels(graphOf(read(preset(id)), 'typed')));
    expect(apart.some((name) => name.startsWith('JSSetNamedProperty'))).toBe(false);
    expect(twice).toContain('JSSetNamedProperty[edge]');
  });
  it('makes a number in a box of its own for every object that gets a fraction', () => {
    const [first, second] = graphsOf(read(preset('tf-box')), 'typed').map(labels);
    expect(first).toContain('CheckSmi');
    expect(second).toEqual(expect.arrayContaining(['CheckNumber', 'Allocate[HeapNumber]']));
  });
  it('throws code away when the map that it gives to objects is out of use', () => {
    const analysis = read(several3([], 'p, n', 'p.a = n; return n;', ['{}, 1', '{}, 2'], [['{}, 3', '{ a: 0.5, b: 1, c: 1, d: 1 }, 3']]));
    expect(runs(analysis)).toEqual(['3 | opt', '3 | int | broken']);
    expect(analysis.frames.filter((frame) => frame.kind === 'call')[1].message).toContain('编译出来的代码添加 a 时换上的隐藏类已经停用，因为 a 不再只放 Smi');
  });
  it('takes any name for a property, also one the engine uses itself', () => {
    for (const name of ['map', 'deprecated', 'length', 'value', 'properties', 'fields', 'next', 'maps']) {
      const analysis = read(several3([`const o = { ${name}: 1 };`], 'p, n', `p.${name} = n; p.other = n; return p.${name} + 1;`, ['o, 1', '{}, 2'], [['o, 3', '{}, 4']]));
      expect([...analysis.warm.map(({ run }) => run.value), ...analysis.calls.map(({ value }) => value)], name).toEqual([2, 3, 4, 5]);
    }
  });
});

describe('calling other functions', () => {
  type Case = (typeof callCases)[number];
  const written = ([off, setup, helpers, params, body, warm, rounds]: Case, more = '') => {
    const line = (args: string) => (args.includes(' # ') ? args.replace(' # ', '\nf(') : `f(${args}`) + ');';
    return `${more}\n${off ? '// inlining off\n' : ''}${setup.join('\n')}\n${helpers.map((text) => `function ${text}\n`).join('')}function f(${params}) { ${body} }\n${warm.map(line).join('\n')}\n${rounds.map((list) => `%OptimizeFunctionOnNextCall(f);\n${list.map(line).join('\n')}`).join('\n')}\n`;
  };
  /** An operation as the kept cases name it: by the function it stands in, counted from there. */
  const spot = (analysis: TfAnalysis, site: number) => { const from = analysis.helpers.filter((item) => site >= item.first && site < analysis.fn.first).at(-1); return from ? from.name + (site - from.first) : String(site - analysis.fn.first); };
  const runs = (analysis: TfAnalysis) => analysis.calls.map((run) => `${tfText(run.value!)} | ${run.optimized && !run.deopt ? 'opt' : 'int'}${run.deopt ? ` | ${run.deopt.reason} @${[...run.deopt.path.map((site) => spot(analysis, site)), spot(analysis, run.deopt.resume) + (run.deopt.looks ? 'l' : '')].join('>')}` : ''}${run.broken || run.deopt?.change ? ' | broken' : ''}`);
  const left = (analysis: TfAnalysis) => [...analysis.warm, ...analysis.calls].map(({ made }) => made.map((item) => `{ ${item.left!.fields.map(([name, { value }]) => `${name}: ${tfText(value as TfValue)}`).join(', ')} }`).join(' '));
  const decided = (id: string, change = (code: string) => code) => read(change(preset(id))).frames.flatMap((frame) => (frame.kind === 'inline' ? [frame.decisions.map(({ callee, what }) => `${callee} ${what}`)] : []));
  const kept: [string, Case[]][] = [['calls', callCases], ['division, remainder and ===', equalCases]];
  it.each(kept)('agrees with Node 22 on values, objects, stack frames and every lowered graph: %s', (_, cases) => {
    for (const one of cases) {
      const analysis = read(written(one));
      const [, , , , body, , , first, node, , objects, nodes] = one;
      expect(analysis.warm.map((item) => tfText(item.run.value!)), body).toEqual(first);
      expect(runs(analysis), body).toEqual(node);
      expect(left(analysis), body).toEqual(objects);
      expect(graphsOf(analysis, 'lowered').map((graph) => tfSequence(graph).filter(({ op }) => !/Constant$|^(Parameter|Deoptimize)$/.test(op)).map(stored).sort()), body).toEqual(nodes);
    }
  });
  it.each(kept)('agrees with Chromium on 31-bit Smis: %s', (_, cases) => {
    for (const one of cases.filter(([off]) => !off)) {
      const analysis = read(written(one, '// smi 31'));
      expect(analysis.warm.map((item) => tfText(item.run.value!)), one[4]).toEqual(one[7]);
      expect(outcome(analysis, false), one[4]).toEqual(one[9]);
    }
  });
  it('knows how long the bytecode of a function is', () => {
    for (const [params, body, size] of [...sizeCases, ...equalSizes]) {
      const call = `f(${params.split(', ').map((name) => (body.includes(`${name}.`) ? '{}' : '1')).join(', ')});`;
      expect(tfSize(parseTurbo(`function f(${params}) { ${body} }\n${call}\n%OptimizeFunctionOnNextCall(f);\n${call}`).fn), body).toBe(size);
    }
  });
  it('puts what the function does in place of the call', () => {
    const analysis = read(preset('tf-call'));
    expect(labels(graphOf(analysis, 'build'))).toEqual(['JSLoadGlobal[square]', 'JSCall[square]', 'JSLoadGlobal[square]', 'JSCall[square]', 'SpeculativeSafeIntegerAdd[SignedSmall]']);
    expect(labels(graphOf(analysis, 'typed'))).toEqual(['SpeculativeNumberMultiply[SignedSmall]', 'SpeculativeNumberMultiply[SignedSmall]', 'SpeculativeSafeIntegerAdd[SignedSmall]']);
    expect(decided('tf-call')).toEqual([['square inlined', 'square inlined']]);
    // The first call costs less than the same call with inlining off.
    expect(analysis.calls[0].count.nodes).toBeLessThan(analysis.calls[0].apart!.nodes);
    const off = read(preset('tf-call-off'));
    expect(labels(graphOf(off, 'typed')).filter((name) => name.startsWith('JSCall'))).toEqual(['JSCall[square]', 'JSCall[square]']);
    expect(off.calls.map((run) => [run.value, run.apart])).toEqual([[61, undefined], [27.25, undefined]]);
  });
  it('sees through the call: constants, checks and results', () => {
    const one = labels(graphOf(read(preset('tf-call-const')), 'typed'));
    expect(one).toEqual(['SpeculativeNumberMultiply[SignedSmall]', 'SpeculativeSafeIntegerAdd[SignedSmall]']);
    // Calling area twice reads and checks the object once, and in the end multiplies its sides once.
    const twice = read(preset('tf-call-twice'));
    expect(labels(graphOf(twice, 'typed')).filter((name) => /^(CheckMaps|LoadField)/.test(name))).toEqual(['CheckMaps[M1]', 'LoadField[w]', 'LoadField[h]']);
    expect(['build', 'typed', 'generic'].map((kind) => labels(graphOf(twice, kind as 'typed')).filter((name) => /Mul/.test(name)).length)).toEqual([1, 3, 2]);
    // In a loop the check is done in the round in front of it.
    const [loop] = graphsOf(read(preset('tf-call-loop')), 'peeled');
    const checks = [...loop.nodes.values()].filter(({ op }) => op === 'CheckMaps');
    expect(checks).toHaveLength(1);
    const order = tfSequence(loop).map(({ id }) => id);
    expect(order.indexOf(checks[0].id)).toBeLessThan(Math.min(...[...loop.nodes.values()].filter(({ op, inputs }) => op === 'Phi' && inputs.length === 2).map(({ id }) => order.indexOf(id))));
  });
  it('shares one piece of feedback between all calls of a function', () => {
    expect(labels(graphOf(read(preset('tf-call-mixed')), 'generic'))).toEqual(['Call[Add]', 'Call[StringAddConvertRight]']);
    const apart = labels(graphOf(read(preset('tf-call-mixed').replace('add(a, b)', 'a + b')), 'lowered'));
    expect([apart.includes('JSAdd'), apart.includes('CheckedInt32Add')]).toEqual([false, true]);
  });
  it('gives every function its own stack frame when it goes back to the interpreter', () => {
    const analysis = read(preset('tf-call-deep'));
    const { deopt, value } = analysis.calls[1];
    expect([deopt!.reason, value]).toEqual(['overflow', 4294967293]);
    expect([...deopt!.path, deopt!.resume].map((site) => analysis.source.slice(analysis.sites[site].start, analysis.sites[site].end))).toEqual(['quad(a)', 'double(double(x))', 'x + x']);
    expect(analysis.calls[1].interpreted!.seen.map(({ site }) => spot(analysis, site))).toEqual(['double0', '1']);
  });
  it('leaves calls alone that hardly ever run, and leaves the code where none ever ran', () => {
    expect(decided('tf-call-rare')).toEqual([['fine rare']]);
    // One call in six is often enough.
    expect(decided('tf-call-rare', (code) => code.replace('lend(3);\nlend(7);\n', ''))).toEqual([['fine inlined']]);
    const never = (code: string) => code.replace('lend(33);\n', '');
    expect(decided('tf-call-rare', never)).toEqual([['fine unseen']]);
    // What stands in front of the call never ran either, so the code already stops there.
    expect(read(never(preset('tf-call-rare'))).calls[1].deopt!.reason).toBe('Insufficient type feedback for binary operation');
    expect(read(never(preset('tf-call-rare')).replace('fine(days - 30)', 'fine(days)')).calls[1].deopt!.reason).toBe('Insufficient type feedback for call');
  });
  it('says what is wrong with a call', () => {
    const later = 'f(1);\n%OptimizeFunctionOnNextCall(f);\nf(1);';
    const g = 'function g(x) { return x + 1; }\n';
    expect(issue(`function f(a) { return f(a) + 1; }\n${later}`)).toBe('f 不能调用自己：这里没有递归。');
    expect(issue(`function f(a) { return h(a) + 1; }\n${later}`)).toBe('没有叫 h 的函数。它要写在前面。');
    expect(issue(`${g}function f(a) { return g(a, 1) + 1; }\n${later}`)).toBe('g 有 1 个参数，这里给了 2 个。');
    expect(issue(`${g}function f(a) { return a + 1; }\n${later}`)).toBe('没有人调用函数 g。要编译的函数请写在最后。');
    expect(issue(`${g}function f(a) { return g(a) + 1; }\ng(1);\n${later}`)).toBe('函数外面只能调用最后写的函数 f。');
    expect(issue(`${g}function f(a) { return g(a) + 1; }\nf(1);\n%OptimizeFunctionOnNextCall(g);\nf(1);`)).toBe('这里只编译最后写的函数 f；它调用的函数会放进它的代码里。');
    expect(issue(`// inlining no\n${g}function f(a) { return g(a) + 1; }\n${later}`)).toBe('内联只能打开或者关掉：// inlining on 或 // inlining off。');
    expect(issue(`function g(q) { return q.x; }\nfunction f(a) { return g(a + 1) + 1; }\n${later}`)).toContain('不是对象：这里只能读写对象的属性。');
    expect(issue(`${g}${g.replaceAll('g', 'h')}${g.replaceAll('g', 'k')}function f(a) { return g(a) + h(a) + k(a); }\n${later}`)).toBe('除了最后那个函数，最多再写 2 个给它调用。');
    const long = `function g(x) { return ${Array.from({ length: TF_LIMITS.operators }, () => 'x').join(' + ')} + 1; }\n`;
    expect(issue(`${long}function f(a) { return g(a) + g(a) + g(a); }\n${later}`)).toContain(`最多 ${TF_LIMITS.whole} 个`);
  });
});

describe('division, remainder and strict equality', () => {
  const why = (analysis: TfAnalysis) => analysis.calls.map((run) => run.deopt?.reason);
  const hinted = (analysis: TfAnalysis, round = 0) => analysis.compiles[round].hints.map((hint) => tfHintName(hint));
  const share = (later: string, code = preset('tf-div')) => read(code.replace('share(7, 2)', later));
  it('divides whole numbers as long as nothing gets lost', () => {
    const analysis = share('share(7, 2)');
    expect(analysis.calls.map((run) => run.value)).toEqual([6, 3.5, 6, Infinity]);
    expect(why(analysis)).toEqual([undefined, 'lost precision', undefined, undefined]);
    expect([hinted(analysis), hinted(analysis, 1)]).toEqual([['SignedSmall'], ['SignedSmallInputs']]);
    const [first, second] = graphsOf(analysis, 'lowered').map(labels);
    expect([first.includes('CheckedInt32Div'), second.includes('Float64Div')]).toEqual([true, true]);
    // The other three things that whole numbers cannot say.
    expect(['share(1, 0)', 'share(0, -3)', 'share(-2147483648, -1)'].map((call) => why(share(call))[1])).toEqual(['division by zero', 'minus zero', 'overflow']);
    expect(share('share(-2147483648, -1)').calls[1].value).toBe(2147483648);
    expect(share('share(0, 3)').calls[1].deopt).toBeUndefined();
  });
  it('checks nothing where only the whole part is used', () => {
    const analysis = read(preset('tf-page'));
    expect(analysis.calls.map((run) => run.value)).toEqual([4, 0, 0]);
    expect(why(analysis)).toEqual([undefined, undefined, undefined]);
    expect(labels(graphOf(analysis, 'lowered'))).toContain('Int32Div');
    const machine = (code: string) => { const frame = read(code).frames.find((item) => item.kind === 'machine')!; return [...(frame.kind === 'machine' ? frame.code.nodes.values() : [])].map(({ op }) => op).filter((op) => /^Int32(Div|LessThan|Sub)$/.test(op)); };
    // For any divisor, 0 and -1 are asked about; for one that is written down there is nothing to ask.
    expect(machine(preset('tf-page')).sort()).toEqual(['Int32Div', 'Int32Div', 'Int32LessThan', 'Int32LessThan', 'Int32Sub']);
    expect(machine(preset('tf-page').replace('item / size', 'item / 7'))).toEqual(['Int32Div']);
  });
  it('gives a remainder the sign of the left side', () => {
    const analysis = read(preset('tf-even'));
    expect(analysis.calls.map((run) => run.value)).toEqual([true, true, true, false]);
    expect(why(analysis)).toEqual([undefined, 'minus zero', undefined, undefined]);
    expect(graphsOf(analysis, 'lowered').map((graph) => labels(graph).filter((name) => name.includes('Mod')))).toEqual([['CheckedInt32Mod'], ['Float64Mod']]);
    const whole = read(preset('tf-even').replace('n % 2', '(n | 0) % 2'));
    expect(why(whole)).toEqual([undefined, undefined, undefined, undefined]);
    expect(labels(graphOf(whole, 'lowered')).filter((name) => name.includes('Mod'))).toEqual(['Int32Mod']);
    const signs = read(program('a, b', 'return a % b;', ['7, 3'], ['7, -3', '-7, 3', '-7, -3', '-6, 3']));
    expect(signs.calls.map((run) => run.value)).toEqual([1, -1, -1, -0]);
    expect(why(signs)).toEqual([undefined, undefined, undefined, 'minus zero']);
  });
  it('keeps remainders in a loop as plain integers', () => {
    const analysis = read(preset('tf-gcd'));
    expect(analysis.calls.map((run) => run.value)).toEqual([21, 2.5]);
    expect(why(analysis)).toEqual([undefined, 'not a Smi']);
    // x starts with a parameter that may be anything, so it is tagged in every round; `| 0` settles that.
    const phis = (item: TfAnalysis) => [...graphOf(item, 'lowered').nodes.values()].flatMap(({ op, rep }) => (op === 'Phi' ? [rep] : [])).sort();
    expect(phis(analysis)).toEqual(['tagged', 'word32']);
    expect(phis(read(preset('tf-gcd').replace('let y = b;', 'let y = b | 0;')))).toEqual(['word32', 'word32']);
  });
  it('compares with null by address, without feedback and without a check', () => {
    const analysis = read(preset('tf-null'));
    expect(analysis.calls.map((run) => [run.value, !!run.optimized, !!run.deopt])).toEqual([[10, true, false], [0, true, false]]);
    expect(hinted(analysis)[0]).toBe('—');
    expect(analysis.warm.map(({ run }) => run.asked.map(({ left, right, result }) => [left, right, result].map((side) => (typeof side === 'string' ? side : side.value))))).toEqual([[['M1', null, false]], [[null, null, true]]]);
    const names = labels(graphOf(analysis, 'lowered'));
    expect(names.filter((name) => /Equal/.test(name))).toEqual(['Word64Equal']);
    expect(names.indexOf('Word64Equal')).toBeLessThan(names.findIndex((name) => name.startsWith('CheckMaps')));
    // An object is neither null nor undefined, and what is neither has no properties here.
    const more = (call: string) => preset('tf-null').replace(/widthOf\(null\);\n$/, `${call};\n`);
    expect(why(read(more('widthOf({ height: 1, width: 5 })')))).toEqual([undefined, 'wrong map']);
    expect(issue(more('widthOf(undefined)'))).toBe('这次调用里 box 是 undefined，没有属性可读写，JavaScript 会抛出 TypeError；这里不支持异常，请先用 === 判断。');
    expect(issue(more('widthOf(7)'))).toContain('box 是 7，不是对象');
    expect(issue(preset('tf-null').replace('box === null', 'box === box'))).toBe('');
    // A parameter that is only asked about may be anything.
    const only = read(program('a', 'return a !== undefined;', ['1', '{ x: 1 }'], ['undefined', "'a'", '{}']));
    expect(only.calls.map((run) => run.value)).toEqual([false, true, true]);
  });
  it('knows that only NaN differs from itself', () => {
    const analysis = read(preset('tf-nan'));
    expect(analysis.calls.map((run) => run.value)).toEqual([5, 0, 8]);
    expect(labels(graphOf(analysis, 'typed'))).toContain('ObjectIsNaN');
    const { deopt } = analysis.calls[2];
    expect([deopt!.reason, analysis.source.slice(analysis.sites[deopt!.resume].start, analysis.sites[deopt!.resume].end)]).toEqual(['not a Number or Oddball', 'x !== x']);
  });
  it('compares addresses of strings that exist once, and contents of others', () => {
    const analysis = read(preset('tf-intern'));
    expect(analysis.calls.map((run) => run.value)).toEqual([true, true, true]);
    expect(why(analysis)).toEqual([undefined, 'wrong instance type', undefined]);
    expect(graphsOf(analysis, 'typed').map((graph) => labels(graph).filter((name) => /Internalized|Equal/.test(name)))).toEqual([['ReferenceEqual', 'CheckInternalizedString', 'ReferenceEqual'], ['ReferenceEqual', 'StringEqual']]);
    // Joining an empty string gives back the string itself.
    expect(why(read(preset('tf-intern').replace("isHome('/ho', 'me')", "isHome('/home', '')")))[1]).toBeUndefined();
  });
});

/** A small generator with a fixed seed. */
const dice = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
describe('random functions', () => {
  const VALUES = ['0', '-0', '1', '-1', '7', '100', '-3', '1.5', '-2.5', '46341', '65536', '1073741823', '1073741824', '-1073741825', '2147483647', '-2147483648', '4294967295', '1e10', 'NaN', 'Infinity', 'true', 'false', 'null', 'undefined', "'a'", "'12'", "''"];
  const OPERATORS = ['+', '-', '*', '/', '%', '|', '&', '^', '<<', '>>', '>>>'];
  it('give what JavaScript gives, optimized or not, in both layouts', () => {
    const next = dice(94);
    const one = <Item>(list: Item[]) => list[Math.floor(next() * list.length)];
    const expression = (depth: number): string => (depth && next() < 0.8 ? next() < 0.1 ? `(- ${expression(depth - 1)})` : `(${expression(depth - 1)} ${one(OPERATORS)} ${expression(depth - 1)})` : one(['a', 'b', 'a', 'b', '1', '0', '3', '0.5']));
    let ran = 0;
    for (let turn = 0; turn < 500; turn++) {
      const body = `return ${expression(3)}${next() < 0.2 ? ` ${one(['<', '<=', '>', '>=', '===', '!=='])} ${expression(1)}` : ''};`;
      const pool = one([VALUES.slice(0, 7), VALUES.slice(0, 19), VALUES]);
      const calls = (count: number, from: string[]) => Array.from({ length: count }, () => `${one(from)}, ${one(from)}`);
      const [warm, later] = [calls(1 + Math.floor(next() * 3), pool), [...calls(3, pool), ...calls(2, VALUES)]];
      for (const more of ['', '// smi 31']) {
        const result = analyzeTurbofan(program('a, b', body, warm, later, more));
        if (!result.ok) { expect(result.issue.message).toMatch(/至少一个运算|写死的常数/); continue; }
        ran++;
        // eslint-disable-next-line no-new-func
        const real = new Function('a', 'b', body) as (...args: unknown[]) => unknown;
        const { warm: first, calls: rest } = result.analysis;
        for (const run of [...first.map((item) => ({ args: item.args, value: item.run.value, expected: item.expected })), ...rest]) {
          expect(tfSame(run.value!, run.expected), `${body} ${run.args.map(tfText)}`).toBe(true);
          expect(tfSame(run.expected, real(...run.args) as number), `${body} ${run.args.map(tfText)}`).toBe(true);
        }
      }
    }
    expect(ran).toBeGreaterThan(700);
  });
  it('with loops too, as many rounds as they take', () => {
    const next = dice(57);
    const one = <Item>(list: Item[]) => list[Math.floor(next() * list.length)];
    const leaf = () => one(['a', 'r', 'n', 'i', 'p.x', '1', '0.5', '99999']);
    const sum = (): string => (next() < 0.6 ? `(${leaf()} ${one(OPERATORS)} ${leaf()})` : leaf());
    const simple = (): string => one([() => `r = r ${one(['+', '*', '-'])} ${one(['a', 'i', 'r'])};`, () => `r = ${sum()};`, () => `r ${one(['+=', '-=', '*=', '|='])} ${one(['a', 'i', 'r', '99999', leaf()])};`, () => `if (${sum()} ${one(['<', '>='])} ${leaf()}) { r = ${sum()}; }`, () => `if (${sum()} > ${leaf()}) ${one(['break', 'continue'])};`, () => `if (r > ${leaf()}) return ${sum()};`])();
    const head = (name: string) => one([`for (let ${name} = ${one(['0', '1', 'a'])}; ${name} < ${one(['3', '5', 'n'])}; ${name}++)`, `for (let ${name} = ${one(['4', 'n'])}; ${name} >= 1; ${name} -= ${one(['1', '2'])})`]);
    let [ran, peeled, left, late] = [0, 0, 0, 0];
    for (let turn = 0; turn < 350; turn++) {
      const inner = next() < 0.3 ? `${head('j')} { r = ${sum()}; }` : simple();
      const body = `let r = ${one(['0', '1', 'a', 'a', '0.5'])}; ${head('i')} { ${simple()} ${inner} } return r;`;
      const calls = (count: number, from: string[]) => Array.from({ length: count }, () => `{ x: ${one(['1', '2', '0.5', "'b'"])} }, ${one(['0', '2', '3', '5'])}, ${one(from)}`);
      const [warm, rounds] = [calls(1 + Math.floor(next() * 3), ['1', '2', '3', '7']), [calls(2, ['5', '99999', '1073741823', '0.5']), calls(2, VALUES)]];
      for (const more of ['', '// smi 31']) {
        const result = analyzeTurbofan(several('p, n, a', body, warm, rounds, more));
        if (!result.ok) { expect(result.issue.message).toMatch(/写死的常数|最多|不能给它对象|不会运行|每条路都离开|超过|至少/); continue; }
        ran++;
        const { analysis } = result;
        peeled += analysis.compiles.filter((item) => item.peeled.length).length;
        left += analysis.calls.filter((run) => run.deopt).length;
        late += analysis.calls.filter((run) => run.deopt?.rounds).length;
        // eslint-disable-next-line no-new-func
        const real = new Function('p', 'n', 'a', body) as (...args: unknown[]) => TfValue;
        const plainly = (item: unknown) => (item && typeof item === 'object' ? Object.fromEntries((item as { fields: [string, TfValue][] }).fields) : item);
        for (const run of [...analysis.warm.map((item) => ({ args: item.args, value: item.run.value, expected: item.expected })), ...analysis.calls]) {
          const text = `${body} ${run.args.map(tfText)}`;
          expect(tfSame(run.value!, run.expected), text).toBe(true);
          expect(tfSame(run.expected, real(...run.args.map(plainly))), text).toBe(true);
        }
      }
    }
    expect(ran).toBeGreaterThan(200);
    expect([peeled > 150, left > 100, late > 5]).toEqual([true, true, true]);
  });
  it('with conditions and properties too, however often they are compiled', () => {
    const next = dice(21);
    const one = <Item>(list: Item[]) => list[Math.floor(next() * list.length)];
    const leaf = () => one(['a', 'r', 'p.x', 'p.y', 'q.x', '1', '0.5']);
    const sum = () => (next() < 0.6 ? `(${leaf()} ${one(OPERATORS)} ${leaf()})` : leaf());
    const test = (): string => (next() < 0.2 ? `!(${test()})` : next() < 0.25 ? `${sum()} < ${leaf()} ${one(['&&', '||'])} ${leaf()} >= ${leaf()}` : `${sum()} ${one(['<', '<=', '>', '>='])} ${leaf()}`);
    const inner = (): string => one([() => `r = ${sum()};`, () => `if (${test()}) r = ${sum()};`, () => `if (${test()}) { r = ${sum()}; } else { return ${sum()}; }`])();
    const objects = () => { const [x, y] = [one(VALUES.filter((item) => !/NaN|Inf|undef/.test(item))), one(['1', '2', '0.5'])]; return one([`{ x: ${x}, y: ${y} }`, `{ y: ${y}, x: ${one(['1', '7'])} }`, `{ x: ${one(['1', '3'])}, y: 2 }`]); };
    let [ran, compiled, left, broken] = [0, 0, 0, 0];
    for (let turn = 0; turn < 400; turn++) {
      const body = `let r = a; ${inner()} ${inner()} return ${sum()};`;
      const calls = (count: number, from: string[]) => Array.from({ length: count }, () => `${objects()}, ${objects()}, ${one(from)}`);
      const [warm, rounds] = [calls(1 + Math.floor(next() * 3), VALUES.slice(0, 9)), [calls(3, VALUES.slice(0, 9)), calls(3, VALUES), calls(2, VALUES)]];
      for (const more of ['', '// smi 31']) {
        const result = analyzeTurbofan(several('p, q, a', body, warm, rounds, more));
        if (!result.ok) { expect(result.issue.message).toMatch(/写死的常数|最多|不能给它对象/); continue; }
        ran++;
        const { analysis } = result;
        compiled += analysis.compiles.length;
        left += analysis.calls.filter((run) => run.deopt).length;
        broken += analysis.calls.filter((run) => run.broken).length;
        // eslint-disable-next-line no-new-func
        const real = new Function('p', 'q', 'a', body) as (...args: unknown[]) => TfValue;
        const plainly = (item: unknown) => (item && typeof item === 'object' ? Object.fromEntries((item as { fields: [string, TfValue][] }).fields) : item);
        for (const run of [...analysis.warm.map((item) => ({ args: item.args, value: item.run.value, expected: item.expected })), ...analysis.calls]) {
          const text = `${body} ${run.args.map(tfText)}`;
          expect(tfSame(run.value!, run.expected), text).toBe(true);
          expect(tfSame(run.expected, real(...run.args.map(plainly))), text).toBe(true);
        }
      }
    }
    expect(ran).toBeGreaterThan(250);
    expect(compiled).toBeGreaterThan(ran * 1.5);
    expect([left > 200, broken > 10]).toEqual([true, true]);
  });
  it('with writes too: the results, and what the objects hold afterwards', () => {
    const next = dice(58);
    const one = <Item>(list: Item[]) => list[Math.floor(next() * list.length)];
    const leaf = () => one(['a', 'r', 'p.x', 'p.y', 'q.x', '1', '0.5']);
    const sum = () => (next() < 0.6 ? `(${leaf()} ${one(OPERATORS)} ${leaf()})` : leaf());
    const place = () => one(['p.x', 'p.y', 'q.x', 'q.y', 'p.x']);
    const write = (): string => one([() => `${place()} = ${sum()};`, () => `${place()} ${one(['+=', '-=', '*=', '|='])} ${leaf()};`, () => `${place()}${one(['++', '--'])};`, () => `${place()} = ${sum()} ${one(['<', '>='])} ${leaf()};`, () => `${place()} = ${sum()} > ${leaf()} ? ${leaf()} : ${sum()};`])();
    const inner = (name: string): string => one([write, write, () => `r = ${sum()};`, () => `if (${sum()} < ${leaf()}) { ${write()} } else { r = ${sum()}; }`, () => `for (let ${name} = 0; ${name} < ${one(['2', '3'])}; ${name}++) { ${write()} r = ${sum()}; }`])();
    let [ran, left, lazy, broken] = [0, 0, 0, 0];
    for (let turn = 0; turn < 400; turn++) {
      const body = `let r = a; ${['i', 'j', 'k'].map(inner).join(' ')} return ${sum()};`;
      const fresh = (given: string[]) => { const list = given.filter((item) => !/NaN|Inf|undef/.test(item)); return one([`{ x: ${one(list)}, y: ${one(['1', '2', '0.5'])} }`, `{ y: ${one(['1', "'c'"])}, x: ${one(list)} }`, 'o', 'o']); };
      const calls = (count: number, from: string[]) => Array.from({ length: count }, () => `${fresh(from)}, ${fresh(from)}, ${one(from)}`);
      const setup = `const o = { x: ${one(['1', '0.5', "'b'"])}, y: ${one(['1', 'null'])} };`;
      // Often q has had too many hidden classes, so a builtin does the writing and p may change behind the back of the code.
      const crowd = next() < 0.4 ? ['k', 'l', 'm', 's', 't'].map((name) => `o, { x: 1, y: 1, ${name}: 0 }, 1`) : [];
      const [warm, rounds] = [[...crowd, ...calls(crowd.length ? 1 : 1 + Math.floor(next() * 3), VALUES.slice(0, 9))], [[...crowd.slice(3), ...calls(3, VALUES.slice(0, 9))], calls(2, VALUES)]];
      for (const more of ['', '// smi 31']) {
        const result = analyzeTurbofan(`${more}\n${setup}\n${several('p, q, a', body, warm, rounds)}`);
        if (!result.ok) { expect(result.issue.message).toMatch(/写死的常数|最多|不能给它对象|超过/); continue; }
        ran++;
        const { analysis } = result;
        left += analysis.calls.filter((run) => run.deopt).length;
        lazy += analysis.calls.filter((run) => run.deopt?.change).length;
        broken += analysis.calls.filter((run) => run.broken).length;
        // The same calls in the same order, since `o` lives on.
        // eslint-disable-next-line no-new-func
        const real = new Function(`${setup}\nfunction f(p, q, a) { ${body} }\nreturn [${[...warm, ...rounds.flat()].map((args) => `((...list) => [f(...list), list.slice(0, 2)])(${args})`).map((call) => `structuredClone(${call})`).join(', ')}];`)() as [TfValue, Record<string, TfValue>[]][];
        [...analysis.warm.map(({ run, made }) => ({ value: run.value!, made })), ...analysis.calls.map(({ value, made }) => ({ value: value!, made }))].forEach(({ value, made }, index) => {
          expect(tfSame(value, real[index][0]), `${setup} ${body} ${index}`).toBe(true);
          made.forEach((item, place) => expect(Object.fromEntries(item.left!.fields.map(([name, held]) => [name, held.value])), `${setup} ${body} ${index}`).toEqual(real[index][1][place]));
        });
      }
    }
    expect(ran).toBeGreaterThan(250);
    expect([left > 100, lazy > 0, broken > 10]).toEqual([true, true, true]);
  });
  it('with new properties too: the results, and what the objects hold afterwards, in which order', () => {
    const next = dice(94);
    const one = <Item>(list: Item[]) => list[Math.floor(next() * list.length)];
    const place = () => `${one(['p', 'p', 'q'])}.${one(['x', 'y', 'z', 'w', 'v'])}`;
    const leaf = () => one(['a', 'r', place(), place(), '1', '0.5']);
    const sum = () => (next() < 0.5 ? `(${leaf()} ${one(OPERATORS)} ${leaf()})` : leaf());
    const write = (): string => one([() => `${place()} = ${sum()};`, () => `${place()} = ${sum()};`, () => `${place()} += ${leaf()};`, () => `${place()}++;`])();
    const inner = (name: string): string => one([write, write, write, () => `if (${sum()} < ${leaf()}) { ${write()} } else { ${write()} }`, () => `for (let ${name} = 0; ${name} < 2; ${name}++) { ${write()} }`])();
    let [ran, added, arrays, left] = [0, 0, 0, 0];
    for (let turn = 0; turn < 400; turn++) {
      const body = `let r = a; ${[write(), ...['i', 'j'].map(inner), write()].join(' ')} return ${sum()};`;
      const list = VALUES.slice(0, 9);
      const fresh = () => one(['{}', '{}', `{ x: ${one(list)} }`, `{ y: ${one(["'c'", '1'])}, x: ${one(list)} }`, 'o']);
      const calls = (count: number) => Array.from({ length: count }, () => `${fresh()}, ${fresh()}, ${one(list)}`);
      const setup = `const o = ${one(['{}', '{ x: 1 }', "{ z: 'b', w: 0.5 }"])};`;
      const [warm, rounds] = [calls(2 + Math.floor(next() * 3)), [calls(3), calls(2)]];
      for (const more of ['', '// smi 31']) {
        const result = analyzeTurbofan(`${more}\n${setup}\n${several('p, q, a', body, warm, rounds)}`);
        if (!result.ok) { expect(result.issue.message).toMatch(/写死的常数|最多|不能给它对象|超过/); continue; }
        ran++;
        const { analysis } = result;
        const ways = analysis.compiles.flatMap(({ reads }) => reads.flatMap((item) => item.ways));
        added += ways.some((way) => way.next) ? 1 : 0;
        arrays += ways.some((way) => way.next && way.apart) ? 1 : 0;
        left += analysis.calls.filter((run) => run.deopt).length;
        // eslint-disable-next-line no-new-func
        const real = new Function(`${setup}\nfunction f(p, q, a) { ${body} }\nreturn [${[...warm, ...rounds.flat()].map((args) => `((...list) => [f(...list), list.slice(0, 2).map((item) => Object.entries(item))])(${args})`).join(', ')}];`)() as [TfValue, [string, TfValue][][]][];
        [...analysis.warm.map(({ run, made }) => ({ value: run.value!, made })), ...analysis.calls.map(({ value, made }) => ({ value: value!, made }))].forEach(({ value, made }, index) => {
          expect(tfSame(value, real[index][0]), `${setup} ${body} ${index}`).toBe(true);
          expect(made.map((item) => item.left!.fields.map(([name, held]) => [name, held.value])), `${setup} ${body} ${index}`).toEqual(real[index][1]);
        });
      }
    }
    expect(ran).toBeGreaterThan(250);
    expect([added > 150, arrays > 40, left > 100]).toEqual([true, true, true]);
  });
  it('and every builtin alone', () => {
    const all: [string, TfOperator][] = [...OPERATORS, '<', '<=', '>', '>=', '===', '!=='].map((item) => [`a ${item} b`, item as TfOperator]);
    for (const [text, operator] of [...all, ['-a', 'neg'] as [string, TfOperator]]) for (const smi of ['', '// smi 31']) for (let start = 0; start < VALUES.length; start += 8) {
      const right = VALUES[(start * 7) % VALUES.length];
      const later = VALUES.slice(start, start + 8).map((left) => `${left}, ${right}`);
      // Numbers and strings have been seen, so the optimized code calls the builtin as well.
      const { calls } = read(program('a, b', `return ${text};`, ["1, 2", "'a', 'b'", "'a', null"], later, smi));
      for (const run of calls) {
        expect(run.optimized && !run.deopt).toBe(true);
        expect(tfSame(run.value!, tfOperate(operator, run.args[0] as TfValue, run.args[1] as TfValue)), `${text} ${run.args.map(tfText)}`).toBe(true);
      }
    }
  });
});

describe('loops', () => {
  it('draws the way back as a second way into the head of the loop', () => {
    const [built] = graphsOf(read(preset('tf-loop')), 'build');
    const head = built.blocks.find((block) => block.loop)!;
    expect(head.from).toHaveLength(2);
    const back = built.blocks.find((block) => block.id === head.from[1].block)!;
    expect(back.end).toEqual({ kind: 'goto', to: head.id });
    const phis = [...built.nodes.values()].filter((node) => node.op === 'Phi');
    expect(phis.map((phi) => phi.block)).toEqual([head.id, head.id]);
    // The value of the next round is computed from the Phi itself.
    for (const phi of phis) expect(built.nodes.get(phi.inputs[1])!.inputs).toContain(phi.id);
    // V8 looks at the end of each round whether it has to stop.
    expect(built.nodes.get(back.order.at(-1)!)!.op).toBe('JSStackCheck');
  });
  it('finds the range of a variable from start, step and condition', () => {
    const range = (head: string, n = '4', kind: 'typed' | 'peeled' = 'typed') => {
      const analysis = read(several('n, a', `let r = 0; ${head} { r = a - i; } return r;`, [`${n}, 1`], [[`${n}, 1`]]));
      const frame = analysis.frames.find((item) => item.kind === 'typed')!;
      return 'counters' in frame && kind === 'typed' ? frame.counters.map(([phi]) => tfTypeText(frame.graph.nodes.get(phi)!.type!)) : [];
    };
    expect(range('for (let i = 0; i < 8; i++)')).toEqual(['0 到 8 的整数']);
    expect(range('for (let i = 0; i <= 8; i += 2)')).toEqual(['0 到 10 的整数']);
    expect(range('for (let i = 9; i > 0; i -= 3)')).toEqual(['-2 到 9 的整数']);
    expect(range('for (let i = 0; i < n; i++)')).toEqual(['不小于 0 的整数']);
    expect(range('for (let i = 5; i >= n; i--)')).toEqual(['不大于 5 的整数']);
    expect(range('for (let i = n; i > 0; i--)')).toEqual([]);
  });
  it('checks the counter only where its range is open', () => {
    const sums = (limit: string) => labels(graphOf(read(several('n, a', `let r = 0; for (let i = 0; i < ${limit}; i++) { r = a | i; } return r;`, ['4, 1', '3, 2'], [['4, 1']])), 'lowered')).filter((name) => /Int32Add/.test(name));
    expect(sums('8')).toEqual(['Int32Add', 'Int32Add']);
    // One round further than any number in the condition: the sum can still overflow.
    expect(sums('n')).toContain('CheckedInt32Add');
  });
  it('checks and reads once in front of the loop what stays the same in every round', () => {
    const analysis = read(preset('tf-loop-peel'));
    const [typed, peeled] = [graphsOf(analysis, 'typed')[0], graphsOf(analysis, 'peeled')[0]];
    const inLoop = (graph: TfGraph, op: string) => {
      const from = graph.blocks.findIndex((block) => block.loop);
      return graph.blocks.slice(from).some((block) => block.order.some((id) => graph.nodes.get(id)?.op === op));
    };
    expect([inLoop(typed, 'CheckMaps'), inLoop(typed, 'LoadField')]).toEqual([true, true]);
    expect([inLoop(peeled, 'CheckMaps'), inLoop(peeled, 'LoadField')]).toEqual([false, false]);
    expect(labels(peeled).filter((name) => /^(CheckMaps|LoadField)/.test(name))).toEqual(['CheckMaps[M1]', 'LoadField[price]']);
    expect(said(analysis, 'peeled')).toContain('第一轮已经做过、以后每一轮都一样的 2 个节点');
    // A call in the loop could change the object, so every round looks again.
    const calling = read(several('p, n, s', "let r = ''; for (let i = 0; i < n; i++) { r = s + p.x; } return r;", ["{ x: 1 }, 2, 1", "{ x: 1 }, 2, 'a'"], [['{ x: 1 }, 2, 1']]));
    expect(inLoop(graphsOf(calling, 'peeled')[0], 'CheckMaps')).toBe(true);
  });
  it('says why a loop keeps its first round', () => {
    expect(said(read(preset('tf-loop-nested')), 'peeled')).toMatch(/把 B\d+ 那个循环的第一轮.*里面还有循环：V8 只剥最里层的/);
    const unseen = read(several('n, a', 'let r = 0; for (let i = 0; i < n; i++) { if (i > 100) r = r * a; } return r;', ['3, 1'], [['3, 1']]));
    expect(said(unseen, 'peeled')).toContain('从来没有执行过的代码（Deoptimize）');
    expect(unseen.compiles[0].peeled).toEqual([]);
  });
  it('goes on in the round in which a check failed', () => {
    const [, late] = read(preset('tf-loop-range')).calls;
    expect(late.deopt).toEqual({ reason: 'overflow', site: 1, resume: 0, rounds: 7, from: [], path: [] });
    expect(late.interpreted!.seen.filter((item) => item.site === 1)).toHaveLength(1);
    expect(late.interpreted!.rounds).toBe(8);
    // What the Phis took over in each round.
    const [first] = read(preset('tf-loop-range')).calls;
    const values = first.optimized!.run.turns.map((turn) => [...turn.values.values()]);
    expect(values).toEqual(Array.from({ length: 8 }, (_, index) => [index + 1, 5 ** (index + 1)]));
  });
  it('places a value where its round computes it', () => {
    for (const id of ['tf-loop', 'tf-loop-nested', 'tf-loop-gcd']) for (const graph of [...graphsOf(read(preset(id)), 'build'), ...graphsOf(read(preset(id)), 'lowered')]) {
      const placed = tfSchedule(graph);
      expect(new Set(placed.flatMap((item) => item.nodes.map((node) => node.id))).size).toBe(placed.reduce((sum, item) => sum + item.nodes.length, 0));
    }
  });
  it('knows while, break, continue and the short forms of assignment', () => {
    const value = (body: string) => { const [call] = read(several('n, a', body, ['5, 2', '4, 3'], [['5, 2']])).calls; return tfText(call.value!); };
    expect(value('let r = 0; while (n > 0) { n--; if (n > 3) continue; if (r > 4) break; r += a; } return r;')).toBe('6');
    expect(value('let r = 1; for (let i = 0; i < n; ++i) r <<= 1; return r - a;')).toBe('30');
    expect(value('let r = 0; for (;;) { r++; if (r >= n) return r * a; }')).toBe('10');
    expect(value('let r = a; let i = 9; while (i > 5) { i -= 2; r *= i; r ^= 1; } return r;')).toBe('74');
  });
  it('explains what a loop may look like', () => {
    const body = (text: string, args = '3, 2') => issue(several('n, a', text, [args], [[args]]));
    expect(body('let r = 0; do { r++; } while (r < n); return r;')).toContain('不支持 do … while');
    expect(body('if (n < a) break; return n + a;')).toContain('break 只能写在循环里');
    expect(body('while (n < a) { return n; } return a;')).toContain('不会有第二轮');
    expect(body('for (;;) { if (n < a) return a; n--; } return a;')).toContain('只会用 return 结束');
    expect(body('while (n > a) { n--; continue; n--; } return a;')).toContain('continue 后面的代码不会运行');
    expect(body(`let r = 0; ${Array.from({ length: TF_LIMITS.loops + 1 }, () => 'while (r < n) r++; ').join('')}return r;`)).toContain(`最多 ${TF_LIMITS.loops} 个循环`);
    expect(body('let r = 0; while (r < n) { r = r + a; } return r;', '3, 0')).toContain(`超过 ${TF_LIMITS.steps} 步`);
    expect(body('let r = 0; while (r < n) { r = r + a; } return r;', '100000, 1')).toContain('转得太多，或者停不下来');
  });
  it('notices a builtin that keeps a loop going', () => {
    const analysis = read(`function f(n) { let i = 0; while (i < n) { i = i + 1; } return i; }
builtin LessThan(left, right) { return ChangeBitToTagged(TaggedIsSmi(left)); }
f(2);\n%OptimizeFunctionOnNextCall(f);\nf(3);`);
    expect(analysis.warm[0].run.crash?.reason).toContain('循环停不下来');
    expect(said(analysis, 'feedback')).toContain('有一个内置函数算错了');
  });
});

const later = (analysis: TfAnalysis) => analysis.calls.map((run) => `${tfText(run.value!)} | ${run.broken ? 'thrown away' : run.optimized && !run.deopt ? 'opt' : 'int'}${run.deopt ? ` | ${run.deopt.reason}` : ''}`);
const generic = (analysis: TfAnalysis, round = 0) => { const frame = analysis.frames.find((item) => item.kind === 'lowered' && item.round === round)!; return frame.kind === 'lowered' ? frame.graph : undefined!; };
const decisions = (analysis: TfAnalysis, round = 0) => { const frame = analysis.frames.find((item) => item.kind === 'inline' && item.round === round); return frame?.kind === 'inline' ? frame.decisions.map(({ what, callee, asked }) => `${what} ${callee}${asked ? ' asked' : ''}`) : []; };
/** An object with the objects in it; ^1 stands for the object around it, ^2 for the one around that. */
const whole = (value: TfValue | TfThing, around: TfThing[] = []): string => {
  if (!tfIsThing(value)) return tfText(value);
  if (around.includes(value)) return `^${around.length - around.indexOf(value)}`;
  const inside = value.fields.map(([name, field]) => `${name}: ${whole(field.value, [...around, value])}`).join(', ');
  return `${value.of ? `${value.of} ` : ''}${inside ? `{ ${inside} }` : '{}'}`;
};
const spot = (analysis: TfAnalysis, site: number) => { const from = analysis.helpers.find((item) => site >= item.first && site < item.last); return from ? `${from.name} ${site - from.first}` : String(site - analysis.fn.first); };
/** Values, objects, places where the compiled code is left and the lowered graphs, as V8 has them. */
function agree(cases: readonly (readonly [string, string[], string[], string[], string[], string[][]])[]) {
  for (const [code, warm, after, small, objects, nodes] of cases) {
    const analysis = read(code);
    expect(analysis.warm.map(({ run }) => tfText(run.value!)), code).toEqual(warm);
    expect(analysis.calls.map((run) => `${tfText(run.value!)} | ${run.optimized && !run.deopt ? 'opt' : 'int'}${run.deopt ? ` | ${run.deopt.reason} @${[...run.deopt.path.map((site) => spot(analysis, site)), spot(analysis, run.deopt.resume) + (run.deopt.looks ? 'l' : '')].join('>')}` : ''}${run.broken || run.deopt?.change ? ' | broken' : ''}`), code).toEqual(after);
    expect([...analysis.warm, ...analysis.calls].map(({ made }) => made.map((item) => whole(item.left!)).join(' ')), code).toEqual(objects);
    expect(analysis.compiles.map((_, round) => tfSequence(generic(analysis, round)).filter(({ op }) => !/Constant$|^(Parameter|Deoptimize)$/.test(op)).map(stored).sort()), code).toEqual(nodes);
    const other = read(`// smi 31\n${code}`);
    expect(other.calls.map((run) => `${tfText(run.value!)} | ${run.optimized && !run.deopt ? 'opt' : 'int'}`), code).toEqual(small);
  }
}
describe('objects in objects, and methods', () => {
  const [optimize, circle, square] = ['%OptimizeFunctionOnNextCall(f);', 'class C { constructor(r) { this.r = r; } area() { return this.r * this.r * 3; } name() { return 1; } }', 'class S { constructor(a) { this.a = a; } area() { return this.a * this.a; } }'];

  const half = Math.ceil(methodCases.length / 2);
  it.each([['the first half', methodCases.slice(0, half)], ['the second half', methodCases.slice(half)]] as const)('agrees with Node 22 and Chromium on random programs: %s', (_, cases) => { agree(cases); });
  it('shows in the presets what their questions ask about', () => {
    const told = (id: string) => later(read(preset(id)));
    const typed = read(preset('tf-nested')).frames.find((frame) => frame.kind === 'typed')!;
    expect(typed.kind === 'typed' ? typed.merged.filter(({ gone }) => gone.op === 'CheckMaps').map(({ gone, told }) => `${gone.maps} ${told ?? 'again'}`) : []).toEqual(['M1 true', 'M2 again']);
    expect(typed.message).toContain('有 1 处不用查隐藏类');
    expect(told('tf-nested')).toEqual(['14 | opt', '14 | thrown away', '21 | opt']);
    expect(told('tf-target')).toEqual(['6 | opt', '4 | int | wrong call target', '4 | opt']);
    expect(told('tf-patch')).toEqual(['8 | opt', '6 | thrown away', '10 | int', '6 | opt', '4 | opt']);
    // The list needs a check in every round, the method call in a loop none.
    const inside = (id: string) => {
      const graph = generic(read(preset(id)));
      const head = graph.blocks.find(({ from }) => from.length === 2 && graph.blocks.find((block) => block.id === from[1].block)!.from.some((edge) => edge.block !== from[0].block))!;
      return graph.blocks.filter((block) => block === head || block.id === head.from[1].block).flatMap((block) => block.order.map((node) => tfLabel(graph.nodes.get(node)!)));
    };
    expect(inside('tf-list').filter((label) => /Maps/.test(label))).toEqual(['CheckMaps[M1]']);
    expect(inside('tf-method-loop').filter((label) => /Maps|JSCall/.test(label))).toEqual([]);
    expect(tfSequence(generic(read(preset('tf-push')))).filter(({ op }) => op === 'StoreField').map(({ value, barrier }) => `${value} ${barrier}`)).toEqual(['next pointer', 'top pointer', 'size none']);
    for (const id of ['tf-method', 'tf-classes']) expect(labels(generic(read(preset(id)))).filter((label) => /JSCall|JSLoadNamed|properties/.test(label)), id).toEqual([]);
  });
  it('checks the outer object only, as long as the inner ones are of one kind', () => {
    const analysis = read(`function f(p) { return p.q.x + 1; }\nf({ q: { x: 1 } });\nf({ q: { x: 2 } });\n${optimize}\nf({ q: { x: 3 } });\nf({ q: { y: 0, x: 4 } });\n${optimize}\nf({ q: { x: 5 } });\nf({ q: { y: 0, x: 6 } });`);
    expect(later(analysis)).toEqual(['4 | opt', '5 | thrown away', '6 | opt', '7 | opt']);
    const checks = (round: number) => labels(generic(analysis, round)).filter((label) => /^C(heck|ompare)Maps/.test(label));
    expect([checks(0), checks(1)]).toEqual([['CheckMaps[M2]'], ['CheckMaps[M2]', 'CompareMaps[M1]', 'CheckMaps[M3]']]);
    expect(analysis.compiles[0].maps.find((map) => map.id === 'M2')!.kinds).toEqual(['M1']);
    expect(analysis.compiles[1].maps.find((map) => map.id === 'M2')!.kinds).toEqual([undefined]);
  });
  it('walks along a list, and hangs objects into others', () => {
    const list = (values: number[]): string => (values.length ? `{ v: ${values[0]}, next: ${list(values.slice(1))} }` : 'null');
    const walk = read(`function f(p) { let s = 0; let at = p; while (at !== null) { s += at.v; at = at.next; } return s; }\nf(${list([1, 2])});\nf(${list([4])});\n${optimize}\nf(${list([1, 2, 3, 4])});`);
    expect(later(walk)).toEqual(['10 | opt']);
    const push = read(`const s = { top: null, size: 0 };\nfunction f(p, node) { node.next = p.top; p.top = node; p.size++; return p.size; }\nf(s, { v: 1, next: null });\nf(s, { v: 2, next: null });\n${optimize}\nf(s, { v: 3, next: null });`);
    expect(later(push)).toEqual(['3 | opt']);
    expect([...generic(push).nodes.values()].filter((node) => node.op === 'StoreField').map((node) => node.barrier)).toEqual(['pointer', 'pointer', 'none']);
    const depth = (thing: TfThing): number => { const next = thing.fields.find(([name]) => name === 'top' || name === 'next')![1].value; return typeof next === 'object' && next ? 1 + depth(next) : 0; };
    expect(depth(push.calls[0].made[0].left!)).toBe(3);
  });
  it('knows an object that two names stand for', () => {
    expect(later(read(`const o = { x: 1 };\nfunction f(p, q) { if (p === q) return 1; return p.x + q.x; }\nf(o, { x: 1 });\nf(o, o);\n${optimize}\nf(o, o);\nf(o, { x: 5 });`))).toEqual(['1 | opt', '6 | opt']);
  });
  it('takes a method that was never replaced for constant', () => {
    const analysis = read(`${circle}\nfunction f(p, n) { return p.area() * n; }\nf(new C(2), 1);\nf(new C(3), 1);\n${optimize}\nf(new C(4), 1);\nf(new C(0.5), 1);`);
    expect(later(analysis)).toEqual(['48 | opt', '0.75 | int | wrong map']);
    expect(decisions(analysis)).toEqual(['inlined C.area']);
    expect(labels(generic(analysis)).filter((label) => /Maps|LoadField|ReferenceEqual|Call/.test(label))).toEqual(['CheckMaps[M1]', 'LoadField[r]']);
  });
  it('throws the code away when any method of the class is replaced for the first time', () => {
    const analysis = read(`${circle}\nfunction f(p) { return p.area() + 1; }\nf(new C(2));\n${optimize}\nf(new C(2));\nC.prototype.name = function () { return 2; };\nf(new C(2));\n${optimize}\nf(new C(2));\nC.prototype.name = function () { return 3; };\nf(new C(2));\nC.prototype.area = function () { return 0; };\nf(new C(2));`);
    expect(later(analysis)).toEqual(['13 | opt', '13 | thrown away', '13 | opt', '13 | opt', '1 | thrown away']);
    const messages = analysis.frames.filter((frame) => frame.kind === 'call').map((frame) => frame.message);
    expect(messages[1]).toContain('这段代码没有用到 name');
    expect(messages[4]).toContain('C.prototype 的方法都没有换过。这一点不成立了');
  });
  it('compares the function before the call once a method has been replaced', () => {
    const analysis = read(`${circle}\nC.prototype.area = function () { return this.r; };\nfunction f(p) { return p.area() + 1; }\nf(new C(2));\nf(new C(3));\n${optimize}\nf(new C(4));\nC.prototype.area = function () { return this.r + this.r; };\nf(new C(4));\n${optimize}\nf(new C(4));\nC.prototype.area = function () { return 7; };\nf(new C(4));`);
    expect(later(analysis)).toEqual(['5 | opt', '9 | int | wrong call target', '9 | opt', '8 | opt']);
    expect([decisions(analysis), decisions(analysis, 1)]).toEqual([['inlined C.area#2 asked'], ['many area']]);
    expect(labels(generic(analysis)).filter((label) => /CheckIf|LoadField/.test(label))).toEqual(['LoadField[JSObject.properties]', 'LoadField[area]', 'CheckIf[WrongCallTarget]', 'LoadField[r]']);
  });
  it('leads each class straight to its own method', () => {
    const analysis = read(`${circle}\n${square}\nfunction f(p) { return p.area() + 1; }\nf(new C(2));\nf(new S(3));\n${optimize}\nf(new C(4));\nf(new S(4));`);
    expect(later(analysis)).toEqual(['49 | opt', '17 | opt']);
    expect(decisions(analysis)).toEqual(['inlined C.area', 'inlined S.area']);
    expect(labels(generic(analysis)).filter((label) => /Maps|ReferenceEqual/.test(label))).toEqual(['CompareMaps[M1]', 'CheckMaps[M2]']);
  });
  it('goes on behind a method that has already changed its object', () => {
    // One of the methods does nothing: the way from its class ends where the two meet.
    const code = `class C { constructor(x) { this.x = x; } g() { } }\nclass D { constructor(x) { this.x = x; } g() { this.x = this.x + 1; } }\nfunction f(p, a) { p.g(); return a + a; }\nf(new C(1), 1);\nf(new D(1), 2);\n${optimize}\nf(new C(1), 3);\nf(new D(1), 2147483647);`;
    const { calls } = read(code);
    expect(later(read(code))).toEqual(['6 | opt', '4294967294 | int | overflow']);
    expect([calls[1].made[0].left!.fields[0][1].value, calls[1].deopt!.path]).toEqual([2, []]);
  });
  it('returns undefined from a function without a return', () => {
    expect(later(read(`function g(p) { p.x++; }\nfunction f(p) { return g(p) === undefined; }\nf({ x: 1 });\n${optimize}\nf({ x: 2 });`))).toEqual(['true | opt']);
    expect(later(read(`function f(a, b) { if (a < b) return; return a; }\nf(1, 2);\nf(3, 2);\n${optimize}\nf(1, 2);`))).toEqual(['undefined | opt']);
  });
  it('says what a class may look like', () => {
    const text = (classes: string, body = 'return p.r + 1;', call = 'f(new C(1));') => issue(`${classes}\nfunction f(p) { ${body} }\n${call}\n${optimize}\n${call}`);
    expect(text(circle)).toBe('');
    expect(text(`${circle}\nclass B extends C { }`)).toContain('不支持 extends');
    expect(text('class C { get r() { return 1; } }')).toContain('只能写构造函数和普通的方法');
    expect(text('class C { static r() { return 1; } }')).toContain('只能写构造函数和普通的方法');
    expect(text(circle, 'return p.area + 1;')).toContain('只能直接调用');
    expect(text(circle, 'return p.edge() + 1;')).toContain('没有叫 edge 的方法');
    expect(text(circle, 'return this.r + 1;')).toContain('this 只能写在方法里');
    expect(text(circle, 'return p.r + 1;', 'f(new B(1));')).toContain('没有叫 B 的类');
    expect(text(`${circle}\nC.prototype.edge = function () { return 1; };`)).toContain('类 C 没有方法 edge');
    expect(text(`${circle}\n%PrepareFunctionForOptimization(C.prototype.area);`)).toBe('');
    expect(text(`${circle}\n%PrepareFunctionForOptimization(C.prototype.edge);`)).toContain('类 C 没有方法 edge');
    expect(text(`${circle}\n${'C.prototype.area = function () { return 1; };\n'.repeat(TF_LIMITS.patches + 1)}`)).toContain(`最多换 ${TF_LIMITS.patches} 次方法`);
  });
});

describe('objects made inside the function', () => {
  const vec = 'class V { constructor(x, y) { this.x = x; this.y = y; } plus(o) { return new V(this.x + o.x, this.y + o.y); } sum() { return this.x + this.y; } }';
  const optimize = '%OptimizeFunctionOnNextCall(f);';
  const make = (body: string, warm: string[], after: string[], params = 'a') => read(program(params, body, warm, after, vec));
  const fates = (analysis: TfAnalysis, round = 0) => { const frame = analysis.frames.find((item) => item.kind === 'escaped' && item.round === round); return frame?.kind === 'escaped' ? frame.fates.map(({ why }) => why ?? 'gone') : undefined; };
  const rebuilt = (analysis: TfAnalysis) => analysis.calls.map((run) => run.interpreted?.rebuilt?.map(({ thing }) => whole(thing)));
  const half = Math.ceil(freshCases.length / 2);
  it.each([['the first half', freshCases.slice(0, half)], ['the second half', freshCases.slice(half)]] as const)('agrees with Node 22 and Chromium on random programs: %s', (_, cases) => { agree(cases); });
  it('shows in the presets what their questions ask about', () => {
    const [temp, loop, chain, either, keep] = ['tf-temp', 'tf-temp-loop', 'tf-chain', 'tf-either', 'tf-keep'].map((id) => read(preset(id)));
    expect(fates(temp)).toEqual(['gone']);
    expect(rebuilt(temp)).toEqual([undefined, ['Vec { x: 100000, y: 1 }']]);
    // Nothing but the two checks of the constructor is left of the object, and without it the code is not shorter.
    const plain = read(program('a, b', 'return a * a + b * b;', ['1, 2', '3, 4'], ['5, 6']));
    const escaped = temp.frames.find((frame) => frame.kind === 'escaped')!;
    expect(escaped.kind === 'escaped' && labels(escaped.graph)).toEqual(['CheckSmi', 'CheckSmi', ...labels(graphOf(plain, 'typed'))]);
    expect([temp.calls[0].count.nodes, plain.calls[0].count.nodes]).toEqual([18, 18]);
    expect([loop.calls[0].count.allocations, loop.calls[0].plain.allocations]).toEqual([0, 10]);
    expect([fates(chain), chain.calls[0].count.allocations]).toEqual([['this', 'gone', 'gone'], 1]);
    expect([fates(either), either.calls[0].count.nodes]).toEqual([['phi', 'phi'], 26]);
    const once = read(preset('tf-either').replace('const r = a < b ? new Range(a, b) : new Range(b, a);', 'const less = a < b;\n  const r = new Range(less ? a : b, less ? b : a);'));
    expect([fates(once), once.calls[0].count.nodes]).toEqual([['gone'], 21]);
    // Until the rare path has run, the object is not made; from then on it is, in every call.
    expect([fates(keep), fates(keep, 1)]).toEqual([['gone'], ['stored']]);
    expect(later(keep)).toEqual(['12 | opt', '800 | int | Insufficient type feedback for generic named access', '12 | opt']);
    expect(rebuilt(keep)[1]).toEqual(['Order { price: 4, count: 200 }']);
    expect(whole(keep.calls[1].made[0].left!)).toBe('{ last: Order { price: 4, count: 200 } }');
    expect([keep.calls[0].count.allocations, keep.calls[2].count.allocations]).toEqual([0, 1]);
  });
  it('knows who can see an object', () => {
    expect(fates(make('o.x = new V(a, 1); return a;', ['{ x: null }, 1'], ['{ x: null }, 2'], 'o, a'))).toEqual(['stored']);
    expect(fates(read(`${vec}\nfunction f(a) { const p = new V(a, 1); return p.sum() + 1; }\nf(1);\nV.prototype.sum = function () { return this.y; };\nf(1);\n${optimize}\nf(2);`))).toEqual(['call']);
    expect(fates(make('let p = new V(0, 0); for (let i = 0; i < a; i++) p = new V(p.x + i, 1); return p.x;', ['3', '4'], ['5']))).toEqual(['phi', 'phi', 'phi']);
    // Comparing a new object with an older one needs no object at all.
    const other = make('const q = new V(a, 1); if (p === q) return 1; return q.x;', ['new V(1, 2), 3'], ['new V(1, 2), 4'], 'p, a');
    expect([fates(other), later(other)]).toEqual([['gone'], ['4 | opt']]);
  });
  it('selects with a Phi what a property holds after two paths', () => {
    const analysis = make('const p = new V(a, 1); if (a > 5) p.y = 2; return p.y;', ['1', '6'], ['2', '7']);
    const frame = analysis.frames.find((item) => item.kind === 'escaped')!;
    expect(frame.kind === 'escaped' && [frame.chosen.length, frame.fates.map(({ why }) => why)]).toEqual([1, [undefined]]);
    expect(frame.message).toContain('用 Phi 来选');
    expect(later(analysis)).toEqual(['1 | opt', '2 | opt']);
  });
  it('rebuilds objects inside objects, with what they hold at that moment', () => {
    const nested = make('const p = new V(new V(a, 2), 3); return p.x.x + p.x.y * p.y;', ['1', '2'], ['3', '2147483647']);
    expect([fates(nested), later(nested)]).toEqual([['gone', 'gone'], ['9 | opt', '2147483653 | int | overflow']]);
    expect(rebuilt(nested)[1]).toEqual(['V { x: 2147483647, y: 2 }', 'V { x: V { x: 2147483647, y: 2 }, y: 3 }']);
    // Halfway through the constructor only the first property is there.
    const early = make('const p = new V(a, a + a); return p.x + p.y;', ['1', '2'], ["'a'"]);
    expect(rebuilt(early)).toEqual([undefined]);
    const between = make('const p = new V(1, a); return p.x + p.y;', ['1', '2'], ["'a'"]);
    expect(rebuilt(between)[0]).toEqual(['V { x: 1 }']);
    expect(between.calls[0].deopt!.path).toHaveLength(1);
  });
  it('writes down for every check what would have to be made', () => {
    const frame = read(preset('tf-temp')).frames.find((item) => item.kind === 'escaped')!;
    expect(frame.kind === 'escaped' ? frame.revivals.map(({ objects }) => objects.map(({ of, maps, fields }) => `${of} ${maps} ${fields.map(([name, value]) => `${name} ${frame.graph.nodes.get(value!)!.op}`).join(', ')}`)) : []).toEqual([['Vec M1 '], ['Vec M2 x CheckSmi'], ['Vec M3 x CheckSmi, y CheckSmi']]);
  });
  it('does not peel a loop in which the class name may still be missing', () => {
    const analysis = make('let s = 0; for (let i = 0; i < n; i++) { s += p.plus(p).x; } return s;', ['new V(1, 2), 3', 'new V(1, 2), 4'], ['new V(3, 2), 5'], 'p, n');
    expect(decisions(analysis)).toEqual(['inlined V.plus', 'inlined V asked']);
    expect(analysis.frames.some(({ message }) => message.includes('V8 不剥这样的循环') && message.includes('ThrowReferenceErrorIfHole'))).toBe(true);
    expect([fates(analysis), later(analysis)]).toEqual([['gone'], ['30 | opt']]);
  });
  it('knows that a new object holds undefined already', () => {
    const stores = (more: string) => labels(graphOf(make(`const p = new V(undefined, a); ${more} o.x = p; return a;`, ['{ x: 0 }, 1', '{ x: 0 }, 2'], ['{ x: 0 }, 3'], 'o, a'), 'typed')).filter((label) => label === 'StoreField[x]').length;
    // As long as nobody has ever changed x, it counts as constant, and V8 writes it once more.
    expect([stores(''), stores('p.x = undefined; p.x = a;')]).toEqual([2, 2]);
  });
  it('leaves the constructor alone when inlining is off', () => {
    const analysis = read(`// inlining off\n${vec}\nfunction f(a) { const p = new V(a, 1); return p.x + 1; }\nf(1);\nf(2);\n${optimize}\nf(3);`);
    expect([fates(analysis), decisions(analysis), later(analysis)]).toEqual([undefined, ['off V'], ['4 | opt']]);
    expect(labels(generic(analysis))).toContain('JSConstruct[V]');
  });
  it('says what new may look like', () => {
    const text = (body: string, classes = vec) => issue(`${classes}\nfunction f(a) { ${body} }\nf(1);\n${optimize}\nf(2);`);
    expect(text('return new V(a, 1).x;')).toBe('');
    expect(text('return new B(a, 1).x;')).toContain('没有叫 B 的类。它要写在前面');
    expect(text('return new V(a).x;')).toContain('V 的构造函数有 2 个参数，这里给了 1 个');
    expect(text('return new V(a, 1).x;', 'class V { constructor(x, y) { this.x = x; this.y = NaN; } }')).toContain('不能写 NaN 和 Infinity');
  });
});

describe('programs that are refused', () => {
  const add = preset('tf-add');
  it('names the place and the reason', () => {
    expect(issue('')).toContain('先写一个函数');
    expect(issue('function f(a) { return a; }\nf(1);\n%OptimizeFunctionOnNextCall(f);\nf(1);')).toContain('至少一个运算');
    expect(issue(add.replace('a + b', 'a ? b'))).not.toBe('');
    expect(issue(add.replace('a + b', 'a == b'))).toBe('== 会先转换类型再比较，这里不支持，请写 ===。');
    expect(issue(add.replace('a + b', 'a != b'))).toBe('!= 会先转换类型再比较，这里不支持，请写 !==。');
    expect(issue(add.replace('a + b', 'a + null'))).toContain('或者写在 === 或 !== 的一边');
    expect(issue(add.replace('a + b', 'a + c'))).toContain('没有叫 c 的参数或变量');
    expect(issue(add.replace('a + b', '(a < b) + 1'))).toContain('比较的结果');
    expect(issue(add.replace('a + b', '1 < 2'))).toContain('写死的常数');
    expect(issue(add.replace('add(5, 6)', 'add(5)'))).toContain('2 个参数，这里给了 1 个');
    expect(issue(add.replace('%OptimizeFunctionOnNextCall(add);\n', ''))).toContain('还要写一行');
    expect(issue(add.replaceAll(/^add\([13].*\n/gm, ''))).toContain('至少要调用一次');
    expect(issue(`// smi 16\n${add}`)).toContain('31 或 32 位');
    expect(issue(add.replace('a + b', Array.from({ length: TF_LIMITS.operators + 2 }, () => 'a').join(' + ')))).toContain(`最多 ${TF_LIMITS.operators} 个运算`);
    expect(issue(add.replace('a + b', `${'('.repeat(200)}a${')'.repeat(200)}`))).toContain('嵌套太深');
    expect(issue('x'.repeat(TF_LIMITS.code + 1))).toContain('个字符');
  });
  it('explains what conditions and properties may look like', () => {
    const body = (text: string, args = '1, 2') => issue(several('a, b', text, [args], [[args]]));
    expect(body('switch (a) { } return a;')).toContain('函数里只能写 let、const、赋值、if、while、for、break、continue 和 return');
    expect(body('if (a) return a + b; return b;')).toContain('条件要写成一个比较');
    expect(body('if (a < b) return a;')).toBe('');
    expect(body('if (a < b) return a; else return b; return a;')).toContain('两条路都不会走到这里');
    expect(body('let r; if (a < b) r = 1; return r + a;')).toContain('r 还没有值');
    expect(body('const r = a + 1; r = b; return r;')).toContain('不能再赋值');
    expect(body('let r = a < b; r = a; return r;')).toContain('有时存比较的结果');
    expect(body('return a < b ? a < 1 : b;')).toContain('冒号两边');
    expect(body('return !a;')).toContain('只能用在条件里');
    expect(body(`let r = a; ${'if (a < b) r = r + 1; '.repeat(TF_LIMITS.branches + 1)}return r;`)).toMatch(/最多/);
    const object = '{ x: 1 }, 2';
    expect(body('return a.x + b;', object)).toBe('');
    expect(body('return a.x + b;')).toContain('a 是 1，不是对象');
    expect(body('return a + b;', object)).toContain('有一边是对象');
    expect(body('a.x = b; return a.x + b;', object)).toBe('');
    expect(body('a.x += b; a.x++; --a.x; return b;', object)).toBe('');
    expect(body('a.y = b; return a.x + b;', object)).toBe('');
    expect(body('a.y = b; return a.x + b;', '{}, 2')).toBe('');
    const many = (count: number) => `${Array.from({ length: count }, (_, index) => `a.k${index} = b;`).join(' ')} return b;`;
    expect(body(many(TF_LIMITS.properties - 1), object)).toBe('');
    expect(body(many(TF_LIMITS.properties), object)).toContain(`可能超过 ${TF_LIMITS.properties} 个属性`);
    expect(body(many(TF_LIMITS.properties), '{}, 2')).toBe('');
    expect(body('delete a.x; return b;', object)).toContain('实际读到「delete」');
    expect(body('a.x = a; return a.x + b;', object)).toContain('有一边是对象');
    expect(body('a.x = b < 1; return a.x + b;', object)).toBe('');
    expect(body('return (a.x = b);', object)).not.toBe('');
    expect(issue(`const o = 1;\n${add}`)).toContain('只能存一个对象');
    expect(issue(`${Array.from({ length: TF_LIMITS.objects + 1 }, (_, index) => `const o${index} = { x: 1 };`).join('\n')}\n${add}`)).toContain(`最多 ${TF_LIMITS.objects} 个有名字的对象`);
    expect(body('const s = a.x + b; return a;', object)).toContain('对象');
    expect(body('const o = a; return a.x + b;', object)).toBe('');
    expect(body('return a.x + a;', object)).not.toBe('');
    expect(body('return a.constructor + b;', object)).toContain('每个对象本来就有 constructor');
    expect(body('return a.x + b;', '{ x: 1, x: 2 }, 2')).toContain('用了两次');
    expect(body('return a.x + b;', '{ x: undefined }, 2')).toContain('0 占位');
    expect(body('return a.x + b;', `{ x: 1${Array.from({ length: TF_LIMITS.fields }, (_, index) => `, y${index}: 1`).join('')} }, 2`)).toContain(`最多 ${TF_LIMITS.fields} 个属性`);
    const twice = several('a, b', 'return a + b;', ['1, 2'], Array.from({ length: TF_LIMITS.compiles + 1 }, () => ['1, 2']));
    expect(issue(twice)).toContain(`最多写 ${TF_LIMITS.compiles} 次`);
  });
  it('checks what a builtin does with its values', () => {
    const own = (body: string, name = 'Add') => issue(`${add}builtin ${name}(left, right) { ${body} }`);
    expect(own('return CallRuntime(Add, left, right);')).toBe('');
    expect(own('return CallRuntime(Subtract, left, right);', 'Subtract')).toContain('没有用到内置函数 Subtract');
    expect(own('return Int32Add(left, right);')).toContain('这里要 32 位整数');
    expect(own('return SmiToInt32(left);')).toContain('这里要 标记值');
    expect(own('return Magic(left);')).toContain('没有叫 Magic 的宏');
    expect(own('return CallBuiltin(Subtract, left, right);')).toContain('CallBuiltin 可以调用');
    expect(own('if (TaggedIsSmi(left)) return left;')).toContain('没有 return');
    expect(own('return left; return right;')).toContain('不会运行');
    expect(own('const left = right; return left;')).toContain('用了两次');
    expect(own('return other;')).toContain('没有叫 other');
    expect(own('return Projection(0, left);')).toContain('溢出标志');
    expect(own('if (left) return left; return right;')).toContain('真假');
    expect(own('return SmiFromInt32(1.5);')).toContain('32 位整数');
    expect(own('while (left) { }')).toContain('只能写 const、if 和 return');
    expect(own('return left;', 'Power')).toContain('没有这样的内置函数');
    expect(own('return left;', 'Divide')).toContain('没有用到内置函数 Divide');
    // A variable of one way does not exist on the other.
    expect(own('if (TaggedIsSmi(left)) { const x = left; } else { const x = right; } return x;')).toContain('没有叫 x');
  });
});
