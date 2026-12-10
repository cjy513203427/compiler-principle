import { describe, expect, it } from 'vitest';
import {
  CODE_LIMIT,
  STACK_TOP,
  STACK_WORDS,
  analyzeActivation,
  analyzeActivationProgram,
  cellText,
  instrText,
  stackRows,
  type ActivationAnalysis,
  type Cell,
  type Machine,
  type Snapshot,
} from './activation';
import { activationPresets } from '../content/activation';

const preset = (id: string) => activationPresets.find((item) => item.id === `activation-${id}`)!.code;
const analyze = (code: string) => analyzeActivationProgram(code);
const listing = (analysis: ActivationAnalysis, machine: Machine) =>
  analysis.images[machine].code.map((instr) => instrText(instr, analysis.program));
const cellAt = (snapshot: Snapshot, address: number): Cell => snapshot.stack[STACK_TOP - 1 - address];
const calls = (analysis: ActivationAnalysis, machine: Machine) =>
  analysis.runs[machine].events.filter((event) => event.kind === 'call');
const total = (analysis: ActivationAnalysis, machine: Machine) =>
  analysis.runs[machine].outerReads + analysis.runs[machine].upkeepReads + analysis.runs[machine].upkeepWrites;

describe('activation records: presets', () => {
  it('lays out the book example main → bar → foo and shows its stack when foo starts', () => {
    const analysis = analyze(preset('book'));
    expect(listing(analysis, 'link').slice(0, 12)).toEqual([
      'RESERVE', 'LINK —', 'CALL main', 'DROP 1', 'HALT',
      'ENTER 1', 'PUSH 2', 'STORE -1', 'LOAD -1', 'LOAD +3', 'ADD', 'RET 1',
    ]);
    expect(listing(analysis, 'link').slice(24, 30)).toEqual(['RESERVE', 'PUSH 3', 'LINK —', 'CALL foo', 'DROP 2', 'POP']);
    expect(analysis.images.link.code.length).toBe(37);
    expect(analysis.images.display.code.length).toBe(43);
    for (const machine of ['link', 'display'] as const) {
      expect(analysis.runs[machine].output).toEqual([7]);
      expect(analysis.runs[machine].exit).toBe(1);
      expect(analysis.verdicts[machine]).toBe('same');
    }
    expect(analysis.runs.link.executed).toBe(44);
    expect(analysis.runs.display.executed).toBe(52);
    // The walkthrough's table: foo has just been entered from bar.
    const fooFromBar = calls(analysis, 'link')[3];
    expect(fooFromBar.kind === 'call' && fooFromBar.fp).toBe(986);
    expect(fooFromBar.snapshot.stack.map(cellText)).toEqual(['?', '—', '代码 3', '—', '1', '?', '—', '代码 33', '→ 996', '?', '4', '—', '代码 17', '→ 991', '?']);
    expect(fooFromBar.snapshot.frames).toEqual([{ fn: 2, fp: 996 }, { fn: 1, fp: 991 }, { fn: 0, fp: 986 }]);
    const roles = stackRows(analysis.program, 'link', fooFromBar.snapshot).map((row) => row.role.kind);
    expect(roles).toEqual(['return', 'link', 'address', 'control', 'local', 'return', 'link', 'address', 'control', 'return', 'param', 'link', 'address', 'control', 'local']);
    expect(analysis.layouts.map((layout) => layout.size)).toEqual([6, 4, 5]);
  });

  it('reads an outer variable through one access link', () => {
    const analysis = analyze(preset('nested'));
    expect(listing(analysis, 'link')).toContain('LOADUP 1, -1');
    expect(listing(analysis, 'display')).toContain('LOADD 1, -1');
    expect(analysis.runs.link.output).toEqual([63]);
    expect(analysis.runs.link.outer).toBe(2);
    expect(analysis.runs.link.outerReads).toBe(2);
    const reads = analysis.runs.link.events.filter((event) => event.kind === 'outer');
    expect(reads.map((event) => event.kind === 'outer' && [event.address, event.value, event.path])).toEqual([[990, 30, [991]], [990, 30, [991]]]);
  });

  it('separates control links from access links when an inner function recurses', () => {
    const analysis = analyze(preset('recursive'));
    expect(analysis.runs.link.output).toEqual([10]);
    const deepest = calls(analysis, 'link').at(-1)!;
    const adds = deepest.snapshot.frames.slice(2);
    expect(adds.map((frame) => frame.fp)).toEqual([985, 980, 975, 970, 965]);
    expect(adds.map((frame) => cellText(cellAt(deepest.snapshot, frame.fp)))).toEqual(['→ 991', '→ 985', '→ 980', '→ 975', '→ 970']);
    expect(adds.map((frame) => cellText(cellAt(deepest.snapshot, frame.fp + 2)))).toEqual(['→ 991', '→ 991', '→ 991', '→ 991', '→ 991']);
    expect(listing(analysis, 'link')).toContain('LINK 1');
    expect(listing(analysis, 'link')).toContain('LINK 0');
    // On the display machine d[1] stays on sum while d[2] follows the newest add.
    const display = calls(analysis, 'display').at(-1)!;
    expect(display.snapshot.statics.map(cellText)).toEqual(['→ 991', '→ 965']);
    expect(total(analysis, 'link')).toBe(20);
    expect(total(analysis, 'display')).toBe(44);
    expect(analysis.frames.filter((frame) => frame.kind === 'run' && frame.message.includes('两条链接指向不同的栈帧')).length).toBe(4);
  });

  it('points a sibling call at the outer function, not at the caller', () => {
    const analysis = analyze(preset('sibling'));
    expect(analysis.runs.link.output).toEqual([110]);
    const twice = calls(analysis, 'link').find((event) => event.kind === 'call' && analysis.program.functions[event.callee].name === 'twice')!;
    expect(twice.kind === 'call' && [twice.fp, twice.link, twice.hops]).toEqual([984, 996, [996]]);
    expect(cellText(cellAt(twice.snapshot, 984))).toBe('→ 990');
  });

  it('walks two links from the third level and reads the display once', () => {
    const analysis = analyze(preset('deep'));
    expect(listing(analysis, 'link')).toEqual(expect.arrayContaining(['LOADUP 2, +3', 'LOADUP 1, +3']));
    expect(listing(analysis, 'display')).toEqual(expect.arrayContaining(['LOADD 1, +3', 'LOADD 2, +3']));
    expect(analysis.runs.link.output).toEqual([6]);
    expect(analysis.runs.link.outerReads).toBe(3);
    expect(analysis.runs.display.outerReads).toBe(2);
  });

  it('keeps globals at fixed addresses in the static data area', () => {
    const analysis = analyze(preset('globals'));
    expect(listing(analysis, 'link')).toEqual(expect.arrayContaining(['LOADG 400', 'LOADG 401', 'STOREG 400']));
    expect(analysis.runs.link.output).toEqual([9, 9]);
    expect(analysis.runs.link.globals).toBe(13);
    expect(analysis.runs.link.final.statics.map(cellText)).toEqual(['9', '3']);
    expect(analysis.images.display.statics.map((slot) => slot.address)).toEqual([400, 401, 402]);
  });

  it('pays less with the display when a deep function reads an outer variable in a loop', () => {
    const analysis = analyze(preset('display'));
    expect(listing(analysis, 'link')).toContain('LOADUP 3, -1');
    expect(listing(analysis, 'display')).toContain('LOADD 1, -1');
    expect(analysis.runs.link.output).toEqual([45]);
    expect(analysis.runs.link.outer).toBe(21);
    expect([analysis.runs.link.outerReads, analysis.runs.display.outerReads]).toEqual([63, 21]);
    expect([analysis.runs.link.upkeepReads + analysis.runs.link.upkeepWrites, analysis.runs.display.upkeepReads + analysis.runs.display.upkeepWrites]).toEqual([4, 20]);
    expect([total(analysis, 'link'), total(analysis, 'display')]).toEqual([67, 41]);
  });

  it('stops with a stack overflow when recursion never ends', () => {
    const analysis = analyze(preset('overflow'));
    for (const machine of ['link', 'display'] as const) {
      const run = analysis.runs[machine];
      expect(run.overflow).toBe(true);
      expect(run.error).toBe('栈溢出：栈只有 400 格（地址 600–999），这次调用放不下了。');
      expect(run.maxWords).toBe(STACK_WORDS);
      expect(run.maxFrames).toBe(80);
      expect(analysis.verdicts[machine]).toBe('unknown');
    }
    expect(analysis.frames.at(-1)!.message).toContain('程序没有正常结束');
  });

  it('cannot see the caller’s variables', () => {
    const result = analyzeActivation(preset('scope'));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.issue.message).toContain('这里看不到 a');
  });

  it('replays memory, then every function, then the run, then the comparison', () => {
    for (const item of activationPresets.slice(0, -1)) {
      const analysis = analyze(item.code);
      const kinds = analysis.frames.map((frame) => frame.kind);
      expect(kinds[0], item.id).toBe('memory');
      expect(kinds.filter((kind) => kind === 'layout').length, item.id).toBe(analysis.program.functions.length);
      expect(kinds.at(-1), item.id).toBe('complete');
      expect(kinds.filter((kind) => kind === 'run').length, item.id).toBe(Math.min(80, analysis.runs.link.eventCount));
    }
  });
});

describe('activation records: compile errors', () => {
  const error = (code: string) => {
    const result = analyzeActivation(code);
    expect(result.ok, code).toBe(false);
    return result.ok ? '' : result.issue.message;
  };
  it('reports scope, order and shape problems', () => {
    expect(error('int main() {\n  return later();\n}\nint later() { return 1; }')).toContain('这里看不到 later');
    expect(error('int main() {\n  int f() { return x; }\n  int x = 1;\n  return f();\n}')).toContain('这里看不到 x');
    expect(error('print(1);\nint main() { return 0; }')).toContain('顶层只能写全局变量和函数定义');
    expect(error('int g = 1 + 2;\nint main() { return g; }')).toContain('全局变量的初值只能是常数');
    expect(error('int f() { return 1; }')).toContain('程序需要一个 int main()');
    expect(error('int main(int n) { return n; }')).toContain('main 要写成 int main()');
    expect(error('bool main() { return true; }')).toContain('main 要写成 int main()');
    expect(error('int main() {\n  int x = 1;\n  return x();\n}')).toContain('x 是变量，不能调用');
    expect(error('int main() {\n  int f() { return 1; }\n  return f + 1;\n}')).toContain('f 是函数，不能当变量用');
    expect(error('int main() {\n  bool b = 1;\n  return 0;\n}')).toContain('类型不匹配');
    expect(error('int main() {\n  while (true) { return 1; }\n}')).toContain('可能到达末尾而没有返回值');
    expect(error('int main() {\n  int x = 1;\n  int x = 2;\n  return x;\n}')).toContain('同一作用域内重复声明 x');
  });
  it('limits nesting depth and the code area', () => {
    const nest = (depth: number): string => (depth === 0 ? 'return 0;' : `int f${depth}() { ${nest(depth - 1)} } return f${depth}();`);
    expect(analyzeActivation(`int main() { ${nest(5)} }`).ok).toBe(true);
    expect(error(`int main() { ${nest(6)} }`)).toContain('函数最多嵌套 6 层');
    const long = `int main() {\n${Array.from({ length: 70 }, () => '  print(1 + 2 + 3);').join('\n')}\n  return 0;\n}`;
    expect(error(long)).toContain(`本页的代码区只有 ${CODE_LIMIT} 格`);
  });
});

/* ------------------------------------------------- random nested programs */

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A program that always compiles: names are declared before use, loops and recursion are bounded. */
function generate(seed: number): string {
  const r = random(seed);
  const pick = <T,>(items: T[]) => items[Math.floor(r() * items.length)];
  const chance = (p: number) => r() < p;
  type Fn = { name: string; arity: number; recursive: boolean };
  type Scope = { vars: string[]; fns: Fn[] };
  const scopes: Scope[] = [{ vars: [], fns: [] }];
  const fixed = new Set<string>();
  let serial = 0;
  let functions = 0;
  let nesting = 1; // main and the top-level functions are depth 1
  const vars = () => scopes.flatMap((scope) => scope.vars);
  /** Variables of enclosing functions (not globals): what an inner function reaches through links. */
  const outer = () => scopes.slice(1, frameStart.at(-1) ?? 0).flatMap((scope) => scope.vars);
  const frameStart: number[] = [];
  const fns = () => scopes.flatMap((scope) => scope.fns);
  const literal = () => String(Math.floor(r() * 9) - 2);
  function call(depth: number, fn = pick(fns())): string {
    const args = Array.from({ length: fn.arity }, (_, index) => (fn.recursive && index === 0 ? String(Math.floor(r() * 5)) : expr(depth + 1)));
    return `${fn.name}(${args.join(', ')})`;
  }
  function expr(depth = 0): string {
    if (depth >= 3) return vars().length && chance(0.6) ? pick(vars()) : literal();
    const choice = r();
    if (choice < 0.2) return literal();
    if (choice < 0.35 && outer().length) return pick(outer());
    if (choice < 0.5 && vars().length) return pick(vars());
    if (choice < 0.65 && fns().length && depth < 2) return call(depth);
    return `(${expr(depth + 1)} ${pick(['+', '-', '*', '+', '-', '/'])} ${expr(depth + 1)})`;
  }
  const condition = () => `${expr(2)} ${pick(['<', '>', '==', '!=', '<=', '>='])} ${expr(2)}`;
  function block(indent: string, depth: number, nested: boolean): string[] {
    const lines: string[] = [];
    const count = 1 + Math.floor(r() * 4);
    for (let i = 0; i < count; i++) {
      const choice = r();
      const assignable = vars().filter((name) => !fixed.has(name));
      if (choice < 0.2) {
        const name = `v${serial++}`;
        lines.push(`${indent}int ${name} = ${expr()};`);
        scopes.at(-1)!.vars.push(name);
      } else if (choice < 0.35 && assignable.length) lines.push(`${indent}${pick(assignable)} = ${expr()};`);
      else if (choice < 0.5) lines.push(`${indent}print(${expr()});`);
      else if (choice < 0.6 && depth < 2) {
        lines.push(`${indent}if (${condition()}) {`);
        scopes.push({ vars: [], fns: [] });
        lines.push(...block(`${indent}  `, depth + 1, false));
        scopes.pop();
        lines.push(`${indent}} else {`);
        scopes.push({ vars: [], fns: [] });
        lines.push(...block(`${indent}  `, depth + 1, false));
        scopes.pop();
        lines.push(`${indent}}`);
      } else if (choice < 0.7 && depth < 2) {
        const counter = `c${serial++}`;
        fixed.add(counter);
        lines.push(`${indent}int ${counter} = 0;`);
        scopes.at(-1)!.vars.push(counter);
        lines.push(`${indent}while (${counter} < ${1 + Math.floor(r() * 3)}) {`);
        scopes.push({ vars: [], fns: [] });
        lines.push(...block(`${indent}  `, depth + 1, nested && chance(0.3)));
        scopes.pop();
        lines.push(`${indent}  ${counter} = ${counter} + 1;`, `${indent}}`);
      } else if (choice < 0.88 && nested && functions < 8 && nesting < 5) {
        lines.push(...define(indent));
        // Call the new function right away, so its outer reads actually run.
        if (chance(0.7)) lines.push(`${indent}print(${call(1, scopes.at(-1)!.fns.at(-1))});`);
      }
      else if (fns().length) lines.push(`${indent}${call(1)};`);
      else lines.push(`${indent}print(${expr()});`);
    }
    return lines;
  }
  function define(indent: string): string[] {
    const name = `f${functions++}`;
    const recursive = chance(0.3);
    const arity = recursive ? 1 + Math.floor(r() * 2) : Math.floor(r() * 3);
    const params = Array.from({ length: arity }, (_, index) => `${name}p${index}`);
    if (recursive) fixed.add(params[0]);
    const lines = [`${indent}int ${name}(${params.map((param) => `int ${param}`).join(', ')}) {`];
    frameStart.push(scopes.length);
    scopes.push({ vars: [...params], fns: [] });
    nesting++;
    if (recursive) {
      const rest = params.slice(1).map(() => expr(2));
      lines.push(`${indent}  if (${params[0]} > 0) {`, `${indent}    return ${name}(${[`${params[0]} - 1`, ...rest].join(', ')}) + ${expr(2)};`, `${indent}  }`);
    }
    lines.push(...block(`${indent}  `, 0, true), `${indent}  return ${expr()};`, `${indent}}`);
    nesting--;
    frameStart.pop();
    scopes.pop();
    scopes.at(-1)!.fns.push({ name, arity, recursive });
    return lines;
  }
  const lines: string[] = [];
  for (let i = Math.floor(r() * 3); i > 0; i--) {
    const name = `g${serial++}`;
    lines.push(`int ${name} = ${literal()};`);
    scopes[0].vars.push(name);
  }
  for (let i = Math.floor(r() * 3); i > 0; i--) lines.push(...define(''));
  lines.push('int main() {');
  frameStart.push(scopes.length);
  scopes.push({ vars: ['m'], fns: [] });
  lines.push(`  int m = ${literal()};`, ...block('  ', 0, true), `  return ${expr()};`, '}');
  return lines.join('\n');
}

/** Facts the machines must satisfy, checked from the snapshots alone. */
function checkInvariants(analysis: ActivationAnalysis) {
  const { program } = analysis;
  for (const machine of ['link', 'display'] as const) {
    for (const event of analysis.runs[machine].events) {
      const { frames } = event.snapshot;
      frames.forEach((frame, index) => {
        const control = cellAt(event.snapshot, frame.fp);
        if (index === 0) expect(control.kind).toBe('none');
        else expect(control).toEqual({ kind: 'stack', address: frames[index - 1].fp });
        expect(cellAt(event.snapshot, frame.fp + 1).kind).toBe('code');
      });
      if (event.kind !== 'call') continue;
      // Without function values, the outer frame is always the newest frame of the enclosing function.
      const callee = program.functions[event.callee];
      const parent = [...frames.slice(0, -1)].reverse().find((frame) => frame.fn === callee.parent);
      expect(event.link, machine).toBe(callee.parent < 0 ? null : parent!.fp);
      if (machine === 'link') expect(cellAt(event.snapshot, event.fp + 2)).toEqual(callee.parent < 0 ? { kind: 'none' } : { kind: 'stack', address: parent!.fp });
    }
  }
}

describe('activation records: random nested programs', () => {
  it('agrees with a plain environment interpreter on 200 programs', () => {
    const tally = { same: 0, unknown: 0, outer: 0, deep: 0 };
    const programs: [number, string, ReturnType<typeof analyzeActivation>][] = [];
    for (let seed = 1; programs.length < 200; seed++) {
      const code = generate(seed);
      if (code.length > 2000) continue;
      const result = analyzeActivation(code);
      // A few generated programs are too long for the 400-word code area; the limit has its own test.
      if (!result.ok && result.issue.message.includes('本页的代码区只有')) continue;
      programs.push([seed, code, result]);
    }
    for (const [seed, code, result] of programs) {
      expect(result.ok, `${seed}\n${code}\n${!result.ok ? result.issue.message : ''}`).toBe(true);
      if (!result.ok) continue;
      const { analysis } = result;
      for (const machine of ['link', 'display'] as const) {
        const verdict = analysis.verdicts[machine];
        expect(verdict, `${seed} ${machine}\n${code}`).not.toBe('different');
        if (verdict === 'unknown') {
          const prefix = analysis.reference.output.slice(0, analysis.runs[machine].output.length);
          if (!analysis.reference.limited || analysis.runs[machine].output.length <= analysis.reference.output.length)
            expect(analysis.runs[machine].output, `${seed} ${machine}`).toEqual(prefix);
        }
      }
      if (!analysis.runs.link.limited && !analysis.runs.display.limited)
        expect(analysis.runs.display.output, `${seed}`).toEqual(analysis.runs.link.output);
      checkInvariants(analysis);
      if (analysis.verdicts.link === 'same') tally.same++;
      else tally.unknown++;
      if (analysis.runs.link.outer) tally.outer++;
      if (analysis.runs.link.events.some((event) => event.kind === 'outer' && event.path.length > 1)) tally.deep++;
    }
    // Most programs finish, and many reach outer variables, some through more than one link.
    const summary = JSON.stringify(tally);
    expect(tally.same, summary).toBeGreaterThan(150);
    expect(tally.outer, summary).toBeGreaterThan(60);
    expect(tally.deep, summary).toBeGreaterThan(10);
  });
});
