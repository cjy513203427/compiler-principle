import { seededRandom } from '../testing/random';
import { PREC_LIMITS, parsePrecSpec, type PrecSpec } from './precedence';

/**
 * Random operator tables with random expressions for the tests. The expression follows
 * e → atom | ( e ) | prefix e | e postfix | e op e, so most inputs can be read in several ways; now and then one
 * token is dropped, doubled or swapped, which usually makes a syntax error.
 */
export function randomPrecSource(seed: number): string {
  const random = seededRandom(seed);
  const names = ['+', '-', '*', '/', '**', '<', '==', '&', '|', '&&', '=', '%', 'and', 'or', 'not', '~', '!', '?'];
  const free = { before: [...names], after: [...names] };
  const take = (place: 'before' | 'after') => free[place].splice(random(free[place].length), 1)[0];
  const levels: string[] = [];
  const operators: { infix: string[]; prefix: string[]; postfix: string[] } = { infix: [], prefix: [], postfix: [] };
  const count = 1 + random(6);
  for (let k = 0; k < count; k++) {
    const kind = k === 0 ? random(3) : random(5);
    const fixity = (['left', 'right', 'nonassoc', 'prefix', 'postfix'] as const)[kind];
    const own = Array.from({ length: 1 + random(2) }, () => take(fixity === 'prefix' ? 'before' : 'after'));
    levels.push([fixity, ...own].join(' '));
    operators[fixity === 'prefix' || fixity === 'postfix' ? fixity : 'infix'].push(...own);
  }
  for (let k = levels.length - 1; k > 0; k--) {
    const other = random(k + 1);
    [levels[k], levels[other]] = [levels[other], levels[k]];
  }
  const pick = (list: string[]) => list[random(list.length)];
  const expression = (budget: number): string[] => {
    const kind = random(10);
    if (budget <= 1 || kind === 0) return [random(3) ? String(random(9)) : pick(['a', 'b', 'c'])];
    if (kind === 1) return ['(', ...expression(budget - 1), ')'];
    if (kind === 2 && operators.prefix.length) return [pick(operators.prefix), ...expression(budget - 1)];
    if (kind === 3 && operators.postfix.length) return [...expression(budget - 1), pick(operators.postfix)];
    const left = 1 + random(budget - 1);
    return [...expression(left), pick(operators.infix), ...expression(budget - left)];
  };
  const tokens = expression(1 + random(8)).slice(0, PREC_LIMITS.tokens - 1);
  if (random(5) === 0) {
    const at = random(tokens.length);
    const edit = random(3);
    if (edit === 0 && tokens.length > 1) tokens.splice(at, 1);
    else if (edit === 1) tokens.splice(at, 0, tokens[at]);
    else tokens[at] = pick(['(', ')', '7', ...operators.infix]);
  }
  return `${levels.join('\n')}\n%%\n${tokens.join(' ')}`;
}
export const randomPrecSpec = (seed: number): PrecSpec => parsePrecSpec(randomPrecSource(seed));
