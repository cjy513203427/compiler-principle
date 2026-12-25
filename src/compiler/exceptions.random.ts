// Random programs for the tests of lab 80. Every loop counts, and methods only call methods further down, so all of them end.

export function randomExceptions(random: () => number, rethrows = false): string {
  const pick = <V>(items: readonly V[]) => items[Math.floor(random() * items.length)];
  const chance = (p: number) => random() < p;
  const classes = ['A', 'B', 'C', 'D'];
  const all = [...classes, 'A', 'B', 'C', 'RuntimeException', 'ArithmeticException', 'Exception', 'Throwable', 'Error', 'IllegalStateException'];
  const lines = ['class A extends Exception { }', 'class B extends A { }', `class C extends ${pick(['Exception', 'Throwable', 'B'])} { }`, `class D extends ${pick(['RuntimeException', 'IllegalStateException', 'C'])} { }`, 'class Main {'];
  const count = 1 + Math.floor(random() * 3);
  const heads = Array.from({ length: count }, (_, number) => ({
    name: `f${number}`, result: pick(['int', 'int', 'boolean', 'void']),
    throws: Array.from({ length: pick([0, 0, 1, 1, 2]) }, () => pick(all)),
  }));
  let names = 0;
  let budget = 0;
  type Scope = { ints: string[]; flags: string[]; caught: { name: string; type: string }[]; loop: boolean; result: string; level: number; after: number };
  function int(scope: Scope, depth = 0): string {
    const roll = random();
    const calls = heads.slice(scope.after).filter((head) => head.result === 'int');
    if (depth > 2 || roll < 0.3) return String(pick([0, 1, 2, 3, 5, 7, 100, 127, 200, 40000, 100000]));
    if (roll < 0.65 && scope.ints.length) return pick(scope.ints);
    if (roll < 0.78 && calls.length) return `${pick(calls).name}(${int(scope, depth + 1)}, ${flag(scope, depth + 1)})`;
    if (roll < 0.82 && scope.ints.length) return `${pick(scope.ints)}${pick(['++', '--'])}`;
    if (roll < 0.85) return `-(${int(scope, depth + 1)})`;
    return `(${int(scope, depth + 1)} ${pick(['+', '-', '*', '/', '%'])} ${int(scope, depth + 1)})`;
  }
  function flag(scope: Scope, depth = 0): string {
    const roll = random();
    const calls = heads.slice(scope.after).filter((head) => head.result === 'boolean');
    if (roll < 0.08) return pick(['true', 'false']);
    if (roll < 0.2 && scope.flags.length) return pick(scope.flags);
    if (roll < 0.3 && calls.length) return `${pick(calls).name}(${int(scope, depth + 1)}, true)`;
    if (depth < 2 && roll < 0.4) return `(${flag(scope, depth + 1)} ${pick(['&&', '||'])} ${flag(scope, depth + 1)})`;
    if (roll < 0.45) return `!(${flag(scope, depth + 1)})`;
    return `${int(scope, depth + 1)} ${pick(['==', '!=', '<', '<=', '>', '>='])} ${int(scope, depth + 1)}`;
  }
  const thrown = (scope: Scope) => (scope.caught.length && chance(0.4) ? pick(scope.caught).name : `new ${pick(all)}()`);
  function block(scope: Scope, most: number): string[] {
    const inner = { ...scope, ints: [...scope.ints], flags: [...scope.flags], level: scope.level + 1 };
    const out: string[] = [];
    const size = chance(0.08) ? 0 : 1 + Math.floor(random() * most);
    for (let at = 0; at < size; at++) out.push(...statement(inner));
    return out.map((line) => `  ${line}`);
  }
  function statement(scope: Scope): string[] {
    if (rethrows && budget > 0 && scope.caught.length && chance(0.5)) {
      budget--;
      const { name, type } = pick(scope.caught);
      return [chance(0.5) ? `throw ${name};` : `${name} = new ${type}();`];
    }
    const roll = random();
    if (--budget < 0 || scope.level > 5 || roll < 0.16) return [`System.out.println(${pick([() => int(scope), () => flag(scope), () => `"${pick(['a', 'b', 'c'])}"`])()});`];
    if (roll < 0.24) {
      const name = `v${names++}`;
      const line = chance(0.75) ? `int ${name} = ${int(scope)};` : `boolean ${name} = ${flag(scope)};`;
      (line.startsWith('int') ? scope.ints : scope.flags).push(name);
      return [line];
    }
    if (roll < 0.33 && scope.ints.length) return [pick([() => `${pick(scope.ints)} = ${int(scope)};`, () => `${pick(scope.ints)} ${pick(['+=', '-=', '*=', '/='])} ${int(scope)};`, () => `${pick(scope.ints)}++;`])()];
    if (roll < 0.36 && scope.caught.length) {
      const { name, type } = pick(scope.caught);
      return [`${name} = new ${type}();`];
    }
    if (roll < 0.43) {
      const call = heads.slice(scope.after);
      return call.length ? [`${pick(call).name}(${int(scope)}, ${flag(scope)});`] : [`System.out.println(${int(scope)});`];
    }
    if (roll < 0.5) return [`throw ${thrown(scope)};`];
    if (roll < 0.56) return [scope.result === 'void' ? 'return;' : `return ${scope.result === 'int' ? int(scope) : flag(scope)};`];
    if (roll < 0.61 && scope.loop) return [`${pick(['break', 'continue'])};`];
    if (roll < 0.71) return [`if (${flag(scope)}) {`, ...block(scope, 2), ...(chance(0.4) ? ['} else {', ...block(scope, 2)] : []), '}'];
    if (roll < 0.77) {
      const name = `i${names++}`;
      const body = block({ ...scope, loop: true, ints: [...scope.ints] }, 3);
      const forever = chance(0.4);
      return [`int ${name} = 0;`, `while (${forever ? 'true' : `${name} < ${pick([1, 2, 3])}`}) {`, `  ${name}++;`, ...(forever ? [`  if (${name} > 2) break;`] : []), ...body, '}'];
    }
    const catches = pick([0, 1, 1, 2, 3]);
    const lines = ['try {', ...block(scope, 3)];
    for (let at = 0; at < catches; at++) {
      const name = `e${names++}`;
      const types = chance(0.15) ? pick([['A', 'RuntimeException'], ['B', 'Error'], ['A', 'Error', 'IllegalStateException']]) : [pick(all)];
      const body = block({ ...scope, caught: types.length > 1 ? scope.caught : [...scope.caught, { name, type: types[0] }] }, 2);
      lines.push(`} catch (${types.join(' | ')} ${name}) {`, ...(chance(0.25) ? [`  throw ${name};`] : body));
    }
    if (!catches || chance(0.45)) lines.push('} finally {', ...block(scope, 2));
    return [...lines, '}'];
  }
  heads.forEach((head, number) => {
    budget = 9;
    const scope: Scope = { ints: ['a'], flags: ['b'], caught: [], loop: false, result: head.result, level: 0, after: number + 1 };
    const body = block(scope, 4);
    const last = head.result === 'void' || chance(0.1) ? [] : [`    return ${head.result === 'int' ? pick(['a', '1']) : 'b'};`];
    lines.push(`  static ${head.result} ${head.name}(int a, boolean b)${head.throws.length ? ` throws ${head.throws.join(', ')}` : ''} {`, ...body.map((line) => `  ${line}`), ...last, '  }');
  });
  budget = 8;
  const body = block({ ints: [], flags: [], caught: [], loop: false, result: 'void', level: 0, after: 0 }, 5);
  lines.push(`  public static void main(String[] args)${chance(0.6) ? ' throws Throwable' : ''} {`, ...body.map((line) => `  ${line}`), '  }', '}');
  return lines.join('\n');
}
