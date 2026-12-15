// Seeded random programs of lab 48's dialect, used by burs.test.ts to compare every version with the
// reference run and the two ways of labeling with each other: sums, products with special constants,
// nested subscripts that mostly stay inside their arrays, copies, and now and then changed settings.

export function randomTreeProgram(seed: number): string {
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
  const below = (n: number) => Math.floor(random() * n);
  const chance = (p: number) => random() < p;
  const pick = <R>(list: readonly R[]): R => list[below(list.length)];

  const lines: string[] = [];
  if (chance(0.15)) lines.push(`without ${pick(['lea', 'shl', 'neg', 'mla', 'mls', 'rsb', 'mvn'])};`);
  if (chance(0.2)) lines.push(`cost ${pick(['imul', 'mul', 'mla', 'lea', 'add', 'mov', 'memory'])} ${1 + below(6)};`);
  // Elements of `s` are valid subscripts of every array, so `a[s[i]]` stays inside.
  const length = 4 + below(3);
  lines.push(`int a[${length}] = {${Array.from({ length }, () => below(90) - 20).join(', ')}};`);
  const nested = chance(0.4);
  if (nested) lines.push(`int s[${length}] = {${Array.from({ length }, () => below(4)).join(', ')}};`);
  // Counters only ever hold small numbers; the other variables hold anything.
  const counters = ['i', 'j'].slice(0, 1 + below(2));
  const held: Record<string, number> = {};
  for (const name of counters) lines.push(`int ${name} = ${(held[name] = below(length))};`);
  const values = ['x', 'y', 'z', 't1'].slice(0, 2 + below(3));
  for (const name of values) lines.push(`int ${name} = ${chance(0.2) ? -below(400) : chance(0.15) ? 70_000 + below(9) : below(60)};`);

  const constant = () => pick([0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 16, 17, 31, 100, 255, 256, 300, 4095, 4096, 65535, 65536, 70_000, 2147483647]);
  function subscript(): string {
    const name = pick(counters);
    const up = length - 1 - held[name];
    if (chance(0.03)) return `${name} + ${length}`;
    if (nested && chance(0.2)) return `s[${name}]`;
    if (chance(0.25)) return String(below(length));
    if (up && chance(0.35)) return `${name} + ${1 + below(up)}`;
    if (held[name] * 2 < length && chance(0.2)) return `${name} * 2`;
    return name;
  }
  function expression(depth: number): string {
    if (!depth || chance(0.15)) return chance(0.25) ? String(constant()) : chance(0.4) ? `a[${subscript()}]` : pick([...values, ...counters]);
    if (chance(0.06)) return `-(${expression(depth - 1)})`;
    const operator = pick(['+', '+', '+', '-', '-', '*', '*']);
    if (operator === '*' && chance(0.6)) return `(${expression(depth - 1)}) * ${constant()}`;
    const right = expression(depth - 1);
    return `${operator === '*' ? `(${expression(depth - 1)})` : expression(depth - 1)} ${operator} ${/^[\w[\]]+$/.test(right) ? right : `(${right})`}`;
  }
  const room = 15 - counters.length - values.length;
  for (let count = 3 + below(room - 2); count > 0; count--) {
    const roll = random();
    if (roll < 0.12) {
      const name = pick(counters);
      lines.push(`${name} = ${(held[name] = below(length))};`);
    } else if (roll < 0.2) lines.push(`${pick(values)} = ${pick(values)};`);
    else if (roll < 0.5) lines.push(`${pick(values)} = ${expression(1 + below(3))};`);
    else if (roll < 0.72) lines.push(`a[${subscript()}] = ${expression(below(3))};`);
    else lines.push(`print(${expression(below(3))});`);
  }
  lines.push(`print(${pick(values)});`);
  return lines.join('\n');
}
