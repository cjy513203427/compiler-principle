import { sentences, T } from '../i18n';
import { CompileError } from './model';
import {
  MACHINES, MEMORY_COST, INSTRUCTIONS, REQUIRED, Fault, baseCosts, carelessRule, fullRules, instructionText, machineName, readBy, renamed, simpleRules, step, writtenBy,
  type Cpu, type Emitter, type Instruction, type MachineId, type Operand, type Reg, type Rule, type RuleDraft,
} from './burs-machines';
import { buildTrees, interpretTrees, parseTrees, treeText, type ReferenceRun, type Settings, type StatementTree, type TreeNode, type TreeOp, type TreeProgram } from './treelang';

// Lab 48: choosing instructions by covering expression trees. Four versions use the same two machine
// descriptions: one instruction per node, maximal munch (the largest tile first), dynamic programming
// (the cheapest way to every nonterminal, bottom up, then a walk down from the root), and dynamic
// programming with the rule that protects variables left out. A fourth way of labeling looks every node
// up in a table of states that is complete before any program is seen, which is what BURS adds. The
// selected instructions run on two small machines that know nothing about trees.

export type BuVersion = 'single' | 'munch' | 'best' | 'careless';
export const BU_VERSIONS: BuVersion[] = ['single', 'munch', 'best', 'careless'];
export const BU_CORRECT: BuVersion[] = ['single', 'munch', 'best'];
const INFINITE = 1e9;

/* ---------------------------------------------------------------- grammars */

export interface Grammar {
  machine: MachineId;
  rules: Rule[];
  nonterminals: string[];
  byOp: Partial<Record<TreeOp, Rule[]>>;
  chains: Rule[];
  /** Cost of each rule, by rule id. */
  cost: number[];
  memory: number;
  /** Whether + and × may be matched with their operands swapped. */
  swaps: boolean;
}

function grammarOf(machine: MachineId, drafts: RuleDraft[], settings: Settings, swaps = true): Grammar {
  const rules = drafts.filter((rule) => !rule.ops.some((op) => settings.without.includes(op))).map((rule, id): Rule => ({ ...rule, id }));
  const memory = settings.cost.memory ?? MEMORY_COST;
  const byOp: Grammar['byOp'] = {};
  for (const rule of rules) if (rule.op) (byOp[rule.op] ??= []).push(rule);
  return {
    machine, rules, byOp, memory, swaps,
    chains: rules.filter((rule) => !rule.op),
    nonterminals: [...new Set(rules.map((rule) => rule.lhs))],
    cost: rules.map((rule) => rule.ops.reduce((sum, op) => sum + costOf(machine, settings, op), 0) + rule.accesses * memory),
  };
}
export const costOf = (machine: MachineId, settings: Settings, op: string) => settings.cost[op] ?? baseCosts[machine][op] ?? 0;
const commutative = (op: TreeOp) => op === 'ADD' || op === 'MUL';

/* ------------------------------------------------------ dynamic programming */

/** The cheapest way to turn one node into each nonterminal. */
export interface Entry {
  cost: number;
  rule: Rule;
  /** Operands of + or × were taken in the other order. */
  swapped: boolean;
}
export type Label = Record<string, Entry>;
interface Counter {
  tries: number;
}

/** What a node can become, from what its children can become. `cost` alone decides, so a table can do it too. */
function combine(grammar: Grammar, op: TreeOp, children: Record<string, { cost: number }>[], fits: (rule: Rule) => boolean, counter: Counter): Label {
  const label: Label = {};
  const offer = (rule: Rule, cost: number, swapped: boolean) => {
    if (cost < (label[rule.lhs]?.cost ?? INFINITE)) label[rule.lhs] = { cost, rule, swapped };
  };
  for (const rule of grammar.byOp[op] ?? []) {
    for (const swapped of commutative(op) && grammar.swaps && rule.args[0] !== rule.args[1] ? [false, true] : [false]) {
      counter.tries++;
      if (!fits(rule)) continue;
      let cost = grammar.cost[rule.id];
      rule.args.forEach((need, index) => (cost += children[swapped ? 1 - index : index][need]?.cost ?? INFINITE));
      if (cost < INFINITE) offer(rule, cost, swapped);
    }
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const rule of grammar.chains) {
      const from = label[rule.args[0]];
      counter.tries++;
      if (!from) continue;
      const before = label[rule.lhs]?.cost ?? INFINITE;
      offer(rule, from.cost + grammar.cost[rule.id], false);
      if (label[rule.lhs].cost < before) changed = true;
    }
  }
  return label;
}

/** First pass: children before parents, so every node is visited once. */
export function labelTree(grammar: Grammar, tree: StatementTree, counter: Counter = { tries: 0 }): Label[] {
  const labels: Label[] = [];
  for (const node of tree.nodes)
    labels[node.id] = combine(grammar, node.op, node.children.map((child) => labels[child.id]), (rule) => !rule.fits || rule.fits(node.value!), counter);
  return labels;
}

/* -------------------------------------------------------------- derivation */

/** One applied rule; `args` follow the rule's order, not the tree's. */
export interface Derivation {
  node: TreeNode;
  rule: Rule;
  args: Derivation[];
}

/** Second pass: from the root down, each rule says what its operands must become. */
export function reduceTree(choose: (node: TreeNode, nonterminal: string) => { rule: Rule; swapped: boolean }, node: TreeNode, goal = 'stmt'): Derivation {
  const { rule, swapped } = choose(node, goal);
  const args = rule.op
    ? rule.args.map((need, index) => reduceTree(choose, node.children[swapped ? 1 - index : index], need))
    : [reduceTree(choose, node, rule.args[0])];
  return { node, rule, args };
}

/** A tile: one rule that emits instructions, with everything that is written inside them. */
interface Tile {
  derivation: Derivation;
  covered: number;
  cost: number;
  /** Places where another instruction has to deliver a fresh register first. */
  holes: { parent: Derivation; index: number; node: TreeNode }[];
}

/** Every tile that turns `node` into `goal`. A register made by another instruction is a hole. */
function tilesAt(grammar: Grammar, node: TreeNode, goal: string): Tile[] {
  const tiles: Tile[] = [];
  for (const rule of grammar.rules) {
    if (rule.lhs !== goal || (rule.op && (rule.op !== node.op || (rule.fits && !rule.fits(node.value!))))) continue;
    for (const swapped of rule.op && commutative(rule.op) && grammar.swaps && rule.args[0] !== rule.args[1] ? [false, true] : [false]) {
      let partial: Tile[] = [{ derivation: { node, rule, args: [] }, covered: rule.op ? 1 : 0, cost: grammar.cost[rule.id], holes: [] }];
      rule.args.forEach((need, index) => {
        const child = rule.op ? node.children[swapped ? 1 - index : index] : node;
        const options: (Tile | undefined)[] = need === 'tmp' ? [undefined] : tilesAt(grammar, child, need);
        partial = partial.flatMap((tile) =>
          options.map((option): Tile => {
            const derivation = { ...tile.derivation, args: [...tile.derivation.args] };
            // Holes of the rule itself point at the copy made here.
            const own = tile.holes.map((hole) => (hole.parent === tile.derivation ? { ...hole, parent: derivation } : hole));
            if (!option) return { derivation, covered: tile.covered, cost: tile.cost, holes: [...own, { parent: derivation, index, node: child }] };
            derivation.args[index] = option.derivation;
            return { derivation, covered: tile.covered + option.covered, cost: tile.cost + option.cost, holes: [...own, ...option.holes] };
          }),
        );
      });
      tiles.push(...partial);
    }
  }
  return tiles;
}

export interface MunchStep {
  node: number;
  rule: Rule;
  covered: number;
  cost: number;
}
/** Maximal munch: take the tile that covers the most nodes, then do the same in every hole. */
export function munchTree(grammar: Grammar, root: TreeNode): { derivation: Derivation; steps: MunchStep[] } {
  const steps: MunchStep[] = [];
  const cover = (node: TreeNode, goal: string): Derivation => {
    const [best] = tilesAt(grammar, node, goal)
      .filter((tile) => tile.covered > 0)
      .sort((a, b) => b.covered - a.covered || a.cost - b.cost || a.derivation.rule.id - b.derivation.rule.id);
    steps.push({ node: node.id, rule: best.derivation.rule, covered: best.covered, cost: best.cost });
    for (const hole of best.holes) hole.parent.args[hole.index] = cover(hole.node, 'tmp');
    return best.derivation;
  };
  return { derivation: cover(root, 'stmt'), steps };
}

/** Cost of the cheapest cover, by trying every tile in every hole instead of labeling. Only for the tests. */
export function cheapestByTrying(grammar: Grammar, root: TreeNode): number {
  const known = new Map<TreeNode, number>();
  const cheapest = (node: TreeNode, goal: string): number => {
    let best = known.get(node) ?? INFINITE;
    if (known.has(node)) return best;
    // A tile that covers nothing only copies a register, so it never helps.
    for (const tile of tilesAt(grammar, node, goal)) if (tile.covered) best = Math.min(best, tile.holes.reduce((sum, hole) => sum + cheapest(hole.node, 'tmp'), tile.cost));
    known.set(node, best);
    return best;
  };
  return cheapest(root, 'stmt');
}

/* ------------------------------------------------------------------ tables */

interface State {
  id: number;
  label: Label;
}
/** The labeling automaton of one machine, complete before any tree is seen. */
export interface StateTable {
  states: number;
  entries: number;
  /** One lookup per node. Returns the states of all nodes. */
  label(tree: StatementTree): State[];
}

const OPERATORS: TreeOp[] = ['ADD', 'SUB', 'MUL', 'LOAD', 'STORE', 'SET', 'PRINT'];
/** One constant of every kind the rules can tell apart. */
function kindsOfConstants(grammar: Grammar): { key: (value: number) => string; samples: number[] } {
  const tests = (grammar.byOp.CONST ?? []).filter((rule) => rule.fits);
  const key = (value: number) => tests.map((rule) => (rule.fits!(value) ? '1' : '0')).join('');
  const samples = new Map<string, number>();
  const offer = (value: number) => {
    if (!samples.has(key(value))) samples.set(key(value), value);
  };
  for (let value = -300; value <= 300; value++) offer(value);
  for (const value of [1000, 5000, 70_000, -1000]) offer(value);
  for (let power = 0; power < 32; power++) for (const near of [-1, 0, 1]) for (const sign of [1, -1]) offer((sign * 2 ** power + near) | 0);
  return { key, samples: [...samples.values()] };
}

function buildTable(grammar: Grammar): StateTable {
  const counter = { tries: 0 };
  const states: State[] = [];
  const known = new Map<string, State>();
  const stateOf = (label: Label): State => {
    // Only differences matter, so the cheapest entry becomes 0; otherwise there would be no end of states.
    const least = Math.min(...Object.values(label).map((entry) => entry.cost), INFINITE);
    const normal: Label = Object.fromEntries(Object.entries(label).map(([name, entry]) => [name, { ...entry, cost: entry.cost - least }]));
    const key = grammar.nonterminals.map((name) => (normal[name] ? `${normal[name].cost}.${normal[name].rule.id}${normal[name].swapped ? 's' : ''}` : '')).join('|');
    let state = known.get(key);
    if (!state) known.set(key, (state = { id: states.push({ id: states.length, label: normal }) - 1, label: normal }));
    return states[state.id];
  };
  // An operator only looks at some nonterminals of each child, so many states count as one.
  const needed = (op: TreeOp, side: number) => {
    const rules = grammar.byOp[op] ?? [];
    const names = rules.flatMap((rule) => (commutative(op) ? rule.args : [rule.args[side]])).filter((name): name is string => !!name);
    return [...new Set(names)];
  };
  const sides = new Map(OPERATORS.map((op) => [op, (grammar.byOp[op]?.[0]?.args.length === 2 ? [0, 1] : [0]).map((side) => needed(op, side))]));
  const view = (op: TreeOp, side: number, state: State) => sides.get(op)![side].map((name) => state.label[name]?.cost ?? '').join(',');

  const constants = kindsOfConstants(grammar);
  const leaves = new Map<string, State>();
  leaves.set('VAR', stateOf(combine(grammar, 'VAR', [], () => true, counter)));
  leaves.set('ADDR', stateOf(combine(grammar, 'ADDR', [], () => true, counter)));
  for (const value of constants.samples) leaves.set(constants.key(value), stateOf(combine(grammar, 'CONST', [], (rule) => !rule.fits || rule.fits(value), counter)));

  const table = new Map<string, State>();
  const views = new Map(OPERATORS.map((op) => [op, sides.get(op)!.map(() => new Map<string, State>())]));
  for (let seen = 0; seen < states.length; seen++) {
    const state = states[seen];
    for (const op of OPERATORS) {
      const maps = views.get(op)!;
      maps.forEach((map, side) => {
        const key = view(op, side, state);
        // Nothing an operator could use: no tree looks like this.
        if (map.has(key) || /^,*$/.test(key)) return;
        map.set(key, state);
        const fill = (children: State[]) =>
          table.set(`${op}:${children.map((child, at) => view(op, at, child)).join(';')}`, stateOf(combine(grammar, op, children.map((child) => child.label), () => true, counter)));
        if (maps.length === 1) fill([state]);
        else for (const other of [...maps[1 - side].values()]) fill(side ? [other, state] : [state, other]);
      });
    }
  }
  return {
    states: states.length,
    entries: table.size + leaves.size,
    label(tree) {
      const found: State[] = [];
      for (const node of tree.nodes) {
        const state = node.children.length
          ? table.get(`${node.op}:${node.children.map((child, side) => view(node.op, side, found[child.id])).join(';')}`)
          : leaves.get(node.op === 'CONST' ? constants.key(node.value!) : node.op);
        if (!state) throw new Error(`no state for ${treeText(node)}`);
        found[node.id] = state;
      }
      return found;
    },
  };
}
const tables = new Map<string, StateTable>();
function tableFor(grammar: Grammar, settings: Settings): StateTable {
  const key = JSON.stringify([grammar.machine, [...settings.without].sort(), Object.entries(settings.cost).sort(([a], [b]) => (a < b ? -1 : 1))]);
  let table = tables.get(key);
  if (!table) {
    if (tables.size > 40) tables.clear();
    tables.set(key, (table = buildTable(grammar)));
  }
  return table;
}

/* ---------------------------------------------------------------- emission */

export interface Emitted extends Instruction {
  /** Number of the tile, from 1; 0 for print, which is not a machine instruction here. */
  tile: number;
  cost: number;
  text: string;
}
export interface StatementCode {
  line: number;
  derivation: Derivation;
  instructions: Emitted[];
  /** Tile number of every tree node; 0 for the root of an assignment to a variable and of print. */
  tiles: number[];
  cost: number;
  /** Register of every variable after this statement. */
  bound: Record<string, string>;
}
/** An instruction that overwrote the register of a variable whose value is still needed. */
export interface Spoiled {
  line: number;
  variable: string;
  text: string;
}
export interface Compiled {
  statements: StatementCode[];
  spoiled?: Spoiled;
}

function emitProgram(grammar: Grammar, settings: Settings, program: TreeProgram, trees: StatementTree[], derivations: Derivation[]): Compiled {
  const bound: Record<string, string> = {};
  let spoiled: Spoiled | undefined;
  const statements = derivations.map((derivation, index): StatementCode => {
    const tree = trees[index];
    const instructions: Emitted[] = [];
    const tiles: number[] = tree.nodes.map(() => 0);
    let temps = 0;
    let tileCount = 0;
    const make = (op: string, args: Operand[], tile: number) => {
      const instruction = { op, args };
      const accesses = op === 'lea' ? 0 : args.filter((operand) => operand.kind === 'mem').length;
      instructions.push({ ...instruction, tile, cost: costOf(grammar.machine, settings, op) + accesses * grammar.memory, text: '' });
    };
    const temp = (): Reg => {
      let name: string;
      do name = `t${++temps}`;
      while (program.variables.includes(name));
      return { kind: 'reg', name };
    };
    // What one instruction covers, and the variables it reads.
    interface Owner {
      nodes: number[];
      variables: string[];
    }
    const visit = (step: Derivation, owner: Owner): Operand | undefined => {
      const own: Owner = step.rule.ops.length ? { nodes: [], variables: [] } : owner;
      if (step.rule.op) own.nodes.push(step.node.id);
      if (step.node.op === 'VAR' && step.rule.op) own.variables.push(step.node.name!);
      const operands = step.args.map((arg) => visit(arg, own) as Operand);
      const tile = step.rule.ops.length ? ++tileCount : 0;
      const emitter: Emitter = { temp, variable: (name) => ({ kind: 'reg', name: bound[name] }), emit: (op, ...args) => make(op, args, tile) };
      // Fresh registers still have their own names here, so a match means that a variable was overwritten.
      for (const variable of tile ? own.variables : []) {
        const early = instructions.find((instruction) => writtenBy(instruction) === bound[variable]);
        if (early && !lost) lost = { instruction: early, variable };
      }
      const result = step.rule.build(operands, step.node, emitter);
      if (tile) for (const id of own.nodes) tiles[id] = tile;
      return result;
    };
    let lost: { instruction: Emitted; variable: string } | undefined;
    const result = visit(derivation, { nodes: [], variables: [] });

    const before = { ...bound };
    const { root } = tree;
    if (root.op === 'SET') {
      const from = (result as Reg).name;
      bound[root.name!] = Object.values(before).includes(from) ? from : nameFor(root.name!, from, before[root.name!], instructions);
      if (bound[root.name!] !== from) instructions.forEach((instruction, at) => (instructions[at] = { ...instruction, ...renamed(instruction, from, bound[root.name!]) }));
    }
    if (lost && !spoiled) spoiled = { line: tree.line, variable: lost.variable, text: instructionText(grammar.machine, lost.instruction) };
    for (const instruction of instructions) {
      instruction.text = instructionText(grammar.machine, instruction);
      const written = writtenBy(instruction);
      const variable = Object.keys(before).find((name) => before[name] === written && !(root.op === 'SET' && root.name === name));
      if (variable && !spoiled) spoiled = { line: tree.line, variable, text: instruction.text };
    }
    return { line: tree.line, derivation, instructions, tiles, cost: instructions.reduce((sum, instruction) => sum + instruction.cost, 0), bound: { ...bound } };
  });
  return { statements, spoiled };
}

/** `x` again if nobody still needs the old one, otherwise x', x'' and so on: registers are unlimited here. */
function nameFor(variable: string, from: string, old: string | undefined, instructions: Emitted[]): string {
  const first = instructions.findIndex((instruction) => writtenBy(instruction) === from);
  for (let candidate = variable; ; candidate += "'") {
    const read = (at: number) => readBy(instructions[at]).includes(candidate);
    const busy = candidate === old && (instructions.some((_, at) => at > first && read(at)) || (instructions[first].op === 'mov' && read(first)));
    if (!busy) return candidate;
  }
}

/* --------------------------------------------------------------- execution */

export interface MachineRun {
  output: number[];
  variables: Record<string, number>;
  arrays: Record<string, number[]>;
  instructions: number;
  cost: number;
  reads: number;
  writes: number;
  /** The wrong version may compute an address outside every array. */
  fault?: { line: number; text: string };
}

function execute(program: TreeProgram, machine: MachineId, compiled: Compiled, done: number): MachineRun {
  const symbols: Record<string, number> = {};
  const memory = new Map<number, number>();
  program.arrays.forEach((array, index) => {
    symbols[array.name] = 0x20000 + index * 0x1000;
    array.values.forEach((value, at) => memory.set(symbols[array.name] + at * 4, value | 0));
  });
  const cpu: Cpu = { registers: new Map(), memory, symbols, output: [], reads: 0, writes: 0 };
  const run: MachineRun = { output: cpu.output, variables: {}, arrays: {}, instructions: 0, cost: 0, reads: 0, writes: 0 };
  let bound: Record<string, string> = {};
  for (const statement of compiled.statements.slice(0, done)) {
    for (const instruction of statement.instructions) {
      try {
        step(machine, cpu, instruction);
      } catch (error) {
        if (!(error instanceof Fault)) throw error;
        run.fault = { line: statement.line, text: instruction.text };
        break;
      }
      if (instruction.tile) run.instructions++;
      run.cost += instruction.cost;
    }
    if (run.fault) break;
    bound = statement.bound;
  }
  for (const name of Object.keys(bound)) run.variables[name] = cpu.registers.get(bound[name]) ?? 0;
  for (const array of program.arrays) run.arrays[array.name] = array.values.map((_, at) => memory.get(symbols[array.name] + at * 4)!);
  return { ...run, reads: cpu.reads, writes: cpu.writes };
}

export type Verdict = 'same' | 'lucky' | 'different';
function verdictOf(reference: ReferenceRun, run: MachineRun): Verdict {
  if (run.fault || run.output.join() !== reference.output.join()) return 'different';
  const same = Object.keys(reference.variables).every((name) => run.variables[name] === reference.variables[name])
    && Object.keys(reference.arrays).every((name) => run.arrays[name].join() === reference.arrays[name].join());
  return same ? 'same' : 'lucky';
}

/* ---------------------------------------------------------------- analysis */

export interface MachineAnalysis {
  machine: MachineId;
  grammar: Grammar;
  labels: Label[][];
  munch: MunchStep[][];
  compiled: Record<BuVersion, Compiled>;
  runs: Record<BuVersion, MachineRun>;
  verdicts: Record<BuVersion, Verdict>;
  /** Costs compared by the dynamic program, against one table lookup per node. */
  tries: number;
  table: { states: number; entries: number; perNode: number[][] };
}
export type BuFrame = { message: string } & (
  | { kind: 'trees' }
  | { kind: 'rules' }
  | { kind: 'version'; machine: MachineId; version: BuVersion }
  | { kind: 'label'; node: number }
  | { kind: 'states' }
  | { kind: 'compare' }
);
export interface BursAnalysis {
  program: TreeProgram;
  trees: StatementTree[];
  reference: ReferenceRun;
  machines: Record<MachineId, MachineAnalysis>;
  /** The tree and the machine the replay follows: where the largest tile costs most, or the largest tree. */
  focus: { machine: MachineId; statement: number };
  nodes: number;
  frames: BuFrame[];
}

function analyzeMachine(machine: MachineId, program: TreeProgram, trees: StatementTree[], reference: ReferenceRun): MachineAnalysis {
  const { settings } = program;
  const grammar = grammarOf(machine, fullRules[machine], settings);
  const single = grammarOf(machine, simpleRules[machine], settings, false);
  const careless = grammarOf(machine, [carelessRule, ...fullRules[machine]], settings);
  const counter = { tries: 0 };
  const labels = trees.map((tree) => labelTree(grammar, tree, counter));
  const table = tableFor(grammar, settings);
  const found = trees.map((tree) => table.label(tree));
  const munched = trees.map((tree) => munchTree(grammar, tree.root));
  const dynamic = (own: Grammar, own_: Label[][]) => trees.map((tree, index) => reduceTree((node, goal) => own_[index][node.id][goal], tree.root)).map((derivation) => ({ derivation, own }));
  const derivations: Record<BuVersion, Derivation[]> = {
    single: dynamic(single, trees.map((tree) => labelTree(single, tree))).map(({ derivation }) => derivation),
    munch: munched.map(({ derivation }) => derivation),
    best: trees.map((tree, index) => reduceTree((node, goal) => found[index][node.id].label[goal], tree.root)),
    careless: dynamic(careless, trees.map((tree) => labelTree(careless, tree))).map(({ derivation }) => derivation),
  };
  const each = <R>(make: (version: BuVersion) => R) => Object.fromEntries(BU_VERSIONS.map((version) => [version, make(version)])) as Record<BuVersion, R>;
  const compiled = each((version) => emitProgram(grammar, settings, program, trees, derivations[version]));
  const runs = each((version) => execute(program, machine, compiled[version], reference.done));
  return {
    machine, grammar, labels, munch: munched.map(({ steps }) => steps), compiled, runs, verdicts: each((version) => verdictOf(reference, runs[version])), tries: counter.tries,
    table: { states: table.states, entries: table.entries, perNode: found.map((states) => states.map((state) => state.id)) },
  };
}

export function analyzeBursProgram(source: string): BursAnalysis {
  const program = parseTrees(source, INSTRUCTIONS, REQUIRED);
  const trees = buildTrees(program);
  const reference = interpretTrees(program);
  const machines = Object.fromEntries(MACHINES.map((machine) => [machine, analyzeMachine(machine, program, trees, reference)])) as Record<MachineId, MachineAnalysis>;
  const gap = (machine: MachineId, statement: number) => machines[machine].compiled.munch.statements[statement].cost - machines[machine].compiled.best.statements[statement].cost;
  let focus: BursAnalysis['focus'] = { machine: 'x86', statement: 0 };
  for (const machine of MACHINES)
    trees.forEach((tree, statement) => {
      const better = gap(machine, statement) - gap(focus.machine, focus.statement);
      if (better > 0 || (better === 0 && tree.nodes.length > trees[focus.statement].nodes.length)) focus = { machine, statement };
    });
  const analysis = { program, trees, reference, machines, focus, nodes: trees.reduce((sum, tree) => sum + tree.nodes.length, 0) };
  return { ...analysis, frames: framesOf(analysis) };
}

/** One rule tried at a node: its own cost, the costs of its operands, and whether it was kept. */
export interface Candidate {
  rule: Rule;
  own: number;
  parts: { need: string; cost: number }[];
  total: number;
  kept: boolean;
}
export function candidatesAt({ grammar, labels }: MachineAnalysis, statement: number, node: TreeNode): Candidate[] {
  const label = labels[statement];
  const found: Candidate[] = [];
  const offer = (rule: Rule, operands: (Label | undefined)[], swapped: boolean) => {
    const parts = rule.args.map((need, index) => ({ need, cost: operands[index]?.[need]?.cost ?? INFINITE }));
    const own = grammar.cost[rule.id];
    const total = parts.reduce((sum, part) => sum + part.cost, own);
    const best = label[node.id][rule.lhs];
    if (total < INFINITE) found.push({ rule, own, parts, total, kept: best.rule === rule && best.swapped === swapped });
  };
  for (const rule of grammar.byOp[node.op] ?? []) {
    if (rule.fits && !rule.fits(node.value!)) continue;
    const children = node.children.map((child) => label[child.id]);
    offer(rule, children, false);
    if (commutative(node.op) && rule.args[0] !== rule.args[1]) offer(rule, [...children].reverse(), true);
  }
  for (const rule of grammar.chains) offer(rule, [label[node.id]], false);
  // A rule that only renames a result is worth showing when it won.
  return found.filter((candidate) => candidate.rule.op || candidate.kept);
}

/* ------------------------------------------------------------------- texts */

export const versionName = (version: BuVersion): string =>
  ({ single: T('一个节点一条指令'), munch: T('最大吞进'), best: T('动态规划'), careless: T('忘了保护变量（故意写错）') })[version];
export const verdictText = (verdict: Verdict): string =>
  ({ same: T('一致'), lucky: T('输出碰巧一样，变量已经错了'), different: T('不一致') })[verdict];
export const ruleText = (rule: Rule) => `${rule.lhs} ← ${rule.shape}`;
/** What each nonterminal means, for the table of rules. */
export const nonterminalText = (name: string): string =>
  ({
    stmt: T('整条语句'),
    reg: T('任意一个寄存器，只许读'),
    tmp: T('刚算出来的寄存器，可以改写'),
    src: T('第二个操作数：寄存器、常数或内存'),
    op2: T('第二个操作数：寄存器、小常数，或先左移的寄存器'),
    val: T('寄存器或常数'),
    mem: T('方括号里的地址'),
    part: T('地址里用寄存器的部分'),
    idx: T('乘过 2、4、8 的寄存器'),
    disp: T('地址里固定不变的部分'),
    sym: T('数组的地址'),
    prod: T('mla、mls 里的两个因数'),
  })[name] ?? T('符合条件的常数');

const listText = (values: number[]) => values.join(', ') || T('无');
export function stopText(analysis: Pick<BursAnalysis, 'reference' | 'program'>): string {
  const { error } = analysis.reference;
  if (!error) return T('正常结束');
  return T('第 {#0} 行的下标 {#1} 越界：{#2} 只有 {#3} 个元素。C 里这属于未定义行为，本页停在这条语句之前', error.line, error.index, error.array, error.length);
}

function framesOf(analysis: Omit<BursAnalysis, 'frames'>): BuFrame[] {
  const { program, trees, reference, machines, focus, nodes } = analysis;
  const own = machines[focus.machine];
  const tree = trees[focus.statement];
  const labels = own.labels[focus.statement];
  const code = (version: BuVersion, machine = focus.machine) => machines[machine].compiled[version].statements[focus.statement];
  const count = (version: BuVersion, machine = focus.machine) => code(version, machine).instructions.filter((instruction) => instruction.tile).length;
  const text = treeText(tree.root);
  const machine = machineName[focus.machine];
  const frames: BuFrame[] = [];

  frames.push({
    kind: 'trees',
    message: sentences([
      T('每条语句先变成一棵树，一共 {#0} 棵、{#1} 个节点。a[i] 写成“a 的地址加 i × 4，再去读内存”，因为一个 int 占 4 个字节。', trees.length, nodes),
      T('后面跟着第 {#0} 行的「{#1}」走，用 {#2} 的指令。', tree.line, text, machine),
    ]),
  });
  frames.push({
    kind: 'rules',
    message: sentences([
      T('机器用一张规则表来描述。每条规则说：什么样的一小块树，能变成什么，代价是多少。'),
      T('x86 有 {#0} 条，ARM 有 {#1} 条；后面的算法只认表，换机器不用改。', machines.x86.grammar.rules.length, machines.arm.grammar.rules.length),
      program.settings.without.length ? T('这段程序去掉了 {#0}，用到它的规则不在表里。', program.settings.without.join(', ')) : '',
    ]),
  });
  frames.push({
    kind: 'version', machine: focus.machine, version: 'single',
    message: T('最省事的做法：常数、地址、加减乘、读写内存，各用各的指令。「{#0}」要 {#1} 条指令，代价 {#2}。', text, count('single'), code('single').cost),
  });
  const steps = own.munch[focus.statement].filter((item) => item.rule.ops.length);
  frames.push({
    kind: 'version', machine: focus.machine, version: 'munch',
    message: sentences([
      T('最大吞进从树根开始，每次挑盖住节点最多的指令，再去盖剩下的。'),
      steps.length ? T('第一条挑的是 {#0}，一次盖住 {#1} 个节点。', steps[0].rule.ops.join(' + '), steps[0].covered) : '',
      T('一共 {#0} 条指令，代价 {#1}。', count('munch'), code('munch').cost),
      T('它只看谁大，不算剩下的部分要花多少。'),
    ]),
  });
  for (const node of tree.nodes) {
    const label = labels[node.id];
    const goal = label.tmp ? 'tmp' : label.stmt ? 'stmt' : undefined;
    frames.push({
      kind: 'label', node: node.id,
      message: sentences([
        T('动态规划从叶子往上走，第 {#0} / {#1} 个节点：「{#2}」。', node.id + 1, tree.nodes.length, treeText(node)),
        node.children.length ? T('它下面的节点都已经算好了，只要把规则的代价加上孩子的代价，留下最小的。') : T('它是叶子，直接查规则。'),
        goal && label[goal].cost > 0 ? T('变成 {#0} 最少要 {#1}，用的规则是 {#2}。', goal, label[goal].cost, ruleText(label[goal].rule)) : '',
      ]),
    });
  }
  const gain = code('munch').cost - code('best').cost;
  frames.push({
    kind: 'version', machine: focus.machine, version: 'best',
    message: sentences([
      T('每个节点的最小代价都有了，再从树根往下走一遍，照着记下的规则写出指令。'),
      T('一共 {#0} 条指令，代价 {#1}。', count('best'), code('best').cost),
      gain > 0 ? T('比最大吞进省 {#0}。', gain) : T('这棵树上，最大吞进已经一样省。'),
    ]),
  });
  frames.push({
    kind: 'states',
    message: sentences([
      T('动态规划要在编译每段程序时比较代价：{#0} 个节点，试了 {#1} 次规则。', nodes, own.tries),
      T('节点的所有结果合起来叫一个状态，代价只记差多少，状态就只有 {#0} 个。', own.table.states),
      T('编译器做好的时候就能把表填满，共 {#0} 格；以后每个节点只查一次表。', own.table.entries),
    ]),
  });
  const other = MACHINES.find((id) => id !== focus.machine)!;
  frames.push({
    kind: 'version', machine: other, version: 'best',
    message: sentences([
      T('换成 {#0}：树没有变，算法没有变，只换了规则表。', machineName[other]),
      T('同一条语句，{#0} 用 {#1} 条指令，代价 {#2}；{#3} 用 {#4} 条，代价 {#5}。', machineName[other], count('best', other), code('best', other).cost, machine, count('best'), code('best').cost),
    ]),
  });
  const wrong = MACHINES.find((id) => machines[id].verdicts.careless === 'different') ?? MACHINES.find((id) => machines[id].verdicts.careless === 'lucky') ?? focus.machine;
  const broken = machines[wrong].compiled.careless.spoiled;
  const saved = machines[wrong].runs.best.cost - machines[wrong].runs.careless.cost;
  const ruined = trees.find((item) => item.line === broken?.line);
  // The result of the statement is left in the register the last instruction wrote.
  const shared = ruined?.root.op === 'SET' && ruined.root.name !== broken!.variable
    && machines[wrong].compiled.careless.statements[ruined.statement].instructions.at(-1)?.text === broken!.text;
  frames.push({
    kind: 'version', machine: wrong, version: 'careless',
    message: sentences([
      T('故意漏掉一件事：把变量自己的寄存器也当成可以改写的。'),
      saved > 0 ? T('省掉了 mov，整段程序的代价比动态规划还少 {#0}，看起来更省。', saved) : T('整段程序的代价和动态规划一样，光看代价看不出毛病。'),
      broken && machines[wrong].verdicts.careless !== 'same'
        ? T('第 {#0} 行的 {#1} 改掉了变量 {#2}。', broken.line, broken.text, broken.variable)
        : T('这段程序里没有暴露出来：被改掉的变量后来没有再用，或者根本没有变量被改。'),
      shared && machines[wrong].verdicts.careless !== 'same' ? T('{#0} 的值也就留在 {#1} 的寄存器里，两个变量成了同一个。', ruined!.root.name!, broken!.variable) : '',
      machines[wrong].verdicts.careless === 'different' ? T('输出变成 {#0}，应该是 {#1}。', listText(machines[wrong].runs.careless.output), listText(reference.output)) : '',
    ]),
  });
  const total = (id: MachineId, version: BuVersion) => machines[id].runs[version].cost;
  frames.push({
    kind: 'compare',
    message: sentences([
      ...MACHINES.map((id) => T('{#0} 上，整段程序的代价是 {#1}（一个节点一条指令）、{#2}（最大吞进）、{#3}（动态规划）。', machineName[id], total(id, 'single'), total(id, 'munch'), total(id, 'best'))),
      reference.error ? T('第 {#0} 行的下标越界，后面的语句都没有执行。', reference.error.line) : '',
    ]),
  });
  return frames;
}

export function analyzeBurs(source: string) {
  try {
    return { ok: true as const, analysis: analyzeBursProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
