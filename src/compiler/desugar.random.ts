import { seededRandom } from '../testing/random';
import { SU_LIMITS } from './sugarlang';

/**
 * Random programs for the lab on syntactic sugar. Every program is also a valid Java method, so the bytecode can be
 * compared with javac's. Names such as `i`, `arr` and `len` are used on purpose, because a careless compiler
 * gives the same names to its own variables.
 */
export function randomSugarSource(seed: number): string {
  const random = seededRandom(seed);
  for (;;) {
    const source = attempt(random);
    if (source.length <= SU_LIMITS.source) return source;
  }
}

type Type = 'int' | 'boolean' | 'Integer' | 'int[]' | 'Integer[]' | 'List<Integer>';
interface Variable { name: string; type: Type; final?: boolean }
const NAMES = ['i', 'arr', 'len', 'idx', 'old', 'x', 'n', 'a', 'b', 'k', 'q', 't', 'u', 'w'];
const FUNCTIONS: [string, string, Type][] = [
  ['int next(int[] c) { c[0] += 1; return c[0]; }', 'next', 'int'],
  ['int sum(int... xs) { int s = 0; for (int x : xs) { s += x; } return s; }', 'sum', 'int'],
  ['int total(int base, Integer... all) { for (Integer v : all) { base += v; } return base; }', 'total', 'int'],
  ['int[] show(int[] c) { print(c.length); return c; }', 'show', 'int[]'],
  ['Integer box(int v) { print(v); return v; }', 'box', 'Integer'],
  ['boolean ask(int v) { print(v); return v % 2 == 0; }', 'ask', 'boolean'],
  ['List<Integer> list(int v) { print(v); return List.of(v, v + 1, 7); }', 'list', 'List<Integer>'],
];

function attempt(random: (limit: number) => number): string {
  const pick = <R,>(items: readonly R[]) => items[random(items.length)];
  const chance = (one: number) => random(one) === 0;
  const functions = FUNCTIONS.filter(() => random(3) > 0);
  const has = (name: string) => functions.some((fn) => fn[1] === name);
  let count = 0;
  let budget = 14;
  let scopes: Variable[][] = [[]];
  const visible = (type: Type, change = false) => scopes.flat().filter((variable) => variable.type === type && !(change && variable.final));
  const freshName = () => {
    const free = NAMES.filter((name) => !scopes.flat().some((variable) => variable.name === name));
    return count < 11 && free.length ? pick(free) : undefined;
  };
  const constant = () => String(pick([0, 1, 2, 3, 5, 6, 100, 127, 128, 200, 1000, 32767, 32768, 100000]));
  const small = () => String(random(3));

  function target(type: 'int' | 'Integer', depth: number): string | undefined {
    const arrays = visible(`${type}[]`);
    const locals = visible(type, true);
    if (arrays.length && (random(2) || !locals.length)) {
      const base = type === 'int' && has('show') && chance(4) ? `show(${pick(arrays).name})` : pick(arrays).name;
      return `${base}[${place(depth)}]`;
    }
    return locals.length ? pick(locals).name : undefined;
  }
  /** Something to use as an index, mostly inside the array. */
  function place(depth: number): string {
    const cells = visible('int[]');
    const numbers = visible('int', true);
    const kind = random(24);
    if (kind === 0 && numbers.length) return `${pick(numbers).name}++`;
    if (kind === 1 && has('next') && cells.length) return `next(${pick(cells).name}) % 3`;
    if (kind === 2 && numbers.length) return `${pick(numbers).name} % 3`;
    if (kind === 3 && depth > 0) return `${wrap(int(depth - 1))} % 3`;
    if (kind === 4 && visible('Integer').length) return pick(visible('Integer')).name;
    if (kind === 5) return '1 + 1';
    return small();
  }
  const wrap = (text: string) => (/^[\w.[\]]+$/.test(text) ? text : `(${text})`);

  function int(depth: number): string {
    const locals = visible('int');
    if (depth <= 0) return locals.length && random(3) ? pick(locals).name : constant();
    switch (random(17)) {
      case 0: return constant();
      case 1: return locals.length ? pick(locals).name : small();
      case 2: case 3: return `${wrap(int(depth - 1))} ${pick(['+', '-', '*', '+', '-'])} ${wrap(any(depth - 1))}${chance(6) ? pick([' / 3', ' % 7']) : ''}`;
      case 4: return `-${wrap(int(depth - 1))}`;
      case 5: {
        const place = target('int', depth - 1);
        return place ? `(${place} ${pick(['+=', '-=', '*=', '=', ...(chance(8) ? ['/=', '%='] : [])])} ${any(depth - 1)})` : small();
      }
      case 6: case 7: {
        const place = target('int', depth - 1);
        return place ? pick([`${place}++`, `++${place}`, `${place}--`, `--${place}`]) : small();
      }
      case 8: return `(${bool(depth - 1)} ? ${any(depth - 1)} : ${int(depth - 1)})`;
      case 9: return has('sum') ? `sum(${Array.from({ length: random(4) }, () => any(depth - 1)).join(', ')})` : small();
      case 10: return has('total') ? `total(${any(depth - 1)}${Array.from({ length: random(3) }, () => `, ${any(depth - 1)}`).join('')})` : small();
      case 11: { const cells = visible('int[]'); return cells.length ? `${pick(cells).name}[${place(depth - 1)}]` : small(); }
      case 12: { const cells = [...visible('int[]'), ...visible('Integer[]')]; return cells.length ? `${pick(cells).name}.length` : small(); }
      case 13: { const lists = visible('List<Integer>'); return lists.length ? `${pick(lists).name}.size()` : small(); }
      case 14: return has('sum') && visible('int[]').length ? `sum(${pick(visible('int[]')).name})` : small();
      default: return has('next') && visible('int[]').length ? `next(${pick(visible('int[]')).name})` : constant();
    }
  }
  function integer(depth: number): string {
    const locals = visible('Integer');
    if (depth <= 0) return locals.length ? pick(locals).name : 'null';
    switch (random(8)) {
      case 0: case 1: {
        const place = target('Integer', depth - 1);
        return place ? pick([`${place}++`, `++${place}`, `(${place} += ${any(depth - 1)})`, `(${place} = ${any(depth - 1)})`]) : 'null';
      }
      case 2: return has('box') ? `box(${any(depth - 1)})` : integer(depth - 1);
      case 3: { const lists = visible('List<Integer>'); return lists.length ? `${pick(lists).name}.get(${place(depth - 1)})` : integer(depth - 1); }
      case 4: { const cells = visible('Integer[]'); return cells.length ? `${pick(cells).name}[${place(depth - 1)}]` : integer(depth - 1); }
      case 5: { const other = integer(depth - 1); return other === 'null' ? other : `(${bool(depth - 1)} ? ${other} : ${chance(5) ? 'null' : other})`; }
      default: return integer(0);
    }
  }
  /** An int, or an Integer that will be unboxed. */
  function any(depth: number): string {
    if (random(3) === 0) {
      const found = integer(depth);
      if (found !== 'null') return found;
    }
    return int(depth);
  }
  function bool(depth: number): string {
    const locals = visible('boolean');
    if (depth <= 0) return locals.length && random(2) ? pick(locals).name : pick(['true', 'false', `${int(0)} < ${int(0)}`]);
    switch (random(10)) {
      case 0: return `!(${bool(depth - 1)})`;
      case 1: case 2: return `(${bool(depth - 1)}) ${pick(['&&', '||'])} (${bool(depth - 1)})`;
      case 3: return `${wrap(any(depth - 1))} ${pick(['==', '!=', '<', '>='])} 0`;
      case 4: {
        const [left, right] = [integer(depth - 1), integer(depth - 1)];
        return left === 'null' ? bool(depth - 1) : `${left} ${pick(['==', '!='])} ${right}`;
      }
      case 5: return has('ask') ? `ask(${any(depth - 1)})` : bool(depth - 1);
      case 6: { const cells = visible('int[]'); return cells.length ? `${pick(cells).name} ${pick(['==', '!='])} null` : bool(depth - 1); }
      case 7: return locals.length ? `(${pick(locals).name} ${pick(['==', '!='])} ${bool(0).includes('<') ? 'true' : pick(['true', 'false'])})` : bool(depth - 1);
      case 8: return `(${bool(depth - 1)} ? ${bool(depth - 1)} : ${bool(depth - 1)})`;
      default: return `${wrap(int(depth - 1))} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${wrap(any(depth - 1))}`;
    }
  }
  function value(type: Type): string {
    switch (type) {
      case 'int': return any(2);
      case 'boolean': return bool(2);
      case 'Integer': return chance(12) ? 'null' : pick([any(1), any(1), integer(2)]);
      case 'int[]': if (visible(type).length && chance(4)) return `${bool(1)} ? ${pick(visible(type)).name} : ${chance(3) ? 'null' : pick(visible(type)).name}`; return pick([`{${Array.from({ length: 3 + random(2) }, () => any(1)).join(', ')}}`, 'new int[4]']);
      case 'Integer[]': return `{${Array.from({ length: 3 }, () => (chance(14) ? 'null' : any(1))).join(', ')}}`;
      case 'List<Integer>': return has('list') && chance(3) ? `list(${any(1)})` : `List.of(${Array.from({ length: 3 }, () => any(1)).join(', ')})`;
    }
  }
  function declaration(pad: string, type: Type): string | undefined {
    const text = value(type);
    const name = freshName();
    if (!name) return undefined;
    const final = (type === 'int' || type === 'boolean') && chance(4);
    count++;
    scopes[0].push({ name, type, final });
    return `${pad}${final ? 'final ' : ''}${type} ${name} = ${text};`;
  }
  function block(pad: string, loops: number, own: Variable[] = []): string {
    scopes = [[], own, ...scopes];
    const lines = statements(pad, loops, 1 + random(3));
    scopes = scopes.slice(2);
    return lines.join('\n');
  }
  function effect(): string | undefined {
    const type = pick(['int', 'Integer'] as const);
    const place = target(type, 1);
    if (!place) return undefined;
    return pick([`${place}++`, `--${place}`, `${place} += ${any(1)}`, `${place} += ${pick(['1', '-1', '100', '127', '128', '40000'])}`, `${place} -= ${any(1)}`, `${place} = ${any(1)}`]);
  }
  function statements(pad: string, loops: number, amount: number): string[] {
    const lines: string[] = [];
    for (let index = 0; index < amount && budget-- > 0; index++) {
      const inner = `${pad}  `;
      switch (random(12)) {
        case 0: { const line = declaration(pad, pick(['int', 'Integer', 'boolean', 'int[]', 'Integer[]', 'List<Integer>'])); if (line) lines.push(line); break; }
        case 1: case 2: { const text = effect(); if (text) lines.push(`${pad}${text};`); break; }
        case 3: case 4: case 5: {
          const from = pick(['int[]', 'Integer[]', 'List<Integer>'] as const);
          const sources = visible(from).map((variable) => variable.name);
          if (from === 'List<Integer>' && has('list')) sources.push('list(3)');
          if (from === 'int[]' && has('show') && sources.length) sources.push(`show(${sources[0]})`);
          if (from === 'int[]') sources.push('new int[]{4, 5, 6}');
          const name = freshName();
          if (!sources.length || !name) break;
          const type = pick(['int', 'Integer'] as const);
          count++;
          const text = pick(sources);
          lines.push(`${pad}for (${type} ${name} : ${text}) {\n${block(inner, loops + 1, [{ name, type }])}\n${pad}}`);
          break;
        }
        case 6: {
          const name = freshName();
          if (!name) break;
          count++;
          const step = pick([`${name}++`, `++${name}`, `${name} += 2`]);
          lines.push(`${pad}for (int ${name} = 0; ${name} < ${pick(['3', '4', '3 + 2'])}; ${step}) {\n${block(inner, loops + 1, [{ name, type: 'int', final: true }])}\n${pad}}`);
          break;
        }
        case 7: {
          const condition = bool(2);
          const then = block(inner, loops);
          lines.push(`${pad}if (${condition}) {\n${then}\n${pad}}${random(2) ? ` else {\n${block(inner, loops)}\n${pad}}` : ''}`);
          break;
        }
        case 8: if (loops) lines.push(`${pad}if (${bool(1)}) {\n${inner}${pick(['break', 'continue'])};\n${pad}}`); break;
        case 9: lines.push(`${pad}assert ${chance(4) ? bool(1) : `(${bool(1)}) || true`};`); break;
        default: lines.push(`${pad}print(${random(3) ? any(2) : bool(2)});`);
      }
    }
    if (!lines.length) lines.push(`${pad}print(${any(1)});`);
    return lines;
  }
  const lines = [declaration('', 'int[]')!, declaration('', 'Integer[]')!, declaration('', 'int')!, declaration('', 'Integer')!];
  lines.push(...statements('', 0, 3 + random(5)));
  for (const { name, type } of scopes[0]) {
    if (type === 'int' || type === 'boolean') lines.push(`print(${name});`);
    else if (type === 'int[]') lines.push(`print(${name}[0]);`);
  }
  return [...functions.map((fn) => fn[0]), ...lines].join('\n');
}
