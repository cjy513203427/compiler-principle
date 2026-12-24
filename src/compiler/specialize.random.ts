// Random programs for lab 67: functions without written types, called with several types. Loops count up to a small
// number and a function calls only functions written before it, or itself with a smaller number, so every program ends.

export function randomSpecialize(seed: number): string {
  let state = seed * 2654435761 % 4294967296 || 1;
  const random = (count: number) => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return Math.floor((state / 4294967296) * count);
  };
  const pick = <V>(list: V[]): V => list[random(list.length)];
  const chance = (percent: number) => random(100) < percent;
  const functions: { name: string; params: number }[] = [];
  const lines: string[] = [];
  const typed = chance(30);
  if (typed) lines.push('struct Box', `  a${pick(['', '::Float64', '::Int64'])}`, `  b${pick(['', '::Float64', '::Real'])}`, 'end', '');

  const value = (names: string[], depth: number): string => {
    if (depth > 0 && chance(60)) {
      const [a, b] = [value(names, depth - 1), value(names, depth - 1)];
      const operator = pick(['+', '+', '-', '*', '*', '/']);
      if (chance(8)) return `abs(${a})`;
      if (chance(8)) return `Float64(${a})`;
      return `(${a} ${operator} ${b})`;
    }
    return names.length && chance(70) ? pick(names) : pick(['0', '1', '2', '0.5', '1.5', '3.0', 'true']);
  };
  const plain = (names: string[]) => (names.length ? pick(names) : '1');
  const condition = (names: string[], first: string[]): string => {
    const one = () => (chance(35) ? `${plain(names)} isa ${pick(['Int64', 'Float64', 'Real', 'Integer', 'Bool'])}` : `${pick(first)} ${pick(['<', '<=', '>', '==', '!='])} ${pick(['0', '1', '2', '1.5', pick(first)])}`);
    const single = chance(12) ? `!(${one()})` : one();
    return chance(20) ? `${single} ${pick(['&&', '||'])} ${one()}` : single;
  };
  const total = 1 + random(3);
  for (let index = 0; index < total; index++) {
    const params = ['x', 'y', 'z'].slice(0, 1 + random(3));
    const name = `f${index}`;
    const body: string[] = [];
    const known = [...params];
    let fresh = 0;
    const result = (names: string[]) => {
      if (functions.length && chance(35)) {
        const callee = pick(functions);
        return `${callee.name}(${Array.from({ length: callee.params }, () => `${plain(params)}${chance(25) ? ` * ${plain(params)}` : ''}`).join(', ')})`;
      }
      return value(names, 1 + random(2));
    };
    const block = (names: string[], indent: string, depth: number, count: number) => {
      const here = [...names];
      for (let i = 0; i < count; i++) {
        const kind = random(depth > 0 ? 10 : 5);
        if (kind < 5) {
          const target = chance(50) && here.some((item) => !params.includes(item) && !item.startsWith('i')) ? pick(here.filter((item) => !params.includes(item) && !item.startsWith('i'))) : `v${fresh++}`;
          body.push(`${indent}${target} = ${result(here)}`);
          if (!here.includes(target)) here.push(target);
        } else if (kind < 8) {
          body.push(`${indent}if ${condition(here, params)}`);
          block(here, `${indent}  `, depth - 1, 1 + random(2));
          if (chance(25)) body.push(`${indent}  return ${plain(here)}`);
          if (chance(60)) {
            body.push(`${indent}else`);
            block(here, `${indent}  `, depth - 1, 1 + random(2));
          }
          body.push(`${indent}end`);
        } else {
          const counter = `i${fresh++}`;
          body.push(`${indent}${counter} = 1`, `${indent}while ${counter} <= ${2 + random(3)}`);
          block([...here, counter], `${indent}  `, depth - 1, 1 + random(2));
          body.push(`${indent}  ${counter} = ${counter} + 1`, `${indent}end`);
        }
      }
      return here;
    };
    const names = block(known, '  ', 2, 1 + random(3));
    body.push(`  ${chance(30) ? `${condition(names, params)} ? ${plain(names)} : ${result(names)}` : result(names)}`);
    lines.push(`function ${name}(${params.map((param) => `${param}${chance(10) ? '::Real' : ''}`).join(', ')})`, ...body, 'end', '');
    functions.push({ name, params: params.length });
  }
  if (typed) {
    lines.push(`get(b) = b.${pick(['a', 'b'])} ${pick(['+', '*'])} ${pick(['1', '0.5', 'b.a'])}`, '');
    lines.push(`println(get(Box(${pick(['1', '2.0'])}, ${pick(['3', '4.5'])})))`);
  }
  for (const { name, params } of functions) {
    for (let i = 0; i < 1 + random(3); i++) lines.push(`println(${name}(${Array.from({ length: params }, () => pick(['1', '2', '3', '0', '2.5', '1.0', '-1', '-0.5', 'true'])).join(', ')}))`);
  }
  return lines.join('\n');
}
