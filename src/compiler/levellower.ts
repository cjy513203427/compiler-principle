import type { LvFunction, LvNode, LvExpr, LvPrim, LvVar } from './levelir';
import { argsOf, isLeaf, resultOf, walk, walkExpr, withArgs } from './levelir';
import { ARRAY_HEADER, constant, isFragile, isThis, LENGTH_OFFSET, offsetOf, placesOf, read, sizeOf } from './levelbuild';

// The three steps down. Each takes away one group of opcodes and leaves the rest of the tree alone:
// lowerFlow removes blocks inside statements, lowerMemory removes objects and arrays, flatten removes trees.

/** Hands out names that a function does not use yet. */
export function namesOf(fn: LvFunction) {
  const used = new Set(fn.params.map((param) => param.name));
  const labels = new Set<string>();
  walk(fn.body, (node) => {
    const result = resultOf(node);
    if (result) used.add(result.name);
    if ('label' in node) labels.add(node.label);
  });
  let next = 1;
  let place = 0;
  return {
    temp: (prim: LvPrim): LvVar => { while (used.has(String(next))) next++; used.add(String(next)); return { name: String(next), prim }; },
    label: (): string => { while (labels.has(`L${place}`)) place++; labels.add(`L${place}`); return `L${place}`; },
  };
}

/** Drops what can never run and labels nobody jumps to. */
export function tidy(body: LvNode[]): LvNode[] {
  for (;;) {
    const wanted = new Set(body.flatMap((node) => ('label' in node && node.op !== 'label' ? [node.label] : [])));
    let reached = true;
    const next = body.filter((node, k) => {
      if (node.op === 'label') { if (wanted.has(node.label)) reached = true; return wanted.has(node.label); }
      if (!reached) return false;
      if (node.op === 'goto' || node.op === 'return') reached = false;
      if (node.op === 'goto' || node.op === 'brtrue' || node.op === 'brfalse') {
        // A jump to the very next instruction does nothing.
        for (let to = k + 1; body[to]?.op === 'label'; to++) if ((body[to] as { label: string }).label === node.label && !argsOf(node).some(isFragile)) { reached = true; return false; }
      }
      return true;
    });
    if (next.length === body.length) return next;
    body = next;
  }
}

export function lowerFlow(fn: LvFunction): LvFunction {
  const names = namesOf(fn);
  let out: LvNode[] = [];
  let line = 0;
  let from: number | undefined;
  const push = (node: object) => void out.push({ line, ...(from === undefined ? {} : { from }), ...node } as LvNode);
  const isLogic = (expr: LvExpr): expr is LvExpr & { op: 'cand' | 'cior' } => expr.op === 'cand' || expr.op === 'cior';
  const hasLogic = (expr: LvExpr) => { let found = false; walkExpr(expr, (item) => { if (isLogic(item)) found = true; }); return found; };

  /** Jumps to `label` when the condition comes out as `when`, and otherwise falls through. */
  function branch(cond: LvExpr, when: boolean, label: string) {
    if (isLogic(cond)) {
      const both = cond.op === 'cand';
      if (both === when) {
        const skip = names.label();
        branch(cond.args[0], !when, skip);
        branch(cond.args[1], when, label);
        push({ op: 'label', args: [], label: skip });
      } else {
        branch(cond.args[0], when, label);
        branch(cond.args[1], when, label);
      }
    } else if (cond.op === 'lnot') branch(cond.args[0], !when, label);
    else if (cond.op === 'constval') { if (!!cond.value === when) push({ op: 'goto', args: [], label }); }
    else push({ op: when ? 'brtrue' : 'brfalse', args: [value(cond)], label });
  }
  /** Takes `&&` and `||` out of a value; what is computed before one of them is kept in a register if that matters. */
  function value(expr: LvExpr): LvExpr {
    if (!hasLogic(expr)) return expr;
    if (isLogic(expr)) {
      const place = names.temp(expr.prim);
      const end = names.label();
      push({ op: 'dassign', variable: place, args: [constant(Number(expr.op === 'cior'), expr.prim)] });
      branch(expr.args[0], expr.op === 'cior', end);
      push({ op: 'dassign', variable: place, args: [value(expr.args[1])] });
      push({ op: 'label', args: [], label: end });
      return read(place);
    }
    return { ...expr, args: values(argsOf(expr)) } as LvExpr;
  }
  const values = (list: LvExpr[]): LvExpr[] => list.map((arg, k) => {
    const made = value(arg);
    if (!isFragile(made) || !list.slice(k + 1).some(hasLogic)) return made;
    const place = names.temp(made.prim);
    push({ op: 'dassign', variable: place, args: [made] });
    return read(place);
  });
  function list(body: LvNode[]) { for (const node of body) statement(node); }
  function statement(node: LvNode) {
    ({ line, from } = node);
    const at = { line, from };
    const back = () => ({ line, from } = at);
    switch (node.op) {
      case 'if': {
        const other = names.label();
        branch(node.args[0], false, other);
        list(node.then);
        back();
        if (node.otherwise.length) {
          const end = names.label();
          push({ op: 'goto', args: [], label: end });
          push({ op: 'label', args: [], label: other });
          list(node.otherwise);
          back();
          push({ op: 'label', args: [], label: end });
        } else push({ op: 'label', args: [], label: other });
        break;
      }
      case 'while': case 'doloop': {
        const start = names.label();
        const end = names.label();
        if (node.op === 'doloop') push({ op: 'dassign', variable: node.variable, args: [value(node.args[0])] });
        push({ op: 'label', args: [], label: start });
        branch(node.op === 'doloop' ? node.args[1] : node.args[0], false, end);
        list(node.body);
        back();
        if (node.op === 'doloop') push({ op: 'dassign', variable: node.variable, args: [{ op: 'add', prim: 'i32', args: [read(node.variable), constant(node.step)] }] });
        push({ op: 'goto', args: [], label: start });
        push({ op: 'label', args: [], label: end });
        break;
      }
      case 'dowhile': {
        const start = names.label();
        push({ op: 'label', args: [], label: start });
        list(node.body);
        back();
        branch(node.args[0], true, start);
        break;
      }
      case 'brtrue': case 'brfalse': branch(node.args[0], node.op === 'brtrue', node.label); break;
      default: push(withArgs(node, values(node.args)));
    }
  }
  list(fn.body);
  return { ...fn, body: tidy(out) };
}

export function lowerMemory(fn: LvFunction): LvFunction {
  const names = namesOf(fn);
  const out: LvNode[] = [];
  let at: { line: number; from?: number };
  const push = (node: object) => void out.push({ ...at, ...node } as LvNode);
  const leaf = (expr: LvExpr): LvExpr => {
    if (isLeaf(expr)) return expr;
    const place = names.temp(expr.prim);
    push({ op: 'dassign', variable: place, args: [expr] });
    return read(place);
  };
  const add = (left: LvExpr, right: LvExpr): LvExpr => ({ op: 'add', prim: 'ptr', args: [left, right] });
  const element = (array: LvExpr, index: LvExpr, prim: LvPrim): LvExpr =>
    add(array, { op: 'mul', prim: 'ptr', args: [{ op: 'cvt', prim: 'ptr', args: [index] }, constant(sizeOf(prim), 'ptr')] });
  const lengthOf = (array: LvExpr): LvExpr => ({ op: 'iread', prim: 'i32', args: [array], offset: LENGTH_OFFSET, stable: true });
  function guard(array: LvExpr, index: LvExpr) {
    push({ op: 'assertnonnull', args: [array] });
    push({ op: 'assertbounds', args: [index, lengthOf(array)] });
  }
  /** The object as a leaf, after a check that it is there; `this` always is. */
  const object = (expr: LvExpr): LvExpr => {
    const place = leaf(expr);
    if (!isThis(place)) push({ op: 'assertnonnull', args: [place] });
    return place;
  };
  /** Checks come out as statements in the order the values are computed; what is left only computes and reads. */
  function value(expr: LvExpr): LvExpr {
    switch (expr.op) {
      case 'constval': case 'dread': return expr;
      case 'array': {
        const [array, index] = expr.args.map(value);
        if (!expr.check) return { op: 'iread', prim: expr.prim, args: [element(array, index, expr.prim)], offset: ARRAY_HEADER };
        const [base, place] = [leaf(array), leaf(index)];
        guard(base, place);
        return { op: 'iread', prim: expr.prim, args: [element(base, place, expr.prim)], offset: ARRAY_HEADER };
      }
      case 'length': return lengthOf(expr.check ? object(value(expr.args[0])) : value(expr.args[0]));
      case 'field': return { op: 'iread', prim: expr.prim, args: [object(value(expr.args[0]))], offset: offsetOf(expr.owner, expr.name) };
      case 'div': case 'rem': {
        const [left, right] = expr.args.map(value);
        if (right.op === 'constval' && right.value !== 0) return { ...expr, args: [left, right] };
        const by = leaf(right);
        push({ op: 'assertnonzero', args: [by] });
        return { ...expr, args: [left, by] };
      }
      default: return { ...expr, args: argsOf(expr).map(value) } as LvExpr;
    }
  }
  for (const node of fn.body) {
    at = { line: node.line, ...(node.from === undefined ? {} : { from: node.from }) };
    const args = node.args.map(value);
    switch (node.op) {
      case 'arrayassign': {
        const [array, index, from] = [node.check ? leaf(args[0]) : args[0], node.check ? leaf(args[1]) : args[1], args[2]];
        if (node.check) guard(array, index);
        push({ op: 'iassign', prim: node.prim, args: [element(array, index, node.prim), from], offset: ARRAY_HEADER });
        break;
      }
      case 'fieldassign': push({ op: 'iassign', prim: node.prim, args: [object(args[0]), args[1]], offset: offsetOf(node.owner, node.name) }); break;
      case 'virtualcall': {
        const base = object(args[0]);
        const table: LvExpr = { op: 'iread', prim: 'ptr', args: [base], offset: 0, stable: true };
        push({ op: 'icall', args: [{ op: 'iread', prim: 'ptr', args: [table], offset: 8 * node.slot, stable: true }, base, ...args.slice(1)], result: node.result });
        break;
      }
      case 'call':
        if (node.check) args[0] = object(args[0]);
        push({ op: 'call', method: node.method, args, result: node.result });
        break;
      case 'newobject':
        push({ op: 'gcmalloc', args: [constant(placesOf(node.cls).size, 'ptr')], result: node.result });
        push({ op: 'iassign', prim: 'ptr', args: [read(node.result), { op: 'constval', prim: 'ptr', value: 0, table: node.cls }], offset: 0 });
        break;
      case 'newarray': {
        const size = leaf(args[0]);
        const known = size.op === 'constval' && size.value >= 0;
        if (!known) push({ op: 'assertsize', args: [size] });
        const bytes: LvExpr = known ? constant(ARRAY_HEADER + size.value * sizeOf(node.prim), 'ptr') : add({ op: 'mul', prim: 'ptr', args: [{ op: 'cvt', prim: 'ptr', args: [size] }, constant(sizeOf(node.prim), 'ptr')] }, constant(ARRAY_HEADER, 'ptr'));
        push({ op: 'gcmalloc', args: [bytes], result: node.result });
        push({ op: 'iassign', prim: 'i32', args: [read(node.result), size], offset: LENGTH_OFFSET });
        break;
      }
      default: push(withArgs(node, args));
    }
  }
  return { ...fn, body: out };
}

/** One operation per statement; every operand is a register or a constant. */
export function flatten(fn: LvFunction): LvFunction {
  const names = namesOf(fn);
  const out: LvNode[] = [];
  let at: { line: number; from?: number };
  const single = (expr: LvExpr): LvExpr => (isLeaf(expr) ? expr : ({ ...expr, args: argsOf(expr).map(leaf) } as LvExpr));
  const leaf = (expr: LvExpr): LvExpr => {
    if (isLeaf(expr)) return expr;
    const made = single(expr);
    const place = names.temp(expr.prim);
    out.push({ ...at, op: 'dassign', variable: place, args: [made] });
    return read(place);
  };
  for (const node of fn.body) {
    at = { line: node.line, ...(node.from === undefined ? {} : { from: node.from }) };
    out.push(node.op === 'dassign' ? { ...node, args: [single(node.args[0])] } : withArgs(node, node.args.map(leaf)));
  }
  return { ...fn, body: out };
}
