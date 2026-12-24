/** A random program of lab 65 that always ends; the same seed gives the same program. */
export function randomIgnitionProgram(seed: number): string {
  let state = (seed * 2654435761) >>> 0;
  const below = (limit: number) => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) % limit;
  };
  const pick = <V>(list: readonly V[]): V => list[below(list.length)];
  const functions: { name: string; count: number }[] = [];
  const lines: string[] = [];
  let fresh = 0;
  const number = () => pick(['0', '1', '2', '3', '7', '10', '-1', '-5', '100', '127', '128', '-128', '-129', '300', '1000', '40000', '-70000']);

  interface Place { names: string[]; fixed: Set<string>; calls: boolean }
  const integer = (place: Place, depth: number): string => {
    const choice = below(depth > 0 ? 16 : 5);
    if (choice < 3 && place.names.length) return pick(place.names);
    if (choice < 5) return number();
    const free = place.names.filter((name) => !place.fixed.has(name));
    if (choice < 7 && free.length) return `(${pick(free)} = ${integer(place, depth - 1)})`;
    if (choice < 8) return `-${atom(place, depth - 1)}`;
    if (choice < 10 && place.calls && functions.length) {
      const callee = pick(functions);
      return `${callee.name}(${Array.from({ length: callee.count }, () => integer(place, depth - 1)).join(', ')})`;
    }
    const operator = pick(['+', '-', '+', '-', '*']);
    const right = below(3) === 0 ? number().replace('-', '') : atom(place, depth - 1);
    return `${operator === '*' ? atom(place, depth - 1) : integer(place, depth - 1)} ${operator} ${right}`;
  };
  const atom = (place: Place, depth: number) => {
    const made = integer(place, depth);
    return /^[\w]+(\([^()]*\))?$/.test(made) || /^\([^()]*\)$/.test(made) ? made : `(${made})`;
  };
  const truth = (place: Place, depth: number): string => {
    const choice = below(depth > 0 ? 12 : 6);
    if (choice < 5) return `${integer(place, Math.min(depth, 1))} ${pick(['<', '<=', '>', '>=', '===', '!=='])} ${integer(place, Math.min(depth, 1))}`;
    if (choice < 6) return below(4) ? pick([...place.names, '1', '0']) : pick(['true', 'false']);
    if (choice < 8) return `!(${truth(place, depth - 1)})`;
    const operator = pick(['&&', '||']);
    const items = Array.from({ length: 2 + below(2) }, () => {
      const item = truth(place, depth - 1);
      return below(3) ? item.includes('&&') || item.includes('||') ? `(${item})` : item : `(${item})`;
    });
    return items.join(` ${operator} `);
  };
  const block = (place: Place, indent: string, depth: number, budget: { left: number }, returns: boolean): string[] => {
    const inner: Place = { ...place, names: [...place.names], fixed: new Set(place.fixed) };
    const list: string[] = [];
    for (let count = 1 + below(3); count > 0 && budget.left > 0; count--) {
      budget.left--;
      const choice = below(14);
      const free = inner.names.filter((name) => !inner.fixed.has(name));
      if (choice < 4) {
        const name = `v${fresh++}`;
        const fixed = below(4) === 0;
        if (below(9) === 0) list.push(`${indent}let ${name};`, `${indent}${name} = ${integer(inner, 1)};`);
        else list.push(`${indent}${fixed ? 'const' : 'let'} ${name} = ${integer(inner, 2)};`);
        inner.names.push(name);
        if (fixed) inner.fixed.add(name);
      } else if (choice < 8 && free.length) {
        list.push(`${indent}${pick(free)} = ${integer(inner, 2)};`);
      } else if (choice < 9 && inner.names.length) {
        const name = `b${fresh++}`;
        list.push(`${indent}const ${name} = ${truth(inner, 2)};`, `${indent}if (${below(2) ? '!' : ''}${name}) {`, ...block(inner, `${indent}  `, depth - 1, budget, returns), `${indent}}`);
      } else if (choice < 11 && depth > 0) {
        list.push(`${indent}if (${truth(inner, 2)}) {`, ...block(inner, `${indent}  `, depth - 1, budget, returns), `${indent}}`);
        if (below(2)) list[list.length - 1] += ' else {', list.push(...block(inner, `${indent}  `, depth - 1, budget, returns), `${indent}}`);
      } else if (choice < 13 && depth > 0) {
        const name = `i${fresh++}`;
        const extra = below(3) ? '' : ` ${pick(['&&', '||'])} ${truth({ ...inner, calls: false }, 1)}`;
        const endless = below(8) === 0;
        const calm: Place = { ...inner, names: [...inner.names, name], fixed: new Set([...inner.fixed, name]) };
        const step = `${indent}  ${name} = ${name} + 1;`;
        list.push(`${indent}let ${name} = 0;`);
        if (endless && returns) {
          list.push(`${indent}while (true) {`, step, `${indent}  if (${name} > ${1 + below(4)}) {`, `${indent}    return ${integer(calm, 1)};`, `${indent}  }`, ...block(calm, `${indent}  `, depth - 1, budget, returns), `${indent}}`);
          return list;
        }
        list.push(`${indent}while (${name} < ${1 + below(4)}${extra.startsWith(' ||') ? ` && ${truth({ ...inner, calls: false }, 0)}` : extra}) {`, ...(below(2) ? [step, ...block(calm, `${indent}  `, depth - 1, budget, returns)] : [...block(calm, `${indent}  `, depth - 1, budget, false), step]), `${indent}}`);
      } else if (returns && choice === 13) {
        list.push(`${indent}return ${integer(inner, 2)};`);
        if (below(3)) return list;
      } else {
        list.push(`${indent}${below(3) ? `print(${below(4) ? integer(inner, 2) : truth(inner, 1)})` : integer(inner, 2)};`);
      }
    }
    place.names.push(...[]);
    return list;
  };
  for (let count = 1 + below(3); count > 0; count--) {
    const params = Array.from({ length: below(5) }, (_, index) => 'abcd'[index]);
    const place: Place = { names: params, fixed: new Set(), calls: true };
    const name = `f${functions.length}`;
    const body = block(place, '  ', 2, { left: 7 }, true);
    lines.push(`function ${name}(${params.join(', ')}) {`, ...body, ...(below(5) && !/^ {2}return /.test(body[body.length - 1] ?? '') ? [`  return ${integer({ ...place, names: params }, 2)};`] : []), '}');
    functions.push({ name, count: params.length });
  }
  lines.push(...block({ names: [], fixed: new Set(), calls: true }, '', 1, { left: 3 }, false));
  for (const { name, count } of functions) lines.push(`print(${name}(${Array.from({ length: count }, () => String(below(12) - 3)).join(', ')}));`);
  return lines.join('\n');
}
