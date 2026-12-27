/**
 * A random program for lab 70 whose printed lines do not depend on who runs first. Used by the tests only.
 * With `spread`, the workers live on up to four machines, and at the end some of these may be switched off.
 */
export function randomActorProgram(seed: number, spread = false): string {
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = (count: number) => {
    state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
    return state % count;
  };
  const pick = <X>(items: X[]): X => items[random(items.length)];
  type Kind = 'int' | 'list' | 'pair';
  interface Name { name: string; kind: Kind }
  let fresh = 0;
  const variable = () => `${pick(['A', 'B', 'N', 'X', 'Item', 'Left'])}${++fresh}`;
  const helpers: { name: string; takes: Kind[]; gives: Kind }[] = [];

  const value = (kind: Kind, scope: Name[], depth: number): string => {
    const known = scope.filter((item) => item.kind === kind);
    if (known.length && random(3) > 0) return pick(known).name;
    const callable = helpers.filter((helper) => helper.gives === kind);
    if (depth > 0 && callable.length && random(3) === 0) {
      const helper = pick(callable);
      return `${helper.name}(${helper.takes.map((item) => value(item, scope, depth - 1)).join(', ')})`;
    }
    if (kind === 'pair') return `{${value('int', scope, depth - 1)}, ${value('int', scope, depth - 1)}}`;
    if (kind === 'list') return depth <= 0 || random(3) === 0 ? pick(['[]', '[3]', '[1, 2]']) : `[${value('int', scope, depth - 1)} | ${value('list', scope, depth - 1)}]`;
    if (depth <= 0 || random(4) === 0) return `${random(9)}`;
    const operator = pick(['+', '-', '*', '+', '-', 'div', 'rem']);
    const right = operator === 'div' || operator === 'rem' ? `${random(20) === 0 ? 0 : 2 + random(5)}` : value('int', scope, depth - 1);
    return `(${value('int', scope, depth - 1)} ${operator} ${right})`;
  };
  const plain = (scope: Name[]): string => { const known = scope.filter((item) => item.kind === 'int'); return known.length && random(4) > 0 ? pick(known).name : `${random(7)}`; };
  const guard = (scope: Name[]) => `${plain(scope)} ${pick(['<', '=<', '>', '>=', '=:=', '=/=', '==', '/='])} ${random(3) === 0 ? `${plain(scope)} + ${random(4)}` : plain(scope)}`;

  /** Some steps that end with a value of the given kind. */
  const body = (kind: Kind, scope: Name[], depth: number): string[] => {
    const steps: string[] = [];
    const own = [...scope];
    for (let count = random(3); count > 0; count--) {
      const next: Kind = pick(['int', 'list', 'pair']);
      const name = variable();
      switch (random(depth > 0 ? 4 : 2)) {
        case 0: steps.push(`${name} = ${value(next, own, 2)}`); own.push({ name, kind: next }); break;
        case 1: { const other = variable(); steps.push(`{${name}, ${other}} = ${value('pair', own, 2)}`); own.push({ name, kind: 'int' }, { name: other, kind: 'int' }); break; }
        case 2: steps.push(`${name} = ${branch(next, own, depth - 1)}`); own.push({ name, kind: next }); break;
        case 3: steps.push(value('int', own, 2)); break;
      }
    }
    steps.push(depth > 0 && random(3) === 0 ? branch(kind, own, depth - 1) : value(kind, own, 2));
    return steps;
  };
  const branch = (kind: Kind, scope: Name[], depth: number): string => {
    const [head, tail, first, second] = [variable(), variable(), variable(), variable()];
    const rest = (extra: Name[]) => body(kind, [...scope, ...extra], depth).join(', ');
    const int = (name: string): Name => ({ name, kind: 'int' });
    switch (random(4)) {
      case 0: return `case ${value('list', scope, 1)} of [] -> ${rest([])}; [${head} | ${tail}] when ${guard([...scope, int(head)])} -> ${rest([int(head), { name: tail, kind: 'list' }])}; [_ | ${tail}] -> ${rest([{ name: tail, kind: 'list' }])} end`;
      case 1: return `case ${value('pair', scope, 1)} of {${random(4)}, ${first}} -> ${rest([int(first)])}; {${first}, ${first}} -> ${rest([int(first)])}; {${first}, ${second}} -> ${rest([int(first), int(second)])} end`;
      case 2: return `case ${value('int', scope, 1)} ${pick(['<', '>', '=:='])} ${value('int', scope, 1)} of true -> ${rest([])}; false -> ${rest([])} end`;
      default: return `case ${value('int', scope, 1)} of ${random(5)} -> ${rest([])}; ${first} when ${guard([...scope, int(first)])}, ${guard([...scope, int(first)])} -> ${rest([int(first)])}; _ -> ${rest([])} end`;
    }
  };

  const functions: string[] = [];
  for (let count = 1 + random(3); count > 0; count--) {
    const name = `help${count}`;
    const gives: Kind = pick(['int', 'list', 'pair']);
    if (random(2)) {
      // Walks down a list.
      const [more, item, rest] = [variable(), variable(), variable()];
      const scope: Name[] = [{ name: item, kind: 'int' }, { name: more, kind: 'int' }];
      const step = gives === 'int' ? `${value('int', scope, 1)} + ${name}(${rest}, ${more})` : gives === 'list' ? `[${value('int', scope, 1)} | ${name}(${rest}, ${more})]` : `${name}(${rest}, ${value('int', scope, 1)} rem 100)`;
      functions.push(`${name}([], ${more}) -> ${body(gives, [{ name: more, kind: 'int' }], 1).join(', ')};\n${name}([${item} | ${rest}], ${more}) when ${guard(scope)} -> ${step};\n${name}([_ | ${rest}], ${more}) -> ${name}(${rest}, ${more}).`);
      helpers.push({ name, takes: ['list', 'int'], gives });
    } else {
      const takes = Array.from({ length: 1 + random(3) }, (): Kind => pick(['int', 'list', 'pair']));
      const scope = takes.map((kind): Name => ({ name: variable(), kind }));
      functions.push(`${name}(${scope.map((item) => item.name).join(', ')}) -> ${body(gives, scope, 2).join(',\n  ')}.`);
      helpers.push({ name, takes, gives });
    }
  }

  // Workers keep a number, answer each request with its key and leave after `stop`.
  const [now, key, load, from] = ['Now', 'Key', 'Load', 'From'];
  const scope: Name[] = [{ name: now, kind: 'int' }, { name: load, kind: 'list' }];
  functions.push(`worker(${now}) ->\n  receive\n    {ask, ${from}, ${key}, ${load}} -> ${from} ! {${key}, ${value(pick(['int', 'list', 'pair']), scope, 2)}}, worker((${value('int', scope, 1)}) rem 100);\n    {set, ${load}} when ${guard([{ name: load, kind: 'int' }, { name: now, kind: 'int' }])} -> worker(${load});\n    {set, _} -> worker(${now} + 1);\n    stop -> gone\n  end.`);
  const workers = 1 + random(3);
  const main = ['Me = self()'];
  const nodes = ['a@pc1', 'b@pc2', 'c@pc3', 'd@pc4'];
  // `x@pc9` is a machine that nobody can reach.
  const homes = Array.from({ length: spread ? workers : 0 }, () => (random(12) === 0 ? 'x@pc9' : pick(nodes)));
  const at = (index: number) => (spread ? `${homes[index]}, ` : '');
  for (let index = 0; index < workers; index++) main.push(random(2) ? `W${index} = spawn(${at(index)}fun() -> worker(${random(9)}) end)` : `{W${index}, R${index}} = spawn_monitor(${at(index)}fun() -> Start = ${value('int', [], 2)}, worker(Start) end)`);
  if (spread) for (let index = 0; index < workers; index++) if (random(3) === 0) main.push(`print(node(W${index}))`);
  const monitored = main.flatMap((line, index) => (line.startsWith('{') ? [index - 1] : []));
  let asked: string[] = [];
  const asks = new Map<string, number>();
  for (let count = 2 + random(4); count > 0; count--) {
    const worker = random(workers);
    const to = `W${worker}`;
    if (random(3) === 0) main.push(`${to} ! {set, ${random(9)}}`);
    else { asked.push(`k${count}`); asks.set(`k${count}`, worker); main.push(`${to} ! {ask, Me, k${count}, ${value('list', [], 2)}}`); }
  }
  const answer = (name: string) => `receive {${name}, Got_${name}} -> print({${name}, Got_${name}}) end`;
  // Machines that are switched off take their workers with them, once these have answered.
  const off = spread ? nodes.slice(1).filter(() => random(4) === 0) : [];
  for (let index = 0; index < workers; index++) if (!off.includes(homes[index])) main.push(`W${index} ! stop`);
  const leaves = (name: string) => off.includes(homes[asks.get(name)!]);
  main.push(...asked.filter(leaves).map(answer));
  asked = asked.filter((name) => !leaves(name));
  off.forEach((node, index) => main.push(`{_, Off${index}} = spawn_monitor(${node}, fun() -> halt() end)`, `receive {'DOWN', Off${index}, process, _, Gone${index}} -> print({${node}, Gone${index}}) end`));
  // A worker may fail; its monitored end is printed, and answers are only awaited while nothing can have gone wrong.
  for (const index of monitored) main.push(off.includes(homes[index]) ? `receive {'DOWN', R${index}, process, _, _} -> print(gone) end` : `receive {'DOWN', R${index}, process, _, Why${index}} -> case Why${index} of {Reason${index}, _} -> print({down, Reason${index}}); ${spread ? `Other${index} -> print(Other${index})` : 'normal -> print(normal)'} end end`);
  for (const name of [...asked].sort(() => random(3) - 1)) main.push(answer(name));
  const way = spread ? ` nodes=${nodes.join(',')} net=${random(200)} net(${nodes[random(2)]},${nodes[2 + random(2)]})=${random(400)}` : '';
  return `% budget=${2 + random(20)} heap=${20 + random(60)}${way}\nmain() ->\n  ${main.join(',\n  ')}.\n\n${functions.join('\n\n')}`;
}

/** The time without letters after which a program below takes it that nothing more will come. */
export const QUIET = 9_000;
/**
 * A random program in which actors link, watch, stop and take each other along. One thing is done at a time, and main
 * prints everything that is heard of it in a fixed order, so the lines do not depend on who runs first.
 */
export function randomLinkedProgram(seed: number, spread = false): string {
  let state = (seed * 2654435761 + 977) >>> 0 || 1;
  const random = (count: number) => {
    state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
    return state % count;
  };
  const pick = <X>(items: X[]): X => items[random(items.length)];
  const nodes = ['a@pc1', 'b@pc2', 'c@pc3'];
  const count = 2 + random(4);
  const workers = Array.from({ length: count }, (_, index) => `W${index + 1}`);
  const homes = workers.map(() => (spread ? pick(nodes) : nodes[0]));
  const main = ['Me = self()', `process_flag(trap_exit, true)`];
  workers.forEach((worker, index) => {
    const start = `${spread ? `${homes[index]}, ` : ''}fun() -> ${random(3) === 0 ? 'process_flag(trap_exit, true), ' : ''}worker(Me) end`;
    switch (random(3)) {
      case 0: main.push(`${worker} = spawn_link(${start})`); break;
      case 1: main.push(`{${worker}, _} = spawn_monitor(${start})`); break;
      default: main.push(`${worker} = spawn(${start})`);
    }
  });
  main.push(`All = [${workers.map((worker, index) => `{${index + 1}, ${worker}}`).join(', ')}, {0, Me}]`);
  const local = workers.filter((_, index) => homes[index] === nodes[0]);
  const named = local.filter(() => random(3) === 0);
  named.forEach((worker) => main.push(`register(n${worker.slice(1)}, ${worker})`));
  // Everybody has started before the first signal goes out.
  main.push('say(Me, nothing, All)');
  const reason = () => pick(['normal', 'kill', 'shutdown', 'bad', '{far, 1}']);
  const any = () => (random(8) === 0 ? 'Me' : pick(workers));
  for (let steps = 4 + random(5); steps > 0; steps--) {
    const to = pick(workers);
    // Main itself links and signals now and then; everything else is asked of a worker.
    if (random(6) === 0) { main.push(pick([`link(${to})`, `unlink(${to})`, `exit(${to}, ${reason()})`, `monitor(process, ${to})`]), 'say(Me, nothing, All)'); continue; }
    if (named.length && random(6) === 0) { const worker = pick(named); main.push(`print(who(whereis(n${worker.slice(1)}), All))`); continue; }
    const what = pick([`{link, ${any()}}`, `{link, ${any()}}`, `{link, ${any()}}`, `{link, ${any()}}`, `{unlink, ${any()}}`, `{watch, ${any()}}`, `{watch, ${any()}}`, `{trap, ${pick(['true', 'false'])}}`, `{exit, ${pick(workers)}, ${reason()}}`, `{exit, ${pick(workers)}, ${reason()}}`, `{stop, ${reason()}}`, 'crash', 'done', `{nap, ${random(4)}}`]);
    main.push(`say(${to}, ${what}, All)`);
  }
  const away = [...new Set(homes)].filter((home) => home !== nodes[0]);
  if (away.length && random(2)) { const home = pick(away); main.push(`spawn(${home}, fun() -> halt() end)`, 'say(Me, nothing, All)'); }
  const text = `main() ->
  ${main.join(',\n  ')}.

quiet() -> ${QUIET}.

say(To, What, All) -> To ! What, print(hear([], All)).

hear(Got, All) ->
  receive
    nothing -> hear(Got, All);
    {'EXIT', P, {R, _}} -> hear(insert({exit, who(P, All), R}, Got), All);
    {'EXIT', P, R} -> hear(insert({exit, who(P, All), R}, Got), All);
    {'DOWN', _, process, P, {R, _}} -> hear(insert({down, who(P, All), R}, Got), All);
    {'DOWN', _, process, P, R} -> hear(insert({down, who(P, All), R}, Got), All);
    {Kind, S, P, R} -> hear(insert({Kind, who(S, All), who(P, All), R}, Got), All);
    {Kind, S, R} -> hear(insert({Kind, who(S, All), R}, Got), All)
  after quiet() -> Got
  end.

insert(X, [Y | L]) when X > Y -> [Y | insert(X, L)];
insert(X, L) -> [X | L].

who(P, [{N, P} | _]) -> N;
who(P, [_ | L]) -> who(P, L);
who(_, []) -> nobody.

worker(M) ->
  receive
    {link, P} -> link(P);
    {unlink, P} -> unlink(P);
    {watch, P} -> monitor(process, P);
    {exit, P, R} -> exit(P, R);
    {trap, T} -> Old = process_flag(trap_exit, T), M ! {flag, self(), Old};
    {stop, R} -> exit(R);
    crash -> 1 div 0;
    done -> exit(normal);
    {nap, N} -> receive never -> ok after N -> M ! {woke, self(), N} end;
    {'EXIT', P, {R, _}} -> M ! {saw, self(), P, R};
    {'EXIT', P, R} -> M ! {saw, self(), P, R};
    {'DOWN', _, process, P, {R, _}} -> M ! {lost, self(), P, R};
    {'DOWN', _, process, P, R} -> M ! {lost, self(), P, R}
  end,
  worker(M).`;
  return `% budget=${4 + random(30)} heap=${20 + random(60)}${spread ? ` nodes=${nodes.join(',')} net=${random(200)}` : ''}\n${text}`;
}
