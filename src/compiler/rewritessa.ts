import { ops, type AuxKind } from './rewriteops';
import type { RuleValue } from './rewriteexpr';

// A function in SSA form with basic blocks, as in Go's compiler: values are numbered, count their uses and stand in a
// block. The numbers of values that die are used again, the last one first, just as there. This file holds the data
// and the passes that need no rules: removing copies and phis, removing dead code, joining blocks.

export interface Value extends RuleValue {
  readonly id: number;
  op: string;
  type: string;
  aux: bigint;
  uses: number;
  args: Value[];
  /** The parameter an Arg stands for. */
  symbol?: string;
  /** Names of the source that hold this value, only for the page. */
  names: string[];
  block: Block;
  cached: boolean;
}
export interface Edge { block: Block; index: number }
export interface Block {
  readonly id: number;
  kind: string;
  controls: Value[];
  succs: Edge[];
  preds: Edge[];
  values: Value[];
}

export const auxKind = (op: string): AuxKind => ops.get(`generic.${op}`)?.aux ?? ops.get(`AMD64.${op}`)?.aux ?? 'none';
export const valueName = (value: Value) => `v${value.id}`;
export const blockName = (block: Block) => `b${block.id}`;
/** One line, as Go prints it: v11 = Add64 <int64> v7 v10 */
export function valueText(value: Value): string {
  const kind = auxKind(value.op);
  const aux = kind === 'none' ? '' : kind === 'name' ? ` {${value.symbol}}` : kind === 'bool' ? ` [${value.aux !== 0n}]` : kind === 'off' ? value.aux === 0n ? '' : ` [${value.aux}]` : ` [${value.aux}]`;
  return `v${value.id} = ${value.op} <${value.type}>${aux}${value.args.map((arg) => ` v${arg.id}`).join('')}`;
}
export function blockText(block: Block): string {
  return [block.kind, ...block.controls.map(valueName), ...(block.succs.length ? ['->', ...block.succs.map((edge) => blockName(edge.block))] : [])].join(' ');
}

export class Func {
  blocks: Block[] = [];
  entry!: Block;
  private nextValue = 1;
  private nextBlock = 1;
  private freeValues: number[] = [];
  private freeBlocks: number[] = [];

  newBlock(kind: string): Block {
    const block: Block = { id: this.freeBlocks.pop() ?? this.nextBlock++, kind, controls: [], succs: [], preds: [], values: [] };
    this.blocks.push(block);
    this.entry ??= block;
    return block;
  }
  newValue(block: Block, op: string, type: string, args: readonly Value[] = [], aux = 0n): Value {
    const value: Value = { id: this.freeValues.pop() ?? this.nextValue++, op, type, aux, uses: 0, args: [], names: [], block, cached: false };
    block.values.push(value);
    addArgs(value, args);
    return value;
  }
  /** One constant of a kind is enough for a function; it stands in the first block. */
  constant(type: string, aux: bigint): Value {
    const known = this.blocks.flatMap((block) => block.values).find((value) => value.cached && value.op === 'Const64' && value.type === type && value.aux === aux);
    if (known) return known;
    const value = this.newValue(this.entry, 'Const64', type, [], aux);
    value.cached = true;
    return value;
  }
  free(value: Value): void { this.freeValues.push(value.id); }
  freeBlock(block: Block): void { this.freeBlocks.push(block.id); }
  get size(): number { return this.blocks.reduce((sum, block) => sum + block.values.length, 0); }
}

export function addArgs(value: Value, args: readonly Value[]): void {
  for (const arg of args) { value.args.push(arg); arg.uses++; }
}
export function resetArgs(value: Value): void {
  for (const arg of value.args) arg.uses--;
  value.args = [];
}
export function reset(value: Value, op: string): void {
  value.cached = false;
  value.op = op;
  resetArgs(value);
  value.aux = 0n;
  value.symbol = undefined;
}
export function copyOf(value: Value, source: Value): void {
  if (value === source) return;
  value.cached = false;
  value.op = 'Copy';
  resetArgs(value);
  addArgs(value, [source]);
  value.aux = 0n;
  value.type = source.type;
}
export function setArg(value: Value, index: number, arg: Value): void {
  value.args[index]!.uses--;
  value.args[index] = arg;
  arg.uses++;
}
export function setControl(block: Block, control: Value | undefined): void {
  for (const value of block.controls) value.uses--;
  block.controls = control ? [control] : [];
  if (control) control.uses++;
}
export function addEdge(from: Block, to: Block): void {
  from.succs.push({ block: to, index: to.preds.length });
  to.preds.push({ block: from, index: from.succs.length - 1 });
}
export function swapSuccessors(block: Block): void {
  const [first, second] = block.succs as [Edge, Edge];
  block.succs = [second, first];
  first.block.preds[first.index]!.index = 1;
  second.block.preds[second.index]!.index = 0;
}

/** Follows a chain of copies to its end and shortens the chain on the way. */
export function copySource(copy: Value): Value {
  let source = copy.args[0]!;
  while (source.op === 'Copy') source = source.args[0]!;
  for (let value = copy; value !== source;) {
    const next = value.args[0]!;
    setArg(value, 0, source);
    value = next;
  }
  return source;
}
/** A phi whose arguments are all the same value is a copy of it. */
export function removePhi(value: Value): boolean {
  if (value.op !== 'Phi') return false;
  let source: Value | undefined;
  for (const arg of value.args) {
    if (arg === value || arg === source) continue;
    if (source) return false;
    source = arg;
  }
  if (!source) return false;
  value.op = 'Copy';
  resetArgs(value);
  addArgs(value, [source]);
  return true;
}
export function removeCopies(func: Func): void {
  for (let change = true; change;) {
    change = false;
    for (const block of func.blocks) {
      for (const value of block.values) {
        value.args.forEach((arg, index) => { if (arg.op === 'Copy') setArg(value, index, copySource(arg)); });
        change = removePhi(value) || change;
      }
    }
  }
  for (const block of func.blocks) {
    const [control] = block.controls;
    if (control?.op === 'Copy') setControl(block, control.args[0]);
  }
}

export function reachable(func: Func): Set<Block> {
  const found = new Set([func.entry]);
  const work = [func.entry];
  for (let block = work.pop(); block; block = work.pop()) {
    for (const edge of block.kind === 'First' ? block.succs.slice(0, 1) : block.succs) {
      if (!found.has(edge.block)) { found.add(edge.block); work.push(edge.block); }
    }
  }
  return found;
}
function removeEdge(block: Block, index: number): void {
  const { block: target, index: place } = block.succs[index]!;
  const last = block.succs.length - 1;
  if (index !== last) {
    const edge = block.succs[last]!;
    block.succs[index] = edge;
    edge.block.preds[edge.index]!.index = index;
  }
  block.succs.pop();
  const end = target.preds.length - 1;
  if (place !== end) {
    const edge = target.preds[end]!;
    target.preds[place] = edge;
    edge.block.succs[edge.index]!.index = place;
  }
  target.preds.pop();
  for (const phi of target.values) {
    if (phi.op !== 'Phi') continue;
    phi.args[place]!.uses--;
    phi.args[place] = phi.args[end]!;
    phi.args.pop();
    removePhi(phi);
  }
}
/** Which values the reachable controls need, directly or through others. */
export function liveValues(func: Func, blocks = reachable(func)): Set<Value> {
  const live = new Set<Value>();
  const work = [...blocks].flatMap((block) => block.controls);
  for (let value = work.pop(); value; value = work.pop()) {
    if (live.has(value)) continue;
    live.add(value);
    const { block } = value;
    value.args.forEach((arg, index) => { if (value!.op !== 'Phi' || blocks.has(block.preds[index]!.block)) work.push(arg); });
  }
  return live;
}
/** Removes blocks nobody can reach and values nobody uses. Returns the text of what went away. */
export function deadCode(func: Func): string[] {
  const blocks = reachable(func);
  for (const block of func.blocks) {
    if (blocks.has(block)) continue;
    for (let index = 0; index < block.succs.length;) {
      if (blocks.has(block.succs[index]!.block)) removeEdge(block, index);
      else index++;
    }
  }
  for (const block of func.blocks) {
    if (!blocks.has(block) || block.kind !== 'First') continue;
    removeEdge(block, 1);
    block.kind = 'Plain';
  }
  removeCopies(func);
  const live = liveValues(func, blocks);
  const removed: string[] = [];
  for (const block of func.blocks) {
    if (!blocks.has(block)) setControl(block, undefined);
    for (const value of block.values) if (!live.has(value)) { removed.push(valueText(value)); resetArgs(value); value.cached = false; }
  }
  for (const block of func.blocks) {
    for (const value of block.values) if (!live.has(value)) func.free(value);
    block.values = block.values.filter((value) => live.has(value));
  }
  for (const block of func.blocks) if (!blocks.has(block)) func.freeBlock(block);
  func.blocks = func.blocks.filter((block) => blocks.has(block));
  return removed;
}
/** Joins a block with the one after it when nothing else leads there. */
export function joinBlocks(func: Func): void {
  for (let changed = true; changed;) {
    changed = false;
    for (const start of [...func.blocks].reverse()) {
      if (start.kind !== 'Plain') continue;
      let first = start;
      let last = first.succs[0]!.block;
      if (last.preds.length !== 1 || last === first) continue;
      while (first.preds.length === 1 && first.preds[0]!.block !== last && first.preds[0]!.block.kind === 'Plain') first = first.preds[0]!.block;
      while (last.kind === 'Plain') {
        const next = last.succs[0]!.block;
        if (next === first || next.preds.length !== 1) break;
        last = next;
      }
      const values: Value[] = [];
      const run: Block[] = [];
      for (let block = first; ; block = block.succs[0]!.block) {
        values.push(...block.values);
        if (block === last) break;
        run.push(block);
      }
      last.values = values;
      for (const value of values) value.block = last;
      last.preds = first.preds;
      last.preds.forEach((edge, index) => { edge.block.succs[edge.index] = { block: last, index }; });
      if (func.entry === first) func.entry = last;
      // The empty blocks stay in the list until dead code is removed.
      for (const block of run) { block.kind = 'Invalid'; block.values = []; block.preds = []; block.succs = []; }
      changed = true;
    }
  }
}
