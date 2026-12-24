// Small random programs of lab 69: two or three threads with a few reads and writes each, sometimes with volatile
// fields, a lock, compareAndSet or an if. `waits` adds loops that wait for a flag.

export function randomMemoryProgram(seed: number, waits = false): string {
  let state = (seed * 2654435761 + 12345) >>> 0;
  const next = (limit: number) => { state = (Math.imul(state ^ (state >>> 15), 2246822519) + 3266489917) >>> 0; return ((state ^ (state >>> 13)) >>> 0) % limit; };
  const pick = <V>(list: V[]) => list[next(list.length)];
  const fields = ['x', 'y', 'z'].slice(0, 2 + (next(4) === 0 ? 1 : 0));
  const style = next(4); // 0 plain, 1 all volatile, 2 and 3 mixed
  const ordered = fields.filter(() => (style === 1 ? true : style === 0 ? false : next(2) === 0));
  const threads = next(5) === 0 ? 3 : 2;
  const all: string[] = [];
  let fresh = 0;
  const body = () => {
    const locals: string[] = [];
    let accesses = 0;
    const most = threads === 3 ? 3 : 4;
    const value = () => { const roll = next(6); return roll < 3 || !locals.length ? `${1 + next(2)}` : roll < 5 ? pick(locals) : `${pick(locals)} + 1`; };
    const read = () => { const name = `r${++fresh}`; const line = `int ${name} = ${pick(fields)};`; accesses++; return { name, line }; };
    const simple = (depth: number): string => {
      const roll = next(12);
      accesses++;
      if (roll < 6) return `${pick(fields)} = ${value()};`;
      if (roll < 8) { accesses++; return `${pick(fields)} += 1;`; }
      if (roll < 9 && ordered.length) return `${pick(ordered)}.compareAndSet(${next(2)}, ${1 + next(2)});`;
      if (roll < 10 && depth === 0) return `synchronized (this) { ${simple(1)} ${next(2) ? simple(1) : ''} }`;
      if (locals.length && depth < 2) return `if (${pick(locals)} ${pick(['==', '!='])} ${next(2)}) { ${simple(depth + 1)} }${next(3) === 0 ? ` else { ${simple(depth + 1)} }` : ''}`;
      return `${pick(fields)} = ${value()};`;
    };
    const lines: string[] = [];
    if (waits && next(2)) { const field = pick(fields); lines.push(`while (${field} == 0) { }`); accesses++; }
    while (accesses < most) {
      if (next(2)) { const made = read(); lines.push(made.line); locals.push(made.name); all.push(made.name); } else lines.push(simple(0));
    }
    return lines.map((line) => `  ${line.replace(/ {2,}/g, ' ')}`).join('\n');
  };
  const bodies = Array.from({ length: threads }, body);
  const prints = [...all.slice(0, 6), ...fields].slice(0, 6);
  return `${fields.map((field) => `${ordered.includes(field) ? 'volatile ' : ''}int ${field} = 0;`).join('\n')}\n\n${bodies.map((text, index) => `thread ${'ABC'[index]} {\n${text}\n}`).join('\n')}\n\nprint(${prints.join(', ')});`;
}
