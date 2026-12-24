/** A random program for lab 71 that a real C++ compiler accepts too. Used by the tests only. */
export function randomClassProgram(seed: number): string {
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = (count: number) => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % count; };
  const pick = <X>(items: X[]): X => items[random(items.length)];
  interface Class { name: string; bases: Class[]; fields: { name: string; type: string }[]; methods: { name: string; virtual: boolean }[]; pure: Set<string> }
  const classes: Class[] = [];
  const parts = (item: Class): Class[] => [item, ...item.bases.flatMap(parts)];
  const often = (item: Class, name: string) => parts(item).filter((part) => part.name === name).length;
  const virtuals = (item: Class): string[] => [...new Set(parts(item).flatMap((part) => part.methods.filter((method) => method.virtual).map((method) => method.name)))];
  /** Members that a name in this class reaches without doubt. */
  const lookup = (item: Class, name: string): Class[] => (item.fields.some((field) => field.name === name) || item.methods.some((method) => method.name === name) ? [item] : item.bases.flatMap((base) => lookup(base, name)));
  const numbers = (item: Class) => parts(item).flatMap((part) => part.fields.filter((field) => ['char', 'int', 'long'].includes(field.type)).map((field) => field.name)).filter((name) => lookup(item, name).length === 1);
  const callable = (item: Class) => [...new Set(parts(item).flatMap((part) => part.methods.map((method) => method.name)))].filter((name) => lookup(item, name).length === 1);
  const out: string[] = [];
  const count = 3 + random(4);
  for (let index = 0; index < count; index++) {
    const name = 'ABCDEF'[index];
    const bases: Class[] = [];
    // Early classes often have no base, so that later ones can join several of them; now and then one comes in twice.
    if (index > 2 || random(2)) for (let turn = 0; turn < 4; turn++) {
      const base = classes.length ? pick(classes) : undefined;
      if (!base || bases.includes(base) || random(4) === 0) continue;
      const apart = (left: Class, right: Class) => !parts(left).some((part) => often(right, part.name));
      // A direct base that is also a base of another one could not be named any more.
      if (bases.every((other) => apart(other, base) || (random(5) === 0 && !often(other, base.name) && !often(base, other.name)))) bases.push(base);
    }
    if (bases.reduce((sum, base) => sum + parts(base).length, 0) > 8) bases.length = 1;
    const item: Class = { name, bases, fields: [], methods: [], pure: new Set() };
    classes.push(item);
    const lines: string[] = [];
    for (let turn = random(4); turn > 0; turn--) {
      const type = pick(['int', 'char', 'long', 'int', 'char', 'pointer', 'part']);
      const field = `${name.toLowerCase()}${item.fields.length}`;
      const inner = classes.slice(0, -1).filter((other) => parts(other).length < 4);
      if (type === 'part' && inner.length) { const part = pick(inner); item.fields.push({ name: field, type: part.name }); lines.push(`${part.name} ${field};`); }
      else if (type === 'pointer') { const to = pick(classes); item.fields.push({ name: field, type: `${to.name}*` }); lines.push(`${to.name}* ${field} = nullptr;`); }
      else { const kind = type === 'part' ? 'int' : type; item.fields.push({ name: field, type: kind }); lines.push(`${kind} ${field} = ${random(9)};`); }
    }
    const inherited = new Set(bases.flatMap(virtuals));
    for (const method of ['f', 'g', 'h', 'k']) {
      const known = inherited.has(method);
      if (random(known ? 2 : 3)) continue;
      const others = numbers(item);
      const calls = [...inherited, ...item.methods.map((other) => other.name)].filter((other) => other < method && lookup(item, other).length === 1);
      const value = `${1 + random(99)}${others.length ? ` + ${pick(others)} * ${1 + random(5)}` : ''}${others.length > 1 && random(2) ? ` - this->${pick(others)}` : ''}${calls.length && random(2) ? ` + ${pick(calls)}(x)` : ''}${random(3) ? ' + x' : ''}`;
      const change = others.length && random(3) === 0 ? `${pick(others)} = ${pick(others)} + x; ` : '';
      const virtual = known || random(4) > 0;
      item.methods.push({ name: method, virtual });
      lines.push(`${virtual && (!known || random(2)) ? 'virtual ' : ''}int ${method}(int x)${known ? ' override' : ''} { ${change}return (${value}) % 1000; }`);
    }
    out.push(`struct ${name}${bases.length ? ` : ${bases.map((base) => base.name).join(', ')}` : ''} {\n  ${lines.join('\n  ')}\n};`);
  }
  // One function per class takes a pointer, so that the class of the object is not known inside.
  const uses = (item: Class, pointer: string): string[] => [
    ...callable(item).map((name) => `print(${pointer}->${name}(${random(9)}));`),
    ...numbers(item).slice(0, 4).map((name) => `print(${pointer}->${name});`),
  ];
  for (const item of classes) out.push(`int use${item.name}(${item.name}* p) {\n  if (p == nullptr) return ${random(9)};\n  ${uses(item, 'p').join('\n  ')}\n  return ${callable(item).length ? `p->${pick(callable(item))}(1)` : 1};\n}`);
  const main: string[] = [];
  const objects: { name: string; item: Class }[] = [];
  classes.forEach((item, index) => { if (random(4)) { objects.push({ name: `o${index}`, item }); main.push(`${item.name} o${index};`); } });
  if (!objects.length) { objects.push({ name: 'o', item: classes.at(-1)! }); main.push(`${classes.at(-1)!.name} o;`); }
  let fresh = 0;
  for (let turn = 0; turn < 6; turn++) {
    const { name, item } = pick(objects);
    const targets = parts(item).filter((part) => often(item, part.name) === 1);
    const target = pick(targets);
    const pointer = `p${++fresh}`;
    const source = random(5) === 0 ? `new ${item.name}` : `&${name}`;
    main.push(`${item.name}* ${pointer} = ${random(12) === 0 ? 'nullptr' : source};`, `${target.name}* q${fresh} = ${pointer};`, `print(use${target.name}(q${fresh}));`);
    if (random(2)) main.push(`${item.name}* r${fresh} = static_cast<${item.name}*>(q${fresh});`, `print(r${fresh} == ${pointer});`, `print(q${fresh} == ${pointer});`, `print(use${item.name}(r${fresh}));`);
    for (const field of item.fields) if (field.type.endsWith('*')) { const fit = objects.find((other) => often(other.item, field.type.slice(0, -1)) === 1); if (fit && random(2)) main.push(`${name}.${field.name} = &${fit.name};`, `print(use${field.type.slice(0, -1)}(${name}.${field.name}));`); }
    const inner = item.fields.find((field) => classes.some((other) => other.name === field.type));
    if (inner && random(2)) main.push(`print(use${inner.type}(&${name}.${inner.name}));`);
    main.push(...uses(item, `(&${name})`).slice(0, 1).map((line) => line.replace(`(&${name})->`, `${name}.`)));
  }
  out.push(`int main() {\n  ${[...main, 'return 0;'].join('\n  ')}\n}`);
  return out.join('\n');
}
