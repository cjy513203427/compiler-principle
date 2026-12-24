import { seededRandom } from '../testing/random';
import { climb, fieldsOf, inferVariance, INT, judge, parseVariance, substitute, typeText, VA_LIMITS, VOID, type ClassDef, type ClassType, type RuleSet, type VaType } from './variancelang';

/**
 * Random programs for the variance lab. Values are passed on when at least one set of rules allows it, so many
 * programs are accepted by one checker and refused by another, and some of them really go wrong when they run.
 */
export function randomVarianceSource(seed: number): string {
  const random = seededRandom(seed);
  for (;;) {
    const source = attempt(random);
    if (source && source.length <= VA_LIMITS.source) return source;
  }
}

const PLAIN = `class Animal { int weight; }
class Cat extends Animal { int lives; }
class Dog extends Animal { int tricks; int age; }
`;
const GENERIC = [
  'class Box<T> { T item; }\nclass Named<T> extends Box<T> { int id; }\n',
  'class Slot<T> { var T item; }\n',
  'class Judge<T> { fn(T): int score; }\n',
  'class Shelf<T> { List<out T> items; var int count; }\n',
  'class Drop<T> { List<in T> to; }\n',
  'class Maker<A, B> { fn(A): B make; }\n',
  'class Crate extends Slot<Cat> { int size; }\n',
  'class Twice<T> { Judge<Judge<T>> inner; }\n',
];
const FUNCTIONS = [
  'int weigh(Animal a) { return a.weight; }\n',
  'int lives(Cat c) { return c.lives; }\n',
  'int age(Dog d) { return d.tricks + d.age; }\n',
  'Cat breed(Animal a) { return Cat(a.weight, 9); }\n',
  'Animal keep(Cat c) { return c; }\n',
  'int count(List<out Animal> all) { return len(all); }\n',
  'void add(List<Animal> all) { push(all, Dog(7, 8, 9)); }\n',
  'void fill(List<in Cat> to) { push(to, Cat(5, 6)); }\n',
];

interface Variable { name: string; type: VaType }

function attempt(random: (limit: number) => number): string | undefined {
  const pick = <R,>(items: readonly R[]) => items[random(items.length)];
  const generic = GENERIC.filter((text) => random(3) > 0 && !text.includes('Crate') && !text.includes('Twice')).slice(0, 4);
  if (generic.some((text) => text.includes('Slot<')) && random(3) === 0) generic.push(GENERIC[6]);
  if (generic.some((text) => text.includes('Judge<')) && random(3) > 0) generic.push(GENERIC[7]);
  const chosen = FUNCTIONS.filter(() => random(3) > 0).slice(0, 6);
  const head = PLAIN + generic.join('');
  if (head.split('class ').length - 1 > VA_LIMITS.classes) return undefined;
  const program = parseVariance(`${head}${chosen.join('')}print(0);`);
  const { classes } = program;
  const variances = inferVariance(classes).rounds.at(-1)!;
  const known = new Map<string, VaType>([...program.functions.values()].map((fn) => [fn.name, { kind: 'fn', params: fn.params.map((param) => param.type), result: fn.result }]));
  const rules: RuleSet[] = ['variance', 'variance', 'loose', 'exact'];
  const allowed = (from: VaType, to: VaType) => judge(from, to, { rules: pick(rules), classes, variances }).ok;
  let names = 0;

  function type(depth: number): VaType {
    const open = [...classes.values()].filter((def: ClassDef) => def.typeParams.length);
    const roll = random(depth > 0 ? 8 : 3);
    if (roll < 3) return { kind: 'class', name: pick(['Animal', 'Cat', 'Dog']), args: [] };
    if (roll < 6) return { kind: 'list', mark: pick(['both', 'both', 'out', 'in'] as const), of: type(depth - 1) };
    if (roll === 6 && open.length) {
      const def = pick(open);
      return { kind: 'class', name: def.name, args: def.typeParams.map(() => type(depth - 1)) };
    }
    return { kind: 'fn', params: [type(depth - 1)], result: random(3) ? INT : type(depth - 1) };
  }
  /** An expression that may stand where `goal` is written, by one of the sets of rules. */
  function value(goal: VaType, scope: Variable[], depth: number): string | undefined {
    if (goal.kind === 'int') return String(random(30));
    const fitting = scope.filter((item) => allowed(item.type, goal));
    if (fitting.length && (depth <= 0 || random(3) > 0)) return pick(fitting).name;
    if (goal.kind === 'fn') {
      const found = [...known].filter(([, own]) => allowed(own, goal));
      return found.length ? pick(found)[0] : undefined;
    }
    if (goal.kind === 'list') {
      const items = Array.from({ length: depth > 0 ? random(3) : 0 }, () => value(goal.of, scope, depth - 1));
      return items.includes(undefined) ? undefined : `[${items.join(', ')}]`;
    }
    if (goal.kind !== 'class') return undefined;
    const below = [...classes.values()].filter((def) => {
      const own: ClassType = { kind: 'class', name: def.name, args: def.typeParams.map((name) => ({ kind: 'param', name })) };
      const top = climb(own, goal.name, classes)?.at(-1);
      return top && (def.name === goal.name || def.typeParams.length === goal.args.length);
    });
    const def = pick(below);
    // The classes above hand their type parameters down unchanged, or have none.
    const made: ClassType = { kind: 'class', name: def.name, args: goal.args };
    const args = fieldsOf(made, classes).map((place) => value(substitute(place.type, new Map()), scope, depth - 1));
    return args.includes(undefined) ? undefined : `${def.name}(${args.join(', ')})`;
  }
  /** A statement that takes something apart until it finds an integer to print. */
  function show(text: string, own: VaType, scope: Variable[], depth: number): string | undefined {
    if (own.kind === 'int') return `print(${text});`;
    if (depth <= 0) return undefined;
    if (own.kind === 'list') {
      const inner = random(4) ? show(`${text}[${random(3) ? 'len(' + text + ') - 1' : 0}]`, own.mark === 'in' ? { kind: 'any' } : own.of, scope, depth - 1) : undefined;
      return inner ? `if (len(${text}) > 0) { ${inner} }` : `print(len(${text}));`;
    }
    if (own.kind === 'class') {
      const place = pick(fieldsOf(own, classes));
      return show(`${text}.${place.name}`, place.type, scope, depth - 1);
    }
    if (own.kind !== 'fn' || own.result.kind === 'void') return undefined;
    const args = own.params.map((param) => value(param, scope, 1));
    return args.includes(undefined) ? undefined : show(`${text}(${args.join(', ')})`, own.result, scope, depth - 1);
  }
  function statement(scope: Variable[]): string | undefined {
    const roll = random(10);
    if (roll < 4 || scope.length < 2) {
      if (scope.length >= 10) return undefined;
      const own = type(2);
      const text = value(own, scope, 2);
      if (!text) return undefined;
      const name = `v${names++}`;
      scope.push({ name, type: own });
      return `${typeText(own)} ${name} = ${text};`;
    }
    const target = pick(scope);
    if (roll < 5) {
      const text = value(target.type, scope.filter((item) => item !== target), 1);
      return text && `${target.name} = ${text};`;
    }
    if (roll < 8) {
      const own = target.type;
      if (own.kind === 'list' && (own.mark !== 'out' || random(4) === 0)) {
        const text = value(own.of, scope, 1);
        return text && (random(3) ? `push(${target.name}, ${text});` : `if (len(${target.name}) > 0) { ${target.name}[0] = ${text}; }`);
      }
      if (own.kind === 'class') {
        const place = fieldsOf(own, classes).find((item) => item.mutable);
        const text = place && value(place.type, scope, 1);
        return text && `${target.name}.${place!.name} = ${text};`;
      }
      const [name, called] = pick([...known]);
      if (called.kind !== 'fn') return undefined;
      const args = called.params.map((param) => value(param, scope, 1));
      return args.includes(undefined) ? undefined : `${name}(${args.join(', ')});`;
    }
    return show(target.name, target.type, scope, 4);
  }

  const lines: string[] = [];
  if (!known.size) known.set('nothing', { kind: 'fn', params: [], result: VOID });
  const scope: Variable[] = [];
  for (let tries = 0; tries < 40 && lines.length < 12; tries++) {
    const line = statement(scope);
    if (line && !line.includes('nothing(')) lines.push(line);
  }
  for (const item of scope) {
    const line = show(item.name, item.type, scope, 4);
    if (line) lines.push(line);
  }
  return lines.some((line) => line.includes('print')) ? `${head}${chosen.join('')}${lines.join('\n')}\n` : undefined;
}
