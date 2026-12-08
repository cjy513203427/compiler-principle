/**
 * Seeded draws for the randomized tests, so a failing program can be reproduced from its seed.
 *
 * A linear congruential generator modulo 2^32 repeats its low bits quickly (bit k has period 2^(k+1), so the
 * lowest one just alternates), which made `state % n` cycle through the same few values for even n. Draws
 * therefore scale the whole state, which takes them from the top bits. Math.imul keeps the product exact; the
 * plain-float `seed * 1103515245 + 12345` the tests used before passes 2^53 and drops its low bits, after which
 * `seed % 2` came out 0 in about 99.6% of draws.
 */
export function seededRandom(seed: number): (n: number) => number {
  let state = seed >>> 0;
  return (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  };
}
