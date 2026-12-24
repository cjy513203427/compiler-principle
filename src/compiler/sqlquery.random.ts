// Random scripts for lab 73: a few small tables and one query, always correct, with null values, joins and subqueries.

interface Column { name: string; type: 'int' | 'text'; nullable: boolean }
interface Table { name: string; columns: Column[] }
interface Used { alias: string; table: Table }

export function randomSqlScript(seed: number, size = 7): string {
  let state = Math.imul(seed, 2654435761) >>> 0 || 1;
  const random = (count: number) => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % count; };
  const pick = <X>(list: readonly X[]): X => list[random(list.length)];
  const chance = (percent: number) => random(100) < percent;
  const words = ['a', 'b', 'c', 'd'];
  const lines: string[] = [];
  const tables: Table[] = [];
  let aliases = 0;
  let blocks = 0;

  for (const name of ['r', 's', 't', 'u'].slice(0, 2 + random(3))) {
    const columns: Column[] = [{ name: 'id', type: 'int', nullable: false }];
    for (const column of ['k', 'v', 'w', 'n'].slice(0, 2 + random(3))) columns.push({ name: column, type: column === 'n' ? 'text' : 'int', nullable: chance(55) });
    const primary = chance(80);
    lines.push(`create table ${name} (${columns.map((column, index) => `${column.name} ${column.type === 'int' ? 'int' : 'varchar(5)'}${index === 0 && primary ? ' primary key' : column.nullable ? '' : ' not null'}`).join(', ')});`);
    for (const column of columns.slice(1)) if (chance(30)) lines.push(`create index ${name}_${column.name} on ${name} (${column.name});`);
    const rows = Array.from({ length: chance(6) ? 0 : 2 + random(size - 1) }, (_, row) => `(${columns.map((column, index) => (index === 0 ? String(primary ? row + 1 : 1 + random(5)) : column.nullable && chance(22) ? 'null' : column.type === 'text' ? `'${pick(words)}'` : String(random(5) - (chance(10) ? 2 : 0)))).join(', ')})`);
    if (rows.length) lines.push(`insert into ${name} values ${rows.join(', ')};`);
    tables.push({ name, columns });
  }

  const column = (scope: Used[], type: 'int' | 'text'): string | undefined => {
    const all = scope.flatMap(({ alias, table }) => table.columns.filter((item) => item.type === type).map((item) => `${alias}.${item.name}`));
    return all.length ? pick(all) : undefined;
  };
  const number = () => { const value = random(7) - 1; return chance(3) ? 'null' : String(value); };
  const value = (scope: Used[], depth: number): string => {
    if (depth > 0 && chance(22)) return `${chance(50) ? value(scope, depth - 1) : `(${value(scope, depth - 1)} ${pick(['+', '-'])} ${value(scope, depth - 1)})`} ${pick(['+', '-', '*'])} ${chance(50) ? number() : (column(scope, 'int') ?? '1')}`;
    if (chance(4)) return `-${column(scope, 'int') ?? '1'}`;
    return chance(70) ? column(scope, 'int') ?? number() : number();
  };
  const compare = () => pick(['=', '=', '<', '<=', '>', '>=', '<>', '<>']);

  function condition(scope: Used[], outer: Used[], depth: number): string {
    const all = [...scope, ...(chance(35) ? outer : [])];
    const roll = random(100);
    if (depth > 0 && roll < 14) return `(${condition(scope, outer, depth - 1)} or ${condition(scope, outer, depth - 1)}${chance(20) ? ` or ${condition(scope, outer, depth - 1)}` : ''})`;
    if (depth > 0 && roll < 20) return `(${condition(scope, outer, depth - 1)} and ${condition(scope, outer, depth - 1)})`;
    if (depth > 0 && roll < 28) return `not (${condition(scope, outer, depth - 1)})`;
    if (roll < 35) return `${column(all, chance(20) ? 'text' : 'int') ?? '1'} is ${chance(50) ? 'not ' : ''}null`;
    if (roll < 42) return `${value(all, 1)} ${chance(30) ? 'not ' : ''}in (${Array.from({ length: 1 + random(3) }, number).join(', ')})`;
    if (roll < 48) return `${value(all, 1)} ${chance(25) ? 'not ' : ''}between ${number()} and ${number()}`;
    if (roll < 55) { const text = column(all, 'text'); if (text) return `${text} ${compare()} ${chance(75) ? `'${pick(words)}'` : column(all, 'text')}`; }
    if (roll < 72 && blocks < 4 && depth > 0) {
      const kind = random(3);
      if (kind === 0) return `${value(scope, 1)} ${chance(40) ? 'not ' : ''}in (${query([...outer, ...scope], 'one')})`;
      if (kind === 1) return `${chance(40) ? 'not ' : ''}exists (${query([...outer, ...scope], 'any')})`;
      return `${value(scope, 1)} ${compare()} (${query([...outer, ...scope], 'value')})`;
    }
    return `${value(all, 1)} ${compare()} ${value(all, 1)}`;
  }

  function call(scope: Used[]): string {
    const kind = pick(['count', 'sum', 'min', 'max'] as const);
    if (kind === 'count' && chance(60)) return 'count(*)';
    const text = kind !== 'sum' && chance(15) ? column(scope, 'text') : undefined;
    const own = column(scope, 'int') ?? '1';
    return `${kind}(${text ?? (chance(25) ? `${own} ${pick(['+', '*'])} ${1 + random(3)}` : own)})`;
  }

  function query(outer: Used[], kind: 'top' | 'one' | 'any' | 'value'): string {
    blocks++;
    const scope: Used[] = Array.from({ length: kind === 'top' ? 1 + random(3) + (chance(25) ? 1 : 0) : 1 + (chance(20) ? 1 : 0) }, () => ({ alias: `x${++aliases}`, table: pick(tables) }));
    const joined = scope.slice(1).map((item, index) => {
      const shared = (chance(18) ? column([item], 'text') : undefined) ?? column([item], 'int')!;
      const before = scope.slice(0, index + 1);
      const type = shared.endsWith('.n') ? 'text' : 'int';
      const other = column(before, type);
      return chance(88) && other ? `${chance(50) ? `${shared} = ${other}` : `${other} = ${shared}`}` : undefined;
    });
    const written = kind === 'top' && chance(30) && joined.every(Boolean);
    const from = written ? scope.map((item, index) => `${index ? 'join ' : ''}${item.table.name} ${item.alias}${index ? ` on ${joined[index - 1]}` : ''}`).join(' ') : scope.map((item) => `${item.table.name} ${item.alias}`).join(', ');
    const where = [...(written ? [] : joined.filter(Boolean)), ...(outer.length && chance(65) ? [`${column(scope, 'int')} = ${column(outer, 'int')}`] : []), ...Array.from({ length: pick([0, 1, 1, 1, 2, 2, 3]) }, () => condition(scope, outer, 2))];
    const grouped = kind === 'value' || (kind !== 'any' && chance(kind === 'top' ? 30 : 12));
    const keys = kind === 'value' ? [] : [...new Set(Array.from({ length: kind === 'one' ? 1 : random(3) }, () => column(scope, chance(25) ? 'text' : 'int') ?? column(scope, 'int')!))];
    const calls = [call(scope), ...(chance(40) && kind === 'top' ? [call(scope)] : [])];
    const items = grouped ? (kind === 'one' ? [chance(50) && !keys[0].endsWith('.n') ? keys[0] : 'count(*)'] : kind === 'value' ? [kind === 'value' ? `${pick(['count', 'sum', 'min', 'max'])}(${column(scope, 'int')})` : '1'] : [...keys, ...calls])
      : kind === 'any' ? [chance(50) ? '1' : column(scope, 'int')!] : kind === 'one' ? [column(scope, 'int')!] : Array.from({ length: 1 + random(3) }, () => (chance(25) ? column(scope, 'text') ?? value(scope, 1) : value(scope, 1)));
    const having = grouped && kind !== 'value' && (keys.length > 0 || kind === 'top') && chance(35) ? ` having ${call(scope).replace(/^(min|max)\(\w+\.n\)$/, 'count(*)')} ${compare()} ${random(5)}` : '';
    const text = `select ${kind !== 'value' && !grouped && chance(12) ? 'distinct ' : ''}${items.join(', ')} from ${from}${where.length ? ` where ${where.join(' and ')}` : ''}${grouped && keys.length ? ` group by ${keys.join(', ')}` : ''}${having}`;
    if (kind !== 'top' || !chance(40)) return text;
    const plain = items.filter((item) => !/^-?\d+$|^null$/.test(item));
    if (!plain.length || plain.length < items.length) return text;
    // Sorting by everything that is put out, so that the first rows are the same everywhere.
    const order = plain.map((item) => `${item}${chance(35) ? ' desc' : ''}`);
    return `${text} order by ${order.join(', ')}${chance(60) ? ` limit ${random(5)}` : ''}`;
  }
  lines.push(`${query([], 'top')};`);
  return `${lines.join('\n')}\n`;
}
