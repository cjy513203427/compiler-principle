// Seeded random programs of lab 46's class dialect, used by devirt.test.ts to compare every version with
// the reference run: a class tree with overriding, final and private methods, calls through `this`,
// fields and parameters, some recursion, and a main loop that picks receivers by turns.

export function randomClassProgram(seed: number): string {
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

  interface Cls {
    name: string;
    base?: Cls;
    /** Int fields, inherited ones included. */
    ints: string[];
    peer: boolean;
    /** Methods written here → whether they are final. */
    own: Map<number, boolean>;
    /** Name of its private method, if any. */
    secret?: string;
  }
  const methods = 2 + below(3);
  const count = 2 + below(4);
  const classes: Cls[] = [];
  const isFinal = (cls: Cls | undefined, method: number) => {
    for (let at = cls; at; at = at.base) if (at.own.has(method)) return at.own.get(method)!;
    return false;
  };
  for (let i = 0; i < count; i++) {
    const base = i ? pick(classes) : undefined;
    const ints = [...(base?.ints ?? [])];
    for (let k = below(3); k > 0 && ints.length < 4; k--) ints.push(`f${i}${k}`);
    classes.push({ name: `C${i}`, base, ints, peer: base ? base.peer : chance(0.6), own: new Map(), secret: chance(0.3) ? `p${i}` : undefined });
  }
  const text = classes.map((cls, i) => {
    const fields = cls.ints.filter((name) => !cls.base?.ints.includes(name)).map((name) => `int ${name};`);
    if (!i && cls.peer) fields.unshift('C0 peer;');
    const bodies: string[] = [];
    for (let m = 0; m < methods; m++) {
      // The root has every method, so any receiver can be asked for any of them.
      if (cls.base && (isFinal(cls.base, m) || chance(0.5))) continue;
      const final = chance(0.12);
      cls.own.set(m, final);
      const value = (depth = 0): string => {
        const roll = below(10);
        if (roll < 3) return 'a';
        if (roll < 5 && cls.ints.length) return chance(0.3) ? `this.${pick(cls.ints)}` : pick(cls.ints);
        if (roll < 6) return String(below(9));
        if (roll < 8 && m > 0 && depth < 2) {
          const callee = below(m);
          const on = cls.peer && chance(0.35) ? 'peer.' : chance(0.3) ? 'this.' : '';
          return `${on}m${callee}(${value(depth + 1)})`;
        }
        if (depth > 1) return '1';
        if (cls.secret && chance(0.3)) return `${cls.secret}(${value(depth + 1)})`;
        return chance(0.1) ? `-a` : `(${value(depth + 1)} ${pick(['+', '+', '-', '*', '/'])} ${chance(0.5) ? value(depth + 1) : String(1 + below(3))})`;
      };
      const lines: string[] = [];
      if (chance(0.25)) lines.push(`a = a + ${1 + below(3)};`);
      if (chance(0.3) && cls.ints.length) lines.push(`${pick(cls.ints)} = ${value(1)};`);
      if (chance(0.25)) lines.push(`int t${m} = ${value()};`, `a = a - t${m};`);
      if (chance(0.15)) lines.push(`int k${m} = 0;`, `while (k${m} < 3) { k${m} = k${m} + 1; a = a + ${value(1)}; }`);
      if (chance(0.35)) lines.push(chance(0.5) ? `if (a > ${below(20)}) { return ${value()}; }` : `if (a < ${below(20)}) { return ${value()}; } else { a = 0; }`);
      if (chance(0.15)) lines.push(`if (a > 3) { return m${m}(a / 3); }`);
      lines.push(`return ${value()};`);
      bodies.push(`${final ? 'final ' : ''}int m${m}(int a) { ${lines.join(' ')} }`);
    }
    if (cls.secret) bodies.push(`private int ${cls.secret}(int a) { return a + ${cls.ints.length ? pick(cls.ints) : below(5)}; }`);
    return `class ${cls.name}${cls.base ? ` extends ${cls.base.name}` : ''} { ${[...fields, ...bodies].join('\n  ')} }`;
  });
  const make = (cls: Cls, peer: string) => `new ${cls.name}(${[...(cls.peer ? [peer] : []), ...cls.ints.map(() => String(below(6)))].join(', ')})`;
  const objects = 2 + below(3);
  const lines: string[] = [];
  for (let i = 0; i < objects; i++) lines.push(`C0 o${i} = ${make(pick(classes), i && chance(0.9) ? `o${below(i)}` : 'null')};`);
  lines.push('int sum = 0;', 'int i = 0;', `while (i < ${10 + below(30)}) {`, '  C0 s = o0;');
  for (let i = 1; i < objects; i++) lines.push(chance(0.6) ? `  if (i / ${2 + below(3)} * ${2 + below(3)} == i) { s = o${i}; }` : `  if (i > ${below(30)}) { s = o${i}; }`);
  if (chance(0.1)) lines.push(`  if (i == ${20 + below(15)}) { s = null; }`);
  for (let k = 1 + below(2); k > 0; k--) lines.push(`  sum = sum - sum / 8 + ${pick(['s', 's', 'o0', 'o1'])}.m${below(methods)}(i);`);
  const helper = chance(0.3) && `int use(C0 o, int a) { return o.m${below(methods)}(a) - o.m${below(methods)}(1); }\n`;
  if (helper) lines.push('  sum = sum + use(s, i);');
  if (chance(0.3)) lines.push(`  int once = ${pick(['s', 'o0'])}.m${below(methods)}(sum);`, '  print(once);');
  lines.push('  i = i + 1;', '}', 'print(sum);', 'return 0;');
  const config = `// inline hot=${1 + below(20)} kinds=${1 + below(4)} size=${below(31)}`;
  return `${config}\n${text.join('\n')}\n${helper || ''}int main() {\n  ${lines.join('\n  ')}\n}`;
}
