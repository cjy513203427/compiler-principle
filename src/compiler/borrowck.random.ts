import { seededRandom } from '../testing/random';
import { checkBorrows, type BorrowRule } from './borrowck';

const START = `struct Pair { a: i32, b: i32 }
struct View<'a> { r: &'a i32 }
struct Hold<'a> { r: &'a mut i32 }
struct Guard<'a> { r: &'a mut i32 }
impl Drop for Guard<'_> { fn drop(&mut self) { *self.r = 0; } }
struct Two<'a, 'b>(&'a mut i32, &'b i32);
fn see(_: &i32) {}
fn add(p: &mut i32, n: i32) { *p += n; }
fn mix(p: &mut i32, q: &i32) { *p += *q; }
fn same(x: &i32) -> &i32 { x }
fn own(x: &mut i32) -> &mut i32 { x }
fn read(x: &mut i32) -> &i32 { x }
fn first<'a, 'b>(x: &'a i32, y: &'b i32) -> &'a i32 { if *y == 0 { return x; } x }
fn either<'a>(x: &'a i32, y: &'a i32) -> &'a i32 { if ask() { return x; } y }
fn one<'a>(x: &'a mut i32, y: &'a mut i32) -> &'a mut i32 { if ask() { return x; } y }
fn part(p: &mut Pair) -> &mut i32 { &mut p.a }
fn open<'a>(v: View<'a>) -> &'a i32 { v.r }
fn put<'a>(to: &mut &'a i32, x: &'a i32) { *to = x; }
fn inner<'a, 'b>(x: &'a &'b i32) -> &'a i32 { *x }
`;
type Type = 'int' | 'Pair' | '&int' | '&mut int' | '&Pair' | '&mut Pair' | 'View' | 'Hold' | 'Guard' | 'Two' | '&&int' | '&mut &int';
type Variable = { name: string; type: Type; mutable: boolean };
const LETS: Type[] = ['int', 'int', 'int', 'Pair', '&int', '&int', '&int', '&mut int', '&mut int', '&mut int', '&mut int', '&Pair', '&mut Pair', '&mut Pair', 'View', 'Hold', 'Guard', 'Two', '&&int', '&mut &int'];
/** How a type is written with two lifetimes. */
const written = (type: Type, a: string, b: string): string => ({
  int: 'i32', Pair: 'Pair', '&int': `&${a} i32`, '&mut int': `&${a} mut i32`, '&Pair': `&${a} Pair`, '&mut Pair': `&${a} mut Pair`, View: `View<${a || "'_"}>`, Hold: `Hold<${a || "'_"}>`, Guard: `Guard<${a || "'_"}>`,
  Two: `Two<${a || "'_"}, ${b || "'_"}>`, '&&int': `&${a} &${b} i32`, '&mut &int': `&${a} mut &${b} i32`,
}[type].replace('&  ', '&').replace('& ', '&').replaceAll(' & i32', ' &i32'));

/** Random functions that lend, for the tests of lab 89 and for comparing it with rustc. */
export function randomBorrows(seed: number, size: number): string {
  const random = seededRandom(seed);
  for (let skip = 0; skip < 5; skip++) random(2);
  const chance = (percent: number) => random(100) < percent;
  const pick = <Item>(items: Item[]) => items[random(items.length)]!;
  let names = 0;
  const of = (variables: Variable[], ...types: Type[]) => variables.filter(({ type }) => types.includes(type));
  /** Places that hold a number. For writing, those behind a `&T` and variables without `mut` are left out. */
  const numbers = (variables: Variable[], write: boolean): string[] => variables.flatMap(({ name, type, mutable }) => {
    const may = !write || mutable;
    switch (type) {
      case 'int': return may ? [name] : [];
      case 'Pair': return may ? [`${name}.a`, `${name}.b`] : [];
      case '&mut int': return [`*${name}`];
      case '&mut Pair': return [`${name}.a`, `${name}.b`];
      case 'Hold': case 'Guard': return may ? [`*${name}.r`] : [];
      case '&int': return write ? [] : [`*${name}`];
      case '&Pair': return write ? [] : [`${name}.a`, `${name}.b`];
      case 'View': return write ? [] : [`*${name}.r`];
      case '&&int': return write ? [] : [`**${name}`];
      case '&mut &int': return write ? [] : [`**${name}`];
      default: return may ? [`*${name}.0`] : [];
    }
  });
  const value = (variables: Variable[], type: Type, depth = 0): string => {
    const there = of(variables, type);
    if (there.length && chance(type === 'int' ? 45 : 35)) return pick(there).name;
    const next = (other: Type) => value(variables, other, depth + 1);
    const readable = numbers(variables, false);
    const writable = numbers(variables, true);
    const deep = depth > 1;
    switch (type) {
      case 'int': return readable.length && chance(60) ? pick(readable) : !deep && chance(20) ? `${next('int')} + ${next('int')}` : String(random(9));
      case 'Pair': return `Pair { a: ${next('int')}, b: ${next('int')} }`;
      case '&int': {
        const kind = random(100);
        if (kind < 50 && readable.length) return `&${pick(readable)}`;
        if (kind < 58 && !deep) return `same(${next('&int')})`;
        if (kind < 63 && !deep) return `first(${next('&int')}, ${next('&int')})`;
        if (kind < 68 && !deep) return `either(${next('&int')}, ${next('&int')})`;
        if (kind < 72 && !deep) return `read(${next('&mut int')})`;
        if (kind < 75 && !deep) return `open(${next('View')})`;
        if (kind < 78 && !deep) return `inner(${next('&&int')})`;
        const views = of(variables, 'View');
        if (kind < 86 && views.length) return `${pick(views).name}.r`;
        const twice = of(variables, '&&int', '&mut &int');
        if (kind < 94 && twice.length) return `*${pick(twice).name}`;
        return readable.length ? `&${pick(readable)}` : `&${random(9)}`;
      }
      case '&mut int': {
        const kind = random(100);
        if (kind < 60 && writable.length) return `&mut ${pick(writable)}`;
        if (kind < 70 && !deep) return `own(${next('&mut int')})`;
        if (kind < 76 && !deep) return `one(${next('&mut int')}, ${next('&mut int')})`;
        if (kind < 82 && !deep) return `part(${next('&mut Pair')})`;
        const holds = of(variables, 'Hold');
        if (kind < 90 && holds.length) return `${pick(holds).name}.r`;
        return writable.length ? `&mut ${pick(writable)}` : `&mut ${random(9)}`;
      }
      case '&Pair': { const pairs = [...of(variables, 'Pair').map(({ name }) => `&${name}`), ...of(variables, '&mut Pair').map(({ name }) => `&*${name}`)]; return pairs.length ? pick(pairs) : `&${next('Pair')}`; }
      case '&mut Pair': { const pairs = [...of(variables, 'Pair').filter(({ mutable }) => mutable).map(({ name }) => `&mut ${name}`), ...of(variables, '&mut Pair').map(({ name }) => `&mut *${name}`)]; return pairs.length ? pick(pairs) : `&mut ${next('Pair')}`; }
      case 'View': return `View { r: ${next('&int')} }`;
      case 'Hold': return `Hold { r: ${next('&mut int')} }`;
      case 'Guard': return `Guard { r: ${next('&mut int')} }`;
      case 'Two': return `Two(${next('&mut int')}, ${next('&int')})`;
      case '&&int': { const all = of(variables, '&int'); return all.length ? `&${pick(all).name}` : `&${next('&int')}`; }
      default: { const all = of(variables, '&int').filter(({ mutable }) => mutable); return all.length ? `&mut ${pick(all).name}` : `&mut ${next('&int')}`; }
    }
  };
  const count = random(4);
  const params: Variable[] = Array.from({ length: count }, () => ({ name: `v${names++}`, type: pick<Type>(['&int', '&int', '&mut int', '&mut int', '&mut Pair', '&Pair', 'View', 'Hold', 'Guard', '&mut &int', 'int', 'Two']), mutable: chance(40) }));
  const lives = chance(45) ? ["'a"] : ["'a", "'b", "'b", "'a", ''];
  const typed = params.map(({ name, type, mutable }) => `${mutable ? 'mut ' : ''}${name}: ${written(type, pick(lives), pick(lives))}`);
  const result: Type | undefined = chance(65) ? pick<Type>(['&int', '&int', '&mut int', '&mut int', 'View', 'Hold', 'int', '&mut Pair']) : undefined;
  const test = (variables: Variable[]) => (chance(70) ? 'ask()' : `${value(variables, 'int', 1)} == ${value(variables, 'int', 1)}`);
  const block = (outer: Variable[], depth: number, loop: boolean, budget: number, indent: string): string => {
    const variables = [...outer];
    const lines: string[] = [];
    const inner = (again: boolean) => block(variables, depth + 1, again, 1 + random(3), `${indent}    `);
    const statement = (): boolean => {
      const kind = variables.length ? random(100) : 0;
      if (kind < 30) {
        const variable: Variable = { name: `v${names++}`, type: pick(LETS), mutable: chance(75) };
        const start = `let ${variable.mutable ? 'mut ' : ''}${variable.name}`;
        const wide = chance(10) ? `if ${test(variables)} { ${value(variables, variable.type)} } else { ${value(variables, variable.type)} }` : value(variables, variable.type);
        lines.push(chance(12) ? `${start}: ${written(variable.type, chance(15) ? "'a" : '', '')};` : chance(20) ? `${start}: ${written(variable.type, chance(15) ? "'a" : '', '')} = ${wide};` : `${start} = ${wide};`);
        variables.push(variable);
      } else if (kind < 44) {
        const all = variables.filter(({ mutable }) => mutable);
        const { name, type } = pick(all.length ? all : variables);
        lines.push(`${name} = ${value(variables, type)};`);
      } else if (kind < 54) {
        const all = numbers(variables, true);
        if (all.length) lines.push(`${pick(all)} ${chance(30) ? '+=' : '='} ${value(variables, 'int')};`);
      } else if (kind < 58) {
        const all = of(variables, '&mut &int');
        if (all.length) lines.push(chance(60) ? `*${pick(all).name} = ${value(variables, '&int')};` : `put(${value(variables, '&mut &int')}, ${value(variables, '&int')});`);
      } else if (kind < 61) {
        const all = of(variables, 'View').filter(({ mutable }) => mutable);
        if (all.length) lines.push(`${pick(all).name}.r = ${value(variables, '&int')};`);
      } else if (kind < 78) {
        lines.push(pick([() => `see(${value(variables, '&int')});`, () => { const all = numbers(variables, true); return `add(${value(variables, '&mut int')}, ${all.length && chance(12) ? `{ ${pick(all)} = ${value(variables, 'int')}; ${value(variables, 'int')} }` : value(variables, 'int')});`; }, () => `mix(${value(variables, '&mut int')}, ${value(variables, '&int')});`,
          () => { const all = numbers(variables, false); return all.length ? `println!("{}", ${pick(all)});` : 'println!("-");'; }])());
      } else if (kind < 80 && result && result !== 'int') {
        // Returned on one way, which only the rule by paths tells from the others.
        const name = `v${names++}`;
        lines.push(`let ${name}${chance(40) ? `: ${written(result, '', '')}` : ''} = ${value(variables, result)};`, `if ${test(variables)} { return ${name}; }`);
        if (chance(50)) variables.push({ name, type: result, mutable: false });
      } else if (kind < 81) {
        lines.push(`drop(${value(variables, pick<Type>(['Guard', 'Hold', 'View', 'Pair', '&mut int']))});`);
      } else if (depth > 1) {
        return true;
      } else if (kind < 90) {
        lines.push(`if ${test(variables)} {`, inner(loop), ...(chance(40) ? ['} else {', inner(loop)] : []), '}');
      } else if (kind < 94) {
        lines.push(chance(70) ? `while ${test(variables)} {` : 'loop {', inner(true), '}');
      } else if (kind < 96) {
        lines.push('{', inner(loop), '}');
      } else if (kind < 98 && loop) {
        lines.push(chance(60) ? 'break;' : 'continue;');
        return false;
      } else if (depth) {
        lines.push(result ? `return ${value(variables, result)};` : 'return;');
        return false;
      }
      return true;
    };
    for (let round = 0; round < budget && statement(); round++);
    if (!depth && result) lines.push(value(variables, result));
    return lines.map((line) => (line.startsWith(`${indent}    `) || !line ? line : `${indent}${line}`)).join('\n');
  };
  const body = block(params, 0, false, size, '    ');
  const returns = result ? ` -> ${written(result, lives.length > 1 ? pick(["'a", "'a", "'b"]) : "'a", "'b")}` : '';
  const bounds = chance(25) ? "'a: 'b, 'b" : "'a, 'b";
  // Something to call it with, and a look at what it left behind.
  const setup: string[] = [];
  const after: string[] = [];
  const given = params.map(({ type }, index) => {
    const number = () => { const name = `n${setup.length}`; setup.push(`let mut ${name} = ${index + 2};`); after.push(name); return name; };
    const pair = () => { const name = `n${setup.length}`; setup.push(`let mut ${name} = Pair { a: ${index + 2}, b: ${index + 5} };`); after.push(`${name}.a`, `${name}.b`); return name; };
    switch (type) {
      case 'int': return String(index + 2);
      case '&int': return `&${number()}`;
      case '&mut int': return `&mut ${number()}`;
      case '&Pair': return `&${pair()}`;
      case '&mut Pair': return `&mut ${pair()}`;
      case 'View': return `View { r: &${number()} }`;
      case 'Hold': return `Hold { r: &mut ${number()} }`;
      case 'Guard': return `Guard { r: &mut ${number()} }`;
      case 'Two': return `Two(&mut ${number()}, &${number()})`;
      default: { const name = number(); const held = `n${setup.length}`; setup.push(`let mut ${held} = &${name};`); return `&mut ${held}`; }
    }
  });
  const shown = { int: ['r'], '&int': ['*r'], '&mut int': ['*r'], View: ['*r.r'], Hold: ['*r.r'], '&mut Pair': ['r.a', 'r.b'] } as Partial<Record<Type, string[]>>;
  const prints = (places: string[]) => places.map((place) => `    println!("{}", ${place});`);
  const main = [...setup.map((line) => `    ${line}`), `    ${result ? 'let r = ' : ''}test(${given.join(', ')});`, ...prints(result ? shown[result]! : []), ...prints(after)].join('\n');
  const answers = Array.from({ length: 12 }, () => (chance(45) ? 1 : 0));
  return `// ask = ${answers.join(' ')}\n${START}fn test<${bounds}>(${typed.join(', ')})${returns} {\n${body}\n}\nfn main() {\n${main}\n}\n`;
}

/** Leaves out the lines that a rule complains about, so that more of the programs pass or fail for one reason only. */
export function trimBorrows(source: string, rule: BorrowRule): string {
  let text = source;
  for (let round = 0; round < 40; round++) {
    const result = checkBorrows(text);
    if (!result.ok) return text;
    const { moves, functions } = result.analysis;
    const lines = text.split('\n');
    const bad = [...moves, ...functions.flatMap(({ issues }) => issues[rule])].flatMap((issue) => [issue.line, issue.later ?? issue.line]);
    const next = [...new Set(bad)].filter((line) => /;$/.test(lines[line - 1]!)).map((line) => lines.filter((_, index) => index !== line - 1).join('\n')).find((without) => checkBorrows(without).ok);
    if (!next) return text;
    text = next;
  }
  return text;
}
