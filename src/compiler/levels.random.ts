// Random programs for lab 74: classes with virtual methods, arrays, loops with break and continue, and now and then an
// index out of range, a null or a division by zero. Every program is one that javac accepts, and every loop ends.

export function randomLevelsProgram(seed: number): string {
  let state = (seed * 2654435761) >>> 0 || 1;
  const next = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 2 ** 32; };
  const pick = <R>(list: readonly R[]): R => list[Math.floor(next() * list.length)];
  const chance = (p: number) => next() < p;
  const whole = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));

  type Var = { name: string; type: string; fixed?: boolean };
  interface Method { name: string; type: string; params: string[]; owner: string; static: boolean; rank: number }
  const classes: { name: string; parent?: string; fields: Var[]; abstract: boolean }[] = [];
  const methods: Method[] = [];
  const lines: string[] = [];
  let made = 0;

  const count = whole(0, 3);
  for (let k = 0; k < count; k++) {
    const parent = k > 0 && chance(0.7) ? pick(classes).name : undefined;
    classes.push({ name: `K${k}`, parent, abstract: false, fields: [] });
  }
  for (const cls of classes) for (let k = whole(0, 2); k > 0; k--) cls.fields.push({ name: `f${made++}`, type: chance(0.75) ? 'int' : chance(0.5) ? 'int[]' : pick(classes).name });
  const up = (name: string): string[] => { const cls = classes.find((item) => item.name === name)!; return [name, ...(cls.parent ? up(cls.parent) : [])]; };
  const fieldsOf = (name: string) => up(name).flatMap((item) => classes.find((cls) => cls.name === item)!.fields);
  const refTypes = () => ['int[]', ...classes.map((cls) => cls.name), ...classes.map((cls) => `${cls.name}[]`)];
  const anyType = () => (chance(0.52) ? 'int' : chance(0.35) ? 'boolean' : chance(0.45) ? 'int[]' : pick(refTypes()));

  // Virtual methods first: they may only call methods of a higher rank, so nothing recurses.
  const roots = classes.filter((cls) => !cls.parent);
  const virtuals: Method[] = [];
  for (const root of roots) for (let k = whole(0, 2); k > 0; k--) virtuals.push({ name: `v${made++}`, type: chance(0.8) ? 'int' : chance(0.5) ? 'void' : 'boolean', params: Array.from({ length: whole(0, 2) }, () => (chance(0.7) ? 'int' : anyType())), owner: root.name, static: false, rank: 50 + k });
  methods.push(...virtuals);
  const statics = whole(1, 3);
  for (let k = 0; k < statics; k++) methods.push({ name: `s${k}`, type: chance(0.55) ? 'int' : chance(0.3) ? 'boolean' : chance(0.6) ? 'void' : 'int[]', params: Array.from({ length: whole(0, 3) }, anyType), owner: 'Main', static: true, rank: 10 + k });

  function body(method: Method | undefined, params: Var[], out: string[], owner: string) {
    const rank = method ? method.rank : 0;
    const scopes: Var[][] = [params];
    let loops = 0;
    /** The arrays that a loop around this place walks through, with their index. */
    const walks: [string, string][] = [];
    let budget = method ? whole(2, 5) : whole(4, 9);
    const vars = (type: string) => scopes.flat().filter((item) => item.type === type);
    const callable = (type: string) => methods.filter((item) => item.rank > rank && item.type === type);
    const callText = (target: Method, depth: number): string | undefined => {
      const args = target.params.map((type) => value(type, depth + 1)).join(', ');
      if (target.static) return owner === 'Main' && chance(0.7) ? `${target.name}(${args})` : `Main.${target.name}(${args})`;
      const receivers = classes.filter((cls) => up(cls.name).includes(target.owner));
      const at = receivers.length ? pick(receivers).name : undefined;
      if (!at) return undefined;
      const known = vars(at);
      return `${known.length && chance(0.8) ? pick(known).name : `new ${at}()`}.${target.name}(${args})`;
    };
    function value(type: string, depth: number): string {
      const known = vars(type);
      const deep = depth > 3;
      if (type === 'int') {
        const kind = next();
        if (walks.length && chance(0.3)) { const [array, index] = pick(walks); return `${array}[${index}]`; }
        if (deep || kind < 0.22) return known.length && chance(0.75) ? pick(known).name : String(chance(0.85) ? whole(0, 6) : chance(0.5) ? -whole(1, 9) : pick([100, 200, 40000, 2147483647, -2147483648, -129, 128, 32768]));
        if (kind < 0.5) {
          const operator = pick(['+', '+', '-', '*', '*', '/', '%']);
          const right = value('int', depth + 1);
          return `(${value('int', depth + 1)} ${operator} ${(operator === '/' || operator === '%') && chance(0.8) ? whole(1, 5) : right.startsWith('-') ? `(${right})` : right})`;
        }
        if (kind < 0.68) { const arrays = vars('int[]'); if (arrays.length) { const name = pick(arrays).name; return chance(0.3) ? `${name}.length` : `${name}[${chance(0.75) && known.length ? pick(known).name : whole(0, 3)}]`; } }
        if (kind < 0.8) { const place = field('int'); if (place) return place; }
        if (kind < 0.84) return `-(${value('int', depth + 1)})`;
        if (kind < 0.95) { const targets = callable('int'); if (targets.length) { const text = callText(pick(targets), depth); if (text) return text; } }
        return chance(0.3) ? `-(${value('int', depth + 1)})` : known.length ? pick(known).name : String(whole(0, 9));
      }
      if (type === 'boolean') {
        const kind = next();
        if (deep) return known.length ? pick(known).name : `${value('int', depth + 1)} < ${whole(0, 5)}`;
        if (kind < 0.12 && known.length) return pick(known).name;
        if (kind < 0.55) return `${value('int', depth + 1)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${chance(0.35) ? 0 : value('int', depth + 1)}`;
        if (kind < 0.78) return `(${value('boolean', depth + 1)} ${pick(['&&', '||'])} ${value('boolean', depth + 1)})`;
        if (kind < 0.86) return `!(${value('boolean', depth + 1)})`;
        if (kind < 0.93) { const refs = scopes.flat().filter((item) => /^K\d$|\[\]$/.test(item.type)); if (refs.length) return `${pick(refs).name} ${pick(['==', '!='])} null`; }
        const targets = callable('boolean');
        if (targets.length) { const text = callText(pick(targets), depth); if (text) return text; }
        return chance(0.5) ? 'true' : `(${value('boolean', depth + 1)}) == ${pick(['true', 'false'])}`;
      }
      if (chance(0.65) && known.length) return pick(known).name;
      if (chance(0.06)) return 'null';
      if (type.endsWith('[]')) {
        const of = type.slice(0, -2);
        if (chance(0.55) || deep) return `new ${of}[] {${Array.from({ length: whole(0, 4) }, () => value(of, depth + 2)).join(', ')}}`;
        return `new ${of}[${chance(0.9) ? whole(0, 5) : value('int', depth + 1)}]`;
      }
      const below = classes.filter((cls) => up(cls.name).includes(type));
      return `new ${pick(below).name}()`;
    }
    function field(type: string): string | undefined {
      const choices = scopes.flat().filter((item) => /^K\d$/.test(item.type)).flatMap((item) => fieldsOf(item.type).filter((one) => one.type === type).map((one) => (item.name === 'this' && chance(0.5) && !scopes.flat().some((other) => other.name === one.name) ? one.name : `${item.name}.${one.name}`)));
      return choices.length ? pick(choices) : undefined;
    }
    function block(indent: string, depth: number, length: number, exits: boolean) {
      scopes.push([]);
      for (let k = 0; k < length; k++) statement(indent, depth);
      if (exits) out.push(`${indent}${loops > 0 && chance(0.75) ? pick(['break;', 'continue;']) : !method || method.type === 'void' ? 'return;' : `return ${value(method.type, 1)};`}`);
      scopes.pop();
    }
    function statement(indent: string, depth: number) {
      const kind = next();
      if (budget-- < 0 && depth > 0) { out.push(`${indent}print(${value('int', 2)});`); return; }
      if (kind < 0.24) {
        const type = anyType();
        const name = `x${made++}`;
        out.push(`${indent}${type} ${name} = ${type.endsWith('[]') && chance(0.4) ? `{${Array.from({ length: whole(1, 4) }, () => value(type.slice(0, -2), 2)).join(', ')}}` : value(type, 0)};`);
        scopes[scopes.length - 1].push({ name, type });
        return;
      }
      if (kind < 0.42) {
        const targets = scopes.flat().filter((item) => !item.fixed && item.name !== 'this' && (item.type === 'int' || chance(0.4)));
        const arrays = scopes.flat().filter((item) => item.type.endsWith('[]'));
        const place = chance(0.4) && arrays.length ? pick(arrays) : undefined;
        const other = chance(0.3) ? field('int') : undefined;
        const walked = walks.length && chance(0.35) ? pick(walks) : undefined;
        const target = walked ? { name: `${walked[0]}[${walked[1]}]`, type: 'int' } : place ? { name: `${place.name}[${value('int', 2)}]`, type: place.type.slice(0, -2) } : other ? { name: other, type: 'int' } : targets.length ? pick(targets) : undefined;
        if (target) {
          if (target.type === 'int' && chance(0.6)) out.push(chance(0.35) ? `${indent}${target.name}${pick(['++', '--'])};` : `${indent}${target.name} ${pick(['+=', '-=', '*=', '+=', '/=', '%='])} ${value('int', 1)};`);
          else out.push(`${indent}${target.name} = ${value(target.type, 1)};`);
          return;
        }
      }
      if (kind < 0.6 || depth > 2) { const type = chance(0.75) ? 'int' : 'boolean'; out.push(`${indent}print(${value(type, 0)});`); return; }
      if (kind < 0.74) {
        out.push(`${indent}if (${value('boolean', 0)}) {`);
        const more = chance(0.4);
        block(`${indent}  `, depth + 1, whole(1, 2), chance(0.35) && !more);
        out.push(more ? `${indent}} else {` : `${indent}}`);
        if (more) { block(`${indent}  `, depth + 1, whole(1, 2), chance(0.2)); out.push(`${indent}}`); }
        return;
      }
      if (kind < 0.94) {
        const name = `i${made++}`;
        const arrays = vars('int[]');
        const shape = next();
        loops++;
        if (shape < 0.6) {
          const array = arrays.length && chance(0.7) ? pick(arrays).name : undefined;
          const limit = array ? `${array}.length` : String(whole(0, 5));
          scopes.push([{ name, type: 'int', fixed: chance(0.93) }]);
          out.push(`${indent}for (int ${name} = ${chance(0.8) ? 0 : whole(-1, 2)}; ${name} < ${limit}; ${chance(0.85) ? `${name}++` : `${name} += 2`}) {`);
          // An index variable that the body may change still only moves a few steps in total, thanks to the step limit.
          scopes[scopes.length - 1][0].fixed = true;
          if (array) walks.push([array, name]);
          block(`${indent}  `, depth + 1, whole(1, 3), chance(0.12));
          if (array) walks.pop();
          scopes.pop();
          out.push(`${indent}}`);
        } else {
          out.push(`${indent}int ${name} = ${whole(1, 5)};`);
          scopes[scopes.length - 1].push({ name, type: 'int', fixed: true });
          const endless = shape > 0.94;
          const extra = chance(0.35) ? ` ${pick(['&&', '&&'])} ${value('boolean', 2)}` : '';
          if (shape < 0.82) {
            out.push(`${indent}while (${name} > 0${extra}) {`, `${indent}  ${name}--;`);
            block(`${indent}  `, depth + 1, whole(1, 2), chance(0.12));
            out.push(`${indent}}`);
          } else if (!endless) {
            out.push(`${indent}do {`, `${indent}  ${name}--;`);
            block(`${indent}  `, depth + 1, whole(1, 2), false);
            out.push(`${indent}} while (${name} > 0${extra});`);
          } else {
            out.push(`${indent}while (true) {`, `${indent}  ${name}--;`, `${indent}  if (${name} < 0${extra ? ` ||${extra.slice(3)}` : ''}) break;`);
            block(`${indent}  `, depth + 1, whole(1, 2), false);
            out.push(`${indent}}`);
          }
        }
        loops--;
        return;
      }
      const targets = callable(chance(0.6) ? 'void' : 'int');
      const text = targets.length ? callText(pick(targets), 1) : undefined;
      out.push(text ? `${indent}${text};` : `${indent}print(${value('int', 1)});`);
    }
    for (let k = method ? whole(1, 3) : whole(3, 6); k > 0; k--) statement('    ', 0);
    if (method && method.type !== 'void') out.push(`    return ${value(method.type, 0)};`);
  }

  for (const cls of classes) {
    lines.push(`class ${cls.name}${cls.parent ? ` extends ${cls.parent}` : ''} {`);
    for (const field of cls.fields) lines.push(`  ${field.type} ${field.name};`);
    for (const method of virtuals) {
      if (method.owner !== cls.name && !(up(cls.name).includes(method.owner) && chance(0.6))) continue;
      const params = method.params.map((type, k) => ({ name: `p${k}`, type }));
      lines.push(`  ${method.type} ${method.name}(${params.map((param) => `${param.type} ${param.name}`).join(', ')}) {`);
      body(method, [{ name: 'this', type: cls.name, fixed: true }, ...params], lines, cls.name);
      lines.push('  }');
    }
    lines.push('}');
  }
  lines.push('class Main {');
  for (const method of methods.filter((item) => item.static)) {
    const params = method.params.map((type, k) => ({ name: `p${k}`, type }));
    lines.push(`  static ${method.type} ${method.name}(${params.map((param) => `${param.type} ${param.name}`).join(', ')}) {`);
    body(method, params, lines, 'Main');
    lines.push('  }');
  }
  lines.push('  static void main() {');
  body(undefined, [], lines, 'Main');
  lines.push('  }', '}');
  return `${lines.join('\n')}\n`;
}
