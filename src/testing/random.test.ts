import { describe, expect, it } from 'vitest';
import { seededRandom } from './random';

describe('seededRandom', () => {
  it('repeats the same draws for the same seed', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    expect(Array.from({ length: 20 }, () => a(1000))).toEqual(Array.from({ length: 20 }, () => b(1000)));
  });

  it('spreads small even ranges evenly instead of cycling through them', () => {
    for (const n of [2, 4, 8]) {
      const random = seededRandom(20261208);
      const draws = Array.from({ length: 4000 }, () => random(n));
      const counts = Array.from({ length: n }, (_, value) => draws.filter((draw) => draw === value).length);
      for (const count of counts) expect(Math.abs(count - 4000 / n), `n = ${n}`).toBeLessThan(4000 / n / 5);
      // The low bits of the raw state would repeat with period n; the draws must not.
      expect(draws.slice(n, 2 * n + 40)).not.toEqual(draws.slice(0, n + 40));
    }
  });

  it('stays in range', () => {
    const random = seededRandom(0);
    for (let i = 0; i < 1000; i++) {
      const value = random(7);
      expect(Number.isInteger(value) && value >= 0 && value < 7).toBe(true);
    }
  });
});
