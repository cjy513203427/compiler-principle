import { ops } from './rewriteops';
import { evaluate, RulePanic, type Computed } from './rewriteexpr';
import { RW_LIMITS, type Action, type Place, type Rule, type RuleSet, type Statement, type Test, type TypeText } from './rewritelang';
import { addArgs, blockName, blockText, copyOf, copySource, deadCode, liveValues, removePhi, reset, setArg, setControl, swapSuccessors, valueName, valueText, type Block, type Func, type Value } from './rewritessa';

// Applies the rules as applyRewrite in Go's compiler does: go through all blocks and values, give every value at most
// one rule, and start again until a whole round changes nothing.

export type PassName = 'opt' | 'lower';
export type Stop = 'cycle' | 'limit' | 'panic';
export interface Change {
  readonly kind: 'rule' | 'copies' | 'phi' | 'dead' | 'control';
  readonly round: number;
  /** The value or block that changed: v12 or b1. */
  readonly at: string;
  readonly before: string;
  readonly after: string;
  /** New values that the rule made. */
  readonly made: readonly string[];
  readonly rule?: Rule;
  /** The two arguments of a commutative operation had to change places before the rule matched. */
  readonly swapped: boolean;
  /** What the names of the rule stand for. */
  readonly names: readonly (readonly [string, string])[];
  /** The function after this step; only the first steps keep it. */
  readonly state?: readonly BlockShot[];
}
export interface ValueShot { readonly id: number; readonly text: string; readonly op: string; readonly uses: number; readonly names: readonly string[]; readonly args: readonly number[] }
export interface BlockShot { readonly name: string; readonly preds: readonly string[]; readonly values: readonly ValueShot[]; readonly end: string }
export interface PassRun {
  readonly name: PassName;
  readonly before: readonly BlockShot[];
  readonly changes: readonly Change[];
  readonly rounds: number;
  readonly stop?: Stop;
  /** Right after the rules, with what nobody uses any more. */
  readonly after: readonly BlockShot[];
  /** What the following pass threw away. */
  readonly removed: readonly string[];
  readonly clean: readonly BlockShot[];
}

export const snapshot = (func: Func): BlockShot[] => func.blocks.map((block) => ({
  name: blockName(block), preds: block.preds.map((edge) => blockName(edge.block)), end: blockText(block),
  values: block.values.map((value) => ({ id: value.id, text: valueText(value), op: value.op, uses: value.uses, names: [...value.names], args: value.args.map((arg) => arg.id) })),
}));

type Env = Map<string, Computed>;
/** Stands in an environment when two arguments changed places. */
const SWAPPED = ' swapped';
const place = (from: Place, env: Env, block: Block): Computed => {
  switch (from.kind) {
    case 'arg': return (env.get(from.of) as Value).args[from.index]!;
    case 'name': return env.get(from.text)!;
    case 'control': return block.controls[0]!;
    case 'type': return (env.get(from.of) as Value).type;
    case 'aux': { const { aux } = env.get(from.of) as Value; return from.aux === 'bool' ? aux !== 0n : aux; }
  }
};
const typeOf = (type: TypeText, env: Env): string => type.fixed ?? (type.name!.endsWith('.Type') ? (env.get(type.name!.slice(0, -5)) as Value).type : env.get(type.name!) as string);
function fails(test: Test, env: Env, block: Block): boolean {
  switch (test.kind) {
    case 'op': return (env.get(test.name) as Value).op !== test.op;
    case 'aux': return place({ kind: 'aux', of: test.name, aux: test.aux }, env, block) !== evaluate(test.expr, env);
    case 'type': return (env.get(test.name) as Value).type !== typeOf(test.type, env);
    case 'same': return env.get(test.name) !== place(test.from, env, block);
    case 'condition': return !evaluate(test.expr, env);
  }
}
/** Carries out the statements from `index` on. With commutative operations it tries both orders, innermost first. */
function match(statements: readonly Statement[], index: number, env: Env, block: Block): Env | undefined {
  for (let at = index; at < statements.length; at++) {
    const statement = statements[at]!;
    if (statement.kind === 'declare') env.set(statement.name, place(statement.from, env, block));
    else if (statement.kind === 'break') { if (statement.tests.some((test) => fails(test, env, block))) return undefined; }
    else if (statement.kind === 'commute') {
      const [first, second] = [`${statement.of}_0`, `${statement.of}_1`];
      for (const order of [0, 1]) {
        const own = new Map(env);
        if (order === 1) { own.set(first, env.get(second)!); own.set(second, env.get(first)!); own.set(SWAPPED, true); }
        const found = match(statements, at + 1, own, block);
        if (found) return found;
      }
      return undefined;
    }
  }
  return env;
}
function build(func: Func, actions: readonly Action[], env: Env, block: Block): Value[] {
  const made: Value[] = [];
  for (const action of actions) {
    const target = 'name' in action ? env.get(action.name) as Value : env.get('v') as Value;
    switch (action.kind) {
      case 'copy': copyOf(target, env.get(action.of) as Value); break;
      case 'reset': reset(target, action.op); break;
      case 'retype': target.type = typeOf(action.type, env); break;
      case 'new': { const value = func.newValue(block, action.op, typeOf(action.type, env)); env.set(action.name, value); made.push(value); break; }
      case 'number': { const value = evaluate(action.expr, env); target.aux = typeof value === 'boolean' ? value ? 1n : 0n : value as bigint; break; }
      case 'args': addArgs(target, action.args.map((arg) => env.get(arg) as Value)); break;
      case 'block': block.kind = action.block; setControl(block, action.controls.length ? env.get(action.controls[0]!) as Value : undefined); break;
      case 'swap': swapSuccessors(block); break;
    }
  }
  return made;
}
export interface Use { readonly made: readonly Value[]; readonly swapped: boolean; readonly names: readonly (readonly [string, string])[] }
const shown = (value: Computed): string => typeof value === 'object' ? valueName(value as Value) : String(value);
function use(func: Func, rule: Rule, env: Env, block: Block): Use {
  const names = [...env].filter(([name]) => !/^v(_\d+)*$/.test(name) && name !== SWAPPED).map(([name, value]) => [name, shown(value)] as const);
  return { names, swapped: env.has(SWAPPED), made: build(func, rule.actions, env, block) };
}
/** Tries one rule on a value; undefined when it does not match. */
export function useRule(func: Func, rule: Rule, value: Value): Use | undefined {
  if (rule.ellipsis) { value.op = rule.ellipsis; return { made: [], swapped: false, names: [] }; }
  const env = match(rule.statements, 0, new Map<string, Computed>([['v', value], ...value.args.map((arg, index) => [`v_${index}`, arg] as const)]), value.block);
  return env && use(func, rule, env, value.block);
}
export function useBlockRule(func: Func, rule: Rule, block: Block): Use | undefined {
  if (rule.control && block.controls[0]!.op !== rule.control) return undefined;
  const env = match(rule.statements, 0, new Map(), block);
  return env && use(func, rule, env, block);
}
/** The first rule of the list that matches. */
function first<Target>(func: Func, rules: readonly Rule[] | undefined, target: Target, attempt: (func: Func, rule: Rule, target: Target) => Use | undefined): Use & { rule: Rule } | undefined {
  for (const rule of rules ?? []) {
    const found = attempt(func, rule, target);
    if (found) return { ...found, rule };
  }
  return undefined;
}
/** Memory cannot be thrown away by the rules. */
const removable = (value: Value) => value.type !== 'mem';

/** What the function computes, without the numbers of the values: two rules that undo each other come back to it. */
function shape(func: Func): string {
  const numbers = new Map<Value, number>();
  const lines: string[] = [];
  const walk = (value: Value): number => {
    const known = numbers.get(value);
    if (known !== undefined) return known;
    const args = value.args.map(walk);
    numbers.set(value, numbers.size);
    lines.push(`${value.op} ${value.type} ${value.aux} ${value.symbol ?? ''} ${blockName(value.block)} ${args.join()}`);
    return numbers.size - 1;
  };
  for (const block of func.blocks) lines.push(`${block.kind} ${block.controls.map(walk).join()} ${block.succs.map((edge) => blockName(edge.block)).join()}`);
  return lines.join('\n');
}
/** The same with numbers, as Go's compiler compares it. A cycle that makes new values never looks the same there. */
function exactText(func: Func): string {
  const live = liveValues(func);
  return func.blocks.map((block) => [...block.values.filter((value) => live.has(value)).map(valueText), blockText(block)].join('\n')).join('\n');
}

export function applyRules(func: Func, set: RuleSet, name: PassName, exact = false): PassRun {
  const before = snapshot(func);
  const changes: Change[] = [];
  const states = new Set<string>(exact ? [] : [shape(func)]);
  let rounds = 0;
  let stop: Stop | undefined;
  const note = (change: Pick<Change, 'kind' | 'at' | 'before' | 'after'>, found?: Use & { rule: Rule }) => changes.push({
    ...change, round: rounds + 1, rule: found?.rule, swapped: found?.swapped ?? false, names: found?.names ?? [], made: (found?.made ?? []).map(valueText),
    state: changes.length < RW_LIMITS.shown ? snapshot(func) : undefined,
  });
  const round = (): [boolean, boolean] => {
    let [changed, dead] = [false, false];
    for (const block of [...func.blocks]) {
      let [control] = block.controls;
      if (control?.op === 'Copy') {
        const text = blockText(block);
        while (control!.op === 'Copy') { control = control!.args[0]!; setControl(block, control); }
        note({ kind: 'control', at: blockName(block), before: text, after: blockText(block) });
      }
      const old = blockText(block);
      const turned = first(func, set.byBlock.get(block.kind), block, useBlockRule);
      if (turned) { changed = true; note({ kind: 'rule', at: blockName(block), before: old, after: blockText(block) }, turned); }
      for (const value of [...block.values]) {
        if (value.uses === 0 && removable(value)) {
          if (value.op !== 'Invalid') {
            const text = valueText(value);
            reset(value, 'Invalid');
            dead = true;
            note({ kind: 'dead', at: valueName(value), before: text, after: '' });
          }
          continue;
        }
        let text = valueText(value);
        if (removePhi(value)) { changed = true; note({ kind: 'phi', at: valueName(value), before: text, after: valueText(value) }); text = valueText(value); }
        let copies = false;
        value.args.forEach((arg, index) => {
          if (arg.op !== 'Copy') return;
          const source = copySource(arg);
          setArg(value, index, source);
          copies = true;
          for (let left = arg; left.uses === 0;) { const next = left.args[0]!; reset(left, 'Invalid'); left = next; }
        });
        if (copies) { changed = true; note({ kind: 'copies', at: valueName(value), before: text, after: valueText(value) }); text = valueText(value); }
        const done = first(func, set.byOp.get(value.op), value, useRule);
        if (done) { changed = true; note({ kind: 'rule', at: valueName(value), before: text, after: valueText(value) }, done); }
      }
    }
    return [changed, dead];
  };
  try {
    for (;;) {
      if (rounds >= RW_LIMITS.iterations || func.size > RW_LIMITS.values) { stop = 'limit'; break; }
      const [changed, dead] = round();
      if (!changed && !dead) break;
      rounds++;
      if (!changed) continue;
      const state = exact ? exactText(func) : shape(func);
      if (states.has(state)) { stop = 'cycle'; break; }
      states.add(state);
    }
  } catch (error) {
    if (!(error instanceof RulePanic)) throw error;
    stop = 'panic';
  }
  if (!stop) {
    for (const block of func.blocks) {
      for (const value of block.values) if (value.op === 'Invalid') func.free(value);
      block.values = block.values.filter((value) => value.op !== 'Invalid');
    }
  }
  const after = snapshot(func);
  const removed = stop ? [] : deadCode(func);
  return { name, before, changes, rounds, stop, after, removed, clean: stop ? after : snapshot(func) };
}

const SKIP = new Set(['InitMem', 'Arg', 'Phi', 'MakeResult', 'Copy']);
/** Operations that still belong to no machine; Go's compiler stops with "not lowered". */
export const notLowered = (func: Func): string[] => func.blocks.flatMap((block) => block.values).filter((value) => !SKIP.has(value.op) && ops.has(`generic.${value.op}`)).map(valueText);
