/** A random program of lab 68; every loop has a counter of its own and ends. */
export function randomSeaProgram(seed: number, java = false): string {
  let state = (seed * 2654435761 + 12345) >>> 0;
  const next = (limit: number) => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state % limit;
  };
  const pick = <V>(list: V[]) => list[next(list.length)];
  const fields = ['f', 'g'].slice(0, next(3));
  const params = ['a', 'b', 'c'].slice(0, 1 + next(3));
  let [made, size] = [0, 0];
  const literal = () => String(pick([0, 1, 2, 3, 4, 5, 7, 8]));
  const atom = (names: string[]) => (next(4) ? pick([...names, ...fields]) : literal());
  const expr = (names: string[], depth: number): string => {
    if (!depth || !next(4)) return atom(names);
    const kind = next(12);
    if (kind === 0) return `-(${expr(names, depth - 1)})`;
    if (kind === 1) return `(${expr(names, depth - 1)} ${pick(['/', '%'])} ${next(3) ? pick(['2', '3', '8']) : atom(names)})`;
    if (kind === 2) return `(${expr(names, depth - 1)} ${pick(['<<', '>>'])} ${pick(['1', '2', '3'])})`;
    return `(${expr(names, depth - 1)} ${pick(['+', '+', '-', '*'])} ${expr(names, depth - 1)})`;
  };
  const condition = (names: string[]) => `${expr(names, 1)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${atom(names)}`;
  const block = (names: string[], fixed: string[], depth: number, pad: string): string => {
    const own = [...names];
    const lines: string[] = [];
    for (let left = 1 + next(4); left && size < 16; left--) {
      size++;
      const kind = next(12);
      const free = own.filter((name) => !fixed.includes(name));
      if (kind < 3) { const name = `v${made++}`; lines.push(`${pad}int ${name} = ${expr(own, 2)};`); own.push(name); }
      else if (kind < 6 && free.length) lines.push(`${pad}${pick(free)} = ${expr(own, 2)};`);
      else if (kind < 8 && fields.length) lines.push(`${pad}${pick(fields)} = ${expr(own, 1)};`);
      else if (kind === 8) lines.push(`${pad}print(${expr(own, 1)});`);
      else if (kind < 11 && depth) lines.push(`${pad}if (${condition(own)}) {\n${block(own, fixed, depth - 1, `${pad}  `)}\n${pad}}${next(3) ? ` else {\n${block(own, fixed, depth - 1, `${pad}  `)}\n${pad}}` : ''}`);
      else if (depth) {
        const name = `i${made++}`;
        lines.push(`${pad}for (int ${name} = 0; ${name} < ${pick(['2', '3', '4'])}; ${name}++) {\n${block([...own, name], [...fixed, name], depth - 1, `${pad}  `)}\n${pad}}`);
      }
    }
    if (!lines.length) lines.push(`${pad}print(${atom(own)});`);
    return lines.join('\n');
  };
  const body = block(params, [], 3, '  ');
  const args = () => params.map(() => String(pick([-7, -1, 0, 1, 2, 3, 6, 100, 65536]))).join(', ');
  const [open, close] = java ? ['static ', ''] : ['', ''];
  return `${fields.map((name) => `${open}int ${name} = ${literal()};\n`).join('')}${open}int run(${params.map((name) => `int ${name}`).join(', ')}) {\n${body}\n  return ${expr([...params], 2)};\n}${close}\nrun(${args()});\nrun(${args()});\nrun(${args()});`;
}
