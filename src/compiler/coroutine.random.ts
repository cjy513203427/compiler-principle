import { seededRandom } from '../testing/random';
import { CO_LIMITS } from './colang';

/**
 * Random programs for the coroutine lab: up to three gen functions that yield inside loops, branches and
 * expressions, take each other as arguments, end early or are abandoned halfway. Every loop has a counter.
 */
export function randomCoSource(seed: number): string {
  const random = seededRandom(seed);
  for (;;) {
    const source = attempt(random);
    if (source.length <= CO_LIMITS.source) return source;
  }
}
function attempt(random: (limit: number) => number): string {
  const pick = <T,>(items: readonly T[]) => items[random(items.length)];
  interface Signature { name: string; params: ('int' | 'gen')[] }
  const made: Signature[] = [];

  /** Writes the body of one function (or the main program) with the variables in scope. */
  function body(ints: string[], gens: string[], inGen: boolean, budget: number): string[] {
    let names = 0;
    const lines: string[] = [];
    const atom = (scope: string[]) => (scope.length && random(4) ? pick(scope) : String(random(12)));
    const expr = (scope: string[], depth: number): string => {
      const roll = random(12);
      if (depth <= 0 || roll < 4) return atom(scope);
      if (roll === 4) return `-${atom(scope)}`;
      if (roll === 5 && inGen) return `(yield ${expr(scope, depth - 1)})`;
      if (roll === 6) return `${atom(scope)} / ${random(9) ? 1 + random(6) : atom(scope)}`;
      if (roll === 7) return `(${expr(scope, depth - 1)}) % ${2 + random(7)}`;
      return `(${expr(scope, depth - 1)} ${pick(['+', '-', '*', '+', '-', '<', '=='])} ${expr(scope, depth - 1)})`;
    };
    // Keep numbers small, or a long chain of products soon leaves the safe integers.
    const small = (scope: string[], depth: number) => (random(3) ? `(${expr(scope, depth)}) % 97` : expr(scope, depth));
    const create = (scopeInts: string[], scopeGens: string[]) => {
      const callee = pick(made.filter((item) => scopeGens.length || !item.params.includes('gen')));
      return `${callee.name}(${callee.params.map((type) => (type === 'int' ? atom(scopeInts) : pick(scopeGens))).join(', ')})`;
    };
    const canCreate = (scopeGens: string[]) => made.some((item) => scopeGens.length || !item.params.includes('gen'));
    const block = (count: number, scopeInts: string[], scopeGens: string[], fixed: string[], indent: string, nesting: number) => {
      let numbers = [...scopeInts];
      let handles = [...scopeGens];
      const writable = () => numbers.filter((name) => !fixed.includes(name));
      for (let index = 0; index < count && lines.length < budget; index++) {
        const roll = names < 9 ? random(14) : 3 + random(8);
        if (roll < 3) {
          const name = `v${names++}`;
          lines.push(`${indent}int ${name} = ${small(numbers, 2)};`);
          numbers = [...numbers, name];
        } else if (roll < 5 && writable().length) lines.push(`${indent}${pick(writable())} = ${small(numbers, 2)};`);
        else if (roll < 8 && inGen) lines.push(`${indent}${random(3) || !writable().length ? '' : `${pick(writable())} = `}yield ${small(numbers, 2)};`);
        else if (roll === 8 && names < 9 && canCreate(handles)) {
          const name = `g${names++}`;
          lines.push(`${indent}gen ${name} = ${create(numbers, handles)};`);
          handles = [...handles, name];
        } else if (roll < 11 && handles.length) {
          const gen = pick(handles);
          if (names < 9 && !random(3)) {
            // Drain it, or give up after a few rounds.
            const counter = `n${names++}`;
            lines.push(`${indent}int ${counter} = 0;`, `${indent}while (next(${gen}) * (${counter} < ${2 + random(5)})) {`);
            lines.push(inGen && random(2) ? `${indent}  yield value(${gen});` : `${indent}  print(value(${gen}));`);
            lines.push(`${indent}  ${counter} = ${counter} + 1;`, `${indent}}`);
            numbers = [...numbers, counter];
            fixed = [...fixed, counter];
            continue;
          }
          const step = random(2) ? `next(${gen})` : `send(${gen}, ${atom(numbers)})`;
          lines.push(`${indent}if (${step}) {`);
          lines.push(random(2) || !writable().length ? `${indent}  print(value(${gen}));` : `${indent}  ${pick(writable())} = value(${gen});`);
          lines.push(`${indent}}`);
        } else if (roll === 11 && nesting < 2) {
          const counter = `n${names++}`;
          lines.push(`${indent}int ${counter} = 0;`, `${indent}while (${counter} < ${1 + random(4)}) {`);
          block(1 + random(4), [...numbers, counter], handles, [...fixed, counter], `${indent}  `, nesting + 1);
          lines.push(`${indent}  ${counter} = ${counter} + 1;`, `${indent}}`);
          numbers = [...numbers, counter];
          fixed = [...fixed, counter];
        } else if (roll === 12 && nesting < 3) {
          lines.push(`${indent}if (${expr(numbers, 1)}) {`);
          block(1 + random(3), numbers, handles, fixed, `${indent}  `, nesting + 1);
          if (random(2)) {
            lines.push(`${indent}} else {`);
            block(1 + random(3), numbers, handles, fixed, `${indent}  `, nesting + 1);
          }
          lines.push(`${indent}}`);
        } else if (inGen && nesting && !random(6)) lines.push(`${indent}return;`);
        else if (numbers.length) lines.push(`${indent}print(${pick(numbers)});`);
      }
    };
    block(4 + random(6), ints, gens, [], '  ', 0);
    return lines;
  }

  const functions: string[] = [];
  for (let index = 0; index < 1 + random(3); index++) {
    const params = Array.from({ length: random(4) }, () => (made.length && !random(4) ? ('gen' as const) : ('int' as const)));
    const names = params.map((_, at) => `p${at}`);
    const lines = body(names.filter((_, at) => params[at] === 'int'), names.filter((_, at) => params[at] === 'gen'), true, 24);
    functions.push([`gen f${index}(${params.map((type, at) => `${type} ${names[at]}`).join(', ')}) {`, ...lines, '  yield 1;', '}'].join('\n'));
    made.push({ name: `f${index}`, params });
  }
  const start = made.find((item) => !item.params.includes('gen'))!;
  const main = [`  gen g = ${start.name}(${start.params.map(() => random(9)).join(', ')});`, ...body([], ['g'], false, 30)];
  return `${functions.join('\n')}\n${main.map((line) => line.slice(2)).join('\n')}\n`;
}
