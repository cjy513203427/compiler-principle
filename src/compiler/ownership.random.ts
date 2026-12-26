import { seededRandom } from '../testing/random';
import { analyzeOwnership } from './ownership';

const START = `struct File(&'static str);
impl Drop for File { fn drop(&mut self) { println!("close {}", self.0); } }
struct Note(&'static str);
struct Pair { a: File, b: File }
struct Mixed { n: i32, f: File, t: Note }
struct Deep { p: Pair, f: File }
struct Own { f: File }
impl Drop for Own { fn drop(&mut self) { println!("own {}", self.f.0); } }
fn eat(f: File) { println!("eat {}", f.0); }
fn keep(f: File, g: File) -> File { if ask() { return g; } f }
fn part(p: Pair) -> File { p.b }
fn both(a: File, b: File) -> Pair { Pair { b, a } }
fn look(f: &File) -> i32 { println!("look {}", f.0); 1 }
fn read(n: Note) { println!("read {}", n.0); }
`;
type Type = 'File' | 'Note' | 'Pair' | 'Mixed' | 'Deep' | 'Own';
type Variable = { name: string; type: Type };
const FIELDS: Record<Type, [name: string, type: Type][]> = {
  File: [], Note: [], Pair: [['a', 'File'], ['b', 'File']], Mixed: [['f', 'File'], ['t', 'Note']], Deep: [['p', 'Pair'], ['f', 'File']], Own: [['f', 'File']],
};
const TYPES: Type[] = ['File', 'File', 'File', 'Pair', 'Pair', 'Note', 'Mixed', 'Deep', 'Own'];

/** Random small Rust programs for the tests of lab 88 and for comparing it with rustc. Every File has a label of its own. */
export function randomRust(seed: number, size: number, { numbers = false } = {}): string {
  const random = seededRandom(seed);
  for (let skip = 0; skip < 5; skip++) random(2);
  const chance = (percent: number) => random(100) < percent;
  const pick = <Item>(items: Item[]) => items[random(items.length)]!;
  let names = 0;
  let labels = 0;
  /** Every variable and field with this type. A field of Own can't move, so it is chosen less often. */
  const places = (variables: Variable[], wanted: Type) => {
    const inside = (path: string, type: Type): string[] => [
      ...(type === wanted ? [path] : []),
      ...(type === 'Own' && chance(80) ? [] : FIELDS[type].flatMap(([field, of]) => inside(`${path}.${field}`, of))),
    ];
    return variables.flatMap(({ name, type }) => inside(name, type));
  };
  const value = (variables: Variable[], type: Type, depth = 0): string => {
    const there = places(variables, type);
    if (there.length && chance(50)) return pick(there);
    const file = () => value(variables, 'File', depth + 1);
    const pair = () => value(variables, 'Pair', depth + 1);
    if (type === 'Note') return `Note("n${labels++}")`;
    if (type === 'Mixed') return `Mixed { n: ${labels++}, f: ${file()}, t: ${value(variables, 'Note', depth + 1)} }`;
    if (type === 'Own') return `Own { f: ${file()} }`;
    if (type === 'Deep') return `Deep { p: ${pair()}, f: ${file()} }`;
    if (type === 'Pair') return pick([() => `both(${file()}, ${file()})`, () => `Pair { a: ${file()}, b: ${file()} }`, () => `Pair { b: ${file()}, a: ${file()} }`])();
    if (depth < 2 && chance(12)) return `keep(${file()}, ${file()})`;
    if (depth < 2 && chance(10)) return `part(${pair()})`;
    return `File("${labels++}")`;
  };
  const test = (variables: Variable[]) => {
    const there = places(variables, 'File');
    if (!there.length || chance(80)) return 'ask()';
    return pick([`ask() && look(&${pick(there)}) == 1`, `look(&${pick(there)}) == 1 || ask()`, `look(&File("t${labels++}")) == 1 && ask()`]);
  };
  const wide = (variables: Variable[], type: Type) =>
    chance(12) ? `if ${test(variables)} { ${value(variables, type)} } else { ${chance(10) ? 'return;' : value(variables, type)} }` : value(variables, type);
  const block = (outer: Variable[], depth: number, loop: boolean, budget: number, indent: string): string => {
    const variables = [...outer];
    const lines: string[] = [];
    const inner = (inLoop: boolean) => block(variables, depth + 1, inLoop, 1 + random(3), `${indent}    `);
    const mut = (percent: number) => (chance(percent) ? 'mut ' : '');
    const statement = (): boolean => {
      if (numbers && variables.some(({ type }) => type === 'Mixed') && chance(20)) {
        const { name } = pick(variables.filter(({ type }) => type === 'Mixed'));
        lines.push(pick([() => `${name}.n = ${random(9)};`, () => `${name}.n += ${random(9)};`, () => `${name}.n = if ${test(variables)} { ${random(9)} } else { ${name}.n };`, () => `println!("{}", ${name}.n);`])());
        return true;
      }
      const kind = variables.length ? random(100) : 0;
      if (kind < 28) {
        const variable: Variable = { name: `v${names++}`, type: pick(TYPES) };
        lines.push(chance(15) ? `let ${mut(40)}${variable.name}: ${variable.type};` : `let ${mut(40)}${variable.name} = ${wide(variables, variable.type)};`);
        variables.push(variable);
      } else if (kind < 42) {
        const { name, type } = pick(variables);
        const [target, of] = pick<[string, Type]>([[name, type], ...FIELDS[type].map(([field, inside]): [string, Type] => [`${name}.${field}`, inside])]);
        lines.push(`${target} = ${wide(variables, of)};`);
      } else if (kind < 58) {
        const file = () => value(variables, 'File');
        lines.push(pick([() => `eat(${file()});`, () => `drop(${file()});`, () => `keep(${file()}, ${file()});`, () => `read(${value(variables, 'Note')});`])());
      } else if (kind < 63) {
        lines.push(chance(50) ? `let _ = ${value(variables, pick(TYPES))};` : `drop(${value(variables, pick(TYPES))});`);
      } else if (kind < 71) {
        const there = (['Pair', 'Mixed', 'Deep'] as const).flatMap((type) => places(variables, type).map((place) => ({ type, place })));
        const { type, place } = there.length && chance(70) ? pick(there) : { type: pick<Type>(['Pair', 'Mixed', 'Deep']), place: '' };
        const from = place || value(variables, type);
        const fresh: Variable[] = [];
        const fields = FIELDS[type].flatMap(([field, of]) => {
          if (chance(35)) return chance(50) ? [`${field}: _`] : [];
          fresh.push({ name: `v${names++}`, type: of });
          return [`${field}: ${mut(20)}${fresh.at(-1)!.name}`];
        });
        const rest = type === 'Mixed' || fields.length < FIELDS[type].length || chance(20) ? ['..'] : [];
        lines.push(`let ${type} { ${[...fields, ...rest].join(', ')} } = ${from};`);
        variables.push(...fresh);
      } else if (kind < 76) {
        const there = places(variables, 'File');
        if (there.length) lines.push(chance(50) ? `look(&${pick(there)});` : `println!("see {}", ${pick(there)}.0);`);
      } else if (depth > 2) {
        return true;
      } else if (kind < 89) {
        lines.push(`if ${test(variables)} {`, inner(loop), ...(chance(40) ? ['} else {', inner(loop)] : []), '}');
      } else if (kind < 94) {
        lines.push(`while ${test(variables)} {`, inner(true), '}');
      } else if (kind < 97 && loop) {
        lines.push(chance(60) ? 'break;' : 'continue;');
        return false;
      } else if (depth) {
        lines.push('return;');
        return false;
      }
      return true;
    };
    for (let count = 0; count < budget && statement(); count++);
    return lines.map((line) => (line.startsWith(`${indent}    `) || !line ? line : `${indent}${line}`)).join('\n');
  };
  const answers = Array.from({ length: 12 }, () => (chance(55) ? 1 : 0));
  return `// ask = ${answers.join(' ')}\n${START}fn main() {\n${block([], 0, false, size, '    ')}\n}\n`;
}

/** Replaces what Rust complains about, line by line, so that most of the programs can run. */
export function repairRust(source: string): string {
  let text = source;
  for (let round = 0; round < 60; round++) {
    const result = analyzeOwnership(text);
    if (!result.ok || !result.analysis.rust.length) return text;
    const lines = text.split('\n');
    const at = result.analysis.rust[0]!.line - 1;
    const line = lines[at]!;
    const [, declared] = /^(\s*let (?:mut )?v\d+)(?:: \w+)? = /.exec(line) ?? [];
    if (declared) {
      // The variable keeps its type: only the places on the right are replaced, or everything if the types don't fit.
      lines[at] = `${declared} = ${line.slice(line.indexOf('=') + 1).trim().replace(/\bv\d+(\.\w+)*/g, 'File("r")')}`;
      if (!analyzeOwnership(lines.join('\n')).ok) lines[at] = `${declared} = File("r");`;
    } else if (/[{}]\s*$/.test(line)) return text;
    else lines[at] = line.replace(/\S.*/, 'eat(File("d"));');
    if (lines[at] === line || !analyzeOwnership(lines.join('\n')).ok) return text;
    text = lines.join('\n');
  }
  return text;
}
