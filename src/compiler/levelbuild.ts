import type { LvArithmetic, LvAst, LvAstStmt, LvClassInfo, LvCompare, LvLocal, LvMethodInfo, LvProgram, LvTarget, LvType } from './levellang';
import { inherits, lineage, settle, typeText } from './levellang';
import { isLeaf, walkExpr, type LvArithmeticOp, type LvCompareOp, type LvExpr, type LvFunction, type LvNode, type LvPrim, type LvVar } from './levelir';

// Turns the checked syntax tree into the high level of the IR. Calls and allocations are statements there, because an
// expression must not change anything; what has to be computed before a call is kept in a pseudo register.

export const primOf = (type: LvType): LvPrim => (type.kind === 'int' ? 'i32' : type.kind === 'boolean' ? 'u1' : type.kind === 'void' ? 'void' : 'ref');
export const ARITHMETIC_OP: Record<LvArithmetic, LvArithmeticOp> = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'rem' };
export const COMPARE_OP: Record<LvCompare, LvCompareOp> = { '==': 'eq', '!=': 'ne', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge' };
export const OPPOSITE_OP: Record<LvCompareOp, LvCompareOp> = { eq: 'ne', ne: 'eq', lt: 'ge', ge: 'lt', gt: 'le', le: 'gt' };
export const constant = (value: number, prim: LvPrim = 'i32'): LvExpr => ({ op: 'constval', prim, value });
export const read = (variable: LvVar): LvExpr => ({ op: 'dread', prim: variable.prim, variable });
export const opposite = (expr: LvExpr): LvExpr => {
  if (expr.op === 'lnot') return expr.args[0];
  if (expr.op in OPPOSITE_OP) return { ...expr, op: OPPOSITE_OP[expr.op as LvCompareOp] } as LvExpr;
  if (expr.op === 'constval') return { ...expr, value: 1 - expr.value };
  if (expr.op === 'cand' || expr.op === 'cior') return { ...expr, op: expr.op === 'cand' ? 'cior' : 'cand', args: [opposite(expr.args[0]), opposite(expr.args[1])] };
  return { op: 'lnot', prim: expr.prim, args: [expr] };
};
/** It may stop the program: with a null, an index out of range or a division by zero. */
export function mayTrap(expr: LvExpr): boolean {
  let trap = false;
  walkExpr(expr, (item) => {
    if ((item.op === 'array' || item.op === 'length') && item.check) trap = true;
    if (item.op === 'field' && !isThis(item.args[0])) trap = true;
    if ((item.op === 'div' || item.op === 'rem') && !(item.args[1].op === 'constval' && item.args[1].value !== 0)) trap = true;
  });
  return trap;
}
export const isThis = (expr: LvExpr) => expr.op === 'dread' && expr.variable.name === 'this';
export function readsMemory(expr: LvExpr): boolean {
  let reads = false;
  walkExpr(expr, (item) => { if (item.op === 'array' || item.op === 'field' || item.op === 'iread') reads = true; });
  return reads;
}
/** It must not simply move behind a call: the call could change it, or it could stop the program first. */
export const isFragile = (expr: LvExpr) => mayTrap(expr) || readsMemory(expr);

/* ---------- classes: tables and places */

const virtuals = (cls: LvClassInfo): string[] => {
  const names = cls.parent ? virtuals(cls.parent) : [];
  for (const method of cls.methods) if (!method.static && !names.includes(method.name)) names.push(method.name);
  return names;
};
export const findMethod = (cls: LvClassInfo, name: string): LvMethodInfo => lineage(cls).flatMap((base) => base.methods).find((method) => method.name === name)!;
/** The methods of a class's table, in the order of their slots; parents come first, so a slot keeps its number. */
export const tableOf = (cls: LvClassInfo): LvMethodInfo[] => virtuals(cls).map((name) => findMethod(cls, name));
export const slotOf = (cls: LvClassInfo, name: string) => virtuals(cls).indexOf(name);
export const OBJECT_HEADER = 8;
export const LENGTH_OFFSET = 8;
export const ARRAY_HEADER = 16;
export const sizeOf = (prim: LvPrim) => (prim === 'ref' || prim === 'ptr' ? 8 : 4);
export interface LvPlace { name: string; prim: LvPrim; offset: number; owner: LvClassInfo }
export function placesOf(cls: LvClassInfo): { places: LvPlace[]; size: number } {
  const above = cls.parent ? placesOf(cls.parent) : { places: [], size: OBJECT_HEADER };
  const places = [...above.places];
  let end = above.size;
  for (const field of cls.fields) {
    const prim = primOf(field.type);
    const size = sizeOf(prim);
    const offset = Math.ceil(end / size) * size;
    places.push({ name: field.name, prim, offset, owner: cls });
    end = offset + size;
  }
  return { places, size: Math.ceil(end / 8) * 8 };
}
export const offsetOf = (cls: LvClassInfo, name: string) => placesOf(cls).places.find((place) => place.name === name)!.offset;
/** Every method a call through `site` can reach at run time. */
export function reachable(program: LvProgram, site: LvClassInfo, name: string): LvMethodInfo[] {
  return [...new Set(program.classes.filter((cls) => !cls.abstract && inherits(cls, site)).map((cls) => findMethod(cls, name)))];
}

/* ---------- from the syntax tree */

const changesThings = (written: LvAst): boolean => {
  const ast = settle(written);
  if (ast.constant !== undefined) return false;
  switch (ast.kind) {
    case 'call': case 'new': case 'newarray': return true;
    case 'field': return changesThings(ast.object);
    case 'element': return changesThings(ast.array) || changesThings(ast.index);
    case 'length': return changesThings(ast.array);
    case 'negate': case 'not': return changesThings(ast.value);
    case 'binary': case 'compare': case 'logic': return changesThings(ast.left) || changesThings(ast.right);
    default: return false;
  }
};

const assigns = (stmt: LvAstStmt, local: LvLocal): boolean => {
  switch (stmt.kind) {
    case 'assign': return stmt.target.kind === 'local' && stmt.target.local === local;
    case 'if': return assigns(stmt.then, local) || (!!stmt.otherwise && assigns(stmt.otherwise, local));
    case 'while': case 'dowhile': return assigns(stmt.body, local);
    case 'for': return [stmt.init, stmt.step, stmt.body].some((part) => part && assigns(part, local));
    case 'block': return stmt.body.some((part) => assigns(part, local));
    default: return false;
  }
};

export function buildFunction(method: LvMethodInfo, source: string): LvFunction {
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
  const variables = new Map<LvLocal, LvVar>();
  const names = new Set<string>();
  let line = lineOf(method.start);
  let temps = 0;
  let labels = 0;
  let out: LvNode[] = [];
  const push = (node: Omit<LvNode, 'line'>) => void out.push({ ...node, line } as LvNode);
  const temp = (prim: LvPrim): LvVar => ({ name: String(++temps), prim });
  const variable = (local: LvLocal): LvVar => {
    let made = variables.get(local);
    if (!made) {
      let name = local.name;
      for (let k = 2; names.has(name); k++) name = `${local.name}_${k}`;
      names.add(name);
      variables.set(local, made = { name, prim: primOf(local.type), param: local.param || undefined });
    }
    return made;
  };
  const self: LvVar = { name: 'this', prim: 'ref', param: true };
  names.add('this');
  const keep = (expr: LvExpr): LvExpr => {
    const place = temp(expr.prim);
    push({ op: 'dassign', variable: place, args: [expr] } as never);
    return read(place);
  };
  /** Values computed from left to right; what a later call could disturb goes into a pseudo register first. */
  const operands = (list: LvAst[]): LvExpr[] => list.map((ast, k) => {
    const value = expression(ast);
    return isFragile(value) && list.slice(k + 1).some(changesThings) ? keep(value) : value;
  });
  /** Runs `work` with its own list of statements. */
  function collect(work: () => void): LvNode[] {
    const outer = out;
    out = [];
    work();
    const made = out;
    out = outer;
    return made;
  }

  /** The value of an expression; `into` names the variable that a call or an allocation can fill directly. */
  function expression(written: LvAst, into?: LvVar): LvExpr {
    const ast = settle(written);
    if (ast.constant !== undefined) return constant(ast.constant, primOf(ast.type));
    switch (ast.kind) {
      case 'null': return constant(0, 'ref');
      case 'this': return read(self);
      case 'local': return read(variable(ast.local));
      case 'field': return { op: 'field', prim: primOf(ast.type), args: [expression(ast.object)], owner: ast.field.owner, name: ast.field.name };
      case 'element': return { op: 'array', prim: primOf(ast.type), args: operands([ast.array, ast.index]) as [LvExpr, LvExpr], check: true };
      case 'length': return { op: 'length', prim: 'i32', args: [expression(ast.array)], check: true };
      case 'call': {
        const args = operands(ast.object ? [ast.object, ...ast.args] : ast.args);
        const result = ast.type.kind === 'void' ? undefined : into ?? temp(primOf(ast.type));
        push((ast.object ? { op: 'virtualcall', method: ast.method, site: ast.site, slot: slotOf(ast.site, ast.method.name), args, result } : { op: 'call', method: ast.method, args, result }) as never);
        return result ? read(result) : constant(0, 'void');
      }
      case 'new': {
        const result = into ?? temp('ref');
        push({ op: 'newobject', cls: ast.cls, args: [], result } as never);
        return read(result);
      }
      case 'newarray': {
        const prim = primOf(ast.of);
        const size = ast.size ? expression(ast.size) : constant(ast.items!.length);
        // The elements may read the variable, so a list of elements needs a register of its own.
        const result = ast.items?.length ? temp('ref') : into ?? temp('ref');
        push({ op: 'newarray', prim, of: typeText(ast.of), args: [size], result } as never);
        // The array was just made with room for these elements: nothing to check.
        ast.items?.forEach((item, k) => push({ op: 'arrayassign', prim, args: [read(result), constant(k), expression(item)], check: false } as never));
        return read(result);
      }
      case 'negate': return { op: 'neg', prim: 'i32', args: [expression(ast.value)] };
      case 'not': return opposite(expression(ast.value));
      case 'binary': return { op: ARITHMETIC_OP[ast.operator], prim: 'i32', args: operands([ast.left, ast.right]) as [LvExpr, LvExpr] };
      case 'compare': return { op: COMPARE_OP[ast.operator], prim: 'u1', args: operands([ast.left, ast.right]) as [LvExpr, LvExpr] };
      case 'logic': {
        const first = expression(ast.left);
        const op = ast.operator === '&&' ? 'cand' : 'cior';
        if (!changesThings(ast.right)) return { op, prim: 'u1', args: [first, expression(ast.right)] };
        const place = temp('u1');
        push({ op: 'dassign', variable: place, args: [first] } as never);
        const more = collect(() => push({ op: 'dassign', variable: place, args: [expression(ast.right)] } as never));
        push({ op: 'if', args: [op === 'cand' ? read(place) : opposite(read(place))], then: more, otherwise: [] } as never);
        return read(place);
      }
      default: throw new Error(`Unexpected ${ast.kind}`);
    }
  }
  function store(place: LvVar, ast: LvAst) {
    const value = expression(ast, place);
    if (!(value.op === 'dread' && value.variable === place && changesThings(ast))) push({ op: 'dassign', variable: place, args: [value] } as never);
  }
  const once = (expr: LvExpr) => (isLeaf(expr) ? expr : keep(expr));
  function assign(target: LvTarget, operator: LvArithmetic | undefined, value: LvAst) {
    const mix = (old: LvExpr): LvExpr => {
      const kept = isFragile(old) && changesThings(value) ? keep(old) : old;
      return { op: ARITHMETIC_OP[operator!], prim: 'i32', args: [kept, expression(value)] };
    };
    if (target.kind === 'local') {
      const place = variable(target.local);
      if (operator) push({ op: 'dassign', variable: place, args: [mix(read(place))] } as never);
      else store(place, value);
      return;
    }
    const prim = primOf(target.type);
    if (target.kind === 'field') {
      const at = { op: 'fieldassign', prim, owner: target.field.owner, name: target.field.name };
      if (!operator) { push({ ...at, args: operands([target.object, value]) } as never); return; }
      const object = once(expression(target.object));
      push({ ...at, args: [object, mix({ op: 'field', prim, args: [object], owner: target.field.owner, name: target.field.name })] } as never);
    } else if (target.kind === 'element') {
      if (!operator) { push({ op: 'arrayassign', prim, args: operands([target.array, target.index, value]), check: true } as never); return; }
      const [array, index] = operands([target.array, target.index]).map(once);
      push({ op: 'arrayassign', prim, args: [array, index, mix({ op: 'array', prim, args: [array, index], check: true })], check: true } as never);
    }
  }

  let exits: { leave: string; next: string; left?: boolean; again?: boolean } | undefined;
  function loop(made: (next: LvNode[]) => LvNode[], body: LvAstStmt) {
    const outer = exits;
    const here = exits = { leave: `break${labels}`, next: `continue${labels++}`, left: false, again: false };
    const inner = collect(() => statement(body));
    exits = outer;
    out.push(...made(here.again ? [...inner, { op: 'label', args: [], label: here.next, line }] : inner));
    if (here.left) push({ op: 'label', args: [], label: here.leave } as never);
  }
  function whileLoop(condition: LvAst | undefined, body: LvAstStmt, step?: LvAstStmt) {
    const at = line;
    let test: LvExpr = constant(1, 'u1');
    // A condition with calls in it: they run once before the loop and again at the end of every turn.
    const before = collect(() => { if (condition) test = expression(condition); });
    out.push(...before);
    loop((inner) => [{ op: 'while', args: [test], line: at, body: [...inner, ...(step ? collect(() => { line = lineOf(step.start); statement(step); }) : []), ...before] }], body);
  }
  /** `for (int i = a; i < b; i++)` keeps its shape when the body leaves `i` alone. */
  function counted(stmt: LvAstStmt & { kind: 'for' }): boolean {
    const { init, condition, step } = stmt;
    if (!init || !condition || !step || condition.constant !== undefined || condition.kind !== 'compare' || condition.left.kind !== 'local' || changesThings(condition)) return false;
    const { local } = condition.left;
    const first = init.kind === 'declare' && init.local === local ? init.value : init.kind === 'assign' && !init.operator && init.target.kind === 'local' && init.target.local === local ? init.value : undefined;
    if (!first || local.type.kind !== 'int' || step.kind !== 'assign' || step.target.kind !== 'local' || step.target.local !== local || (step.operator !== '+' && step.operator !== '-') || step.value.constant === undefined) return false;
    if (assigns(stmt.body, local)) return false;
    const at = line;
    const start = expression(first);
    const test = expression(condition);
    loop((inner) => [{ op: 'doloop', variable: variable(local), step: step.operator === '+' ? step.value.constant! : -step.value.constant! | 0, args: [start, test], body: inner, line: at }], stmt.body);
    return true;
  }
  function statement(stmt: LvAstStmt) {
    line = lineOf(stmt.start);
    const at = line;
    switch (stmt.kind) {
      case 'declare': store(variable(stmt.local), stmt.value); break;
      case 'assign': assign(stmt.target, stmt.operator, stmt.value); break;
      case 'call': {
        const value = expression(stmt.value);
        // Nobody reads the result.
        const last = out[out.length - 1];
        if (value.op === 'dread' && 'result' in last) { delete last.result; temps--; }
        break;
      }
      case 'print': push({ op: 'print', prim: primOf(stmt.value.type), args: [expression(stmt.value)] } as never); break;
      case 'block': stmt.body.forEach(statement); break;
      case 'if': {
        const condition = expression(stmt.condition);
        const then = collect(() => statement(stmt.then));
        const otherwise = collect(() => { if (stmt.otherwise) statement(stmt.otherwise); });
        out.push({ op: 'if', args: [condition], then, otherwise, line: at });
        break;
      }
      case 'while': whileLoop(stmt.condition, stmt.body); break;
      case 'dowhile': {
        let test: LvExpr = constant(1, 'u1');
        loop((inner) => {
          const before = collect(() => { line = lineOf(stmt.condition.start); test = expression(stmt.condition); });
          return [{ op: 'dowhile', args: [test], body: [...inner, ...before], line: at }];
        }, stmt.body);
        break;
      }
      case 'for':
        if (counted(stmt)) break;
        if (stmt.init) statement(stmt.init);
        line = at;
        whileLoop(stmt.condition, stmt.body, stmt.step);
        break;
      case 'break': exits!.left = true; push({ op: 'goto', args: [], label: exits!.leave } as never); break;
      case 'continue': exits!.again = true; push({ op: 'goto', args: [], label: exits!.next } as never); break;
      case 'return': push({ op: 'return', args: stmt.value ? [expression(stmt.value)] : [] } as never); break;
      case 'empty': break;
    }
  }

  const params = [...(method.static ? [] : [self]), ...method.params.map(variable)];
  method.body.forEach(statement);
  if (method.falls) { line = lineOf(method.end); push({ op: 'return', args: [] } as never); }
  return { method, params, body: out };
}
