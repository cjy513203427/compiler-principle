import { dice } from './macro.random';

interface Known {
  name: string;
  /** A number, or a function with so many parameters that gives a number. */
  params?: number;
  fixed?: boolean;
}

/**
 * Random programs for lab 64. Every one is also a JavaScript program, so Node can run the same text.
 * With `broken` one mistake is put in somewhere, mostly one that has to be reported before anything runs.
 */
export function randomLazyProgram(seed: number, broken = false): string {
  const below = dice(seed);
  const pick = <R>(items: readonly R[]) => items[below(items.length)];
  const NAMES = ['a', 'b', 'c', 'd', 'x', 'y', 'get', 'n1', 'f', 'g', 'h'] as const;
  const lines: string[] = [];
  let [functions, loops] = [0, 0];

  const numeral = (known: Known[]) => {
    const names = known.filter((item) => item.params === undefined);
    // A name nobody declared is no mistake in the text; JavaScript complains when it gets there.
    if (!below(40)) return pick(NAMES);
    return names.length && below(4) ? pick(names).name : String(below(9));
  };
  const args = (count: number, known: Known[]) => Array.from({ length: count }, () => numeral(known)).join(', ');
  const number = (known: Known[]): string => {
    const callable = known.filter((item) => item.params !== undefined);
    const kind = below(8);
    if (callable.length && kind < 3) {
      const { name, params } = pick(callable);
      return `${name}(${args(params!, known)})`;
    }
    if (kind < 5) return `${numeral(known)} ${pick(['+', '-'])} ${numeral(known)}`;
    if (kind === 5) return `${numeral(known)} * ${1 + below(3)}`;
    return numeral(known);
  };
  const truth = (known: Known[]) => `${numeral(known)} ${pick(['<', '>', '===', '!=='])} ${numeral(known)}`;
  /** Names of the inner scope hide those further out. */
  const hide = (known: Known[], own: Known[]) => [...known.filter((item) => !own.some((other) => other.name === item.name)), ...own];
  const fresh = (own: Known[]) => pick(NAMES.filter((name) => !own.some((item) => item.name === name)));

  const body = (indent: string, known: Known[], params: Known[], depth: number, loop: boolean) => {
    const own = [...params];
    const all = () => hide(known, own);
    for (let count = 1 + below(4); count > 0; count--) statement(indent, all, own, depth, true, loop);
    lines.push(`${indent}return ${number(all())};`);
  };
  const made = (indent: string, before: string, after: string, known: Known[], depth: number, count: number) => {
    functions++;
    const params: Known[] = [];
    while (params.length < count) params.push({ name: fresh(params) });
    lines.push(`${indent}${before}(${params.map((item) => item.name).join(', ')}) {`);
    body(`${indent}  `, known, params, depth + 1, false);
    lines.push(`${indent}}${after}`);
  };
  const statement = (indent: string, all: () => Known[], own: Known[], depth: number, top: boolean, loop: boolean) => {
    const kind = below(16);
    if (kind < 6 && functions < 12 && depth < 4 && own.length < 8) {
      const name = fresh(own);
      const params = below(3);
      if (kind < 3 && top) {
        made(indent, `function ${name}`, '', all().filter((item) => item.name !== name), depth, params);
        own.push({ name, params });
      } else {
        const known = all().filter((item) => item.name !== name);
        const given = args(params, known);
        const form = below(6);
        if (form === 0) made(indent, `const ${name} = function `, ';', known, depth, params);
        if (form === 1) made(indent, `const ${name} = (function `, ');', known, depth, params);
        if (form < 2) own.push({ name, params, fixed: true });
        if (form === 2) made(indent, `const ${name} = (function `, `)(${given});`, known, depth, params);
        if (form === 3) made(indent, `let ${name} = (function `, `(${given}));`, known, depth, params);
        if (form === 4) made(indent, `const ${name} = function `, `(${given});`, known, depth, params);
        if (form > 1 && form < 5) own.push({ name, fixed: form !== 3 });
        if (form === 5) made(indent, '!function ', `(${args(params, all())});`, all(), depth, params);
      }
    } else if (kind < 9 && own.length < 8) {
      const name = fresh(own);
      const fixed = !below(2);
      lines.push(`${indent}${fixed ? 'const' : 'let'} ${name} = ${number(all().filter((item) => item.name !== name))};`);
      own.push({ name, fixed });
    } else if (kind < 11) {
      const targets = all().filter((item) => item.params === undefined && (!item.fixed || !below(12)));
      if (targets.length) lines.push(`${indent}${pick(targets).name} = ${number(all())};`);
    } else if (kind === 11 && !loop && loops < 3) {
      loops++;
      const counter = `i${loops}`;
      lines.push(`${indent}let ${counter} = 0;`, `${indent}while (${counter} < ${1 + below(3)}) {`);
      const inner: Known[] = [];
      for (let count = 1 + below(2); count > 0; count--) statement(`${indent}  `, () => hide(all(), inner), inner, depth, false, true);
      lines.push(`${indent}  ${counter} = ${counter} + 1;`, `${indent}}`);
    } else if (kind === 12) {
      lines.push(`${indent}if (${truth(all())}) {`);
      const inner: Known[] = [];
      statement(`${indent}  `, () => hide(all(), inner), inner, depth, false, loop);
      if (!below(2)) {
        lines.push(`${indent}} else {`);
        const other: Known[] = [];
        statement(`${indent}  `, () => hide(all(), other), other, depth, false, loop);
      }
      lines.push(`${indent}}`);
    } else {
      lines.push(`${indent}print(${number(all())});`);
    }
  };
  const own: Known[] = [];
  for (let count = 3 + below(5); count > 0; count--) statement('', () => own, own, 0, true, false);
  lines.push(`print(${number(own)});`);

  if (broken) {
    const at = below(lines.length);
    const indent = /^ */.exec(lines[at])![0];
    const kind = below(6);
    if (kind === 0) lines.splice(at, 0, `${indent}let twice = 1;`, `${indent}const twice = 2;`);
    if (kind === 1) lines.splice(at, 0, `${indent}const empty;`);
    if (kind === 2) lines.splice(at, 0, `${indent}print(1 + );`);
    if (kind === 3) lines.splice(at, 0, `${indent}print((1 + 2);`);
    if (kind === 4) lines.splice(at, 1);
    if (kind === 5) lines.splice(at, 0, `${indent}let while = 3;`);
  }
  return lines.join('\n');
}
