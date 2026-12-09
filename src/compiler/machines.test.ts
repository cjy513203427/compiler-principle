import { describe, expect, it } from 'vitest';
import { compile } from './index';
import { presets } from '../content/lessons';
import { machinePresets } from '../content/machines';
import { seededRandom } from '../testing/random';
import { DIVIDE_BY_ZERO } from './operations';
import {
  analyzeMachines,
  registerText,
  stackText,
  verifyStack,
  MACHINE_BUDGET,
  type MachineAnalysis,
  type StackInstruction,
} from './machines';

const options = { fold: false, propagate: false, dead: false };
const preset = (id: string) => machinePresets.find((item) => item.id === id)!.code;

function verify(source: string): MachineAnalysis {
  const result = compile(source, options);
  expect(result.diagnostic?.stage === 'vm' || !result.diagnostic, `${result.diagnostic?.message}\n${source}`).toBe(true);
  const baseline = result.baseline!;
  const analysis = analyzeMachines(source, result.syntax!.ast, result.semantic!, baseline);
  const { code, stackRun: stack, registerRun: register } = analysis;
  // Both machines agree with the lab 06 VM; only an execution limit may leave it open.
  expect(analysis.outcomes.stack).not.toBe('different');
  expect(analysis.outcomes.register).not.toBe('different');
  if (!stack.limited && !register.limited && !baseline.limited) expect(analysis.outcomes).toEqual({ stack: 'same', register: 'same' });
  // Every instruction is reachable, statements leave the operand stack empty, and the run never goes deeper than the verifier said.
  expect(code.depths.every((depth) => depth >= 0)).toBe(true);
  code.stack.forEach((instruction, pc) => {
    if (instruction.op === 'STORE' || instruction.op === 'PRINT' || instruction.op === 'JF') expect(code.depths[pc]).toBe(1);
    if (instruction.op === 'HALT') expect(code.depths[pc]).toBe(0);
  });
  expect(stack.deepest).toBeLessThanOrEqual(code.maxStack);
  // Temporaries never outnumber the cells the operand stack needed, and register code is never longer.
  expect(code.registers - code.slots.length).toBeLessThanOrEqual(code.maxStack);
  expect(code.register.length).toBeLessThanOrEqual(code.stack.length);
  if (!stack.limited && !register.limited) {
    // The same computations, jumps and prints run; only the instructions that move values differ.
    expect(register.executed).toBeLessThanOrEqual(stack.executed);
    for (const kind of ['compute', 'jump', 'print', 'halt'] as const) expect(register.kinds[kind]).toBe(stack.kinds[kind]);
    expect(register.kinds.move).toBeLessThanOrEqual(stack.kinds.move);
    // An error in a right operand stops the stack machine after it pushed the left constant, while the register
    // machine reads that constant only in the instruction that never ran.
    if (stack.error) expect(register.constants).toBeLessThanOrEqual(stack.constants);
    else expect(register.constants).toBe(stack.constants);
    expect(register.reads + register.writes).toBeLessThanOrEqual(stack.reads + stack.writes);
    expect(register.output).toEqual(stack.output);
    expect(register.error?.message).toBe(stack.error?.message);
    expect(register.final.slice(0, code.slots.length)).toEqual(stack.final);
    // Both runs split into the same statements, so every segment gets a frame unless the replay was cut.
    if (!analysis.framesTruncated) expect(analysis.frames.filter((frame) => frame.kind === 'run').length).toBeGreaterThan(0);
  }
  // Without temporaries in variables or labels as instructions it never runs more than lab 06's VM; after an error
  // it may, because it pushed a left operand that lab 06 would only have loaded in the instruction that failed.
  if (!baseline.limited && !stack.error) expect(stack.executed).toBeLessThanOrEqual(baseline.steps.length - 1);
  expect(analysis.frames.at(-1)!.kind).toBe('complete');
  return analysis;
}

describe('stack and register machines', () => {
  it('compiles the book examples to the listings the lesson shows', () => {
    const analysis = verify(preset('machines-book'));
    const { code } = analysis;
    expect(code.stack.map((instruction) => stackText(instruction, code))).toEqual([
      'PUSH 1', 'STORE 0', 'LOAD 0', 'PUSH 2', 'ADD', 'STORE 1', 'PUSH 2', 'PUSH 3', 'PUSH 5', 'MUL', 'ADD', 'PRINT', 'LOAD 1', 'PRINT', 'HALT',
    ]);
    expect(code.register.map((instruction) => registerText(instruction, code))).toEqual([
      'LOADK r0, 1', 'ADD r1, r0, 2', 'MUL r2, 3, 5', 'ADD r2, 2, r2', 'PRINT r2', 'PRINT r1', 'HALT',
    ]);
    expect([code.stackBytes, code.registerBytes, code.maxStack, code.registers]).toEqual([24, 28, 3, 3]);
    expect(code.depths.slice(0, 6)).toEqual([0, 1, 0, 1, 2, 1]);
    expect(analysis.stackRun.output).toEqual([17, 3]);
    expect([analysis.stackRun.executed, analysis.registerRun.executed]).toEqual([15, 7]);
  });

  it('counts the loop the lesson works through', () => {
    const { code, stackRun, registerRun, frames } = verify(preset('machines-loop'));
    expect(code.register.map((instruction) => registerText(instruction, code))).toEqual([
      'LOADK r0, 0', 'LOADK r1, 0', 'LT r2, r1, 10', 'JF r2, 7', 'ADD r0, r0, r1', 'ADD r1, r1, 1', 'JMP 2', 'PRINT r0', 'HALT',
    ]);
    expect(code.stack.slice(4, 17).map((instruction) => stackText(instruction, code))).toEqual([
      'LOAD 1', 'PUSH 10', 'LT', 'JF 17', 'LOAD 0', 'LOAD 1', 'ADD', 'STORE 0', 'LOAD 1', 'PUSH 1', 'ADD', 'STORE 1', 'JMP 4',
    ]);
    expect([stackRun.executed, registerRun.executed]).toEqual([141, 56]);
    expect([stackRun.kinds.move, registerRun.kinds.move]).toEqual([87, 2]);
    expect([stackRun.kinds.compute, stackRun.kinds.jump]).toEqual([31, 21]);
    expect([code.stackBytes, code.registerBytes]).toEqual([37, 36]);
    expect(stackRun.output).toEqual([45]);
    // One frame per statement, then one per executed statement, then the comparison.
    expect(frames.filter((frame) => frame.kind === 'compile').length).toBe(7);
    const run = frames.filter((frame) => frame.kind === 'run');
    expect(run[2]).toMatchObject({ text: 'while (i < 10)', stack: [{ text: 'LOAD 1' }, { text: 'PUSH 10' }, { text: 'LT' }, { text: 'JF 17' }] });
    expect(run[3]).toMatchObject({ text: 'sum = sum + i;', register: [{ text: 'ADD r0, r0, r1', reading: 'sum = sum + i', write: { index: 0, value: 0 } }] });
    expect(frames.at(-1)!.message).toContain('141');
  });

  it('needs more bytes for a deep expression although it runs fewer instructions', () => {
    const { code, stackRun, registerRun } = verify(preset('machines-deep'));
    expect([code.maxStack, code.registers, code.slots.length]).toEqual([4, 7, 4]);
    expect([code.stackBytes, code.registerBytes]).toEqual([41, 52]);
    expect(code.register.slice(4, 12).map((instruction) => registerText(instruction, code))).toEqual([
      'ADD r4, r0, r1', 'ADD r5, r2, r3', 'MUL r4, r4, r5', 'SUB r5, r0, r1', 'SUB r6, r2, r3', 'MUL r5, r5, r6', 'SUB r4, r4, r5', 'PRINT r4',
    ]);
    expect(stackRun.deepest).toBe(4);
    expect([stackRun.executed, registerRun.executed]).toEqual([25, 13]);
  });

  it('writes results straight into the variable, copies with MOVE and stops both machines at the same error', () => {
    const copy = verify(preset('machines-copy'));
    expect(copy.code.register.map((instruction) => registerText(instruction, copy.code))).toEqual(['LOADK r0, 5', 'MOVE r1, r0', 'MOVE r2, r1', 'ADD r0, r2, 0', 'PRINT r0', 'HALT']);
    const flag = verify(preset('machines-flag'));
    expect(flag.code.register.map((instruction) => registerText(instruction, flag.code))).toContain('GT r0, r1, 10');
    expect(flag.stackRun.output).toEqual([12]);
    expect(verify(preset('machines-collatz')).registerRun.output).toEqual([8]);
    const trap = verify(preset('machines-trap'));
    expect(trap.stackRun.output).toEqual([4, 6, 12]);
    expect(trap.stackRun.error?.message).toBe(DIVIDE_BY_ZERO);
    expect(trap.registerRun.error?.message).toBe(DIVIDE_BY_ZERO);
    expect(trap.outcomes).toEqual({ stack: 'same', register: 'same' });
    const last = trap.frames.filter((frame) => frame.kind === 'run').at(-1)!;
    expect(last).toMatchObject({ text: 'print(12 / i);', error: DIVIDE_BY_ZERO });
  });

  it('stops both machines at the budget and leaves the comparison open', () => {
    const analysis = verify('int i = 0;\nwhile (true) {\n  i = i + 1;\n}');
    expect(analysis.stackRun.limited && analysis.registerRun.limited).toBe(true);
    expect(analysis.stackRun.executed).toBe(MACHINE_BUDGET);
    expect(analysis.outcomes).toEqual({ stack: 'unknown', register: 'unknown' });
    // A constant condition still needs a register, because JF names one.
    expect(analysis.code.register.map((instruction) => registerText(instruction, analysis.code))).toContain('LOADK r1, true');
  });

  it('runs a program whose constants do not fit the encoding, without counting bytes', () => {
    const source = `print(${Array.from({ length: 300 }, (_, index) => index + 1).join(' + ')});`;
    const analysis = verify(source);
    expect(analysis.code.constants.length).toBe(300);
    expect(analysis.code.stackBytes).toBeUndefined();
    expect(analysis.code.encodingIssue).toBeTruthy();
    expect(analysis.stackRun.output).toEqual([45150]);
  });

  it('rejects stack code whose depth disagrees between paths or underflows', () => {
    const at = { stmt: 0, node: 0 };
    const merge: StackInstruction[] = [{ op: 'PUSH', k: 0, ...at }, { op: 'JF', target: 3, ...at }, { op: 'PUSH', k: 0, ...at }, { op: 'HALT', ...at }];
    expect(() => verifyStack(merge)).toThrow(/PC 3/);
    expect(() => verifyStack([{ op: 'ADD', ...at }, { op: 'HALT', ...at }])).toThrow(/PC 0/);
  });

  it('holds for every Mini C preset', () => {
    for (const { code } of [...presets, ...machinePresets]) if (compile(code, options).ir) verify(code);
  });

  it('holds on seeded random programs with nested blocks, loops, negation and errors', () => {
    const random = seededRandom(3207);
    const pick = <T,>(list: T[]) => list[random(list.length)];
    const totals = { halted: 0, errors: 0, limited: 0, temps: 0, deeper: 0 };
    for (let sample = 0; sample < 200; sample++) {
      let counters = 0;
      const int = (depth: number): string => {
        const kind = depth <= 0 ? 0 : random(5);
        if (kind === 0) return pick(['a', 'b', 'c', '0', '1', '2', '7', 'n']);
        if (kind === 1) return `-${int(depth - 1)}`;
        return `(${int(depth - 1)} ${pick(['+', '-', '*', '/'])} ${int(depth - 1)})`;
      };
      const bool = (depth: number): string => {
        const kind = depth <= 0 ? random(2) : random(4);
        if (kind === 0) return pick(['f', 'true', 'false']);
        if (kind === 1) return `(${int(1)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${int(1)})`;
        if (kind === 2) return `(${bool(depth - 1)} == ${bool(depth - 1)})`;
        return `(${int(2)} != ${int(1)})`;
      };
      const statement = (depth: number): string[] => {
        const kind = random(depth >= 2 ? 4 : 7);
        if (kind === 0) return [`${pick(['a', 'b', 'c'])} = ${int(3)};`];
        if (kind === 1) return [`f = ${bool(2)};`];
        if (kind === 2) return [`print(${random(3) ? int(3) : bool(1)});`];
        if (kind === 3) return ['{', `  int a = ${int(2)};`, `  print(a ${pick(['+', '*'])} b);`, '}'];
        if (kind === 4) {
          const then = statement(depth + 1);
          const otherwise = random(2) ? statement(depth + 1) : [];
          return [`if (${bool(2)}) {`, ...then, ...(otherwise.length ? ['} else {', ...otherwise] : []), '}'];
        }
        if (kind === 5 && counters < 3) {
          const counter = `k${counters++}`;
          return [`${counter} = 0;`, `while (${counter} < ${pick(['3', '5', 'n'])}) {`, ...statement(depth + 1), ...statement(depth + 1), `  ${counter} = ${counter} + 1;`, '}'];
        }
        // Rarely a loop whose condition may never turn false, so the budget is reached too.
        return random(6) ? [`n = n - 1;`] : ['while (f == f) {', '  n = n + 1;', '}'];
      };
      const source = [
        `int a = ${pick(['0', '1', '3'])};`,
        `int b = ${pick(['2', '-1'])};`,
        `int c = ${pick(['0', '5'])};`,
        `int n = ${pick(['2', '4'])};`,
        `bool f = ${pick(['true', 'false'])};`,
        'int k0 = 0;',
        'int k1 = 0;',
        'int k2 = 0;',
        ...statement(0),
        ...statement(0),
        ...statement(0),
        ...statement(0),
        'print(a + b + c);',
      ].join('\n');
      const analysis = verify(source);
      if (analysis.stackRun.halted) totals.halted++;
      if (analysis.stackRun.error) totals.errors++;
      if (analysis.stackRun.limited) totals.limited++;
      if (analysis.code.registers > analysis.code.slots.length + 1) totals.temps++;
      if (analysis.code.maxStack >= 4) totals.deeper++;
    }
    // The checks above mean little unless every kind of ending is reached. Seed 3207 gives 100 programs that halt,
    // 78 that stop on an error, 22 that reach the budget, 191 that need two or more temporaries and 97 whose operand
    // stack gets 4 deep; seeds 1-5 give at least 101, 64, 18, 187 and 90.
    expect(totals.halted).toBeGreaterThan(80);
    expect(totals.errors).toBeGreaterThan(50);
    expect(totals.limited).toBeGreaterThan(12);
    expect(totals.temps).toBeGreaterThan(150);
    expect(totals.deeper).toBeGreaterThan(70);
  });
});
