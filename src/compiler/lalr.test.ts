import { describe, expect, it } from 'vitest';
import { END, EPSILON, type Grammar } from './grammar';
import { itemKey, itemText } from './lr';
import { analyzeLalr, lr1ItemText, runTable, TABLE_KINDS, type LalrAnalysis, type ParseTable } from './lalr';
import { lalrPresets } from '../content/lalr';

function ok(source: string): LalrAnalysis {
  const outcome = analyzeLalr(source);
  if (!outcome.ok) throw new Error(outcome.issue.message);
  return outcome.analysis;
}
const preset = (id: string) => lalrPresets.find((p) => p.id === id)!.code;
const cells = (table: ParseTable) => table.conflicts.map((c) => [c.state, c.terminal, c.kind]);

/** An Earley recognizer with the nullable fix: an independent check of which strings a grammar generates. */
function generates(grammar: Grammar, tokens: string[]): boolean {
  const productions = [{ lhs: '<start>', rhs: [grammar.start] }, ...grammar.productions];
  const isNonterminal = (s: string) => grammar.nonterminals.includes(s);
  const nullable = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const p of grammar.productions)
      if (!nullable.has(p.lhs) && p.rhs.every((s) => nullable.has(s))) {
        nullable.add(p.lhs);
        changed = true;
      }
  }
  type Entry = { p: number; dot: number; origin: number };
  const sets: Entry[][] = tokens.map(() => []).concat([[]]);
  const seen = sets.map(() => new Set<string>());
  const add = (i: number, e: Entry) => {
    const key = `${e.p}.${e.dot}.${e.origin}`;
    if (seen[i].has(key)) return;
    seen[i].add(key);
    sets[i].push(e);
  };
  add(0, { p: 0, dot: 0, origin: 0 });
  for (let i = 0; i < sets.length; i++)
    for (let j = 0; j < sets[i].length; j++) {
      const e = sets[i][j];
      const rhs = productions[e.p].rhs;
      if (e.dot < rhs.length) {
        const next = rhs[e.dot];
        if (isNonterminal(next)) {
          productions.forEach((q, p) => q.lhs === next && add(i, { p, dot: 0, origin: i }));
          if (nullable.has(next)) add(i, { ...e, dot: e.dot + 1 });
        } else if (tokens[i] === next) add(i + 1, { ...e, dot: e.dot + 1 });
      } else {
        const lhs = productions[e.p].lhs;
        for (let k = 0; k < sets[e.origin].length; k++) {
          const before = sets[e.origin][k];
          if (productions[before.p].rhs[before.dot] === lhs) add(i, { ...before, dot: before.dot + 1 });
        }
      }
    }
  return seen[tokens.length].has('0.1.0');
}

/** Deterministic pseudo-random numbers (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function randomGrammar(seed: number) {
  const next = random(seed);
  const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)];
  const nonterminals = ['S', 'A', 'B', 'C'].slice(0, 2 + Math.floor(next() * 3));
  const symbols = [...nonterminals, 'a', 'b', 'c', 'a', 'b', 'c'];
  const lines = nonterminals.map((lhs) => {
    const alternatives = new Set<string>();
    const count = 1 + Math.floor(next() * 3);
    for (let k = 0; k < count; k++) {
      const length = Math.floor(next() * 4);
      alternatives.add(length ? Array.from({ length }, () => pick(symbols)).join(' ') : EPSILON);
    }
    return `${lhs} -> ${[...alternatives].join(' | ')}`;
  });
  return `${lines.join('\n')}\n%%\n`;
}
/**
 * Two prefixes, two names that can derive the same Token and different Tokens after them: the shape
 * where merging LR(1) states can clash (the a E c / b E d grammar is one of them).
 */
function crossedGrammar(seed: number) {
  const next = random(seed);
  const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)];
  const token = () => pick(['a', 'b', 'c', 'd']);
  const name = () => pick(['A', 'B']);
  const tail = () => pick([EPSILON, 'e', 'f', 'e f', 'A', 'f B']);
  const [p1, p2] = pick([['a', 'b'], ['b', 'a'], ['a', 'c']]);
  const [f1, f2] = pick([['c', 'd'], ['d', 'c'], ['b', 'd']]);
  const alternatives = [`${p1} A ${f1}`, `${p1} B ${f2}`, `${p2} B ${f1}`, `${p2} A ${f2}`];
  if (next() < 0.5) alternatives[Math.floor(next() * 4)] = `${token()} ${name()} ${token()}`;
  return `S -> ${[...new Set(alternatives)].join(' | ')}\nA -> e | ${tail()}\nB -> e | ${tail()}\n%%\n`.replace(
    /(e) \| \1\n/g,
    'e\n',
  );
}
function strings(alphabet: string[], max: number) {
  let layer: string[][] = [[]];
  const all: string[][] = [[]];
  for (let n = 1; n <= max; n++) {
    layer = layer.flatMap((s) => alphabet.map((t) => [...s, t]));
    all.push(...layer);
  }
  return all;
}

describe('canonical LR(1) item sets', () => {
  it('builds the 14 textbook LR(1) states of the assignment grammar on its 10 LR(0) states', () => {
    const a = ok(preset('lalr-assign'));
    expect(a.lr0).toHaveLength(10);
    expect(a.lr1).toHaveLength(14);
    expect(a.lalr).toHaveLength(10);
    expect(a.lr1[2].kernel.map((item) => lr1ItemText(a.productions, item))).toEqual([
      '[S → L · = R, $]',
      '[R → L ·, $]',
    ]);
    // L → · * R gets = from S → · L = R and $ from R → · L.
    const star = a.lr1[0].closure.find((c) => itemText(a.productions, c.item) === 'L → · * R')!;
    expect(star.item.lookaheads).toEqual(['=', '$']);
    expect(star.origins.map((o) => [itemText(a.productions, o.from), o.brings])).toEqual([
      ['S → · L = R', ['=']],
      ['R → · L', ['$']],
    ]);
    expect(a.lalr.filter((s) => s.members.length > 1).map((s) => [s.id, s.members])).toEqual([
      [4, [4, 11]],
      [5, [5, 12]],
      [7, [7, 13]],
      [8, [8, 10]],
    ]);
  });
  it('has 22 LR(1) states for the classic expression grammar, and 23 for the book grammar', () => {
    const classic = ok('E -> E + T | T\nT -> T * F | F\nF -> ( E ) | id\n%%\nid');
    expect([classic.lr0.length, classic.lr1.length]).toEqual([12, 22]);
    const book = ok(preset('lalr-book'));
    expect([book.lr0.length, book.lr1.length]).toEqual([13, 23]);
  });
  it('explains the lookaheads of a closure item in the step message', () => {
    const a = ok(preset('lalr-assign'));
    expect(a.lr1Steps[0].message).toContain('[L → · * R, = / $]');
    expect(a.lr1Steps[0].message).toContain('FIRST(= R)');
    expect(a.lr1Steps[10].message).toContain('LR(0) 状态 8');
  });
});

describe('three tables', () => {
  it('removes the SLR(1) conflict of the assignment grammar with lookaheads', () => {
    const a = ok(preset('lalr-assign'));
    expect(cells(a.tables.slr)).toEqual([[2, '=', 'shift-reduce']]);
    expect(cells(a.tables.lalr)).toEqual([]);
    expect(cells(a.tables.lr1)).toEqual([]);
    expect(a.runs.slr).toBeUndefined();
    expect(a.runs.lalr!.accepted && a.runs.lr1!.accepted).toBe(true);
    expect(a.frames.find((f) => f.phase === 'tables' && f.kind === 'slr')!.message).toContain('FOLLOW(R)');
  });
  it('shows that merging creates reduce/reduce conflicts only', () => {
    const a = ok(preset('lalr-merge'));
    expect(cells(a.tables.lalr)).toEqual([
      [6, 'c', 'reduce-reduce'],
      [6, 'd', 'reduce-reduce'],
    ]);
    expect(a.tables.lalr.conflicts.every((c) => c.fromMerge)).toBe(true);
    expect(cells(a.tables.lr1)).toEqual([]);
    expect(Object.keys(a.runs)).toEqual(['lr1']);
    expect(a.runs.lr1!.accepted).toBe(true);
  });
  it('beats SLR(1) even when there is nothing to merge', () => {
    const a = ok(preset('lalr-precise'));
    expect(a.lr1.length).toBe(a.lr0.length);
    expect(a.tables.slr.conflicts.map((c) => c.kind)).toEqual(['shift-reduce', 'shift-reduce']);
    expect(cells(a.tables.lalr)).toEqual([]);
  });
  it('keeps the conflict of an ambiguous grammar in all three tables', () => {
    const a = ok(preset('lalr-ambiguous'));
    for (const kind of TABLE_KINDS) expect(cells(a.tables[kind]), kind).toEqual([[4, '+', 'shift-reduce']]);
    expect(a.runs).toEqual({});
    expect(a.frames.some((f) => f.phase === 'parse')).toBe(false);
  });
});

describe('parsing in lockstep', () => {
  it('takes identical steps with all three tables on a valid input', () => {
    const a = ok(preset('lalr-book'));
    const [slr, lalr, lr1] = TABLE_KINDS.map((kind) => a.runs[kind]!);
    expect(slr.accepted && lalr.accepted && lr1.accepted).toBe(true);
    const actions = (steps: typeof slr.steps) => steps.map((s) => `${s.kind}${s.production ?? ''}`);
    expect(actions(slr.steps)).toEqual(actions(lr1.steps));
    expect(actions(lalr.steps)).toEqual(actions(lr1.steps));
    expect(lalr.steps.map((s) => s.state)).toEqual(lr1.steps.map((s) => a.lr1[s.state].core));
  });
  it('reduces three more times with SLR(1) and LALR(1) before the stray )', () => {
    const a = ok(preset('lalr-error'));
    expect(TABLE_KINDS.map((kind) => [a.runs[kind]!.errorAt, a.runs[kind]!.extra])).toEqual([
      [3, 3],
      [3, 3],
      [3, 0],
    ]);
    expect(a.merges.find((m) => m.state === 5)!.message).toContain('{ +, *, ), $ }');
    expect(a.frames.at(-1)!.message).toContain('LR(1) 0');
  });
  it('keeps every preset timeline in phase order with messages', () => {
    const order = ['lr1', 'merge', 'tables', 'parse', 'complete'];
    for (const p of lalrPresets) {
      const a = ok(p.code);
      const phases = a.frames.map((f) => order.indexOf(f.phase));
      expect(phases, p.id).toEqual([...phases].sort((x, y) => x - y));
      expect(a.frames.every((f) => f.message.length > 0), p.id).toBe(true);
      expect(a.frames.filter((f) => f.phase === 'lr1')).toHaveLength(a.lr1.length);
    }
  });
  it('reports grammar and input problems instead of throwing', () => {
    expect(analyzeLalr('S -> a\n%%\nb')).toMatchObject({ ok: false });
    expect(analyzeLalr('S -> a')).toMatchObject({ ok: false });
  });
});

describe('random grammars', () => {
  it('keeps the textbook relations between SLR(1), LALR(1) and LR(1)', () => {
    const seen = { merge: 0, slrOnly: 0, extra: 0, parsed: 0, errors: 0 };
    for (let seed = 1; seed <= 600; seed++) {
      const source = seed <= 400 ? randomGrammar(seed) : crossedGrammar(seed);
      const outcome = analyzeLalr(source);
      if (!outcome.ok) continue;
      const a = outcome.analysis;
      const { grammar } = a.spec;
      const tag = `seed ${seed}\n${source}`;
      // LALR(1) has the LR(0) states; every LR(1) state lands on one of them with the same items and moves.
      expect(a.lalr.length, tag).toBe(a.lr0.length);
      expect(a.lalr.flatMap((s) => s.members).sort((x, y) => x - y), tag).toEqual(a.lr1.map((s) => s.id));
      for (const state of a.lr1) {
        const core = a.lr0[state.core];
        expect(state.items.map(itemKey).sort(), tag).toEqual(core.items.map(itemKey).sort());
        for (const t of state.transitions)
          expect(a.lr1[t.target].core, tag).toBe(core.transitions.find((u) => u.symbol === t.symbol)!.target);
      }
      // Lookaheads: LR(1) ⊆ LALR(1) ⊆ FOLLOW.
      for (const state of a.lalr)
        for (const item of state.items) {
          const p = a.productions[item.production];
          if (item.dot === p.rhs.length && p.id !== 0)
            for (const t of item.lookaheads) expect(a.follow[p.lhs], tag).toContain(t);
          for (const member of state.members) {
            const own = a.lr1[member].items.find((other) => itemKey(other) === itemKey(item))!;
            for (const t of own.lookaheads) expect(item.lookaheads, tag).toContain(t);
          }
        }
      // Conflicts: LR(1) ⊆ LALR(1) ⊆ SLR(1); what merging adds is reduce/reduce.
      const at = (kind: 'slr' | 'lalr') => new Set(a.tables[kind].conflicts.map((c) => `${c.state} ${c.terminal}`));
      const slr = at('slr');
      const lalr = at('lalr');
      for (const c of a.tables.lr1.conflicts) expect(lalr.has(`${a.lr1[c.state].core} ${c.terminal}`), tag).toBe(true);
      for (const key of lalr) expect(slr.has(key), tag).toBe(true);
      for (const c of a.tables.lalr.conflicts) if (c.fromMerge) expect(c.kind, tag).toBe('reduce-reduce');
      if (a.tables.lalr.conflicts.some((c) => c.fromMerge)) seen.merge++;
      if (slr.size > lalr.size) seen.slrOnly++;
      // Parsing: the same verdict as an Earley recognizer, the same error position, LR(1) never reduces on a
      // token it cannot shift, and the cheaper tables only add reductions right before the error.
      const active = TABLE_KINDS.filter((kind) => !a.tables[kind].conflicts.length);
      if (!active.length) continue;
      seen.parsed++;
      for (const tokens of strings(grammar.terminals, grammar.terminals.length > 4 ? 3 : 4)) {
        const input = tokens.map((type) => ({ type, text: type }));
        const runs = active.map((kind) => runTable(a.tables[kind], a.productions, input));
        const expected = generates(grammar, tokens);
        for (const run of runs) {
          expect(run.limited, tag).toBe(false);
          expect(run.accepted, `${tag}${tokens.join(' ')} ${run.kind}`).toBe(expected);
          expect(run.errorAt, tag).toBe(runs[0].errorAt);
          expect(run.shifts, tag).toBe(runs[0].shifts);
        }
        for (let k = 1; k < runs.length; k++) {
          const [cheap, precise] = [runs[k - 1], runs[k]];
          expect(cheap.extra, tag).toBeGreaterThanOrEqual(precise.extra);
          const common = precise.steps.length - (precise.accepted ? 0 : 1);
          for (let i = 0; i < common; i++) {
            expect(cheap.steps[i].kind, tag).toBe(precise.steps[i].kind);
            expect(cheap.steps[i].production, tag).toBe(precise.steps[i].production);
          }
        }
        const last = runs.at(-1)!;
        if (last.kind === 'lr1') expect(last.extra, tag).toBe(0);
        if (!expected) seen.errors++;
        if (runs[0].extra > last.extra) seen.extra++;
      }
    }
    // The random set must really exercise each case.
    // (seeds 1–600: 79 grammars with merge-only conflicts, 172 where LALR(1) fixes SLR(1), 396 parsed,
    // 1360 inputs where the cheaper table reduced more before the error)
    expect(seen.merge).toBeGreaterThan(20);
    expect(seen.slrOnly).toBeGreaterThan(50);
    expect(seen.parsed).toBeGreaterThan(200);
    expect(seen.extra).toBeGreaterThan(100);
    expect(seen.errors).toBeGreaterThan(1000);
  });
  it('accepts exactly the strings the assignment grammar generates', () => {
    const a = ok(preset('lalr-assign'));
    for (const tokens of strings(a.spec.grammar.terminals, 5)) {
      const input = tokens.map((type) => ({ type, text: type }));
      for (const kind of ['lalr', 'lr1'] as const)
        expect(runTable(a.tables[kind], a.productions, input).accepted, tokens.join(' ')).toBe(
          generates(a.spec.grammar, tokens),
        );
    }
    expect(END).toBe('$');
  });
});
