import { seededRandom } from '../testing/random';
import { GEN_LIMITS } from './genericlang';

/**
 * Random programs for the generics lab: structs with and without type parameters, two traits, up to four
 * generic functions that call each other, lists, loops with a counter, and a main program that prints numbers.
 * Nothing that is evaluated inside an argument prints or changes a list, so the order of evaluation is free.
 */
export function randomGenericSource(seed: number): string {
  const random = seededRandom(seed);
  for (;;) {
    const source = attempt(random);
    if (source.length <= GEN_LIMITS.source) return source;
  }
}

/** `int`, `P`, `Pair<A, B>`, `Wrap<T>`, `List<T>` or the name of a type parameter. */
interface Type { name: string; args: Type[] }
const plain = (name: string): Type => ({ name, args: [] });
const INT = plain('int');
const text = (type: Type): string => (type.args.length ? `${type.name}<${type.args.map(text).join(', ')}>` : type.name);
const same = (a: Type, b: Type): boolean => a.name === b.name && a.args.every((arg, index) => same(arg, b.args[index]));
const depthOf = (type: Type): number => (type.args.length ? 1 + Math.max(...type.args.map(depthOf)) : 0);
type By = Map<string, Type>;
const replace = (type: Type, by: By): Type => by.get(type.name) ?? { name: type.name, args: type.args.map((arg) => replace(arg, by)) };

interface Fields { params: string[]; fields: [string, Type][] }
const STRUCTS: Record<string, Fields> = {
  P: { params: [], fields: [['x', INT], ['y', INT]] },
  Pair: { params: ['A', 'B'], fields: [['first', plain('A')], ['second', plain('B')]] },
  Wrap: { params: ['T'], fields: [['level', INT], ['value', plain('T')]] },
};
const PRELUDE = `struct P { int x; int y; }
struct Pair<A, B> { A first; B second; }
struct Wrap<T> { int level; T value; }
trait Order { int before(Self a, Self b); }
trait Mix { Self mix(Self a, int k); int key(Self a); }
impl Order for int { int before(int a, int b) { return a < b; } }
impl Order for P { int before(P a, P b) { return a.x * 3 + a.y < b.x * 3 + b.y; } }
impl Mix for int { int mix(int a, int k) { return a * 2 + k; } int key(int a) { return a; } }
impl Mix for P { P mix(P a, int k) { return P(a.y, a.x + k); } int key(P a) { return a.x - a.y; } }
`;
interface Variable { name: string; type: Type; fixed?: boolean }
interface Signature { name: string; params: { name: string; bounds: string[] }[]; args: Type[]; result?: Type }

function attempt(random: (limit: number) => number): string {
  const pick = <T,>(items: readonly T[]) => items[random(items.length)];
  const made: Signature[] = [];
  let names = 0;

  function body(params: Signature['params'], start: Variable[], result: Type | undefined, count: number, main: boolean): string[] {
    const bounds = new Map(params.map((param) => [param.name, param.bounds]));
    const has = (type: Type, trait: string) => bounds.get(type.name)?.includes(trait) ?? (type.name === 'int' || type.name === 'P');
    const lines: string[] = [];
    // A function with a result may stand inside an argument, so it only computes.
    const acts = main || !result;

    /** Everything of the wanted type that can be read out of the variables through fields and elements. */
    function paths(wanted: Type, scope: Variable[]): string[] {
      const found: string[] = [];
      const walk = (code: string, type: Type, depth: number) => {
        if (same(type, wanted)) found.push(code);
        if (depth === 0) return;
        const struct = STRUCTS[type.name];
        if (struct) {
          const by: By = new Map(struct.params.map((name, index) => [name, type.args[index]]));
          struct.fields.forEach(([name, field]) => walk(`${code}.${name}`, replace(field, by), depth - 1));
        } else if (type.name === 'List') walk(`${code}[${random(9) ? 0 : random(3)}]`, type.args[0], depth - 1);
      };
      scope.forEach((variable) => walk(variable.name, variable.type, 3));
      return found;
    }
    function match(declared: Type, actual: Type, names: string[], by: By): boolean {
      if (names.includes(declared.name)) {
        const known = by.get(declared.name);
        if (known) return same(known, actual);
        by.set(declared.name, actual);
        return true;
      }
      return declared.name === actual.name && declared.args.every((arg, index) => match(arg, actual.args[index], names, by));
    }
    /** A type that can stand for a parameter with these bounds. */
    function anyType(wanted: string[], depth: number): Type {
      const own = params.filter((param) => wanted.every((trait) => param.bounds.includes(trait))).map((param) => plain(param.name));
      if (own.length && random(3)) return pick(own);
      if (wanted.length || depth <= 0 || random(2)) return random(2) ? INT : plain('P');
      const roll = random(5);
      if (roll === 0) return { name: 'List', args: [anyType([], depth - 1)] };
      return roll < 3 ? { name: 'Wrap', args: [anyType([], depth - 1)] } : { name: 'Pair', args: [anyType([], depth - 1), anyType([], depth - 1)] };
    }
    function call(callee: Signature, by: By, scope: Variable[], depth: number): string | undefined {
      for (const param of callee.params) {
        const known = by.get(param.name);
        if (known && !param.bounds.every((trait) => has(known, trait))) return undefined;
        if (!known) by.set(param.name, anyType(param.bounds, 1));
      }
      const args = callee.args.map((arg) => value(replace(arg, by), scope, depth - 1));
      return args.every((arg) => arg !== undefined) ? `${callee.name}(${args.join(', ')})` : undefined;
    }
    /** An expression of this type, or undefined when nothing in scope leads to one. */
    function value(type: Type, scope: Variable[], depth: number): string | undefined {
      const ready = paths(type, scope);
      if (ready.length && (depth <= 0 || random(3) === 0)) return pick(ready);
      if (depth > 0 && random(3) === 0) {
        for (const callee of made.filter((item) => item.result).sort(() => random(3) - 1)) {
          const by: By = new Map();
          if (!match(callee.result!, type, callee.params.map((param) => param.name), by)) continue;
          const code = call(callee, by, scope, depth);
          if (code) return code;
        }
      }
      if (type.name === 'int') {
        const roll = depth > 0 ? random(8) : 0;
        if (roll > 5) {
          const trait = roll === 6 ? 'Order' : 'Mix';
          const self = anyType([trait], 0);
          const a = value(self, scope, depth - 1);
          const b = value(self, scope, depth - 1);
          if (a && b) return trait === 'Order' ? `before(${a}, ${b})` : `key(${a})`;
        }
        const list = scope.find((variable) => variable.type.name === 'List');
        if (roll === 5 && list) return `len(${list.name})`;
        if (roll > 1) return `(${value(INT, scope, depth - 1)} ${pick(['+', '-', '*', '+', '<', '=='])} ${value(INT, scope, depth - 1)}) % ${7 + random(90)}`;
        if (roll === 1 && !random(4)) return `${random(20)} / ${value(INT, scope, 0)}`;
        return ready.length && random(3) ? pick(ready) : String(random(20));
      }
      if (type.name === 'List') {
        const items = Array.from({ length: 1 + random(3) }, () => value(type.args[0], scope, depth - 1));
        return items.every((item) => item !== undefined) ? `[${items.join(', ')}]` : ready.length ? pick(ready) : undefined;
      }
      const struct = STRUCTS[type.name];
      if (struct) {
        const by: By = new Map(struct.params.map((name, index) => [name, type.args[index]]));
        const parts = struct.fields.map(([, field]) => value(replace(field, by), scope, depth - 1));
        return parts.every((part) => part !== undefined) ? `${type.name}(${parts.join(', ')})` : ready.length ? pick(ready) : undefined;
      }
      if (depth > 0 && has(type, 'Mix') && random(2) && ready.length) return `mix(${pick(ready)}, ${value(INT, scope, 0)})`;
      return ready.length ? pick(ready) : undefined;
    }

    const block = (amount: number, outer: Variable[], indent: string, nesting: number) => {
      let scope = [...outer];
      for (let index = 0; index < amount; index++) {
        const roll = random(main ? 14 : 11);
        const variable = scope.length ? pick(scope) : undefined;
        if (roll < 4) {
          const type = anyType([], 2);
          const code = depthOf(type) < 3 ? value(type, scope, 2) : undefined;
          if (!code) continue;
          const name = `v${names++}`;
          lines.push(`${indent}${random(2) ? 'var' : text(type)} ${name} = ${code};`);
          scope = [...scope, { name, type }];
        } else if (roll < 6 && variable && !variable.fixed) {
          const code = value(variable.type, scope, 2);
          if (code) lines.push(`${indent}${variable.name} = ${code};`);
        } else if (roll === 6 && acts && variable?.type.name === 'List') {
          const code = value(variable.type.args[0], scope, 1);
          if (code) lines.push(`${indent}${random(2) ? `push(${variable.name}, ${code});` : `${variable.name}[${random(8) ? 0 : 1}] = ${code};`}`);
        } else if (roll === 7 && nesting) {
          lines.push(`${indent}if (${value(INT, scope, 1)}) {`);
          block(1 + random(2), scope, `${indent}  `, nesting - 1);
          lines.push(`${indent}}${random(2) ? ' else {' : ''}`);
          if (lines.at(-1)!.endsWith('else {')) {
            block(1, scope, `${indent}  `, nesting - 1);
            lines.push(`${indent}}`);
          }
        } else if (roll === 8 && nesting) {
          const counter = `i${names++}`;
          lines.push(`${indent}int ${counter} = 0;`, `${indent}while (${counter} < ${1 + random(3)}) {`);
          block(1 + random(2), [...scope, { name: counter, type: INT, fixed: true }], `${indent}  `, nesting - 1);
          lines.push(`${indent}  ${counter} = ${counter} + 1;`, `${indent}}`);
        } else if (roll === 9 && acts) {
          const action = made.filter((item) => !item.result);
          const code = action.length ? call(pick(action), new Map(), scope, 2) : undefined;
          if (code) lines.push(`${indent}${code};`);
        } else {
          const code = value(INT, scope, 2);
          if (code && acts) lines.push(`${indent}print(${code});`);
        }
      }
      return scope;
    };
    const scope = block(count, start, main ? '' : '  ', 1);
    if (result) {
      const code = value(result, scope, 2);
      lines.push(code ? `  return ${code};` : '');
    }
    if (main) scope.filter((variable) => variable.type.name !== 'int').forEach((variable) => paths(INT, [variable]).slice(0, 4).forEach((path) => lines.push(`print(${path});`)));
    return lines;
  }

  const functions: string[] = [];
  for (let index = 1 + random(4); index > 0; index--) {
    const params = ['T', 'U'].slice(0, 1 + random(2)).map((name) => ({ name, bounds: ['Order', 'Mix'].filter(() => random(3) === 0) }));
    const args = params.map((param): Type => {
      const own = plain(param.name);
      return pick([own, own, { name: 'List', args: [own] }, { name: 'Wrap', args: [own] }, { name: 'Pair', args: [own, random(2) ? INT : own] }]);
    });
    if (random(2)) args.push(random(2) ? INT : plain(params[0].name));
    const results: Type[] = [INT, plain(params[0].name), plain(params.at(-1)!.name), { name: 'Pair', args: [plain(params.at(-1)!.name), plain(params[0].name)] }, { name: 'Wrap', args: [plain(params[0].name)] }, { name: 'List', args: [plain(params[0].name)] }];
    const signature: Signature = { name: `f${functions.length}`, params, args, result: random(4) ? pick(results) : undefined };
    const start = args.map((type, at): Variable => ({ name: `a${at}`, type }));
    const code = body(params, start, signature.result, 1 + random(3), false);
    if (code.includes('')) continue;
    functions.push(`${signature.result ? text(signature.result) : 'void'} ${signature.name}<${params.map((param) => param.name + (param.bounds.length ? `: ${param.bounds.join(' + ')}` : '')).join(', ')}>(${start.map(({ name, type }) => `${text(type)} ${name}`).join(', ')}) {\n${code.join('\n')}\n}\n`);
    made.push(signature);
  }
  return `${PRELUDE}${functions.join('')}${body([], [], undefined, 5 + random(5), true).join('\n')}\nprint(0);\n`;
}
