import { describe, expect, it } from 'vitest';
import { borrowckPresets } from '../content/borrowck';
import { seededRandom } from '../testing/random';
import { analyzeBorrows, BORROW_LIMITS, BORROW_RULES, checkBorrows, holdersAt, loanLines, type BorrowIssue, type BorrowReport} from './borrowck';
import { randomBorrows, trimBorrows } from './borrowck.random';

function analyze(source: string): BorrowReport {
  const result = analyzeBorrows(source);
  if (!result.ok) throw new Error(`${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`);
  return result.analysis;
}
const preset = (id: string) => borrowckPresets.find((one) => one.id === `bc-${id}`)!.code;
const codes = (issues: BorrowIssue[]) => [...new Set(issues.map(({ code, line }) => `${code}@${line}`))].sort().join(' ');
const verdicts = (source: string) => { const { verdicts: said } = analyze(source); return BORROW_RULES.map((rule) => codes(said[rule])); };
/** All complaints under the rules of rustc: NLL, and Polonius with the ways out of a panic. */
function asRustc(source: string) {
  const result = checkBorrows(source, { all: true, polonius: true });
  if (!result.ok) return undefined;
  const { moves, functions } = result.analysis;
  return (['points', 'paths'] as const).map((rule) => codes([...moves, ...functions.flatMap(({ issues }) => issues[rule])]));
}
const lines = (source: string, name: string, loan: number) => { const { functions } = analyze(source); const found = functions.find(({ fn }) => fn.name === name)!; return BORROW_RULES.map((rule) => [...loanLines(found, loan, rule).keys()].sort((a, b) => a - b).join(' ')); };

/** What rustc 1.101.0 (NLL) and the nightly of 2026-12-25 (Polonius) say about random programs, and what the nightly's program printed. */
const GOLD: [seed: number, stable: string, nightly: string, output: string][] = [
  [1, 'E0716@29 E0716@31', 'E0716@29', ''],
  [11, '', '', '2|3|2|3|4'],
  [12, '', '', '2|2|6'],
  [15, '', '', '2|3|3'],
  [17, 'E0499@22 E0713@26', 'E0499@22 E0713@26', ''],
  [19, 'E0499@31 E0499@32', 'E0499@32', ''],
  [20, '', '', '2|2|0'],
  [21, '', '', '11|2|11'],
  [23, '', '', '8|8|3|6'],
  [27, '', '', '4|5|2|0|4'],
  [29, 'E0503@24 E0515@34', 'E0503@24 E0515@34', ''],
  [83, 'E0713@25 lifetime@25', 'E0713@25 lifetime@25', ''],
  [101, 'E0515@23 E0716@22', 'E0515@23 E0716@22', ''],
  [103, 'E0713@31 lifetime@31', 'E0713@31 lifetime@31', ''],
  [138, 'E0499@32', '', '4|7|2|0|4|7'],
  [142, 'E0499@25 E0499@27', '', '7|2|0|7'],
  [189, 'E0502@28', '', '3|2|3|4'],
  [257, 'E0502@26', '', '2|2|3|4|7'],
  [385, 'E0499@35 E0503@26 E0506@32', '', '2|2'],
];

/** The rule by scope next to rustc 1.30.1 of November 2018, the last one with only the old borrow checker. */
const OLD: [seed: number, errors: string][] = [
  [11, 'E0506@27'],
  [17, 'E0499@22 E0502@26 E0502@32 E0506@25'],
  [19, 'E0499@31 E0499@32 E0502@41'],
  [20, 'E0499@31 E0506@29'],
  [21, 'E0502@35 E0502@36'],
  [23, 'E0502@35 E0502@36 E0502@37'],
  [27, 'E0502@37'],
  [142, 'E0499@25 E0499@27 E0502@36 E0502@37'],
  [257, 'E0502@26 E0502@36 E0502@37 E0502@38'],
];

describe('borrow checking', () => {
  it('agrees with rustc on random programs', () => {
    for (const [seed, stable, nightly, output] of GOLD) {
      const source = trimBorrows(randomBorrows(seed, 5), 'paths');
      expect([seed, ...asRustc(source)!, nightly ? '' : analyze(source).output!.join('|')]).toEqual([seed, stable, nightly, output]);
    }
  });

  it('agrees with a rustc from before NLL when it goes by scope', () => {
    for (const [seed, errors] of OLD) {
      const result = checkBorrows(trimBorrows(randomBorrows(seed, 5), 'paths'), { all: true });
      expect([seed, result.ok && codes(result.analysis.functions.flatMap(({ issues }) => issues.scope))]).toEqual([seed, errors]);
    }
  });

  it('gives the presets the verdicts of rustc', () => {
    // All ten were compiled with rustc 1.101.0 and with the nightly of 2026-12-25, edition 2024.
    expect(borrowckPresets.map(({ id, code }) => { const [, points, paths] = verdicts(code); return [id, points, paths, analyze(code).output?.join('|') ?? '']; })).toEqual([
      ['bc-last', '', '', '12'],
      ['bc-early', 'E0503@7', '', '107 5'],
      ['bc-reuse', 'E0515@6', '', 'draft 5|kept 8'],
      ['bc-dangle', 'E0597@8', 'E0597@8', ''],
      ['bc-guard', 'E0502@13', 'E0502@13', ''],
      ['bc-fields', 'E0502@11', 'E0502@11', ''],
      ['bc-loop', 'E0499@7', 'E0499@7', ''],
      ['bc-alias', 'E0506@9', 'E0506@9', ''],
      ['bc-signature', 'E0515@9 lifetime@5', 'E0515@9 lifetime@5', ''],
      ['bc-call', 'E0503@10', 'E0503@10', ''],
    ]);
    // rustc 1.30.1 refuses the same lines, but says E0506 for n += 10 and E0597 for a returned reference to a local variable.
    expect(borrowckPresets.map(({ code }) => verdicts(code)[0])).toEqual([
      'E0502@6 E0503@5', 'E0503@7', 'E0515@6', 'E0597@4 E0597@8', 'E0499@11 E0502@10 E0502@13',
      'E0502@11', 'E0499@7 E0502@12', 'E0506@9', 'E0515@9 lifetime@5', 'E0503@10 E0503@5',
    ]);
  });

  it('never accepts less with a more precise rule', () => {
    let [byPoint, byPath, sum] = [0, 0, 0];
    for (let seed = 1; seed < 500; seed++) {
      const result = analyzeBorrows(trimBorrows(randomBorrows(seed, 4 + (seed % 6)), 'paths'));
      if (!result.ok) continue;
      const { verdicts: said, functions, followed } = result.analysis;
      if (!said.scope.length) expect([seed, codes(said.points)]).toEqual([seed, '']);
      if (!said.points.length) expect([seed, codes(said.paths), followed]).toEqual([seed, '', []]);
      if (said.scope.length && !said.points.length) byPoint++;
      if (said.points.length && !said.paths.length) byPath++;
      for (const found of functions) for (const { index } of found.loans) {
        const [scope, points, paths] = BORROW_RULES.map((rule) => loanLines(found, index, rule));
        for (const line of paths!.keys()) expect(points!.has(line)).toBe(true);
        for (const line of points!.keys()) expect(scope!.has(line)).toBe(true);
        sum += scope!.size - paths!.size;
      }
    }
    expect(byPoint).toBeGreaterThan(50);
    expect(byPath).toBeGreaterThan(3);
    expect(sum).toBeGreaterThan(500);
  });

  it('knows on which lines a borrow lives', () => {
    expect(lines(preset('last'), 'main', 0)).toEqual(['3 4 5 6', '3 4', '3 4']);
    // The early return: only the last rule sees that nobody needs L1 on line 7.
    expect(lines(preset('early'), 'free', 0)).toEqual(['3 4 5 7 8 9', '3 4 5 7 9', '3 4 5 9']);
    expect(lines(preset('reuse'), 'newest', 0)).toEqual(['3 4 5 6 7', '3 4 5 6 7', '3 4']);
    expect(lines(preset('guard'), 'main', 0)).toEqual(['8 9 10 11 12 13 14', '8 9', '8 9']);
    // A round of the loop starts with the loan of the round before.
    expect(lines(preset('loop'), 'main', 1)).toEqual(['6 7 8 9 10 11 12', '6 7 8 9 10 11', '6 7 8 9 10 11']);
    expect(lines(preset('alias'), 'main', 2)[2]).toBe('8 9 10');
  });

  it('follows only the loans that the quick look can not clear', () => {
    const count = (id: string) => { const { functions, followed } = analyze(preset(id)); return [functions.reduce((sum, { loans }) => sum + loans.length, 0), followed.length]; };
    expect(count('last')).toEqual([1, 0]);
    expect(count('early')).toEqual([4, 1]);
    expect(count('fields')).toEqual([3, 1]);
  });

  it('tells who holds what', () => {
    const { frames, functions } = analyze(preset('alias'));
    const stored = frames.find(({ event, line }) => event === 'flow' && line === 8)!;
    expect(stored.loans).toEqual([2]);
    expect(holdersAt(functions[stored.at]!, stored.view)).toEqual([{ name: 'seen', caller: false, live: true, now: [0, 2], ever: [0, 2] }]);
    const early = analyze(preset('early'));
    const clash = early.frames.find(({ event }) => event === 'clash')!;
    expect(clash).toMatchObject({ line: 7, loans: [0], rules: ['scope', 'points'] });
    // The caller's lifetime holds the loan somewhere, but not on the way to this line.
    expect(holdersAt(early.functions[clash.at]!, clash.view).find(({ caller }) => caller)).toMatchObject({ name: "'s", now: [] });
  });

  it('steps through the reasons in order', () => {
    const steps = (id: string) => analyze(preset(id)).frames.map(({ event, line }) => `${event} ${line}`);
    expect(steps('last')).toEqual(['start 2', 'lend 3', 'over 4', 'clash 5', 'clash 6', 'end 7']);
    expect(steps('reuse')).toEqual(['start 2', 'lend 3', 'over 4', 'clash 7', 'end 7', 'start 9', 'lend 10', 'end 11']);
    expect(steps('signature')).toEqual(['start 2', 'promise 5', 'end 6', 'start 8', 'lend 9', 'clash 10', 'end 10']);
  });

  it('answers the challenge and the question', () => {
    const changed = preset('early').replace('    let a = &mut s.a;\n    if *a == 0 {\n        return a;', '    if s.a == 0 {\n        return &mut s.a;');
    expect(changed).not.toBe(preset('early'));
    expect(verdicts(changed)).toEqual(['', '', '']);
    expect(analyze(changed).output).toEqual(['107 5']);
    expect(verdicts('fn main() {\nlet mut n = 1;\nlet r = &mut n;\n*r += 1;\nn += 10;\nprintln!("{}", *r);\n}')).toEqual(['E0503@5', 'E0503@5', 'E0503@5']);
  });

  it('keeps the table of the lesson', () => {
    // Rows: what happens to n while it is lent with & or &mut, and the loan is used again. The codes are those of rustc.
    const row = (action: string) => ['&n', '&mut n'].map((lend) => verdicts(`struct Box(i32);\nfn eat(b: Box) {}\nfn look<T1>(x: i32) {}\nfn main() {}`.replace('<T1>', '') + `\nfn f() { let mut n = Box(1); let r = ${lend}; ${action} look(r.0); }`)[1]);
    expect(row('look(n.0);')).toEqual(['', 'E0503@5']);
    expect(row('let a = &n; look(a.0);')).toEqual(['', 'E0502@5']);
    expect(row('let a = &mut n; look(a.0);')).toEqual(['E0502@5', 'E0499@5']);
    expect(row('n = Box(2);')).toEqual(['E0506@5', 'E0506@5']);
    expect(row('eat(n);')).toEqual(['E0505@5', 'E0505@5']);
    const gone = (lend: string) => verdicts(`struct B(i32);\nfn look(x: i32) {}\nfn main() { let r; { let mut n = B(1); r = ${lend}; } look(r.0); }`)[1];
    expect([gone('&n'), gone('&mut n')]).toEqual(['E0597@3', 'E0597@3']);
  });
});

/**
 * The cases of rattle/compiler/borrowck/tests of https://github.com/anthropics/rattle (commit 3237c149, Apache 2.0), written again
 * in the language of this lab. What starts with bad_ is an error there as well.
 */
const RATTLE_TYPES = `struct Pair { a: i32, b: i32 }
struct Guard<'a>(&'a mut i32);
impl Drop for Guard<'_> { fn drop(&mut self) { *self.0 = 0; } }
fn read(_: &i32) {}
fn next(it: &mut i32) -> &mut i32 { it }
fn main() {}
`;
const RATTLE_CASES = `fn fields_apart(p: &mut Pair) { let a = &mut p.a; p.b = 1; *a = 2; }
fn bad_field_and_whole(p: &mut Pair) { let a = &mut p.a; let q = &*p; *a = 2; read(&q.b); }
fn behind_shared(x: &i32, y: &i32) { let mut s = x; let p = &mut s; let r = &**p; s = y; read(r); read(s); }
fn bad_stored_local<'a>(out: &mut &'a i32) { let x = ask(); let n = if x { 1 } else { 2 }; *out = &n; }
fn bad_dangles() { let r; { let x = 1; r = &x; } read(r); }
fn bad_next_turn(k: &i32) { let mut r = k; while ask() { let x = 1; read(r); r = &x; } }
fn set(p: &mut Pair, a: i32) { p.a = a; }
fn get(p: &Pair) -> i32 { p.a }
fn two_phases(p: &mut Pair) { set(p, get(p)); }
fn copy_from(p: &mut Pair, a: &i32) { p.a = *a; }
fn bad_activation(p: &mut Pair) { copy_from(p, &p.b); }
fn bad_write_while_reserved(p: &mut Pair) { set(p, { p.b = 1; 2 }); }
fn bad_immutable(p: Pair) { set(&mut p, 1); }
fn bad_behind_shared(p: &&mut Pair) { p.a = 1; }
fn returned_on_one_path(p: &mut Pair, c: bool) -> &mut i32 { let a = &mut p.a; if c { return a; } p.a = 1; &mut p.b }
fn bad_returned_on_both(p: &mut Pair, c: bool) -> &mut i32 { let a = &mut p.a; if c { p.a = 1; } a }
fn reused<'a>(k: &'a i32) -> &'a i32 { let x = 1; let mut r = &x; read(r); r = k; r }
fn bad_through_alias(k: &i32) { let mut x = 1; let mut s = k; let p = &mut s; *p = &x; x = 2; read(s); }
fn chained(x: &mut i32) { loop { *next(next(next(x))) = 1; } }
fn bad_start_used(x: &mut i32) { let end = next(next(next(x))); *x = 1; *end = 2; }
fn bad_reborrowed_each_turn(x: &mut i32, y: &mut i32) { let mut kept = y; let start = next(x); loop { let again = &mut *start; *kept = 1; kept = again; } }
fn declared_after() { let mut x = 1; let _g = Guard(&mut x); }
fn bad_declared_before() { let _g; let mut x = 1; _g = Guard(&mut x); }
fn bad_declared_before_return() { let _g; let mut x = 1; _g = Guard(&mut x); return; }
fn moved_away(c: bool) { let mut x = 1; let g = Guard(&mut x); if c { drop(g); x = 2; } }
fn bad_maybe_moved_away(c: bool) { let mut x = 1; let g = Guard(&mut x); if c { drop(g); } x = 2; }
fn bad_outlives_drop<'a>(g: Guard<'a>) -> &'a mut i32 { &mut *g.0 }
fn bounded<'a: 'b, 'b>(x: &'a i32) -> &'b i32 { x }
fn bad_unbounded<'a, 'b>(x: &'a i32) -> &'b i32 { x }
fn bad_invariant<'a: 'b, 'b, 'q>(m: &'q mut &'a i32) -> &'q mut &'b i32 { m }
fn bad_written() { let x = 1; let _r: &'static i32 = &x; }
fn through<'a, 'b, 'c>(x: &'a &'b &'c i32) -> &'a i32 { **x }
fn bad_reversed<'a, 'b, 'c>(x: &'a &'b &'c i32) -> &'b &'b &'c i32 { x }
fn shorter<'a, 'b>(x: &'a &'b i32) -> &'b i32 { *x }`.split('\n');

describe('borrows as in Rattle', () => {
  it('gives the verdicts of the test cases of Rattle', () => {
    const helpers = RATTLE_CASES.filter((text) => /^fn (set|get|copy_from)\(/.test(text));
    const cases = RATTLE_CASES.filter((text) => !helpers.includes(text));
    expect(cases).toHaveLength(31);
    for (const text of cases) expect([text, codes(analyze(`${RATTLE_TYPES}${helpers.join('\n')}\n${text}\n`).verdicts.paths) !== '']).toEqual([text, text.startsWith('fn bad_')]);
  });
  it('has no way out of a panic, unlike rustc', () => {
    // If ask() panics, rustc drops g, whose drop still uses n; Rattle ends the program there.
    const source = 'struct Guard<\'a>(&\'a mut i32);\nimpl Drop for Guard<\'_> { fn drop(&mut self) {} }\nfn main() {}\nfn f(n: &mut i32) {\n    let g = Guard(n);\n    loop { ask(); }\n}\nfn h() {\n    let mut n = 1;\n    let g = Guard(&mut n);\n    n = 2;\n    loop { ask(); }\n}\n';
    expect(asRustc(source)).toEqual(['E0506@11', 'E0506@11']);
    expect(verdicts(source)[2]).toBe('');
  });
});

describe('the reader and the limits', () => {
  it('points out what it does not know', () => {
    const messages = ["fn f(x: &'a i32) {}\nfn main() {}", 'fn f() -> &i32 { &1 }\nfn main() {}', 'struct S { r: &i32 }\nfn main() {}', 'fn main() { let r = &mut 1; r = 2; }', 'fn main() { let x = [1]; }', 'fn main() { let r: &bool = &1; }', `// ${'x'.repeat(2000)}\nfn main() {}`]
      .map((source) => { const result = analyzeBorrows(source); return result.ok ? '' : result.issue.message; });
    for (const message of messages) expect(message).not.toBe('');
    expect(new Set(messages).size).toBeGreaterThan(4);
  });
  it('has something to show for a program without borrows', () => {
    expect(analyze('fn main() { let n = 1; }').frames).toMatchObject([{ event: 'end', loans: [] }]);
  });
  it('stays quick and small on long programs', () => {
    const random = seededRandom(7);
    const many = `fn main() {\n let mut n = 1;\n${Array.from({ length: 60 }, (_, at) => ` let r${at} = &mut n; *r${at} += ${random(9)};`).join('\n')}\n}`;
    const begun = performance.now();
    const { frames, verdicts: said } = analyze(many.slice(0, 1990).replace(/\n[^\n]*$/, '\n}'));
    expect(performance.now() - begun).toBeLessThan(1500);
    expect(frames.length).toBeLessThanOrEqual(BORROW_LIMITS.frames);
    expect(said.points).toEqual([]);
    expect(said.scope.length).toBeGreaterThan(20);
    expect(analyze('fn main() { let n = 1; let r = &n; loop { println!("{}", *r); } }').ending).toBe('limit');
  });
});
