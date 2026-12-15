import { describe, expect, it } from 'vitest';
import { bursLesson, bursPresets } from '../content/burs';
import {
  BU_CORRECT, BU_VERSIONS, analyzeBurs, analyzeBursProgram, candidatesAt, cheapestByTrying, reduceTree, ruleText,
  type BursAnalysis, type BuVersion, type Derivation,
} from './burs';
import { INSTRUCTIONS, MACHINES, REQUIRED, instructionText, step, type Cpu, type Instruction, type MachineId } from './burs-machines';
import { treeText } from './treelang';
import { randomTreeProgram } from './treelang.random';

const source = (id: string) => bursPresets.find((item) => item.id === id)!.code;
const preset = (id: string) => analyzeBursProgram(source(id));
/** The instructions one version chose for the statement on `line`, and what they cost. */
const lines = (analysis: BursAnalysis, machine: MachineId, version: BuVersion, line: number) =>
  analysis.machines[machine].compiled[version].statements.find((item) => item.line === line)!.instructions.map((item) => item.text);
const cost = (analysis: BursAnalysis, machine: MachineId, version: BuVersion, line: number) =>
  analysis.machines[machine].compiled[version].statements.find((item) => item.line === line)!.cost;
const costs = (analysis: BursAnalysis, machine: MachineId) => BU_VERSIONS.map((version) => analysis.machines[machine].runs[version].cost);
const careless = (analysis: BursAnalysis, machine: MachineId) => [analysis.machines[machine].verdicts.careless, analysis.machines[machine].runs.careless.output];
/** The rules of a cover, from the root down. */
const rulesOf = ({ node, rule, args }: Derivation): string => `${node.id}:${rule.id}(${args.map(rulesOf).join(' ')})`;
const issue = (text: string) => {
  const result = analyzeBurs(text);
  expect(result.ok, text).toBe(false);
  return result.ok ? '' : result.issue.message;
};

describe('optimal instruction selection', () => {
  it('runs every preset the same way in all correct versions, and never pays more than maximal munch', () => {
    const rows = bursPresets.map(({ id, code }) => {
      const analysis = analyzeBursProgram(code);
      for (const machine of MACHINES) {
        expect(BU_CORRECT.map((version) => analysis.machines[machine].verdicts[version]), id).toEqual(['same', 'same', 'same']);
        expect(BU_CORRECT.map((version) => analysis.machines[machine].compiled[version].spoiled), id).toEqual([undefined, undefined, undefined]);
      }
      return [id, analysis.reference.output, costs(analysis, 'x86'), careless(analysis, 'x86')[0], costs(analysis, 'arm'), careless(analysis, 'arm')[0]];
    });
    expect(rows).toEqual([
      ['bu-ladder', [37, 56, 10], [47, 19, 18, 18], 'different', [45, 26, 24, 24], 'same'],
      ['bu-book', [19, 2], [29, 12, 12, 12], 'same', [28, 17, 17, 17], 'same'],
      ['bu-two', [5, 36, 9], [8, 8, 8, 6], 'different', [6, 6, 6, 6], 'same'],
      ['bu-memory', [101, 20], [60, 28, 28, 25], 'lucky', [58, 38, 38, 38], 'same'],
      ['bu-const', [206, 306, 70006, -194, 42, 60, -6], [25, 13, 13, 12], 'different', [21, 14, 14, 14], 'same'],
      ['bu-cost', [37, 56, 10], [37, 17, 17, 17], 'different', [45, 26, 24, 24], 'same'],
      ['bu-lea', [23, 15, 3], [11, 8, 8, 7], 'different', [9, 5, 5, 5], 'same'],
      ['bu-shape', [32, 32], [15, 4, 4, 4], 'different', [13, 5, 5, 5], 'same'],
    ]);
  });

  it('replaces the biggest instruction by two smaller ones when that is cheaper', () => {
    const analysis = preset('bu-ladder');
    expect(analysis.focus).toEqual({ machine: 'arm', statement: 3 });
    expect(lines(analysis, 'arm', 'single', 6)).toEqual(['mov t1, #9', 'mul t2, x, t1', 'add s, y, t2']);
    expect(lines(analysis, 'arm', 'munch', 6)).toEqual(['mov t1, #9', 'mla s, x, t1, y']);
    expect(lines(analysis, 'arm', 'best', 6)).toEqual(['add t1, x, x, lsl #3', 'add s, y, t1']);
    expect((['single', 'munch', 'best'] as const).map((version) => cost(analysis, 'arm', version, 6))).toEqual([5, 4, 2]);
    expect(lines(analysis, 'x86', 'munch', 7)).toEqual(['imul t1, [a + i*4], 8', 'mov [a + i*4], t1']);
    expect(lines(analysis, 'x86', 'best', 7)).toEqual(['mov t1, [a + i*4]', 'shl t1, 3', 'mov [a + i*4], t1']);
  });

  it('labels a node with the cheapest rule for each nonterminal', () => {
    const analysis = preset('bu-ladder');
    const tree = analysis.trees[3];
    expect(tree.nodes.map((node) => treeText(node))).toEqual(['y', 'x', '9', 'x * 9', 'y + x * 9', 's = y + x * 9']);
    const labels = analysis.machines.arm.labels[3];
    expect(Object.fromEntries(Object.entries(labels[3]).map(([name, entry]) => [name, entry.cost]))).toEqual({ prod: 1, tmp: 1, reg: 1, op2: 1, mem: 1 });
    expect(ruleText(labels[3].tmp.rule)).toBe('tmp ← reg × odd');
    expect([ruleText(labels[4].tmp.rule), labels[4].tmp.cost, labels[5].stmt.cost]).toEqual(['tmp ← reg + op2', 2, 2]);
    // What the panel and the walkthrough show for the two inner nodes.
    const tried = (node: number) => candidatesAt(analysis.machines.arm, 3, tree.nodes[node]).map((item) => [ruleText(item.rule), item.own, ...item.parts.map((part) => part.cost), item.total, item.kept]);
    expect(tried(3)).toContainEqual(['tmp ← reg × reg', 3, 0, 1, 4, false]);
    expect(tried(3)).toContainEqual(['tmp ← reg × odd', 1, 0, 0, 1, true]);
    expect(tried(4)).toContainEqual(['tmp ← prod + reg', 3, 1, 0, 4, false]);
    expect(tried(4)).toContainEqual(['tmp ← reg + op2', 1, 0, 1, 2, true]);
  });

  it('gives every node of one instruction the same number', () => {
    const analysis = preset('bu-ladder');
    const tiles = (version: BuVersion, statement = 3, machine: MachineId = 'arm') =>
      analysis.trees[statement].nodes.map((node) => `${treeText(node)}: ${analysis.machines[machine].compiled[version].statements[statement].tiles[node.id]}`);
    expect(tiles('munch')).toEqual(['y: 2', 'x: 2', '9: 1', 'x * 9: 2', 'y + x * 9: 2', 's = y + x * 9: 0']);
    expect(tiles('best')).toEqual(['y: 2', 'x: 1', '9: 1', 'x * 9: 1', 'y + x * 9: 2', 's = y + x * 9: 0']);
    // `mov t1, [a + i*4]` covers the load, the sum, the address, the product, i and 4.
    expect(tiles('best', 6, 'x86')).toEqual(['&a: 1', 'i: 1', '4: 1', 'i * 4: 1', '&a + i * 4: 1', '[&a + i * 4]: 1', 'print [&a + i * 4]: 0']);
  });

  it('answers the same from the table as from dynamic programming', () => {
    const analysis = preset('bu-ladder');
    expect(analysis.nodes).toBe(37);
    expect(MACHINES.map((machine) => analysis.machines[machine].tries)).toEqual([1264, 544]);
    expect(MACHINES.map((machine) => [analysis.machines[machine].table.states, analysis.machines[machine].table.entries])).toEqual([[51, 171], [86, 435]]);
    const states = analysis.machines.arm.table.perNode[3];
    expect(states[0]).toBe(states[1]); // y and x: both are variables
    expect(new Set(states).size).toBe(5);
  });

  it('prints the listings of the walkthrough', () => {
    const load = analyzeBursProgram('int a[4];\nint i = 1;\nint v = a[i];');
    expect(lines(load, 'x86', 'single', 3)).toEqual(['mov t1, offset a', 'mov t2, i', 'mov t3, 4', 'imul t2, t3', 'add t1, t2', 'mov v, [t1]']);
    expect(['single', 'best'].map((version) => cost(load, 'x86', version as BuVersion, 3))).toEqual([11, 4]);
    expect(lines(load, 'x86', 'best', 3)).toEqual(['mov v, [a + i*4]']);
    const book = preset('bu-book');
    expect(lines(book, 'x86', 'best', 6)).toEqual(['lea s, [a + b + 10]']);
    expect(lines(book, 'x86', 'best', 7)).toEqual(['mov [c + i*4], b']);
    expect(lines(book, 'arm', 'best', 6)).toEqual(['add t1, a, b', 'add s, t1, #10']);
    const wide = preset('bu-const');
    expect(lines(wide, 'x86', 'best', 5)).toEqual(['lea t1, [x + 70000]', 'print t1']);
    expect(lines(wide, 'arm', 'best', 5)).toEqual(['mov t1, #4464', 'movt t1, #1', 'add t2, x, t1', 'print t2']);
    const two = preset('bu-two');
    expect(lines(two, 'x86', 'best', 4)).toEqual(['mov d, x', 'sub d, y']);
    expect(lines(two, 'x86', 'careless', 4)).toEqual(['sub x, y']);
    const shape = preset('bu-shape');
    expect([3, 4].map((line) => cost(shape, 'x86', 'best', line))).toEqual([2, 1]);
    const steps = bursLesson.walkthrough!.map((item) => item.example ?? '').join('\n');
    for (const text of ['mov  t1, offset a', 'mov  t1, [a + i*4]', 'mla s, x, t1, y', 'add t1, x, x, lsl #3', 'lea s, [a + b + 10]', 'movt t1, #1', '试 544 次规则', '86 个状态，435 格', '查 37 次表']) {
      expect(steps).toContain(text);
    }
  });

  it('follows the cost table, as the exercise says', () => {
    const cheapMla = analyzeBursProgram(`cost mla 1;\n${source('bu-ladder')}`);
    expect(lines(cheapMla, 'arm', 'best', 7)).toEqual(['add t1, x, x, lsl #3', 'add s, y, t1']);
    expect([cost(cheapMla, 'arm', 'munch', 7), cost(cheapMla, 'arm', 'best', 7)]).toEqual([2, 2]);
    const cheapImul = preset('bu-cost');
    expect(lines(cheapImul, 'x86', 'best', 8)).toEqual(['imul t1, [a + i*4], 8', 'mov [a + i*4], t1']);
    expect(cost(cheapImul, 'x86', 'best', 8)).toBe(8);
    const farMemory = analyzeBursProgram(`cost memory 20;\n${source('bu-memory')}`);
    expect(MACHINES.map((machine) => farMemory.machines[machine].runs.best.cost)).toEqual([113, 123]);
  });

  it('does without an instruction that is taken away', () => {
    const analysis = preset('bu-lea');
    expect(lines(analysis, 'x86', 'best', 5)).toEqual(['mov s, x', 'add s, y', 'add s, 10']);
    expect(analyzeBursProgram(source('bu-lea').replace('without lea;\n', '')).machines.x86.runs.best.cost).toBe(4);
    for (const name of INSTRUCTIONS.filter((item) => !REQUIRED.includes(item))) {
      const other = analyzeBursProgram(`without ${name};\n${source('bu-const')}`);
      for (const machine of MACHINES) {
        expect(other.machines[machine].verdicts.best, name).toBe('same');
        expect(other.machines[machine].grammar.rules.some((rule) => rule.ops.includes(name)), name).toBe(false);
      }
    }
  });

  it('names the variable the careless version overwrites', () => {
    const ladder = preset('bu-ladder');
    expect(careless(ladder, 'x86')).toEqual(['different', [37, 56, 37]]);
    expect(ladder.machines.x86.compiled.careless.spoiled).toEqual({ line: 6, variable: 'y', text: 'add y, t1' });
    expect(careless(preset('bu-two'), 'x86')).toEqual(['different', [20, 20, 20]]);
    const memory = preset('bu-memory');
    expect(memory.machines.x86.compiled.careless.spoiled).toMatchObject({ line: 9, variable: 'x' });
    expect(careless(memory, 'x86')).toEqual(['lucky', [101, 20]]);
  });

  it('also notices when the assigned variable itself is overwritten too early', () => {
    const analysis = analyzeBursProgram('int x = 9;\nint y = 4;\nx = (x - y) * x;\nprint(x);');
    expect(lines(analysis, 'x86', 'careless', 3)).toEqual(['sub x, y', 'imul x, x']);
    expect(analysis.machines.x86.compiled.careless.spoiled).toEqual({ line: 3, variable: 'x', text: 'sub x, y' });
    expect(careless(analysis, 'x86')).toEqual(['different', [25]]);
    expect(analysis.machines.x86.runs.best.output).toEqual([45]);
  });

  it('puts a constant into an ARM instruction only when it fits', () => {
    const values = [255, 256, -255, -256, 65535, 65536];
    const analysis = analyzeBursProgram(`int x = 1;\n${values.map((value) => `print(x + ${value < 0 ? `(0 - ${-value})` : value});`).join('\n')}\nint p = 0 - 256;\nint q = 0 - 257;`);
    expect(values.map((_, index) => lines(analysis, 'arm', 'best', index + 2).slice(0, -1))).toEqual([
      ['add t1, x, #255'], ['mov t1, #256', 'add t2, x, t1'], ['sub t1, x, #255'], ['mvn t1, #255', 'add t2, x, t1'],
      ['mov t1, #65535', 'add t2, x, t1'], ['mov t1, #0', 'movt t1, #1', 'add t2, x, t1'],
    ]);
    expect([8, 9].map((line) => lines(analysis, 'arm', 'best', line))).toEqual([['mvn p, #255'], ['mov q, #65279', 'movt q, #65535']]);
    expect(analysis.machines.arm.verdicts.best).toBe('same');
  });

  it('keeps the old value while a statement still reads the variable it assigns', () => {
    const analysis = analyzeBursProgram('int x = 5;\nint y = 2;\nx = x - y;\nx = y - x;\nx = x * x - x;\nprint(x);\nprint(y);');
    expect(analysis.reference.output).toEqual([2, 2]);
    for (const machine of MACHINES) for (const version of BU_CORRECT) expect(analysis.machines[machine].verdicts[version]).toBe('same');
    expect(lines(analysis, 'x86', 'best', 3)).toEqual(["mov x', x", "sub x', y"]);
  });

  it('wraps at 32 bits on both machines and in the reference run', () => {
    const analysis = analyzeBursProgram('int x = 2147483647;\nint y = x + 1;\nprint(y);\nprint(x * 9);\nprint(x * x);\nprint(0 - y);\nprint(y * 8 - 70000);');
    expect(analysis.reference.output).toEqual([-2147483648, 2147483639, 1, -2147483648, -70000]);
    for (const machine of MACHINES) for (const version of BU_CORRECT) expect(analysis.machines[machine].runs[version].output).toEqual(analysis.reference.output);
  });

  it('stops before a statement whose subscript is out of range', () => {
    const analysis = analyzeBursProgram('int a[3] = {1, 2, 3};\nint i = 5;\nprint(a[2]);\na[i] = 4;\nprint(a[0]);');
    expect(analysis.reference).toMatchObject({ output: [3], error: { line: 4, index: 5, array: 'a', length: 3 } });
    for (const machine of MACHINES) expect(analysis.machines[machine].runs.best.output).toEqual([3]);
    expect(analysis.frames.at(-1)!.message).toContain('第 4 行的下标越界，后面的语句都没有执行。');
  });

  it('runs single instructions without knowing the tree', () => {
    const state = (): Cpu => ({ registers: new Map([['a', 7], ['b', 3]]), memory: new Map(), symbols: {}, output: [], reads: 0, writes: 0 });
    const run = (machine: MachineId, instruction: Instruction) => {
      const own = state();
      step(machine, own, instruction);
      return [instructionText(machine, instruction), own.registers.get('a')];
    };
    const reg = (name: string) => ({ kind: 'reg' as const, name });
    expect(run('x86', { op: 'sub', args: [reg('a'), reg('b')] })).toEqual(['sub a, b', 4]);
    expect(run('arm', { op: 'rsb', args: [reg('a'), reg('b'), { kind: 'shifted', name: 'b', by: 3 }] })).toEqual(['rsb a, b, b, lsl #3', 21]);
    expect(run('arm', { op: 'mls', args: [reg('a'), { kind: 'factors', left: 'b', right: 'b' }, reg('a')] })).toEqual(['mls a, b, b, a', -2]);
  });

  it('is never worse than any other cover on random programs, and all correct versions match the reference', { timeout: 60_000 }, () => {
    let compared = 0;
    let stopped = 0;
    let wrong = 0;
    let greedy = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const result = analyzeBurs(randomTreeProgram(seed));
      if (!result.ok) {
        expect(result.issue.message, `seed ${seed}`).toContain('超过本页的 40 个');
        continue;
      }
      const { analysis } = result;
      compared++;
      if (analysis.reference.error) stopped++;
      for (const machine of MACHINES) {
        const own = analysis.machines[machine];
        for (const version of BU_CORRECT) {
          expect(own.verdicts[version], `seed ${seed}, ${machine} ${version}`).toBe('same');
          expect(own.compiled[version].spoiled, `seed ${seed}, ${machine} ${version}`).toBeUndefined();
        }
        if (own.verdicts.careless !== 'same') {
          wrong++;
          expect(own.compiled.careless.spoiled, `seed ${seed}, ${machine}`).toBeDefined();
        }
        analysis.trees.forEach((tree, index) => {
          const least = cheapestByTrying(own.grammar, tree.root);
          const [single, munch, best] = BU_CORRECT.map((version) => own.compiled[version].statements[index].cost);
          expect([best, own.labels[index][tree.root.id].stmt.cost], `seed ${seed}, ${machine}, line ${tree.line}`).toEqual([least, least]);
          expect(Math.min(single, munch), `seed ${seed}, ${machine}, line ${tree.line}`).toBeGreaterThanOrEqual(best);
          if (munch > best) greedy++;
          // `best` comes from the state table; labeling the tree on the spot has to pick the same rules.
          const direct = reduceTree((node, goal) => own.labels[index][node.id][goal], tree.root);
          expect(rulesOf(own.compiled.best.statements[index].derivation), `seed ${seed}, ${machine}, line ${tree.line}`).toBe(rulesOf(direct));
        });
      }
    }
    expect(compared).toBeGreaterThan(390);
    expect(stopped).toBeGreaterThan(30);
    expect(wrong).toBeGreaterThan(200);
    expect(greedy).toBeGreaterThan(80);
  });

  it('explains what this small language leaves out', () => {
    expect(issue('print(x);')).toBe('变量 x 还没有声明。');
    expect(issue('int x = 1;\nif (x) print(x);')).toContain('本页只有一条接一条执行的语句，没有 if。');
    expect(issue('int x = 8 / 2;')).toBe('本页的算式只有 +、− 和 *，没有 /。');
    expect(issue('int *p = 0;')).toBe('本页没有指针，见实验 47。');
    expect(issue('int a[3];\nprint(a);')).toBe('a 是数组，要写出下标，例如 a[0]。');
    expect(issue('without mov;\nprint(1);')).toBe('mov 不能去掉：没有它，有的树就盖不住了。');
    expect(issue('without jmp;\nprint(1);')).toBe('两台机器都没有叫 jmp 的指令。');
    expect(issue('cost lea 21;\nprint(1);')).toBe('代价要写成 1–20 的整数。');
    expect(issue('int x = 1;\ncost lea 2;')).toBe('without 和 cost 要写在程序最前面。');
    expect(issue('int x = 2147483648;')).toBe('本页的 int 是 32 位，整数最大写到 2147483647。');
    expect(issue('int a[4];')).toBe('还没有语句。请写至少一条赋值或 print。');
    expect(issue(Array.from({ length: 17 }, () => 'print(1);').join('\n'))).toBe('最多写 16 条语句，数组声明不算。');
    expect(issue(`int x = 1;\nprint(${Array.from({ length: 21 }, () => 'x').join(' + ')});`)).toBe('这条语句的树有 42 个节点，超过本页的 40 个，请拆成几条。');
    expect(issue(`int x = 1;\nprint(${'('.repeat(40)}x${')'.repeat(40)});`)).toBe('语法嵌套超过 32 层，请缩小示例。');
    expect(issue(' '.repeat(2001))).toBe('教学程序最多 2000 个字符，请缩小示例。');
  });
});
