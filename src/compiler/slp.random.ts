/**
 * Random straight-line array programs for the SLP vectorizer's soundness test. Most statements come in
 * groups that store to adjacent elements with a shared shape, so that trees get built; the shapes are
 * perturbed lane by lane (swapped operands, another operator, an element that is not adjacent, a
 * constant, a scalar computed earlier) and other statements write the arrays the groups read, so that
 * memory dependences block some bundles and some values are needed outside their tree.
 */

function rng(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

export function randomSlpProgram(seed: number): string {
  const random = rng(seed * 2654435761);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const chance = (p: number) => random() < p;
  const int = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
  const width = pick([2, 4, 4, 8]);
  const names = ['a', 'b', 'c', 'd'].slice(0, int(2, 4));
  const length = 16;
  const lines = [`// simd width=${width}`];
  for (const name of names) lines.push(`int ${name}[${length}] = ${pick(['i', 'i + 1', '2 * i', 'i * i % 7', '10 - i', '3 * i + 1'])};`);
  const temps: string[] = [];
  let statements = 0;
  const budget = 34;
  const element = (array: string, index: number) => `${array}[${Math.max(0, Math.min(length - 1, index))}]`;
  const anyElement = () => element(pick(names), int(0, length - 1));
  const constant = () => (chance(0.15) ? String(-int(1, 9)) : String(int(1, 9)));
  const ops = ['+', '-', '*'] as const;
  const emit = (line: string) => {
    lines.push(line);
    statements++;
  };

  const group = () => {
    const target = pick(names);
    const start = int(0, 8);
    const count = int(2, width + 2);
    const shape = int(0, 4);
    const [x, y] = [pick(names), pick(names)];
    const [xs, ys] = [int(0, 8), int(0, 8)];
    const [op, op2] = [pick(ops), pick(ops)];
    const c = constant();
    const useTemps = chance(0.3) && temps.length + count <= 14;
    const mine: string[] = [];
    for (let k = 0; k < count && statements < budget - 1; k++) {
      const lx = chance(0.1) ? anyElement() : temps.length && chance(0.06) ? pick(temps) : element(x, xs + k);
      const ly = chance(0.1) ? constant() : chance(0.06) ? anyElement() : element(y, ys + k);
      const lop = chance(0.1) ? pick(ops) : op;
      const [l, r] = chance(0.25) ? [ly, lx] : [lx, ly];
      const expr =
        shape === 0 ? `${l} ${lop} ${r}`
        : shape === 1 ? `${lx} ${lop} ${chance(0.2) ? constant() : c}`
        : shape === 2 ? `(${l} ${lop} ${r}) ${op2} ${chance(0.15) ? anyElement() : element(x, xs + k + 1)}`
        : shape === 3 ? lx
        : `${l} ${lop} ${r} ${op2} ${c}`;
      if (useTemps) {
        const temp = `t${temps.length}`;
        temps.push(temp);
        emit(`int ${temp} = ${expr};`);
        mine.push(temp);
      } else mine.push(expr);
    }
    const order = mine.map((_, k) => k);
    if (chance(0.25)) order.reverse();
    for (const k of order) {
      if (statements >= budget) break;
      emit(`${element(target, start + k)} = ${useTemps && chance(0.8) ? `${mine[k]} ${pick(['+', '*'])} ${c}` : mine[k]};`);
      if (chance(0.15) && statements < budget) {
        // Something in between: write an element a group may read, or print one.
        emit(chance(0.6) ? `${anyElement()} = ${anyElement()} ${pick(ops)} ${int(1, 9)};` : `print(${anyElement()});`);
      }
    }
    if (useTemps && chance(0.5) && statements < budget) emit(`print(${pick(mine)});`);
  };

  const groups = int(1, 4);
  for (let g = 0; g < groups && statements < budget - 2; g++) group();
  if (statements < budget) emit(`print(${anyElement()} + ${anyElement()});`);
  return lines.join('\n');
}
