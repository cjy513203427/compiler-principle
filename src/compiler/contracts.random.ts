/** Random programs with contracts for the tests of lab 91: they are well typed, but their contracts are mostly wrong. */
type Variable = { name: string; type: string; changes: boolean };
const NUMBERS = ['u8', 'u32', 'usize'];

export function randomContracts(seed: number): string {
  let state = seed * 7919 + 17;
  const below = (limit: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor((state / 2 ** 32) * limit); };
  const pick = <One,>(from: readonly One[]): One => from[below(from.length)]!;
  let variables: Variable[] = [];
  let slices: string[] = [];
  let fresh = 0;
  const known = (type: string) => variables.filter((one) => one.type === type).map(({ name }) => name);
  const literal = (type: string) => String(pick(type === 'u8' ? [0, 1, 1, 2, 3, 10, 100, 200, 255] : [0, 1, 1, 2, 3, 7, 100, 60000]));
  const calls: { name: string; takes: string[]; gives: string }[] = [];

  function value(type: string, depth: number): string {
    const roll = below(12);
    const own = known(type);
    if (!depth || roll < 4) return own.length && below(4) ? pick(own) : literal(type);
    if (roll < 9) return `(${value(type, depth - 1)} ${pick(['+', '+', '-', '*', '/', '%'])} ${below(2) ? value(type, depth - 1) : literal(type)})`;
    if (roll < 10) { const from = pick(NUMBERS.filter((one) => one !== type)); return known(from).length ? `(${pick(known(from))} as ${type})` : value(type, 0); }
    if (roll < 11 && slices.length && type !== 'u8') return type === 'usize' ? `${pick(slices)}.len()` : `${pick(slices)}[${value('usize', 0)}]`;
    const fitting = calls.filter(({ gives, takes }) => gives === type && (slices.length || !takes.includes('&[u32]')));
    if (!fitting.length) return value(type, 0);
    const { name, takes } = pick(fitting);
    return `${name}(${takes.map((one) => (one === '&[u32]' ? pick(slices) : value(one, 1))).join(', ')})`;
  }
  function condition(depth: number): string {
    if (depth && !below(3)) return `(${condition(depth - 1)} ${pick(['&&', '||'])} ${condition(depth - 1)})`;
    const types = NUMBERS.filter((type) => known(type).length);
    if (!types.length) return pick(['true', 'false']);
    const type = pick(types);
    const own = known(type);
    if (own.length > 1 && !below(4)) {
      // The left side keeps the right one from failing.
      const [left, right, sign] = [pick(own), pick(own), pick(['<', '>', '=='])];
      return pick([
        `(${left} >= ${right} && (${left} - ${right}) / ${pick([1, 2, 7])} ${sign} ${literal(type)})`, `(${left} < ${right} || (${left} - ${right}) % 3 ${sign} 1)`,
        `(${left} > ${right} && ${literal(type)} / (${left} - ${right}) ${sign} ${literal(type)})`, `(${right} != 0 && ${left} / ${right} ${sign} ${literal(type)})`,
      ]);
    }
    return `${pick(own)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${value(type, below(3))}`;
  }
  function term(depth: number): string {
    const own = [...variables.map(({ name }) => name), ...slices.map((name) => `length ${name}.now`)];
    const leaf = () => (own.length && below(4) ? pick(own) : literal('u32'));
    return depth && below(2) ? `(${term(depth - 1)} ${pick(['+', '+', '-', '*', '/', '%'])} ${leaf()})` : leaf();
  }
  const statement = (depth: number): string => depth && below(3)
    ? `(${statement(depth - 1)} ${pick(['×', '×', '⊎', '→'])} ${statement(depth - 1)})` : `${term(1)} ${pick(['≤', '<', '≡', '≢', '≤', '≥'])} ${term(1)}`;

  function loop(depth: number, indent: string): string[] {
    const type = pick(NUMBERS);
    const name = `i${++fresh}`;
    const [end, start] = [value(type, 0), pick(['0', '0', '1', value(type, 0)])];
    variables.push({ name, type, changes: false });
    return [
      `${indent}let mut ${name}: ${type} = ${start};`, `${indent}while ${name} < ${end}`,
      `${indent}    invariant { ${pick([`${name} ≤ ${end}`, `${name} ≤ ${end}`, statement(1)])}${below(3) ? '' : ` × ${statement(0)}`} }`,
      `${indent}    measure { ${pick([`${end} - ${name}`, `${end} - ${name}`, term(1)])} }`,
      `${indent}{`, ...block(depth - 1, `${indent}    `), `${indent}    ${name} += ${pick([1, 1, 2])};`, `${indent}}`,
    ];
  }
  function block(depth: number, indent: string): string[] {
    const outside = [...variables];
    const lines: string[] = [];
    for (let left = 1 + below(3); left; left--) {
      const roll = below(10);
      const changing = variables.filter(({ changes }) => changes);
      if (roll < 3) {
        const one = { name: `v${++fresh}`, type: pick(NUMBERS), changes: !below(2) };
        lines.push(`${indent}let ${one.changes ? 'mut ' : ''}${one.name}: ${one.type} = ${value(one.type, 2)};`);
        variables.push(one);
      } else if (roll < 6) {
        if (changing.length) { const one = pick(changing); lines.push(`${indent}${one.name} ${pick(['=', '+=', '-='])} ${value(one.type, 1)};`); }
      } else if (roll < 8) {
        if (depth) lines.push(`${indent}if ${condition(1)} {`, ...block(depth - 1, `${indent}    `), ...(below(2) ? [] : [`${indent}} else {`, ...block(depth - 1, `${indent}    `)]), `${indent}}`);
      } else if (roll < 9) lines.push(`${indent}prove! { ${statement(1)} };`);
      else if (depth) lines.push(...loop(depth, indent));
    }
    variables = outside;
    return lines;
  }

  const main: string[] = [];
  const functions = Array.from({ length: 1 + below(2) }, (_, index) => {
    variables = [];
    slices = [];
    const takes = Array.from({ length: 1 + below(3) }, () => pick(['u8', 'u32', 'usize', 'u8', '&[u32]']));
    const heads = takes.map((type, at) => {
      const name = `p${at}`;
      if (type === '&[u32]') { slices.push(name); return `${name}: ${type}`; }
      variables.push({ name, type, changes: !below(5) });
      return `${variables.at(-1)!.changes ? 'mut ' : ''}${name}: ${type}`;
    });
    const gives = pick(NUMBERS);
    const requires = below(2) ? [`    requires { ${statement(1)} }`] : [];
    variables.push({ name: 'result', type: gives, changes: false });
    const ensures = below(3) ? [`    ensures { ${statement(1)} }`] : [];
    variables.pop();
    const total = below(2) ? ['#[total]'] : [];
    const body = block(2, '    ');
    const last = below(3) ? value(gives, 2) : `if ${condition(1)} { ${value(gives, 1)} } else { ${value(gives, 1)} }`;
    const name = `f${index}`;
    calls.push({ name, takes, gives });
    main.push(`    println!("{}", ${name}(${takes.map((type) => (type === '&[u32]' ? `&[${Array.from({ length: below(4) }, () => literal('u32')).join(', ')}]` : literal(type))).join(', ')}));`);
    return [...total, `fn ${name}(${heads.join(', ')}) -> ${gives}`, ...requires, ...ensures, '{', ...body, `    ${last}`, '}'].join('\n');
  });
  return `${functions.join('\n\n')}\n\n#[unconfined]\nfn main() {\n${main.join('\n')}\n}\n`;
}
