// Seeded random programs of lab 47's pointer dialect, used by alias.test.ts to compare every version with
// the reference run: pointers that are copied, passed, returned, reassigned through int **, pointed at array
// elements and sometimes null, with loops, branches, calls and a little recursion.

export function randomPointerProgram(seed: number): string {
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
  const below = (n: number) => Math.floor(random() * n);
  const chance = (p: number) => random() < p;
  const pick = <R>(list: readonly R[]): R => list[below(list.length)];

  const ints = Array.from({ length: 2 + below(3) }, (_, i) => `x${i}`);
  const pointers = Array.from({ length: 1 + below(3) }, (_, i) => `p${i}`);
  const doubles = chance(0.5) ? ['q'] : [];
  const array = chance(0.6);
  const nulls = chance(0.25) ? 0.12 : 0;
  const lines = ints.map((name) => `int ${name} = ${below(9)};`);
  if (array) lines.push('int a[4] = {1, 2, 3};');
  const place = () => (array && chance(0.25) ? `&a[${below(4)}]` : `&${pick(ints)}`);
  for (const name of pointers) lines.push(`int *${name} = ${chance(nulls) ? 'null' : place()};`);
  for (const name of doubles) lines.push(`int **${name} = &${pick(pointers)};`);

  type Kind = 'int' | 'int *' | 'int **';
  interface Fn {
    name: string;
    returns: Kind | 'void';
    params: Kind[];
  }
  const functions: Fn[] = [];
  interface Scope {
    ints: string[];
    /** Loop counters: read only, and small enough to index the array. */
    counters: string[];
    pointers: string[];
    doubles: string[];
  }
  let serial = 0;
  let budget = 0;
  const callable = (returns: Kind | 'void') => functions.filter((fn) => fn.returns === returns);
  const index = (scope: Scope) => (scope.counters.length && chance(0.6) ? pick(scope.counters) : chance(0.04) ? '4' : String(below(4)));
  function int(scope: Scope, deep = 0): string {
    const roll = random();
    if (deep < 2 && roll < 0.35) return `${int(scope, deep + 1)} ${pick(['+', '-', '+', '*'])} ${deep ? `(${int(scope, deep + 1)})` : int(scope, deep + 1)}`;
    if (roll < 0.6) return `*${chance(0.15) && scope.doubles.length ? `*${pick(scope.doubles)}` : pick(scope.pointers)}`;
    if (roll < 0.75) return pick(ints);
    if (array && roll < 0.82) return `a[${index(scope)}]`;
    const fns = callable('int');
    if (roll < 0.87 && fns.length && !deep) return call(scope, pick(fns));
    const own = [...scope.ints, ...scope.counters];
    return own.length && chance(0.6) ? pick(own) : String(below(10));
  }
  function pointer(scope: Scope): string {
    if (chance(nulls)) return 'null';
    const roll = random();
    if (roll < 0.35) return place();
    if (roll < 0.5 && scope.doubles.length) return `*${pick(scope.doubles)}`;
    const fns = callable('int *');
    if (roll < 0.6 && fns.length) return call(scope, pick(fns));
    return pick(scope.pointers);
  }
  const double = (scope: Scope) => (scope.doubles.length && chance(0.4) ? pick(scope.doubles) : `&${pick(pointers)}`);
  const argument = (scope: Scope, kind: Kind) => (kind === 'int' ? int(scope, 1) : kind === 'int *' ? pointer(scope) : double(scope));
  const call = (scope: Scope, fn: Fn) => `${fn.name}(${fn.params.map((kind) => argument(scope, kind)).join(', ')})`;
  const condition = (scope: Scope) => (chance(0.15) ? `${pick(scope.pointers)} ${pick(['==', '!='])} ${pick(scope.pointers)}` : `${int(scope, 1)} ${pick(['<', '>', '==', '!=', '<='])} ${int(scope, 1)}`);

  function block(scope: Scope, indent: string, count: number, depth: number): string[] {
    const own: Scope = { ints: [...scope.ints], counters: [...scope.counters], pointers: [...scope.pointers], doubles: [...scope.doubles] };
    const out: string[] = [];
    for (let i = 0; i < count && budget > 0; i++) {
      budget--;
      const roll = random();
      if (roll < 0.24) out.push(`${indent}*${pick(own.pointers)} = ${int(own)};`);
      else if (roll < 0.38) out.push(`${indent}${pick([...ints, ...own.ints])} = ${int(own)};`);
      else if (roll < 0.44 && array) out.push(`${indent}a[${index(own)}] = ${int(own)};`);
      else if (roll < 0.54) out.push(`${indent}${pick(own.pointers)} = ${pointer(own)};`);
      else if (roll < 0.6 && own.doubles.length) out.push(chance(0.35) ? `${indent}${pick(own.doubles)} = ${double(own)};` : `${indent}*${pick(own.doubles)} = ${pointer(own)};`);
      else if (roll < 0.72) out.push(`${indent}print(${int(own)});`);
      else if (roll < 0.78) {
        const name = `v${serial++}`;
        if (chance(0.5)) {
          out.push(`${indent}int ${name} = ${int(own)};`);
          own.ints.push(name);
        } else {
          out.push(`${indent}int *${name} = ${pointer(own)};`);
          own.pointers.push(name);
        }
      } else if (roll < 0.84 && callable('void').length) out.push(`${indent}${call(own, pick(callable('void')))};`);
      else if (roll < 0.92 && depth < 2) {
        const guarded = nulls && chance(0.5) ? pick(own.pointers) : undefined;
        if (guarded) out.push(`${indent}if (${guarded} != null) {`, `${indent}  print(*${guarded});`);
        else out.push(`${indent}if (${condition(own)}) {`);
        out.push(...block(own, `${indent}  `, 1 + below(3), depth + 1));
        if (chance(0.5)) out.push(`${indent}} else {`, ...block(own, `${indent}  `, 1 + below(2), depth + 1));
        out.push(`${indent}}`);
      } else if (depth < 2) {
        const name = `i${serial++}`;
        out.push(`${indent}int ${name} = 0;`, `${indent}while (${name} < ${chance(0.1) ? 0 : 2 + below(3)}) {`);
        out.push(...block({ ...own, counters: [...own.counters, name] }, `${indent}  `, 2 + below(4), depth + 1));
        out.push(`${indent}  ${name} = ${name} + 1;`, `${indent}}`);
      }
    }
    return out;
  }
  const globalScope = (): Scope => ({ ints: [], counters: [], pointers: [...pointers], doubles: [...doubles] });

  for (let f = below(4); f > 0; f--) {
    const fn: Fn = { name: `f${functions.length}`, returns: pick(['void', 'int', 'int *', 'void'] as const), params: [] };
    const scope = globalScope();
    const params = Array.from({ length: 1 + below(3) }, (_, i) => {
      const kind = pick(['int *', 'int *', 'int', 'int **'] as const);
      fn.params.push(kind);
      (kind === 'int' ? scope.ints : kind === 'int *' ? scope.pointers : scope.doubles).push(`${'abc'[i]}${fn.name}`);
      return `${kind === 'int' ? 'int ' : kind}${'abc'[i]}${fn.name}`;
    });
    budget = 5;
    const body = block(scope, '  ', 1 + below(4), 1);
    // A function that calls itself: the counter comes first and shrinks.
    const again = chance(0.2);
    const step = `n${fn.name}`;
    const base = fn.returns === 'void' ? 'return;' : fn.returns === 'int' ? `return ${pick(scope.pointers) && `*${pick(scope.pointers)}`};` : `return ${pick(scope.pointers)};`;
    const inner = again ? `${fn.name}(${[`${step} - 1`, ...fn.params.map((kind) => argument(scope, kind))].join(', ')})` : '';
    const head = again ? [`int ${step}`, ...params] : params;
    lines.push(`${fn.returns === 'void' ? 'void ' : fn.returns === 'int' ? 'int ' : fn.returns}${fn.name}(${head.join(', ')}) {`);
    if (again) lines.push(`  if (${step} <= 0) {`, `    ${base}`, '  }');
    lines.push(...body);
    if (again && fn.returns === 'void') lines.push(`  ${inner};`);
    else if (again) lines.push(`  return ${inner};`);
    else if (fn.returns !== 'void') lines.push(`  ${base}`);
    lines.push('}');
    if (again) {
      // Callers pass a small count through a wrapper, so every call ends.
      const wrapper: Fn = { name: `g${functions.length}`, returns: fn.returns, params: fn.params };
      lines.push(`${fn.returns === 'void' ? 'void ' : fn.returns === 'int' ? 'int ' : fn.returns}${wrapper.name}(${params.join(', ').replaceAll(fn.name, wrapper.name)}) {`);
      const inside = `${fn.name}(${['2', ...params.map((_, i) => `${'abc'[i]}${wrapper.name}`)].join(', ')})`;
      lines.push(`  ${fn.returns === 'void' ? '' : 'return '}${inside};`, '}');
      functions.push(wrapper);
    } else functions.push(fn);
  }
  budget = 16;
  lines.push('int main() {', ...block(globalScope(), '  ', 12, 0));
  for (const name of ints) if (chance(0.7)) lines.push(`  print(${name});`);
  lines.push('  return 0;', '}');
  return lines.join('\n');
}
