// Seeded random mutators for lab 35, used by gengc.test.ts. Each program keeps a few objects in
// globals and locals, allocates in a loop and keeps moving references between objects: it loads
// field values into temporaries, stores them into other objects and cuts the old paths, which is what
// a collector has to survive while it marks or collects only the young generation.
// Holders (g*, h*) are never null and are the only variables dereferenced; temporaries (t*) may be.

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

export function randomMutator(seed: number): string {
  const random = mulberry32(seed * 7919 + 17);
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
  const globals = ['g0', 'g1', 'g2'];
  const locals = ['h0'];
  const holders = [...globals, ...locals];
  const temps = ['t0', 't1'];
  const field = () => pick(['a', 'b']);
  const two = () => {
    const x = pick(holders);
    return [x, pick(holders.filter((name) => name !== x))];
  };
  let fresh = 0;
  const statement = (): string => {
    switch (Math.floor(random() * 14)) {
      case 0:
        return `${pick(holders)} = new Node(i, null, null);`;
      case 1:
      case 2:
        // A child only a field points to: an old holder now points into the young generation,
        // and during marking the child stays white until its holder is scanned.
        return `${pick(holders)}.${field()} = new Node(i, null, null);`;
      case 3:
      case 4: {
        // Move a reference from one object to another and cut the old path: the pattern that
        // loses an object when a black object receives it without a barrier.
        const [x, y] = two();
        const t = pick(temps);
        const from = field();
        return `${t} = ${x}.${from}; ${y}.${field()} = ${t}; ${x}.${from} = null;${random() < 0.85 ? ` ${t} = null;` : ''}`;
      }
      case 5:
        return `${pick(temps)} = ${pick(holders)}.${field()};`;
      case 6:
        return `${pick(holders)}.${field()} = ${pick(temps)};`;
      case 7:
        return `${pick(holders)}.${field()} = null;`;
      case 8:
        return `${pick(temps)} = null;`;
      case 9:
        return `sum = sum + ${pick(holders)}.v;`;
      case 10:
        return `sum = sum + touch(${pick(holders)});`;
      case 11: {
        const [x, y] = two();
        return `${x}.${field()} = ${y};`;
      }
      default:
        return `Node x${fresh++} = new Node(i, ${pick(temps)}, null);`;
    }
  };
  const config = `// heap young=${pick([128, 192, 256])} old=${pick([256, 384, 512])} age=${pick([1, 2, 3])} step=${pick([1, 1, 2])}`;
  const body = Array.from({ length: 4 + Math.floor(random() * 6) }, () => `    ${statement()}`);
  return [
    config,
    'class Node {\n  int v;\n  Node a;\n  Node b;\n}',
    ...globals.map((name) => `Node ${name} = null;`),
    'int touch(Node n) {\n  Node m = n.a;\n  n.a = n.b;\n  n.b = m;\n  return n.v;\n}',
    'int main() {',
    ...globals.map((name, index) => `  ${name} = new Node(${index + 1}, null, null);`),
    ...locals.map((name, index) => `  Node ${name} = new Node(${index + 10}, ${globals[index]}, null);`),
    ...temps.map((name) => `  Node ${name} = null;`),
    '  int i = 0;',
    '  int sum = 0;',
    `  while (i < ${30 + Math.floor(random() * 40)}) {`,
    ...body,
    '    i = i + 1;',
    '  }',
    `  print(sum + ${holders.map((name) => `${name}.v`).join(' + ')});`,
    '  return 0;',
    '}',
  ].join('\n');
}
