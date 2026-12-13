import { describe, expect, it } from 'vitest';
import {
  BACKTRACK_LIMITS,
  analyzeBacktrack,
  findDivergence,
  fullBacktrack,
  leftFactor,
  orderedChoice,
  sameTree,
  stopText,
  treeText,
  type BacktrackAnalysis,
  type Tree,
} from './backtrack';
import { EPSILON, parseGrammarSpec, productionText, type Grammar, type InputToken } from './grammar';
import { backtrackPresets } from '../content/backtrack';

const analyze = (code: string): BacktrackAnalysis => {
  const result = analyzeBacktrack(code);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
};
const preset = (id: string) => analyze(backtrackPresets.find((p) => p.id === id)!.code);
const grammarOf = (rules: string) => `${rules}\n%%\n`;
const factored = (a: BacktrackAnalysis) => a.factoring.grammar.productions.map(productionText);

/** Checks that a tree is a derivation of the grammar that covers exactly the input. */
function validTree(grammar: Grammar, input: InputToken[], tree: Tree): boolean {
  let position = 0;
  const visit = (node: Tree): boolean => {
    if (node.text !== undefined) {
      const ok = position < input.length && input[position].type === node.symbol && input[position].text === node.text;
      position++;
      return ok;
    }
    if (!grammar.nonterminals.includes(node.symbol)) return false;
    const rhs = node.children.filter((c) => c.symbol !== EPSILON || c.text !== undefined).map((c) => c.symbol);
    if (node.children.length === 1 && node.children[0].symbol === EPSILON && node.children[0].text === undefined) rhs.length = 0;
    if (!grammar.productions.some((p) => p.lhs === node.symbol && p.rhs.join(' ') === rhs.join(' '))) return false;
    return node.children.every((c) => (c.symbol === EPSILON && c.text === undefined ? true : visit(c)));
  };
  return visit(tree) && position === input.length;
}

describe('presets', () => {
  it('backtracks once in the book variable declaration and needs no factoring', () => {
    const a = preset('bt-init');
    expect(a.conflicts).toEqual([]);
    expect(a.factoring.steps).toEqual([]);
    expect(a.full.stop.kind).toBe('accept');
    expect(a.full.counts).toEqual({ tries: 11, compares: 10, matches: 8, failures: 2 });
    expect(a.full.wasted).toBe(0);
    expect(a.ordered.counts).toEqual(a.full.counts);
    expect(a.predictive.expansions).toBe(8);
    expect(a.sameTree).toBe(true);
    const messages = a.full.trace.map((e) => e.message);
    expect(messages).toContain('这里要 =，读到的是 ;：走不通，退回最近的岔路。');
    expect(messages).toContain('试 init 的第 2 种写法 init -> ε，下一个 Token 是 ;。');
    expect(messages).toContain('exp -> Num 认完了，用掉第 4 个 Token。');
  });

  it('pays for the shared prefix of the right-recursive expression on every level', () => {
    const a = preset('bt-right');
    expect(a.conflicts).toHaveLength(4);
    expect(a.full.counts).toEqual({ tries: 607, compares: 519, matches: 217, failures: 302 });
    expect(a.full.wasted).toBe(208);
    expect(a.full.trace).toHaveLength(BACKTRACK_LIMITS.trace + 1);
    expect(a.full.hidden).toBe(1771);
    expect(a.ordered.counts.tries).toBe(477);
    expect(factored(a)).toEqual([
      "add -> mul add'",
      "add' -> + add",
      "add' -> ε",
      "mul -> pri mul'",
      "mul' -> * mul",
      "mul' -> ε",
      'pri -> Num',
      'pri -> ( add )',
    ]);
    expect(a.predictive.conflicts).toEqual([]);
    expect(a.predictive.expansions).toBe(25);
    expect(a.predictive.compares).toBe(9);
    expect(a.sameTree).toBe(true);
    // Each extra pair of parentheses roughly quadruples the work; LL(1) needs 5 more expansions.
    const code = backtrackPresets.find((p) => p.id === 'bt-right')!.code;
    const rules = code.slice(0, code.lastIndexOf('\n%%\n') + 1);
    const nested = [1, 2, 3, 4, 5, 6].map((depth) => analyze(`${rules}%%\n${'( '.repeat(depth)}1${' )'.repeat(depth)}`));
    expect(nested.map((n) => n.full.counts.tries).slice(0, 4)).toEqual([69, 293, 1189, 4773]);
    expect(nested.map((n) => n.predictive.expansions)).toEqual([10, 15, 20, 25, 30, 35]);
    expect(nested.map((n) => n.full.stop.kind)).toEqual(['accept', 'accept', 'accept', 'accept', 'limit', 'limit']);
    const withTail = (depth: number) => analyze(`${rules}%%\n${'( '.repeat(depth)}1${' )'.repeat(depth)} + 2`).full;
    expect(withTail(4).counts.tries).toBe(2399);
    expect(withTail(5).stop.kind).toBe('accept');
    expect(withTail(6).stop.kind).toBe('limit');
  });

  it('factors the statements that start with Id', () => {
    const a = preset('bt-stmt');
    expect(a.factoring.steps).toHaveLength(1);
    expect(a.factoring.steps[0]).toMatchObject({ nonterminal: 'stmt', prefix: ['Id'], fresh: "stmt'" });
    expect(factored(a)).toContain("stmt -> Id stmt'");
    expect(factored(a)).toContain("stmt' -> ( ) ;");
    expect(a.full.wasted).toBe(1);
    expect(a.predictive.stop?.kind).toBe('accept');
    expect(a.sameTree).toBe(true);
  });

  it('shows ordered choice keeping type -> Int and missing the array type', () => {
    const a = preset('bt-commit');
    expect(a.full.stop.kind).toBe('accept');
    expect(a.ordered.stop).toEqual({ kind: 'reject', position: 4, expected: ['Id'] });
    expect(stopText(a.ordered.stop, a.spec.input)).toBe('在第 5 个 Token [ 处报错');
    expect(a.divergence).toMatchObject({ nonterminal: 'type', start: 3, committedEnd: 4, neededEnd: 6 });
    expect(productionText(a.divergence!.committed)).toBe('type -> Int');
    expect(productionText(a.divergence!.needed)).toBe('type -> Int [ ]');
    expect(factored(a)).toEqual(["decls -> decl decls", 'decls -> ε', 'decl -> type Id ;', "type -> Int type'", "type' -> ε", "type' -> [ ]"]);
    expect(a.sameTree).toBe(true);
  });

  it('binds else to the nearest if and keeps one conflict after factoring', () => {
    const a = preset('bt-else');
    expect(treeText(a.full.tree!)).toBe(
      'stmt(If Id「a」 Then stmt(If Id「b」 Then stmt(Print Id「x」) Else stmt(Print Id「y」)))',
    );
    expect(a.ordered.stop).toMatchObject({ kind: 'reject', position: 8 });
    expect(a.divergence).toMatchObject({ nonterminal: 'stmt', start: 3 });
    expect(factored(a)).toEqual(["stmt -> If Id Then stmt stmt'", 'stmt -> Print Id', "stmt' -> ε", "stmt' -> Else stmt"]);
    expect(a.predictive.conflicts).toMatchObject([{ nonterminal: "stmt'", terminal: 'Else', kind: 'FIRST/FOLLOW' }]);
    expect(a.predictive.parse).toBeUndefined();
    expect(a.sameTree).toBeUndefined();
  });

  it('stops both backtracking parsers on left recursion', () => {
    const a = preset('bt-left');
    expect(a.leftRecursion.map((l) => l.nonterminal)).toEqual(['add']);
    expect(a.full.stop).toEqual({ kind: 'left', nonterminal: 'add', position: 0 });
    expect(a.ordered.stop).toEqual({ kind: 'left', nonterminal: 'add', position: 0 });
    expect(a.full.trace.at(-1)!.stack).toHaveLength(1);
    expect(a.factoring.steps).toEqual([]);
    expect(a.predictive.leftRecursion).toHaveLength(1);
    expect(a.frames.find((f) => f.phase === 'factored')!.message).toContain('实验 11');
  });

  it('cannot factor a prefix hidden behind two names', () => {
    const a = preset('bt-indirect');
    expect(a.factoring.steps).toEqual([]);
    expect(a.predictive.conflicts).toMatchObject([{ nonterminal: 'stmt', terminal: 'Id', kind: 'FIRST/FIRST' }]);
    expect(a.full.stop.kind).toBe('accept');
  });

  it('reports the farthest failure where LL(1) stops at once', () => {
    const a = preset('bt-error');
    expect(a.full.stop).toEqual({ kind: 'reject', position: 4, expected: [')'] });
    expect(a.ordered.stop).toEqual(a.full.stop);
    expect(a.predictive.stop).toMatchObject({ kind: 'reject', position: 4 });
    expect(a.full.counts.tries).toBeGreaterThan(a.predictive.expansions);
    expect(a.full.trace.at(-1)!.message).toBe('所有可能都试过了，输入不符合文法。读得最远的失败在第 5 个 Token：那里要 )，读到的是 ;。');
  });

  it('keeps every preset inside the limits', () => {
    for (const p of backtrackPresets) {
      expect(p.code.length).toBeLessThanOrEqual(2000);
      const a = analyze(p.code);
      expect(a.frames[0].phase).toBe('grammar');
      expect(a.frames.at(-1)!.phase).toBe('compare');
    }
  });
});

describe('left factoring', () => {
  it('follows the Wikipedia example A -> X | X Y Z', () => {
    const { grammar } = parseGrammarSpec(grammarOf('A -> X | X Y Z\nX -> x'));
    const result = leftFactor(grammar);
    expect(result.grammar.productions.map(productionText)).toEqual(["A -> X A'", "A' -> ε", "A' -> Y Z", 'X -> x']);
  });

  it('takes the longest prefix and factors the new name again', () => {
    const { grammar } = parseGrammarSpec(grammarOf('S -> a b c | a b d | a e | f'));
    const result = leftFactor(grammar);
    expect(result.grammar.productions.map(productionText)).toEqual([
      "S -> a S'",
      'S -> f',
      "S' -> b S''",
      "S' -> e",
      "S'' -> c",
      "S'' -> d",
    ]);
    expect(result.steps.map((s) => s.prefix.join(' '))).toEqual(['a', 'b']);
  });

  it('picks fresh names that do not clash', () => {
    const { grammar } = parseGrammarSpec(grammarOf("S -> a S' | a b\nS' -> c"));
    const result = leftFactor(grammar);
    expect(result.grammar.nonterminals).toEqual(['S', "S''", "S'"]);
  });

  it('reports parser errors from the grammar text', () => {
    const result = analyzeBacktrack('S -> a\n');
    expect(result.ok).toBe(false);
  });
});

describe('limits and stops', () => {
  it('stops after the step limit', () => {
    // Every S tries four ways before it fails; nesting makes it explode.
    const code = `S -> A A A A A A A A A x\nA -> a | a a | ε\n%%\n${'a '.repeat(24)}`;
    const a = analyze(code);
    expect(a.full.stop.kind).toBe('limit');
    expect(a.full.counts.tries + a.full.counts.compares).toBe(BACKTRACK_LIMITS.steps);
    expect(a.full.trace.at(-1)!.message).toBe(`尝试写法和比较 Token 合计超过 ${BACKTRACK_LIMITS.steps} 次，停止。`);
  });

  it('finds left recursion hidden behind an empty name', () => {
    const a = analyze('S -> E S x | y\nE -> ε\n%%\ny x');
    expect(a.full.stop).toMatchObject({ kind: 'left', nonterminal: 'S' });
  });
});

/* ------------------------------------------------------------ random grammars */

function random(seed: number) {
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T,>(items: T[]) => items[int(0, items.length - 1)];
  return { int, pick, chance: (p: number) => next() < p };
}

function randomCase(seed: number): string {
  const r = random(seed);
  const names = ['S', 'A', 'B', 'C'].slice(0, r.int(2, 4));
  const terminals = ['a', 'b', 'c', 'd'];
  const rules = new Map<string, string[][]>();
  names.forEach((name, index) => {
    const alternatives: string[][] = [];
    const count = r.int(1, 3);
    for (let k = 0; k < count; k++) {
      let rhs: string[] = [];
      if (alternatives.length && r.chance(0.4)) {
        const base = r.pick(alternatives.filter((a) => a.length) .concat([[r.pick(terminals)]]));
        rhs = base.slice(0, r.int(1, base.length));
      }
      const extra = r.int(rhs.length ? 0 : 0, 3 - Math.min(rhs.length, 2));
      for (let j = 0; j < extra; j++) {
        const later = names.slice(index + 1);
        const nonterminal = rhs.length === 0 && !r.chance(0.08) ? later : names;
        rhs.push(nonterminal.length && r.chance(0.35) ? r.pick(nonterminal) : r.pick(terminals));
      }
      if (!alternatives.some((a) => a.join(' ') === rhs.join(' '))) alternatives.push(rhs);
    }
    rules.set(name, alternatives);
  });
  // A random sentence: expand with a depth limit, preferring short alternatives deep down.
  const tokens: string[] = [];
  const expand = (symbol: string, depth: number) => {
    if (tokens.length > 14 || depth > 12) return;
    if (!rules.has(symbol)) {
      tokens.push(symbol);
      return;
    }
    const alternatives = rules.get(symbol)!;
    const choice =
      depth > 5
        ? [...alternatives].sort((x, y) => x.filter((s) => rules.has(s)).length - y.filter((s) => rules.has(s)).length)[0]
        : r.pick(alternatives);
    for (const s of choice) expand(s, depth + 1);
  };
  expand('S', 0);
  // Mutate with terminals the grammar uses, so the input still tokenizes.
  const used = terminals.filter((t) => [...rules.values()].some((alternatives) => alternatives.some((a) => a.includes(t))));
  if (used.length && r.chance(0.3)) {
    const at = r.int(0, tokens.length);
    const kind = r.int(0, 2);
    if (kind === 0) tokens.splice(at, 0, r.pick(used));
    else if (kind === 1 && tokens.length) tokens.splice(Math.min(at, tokens.length - 1), 1);
    else if (tokens.length) tokens[Math.min(at, tokens.length - 1)] = r.pick(used);
  }
  const text = names.map((n) => `${n} -> ${rules.get(n)!.map((a) => (a.length ? a.join(' ') : 'ε')).join(' | ')}`).join('\n');
  return `${text}\n%%\n${tokens.slice(0, 16).join(' ')}`;
}

/** Writes the factored alternatives back with the new names replaced, per original nonterminal. */
function expandFactored(a: BacktrackAnalysis): Record<string, string[]> {
  const { grammar, origin } = a.factoring;
  const expand = (rhs: string[]): string[][] => {
    const last = rhs.at(-1);
    if (last && origin[last])
      return grammar.productions
        .filter((p) => p.lhs === last)
        .flatMap((p) => expand(p.rhs))
        .map((tail) => [...rhs.slice(0, -1), ...tail]);
    return [rhs];
  };
  const result: Record<string, string[]> = {};
  for (const n of a.grammar.nonterminals)
    result[n] = grammar.productions
      .filter((p) => p.lhs === n)
      .flatMap((p) => expand(p.rhs))
      .map((rhs) => rhs.join(' '))
      .sort();
  return result;
}

describe('random grammars', () => {
  it('agrees on 600 seeded grammars and inputs', () => {
    const stats = {
      accepted: 0,
      rejected: 0,
      left: 0,
      limit: 0,
      factored: 0,
      ll1: 0,
      ll1Before: 0,
      sameTree: 0,
      sameError: 0,
      orderedMisses: 0,
      orderedOtherTree: 0,
      wasted: 0,
      errors: 0,
    };
    for (let seed = 1; seed <= 600; seed++) {
      const code = randomCase(seed);
      const result = analyzeBacktrack(code);
      if (!result.ok) {
        stats.errors++;
        continue;
      }
      const a = result.analysis;
      const { grammar } = a;
      const input = a.spec.input;
      const where = `seed ${seed}\n${code}`;
      // The factored grammar has no two alternatives starting with the same symbol, and means the same.
      for (const n of a.factoring.grammar.nonterminals) {
        const heads = a.factoring.grammar.productions.filter((p) => p.lhs === n && p.rhs.length).map((p) => p.rhs[0]);
        expect(new Set(heads).size, where).toBe(heads.length);
      }
      const expected = Object.fromEntries(
        grammar.nonterminals.map((n) => [n, grammar.productions.filter((p) => p.lhs === n).map((p) => p.rhs.join(' ')).sort()]),
      );
      expect(expandFactored(a), where).toEqual(expected);
      if (a.factoring.steps.length) stats.factored++;
      if (!a.conflicts.length) stats.ll1Before++;
      // Both backtracking parsers only build real derivations.
      if (a.full.tree) expect(validTree(grammar, input, a.full.tree), where).toBe(true);
      if (a.ordered.tree) expect(validTree(grammar, input, a.ordered.tree), where).toBe(true);
      if (!a.leftRecursion.length) {
        expect(a.full.stop.kind, where).not.toBe('left');
        expect(a.ordered.stop.kind, where).not.toBe('left');
      }
      expect(a.full.trace.length, where).toBeLessThanOrEqual(BACKTRACK_LIMITS.trace + 1);
      const finished = a.full.stop.kind === 'accept' || a.full.stop.kind === 'reject';
      if (a.full.stop.kind === 'accept') stats.accepted++;
      if (a.full.stop.kind === 'reject') stats.rejected++;
      if (a.full.stop.kind === 'left') stats.left++;
      if (a.full.stop.kind === 'limit') stats.limit++;
      if (a.full.wasted > 0) stats.wasted++;
      // Ordered choice never accepts what full backtracking rejects.
      if (finished && a.ordered.stop.kind === 'accept') {
        expect(a.full.stop.kind, where).toBe('accept');
        if (!sameTree(a.ordered.tree!, a.full.tree!)) stats.orderedOtherTree++;
      }
      if (a.full.stop.kind === 'accept' && a.ordered.stop.kind === 'reject') {
        stats.orderedMisses++;
        expect(a.divergence, where).toBeDefined();
        expect(a.divergence!.committed.id, where).toBeLessThan(a.divergence!.needed.id);
      }
      // After factoring, an LL(1) grammar parses like full backtracking without going back.
      if (!a.predictive.conflicts.length) {
        stats.ll1++;
        const side = a.predictive;
        if (finished && side.stop?.kind !== 'limit') {
          expect(side.stop?.kind, where).toBe(a.full.stop.kind);
          if (a.full.stop.kind === 'accept') {
            expect(a.sameTree, where).toBe(true);
            expect(validTree(grammar, input, side.restored!), where).toBe(true);
            stats.sameTree++;
          } else {
            expect(side.stop, where).toMatchObject({ position: (a.full.stop as { position: number }).position });
            stats.sameError++;
          }
        }
      }
    }
    // When written: 416 accepted, 157 rejected, 23 left-recursive, 4 over the limit; 224 grammars
    // factored, 313 LL(1) before and 444 after factoring (319 same trees, 122 same error positions);
    // ordered choice missed 75 valid inputs and built another tree once; 191 wasted matches; 0 errors.
    expect(stats.errors).toBe(0);
    expect(stats.accepted).toBeGreaterThan(200);
    expect(stats.rejected).toBeGreaterThan(80);
    expect(stats.left).toBeGreaterThan(10);
    expect(stats.factored).toBeGreaterThan(110);
    expect(stats.ll1).toBeGreaterThan(stats.ll1Before + 60);
    expect(stats.sameTree).toBeGreaterThan(160);
    expect(stats.sameError).toBeGreaterThan(60);
    expect(stats.orderedMisses).toBeGreaterThan(35);
    expect(stats.wasted).toBeGreaterThan(90);
  });

  it('runs a direct parse quickly enough', () => {
    const { grammar, input } = parseGrammarSpec(backtrackPresets.find((p) => p.id === 'bt-right')!.code);
    const start = performance.now();
    for (let k = 0; k < 20; k++) {
      fullBacktrack(grammar, input);
      orderedChoice(grammar, input);
    }
    expect(performance.now() - start).toBeLessThan(2000);
    expect(findDivergence(grammar, input, fullBacktrack(grammar, input).tree!)).toBeUndefined();
  });
});
