import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { parseSeaNodes, SN_LIMITS, type SnArithmetic, type SnCompare, type SnCondition, type SnExpr, type SnProgram, type SnSpan, type SnStmt, type SnVariable } from './seanodeslang';

// Lab 68: a Sea of Nodes. The method becomes one graph: fixed nodes hang on the control flow, everything else floats
// and only knows its inputs. Loads get a memory edge, the graph is canonicalized, and at the very end every floating
// node is put back into a basic block (Click's global code motion, the rule Graal's SchedulePhase uses as well).

/* ------------------------------------------------------------------- graph */

export type SnOp = SnArithmetic | SnCompare | 'start' | 'param' | 'const' | 'neg' | 'phi' | 'memory' | 'load' | 'store' | 'print';
export interface SnNode {
  id: number;
  op: SnOp;
  /** Data edges. The inputs of a phi are in the order of the predecessors of its block. */
  inputs: number[];
  /** The number of a constant. */
  value?: number;
  field?: string;
  /** Memory edge of a load or a store: the node that last wrote this field. */
  memory?: number;
  /** Stays where the control flow puts it. */
  fixed: boolean;
  /** The block of the statement it comes from. */
  home: number;
  /** Variables that got this value. */
  names: string[];
}
export type SnEnd = { kind: 'goto'; to: number } | { kind: 'if'; condition: number; yes: number; no: number } | { kind: 'return'; value: number };
export interface SnBlock {
  id: number;
  from: number[];
  end: SnEnd;
  /** Loops around it. */
  depth: number;
  /** Fixed nodes in their order. */
  fixed: number[];
  /** All nodes in the order of the source. */
  order: number[];
}
export interface SnGraph { nodes: Map<number, SnNode>; blocks: SnBlock[] }
const PINNED = new Set<SnOp>(['start', 'param', 'phi', 'memory']);
const COMPARES = new Set<string>(['<', '<=', '>', '>=', '==', '!=']);
export const snPinned = (node: SnNode) => node.fixed || PINNED.has(node.op);
/** Has to be computed somewhere, and no block is given for it. */
export const snFloats = (node: SnNode) => !snPinned(node) && node.op !== 'const';
export const snNext = (block: SnBlock): number[] => (block.end.kind === 'goto' ? [block.end.to] : block.end.kind === 'if' ? [block.end.yes, block.end.no] : []);
const copy = (graph: SnGraph): SnGraph => ({
  nodes: new Map([...graph.nodes].map(([id, node]) => [id, { ...node, inputs: [...node.inputs], names: [...node.names] }])),
  blocks: graph.blocks.map((block) => ({ ...block, from: [...block.from], fixed: [...block.fixed], order: [...block.order], end: { ...block.end } })),
});

/** What one statement added to the graph. */
export interface SnBuilt { span: SnSpan; what: SnStmt['kind']; from: number; to: number; gives?: { name: string; node: number };
  /** The block it ends, for an if, a loop or a return. */
  ends?: number }

class Builder {
  graph: SnGraph = { nodes: new Map(), blocks: [] };
  built: SnBuilt[] = [];
  private values = new Map<SnVariable, number>();
  private memory = new Map<string, number>();
  private constants = new Map<number, number>();
  private block!: SnBlock;
  private open = true;
  private depth = 0;
  constructor(private program: SnProgram) {}

  private add(op: SnOp, inputs: number[], more: Partial<SnNode> = {}): number {
    if (this.graph.nodes.size === SN_LIMITS.nodes) throw new CompileError({ stage: 'seanodes', message: T('图超过 {#0} 个节点，请缩小示例。', SN_LIMITS.nodes), start: 0, end: 1 });
    const id = this.graph.nodes.size;
    const node: SnNode = { id, op, inputs, fixed: false, home: this.block.id, names: [], ...more };
    this.graph.nodes.set(id, node);
    if (node.fixed) this.block.fixed.push(id);
    if (!PINNED.has(op) && op !== 'const') this.block.order.push(id);
    return id;
  }
  private start(): SnBlock {
    const block: SnBlock = { id: this.graph.blocks.length, from: [], end: { kind: 'goto', to: -1 }, depth: this.depth, fixed: [], order: [] };
    this.graph.blocks.push(block);
    return block;
  }
  private constant(value: number): number {
    const found = this.constants.get(value);
    if (found !== undefined) return found;
    const id = this.add('const', [], { value, home: 0 });
    this.constants.set(value, id);
    return id;
  }

  build(): SnGraph {
    this.block = this.start();
    const start = this.add('start', []);
    this.program.fields.forEach(({ name }) => this.memory.set(name, start));
    this.program.params.forEach((param) => this.values.set(param, this.add('param', [], { names: [param.name] })));
    this.list(this.program.body);
    if (this.open) {
      const last = this.program.body[this.program.body.length - 1] ?? this.program.params[0] ?? { start: 0, end: 1 };
      throw new CompileError({ stage: 'seanodes', message: T('函数有一条路走到结尾也没有 return。'), start: last.start, end: last.end });
    }
    return this.graph;
  }

  private list(statements: SnStmt[]) {
    for (const statement of statements) {
      if (!this.open) throw new CompileError({ stage: 'seanodes', message: T('前面已经 return，这一句执行不到。'), start: statement.start, end: statement.end });
      this.statement(statement);
    }
  }
  /** Notes which nodes a statement (or the condition of one) added. */
  private note(what: SnStmt['kind'], span: SnSpan, work: () => SnBuilt['gives'] | void) {
    const from = this.graph.nodes.size;
    const gives = work();
    const ends = what === 'if' || what === 'loop' || what === 'return' ? { ends: this.block.id } : {};
    this.built.push({ what, span: { start: span.start, end: span.end }, from, to: this.graph.nodes.size, ...(gives ? { gives } : {}), ...ends });
  }
  private statement(statement: SnStmt) {
    switch (statement.kind) {
      case 'assign': {
        const { variable, value } = statement;
        if (value) this.note('assign', statement, () => { const node = this.expression(value); this.assign(variable, node); return { name: variable.name, node }; });
        return;
      }
      case 'store': {
        const { field } = statement;
        this.note('store', statement, () => { const value = this.expression(statement.value); this.memory.set(field, this.add('store', [value], { field, memory: this.memory.get(field), fixed: true })); });
        return;
      }
      case 'print':
        this.note('print', statement, () => { this.add('print', [this.expression(statement.value)], { fixed: true }); });
        return;
      case 'return':
        this.note('return', statement, () => { this.block.end = { kind: 'return', value: this.expression(statement.value) }; });
        this.open = false;
        return;
      case 'if': return this.branch(statement);
      case 'loop': return this.loop(statement);
    }
  }
  private assign(variable: SnVariable, id: number) {
    const node = this.graph.nodes.get(id)!;
    if (node.op !== 'const' && !node.names.includes(variable.name)) node.names.push(variable.name);
    this.values.set(variable, id);
  }
  private goto(to: SnBlock) {
    this.block.end = { kind: 'goto', to: to.id };
    to.from.push(this.block.id);
  }
  private branch({ condition, then, otherwise, start }: SnStmt & { kind: 'if' }) {
    this.note('if', { start, end: condition.end + 1 }, () => { this.block.end = { kind: 'if', condition: this.compare(condition), yes: -1, no: -1 }; });
    const { block, values, memory } = this;
    const end = block.end as SnEnd & { kind: 'if' };
    const sides = [then, otherwise].map((side, index) => {
      this.block = this.start();
      this.block.from.push(block.id);
      if (index) end.no = this.block.id;
      else end.yes = this.block.id;
      this.values = new Map(values);
      this.memory = new Map(memory);
      this.open = true;
      this.list(side);
      return { block: this.block, values: this.values, memory: this.memory, open: this.open };
    });
    const open = sides.filter((side) => side.open);
    this.open = open.length > 0;
    if (!open.length) return;
    this.block = open[0].block;
    this.values = open[0].values;
    this.memory = open[0].memory;
    if (open.length === 1) return;
    const merge = this.start();
    for (const side of sides) { this.block = side.block; this.goto(merge); }
    this.block = merge;
    this.values = new Map();
    for (const variable of values.keys()) if (sides.every((side) => side.values.has(variable))) this.values.set(variable, this.join(sides.map((side) => side.values.get(variable)!), variable));
    for (const variable of sides[0].values.keys()) if (!values.has(variable) && sides[1].values.has(variable)) this.values.set(variable, this.join(sides.map((side) => side.values.get(variable)!), variable));
    this.memory = new Map([...memory.keys()].map((field) => {
      const states = sides.map((side) => side.memory.get(field)!);
      return [field, states[0] === states[1] ? states[0] : this.add('memory', states, { field })];
    }));
  }
  private join(inputs: number[], variable: SnVariable): number {
    return inputs.every((id) => id === inputs[0]) ? inputs[0] : this.add('phi', inputs, { names: [variable.name] });
  }
  private loop({ condition, body, start }: SnStmt & { kind: 'loop' }) {
    const written = { variables: new Set<SnVariable>(), fields: new Set<string>() };
    const look = (list: SnStmt[]) => list.forEach((item) => {
      if (item.kind === 'assign') written.variables.add(item.variable);
      if (item.kind === 'store') written.fields.add(item.field);
      if (item.kind === 'if') { look(item.then); look(item.otherwise); }
      if (item.kind === 'loop') look(item.body);
    });
    look(body);
    this.depth++;
    const header = this.start();
    this.goto(header);
    this.block = header;
    const phis: { id: number; next: () => number }[] = [];
    this.note('loop', { start, end: condition.end + 1 }, () => {
      for (const [variable, value] of this.values) if (written.variables.has(variable)) {
        const id = this.add('phi', [value], { names: [variable.name] });
        phis.push({ id, next: () => this.values.get(variable)! });
        this.values.set(variable, id);
      }
      for (const [field, state] of this.memory) if (written.fields.has(field)) {
        const id = this.add('memory', [state], { field });
        phis.push({ id, next: () => this.memory.get(field)! });
        this.memory.set(field, id);
      }
      header.end = { kind: 'if', condition: this.compare(condition), yes: -1, no: -1 };
    });
    const end = header.end as SnEnd & { kind: 'if' };
    const [values, memory] = [new Map(this.values), new Map(this.memory)];
    this.block = this.start();
    this.block.from.push(header.id);
    end.yes = this.block.id;
    this.list(body);
    if (this.open) {
      this.goto(header);
      phis.forEach(({ id, next }) => this.graph.nodes.get(id)!.inputs.push(next()));
    }
    this.depth--;
    this.block = this.start();
    this.block.from.push(header.id);
    end.no = this.block.id;
    this.values = values;
    this.memory = memory;
    this.open = true;
  }
  private compare({ operator, left, right }: SnCondition): number {
    const inputs = [this.expression(left), this.expression(right)];
    return this.add(operator, inputs);
  }
  private expression(expr: SnExpr): number {
    switch (expr.kind) {
      case 'literal': return this.constant(expr.value);
      case 'variable': {
        const value = this.values.get(expr.variable);
        if (value === undefined) throw new CompileError({ stage: 'seanodes', message: T('走到这里时，{#0} 可能还没有值。', expr.variable.name), start: expr.start, end: expr.end });
        return value;
      }
      case 'field': return this.add('load', [], { field: expr.name, memory: this.memory.get(expr.name), fixed: true });
      case 'negate': return this.add('neg', [this.expression(expr.operand)]);
      case 'binary': {
        const inputs = [this.expression(expr.left), this.expression(expr.right)];
        // Dividing by zero stops the program, so a division stays where it is.
        return this.add(expr.operator, inputs, { fixed: expr.operator === '/' || expr.operator === '%' });
      }
    }
  }
}
export function snBuild(program: SnProgram): { graph: SnGraph; built: SnBuilt[] } {
  const builder = new Builder(program);
  return { graph: builder.build(), built: builder.built };
}

/* ------------------------------------------------------------------- texts */

const SIGNS: Partial<Record<SnOp, string>> = { '*': '×', '<=': '≤', '>=': '≥', '!=': '≠' };
const number = (value: number) => (value < 0 ? `(${String(value).replace('-', '−')})` : `${value}`);
export function snName(graph: SnGraph, id: number): string {
  const node = graph.nodes.get(id)!;
  return node.op === 'const' ? number(node.value!) : node.op === 'start' ? T('开始') : `v${id}`;
}
/** What a node does, with its inputs. */
export function snText(graph: SnGraph, node: SnNode): string {
  const args = node.inputs.map((id) => snName(graph, id));
  switch (node.op) {
    case 'start': return T('开始');
    case 'param': return T('参数 {#0}', node.names[0]);
    case 'const': return number(node.value!);
    case 'neg': return `−${args[0]}`;
    case 'phi': return `φ(${args.join(', ')})`;
    case 'memory': return `φ(${args.join(', ')})`;
    case 'load': return T('读取 {#0}', node.field!);
    case 'store': return T('写 {#0} ← {#1}', node.field!, args[0]);
    case 'print': return `print(${args[0]})`;
    default: return `${args[0]} ${SIGNS[node.op] ?? node.op.replace('-', '−')} ${args[1]}`;
  }
}

/* -------------------------------------------------------- canonicalization */

export type SnRule = 'constant' | 'nothing' | 'zero' | 'negate' | 'order' | 'shift' | 'gather' | 'phi' | 'forward' | 'number';
export interface SnChange {
  rule: SnRule;
  node: number;
  before: string;
  after: string;
  /** The node that stands for it now, if it is another one. */
  instead?: number;
  graph: SnGraph;
}
export function snArithmetic(op: SnOp, a: number, b: number): number | undefined {
  switch (op) {
    case '+': return (a + b) | 0;
    case '-': return (a - b) | 0;
    case '*': return Math.imul(a, b);
    case '/': return b === 0 ? undefined : (a / b) | 0;
    case '%': return b === 0 ? undefined : (a % b) | 0;
    case '<<': return a << b;
    case '>>': return a >> b;
    case '<': return Number(a < b);
    case '<=': return Number(a <= b);
    case '>': return Number(a > b);
    case '>=': return Number(a >= b);
    case '==': return Number(a === b);
    case '!=': return Number(a !== b);
    default: return undefined;
  }
}
const FLIPPED: Partial<Record<SnOp, SnOp>> = { '+': '+', '*': '*', '<': '>', '<=': '>=', '>': '<', '>=': '<=', '==': '==', '!=': '!=' };

/** Reads no longer hang on the control flow, only on the last write of their field; so do divisions by a known number. */
export function snFloat(graph: SnGraph): { graph: SnGraph; loads: number[]; divisions: number[] } {
  const result = copy(graph);
  const [loads, divisions]: number[][] = [[], []];
  for (const node of result.nodes.values()) {
    const divisor = result.nodes.get(node.inputs[1]);
    if (node.op === 'load') loads.push(node.id);
    else if ((node.op === '/' || node.op === '%') && divisor?.op === 'const' && divisor.value !== 0) divisions.push(node.id);
    else continue;
    node.fixed = false;
  }
  result.blocks.forEach((block) => { block.fixed = block.fixed.filter((id) => result.nodes.get(id)!.fixed); });
  return { graph: result, loads, divisions };
}

export function snCanonicalize(given: SnGraph): { graph: SnGraph; changes: SnChange[]; dead: number[] } {
  const graph = copy(given);
  const { nodes } = graph;
  const changes: SnChange[] = [];
  const constant = (value: number): number => {
    for (const node of nodes.values()) if (node.op === 'const' && node.value === value) return node.id;
    const id = Math.max(...nodes.keys()) + 1;
    nodes.set(id, { id, op: 'const', inputs: [], value, fixed: false, home: 0, names: [] });
    return id;
  };
  const known = (id: number) => (nodes.get(id)!.op === 'const' ? nodes.get(id)!.value : undefined);
  const replace = (node: SnNode, by: number) => {
    for (const other of nodes.values()) {
      other.inputs = other.inputs.map((id) => (id === node.id ? by : id));
      if (other.memory === node.id) other.memory = by;
    }
    for (const { end } of graph.blocks) {
      if (end.kind === 'if' && end.condition === node.id) end.condition = by;
      if (end.kind === 'return' && end.value === node.id) end.value = by;
    }
    const target = nodes.get(by)!;
    if (target.op !== 'const') node.names.forEach((name) => { if (!target.names.includes(name)) target.names.push(name); });
    nodes.delete(node.id);
  };
  /** The rule that fits a node, and either the node to use instead or its new shape. */
  const simplify = (node: SnNode): { rule: SnRule; by: number } | { rule: SnRule; op: SnOp; inputs: number[] } | undefined => {
    if (node.op === 'load') {
      const state = nodes.get(node.memory!)!;
      return state.op === 'store' ? { rule: 'forward', by: state.inputs[0] } : undefined;
    }
    if (node.op === 'phi' || node.op === 'memory') {
      const others = [...new Set(node.inputs.filter((id) => id !== node.id))];
      return others.length === 1 ? { rule: 'phi', by: others[0] } : undefined;
    }
    const [left, right] = node.inputs;
    if (node.op === 'neg') {
      const inner = nodes.get(left)!;
      if (inner.op === 'const') return { rule: 'constant', by: constant(-inner.value! | 0) };
      return inner.op === 'neg' ? { rule: 'negate', by: inner.inputs[0] } : undefined;
    }
    if (node.fixed || node.inputs.length !== 2) return undefined;
    const [a, b] = [known(left), known(right)];
    const result = a !== undefined && b !== undefined ? snArithmetic(node.op, a, b) : undefined;
    if (result !== undefined) return { rule: 'constant', by: constant(result) };
    if (a !== undefined && FLIPPED[node.op]) return { rule: 'order', op: FLIPPED[node.op]!, inputs: [right, left] };
    if (left === right) {
      if (node.op === '-') return { rule: 'zero', by: constant(0) };
      if (COMPARES.has(node.op)) return { rule: 'constant', by: constant(snArithmetic(node.op, 0, 0)!) };
    }
    const second = nodes.get(right)!;
    if (second.op === 'neg' && (node.op === '+' || node.op === '-')) return { rule: 'negate', op: node.op === '+' ? '-' : '+', inputs: [left, second.inputs[0]] };
    if (b === undefined) return undefined;
    if (b === 0 && ['+', '-', '<<', '>>'].includes(node.op)) return { rule: 'nothing', by: left };
    if (b === 1 && ['*', '/'].includes(node.op)) return { rule: 'nothing', by: left };
    if ((b === 0 && node.op === '*') || (b === 1 && node.op === '%')) return { rule: 'zero', by: constant(0) };
    if (b === -1 && node.op === '*') return { rule: 'negate', op: 'neg', inputs: [left] };
    const first = nodes.get(left)!;
    const inner = first.op === node.op && first.inputs.length === 2 ? known(first.inputs[1]) : undefined;
    if (inner !== undefined && (node.op === '+' || node.op === '*')) return { rule: 'gather', op: node.op, inputs: [first.inputs[0], constant(snArithmetic(node.op, inner, b)!)] };
    if (inner !== undefined && node.op === '<<' && inner > 0 && b > 0 && inner + b < 32) return { rule: 'gather', op: '<<', inputs: [first.inputs[0], constant(inner + b)] };
    if (node.op === '*' && b > 1 && (b & (b - 1)) === 0) return { rule: 'shift', op: '<<', inputs: [left, constant(Math.log2(b))] };
    return undefined;
  };
  const key = (node: SnNode) => [node.op, node.field ?? '', node.memory ?? '', node.op === 'phi' ? node.home : '', ...node.inputs].join('|');
  for (let again = true; again;) {
    again = false;
    const seen = new Map<string, number>();
    for (const node of [...nodes.values()].sort((a, b) => a.id - b.id)) {
      if (!nodes.has(node.id) || node.op === 'const') continue;
      const before = snText(graph, node);
      const found = simplify(node);
      let change: Omit<SnChange, 'graph'> | undefined;
      if (found && 'by' in found) {
        // Two states of memory that turn out to be one are not worth a step of their own.
        change = { rule: found.rule, node: node.id, before, after: snName(graph, found.by), instead: found.by };
        const silent = node.op === 'memory';
        replace(node, found.by);
        if (silent) { again = true; continue; }
      } else if (found) {
        node.op = found.op;
        node.inputs = found.inputs;
        change = { rule: found.rule, node: node.id, before, after: snText(graph, node) };
      } else if (snFloats(node) || node.op === 'phi') {
        const same = seen.get(key(node));
        if (same === undefined) { seen.set(key(node), node.id); continue; }
        change = { rule: 'number', node: node.id, before, after: snName(graph, same), instead: same };
        replace(node, same);
      }
      if (!change) continue;
      changes.push({ ...change, graph: copy(graph) });
      again = true;
    }
  }
  // Whatever nobody uses is simply left out; nothing has to be taken out of a block.
  const live = new Set<number>();
  const mark = (id: number) => {
    if (live.has(id)) return;
    live.add(id);
    const node = nodes.get(id)!;
    node.inputs.forEach(mark);
    if (node.memory !== undefined && !node.fixed) mark(node.memory);
  };
  for (const node of nodes.values()) if (node.fixed || node.op === 'start' || node.op === 'param') mark(node.id);
  for (const { end } of graph.blocks) if (end.kind !== 'goto') mark(end.kind === 'if' ? end.condition : end.value);
  const dead = [...nodes.values()].filter((node) => !live.has(node.id));
  // The states of memory stay: they say how far a read may move.
  dead.forEach((node) => { if (node.op !== 'memory') nodes.delete(node.id); });
  return { graph, changes, dead: dead.filter((node) => node.op !== 'memory' && node.op !== 'const').map((node) => node.id) };
}

/** The careless version: reads have no memory edge, and a division floats like an addition. */
export function snCareless(graph: SnGraph): SnGraph {
  const result = copy(graph);
  for (const node of result.nodes.values()) {
    if (node.op === 'load') node.memory = 0;
    if (['load', '/', '%'].includes(node.op)) node.fixed = false;
  }
  result.blocks.forEach((block) => { block.fixed = block.fixed.filter((id) => result.nodes.get(id)!.fixed); });
  return result;
}

/* -------------------------------------------------------------- scheduling */

export type SnRuleOfPlace = 'early' | 'late' | 'middle';
export interface SnPlace {
  node: number;
  /** The first block in which all inputs are there. */
  early: number;
  /** The last block from which all uses can be reached. */
  late: number;
  /** For a read: the last block in which memory is still as it has to be read; late is never below it. */
  held?: boolean;
  place: number;
  /** Blocks that use it; a phi uses its input at the end of the block that leads to it. */
  uses: number[];
}
/** Immediate dominators, found by walking up from the predecessors that are already known. */
export function snDominators(blocks: SnBlock[]): Map<number, number> {
  const order: number[] = [];
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const visit = (id: number) => {
    if (order.includes(id)) return;
    order.push(id);
    snNext(byId.get(id)!).forEach(visit);
  };
  visit(blocks[0].id);
  const all = new Set(order);
  const sets = new Map(order.map((id) => [id, id === blocks[0].id ? new Set([id]) : new Set(all)]));
  for (let again = true; again;) {
    again = false;
    for (const id of order.slice(1)) {
      const from = byId.get(id)!.from.filter((other) => all.has(other)).map((other) => sets.get(other)!);
      const next = new Set([...from[0]].filter((other) => from.every((set) => set.has(other))));
      next.add(id);
      if (next.size !== sets.get(id)!.size) { sets.set(id, next); again = true; }
    }
  }
  // Of the strict dominators, the closest one is dominated by all the others.
  return new Map(order.slice(1).map((id) => [id, [...sets.get(id)!].filter((other) => other !== id).sort((a, b) => sets.get(b)!.size - sets.get(a)!.size)[0]]));
}

/** Puts every floating node into a block. `checked` is false for the careless version. */
export function snSchedule(graph: SnGraph, rule: SnRuleOfPlace, checked = true): Map<number, SnPlace> {
  const { nodes } = graph;
  const blocks = new Map(graph.blocks.map((block) => [block.id, block]));
  const above = snDominators(graph.blocks);
  const level = (id: number): number => (above.has(id) ? level(above.get(id)!) + 1 : 0);
  const common = (a: number, b: number): number => (a === b ? a : level(a) >= level(b) ? common(above.get(a)!, b) : common(a, above.get(b)!));
  const places = new Map<number, SnPlace>();
  const early = new Map<number, number>();
  const earliest = (id: number): number => {
    const node = nodes.get(id)!;
    if (snPinned(node)) return node.home;
    if (!early.has(id)) early.set(id, [...node.inputs, ...(checked && node.memory !== undefined ? [node.memory] : [])].map(earliest).reduce((a, b) => (level(a) >= level(b) ? a : b), graph.blocks[0].id));
    return early.get(id)!;
  };
  const uses = new Map<number, { by?: number; block: number }[]>();
  const use = (id: number, block: number, by?: number) => { if (snFloats(nodes.get(id)!)) uses.set(id, [...(uses.get(id) ?? []), { by, block }]); };
  for (const node of nodes.values()) {
    if (node.op === 'memory') continue;
    node.inputs.forEach((id, index) => use(id, node.op === 'phi' ? blocks.get(node.home)!.from[index] : node.home, snFloats(node) ? node.id : undefined));
  }
  for (const { id, end } of graph.blocks) if (end.kind !== 'goto') use(end.kind === 'if' ? end.condition : end.value, id);
  const states = snStates(graph);
  const put = (id: number): SnPlace => {
    const found = places.get(id);
    if (found) return found;
    const node = nodes.get(id)!;
    const from = (uses.get(id) ?? []).map(({ by, block }) => (by === undefined ? block : put(by).place));
    const first = earliest(id);
    let late = from.length ? from.reduce(common) : first;
    let held = false;
    // A read must stay where its field still has the value it is meant to see.
    if (checked && node.op === 'load') while (!states(late, node.field!).includes(node.memory!)) { late = above.get(late)!; held = true; }
    let place = rule === 'early' ? first : late;
    // Going up, take the first block that is in the fewest loops.
    if (rule === 'middle') for (let at = late; at !== first;) {
      at = above.get(at)!;
      if (blocks.get(at)!.depth < blocks.get(place)!.depth) place = at;
    }
    const result: SnPlace = { node: id, early: first, late, place, uses: [...new Set(from)], ...(held ? { held } : {}) };
    places.set(id, result);
    return result;
  };
  for (const node of nodes.values()) if (snFloats(node)) put(node.id);
  return places;
}
/** The states a field goes through in a block, beginning with the one it comes in with. */
function snStates(graph: SnGraph) {
  const { nodes } = graph;
  const blocks = new Map(graph.blocks.map((block) => [block.id, block]));
  const known = new Map<string, number[]>();
  const all = (id: number, field: string): number[] => {
    const key = `${id}/${field}`;
    if (!known.has(key)) {
      const phi = [...nodes.values()].find((node) => node.op === 'memory' && node.home === id && node.field === field);
      const block = blocks.get(id)!;
      const states = phi ? [phi.id] : block.from.length ? all(block.from[0], field).slice(-1) : [0];
      known.set(key, [...states, ...block.fixed.filter((item) => nodes.get(item)!.op === 'store' && nodes.get(item)!.field === field)]);
    }
    return known.get(key)!;
  };
  return all;
}

/* -------------------------------------------------------------------- code */

export interface SnCode { graph: SnGraph; blocks: { block: SnBlock; phis: number[]; lines: number[] }[] }
const phisOf = (graph: SnGraph, block: number) => [...graph.nodes.values()].filter((node) => node.op === 'phi' && node.home === block).map((node) => node.id);
/** The code as the source has it. */
export const snAsWritten = (graph: SnGraph): SnCode => ({ graph, blocks: graph.blocks.map((block) => ({ block, phis: phisOf(graph, block.id), lines: block.order })) });
/** Orders the nodes of every block: as soon as the inputs are there, or only when somebody needs them. */
export function snCode(graph: SnGraph, places: Map<number, SnPlace>, rule: SnRuleOfPlace, checked = true): SnCode {
  const { nodes } = graph;
  const blocks = graph.blocks.map((block) => {
    const mine = [...places.values()].filter((item) => item.place === block.id).map((item) => item.node).sort((a, b) => a - b);
    const inside = new Set([...mine, ...block.fixed]);
    const lines: number[] = [];
    const done = new Set<number>();
    const needs = (id: number) => [...nodes.get(id)!.inputs, ...(checked && nodes.get(id)!.op === 'load' ? [nodes.get(id)!.memory!] : [])].filter((input) => inside.has(input));
    const emit = (id: number) => {
      if (done.has(id)) return;
      needs(id).forEach(emit);
      // Reads that must not see this write go before it.
      const node = nodes.get(id)!;
      if (checked && node.op === 'store') mine.filter((other) => nodes.get(other)!.op === 'load' && nodes.get(other)!.field === node.field && nodes.get(other)!.memory === node.memory).forEach(emit);
      done.add(id);
      lines.push(id);
    };
    const ready = () => { for (let again = true; again;) { again = false; for (const id of mine) if (!done.has(id) && needs(id).every((input) => done.has(input))) { emit(id); again = true; } } };
    if (rule === 'early') ready();
    for (const id of block.fixed) { emit(id); if (rule === 'early') ready(); }
    mine.forEach(emit);
    return { block, phis: phisOf(graph, block.id), lines };
  });
  return { graph, blocks };
}

/** The most values that are needed later at the same time; constants are part of the instructions. */
export function snPressure({ graph, blocks }: SnCode): number {
  const { nodes } = graph;
  const counts = (id: number) => nodes.get(id)!.op !== 'const';
  const byId = new Map(blocks.map((item) => [item.block.id, item]));
  const into = new Map<number, Set<number>>(blocks.map((item) => [item.block.id, new Set()]));
  let most = 0;
  for (let again = true; again;) {
    again = false;
    most = 0;
    for (const { block, phis, lines } of [...blocks].reverse()) {
      const live = new Set<number>();
      for (const next of snNext(block)) {
        const own = new Set(byId.get(next)!.phis);
        into.get(next)!.forEach((id) => { if (!own.has(id)) live.add(id); });
        const index = byId.get(next)!.block.from.indexOf(block.id);
        own.forEach((phi) => { const id = nodes.get(phi)!.inputs[index]; if (counts(id)) live.add(id); });
      }
      const { end } = block;
      if (end.kind !== 'goto') { const id = end.kind === 'if' ? end.condition : end.value; if (counts(id)) live.add(id); }
      most = Math.max(most, live.size);
      for (const id of [...lines].reverse()) {
        live.delete(id);
        nodes.get(id)!.inputs.filter(counts).forEach((input) => live.add(input));
        most = Math.max(most, live.size);
      }
      phis.forEach((id) => live.add(id));
      most = Math.max(most, live.size);
      const before = into.get(block.id)!;
      if (live.size !== before.size || [...live].some((id) => !before.has(id))) { into.set(block.id, live); again = true; }
    }
  }
  return most;
}

/* --------------------------------------------------------------- execution */

export type SnVersionId = 'written' | 'early' | 'late' | 'middle' | 'careless';
export const SN_VERSIONS: { id: SnVersionId; get name(): string }[] = [
  { id: 'written', get name() { return T('照源程序的位置'); } },
  { id: 'early', get name() { return T('尽早计算'); } },
  { id: 'late', get name() { return T('尽晚计算'); } },
  { id: 'middle', get name() { return T('尽晚，但不进循环'); } },
  { id: 'careless', get name() { return T('不看内存边和控制边'); } },
];
export interface SnRun {
  id: SnVersionId;
  code: SnCode;
  places: Map<number, SnPlace>;
  /** One entry per call: what it printed and returned. */
  results: { call: string; output: number[]; value?: number }[];
  /** What the fields hold in the end. */
  fields: { name: string; value: number }[];
  error?: string;
  limited: boolean;
  operations: number;
  loads: number;
  pressure: number;
}
class SnStop extends Error { constructor(message: string, readonly limited: boolean) { super(message); } }

export function snRun(program: SnProgram, id: SnVersionId, code: SnCode, places: Map<number, SnPlace>): SnRun {
  const { nodes } = code.graph;
  const byId = new Map(code.blocks.map((item) => [item.block.id, item]));
  const memory = new Map(program.fields.map(({ name, value }) => [name, value]));
  const params = [...nodes.values()].filter((node) => node.op === 'param').sort((a, b) => a.id - b.id);
  const run: SnRun = { id, code, places, results: [], fields: [], limited: false, operations: 0, loads: 0, pressure: snPressure(code) };
  let [steps, prints] = [0, 0];
  const call = ({ args, text }: SnProgram['calls'][number]) => {
    const values = new Map<number, number>(params.map((node, index) => [node.id, args[index]]));
    const read = (item: number) => {
      const node = nodes.get(item)!;
      const value = node.op === 'const' ? node.value : values.get(item);
      if (value === undefined) throw new Error(`v${item} is used before it is computed`);
      return value;
    };
    const result: SnRun['results'][number] = { call: text, output: [] };
    run.results.push(result);
    let came = -1;
    for (let at = byId.get(code.graph.blocks[0].id)!; ;) {
      const { block, phis, lines } = at;
      const index = block.from.indexOf(came);
      const next = phis.map((phi) => [phi, read(nodes.get(phi)!.inputs[index])]);
      next.forEach(([phi, value]) => values.set(phi, value));
      for (const item of lines) {
        const node = nodes.get(item)!;
        if (++steps > SN_LIMITS.steps) throw new SnStop(T('执行超过 {#0} 步，已停止。', SN_LIMITS.steps), true);
        if (node.op === 'store') memory.set(node.field!, read(node.inputs[0]));
        else if (node.op === 'load') { run.loads++; values.set(item, memory.get(node.field!)!); }
        else if (node.op === 'print') {
          if (++prints > SN_LIMITS.prints) throw new SnStop(T('输出超过 {#0} 个数，已停止。', SN_LIMITS.prints), true);
          result.output.push(read(node.inputs[0]));
        } else {
          run.operations++;
          const [a, b] = node.inputs.map(read);
          const value = node.op === 'neg' ? -a | 0 : snArithmetic(node.op, a, b);
          if (value === undefined) throw new SnStop(T('除数是 0，程序停止。'), false);
          values.set(item, value);
        }
      }
      if (++steps > SN_LIMITS.steps) throw new SnStop(T('执行超过 {#0} 步，已停止。', SN_LIMITS.steps), true);
      came = block.id;
      const { end } = block;
      if (end.kind === 'return') { result.value = read(end.value); return; }
      at = byId.get(end.kind === 'goto' ? end.to : read(end.condition) ? end.yes : end.no)!;
    }
  };
  try {
    program.calls.forEach(call);
  } catch (error) {
    if (!(error instanceof SnStop)) throw error;
    run.error = error.message;
    run.limited = error.limited;
  }
  run.fields = [...memory].map(([name, value]) => ({ name, value }));
  return run;
}

/* ---------------------------------------------------------------- analysis */

/** How much the replay goes through one at a time; the tables always show everything. */
export const SN_SHOWN = { statements: 12, changes: 12, places: 10 };
export type SnVerdict = 'same' | 'different' | 'limited';
export type SnFrame = { message: string; graph: SnGraph; spans: SnSpan[]; marked: number[] } & (
  /** Shows the nodes before `until` and the ends of these blocks. */
  | { kind: 'build'; until: number; ends: number[] }
  | { kind: 'float' }
  | { kind: 'change'; change: SnChange }
  | { kind: 'clean' }
  | { kind: 'place'; place: SnPlace; places: Map<number, SnPlace> }
  | { kind: 'code'; places: Map<number, SnPlace> }
  | { kind: 'complete' }
);
export interface SnAnalysis {
  source: string;
  program: SnProgram;
  raw: SnGraph;
  built: SnBuilt[];
  changes: SnChange[];
  /** The graph that is put back into blocks. */
  graph: SnGraph;
  runs: SnRun[];
  /** The immediate dominator of every block. */
  above: Map<number, number>;
  frames: SnFrame[];
}
export type SnResult = { ok: true; analysis: SnAnalysis } | { ok: false; issue: Diagnostic };

/** What one call prints and returns. */
export const snOutput = ({ call, output, value }: SnRun['results'][number]) =>
  T('{#0}：{#1}', call, [...output.map((item) => `print ${item}`), ...(value === undefined ? [] : [`${value}`])].join(T('、')) || '—');
export function snVerdict(analysis: { runs: SnRun[] }, run: SnRun): SnVerdict {
  const [right] = analysis.runs;
  if (run.limited || right.limited) return 'limited';
  const seen = ({ results, fields, error }: SnRun) => JSON.stringify([results, fields, error]);
  return seen(run) === seen(right) ? 'same' : 'different';
}
const names = (graph: SnGraph, ids: number[]) => ids.map((id) => snName(graph, id)).join(T('、'));
export const snBlockName = (id: number) => T('块 {#0}', id + 1);
const blockNames = (ids: number[]) => ids.map(snBlockName).join(T('、'));
/** The nodes worth drawing: states of memory only where a read still needs them, constants inside their users. */
export function snVisible(graph: SnGraph): SnNode[] {
  const states = new Set<number>();
  const look = (id: number) => {
    if (states.has(id)) return;
    states.add(id);
    const node = graph.nodes.get(id)!;
    if (node.op === 'memory') node.inputs.forEach(look);
  };
  for (const node of graph.nodes.values()) if (node.op === 'load') look(node.memory!);
  return [...graph.nodes.values()].filter((node) => node.op !== 'const' && (node.op !== 'memory' || states.has(node.id))).sort((a, b) => a.id - b.id);
}

function builtMessage(graph: SnGraph, { what, from, to, gives }: SnBuilt, first: boolean): string {
  const made = [...graph.nodes.values()].filter((node) => node.id >= from && node.id < to && node.op !== 'const' && node.op !== 'memory');
  const [fixed, floating] = [made.filter((node) => node.fixed), made.filter(snFloats)];
  const phis = made.filter((node) => node.op === 'phi');
  const parts = [what === 'if' ? T('if 的条件。If 节点接在控制流上，条件只是它的一个输入。')
    : what === 'loop' ? T('循环的开头。循环里要改的变量，在这里各得到一个 φ：第一个输入来自循环前面，第二个来自上一轮。')
      : what === 'return' ? T('Return 节点接在控制流上，要返回的值是它的输入。')
        : what === 'print' ? T('输出的先后顺序不能变，所以 print 是固定节点。')
          : what === 'store' ? T('写内存是固定节点，留在控制流里。')
            : T('赋值本身不产生节点，只是记下 {#0} 现在是 {#1}。', gives!.name, snName(graph, gives!.node))];
  if (phis.length) parts.push(T('φ：{#0}。', names(graph, phis.map((node) => node.id))));
  if (floating.length) parts.push(T('新的浮动节点：{#0}。', names(graph, floating.map((node) => node.id))));
  if (first) parts.push(T('浮动节点只记住自己的输入，不属于哪个块。'));
  if (fixed.length) parts.push(T('新的固定节点：{#0}。', names(graph, fixed.map((node) => node.id))));
  if (fixed.some((node) => node.op === '/' || node.op === '%')) parts.push(T('除数可能是 0，除法不能随便挪，也要固定。'));
  return sentences(parts);
}
const ruleText = (rule: SnRule): string => {
  switch (rule) {
    case 'constant': return T('常量折叠：两边都知道了，直接算出来。');
    case 'nothing': return T('加 0、乘 1、除以 1、移 0 位都等于没做。');
    case 'zero': return T('结果总是 0，不用算。');
    case 'negate': return T('化简负号。');
    case 'order': return T('把常数统一放到右边，后面的规则只要认一种写法。');
    case 'shift': return T('强度削减：乘以 2 的幂改成左移。');
    case 'gather': return T('把两个常数合成一个。');
    case 'phi': return T('φ 的输入都是同一个值，不需要 φ。');
    case 'forward': return T('它的内存边指向刚写这个字段的节点，读到的就是写进去的值，不用读了。');
    case 'number': return T('全局值编号：已经有一个节点做同样的运算，输入也相同，合成一个。');
  }
};
function changeMessage({ rule, node, before, after, instead }: SnChange): string {
  return sentences([ruleText(rule), instead === undefined ? T('v{#0}：{#1} 改成 {#2}。', node, before, after) : T('v{#0}（{#1}）的使用者改用 {#2}。', node, before, after)]);
}
function placeMessage(graph: SnGraph, { node, early, late, place, uses, held }: SnPlace): string {
  const target = graph.nodes.get(node)!;
  const parts = [T('{#0}（{#1}）放在哪里？', snName(graph, node), snText(graph, target))];
  parts.push(early === graph.blocks[0].id && !target.inputs.some((id) => graph.nodes.get(id)!.op !== 'const') ? T('它不等任何运算，最早可以放在{#0}。', snBlockName(early)) : T('输入在{#0} 已经齐了，这是最早的位置。', snBlockName(early)));
  parts.push(T('用到它的是{#0}。', blockNames(uses)));
  parts.push(held ? T('再往下，{#0} 就可能被改写，所以最晚只能放在{#1}。', target.field!, snBlockName(late)) : T('能照顾到所有使用者的最晚位置是{#0}。', snBlockName(late)));
  const depth = (id: number) => graph.blocks.find((block) => block.id === id)!.depth;
  if (early === late) parts.push(T('两个位置相同，没有选择。'));
  else if (place !== late) parts.push(depth(place) ? T('那里在更深的循环里，往上退到{#0}，少算几遍。', snBlockName(place)) : T('那里在循环里，往上退到循环外面的{#0}，只算一次。', snBlockName(place)));
  else parts.push(depth(late) > depth(early) ? T('它不能再往外退，就放在这里。') : depth(late) < depth(early) ? T('最晚的位置在循环外面，就放在这里。') : T('往上退不会少几层循环，就用最晚的位置，走不到那里就不用算。'));
  return sentences(parts);
}
function finalMessage(analysis: SnAnalysis): string {
  const [written, early, late, middle, careless] = analysis.runs;
  if (written.limited) return sentences([written.error!, T('没有执行完，下面的次数不能比较。')]);
  const parts = [written.error ? T('正确的执行会在这里停下：{#0}', written.error) : T('调用了 {#0} 次，正确的结果在下面。', written.results.length)];
  parts.push(T('运算的次数：照源程序的位置 {#0}，尽早 {#1}，尽晚 {#2}，尽晚但不进循环 {#3}。', written.operations, early.operations, late.operations, middle.operations));
  if (middle.loads < written.loads) parts.push(T('读内存从 {#0} 次减到 {#1} 次。', written.loads, middle.loads));
  if (snVerdict(analysis, careless) === 'different') parts.push(careless.error && careless.error !== written.error ? T('不看内存边和控制边时，程序做了不该做的事：{#0}', careless.error) : T('不看内存边和控制边，结果就错了。'));
  return sentences(parts);
}

export function analyzeSeaNodes(source: string): SnResult {
  try {
    const program = parseSeaNodes(source);
    const { graph: raw, built } = snBuild(program);
    const { graph: floated, loads, divisions } = snFloat(raw);
    const { graph, changes, dead } = snCanonicalize(floated);
    const version = (id: SnVersionId, of: SnGraph, rule: SnRuleOfPlace, checked = true) => {
      const places = snSchedule(of, rule, checked);
      return snRun(program, id, snCode(of, places, rule, checked), places);
    };
    const runs = [
      snRun(program, 'written', snAsWritten(raw), new Map()),
      version('early', graph, 'early'), version('late', graph, 'late'), version('middle', graph, 'middle'),
      version('careless', snCanonicalize(snCareless(raw)).graph, 'middle', false),
    ];
    const analysis: SnAnalysis = { source, program, raw, built, changes, graph, runs, above: snDominators(graph.blocks), frames: [] };
    const { places } = runs[3];
    const none = { spans: [], marked: [] };
    // Users first, as the scheduler goes; a node whose place needs no thinking is left to the table.
    const order = [...places.values()].filter((item) => item.early !== item.late).slice(0, SN_SHOWN.places);
    const left = built.length - SN_SHOWN.statements;
    const firstFloating = built.find(({ from, to }) => [...raw.nodes.values()].some((node) => node.id >= from && node.id < to && snFloats(node)));
    analysis.frames = [
      ...built.slice(0, SN_SHOWN.statements).map((item, index): SnFrame => ({ kind: 'build', until: item.to, ends: built.slice(0, index + 1).flatMap((done) => (done.ends === undefined ? [] : [done.ends])), graph: raw, spans: [item.span], marked: [...raw.nodes.values()].filter((node) => node.id >= item.from && node.id < item.to).map((node) => node.id), message: builtMessage(raw, item, item === firstFloating) })),
      ...(left > 0 ? [{ kind: 'build' as const, until: raw.nodes.size, ends: raw.blocks.map((block) => block.id), graph: raw, ...none, message: T('后面还有 {#0} 句，照同样的办法建完。', left) }] : []),
      ...(loads.length + divisions.length ? [{ kind: 'float' as const, graph: floated, spans: [], marked: [...loads, ...divisions], message: sentences([
        ...(loads.length ? [T('让读内存也浮动起来：{#0}。它们不再接在控制流上，只留一条内存边，指向最后写这个字段的节点。', names(floated, loads))] : []),
        ...(divisions.length ? [T('除数是不为 0 的常数，除法不会出错，也可以浮动：{#0}。', names(floated, divisions))] : []),
      ]) }] : []),
      ...changes.slice(0, SN_SHOWN.changes).map((change): SnFrame => ({ kind: 'change', change, graph: change.graph, spans: [], marked: [change.instead ?? change.node], message: changeMessage(change) })),
      { kind: 'clean', graph, ...none, message: sentences([
        ...(changes.length > SN_SHOWN.changes ? [T('后面还有 {#0} 处化简，不一一列出。', changes.length - SN_SHOWN.changes)] : changes.length ? [] : [T('这张图已经是规范的样子，没有要改的。')]),
        dead.length ? T('没有使用者的节点直接丢掉：{#0}。', dead.map((id) => `v${id}`).join(T('、'))) : T('每个节点都有使用者，不用丢掉什么。'),
        T('要放进块里的浮动节点：{#0} 个。', places.size),
      ]) },
      ...order.map((place): SnFrame => ({ kind: 'place', place, places, graph, spans: [], marked: [place.node], message: placeMessage(graph, place) })),
      { kind: 'code', places, graph, ...none, message: sentences([
        T('每个浮动节点都有了自己的块，图又变回一块一块的代码。'),
        T('其中有选择余地的：{#0} 个。', [...places.values()].filter((item) => item.early !== item.late).length),
      ]) },
      { kind: 'complete', graph, ...none, message: finalMessage(analysis) },
    ];
    return { ok: true, analysis };
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return { ok: false, issue: error.diagnostic };
  }
}
