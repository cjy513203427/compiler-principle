// Random programs for lab 66: a small tree of types, functions whose methods overlap, and calls with values of every
// type. They are run here and by Julia itself; the outputs have to agree, up to the error that ends a program.

export function randomDispatch(seed: number): string {
  let state = seed * 2654435761 + 12345;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const pick = <V>(list: V[]) => list[Math.floor(next() * list.length)];
  const upTo = (count: number) => Math.floor(next() * count);

  const abstract: string[] = [];
  const structs: { name: string; fields: string[] }[] = [];
  const lines: string[] = [];
  const kinds = 1 + upTo(3);
  for (let i = 0; i < kinds; i++) {
    const parent = abstract.length && next() < 0.7 ? ` <: ${pick(abstract)}` : '';
    lines.push(`abstract type A${i}${parent} end`);
    abstract.push(`A${i}`);
  }
  for (let i = 0; i < 2 + upTo(3); i++) {
    const parent = next() < 0.9 ? ` <: ${pick(abstract)}` : '';
    const fields = [['', '::Int64', '::Float64', '::Real'][upTo(4)]];
    lines.push(`struct S${i}${parent}\n${fields.map((type, at) => `  f${at}${type}`).join('\n')}\nend`);
    structs.push({ name: `S${i}`, fields });
  }
  const own = [...abstract, ...structs.map((item) => item.name)];
  const builtin = ['Any', 'Number', 'Real', 'Integer', 'Int64', 'Float64', 'AbstractFloat', 'Bool', 'String', 'Signed'];
  const literal = () => pick(['1', '2', '-3', '0', '1.5', '2.0', '-0.5', '100000.0', '1.0e7', '0.00012', 'true', 'false', '"a"', '"b c"', 'nothing']);
  const number = () => pick(['1', '2', '-3', '7', '0', '2.0', '4.0']);
  const object = () => `${pick(structs).name}(${number()})`;
  const value = () => (next() < 0.6 ? object() : literal());
  const annotation = () => (next() < 0.12 ? '' : `::${next() < 0.7 ? pick(own) : pick(builtin)}`);

  const functions = Array.from({ length: 1 + upTo(3) }, (_, index) => ({ name: `f${index}`, arity: 1 + upTo(3), methods: 0 }));
  const tag = (name: string) => `"${name}#${lines.length}"`;
  /** Most functions have one method that takes anything, so that programs do not end at their first call. */
  const define = (made: (typeof functions)[number], anything = false) => {
    const names = ['x', 'y', 'z'].slice(0, made.arity);
    const head = `${made.name}(${names.map((name) => name + (anything ? '' : annotation())).join(', ')})`;
    made.methods++;
    const lower = functions.filter((other) => other.name < made.name && other.methods);
    const other = lower.length ? pick(lower) : undefined;
    const inner = other ? `${other.name}(${Array.from({ length: other.arity }, () => (next() < 0.8 ? pick(names) : value())).join(', ')})` : undefined;
    const shape = upTo(4);
    if (inner && shape === 0) lines.push(`function ${head}\n  println(${tag(made.name)}, " ", ${names[0]})\n  ${inner}\nend`);
    else if (inner && shape === 1) lines.push(`${head} = string(${tag(made.name)}, "/", ${inner})`);
    else if (shape === 2) lines.push(`function ${head}\n  if isa(${names[0]}, ${pick([...own, ...builtin])})\n    return ${tag(made.name)}\n  end\n  string(${tag(made.name)}, typeof(${names[0]}))\nend`);
    else lines.push(`${head} = ${tag(made.name)}`);
  };
  functions.forEach((made) => {
    if (next() < 0.85) define(made, true);
    for (let i = 0; i < 1 + upTo(4); i++) define(made);
  });
  if (next() < 0.5) {
    const [a, b] = [pick(own), next() < 0.5 ? pick(own) : pick(builtin)];
    lines.push(`Base.:+(x::${a}, y::${b}) = "plus#${lines.length}"`);
    if (next() < 0.6) lines.push(`Base.:+(x::${pick(builtin)}, y::${pick(own)}) = "plus#${lines.length}"`);
    lines.push(`println(${object()} + ${value()})`);
  }
  for (let i = 0; i < 4 + upTo(6); i++) {
    if (next() < 0.08) define(pick(functions));
    const made = pick(functions);
    lines.push(`println(${made.name}(${Array.from({ length: made.arity }, value).join(', ')}))`);
  }
  return lines.join('\n');
}
/** Random arithmetic, for the values themselves. */
export function randomValues(seed: number): string {
  let state = seed * 2654435761 + 777;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const pick = <V>(list: V[]) => list[Math.floor(next() * list.length)];
  const literal = () => pick(['1', '2', '3', '-7', '0', '9223372036854775807', '1000000', '0.1', '2.5', '-3.75', '1.0e10', '123456.789', '1234567.0', '0.00001', '0.0001', '1.0e22', '-0.0', '3.0', 'true', 'false']);
  const expression = (depth: number): string => {
    if (!depth || next() < 0.2) return literal();
    const [a, b] = [expression(depth - 1), expression(depth - 1)];
    const kind = next();
    if (kind < 0.62) return `(${a} ${pick(['+', '-', '*', '/', '%'])} ${b})`;
    if (kind < 0.72) return `div(${a}, ${b})`;
    if (kind < 0.78) return `abs(${a})`;
    if (kind < 0.82) return `Float64(${a})`;
    if (kind < 0.86) return `-(${a})`;
    if (kind < 0.9) return `sqrt(abs(${a}))`;
    return `(${a} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${b} ? ${literal()} : ${literal()})`;
  };
  return Array.from({ length: 6 }, () => `println(${expression(3)})`).join('\n');
}
