import { describe, expect, it } from 'vitest';
import { ownershipPresets } from '../content/ownership';
import { randomRust, repairRust } from './ownership.random';
import { analyzeOwnership, dropNotes, dropText, mirLines, type OwnAnalysis } from './ownership';

function analyze(source: string): OwnAnalysis {
  const result = analyzeOwnership(source);
  if (!result.ok) throw new Error(`${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`);
  return result.analysis;
}
const preset = (id: string) => ownershipPresets.find((one) => one.id === `ow-${id}`)!.code;
const refused = (source: string) => { const result = analyzeOwnership(source); return result.ok ? '' : result.issue.message; };
const codes = (issues: { code: string; line: number }[]) => [...new Set(issues.map(({ code, line }) => `${code}@${line}`))].sort().join(' ');
const drops = ({ functions }: OwnAnalysis, name = 'main') => { const own = functions.find(({ fn }) => fn.name === name)!; return own.drops.filter(({ verdict }) => verdict !== 'nothing').map((drop) => `${drop.lines.join()}: ${drop.verdict} ${dropText(own, drop)}`); };
const FILE = 'struct File(&\'static str);\nimpl Drop for File { fn drop(&mut self) { println!("close {}", self.0); } }\n';
const body = (text: string) => `${FILE}fn send(f: File) {}\nfn main() {\n${text}\n}\n`;

/** What rustc 1.97 says about random programs: the errors, or what the program printed. */
const GOLD: [seed: number, repaired: boolean, result: string][] = [
  [2, false, 'E0381@22 E0382@27 E0594@32'],
  [6, false, 'E0382@22 E0382@23'],
  [7, false, 'E0382@20 E0382@24 E0594@18'],
  [13, false, 'E0382@19 E0382@22 E0594@21'],
  [15, false, 'E0382@32 E0594@32'],
  [17, false, 'E0382@22 E0382@23'],
  [18, false, 'E0382@26 E0384@22 E0384@27'],
  [19, false, 'E0382@19 E0382@21 E0382@22'],
  [2, true, 'close 0|eat d|close d|close 4|read n5|eat 9|close 9|eat d|close d|close 1'],
  [3, true, 'eat d|close d|eat 4|close 4|eat d|close d|close 0|close 1'],
  [7, true, 'close 1|eat d|close d|look 0|close 3|close 0|close 2'],
  [14, true, 'close 1|close 3|close 4|eat 5|close 5|close r|eat d|close d|eat d|close d|close 8|close 0|close 2'],
  [19, true, 'close 0|eat d|close d|eat 3|close 3|close r|close r|close 4|close 1'],
  [25, true, 'close 3|eat d|close d|read n5|close 8|close r|close 9|close 10|close 4|own 1|close 1'],
  [32, true, 'close 0|close 1|close 4|close 3|eat d|close d|read n6|close 9|close 8|eat d|close d|close 2'],
  [38, true, 'eat 1|close 1|own 0|close 0|close 2|eat d|close d|close 5|close 3|close 4'],
  [40, true, 'close 0|look 2|close 5|close 4|close 2|own 1|close 1|eat d|close d|eat d|close d|close 7|close r|close 8'],
  [41, true, 'close 6|close 7|own r|close r|eat d|close d|close 8|close 1|close 2|own 0|close 0'],
];

describe('moves and drops', () => {
  it('agrees with rustc on random programs', () => {
    for (const [seed, repaired, result] of GOLD) {
      const source = randomRust(seed, 7);
      const { rust, output } = analyze(repaired ? repairRust(source) : source);
      expect([seed, repaired ? output.join('|') : codes(rust)]).toEqual([seed, result]);
    }
  });

  it('gives the presets the verdict and the output of rustc', () => {
    // The errors and the output of all ten were compared with rustc 1.97, edition 2024.
    const rows = ownershipPresets.map(({ id, code }) => { const { rust, rattle, output, ending } = analyze(code); return [id, codes(rust), codes(rattle), ending === 'rejected' ? '' : output.join('|')]; });
    expect(rows).toEqual([
      ['ow-flag', '', '', 'send tmp|close tmp|done|close log'],
      ['ow-moved', 'E0382@14', 'E0382@14', ''],
      ['ow-loop', '', '', 'send first|close first|send next|close next|last next|close next'],
      ['ow-fields', '', '', 'send in|close in|done|close out'],
      ['ow-exit', '', '', 'close a|close b|back'],
      ['ow-order', '', '', 'close lost at once|open|close b|close a|end|close in|close out|close new b'],
      ['ow-ticket', '', 'lost@11', '0'],
      ['ow-settled', '', '', 'cancel 7|0'],
      ['ow-guard', 'E0507@15 E0509@11', 'E0507@15 E0509@11', ''],
      ['ow-twice', 'E0381@16 E0384@13', 'E0381@16 E0384@13', ''],
    ]);
  });

  it('decides about every drop', () => {
    expect(drops(analyze(preset('flag')))).toEqual(['16: flag if tmp_live { drop(tmp) }', '16: plain drop(log)']);
    // The value has just moved away, so nothing is left to drop before the assignment.
    expect(drops(analyze(preset('loop')))).toEqual(['13: gone drop(tmp)', '16: plain drop(tmp)']);
    expect(drops(analyze(preset('fields')))).toEqual(['17: fields if pair_output_live { drop(pair.output) }']);
    // Two exits share one drop, which needs the flag; the third has its own.
    expect(drops(analyze(preset('exit')), 'work')).toEqual(['12: plain drop(b)', '8,12: flag if a_live { drop(a) }', '15: plain drop(b)', '15: plain drop(a)']);
  });

  it('answers the challenge: a drop on the other way makes the flag needless', () => {
    const { functions, output } = analyze(preset('flag').replace('send(tmp);\n    }', 'send(tmp);\n    } else {\n        drop(tmp);\n    }'));
    expect(functions.flatMap(({ flags }) => flags)).toHaveLength(0);
    expect(output.filter((line) => line === 'close tmp')).toHaveLength(1);
    expect(drops(analyze(preset('flag').replace('send(tmp);\n    }', 'send(tmp);\n    } else {\n        drop(tmp);\n    }')))).toEqual(['18: gone drop(tmp)', '18: plain drop(log)']);
  });

  it('writes the flags into the MIR and next to the source', () => {
    const analysis = analyze(preset('flag'));
    const main = analysis.functions.find(({ fn }) => fn.name === 'main')!;
    const blocks = mirLines(analysis.program, main);
    expect(blocks.map(({ lines, end }) => [...lines.map(({ text }) => text), end])).toEqual([
      ['tmp_live = false;', 'log = File("log");', 'tmp = File("tmp");', 'tmp_live = true;', '_4 = ask();', 'if _4 { goto bb1 } else { goto bb2 }'],
      ['send(move tmp);', 'tmp_live = false;', 'goto bb2;'],
      ['println!("done");', 'if tmp_live { drop(tmp) }', 'drop(log);', 'return;'],
    ]);
    // Before the drops are settled there are no flags.
    expect(mirLines(analysis.program, main, false).flatMap(({ lines }) => lines).some(({ kind }) => kind === 'flag')).toBe(false);
    expect(dropNotes(analysis).get(16)).toEqual([{ text: 'if tmp_live { drop(tmp) }', gone: false }, { text: 'drop(log)', gone: false }]);
    expect(dropNotes(analyze(preset('moved'))).size).toBe(0);
  });

  it('looks only at the fields that a pattern names', () => {
    const pair = 'struct Pair { a: File, b: File }\n';
    const verdict = (text: string) => codes(analyze(`${pair}${body(text)}`).rust);
    // rustc 1.97 accepts all of these.
    for (const text of ['Pair { a: _, b: x }', 'Pair { b: x, .. }', 'Pair { a: _, b: _ }', '_']) expect(verdict(`let v = Pair { a: File("a"), b: File("b") };\nsend(v.a);\nlet ${text} = v;`)).toBe('');
    expect(verdict('let v = Pair { a: File("a"), b: File("b") };\nsend(v.a);\nlet Pair { a: x, b: _ } = v;')).toBe('E0382@8');
  });

  it('needs mut for every way to write a field', () => {
    // rustc 1.97 answers E0594 for each of them. Lab 88 first saw only the +=.
    const verdict = (text: string, mut = '') => codes(analyze(`struct P { a: i32, b: bool }\nfn main() {\nlet ${mut}p = P { a: 1, b: true };\n${text}\n}`).rust);
    for (const text of ['p.a = 2;', 'p.a = 1 + 1;', 'p.a += 1;', 'p.b = ask();', 'p.b = ask() && ask();', 'p.a = if ask() { 1 } else { 2 };']) { expect([text, verdict(text)]).toEqual([text, 'E0594@4']); expect(verdict(text, 'mut ')).toBe(''); }
  });

  it('closes every file exactly once in random programs', () => {
    let ran = 0;
    let flagged = 0;
    for (let seed = 1000; seed < 1250; seed++) {
      const source = repairRust(randomRust(seed, 8));
      const result = analyzeOwnership(source);
      if (!result.ok || result.analysis.ending !== 'done') continue;
      const { output, functions, dropped } = result.analysis;
      ran++;
      if (functions.some(({ flags }) => flags.length)) flagged++;
      const closed = output.filter((line) => line.startsWith('close '));
      expect(dropped).toBeGreaterThanOrEqual(closed.length);
      // Outside of loops every File has its own label; those of the repairs are called r and d.
      if (!source.includes('while')) { const own = closed.filter((line) => !/ [rd]$/.test(line)); expect(new Set(own).size, source).toBe(own.length); }
    }
    expect(ran).toBeGreaterThan(120);
    expect(flagged).toBeGreaterThan(30);
  });
});

/**
 * The cases of rattle/compiler/elaborate/tests/errors/linear.rt, elaborate/src/drops/*.rt and borrowck/tests/moves.rt of
 * https://github.com/anthropics/rattle (commit 3237c149, Apache 2.0), written again in the language of this lab.
 * What starts with bad_ is an error there as well.
 */
const RATTLE_TYPES = `struct Buffer;
impl Drop for Buffer { fn drop(&mut self) {} }
struct Open { front: Buffer, back: Buffer }
#[derive(Drop)]
struct Two { a: Buffer, b: Buffer }
struct Linear(i32);
#[derive(Drop)]
struct Handle(i32);
struct Held { handle: Handle }
fn eat(it: Buffer) {}
fn look(it: &Linear) {}
fn main() {}
`;
const RATTLE_CASES = `fn bad_early_return(open: Open, done: bool) { if done { return; } let Open { front: front, back: _ } = open; }
fn bad_assigned_field(mut open: Open) { open.front = Buffer; }
fn bad_assigned_over(mut open: Open, other: Open) -> Buffer { open = other; open.front }
fn bad_put_together_again(mut open: Open) { let front = open.front; open.front = front; }
fn either_field(open: Open, is_front: bool) -> Buffer { if is_front { open.front } else { open.back } }
fn other_field_assigned(mut open: Open) { let front = open.front; open.back = Buffer; }
fn one_of_two_put_back(mut open: Open) { let front = open.front; let back = open.back; open.front = front; }
fn bad_question(held: Held, some: bool) -> Handle { if some { return Handle(1); } held.handle }
fn bad_break(done: bool) { loop { let held = Held { handle: Handle(0) }; if done { break; } let handle = held.handle; } }
fn used_on_both_ways(held: Held, done: bool) -> Handle { let handle = held.handle; if done { return Handle(2); } handle }
fn assigned_on_each_path(c: bool) -> i32 { let x; if c { x = 1; } else { x = 2; } x }
fn bad_assigned_on_one(c: bool) -> i32 { let x: i32; if c { x = 1; } x }
fn bad_assigned_each_turn(c: bool) { let x: i32; while c { x = 1; } }
fn other_field(t: Two) { eat(t.a); eat(t.b); }
fn refilled(mut t: Two) -> Two { eat(t.a); t.a = Buffer; t }
fn bad_whole_after_part(t: Two) -> Two { eat(t.a); t }
fn bad_part_after_whole(mut t: Two) { let u = t; t.a = Buffer; }
fn bad_moved_each_turn(c: bool, b: Buffer) { while c { eat(b); } }
fn linear_moved(it: Linear) -> Linear { it }
fn bad_linear_lost(it: Linear) {}
fn bad_linear_lost_on_one_path(c: bool, it: Linear) -> Linear { if c { it } else { Linear(3) } }
fn bad_linear_overwritten(mut it: Linear, other: Linear) -> Linear { it = other; it }
fn bad_temporary(n: i32) { look(&Linear(n)); }
fn unpacked(it: Linear) -> i32 { let Linear(n) = it; n }
fn bad_used_after_unpacking(it: Linear) -> Linear { let Linear(n) = it; it }`.split('\n');

describe('types without Drop, as in Rattle', () => {
  it('gives the verdicts of the test cases of Rattle', () => {
    expect(RATTLE_CASES).toHaveLength(25);
    for (const text of RATTLE_CASES) expect([text, analyze(`${RATTLE_TYPES}${text}\n`).rattle.length > 0]).toEqual([text, text.startsWith('fn bad_')]);
  });
  it('says on which way the value gets lost', () => {
    const { rust, rattle, kinds } = analyze(preset('ticket'));
    expect(rust).toEqual([]);
    expect(rattle).toHaveLength(1);
    expect(rattle[0]).toMatchObject({ code: 'lost', line: 11, way: [{ line: 10, taken: true }] });
    expect(kinds).toEqual([{ name: 'Booking', rust: 'plain', rattle: 'linear' }]);
    expect(codes(analyze(preset('ticket').replace('struct Booking', '#[derive(Drop)]\nstruct Booking')).rattle)).toBe('');
  });
  it('forbids drop() and Drop around a value that has to be used up', () => {
    expect(codes(analyze('struct Linear(i32);\nfn main() { drop(Linear(1)); }').rattle)).toBe('bound@2');
    expect(analyze('struct Linear(i32);\n#[derive(Drop)]\nstruct Around { it: Linear }\nfn main() {}').rattle.map(({ code }) => code)).toContain('field');
  });
});

describe('the reader', () => {
  it('points out what it does not know', () => {
    const messages = [
      '', 'fn main() { let x = 1 }', 'fn main() { let x = y; }', 'fn main() { let x: bool = 1; }', 'fn main() { let x = Foo(1); }', 'fn start() {}',
      'fn main() { let x = &1; }', 'fn f(x: &mut i32) {} fn main() {}', 'enum E { A } fn main() {}', 'fn main() { let x = "a', 'fn main() { 1 / 0; }', 'struct S { a: S } fn main() {}',
      `fn main() { ${'if true { '.repeat(40)}${'}'.repeat(40)} }`, `// ${'x'.repeat(2000)}\nfn main() {}`,
    ].map(refused);
    for (const message of messages) expect(message).not.toBe('');
    expect(new Set(messages).size).toBeGreaterThan(8);
  });
  it('stops endless programs', () => {
    expect(analyze('fn main() { loop { println!("a"); } }').ending).toBe('limit');
    expect(analyze('fn f() { f(); }\nfn main() { f(); }').ending).toBe('limit');
    expect(analyze('fn main() { let mut n = 1000000; loop { n *= n; } }').ending).toBe('overflow');
    expect(analyze('fn main() { while true {} }').ending).toBe('limit');
  });
});
