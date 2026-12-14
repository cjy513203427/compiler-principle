import { describe, expect, it } from 'vitest';
import { flowCheckPresets } from '../content/flowcheck';
import { FLOW_LIMITS, FLOW_MODES, analyzeFlow, analyzeFlowProgram, isFlowError, type FlowAnalysis, type FlowMode } from './flowcheck';

const analyze = (source: string): FlowAnalysis => {
  const result = analyzeFlow(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
};
const preset = (id: string) => flowCheckPresets.find((p) => p.id === id)!.code;
const verdicts = (a: FlowAnalysis) => FLOW_MODES.map((mode) => a.verdicts[mode]);
const messages = (a: FlowAnalysis, mode: FlowMode = 'java') => a.checks[mode].issues.map((i) => i.message);
const compileError = (source: string) => {
  const result = analyzeFlow(source);
  expect(result.ok, source).toBe(false);
  return result.ok ? '' : result.issue.message;
};

describe('control-flow checks: presets', () => {
  it('reports the verdicts the page describes', () => {
    // any, java, noconst, allconst
    const expected: Record<string, string[]> = {
      'fc-sign': ['missed', 'caught', 'caught', 'caught'],
      'fc-loop': ['passed', 'passed', 'conservative', 'passed'],
      'fc-unreach': ['passed', 'conservative', 'conservative', 'conservative'],
      'fc-ifconst': ['passed', 'conservative', 'conservative', 'conservative'],
      'fc-assign': ['missed', 'caught', 'caught', 'caught'],
      'fc-break': ['passed', 'passed', 'conservative', 'passed'],
      'fc-loopvar': ['passed', 'conservative', 'conservative', 'conservative'],
      'fc-place': ['caught', 'caught', 'caught', 'caught'],
    };
    for (const p of flowCheckPresets) expect(verdicts(analyze(p.code)), p.id).toEqual(expected[p.id]);
  });

  it('finds a missing return where sign(0) falls off the end', () => {
    const a = analyze(preset('fc-sign'));
    expect(messages(a)).toEqual(['函数 sign 有的路径走到末尾也没有 return；每条路径都要返回一个值。']);
    expect(a.checks.java.issues[0].line).toBe(8);
    expect(a.run.output).toEqual(['1', '-1']);
    expect(a.run.stop).toMatchObject({ kind: 'error', flow: 'return', line: 8 });
    expect(a.summary).toEqual({ functions: 1, unset: 0, issues: 1 });
    // The else-if merges first, then the outer if, both at the closing brace.
    const merges = a.checks.java.events.filter((e) => e.kind === 'merge');
    expect(merges.map((e) => (e.kind === 'merge' ? [e.at, e.line] : []))).toEqual([[5, 7], [3, 7]]);
  });

  it('reports both unreachable statements and their causes', () => {
    const a = analyze(preset('fc-unreach'));
    expect(messages(a)).toEqual([
      '第 4 行的语句执行不到：前面第 3 行的 return 已经离开了这里。',
      '第 14 行的语句执行不到：第 7 行的 while 条件是常量 true，又没有能走到的 break，循环永远出不来。',
    ]);
    // Without constant conditions the loop may end, so print(99) runs and countdown can fall off its end.
    expect(messages(a, 'noconst')[1]).toBe('函数 countdown 有的路径走到末尾也没有 return；每条路径都要返回一个值。');
    expect(a.run.output).toEqual(['8', '2', '1', '0']);
  });

  it('looks at a constant if for definite assignment but not for reachability', () => {
    const a = analyze(preset('fc-ifconst'));
    expect(messages(a)).toEqual(['函数 one 有的路径走到末尾也没有 return；每条路径都要返回一个值。']);
    expect(messages(a, 'allconst')).toEqual(['第 11 行的分支执行不到：第 11 行 if 的条件是常量 false。']);
    expect(messages(a, 'noconst')).toEqual([
      '函数 one 有的路径走到末尾也没有 return；每条路径都要返回一个值。',
      '第 14 行读 x，可有的路径走到这里时还没给它赋值。',
    ]);
    expect(a.run.output).toEqual(['3']);
  });

  it('carries assignments out of a while (true) through its breaks only', () => {
    const a = analyze(preset('fc-break'));
    expect(a.checks.java.total).toBe(0);
    expect(messages(a, 'noconst')).toEqual(['第 11 行读 found，可有的路径走到这里时还没给它赋值。']);
    const exit = a.checks.java.events.find((e) => e.kind === 'exit')!;
    expect(exit).toMatchObject({ at: 4, line: 10, constant: true, breaks: 1, reach: true });
    const frame = a.frames.find((f) => f.kind === 'event' && f.event.kind === 'exit')!;
    expect(frame.message).toBe('离开第 4 行的循环：条件是常量 true，不会因为条件为假而离开，只能从 1 个能走到的 break 出来。');
    expect(a.frames.at(-1)!.message).toContain('本页的检查通过了。运行时读变量 25 次，每次都已经有值。检查保证了这一点');
    expect(a.run.output).toEqual(['8']);
  });

  it('does not count assignments in a loop body after the loop', () => {
    const a = analyze(preset('fc-loopvar'));
    expect(messages(a)).toEqual(['第 11 行读 last，可有的路径走到这里时还没给它赋值。']);
    const exit = a.checks.java.events.find((e) => e.kind === 'exit')!;
    expect(exit.kind === 'exit' && exit.dropped.map((v) => a.program.vars[v].name)).toEqual(['last']);
    expect(a.run.output).toEqual(['3']);
  });

  it('rejects a break written in a function called from a loop', () => {
    const a = analyze(preset('fc-place'));
    expect(messages(a)).toEqual(['第 4 行的 break 不在循环里；break 和 continue 只能写在本函数的循环里。']);
    expect(a.run.output).toEqual(['1', '2', '3']);
    expect(a.run.stop).toMatchObject({ kind: 'error', flow: 'place', line: 4 });
  });

  it('solves the challenge', () => {
    const added = analyze(preset('fc-sign').replace('  }\n}\nprint', '  }\n  return 0;\n}\nprint'));
    expect(verdicts(added)).toEqual(['passed', 'passed', 'passed', 'passed']);
    expect(added.run.output).toEqual(['1', '-1', '0']);
    const otherwise = analyze(preset('fc-sign').replace('} else if (n < 0) {', '} else {'));
    expect(otherwise.checks.java.total).toBe(0);
    expect(otherwise.run.output).toEqual(['1', '-1', '-1']);
  });

  it('replays the page check with a frame per event plus two summaries', () => {
    for (const p of flowCheckPresets) {
      const a = analyze(p.code);
      expect(a.frames.length, p.id).toBe(a.checks.java.events.length + 2);
      expect(a.frames.at(-1)!.kind).toBe('compare');
      for (const frame of a.frames) expect(frame.message, p.id).not.toBe('');
      expect(a.checks.java.hidden).toBe(0);
    }
  });
});

describe('control-flow checks: rules', () => {
  it('keeps JLS asymmetries between if and while', () => {
    // A constant false while makes its body unreachable; a constant false if does not.
    expect(messages(analyze('var x = 1;\nwhile (false) {\n  x = 2;\n}\nprint(x);'))).toEqual(['第 2 行的循环体执行不到：第 2 行 while 的条件是常量 false。']);
    expect(analyze('if (false) {\n  print(1);\n}').checks.java.total).toBe(0);
    // Definite assignment is vacuous where a constant condition never goes.
    expect(analyze('var x;\nif (false) {\n  print(x);\n}').checks.java.total).toBe(0);
    expect(messages(analyze('var x;\nif (false) {\n  print(x);\n}'), 'noconst')).toEqual(['第 3 行读 x，可有的路径走到这里时还没给它赋值。']);
    // 1 < 2 is a constant expression too; 1 / 0 == 0 is not.
    expect(messages(analyze('func f() {\n  while (1 < 2) {\n  }\n}\nprint(1);'))).toEqual([]);
    const divide = analyze('func f() {\n  while (1 / 0 == 0) {\n  }\n}\nprint(f());');
    expect(messages(divide)).toEqual(['函数 f 有的路径走到末尾也没有 return；每条路径都要返回一个值。']);
    expect(divide.run.stop).toMatchObject({ kind: 'error', flow: null, message: '整数除法的除数不能为 0。' });
    expect(divide.verdicts.java).toBe('unknown');
  });

  it('rejects two ifs that together cover every value', () => {
    const a = analyze('func sign(n) {\n  if (n >= 0) {\n    return 1;\n  }\n  if (n < 0) {\n    return -1;\n  }\n}\nprint(sign(3));\nprint(sign(-3));');
    expect(a.verdicts.java).toBe('conservative');
    expect(a.run.output).toEqual(['1', '-1']);
  });

  it('breaks out of the inner loop only and resets a variable declared in a loop', () => {
    const nested = analyze(
      'var i = 0;\nvar seen;\nwhile (i < 2) {\n  i = i + 1;\n  while (true) {\n    seen = i;\n    break;\n  }\n  print(seen);\n}\nprint(seen);',
    );
    expect(messages(nested)).toEqual(['第 11 行读 seen，可有的路径走到这里时还没给它赋值。']);
    expect(nested.run.output).toEqual(['1', '2', '2']);
    const fresh = analyze('var i = 0;\nwhile (i < 2) {\n  var t;\n  if (i == 1) {\n    print(t);\n  }\n  t = i;\n  i = i + 1;\n}');
    expect(messages(fresh)).toEqual(['第 5 行读 t，可有的路径走到这里时还没给它赋值。']);
    expect(fresh.verdicts.java).toBe('caught');
    expect(fresh.run.stop).toMatchObject({ kind: 'error', flow: 'assign', line: 5 });
  });

  it('treats the end of every path after return, break and continue as assigning everything', () => {
    const a = analyze('func f(c) {\n  var x;\n  if (c) {\n    x = 1;\n  } else {\n    return 0;\n  }\n  return x;\n}\nprint(f(true));\nprint(f(false));');
    expect(a.checks.java.total).toBe(0);
    expect(a.run.output).toEqual(['1', '0']);
  });

  it('reports a misplaced return and continue and keeps checking', () => {
    const a = analyze('func f() {\n  continue;\n  return 1;\n}\nreturn 2;\nprint(f());');
    expect(messages(a)).toEqual([
      '第 2 行的 continue 不在循环里；break 和 continue 只能写在本函数的循环里。',
      '第 5 行：顶层不能写 return；return 只能写在函数里。',
    ]);
    expect(a.run.stop).toMatchObject({ kind: 'error', flow: 'place', line: 5 });
  });

  it('only lets the any way of checking miss errors, and finds a reachable return enough', () => {
    const a = analyze('func f(n) {\n  if (n > 0) {\n    return n;\n  }\n}\nprint(f(0));');
    expect(a.checks.any.total).toBe(0);
    expect(a.verdicts.any).toBe('missed');
    expect(a.verdicts.java).toBe('caught');
    expect(analyze('func f() {\n  print(1);\n}\nprint(f());').checks.any.total).toBe(1);
  });

  it('stops at the run limits', () => {
    expect(analyze('var i = 0;\nwhile (true) {\n  i = i + 1;\n}').run.stop).toEqual({ kind: 'limit', what: 'steps' });
    const deep = analyze('func f(n) {\n  return f(n + 1);\n}\nprint(f(0));');
    expect(deep.run.stop).toEqual({ kind: 'limit', what: 'calls' });
    expect(deep.checks.java.total).toBe(0);
    expect(deep.verdicts.java).toBe('passed');
    expect(analyze('var i = 0;\nwhile (i < 100) {\n  print(i);\n  i = i + 1;\n}').run.stop).toEqual({ kind: 'limit', what: 'output' });
    expect(analyze('while (true) {\n}\nprint(1);').verdicts.java).toBe('unknown');
  });

  it('caps the replay and the error list', () => {
    const many = analyze('var x = 1;\n' + 'if(x>0){}\n'.repeat(190));
    expect(many.checks.java.events.length).toBeLessThanOrEqual(FLOW_LIMITS.events + 1);
    expect(many.checks.java.hidden).toBeGreaterThan(0);
    const reads = Array.from({ length: 24 }, (_, i) => `var u${i};`).join('\n') + '\n' + Array.from({ length: 24 }, (_, i) => `print(u${i});`).join('\n');
    const errors = analyze(reads);
    expect(errors.checks.java.issues.length).toBe(FLOW_LIMITS.issues);
    expect(errors.checks.java.total).toBe(24);
  });
});

describe('control-flow checks: the dialect', () => {
  it('resolves names before checking', () => {
    expect(compileError('var g = 1;\nfunc f() {\n  return g;\n}')).toBe('函数里看不到顶层的变量 g；本页的函数只能用自己的形参和变量。');
    expect(compileError('print(f(1));')).toBe('没有叫 f 的函数。');
    expect(compileError('func f(a) {\n  return a;\n}\nprint(f());')).toBe('f 需要 1 个实参，这里给了 0 个。');
    expect(compileError('func f() {\n  return 1;\n}\nprint(f);')).toBe('f 是函数，只能调用，不能当值用。');
    expect(compileError('func f() {\n  return 1;\n}\nvar f = 2;')).toBe('f 已经是函数名，不能再当变量名。');
    expect(compileError('var a = 1;\nif (true) {\n  var a = 2;\n}')).toBe('a 已经在第 1 行声明过；本页不允许同名的名字遮住外面的名字。');
    expect(compileError('var a = 1;\nprint(a(2));')).toBe('a 是变量，不是函数；本页只能按函数名调用。');
    expect(compileError('func f() {\n  return 1;\n}\nfunc f() {\n  return 2;\n}')).toBe('函数 f 已经在第 1 行定义过。');
    expect(compileError('if (true) {\n  func f() {\n    return 1;\n  }\n}')).toBe('函数只能写在最外层，不能写在函数、语句块、if 或 while 里。');
    expect(compileError('var break = 1;')).toBe('这里需要名字：ASCII 标识符，不能是 func、var、break 或 continue。');
    expect(compileError('print(y);')).toBe('y 还没有声明；名字要先声明再使用。');
    expect(compileError('{\n  var t = 1;\n}\nprint(t);')).toBe('t 还没有声明；名字要先声明再使用。');
    expect(compileError(Array.from({ length: 13 }, (_, i) => `func f${i}() {\n  return ${i};\n}`).join('\n'))).toBe('最多定义 12 个函数。');
  });

  it('keeps runtime type errors apart from control-flow errors', () => {
    const a = analyze('var x = 1;\nif (x) {\n  print(1);\n}');
    expect(a.run.stop).toMatchObject({ kind: 'error', flow: null, message: '条件必须是真假值（true 或 false）。' });
    expect(a.verdicts.java).toBe('passed');
    expect(isFlowError(a.run.stop)).toBe(false);
  });
});

/* ------------------------------------------------------------ random programs */

function mulberry(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generate(seed: number): string {
  const rnd = mulberry(seed);
  const pick = <V,>(xs: V[]) => xs[Math.floor(rnd() * xs.length)];
  let serial = 0;
  const fns: { name: string; params: number }[] = [];
  const out: string[] = [];
  const value = (scope: string[], callable: typeof fns, depth = 0): string => {
    const r = rnd();
    if (r < 0.3 || !scope.length) return String(Math.floor(rnd() * 7) - 2);
    if (r < 0.75 || depth > 1) return pick(scope);
    if (r < 0.85 && callable.length) {
      const f = pick(callable);
      return `${f.name}(${Array.from({ length: f.params }, () => value(scope, callable, depth + 1)).join(', ')})`;
    }
    return `${value(scope, callable, depth + 1)} ${pick(['+', '-'])} ${value(scope, callable, depth + 1)}`;
  };
  const condition = (scope: string[], callable: typeof fns) => {
    const r = rnd();
    if (r < 0.08) return 'true';
    if (r < 0.14) return 'false';
    if (r < 0.17) return '1 < 2';
    return `${value(scope, callable)} ${pick(['<', '>', '==', '!=', '<=', '>='])} ${value(scope, callable)}`;
  };
  // Variables declared without a value; assignments prefer them, so some paths assign and others do not.
  const pending: string[] = [];
  const statements = (scope: string[], callable: typeof fns, inFn: boolean, loops: number, depth: number, pad: string): string[] => {
    const lines: string[] = [];
    const count = 1 + Math.floor(rnd() * 3);
    const own = [...scope];
    const target = () => {
      const open = pending.filter((name) => own.includes(name));
      return open.length && rnd() < 0.7 ? pick(open) : pick(own);
    };
    for (let k = 0; k < count; k++) {
      const r = rnd();
      if (r < 0.14) {
        const name = `v${serial++}`;
        lines.push(`${pad}var ${name} = ${value(own, callable)};`);
        own.push(name);
      } else if (r < 0.26) {
        const name = `v${serial++}`;
        lines.push(`${pad}var ${name};`);
        own.push(name);
        pending.push(name);
      } else if (r < 0.42 && own.length) {
        lines.push(`${pad}${target()} = ${value(own, callable)};`);
      } else if (r < 0.5) {
        lines.push(`${pad}print(${value(own, callable)});`);
      } else if (r < 0.66 && depth < 3) {
        lines.push(`${pad}if (${condition(own, callable)}) {`, ...statements(own, callable, inFn, loops, depth + 1, pad + '  '));
        if (rnd() < 0.5) lines.push(`${pad}} else {`, ...statements(own, callable, inFn, loops, depth + 1, pad + '  '));
        lines.push(`${pad}}`);
      } else if (r < 0.76 && depth < 3) {
        const counter = `c${serial++}`;
        lines.push(`${pad}var ${counter} = 0;`);
        own.push(counter);
        const limit = 1 + Math.floor(rnd() * 3);
        if (rnd() < 0.6) lines.push(`${pad}while (${counter} < ${limit}) {`, `${pad}  ${counter} = ${counter} + 1;`);
        else lines.push(`${pad}while (true) {`, `${pad}  ${counter} = ${counter} + 1;`, `${pad}  if (${counter} > ${limit}) {`, `${pad}    break;`, `${pad}  }`);
        lines.push(...statements(own, callable, inFn, loops + 1, depth + 1, pad + '  '), `${pad}}`);
      } else if (r < 0.86) {
        // A return inside a function; elsewhere a print.
        lines.push(inFn ? `${pad}return ${value(own, callable)};` : `${pad}print(${value(own, callable)});`);
      } else if (r < 0.94) {
        // break or continue inside a loop; elsewhere an assignment.
        if (loops) lines.push(`${pad}${rnd() < 0.6 ? 'break' : 'continue'};`);
        else if (own.length) lines.push(`${pad}${target()} = ${value(own, callable)};`);
      } else if (r < 0.95) {
        // Rarely, a statement in the wrong place.
        lines.push(`${pad}${loops ? (inFn ? 'print(0)' : 'return 0') : inFn ? pick(['break', 'continue']) : pick(['break', 'continue', 'return 0'])};`);
      } else {
        lines.push(`${pad}print(${value(own, callable)});`);
      }
    }
    return lines;
  };
  const functions = Math.floor(rnd() * 3);
  for (let f = 0; f < functions; f++) {
    const params = Math.floor(rnd() * 3);
    const names = Array.from({ length: params }, (_, i) => `p${f}x${i}`);
    out.push(`func f${f}(${names.join(', ')}) {`, ...statements(names, [...fns], true, 0, 1, '  '));
    if (rnd() < 0.5) out.push(`  return ${value(names, [...fns])};`);
    out.push('}');
    fns.push({ name: `f${f}`, params });
  }
  out.push(...statements([], fns, false, 0, 0, ''));
  for (const f of fns) out.push(`print(${f.name}(${Array.from({ length: f.params }, () => String(Math.floor(rnd() * 5) - 1)).join(', ')}));`);
  return out.join('\n');
}

describe('control-flow checks: random programs', () => {
  it('never lets a program through that hits a control-flow error, except the any way of checking', () => {
    const stats = { programs: 0, rejected: 0, caught: 0, conservative: 0, anyMissed: 0, flowErrors: 0 };
    for (let seed = 1; stats.programs < 400; seed++) {
      const source = generate(seed);
      if (source.length > 2000) continue;
      const result = analyzeFlow(source);
      expect(result.ok, source).toBe(true);
      if (!result.ok) continue;
      const a = result.analysis;
      stats.programs++;
      const flow = isFlowError(a.run.stop);
      if (flow) stats.flowErrors++;
      for (const mode of ['java', 'noconst', 'allconst'] as const)
        if (!a.checks[mode].total) expect(flow, `${mode}\n${source}`).toBe(false);
      // Every control-flow error at run time is one the page reported, at the same place.
      if (flow && a.run.stop.kind === 'error' && a.checks.java.total < FLOW_LIMITS.issues) {
        const { flow: kind, node } = a.run.stop;
        expect(a.checks.java.issues.some((i) => i.kind === kind && i.node === node), source).toBe(true);
      }
      // Whatever this page accepts, one path being enough accepts too.
      if (!a.checks.java.total) expect(a.checks.any.total, source).toBe(0);
      if (a.checks.java.total) stats.rejected++;
      if (a.verdicts.java === 'caught') stats.caught++;
      if (a.verdicts.java === 'conservative') stats.conservative++;
      if (a.verdicts.any === 'missed') stats.anyMissed++;
      // The same input gives the same analysis.
      if (seed % 50 === 0) expect(analyzeFlowProgram(source).frames.map((f) => f.message)).toEqual(a.frames.map((f) => f.message));
    }
    // With these seeds: 156 caught, 73 rejected although the run had no error, 6 missed by the any way.
    expect(stats.caught).toBeGreaterThan(100);
    expect(stats.conservative).toBeGreaterThan(50);
    expect(stats.anyMissed).toBeGreaterThan(3);
    expect(stats.rejected).toBeLessThan(stats.programs);
  });
});
