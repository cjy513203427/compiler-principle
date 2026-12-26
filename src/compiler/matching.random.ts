import { seededRandom } from '../testing/random';

/** Random enums and one random match for the unit tests, and for the comparison with rustc. */
type Shape = { text: string; kind: 'i32' | 'u8' | 'bool' | 'enum' | 'tuple' | 'ref'; of?: Shape[]; variants?: { name: string; fields: Shape[] }[] };

const INT: Shape = { text: 'i32', kind: 'i32' };
const BYTE: Shape = { text: 'u8', kind: 'u8' };
const BOOL: Shape = { text: 'bool', kind: 'bool' };

export function randomMatch(seed: number, size = 5): string {
  const random = seededRandom(seed);
  const below = random;
  const chance = (part: number) => random(1000) < part * 1000;
  const pick = <X>(items: readonly X[]): X => items[below(items.length)]!;

  const enums: Shape[] = [];
  const lines: string[] = [];
  if (chance(0.15)) { enums.push({ text: 'Never', kind: 'enum', variants: [] }); lines.push('#[derive(Clone, Copy)]', 'enum Never {}'); }
  const type = (depth: number): Shape => {
    if (chance(0.8) && enums.length > 1) { const some = pick(enums); if (some.variants!.length && chance(0.6)) return some; }
    if (depth > 1 && chance(0.15)) { const to = type(depth - 1); return { text: `&'static ${to.text}`, kind: 'ref', of: [to] }; }
    if (depth > 1 && chance(0.12)) { const of = [type(depth - 1), type(depth - 1)]; return { text: `(${of.map(({ text }) => text).join(', ')})`, kind: 'tuple', of }; }
    return chance(0.6) && enums.length ? pick(enums) : pick([BOOL, BOOL, BYTE, INT]);
  };
  for (let index = 0, count = 1 + below(3); index < count; index++) {
    const name = 'ABC'[index]!;
    const own: Shape = { text: name, kind: 'enum', variants: [] };
    const variants = Array.from({ length: 1 + below(4) }, (_, number) => ({
      name: `${name}${number}`,
      fields: chance(0.45) ? Array.from({ length: 1 + below(2) }, (): Shape => (chance(0.12) ? { text: `&'static ${name}`, kind: 'ref', of: [own] } : type(2))) : [],
    }));
    own.variants = variants;
    lines.push('#[derive(Clone, Copy)]', `enum ${name} { ${variants.map((one) => one.name + (one.fields.length ? `(${one.fields.map(({ text }) => text).join(', ')})` : '')).join(', ')} }`);
    enums.push(own);
  }
  const count = 1 + below(3);
  const subject: Shape = count === 1 ? type(3) : (() => { const of = Array.from({ length: count }, () => type(2)); return { text: `(${of.map(({ text }) => text).join(', ')})`, kind: 'tuple' as const, of }; })();

  let names = 0;
  const number = (byte: boolean) => (chance(0.1) ? (byte ? 255 : -(2 ** 31)) : below(6) - (byte || chance(0.7) ? 0 : 3));
  /** `bare`: no names, as inside alternatives. `through`: Rust has gone through a reference by itself. */
  const pattern = (of: Shape, depth: number, bare: boolean, through: boolean, ints: string[], plain = 0.25): string => {
    if (depth <= 0 || chance(plain)) {
      if (bare || !chance(0.3)) return '_';
      const name = `n${names++}`;
      if (of.kind === 'i32') ints.push(through ? `*${name}` : name);
      return name;
    }
    if (chance(0.12)) return `(${Array.from({ length: 2 + below(2) }, () => pattern(of, depth - 1, true, through, ints, 0.1)).join(' | ')})`;
    switch (of.kind) {
      case 'bool': return String(chance(0.5));
      case 'i32': case 'u8': {
        const byte = of.kind === 'u8';
        const low = number(byte);
        if (chance(0.5)) return String(low);
        return chance(0.25) ? `${low}..` : chance(0.3) ? `..=${low}` : `${low}..=${Math.min(low + below(8), byte ? 255 : 2 ** 31 - 1)}`;
      }
      case 'tuple': return `(${of.of!.map((one) => pattern(one, depth - 1, bare, through, ints)).join(', ')})`;
      case 'ref': return through || chance(0.5) ? pattern(of.of![0]!, depth, bare, true, ints) : `&${pattern(of.of![0]!, depth - 1, bare, false, ints).replace(/^(-?\d*\.\..*|-?\d+\.\..*)$/, '($1)')}`;
      case 'enum': {
        if (!of.variants!.length) return '_';
        const one = pick(of.variants!);
        return `${of.text}::${one.name}${one.fields.length ? `(${one.fields.map((field) => pattern(field, depth - 1, bare, through, ints)).join(', ')})` : ''}`;
      }
    }
  };
  const arms = Array.from({ length: Math.max(1, size + below(4) - 2) }, (_, index) => {
    const ints: string[] = [];
    const text = chance(0.12) ? [0, 1].map(() => pattern(subject, 3, true, false, ints, 0.05)).join(' | ') : pattern(subject, 4, false, false, ints, 0.08);
    const guard = chance(0.15) ? (ints.length && chance(0.6) ? ` if ${pick(ints)} > ${below(4)}` : ' if flag') : '';
    return `        ${text}${guard} => ${ints.length && chance(0.4) ? pick(ints) : 100 + index},`;
  });
  if (chance(0.45)) arms.push(`        _ => ${100 + arms.length},`);

  const hopeless = (of: Shape, seen: Shape[] = []): boolean => of.kind === 'tuple' ? of.of!.some((one) => hopeless(one, seen))
    : of.kind === 'enum' && !seen.includes(of) && of.variants!.every(({ fields }) => fields.some((field) => hopeless(field, [...seen, of])));
  const value = (of: Shape, depth: number): string | undefined => {
    switch (of.kind) {
      case 'bool': return String(chance(0.5));
      case 'i32': case 'u8': return String(number(of.kind === 'u8'));
      case 'ref': { const to = value(of.of![0]!, depth); return to && `&${to}`; }
      case 'tuple': { const parts = of.of!.map((one) => value(one, depth - 1)); return parts.every((one) => one !== undefined) ? `(${parts.join(', ')})` : undefined; }
      case 'enum': {
        const possible = of.variants!.filter(({ fields }) => !fields.some((field) => hopeless(field)));
        if (!possible.length || depth < -4) return undefined;
        const one = pick(depth < 0 ? [...possible].sort((a, b) => a.fields.length - b.fields.length).slice(0, 1) : possible);
        const fields = one.fields.map((field) => value(field, depth - 1));
        return fields.every((field) => field !== undefined) ? `${of.text}::${one.name}${fields.length ? `(${fields.join(', ')})` : ''}` : undefined;
      }
    }
  };
  const prints = Array.from({ length: 5 }, () => value(subject, 3)).flatMap((one) => (one === undefined ? [] : [`    println!("{}", test(${one}, ${chance(0.5)}));`]));
  return [...lines, `fn test(v: ${subject.text}, flag: bool) -> i32 {`, '    match v {', ...arms, '    }', '}', 'fn main() {', ...prints, '}', ''].join('\n');
}
