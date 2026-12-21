import { seededRandom } from '../testing/random';
import type { Grammar, InputToken } from './grammar';
import { ERROR_TOKEN } from './recovery';

/**
 * Random inputs for the error recovery lab's tests: a sentence of the grammar (error rules left out), derived
 * leftmost with random choices that switch to the shortest way out once the sentence gets long, followed by a few
 * random edits — delete a token, insert a terminal, or replace one. An edit can leave the input valid; the tests
 * ask the parser, not the generator, whether it is.
 */
export function randomRecoveryInput(grammar: Grammar, seed: number, edits: number, budget = 24): InputToken[] {
  const random = seededRandom(seed);
  const productions = grammar.productions.filter((p) => !p.rhs.includes(ERROR_TOKEN));
  const terminals = grammar.terminals.filter((t) => t !== ERROR_TOKEN);
  // Shortest sentence length of every nonterminal, by fixpoint.
  const shortest = new Map(grammar.nonterminals.map((n) => [n, Infinity]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const p of productions) {
      const length = p.rhs.reduce((sum, s) => sum + (shortest.has(s) ? shortest.get(s)! : 1), 0);
      if (length < shortest.get(p.lhs)!) {
        shortest.set(p.lhs, length);
        changed = true;
      }
    }
  }
  const cost = (rhs: string[]) => rhs.reduce((sum, s) => sum + (shortest.has(s) ? shortest.get(s)! : 1), 0);
  const tokens: string[] = [];
  const pending: string[] = [grammar.start];
  // A cap on expansions keeps a grammar whose cheapest choices go round in a circle from looping.
  for (let expansions = 0; pending.length && expansions < 400; expansions++) {
    const symbol = pending.shift()!;
    if (!shortest.has(symbol)) {
      tokens.push(symbol);
      continue;
    }
    const options = productions.filter((p) => p.lhs === symbol);
    const owed = pending.reduce((sum, s) => sum + (shortest.has(s) ? shortest.get(s)! : 1), 0);
    const cheap = options.filter((p) => cost(p.rhs) === shortest.get(symbol));
    const choice = tokens.length + owed >= budget ? cheap[random(cheap.length)] : options[random(options.length)];
    pending.unshift(...choice.rhs);
  }
  for (let k = 0; k < edits; k++) {
    const kind = tokens.length ? random(3) : 1;
    const at = random(tokens.length + (kind === 1 ? 1 : 0));
    if (kind === 0) tokens.splice(at, 1);
    else if (kind === 1) tokens.splice(at, 0, terminals[random(terminals.length)]);
    else tokens[at] = terminals[random(terminals.length)];
  }
  return tokens.map((type) => ({ type, text: type === 'Id' ? 'x' : type === 'Num' ? '1' : type }));
}
