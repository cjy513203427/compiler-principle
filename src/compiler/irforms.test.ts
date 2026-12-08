import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { instructionText as machineText } from './codegen/x64';
import { instructionText } from './ir';
import { buildDag, IRFORMS_LIMITS, type Quadruple, type Triple } from './irforms';
import { evaluateBinary } from './operations';
import { bytecodeText } from './vm';
import type { Value } from './model';
import { irFormsLesson, irFormsPresets } from '../content/irforms';
import { presets } from '../content/lessons';
import { seededRandom } from '../testing/random';

const options = { fold: false, propagate: false, dead: false };
const preset = (id: string) => irFormsPresets.find((item) => item.id === id)!.code;
const example = (title: string) => irFormsLesson.walkthrough!.find((step) => step.title === title)!.example!;

function analyze(source: string) {
  const result = compile(source, options, { irforms: true });
  if (!result.irforms) throw new Error(result.diagnostic?.message);
  return { result, analysis: result.irforms };
}

/** Runs quadruples or triples the way their rows read, with the VM's arithmetic. */
function runRows(rows: (Quadruple | Triple)[], triples: boolean) {
  const memory = new Map<string, Value>();
  const values: Value[] = [];
  const output: Value[] = [];
  const read = (text: string): Value => {
    if (triples && /^\(\d+\)$/.test(text)) return values[Number(text.slice(1, -1))];
    if (text === 'true' || text === 'false') return text === 'true';
    if (/^-?\d+$/.test(text)) return Number(text);
    if (!memory.has(text)) throw new Error(`unset ${text}`);
    return memory.get(text)!;
  };
  const target = (text: string) => Number(text.slice(1, -1));
  let pc = 0, steps = 0;
  try {
    while (pc < rows.length && steps++ < 5000) {
      const row = rows[pc];
      let next = pc + 1;
      if (row.op === 'goto') next = target(triples ? row.arg1 : (row as Quadruple).result);
      else if (row.op === 'ifFalse') { if (read(row.arg1) === false) next = target(triples ? row.arg2 : (row as Quadruple).result); }
      else if (row.op === 'print') output.push(read(row.arg1));
      else if (row.op === '=') {
        if (triples) memory.set(row.arg1, read(row.arg2));
        else memory.set((row as Quadruple).result, read(row.arg1));
      } else {
        const value = evaluateBinary(row.op, read(row.arg1), read(row.arg2));
        if (triples) values[pc] = value;
        else memory.set((row as Quadruple).result, value);
      }
      pc = next;
    }
  } catch (error) {
    return { output, error: (error as Error).message };
  }
  return { output, error: undefined, limited: steps > 5000 };
}

function verify(source: string) {
  const { result, analysis } = analyze(source);
  const ir = result.ir!, bytecode = result.baselineBytecode!, baseline = result.baseline!;
  // Every instruction of every level belongs to exactly one statement.
  const tac = analysis.statements.flatMap((stmt) => stmt.tac).sort((a, b) => a - b);
  expect(tac, source).toEqual(ir.map((_, index) => index));
  const codes = analysis.statements.flatMap((stmt) => stmt.bytecode).sort((a, b) => a - b);
  expect(codes, source).toEqual(bytecode.slice(0, -1).map((_, index) => index));
  const tree = analysis.statements.flatMap((stmt) => stmt.tree).sort((a, b) => a - b);
  expect(tree, source).toEqual(analysis.treeCode.code.slice(0, -1).map((_, index) => index));
  if (analysis.codegen) {
    const owned = analysis.codegen.program.flatMap((item, index) => (item.origin >= 0 && item.origin < ir.length ? [index] : []));
    expect(analysis.statements.flatMap((stmt) => stmt.machine).sort((a, b) => a - b), source).toEqual(owned);
    expect(analysis.codegen.outcome, source).not.toBe('different');
  }
  // Stack code straight from the tree behaves like the code made from three-address code, with less work.
  const tree$ = analysis.treeCode;
  if (tree$.outcome !== 'unknown') expect(tree$.outcome, source).toBe('same');
  if (!baseline.limited && !tree$.execution.limited) expect(tree$.executed, source).toBeLessThanOrEqual(analysis.facts.pcode.executed);
  // Quadruples and triples, run row by row, print what the VM prints.
  if (!baseline.limited) {
    for (const [rows, triples] of [[analysis.quads, false], [analysis.triples, true]] as const) {
      const run = runRows(rows, triples);
      expect(run.output, source).toEqual(baseline.output);
      expect(run.error, source).toBe(baseline.error?.message);
    }
  }
  expect(analysis.quads.length, source).toBe(ir.filter((instruction) => instruction.op !== 'label').length);
  for (const dag of analysis.dags) {
    for (const node of dag.nodes) for (const child of node.children) expect(child, source).toBeLessThan(node.id);
    expect(dag.nodes.length, source).toBeLessThanOrEqual(dag.treeNodes);
    expect(dag.dagOps, source).toBeLessThanOrEqual(dag.treeOps);
    // Each DAG node stands for at least one tree node; the merged ones for more.
    expect(dag.treeNodes, source).toBe(dag.nodes.length + dag.merged.reduce((sum, item) => sum + item.count - 1, 0));
  }
  expect(analysis.frames[0].kind).toBe('levels');
  expect(analysis.frames.at(-1)!.kind).toBe('complete');
  return { result, analysis };
}

describe('IR levels and forms', () => {
  it('reads the book example at every level', () => {
    const { result, analysis } = verify(preset('irf-book'));
    expect(analysis.statements.map((stmt) => [stmt.line, stmt.source, stmt.hirCount, stmt.tac.length, stmt.bytecode.length])).toEqual([
      [1, 'int a = 5;', 2, 1, 2], [2, 'int b = (2 + a) + a * 3;', 8, 4, 14], [3, 'print(b);', 2, 1, 2],
    ]);
    expect(analysis.facts.mir).toEqual({ instructions: 6, temps: 3, labels: 0, jumps: 0 });
    expect(analysis.statements[1].rpn).toBe('v1_b 2 v0_a + v0_a 3 * + =');
    expect(analysis.statements[1].tree.map((index) => bytecodeText(analysis.treeCode.code[index]))).toEqual(
      ['PUSH 2', 'LOAD v0_a', 'ADD', 'LOAD v0_a', 'PUSH 3', 'MUL', 'ADD', 'STORE v1_b']);
    expect([analysis.treeCode.executed, analysis.facts.pcode.executed]).toEqual([13, 19]);
    expect(result.baseline!.output).toEqual([22]);
    const [dag] = analysis.dags;
    expect(dag.nodes.map((node) => node.text)).toEqual(['5', '2', '+', '3', '*', '+']);
    expect([dag.treeNodes, dag.nodes.length, dag.treeOps, dag.dagOps]).toEqual([9, 6, 4, 3]);
    expect(dag.merged).toEqual([{ node: 0, count: 3 }, { node: 5, count: 2 }]);
  });

  it('shows the same rows as the walkthrough examples', () => {
    // Step 1: the LIR of b = a * 3 is one imul and seven checks.
    {
      const { analysis } = analyze('int a = 2;\nint b = a * 3;\nprint(b);');
      const lines = analysis.statements[1].machine.map((index) => machineText(analysis.codegen!.program[index]));
      expect(lines.slice(0, 2)).toEqual(['imul rdi, rax, 3', 'jo .Ltrap_range']);
      expect(lines.length).toBe(8);
      expect(example('按离机器的远近分三层')).toContain('imul rdi, rax, 3\n     jo .Ltrap_range');
    }
    // Step 2: the MIR of an if.
    {
      const { result, analysis } = analyze('int a = 15;\nint b = 0;\nif (a > 10) { b = a; }');
      const lines = analysis.statements[2].tac.map((index) => instructionText(result.ir![index]));
      expect(lines).toEqual(['t0 = v0_a > 10', 'ifFalse t0 goto L0', 'L0:']);
      expect(analysis.statements[3].tac.map((index) => instructionText(result.ir![index]))).toEqual(['v1_b = v0_a']);
      expect(example('一层一层往下翻译')).toContain('MIR  t0 = v0_a > 10\n     ifFalse t0 goto L0\n     v1_b = v0_a\n     L0:');
    }
    // Step 4: quadruples and triples.
    {
      const { analysis } = analyze('int a = 5;\nint b = (2 + a) + a * 3;');
      const text = example('四元式和三元式');
      for (const row of analysis.quads)
        expect(text).toContain(`(${row.index})  ${[row.op, row.arg1 || '-', row.arg2 || '-', row.result].map((cell, index) => (index === 0 || index === 3 ? cell : cell.padEnd(4))).join('  ').replace(/\s+$/, '')}`);
      for (const row of analysis.triples)
        expect(text).toContain(`(${row.index})  ${[row.op, row.arg1.padEnd(4), row.arg2].join('  ')}`);
    }
    // Step 5: the stack code made straight from the tree.
    expect(example('逆波兰式：后序遍历写下来')).toContain('PUSH 2\nLOAD v0_a\nADD\nLOAD v0_a\nPUSH 3\nMUL\nADD');
    // Steps 6 and 7: DAGs of blocks where a comes in from outside.
    {
      const { result } = analyze('int a = 5;\nint b = (2 + a) + a * 3;');
      const dag = buildDag(result.ir!, 1, result.ir!.length);
      const list = dag.nodes.map((node) => `n${node.id} = ${node.kind === 'op' ? `n${node.children[0]} ${node.text} n${node.children[1]}` : node.text.replace('v0_a₀', 'a')}`);
      expect(list).toEqual(['n0 = 2', 'n1 = a', 'n2 = n0 + n1', 'n3 = 3', 'n4 = n1 * n3', 'n5 = n2 + n4']);
      expect(example('树里的重复：有向无环图')).toContain(list.join('\n'));
    }
    {
      const { result } = analyze(preset('irf-reassign'));
      const ir = result.ir!;
      const dag = buildDag(ir, 1, ir.findIndex((instruction) => instruction.op === 'move' && instruction.dest === 'v2_c') + 1);
      expect(dag.steps.map((step) => step.text)).toEqual(['t0 = v0_a * 2', 'v1_b = t0', 't1 = v0_a + 1', 'v0_a = t1', 't2 = v0_a * 2', 'v2_c = t2']);
      expect(dag.nodes.map((node) => node.text)).toEqual(['v0_a₀', '2', '*', '1', '+', '*']);
      expect(dag.nodes[5].children).toEqual([4, 1]);
      expect(dag.steps[3].attach).toEqual({ name: 'v0_a', from: undefined });
      const text = example('一个基本块，一张 DAG');
      for (const line of ['n0 = v0_a₀、n1 = 2，新建 n2 = n0 * n1', 'n3 = 1，新建 n4 = n0 + n3', '新建 n5 = n4 * n1']) expect(text).toContain(line);
    }
  });

  it('keeps the two uses of a * 2 apart after a is assigned again', () => {
    const { analysis } = verify(preset('irf-reassign'));
    const [dag] = analysis.dags;
    const products = dag.nodes.filter((node) => node.text === '*');
    expect(products.length).toBe(2);
    expect(products[0].children[0]).not.toBe(products[1].children[0]);
    const moved = dag.steps.find((step) => step.attach?.name === 'v0_a' && step.attach.from !== undefined)!;
    expect(moved.text).toBe('v0_a = t1');
  });

  it('shares x + y across statements', () => {
    const { analysis } = verify(preset('irf-shared'));
    const [dag] = analysis.dags;
    const sums = dag.nodes.filter((node) => node.text === '+');
    // x + y once, and p + q at the end.
    expect(sums.length).toBe(2);
    const shared = dag.merged.find((item) => item.node === sums[0].id)!;
    expect(shared.count).toBe(3);
    expect(dag.steps.filter((step) => step.role === 'compute' && !step.created).length).toBe(2);
  });

  it('moves the name y through three nodes in the SSA example', () => {
    const { analysis } = verify(preset('irf-ssa'));
    const [dag] = analysis.dags;
    const nodes = dag.steps.filter((step) => step.attach?.name === 'v4_y').map((step) => step.node);
    expect(new Set(nodes).size).toBe(3);
  });

  it('turns if and while into labels and jumps below the tree', () => {
    for (const id of ['irf-foo', 'irf-bar']) {
      const { result, analysis } = verify(preset(id));
      const control = analysis.statements.find((stmt) => stmt.kind === 'if' || stmt.kind === 'while')!;
      const ops = control.tac.map((index) => result.ir![index].op);
      expect(ops).toContain('branch');
      expect(ops).toContain('label');
      expect(control.hir[0].symbol).toBe(control.kind);
      expect(analysis.facts.hir.structured).toBe(1);
    }
    const { analysis } = verify(preset('irf-bar'));
    // The triple for the loop test is the target of the jump back.
    const back = analysis.triples.find((row) => row.op === 'goto')!;
    expect(analysis.triples[Number(back.arg1.slice(1, -1))].op).toBe('<');
  });

  it('stops at the same division in both kinds of stack code', () => {
    const { result, analysis } = verify(preset('irf-trap'));
    expect(result.baseline!.output).toEqual([6]);
    expect(analysis.treeCode.execution.error?.message).toBe(result.baseline!.error?.message);
  });

  it('holds for every Mini C preset', () => {
    for (const { code } of [...presets, ...irFormsPresets]) {
      const result = compile(code, options, { irforms: true });
      if (result.irforms) verify(code);
    }
  });

  it('holds on seeded random programs', () => {
    const random = seededRandom(2028);
    const pick = <T,>(list: T[]) => list[random(list.length)];
    const names = ['a', 'b', 'c'];
    const operand = () => (random(3) ? pick(names) : String(pick([0, 1, 2, 7, -3])));
    const expression = (depth: number): string =>
      depth > 1 || random(3) === 0 ? operand()
        : random(5) === 0 ? `-${operand()}`
        : `(${expression(depth + 1)} ${pick(['+', '-', '*', '/', '+', '*'])} ${expression(depth + 1)})`;
    let shared = 0, reassigned = 0;
    for (let sample = 0; sample < 120; sample++) {
      let counter = 0;
      const statement = (depth: number): string[] => {
        const kind = random(depth > 1 ? 3 : 5);
        if (kind === 0) return [`${pick(names)} = ${expression(0)};`];
        if (kind === 1) return [`print(${expression(0)});`];
        if (kind === 2) { const hot = expression(1); return [`${pick(names)} = ${hot} + ${hot};`]; }
        if (kind === 3) return [`if (${expression(1)} < ${expression(1)}) {`, ...statement(depth + 1), ...(random(2) ? ['} else {', ...statement(depth + 1)] : []), '}'];
        const name = `i${counter++}`;
        return [`int ${name} = 0;`, `while (${name} < ${1 + random(3)}) {`, ...statement(depth + 1), `  ${name} = ${name} + 1;`, '}'];
      };
      const source = [
        ...names.map((name) => `int ${name} = ${pick([0, 1, 2, 5, -4, 3000000000000000])};`),
        ...statement(0), ...statement(0), ...statement(0),
        `print(${expression(0)});`,
      ].join('\n');
      const { analysis } = verify(source);
      shared += analysis.dags.reduce((sum, dag) => sum + dag.steps.filter((step) => step.role === 'compute' && !step.created).length, 0);
      reassigned += analysis.dags.reduce((sum, dag) => sum + dag.steps.filter((step) => step.attach?.from !== undefined).length, 0);
    }
    expect(shared).toBeGreaterThan(20);
    expect(reassigned).toBeGreaterThan(20);
  });

  it('evaluates each DAG to the values the block computes', () => {
    const random = seededRandom(628);
    const names = ['a', 'b', 'c', 'd'];
    for (let sample = 0; sample < 80; sample++) {
      const lines = Array.from({ length: 2 + random(6) }, () => {
        const pick = () => (random(4) ? names[random(4)] : String(random(5)));
        return `${names[random(4)]} = ${pick()} ${['+', '-', '*'][random(3)]} ${pick()};`;
      });
      // A loop body is a block whose names all come in from outside.
      const source = `${names.map((name) => `int ${name} = ${random(9) - 4};`).join('\n')}\nwhile (a < 0) {\n${lines.join('\n')}\n}`;
      const { result } = analyze(source);
      const ir = result.ir!;
      const start = ir.findIndex((instruction) => instruction.op === 'branch') + 1;
      const end = ir.findIndex((instruction, index) => index > start && instruction.op === 'jump');
      const dag = buildDag(ir, start, end);
      const entry = new Map(names.map((name, index) => [`v${index}_${name}`, (index * 7 + sample) % 11 - 5]));
      // Interpret the block directly.
      const env = new Map<string, Value>(entry);
      const value = (operand: { kind: string; value?: Value; name?: string }) => (operand.kind === 'constant' ? operand.value! : env.get(operand.name!)!);
      for (const instruction of ir.slice(start, end)) {
        if (instruction.op === 'binary') env.set(instruction.dest, evaluateBinary(instruction.operator, value(instruction.left), value(instruction.right)));
        else if (instruction.op === 'move') env.set(instruction.dest, value(instruction.value));
      }
      // Evaluate the DAG bottom up: leaves are the values on entry.
      const nodes: Value[] = [];
      for (const node of dag.nodes)
        nodes[node.id] = node.kind === 'const' ? Number(node.text) : node.kind === 'leaf' ? entry.get(node.text.replace('₀', ''))! : evaluateBinary(node.text, nodes[node.children[0]], nodes[node.children[1]]);
      for (const [node, labels] of dag.steps.at(-1)!.labels)
        for (const name of labels) expect(nodes[node], `${source}\n${name}`).toBe(env.get(name));
    }
  });

  it('replays only up to its limits', () => {
    const many = Array.from({ length: 20 }, (_, index) => `int x${index} = ${index} + 1;`).join('\n');
    const { analysis } = verify(`${many}\nprint(x19);`);
    const statements = analysis.frames.filter((frame) => frame.kind === 'statement');
    expect(statements.length).toBe(IRFORMS_LIMITS.statements + 1);
    expect(statements.at(-1)!.message).toContain('5');
    const blocks = Array.from({ length: 12 }, (_, index) => `if (a < ${index}) {\n  a = a + ${index};\n}`).join('\n');
    const { analysis: branchy } = verify(`int a = 0;\n${blocks}\nprint(a);`);
    expect(branchy.dags.length).toBe(IRFORMS_LIMITS.dagBlocks);
    expect(branchy.dagSkipped).toBeGreaterThan(0);
    expect(branchy.frames.filter((frame) => frame.kind === 'dag').length).toBeLessThanOrEqual(IRFORMS_LIMITS.dagSteps);
  });
});
