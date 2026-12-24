import { dice } from './macro.random';

/** Random programs for lab 63. Every one is also a JavaScript program, so Node can run the same text. */
export function randomShapeProgram(seed: number): string {
  const below = dice(seed);
  const pick = <R>(items: readonly R[]) => items[below(items.length)];
  const NAMES = ['x', 'y', 'z', 'w', 'a', 'b'] as const;
  const some = (count: number) => {
    const left: string[] = [...NAMES];
    return Array.from({ length: count }, () => left.splice(below(left.length), 1)[0]);
  };
  const literal = () => `{${some(pick([0, 1, 1, 2, 2, 2, 3, 3, 4, 5])).map((name) => `${name}: ${below(90)}`).join(', ')}}`;
  const lines: string[] = [];
  const helpers = Array.from({ length: 1 + below(3) }, (_, index) => {
    const [name, other] = some(2);
    const kind = below(5);
    lines.push(...[
      [`function f${index}(o) {`, `  return o.${name};`, '}'],
      [`function f${index}(o) {`, `  o.${name} = ${below(90)};`, `  return o.${other};`, '}'],
      [`function f${index}(o) {`, `  if (o.${name} === undefined) {`, `    o.${name} = ${below(90)};`, '  }', `  return o.${name};`, '}'],
      [`function f${index}(o) {`, `  delete o.${name};`, `  return o.${other};`, '}'],
      [`function f${index}(o) {`, `  const made = {${other}: ${below(90)}};`, `  made.${name} = ${below(90)};`, `  o.${other} = made.${name};`, `  return made.${other} + o.${other};`, '}'],
    ][kind]);
    return `f${index}`;
  });
  const objects: string[] = [];
  const statement = (indent: string, of: string) => {
    const name = pick(NAMES);
    const kind = below(9);
    if (kind < 3) return `${indent}print(${pick(helpers)}(${of}));`;
    if (kind < 5) return `${indent}print(${of}.${name});`;
    if (kind < 7) return `${indent}${of}.${name} = ${below(90)};`;
    if (kind === 7) return `${indent}delete ${of}.${name};`;
    return `${indent}print(${of}.${name} === ${pick(objects)}.${name});`;
  };
  for (let index = 0, count = 2 + below(6); index < count; index++) {
    objects.push(`o${index}`);
    lines.push(`const o${index} = ${literal()};`);
    if (!below(3)) lines.push(statement('', pick(objects)));
  }
  for (let index = 0, count = 1 + below(3); index < count; index++) {
    const members = Array.from({ length: 2 + below(6) }, () => (below(4) ? pick(objects) : literal()));
    lines.push(`for (const p${index} of [${members.join(', ')}]) {`, ...Array.from({ length: 1 + below(3) }, () => statement('  ', `p${index}`)), '}');
    if (!below(2)) lines.push(statement('', pick(objects)));
  }
  if (!below(2)) lines.push('let i = 0;', `while (i < ${2 + below(5)}) {`, statement('  ', pick(objects)), '  i = i + 1;', '}');
  return lines.join('\n');
}
