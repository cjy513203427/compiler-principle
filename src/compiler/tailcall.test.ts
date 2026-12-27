import { describe, expect, it } from 'vitest';
import { analyzeTailCalls, countSites, findCallSites, irText, machineText, type TailCallAnalysis, type TailRun } from './tailcall';
import { imm, preg, runX64, type MInst, type MOp } from './codegen/x64';
import { tailCallPresets } from '../content/tailcall';
import { functionPresets } from '../content/functions';
import { interprocPresets } from '../content/interproc';
import { seededRandom } from '../testing/random';

const analyze = (source: string): TailCallAnalysis => {
  const result = analyzeTailCalls(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
};
const preset = (id: string) => tailCallPresets.find((item) => item.id === id)!.code;
const run = (analysis: TailCallAnalysis, id: TailRun['id']) => analysis.runs.find((item) => item.id === id)!;

/** Every version agrees with the function VM, and the optimized code keeps the promises the page makes. */
function verify(source: string) {
  const analysis = analyze(source);
  const base = run(analysis, 'vm');
  for (const row of analysis.runs.slice(1)) {
    const label = `${row.id}\n${source}`;
    expect(row.fault, label).toBeUndefined();
    if (row.outcome === 'skipped') { expect(analysis.machineIssue, label).toBeTruthy(); continue; }
    if (row.outcome === 'unknown') expect(base.limited || row.limited, label).toBe(true);
    else expect(row.outcome, label).toBe('same');
  }
  expect(findCallSites(analysis.rewritten).filter((site) => site.kind === 'self'), source).toEqual([]);
  if (analysis.machine) {
    const { optimized } = analysis.machine;
    for (const layout of analysis.layouts.filter((item) => item.redZone)) {
      const [start, end] = optimized.ranges[layout.fn];
      const body = optimized.code.slice(start, end);
      expect(body.some((instruction) => instruction.role === 'frame'), `${layout.fn}\n${source}`).toBe(false);
      expect(body.filter((instruction) => instruction.op !== 'label').map(machineText).join('\n'), source).not.toMatch(/rbp/);
    }
  }
  if (analysis.runs.every((row) => !row.limited && row.outcome !== 'skipped')) {
    const [ir, tre, x64, opt] = (['ir', 'tre', 'x64', 'x64opt'] as const).map((id) => run(analysis, id));
    expect(tre.calls, source).toBeLessThanOrEqual(ir.calls);
    expect(tre.maxDepth, source).toBeLessThanOrEqual(ir.maxDepth);
    expect(opt.calls, source).toBeLessThanOrEqual(x64.calls);
    expect(opt.maxDepth, source).toBeLessThanOrEqual(x64.maxDepth);
    // A trap stops with frames still standing; a tail jump has already torn its frame down, so only a
    // program that runs to the end executes no more frame instructions after the optimization.
    if (!x64.error) expect(opt.frameOps!, source).toBeLessThanOrEqual(x64.frameOps!);
    // The IR and the machine code make the same calls, so their counts agree.
    expect([x64.calls, x64.maxDepth], source).toEqual([ir.calls, ir.maxDepth]);
  }
  return analysis;
}

describe('every version behaves like the function VM', () => {
  it('holds for the presets of labs 16, 23 and 31', () => {
    for (const { code } of [...tailCallPresets, ...functionPresets, ...interprocPresets])
      if (analyzeTailCalls(code).ok) verify(code);
  });

  it('holds on seeded random programs with tail calls, swaps, mutual recursion, prints and traps', () => {
    const random = seededRandom(3107);
    let swaps = 0, jumps = 0, leaves = 0, traps = 0, limited = 0, rescued = 0, notTail = 0;
    for (let round = 0; round < 150; round++) {
      const count = 1 + random(3);
      const arity = Array.from({ length: count }, () => 2 + random(2));
      const lines: string[] = [];
      for (let index = 0; index < count; index++) {
        const names = ['n', 'a', 'b'].slice(0, arity[index]);
        const atom = () => (random(4) ? names[random(names.length)] : String(random(5)));
        const expression = (depth: number): string =>
          depth <= 0 || random(2) ? atom() : `(${expression(depth - 1)} ${['+', '-', '*', '/'][random(4)]} ${expression(depth - 1)})`;
        // Every call lowers n, so even mutual recursion ends; the other arguments are often a permutation.
        const call = (callee: number) => {
          const params = names.slice(1, arity[index]);
          const rest = callee === index && random(2)
            ? [...params.slice(1), params[0]]
            : Array.from({ length: arity[callee] - 1 }, () => (random(3) ? names[1 + random(names.length - 1)] : expression(1)));
          return `f${callee}(${['n - 1', ...rest].join(', ')})`;
        };
        lines.push(`int f${index}(${names.map((name) => `int ${name}`).join(', ')}) {`);
        if (random(3) === 0) { lines.push(`  int r = ${expression(2)};`); names.push('r'); }
        if (random(4) === 0) lines.push(`  print(${expression(1)});`);
        if (random(4) === 0) lines.push('  int c = 0;', `  while (c < ${1 + random(3)}) {`, `    a = a + ${expression(1)};`, '    c = c + 1;', '  }');
        lines.push('  if (n <= 0) {', `    return ${expression(2)};`, '  }');
        const callee = random(3) ? index : random(count);
        switch (random(6)) {
          case 0: case 1: lines.push(`  return ${call(callee)};`); break;
          case 2: lines.push(`  return ${call(callee)} + ${expression(1)};`); break;
          case 3: lines.push(`  int s = ${call(callee)};`, '  return s;'); break;
          case 4: lines.push(`  ${call(callee)};`, `  return ${expression(1)};`); break;
          default: lines.push(`  return ${expression(2)};`);
        }
        lines.push('}');
      }
      lines.push(`int x = ${random(5)};`);
      for (let statement = 0; statement < 1 + random(3); statement++) {
        const callee = random(count);
        const depth = random(4) === 0 ? 25 + random(20) : random(8);
        const args = Array.from({ length: arity[callee] - 1 }, () => (random(2) ? 'x' : String(random(5))));
        lines.push(`print(f${callee}(${[depth, ...args].join(', ')}));`);
      }
      const analysis = verify(lines.join('\n'));
      if (analysis.rewrites.some((rewrite) => rewrite.temporaries.length)) swaps++;
      if (analysis.layouts.some((layout) => layout.tailJumps)) jumps++;
      if (analysis.layouts.some((layout) => layout.becameLeaf && layout.redZone)) leaves++;
      if (analysis.runs[0].error) traps++;
      if (analysis.runs[0].limited) limited++;
      if (analysis.runs[0].limited && run(analysis, 'x64opt').halted) rescued++;
      notTail += countSites(analysis, 'none');
    }
    // The generator must reach every path. Seed 3107 gives 28 swaps, 18 jumps, 82 leaves, 35 traps, 30 limited,
    // 10 rescued and 378 calls that are not tail calls; seeds 1-5 give at least 22, 21, 68, 23, 26, 10 and 377.
    expect(swaps).toBeGreaterThan(10);
    expect(jumps).toBeGreaterThan(8);
    expect(leaves).toBeGreaterThan(30);
    expect(traps).toBeGreaterThan(10);
    expect(limited).toBeGreaterThan(10);
    expect(rescued).toBeGreaterThan(4);
    expect(notTail).toBeGreaterThan(150);
  });
});

describe('teaching claims hold for the presets', () => {
  it('accumulator sum: one call, depth 2, frame instructions 60 → 5, stack 728 → 72 bytes', () => {
    const analysis = verify(preset('tail-sum'));
    expect(analysis.sites.map((site) => site.kind)).toEqual(['self', 'none']);
    expect(analysis.runs.map((row) => row.calls)).toEqual([11, 11, 1, 11, 1]);
    expect(analysis.runs.map((row) => row.maxDepth)).toEqual([12, 12, 2, 12, 2]);
    expect([run(analysis, 'x64').frameOps, run(analysis, 'x64opt').frameOps]).toEqual([60, 5]);
    expect([run(analysis, 'x64').stackBytes, run(analysis, 'x64opt').stackBytes]).toEqual([728, 72]);
    const sum = analysis.layouts.find((layout) => layout.fn === 'sum')!;
    expect(sum).toMatchObject({ leaf: true, becameLeaf: true, redZone: true, slots: 5, frameOps: [5, 0] });
    expect(analysis.rewritten.get('sum')!.code.map(irText)).toEqual([
      'Lstart:', 't0 = n#0 == 0', 'ifFalse t0 goto L6', 'return acc#1', 'L6:', 't1 = n#0 - 1', 't2 = acc#1 + n#0', 'n#0 = t1', 'acc#1 = t2', 'goto Lstart',
    ]);
  });

  it('fact is not a tail call because of the multiplication, but an accumulator makes it a loop; fact2 is one', () => {
    const analysis = verify(preset('tail-fact'));
    const kinds = Object.fromEntries(analysis.sites.filter((site) => site.fn !== '@main').map((site) => [site.fn, site.kind]));
    expect(kinds).toEqual({ fact: 'accumulate', fact2: 'self' });
    expect(analysis.sites.find((site) => site.fn === 'fact')!.reason).toContain('n#0 * t2');
    expect(analysis.runs.map((row) => row.calls)).toEqual([12, 12, 2, 12, 2]);
    expect(analysis.plans.map((plan) => [plan.fn, plan.accepted])).toEqual([['fact', true]]);
    // Written by hand or by the compiler, both functions end up as the same loop.
    expect(analysis.rewritten.get('fact')!.code.map(irText)).toEqual([
      'acc = 1', 'Lstart:', 't0 = n#0 <= 1', 'ifFalse t0 goto L6', 'return acc', 'L6:', 't1 = n#0 - 1', 'acc = acc * n#0', 'n#0 = t1', 'goto Lstart',
    ]);
  });

  it('swapping arguments needs a temporary, as in the parallel copy of lab 15', () => {
    const analysis = verify(preset('tail-swap'));
    expect(analysis.rewrites).toEqual([{ fn: 'pick', sites: 1, moves: [['n#2 = t1', 'tc0 = a#0', 'a#0 = b#1', 'b#1 = tc0']], temporaries: ['tc0'] }]);
    expect(run(analysis, 'vm').output).toEqual([2]);
  });

  it('even and odd jump to each other: only the optimized machine code finishes even(41)', () => {
    const analysis = verify(preset('tail-mutual'));
    expect(countSites(analysis, 'sibling')).toBe(2);
    expect(analysis.rewrites).toEqual([]);
    for (const id of ['vm', 'ir', 'tre', 'x64'] as const) expect(run(analysis, id)).toMatchObject({ limited: true, output: [true], maxDepth: 32 });
    expect(run(analysis, 'x64opt')).toMatchObject({ halted: true, output: [true, false], calls: 2, maxDepth: 2, outcome: 'unknown' });
    // Each of the 42 calls of even(41) and the 11 of even(10) arrives at a label, by call or by jump.
    const { entries } = analysis.machine!.optimized.execution;
    expect(entries.even + entries.odd).toBe(53);
  });

  it('sq is a leaf from the start and needs no frame', () => {
    const analysis = verify(preset('leaf-square'));
    const sq = analysis.layouts.find((layout) => layout.fn === 'sq')!;
    expect(sq).toMatchObject({ leaf: true, becameLeaf: false, redZone: true, slots: 2 });
    expect([run(analysis, 'x64').frameOps, run(analysis, 'x64opt').frameOps]).toEqual([25, 5]);
    const [start, end] = analysis.machine!.optimized.ranges.sq;
    expect(analysis.machine!.optimized.code.slice(start, end).map(machineText)).toContain('mov QWORD PTR [rsp - 8], rdi');
  });

  it('a hundred levels finish only after the rewrite', () => {
    const analysis = verify(preset('tail-deep'));
    expect(run(analysis, 'vm').limited).toBe(true);
    expect(run(analysis, 'tre')).toMatchObject({ halted: true, output: [5050], calls: 1 });
    expect(run(analysis, 'x64opt')).toMatchObject({ halted: true, output: [5050], calls: 1, maxDepth: 2 });
  });

  it('the division by zero still happens in the loop, and the leaf aligns rsp only on the trap path', () => {
    const analysis = verify(preset('tail-trap'));
    for (const row of analysis.runs) expect(row.error?.message).toBe('整数除法的除数不能为 0。');
    const [start, end] = analysis.machine!.optimized.ranges.down;
    const text = analysis.machine!.optimized.code.slice(start, end).map(machineText);
    const at = text.indexOf('sub rsp, 8');
    expect(text.slice(at - 1, at + 3)).toEqual(['.Ldown_div:', 'sub rsp, 8', 'mov rdi, 1', 'call __mc_trap']);
  });

  it('a copy into a local still leaves a tail call; adding 0 does not', () => {
    const analysis = verify(preset('tail-copy'));
    const kinds = Object.fromEntries(analysis.sites.filter((site) => site.fn !== '@main').map((site) => [site.fn, site.kind]));
    expect(kinds).toEqual({ walk: 'self', plus: 'accumulate' });
  });

  it('the function of lecture 39 needs its caller: only then is x known to stay between 1 and 5', () => {
    const analysis = verify(preset('tail-book'));
    expect(analysis.plans[0]).toMatchObject({ fn: 'fact', operator: '*', accepted: true });
    expect(analysis.plans[0].checks.map((check) => [check.kind, check.range])).toEqual([['term', [2, 5]], ['base', [1, 1]]]);
    expect(run(analysis, 'tre')).toMatchObject({ output: [120], calls: 1, maxDepth: 2 });
    // With another caller x may be 0 or less, and then nothing is known about the product.
    const other = verify(`${preset('tail-book')}\nprint(fact(0 - 3));`);
    expect(other.plans[0].accepted).toBe(false);
  });

  it('another order overflows where the program did not, so the rewrite is refused', () => {
    const analysis = verify(preset('tail-order'));
    expect(analysis.rewrites).toEqual([]);
    expect(analysis.plans[0].checks.filter((check) => !check.ok).map((check) => check.operand)).toEqual([{ kind: 'ref', name: expect.stringMatching(/^m#/) }]);
    expect(run(analysis, 'vm').output).toEqual([Number.MAX_SAFE_INTEGER]);
    expect(analysis.forced).toEqual([{ fn: 'total', output: [], error: '计算结果超出安全整数范围。', limited: false, same: false }]);
  });

  it('fib: the second call becomes a loop, the first stays, as in GCC and Clang', () => {
    const analysis = verify(preset('tail-fib'));
    expect(analysis.sites.map((site) => site.kind)).toEqual(['none', 'accumulate', 'none']);
    expect(analysis.runs.map((row) => row.calls)).toEqual([67, 67, 34, 67, 34]);
    expect(run(analysis, 'vm').output).toEqual([21]);
  });

  it('records frames from the first site to the final comparison', () => {
    const analysis = verify(preset('tail-mutual'));
    expect(analysis.frames[0].kind).toBe('initial');
    expect(analysis.frames.at(-1)!.kind).toBe('complete');
    expect(analysis.frames.filter((frame) => frame.kind === 'site')).toHaveLength(analysis.sites.length);
    expect(analysis.frames.filter((frame) => frame.kind === 'layout')).toHaveLength(analysis.layouts.length);
  });
});

describe('accumulators', () => {
  const plan = (body: string, call = 'f(5)') => analyze(`int f(int n) {\n  if (n <= 0) {\n    return 1;\n  }\n${body}\n}\nprint(${call});`);
  const why = (body: string) => plan(body).sites[0].reason;

  it('refuses what is not a chain of one associative operator', () => {
    expect(why('  return n - f(n - 1);')).toContain('只有加法和乘法');
    expect(why('  return 2 * f(n - 1) + 1;')).toContain('既有加法又有乘法');
    expect(why('  int r = f(n - 1);\n  return r + r;')).toContain('不止一次用到调用的结果');
    expect(why('  int r = f(n - 1);\n  int q = r + n;\n  return q + r;')).toContain('不止一次用到调用的结果');
    // f(n − 1) has read n − 1 already when m changes; moved in front of the call, the change would come too early.
    expect(why('  int m = n - 1;\n  int r = f(m);\n  m = m + 2;\n  return r + m;')).toContain('当实参传出去');
    expect(plan('  print(f(n - 1));\n  return 2;').sites[0].kind).toBe('none');
  });

  it('takes longer chains, copies and work between the call and the operator', () => {
    for (const body of ['  return 3 * f(n - 1) * n;', '  int r = f(n - 1);\n  int k = n + 4;\n  int s = r * k;\n  return s;', '  if (n > 3) {\n    return f(n - 2);\n  }\n  return f(n - 1) * n;']) {
      const analysis = verify(`int f(int n) {\n  if (n <= 0) {\n    return 1;\n  }\n${body}\n}\nprint(f(6));`);
      expect(analysis.plans[0].accepted, body).toBe(true);
      expect(run(analysis, 'tre').calls, body).toBe(1);
    }
  });

  it('keeps prints, possible divisions by zero and mixed operators as they are', () => {
    expect(plan('  print(n);\n  return n + f(n - 1);').plans[0].disturbance).toMatchObject({ fn: 'f', why: 'print' });
    expect(plan('  return n + f(n / (n - 2));').plans[0].disturbance).toMatchObject({ why: 'division' });
    // n is at least 1 here, so this division cannot fail.
    expect(plan('  return 60 / n + f(n - 1);').plans[0].accepted).toBe(true);
    expect(plan('  if (n > 2) {\n    return n + f(n - 1);\n  }\n  return n * f(n - 1);').plans[0]).toMatchObject({ conflict: true, accepted: false });
    const called = analyze('int g(int n) {\n  print(n);\n  return n;\n}\nint f(int n) {\n  if (n <= 0) {\n    return 1;\n  }\n  return g(n) + f(n - 1);\n}\nprint(f(3));');
    expect(called.plans[0].disturbance).toMatchObject({ fn: 'g', why: 'print' });
  });

  it('never changes a program, not even where numbers get as large as they can', () => {
    const random = seededRandom(39);
    const seen = { accepted: 0, refused: 0, overflow: 0, saved: 0, inner: 0 };
    for (let round = 0; round < 400; round++) {
      const operator = random(2) ? '+' : '*';
      const big = operator === '+' ? '9007199254740991' : '94906265';
      const value = () => [String(random(4)), 'n', 'k', `(n + ${random(3)})`, `(n * ${1 + random(3)})`, `(${big} / ${1 + random(4)})`, big, `(k - n)`, `(0 - ${big})`, `(k / ${random(5) ? 1 + random(3) : 'n'})`][random(10)];
      const lines = ['int f(int n, int k) {', `  if (n ${['<=', '==', '<'][random(3)]} ${random(2)}) {`, `    return ${random(3) ? String(random(3)) : value()};`, '  }'];
      if (random(4) === 0) lines.push(`  int t = ${value()};`, `  if (n == ${1 + random(4)}) {`, `    t = ${value()};`, '  }', `  k = t;`);
      const rest = random(3) ? 'k' : value();
      const self = `f(n - 1, ${rest})`;
      if (random(6) === 0) lines.push(`  if (n > ${1 + random(4)}) {`, `    return f(n - ${1 + random(2)}, k);`, '  }');
      if (random(8) === 0) { lines.push(`  return f(n - 1, k) ${operator} f(n - 2, k);`); seen.inner++; }
      else lines.push([`  return ${value()} ${operator} ${self};`, `  return ${self} ${operator} ${value()};`, `  int r = ${self};\n  int s = ${value()};\n  return s ${operator} r;`, `  return ${value()} ${operator} (${self} ${operator} ${value()});`][random(4)]);
      lines.push('}', `print(f(${random(7)}, ${[String(random(5)), big, `0 - ${1 + random(4)}`][random(3)]}));`);
      if (random(3) === 0) lines.push(`print(f(${random(5)}, ${random(4)}));`);
      const analysis = verify(lines.join('\n'));
      for (const item of analysis.plans) seen[item.accepted ? 'accepted' : 'refused']++;
      if (analysis.plans.some((item) => item.accepted) && run(analysis, 'vm').error) seen.overflow++;
      if (analysis.forced.some((item) => !item.same)) seen.saved++;
    }
    // Seed 39 gives 228 accepted, 172 refused, 54 accepted ones that overflow, 13 saved by the refusal and 42 like fib.
    expect(seen.accepted).toBeGreaterThan(150);
    expect(seen.refused).toBeGreaterThan(100);
    expect(seen.overflow).toBeGreaterThan(30);
    expect(seen.saved).toBeGreaterThan(6);
    expect(seen.inner).toBeGreaterThan(25);
  });
});

describe('limits of the machine code', () => {
  it('skips both machine versions when a function has more than six parameters', () => {
    const source = 'int wide(int a, int b, int c, int d, int e, int f, int g) {\n  return a + g;\n}\nprint(wide(1, 2, 3, 4, 5, 6, 7));';
    const analysis = verify(source);
    expect(analysis.machineIssue).toContain('wide');
    expect(analysis.machine).toBeUndefined();
    expect(analysis.runs.filter((row) => row.outcome === 'skipped').map((row) => row.id)).toEqual(['x64', 'x64opt']);
  });

  it('keeps the frame of a leaf whose variables do not fit in the red zone', () => {
    const locals = Array.from({ length: 16 }, (_, index) => `  int v${index} = a + ${index};`).join('\n');
    const analysis = verify(`int big(int a) {\n${locals}\n  return v15;\n}\nprint(big(1));`);
    const big = analysis.layouts.find((layout) => layout.fn === 'big')!;
    expect(big.leaf).toBe(true);
    expect(big.slots * 8).toBeGreaterThan(128);
    expect(big.redZone).toBe(false);
    expect(run(analysis, 'x64opt').frameOps).toBe(run(analysis, 'x64').frameOps);
  });

  it('renames a user function that would clash with main or the runtime', () => {
    const analysis = verify('int main(int n) {\n  return n + 1;\n}\nprint(main(2));');
    expect(analysis.layouts.map((layout) => layout.label)).toEqual(['main', '_main']);
    expect(run(analysis, 'x64opt').output).toEqual([3]);
  });
});

describe('the simulator checks calls inside the program', () => {
  const at = (ops: MOp[]): MInst[] => ops.map((op) => ({ ...op, origin: -1, role: 'abi' }) as MInst);
  const caller: MOp[] = [
    { op: 'label', name: 'main' }, { op: 'push', reg: preg('rbp') }, { op: 'mov', dst: preg('rbp'), src: preg('rsp') },
    { op: 'call', target: 'f' }, { op: 'pop', reg: preg('rbp') }, { op: 'ret' },
  ];

  it('faults when a function returns without restoring a callee-saved register', () => {
    const result = runX64(at([...caller, { op: 'label', name: 'f' }, { op: 'mov', dst: preg('rbx'), src: imm(1n) }, { op: 'ret' }]), { record: false });
    expect(result.fault).toContain('rbx');
  });

  it('faults on a red-zone slot more than 128 bytes below rsp', () => {
    const result = runX64(at([...caller, { op: 'label', name: 'f' }, { op: 'store', dst: { kind: 'red', offset: 136 }, src: preg('rdi') }, { op: 'ret' }]), { record: false });
    expect(result.fault).toContain('136');
  });

  it('counts red-zone slots in the stack depth and stops at the depth limit', () => {
    const leaf = runX64(at([...caller, { op: 'label', name: 'f' }, { op: 'mov', dst: preg('rax'), src: imm(1n) },
      { op: 'store', dst: { kind: 'red', offset: 24 }, src: preg('rax') }, { op: 'ret' }]), { record: false });
    expect(leaf).toMatchObject({ halted: true, userCalls: 1, maxDepth: 2, stackBytes: 8 + 8 + 24 });
    const endless = runX64(at([...caller, { op: 'label', name: 'f' }, { op: 'push', reg: preg('rbp') }, { op: 'call', target: 'f' }]), { record: false, depthLimit: 5 });
    expect(endless).toMatchObject({ limited: true, userCalls: 4, maxDepth: 5 });
  });
});
