import { seededRandom } from '../testing/random';

/**
 * Random Mini C programs for the reassociation lab: long sums and products over a few names, so pairs and
 * common factors turn up often; values next to ±(2^53 − 1), so many orders do overflow; nested loops, some
 * without a single round; divisions, prints and assignments between the chains.
 */
export function randomReassocProgram(seed: number): string {
  const random = seededRandom(seed);
  const pick = <T,>(list: readonly T[]) => list[random(list.length)];
  const names = ['a', 'b', 'c', 'd'];
  const large = random(2) === 0;
  const loops: string[] = [];
  let counters = 0;
  const atom = () => (random(4) === 0 ? String(random(6)) : loops.length && random(3) === 0 ? pick(loops) : pick(names));
  const product = (): string => {
    const factors = Array.from({ length: 1 + random(3) }, atom);
    return factors.length > 2 && random(2) ? `${factors[0]} * (${factors.slice(1).join(' * ')})` : factors.join(' * ');
  };
  const sum = (depth = 0): string => {
    let text = random(8) === 0 ? `-${pick(names)}` : product();
    for (let count = 1 + random(4); count > 0; count--) {
      const next = depth < 1 && random(5) === 0 ? `(${sum(depth + 1)})` : random(12) === 0 ? `${pick(names)} / ${pick([...names, '2', '3'])}` : product();
      text += ` ${pick(['+', '+', '-'])} ${next}`;
    }
    return text;
  };
  const statement = (depth: number): string[] => {
    const kind = random(depth > 1 ? 6 : 9);
    if (kind <= 1) return [`${pick(['x', 'y'])} = ${sum()};`];
    if (kind === 2) return [`print(${sum()});`];
    if (kind === 3) return [`x = x + ${sum()};`];
    if (kind === 4) return [`${pick(names)} = ${pick([pick(names), atom(), `${pick(names)} + 1`])};`];
    if (kind === 5) return [`y = ${product()};`];
    if (kind === 6) return [`if (${sum()} ${pick(['<', '==', '>='])} ${atom()}) {`, ...statement(depth + 1), ...(random(2) ? ['} else {', ...statement(depth + 1)] : []), '}'];
    const counter = `i${counters++}`;
    const bound = !large && random(4) === 0 ? `${pick(names)} - ${pick(names)} + ${random(4)}` : String(random(4));
    loops.push(counter);
    const body = [...statement(depth + 1), ...(random(2) ? statement(depth + 1) : [])];
    loops.pop();
    return [`${counter} = 0;`, `while (${counter} < ${bound}) {`, ...body, `  ${counter} = ${counter} + 1;`, '}'];
  };
  const body = Array.from({ length: 2 + random(4) }, () => statement(0)).flat();
  const small = ['0', '1', '2', '3', '7', '-4', '6'];
  const extreme = random(names.length);
  const value = (index: number) => pick(large && index === extreme ? ['9007199254740985', '-9007199254740985', '3000000000000000', '94906265'] : small);
  return [
    ...names.map((name, index) => `int ${name} = ${value(index)};`),
    'int x = 0;',
    'int y = 1;',
    ...Array.from({ length: counters }, (_, index) => `int i${index} = 0;`),
    ...body,
    'print(x);',
    'print(y);',
  ].join('\n');
}
