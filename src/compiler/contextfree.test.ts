import { describe, expect, it } from 'vitest';
import {
  CF_LIMITS,
  analyzeContextFree,
  classifyProduction,
  formText,
  type ContextFreeAnalysis,
  type DerivationStep,
} from './contextfree';
import { analyzeGrammar, EPSILON, type TreeNode } from './grammar';
import { analyzeLr } from './lr';
import { contextFreePresets } from '../content/contextfree';
import { seededRandom } from '../testing/random';

const preset = (id: string) => contextFreePresets.find((p) => p.id === id)!.code;
function analyze(source: string): ContextFreeAnalysis {
  const outcome = analyzeContextFree(source);
  if (!outcome.ok) throw new Error(outcome.issue.message);
  return outcome.analysis;
}
function issueOf(source: string) {
  const outcome = analyzeContextFree(source);
  if (outcome.ok) throw new Error('expected an issue');
  return outcome.issue;
}
const kinds = (analysis: ContextFreeAnalysis) => analysis.frames.map((frame) => frame.kind);
const productionText = (analysis: ContextFreeAnalysis, id: number) => {
  const p = analysis.grammar.productions[id];
  return `${p.lhs} -> ${p.rhs.length ? p.rhs.join(' ') : EPSILON}`;
};
/** Leaves of a parse tree from left to right, ε left out. */
function leaves(nodes: TreeNode[]) {
  const out: string[] = [];
  const walk = (id: number) => {
    const node = nodes[id];
    if (node.text !== undefined) out.push(node.text);
    node.children.forEach(walk);
  };
  walk(0);
  return out;
}
const treeKey = (nodes: TreeNode[]): string => {
  const walk = (id: number): string => `${nodes[id].symbol}(${nodes[id].children.map(walk).join(',')})`;
  return walk(0);
};

/** Each step replaces exactly one nonterminal, the leftmost or the rightmost one, by its production. */
function checkDerivation(analysis: ContextFreeAnalysis, steps: DerivationStep[], side: 'left' | 'right') {
  const { grammar, tokens } = analysis;
  expect(formText(steps[0].form)).toBe(grammar.start);
  for (let k = 1; k < steps.length; k++) {
    const before = steps[k - 1].form;
    const after = steps[k].form;
    const step = steps[k];
    const positions = before.flatMap((s, i) => (s.nonterminal ? [i] : []));
    expect(step.at).toBe(side === 'left' ? positions[0] : positions.at(-1));
    const p = grammar.productions[step.production!];
    expect(before[step.at!].text).toBe(p.lhs);
    expect(step.length).toBe(p.rhs.length);
    expect(after.slice(0, step.at)).toEqual(before.slice(0, step.at));
    expect(after.slice(step.at! + step.length!)).toEqual(before.slice(step.at! + 1));
    after.slice(step.at, step.at! + step.length!).forEach((symbol, i) => {
      const name = p.rhs[i];
      expect(symbol.nonterminal).toBe(grammar.nonterminals.includes(name));
      if (symbol.nonterminal) expect(symbol.text).toBe(name);
    });
  }
  const last = steps.at(-1)!.form;
  expect(last.every((s) => !s.nonterminal)).toBe(true);
  expect(last.map((s) => s.text)).toEqual(tokens.map((t) => t.text));
}

describe('context-free grammars', () => {
  it('analyzes every preset and ends each replay with a summary', () => {
    for (const { id, code } of contextFreePresets) {
      const analysis = analyze(code);
      expect(analysis.frames.at(-1)!.kind, id).toBe('complete');
      expect(analysis.frames.every((frame) => frame.message.trim().length > 0), id).toBe(true);
      expect(kinds(analysis).slice(0, 1 + analysis.rewrites.length), id).toEqual([
        'source',
        ...analysis.rewrites.map(() => 'rewrite'),
      ]);
    }
  });

  it('classifies the presets the way the walkthrough says', () => {
    const expected: Record<string, [string, number]> = {
      'cf-book': ['context-free', 1],
      'cf-int': ['right-linear', 1],
      'cf-linear': ['linear', 1],
      'cf-right': ['right-linear', 1],
      'cf-left': ['left-linear', 1],
      'cf-paren': ['linear', 1],
      'cf-ambiguous': ['context-free', 2],
      'cf-layered': ['context-free', 1],
      'cf-context': ['context-free', 1],
    };
    for (const { id, code } of contextFreePresets) {
      const analysis = analyze(code);
      expect([analysis.kind, analysis.trees], id).toEqual(expected[id]);
      const regular = analysis.kind === 'right-linear' || analysis.kind === 'left-linear';
      expect(kinds(analysis).includes('nfa'), id).toBe(regular);
      expect(!!analysis.automaton, id).toBe(regular);
    }
  });

  it('rewrites EBNF into plain productions', () => {
    expect(analyze(preset('cf-int')).bnfText).toBe('IntLiteral -> [0-9] IntLiteral1\nIntLiteral1 -> [0-9] IntLiteral1 | ε');
    const layered = analyze(preset('cf-layered'));
    expect(layered.bnfText).toBe(
      ['add -> mul add1', 'add1 -> + mul add1 | ε', 'mul -> pri mul1', 'mul1 -> * pri mul1 | ε', 'pri -> Num | ( add )'].join('\n'),
    );
    expect(layered.rewrites.map((r) => [r.kind, r.construct, r.name])).toEqual([
      ['star', "('+' mul)*", 'add1'],
      ['star', "('*' pri)*", 'mul1'],
    ]);
    const grammar = (source: string) => analyze(`${source}\n%%\n`).bnfText;
    expect(grammar("s : 'a'* ;")).toBe('s -> a s | ε');
    expect(grammar("s : 'a'? 'b' ;")).toBe('s -> s1 b\ns1 -> a | ε');
    expect(grammar("s : ('a' | 'b') 'c' ;")).toBe('s -> s1 c\ns1 -> a | b');
    expect(grammar("s : 'a'+ ;")).toBe('s -> a s1\ns1 -> a s1 | ε');
    // A rule written as productions stays as it is, and ; is an ordinary terminal there.
    expect(grammar('s -> a ; | ε')).toBe('s -> a ; | ε');
  });

  it('keeps the strings a grammar describes when it rewrites EBNF', () => {
    const ebnf = "s : 'a' ('b' | 'c')* 'd'? ;";
    for (const input of ['a', 'ab', 'acbd', 'ad', 'abcbcd', 'b', 'add', 'abdc', '']) {
      const expected = /^a[bc]*d?$/.test(input) ? 1 : 0;
      expect(analyze(`${ebnf}\n%%\n${input}`).trees, input).toBe(expected);
    }
  });

  it('classifies single productions by where their nonterminal sits', () => {
    const nonterminals = new Set(['A', 'B']);
    const shape = (...rhs: string[]) => classifyProduction({ id: 0, lhs: 'A', rhs }, nonterminals);
    expect(shape('a', 'B')).toEqual({ nonterminals: 1, linear: true, right: true, left: false });
    expect(shape('B', 'a')).toEqual({ nonterminals: 1, linear: true, right: false, left: true });
    expect(shape('a', 'B', 'b')).toEqual({ nonterminals: 1, linear: true, right: false, left: false });
    expect(shape('a', 'b')).toEqual({ nonterminals: 0, linear: true, right: true, left: true });
    expect(shape()).toEqual({ nonterminals: 0, linear: true, right: true, left: true });
    expect(shape('B')).toEqual({ nonterminals: 1, linear: true, right: true, left: true });
    expect(shape('A', 'B')).toEqual({ nonterminals: 2, linear: false, right: false, left: false });
  });

  it('names the production that breaks linearity or mixes directions', () => {
    const mixed = analyze('s -> a t\nt -> s b | c\n%%\nacb');
    expect(mixed.kind).toBe('linear');
    expect(productionText(mixed, mixed.firstNotLeft!)).toBe('s -> a t');
    expect(productionText(mixed, mixed.firstNotRight!)).toBe('t -> s b');
    const book = analyze(preset('cf-book'));
    expect(book.classes[book.firstNotLinear!].nonterminals).toBe(2);
  });

  it('builds the automata the walkthrough describes and runs the input through the DFA', () => {
    const integer = analyze(preset('cf-int'));
    expect(integer.automaton!.stateNames).toEqual(['IntLiteral', 'IntLiteral1', '接受态']);
    expect(integer.automaton!.dfa.states).toHaveLength(2);
    expect(integer.automaton!.run).toMatchObject({ accepted: true, states: [0, 1, 1, 1, 1] });

    const right = analyze(preset('cf-right'));
    expect(right.automaton!.dfaNames).toEqual([['S0'], ['S1'], ['S1', '#1'], ['S1', '接受态']]);
    expect(right.automaton!.run).toEqual({ states: [0, 1, 2, 3, 2, 3], accepted: true });

    const left = analyze(preset('cf-left'));
    expect(left.automaton!.direction).toBe('left');
    expect(left.automaton!.stateNames[left.automaton!.start]).toBe('开始态');
    expect(left.automaton!.stateNames[left.automaton!.accept]).toBe('exp');
    expect(left.automaton!.dfa.states).toHaveLength(4);
    expect(left.automaton!.run!.accepted).toBe(true);

    const stuck = analyze(preset('cf-right').replace(/%%\n[^]*$/, '%%\nba'));
    expect(stuck.automaton!.run).toEqual({ states: [0], stuck: 0, accepted: false });
    expect(stuck.trees).toBe(0);
  });

  it('agrees with the DFA on random regular grammars', () => {
    const draw = seededRandom(27);
    const names = ['A', 'B', 'C'];
    const word = () => Array.from({ length: draw(3) }, () => 'ab'[draw(2)]);
    for (let round = 0; round < 60; round++) {
      const left = draw(2) === 1;
      const lines = names.map((name) => {
        const options = new Set<string>();
        const count = 1 + draw(3);
        while (options.size < count) {
          const terminals = word();
          const next = draw(3) ? names[draw(3)] : undefined;
          const rhs = next === undefined ? terminals : left ? [next, ...terminals] : [...terminals, next];
          options.add(rhs.length ? rhs.join(' ') : 'ε');
        }
        return `${name} -> ${[...options].join(' | ')}`;
      });
      // Inputs only use letters the grammar mentions; any other letter is an input error.
      const letters = [...'ab'].filter((c) => lines.some((line) => line.split(' ').includes(c)));
      for (let trial = 0; trial < 6; trial++) {
        const input = letters.length ? Array.from({ length: draw(7) }, () => letters[draw(letters.length)]).join('') : '';
        const source = `${lines.join('\n')}\n%%\n${input}`;
        const analysis = analyze(source);
        const automaton = analysis.automaton;
        // Every grammar here is right- or left-linear; one without a nonterminal on any right side is both.
        expect(automaton, source).toBeDefined();
        expect(automaton!.run!.accepted, source).toBe(analysis.trees > 0);
        if (analysis.trees > 0 && analysis.leftmost) {
          checkDerivation(analysis, analysis.leftmost, 'left');
          checkDerivation(analysis, analysis.rightmost!, 'right');
          expect(leaves(analysis.tree!)).toEqual([...input]);
        }
      }
    }
  });

  it('counts parse trees like a brute-force count on random grammars', () => {
    const draw = seededRandom(3);
    const names = ['S', 'T', 'U'];
    const symbol = () => (draw(2) ? names[draw(3)] : 'ab'[draw(2)]);
    for (let round = 0; round < 80; round++) {
      // No ε and no single-nonterminal right sides, so every symbol eats a token and the count is finite.
      const rules = names.map((name) => {
        const options = new Set<string>();
        const count = 1 + draw(3);
        while (options.size < count) {
          const length = 1 + draw(3);
          const rhs = Array.from({ length }, symbol);
          if (rhs.length === 1 && names.includes(rhs[0])) continue;
          options.add(rhs.join(' '));
        }
        return { name, options: [...options].map((o) => o.split(' ')) };
      });
      const source = rules.map((r) => `${r.name} -> ${r.options.map((o) => o.join(' ')).join(' | ')}`).join('\n');
      const letters = [...'ab'].filter((c) => rules.some((r) => r.options.some((o) => o.includes(c))));
      for (let trial = 0; trial < 5; trial++) {
        const input = Array.from({ length: 1 + draw(6) }, () => letters[draw(letters.length)]);
        const memo = new Map<string, number>();
        const count = (name: string, i: number, j: number): number => {
          const key = `${name}:${i}:${j}`;
          if (memo.has(key)) return memo.get(key)!;
          let total = 0;
          for (const rhs of rules.find((r) => r.name === name)!.options) total += ways(rhs, 0, i, j);
          memo.set(key, total);
          return total;
        };
        const ways = (rhs: string[], k: number, i: number, j: number): number => {
          if (k === rhs.length) return i === j ? 1 : 0;
          const s = rhs[k];
          if (!names.includes(s)) return i < j && input[i] === s ? ways(rhs, k + 1, i + 1, j) : 0;
          let total = 0;
          // Every later symbol needs a token of its own, so the span for s is shorter than i..j.
          for (let m = i + 1; m <= j - (rhs.length - k - 1); m++) {
            const here = count(s, i, m);
            if (here) total += here * ways(rhs, k + 1, m, j);
          }
          return total;
        };
        const expected = Math.min(2, count('S', 0, input.length));
        const analysis = analyze(`${source}\n%%\n${input.join('')}`);
        expect(analysis.trees, `${source}\n${input.join('')}`).toBe(expected);
        if (expected === 2 && analysis.tree && analysis.alternative) {
          expect(treeKey(analysis.alternative)).not.toBe(treeKey(analysis.tree));
          expect(leaves(analysis.alternative)).toEqual(input);
        }
        if (expected && analysis.leftmost) checkDerivation(analysis, analysis.leftmost, 'left');
      }
    }
  });

  it('finds a second tree through ε and unit cycles', () => {
    // s -> s | a has infinitely many trees for "a"; the count stops at 2.
    const unit = analyze('s -> s | a\n%%\na');
    expect(unit.trees).toBe(2);
    expect(treeKey(unit.alternative!)).not.toBe(treeKey(unit.tree!));
    const empty = analyze('s -> a t\nt -> u | ε\nu -> ε\n%%\na');
    expect(empty.trees).toBe(2);
    expect(empty.divergeAt).toBe(2);
    const single = analyze('s -> a t\nt -> ε\n%%\na');
    expect(single.trees).toBe(1);
  });

  it('shows where two leftmost derivations part for the ambiguous preset', () => {
    const analysis = analyze(preset('cf-ambiguous'));
    expect(analysis.divergeAt).toBe(1);
    const firsts = [analysis.leftmost![1].production!, analysis.alternativeLeftmost![1].production!].map((id) =>
      productionText(analysis, id),
    );
    expect(firsts.sort()).toEqual(['e -> e * e', 'e -> e + e']);
    checkDerivation(analysis, analysis.alternativeLeftmost!, 'left');
    expect(leaves(analysis.alternative!)).toEqual(['2', '+', '3', '*', '4']);
  });

  it('expands in the order of lab 11 and reduces in the reverse order of lab 12', () => {
    const typeOf = (analysis: ContextFreeAnalysis) => new Map(analysis.tokens.map((t) => [t.text, t.terminals[0]]));
    for (const input of ['2 + 3 * 4', '( 1 + 2 ) * 3', '7']) {
      const analysis = analyze(preset('cf-layered').replace(/%%\n[^]*$/, `%%\n${input}`));
      const ll = analyzeGrammar(`${analysis.bnfText}\n%%\n${input}`);
      if (!ll.ok) throw new Error(ll.issue.message);
      const parse = ll.analysis.parse!;
      expect(parse.accepted).toBe(true);
      const expansions = parse.steps
        .filter((step) => step.kind === 'expand')
        .map((step) => {
          const p = ll.analysis.spec.grammar.productions[step.production!];
          return `${p.lhs} -> ${p.rhs.length ? p.rhs.join(' ') : EPSILON}`;
        });
      expect(analysis.leftmost!.slice(1).map((step) => productionText(analysis, step.production!))).toEqual(expansions);
    }
    for (const source of [
      'add -> add + mul | mul\nmul -> mul * pri | pri\npri -> Num | ( add )\n%%\n2 + 3 * ( 4 + 5 )',
      'exp -> exp + Num | Num\n%%\n1 + 2 + 3',
      's -> a s b | ε\n%%\na a b b',
    ]) {
      const analysis = analyze(source);
      const lr = analyzeLr(source);
      if (!lr.ok) throw new Error(lr.issue.message);
      expect(lr.analysis.parse!.accepted, source).toBe(true);
      const types = typeOf(analysis);
      const forms = analysis.rightmost!.map((step) => step.form.map((s) => (s.nonterminal ? s.text : types.get(s.text)!)));
      expect(forms, source).toEqual(lr.analysis.parse!.derivation);
    }
  });

  it('tells useless nonterminals apart', () => {
    const analysis = analyze('s -> a | t\nt -> t b\nu -> c\n%%\na');
    expect(analysis.nonProductive).toEqual(['t']);
    expect(analysis.unreachable).toEqual(['u']);
    expect(analysis.frames.find((f) => f.kind === 'parts')!.message).toContain('u');
  });

  it('reports a clear issue for malformed rules and inputs', () => {
    const cases: [string, RegExp][] = [
      ["s : 'a'", /%%/],
      ["s : 'a\n%%\n", /引号/],
      ["s : 'a' | ;\n%%\n", /空候选/],
      ["s : 'a'** ;\n%%\n", /只能跟一个/],
      ["s : 'a' ; 'b'\n%%\n", /分号/],
      ["s : [0-9] 'ab' ;\n%%\n1", /字符类/],
      ["s : 'a' ;\n%%\nb", /不是文法中的终结符/],
      ["s : (a ;\n%%\n", /括号|\)/],
      ['%%\na', /至少需要一条/],
      ["s -> a ε\n%%\n", /只能单独/],
    ];
    for (const [source, message] of cases) {
      const issue = issueOf(source);
      expect(issue.message, source).toMatch(message);
      expect(issue.start, source).toBeGreaterThanOrEqual(0);
      expect(issue.end, source).toBeLessThanOrEqual(source.length);
      expect(issue.start, source).toBeLessThanOrEqual(issue.end);
    }
  });

  it('enforces its limits', () => {
    expect(issueOf(`s -> a\n%%\n${'a'.repeat(CF_LIMITS.source)}`).message).toMatch(String(CF_LIMITS.source));
    expect(issueOf(`s -> a s | ε\n%%\n${'a'.repeat(CF_LIMITS.input + 1)}`).message).toMatch(String(CF_LIMITS.input));
    expect(analyze(`s -> a s | ε\n%%\n${'a'.repeat(CF_LIMITS.input)}`).trees).toBe(1);
    const many = Array.from({ length: CF_LIMITS.nonterminals + 1 }, (_, i) => `n${i} -> n${i + 1} | a`).join('\n');
    expect(issueOf(`${many}\n%%\na`).message).toMatch(String(CF_LIMITS.nonterminals));
    const long = Array.from({ length: CF_LIMITS.rhs + 1 }, () => 'a').join(' ');
    expect(issueOf(`s -> ${long}\n%%\n`).message).toMatch(String(CF_LIMITS.rhs));
  });

  it('stops showing derivations and trees past their size limits', () => {
    // Each a sits under a chain of 7 nonterminals: 30 tokens need more than 200 steps but fewer than 600 nodes.
    const chain = (depth: number) =>
      ['s -> x0 s | ε', ...Array.from({ length: depth }, (_, i) => `x${i} -> ${i === depth - 1 ? 'a' : `x${i + 1}`}`)].join('\n');
    const steps = analyze(`${chain(7)}\n%%\n${'a'.repeat(30)}`);
    expect(steps.trees).toBe(1);
    expect(steps.tree).toBeDefined();
    expect(steps.leftmost).toBeUndefined();
    expect(steps.derivationNote).toMatch(String(CF_LIMITS.derivationSteps));
    const nodes = analyze(`${chain(20)}\n%%\n${'a'.repeat(30)}`);
    expect(nodes.tree).toBeUndefined();
    expect(nodes.derivationNote).toMatch(String(CF_LIMITS.treeNodes));
    expect(nodes.frames.at(-1)!.kind).toBe('complete');
  });

  it('stays fast on the largest ambiguous input', () => {
    const input = Array.from({ length: 15 }, (_, i) => (i ? `${i % 2 ? '+' : '*'} 1` : '1')).join(' ');
    const start = performance.now();
    const analysis = analyze(`e -> e + e | e * e | ( e ) | Num\n%%\n${input}`);
    expect(analysis.tokens.length).toBe(29);
    expect(analysis.trees).toBe(2);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
