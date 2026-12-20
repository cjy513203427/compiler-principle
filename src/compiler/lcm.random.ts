import { seededRandom } from '../testing/random';

/**
 * Random Mini C programs for the code motion lab's soundness test. A "hot" expression is drawn half of the
 * time so the same computation shows up on several paths; assignments to the operands kill it on some of
 * them; prints and other computations that may fail (division by zero, overflow past 2^53 - 1) stand in the
 * way of moving one; divisions sit behind `d != 0` tests; loops run a few rounds, sometimes none.
 */
export function randomLcmProgram(seed: number): string {
  const random = seededRandom(seed);
  const pick = <T,>(list: readonly T[]) => list[random(list.length)];
  const names = ['a', 'b', 'c', 'd'];
  const ints = ['a + b', 'b * c', 'a - d', 'c / d', 'b + 1', 'a * 2', 'd * d', 'c * a', 'a + b * c'];
  const bools = ['a < b', 'c != d', 'b <= c', 'a < b', 'd < 3'];
  const hot = pick(ints), hotBool = pick(bools);
  const int = () => (random(2) ? hot : pick(ints));
  const bool = () => (random(2) ? hotBool : pick(bools));
  let counters = 0;
  const statement = (depth: number): string[] => {
    const kind = random(depth > 1 ? 6 : 10);
    if (kind <= 1) return [`${pick(['x', 'y', 'x'])} = ${int()};`];
    if (kind === 2) return [`${pick(names)} = ${random(2) ? pick(names) : int()};`];
    if (kind === 3) return [`print(${int()});`];
    if (kind === 4) return [`p = ${bool()};`];
    if (kind === 5) return [`x = x + ${pick(names)};`];
    if (kind === 6) return ['if (d != 0) {', `  y = ${pick(['c / d', 'a / d', hot])};`, '}'];
    if (kind <= 8) {
      const body = [...statement(depth + 1), ...(random(2) ? statement(depth + 1) : [])];
      const other = random(3) ? statement(depth + 1) : [];
      return [`if (${random(3) ? bool() : 'p'}) {`, ...body, ...(other.length ? ['} else {', ...other] : []), '}'];
    }
    const counter = `i${counters++}`;
    return [`${counter} = 0;`, `while (${counter} < ${random(4)}) {`, ...statement(depth + 1), ...(random(2) ? statement(depth + 1) : []), `  ${counter} = ${counter} + 1;`, '}'];
  };
  const body = Array.from({ length: 3 + random(3) }, () => statement(0)).flat();
  const value = () => pick(['0', '1', '2', '3', '7', '-4', '3000000000000000']);
  return [
    ...names.map((name) => `int ${name} = ${value()};`),
    'int x = 0;',
    'int y = 0;',
    'bool p = false;',
    ...Array.from({ length: counters }, (_, index) => `int i${index} = 0;`),
    ...body,
    `print(${int()} + x + y);`,
  ].join('\n');
}
