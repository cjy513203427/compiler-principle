// Seeded random programs for lab 34's object dialect, used by escape.test.ts to cross-check the
// analysis against real runs. Every program is well typed and terminates; it mixes objects that stay
// local, are handed to callees, are stored in globals or in other objects, are returned and are copied.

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

/** Helper functions by name; ping and pong call each other and are always taken together. */
const HELPERS: Record<string, string> = {
  readX: 'int readX(Point p) {\n  return p.x + p.y;\n}',
  keepP: 'int keepP(Point p) {\n  gp = p;\n  return 1;\n}',
  same: 'Point same(Point p) {\n  return p;\n}',
  bump: 'int bump(Point p, int k) {\n  p.x = p.x + k;\n  return p.y;\n}',
  link: 'int link(Node a, Node b) {\n  a.next = b;\n  return a.v;\n}',
  make: 'Point make(int a) {\n  Point q = new Point(a, a + 1);\n  return q;\n}',
  local: 'int local(int a) {\n  Point q = new Point(a, 2);\n  Node m = new Node(a, null, q);\n  return m.p.x + q.y;\n}',
  count: 'int count(Node n, int k) {\n  if (k > 0) {\n    return n.v + count(n, k - 1);\n  }\n  return 0;\n}',
  ping: 'int ping(Point p, int k) {\n  if (k > 0) {\n    return pong(p, k - 1);\n  }\n  return p.x;\n}\nint pong(Point p, int k) {\n  if (k == 1) {\n    gp = p;\n  }\n  return ping(p, k);\n}',
  firstP: 'Point firstP(Node n) {\n  return n.p;\n}',
  setP: 'int setP(Node n, Point p) {\n  n.p = p;\n  return 0;\n}',
  peek: 'int peek(Node n) {\n  Node m = n.next;\n  if (m.v > 0) {\n    return m.v;\n  }\n  return n.v;\n}',
};
/**
 * Extra helpers for lab 44 (reference counting): callees that clear the global or the field their
 * argument came from, reassign a parameter, or return a local object. Only offered on request, so the
 * programs of labs 34 and 35 stay exactly the same.
 */
const REFCOUNT_HELPERS: Record<string, string> = {
  clearG: 'int clearG(Point p) {\n  gp = null;\n  return p.x + p.y;\n}',
  clearN: 'int clearN(Node n, Point p) {\n  n.p = null;\n  return p.x;\n}',
  swapP: 'Point swapP(Point p, Point q) {\n  p = q;\n  return p;\n}',
  hop: 'int hop(Node n) {\n  int v = n.v;\n  n = n.next;\n  return v;\n}',
  makeN: 'Node makeN(int a, Node t) {\n  Node m = new Node(a, t, null);\n  return m;\n}',
};

export function randomObjectProgram(seed: number, settings: { refcount?: boolean } = {}): string {
  const rand = mulberry32(seed);
  const int = (n: number) => Math.floor(rand() * n);
  const chance = (p: number) => rand() < p;
  const pick = <T,>(items: T[]): T => items[int(items.length)];
  const names = settings.refcount ? [...Object.keys(HELPERS), ...Object.keys(REFCOUNT_HELPERS)] : Object.keys(HELPERS);
  const helpers = new Set<string>();
  while (helpers.size < (settings.refcount ? 6 : 5)) helpers.add(pick(names));
  const has = (name: string) => helpers.has(name);
  type Kind = 'int' | 'Point' | 'Node';
  const scopes: { name: string; kind: Kind }[][] = [[]];
  let serial = 0;
  const visible = (kind: Kind) => scopes.flat().filter((item) => item.kind === kind).map((item) => item.name);
  const lines: string[] = [];
  const pad = () => '  '.repeat(scopes.length);
  let budget = 10 + int(10);

  const intExpr = (depth = 0): string => {
    const options: (() => string)[] = [() => String(int(9) - 2)];
    const ints = visible('int');
    const points = visible('Point');
    const nodes = visible('Node');
    if (ints.length) options.push(() => pick(ints), () => pick(ints));
    if (points.length) options.push(() => `${pick(points)}.${pick(['x', 'y'])}`);
    if (points.length && has('readX')) options.push(() => `readX(${pick(points)})`);
    if (points.length && has('bump')) options.push(() => `bump(${pick(points)}, ${int(3)})`);
    if (nodes.length) options.push(() => `${pick(nodes)}.v`);
    if (nodes.length && has('count')) options.push(() => `count(${pick(nodes)}, ${int(3)})`);
    if (nodes.length && chance(0.3)) options.push(() => `${pick(nodes)}.p.x`);
    if (nodes.length && has('peek') && chance(0.3)) options.push(() => `peek(${pick(nodes)})`);
    if (nodes.length && points.length && has('setP')) options.push(() => `setP(${pick(nodes)}, ${pick(points)})`);
    if (nodes.length && has('link')) options.push(() => `link(${pick(nodes)}, ${pick(nodes)})`);
    if (points.length && has('ping')) options.push(() => `ping(${pick(points)}, ${int(4)})`);
    if (has('local')) options.push(() => `local(${int(5)})`);
    if (has('clearG') && points.length) options.push(() => `clearG(${chance(0.6) ? 'gp' : pick(points)})`);
    if (has('clearN') && nodes.length)
      options.push(() => {
        const n = pick(nodes);
        return `clearN(${n}, ${n}.p)`;
      });
    if (has('hop') && nodes.length) options.push(() => `hop(${pick(nodes)})`);
    if (depth < 2) options.push(() => `${intExpr(depth + 1)} + ${intExpr(depth + 1)}`, () => `${intExpr(depth + 1)} * ${int(3)}`);
    return pick(options)();
  };
  const fresh = () => `new Point(${intExpr(1)}, ${intExpr(1)})`;
  const pointExpr = (): string => {
    const points = visible('Point');
    const nodes = visible('Node');
    const options: (() => string)[] = [fresh, fresh];
    if (has('make')) options.push(() => `make(${int(5)})`);
    if (points.length) options.push(() => pick(points));
    if (points.length && has('same')) options.push(() => `same(${pick(points)})`);
    if (has('swapP') && points.length) options.push(() => `swapP(${pick(points)}, ${pick(points)})`);
    if (nodes.length && has('firstP')) options.push(() => `firstP(${pick(nodes)})`);
    if (nodes.length) options.push(() => `${pick(nodes)}.p`);
    if (chance(0.15)) options.push(() => 'gp');
    return pick(options)();
  };
  const nodeExpr = (): string => {
    const nodes = visible('Node');
    const points = visible('Point');
    const tail = nodes.length && chance(0.6) ? pick(nodes) : 'null';
    const point = points.length && chance(0.7) ? pick(points) : chance(0.5) ? 'null' : `new Point(${int(5)}, ${int(5)})`;
    const options: (() => string)[] = [() => `new Node(${intExpr(1)}, ${tail}, ${point})`, () => `new Node(${intExpr(1)}, ${tail}, ${point})`];
    if (nodes.length) options.push(() => pick(nodes));
    if (has('makeN')) options.push(() => `makeN(${intExpr(1)}, ${nodes.length ? pick(nodes) : 'null'})`);
    if (chance(0.1)) options.push(() => 'gn');
    return pick(options)();
  };
  const declare = (kind: Kind, value: string) => {
    const name = `${kind === 'int' ? 'i' : kind === 'Point' ? 'p' : 'n'}${serial++}`;
    lines.push(`${pad()}${kind} ${name} = ${value};`);
    scopes.at(-1)!.push({ name, kind });
  };
  const fill = (depth: number) => {
    scopes.push([]);
    for (let n = 1 + int(3); n > 0 && budget > 0; n--) statement(depth + 1);
    scopes.pop();
  };
  const statement = (depth: number): void => {
    budget--;
    const points = visible('Point');
    const nodes = visible('Node');
    const ints = visible('int');
    const emit = (text: string) => () => lines.push(`${pad()}${text}`);
    const options: (() => void)[] = [
      () => declare('Point', pointExpr()),
      () => declare('Point', fresh()),
      () => declare('int', intExpr()),
      () => lines.push(`${pad()}print(${intExpr()});`),
      () => declare('Node', nodeExpr()),
    ];
    if (points.length) {
      const p = pick(points);
      options.push(emit(`${p}.${pick(['x', 'y'])} = ${intExpr()};`), emit(`${p} = ${pointExpr()};`), emit(`${p} = ${fresh()};`));
      if (has('keepP')) options.push(emit(`keepP(${p});`));
      if (chance(0.3)) options.push(emit(`gp = ${p};`));
    }
    if (nodes.length) {
      const n = pick(nodes);
      options.push(emit(`${n}.v = ${intExpr()};`), emit(`${n}.next = ${nodeExpr()};`), emit(`${n}.p = ${pointExpr()};`));
      if (chance(0.3)) options.push(emit(`gn = ${n};`));
    }
    if (ints.length) options.push(emit(`${pick(ints)} = ${intExpr()};`));
    if (depth < 3 && budget > 2) {
      options.push(() => {
        lines.push(`${pad()}if (${intExpr(1)} ${pick(['<', '>', '==', '!='])} ${intExpr(1)}) {`);
        fill(depth);
        if (chance(0.5)) {
          lines.push(`${pad()}} else {`);
          fill(depth);
        }
        lines.push(`${pad()}}`);
      });
      options.push(() => {
        // The counter is never offered to the body, so every loop ends.
        const counter = `w${serial++}`;
        lines.push(`${pad()}int ${counter} = 0;`);
        lines.push(`${pad()}while (${counter} < ${1 + int(4)}) {`);
        scopes.push([]);
        for (let n = 1 + int(3); n > 0 && budget > 0; n--) statement(depth + 1);
        lines.push(`${pad()}${counter} = ${counter} + 1;`);
        scopes.pop();
        lines.push(`${pad()}}`);
      });
    }
    pick(options)();
  };
  while (budget > 0) statement(0);
  return [
    'class Point {\n  int x;\n  int y;\n}',
    'class Node {\n  int v;\n  Node next;\n  Point p;\n}',
    'Point gp = null;\nNode gn = null;',
    ...names.filter(has).map((name) => HELPERS[name] ?? REFCOUNT_HELPERS[name]),
    `int main() {\n${lines.join('\n')}\n  return 0;\n}`,
  ].join('\n');
}
