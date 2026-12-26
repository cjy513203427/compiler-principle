import { describe, expect, it } from 'vitest';
import { contractsPresets } from '../content/contracts';
import { constant, holds, plus, scale, solve, variable, type Fact, type Formula, type Poly } from './arith';
import { analyzeContracts, CT_LIMITS, guesses, runMain, trial, type CtAnalysis } from './contracts';
import { randomContracts } from './contracts.random';
import { RT_LIMITS } from './minirattle';

const check = (source: string): CtAnalysis => { const result = analyzeContracts(source); if (!result.ok) throw new Error(`${result.issue.message}: ${source.slice(result.issue.start, result.issue.end)}`); return result.analysis; };
const refusal = (source: string) => { const result = analyzeContracts(source); return result.ok ? undefined : { message: result.issue.message, at: source.slice(result.issue.start, result.issue.end) }; };
const code = (id: string) => contractsPresets.find((one) => one.id === id)!.code;
const main = '\nfn main() {}\n';
const SIGNS = { proved: '', refuted: ' ✗', unknown: ' ?', missing: ' –' };
/** The goals of the functions, with a mark on those that are not proven. */
const goals = (source: string) => check(source + (source.includes('fn main') ? '' : main)).goals.map(({ name, verdict }) => name + SIGNS[verdict]);
const answer = (formulas: Formula[]) => solve(formulas).kind;

describe('the solver', () => {
  let state = 5;
  const below = (limit: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor((state / 2 ** 32) * limit); };
  const names = ['x', 'y', 'z'];
  const fact = (op: Fact['op'], poly: Poly): Formula => ({ kind: 'fact', fact: { op, poly } });

  it('agrees with trying every number in a box', () => {
    const size = 6;
    const box = names.flatMap((name) => [fact('ge', plus(variable(name), constant(BigInt(size)))), fact('ge', plus(constant(BigInt(size)), variable(name), -1n))]);
    const all: Map<string, bigint>[] = [];
    for (let x = -size; x <= size; x++) for (let y = -size; y <= size; y++) for (let z = -size; z <= size; z++) all.push(new Map([['x', BigInt(x)], ['y', BigInt(y)], ['z', BigInt(z)]]));
    const tally = { none: 0, model: 0 };
    for (let round = 0; round < 400; round++) {
      const facts = Array.from({ length: 2 + below(4) }, (): Fact => ({
        op: below(3) ? 'ge' : 'eq', poly: names.reduce((sum, name) => plus(sum, scale(variable(name), BigInt(below(9) - 4))), constant(BigInt(below(21) - 10))),
      }));
      // Every other round one of the facts may fail as long as another holds.
      const formulas: Formula[] = round % 2 ? facts.map((one) => ({ kind: 'fact', fact: one })) : [{ kind: 'or', of: facts.slice(0, 2).map((one) => ({ kind: 'fact', fact: one })) }, ...facts.slice(2).map((one): Formula => ({ kind: 'fact', fact: one }))];
      const right = (model: Map<string, bigint>) => (round % 2 ? facts.every((one) => holds(one, model)) : facts.slice(0, 2).some((one) => holds(one, model)) && facts.slice(2).every((one) => holds(one, model)));
      const got = solve([...box, ...formulas]);
      expect(got.kind).toBe(all.some(right) ? 'model' : 'none');
      if (got.kind === 'model') expect(right(new Map(names.map((name) => [name, got.model.get(name) ?? 0n])))).toBe(true);
      tally[got.kind as 'none' | 'model']++;
    }
    expect(Math.min(tally.none, tally.model)).toBeGreaterThan(80);
  });

  it('knows that whole numbers have gaps', () => {
    const [x, y] = [variable('x'), variable('y')];
    // 4 ≤ 3x ≤ 5, and 2x = 2y + 1: a fraction would do, a whole number doesn't.
    expect(answer([fact('ge', plus(scale(x, 3n), constant(-4n))), fact('ge', plus(constant(5n), x, -3n))])).toBe('none');
    expect(answer([fact('eq', plus(plus(scale(x, 2n), y, -2n), constant(-1n)))])).toBe('none');
    // Pugh's example for the dark shadow: 27 ≤ 11x + 13y ≤ 45 and -10 ≤ 7x - 9y ≤ 4.
    const [first, second] = [plus(scale(x, 11n), y, 13n), plus(scale(x, 7n), y, -9n)];
    expect(answer([fact('ge', plus(first, constant(-27n))), fact('ge', plus(constant(45n), first, -1n)), fact('ge', plus(second, constant(10n))), fact('ge', plus(constant(4n), second, -1n))])).toBe('none');
  });
});

describe('goals and verdicts', () => {
  it('finds what each preset is there for', () => {
    expect(Object.fromEntries(contractsPresets.map(({ id }) => [id, check(code(id)).goals.filter(({ verdict }) => verdict !== 'proved').map((goal) => `${goal.function} ${goal.name} ${goal.verdict}: ${goal.replay?.kind}`)]))).toEqual({
      'ct-max': [], 'ct-middle': ['middle overflow_add-result refuted: fails'], 'ct-share': ['main share(…)₁-requires refuted: fails'], 'ct-sum': [],
      'ct-weak': ['count_above overflow_add-count refuted: never'], 'ct-root': ['root overflow_mul-r refuted: fails'], 'ct-search': [], 'ct-recursion': [], 'ct-misleading': [],
      'ct-squares': ['squares returns unknown: undefined'],
    });
    expect(check(code('ct-root')).goals.find(({ verdict }) => verdict === 'refuted')!.replay).toEqual({ kind: 'fails', inputs: [{ name: 'n', value: '225' }], tried: 1 });
    expect(check(code('ct-misleading')).empty).toEqual([{ function: 'never', line: 8, of: 'requires' }]);
  });

  it('walks back to the start of the function', () => {
    const { goals: found } = check('fn f(low: u32, high: u32) -> u32\n    requires { low ≤ high }\n    ensures { result ≤ high }\n{\n    let d = (high - low) / 2;\n    let m = low + d;\n    m\n}' + main);
    const way = found.find(({ name }) => name === 'returns')!.ways[0]!;
    expect([way.start, ...way.steps.map(({ line, kind, text, goal }) => `${line} ${kind} ${text}: ${goal}`)]).toEqual([
      'result ≤ high', '7 set result = m: m ≤ high', '6 set m = low + d: low + d ≤ high', '5 set d = (high - low) / 2: low + (high - low) / 2 ≤ high', '2 requires low ≤ high: low + (high - low) / 2 ≤ high',
    ]);
    expect(way.facts.map(({ text }) => text)).toEqual(['low ≤ high']);
  });

  it('names the goals of Rattle’s own small tests as their proofs in Rattle do', () => {
    // Two shortcuts: Rattle also asks for casts to a larger type (two in `mean`), and names the goal of an early return after its branch (in `twice_negated`).
    expect(goals('fn next_index(index: usize, length: usize) -> usize\n    ensures { result ≤ length }\n{\n    let next = if index < length { index + 1 } else { 0 };\n    if next != length { next + 1 } else { next }\n}')).toEqual(['overflow_add-next', 'overflow_add-result', 'returns']);
    expect(goals('fn predecessor(n: u32) -> u32\n    ensures { result ≡ n - 1 }\n{\n    if n == 0 { 0 } else { n - 1 }\n}')).toEqual(['returns', 'overflow_sub-result']);
    expect(goals('fn gap(a: u8, b: u8) -> u8 {\n    if (a < b) != true { a - b } else { 0 }\n}')).toEqual(['overflow_sub-result']);
    expect(goals('fn twice_negated(n: u8) -> u8\n    ensures { result ≡ 0 }\n{\n    if !(n != 0) {\n        return n;\n    }\n    0\n}')).toEqual(['returns']);
    expect(goals('fn mean(a: u8, b: u8) -> u8\n    ensures { result ≡ (a + b) / 2 }\n{\n    ((a as u32 + b as u32) / 2) as u8\n}')).toEqual(['overflow_add-result', 'cast-result', 'returns']);
    expect(goals('fn halves(a: u8, b: u8) -> u8 {\n    let left = a / 2;\n    let right = b / 2;\n    prove! { left + right < 256 };\n    left + right\n}')).toEqual(['prove', 'overflow_add-result']);
  });

  it('asks for a measure, a total callee and a smaller call', () => {
    expect(goals('#[total]\nfn f(n: u8) -> u8 {\n    let mut i = 0;\n    while i < n { i += 1; }\n    i\n}')).toEqual(['overflow_add-i', 'loop-i-smaller –']);
    expect(goals('fn g(n: u8) -> u8 { n }\n#[total]\nfn f(n: u8) -> u8 { g(n) }')).toEqual(['g(…)₁-ends –']);
    expect(goals('#[total]\nfn f(n: u32) -> u32\n    measure { n }\n{\n    if n == 0 { 0 } else { f(n / 2) }\n}')).toEqual(['f(…)₁-smaller']);
    expect(goals('#[total]\nfn f(n: u32) -> u32\n    measure { n }\n{\n    if n == 7 { 0 } else { f(n / 2) }\n}')).toEqual(['f(…)₁-smaller ✗']);
    expect(goals('#[total]\nfn even(n: u32) -> bool\n    measure { n }\n{\n    if n == 0 { true } else { odd(n - 1) }\n}\n#[total]\nfn odd(n: u32) -> bool\n    measure { n }\n{\n    if n == 0 { false } else { even(n - 1) }\n}')).toEqual(['overflow_sub-result', 'odd(…)₁-smaller', 'overflow_sub-result', 'even(…)₁-smaller']);
  });

  it('knows only the invariant after a loop, and only the contract after a call', () => {
    const count = (invariant: string) => goals(`fn f(n: u8) -> u8\n    ensures { result ≡ n }\n{\n    let mut i = 0;\n    while i < n\n        invariant { ${invariant} }\n    {\n        i += 1;\n    }\n    i\n}`);
    expect(count('i ≤ n').at(-1)).toBe('returns');
    expect(count('0 ≤ i').at(-1)).toBe('returns ✗');
    const call = (ensures: string) => goals(`fn one() -> u8\n${ensures}{ 1 }\nfn f() -> u8\n    ensures { result ≡ 1 }\n{ one() }`);
    expect([call('').at(-1), call('    ensures { result ≡ 1 }\n').at(-1)]).toEqual(['returns ✗', 'returns']);
  });

  it('counts like AnTT inside contracts and like the machine outside', () => {
    expect(goals('fn f(a: u8, b: u8) -> u8\n    requires { a < b }\n    ensures { result ≡ a - b × a / 0 ≡ 0 × a % 0 ≡ a }\n{ 0 }')).toEqual(['returns']);
    expect(goals('fn f(a: u8, b: u8) -> u8\n    requires { a < b }\n{ a - b }')).toEqual(['overflow_sub-result ✗']);
    // A sum in a contract has no upper limit.
    expect(goals('fn f(a: u8, b: u8) -> u8\n    ensures { result ≡ a + b }\n{ if a < 100 && b < 100 { a + b } else { 0 } }')).toEqual(['overflow_add-result', 'returns ✗']);
  });

  it('takes nothing from a subtraction that a condition skipped', () => {
    const skipped = (first: string) => goals(`fn f(a: u8, b: u8) -> u8\n    ensures { result ≡ 0 }\n{\n    if ${first} { 0 } else if b < a { 1 } else { 0 }\n}`).at(-1);
    // With a = 5 and b = 1 the result is 1.
    expect(skipped('b >= a && (b - a) / 2 > 3')).toBe('returns ✗');
    expect(skipped('b > a && 9 / (b - a) > 3')).toBe('returns ✗');
    expect(goals('fn f(a: u8, length: u8, s: &[u8]) -> bool\n    ensures { result ≡ true }\n    requires { length < length s.now × a ≤ length }\n{\n    s[(length - a) as usize] == s[length as usize - a as usize]\n}')).toEqual(['overflow_sub-result', 'in_bounds-s', 'overflow_sub-result-2', 'in_bounds-s-2', 'returns']);
  });

  it('solves the exercise of the page', () => {
    const better = code('ct-weak').replace('invariant { i ≤ length readings.now }', 'invariant { i ≤ length readings.now × count ≤ i }').replace('-> usize\n', '-> usize\n    ensures { result ≤ length readings.now }\n');
    expect(better).toContain('count ≤ i');
    expect(better).toContain('ensures { result ≤ length');
    const { proven, runs } = check(better);
    expect(proven).toBe(true);
    expect(runs.map(({ printed, checks }) => [printed.join(), checks.overflow, checks.bounds])).toEqual([['2', 5, 3], ['2', 0, 3], ['2', 0, 0]]);
  });
});

describe('running', () => {
  it('prints and fails like rustc 1.101, in debug and in release', () => {
    const seen = (id: string) => check(code(id)).runs.map(({ printed, end }) => [...printed, ...(end ? [`${end.line}: ${end.message}`] : [])].join(' | '));
    expect(seen('ct-middle')).toEqual(['15 | 5: attempt to add with overflow', '15 | 1852516353']);
    expect(seen('ct-share')).toEqual(['1 | 6: attempt to divide by zero', '1 | 6: attempt to divide by zero']);
    expect(seen('ct-root')).toEqual(['3 14 | 6: attempt to multiply with overflow', '3 14 | 38']);
    expect(['ct-max', 'ct-sum', 'ct-search', 'ct-recursion'].map((id) => new Set(seen(id)))).toEqual(['5', '5050', '3', '5050'].map((one) => new Set([one])));
    const edge = (line: string) => ['debug', 'release'].map((mode) => { const { printed, end } = runMain(`fn f(a: u8, b: u8, s: &[u32]) -> u8 { ${line} }\nfn main() { println!("{}", f(200, 100, &[1, 2])); }\n`, mode as 'debug'); return end?.message ?? printed.join(); });
    expect(edge('a + b')).toEqual(['attempt to add with overflow', '44']);
    expect(edge('b - a')).toEqual(['attempt to subtract with overflow', '156']);
    expect(edge('a * b')).toEqual(['attempt to multiply with overflow', '32']);
    expect(edge('a % (b - 100)')).toEqual(Array(2).fill('attempt to calculate the remainder with a divisor of zero'));
    expect(edge('s[b as usize] as u8')).toEqual(Array(2).fill('index out of bounds: the len is 2 but the index is 100'));
  });

  it('never breaks a goal that was proven', () => {
    const tally = { proved: 0, refuted: 0, trials: 0, broken: 0 };
    for (let seed = 1; seed <= 150; seed++) {
      const source = randomContracts(seed);
      const { goals: found, program } = check(source);
      for (const { verdict } of found) if (verdict === 'proved' || verdict === 'refuted') tally[verdict]++;
      for (const fn of program.functions.values()) {
        if (fn.name === 'main') continue;
        let left = 40;
        for (const inputs of guesses(fn)) {
          if (!left--) break;
          const { broken, fits } = trial(program, fn, inputs);
          tally.trials += Number(fits);
          if (!broken) continue;
          tally.broken++;
          expect(found.find((goal) => goal.function === broken.function && goal.name === broken.goal)?.verdict, `${broken.function} ${broken.goal}\n${source}`).not.toBe('proved');
        }
      }
    }
    expect(tally.proved).toBeGreaterThan(300);
    expect(tally.refuted).toBeGreaterThan(200);
    expect(tally.broken).toBeGreaterThan(500);
    expect(tally.trials).toBeGreaterThan(3000);
  }, 60_000);
});

describe('what is refused, and where', () => {
  it.each([
    ['fn f(n: i32) -> u8 { 0 }', '这里的类型只能是 u8、u32、usize、bool、&[u8] 或 &[u32]。', 'i32'],
    ['fn f(n: u8) -> u8 { m }', undefined, 'm'],
    ['fn f(n: u8) -> u8 { n = 1; n }', 'n 没有写 mut，不能改。', 'n'],
    ['fn f(n: u8, m: u32) -> u32 { n + m }', '类型对不上：这里要 u8，现在是 u32。', 'm'],
    ['fn f(n: u8) -> u8 { for i in 0..n {} n }', '这里没有 for，循环请用 while。', 'for'],
    ['fn f(n: u8) -> u8 ensures { result ≤ m } { n }', '契约里没有叫 m 的东西。', 'm'],
    ['fn f(n: u8) -> u8 requires { result ≤ n } { n }', 'result 只能写在 ensures 里。', 'result'],
    ['fn f(n: u8) -> u8 ensures { n } { n }', '这里要写一个条件，不是一个数。', undefined],
    ['fn f(n: u8) -> u8 { 300 }', '这个数放不进 u8。', '300'],
    ['fn f(n: u8) -> u8 { println!("{}", n); n }', undefined, 'println'],
  ])('%s', (source, message, at) => {
    const got = refusal(source + main)!;
    expect(got).toBeDefined();
    if (message) expect(got.message).toBe(message);
    if (at) expect(got.at).toContain(at);
  });

  it('keeps its limits', () => {
    expect(refusal('fn f(n: u8) -> u8 { n }')!.message).toContain('还缺一个 main');
    expect(refusal(`fn f(n: u8) -> u8 { ${'('.repeat(40)}n${')'.repeat(40)} }${main}`)!.message).toContain(String(RT_LIMITS.nesting));
    expect(refusal('x'.repeat(RT_LIMITS.source + 1))).toBeDefined();
    // Twelve ifs in a row make 4096 ways.
    expect(refusal(`fn f(n: u8) -> u8 {\n    let mut m = n;\n${'    if m > 3 { m = m / 2; }\n'.repeat(12)}    m + 1\n}${main}`)!.message).toContain('路太多');
    const endless = check('fn f() -> u8 {\n    while true {}\n    0\n}\nfn main() { println!("{}", f()); }\n');
    expect(endless.runs[0]!.end).toEqual({ line: 2, message: '走了太多步还没有结束，停在这里。' });
    expect(endless.runs[0]!.operations).toBeLessThanOrEqual(CT_LIMITS.steps);
  });
});
