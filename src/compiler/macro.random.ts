// Random programs for lab 62. Names come from a small pool on purpose, so that variables of macros and variables of the
// program often share their spelling. Every loop counts, so nothing runs for long.

export interface MaRandomOptions {
  /** Macros that use themselves, ended by `when`. */
  recursive?: boolean;
  /** Division, which may stop the program. */
  division?: boolean;
  /** && || and !. */
  logic?: boolean;
}
/** A repeatable source of numbers from 0 to below `limit`. */
export function dice(seed: number) {
  let state = (seed * 2654435761 + 1) >>> 0;
  return (limit: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
}
interface Made {
  name: string;
  kinds: ('value' | 'variable' | 'operator' | 'block')[];
  valued: boolean;
}
export function randomMacroProgram(seed: number, options: MaRandomOptions = {}): string {
  const roll = dice(seed);
  const pick = <V>(list: readonly V[]) => list[roll(list.length)];
  const globals = ['a', 'b', 'c'];
  const pool = ['a', 'b', 'c', 'x', 'y'];
  const compare = ['<', '>', '<=', '>=', '==', '!='];
  const operators = ['+', '-', '*', '+', '-', ...compare.slice(0, 2), ...(options.division ? ['/', '%'] : [])];
  const macros: Made[] = [];
  const functions: string[] = [];
  let loops = 0;

  interface Place {
    vars: string[];
    /** Parameters of the macro being written. */
    values: string[];
    operators: string[];
    blocks: string[];
  }
  const readable = (place: Place) => [...place.vars, ...place.values];
  function expr(place: Place, depth: number): string {
    const names = readable(place);
    if (depth <= 0 || roll(5) === 0) return roll(3) ? pick(names) : String(roll(10));
    const wrap = (text: string) => (roll(3) ? text : `(${text})`);
    const kind = roll(12);
    if (kind < 5) return wrap(`${expr(place, depth - 1)} ${pick(operators)} ${expr(place, depth - 1)}`);
    if (kind === 5) return `(${condition(place, depth - 1)} ? ${expr(place, depth - 1)} : ${expr(place, depth - 1)})`;
    if (kind === 6) return `-${pick(names)}`;
    if (kind === 7 && functions.length) return `${pick(functions)}(${expr(place, depth - 1)})`;
    if (kind === 8 && place.operators.length) return `(${pick(names)} ${pick(place.operators)} ${pick(names)})`;
    const usable = macros.filter((macro) => macro.valued);
    return usable.length ? use(pick(usable), place, depth - 1) : pick(names);
  }
  function condition(place: Place, depth: number): string {
    const simple = `${expr(place, depth - 1)} ${pick(compare)} ${expr(place, depth - 1)}`;
    if (!options.logic || roll(3)) return simple;
    return roll(3) ? `${simple} ${pick(['&&', '||'])} ${expr(place, 0)} ${pick(compare)} ${expr(place, 0)}` : `!(${simple})`;
  }
  function use(macro: Made, place: Place, depth: number): string {
    const args = macro.kinds.map((kind) => {
      if (kind === 'variable') return pick(place.vars);
      if (kind === 'operator') return place.operators.length && !roll(3) ? pick(place.operators) : pick([...compare, '+', '-', ...(options.logic ? ['&&', '||'] : [])]);
      if (kind === 'block') return place.blocks.length && !roll(3) ? pick(place.blocks) : `{ ${statements({ ...place, vars: [...place.vars] }, 1 + roll(2), depth - 1, '').join(' ')} }`;
      return expr(place, depth);
    });
    return `${macro.name}(${args.join(', ')})`;
  }
  /** Statements that share a scope; variables they declare are known to the ones after them. */
  function statements(place: Place, count: number, depth: number, indent: string): string[] {
    const own = new Set<string>();
    const lines: string[] = [];
    for (let at = 0; at < count; at++) {
      const kind = roll(10);
      const fresh = pool.filter((name) => !own.has(name));
      const unvalued = macros.filter((macro) => !macro.valued);
      if (kind < 2 && fresh.length) {
        // The first value is worked out where the new name already counts, so it must not be read there.
        const name = pick(fresh);
        lines.push(`${indent}int ${name} = ${expr({ ...place, vars: place.vars.filter((item) => item !== name), values: place.values.length || place.vars.some((item) => item !== name) ? place.values : [name] }, depth)};`);
        own.add(name);
        if (!place.vars.includes(name)) place.vars.push(name);
      } else if (kind < 4) lines.push(`${indent}${pick(place.vars)} = ${expr(place, depth)};`);
      else if (kind < 7 && unvalued.length && depth >= 0) lines.push(`${indent}${use(pick(unvalued), place, depth)};`);
      else if (kind === 7 && depth > 0) lines.push(`${indent}if (${condition(place, depth)}) { ${statements({ ...place, vars: [...place.vars] }, 1, depth - 1, '').join(' ')} }`);
      else if (kind === 8 && place.blocks.length) lines.push(`${indent}${pick(place.blocks)};`);
      else lines.push(`${indent}print(${expr(place, depth)});`);
    }
    return lines;
  }

  const out: string[] = globals.map((name) => `int ${name} = ${roll(10)};`);
  const define = (index: number) => {
    const kinds = Array.from({ length: 1 + roll(3) }, (): Made['kinds'][number] => pick(['value', 'value', 'value', 'variable', 'operator', 'block']));
    const params = kinds.map((_, at) => 'pqr'[at]);
    const of = (...wanted: Made['kinds']) => params.filter((_, at) => wanted.includes(kinds[at]));
    const valued = !kinds.includes('block') && roll(4) > 0;
    const place: Place = { vars: [...globals, ...of('variable')], values: of('value'), operators: of('operator'), blocks: of('block') };
    const name = `m${index}`;
    const settle = [
      ...of('operator').map((param) => `(${pick(globals)} ${param} ${pick(readable(place))})`),
    ];
    if (valued && !settle.length && !of('variable').length && roll(2)) out.push(`macro ${name}(${params.join(', ')}) => ${expr(place, 2)};`);
    else {
      const body: string[] = [];
      if (roll(4)) {
        const local = pick(pool);
        body.push(`  int ${local} = ${of('value')[0] ?? roll(10)};`);
        if (!place.vars.includes(local)) place.vars.push(local);
      }
      body.push(...settle.map((text) => `  print(${text});`), ...of('variable').map((param) => `  ${param} = ${expr(place, 1)};`), ...of('block').map((param) => `  ${param};`));
      if (of('block').length && !roll(3) && loops++ < 1) body.push(`  { int x = 0; while (x < ${1 + roll(3)}) { ${of('block')[0]}; x = x + 1; } }`);
      const taken = new Set(body.flatMap((line) => /^ {2}int (\w+)/.exec(line)?.[1] ?? []));
      body.push(...statements(place, roll(2), 1, '  ').filter((line) => !taken.has(/^ {2}int (\w+)/.exec(line)?.[1] ?? '')));
      if (valued) body.push(`  ${expr(place, 1)}`);
      out.push(`macro ${name}(${params.join(', ')}) {`, ...body, '}');
    }
    macros.push({ name, kinds, valued });
  };
  const count = 1 + roll(3);
  for (let at = 0; at < count; at++) {
    if (roll(3) === 0) {
      const place: Place = { vars: [...globals, 'n'], values: [], operators: [], blocks: [] };
      const lines = statements(place, 1 + roll(3), 1, '  ');
      out.push(`int f${at}(int n) {`, ...lines, `  return ${expr(place, 1)};`, '}');
      functions.push(`f${at}`);
    }
    define(at);
  }
  if (options.recursive) {
    out.push(`macro down(p, q) => when (p ${pick(['<=', '<', '=='])} ${roll(2)}) ${pick(['q', '1', 'q + 1', '-q'])} else ${pick(['p * down(p - 1, q)', 'p + down(p - 1, q + 1)', 'down(p - 1, q * p)', 'q - down(p - 1, p)'])};`);
  }
  const place: Place = { vars: [...globals], values: [], operators: [], blocks: [] };
  out.push('');
  for (const name of ['x', 'y']) if (roll(2)) {
    out.push(`int ${name} = ${roll(20)};`);
    place.vars.push(name);
  }
  const taken = new Set(place.vars);
  const body = statements(place, 3 + roll(4), 2, '').filter((line) => !taken.has(/^int (\w+)/.exec(line)?.[1] ?? ''));
  const missing = pool.filter((name) => !taken.has(name) && !body.some((line) => line.startsWith(`int ${name} `)));
  out.push(...missing.map((name) => `int ${name} = ${roll(5)};`), ...body);
  if (options.recursive) out.push(`print(down(${1 + roll(5)}, ${pick([...globals, '2 + 1', '3'])}));`);
  for (const macro of macros) if (macro.valued || roll(2)) out.push(macro.valued ? `print(${use(macro, place, 1)});` : `${use(macro, place, 1)};`);
  out.push(...globals.map((name) => `print(${name});`));
  return out.join('\n');
}
