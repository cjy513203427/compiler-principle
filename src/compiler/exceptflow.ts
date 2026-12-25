import { isSub, isUnchecked, type ExBlock, type ExCatch, type ExClass, type ExExpr, type ExMethod, type ExProgram, type ExStmt, type ExTry, type ExType, type ExVar, type Span } from './exceptlang';

// Two of the four passes of javac's Flow over the program of lab 80. The first asks which statements can be reached and
// which blocks can run to their end; the second asks which exceptions every place can throw, and whether each checked
// one is caught or declared. Sets of classes are lists as in javac's Check, because the order decides which message
// comes first.

export type ExErrorKey = 'unreachable' | 'no-return' | 'unreported' | 'already-caught' | 'never-thrown' | 'dead-catch' | 'finally-ends';
export interface ExError extends Span {
  key: ExErrorKey;
  /** The position javac reports. */
  at: number;
  types: ExType[];
  /** A warning does not stop the compiler. */
  warning?: boolean;
  method: string;
}
export type ExEventKind = 'method' | 'try' | 'throws' | 'catch' | 'after' | 'finally' | 'swallow' | 'end';
export interface ExEvent {
  kind: ExEventKind;
  method: string;
  span: Span;
  /** What the event is about: the class thrown, or the classes of a catch clause. */
  types: ExType[];
  /** The class or classes that can still arrive here. */
  rest?: ExType[];
  /** Checked exceptions that somebody further out takes: a catch clause or the head of the method. */
  caught: ExType[];
  /** Checked exceptions that the code so far can let out. */
  thrown: ExType[];
  /** Thrown, checked, and nobody takes them. */
  open: ExType[];
  /** Where a call or throw of a checked exception ends up. */
  handled?: boolean;
  unchecked?: boolean;
  by?: 'call' | 'throw' | 'rethrow';
  callee?: string;
  errors: ExError[];
}
export interface ExFlow {
  events: ExEvent[];
  errors: ExError[];
  warnings: ExError[];
  /** finally blocks that cannot run to their end. */
  swallows: Set<ExTry>;
  /** For every try the exceptions each catch clause can really get, checked ones only besides RuntimeException and Error. */
  arrives: Map<ExCatch, ExType[]>;
}

type Life = 'alive' | 'dead' | 'recovery';
const orLife = (a: Life, b: Life): Life => (a === 'alive' || a === 'dead' ? (a === 'alive' ? a : b) : b === 'alive' ? b : a);
const live = (yes: boolean): Life => (yes ? 'alive' : 'dead');

/** Lists of classes, none of which is below another: javac's Check. */
export function typeSets(classes: Map<string, ExClass>) {
  const sub = (a: ExType, b: ExType) => isSub(classes, a, b);
  const subset = (type: ExType, set: ExType[]) => set.some((other) => sub(type, other));
  const excl = (type: ExType, set: ExType[]) => set.filter((other) => !sub(other, type));
  const incl = (type: ExType, set: ExType[]) => (subset(type, set) ? set : [type, ...excl(type, set)]);
  const union = (a: ExType[], b: ExType[]) => b.reduce((set, type) => incl(type, set), a);
  const diff = (a: ExType[], b: ExType[]) => b.reduce((set, type) => excl(type, set), a);
  const intersect = (a: ExType[], b: ExType[]) => {
    let set: ExType[] = [];
    for (const type of a) if (subset(type, b)) set = incl(type, set);
    for (const type of b) if (subset(type, a)) set = incl(type, set);
    return set;
  };
  const touches = (type: ExType, set: ExType[]) => set.some((other) => sub(type, other) || sub(other, type));
  return { subset, excl, incl, union, diff, intersect, touches };
}

/**
 * The catch parameters that get a new value, like the assignment analysis of javac (AssignAnalyzer): after a jump every
 * variable counts as surely unassigned, so the first assignment that cannot be reached does no harm.
 * The sets hold the opposite, the variables that may have a value, and are joined by union.
 */
function changedVariables(body: ExBlock, swallows: Set<ExTry>): Set<ExVar> {
  type State = Set<ExVar>;
  interface Exit { kind: 'break' | 'continue'; loop: ExStmt; state: State }
  const changed = new Set<ExVar>();
  const join = (a: State, b: State): State => new Set([...a, ...b]);
  let state: State = new Set();
  /** What may have a value somewhere inside the current try. */
  let inTry: State = new Set();
  let exits: Exit[] = [];
  let loop: ExStmt | undefined;
  function look(expr: ExExpr) {
    switch (expr.kind) {
      case 'binary': look(expr.left); look(expr.right); break;
      case 'not': case 'minus': look(expr.operand); break;
      case 'print': look(expr.value); break;
      case 'call': expr.args.forEach(look); break;
      case 'assign':
        look(expr.value);
        if (state.has(expr.target)) changed.add(expr.target);
        else state = join(state, new Set([expr.target]));
    }
  }
  function resolve(kind: Exit['kind'], target: ExStmt) {
    for (const exit of exits) if (exit.kind === kind && exit.loop === target) state = join(state, exit.state);
    exits = exits.filter((exit) => exit.kind !== kind || exit.loop !== target);
  }
  /** The states where a condition is true and where it is false. A part that is always true or false counts here as well. */
  function split(expr: ExExpr): { yes: State; no: State } {
    if (expr.constant !== undefined) return expr.constant ? { yes: state, no: new Set() } : { yes: new Set(), no: state };
    if (expr.kind === 'not') { const { yes, no } = split(expr.operand); return { yes: no, no: yes }; }
    if (expr.kind === 'binary' && (expr.operator === '&&' || expr.operator === '||')) {
      const left = split(expr.left);
      state = expr.operator === '&&' ? left.yes : left.no;
      const right = split(expr.right);
      return expr.operator === '&&' ? { yes: right.yes, no: join(left.no, right.no) } : { yes: join(left.yes, right.yes), no: right.no };
    }
    look(expr);
    return { yes: state, no: state };
  }
  function visit(stmt: ExStmt | ExBlock): void {
    if ('value' in stmt && stmt.value) look(stmt.value);
    switch (stmt.kind) {
      case 'block': stmt.body.forEach(visit); break;
      case 'if': {
        const { yes, no } = split(stmt.condition);
        state = yes;
        visit(stmt.then);
        const then = state;
        state = no;
        if (stmt.otherwise) visit(stmt.otherwise);
        state = join(state, then);
        break;
      }
      case 'while': {
        const outer = loop;
        const entry = state;
        let skipped: State | undefined;
        loop = stmt;
        for (let round = 0; round < 2; round++) {
          const { yes, no } = split(stmt.condition);
          skipped ??= no;
          state = yes;
          visit(stmt.body);
          resolve('continue', stmt);
          if ([...state].every((variable) => entry.has(variable))) break;
          state = join(entry, state);
        }
        state = skipped!;
        resolve('break', stmt);
        loop = outer;
        break;
      }
      case 'break': case 'continue': exits.push({ kind: stmt.kind, loop: loop!, state }); state = new Set(); break;
      case 'return': case 'throw': state = new Set(); break;
      case 'try': {
        const before = exits;
        const outside = inTry;
        exits = [];
        inTry = state;
        visit(stmt.body);
        inTry = join(inTry, state);
        let end = state;
        const start = inTry;
        for (const one of stmt.catches) {
          state = join(start, new Set([one.variable]));
          visit(one.body);
          end = join(end, state);
        }
        const inside = exits;
        exits = before;
        state = end;
        if (stmt.last) {
          state = inTry;
          visit(stmt.last);
          if (!swallows.has(stmt)) {
            state = join(state, end);
            exits.push(...inside.map((exit) => ({ ...exit, state: join(exit.state, state) })));
          }
        } else exits.push(...inside);
        inTry = join(join(inTry, outside), state);
      }
    }
  }
  visit(body);
  return changed;
}

export function checkFlow(program: ExProgram): ExFlow {
  const { classes, methods } = program;
  const sets = typeSets(classes);
  const events: ExEvent[] = [];
  const errors: ExError[] = [];
  const warnings: ExError[] = [];
  const reported = new Set<number>();
  const swallows = new Set<ExTry>();
  const changed = new Set<ExVar>();
  const arrives = new Map<ExCatch, ExType[]>();
  let method!: ExMethod;
  /** javac reports only one error at a position. */
  function error(key: ExErrorKey, at: number, span: Span, types: ExType[] = [], warning = false): ExError[] {
    const found: ExError = { key, at, start: span.start, end: span.end, types, method: method.name, ...(warning && { warning }) };
    if (warning) warnings.push(found);
    else {
      if (reported.has(at)) return [];
      reported.add(at);
      errors.push(found);
    }
    return [found];
  }

  /* ---- first pass: what can be reached */

  type Jump = { kind: 'break' | 'continue'; loop: ExStmt } | { kind: 'return' };
  let life: Life = 'alive';
  let exits: Jump[] = [];
  let loop: ExStmt | undefined;
  function resolve(kind: 'break' | 'continue', target: ExStmt, before: Jump[]): boolean {
    const hits = exits.filter((exit) => exit.kind === kind && exit.loop === target);
    exits = [...before, ...exits.filter((exit) => !hits.includes(exit))];
    return hits.length > 0;
  }
  function reach(stmt: ExStmt | ExBlock): void {
    if (life === 'dead') {
      error('unreachable', stmt.at, { start: stmt.start, end: stmt.kind === 'block' ? stmt.start + 1 : stmt.end });
      life = 'recovery';
    }
    switch (stmt.kind) {
      case 'block': stmt.body.forEach(reach); break;
      case 'if': {
        reach(stmt.then);
        const then = life;
        life = 'alive';
        if (stmt.otherwise) {
          reach(stmt.otherwise);
          life = orLife(life, then);
        }
        break;
      }
      case 'while': {
        const before = exits;
        const outer = loop;
        exits = [];
        loop = stmt;
        life = live(stmt.condition.constant !== 0);
        reach(stmt.body);
        life = orLife(life, live(resolve('continue', stmt, [])));
        life = orLife(live(resolve('break', stmt, before)), live(stmt.condition.constant !== 1));
        loop = outer;
        break;
      }
      case 'break': case 'continue': exits.push({ kind: stmt.kind, loop: loop! }); life = 'dead'; break;
      case 'return': exits.push({ kind: 'return' }); life = 'dead'; break;
      case 'throw': life = 'dead'; break;
      case 'try': {
        const before = exits;
        exits = [];
        reach(stmt.body);
        let after: Life = life as Life;
        for (const one of stmt.catches) {
          life = 'alive';
          reach(one.body);
          after = orLife(after, life as Life);
        }
        const inside = exits;
        exits = before;
        if (stmt.last) {
          life = 'alive';
          reach(stmt.last);
          if ((life as Life) === 'dead') {
            swallows.add(stmt);
            error('finally-ends', stmt.last.close, { start: stmt.last.close, end: stmt.last.close + 1 }, [], true);
            break;
          }
        }
        exits.push(...inside);
        life = after;
      }
    }
  }

  /* ---- second pass: which exceptions can come out */

  interface Open {
    type: ExType;
    at: number;
    span: Span;
  }
  let caught: ExType[] = [];
  let thrown: ExType[] = [];
  let open: Open[] = [];
  const precise = new Map<unknown, ExType[]>();
  const checked = (types: ExType[]) => types.filter((type) => !isUnchecked(classes, type));
  const note = (kind: ExEventKind, span: Span, types: ExType[], more: Partial<ExEvent> = {}) =>
    void events.push({ kind, method: method.name, span: { start: span.start, end: span.end }, types, caught: checked(caught), thrown: checked(thrown), open: [...new Set(open.map((one) => one.type))], errors: [], ...more });
  function mark(type: ExType, at: number, span: Span, by: ExEvent['by'], callee?: string) {
    const unchecked = isUnchecked(classes, type);
    const handled = unchecked || sets.subset(type, caught);
    if (!unchecked) {
      if (!handled) open.push({ type, at, span });
      thrown = sets.incl(type, thrown);
    }
    note('throws', span, [type], { by, callee, handled, unchecked });
  }
  function look(expr: ExExpr) {
    switch (expr.kind) {
      case 'binary': look(expr.left); look(expr.right); break;
      case 'not': case 'minus': look(expr.operand); break;
      case 'assign': case 'print': look(expr.value); break;
      case 'call':
        expr.args.forEach(look);
        for (const type of expr.method.throws) mark(type.text, expr.at, expr, 'call', expr.name);
    }
  }
  const either = (type: ExType) => type === 'Throwable' || type === 'Exception';
  function visit(stmt: ExStmt | ExBlock) {
    switch (stmt.kind) {
      case 'block': stmt.body.forEach(visit); break;
      case 'declare': case 'run': look(stmt.value); break;
      case 'return': if (stmt.value) look(stmt.value); break;
      case 'if': look(stmt.condition); visit(stmt.then); if (stmt.otherwise) visit(stmt.otherwise); break;
      case 'while': look(stmt.condition); visit(stmt.body); break;
      case 'throw': {
        look(stmt.value);
        const known = stmt.value.kind === 'name' && stmt.value.ref.caught && !changed.has(stmt.value.ref) ? precise.get(stmt.value.ref) : undefined;
        if (known) {
          for (const type of known) mark(type, stmt.at, stmt, 'rethrow');
          if (!known.length) note('throws', stmt, [], { by: 'rethrow', handled: true, unchecked: true });
        } else mark(stmt.value.type, stmt.at, stmt, 'throw');
        break;
      }
      case 'try': {
        const caughtBefore = caught;
        const thrownBefore = thrown;
        const openBefore = open;
        thrown = [];
        for (const one of stmt.catches) for (const type of one.choices) caught = sets.incl(type.text, caught);
        open = [];
        note('try', { start: stmt.start, end: stmt.start + 3 }, stmt.catches.flatMap((one) => one.choices.map((choice) => choice.text)));
        visit(stmt.body);
        const inTry = sets.union(thrown, ['RuntimeException', 'Error']);
        thrown = thrownBefore;
        caught = caughtBefore;
        let taken: ExType[] = [];
        for (const one of stmt.catches) {
          const left = sets.diff(inTry, taken);
          let types: ExType[] = [];
          const found: ExError[] = [];
          for (const choice of one.choices) {
            const type = choice.text;
            types = [...types, type];
            const at = one.choices.length > 1 ? choice.start : one.at;
            const span = one.choices.length > 1 ? choice : { start: one.start, end: one.start + 5 };
            if (sets.subset(type, taken)) found.push(...error('already-caught', at, span, [type]));
            else if (!isUnchecked(classes, type) && !either(type) && !sets.touches(type, inTry)) found.push(...error('never-thrown', at, span, [type]));
            else {
              const possible = sets.intersect([type], inTry);
              if (!sets.diff(possible, taken).length && !either(type)) found.push(...error('dead-catch', at, span, possible, true));
            }
            taken = sets.incl(type, taken);
          }
          const rest = sets.intersect(types, left);
          precise.set(one.variable, rest);
          arrives.set(one, rest);
          note('catch', { start: one.start, end: one.body.start }, types, { rest, errors: found });
          visit(one.body);
        }
        const inside = open;
        open = openBefore;
        const leaving = sets.diff(inTry, taken);
        if (stmt.last) {
          const saved = thrown;
          thrown = [];
          note('finally', { start: source.lastIndexOf('finally', stmt.last.start), end: stmt.last.start }, []);
          visit(stmt.last);
          if (swallows.has(stmt)) {
            const lost = checked([...new Set([...leaving, ...inside.map((one) => one.type)])]);
            thrown = sets.union(thrown, thrownBefore);
            note('swallow', { start: stmt.last.close, end: stmt.last.close + 1 }, lost, { errors: warnings.filter((one) => one.key === 'finally-ends' && one.at === stmt.last!.close) });
            break;
          }
          thrown = sets.union(sets.union(thrown, leaving), saved);
        } else thrown = sets.union(thrown, leaving);
        open.push(...inside);
        note('after', { start: stmt.end - 1, end: stmt.end }, checked(leaving));
      }
    }
  }

  const { source } = program;
  for (method of methods.values()) {
    life = 'alive';
    exits = [];
    reach(method.body);
    changedVariables(method.body, swallows).forEach((variable) => changed.add(variable));
    if ((life as Life) === 'alive' && method.result !== 'void') error('no-return', method.body.close, { start: method.body.close, end: method.body.close + 1 });
  }
  for (method of methods.values()) {
    caught = method.throws.map((type) => type.text);
    thrown = [];
    open = [];
    note('method', { start: method.start, end: method.body.start }, caught);
    visit(method.body);
    const found = open.flatMap(({ type, at, span }) => error('unreported', at, span, [type]));
    note('end', { start: method.body.close, end: method.body.close + 1 }, [], { errors: found });
  }
  return { events, errors, warnings, swallows, arrives };
}
