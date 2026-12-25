// Random grammars with a program that mostly follows them, for checking lab 75 against pgen2.
import { pgReadGrammar, type PgGrammar } from './pgengrammar';

export function randomPgenInput(seed: number): string {
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 4294967296; };
  const below = (n: number) => Math.floor(random() * n);
  const pick = <T,>(list: readonly T[]) => list[below(list.length)];
  const count = 2 + below(5);
  const names = Array.from({ length: count }, (_, index) => `r${index}`);
  /** Few repeated literals at the start of alternatives, so that many grammars are LL(1). */
  const fresh = ["'if'", "'to'", "'+'", "'-'", "'*'", "'='", "'<='", "','", "';'", "'do'", "'end'", "'not'", "'**'", "'~'", "'in'", "'/'", "':'", "'=='", "'@'", "'as'", "'|'", "'^'", "'%'", "'&'"].sort(() => random() - 0.5);
  const literal = () => (!fresh.length || random() < 0.05 ? pick(["'if'", "'+'", "','"]) : fresh.pop()!);
  const later = (own: number) => names[own + 1 + below(count - own - 1)];
  /** `lead` is set where an alternative begins: there a rule must not come back to itself. */
  const atom = (own: number, depth: number, lead: boolean): string => {
    const roll = random();
    if (roll < 0.3 && own + 1 < count) return later(own);
    if (roll < 0.36 && (!lead || random() < 0.1)) return names[below(count)];
    if (roll < 0.44) return `'(' ${random() < 0.5 ? names[below(count)] : 'NAME'} ')'`;
    if (roll < 0.52) return pick(['NAME', 'NUMBER', 'STRING']);
    if (roll < 0.64 && depth < 2) return `(${rhs(own, depth + 1)})`;
    return literal();
  };
  const item = (own: number, depth: number, lead: boolean): string => {
    const roll = random();
    if (roll < 0.16 && depth < 2 && (!lead || random() < 0.3)) return `[${rhs(own, depth + 1)}]`;
    const text = atom(own, depth, lead);
    const many = !lead && roll < 0.3 ? '*' : roll < 0.4 ? '+' : '';
    return many && text.includes(' ') && text[0] !== '(' ? `(${text})${many}` : text + many;
  };
  const rhs = (own: number, depth: number): string => Array.from({ length: random() < 0.6 ? 1 : 2 + below(2) }, () => Array.from({ length: 1 + below(depth ? 2 : 4) }, (_, at) => item(own, depth, at === 0)).join(' ')).join(' | ');
  const whole = random() < 0.5;
  const rules = names.map((name, index) => `${name}: ${rhs(index, 0)}`);
  if (whole) rules.unshift(`start: ${names[0]} NEWLINE ENDMARKER`);
  const grammar = rules.join('\n');
  return `${grammar}\n%%\n${program(pgReadGrammar(`${grammar}\n`), random)}\n`;
}

/** Walks through the DFAs at random, always leaving at the end if it gets long, and sometimes makes a mistake. */
function program(grammar: PgGrammar, random: () => number): string {
  const words: string[] = [];
  let budget = 60;
  const walk = (name: string, depth: number) => {
    const { dfa } = grammar.rules.find((rule) => rule.name === name)!;
    let at = 0;
    while (budget-- > 0) {
      const { arcs, final } = dfa[at];
      if (final && (!arcs.length || random() < 0.45 || depth > 12)) return;
      const arc = arcs[Math.floor(random() * arcs.length)];
      if (grammar.rules.some((rule) => rule.name === arc.label)) walk(arc.label, depth + 1);
      else if (arc.label[0] === "'") words.push(arc.label.slice(1, -1));
      else if (arc.label === 'NAME') words.push(['a', 'b', 'iff', 'x1'][Math.floor(random() * 4)]);
      else if (arc.label === 'NUMBER') words.push(['1', '2.5', '0x1F', '10'][Math.floor(random() * 4)]);
      else if (arc.label === 'STRING') words.push(["'s'", '"t u"'][Math.floor(random() * 2)]);
      at = arc.to;
    }
  };
  walk(grammar.rules[0].name, 0);
  if (random() < 0.3 && words.length) {
    const at = Math.floor(random() * words.length);
    const roll = random();
    if (roll < 0.35) words.splice(at, 1);
    else if (roll < 0.7) words.splice(at, 0, ['if', 'a', '+', '7'][Math.floor(random() * 4)]);
    else words.length = at + 1;
  }
  // The lexer wants every bracket closed.
  for (let open = words.filter((word) => word === '(').length - words.filter((word) => word === ')').length; open > 0; open--) words.push(')');
  return words.length ? words.join(' ') : 'a';
}
