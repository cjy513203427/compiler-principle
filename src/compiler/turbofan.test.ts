import { describe, expect, it } from 'vitest';
import { turbofanPresets } from '../content/turbofan';
import { analyzeTurbofan, tfSame, type TfAnalysis } from './turbofan';
import { turboCases } from './turbofan.cases';
import { tfLabel, tfSequence, tfTypeText, type TfGraph } from './turbograph';
import { TF_LIMITS, tfOperate, tfText, type TfOperator } from './turbolang';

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
    const names = analysis.code.blocks.flatMap((block) => block.nodes).map((id) => analysis.code.nodes.get(id)!.op);
    expect(names.filter((name) => name === 'TruncateInt64ToInt32')).toHaveLength(4);
    expect(names).toContain('Int32AddWithOverflow');
    const short = read(preset('tf-compressed'));
    expect(short.code.blocks.flatMap((block) => block.nodes).map((id) => short.code.nodes.get(id)!.op)).toContain('Word32Sar');
  });
  it('knows ranges, and what is certain needs no guess', () => {
    const analysis = read(program('a', 'return ((a >>> 28) + 1) < 17;', ['3'], ['-1', '5']));
    const typed = graphOf(analysis, 'typed');
    expect([...typed.nodes.values()].map((node) => tfTypeText(node.type!))).toContain('0 到 15 的整数');
    expect(typed.nodes.get(typed.result)!.value).toBe(true);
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
    expect(resumed.deopt).toEqual({ reason: 'not a Smi', site: 1, resume: 1 });
    expect(read(preset('tf-repeat')).calls[1].deopt).toEqual({ reason: 'overflow', site: 2, resume: 0 });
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

/** A small generator with a fixed seed. */
const dice = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
describe('random functions', () => {
  const VALUES = ['0', '-0', '1', '-1', '7', '100', '-3', '1.5', '-2.5', '46341', '65536', '1073741823', '1073741824', '-1073741825', '2147483647', '-2147483648', '4294967295', '1e10', 'NaN', 'Infinity', 'true', 'false', 'null', 'undefined', "'a'", "'12'", "''"];
  const OPERATORS = ['+', '-', '*', '|', '&', '^', '<<', '>>', '>>>'];
  it('give what JavaScript gives, optimized or not, in both layouts', () => {
    const next = dice(94);
    const one = <Item>(list: Item[]) => list[Math.floor(next() * list.length)];
    const expression = (depth: number): string => (depth && next() < 0.8 ? next() < 0.1 ? `(- ${expression(depth - 1)})` : `(${expression(depth - 1)} ${one(OPERATORS)} ${expression(depth - 1)})` : one(['a', 'b', 'a', 'b', '1', '0', '3', '0.5']));
    let ran = 0;
    for (let turn = 0; turn < 500; turn++) {
      const body = `return ${expression(3)}${next() < 0.2 ? ` ${one(['<', '<=', '>', '>='])} ${expression(1)}` : ''};`;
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
  it('and every builtin alone', () => {
    const all: [string, TfOperator][] = [...OPERATORS, '<', '<=', '>', '>='].map((item) => [`a ${item} b`, item as TfOperator]);
    for (const [text, operator] of [...all, ['-a', 'neg'] as [string, TfOperator]]) for (const smi of ['', '// smi 31']) for (let start = 0; start < VALUES.length; start += 8) {
      const right = VALUES[(start * 7) % VALUES.length];
      const later = VALUES.slice(start, start + 8).map((left) => `${left}, ${right}`);
      // Numbers and strings have been seen, so the optimized code calls the builtin as well.
      const { calls } = read(program('a, b', `return ${text};`, ["1, 2", "'a', 'b'", "'a', null"], later, smi));
      for (const run of calls) {
        expect(run.optimized && !run.deopt).toBe(true);
        expect(tfSame(run.value!, tfOperate(operator, run.args[0], run.args[1])), `${text} ${run.args.map(tfText)}`).toBe(true);
      }
    }
  });
});

describe('programs that are refused', () => {
  const add = preset('tf-add');
  it('names the place and the reason', () => {
    expect(issue('')).toContain('先写一个函数');
    expect(issue('function f(a) { return a; }\nf(1);\n%OptimizeFunctionOnNextCall(f);\nf(1);')).toContain('至少一个运算');
    expect(issue(add.replace('a + b', 'a / b'))).toContain('不认识的字符「/」');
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
    expect(own('return left;', 'Divide')).toContain('没有这样的内置函数');
    // A variable of one way does not exist on the other.
    expect(own('if (TaggedIsSmi(left)) { const x = left; } else { const x = right; } return x;')).toContain('没有叫 x');
  });
});
