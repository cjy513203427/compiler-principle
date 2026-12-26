import { T } from '../i18n';
import { Facts, type Fact } from './nullfacts';
import { fail, typeText, type Name, type NsBlock, type NsExpr, type NsFunction, type NsProgram, type NsStmt, type NsType, type Of, type Span, type TypeName } from './nulllang';

// Names, types and null of the Kotlin subset, worked out in one walk in the order of execution, as Kotlin's compiler
// does it. Mistakes that have nothing to do with null stop the analysis; those about null are collected.

export type { NsType, Span } from './nulllang';
/** The names Kotlin's compiler uses for these messages. */
export type NsCode =
  | 'UNSAFE_CALL' | 'UNSAFE_OPERATOR_CALL' | 'SMARTCAST_IMPOSSIBLE' | 'INITIALIZER_TYPE_MISMATCH' | 'ASSIGNMENT_TYPE_MISMATCH' | 'RETURN_TYPE_MISMATCH' | 'ARGUMENT_TYPE_MISMATCH' | 'CONDITION_TYPE_MISMATCH' | 'NULL_FOR_NONNULL_TYPE'
  | 'SENSELESS_COMPARISON' | 'UNNECESSARY_SAFE_CALL' | 'UNNECESSARY_NOT_NULL_ASSERTION' | 'USELESS_ELVIS' | 'USELESS_ELVIS_RIGHT_IS_NULL' | 'USELESS_ELVIS_LEFT_IS_NULL';
export interface NsMessage { readonly code: NsCode; readonly warning: boolean; readonly at: Span; readonly wanted?: NsType; readonly found?: NsType; readonly always?: boolean; readonly place?: string }

export interface NsVar { readonly id: string; readonly name: string; readonly at: Span; type: NsType; readonly fixed: boolean; readonly param: boolean; readonly inferred: boolean }
/** One line of the table "what is known here". */
export interface Known { readonly text: string; readonly declared: NsType; readonly now: NsType; readonly because?: Span; readonly stable: boolean }
export type NsEvent = { readonly at: Span; readonly function: NsFunction; readonly known: readonly Known[] } & (
  | { readonly kind: 'enter' }
  | { readonly kind: 'declare'; readonly variable: NsVar; readonly from: NsType }
  | { readonly kind: 'assign'; readonly text: string; readonly from: NsType }
  | { readonly kind: 'use'; readonly text: string; readonly declared: NsType; readonly now: NsType; readonly because?: Span }
  | { readonly kind: 'message'; readonly message: NsMessage }
  | { readonly kind: 'branch'; readonly side: boolean; readonly condition: Span }
  | { readonly kind: 'join' }
  | { readonly kind: 'repeat'; readonly names: readonly string[] }
  | { readonly kind: 'leave'; readonly condition: Span }
);
export interface NsTyped { readonly program: NsProgram; readonly types: ReadonlyMap<NsExpr, NsType>; readonly names: ReadonlyMap<NsExpr, NsVar>; readonly variables: ReadonlyMap<NsStmt, NsVar>; readonly messages: NsMessage[]; readonly events: NsEvent[] }

export const INT: NsType = { name: 'Int', nullable: false };
export const STRING: NsType = { name: 'String', nullable: false };
export const BOOLEAN: NsType = { name: 'Boolean', nullable: false };
export const UNIT: NsType = { name: 'Unit', nullable: false };
/** The type of null alone, and of an expression that never has a value. */
export const NULL: NsType = { name: 'Nothing', nullable: true };
export const NEVER: NsType = { name: 'Nothing', nullable: false };
const same = (a: NsType, b: NsType) => a.name === b.name && a.nullable === b.nullable;
const isNever = (type: NsType) => type.name === 'Nothing' && !type.nullable;
const isNull = (type: NsType) => type.name === 'Nothing' && type.nullable;
const plain = (type: NsType): NsType => ({ name: type.name, nullable: false });
/** The smallest type that both belong to; undefined for unrelated types. */
function common(a: NsType, b: NsType): NsType | undefined {
  if (isNever(a)) return b;
  if (isNever(b)) return a;
  const name = a.name === 'Nothing' ? b.name : b.name === 'Nothing' || a.name === b.name ? a.name : undefined;
  return name === undefined ? undefined : { name, nullable: a.nullable || b.nullable };
}

/** What an expression gives: its type, and how facts about its value are kept. */
interface Got {
  readonly type: NsType;
  /** The type without what the flow says, for a variable or a property. */
  readonly declared: NsType;
  readonly key?: string;
  /** Can the value change between the check and the use? */
  readonly unstable?: boolean;
  readonly text?: string;
  /** Known to be null here. */
  readonly none?: boolean;
  /** Known to be null and not to be null: this code never runs. */
  readonly never?: boolean;
  /** Known to be null, although its type does not allow that. */
  readonly wrong?: boolean;
  /** Where a chain of ?. began. */
  readonly start?: Facts;
}

export function checkNullsafe(program: NsProgram): NsTyped {
  const classes = new Map(program.classes.map((one) => [one.name.text, one]));
  const functions = new Map(program.functions.map((one) => [one.name.text, one]));
  const types = new Map<NsExpr, NsType>();
  const names = new Map<NsExpr, NsVar>();
  const variables = new Map<NsStmt, NsVar>();
  const messages: NsMessage[] = [];
  const events: NsEvent[] = [];
  let ids = 0;
  let changes = 0;

  const known = (type: TypeName) => {
    if (!['Int', 'String', 'Boolean'].includes(type.type.name) && !classes.has(type.type.name)) fail(type, T('不认识类型 {#0}。这里有 Int、String、Boolean 和程序自己的类。', type.type.name));
    return type.type;
  };
  for (const one of program.classes) one.properties.forEach((property) => known(property.type));
  const resultOf = (one: NsFunction): NsType => {
    if (!one.result) return UNIT;
    if (one.result.type.name === 'Unit' && !one.result.type.nullable) return UNIT;
    return known(one.result);
  };
  for (const one of program.functions) { one.params.forEach((param) => known(param.type)); resultOf(one); }

  for (const fun of program.functions) check(fun);
  return { program, types, names, variables, messages, events };

  function check(fun: NsFunction) {
    /** What is known at the current place; undefined where the program never gets. */
    let flow: Facts | undefined = Facts.start();
    const scopes: Map<string, NsVar>[] = [new Map()];
    const byId = new Map<string, NsVar>();
    const wanted = resultOf(fun);

    const newVar = (name: Name, type: NsType, fixed: boolean, param: boolean, inferred: boolean): NsVar => {
      const variable: NsVar = { id: String(++ids), name: name.text, at: { start: name.start, end: name.end }, type, fixed, param, inferred };
      byId.set(variable.id, variable);
      scopes.at(-1)!.set(name.text, variable);
      return variable;
    };
    const find = (name: string): NsVar | undefined => { for (let at = scopes.length - 1; at >= 0; at--) { const found = scopes[at]!.get(name); if (found) return found; } return undefined; };

    /* -------------------------------------------------------------- events */

    const narrowed = (declared: NsType, fact: Fact | undefined): NsType =>
      fact?.some ? plain(declared) : declared;
    /** Known to be null, and nothing known that contradicts it. */
    const isNone = (declared: NsType, fact: Fact | undefined) => !!fact?.none && !fact.some && declared.nullable;
    const shownAs = (declared: NsType, fact: Fact | undefined) => (isNone(declared, fact) ? NULL : narrowed(declared, fact));
    function describe(key: string): { text: string; declared: NsType; stable: boolean } | undefined {
      const [id, ...path] = key.split('.');
      const variable = byId.get(id!);
      if (!variable || find(variable.name) !== variable) return undefined;
      let [type, stable, text] = [variable.type, true, variable.name];
      for (const name of path) {
        const found = property(type.name, name)!;
        [type, stable, text] = [found.type, stable && found.stable, `${text}.${name}`];
      }
      return { text, declared: type, stable };
    }
    /** The table of the page: variables whose type leaves something open, and properties about which something is known. */
    function table(): Known[] {
      if (!flow) return [];
      const rows: Known[] = [];
      for (const variable of new Set(scopes.flatMap((scope) => [...scope.values()]))) {
        if (find(variable.name) !== variable || !variable.type.nullable) continue;
        const fact = flow.get(variable.id);
        rows.push({ text: variable.name, declared: variable.type, now: shownAs(variable.type, fact), because: fact?.because, stable: true });
      }
      for (const [key, fact] of flow.all()) {
        if (!key.includes('.')) continue;
        for (const name of [key, ...flow.aliasesOf(key.slice(0, key.indexOf('.'))).map((alias) => alias + key.slice(key.indexOf('.')))]) {
          const shown = describe(name);
          if (shown?.declared.nullable && !rows.some((row) => row.text === shown.text)) rows.push({ ...shown, now: shownAs(shown.declared, fact), because: fact.because });
        }
      }
      return rows;
    }
    const note = (event: Record<string, unknown> & { kind: NsEvent['kind']; at: Span }) => { events.push({ ...event, function: fun, known: table() } as unknown as NsEvent); };
    function report(code: NsCode, at: Span, more: Partial<NsMessage> = {}, warning = false) {
      const message: NsMessage = { code, warning, at: { start: at.start, end: at.end }, ...more };
      messages.push(message);
      note({ kind: 'message', at: message.at, message });
    }

    /* --------------------------------------------------------- expressions */

    const synthetic = () => `#${++ids}`;
    const got = (expr: NsExpr, type: NsType, more: Partial<Got> = {}): Got => { types.set(expr, type); return { type, declared: type, ...more }; };
    /** Reading a variable or a property: the declared type, narrowed by what the flow knows. */
    function read(expr: NsExpr, key: string, text: string, declared: NsType, unstable: boolean): Got {
      const fact = flow?.get(key);
      const now = shownAs(declared, fact);
      if (fact && !unstable && !same(now, declared)) note({ kind: 'use', at: { start: expr.start, end: expr.end }, text, declared, now, because: fact.because });
      return got(expr, unstable ? declared : narrowed(declared, fact), { declared, key, unstable, text, none: !unstable && isNone(declared, fact), never: !!fact?.some && fact.none, wrong: !!fact?.none && !declared.nullable });
    }

    /** `want` is the type written down for the place that the value goes to. */
    function value(expr: NsExpr, want?: NsType): Got {
      switch (expr.kind) {
        case 'number': return got(expr, INT);
        case 'string': return got(expr, STRING);
        case 'boolean': return got(expr, BOOLEAN);
        case 'null': return got(expr, NULL, { none: true });
        case 'name': {
          const variable = find(expr.name) ?? fail(expr, functions.has(expr.name) || classes.has(expr.name) ? T('{#0} 后面要写圆括号。', expr.name) : T('没有叫 {#0} 的变量。', expr.name));
          names.set(expr, variable);
          return read(expr, variable.id, variable.name, variable.type, false);
        }
        case 'member': return member(expr);
        case 'call': return call(expr);
        case 'assert': {
          const inner = operand(expr.operand);
          const text = inner.text;
          if (!inner.type.nullable) report('UNNECESSARY_NOT_NULL_ASSERTION', expr.at, { found: inner.type }, true);
          if (flow && inner.key) flow.learn(inner.key, 'some', { start: expr.start, end: expr.end });
          if (inner.none) fail(expr, T('这里一定是 null，!! 一定会出错。'));
          if (inner.never) flow = undefined;
          return got(expr, plain(inner.type), { key: inner.key?.startsWith('#') ? undefined : inner.key, unstable: inner.unstable, text });
        }
        case 'not': {
          const inner = operand(expr.operand);
          if (inner.type.name !== 'Boolean') wrongType(expr.operand, BOOLEAN, inner.type);
          if (inner.type.nullable) report('UNSAFE_CALL', expr.at, { found: inner.type });
          const key = synthetic();
          if (flow && inner.key && !inner.type.nullable) { flow.imply(key, 'true', inner.key, 'false'); flow.imply(key, 'false', inner.key, 'true'); }
          return got(expr, BOOLEAN, { key });
        }
        case 'minus': {
          const inner = operand(expr.operand);
          if (inner.type.name !== 'Int') wrongType(expr.operand, INT, inner.type);
          if (inner.type.nullable) report('UNSAFE_CALL', expr.at, { found: inner.type });
          return got(expr, INT);
        }
        case 'binary': return expr.operator === '&&' || expr.operator === '||' ? logic(expr) : expr.operator === '==' || expr.operator === '!=' ? equality(expr) : arithmetic(expr);
        case 'elvis': return elvis(expr, want);
        case 'if': {
          condition(expr.condition);
          const outer = flow;
          const [yes, no] = split(expr.condition);
          flow = yes;
          const then = value(expr.then);
          const afterThen = flow;
          flow = no;
          const other = value(expr.other);
          flow = meet(outer, [afterThen, flow]);
          return got(expr, common(then.type, other.type) ?? fail(expr, T('if 的两边要是同一种类型：{#0} 和 {#1}。', typeText(then.type), typeText(other.type))), { none: then.none && other.none });
        }
        case 'return': {
          leave(expr);
          return got(expr, NEVER);
        }
      }
    }
    const operand = (expr: NsExpr, want?: NsType): Got => {
      const result = value(expr, want);
      if (result.type.name === 'Unit') fail(expr, T('这个函数没有返回值，不能当作值来用。'));
      return result;
    };
    const wrongType = (at: Span, want: NsType, found: NsType): never => fail(at, T('这里要 {#0}，不能是 {#1}。', want.name, typeText(found)));

    function member(expr: Of<'member'>): Got {
      const object = operand(expr.object);
      const base = object;
      const known = property(base.type.name, expr.name.text);
      if (!known) fail(expr.name, T('{#0} 没有属性 {#1}。', base.type.name, expr.name.text));
      const declared = known!.type;
      const real = object.key && !object.key.startsWith('#') ? `${object.key}.${expr.name.text}` : undefined;
      const text = object.text ? `${object.text}.${expr.name.text}` : undefined;
      const unstable = !!object.unstable || !known!.stable;
      if (!expr.safe) {
        if (object.type.nullable) unsafe(expr, object);
        return real ? read(expr, real, text!, declared, unstable) : got(expr, declared);
      }
      if (!object.type.nullable) report('UNNECESSARY_SAFE_CALL', expr.dot, { found: object.type }, true);
      // a?.b?.c is one chain: all ways that end early lead to its end, so its start is the place where they parted.
      const outer = flow;
      const start = expr.object.kind === 'member' && expr.object.safe ? object.start : flow;
      const inside = flow?.fork();
      if (inside && object.key) inside.learn(object.key, 'some', { start: expr.object.start, end: expr.dot.end });
      flow = inside;
      // The result of ?. counts as nullable, even if the object cannot be null or the property was checked before.
      const result: NsType = { name: declared.name, nullable: true };
      const none = real !== undefined && !unstable && !!flow?.get(real)?.none;
      flow = meet(start, [outer, inside]);
      const key = real ?? synthetic();
      if (flow && inside) flow.implyAll(key, 'some', [...inside.all()].filter(([name, fact]) => !(fact.some && flow!.get(name)?.some)));
      return got(expr, result, { key, unstable, text, none, start });
    }
    /** `stable`: can two reads give different values? The compiler does not vouch for properties of other libraries. */
    function property(owner: string, name: string): { type: NsType; fixed: boolean; stable: boolean } | undefined {
      if (owner === 'String' && name === 'length') return { type: INT, fixed: true, stable: false };
      const found = classes.get(owner)?.properties.find((one) => one.name.text === name);
      return found && { type: found.type.type, fixed: found.fixed, stable: found.fixed };
    }
    /** `x.name` where x may be null. */
    function unsafe(expr: Of<'member'>, object: Got) {
      if (blocked(expr.object, object)) report('SMARTCAST_IMPOSSIBLE', expr.object, { found: object.type, wanted: plain(object.type), place: object.text });
      else report('UNSAFE_CALL', expr.dot, { found: object.type });
    }

    function call(expr: Of<'call'>): Got {
      if (expr.name.text === 'println') {
        if (expr.args.length !== 1) fail(expr, T('println 要一个参数。'));
        operand(expr.args[0]!);
        return got(expr, UNIT);
      }
      const made = classes.get(expr.name.text);
      const called = functions.get(expr.name.text);
      if (!made && !called) fail(expr.name, T('没有叫 {#0} 的函数或类。', expr.name.text));
      const params = made ? made.properties : called!.params;
      if (expr.args.length !== params.length) fail(expr, T('{#0} 的参数个数不对：要 {#1} 个，这里写了 {#2} 个。', expr.name.text, params.length, expr.args.length));
      expr.args.forEach((arg, index) => fits(arg, params[index]!.type.type, 'ARGUMENT_TYPE_MISMATCH'));
      return got(expr, made ? { name: made.name.text, nullable: false } : resultOf(called!));
    }
    /** It was checked, but its value may have changed since: the check does not count. */
    const blocked = (expr: NsExpr, from: Got) => !!from.unstable && !!from.key && !(expr.kind === 'member' && expr.safe) && !!flow?.get(from.key)?.some;
    /** A value goes to a place with a type. */
    function fits(expr: NsExpr, want: NsType, code: NsCode): Got {
      const found = operand(expr, want);
      if (found.type.name !== 'Nothing' && found.type.name !== want.name) wrongType(expr, want, found.type);
      if (found.type.nullable && !want.nullable) {
        if (expr.kind === 'null') report('NULL_FOR_NONNULL_TYPE', expr, { wanted: want, found: found.type });
        else {
          const place = blocked(expr, found) ? found.text : undefined;
          report(place && code !== 'INITIALIZER_TYPE_MISMATCH' && code !== 'ASSIGNMENT_TYPE_MISMATCH' ? 'SMARTCAST_IMPOSSIBLE' : code, expr, { wanted: want, found: found.type, place });
        }
      }
      return found;
    }

    function arithmetic(expr: Of<'binary'>): Got {
      const left = operand(expr.left);
      if (left.type.name === 'String' && expr.operator === '+') {
        operand(expr.right);
        return got(expr, STRING);
      }
      if (left.type.name !== 'Int') wrongType(expr.left, INT, left.type);
      if (left.type.nullable) report('UNSAFE_OPERATOR_CALL', expr.at, { found: left.type });
      const right = operand(expr.right);
      for (const [side, one] of [[expr.left, left], [expr.right, right]] as const) if (one.none) fail(side, T('这里它一定是 null，不能参加计算。'));
      if (right.type.name !== 'Int') wrongType(expr.right, INT, right.type);
      if (right.type.nullable && !left.never) report('ARGUMENT_TYPE_MISMATCH', expr.right, { found: right.type, wanted: INT });
      return got(expr, /^[<>]/.test(expr.operator) ? BOOLEAN : INT);
    }

    function equality(expr: Of<'binary'>): Got {
      const left = operand(expr.left);
      const right = operand(expr.right);
      const equal = expr.operator === '==';
      const because = { start: expr.start, end: expr.end };
      if (!common(left.type, right.type)) fail(expr, T('{#0} 和 {#1} 不能比较。', typeText(left.type), typeText(right.type)));
      if (left.none || right.none) {
        if (left.none && right.none) report('SENSELESS_COMPARISON', because, { always: equal }, true);
        else if (!(left.none ? right : left).type.nullable) report('SENSELESS_COMPARISON', because, { always: !equal }, true);
      }
      const key = synthetic();
      const [yes, no]: Outcome2 = equal ? ['true', 'false'] : ['false', 'true'];
      const constant = [expr.left, expr.right].find((one) => ['number', 'string', 'boolean'].includes(one.kind));
      if (constant) {
        const other = constant === expr.left ? right : left;
        if (flow && other.key) {
          flow.imply(key, yes, other.key, 'some', because);
          if (constant.kind === 'boolean') {
            flow.imply(key, yes, other.key, constant.value ? 'true' : 'false', because);
            if (!other.type.nullable) flow.imply(key, no, other.key, constant.value ? 'false' : 'true', because);
          }
        }
      } else if (left.none || right.none) {
        for (const [one, other] of [[left, right], [right, left]] as const) if (flow && one.none && other.key) { flow.imply(key, yes, other.key, 'null', because); flow.imply(key, no, other.key, 'some', because); }
      } else if (flow) {
        if (left.type.nullable && !right.type.nullable && left.key) flow.imply(key, yes, left.key, 'some', because);
        if (right.type.nullable && !left.type.nullable && right.key) flow.imply(key, yes, right.key, 'some', because);
      }
      return got(expr, BOOLEAN, { key });
    }

    /** The two sides after a condition: what is known if it holds, and if not. */
    function split(expr: NsExpr, key = keys.get(expr)): [Facts | undefined, Facts | undefined] {
      if (!flow) return [undefined, undefined];
      const [yes, no] = [flow.fork(), flow.fork()];
      if (key) { yes.learn(key, 'true', expr); no.learn(key, 'false', expr); }
      return [yes, no];
    }
    function condition(expr: NsExpr): Got {
      const result = operand(expr);
      if (result.type.name !== 'Boolean') wrongType(expr, BOOLEAN, result.type);
      if (result.type.nullable) {
        report(blocked(expr, result) ? 'SMARTCAST_IMPOSSIBLE' : 'CONDITION_TYPE_MISMATCH', expr, { found: result.type, wanted: BOOLEAN, place: result.text });
      }
      if (result.key && !result.type.nullable) keys.set(expr, result.key);
      return result;
    }

    function logic(expr: Of<'binary'>): Got {
      const and = expr.operator === '&&';
      const [both, one]: Outcome2 = and ? ['true', 'false'] : ['false', 'true'];
      const left = condition(expr.left);
      const outer = flow;
      const right = flow?.fork();
      const learn = (facts: Facts | undefined, from: Got, is: 'true' | 'false', at: NsExpr) => {
        // A Boolean? here is a mistake; Kotlin still draws conclusions from it, but only if it knows some already.
        if (!facts || !from.key || (from.type.nullable && !facts.implies(from.key))) return;
        facts.learn(from.key, is, at);
        if (from.type.nullable) facts.learn(from.key, 'some', at);
      };
      learn(right, left, both, expr.left);
      flow = right;
      const second = condition(expr.right);
      const afterRight = flow;
      const key = synthetic();
      const early = outer?.fork();
      if (!left.type.nullable) learn(early, left, one, expr.left);
      flow = meet(outer, [early, afterRight]);
      if (flow && outer && afterRight) {
        const all = afterRight.fork();
        if (!second.type.nullable) learn(all, second, both, expr.right);
        flow.implyAll(key, both, all.all());
        // The other outcome has two possible reasons; what follows from both of them is known. Only "not null" is
        // carried over: `a == null || a == null` tells Kotlin nothing about a.
        const reasons = [follows(outer, left, one, expr.left), follows(afterRight, second, one, expr.right)];
        for (const [name, fact] of afterRight.all()) if (fact.some) reasons[1]!.add(name);
        for (const name of reasons[0]!) if (reasons[1]!.has(name)) flow.imply(key, one, name, 'some', expr, true);
      }
      return got(expr, BOOLEAN, { key });
    }

    /** The variables that are not null if `from` turns out to be `is`. */
    const follows = (facts: Facts, from: Got, is: 'true' | 'false', at: NsExpr) =>
      new Set(from.key && !from.type.nullable ? facts.consequences(from.key, is, at).filter((one) => one.is === 'some').map((one) => one.on) : []);

    function elvis(expr: Of<'elvis'>, want?: NsType): Got {
      const left = operand(expr.left, want);
      const outer = flow;
      const some = flow?.fork();
      const none = flow?.fork();
      if (left.key) { some?.learn(left.key, 'some', expr.left); none?.learn(left.key, 'null', expr.left); }
      flow = none;
      const right = value(expr.right);
      // An if on the left is typed together with the place that the whole goes to; Kotlin gives no warning there.
      const open = left.type.nullable || (expr.left.kind === 'if' && !!want);
      if (right.never || right.wrong) flow = undefined;
      if (right.type.name === 'Unit') fail(expr.right, T('这个函数没有返回值，不能当作值来用。'));
      if (!open) report('USELESS_ELVIS', { start: expr.at.start, end: expr.end }, { found: left.type }, true);
      else if (isNull(left.type)) report('USELESS_ELVIS_LEFT_IS_NULL', { start: expr.start, end: expr.at.end }, {}, true);
      else if (isNull(right.type)) report('USELESS_ELVIS_RIGHT_IS_NULL', { start: expr.at.start, end: expr.end }, {}, true);
      flow = meet(expr.left.kind === 'member' && expr.left.safe ? left.start : outer, [some, flow]);
      const key = synthetic();
      if (flow && left.type.nullable && left.key && right.none) flow.imply(key, 'some', left.key, 'some', expr.left, true);
      if (flow && left.type.nullable && expr.right.kind === 'boolean' && some) flow.implyAll(key, expr.right.value ? 'false' : 'true', some.all());
      return got(expr, common(plain(left.type), right.type) ?? fail(expr, T('?: 的两边要是同一种类型：{#0} 和 {#1}。', typeText(left.type), typeText(right.type))), { key, none: left.none && right.none });
    }

    function meet(base: Facts | undefined, ways: readonly (Facts | undefined)[]): Facts | undefined {
      const alive = ways.filter((way) => way !== undefined);
      return alive.length ? Facts.join(base!, alive) : undefined;
    }

    /* ---------------------------------------------------------- statements */

    function leave(expr: Span & { value?: NsExpr }) {
      if (expr.value) {
        if (same(wanted, UNIT)) fail(expr.value, T('这个函数没有写返回类型，return 后面不能写值。'));
        fits(expr.value, wanted, 'RETURN_TYPE_MISMATCH');
      } else if (!same(wanted, UNIT)) fail(expr, T('这里的 return 要写返回值。'));
      flow = undefined;
    }
    function block(body: NsBlock) {
      scopes.push(new Map());
      for (const statement of body.body) {
        if (!flow) fail(statement, T('程序走不到这一句。'));
        run(statement);
      }
      scopes.pop();
    }
    /** `variable` or `x.name` gets the value of `from`. */
    function store(key: string, to: { type: NsType; fixed: boolean; fresh: boolean; open: boolean }, from: Got) {
      if (!flow) return;
      if (!to.fresh) flow.assigned(key, ++changes);
      const real = from.key && !from.key.startsWith('#');
      if (real && !to.open && !from.unstable) flow.alias(key, from.key!);
      else if (from.key && to.fixed) flow.move(from.key, key);
      // An assignment narrows the type of the variable. A declaration does so only for var, when the value is itself a
      // variable of which more is known than its declared type.
      if (to.fresh && (to.fixed || !real || (same(from.type, from.declared) && !from.none))) return;
      if (!from.type.nullable) flow.learn(key, 'some');
      else if (from.none) flow.learn(key, 'null');
    }
    function run(statement: NsStmt) {
      const at = { start: statement.start, end: statement.end };
      switch (statement.kind) {
        case 'declare': {
          const want = statement.type && known(statement.type);
          const from = want ? fits(statement.value, want, 'INITIALIZER_TYPE_MISMATCH') : operand(statement.value);
          if (!want && isNull(from.type)) fail(statement.value, T('只看 null 推不出类型，请写明，例如 val {#0}: String? = null。', statement.name.text));
          const variable = newVar(statement.name, want ?? (statement.fixed ? from.type : from.declared), statement.fixed, false, !want);
          variables.set(statement, variable);
          store(variable.id, { type: variable.type, fixed: statement.fixed, fresh: true, open: !!want }, from);
          note({ kind: 'declare', at, variable, from: from.type });
          return;
        }
        case 'assign': {
          const { target } = statement;
          if (target.kind === 'name') {
            const variable = find(target.name) ?? fail(target, T('没有叫 {#0} 的变量。', target.name));
            names.set(target, variable);
            if (variable.fixed) fail(target, variable.param ? T('参数 {#0} 不能重新赋值。', target.name) : T('{#0} 是用 val 声明的，不能重新赋值。', target.name));
            const from = fits(statement.value, variable.type, 'ASSIGNMENT_TYPE_MISMATCH');
            store(variable.id, { type: variable.type, fixed: false, fresh: false, open: false }, from);
            note({ kind: 'assign', at, text: target.name, from: from.type });
            return;
          }
          const object = operand(target.object);
          const found = property(object.type.name, target.name.text) ?? fail(target.name, T('{#0} 没有属性 {#1}。', object.type.name, target.name.text));
          if (!found.fixed === false) fail(target.name, T('{#0} 是用 val 声明的，不能重新赋值。', target.name.text));
          const outer = flow;
          if (target.safe) {
            if (!object.type.nullable) report('UNNECESSARY_SAFE_CALL', target.dot, { found: object.type }, true);
            flow = flow?.fork();
            if (object.key) flow?.learn(object.key, 'some', { start: target.object.start, end: target.dot.end });
          } else if (object.type.nullable) unsafe(target, object);
          const from = fits(statement.value, found.type, 'ASSIGNMENT_TYPE_MISMATCH');
          if (object.key && !object.key.startsWith('#') && flow) flow.assigned(flow.key(`${object.key}.${target.name.text}`), ++changes);
          if (target.safe) flow = meet(outer, [outer, flow]);
          note({ kind: 'assign', at, text: object.text ? `${object.text}.${target.name.text}` : target.name.text, from: from.type });
          return;
        }
        case 'run': value(statement.value); return;
        case 'return': leave(statement); return;
        case 'if': {
          condition(statement.condition);
          const outer = flow;
          const [yes, no] = split(statement.condition);
          flow = yes;
          note({ kind: 'branch', at: statement.then, side: true, condition: statement.condition });
          block(statement.then);
          const after = flow;
          flow = no;
          if (statement.other) {
            note({ kind: 'branch', at: statement.other, side: false, condition: statement.condition });
            block(statement.other);
          }
          flow = meet(outer, [after, flow]);
          if (flow) note({ kind: 'join', at: { start: statement.end - 1, end: statement.end } });
          return;
        }
        case 'while': {
          const changed = [...assignedIn(statement)].map(find).filter((one) => one !== undefined);
          const outer = flow!;
          flow = outer.fork();
          for (const variable of changed) flow.assigned(variable.id, ++changes);
          note({ kind: 'repeat', at: { start: statement.start, end: statement.start + 5 }, names: changed.map((one) => one.name) });
          condition(statement.condition);
          const [yes, no] = split(statement.condition);
          flow = yes;
          note({ kind: 'branch', at: statement.body, side: true, condition: statement.condition });
          block(statement.body);
          flow = no;
          note({ kind: 'leave', at: { start: statement.end - 1, end: statement.end }, condition: statement.condition });
          return;
        }
      }
    }

    const keys = new Map<NsExpr, string>();
    for (const param of fun.params) newVar(param.name, param.type.type, true, true, false);
    note({ kind: 'enter', at: { start: fun.start, end: fun.short ? fun.start + 3 : fun.body.start } });
    block(fun.body);
    if (flow && !same(wanted, UNIT)) fail(fun.close, T('函数 {#0} 有一条路走到末尾也没有 return。', fun.name.text));
  }
}
type Outcome2 = ['true' | 'false', 'true' | 'false'];

/** Names of variables that get a new value inside the loop. */
function assignedIn(statement: NsStmt): Set<string> {
  const found = new Set<string>();
  const walk = (one: NsStmt) => {
    if (one.kind === 'assign' && one.target.kind === 'name') found.add(one.target.name);
    if (one.kind === 'if') { one.then.body.forEach(walk); one.other?.body.forEach(walk); }
    if (one.kind === 'while') one.body.body.forEach(walk);
  };
  walk(statement);
  return found;
}
