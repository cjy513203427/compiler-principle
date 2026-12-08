import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { buildCFG } from './cfg';
import { instructionText } from './ir';
import { analyzePostdominance, controlDependence, PDG_LIMITS, type PdgAnalysis } from './pdg';
import type { Instruction, Stmt } from './model';
import { pdgLesson, pdgPresets } from '../content/pdg';
import { presets } from '../content/lessons';
import { seededRandom } from '../testing/random';

const options = { fold: false, propagate: false, dead: false };
const run = (code: string) => compile(code, options, { pdg: true });
const preset = (id: string) => pdgPresets.find((item) => item.id === id)!.code;
const example = (step: number) => pdgLesson.walkthrough![step].example!.split('\n');
const kindText = (kind: string) => (kind === 'true' ? '条件为真' : '条件为假');

/** Postdominators straight from the definition: Y postdominates X when removing Y cuts X off from Exit. */
function bruteForcePostdominators(analysis: PdgAnalysis) {
  const ids = analysis.graph.blocks.map((block) => block.id);
  const reachesExit = (from: string, avoid: string) => {
    if (from === avoid) return false;
    const seen = new Set([from]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      if (queue[i] === 'Exit') return true;
      for (const next of analysis.successors[queue[i]])
        if (next !== avoid && !seen.has(next)) { seen.add(next); queue.push(next); }
    }
    return false;
  };
  return Object.fromEntries(ids.map((x) => [x, ids.filter((y) => y === x || (x !== 'Exit' && !reachesExit(x, y)))]));
}

/** The control parents each statement should have, read off the nesting of the source. */
function expectedControl(body: Stmt[]) {
  const parents = new Map<number, string[]>();
  let index = 0;
  const visit = (stmts: Stmt[], enclosing: string[]) => {
    for (const stmt of stmts) {
      if (stmt.kind === 'block') { visit(stmt.body, enclosing); continue; }
      const own = index++;
      parents.set(own, stmt.kind === 'while' ? [...enclosing, `${own}:true`] : enclosing);
      if (stmt.kind === 'if') {
        visit([stmt.then], [`${own}:true`]);
        if (stmt.otherwise) visit([stmt.otherwise], [`${own}:false`]);
      } else if (stmt.kind === 'while') visit([stmt.body], [`${own}:true`]);
    }
  };
  visit(body, []);
  return parents;
}

function verify(code: string) {
  const result = run(code);
  const analysis = result.pdg!;
  const ir = result.ir!;
  expect(analysis.converged).toBe(true);
  expect(analysis.virtual).toEqual([]); // every Mini C while has an edge that leaves the loop

  // Postdominators and immediate postdominators.
  const brute = bruteForcePostdominators(analysis);
  for (const [id, set] of Object.entries(analysis.postdominators)) {
    expect([...set].sort(), id).toEqual([...brute[id]].sort());
    const ipdom = analysis.immediate[id];
    if (id === 'Exit') expect(ipdom).toBeUndefined();
    else {
      const strict = set.filter((other) => other !== id);
      expect(strict).toContain(ipdom);
      for (const other of strict) expect(analysis.postdominators[ipdom!]).toContain(other);
    }
  }

  // Control dependence of blocks, against the definition on edges.
  for (const block of analysis.graph.blocks) {
    const y = block.id;
    const expected = analysis.graph.edges
      .filter((edge) => (y === edge.to || analysis.postdominators[edge.to].includes(y)) &&
        !(y !== edge.from && analysis.postdominators[edge.from].includes(y)))
      .map((edge) => `${edge.from}:${edge.kind}`).sort();
    expect(analysis.blockControl[y].map((item) => `${item.block}:${item.kind}`).sort(), y).toEqual(expected);
  }

  // Statements: every instruction belongs to one, and control parents follow the nesting.
  expect(analysis.statements.flatMap((stmt) => stmt.tac).sort((a, b) => a - b)).toEqual(ir.map((_, index) => index));
  const nesting = expectedControl(result.syntax!.ast.body);
  analysis.statements.forEach((stmt, index) => {
    expect(stmt.control.map((item) => `${item.statement}:${item.kind}`).sort(), stmt.source).toEqual([...nesting.get(index)!].sort());
  });

  // Data dependences connect a statement that writes a variable to one that reads it.
  const writes = (stmt: number, name: string) => analysis.statements[stmt].tac.some((at) => 'dest' in ir[at] && (ir[at] as { dest: string }).dest === name);
  const reads = (stmt: number, name: string) => analysis.statements[stmt].tac.some((at) => {
    const instruction = ir[at] as Instruction & Record<string, unknown>;
    return ['value', 'left', 'right', 'condition'].some((key) => {
      const operand = instruction[key] as { kind: string; name?: string } | undefined;
      return operand?.kind === 'ref' && operand.name === name;
    });
  });
  for (const dependence of analysis.data) {
    expect(writes(dependence.from, dependence.variable)).toBe(true);
    expect(reads(dependence.to, dependence.variable)).toBe(true);
    expect(dependence.variable).not.toMatch(/^t\d+$/);
    expect(dependence.backward).toBe(dependence.from >= dependence.to);
  }

  // Slices are closed under both kinds of dependence and print what the original printed.
  const baseline = result.baseline!;
  for (const slice of analysis.slices) {
    const kept = new Set(slice.statements);
    for (const stmt of slice.statements) {
      for (const dependence of analysis.data.filter((item) => item.to === stmt)) expect(kept.has(dependence.from)).toBe(true);
      for (const parent of analysis.statements[stmt].control) expect(kept.has(parent.statement)).toBe(true);
    }
    expect(slice.reasons.map((reason) => reason.statement).sort((a, b) => a - b)).toEqual(slice.statements);
    expect(slice.origin.map((index) => ir[index])).toEqual(slice.ir);
    expect(slice.execution.output.slice(0, slice.expected.length)).toEqual(slice.expected);
    if (baseline.halted) {
      expect(slice.outcome, code).toBe('same');
      expect(slice.executed).toBeLessThanOrEqual(baseline.steps.filter((step) => step.pc >= 0).length);
    } else expect(slice.outcome).toBe('unknown');
  }
  expect(analysis.slices.map((slice) => slice.criterion)).toEqual(analysis.prints.slice(0, PDG_LIMITS.slices));
  return { result, analysis };
}

describe('program dependence graph', () => {
  it('matches the walkthrough on postdominators (foo)', () => {
    const { result, analysis } = verify(preset('pdg-foo'));
    const lines = example(1);
    for (const block of analysis.graph.blocks.filter((item) => item.id !== 'Exit')) {
      const listing = lines.find((line) => new RegExp(`^${block.id} {2}\\S`).test(line))!;
      const [shown, successors] = listing.slice(4).split(/\s{2,}后继 /);
      expect(successors).toBe(analysis.successors[block.id].join('、'));
      const text = block.instructions.map(instructionText).join(' ');
      for (const piece of shown.split(/\s*…\s*|;\s*/).filter(Boolean)) expect(text, block.id).toContain(piece);
      const [, set, ipdom] = lines.find((line) => new RegExp(`^${block.id} {3}`).test(line))!.split(/\s{2,}/);
      expect(set).toBe(analysis.postdominators[block.id].join('、'));
      expect(ipdom).toBe(analysis.immediate[block.id]);
    }
    expect(result.ir!.length).toBe(10);
  });

  it('matches the walkthrough on control dependence (foo)', () => {
    const { analysis } = verify(preset('pdg-foo'));
    const text = example(2).join('\n');
    expect(analysis.walks).toHaveLength(2);
    for (const walk of analysis.walks)
      expect(text).toContain(`${walk.from} → ${walk.to}（${kindText(walk.kind)}）：${walk.to} 不后支配 ${walk.from}\n    从 ${walk.to} 往上走，经过 ${walk.visited.join('、')}，到 ${walk.stop} 停`);
    const skipped = analysis.graph.edges.filter((edge) => !analysis.walks.some((walk) => walk.edge === edge.id));
    expect(text).toContain(`${skipped.map((edge) => `${edge.from} → ${edge.to}`).join('、')}：终点后支配起点，跳过`);
    expect(analysis.blockControl).toMatchObject({ B0: [], B1: [{ block: 'B0', kind: 'true' }], B2: [{ block: 'B0', kind: 'false' }], B3: [] });
  });

  it('matches the walkthrough on a loop', () => {
    const { result, analysis } = verify(preset('pdg-after-loop'));
    const lines = example(3);
    expect(lines.slice(0, 3).join('\n').replace(/\s+/g, ' ')).toBe(preset('pdg-after-loop').replace(/\s+/g, ' ').replace(/ \}/g, ' }'));
    for (const id of ['B1', 'B2', 'B3']) {
      const listing = lines.find((line) => new RegExp(`^${id} {2}\\S`).test(line))!;
      const [shown, successors] = listing.slice(4).split(/\s{2,}后继 /);
      expect(successors.replace('（回边）', '')).toBe(analysis.successors[id].join('、'));
      const block = analysis.graph.blocks.find((item) => item.id === id)!;
      for (const piece of shown.split(/\s*…\s*|;\s*/).filter(Boolean)) expect(block.instructions.map(instructionText).join(' ')).toContain(piece);
    }
    for (const line of lines.filter((item) => /^B\d+ {3}/.test(item))) {
      const [id, ipdom] = line.split(/\s{2,}/);
      expect(analysis.immediate[id]).toBe(ipdom);
    }
    const [walk] = analysis.walks;
    expect(analysis.walks).toHaveLength(1);
    expect(lines).toContain(`${walk.from} → ${walk.to}（条件为真）：从 ${walk.to} 往上走，经过 ${walk.visited.join('、')}，到 ${walk.stop} 停`);
    expect(analysis.postdominators.B1).toContain('B3');
    expect(lines).toContain('B1 → B3（条件为假）：B3 后支配 B1，跳过');
    expect(result.cfg!.edges.some((edge) => edge.id === 'B1-false-B3')).toBe(true);
    const prints = analysis.statements.filter((stmt) => stmt.kind === 'print');
    expect(prints.map((stmt) => stmt.control)).toEqual([[], []]);
  });

  const dataLines = (lines: string[], analysis: PdgAnalysis) => {
    const source = (index: number) => analysis.statements[index].source;
    const listed = lines.filter((line) => line.includes('  →  ') && !line.startsWith('定义所在的语句'));
    const writers = [...new Set(analysis.data.map((item) => item.from))].sort((a, b) => a - b);
    expect(listed).toHaveLength(writers.length);
    for (const from of writers) {
      const line = listed.find((item) => item.split(/\s+→\s+/)[0] === source(from))!;
      expect(line, source(from)).toBeDefined();
      expect(line.split(/\s+→\s+/)[1]).toBe(analysis.data.filter((item) => item.from === from)
        .map((item) => source(item.to) + (item.backward ? '（经回边）' : '')).join('、'));
    }
  };

  it('matches the walkthrough on data dependence', () => {
    dataLines(example(4), verify(preset('pdg-after-loop')).analysis);
  });

  it('matches the walkthrough on the whole graph (foo)', () => {
    const { analysis } = verify(preset('pdg-foo'));
    const lines = example(5);
    dataLines(lines, analysis);
    analysis.statements.forEach((stmt) => {
      if (!stmt.control.length) expect(lines.some((line) => /^[├└]─ /.test(line) && line.slice(3) === stmt.source), stmt.source).toBe(true);
      else expect(lines.some((line) => line.endsWith(`${stmt.control[0].kind}:${stmt.control[0].kind === 'true' ? '  ' : ' '}${stmt.source}`)), stmt.source).toBe(true);
    });
  });

  it('matches the walkthrough on slicing', () => {
    const { analysis } = verify(preset('pdg-weiser'));
    const slice = analysis.slices.find((item) => analysis.statements[item.criterion].source === 'print(sum);')!;
    const lines = example(6);
    const shown = lines.filter((line) => line && !line.startsWith('删掉的') && line.trim() !== '}').map((line) => line.replace(/\s*\{$/, '').replace(/\s*\/\/.*$/, '').trim());
    expect(shown).toEqual(slice.statements.map((index) => analysis.statements[index].source));
    const dropped = analysis.statements.map((stmt, index) => (slice.statements.includes(index) ? '' : stmt.source)).filter(Boolean);
    expect(lines).toContain(`删掉的：${dropped.join('、')}`);
    expect(slice.execution.output).toEqual([15]);
    expect(lines.join('\n')).toContain('输出 15');
    expect(slice.outcome).toBe('same');
  });

  it('holds for every Mini C preset', () => {
    for (const { code } of [...presets, ...pdgPresets]) if (run(code).pdg) verify(code);
  });

  it('explains the presets the way their questions expect', () => {
    const sources = (analysis: PdgAnalysis, index: number) => analysis.slices[index].statements.map((at) => analysis.statements[at].source);
    const foo = verify(preset('pdg-foo')).analysis;
    expect(sources(foo, 0)).not.toContain('int b = 0;');
    const unrelated = verify(preset('pdg-unrelated')).analysis;
    expect(sources(unrelated, 1)).toEqual(['int x = 3;', 'int z = x + 4;', 'print(z);']);
    const reassign = verify(preset('pdg-reassign')).analysis;
    expect(sources(reassign, 1)).toEqual(['x = 5;', 'print(x);']);
    const nested = verify(preset('pdg-nested')).analysis;
    expect(nested.statements.map((stmt) => stmt.depth)).toEqual([0, 0, 0, 0, 1, 2, 2, 1, 0, 0]);
    const trap = verify(preset('pdg-trap'));
    expect(trap.result.baseline!.error).toBeDefined();
    expect(trap.analysis.slices[2]).toMatchObject({ expected: [], outcome: 'unknown' });
    expect(trap.analysis.slices[2].execution.output).toEqual([7]);
    const forever = verify(preset('pdg-forever'));
    expect(forever.result.baseline!.limited).toBe(true);
    expect(forever.analysis.slices[0].execution.output).toEqual([7]);
    expect(sources(forever.analysis, 0)).toEqual(['int n = 7;', 'print(n);']);
  });

  it('holds on seeded random programs', () => {
    const random = seededRandom(2029);
    const pick = <T,>(list: T[]) => list[random(list.length)];
    const names = ['a', 'b', 'c'];
    const operand = () => (random(3) ? pick(names) : String(pick([0, 1, 2, 7, -3])));
    const expression = (depth: number): string =>
      depth > 1 || random(3) === 0 ? operand() : `(${expression(depth + 1)} ${pick(['+', '-', '*', '/', '+', '*'])} ${expression(depth + 1)})`;
    let backward = 0, dropped = 0, controlled = 0;
    for (let sample = 0; sample < 150; sample++) {
      let counter = 0;
      const statement = (depth: number): string[] => {
        const kind = random(depth > 2 ? 3 : 5);
        if (kind === 0) return [`${pick(names)} = ${expression(0)};`];
        if (kind === 1) return [`print(${expression(0)});`];
        if (kind === 2) return [`${pick(names)} = ${pick(names)} + 1;`, ...(random(2) ? [`print(${pick(names)});`] : [])];
        if (kind === 3) return [`if (${expression(1)} < ${expression(1)}) {`, ...statement(depth + 1), ...(random(2) ? ['} else {', ...statement(depth + 1)] : []), '}'];
        const name = `i${counter++}`;
        return [`int ${name} = 0;`, `while (${name} < ${1 + random(3)}) {`, ...statement(depth + 1), ...(random(2) ? statement(depth + 1) : []), `  ${name} = ${name} + 1;`, '}'];
      };
      const source = [
        ...names.map((name) => `int ${name} = ${pick([0, 1, 2, 5, -4])};`),
        ...statement(0), ...statement(0), ...statement(0),
        `print(${expression(0)});`,
      ].join('\n');
      const { analysis } = verify(source);
      backward += analysis.data.filter((item) => item.backward).length;
      dropped += analysis.slices.reduce((sum, slice) => sum + analysis.statements.length - slice.statements.length, 0);
      controlled += analysis.statements.filter((stmt) => stmt.control.length).length;
    }
    expect(backward).toBeGreaterThan(50);
    expect(dropped).toBeGreaterThan(200);
    expect(controlled).toBeGreaterThan(100);
  });

  it('adds a virtual edge to Exit for a loop that never leaves', () => {
    const ir: Instruction[] = [
      { op: 'move', dest: 'v0_a', value: { kind: 'constant', value: 1 }, nodeId: 0 },
      { op: 'label', name: 'L0', nodeId: 1 },
      { op: 'print', value: { kind: 'ref', name: 'v0_a' }, nodeId: 2 },
      { op: 'jump', target: 'L0', nodeId: 1 },
    ];
    const graph = buildCFG(ir);
    const post = analyzePostdominance(graph);
    expect(post.virtual).toEqual(['B1']);
    expect(post.converged).toBe(true);
    expect(post.postdominators).toEqual({ B0: ['B0', 'B1', 'Exit'], B1: ['B1', 'Exit'], Exit: ['Exit'] });
    expect(post.immediate).toMatchObject({ B0: 'B1', B1: 'Exit' });
    const control = controlDependence(graph, post.postdominators, post.immediate);
    expect(control.walks).toEqual([]);
  });

  it('keeps the replay within its limits', () => {
    const long = ['int a = 0;', ...Array.from({ length: 45 }, (_, i) => `if (a < ${i}) {\n  a = a + 1;\n}\nprint(a);`)].join('\n');
    const { analysis } = verify(long);
    expect(analysis.prints).toHaveLength(45);
    expect(analysis.walks.length).toBeGreaterThan(PDG_LIMITS.walks);
    expect(analysis.slices).toHaveLength(PDG_LIMITS.slices);
    expect(analysis.postdomSteps.length).toBeLessThanOrEqual(PDG_LIMITS.postdomSteps);
    expect(analysis.traceTruncated).toBe(true);
    expect(analysis.frames.filter((frame) => frame.kind === 'control')).toHaveLength(Math.min(analysis.walks.length, PDG_LIMITS.walks));
    expect(analysis.frames.at(-1)!.message).toContain('共 45 条 print，只切了前 8 条。');
    expect(analysis.frames.map((frame) => frame.kind)).toEqual([
      'cfg', ...analysis.postdomSteps.map(() => 'postdom'), 'postdom-done', ...analysis.walks.slice(0, PDG_LIMITS.walks).map(() => 'control'),
      'control-done', 'data', 'pdg', ...analysis.slices.map(() => 'slice'), 'complete',
    ]);
  });
});
