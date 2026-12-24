import type { LvMethodInfo, LvProgram } from './levellang';
import { isThis, reachable } from './levelbuild';
import { argsOf, blocksOf, isLeaf, mapExpr, resultOf, walk, walkExpr, withArgs, type LvExpr, type LvFunction, type LvNode, type LvVar } from './levelir';

// One optimization that needs the high level and one that needs the low level. `optimizeHigh` reads loops, arrays and
// method calls off the tree; `optimizeLow` shares the address arithmetic and the checks that only exist after lowering.

export type LvHighNote = { line: number } & ({ kind: 'bounds'; array: string; index: string; count: number } | { kind: 'direct'; method: LvMethodInfo });

/** Why a loop keeps checks inside, or a call its table. */
export type LvKeptReason = 'shape' | 'bound' | 'step' | 'start' | 'writes' | 'index';
export type LvKept = { line: number } & ({ kind: 'loop'; reason: LvKeptReason; count: number } | { kind: 'many'; method: LvMethodInfo; count: number });

export function optimizeHigh(program: LvProgram, fn: LvFunction): { fn: LvFunction; notes: LvHighNote[]; kept: LvKept[] } {
  const kept: LvKept[] = [];
  const notes: LvHighNote[] = [];
  const isRead = (expr: LvExpr, variable: LvVar) => expr.op === 'dread' && expr.variable === variable;
  const onBlocks = (node: LvNode, change: (body: LvNode[]) => LvNode[]): LvNode =>
    (node.op === 'if' ? { ...node, then: change(node.then), otherwise: change(node.otherwise) } : 'body' in node ? { ...node, body: change(node.body) } : node);
  /** Takes the check out of every `array[index]` in this part. */
  function free(body: LvNode[], array: LvVar, index: LvVar, found: () => void): LvNode[] {
    const here = (args: LvExpr[]) => isRead(args[0], array) && isRead(args[1], index);
    const change = (expr: LvExpr) => (expr.op === 'array' && expr.check && here(expr.args) ? (found(), { ...expr, check: false }) : expr);
    return body.map((node) => {
      let next = withArgs(node, argsOf(node).map((arg) => mapExpr(arg, change)));
      if (next.op === 'arrayassign' && next.check && here(next.args)) { found(); next = { ...next, check: false }; }
      return onBlocks(next, (inner) => free(inner, array, index, found));
    });
  }
  /** The array that `for (i = 0 or more; i < a.length; i = i + 1)` walks through, or why the loop tells us nothing. */
  function readLoop(node: LvNode & { op: 'doloop' }): { array: LvVar } | LvKeptReason {
    const [start, test] = node.args;
    const { variable } = node;
    const array = test.op === 'lt' && isRead(test.args[0], variable) && test.args[1].op === 'length' && test.args[1].args[0].op === 'dread' ? test.args[1].args[0].variable : undefined;
    if (!array) return 'bound';
    if (node.step !== 1) return 'step';
    if (start.op !== 'constval' || start.value < 0) return 'start';
    let writes = false;
    walk(node.body, (item) => { const made = resultOf(item); if (made === array || made === variable) writes = true; });
    return writes ? 'writes' : { array };
  }
  /** Checked accesses that belong to this loop and not to one inside it. */
  function checksInside(body: LvNode[]): number {
    let count = 0;
    for (const node of body) {
      if ('body' in node) continue;
      if (node.op === 'arrayassign' && node.check) count++;
      for (const arg of argsOf(node)) walkExpr(arg, (item) => { if (item.op === 'array' && item.check) count++; });
      for (const block of blocksOf(node)) count += checksInside(block);
    }
    return count;
  }
  function list(body: LvNode[]): LvNode[] {
    return body.map((raw): LvNode => {
      let node = onBlocks(raw, list);
      if (node.op === 'doloop' || node.op === 'while' || node.op === 'dowhile') {
        const reason = node.op === 'doloop' ? readLoop(node) : 'shape';
        if (node.op === 'doloop' && typeof reason === 'object') {
          let count = 0;
          node = { ...node, body: free(node.body, reason.array, node.variable, () => { count++; }) };
          if (count) notes.push({ kind: 'bounds', line: node.line, array: reason.array.name, index: node.variable.name, count });
        }
        const left = checksInside(node.body);
        if (left) kept.push({ kind: 'loop', line: node.line, reason: typeof reason === 'object' ? 'index' : reason, count: left });
      }
      if (node.op === 'virtualcall') {
        const targets = reachable(program, node.site, node.method.name);
        if (targets.length > 1) kept.push({ kind: 'many', line: node.line, method: node.method, count: targets.length });
        if (targets.length === 1) {
          notes.push({ kind: 'direct', line: node.line, method: targets[0] });
          return { op: 'call', method: targets[0], args: node.args, result: node.result, check: !isThis(node.args[0]), line: node.line, ...(node.from === undefined ? {} : { from: node.from }) };
        }
      }
      return node;
    });
  }
  const body = list(fn.body);
  return { fn: { ...fn, body }, notes: notes.sort((a, b) => a.line - b.line), kept: kept.sort((a, b) => a.line - b.line) };
}

/** Local value numbering on the lowest level, one straight piece of code at a time, and then dead registers go. */
export function optimizeLow(fn: LvFunction): { fn: LvFunction; shared: number } {
  let shared = 0;
  let next = 0;
  /** The number of the value a variable holds now. */
  let holds = new Map<LvVar, number>();
  /** Which variable, or which constant, has a value. */
  let home = new Map<number, LvExpr>();
  let known = new Map<string, number>();
  let epoch = 0;
  const reset = () => { holds = new Map(); home = new Map(); known = new Map(); };
  const same = (expr: LvExpr, value: number) => expr.op === 'constval' || (expr.op === 'dread' && holds.get(expr.variable) === value);
  const numberOf = (expr: LvExpr): number => {
    if (expr.op === 'dread') {
      let value = holds.get(expr.variable);
      if (value === undefined) { holds.set(expr.variable, value = next++); home.set(value, expr); }
      return value;
    }
    if (expr.op !== 'constval') throw new Error('Not flat');
    const key = `const ${expr.prim} ${expr.table?.name ?? expr.value}`;
    let value = known.get(key);
    if (value === undefined) { known.set(key, value = next++); home.set(value, expr); }
    return value;
  };
  const leaf = (expr: LvExpr): LvExpr => {
    const value = numberOf(expr);
    const at = home.get(value)!;
    return same(at, value) ? { ...at, prim: expr.prim } : expr;
  };
  const keyOf = (expr: LvExpr, numbers: number[]) => (expr.op === 'iread' ? `iread ${expr.prim} ${expr.offset} ${numbers[0]} ${expr.stable ? '' : epoch}` : `${expr.op} ${expr.prim} ${argsOf(expr)[0].prim} ${numbers.join(' ')}`);
  const out: LvNode[] = [];
  for (const node of fn.body) {
    if (node.op === 'label') { reset(); out.push(node); continue; }
    if (node.op === 'dassign') {
      const [expr] = node.args;
      let value: number;
      let made = expr;
      if (isLeaf(expr)) { made = leaf(expr); value = numberOf(expr); }
      else {
        const args = argsOf(expr).map(leaf);
        const key = keyOf(expr, args.map(numberOf));
        const old = known.get(key);
        const at = old === undefined ? undefined : home.get(old);
        if (old !== undefined && at && same(at, old)) { made = { ...at, prim: expr.prim }; value = old; shared++; }
        else { made = { ...expr, args } as LvExpr; value = next++; known.set(key, value); home.delete(value); }
      }
      out.push({ ...node, args: [made] });
      holds.set(node.variable, value);
      const at = home.get(value);
      if (!at || !same(at, value)) home.set(value, { op: 'dread', prim: node.variable.prim, variable: node.variable });
      continue;
    }
    const args = node.args.map(leaf);
    if (node.op === 'assertnonnull' || node.op === 'assertbounds' || node.op === 'assertnonzero' || node.op === 'assertsize') {
      const key = `${node.op} ${args.map(numberOf).join(' ')}`;
      if (known.has(key)) { shared++; continue; }
      known.set(key, -1);
    }
    out.push(withArgs(node, args));
    if (node.op === 'iassign') {
      epoch++;
      // What was just written is what a read finds.
      known.set(`iread ${node.prim} ${node.offset} ${numberOf(args[0])} ${epoch}`, numberOf(args[1]));
    }
    if (node.op === 'call' || node.op === 'icall') epoch++;
    const result = resultOf(node);
    if (result) {
      const value = next++;
      holds.set(result, value);
      home.set(value, { op: 'dread', prim: result.prim, variable: result });
      if (node.op === 'gcmalloc') known.set(`assertnonnull ${value}`, -1);
    }
  }
  let body = out;
  for (;;) {
    const read = new Set<LvVar>();
    for (const node of body) for (const arg of argsOf(node)) walkExpr(arg, (item) => { if (item.op === 'dread') read.add(item.variable); });
    const less = body.filter((node) => node.op !== 'dassign' || read.has(node.variable));
    if (less.length === body.length) break;
    body = less;
  }
  return { fn: { ...fn, body }, shared };
}
