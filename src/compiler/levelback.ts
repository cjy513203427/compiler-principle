import type { LvType } from './levellang';
import { isRef, typeText } from './levellang';
import { effectOf, type LvBytecode, type LvInstr } from './levelcode';
import { argsOf, isLeaf, resultOf, walk, walkExpr, withArgs, type LvArithmeticOp, type LvCompareOp, type LvExpr, type LvFunction, type LvNode, type LvPrim, type LvVar } from './levelir';
import { COMPARE_OP, constant, isFragile, isThis, mayTrap, opposite, primOf, read, slotOf } from './levelbuild';
import { tidy } from './levellower';

// The second way into the IR: from bytecode. `translate` writes one statement per instruction, like the front end of the
// Ark compiler in lecture 40; `restore` puts trees and blocks back together as far as it can.

const OPS: Record<string, LvArithmeticOp> = { iadd: 'add', isub: 'sub', imul: 'mul', idiv: 'div', irem: 'rem' };
const TESTS: Record<string, LvCompareOp> = { eq: 'eq', ne: 'ne', lt: 'lt', ge: 'ge', gt: 'gt', le: 'le' };
/** Bytecode only knows ints and references on its stack; a boolean is an int there. */
const wordOf = (type: LvType): LvPrim => (isRef(type) ? 'ref' : 'i32');

export function translate(bytecode: LvBytecode): LvFunction {
  const { method, code, stack: deepest } = bytecode;
  const variables = new Map<string, LvVar>();
  const register = (index: number, prim: LvPrim, param?: boolean): LvVar => {
    const name = `Reg${index}_${prim === 'ref' ? 'R' : 'I'}`;
    let made = variables.get(name);
    if (!made) variables.set(name, made = { name, prim, param });
    return made;
  };
  const slotAt = (slot: number, prim: LvPrim) => register(deepest + slot, prim);
  const targets = [...new Set(code.flatMap((instr) => (instr.target === undefined ? [] : [instr.target])))].sort((a, b) => a - b);
  const labelAt = (pc: number) => `label${targets.indexOf(pc)}`;
  const out: LvNode[] = [];
  const stacks = new Map<number, LvExpr[]>();
  let stack: LvExpr[] = [];
  let at: { line: number; from?: number } = { line: code[0].line };
  const push = (node: object) => void out.push({ ...at, ...node } as LvNode);
  /** The lowest register for the stack that nothing on the stack uses. */
  const fresh = (prim: LvPrim): LvVar => {
    const busy = new Set(stack.map((item) => (item.op === 'dread' ? item.variable.name.replace(/_.$/, '') : '')));
    let index = 0;
    while (busy.has(`Reg${index}`)) index++;
    return register(index, prim);
  };
  const result = (prim: LvPrim) => { const place = fresh(prim); stack.push(read(place)); return place; };
  const compute = (expr: LvExpr) => push({ op: 'dassign', variable: result(expr.prim), args: [expr] });

  const params: LvVar[] = [];
  let slot = 0;
  if (!method.static) {
    const self: LvVar = { name: 'this', prim: 'ref', param: true };
    params.push(self);
    push({ op: 'dassign', variable: slotAt(slot++, 'ref'), args: [read(self)] });
  }
  for (const param of method.params) params.push(register(deepest + slot++, wordOf(param.type), true));

  let falls = true;
  for (const instr of code) {
    if (targets.includes(instr.pc)) {
      if (!falls) stack = stacks.get(instr.pc) ?? [];
      out.push({ op: 'label', args: [], label: labelAt(instr.pc), line: instr.line, from: instr.pc });
    }
    at = { line: instr.line, from: instr.pc };
    falls = translateOne(instr);
  }
  function translateOne(instr: LvInstr): boolean {
    const { op, value = 0 } = instr;
    const jump = (test: LvExpr) => { push({ op: 'brtrue', args: [test], label: labelAt(instr.target!) }); stacks.set(instr.target!, [...stack]); return true; };
    const compare = (name: string, left: LvExpr, right: LvExpr): LvExpr => ({ op: TESTS[name], prim: 'i32', args: [left, right] });
    if (/^(iconst|bipush|sipush|ldc)/.test(op)) { compute(constant(value)); return true; }
    if (op === 'aconst_null') { compute(constant(0, 'ref')); return true; }
    if (/^[ia]load/.test(op)) { stack.push(read(slotAt(value, op[0] === 'a' ? 'ref' : 'i32'))); return true; }
    if (/^[ia]store/.test(op)) { push({ op: 'dassign', variable: slotAt(value, op[0] === 'a' ? 'ref' : 'i32'), args: [stack.pop()!] }); return true; }
    if (op in OPS) {
      const right = stack.pop()!;
      const left = stack.pop()!;
      compute({ op: OPS[op], prim: 'i32', args: [left, right] });
      return true;
    }
    if (op.startsWith('iinc')) {
      const place = slotAt(value, 'i32');
      push({ op: 'dassign', variable: place, args: [{ op: 'add', prim: 'i32', args: [read(place), constant(instr.second!)] }] });
      return true;
    }
    if (op.startsWith('if_')) {
      const right = stack.pop()!;
      const left = stack.pop()!;
      return jump(compare(op.slice(-2), left, right));
    }
    if (op === 'ifnull' || op === 'ifnonnull') return jump(compare(op === 'ifnull' ? 'eq' : 'ne', stack.pop()!, constant(0, 'ref')));
    if (op.startsWith('if')) return jump(compare(op.slice(2), stack.pop()!, constant(0)));
    const pops = (count: number) => stack.splice(stack.length - count, count);
    switch (op) {
      case 'goto': push({ op: 'goto', args: [], label: labelAt(instr.target!) }); stacks.set(instr.target!, [...stack]); return false;
      case 'ineg': compute({ op: 'neg', prim: 'i32', args: [stack.pop()!] }); return true;
      case 'dup': stack.push(stack[stack.length - 1]); return true;
      case 'dup_x1': stack.splice(-2, 0, stack[stack.length - 1]); return true;
      case 'dup2': stack.push(...stack.slice(-2)); return true;
      case 'pop': stack.pop(); return true;
      case 'getfield': compute({ op: 'field', prim: wordOf(instr.field!.type), args: [stack.pop()!], owner: instr.field!.field.owner, name: instr.field!.field.name }); return true;
      case 'putfield': push({ op: 'fieldassign', prim: wordOf(instr.field!.type), args: pops(2), owner: instr.field!.field.owner, name: instr.field!.field.name }); return true;
      case 'iaload': case 'aaload': compute({ op: 'array', prim: wordOf(instr.of!), args: pops(2) as [LvExpr, LvExpr], check: true }); return true;
      case 'iastore': case 'aastore': push({ op: 'arrayassign', prim: wordOf(instr.of!), args: pops(3), check: true }); return true;
      case 'arraylength': compute({ op: 'length', prim: 'i32', args: [stack.pop()!], check: true }); return true;
      case 'new': push({ op: 'newobject', cls: instr.cls, args: [], result: result('ref') }); return true;
      // The constructor that Java adds is empty here.
      case 'invokespecial': stack.pop(); return true;
      case 'newarray': case 'anewarray': { const args = pops(1); push({ op: 'newarray', prim: wordOf(instr.of!), of: typeText(instr.of!), args, result: result('ref') }); return true; }
      case 'ireturn': case 'areturn': push({ op: 'return', args: [stack.pop()!] }); return false;
      case 'return': push({ op: 'return', args: [] }); return false;
      default: {
        if (instr.print) { push({ op: 'print', prim: primOf(instr.print), args: pops(1) }); return true; }
        const { call } = instr;
        if (!call) throw new Error(`No translation for ${op}`);
        const args = pops(effectOf(instr)[0]);
        const made = call.type.kind === 'void' ? undefined : result(wordOf(call.type));
        push(call.object ? { op: 'virtualcall', method: call.method, site: call.site, slot: slotOf(call.site, call.method.name), args, result: made } : { op: 'call', method: call.method, args, result: made });
        return true;
      }
    }
  }
  return { method, params, body: out };
}
/** The comment the Ark compiler writes for an instruction: its place in decimal and in hex, and its name. */
export const instrComment = ({ pc, op }: LvInstr): string => `#INSTIDX : ${pc}||${pc.toString(16).padStart(4, '0')}:  ${op}`;

/* ---------- putting it back together */

export interface LvRestored { fn: LvFunction; /** Jumps that no block could take in. */ jumps: number }

const usesOf = (node: LvNode, variable: LvVar) => {
  let count = 0;
  for (const arg of argsOf(node)) walkExpr(arg, (item) => { if (item.op === 'dread' && item.variable === variable) count++; });
  return count;
};
const swap = (expr: LvExpr, variable: LvVar, by: LvExpr): LvExpr => (expr.op === 'dread' ? (expr.variable === variable ? by : expr) : 'args' in expr ? ({ ...expr, args: expr.args.map((arg) => swap(arg, variable, by)) } as LvExpr) : expr);

/** For every statement of a flat list: is the variable still read after it, before it is written again? */
function liveAfter(body: LvNode[]): Set<LvVar>[] {
  const places = new Map(body.flatMap((node, k) => (node.op === 'label' ? [[node.label, k] as const] : [])));
  const before = body.map(() => new Set<LvVar>());
  const after = body.map(() => new Set<LvVar>());
  for (let changed = true; changed;) {
    changed = false;
    for (let k = body.length - 1; k >= 0; k--) {
      const node = body[k];
      const next = [...(node.op === 'goto' || node.op === 'return' ? [] : [k + 1]), ...('label' in node && node.op !== 'label' ? [places.get(node.label)!] : [])];
      const out = new Set(next.flatMap((to) => (to < body.length ? [...before[to]] : [])));
      const into = new Set(out);
      const made = resultOf(node);
      if (made) into.delete(made);
      for (const arg of argsOf(node)) walkExpr(arg, (item) => { if (item.op === 'dread') into.add(item.variable); });
      if (into.size !== before[k].size || out.size !== after[k].size) changed = true;
      before[k] = into;
      after[k] = out;
    }
  }
  return after;
}

/** Moves the value of a stack register to the one place that reads it, if nothing in between minds. */
function substitute(body: LvNode[], isStack: (variable: LvVar) => boolean): boolean {
  const after = liveAfter(body);
  for (let k = body.length - 1; k >= 0; k--) {
    const node = body[k];
    const place = resultOf(node);
    if (!place || !isStack(place)) continue;
    let to = k + 1;
    const value = node.op === 'dassign' ? node.args[0] : undefined;
    // A call or an allocation right before `x = register` can fill `x` itself.
    if (!value) {
      const next = body[to];
      if (next?.op === 'dassign' && next.args[0].op === 'dread' && next.args[0].variable === place && !after[to].has(place)) {
        body[k] = { ...node, result: next.variable } as LvNode;
        body.splice(to, 1);
        return true;
      }
      if (!after[k].has(place) && node.op !== 'newarray' && node.op !== 'newobject' && 'result' in node && node.result) {
        const { result: _, ...rest } = node;
        body[k] = rest as LvNode;
        return true;
      }
      continue;
    }
    const fragile = isFragile(value);
    const inputs = new Set<LvVar>();
    walkExpr(value, (item) => { if (item.op === 'dread') inputs.add(item.variable); });
    while (to < body.length && usesOf(body[to], place) === 0) {
      const between = body[to];
      const made = resultOf(between);
      if (['label', 'goto', 'return', 'brtrue', 'brfalse'].includes(between.op) || made === place || (made && inputs.has(made))) break;
      if (fragile && (between.op !== 'dassign' || mayTrap(between.args[0]))) break;
      to++;
    }
    const target = body[to];
    if (!target || usesOf(target, place) === 0) continue;
    if (after[to].has(place) && resultOf(target) !== place) continue;
    if (!isLeaf(value) && usesOf(target, place) > 1) continue;
    if (mayTrap(value) && trapsBefore(target, place)) continue;
    body[to] = withArgs(target, argsOf(target).map((arg) => swap(arg, place, value)));
    body.splice(k, 1);
    return true;
  }
  return false;
}
/** Something else that could stop the program is computed before the first read of `variable`. */
function trapsBefore(node: LvNode, variable: LvVar): boolean {
  let answer: boolean | undefined;
  let trap = false;
  const visit = (expr: LvExpr) => {
    if (answer !== undefined) return;
    if (expr.op === 'dread') { if (expr.variable === variable) answer = trap; return; }
    // The right side of && and || may not run at all.
    if ((expr.op === 'cand' || expr.op === 'cior') && usesInside(expr.args[1], variable)) { visit(expr.args[0]); answer ??= true; return; }
    for (const arg of argsOf(expr)) visit(arg);
    if (answer === undefined && mayTrap(expr)) trap = true;
  };
  for (const arg of argsOf(node)) visit(arg);
  return answer ?? true;
}
const usesInside = (expr: LvExpr, variable: LvVar) => { let found = false; walkExpr(expr, (item) => { if (item.op === 'dread' && item.variable === variable) found = true; }); return found; };

const isJump = (node: LvNode | undefined): node is LvNode & { op: 'brtrue' | 'brfalse' } => node?.op === 'brtrue' || node?.op === 'brfalse';
const referencesTo = (body: LvNode[], label: string) => { let count = 0; walk(body, (node) => { if ('label' in node && node.op !== 'label' && node.label === label) count++; }); return count; };
/** The condition under which a branch does not jump. */
const staysWhen = (node: LvNode & { op: 'brtrue' | 'brfalse' }) => (node.op === 'brfalse' ? node.args[0] : opposite(node.args[0]));
const jumpsWhen = (node: LvNode & { op: 'brtrue' | 'brfalse' }) => (node.op === 'brtrue' ? node.args[0] : opposite(node.args[0]));

/** The labels that stand at this place, one after the other. */
function labelsFrom(body: LvNode[], k: number): string[] {
  const names: string[] = [];
  for (let node = body[k]; node?.op === 'label'; node = body[++k]) names.push(node.label);
  return names;
}
/** Two branches in a row that came from one `&&` or `||`, and the four instructions that turn a condition into 0 or 1. */
function merge(body: LvNode[]): boolean {
  for (let k = 0; k < body.length; k++) {
    const [first, second] = [body[k], body[k + 1]];
    if (!isJump(first)) continue;
    if (isJump(second)) {
      const [a, b] = [first, second];
      // Both jump to the same place: a || b goes there.
      if (a.label === b.label) {
        const same = a.op === b.op;
        const op = b.op === 'brtrue' ? 'cior' : 'cand';
        const left = same ? a.args[0] : opposite(a.args[0]);
        body.splice(k, 2, { ...b, line: a.line, from: a.from, args: [{ op, prim: b.args[0].prim, args: [left, b.args[0]] }] });
        return true;
      }
      // The first one jumps over the second.
      if (labelsFrom(body, k + 2).includes(a.label)) {
        const op = b.op === 'brtrue' ? 'cand' : 'cior';
        const left = b.op === 'brtrue' ? staysWhen(a) : jumpsWhen(a);
        body.splice(k, 2, { ...b, line: a.line, from: a.from, args: [{ op, prim: b.args[0].prim, args: [left, b.args[0]] }] });
        return true;
      }
    }
    const [yes, out, other, no, end] = body.slice(k + 1, k + 6);
    const value = (node: LvNode | undefined, number: number) => node?.op === 'dassign' && node.args[0].op === 'constval' && node.args[0].value === number;
    if (value(yes, 1) && value(no, 0) && out?.op === 'goto' && other?.op === 'label' && other.label === first.label && end?.op === 'label' && end.label === out.label && resultOf(yes) === resultOf(no) && referencesTo(body, first.label) === 1) {
      body.splice(k, 5, { ...yes, line: first.line, from: first.from, args: [staysWhen(first)] } as LvNode);
      return true;
    }
  }
  return false;
}

/** Finds loops and branches in a flat list and nests what belongs to them. */
function nest(whole: LvNode[]): LvNode[] {
  let made = 0;
  const jumpsTo = (list: LvNode[], label: string) => list.flatMap((node, k) => ('label' in node && node.op !== 'label' && node.label === label ? [k] : []));
  /** No jump from outside comes into this part. */
  const closed = (part: LvNode[], rest: LvNode[]) => {
    const inside = new Set(part.flatMap((node) => (node.op === 'label' ? [node.label] : [])));
    return !rest.some((node) => 'label' in node && node.op !== 'label' && inside.has(node.label));
  };
  const outsideOf = (part: LvNode[]) => { const own = new Set(part); return whole.filter((node) => !own.has(node)); };
  function build(list: LvNode[]): LvNode[] {
    const out: LvNode[] = [];
    let k = 0;
    while (k < list.length) {
      const node = list[k];
      if (node.op === 'label') {
        const back = jumpsTo(list, node.label).filter((from) => from > k);
        const last = back[back.length - 1];
        const part = last === undefined ? [] : list.slice(k, last + 1);
        if (last !== undefined && closed(part, outsideOf(part))) {
          const end = list[last];
          const [line, from] = [list[k + 1].line, node.from];
          if (isJump(end)) {
            const body = again(list.slice(k + 1, last), node.label);
            out.push({ op: 'dowhile', args: [jumpsWhen(end)], body: build(body), line: end.line, from: end.from });
          } else {
            // A loop that starts with a way out right behind its end is `while (condition)`.
            const first = list[k + 1];
            const test = isJump(first) && labelsFrom(list, last + 1).includes(first.label) ? first : undefined;
            const body = again(list.slice(test ? k + 2 : k + 1, last), node.label);
            out.push({ op: 'while', args: [test ? staysWhen(test) : constant(1)], body: build(body), line, from });
          }
          k = last + 1;
          continue;
        }
      }
      if (isJump(node)) {
        const to = list.findIndex((item, at) => at > k && item.op === 'label' && item.label === node.label);
        const then = list.slice(k + 1, to);
        if (to > k && closed(then, outsideOf(then))) {
          const leave = then[then.length - 1];
          const end = leave?.op === 'goto' && jumpsTo(whole, node.label).length === 1 ? list.findIndex((item, at) => at > to && item.op === 'label' && item.label === leave.label) : -1;
          const otherwise = end > to ? list.slice(to + 1, end) : [];
          if (end > to && closed(otherwise, outsideOf(otherwise))) {
            const [yes, no] = [build(then.slice(0, -1)), build(otherwise)];
            out.push(yes.length || !no.length ? { op: 'if', args: [staysWhen(node)], then: yes, otherwise: no, line: node.line, from: node.from } : { op: 'if', args: [jumpsWhen(node)], then: no, otherwise: [], line: node.line, from: node.from });
            k = end;
          } else {
            out.push({ op: 'if', args: [staysWhen(node)], then: build(then), otherwise: [], line: node.line, from: node.from });
            k = to;
          }
          continue;
        }
      }
      out.push(node);
      k++;
    }
    return out;
  }
  /** Jumps back to the start of a loop from its middle become jumps to the end of its body. */
  function again(body: LvNode[], label: string): LvNode[] {
    if (!jumpsTo(body, label).length) return body;
    const next = `next${made++}`;
    const list = [...body.map((node) => ('label' in node && node.op !== 'label' && node.label === label ? { ...node, label: next } : node)), { op: 'label', args: [], label: next, line: body[body.length - 1].line } as LvNode];
    whole = whole.map((node) => { const at = body.indexOf(node); return at < 0 ? node : list[at]; });
    whole.push(list[list.length - 1]);
    return list;
  }
  return build(whole);
}
/** Labels nobody needs, and jumps to the place where control goes anyway. */
function sweep(body: LvNode[], follows: string[] = []): LvNode[] {
  let list = body.map((node, k): LvNode => {
    const next: string[] = [];
    for (let to = k + 1; ; to++) {
      const item = body[to];
      if (item?.op === 'label') { next.push(item.label); continue; }
      if (!item) next.push(...follows);
      break;
    }
    if (node.op === 'if') return { ...node, then: sweep(node.then, next), otherwise: sweep(node.otherwise, next) };
    if ('body' in node) return { ...node, body: sweep(node.body) };
    return node;
  });
  list = list.filter((node, k) => {
    if (node.op !== 'goto') return true;
    for (let to = k + 1; ; to++) {
      const item = list[to];
      if (item?.op === 'label') { if (item.label === node.label) return false; continue; }
      return item ? true : !follows.includes(node.label);
    }
  });
  return list;
}
function dropLabels(body: LvNode[], whole = body): LvNode[] {
  return body.filter((node) => node.op !== 'label' || referencesTo(whole, node.label) > 0).map((node) =>
    (node.op === 'if' ? { ...node, then: dropLabels(node.then, whole), otherwise: dropLabels(node.otherwise, whole) } : 'body' in node ? { ...node, body: dropLabels(node.body, whole) } : node));
}
/** `i = a; while (i < b) { …; i = i + 1 }` is a counted loop when nothing else writes `i`. */
function count(body: LvNode[]): LvNode[] {
  const out: LvNode[] = [];
  for (const raw of body) {
    const node: LvNode = raw.op === 'if' ? { ...raw, then: count(raw.then), otherwise: count(raw.otherwise) } : 'body' in raw ? { ...raw, body: count(raw.body) } : raw;
    const first = out[out.length - 1];
    const test = node.op === 'while' ? node.args[0] : undefined;
    if (node.op === 'while' && test && Object.values(COMPARE_OP).includes(test.op as LvCompareOp) && first?.op === 'dassign' && first.variable.prim === 'i32') {
      const place = first.variable;
      const left = argsOf(test)[0];
      const step = node.body[node.body.length - 1];
      const change = step?.op === 'dassign' && step.variable === place ? step.args[0] : undefined;
      let writes = 0;
      walk(node.body, (item) => { if (resultOf(item) === place) writes++; });
      if (left.op === 'dread' && left.variable === place && change?.op === 'add' && change.args[0].op === 'dread' && change.args[0].variable === place && change.args[1].op === 'constval' && writes === 1) {
        out[out.length - 1] = { op: 'doloop', variable: place, step: change.args[1].value, args: [first.args[0], test], body: node.body.slice(0, -1), line: node.line, from: first.from };
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

export function restore(fn: LvFunction, deepest: number): LvRestored {
  const isStack = (variable: LvVar) => /^Reg\d+_/.test(variable.name) && Number(/\d+/.exec(variable.name)![0]) < deepest;
  let body = [...fn.body];
  // The copy of `this` is only ever read.
  const copy = body[0];
  if (copy?.op === 'dassign' && isThis(copy.args[0]) && body.every((node) => node === copy || resultOf(node) !== copy.variable)) body = body.slice(1).map((node) => withArgs(node, argsOf(node).map((arg) => swap(arg, copy.variable, copy.args[0]))));
  for (;;) {
    body = tidy(body);
    if (!substitute(body, isStack) && !merge(body)) break;
  }
  body = dropLabels(sweep(nest(body)));
  body = count(dropLabels(sweep(body)));
  let jumps = 0;
  walk(body, (node) => { if ('label' in node && node.op !== 'label') jumps++; });
  return { fn: { ...fn, body }, jumps };
}
