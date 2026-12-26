import { describe, expect, it } from 'vitest';
import { provenPresets } from '../content/proven';
import { signed, wrap, Words } from './bits';
import { readRules, showExpr, type PvExpr } from './exprules';
import { analyzeProven, check, compile, evaluate, execute, PV_START, type PvAnalysis } from './proven';
import { randomRules } from './proven.random';

const analyse = (source: string): PvAnalysis => { const result = analyzeProven(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const issue = (source: string) => { const result = analyzeProven(source); if (result.ok) throw new Error('no issue'); return { message: result.issue.message, at: source.slice(result.issue.start, result.issue.end) }; };
const preset = (id: string) => provenPresets.find((one) => one.id === `pv-${id}`)!.code;
const verdicts = (source: string) => Object.fromEntries(analyse(source).proofs.map(({ rule, verdict }) => [rule.text, verdict]));
/** Reads one expression with rules that nobody looks at. */
const expr = (text: string): PvExpr => { const read = readRules(`n => mov rax, n\nrun ${text}`); if (!read.ok) throw new Error(read.issue.message); return read.program.run; };
const value = (text: string) => { const result = evaluate(expr(text)); return result === undefined ? 'stops' : signed(result); };
const BASE = 'keep stack\nn => mov rax, n\n';
const one = (rules: string, run = '1') => analyse(`${BASE}${rules}\nrun ${run}`);

describe('what an expression means', () => {
  it('binds operators as C does and shows them with the parentheses they need', () => {
    for (const [text, shown, result] of [
      ['1 + 2 * 3', '1 + 2 * 3', 7n], ['(1 + 2) * -7', '(1 + 2) * -7', -21n], ['7 - 2 - 2', '7 - 2 - 2', 3n], ['7 - (2 - 2)', '7 - (2 - 2)', 7n],
      ['6 & 3 == 3', '6 & 3 == 3', 0n], ['(6 & 3) == 2', '(6 & 3) == 2', 1n], ['1 | 6 ^ 2 & 3', '1 | 6 ^ 2 & 3', 5n], ['3 < 5 ? 10 : 20', '3 < 5 ? 10 : 20', 10n],
      ['0 ? 1 : 0 ? 2 : 3', '0 ? 1 : 0 ? 2 : 3', 3n], ['(1 ? 2 : 3) + 4', '(1 ? 2 : 3) + 4', 6n], ['-(5) - ~0', '-(5) - ~(0)', -4n], ['0x10 + 1_000', '16 + 1000', 1016n],
    ] as const) { expect(showExpr(expr(text)), text).toBe(shown); expect(value(text), text).toBe(result); expect(value(shown), shown).toBe(result); }
  });
  it('wraps at 64 bits, rounds towards 0 and stops at a division by 0', () => {
    expect(value('9223372036854775807 + 1')).toBe(-(1n << 63n));
    expect([value('-9 / 8'), value('9 / -8'), value('-9223372036854775808 / -1')]).toEqual([-1n, -1n, -(1n << 63n)]);
    expect([value('1 / 0'), value('1 / 0 * 0'), value('1 ? 2 : 1 / 0'), value('0 ? 2 : 1 / 0')]).toEqual(['stops', 'stops', 2n, 'stops']);
  });
});

describe('the compiler', () => {
  it('uses the first rule that fits, with constants worked out', () => {
    const read = readRules(`${BASE}a * 8 => a; shl rax, 3\na + n if n < 100 => a; add rax, {n * 2 - 1}\na - a => mov rax, 0\na + b => b; push rax; a; pop rcx; add rax, rcx\nrun 1`);
    if (!read.ok) throw new Error(read.issue.message);
    const text = (source: string) => compile(read.program, expr(source)).code.map((instruction) => instruction.text);
    expect(text('5 * 8')).toEqual(['mov rax, 5', 'shl rax, 3']);
    expect(text('5 + 99')).toEqual(['mov rax, 5', 'add rax, 197']);
    expect(text('5 + 100')).toEqual(['mov rax, 100', 'push rax', 'mov rax, 5', 'pop rcx', 'add rax, rcx']);
    expect(text('(1 + 2) - (1 + 2)')).toEqual(['mov rax, 0']);
    expect(analyse(`${BASE}run 1 - 2`).run.problem).toContain('1 - 2');
  });
  it('gives every copy of a rule its own labels', () => {
    const { program } = analyse(preset('divided'));
    const { code, end } = compile(program, expr('1 / (2 / 3)'));
    expect(code.flatMap(({ labels }) => labels)).toEqual(['minus3', 'end4', 'minus1']);
    expect(end).toEqual(['end2']);
  });
});

describe('the machine', () => {
  const run = (rule: string, source = '1') => { const read = readRules(`${rule}\nrun ${source}`); if (!read.ok) throw new Error(read.issue.message); const { state, fault } = execute(compile(read.program, read.program.run).code, false); return { ...state, fault, rax: signed(state.regs.rax) }; };
  it('writes parts of registers as x86-64 does', () => {
    expect(run('n => mov rax, -1; mov eax, eax').rax).toBe(4294967295n);
    expect(run('n => mov rax, -1; cmp rax, 0; sete al').rax).toBe(-256n);
    expect(run('n => mov rax, 5; add rax, 4294967297').rax).toBe(6n);
    expect(run('n => mov rax, 0; add rax, 2147483648').rax).toBe(-2147483648n);
    expect(run('n => mov rax, 3; lea rax, [rax + rax*4 - 1]').rax).toBe(14n);
  });
  it('divides 128 bits and stops where the result does not fit', () => {
    expect(run('n => mov rax, -9; cqo; mov rcx, 8; idiv rcx')).toMatchObject({ rax: -1n, regs: { rdx: wrap(-1n) }, fault: false });
    expect(run('n => mov rax, 0; mov rdx, 1; mov rcx, 4; idiv rcx').rax).toBe(1n << 62n);
    for (const [low, high, by] of [[1, 0, 0], [0, 1, 1]]) expect(run(`n => mov rax, ${low}; mov rdx, ${high}; mov rcx, ${by}; idiv rcx`).fault).toBe(true);
    expect(run('n => mov rax, -9223372036854775808; cqo; mov rcx, -1; idiv rcx').fault).toBe(true);
  });
});

describe('proofs', () => {
  it('says what the presets are about', () => {
    const wrong = (id: string) => Object.entries(verdicts(preset(id))).filter(([, verdict]) => verdict !== 'proved');
    expect(['start', 'saved', 'divided'].map((id) => analyse(preset(id)).proven)).toEqual([true, true, true]);
    expect(wrong('order')).toEqual([['a - b', 'wrong']]);
    expect(wrong('weak')).toEqual([['a + b', 'open'], ['a - b', 'open']]);
    expect(wrong('register')).toEqual([['a + b', 'wrong']]);
    expect(wrong('small')).toEqual([['n', 'wrong'], ['a + n', 'wrong']]);
    expect(wrong('byte')).toEqual([['a < b', 'wrong']]);
    expect(wrong('branch')).toEqual([['a ? b : c', 'wrong']]);
    expect(wrong('divide')).toEqual([['a / 8', 'wrong'], ['a / b', 'wrong']]);
    expect(wrong('peephole')).toEqual([['a * 0', 'wrong'], ['a - a', 'wrong']]);
  });
  it('finds simple expressions that really go wrong', () => {
    const example = (id: string) => analyse(preset(id)).proofs.flatMap((proof) => (proof.example ? [[proof.example.expr, proof.example.broken]] : []));
    expect(example('order')).toEqual([['1 - 0', 'value']]);
    expect(example('register')).toEqual([['0 + (1 + 2)', 'value']]);
    expect(example('byte')).toEqual([['-1 < 0', 'value']]);
    expect(example('divide')).toEqual([['-1 / 8', 'value'], ['-9223372036854775808 / -1', 'stop']]);
    expect(example('peephole')).toEqual([['1 / 0 * 0', 'go'], ['1 / 0 - 1 / 0', 'go']]);
    const [, , branch] = analyse(preset('branch')).proofs;
    expect([branch!.example!.broken, branch!.ways.map(({ verdict }) => verdict)]).toEqual(['stack', ['refuted', 'proved']]);
    expect(branch!.outer).toMatchObject({ expr: '(1 ? 0 : 0) - 1', broken: 'value' });
  });
  it('is content with small tests where the proof is not', () => {
    const { tests, proven } = analyse(preset('small'));
    expect([tests.small.passed, tests.small.count, proven]).toEqual([1000, 1000, false]);
    expect(tests.wide.passed).toBeLessThan(tests.wide.count);
    const weak = analyse(preset('weak'));
    expect([weak.tests.small.passed, weak.tests.wide.passed, weak.proven]).toEqual([1000, 1000, false]);
    expect(analyse(`keep stack\n${preset('weak')}`).proven).toBe(true);
  });
  it('confirms the answer to the exercise', () => {
    const first = preset('register').replace('keep stack', 'keep stack, rbx');
    expect(verdicts(first)['a + b']).toBe('wrong');
    expect(analyse(first).proofs[1]!.example!.broken).toBe('rbx');
    expect(analyse(first.replace('=> a; mov rbx, rax; b; add rax, rbx', '=> push rbx; a; mov rbx, rax; b; add rax, rbx; pop rbx')).proven).toBe(true);
  });
  it('proves ways to write the same thing', () => {
    for (const rule of [
      'a & b => b; push rax; a; pop rcx; not rax; not rcx; or rax, rcx; not rax', 'a ^ b => b; push rax; a; pop rcx; mov rdx, rax; or rax, rcx; and rdx, rcx; sub rax, rdx',
      'a < b => b; push rax; a; pop rcx; xor edx, edx; cmp rax, rcx; setl dl; mov rax, rdx', 'a == b => b; push rax; a; pop rcx; sub rax, rcx; mov rax, 0; sete al',
      'a * 9 => a; lea rax, [rax + rax*8]', '~-a => a; dec rax', 'a + n + m => a; add rax, {n + m}'.replace('add rax, {n + m}', 'mov rcx, {n + m}; add rax, rcx'), 'a < 0 => a; shr rax, 63',
      'a * b + a * c => b; push rax; c; pop rcx; add rax, rcx; push rax; a; pop rcx; imul rax, rcx', 'a ? b : b => b', 'a + n if -2147483648 <= n && n <= 2147483647 => a; add rax, n',
      // As rustc 1.101 does it.
      'a / 8 => a; mov rcx, rax; lea rax, [rcx + 7]; test rcx, rcx; cmovge rax, rcx; sar rax, 3',
    ]) expect(one(rule).proofs[1]!.verdict, rule).toBe('proved');
  });
  it('refuses to prove what is almost right', () => {
    for (const [rule, claim] of [
      ['a / 8 => a; mov rcx, rax; lea rax, [rcx + 8]; test rcx, rcx; cmovge rax, rcx; sar rax, 3', 'value'], ['a < b => b; push rax; a; pop rcx; sub rax, rcx; shr rax, 63', 'value'],
      ['a / b => b; push rax; a; pop rcx; xor rdx, rdx; idiv rcx', 'stop'], ['a + n if n <= 2147483648 => a; add rax, n', 'value'], ['a + b => a; b', 'value'],
      ['a + b => b; push rax; a; pop rcx; add rax, rcx; pop rcx; push rax', 'stack'], ['a + b => b; push rax; push rax; a; pop rcx; add rax, rcx', 'stack'],
    ] as const) { const proof = one(rule).proofs[1]!; expect([proof.verdict, proof.ways.find(({ broken }) => broken)?.broken!.claim], rule).toEqual(['wrong', claim]); }
  });
  it('knows that an earlier rule has taken some numbers', () => {
    expect(verdicts(`${BASE}a * 8 => a; shl rax, 3\na * 8 => a\nrun 1`)['a * 8']).toBe('never');
    const guarded = `${BASE}a + n if n < 0 => a; sub rax, {-n}\na + n => a; add rax, n\na * n if n < 2 => mov rcx, n; push rcx; a; pop rcx; imul rax, rcx\na * n => a; mov rcx, n; imul rax, rcx\nrun 1`;
    expect(Object.values(verdicts(guarded))).toEqual(['proved', 'wrong', 'wrong', 'proved', 'proved']);
    expect(analyse(`keep stack\nn if n < 5 => mov rax, n\nn if n >= 5 => push n; pop rax\nrun 1`).missing).not.toContain('n');
    expect(analyse(`keep stack\nn if n < 5 => mov rax, n\nrun 1`).missing).toContain('n');
  });
  it('asks for a stop only where a division can stop', () => {
    const claims = (source: string) => analyse(source).proofs.at(-1)!.ways[0]!.claims.map(({ claim }) => claim);
    expect(claims(preset('start'))).toEqual(['value', 'stack']);
    expect(claims(preset('divided'))).toEqual(['stop', 'go', 'value', 'stack']);
    expect(verdicts(`${BASE}a * 0 => mov rax, 0\nrun 1`)['a * 0']).toBe('proved');
  });
  it('says that it does not know when products are taken apart', () => {
    const { verdict, ways } = one('(a & b) * (a & b) + a * 0 => b; push rax; a; pop rcx; and rax, rcx; imul rax, rax; xor rax, 0').proofs[1]!;
    expect([verdict, ways[0]!.verdict]).toEqual(['proved', 'proved']);
    const hard = one('a * b & 1 => b; push rax; a; pop rcx; and rax, rcx; and rax, 1').proofs[1]!;
    expect([hard.verdict, hard.ways[0]!.verdict, hard.example]).toEqual(['open', 'unknown', undefined]);
  });
});

describe('random rules', () => {
  it('never breaks what was proven, and every example is really wrong', () => {
    const seen = { proved: 0, wrong: 0 };
    for (let seed = 1; seed <= 60; seed++) {
      const source = randomRules(seed);
      const result = analyzeProven(source);
      if (!result.ok) continue;
      const { proofs, proven, tests, program } = result.analysis;
      for (const { verdict, example, ways } of proofs) {
        if (verdict === 'proved') { seen.proved++; expect(ways.every((way) => way.claims.every((claim) => claim.verdict === 'proved')), source).toBe(true); }
        if (verdict === 'wrong') { seen.wrong++; expect(check(program, example!.of, false).broken, source).toBeTruthy(); }
      }
      if (proven) expect([tests.small.passed, tests.wide.passed], source).toEqual([tests.small.count, tests.wide.count]);
    }
    expect(seen.proved).toBeGreaterThan(100);
    expect(seen.wrong).toBeGreaterThan(50);
  }, 60_000);
});

describe('bits', () => {
  it('agrees with numbers on every operation', () => {
    const words = new Words();
    const [x, y] = [words.unknown('x'), words.unknown('y')];
    const { bits } = words;
    const [a, b] = [words.word(x), words.word(y)];
    const samples = [0n, 1n, -1n, 7n, -8n, 1n << 40n, -(1n << 63n), (1n << 63n) - 1n, 123456789012345n, -98765432109876n];
    const level = (bit: number) => [...bits.levels(bit)][0]!;
    const results: [string, number[], (left: bigint, right: bigint) => bigint][] = [
      ['add', bits.add(a, b), (left, right) => left + right], ['negate', bits.negate(a), (left) => -left], ['xor', bits.each(a, b, (p, q) => bits.xor(p, q)), (left, right) => left ^ right],
      ['times 10', words.word(words.times(x, words.constant(10n))), (left) => left * 10n], ['by 8', bits.divide(a, 8n), (left) => signed(left) / 8n], ['by -3', bits.divide(a, -3n), (left) => signed(left) / -3n], ['sar 5', bits.shift(a, 5, a[63]), (left) => signed(left) >> 5n],
      ['less', [bits.less(a, b), ...Array<number>(63).fill(0)], (left, right) => (signed(left) < signed(right) ? 1n : 0n)], ['equal', [bits.equal(a, b), ...Array<number>(63).fill(0)], (left, right) => (left === right ? 1n : 0n)],
    ];
    for (const left of samples) for (const right of samples) {
      const model = new Map([...a.map((bit, at): [number, boolean] => [level(bit), ((wrap(left) >> BigInt(at)) & 1n) === 1n]), ...b.map((bit, at): [number, boolean] => [level(bit), ((wrap(right) >> BigInt(at)) & 1n) === 1n])]);
      for (const [name, word, by] of results) expect(word.reduce((sum, bit, at) => sum + (bits.under(bit, model) ? 1n << BigInt(at) : 0n), 0n), `${name} ${left} ${right}`).toBe(wrap(by(wrap(left), wrap(right))));
    }
  });
});

describe('what it refuses', () => {
  it('says what is missing and where', () => {
    expect(issue('n => mov rax, n')).toMatchObject({ message: expect.stringContaining('run') });
    expect(issue('run 1')).toMatchObject({ message: expect.stringContaining('n => mov rax, n') });
    expect(issue('a => a\nrun 1').message).toContain('永远不会变简单');
    expect(issue('n => n\nrun 1').message).toContain('没完没了');
    expect(issue('n => mov rax, m\nrun 1')).toMatchObject({ at: 'm' });
    expect(issue('n => mov rax, n\na + b => c\nrun 1')).toEqual({ message: '左边没有 c。', at: 'c' });
    expect(issue('n => mov rax, n\n-a => a; add rax, {a + 1}\nrun 1')).toEqual({ message: 'a 是一个表达式，编译时还不知道它的值。', at: 'a' });
    expect(issue('keep rax\nn => mov rax, n\nrun 1').message).toContain('rax');
    expect(issue('n => again: mov rax, n; jmp again\nrun 1').message).toContain('只能往后跳');
    expect(issue('n => push eax\nrun 1').message).toContain('push rax');
    expect(issue('n => lea rax, [rax + rcx + rdx]\nrun 1').message).toContain('最多两个寄存器');
    expect(issue('n => mov rax, 99999999999999999999\nrun 1').message).toContain('64 位');
    expect(issue(`n => mov rax, n\nrun ${'('.repeat(30)}1${')'.repeat(30)}`).message).toContain('嵌套太深');
    expect(issue(`n => mov rax, n\nrun ${Array(40).fill('1').join(' + ')}`).message).toContain('表达式太大');
    expect(issue(`// ${'x'.repeat(2000)}\nn => mov rax, n\nrun 1`).message).toContain('程序太长');
    expect(issue('n => mov rax, n；run 1').message).toContain('；');
  });
  it('wants the flags to come from a comparison', () => {
    expect(issue('n => mov rax, n\n-a => a; add rax, 1; sete al\nrun 1')).toMatchObject({ message: expect.stringContaining('sete'), at: 'sete al' });
    expect(issue('n => mov rax, n\na == b => cmp rax, rcx; a; sete al\nrun 1').message).toContain('标志位');
  });
  it('stops where rules make too much code', () => {
    const rules = `n => mov rax, n\n-a => ${Array(8).fill('a').join('; ')}\nrun ${'-('.repeat(8)}1${')'.repeat(8)}`;
    expect(analyse(rules).run.problem).toContain('已停止');
  });
  it('shows a run from the numbers that were there before', () => {
    const { run } = analyse(preset('branch'));
    expect(run.check).toMatchObject({ want: 5n, broken: 'stack' });
    expect(run.check!.outcome.trace.at(-1)!.stack).toEqual([...PV_START.stack, 6n]);
  });
});
