// Seeded random threaded mutators for lab 49, used by concurrent.test.ts. Main fills two globals,
// starts up to three workers and then mutates too; every thread keeps moving references between the
// heap and its own stack while the collector marks: it loads a field into a temporary and cuts the
// heap path (hiding the object on its stack), stores a temporary into another object and drops it
// (hiding the object in the heap), and hands objects to the threads it starts.
// Holders (g*, h) are never null and are the only variables dereferenced; temporaries (t*) may be.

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

export function randomThreads(seed: number): string {
  const random = mulberry32(seed * 7919 + 29);
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
  const globals = ['g0', 'g1'];
  const holders = [...globals, 'h'];
  const temps = ['t0', 't1'];
  const field = () => pick(['a', 'b']);
  const two = () => {
    const x = pick(holders);
    return [x, pick(holders.filter((name) => name !== x))];
  };
  const statement = (): string => {
    switch (Math.floor(random() * 14)) {
      case 0:
        return `${pick(holders)} = new Node(i, null, null);`;
      case 1:
        return `${pick(holders)}.${field()} = new Node(i, null, null);`;
      case 2:
      case 3: {
        // Hide an object on the stack: the only reference moves from the heap to a temporary.
        const x = pick(holders);
        const f = field();
        const t = pick(temps);
        return `${t} = ${x}.${f}; ${x}.${f} = null;`;
      }
      case 4:
      case 5: {
        // Hide an object in the heap: a temporary goes into an object and the stack drops it.
        const t = pick(temps);
        return `${pick(holders)}.${field()} = ${t};${random() < 0.7 ? ` ${t} = null;` : ''}`;
      }
      case 6: {
        const [x, y] = two();
        const t = pick(temps);
        const from = field();
        return `${t} = ${x}.${from}; ${y}.${field()} = ${t}; ${x}.${from} = null;${random() < 0.8 ? ` ${t} = null;` : ''}`;
      }
      case 7:
        return `${pick(holders)}.${field()} = null;`;
      case 8:
        return `${pick(temps)} = null;`;
      case 9:
        return `sum = sum + ${pick(holders)}.v;`;
      case 10:
        return `${pick(temps)} = ${pick(holders)};`;
      case 11: {
        const [x, y] = two();
        return `${x}.${field()} = ${y};`;
      }
      default: {
        const t = pick(temps);
        return `${t} = new Node(i, ${pick(temps)}, null);`;
      }
    }
  };
  const loop = (rounds: number, declare = true) => [
    ...(declare ? ['  int i = 0;'] : []),
    `  while (i < ${rounds}) {`,
    ...Array.from({ length: 3 + Math.floor(random() * 5) }, () => `    ${statement()}`),
    '    i = i + 1;',
    '  }',
  ];
  const workers = 1 + Math.floor(random() * 3);
  const functions: string[] = [];
  for (let k = 0; k < workers; k++)
    functions.push(
      [`int w${k}(Node h, Node t0) {`, '  Node t1 = null;', '  int sum = 0;', ...loop(2 + Math.floor(random() * 6)), '  print(sum);', '  return sum;', '}'].join('\n'),
    );
  const spawns = Array.from({ length: workers }, (_, k) => {
    const holder = random() < 0.5 ? pick(globals) : `new Node(${20 + k}, null, null)`;
    const lines = [`  spawn w${k}(${holder}, ${pick(temps)});`];
    if (random() < 0.6) lines.push(`  ${pick(temps)} = null;`);
    lines.push(`  ${statement()}`);
    return lines.join('\n');
  });
  const config = `// heap size=${pick([512, 768, 1024, 1536])} trigger=${pick([30, 50, 70])} every=${pick([1, 2, 3, 5, 8])} quantum=${pick([1, 2, 3, 5, 8])}`;
  return [
    config,
    'class Node {\n  int v;\n  Node a;\n  Node b;\n}',
    ...globals.map((name) => `Node ${name} = null;`),
    ...functions,
    'int main() {',
    ...globals.map((name, index) => `  ${name} = new Node(${index + 1}, new Node(${index + 5}, null, null), null);`),
    '  Node h = new Node(9, g0, g1);',
    '  Node t0 = new Node(10, null, null);',
    '  Node t1 = h.a;',
    '  int sum = 0;',
    '  int i = 0;',
    ...spawns,
    ...loop(2 + Math.floor(random() * 6), false),
    '  print(sum + h.v + g0.v + g1.v);',
    '  return 0;',
    '}',
  ].join('\n');
}
