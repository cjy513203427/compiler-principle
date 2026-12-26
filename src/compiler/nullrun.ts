import { NS_LIMITS, type NsBlock, type NsExpr, type NsFunction, type NsStmt, type Of, type Span } from './nulllang';
import type { NsCode, NsType, NsTyped } from './nullflow';

// The second half of lab 82: the places where a program follows a reference, what the compiler puts there, and one run
// of `main`. The run also works for programs with mistakes; it then does what a language without these checks would do.

export type NsPlaceKind = 'declared' | 'checked' | 'safe' | 'assert' | 'elvis' | 'unsafe';
/** One place that follows a reference or looks whether a value is null. */
export interface NsPlace { readonly at: Span; readonly mark: Span; readonly kind: NsPlaceKind; readonly text: string; readonly becomes: string; readonly type: NsType; readonly because?: Span; readonly function: string }

export interface NsObject { readonly id: number; readonly type: string; readonly fields: Map<string, NsValue> }
export type NsValue = null | undefined | number | string | boolean | NsObject;
export interface NsRunEvent {
  readonly at: Span; readonly function: string; readonly depth: number;
  readonly variables: readonly { readonly name: string; readonly value: string }[];
  readonly output: number;
  /** What the null checks of this statement found. */
  readonly checks: readonly NsCheck[];
}
export interface NsCheck { readonly place: Span; readonly kind: 'safe' | 'assert' | 'elvis' | 'unsafe'; readonly text: string; readonly wasNull: boolean }
export type NsEnd = { readonly kind: 'end' } | { readonly kind: 'null' | 'zero' | 'deep'; readonly at: Span; readonly function: string; readonly text: string } | { readonly kind: 'long' };
export interface NsRun { readonly events: readonly NsRunEvent[]; readonly output: readonly string[]; readonly end: NsEnd; readonly counts: ReadonlyMap<number, { times: number; nulls: number }>; readonly statements: number }

const RECORDED = 120;
const textOf = (typed: NsTyped, at: Span) => typed.program.source.slice(at.start, at.end).replace(/\s+/g, ' ');

/** Visits every expression of a statement, inner ones first. */
export function visit(statement: NsStmt, each: (expr: NsExpr) => void, assign?: (statement: Extract<NsStmt, { kind: 'assign' }>) => void): void {
  const walk = (expr: NsExpr | undefined): void => {
    if (!expr) return;
    switch (expr.kind) {
      case 'member': walk(expr.object); break;
      case 'call': expr.args.forEach(walk); break;
      case 'assert': case 'not': case 'minus': walk(expr.operand); break;
      case 'binary': case 'elvis': walk(expr.left); walk(expr.right); break;
      case 'if': walk(expr.condition); walk(expr.then); walk(expr.other); break;
      case 'return': walk(expr.value); break;
    }
    each(expr);
  };
  const block = (body?: NsBlock) => body?.body.forEach((one) => visit(one, each, assign));
  switch (statement.kind) {
    case 'declare': case 'run': case 'return': walk(statement.value); break;
    case 'assign':
      if (statement.target.kind === 'member') walk(statement.target.object);
      walk(statement.value);
      assign?.(statement);
      break;
    case 'if': walk(statement.condition); block(statement.then); block(statement.other); break;
    case 'while': walk(statement.condition); block(statement.body); break;
  }
}

/** Every place of the program, in the order of the text. */
export function placesOf(typed: NsTyped): NsPlace[] {
  const places: NsPlace[] = [];
  const wrong = (at: Span, code: NsCode) => typed.messages.some((one) => one.code === code && one.at.start === at.start && one.at.end === at.end);
  const because = new Map(typed.events.flatMap((one) => (one.kind === 'use' ? [[one.at.start * 100000 + one.at.end, one.because] as const] : [])));
  for (const fun of typed.program.functions) {
    const add = (at: Span, mark: Span, kind: NsPlaceKind, type: NsType, becomes: string, reason?: Span) =>
      places.push({ at: { start: at.start, end: at.end }, mark: { start: mark.start, end: mark.end }, kind, text: textOf(typed, at), becomes, type, because: reason, function: fun.name.text });
    const member = (expr: Of<'member'>, value?: string) => {
      const object = textOf(typed, expr.object);
      const type = typed.types.get(expr.object)!;
      const full = `${object}.${expr.name.text}${value === undefined ? '' : ` = ${value}`}`;
      if (expr.safe) add(expr, expr.dot, 'safe', type, value === undefined ? `${object} == null ? null : ${full}` : `if (${object} != null) ${full}`);
      else if (wrong(expr.dot, 'UNSAFE_CALL') || wrong(expr.object, 'SMARTCAST_IMPOSSIBLE')) add(expr, expr.dot, 'unsafe', type, full);
      else {
        const place = expr.object.start * 100000 + expr.object.end;
        add(expr, expr.dot, because.has(place) ? 'checked' : 'declared', type, full, because.get(place));
      }
    };
    fun.body.body.forEach((statement) => visit(statement, (expr) => {
      if (expr.kind === 'member') member(expr);
      if (expr.kind === 'assert') add(expr, expr.at, 'assert', typed.types.get(expr.operand)!, `if (${textOf(typed, expr.operand)} == null) throw new NullPointerException()`);
      if (expr.kind === 'elvis') {
        const [left, right] = [textOf(typed, expr.left), textOf(typed, expr.right)];
        add(expr, expr.at, 'elvis', typed.types.get(expr.left)!, expr.right.kind === 'return' ? `if (${left} == null) ${right}` : `${left} != null ? ${left} : ${right}`);
      }
    }, (one) => { if (one.target.kind === 'member') member(one.target, textOf(typed, one.value)); }));
  }
  return places.sort((a, b) => a.mark.start - b.mark.start);
}

export const isObject = (value: NsValue): value is NsObject => typeof value === 'object' && value !== null;
/** How println shows a value; an object gets a number where Kotlin prints an address. */
export const showValue = (value: NsValue, quoted = false): string =>
  value === undefined ? 'kotlin.Unit' : isObject(value) ? `${value.type}@${value.id}` : quoted && typeof value === 'string' ? `"${value}"` : String(value);

class Stop extends Error { constructor(readonly end: NsEnd) { super('stop'); } }
class Return { constructor(readonly value: NsValue) {} }
class Jump extends Error { constructor(readonly value: NsValue) { super('return'); } }

export function runNullsafe(typed: NsTyped): NsRun | undefined {
  const functions = new Map(typed.program.functions.map((one) => [one.name.text, one]));
  const classes = new Map(typed.program.classes.map((one) => [one.name.text, one]));
  const main = functions.get('main');
  if (!main || main.params.length) return undefined;
  const events: NsRunEvent[] = [];
  const output: string[] = [];
  const counts = new Map<number, { times: number; nulls: number }>();
  let [objects, statements, depth] = [0, 0, 0];
  let checks: NsCheck[] = [];

  /** Looks at a value the way the operator at `mark` does. */
  function check(expr: Span, mark: Span, kind: NsCheck['kind'], value: NsValue): boolean {
    const count = counts.get(mark.start) ?? { times: 0, nulls: 0 };
    count.times++;
    if (value === null) count.nulls++;
    counts.set(mark.start, count);
    if (kind !== 'unsafe' || value === null) checks.push({ place: { start: mark.start, end: mark.end }, kind, text: textOf(typed, expr), wasNull: value === null });
    return value === null;
  }

  function call(fun: NsFunction, args: NsValue[], at: Span, from: string): NsValue {
    if (depth >= NS_LIMITS.calls) throw new Stop({ kind: 'deep', at, function: from, text: textOf(typed, at) });
    depth++;
    const variables = new Map<string, { name: string; value: NsValue }>();
    const own = fun.name.text;
    const params = new Map(fun.params.map((param, index) => [param.name.text, args[index]]));
    const scopes: Map<string, string>[] = [new Map([...params.keys()].map((name) => [name, `p ${name}`]))];
    for (const [name, value] of params) variables.set(`p ${name}`, { name, value });
    const slot = (name: string) => { for (let index = scopes.length - 1; ; index--) { const found = scopes[index]!.get(name); if (found) return variables.get(found)!; } };
    const stopNull = (expr: Span): never => { throw new Stop({ kind: 'null', at: { start: expr.start, end: expr.end }, function: own, text: textOf(typed, expr) }); };
    /** A value that has to be there; without checks by the compiler the machine finds out. */
    const need = (expr: NsExpr, value: NsValue, mark: Span = expr): NsValue => { if (value === null) { check(expr, mark, 'unsafe', value); stopNull(expr); } return value; };

    function evaluate(expr: NsExpr): NsValue {
      switch (expr.kind) {
        case 'number': case 'string': case 'boolean': return expr.value;
        case 'null': return null;
        case 'name': return slot(expr.name).value;
        case 'member': {
          const object = evaluate(expr.object);
          if (expr.safe) { if (check(expr.object, expr.dot, 'safe', object)) return null; } else need(expr.object, object, expr.dot);
          return typeof object === 'string' ? object.length : (object as NsObject).fields.get(expr.name.text);
        }
        case 'call': {
          const values = expr.args.map(evaluate);
          if (expr.name.text === 'println') {
            if (output.length >= NS_LIMITS.prints) throw new Stop({ kind: 'long' });
            output.push(showValue(values[0]));
            return undefined;
          }
          const made = classes.get(expr.name.text);
          if (made) return { id: ++objects, type: made.name.text, fields: new Map(made.properties.map((one, index) => [one.name.text, values[index]])) };
          return call(functions.get(expr.name.text)!, values, expr, own);
        }
        case 'assert': {
          const value = evaluate(expr.operand);
          if (check(expr.operand, expr.at, 'assert', value)) stopNull(expr);
          return value;
        }
        case 'not': return !need(expr.operand, evaluate(expr.operand));
        case 'minus': return -(need(expr.operand, evaluate(expr.operand)) as number) | 0;
        case 'elvis': {
          const value = evaluate(expr.left);
          return check(expr.left, expr.at, 'elvis', value) ? evaluate(expr.right) : value;
        }
        case 'if': return evaluate(need(expr.condition, evaluate(expr.condition)) ? expr.then : expr.other);
        case 'return': throw new Jump(expr.value && evaluate(expr.value));
        case 'binary': return binary(expr);
      }
    }
    function binary(expr: Of<'binary'>): NsValue {
      const { operator } = expr;
      if (operator === '&&') return need(expr.left, evaluate(expr.left)) ? need(expr.right, evaluate(expr.right)) : false;
      if (operator === '||') return need(expr.left, evaluate(expr.left)) ? true : need(expr.right, evaluate(expr.right));
      const left = evaluate(expr.left);
      const right = evaluate(expr.right);
      if (operator === '==') return left === right;
      if (operator === '!=') return left !== right;
      if (typed.types.get(expr.left)!.name === 'String') return showValue(left) + showValue(right);
      const [a, b] = [need(expr.left, left) as number, need(expr.right, right) as number];
      switch (operator) {
        case '+': return (a + b) | 0;
        case '-': return (a - b) | 0;
        case '*': return Math.imul(a, b);
        case '<': return a < b;
        case '<=': return a <= b;
        case '>': return a > b;
        case '>=': return a >= b;
      }
      if (b === 0) throw new Stop({ kind: 'zero', at: { start: expr.start, end: expr.end }, function: own, text: textOf(typed, expr) });
      return operator === '/' ? (a / b) | 0 : a % b | 0;
    }

    /** Records what a statement (or the head of an if or a while) did. */
    function record(at: Span, work: () => void) {
      if (++statements > NS_LIMITS.steps) throw new Stop({ kind: 'long' });
      const outer = checks;
      checks = [];
      const index = events.length;
      const place = { start: at.start, end: at.end };
      const shown = depth;
      const event = () => ({ at: place, function: own, depth: shown, variables: [...new Map(scopes.flatMap((scope) => [...scope])).entries()].map(([name, key]) => ({ name, value: showValue(variables.get(key)!.value, true) })), output: output.length, checks });
      if (index < RECORDED) events.push(event());
      try { work(); } finally {
        if (index < RECORDED) events[index] = event();
        checks = outer;
      }
    }
    function block(body: NsBlock): Return | undefined {
      scopes.push(new Map());
      try {
        for (const statement of body.body) { const left = run(statement); if (left) return left; }
        return undefined;
      } finally { scopes.pop(); }
    }
    function run(statement: NsStmt): Return | undefined {
      switch (statement.kind) {
        case 'declare': record(statement, () => {
          const value = evaluate(statement.value);
          const key = `${statement.start} ${statement.name.text}`;
          variables.set(key, { name: statement.name.text, value });
          scopes.at(-1)!.set(statement.name.text, key);
        }); return undefined;
        case 'assign': record(statement, () => {
          const { target } = statement;
          if (target.kind === 'name') { const value = evaluate(statement.value); slot(target.name).value = value; return; }
          const object = evaluate(target.object);
          if (target.safe && check(target.object, target.dot, 'safe', object)) return;
          const value = evaluate(statement.value);
          if (!target.safe) need(target.object, object, target.dot);
          (object as NsObject).fields.set(target.name.text, value);
        }); return undefined;
        case 'run': record(statement, () => evaluate(statement.value)); return undefined;
        case 'return': {
          let value: NsValue;
          record(statement, () => { value = statement.value && evaluate(statement.value); });
          return new Return(value);
        }
        case 'if': {
          let chosen: NsBlock | undefined;
          record(statement.condition, () => { chosen = need(statement.condition, evaluate(statement.condition)) ? statement.then : statement.other; });
          return chosen && block(chosen);
        }
        case 'while': for (;;) {
          let on = false;
          record(statement.condition, () => { on = need(statement.condition, evaluate(statement.condition)) as boolean; });
          if (!on) return undefined;
          const left = block(statement.body);
          if (left) return left;
        }
      }
    }
    try { return block(fun.body)?.value; } catch (error) {
      if (error instanceof Jump) return error.value;
      throw error;
    } finally { depth--; }
  }

  let end: NsEnd = { kind: 'end' };
  try { call(main, [], main, 'main'); } catch (error) {
    if (!(error instanceof Stop)) throw error;
    end = error.end;
  }
  return { events, output, end, counts, statements };
}
