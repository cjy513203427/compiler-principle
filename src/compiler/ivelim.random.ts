import { seededRandom } from '../testing/random';

/**
 * Random Mini C programs for the induction variable elimination lab's soundness test. Each loop counts with
 * one variable up or down by a constant step against a bound, usually a constant, sometimes one the compiler
 * cannot know; the body multiplies the counter by a factor (negative, zero, one, or large enough to overflow),
 * may read the counter again (print, a sum, a division that can divide by zero), may update it only on some
 * rounds, and may hold an inner loop. The counter is printed after the loop half of the time.
 */
export function randomIvelimProgram(seed: number): string {
  const random = seededRandom(seed);
  const pick = <T,>(list: readonly T[]) => list[random(list.length)];
  const factors = ['2', '3', '-3', '-1', '5', '0', '1', '7', '-2', '1000000000000', '-4503599627370496'];
  let counters = 0;
  const loop = (depth: number): string[] => {
    const name = `i${counters++}`;
    const up = random(2) === 0;
    const step = 1 + random(3);
    const start = up ? random(5) - 2 : 4 + random(6);
    const bound = up ? random(8) : random(5) - 1;
    const relation = up ? pick(['<', '<=', '<', '!=']) : pick(['>', '>=', '>', '!=']);
    const limit = random(6) === 0 ? 'n' : random(8) === 0 ? `${bound} + 6 / (d - 3)` : String(bound);
    const body: string[][] = [];
    const uses = 1 + random(3);
    for (let use = 0; use < uses; use++) {
      const kind = random(9);
      if (kind <= 3) body.push([`s = s + ${name} * ${pick(factors)};`]);
      else if (kind === 4) body.push([`print(${name});`]);
      else if (kind === 5) body.push([`s = s + ${name};`]);
      else if (kind === 6) body.push([`s = s + 12 / (${name} - ${random(4)});`]);
      else if (kind === 7 && depth < 1) body.push(loop(depth + 1));
      else body.push([`print(s);`]);
    }
    const update = `${name} = ${name} ${up ? '+' : '-'} ${step};`;
    // Updating on some rounds only keeps the counter an induction variable: it still moves by one fixed step.
    const statement = random(6) === 0 ? [`if (s < ${random(30)}) {`, `  ${update}`, '} else {', '  s = s - 1;', '}'] : [update];
    // The update first: the products in the body then see the counter after its step.
    if (random(4) === 0) body.unshift(statement);
    else body.push(statement);
    return [`${name} = ${start};`, `while (${name} ${relation} ${limit}) {`, ...body.flat().map((line) => `  ${line}`), '}', ...(random(2) ? [`print(${name});`] : [])];
  };
  const body = Array.from({ length: 1 + random(2) }, () => loop(0)).flat();
  return [
    `int n = ${random(6)};`,
    `int d = ${pick(['3', '4', '3'])};`,
    'int s = 0;',
    ...Array.from({ length: counters }, (_, index) => `int i${index} = 0;`),
    ...body,
    'print(s);',
  ].join('\n');
}
