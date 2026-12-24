// Random programs for lab 72: well typed, and with `trace` in places where the order of evaluation shows.

type Type = 'Int' | 'Bool' | '[Int]' | 'Int -> Int' | 'Pair' | 'Tree';
interface Name { name: string; type: Type }
interface Fun { name: string; params: Type[]; result: Type; counts: boolean }

export function randomHsProgram(seed: number, traces = true): string {
  let state = Math.imul(seed, 2654435761) >>> 0 || 1;
  const random = (count: number) => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % count; };
  const pick = <X>(list: readonly X[]): X => list[random(list.length)];
  const chance = (percent: number) => random(100) < percent;
  let marks = 0;
  let names = 0;
  const funs: Fun[] = [];
  const fresh = (letter: string) => `${letter}${++names}`;
  const small = () => { const value = random(8) - 2; return value < 0 ? `(${value})` : String(value); };

  /** An expression that can stand as an argument. */
  const atom = (type: Type, scope: Name[], depth: number): string => { const text = expr(type, scope, depth); return /^[A-Za-z0-9_']+$|^\[[^\]]*\]$/.test(text) ? text : `(${text})`; };
  const call = (fun: Fun, scope: Name[], depth: number) => [fun.name, ...fun.params.map((type, index) => (index === 0 && fun.counts ? pick(['0', '1', '2', '3']) : atom(type, scope, depth)))].join(' ');
  function expr(type: Type, scope: Name[], depth: number): string {
    const own = scope.filter((item) => item.type === type);
    if (traces && depth > 0 && chance(16) && type !== 'Int -> Int') return `trace "${++marks}" ${atom(type, scope, depth - 1)}`;
    if (own.length && chance(depth > 0 ? 30 : 75)) return pick(own).name;
    const made = funs.filter((item) => item.result === type);
    if (made.length && depth > 0 && chance(28)) return call(pick(made), scope, depth - 1);
    if (depth > 0 && chance(9)) {
      const bound = pick<Type>(['Int', '[Int]', 'Bool', 'Int -> Int']);
      const name = fresh('v');
      if (bound === '[Int]' && chance(40)) return `let ${name} = ${small()} : ${pick([name, `map (+ 1) ${name}`, `zipWith (+) ${name} [1..]`])} in ${expr(type, [...scope, { name: `(take 3 ${name})`, type: '[Int]' }], depth - 1)}`;
      const text = bound === 'Int -> Int' && chance(60) ? (() => { const x = fresh('x'); return `${name} ${x} = ${expr('Int', [...scope, { name: x, type: 'Int' }], depth - 1)}`; })() : `${name} = ${expr(bound, scope, depth - 1)}`;
      return `let ${text} in ${expr(type, [...scope, { name, type: bound }], depth - 1)}`;
    }
    if (depth > 0 && chance(12)) return `if ${expr('Bool', scope, depth - 1)} then ${expr(type, scope, depth - 1)} else ${expr(type, scope, depth - 1)}`;
    if (depth > 0 && chance(5)) return `${atom(pick<Type>(['Int', '[Int]', 'Bool']), scope, depth - 1)} \`seq\` ${atom(type, scope, depth - 1)}`;
    switch (type) {
      case 'Int': {
        if (depth <= 0) return small();
        switch (random(11)) {
          case 0: case 1: case 2: return `${atom('Int', scope, depth - 1)} ${pick(['+', '-', '*'])} ${atom('Int', scope, depth - 1)}`;
          case 3: return `${atom('Int', scope, depth - 1)} ${pick(['`div`', '`mod`'])} ${chance(80) ? pick(['2', '3', '(-2)']) : atom('Int', scope, depth - 1)}`;
          case 4: return `${pick(['sum', 'length', 'product'])} ${atom('[Int]', scope, depth - 1)}`;
          case 5: return `${pick(['foldr', 'foldl', "foldl'"])} ${chance(50) ? pick(['(+)', 'max', '(-)', 'const']) : (() => { const [a, b] = [fresh('a'), fresh('b')]; return `(\\${a} ${b} -> ${expr('Int', [...scope, { name: a, type: 'Int' }, { name: b, type: 'Int' }], depth - 1)})`; })()} ${atom('Int', scope, depth - 1)} ${atom('[Int]', scope, depth - 1)}`;
          case 6: return `${atom('Int -> Int', scope, depth - 1)} ${atom('Int', scope, depth - 1)}`;
          case 7: return `${pick(['const', 'max', 'min'])} ${atom('Int', scope, depth - 1)} ${atom('Int', scope, depth - 1)}`;
          case 8: { const [x, xs] = [fresh('y'), fresh('l')]; return `case ${expr('[Int]', scope, depth - 1)} of { [] -> ${expr('Int', scope, depth - 1)}; (${x}:${xs}) -> ${expr('Int', [...scope, { name: x, type: 'Int' }, { name: xs, type: '[Int]' }], depth - 1)} }`; }
          case 9: { const [a, b] = [fresh('p'), fresh('q')]; return `case ${expr('Pair', scope, depth - 1)} of { Pair ${a} ${b} -> ${expr('Int', [...scope, { name: a, type: 'Int' }, { name: b, type: 'Int' }], depth - 1)} }`; }
          default: return `head (${small()} : ${atom('[Int]', scope, depth - 1)})`;
        }
      }
      case 'Bool': {
        if (depth <= 0) return pick(['True', 'False']);
        switch (random(5)) {
          case 0: case 1: return `${atom('Int', scope, depth - 1)} ${pick(['==', '/=', '<', '<=', '>', '>='])} ${atom('Int', scope, depth - 1)}`;
          case 2: return `${atom('Bool', scope, depth - 1)} ${pick(['&&', '||'])} ${atom('Bool', scope, depth - 1)}`;
          case 3: return `not ${atom('Bool', scope, depth - 1)}`;
          default: return pick([`null ${atom('[Int]', scope, depth - 1)}`, `any (> ${small()}) ${atom('[Int]', scope, depth - 1)}`]);
        }
      }
      case '[Int]': {
        if (depth <= 0) return pick(['[]', `[${small()}]`]);
        switch (random(9)) {
          case 0: return `[${Array.from({ length: random(4) }, () => expr('Int', scope, depth - 1)).join(', ')}]`;
          case 1: case 2: return `${atom('Int', scope, depth - 1)} : ${atom('[Int]', scope, depth - 1)}`;
          case 3: return `map ${atom('Int -> Int', scope, depth - 1)} ${atom('[Int]', scope, depth - 1)}`;
          case 4: return `take ${pick(['2', '3', '4'])} ${chance(50) ? `(iterate ${atom('Int -> Int', scope, depth - 1)} ${atom('Int', scope, depth - 1)})` : pick(['[1..]', `(repeat ${small()})`, `(cycle [1, ${small()}])`])}`;
          case 5: return `${atom('[Int]', scope, depth - 1)} ++ ${atom('[Int]', scope, depth - 1)}`;
          case 6: return `filter ${pick(['even', 'odd', `(< ${small()})`])} ${atom('[Int]', scope, depth - 1)}`;
          case 7: return `zipWith ${pick(['(+)', '(*)', 'const'])} ${atom('[Int]', scope, depth - 1)} ${atom('[Int]', scope, depth - 1)}`;
          default: return pick([`reverse ${atom('[Int]', scope, depth - 1)}`, `drop 1 ${atom('[Int]', scope, depth - 1)}`, `[${small()}..${random(5)}]`, `takeWhile (> ${small()}) ${atom('[Int]', scope, depth - 1)}`]);
        }
      }
      case 'Int -> Int': {
        if (depth <= 0) return pick(['negate', 'id', '(+ 1)', '(2 *)', 'abs']);
        const x = fresh('x');
        const partial = funs.filter((item) => item.result === 'Int' && item.params.length > 1 && item.params.at(-1) === 'Int');
        if (partial.length && chance(30)) { const fun = pick(partial); return call({ ...fun, params: fun.params.slice(0, -1) }, scope, depth - 1); }
        return pick([() => `\\${x} -> ${expr('Int', [...scope, { name: x, type: 'Int' }], depth - 1)}`, () => `(+ ${atom('Int', scope, depth - 1)})`, () => `${atom('Int -> Int', scope, depth - 1)} . ${atom('Int -> Int', scope, depth - 1)}`, () => `const ${atom('Int', scope, depth - 1)}`])();
      }
      case 'Pair': return depth <= 0 ? `Pair ${small()} ${small()}` : `Pair ${atom('Int', scope, depth - 1)} ${atom('Int', scope, depth - 1)}`;
      case 'Tree': return depth <= 0 ? 'Leaf' : `Node ${atom('Tree', scope, depth - 1)} ${atom('Int', scope, depth - 1)} ${atom('Tree', scope, depth - 1)}`;
    }
  }

  const lines = ['data Pair = Pair Int Int deriving Show', 'data Tree = Leaf | Node Tree Int Tree deriving Show', ''];
  for (let index = 0, count = 2 + random(4); index < count; index++) {
    const fun: Fun = { name: `f${index + 1}`, params: [], result: pick<Type>(['Int', 'Int', 'Bool', '[Int]', 'Pair', 'Tree']), counts: chance(55) };
    if (fun.counts) fun.params.push('Int');
    for (let left = 1 + random(3); left > 0; left--) fun.params.push(pick<Type>(['Int', 'Int', 'Int', 'Bool', '[Int]', 'Int -> Int', 'Pair', 'Tree']));
    lines.push(`${fun.name} :: ${[...fun.params, fun.result].map((type) => (type === 'Int -> Int' ? `(${type})` : type)).join(' -> ')}`);
    const params = fun.params.map((type, at) => ({ name: at === 0 && fun.counts ? 'n' : fresh('a'), type }));
    const rest = fun.counts ? params.slice(1) : params;
    const head = (patterns: string[]) => `${fun.name} ${patterns.join(' ')}`;
    const plain = params.map((item) => (chance(12) && item.name !== 'n' ? `!${item.name}` : item.name));
    const listed = params.findIndex((item, at) => !(at === 0 && fun.counts) && ['[Int]', 'Tree', 'Pair', 'Int', 'Bool'].includes(item.type));
    if (listed >= 0 && chance(55)) {
      // A line with patterns first, which may not match.
      const [x, y, z] = [fresh('b'), fresh('b'), fresh('b')];
      const { type } = params[listed];
      const [pattern, more]: [string, Name[]] = type === '[Int]' ? pick([[`(${x}:${y})`, [{ name: x, type: 'Int' }, { name: y, type: '[Int]' }]], ['[]', []], [`(${x}:${y}:_)`, [{ name: x, type: 'Int' }, { name: y, type: 'Int' }]]] as [string, Name[]][])
        : type === 'Tree' ? pick([['Leaf', []], [`(Node ${x} ${y} ${z})`, [{ name: x, type: 'Tree' }, { name: y, type: 'Int' }, { name: z, type: 'Tree' }]], [`(Node Leaf ${y} _)`, [{ name: y, type: 'Int' }]]] as [string, Name[]][])
          : type === 'Pair' ? pick([[`(Pair ${x} ${y})`, [{ name: x, type: 'Int' }, { name: y, type: 'Int' }]], [`(Pair 1 ${y})`, [{ name: y, type: 'Int' }]]] as [string, Name[]][])
            : type === 'Int' ? pick([['0', []], ['1', []], ['(-1)', []]] as [string, Name[]][]) : pick([['True', []], ['False', []]] as [string, Name[]][]);
      const scope = [...rest.filter((item) => item !== params[listed]), ...more];
      const patterns = plain.map((text, at) => (at === listed ? pattern : text));
      if (chance(50)) lines.push(`${head(patterns)} = ${expr(fun.result, scope, 2)}`);
      else if (chance(50)) lines.push(`${head(patterns)}`, `  | ${expr('Bool', scope, 1)} = ${expr(fun.result, scope, 2)}`);
      else { const w = fresh('w'); lines.push(`${head(patterns)}`, `  | ${pick([`${w} > 1`, expr('Bool', scope, 1)])} = ${expr(fun.result, [...scope, { name: w, type: 'Int' }], 2)}`, `  | ${expr('Bool', scope, 1)} = ${expr(fun.result, [...scope, { name: w, type: 'Int' }], 1)}`, `  where ${w} = ${expr('Int', scope, 2)}`); }
    }
    if (fun.counts) {
      const again: Name = { name: `(${fun.name} (n - 1) ${rest.map((item) => atom(item.type, rest, chance(50) ? 1 : 0)).join(' ')})`, type: fun.result };
      lines.push(`${head(plain)} = if n <= 0 then ${expr(fun.result, rest, 1)} else ${expr(fun.result, [...rest, again, again], 2)}`);
    } else lines.push(`${head(plain)} = ${expr(fun.result, rest, 3)}`);
    lines.push('');
    funs.push(fun);
  }
  const scope: Name[] = [];
  if (chance(40)) { const type = pick<Type>(['Int', '[Int]', 'Tree']); lines.push(`top :: ${type}`, `top = ${expr(type, [], 2)}`, ''); scope.push({ name: 'top', type }); }
  lines.push('main = do');
  if (chance(60)) { const type = pick<Type>(['Int', '[Int]', 'Pair']); const name = fresh('m'); lines.push(`  let ${name} = ${expr(type, scope, 2)}`); scope.push({ name, type }); }
  for (let count = 1 + random(3); count > 0; count--) lines.push(`  print ${atom(pick<Type>(['Int', 'Int', 'Bool', '[Int]', 'Pair', 'Tree']), scope, 3)}`);
  return lines.join('\n');
}
