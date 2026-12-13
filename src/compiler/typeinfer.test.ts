import { describe, expect, it } from 'vitest';
import { typeInferPresets } from '../content/typeinfer';
import {
  INFER_MODES,
  TYPE_LIMITS,
  analyzeTypeInference,
  analyzeTypeInferenceProgram,
  isRuntimeTypeError,
  type TypeInferAnalysis,
} from './typeinfer';

const preset = (id: string) => analyzeTypeInferenceProgram(typeInferPresets.find((p) => p.id === id)!.code);
/** The final type of the first variable with this name. */
const typeOf = (analysis: TypeInferAnalysis, name: string) =>
  analysis.runs.hm.types[analysis.program.vars.find((v) => v.name === name)!.id];
const kinds = (analysis: TypeInferAnalysis) => analysis.frames.map((f) => (f.kind === 'event' ? f.event.kind : f.kind));

describe('type inference presets', () => {
  it('infers the types of the book example from the right-hand sides and the uses', () => {
    const a = preset('ti-basic');
    expect(['a', 'b', 'add', 'less'].map((n) => typeOf(a, n))).toEqual(['int', 'int', '(int, int) → int', '(int, int) → bool']);
    expect(INFER_MODES.map((m) => a.verdicts[m])).toEqual(['passed', 'passed', 'passed', 'passed']);
    expect(a.reference.output).toEqual(['7', 'true']);
    expect(a.audit.violations).toEqual([]);
    expect(a.audit.values).toBeGreaterThan(10);
    expect(a.audit.checks).toBe(7);
    expect(kinds(a).slice(0, 4)).toEqual(['declare', 'declare', 'begin', 'unify']);
    expect(kinds(a).slice(-3)).toEqual(['done', 'types', 'compare']);
    const first = a.frames.find((f) => f.kind === 'event' && f.event.kind === 'unify')!;
    expect(first.message).toBe("第 5 行，+ 的左操作数：要求 int，这里是 'a。合一，让两边相同：'a = int。");
  });

  it('generalizes id and pick and instantiates them afresh at every use', () => {
    const a = preset('ti-id');
    expect(typeOf(a, 'id')).toBe("∀'a. ('a) → 'a");
    expect(typeOf(a, 'pick')).toMatch(/^∀('\w)\. \(bool, \1, \1\) → \1$/);
    expect(a.runs.hm.counts.instantiate).toBe(5);
    expect(a.summary.polymorphic).toBe(2);
    expect(a.verdicts.mono).toBe('conservative');
    expect(a.runs.mono.issue?.line).toBe(6);
    expect(a.verdicts.hm).toBe('passed');
    expect(a.reference.output).toEqual(['7', 'true', '2', 'false']);
    const generalize = a.frames.find((f) => f.kind === 'event' && f.event.kind === 'generalize')!;
    expect(generalize.message).toContain("泛化成 ∀'a. ('a) → 'a");
  });

  it('keeps the type variables that outer names still hold when it generalizes', () => {
    const a = preset('ti-higher');
    expect(typeOf(a, 'compose')).toBe("∀'d 'e 'f. (('f) → 'e, ('d) → 'f) → ('d) → 'e");
    expect(typeOf(a, 'twice')).toMatch(/^∀('\w)\. \(\(\1\) → \1\) → \(\1\) → \1$/);
    expect(typeOf(a, 'h')).toBe('(int) → bool');
    const both = a.frames.find((f) => f.kind === 'event' && f.event.kind === 'generalize' && a.program.functions[f.event.target].name === 'both');
    expect(both?.kind === 'event' && both.event.kind === 'generalize' && both.event.quantified).toEqual([]);
    expect(both?.message).toContain('还在外面的');
    expect(a.reference.output).toEqual(['true', '7', '4']);
    expect(a.verdicts).toMatchObject({ mono: 'conservative', hm: 'passed', allvar: 'passed' });
    // Generalizing both cuts it loose from compose's parameters, so h's result is never pinned down.
    expect(a.runs.noenv.issue?.kind).toBe('print');
    expect(a.audit.violations).toEqual([]);
  });

  it('pins a captured variable through the closure that updates it', () => {
    const a = preset('ti-counter');
    expect(['makeCounter', 'count', 'next', 'c'].map((n) => typeOf(a, n))).toEqual(['(int) → () → int', 'int', '() → int', '() → int']);
    const declare = a.frames.find((f) => f.kind === 'event' && f.event.kind === 'declare')!;
    expect(declare.kind === 'event' && declare.event.kind === 'declare' && declare.event.open).toBe(true);
    expect(a.reference.output).toEqual(['11', '12']);
  });

  it('shows that generalizing without looking at outer names misses a runtime type error', () => {
    const a = preset('ti-env');
    expect(a.verdicts).toEqual({ mono: 'caught', hm: 'caught', noenv: 'missed', allvar: 'caught' });
    expect(a.runs.hm.issue).toMatchObject({ line: 7, kind: 'mismatch' });
    expect(a.reference.stop).toMatchObject({ kind: 'error', line: 6 });
    const kept = a.runs.hm.events.find((e) => e.kind === 'generalize');
    expect(kept?.kind === 'generalize' && kept.kept).toEqual([{ var: "'a", holders: ['make', 'x'] }]);
    expect(a.frames.at(-1)!.message).toContain('泛化时不看环境：推断通过了，运行时却出了类型错误');
  });

  it('shows that generalizing var misses a runtime type error', () => {
    const a = preset('ti-var');
    expect(a.verdicts).toEqual({ mono: 'caught', hm: 'caught', noenv: 'caught', allvar: 'missed' });
    expect(a.runs.hm.issue?.line).toBe(11);
    expect(a.reference.output).toEqual(['1']);
    expect(a.reference.stop).toMatchObject({ kind: 'error', line: 6 });
  });

  it('rejects f(f) with the occurs check although the program runs', () => {
    const a = preset('ti-occurs');
    expect(a.runs.hm.issue).toMatchObject({ kind: 'occurs', line: 3 });
    expect(a.runs.hm.issue!.message).toContain('出现检查失败');
    expect(INFER_MODES.map((m) => a.verdicts[m])).toEqual(['conservative', 'conservative', 'conservative', 'conservative']);
    expect(a.reference.output).toEqual(['1']);
    expect(typeOf(a, 'one')).toBe('');
  });

  it('finds the error in a branch before the run reaches it', () => {
    const a = preset('ti-branch');
    expect(a.runs.hm.issue).toMatchObject({ line: 4 });
    expect(a.reference.output).toEqual(['10', '12']);
    expect(a.reference.stop).toMatchObject({ kind: 'error', line: 4 });
    expect(a.verdicts.hm).toBe('caught');
    expect(a.summary.issueLine).toBe(4);
  });

  it('matches the challenge answer', () => {
    const code = typeInferPresets.find((p) => p.id === 'ti-var')!.code.replace('g = inc;\n', '');
    const a = analyzeTypeInferenceProgram(code);
    expect(a.runs.hm.issue?.line).toBe(10);
    expect(a.verdicts.hm).toBe('conservative');
    expect(a.reference.output).toEqual(['1', 'true']);
    const b = analyzeTypeInferenceProgram(code.replace('var g = id;', 'func g(x) { return id(x); }'));
    expect(b.runs.hm.issue).toBeNull();
    expect(typeOf(b, 'g')).toMatch(/^∀('\w)\. \(\1\) → \1$/);
  });

  it('keeps every preset small, replayable and sound', () => {
    for (const p of typeInferPresets) {
      expect(p.code.length).toBeLessThanOrEqual(2000);
      const a = analyzeTypeInferenceProgram(p.code);
      expect(a.runs.hm.hidden, p.id).toBe(0);
      expect(a.verdicts.hm, p.id).not.toBe('missed');
      expect(a.audit.violations, p.id).toEqual([]);
    }
  });
});

describe('type inference rules', () => {
  const hm = (code: string) => analyzeTypeInferenceProgram(code).runs.hm;

  it('leaves dialect errors to the parser and reports type errors in the analysis', () => {
    expect(analyzeTypeInference('print(y);')).toMatchObject({ ok: false });
    const result = analyzeTypeInference('print(1 + true);');
    expect(result.ok).toBe(true);
    expect(result.ok && result.analysis.runs.hm.issue?.message).toBe('第 1 行，+ 的右操作数：要求 int，这里是 bool。');
  });

  it('requires both sides of == to have one type, though the run compares anything', () => {
    const a = analyzeTypeInferenceProgram('print(1 == true);');
    expect(a.runs.hm.issue?.message).toContain('== 的右边要和左边是同一种类型');
    expect(a.reference.output).toEqual(['false']);
    expect(a.verdicts.hm).toBe('conservative');
  });

  it('checks print: a function is rejected at once, an open type at the end', () => {
    expect(hm('func f(x) { return x; }\nprint(f);').issue).toMatchObject({ kind: 'print', line: 2 });
    const open = hm('func show(y) {\n  print(y);\n  return 0;\n}\nprint(show(1));');
    expect(open.issue).toMatchObject({ kind: 'print', line: 2 });
    expect(open.issue!.message).toContain('到最后还是');
    expect(open.events.some((e) => e.kind === 'defer')).toBe(true);
    expect(hm('func id(x) { return x; }\nvar y = id(3);\nprint(y);').issue).toBeNull();
  });

  it('reports calls of non-functions and wrong argument counts', () => {
    expect(hm('var a = 1;\nprint(a(2));').issue).toMatchObject({ kind: 'call', line: 2 });
    const arity = hm('func add(x, y) { return x + y; }\nprint(add(1));').issue!;
    expect(arity).toMatchObject({ kind: 'arity', line: 2 });
    expect(arity.message).toContain('要 2 个实参，这里给了 1 个');
    const deep = hm('func call(f) { return f(1, 2); }\nfunc one(x) { return x; }\nprint(call(one));').issue!;
    expect(deep.kind).toBe('arity');
    expect(deep.message).toContain('形参个数不同');
  });

  it('types recursion with the function’s own type before it is generalized', () => {
    const run = hm('func sum(n) {\n  if (n == 0) {\n    return 0;\n  }\n  return n + sum(n - 1);\n}\nprint(sum(4));');
    expect(run.issue).toBeNull();
    expect(run.types[0]).toBe('(int) → int');
    expect(run.events.find((e) => e.kind === 'begin')).toMatchObject({ recursive: true });
  });

  it('says what is deep inside a mismatch between function types', () => {
    const issue = hm('func apply(f) { return f(1) + 1; }\nfunc not(b) { if (b) { return false; } return true; }\nprint(apply(not));').issue!;
    expect(issue.message).toMatch(/^第 3 行，调用 apply 的第 1 个实参：要求 \(int\) → int，这里是 \(bool\) → bool。具体是 /);
  });

  it('stops when inference works too long and cuts long types', () => {
    const saved = { ...TYPE_LIMITS };
    try {
      TYPE_LIMITS.work = 40;
      const run = hm(typeInferPresets[2].code);
      expect(run.issue).toMatchObject({ kind: 'limit' });
      expect(run.types.every((t) => t === '')).toBe(true);
      Object.assign(TYPE_LIMITS, saved);
      TYPE_LIMITS.text = 12;
      const short = hm(typeInferPresets[2].code);
      expect(short.types[0]).toMatch(/^∀'\w '\w '\w\. .{12}…$/);
      expect(short.types.at(-1)).toBe('(int) → bool');
      TYPE_LIMITS.text = saved.text;
      TYPE_LIMITS.events = 5;
      const capped = analyzeTypeInferenceProgram(typeInferPresets[2].code);
      expect(capped.runs.hm.events.length).toBe(6);
      expect(capped.runs.hm.events.at(-1)!.kind).toBe('done');
      expect(capped.runs.hm.hidden).toBeGreaterThan(20);
    } finally {
      Object.assign(TYPE_LIMITS, saved);
    }
  });
});

/* ------------------------------------------------- random well-typed programs */

type G = 'int' | 'bool' | { params: G[]; ret: G };
const same = (a: G, b: G): boolean =>
  typeof a === 'string' || typeof b === 'string'
    ? a === b
    : a.params.length === b.params.length && a.params.every((p, i) => same(p, b.params[i])) && same(a.ret, b.ret);
interface Entry {
  name: string;
  type: G;
  assignable: boolean;
}
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A program the generator types itself; every printed value is pinned to int or bool. */
function generate(seed: number): string {
  const rnd = mulberry32(seed);
  const pick = <X,>(items: X[]) => items[Math.floor(rnd() * items.length)];
  const chance = (p: number) => rnd() < p;
  const out: string[] = [];
  const scope: Entry[] = [];
  let serial = 0;
  let functions = 0;
  const fresh = (prefix: string) => `${prefix}${serial++}`;
  const prelude = chance(0.7);
  if (prelude) {
    out.push('func id(x) {', '  return x;', '}', 'func twice(f, x) {', '  return f(f(x));', '}', 'func apply(f, x) {', '  return f(x);', '}');
    functions = 3;
  }
  const usable = (t: G) => scope.filter((e) => same(e.type, t));
  const fnEntries = () => scope.filter((e): e is Entry & { type: { params: G[]; ret: G } } => typeof e.type === 'object');
  const expr = (t: G, depth: number): string => {
    if (typeof t === 'object') return pick(usable(t)).name;
    const options: (() => string)[] = [t === 'int' ? () => String(Math.floor(rnd() * 10)) : () => (chance(0.5) ? 'true' : 'false')];
    const vars = usable(t);
    if (vars.length) options.push(() => pick(vars).name, () => pick(vars).name);
    if (depth < 3) {
      const sub = (u: G) => `(${expr(u, depth + 1)})`;
      if (t === 'int')
        options.push(
          () => `${sub('int')} ${pick(['+', '-', '*'])} ${sub('int')}`,
          () => `${sub('int')} / ${1 + Math.floor(rnd() * 5)}`,
          () => `-${sub('int')}`,
        );
      else
        options.push(
          () => `${sub('int')} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${sub('int')}`,
          () => `${sub('bool')} ${pick(['==', '!='])} ${sub('bool')}`,
        );
      const callers = fnEntries().filter((e) => same(e.type.ret, t) && e.type.params.every((p) => typeof p === 'string' || usable(p).length));
      if (callers.length)
        options.push(() => {
          const f = pick(callers);
          return `${f.name}(${f.type.params.map((p) => expr(p, depth + 1)).join(', ')})`;
        });
      const makers = fnEntries().filter(
        (e) => typeof e.type.ret === 'object' && !e.type.ret.params.length && same(e.type.ret.ret, t) && e.type.params.every((p) => typeof p === 'string'),
      );
      if (makers.length)
        options.push(() => {
          const f = pick(makers);
          return `${f.name}(${f.type.params.map((p) => expr(p, depth + 1)).join(', ')})()`;
        });
      if (prelude) {
        options.push(() => `id(${expr(t, depth + 1)})`);
        const endo = usable({ params: [t], ret: t });
        if (endo.length) options.push(() => `twice(${pick(endo).name}, ${expr(t, depth + 1)})`);
        const unary = fnEntries().filter((e) => e.type.params.length === 1 && typeof e.type.params[0] === 'string' && same(e.type.ret, t));
        if (unary.length)
          options.push(() => {
            const f = pick(unary);
            return `apply(${f.name}, ${expr(f.type.params[0], depth + 1)})`;
          });
      }
    }
    return pick(options)();
  };
  const line = (indent: number, text: string) => out.push(`${'  '.repeat(indent)}${text}`);
  // Names declared per function, to stay inside the dialect's limits.
  const declared: number[] = [0];
  const room = () => declared[declared.length - 1] < (declared.length === 1 ? 12 : 18);
  const declare = (entry: Entry) => {
    scope.push(entry);
    declared[declared.length - 1]++;
  };
  const block = (indent: number, size: number, depth: number, loops: number) => {
    const mark = scope.length;
    for (let i = 0, n = 1 + Math.floor(rnd() * size); i < n; i++) stmt(indent, depth, loops);
    scope.length = mark;
  };
  const defineFunction = (indent: number, depth: number) => {
    functions++;
    const name = fresh('f');
    const params: G[] = Array.from({ length: Math.floor(rnd() * 3) }, () =>
      chance(0.15) && usable({ params: ['int'], ret: 'int' }).length ? { params: ['int'], ret: 'int' } : pick<G>(['int', 'bool']),
    );
    const names = params.map(() => fresh('p'));
    line(indent, `func ${name}(${names.join(', ')}) {`);
    const mark = scope.length;
    declared.push(params.length);
    params.forEach((type, i) => scope.push({ name: names[i], type, assignable: true }));
    for (let i = 0, n = 1 + Math.floor(rnd() * 3); i < n; i++) stmt(indent + 1, depth + 1, 0);
    let ret: G = pick<G>(['int', 'bool']);
    if (depth === 0 && functions < 14 && chance(0.25)) {
      functions++;
      const inner = fresh('g');
      const innerRet = pick<G>(['int', 'bool']);
      line(indent + 1, `func ${inner}() {`);
      declared.push(0);
      for (let i = 0, n = Math.floor(rnd() * 2); i < n; i++) stmt(indent + 2, depth + 2, 0);
      declared.pop();
      line(indent + 2, `return ${expr(innerRet, 0)};`);
      line(indent + 1, '}');
      ret = { params: [], ret: innerRet };
      line(indent + 1, `return ${inner};`);
    } else line(indent + 1, `return ${expr(ret, 0)};`);
    scope.length = mark;
    declared.pop();
    line(indent, '}');
    declare({ name, type: { params, ret }, assignable: false });
  };
  const stmt = (indent: number, depth: number, loops: number): void => {
    const kind = pick(['var', 'var', 'assign', 'print', 'print', 'if', 'while', 'func', 'func', 'call']);
    if (kind === 'var' && room()) {
      const fns = fnEntries().filter((e) => e.type.params.length > 0);
      const type: G = fns.length && chance(0.2) ? pick(fns).type : pick<G>(['int', 'bool']);
      const name = fresh('v');
      line(indent, `var ${name} = ${expr(type, 0)};`);
      return declare({ name, type, assignable: true });
    }
    if (kind === 'assign') {
      const targets = scope.filter((e) => e.assignable && (typeof e.type === 'string' || usable(e.type).length > 1));
      if (targets.length) {
        const target = pick(targets);
        return void line(indent, `${target.name} = ${expr(target.type, 0)};`);
      }
    }
    if (kind === 'if' && depth < 3) {
      line(indent, `if (${expr('bool', 0)}) {`);
      block(indent + 1, 2, depth + 1, loops);
      if (chance(0.5)) {
        line(indent, '} else {');
        block(indent + 1, 2, depth + 1, loops);
      }
      return void line(indent, '}');
    }
    if (kind === 'while' && loops === 0 && room()) {
      const counter = fresh('w');
      line(indent, `var ${counter} = 0;`);
      declare({ name: counter, type: 'int', assignable: false });
      line(indent, `while (${counter} < 3) {`);
      block(indent + 1, 2, depth + 1, loops + 1);
      line(indent + 1, `${counter} = ${counter} + 1;`);
      return void line(indent, '}');
    }
    if (kind === 'func' && depth < 2 && functions < 13 && room()) return defineFunction(indent, depth);
    if (kind === 'call') {
      const callable = fnEntries().filter((e) => e.type.params.every((p) => typeof p === 'string' || usable(p).length));
      if (callable.length) {
        const f = pick(callable);
        return void line(indent, `${f.name}(${f.type.params.map((p) => expr(p, 0)).join(', ')});`);
      }
    }
    if (chance(0.5)) line(indent, `print((${expr('int', 0)}) + 0);`);
    else line(indent, `print((${expr('bool', 0)}) == true);`);
  };
  for (let i = 0, n = 3 + Math.floor(rnd() * 6); i < n; i++) stmt(0, 0, 0);
  return out.join('\n');
}

/** Swaps one literal or operator, which usually breaks the types. */
function mutate(source: string, seed: number): string {
  const rnd = mulberry32(seed);
  const spots = [...source.matchAll(/\b\d+\b|\btrue\b|\bfalse\b| \+ | < /g)];
  if (!spots.length) return source;
  const spot = spots[Math.floor(rnd() * spots.length)];
  const replacement =
    spot[0] === ' + ' ? ' < ' : spot[0] === ' < ' ? ' + ' : /\d/.test(spot[0]) ? 'true' : '1';
  return source.slice(0, spot.index) + replacement + source.slice(spot.index! + spot[0].length);
}

describe('random programs', () => {
  it('accepts every generated program, and nothing accepted fails with a type error at run time', { timeout: 120_000 }, () => {
    const stats = { generated: 0, monoRejected: 0, polymorphic: 0, mutated: 0, rejected: 0, caught: 0, conservative: 0, runtimeTypeErrors: 0 };
    const sound = (a: TypeInferAnalysis, label: string) => {
      const { runs, reference, audit } = a;
      if (!runs.mono.issue) expect(runs.hm.issue, `${label}: mono accepts, so HM must`).toBeNull();
      if (!runs.hm.issue) {
        expect(isRuntimeTypeError(reference.stop), `${label}: HM accepted ${JSON.stringify(reference.stop)}`).toBe(false);
        expect(audit.violations, label).toEqual([]);
        for (const mode of ['noenv', 'allvar'] as const)
          if (runs[mode].issue) expect(runs[mode].issue!.kind, `${label}: ${mode} generalizes more`).toBe('print');
      }
      if (isRuntimeTypeError(reference.stop)) stats.runtimeTypeErrors++;
    };
    for (let seed = 1; seed <= 400; seed++) {
      const source = generate(seed);
      const result = analyzeTypeInference(source);
      if (!result.ok) throw new Error(`seed ${seed}: ${result.issue.message}\n${source}`);
      const a = result.analysis;
      stats.generated++;
      expect(a.runs.hm.issue, `seed ${seed}\n${source}`).toBeNull();
      if (a.runs.mono.issue) stats.monoRejected++;
      if (a.runs.hm.polymorphic.length) stats.polymorphic++;
      sound(a, `seed ${seed}`);
      const changed = mutate(source, seed * 7919);
      const mutated = analyzeTypeInference(changed);
      if (!mutated.ok) continue;
      stats.mutated++;
      const m = mutated.analysis;
      if (m.runs.hm.issue) stats.rejected++;
      if (m.verdicts.hm === 'caught') stats.caught++;
      if (m.verdicts.hm === 'conservative') stats.conservative++;
      sound(m, `mutated seed ${seed}\n${changed}`);
    }
    expect(stats.generated).toBe(400);
    expect(stats.monoRejected).toBeGreaterThan(150);
    expect(stats.polymorphic).toBeGreaterThan(250);
    expect(stats.mutated).toBe(400);
    expect(stats.rejected).toBeGreaterThan(250);
    expect(stats.caught).toBeGreaterThan(100);
    expect(stats.conservative).toBeGreaterThan(100);
    expect(stats.runtimeTypeErrors).toBeGreaterThan(100);
  });
});
