import { describe, expect, it } from 'vitest';
import { matchingPresets } from '../content/matching';
import { analyzeMatching, decide, MATCH_LIMITS, MATCH_ORDERS, type MatchingReport } from './matching';
import { randomMatch } from './matching.random';
import type { EnPattern, EnProgram, EnType, EnValue } from './minienum';

const check = (source: string): MatchingReport => { const result = analyzeMatching(source); if (!result.ok) throw new Error(`${result.issue.message}: ${source.slice(result.issue.start, result.issue.end)}`); return result.analysis; };
const refusal = (source: string) => { const result = analyzeMatching(source); return result.ok ? undefined : { message: result.issue.message, at: source.slice(result.issue.start, result.issue.end) }; };
const preset = (id: string) => check(matchingPresets.find((one) => one.id === id)!.code);
const main = 'fn main() {}\n';
const missing = (source: string) => check(source + main).matches.map((one) => one.missing);
const idle = (source: string) => check(source).matches.flatMap(({ arms }) => arms.flatMap((arm, index) => (arm.useful ? arm.dead.map(({ text }) => `${index + 1}: ${text}`) : [`${index + 1}`])));

describe('what is left out, as rustc 1.101 reports it', () => {
  it('finds the missing values and the idle arms of the presets', () => {
    expect(Object.fromEntries(matchingPresets.map(({ id }) => [id, preset(id).matches.map((one) => one.missing.join(' ; ')).filter(Boolean).join(' | ')]))).toEqual({
      'mt-light': '(Light::Green, false)', 'mt-typo': '', 'mt-order': '', 'mt-edge': '60_u8 ; 101_u8..=u8::MAX', 'mt-guard': 'i32::MIN..=-1_i32 ; 1_i32..=i32::MAX',
      'mt-never': '&Answer::Lost(_)', 'mt-columns': '', 'mt-simplify': '', 'mt-lists': '', 'mt-puzzle': '(true, false, true, true)',
    });
    expect(idle(matchingPresets.find(({ id }) => id === 'mt-order')!.code)).toEqual(['2: 6', '4']);
    expect(idle(matchingPresets.find(({ id }) => id === 'mt-typo')!.code)).toEqual(['3']);
    expect(['mt-typo', 'mt-order', 'mt-columns', 'mt-simplify', 'mt-lists'].map((id) => preset(id).output!.join(' | '))).toEqual(['3', '0 10', '0 | 1 | 0', '5 | 6 | 0', '31']);
  });

  it('agrees with the cases of Rattle that this small language can say', () => {
    const types = '#[derive(Clone, Copy)]\nenum Void {}\n#[derive(Clone, Copy)]\nenum Got { Ok(u8), Err(Void) }\nuse Got::*;\n#[derive(Clone, Copy)]\nenum Three { Empty(Void), Named, Unnamed }\n';
    expect(missing(`fn all_bytes(n: u8) -> i32 { match n { 0..=255 => 0 } }\n`)).toEqual([[]]);
    expect(missing(`${types}fn owned(it: Got) -> i32 { match it { Ok(_) => 0 } }\n`)).toEqual([[]]);
    expect(missing(`${types}fn bad_through_pattern(it: &'static Got) -> i32 { match it { Ok(_) => 0 } }\n`)).toEqual([['&Got::Err(_)']]);
    expect(missing(`${types}fn bad_after_an_empty_variant(it: Three) -> i32 { match it { Three::Named => 0 } }\n`)).toEqual([['Three::Unnamed']]);
    expect(missing(`fn bad_between_ranges(n: u8) -> i32 { match n { 0..=4 | 4 | 6.. => 0 } }\n`)).toEqual([['5_u8']]);
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWX'.split('');
    const columns = letters.slice(0, 7).map((_, index) => `(${Array.from({ length: 7 }, (_, at) => (at === index ? 'D::A' : '_')).join(', ')}, true)`);
    // Trying each combination of variants would never finish.
    expect(missing(`#[derive(Clone, Copy)]\nenum D { ${letters.join(', ')} }\nfn many_columns(it: (${'D, '.repeat(7)}bool)) -> i32 {\n    match it { ${columns.join(' | ')} => 0, (${'_, '.repeat(7)}true) | (${'_, '.repeat(7)}false) => 1 }\n}\n`)).toEqual([[]]);
  });

  it('leaves the gaps inside other variants for later, as rustc does', () => {
    expect(missing('fn f(a: bool, b: bool) -> i32 { match (a, b) { (true, true) => 1 } }\n')).toEqual([['(false, _)']]);
  });
});

/** How many values the next function would make. */
function size(program: EnProgram, type: EnType, points: number, depth: number): number {
  const product = (types: EnType[]) => types.reduce((all, one) => all * size(program, one, points, depth - 1), 1);
  if (type.kind === 'bool') return 2;
  if (type.kind === 'i32' || type.kind === 'u8') return points;
  if (type.kind === 'ref') return size(program, type.to, points, depth);
  if (type.kind === 'tuple') return product(type.of);
  return depth < 0 || type.kind !== 'enum' ? 0 : program.enums.get(type.name)!.variants.reduce((sum, { fields }) => sum + product(fields), 0);
}
/** Values that together can take every way through the patterns of a program, up to a depth. */
function values(program: EnProgram, type: EnType, points: number[], depth: number): EnValue[] {
  const product = (types: EnType[]) => types.reduce<EnValue[][]>((all, one) => all.flatMap((left) => values(program, one, points, depth - 1).map((right) => [...left, right])), [[]]);
  switch (type.kind) {
    case 'bool': return [false, true];
    case 'i32': return points;
    case 'u8': return [...new Set([...points.filter((one) => one >= 0 && one <= 255), 255])];
    case 'ref': return values(program, type.to, points, depth);
    case 'tuple': return product(type.of);
    case 'enum': return depth < 0 ? [] : program.enums.get(type.name)!.variants.flatMap(({ fields }, index) => product(fields).map((all) => ({ index, fields: all })));
  }
}
const part = (value: EnValue, index: number): EnValue => (Array.isArray(value) ? value[index]! : (value as { fields: EnValue[] }).fields[index]!);
const alternatives = (pattern: EnPattern): EnPattern[] => (pattern.kind === 'or' ? pattern.of.flatMap(alternatives) : pattern.kind === 'named' ? alternatives(pattern.of) : [pattern]);
/** Tries a pattern on a value and notes which alternatives a value took first. */
function fits(pattern: EnPattern, value: EnValue, used?: Set<EnPattern>): boolean {
  if (pattern.kind === 'any') return true;
  if (pattern.kind === 'named') return fits(pattern.of, value, used);
  if (pattern.kind === 'or') return pattern.of.some((one) => { const yes = fits(one, value, used); if (yes) used?.add(one); return yes; });
  const { head, fields } = pattern;
  if (head.kind === 'ref') return fits(fields[0]!, value, used);
  if (head.kind === 'range' && !((value as number) >= head.low && (value as number) <= head.high)) return false;
  if (head.kind === 'bool' && value !== head.value) return false;
  if (head.kind === 'variant' && (value as { index: number }).index !== head.index) return false;
  return fields.every((one, index) => fits(one, part(value, index), used));
}

describe('against trying every value', () => {
  it('finds a gap, an idle arm and the same arm by every way', () => {
    let gaps = 0, arms = 0, tried = 0;
    for (let seed = 1; tried < 400; seed++) {
      const result = analyzeMatching(randomMatch(seed, 3 + (seed % 4)));
      if (!result.ok) continue;
      const [match] = result.analysis.program.matches;
      const [report] = result.analysis.matches;
      // A reference may hide a value that can't exist: rustc asks for an arm, trying finds none.
      if (/Never/.test(result.analysis.program.source)) continue;
      // A list needs an end, and the random types often have none.
      const { enums } = result.analysis.program;
      if ([...enums.values()].some(({ name, variants }) => variants.some(({ fields }) => fields.some((one) => one.kind === 'ref' && one.to.kind === 'enum' && one.to.name === name)))) continue;
      const bounds = [...result.analysis.program.source.matchAll(/-?\d+/g)].map(([text]) => Number(text)).filter((one) => Math.abs(one) < 100);
      const points = [...new Set([-(2 ** 31), 2 ** 31 - 1, ...bounds.flatMap((one) => [one - 1, one, one + 1])])];
      if (points.length > 12 || size(result.analysis.program, match!.type, points.length + 1, 99) > 2000) continue;
      const all = values(result.analysis.program, match!.type, points, 99);
      tried++;
      const firsts = new Set<number>();
      let open = false;
      for (const value of all) {
        const able = match!.arms.flatMap(({ pattern, guard }, index) => (fits(pattern, value) ? [{ index, guard: Boolean(guard) }] : []));
        const sure = able.findIndex(({ guard }) => !guard);
        (sure < 0 ? able : able.slice(0, sure + 1)).forEach(({ index }) => firsts.add(index));
        if (sure < 0) open = true;
        for (const yes of [true, false]) {
          const expected = able.find(({ guard }) => !guard || yes)?.index;
          for (const order of MATCH_ORDERS) expect(decide(report!.trees[order].tree!, value, () => yes).arm).toBe(expected);
        }
      }
      expect(report!.missing.length > 0, result.analysis.program.source).toBe(open);
      expect(report!.arms.map(({ useful }) => useful), result.analysis.program.source).toEqual(match!.arms.map((_, index) => firsts.has(index)));
      if (open) gaps++;
      arms += match!.arms.length - firsts.size;
    }
    expect(gaps).toBeGreaterThan(50);
    expect(arms).toBeGreaterThan(300);
  });
});

describe('decision trees', () => {
  const trees = (id: string) => preset(id).matches.map(({ tests, trees: { first, best } }) => [tests, first.looks, best.looks]);
  it('looks less often if the column that every row needs comes first', () => {
    expect(trees('mt-columns')).toEqual([[6, 3, 2]]);
    expect(trees('mt-light')).toEqual([[4, 3, 3]]);
    const [go] = preset('mt-columns').matches;
    expect([go!.times, ...go!.looks]).toEqual([3, 11, 6, 4]);
    // The exercise: the order of arms that don't overlap doesn't matter, the first row does.
    const swapped = check(matchingPresets.find(({ id }) => id === 'mt-columns')!.code.replace('        (true, Yellow) => 2,\n        (_, Red) => 0,\n', '        (_, Red) => 0,\n        (true, Yellow) => 2,\n'));
    expect(swapped.matches[0]!.trees.first).toEqual(swapped.matches[0]!.trees.best);
    expect(swapped.output).toEqual(preset('mt-columns').output);
  });
  it('never looks twice at one place on the way', () => {
    for (let seed = 1; seed < 200; seed++) {
      const result = analyzeMatching(randomMatch(seed, 6));
      if (!result.ok) continue;
      const { matches } = result.analysis;
      const visit = (node: Parameters<typeof decide>[0] | undefined, seen: string[]): void => {
        if (!node || node.kind === 'gap') return;
        if (node.kind === 'arm') { visit(node.no, seen); return; }
        const place = `${node.name} ${node.path.join('.')}`;
        expect(seen).not.toContain(place);
        for (const { to } of node.cases) visit(to, [...seen, place]);
        visit(node.other, [...seen, place]);
      };
      for (const { trees: both } of matches) for (const order of MATCH_ORDERS) visit(both[order].tree, []);
    }
  });
});

describe('steps and limits', () => {
  it('shows the table getting smaller', () => {
    const { frames } = preset('mt-light');
    expect(frames.map(({ event }) => event)).toEqual(['start', 'split', 'split', 'covered', 'split', 'covered', 'split', 'covered', 'gap', 'done']);
    expect(frames[1]!.cases.map(({ name, rest, missing: gone, skipped }) => [name, rest, gone, skipped])).toEqual([['Red', [0, 2], false, false], ['Yellow', [1, 2], false, false], ['Green', [2], true, false]]);
    // Only the third arm is new for (Yellow, true), and it is looked at under Green.
    expect(frames[4]!.cases.map(({ name, skipped }) => [name, skipped])).toEqual([['true', true], ['false', false]]);
    expect(frames[8]!.known).toBe('(Green, false)');
  });
  it('refuses what the page does not explain, and says where', () => {
    expect(refusal('fn f(n: i32) -> i32 { match n { 0 => 1, "a" => 2, _ => 3 } }\nfn main() {}\n')?.at).toBe('"a"');
    expect(refusal('fn f(b: bool) -> i32 { match b { 1 => 1, _ => 3 } }\nfn main() {}\n')?.at).toBe('1');
    expect(refusal('fn f(n: u8) -> i32 { match n { 0..=256 => 1, _ => 3 } }\nfn main() {}\n')).toBeDefined();
    expect(refusal('fn f(n: i32) -> i32 { match n { 5..=1 => 1, _ => 3 } }\nfn main() {}\n')).toBeDefined();
    expect(refusal(`fn main() {}\n${'// x\n'.repeat(500)}`)).toBeDefined();
  });
  it('gives up on a match that would take too long', () => {
    const many = Array.from({ length: 12 }, () => '_').join(' | ');
    const result = refusal(`fn f(${'abcdefgh'.split('').map((name) => `${name}: bool`).join(', ')}) -> i32 {\n    match (a, b, c, d, e, f, g, h) {\n        (${Array.from({ length: 8 }, () => many).join(', ')}) => 1,\n    }\n}\n${main}`);
    expect(result?.message).toContain(String(MATCH_LIMITS.calls));
  });
  it('stops a program that never ends or leaves the range of its type', () => {
    expect(check('fn f(n: i32) -> i32 { match n { 0 => 1, _ => f(n) } }\nfn main() { println!("{}", f(1)); }\n').ending).toBe('steps');
    expect(check('fn f(n: u8) -> u8 { match n { 0 => 1, _ => n + 1 } }\nfn main() { println!("{}", f(255)); }\n').ending).toBe('overflow');
  });
});
