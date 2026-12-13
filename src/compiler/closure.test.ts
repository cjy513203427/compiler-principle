import { describe, expect, it } from 'vitest';
import { closurePresets } from '../content/closure';
import {
  CLOSURE_LIMITS,
  STRATEGIES,
  analyzeClosureProgram,
  analyzeClosures,
  checkClosures,
  parseClosures,
  runReference,
  runStrategy,
  type ClosureAnalysis,
} from './closure';

const preset = (id: string) => analyzeClosureProgram(closurePresets.find((p) => p.id === id)!.code);
const modes = (a: ClosureAnalysis) => Object.fromEntries(a.program.vars.filter((v) => v.owner !== 0).map((v) => [v.name, v.mode]));
const outputs = (a: ClosureAnalysis) => Object.fromEntries(STRATEGIES.map((s) => [s, a.runs[s].output.join(',')]));
const issue = (source: string) => {
  const result = analyzeClosures(source);
  return result.ok ? undefined : result.issue.message;
};

describe('closure presets', () => {
  it('boxes the counter and shows the access link reading a frame that is gone', () => {
    const a = preset('clo-counter');
    expect(a.reference.output).toEqual(['11', '12', '101', '13']);
    expect(modes(a)).toMatchObject({ start: 'frame', count: 'box', next: 'frame' });
    expect(a.verdicts).toEqual({ link: 'different', copy: 'same', analysis: 'same', boxall: 'same' });
    expect(a.runs.link.output).toEqual(['11', '12', '101', '102']);
    expect(a.runs.link.incident).toMatchObject({ kind: 'dangling', line: 5 });
    expect(a.runs.analysis.counts).toMatchObject({ closures: 2, boxes: 2, copied: 0, shared: 2, heapCells: 6 });
    expect(a.runs.boxall.counts).toMatchObject({ boxes: 6, heapCells: 10 });
    expect(a.reference.violations).toEqual([]);
  });

  it('copies a variable that is only read', () => {
    const a = preset('clo-adder');
    expect(modes(a)).toMatchObject({ n: 'copy', add: 'frame', x: 'frame' });
    expect(outputs(a)).toEqual({ link: '2,2,20', copy: '4,11,18', analysis: '4,11,18', boxall: '4,11,18' });
    expect(a.runs.analysis.counts).toMatchObject({ boxes: 0, copied: 2, heapCells: 4 });
    expect(a.runs.boxall.counts.boxes).toBe(8);
  });

  it('shares one box between two closures; copies drift apart', () => {
    const a = preset('clo-shared');
    expect(modes(a).total).toBe('box');
    expect(a.verdicts).toEqual({ link: 'same', copy: 'different', analysis: 'same', boxall: 'same' });
    expect(a.runs.copy.output).toEqual(['5', '5']);
    expect(a.runs.copy.incident).toMatchObject({ kind: 'split', line: 10 });
    expect(a.runs.link.counts.dangling).toBe(0);
  });

  it('boxes a variable the outer function assigns after the closure is made', () => {
    const a = preset('clo-later');
    expect(modes(a).x).toBe('box');
    expect(a.program.vars.find((v) => v.name === 'x')!.assigns).toEqual([{ fn: 1, line: 7 }]);
    expect(outputs(a)).toEqual({ link: '2', copy: '1', analysis: '2', boxall: '2' });
  });

  it('gives every loop iteration its own variables', () => {
    const a = preset('clo-loop');
    expect(modes(a)).toMatchObject({ acc: 'frame', i: 'frame', k: 'copy', prev: 'copy' });
    expect(a.reference.output).toEqual(['60']);
    expect(a.runs.link.stop).toEqual({ kind: 'limit', what: 'calls' });
    expect(a.runs.link.incident).toMatchObject({ kind: 'reuse', line: 9 });
    expect(a.verdicts).toMatchObject({ link: 'different', copy: 'same', analysis: 'same' });
    expect(a.runs.analysis.counts).toMatchObject({ closures: 4, copied: 8, boxes: 0 });
    expect(a.runs.boxall.counts.boxes).toBe(15);
  });

  it('carries variables through the middle function', () => {
    const a = preset('clo-nested');
    const middle = a.program.functions.findIndex((f) => f.name === 'middle');
    const inner = a.program.functions.findIndex((f) => f.name === 'inner');
    const names = (ids: number[]) => ids.map((v) => a.program.vars[v].name);
    expect(names(a.program.info[middle].direct)).toEqual([]);
    expect(names(a.program.info[middle].free)).toEqual(['a', 'hits']);
    expect(names(a.program.info[inner].free)).toEqual(['a', 'hits', 'b']);
    expect(modes(a)).toMatchObject({ a: 'copy', hits: 'box', b: 'copy' });
    expect(outputs(a)).toEqual({ link: '102,104,2', copy: '111,112,0', analysis: '111,112,2', boxall: '111,112,2' });
    expect(a.runs.link.incident).toMatchObject({ kind: 'dangling', frame: middle });
  });

  it('lets a recursive inner function call itself without capturing itself', () => {
    const a = preset('clo-recursive');
    const go = a.program.functions.findIndex((f) => f.name === 'go');
    expect(a.program.uses.filter((u) => u.how === 'self').map((u) => u.name)).toEqual(['go']);
    expect(a.program.info[go].free.map((v) => a.program.vars[v].name)).toEqual(['n', 'total']);
    expect(outputs(a)).toEqual({ link: '55', copy: '55', analysis: '55', boxall: '55' });
    // The copy is wrong inside, but nobody reads the frame's copy again.
    expect(a.runs.copy.incident).toMatchObject({ kind: 'split', line: 8 });
    expect(a.frames.at(-1)!.message).toContain('输出碰巧一致');
  });

  it('copies function values into the composed closure', () => {
    const a = preset('clo-compose');
    expect(a.reference.output).toEqual(['11', '4', '7']);
    expect(a.runs.link.stop).toMatchObject({ kind: 'error', line: 4, message: '被调用的不是函数。' });
    expect(a.verdicts).toMatchObject({ copy: 'same', analysis: 'same', boxall: 'same' });
    expect(a.runs.analysis.counts).toMatchObject({ closures: 4, copied: 8, boxes: 0, heapCells: 12 });
  });

  it('answers the challenge: without the assignment nothing needs a box', () => {
    const code = closurePresets.find((p) => p.id === 'clo-shared')!.code.replace('total = total + k;\n    return total;', 'return total + k;');
    const a = analyzeClosureProgram(code);
    expect(modes(a).total).toBe('copy');
    expect(a.runs.analysis.counts.boxes).toBe(0);
    expect(outputs(a)).toEqual({ link: '5,5', copy: '5,5', analysis: '5,5', boxall: '5,5' });
  });

  it('replays resolution, free variables, the decision, the run and the comparison in order', () => {
    for (const p of closurePresets) {
      const a = analyzeClosureProgram(p.code);
      const kinds = a.frames.map((f) => f.kind);
      const order = ['resolve', 'free', 'decide', 'run', 'compare'];
      expect(kinds.map((k) => order.indexOf(k)), p.id).toEqual([...kinds.map((k) => order.indexOf(k))].sort((x, y) => x - y));
      expect(kinds.at(-1)).toBe('compare');
      expect(a.reference.violations, p.id).toEqual([]);
      expect(a.verdicts.analysis, p.id).toBe('same');
      expect(a.verdicts.boxall, p.id).toBe('same');
      expect(p.code.length).toBeLessThanOrEqual(2000);
    }
    const first = preset('clo-counter').frames;
    expect(first[0].message).toContain('引用消解：makeCounter 里用到 2 个名字');
    expect(first.find((f) => f.kind === 'decide')!.message).toContain('声明以后还会被赋值的有 count（next 第 5 行）');
    const nested = preset('clo-nested');
    const free = nested.frames.flatMap((f) => (f.kind === 'free' ? [nested.program.functions[f.fn].name] : []));
    expect(free).toEqual(['inner', 'middle']);
  });
});

describe('closure dialect', () => {
  it('reports what the dialect does not allow', () => {
    expect(issue('print(x);')).toBe('x 还没有声明；名字要先声明再使用。');
    expect(issue('var x = 1;\nfunc f() {\n  var x = 2;\n  return x;\n}')).toBe('x 已经在第 1 行声明过；本页不允许同名的名字遮住外面的名字。');
    expect(issue('func f() {\n  return 1;\n}\nf = 2;')).toBe('f 是函数，不能给它赋值。');
    expect(issue('func f(n) {\n  if (n > 0) {\n    return 1;\n  }\n}')).toBe('函数 f 有的路径走到末尾也没有 return；每条路径都要返回一个值。');
    expect(issue('return 1;')).toBe('顶层不能写 return；return 只能写在函数里。');
    expect(issue('var x = 1;\nx + 1;')).toBe('独立表达式语句必须是函数调用。');
    expect(issue('var func = 1;')).toBe('这里需要名字：ASCII 标识符，不能是 func 或 var。');
    const deep = 'func a() {\n func b() {\n  func c() {\n   func d() {\n    func e() {\n     return 1;\n    }\n    return 1;\n   }\n   return 1;\n  }\n  return 1;\n }\n return 1;\n}';
    expect(issue(deep)).toBe('函数最多套 4 层。');
    expect(issue('var x = 1;\nwhile (x < 3) {\n  var x = 2;\n}')).toContain('已经在第 1 行声明过');
  });

  it('stops every strategy at the same runtime error as the reference', () => {
    const cases: [string, string][] = [
      ['var x = 3;\nx(1);', '被调用的不是函数。'],
      ['func f(a) {\n  return a;\n}\nprint(f(1, 2));', 'f 需要 1 个实参，这里给了 2 个。'],
      ['var x = 1;\nif (x) {\n  print(1);\n}', '条件必须是真假值（true 或 false）。'],
      ['func f() {\n  return 1;\n}\nprint(f);', 'print 只能输出整数和真假值，不能输出函数。'],
      ['var z = 0;\nprint(1 / z);', '整数除法的除数不能为 0。'],
      ['func f() {\n  return 1;\n}\nprint(f + 1);', '算术操作数不是整数。'],
    ];
    for (const [code, message] of cases) {
      const a = analyzeClosureProgram(code);
      expect(a.reference.stop, code).toMatchObject({ kind: 'error', message });
      for (const s of STRATEGIES) expect(a.runs[s].stop, `${code} ${s}`).toEqual(a.reference.stop);
    }
  });

  it('compares functions by identity and stops at the limits', () => {
    const same = analyzeClosureProgram('func make() {\n  func g() {\n    return 1;\n  }\n  return g;\n}\nvar a = make();\nvar b = make();\nprint(a == a);\nprint(a == b);\nprint(a != 1);');
    for (const s of STRATEGIES) expect(same.runs[s].output, s).toEqual(['true', 'false', 'true']);
    const deep = analyzeClosureProgram('func f(n) {\n  return f(n + 1);\n}\nprint(f(0));');
    expect(deep.reference.stop).toEqual({ kind: 'limit', what: 'calls' });
    expect(deep.verdicts.analysis).toBe('unknown');
    const long = analyzeClosureProgram('var i = 0;\nwhile (true) {\n  i = i + 1;\n}');
    expect(long.reference.stop).toEqual({ kind: 'limit', what: 'steps' });
    expect(long.runs.analysis.counts.steps).toBe(CLOSURE_LIMITS.steps + 1);
    const loud = analyzeClosureProgram('var i = 0;\nwhile (i < 100) {\n  print(i);\n  i = i + 1;\n}');
    expect(loud.reference.stop).toEqual({ kind: 'limit', what: 'output' });
    expect(loud.reference.output).toHaveLength(CLOSURE_LIMITS.output);
  });

  it('records at most the event limit and keeps counting', () => {
    const a = analyzeClosureProgram('func make(k) {\n  func g() {\n    return k;\n  }\n  return g;\n}\nvar i = 0;\nwhile (i < 300) {\n  var f = make(i);\n  i = i + f() - i + 1;\n}\nprint(i);');
    expect(a.runs.analysis.events).toHaveLength(CLOSURE_LIMITS.events);
    expect(a.runs.analysis.hidden).toBeGreaterThan(0);
    expect(a.runs.analysis.counts.closures).toBe(300);
    expect(a.frames.filter((f) => f.kind === 'run')).toHaveLength(CLOSURE_LIMITS.events);
  });
});

/* ------------------------------------------------------------- random programs */

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Ty = 'int' | 'f0' | 'f1';
interface Name {
  name: string;
  ty: Ty;
  assignable: boolean;
}
const FN_RETURN: Record<Exclude<Ty, 'int'>, Ty> = { f0: 'int', f1: 'int' };

/** Programs of the closure dialect that resolve and type-check; they may still run into limits. */
function randomProgram(seed: number): string {
  const random = rng(seed);
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
  let serial = 0;
  let functions = 0;
  const fresh = (prefix: string) => `${prefix}${++serial}`;
  const lines: string[] = [];
  const emit = (depth: number, text: string) => lines.push(`${'  '.repeat(depth)}${text}`);

  const valueOf = (scope: Name[], ty: Ty, depth: number): string => {
    const names = scope.filter((n) => n.ty === ty);
    if (ty === 'int') {
      const roll = random();
      if (depth > 1 || roll < 0.3) return names.length && random() < 0.6 ? pick(names).name : String(Math.floor(random() * 10));
      if (roll < 0.55) return `${valueOf(scope, 'int', depth + 1)} ${pick(['+', '-', '*'])} ${valueOf(scope, 'int', depth + 1)}`;
      const callees = scope.filter((n) => n.ty !== 'int');
      if (!callees.length) return String(Math.floor(random() * 10));
      return call(scope, pick(callees), depth + 1);
    }
    return pick(names).name;
  };
  const call = (scope: Name[], callee: Name, depth: number) =>
    callee.ty === 'f0' ? `${callee.name}()` : `${callee.name}(${valueOf(scope, 'int', depth)})`;

  const statements = (scope: Name[], depth: number, fnDepth: number, budget: number) => {
    for (let k = 0; k < budget; k++) {
      const roll = random();
      const assignable = scope.filter((n) => n.assignable);
      if (roll < 0.22) {
        const ty = pick<Ty>(['int', 'int', ...(['f0', 'f1'] as Ty[]).filter((t) => scope.some((other) => other.ty === t))]);
        const name = fresh('v');
        emit(depth, `var ${name} = ${valueOf(scope, ty, 0)};`);
        scope.push({ name, ty, assignable: true });
      } else if (roll < 0.42 && assignable.length) {
        const target = pick(assignable);
        emit(depth, `${target.name} = ${target.ty === 'int' ? `${target.name} + ${valueOf(scope, 'int', 1)}` : valueOf(scope, target.ty, 0)};`);
      } else if (roll < 0.55) {
        emit(depth, `print(${valueOf(scope, 'int', 0)});`);
      } else if (roll < 0.72 && fnDepth < 3 && functions < 12) {
        func(scope, depth, fnDepth + 1);
      } else if (roll < 0.82) {
        const counter = fresh('i');
        emit(depth, `var ${counter} = 0;`);
        scope.push({ name: counter, ty: 'int', assignable: false });
        emit(depth, `while (${counter} < ${1 + Math.floor(random() * 3)}) {`);
        statements([...scope], depth + 1, fnDepth, 1 + Math.floor(random() * 3));
        emit(depth + 1, `${counter} = ${counter} + 1;`);
        emit(depth, '}');
      } else if (roll < 0.9) {
        emit(depth, `if (${valueOf(scope, 'int', 1)} < ${valueOf(scope, 'int', 1)}) {`);
        statements([...scope], depth + 1, fnDepth, 1 + Math.floor(random() * 2));
        emit(depth, '} else {');
        statements([...scope], depth + 1, fnDepth, 1 + Math.floor(random() * 2));
        emit(depth, '}');
      } else {
        const callees = scope.filter((n) => n.ty !== 'int');
        if (callees.length) emit(depth, `${call(scope, pick(callees), 1)};`);
      }
    }
  };
  // A function of type f0 or f1 returning int; its body may return a closure-made value through its locals.
  const func = (scope: Name[], depth: number, fnDepth: number) => {
    const ty = pick<Exclude<Ty, 'int'>>(['f0', 'f1']);
    const name = fresh('f');
    functions++;
    const params: Name[] = ty === 'f1' ? [{ name: fresh('p'), ty: 'int', assignable: true }] : [];
    emit(depth, `func ${name}(${params.map((p) => p.name).join(', ')}) {`);
    const inner = [...scope, ...params];
    statements(inner, depth + 1, fnDepth, 1 + Math.floor(random() * 3));
    emit(depth + 1, `return ${valueOf(inner, FN_RETURN[ty], 0)};`);
    emit(depth, '}');
    scope.push({ name, ty, assignable: false });
    // Often hand out a maker that returns a fresh closure over its own state.
    if (random() < 0.5 && fnDepth < 3 && functions < 14) {
      functions += 2;
      const maker = fresh('m');
      const state = fresh('s');
      const made = fresh('g');
      const arg = fresh('p');
      emit(depth, `func ${maker}(${arg}) {`);
      emit(depth + 1, `var ${state} = ${arg};`);
      emit(depth + 1, `func ${made}() {`);
      if (random() < 0.6) emit(depth + 2, `${state} = ${state} + ${1 + Math.floor(random() * 3)};`);
      emit(depth + 2, `return ${state} + ${valueOf([...scope, { name: arg, ty: 'int', assignable: false }], 'int', 1)};`);
      emit(depth + 1, '}');
      if (random() < 0.4) emit(depth + 1, `${state} = ${state} * 2;`);
      emit(depth + 1, `return ${made};`);
      emit(depth, '}');
      const handle = fresh('h');
      emit(depth, `var ${handle} = ${maker}(${valueOf(scope, 'int', 1)});`);
      scope.push({ name: handle, ty: 'f0', assignable: true });
      // The maker itself returns a function, so it is not an f0/f1 value for the generator.
    }
  };
  const top: Name[] = [];
  func(top, 0, 0);
  statements(top, 0, 0, 2 + Math.floor(random() * 4));
  emit(0, `print(${valueOf(top, 'int', 0)});`);
  return lines.join('\n');
}

describe('closure analysis on random programs', () => {
  it('agrees with the reference interpreter, and the counterexamples fail only where they report it', { timeout: 120_000 }, () => {
    const stats = { tooLong: 0, skipped: 0, programs: 0, errors: 0, limited: 0, boxed: 0, copied: 0, linkWrong: 0, linkDangling: 0, linkReuse: 0, copyWrong: 0, copySplit: 0, captured: 0 };
    for (let seed = 1; seed <= 600; seed++) {
      const source = randomProgram(seed);
      if (source.length > 2000) {
        stats.tooLong++;
        continue;
      }
      const result = analyzeClosures(source);
      // The generator does not count names per scope; a program over the size limits is skipped.
      if (!result.ok && /最多/.test(result.issue.message)) {
        stats.skipped++;
        continue;
      }
      expect(result.ok, `${seed}\n${source}\n${result.ok ? '' : result.issue.message}`).toBe(true);
      if (!result.ok) continue;
      const a = result.analysis;
      stats.programs++;
      if (a.reference.stop.kind === 'error') stats.errors++;
      if (a.reference.stop.kind === 'limit') stats.limited++;
      const { vars } = a.program;
      stats.boxed += vars.filter((v) => v.mode === 'box').length;
      stats.copied += vars.filter((v) => v.mode === 'copy').length;
      if (vars.some((v) => v.capturedBy.length)) stats.captured++;
      // The static decision is consistent with itself.
      for (const v of vars) {
        if (v.mode === 'box') expect(v.capturedBy.length && v.assigns.length).toBeTruthy();
        if (v.mode === 'copy') expect(v.capturedBy.length > 0 && v.assigns.length === 0).toBe(true);
      }
      // The analysis and boxing everything are always right; the reference finds no wrong guess.
      expect(a.reference.violations, `${seed}\n${source}`).toEqual([]);
      expect(a.verdicts.analysis, `${seed}\n${source}`).not.toBe('different');
      expect(a.verdicts.boxall, `${seed}\n${source}`).not.toBe('different');
      if (a.verdicts.analysis === 'same') {
        expect(a.runs.analysis.counts.steps).toBe(a.reference.steps);
        expect(a.runs.analysis.counts.calls).toBe(a.reference.calls);
      }
      expect(a.runs.analysis.counts.boxes).toBeLessThanOrEqual(a.runs.boxall.counts.boxes);
      expect(a.runs.analysis.counts.heapCells).toBeLessThanOrEqual(a.runs.boxall.counts.heapCells);
      // Without boxes, copying everything is the analysis.
      if (!vars.some((v) => v.mode === 'box')) expect(a.runs.copy.output).toEqual(a.runs.analysis.output);
      // The counterexamples only go wrong after they report a dangling frame, a reused slot or a split copy.
      if (!a.runs.link.incident) expect(a.verdicts.link, `${seed}\n${source}`).not.toBe('different');
      if (!a.runs.copy.incident) expect(a.verdicts.copy, `${seed}\n${source}`).not.toBe('different');
      if (a.verdicts.link === 'different') stats.linkWrong++;
      if (a.runs.link.incident?.kind === 'dangling') stats.linkDangling++;
      if (a.runs.link.incident?.kind === 'reuse') stats.linkReuse++;
      if (a.verdicts.copy === 'different') stats.copyWrong++;
      if (a.runs.copy.incident) stats.copySplit++;
    }
    // Seeds 1–600: 81 programs over 2000 characters and 4 over the name limits are skipped; of the 515
    // left, 22 stop at a limit and 418 capture variables (826 boxed, 681 copied). Access links alone go
    // wrong in 72 programs (222 report a dangling frame, 13 a reused slot); copying everything goes wrong
    // in 70 (231 report a split copy).
    expect(stats.programs).toBeGreaterThan(450);
    expect(stats.skipped).toBeLessThan(30);
    expect(stats.captured).toBeGreaterThan(200);
    expect(stats.boxed).toBeGreaterThan(400);
    expect(stats.copied).toBeGreaterThan(300);
    expect(stats.linkWrong).toBeGreaterThan(35);
    expect(stats.linkReuse).toBeGreaterThan(5);
    expect(stats.copyWrong).toBeGreaterThan(35);
  });

  it('runs a strategy without the analysis bundle', () => {
    const program = checkClosures(parseClosures(closurePresets[0].code));
    expect(runReference(program).output).toEqual(['11', '12', '101', '13']);
    expect(runStrategy(program, 'boxall').events).toEqual([]);
    expect(runStrategy(program, 'analysis', true).events.length).toBeGreaterThan(10);
  });

  it('analyzes the presets quickly', () => {
    const start = performance.now();
    for (let k = 0; k < 5; k++) for (const p of closurePresets) analyzeClosureProgram(p.code);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
