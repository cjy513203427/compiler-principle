// Seeded random threaded programs with synchronized blocks for lab 50, used by locks.test.ts. Main
// sets up two globals and two locals, starts up to three workers with a mix of shared and fresh
// objects, and then works too. Workers and main call two helpers (h1 may call h0, nothing recurses)
// that lock their parameters, their own objects, globals and fields; blocks nest, sit next to each
// other, return from inside, store objects into globals and fields (so they escape) and do
// read-modify-write updates that lose increments when a needed lock is missing. Objects are linked
// only through `next`, and `.next` is only locked or read where it was set first.

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Programs over the 2000-character limit of the object dialect are drawn again from the same stream. */
export function randomLockProgram(seed: number): string {
  const random = mulberry32(seed * 6271 + 17);
  for (;;) {
    const text = draw(random);
    if (text.length <= 2000) return text;
  }
}

function draw(random: () => number): string {
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
  const chance = (p: number) => random() < p;

  /** Statements over the reference variables `refs` (never null) and the int variable `n`. */
  const body = (refs: string[], callees: string[], depth: number, inLoop: boolean): string[] => {
    const lines: string[] = [];
    const count = 1 + Math.floor(random() * (depth ? 2 : 3));
    for (let k = 0; k < count; k++) lines.push(...statement(refs, callees, depth, inLoop));
    return lines;
  };
  const lockTarget = (refs: string[]) => {
    const roll = random();
    if (roll < 0.55) return pick(refs);
    if (roll < 0.7) return pick(['g0', 'g1']);
    if (roll < 0.8) return `${pick(refs)}.next`;
    if (roll < 0.9) return 'new Obj(0, null)';
    return pick(refs);
  };
  const statement = (refs: string[], callees: string[], depth: number, inLoop: boolean): string[] => {
    const x = pick(refs);
    const y = pick(refs);
    switch (Math.floor(random() * 13)) {
      case 0:
      case 1:
      case 2: {
        if (depth >= 3) return [`${x}.v = ${x}.v + 1;`];
        if (chance(0.1) && refs.length > 1 && x !== y) return [`synchronized (${x}) {`, `  ${x}.v = ${x}.v + 1;`, `  synchronized (${y}) {`, `    ${y}.v = ${y}.v + ${x}.v;`, '  }', '}'];
        const target = lockTarget(refs);
        // Make sure a locked field is not null: give it an object first.
        const setup = target.endsWith('.next') ? [`${target} = new Obj(${Math.floor(random() * 9)}, null);`] : [];
        const inner = body(refs, callees, depth + 1, inLoop);
        if (chance(0.2)) inner.push(`if (n > ${5 + Math.floor(random() * 30)}) {`, '  return n;', '}');
        const block = [`synchronized (${target}) {`, ...inner.map((line) => `  ${line}`), '}'];
        // Sometimes a second block on the same variable right after the first one.
        if (chance(0.3) && refs.includes(target)) block.push(`synchronized (${target}) {`, ...body(refs, callees, depth + 1, inLoop).map((line) => `  ${line}`), '}');
        return [...setup, ...block];
      }
      case 3:
      case 4:
        return [`${x}.v = ${x}.v + ${1 + Math.floor(random() * 3)};`];
      case 5:
        return [`n = n + ${x}.v;`];
      case 6:
        return chance(0.5) ? [`${x}.next = ${y};`] : [`${x}.next = new Obj(${Math.floor(random() * 9)}, null);`];
      case 7:
        return chance(0.4) ? [`${pick(['g0', 'g1'])} = ${x};`] : [`n = n + ${pick(['g0', 'g1'])}.v;`];
      case 8:
      case 9:
        return callees.length ? [`n = n + ${pick(callees)}(${x}, ${y}, n);`] : [`n = n + 1;`];
      case 10:
        return [`print(${x}.v);`];
      case 11:
        return depth || inLoop ? [`n = n - ${x}.v;`] : [`${x} = new Obj(${Math.floor(random() * 9)}, null);`];
      default:
        return [`n = n * 2 - ${x}.v;`];
    }
  };
  const indent = (lines: string[], by = '  ') => lines.map((line) => `${by}${line}`);
  const loop = (refs: string[], callees: string[], rounds: number) => [
    'int i = 0;',
    `while (i < ${rounds}) {`,
    ...indent(body(refs, callees, 0, true)),
    '  i = i + 1;',
    '}',
  ];

  const functions: string[] = [];
  // Helpers: h0 calls nothing, h1 may call h0.
  functions.push(['int h0(Obj p, Obj q, int n) {', ...indent(body(['p', 'q'], [], 0, false)), '  return n;', '}'].join('\n'));
  functions.push(['int h1(Obj p, Obj q, int n) {', ...indent(body(['p', 'q'], chance(0.7) ? ['h0'] : [], 0, false)), '  return n;', '}'].join('\n'));
  const workers = 1 + Math.floor(random() * 3);
  for (let k = 0; k < workers; k++)
    functions.push(
      [
        `int w${k}(Obj p, Obj q) {`,
        '  int n = 0;',
        `  Obj mine = new Obj(${10 + k}, null);`,
        ...indent(loop(['p', 'q', 'mine'], ['h0', 'h1'], 1 + Math.floor(random() * 4))),
        '  print(n);',
        '  return n;',
        '}',
      ].join('\n'),
    );
  const argument = () => pick(['g0', 'g1', 'a', 'b', 'new Obj(7, null)', 'new Obj(8, null)']);
  const spawns = Array.from({ length: workers }, (_, k) => [`  spawn w${k}(${argument()}, ${argument()});`, ...indent(statement(['a', 'b'], ['h0', 'h1'], 1, false))].join('\n'));
  return [
    `// threads quantum=${pick([1, 2, 3, 4, 5, 7, 9, 13])}`,
    'class Obj {\n  int v;\n  Obj next;\n}',
    'Obj g0 = null;',
    'Obj g1 = null;',
    ...functions,
    'int main() {',
    '  g0 = new Obj(1, null);',
    '  g1 = new Obj(2, null);',
    '  Obj a = new Obj(3, null);',
    '  Obj b = new Obj(4, null);',
    '  int n = 0;',
    ...indent(body(['a', 'b'], ['h0', 'h1'], 1, false)),
    ...spawns,
    ...indent(loop(['a', 'b'], ['h0', 'h1'], 1 + Math.floor(random() * 4))),
    '  print(n + a.v + b.v);',
    '  return 0;',
    '}',
  ].join('\n');
}
