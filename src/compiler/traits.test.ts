import { describe, expect, it } from 'vitest';
import { traitsPresets } from '../content/traits';
import { con, readTraits, showType, TL_LIMITS, type TlRef, type TlType } from './traitlang';
import { analyzeTraits, type TrAnalysis } from './traits';
import { TRAIT_CASES } from './traits.cases';
import { Infer, Solver } from './traitsolve';

const analyse = (source: string): TrAnalysis => { const result = analyzeTraits(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const issue = (source: string) => { const result = analyzeTraits(source); if (result.ok) throw new Error('no issue'); return { message: result.issue.message, at: source.slice(result.issue.start, result.issue.end) }; };
const codes = (source: string) => [...new Set(analyse(source).errors.map((error) => `${error.code}@${error.line}`))];
const preset = (id: string) => traitsPresets.find((one) => one.id === `tr-${id}`)!.code;
const goals = (analysis: TrAnalysis) => analysis.frames.flatMap((frame) => (frame.goal ? [`${frame.goal.text} ${frame.goal.verdict}`] : []));

describe('what rustc says', () => {
  it.each(TRAIT_CASES)('$name', ({ code, errors, output }) => {
    const analysis = analyse(code);
    expect([...new Set(analysis.errors.map((error) => `${error.code}@${error.line}`))]).toEqual(errors ?? []);
    if (output) expect(analysis.output).toEqual(output);
  });
  it('agrees on the presets', () => {
    expect(Object.fromEntries(traitsPresets.map(({ id, code }) => { const { errors, output } = analyse(code); return [id, errors.length ? codes(code) : output]; }))).toEqual({
      'tr-start': ['<7 <true! 8>>'], 'tr-missing': ['E0277@18'], 'tr-open': ['E0283@12'], 'tr-decide': ['yes'], 'tr-default': ['E0277@13'], 'tr-bound': ['test: true', 'some text'],
      'tr-item': ['<2 true!>'], 'tr-sum': ['3'], 'tr-overlap': ['E0119@12'], 'tr-orphan': ['E0117@12'], 'tr-endless': ['E0275@16', 'E0275@7'], 'tr-circle': ['E0277@16', 'E0275@20', 'E0275@11'],
    });
  });
  it('needs the type that the exercise asks for', () => {
    const more = preset('decide').replace('impl To<String> for bool', 'impl To<u8> for i32 {\n    fn to(self) -> u8 { 7 }\n}\nimpl To<String> for bool');
    expect(codes(more)).toEqual(['E0282@16']);
    expect(analyse(more.replace('let x = 5.to()', 'let x: bool = 5.to()')).output).toEqual(['yes']);
  });
});

describe('the steps', () => {
  it('asks for the parts of a tuple one after the other', () => {
    const analysis = analyse(preset('start'));
    expect(goals(analysis).slice(0, 5)).toEqual(['(?1, (bool, ?2)): Show one', '?1: Show one', '(bool, ?2): Show one', 'bool: Show one', '?2: Show one']);
    const last = analysis.frames[5]!;
    expect(last.tree.map((row) => `${row.depth} ${row.goal} ${row.state} ${row.line}`)).toEqual(['0 (i32, (bool, i32)): Show done 9', '1 i32: Show done 3', '1 (bool, i32): Show done 9', '2 bool: Show done 6', '2 i32: Show done 3']);
    expect(last.waiting).toEqual([]);
    expect(analysis.calls.map((call) => call.goal)).toEqual(['(i32, (bool, i32)).show', 'i32.show', '(bool, i32).show', 'bool.show', 'i32.show']);
  });
  it('lets a goal wait and takes it up again', () => {
    expect(goals(analyse(preset('open'))).slice(0, 2)).toEqual(['?1: Read open', 'i32: Read one']);
    expect(goals(analyse(preset('default'))).slice(1, 3)).toEqual(['?1: Bits many', 'i32: Bits none']);
    expect(analyse(preset('default')).frames.map((frame) => frame.stage)).toContain('default');
  });
  it('names the innermost goal and the way to it', () => {
    const [error] = analyse(preset('missing')).errors;
    expect(error!.message).toContain('Point');
    expect(error!.chain).toHaveLength(2);
  });
  it('tells a circle from a tower that grows', () => {
    const verdicts = (id: string) => new Set(analyse(preset(id)).frames.map((frame) => frame.goal?.verdict));
    expect(verdicts('circle')).toContain('circle');
    expect(verdicts('circle')).not.toContain('endless');
    expect(verdicts('endless')).toContain('endless');
    expect(verdicts('endless')).not.toContain('circle');
  });
  it('compares every pair of impls of one trait', () => {
    expect(analyse(preset('overlap')).pairs.map((pair) => [pair.left.line, pair.right.line, pair.verdict])).toEqual([[6, 9, 'kept'], [6, 12, 'both'], [9, 12, 'apart']]);
    expect(analyse(preset('sum')).pairs.map((pair) => pair.verdict)).toEqual(['apart', 'apart']);
  });
  it('points at lines that exist and keeps the list short', () => {
    for (const { code } of traitsPresets) {
      const { frames } = analyse(code);
      const lines = code.split('\n').length;
      expect(frames.length).toBeLessThanOrEqual(170);
      for (const frame of frames) { expect(frame.line).toBeGreaterThan(0); expect(frame.line).toBeLessThanOrEqual(lines); expect(frame.message).not.toBe(''); }
    }
  });
});

describe('searches without an end', () => {
  const C = 'trait C { type I; fn f(self) -> i32; }\nstruct V<T>(T);\n';
  it('stops when an associated type is defined by itself', () => {
    expect(codes(`${C}impl<T> C for V<T> where T: C { type I = V<Self::I>; fn f(self) -> i32 { 1 } }\nfn main() { }`)).toEqual(['E0275@3']);
    expect(codes(`${C}impl<T> C for V<T> { type I = <V<V<T>> as C>::I; fn f(self) -> i32 { 1 } }\nfn main() { }`)).toEqual(['E0275@3']);
  });
  it('stops at conditions that name themselves', () => {
    expect(() => analyse(`${C}fn g<T: C<I = (T::I, T::I)>>(x: T) -> i32 { x.f() }\nfn main() { }`)).not.toThrow();
    expect(() => analyse(`${C}impl<T> C for T where T: C<I = i32> { type I = T::I; fn f(self) -> i32 { 1 } }\nfn main() { }`)).not.toThrow();
  });
  it('compares many impls with endless conditions in a short time', () => {
    const types = ['i32', 'bool', 'u8', 'i64', 'String', 'P', '(P, P)', 'W<P>', 'V<P>', 'W<i32>', '(i32, bool)', 'V<bool>'];
    const source = ['struct W<T>(T);', 'struct V<T>(T);', 'struct P;', 'trait A { }', 'impl<T> A for T where W<T>: A { }', 'impl<T> A for V<T> where V<V<T>>: A, W<T>: A { }', 'impl<T> A for (T, T) where V<T>: A { }', 'impl<T, U> A for (V<T>, U) where W<T>: A, V<U>: A { }', ...types.map((type) => `impl A for ${type} { }`), 'fn main() { }'].join('\n');
    const start = performance.now();
    expect(codes(source)).toHaveLength(15);
    expect(performance.now() - start).toBeLessThan(6000);
  });
  it('stops a program that runs on and on', () => {
    const { errors, stopped } = analyse('trait A { fn f(self) -> i32; }\nimpl A for i32 { fn f(self) -> i32 { (self + 0).f() } }\nfn main() { println!("{}", 1.f()); }');
    expect(errors).toEqual([]);
    expect(stopped).toBeTruthy();
    expect(analyse('fn main() { println!("{}", 200u8 + 100u8); }').stopped).toContain('u8');
  });
});

describe('unknown types', () => {
  it('finds the most general answer, forgets failed attempts and refuses a type inside itself', () => {
    const infer = new Infer();
    const [a, b, n] = [infer.fresh('a', 1), infer.fresh('b', 1), infer.fresh('n', 1, true)] as [TlType, TlType, TlType];
    expect(infer.unify(con('(,)', a, con('Vec', b)), con('(,)', con('bool'), con('Vec', a)))).toBeUndefined();
    expect(infer.show(b)).toBe('bool');
    expect(infer.unify(n, con('bool'))).toBeDefined();
    expect(infer.unify(con('(,)', n, a), con('(,)', con('u8'), con('i32')))).toBeDefined();
    expect(infer.shallow(n).kind).toBe('var');
    const c = infer.fresh('c', 1);
    expect(infer.unify(c, con('Vec', c))).toBeDefined();
    expect(infer.shallow(c).kind).toBe('var');
  });
  it('proves exactly what follows from the impls', () => {
    // Every condition is about a part of the type, so what holds can also be worked out from small types to large ones.
    let seed = 7;
    const random = (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * below); };
    const small: TlType[] = [con('i32'), con('bool'), con('P')];
    const pairs = (from: TlType[]) => [...from.map((one) => con('Vec', one)), ...from.flatMap((one) => from.map((two) => con('(,)', one, two)))];
    const universe = [...small, ...pairs(small), ...pairs([...small, ...pairs(small).slice(0, 6)]).filter((type) => !pairs(small).some((one) => showType(one) === showType(type)))];
    let held = 0, failed = 0;
    for (let round = 0; round < 60; round++) {
      const traits = ['A', 'B', 'C'];
      const text: string[] = [];
      const rules: { trait: string; needs: (type: TlType) => TlRef[] | undefined }[] = [];
      for (const trait of traits) {
        for (const one of small) if (random(3)) { text.push(`impl ${trait} for ${showType(one)} { }`); rules.push({ trait, needs: (type) => (showType(type) === showType(one) ? [] : undefined) }); }
        const need = () => traits.filter(() => random(3) === 0);
        const [vec, left, right] = [need(), need(), need()];
        const where = (list: [string, string[]][]) => { const all = list.flatMap(([name, wanted]) => wanted.map((one) => `${name}: ${one}`)); return all.length ? ` where ${all.join(', ')}` : ''; };
        if (random(4)) { text.push(`impl<T> ${trait} for Vec<T>${where([['T', vec]])} { }`); rules.push({ trait, needs: (type) => (type.kind === 'con' && type.name === 'Vec' ? vec.map((one) => ({ trait: one, args: [type.args[0]!] })) : undefined) }); }
        if (random(4)) { text.push(`impl<T, U> ${trait} for (T, U)${where([['T', left], ['U', right]])} { }`); rules.push({ trait, needs: (type) => (type.kind === 'con' && type.name === '(,)' ? [...left.map((one) => ({ trait: one, args: [type.args[0]!] })), ...right.map((one) => ({ trait: one, args: [type.args[1]!] }))] : undefined) }); }
      }
      if (text.length > TL_LIMITS.impls) continue;
      const read = readTraits(`struct P;\n${traits.map((trait) => `trait ${trait} { }`).join('\n')}\n${text.join('\n')}\nfn main() { }`);
      if (!read.ok) throw new Error(read.issue.message);
      const solver = new Solver(read.program, new Infer(), []);
      const holds = (ref: TlRef): boolean => rules.some((rule) => rule.trait === ref.trait && (rule.needs(ref.args[0]!)?.every(holds) ?? false));
      for (const type of universe) for (const trait of traits) {
        const expected = holds({ trait, args: [type] });
        if (expected) held++; else failed++;
        expect(solver.evaluate({ trait, args: [type] }), `${showType(type)}: ${trait}\n${text.join('\n')}`).toBe(expected ? 'yes' : 'no');
      }
    }
    expect(held).toBeGreaterThan(2000);
    expect(failed).toBeGreaterThan(2000);
  });
});

describe('programs that are not read', () => {
  it.each([
    ['fn main() { let mut x = 1; }', 'mut'], ['fn main() { while true { } }', 'while'], ['fn f(x: &i32) { }\nfn main() { }', '&'], ['trait A { fn f(&self); }\nfn main() { }', '&'],
    ['impl Point { }\nfn main() { }', 'Point'], ['struct A(B);\nfn main() { }', 'B'], ['fn main() { print!("a"); }', 'print'], ['struct A(A);\nfn main() { }', 'A'], ['trait A { }\ntrait A { }\nfn main() { }', 'A'],
    ['trait A { fn f(self); }\nimpl A for i32 { }\nfn main() { }', 'impl A for i32'], ['use std::fmt::Display;\nimpl Send for i32 { }\nfn main() { }', 'Send'],
  ])('%s', (source, at) => { expect(issue(source).at).toContain(at); });
  it('has limits', () => {
    expect(issue('').message).toContain('main');
    expect(issue(`fn main() { }${' '.repeat(TL_LIMITS.source)}`).message).toContain(String(TL_LIMITS.source));
    expect(issue(`trait A<T> { }\n${Array.from({ length: 17 }, (_, index) => `impl A<${'Vec<'.repeat(index)}i32${'>'.repeat(index)}> for i32 { }`).join('\n')}\nfn main() { }`).message).toContain('16');
  });
});
