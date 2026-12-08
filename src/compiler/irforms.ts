import { T } from '../i18n';
import { buildCFG } from './cfg';
import { countStats, defaultCodegenSettings, generateCode, type CodegenRun } from './codegen';
import { instructionText, operandText } from './ir';
import { compareVmExecutions } from './outssa';
import { execute, type Execution } from './vm';
import type { Analysis, Bytecode, Expr, Instruction, Operand, Program, Stmt, Value } from './model';

/** How much of the program the replay walks through one item at a time; the tables always show everything. */
export const IRFORMS_LIMITS = { statements: 16, dagBlocks: 10, dagSteps: 90 };
const COMMUTATIVE = new Set(['+', '*', '==', '!=']);
const OPCODES: Record<string, Bytecode['op']> = {
  '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '<': 'LT', '<=': 'LE', '>': 'GT', '>=': 'GE', '==': 'EQ', '!=': 'NE',
};
const isTemp = (name: string) => /^t\d+$/.test(name);

/** A node of a statement's tree, in the shape the parse-tree view draws. */
export interface HirNode { id: number; symbol: string; children: number[]; createdAt: number; text?: string }
export interface LevelStatement {
  nodeId: number;
  kind: Exclude<Stmt['kind'], 'block'>;
  line: number;
  source: string;
  hir: HirNode[];
  /** AST nodes the statement owns: itself and its expression (for if / while, the condition only). */
  hirCount: number;
  tac: number[];
  bytecode: number[];
  machine: number[];
  rpn: string;
  /** Indices into the stack code generated straight from the tree. */
  tree: number[];
}
export interface LevelFacts {
  hir: { nodes: number; structured: number; names: number; depth: number };
  mir: { instructions: number; temps: number; labels: number; jumps: number };
  pcode: { instructions: number; loads: number; stores: number; maxStack: number; executed: number };
  lir?: { instructions: number; registers: number; slots: number; checks: number; frame: number; executed: number };
}
export interface Quadruple { index: number; tac: number; op: string; arg1: string; arg2: string; result: string }
export interface Triple { index: number; tac: number; op: string; arg1: string; arg2: string }
export interface TreeCodeRun {
  code: Bytecode[];
  execution: Execution;
  /** Instructions the VM executed, labels included, as for the code made from three-address code. */
  executed: number;
  outcome: 'same' | 'different' | 'unknown';
}
export interface DagNode {
  id: number;
  kind: 'const' | 'leaf' | 'op';
  /** The constant, the name with ₀ for the value it had on entry, or the operator. */
  text: string;
  children: number[];
  /** Longest path down to a leaf; leaves are 0. */
  level: number;
}
export interface DagStep {
  tac: number;
  text: string;
  node: number;
  created: boolean;
  role: 'compute' | 'copy' | 'print' | 'branch';
  /** Leaves made because a constant or a name first appeared in this block. */
  leaves: number[];
  /** A name that now labels `node`, and the node it labelled before. */
  attach?: { name: string; from?: number };
  /** Names on each node after this step. */
  labels: [number, string[]][];
}
export interface DagBlock {
  block: string;
  start: number;
  end: number;
  nodes: DagNode[];
  steps: DagStep[];
  /** Nodes of the trees, one per statement, that the block's three-address code was flattened from. */
  treeNodes: number;
  treeOps: number;
  dagOps: number;
  /** DAG nodes that stand for more than one node of the trees. */
  merged: { node: number; count: number }[];
}
export type IrFormsFrame =
  | { kind: 'levels'; message: string }
  | { kind: 'statement'; statement: number; message: string }
  | { kind: 'quads'; message: string }
  | { kind: 'triples'; message: string }
  | { kind: 'rpn'; message: string }
  | { kind: 'dag'; block: number; step: number; message: string }
  | { kind: 'dag-summary'; block: number; message: string }
  | { kind: 'complete'; message: string };
export interface IrFormsAnalysis {
  statements: LevelStatement[];
  facts: LevelFacts;
  quads: Quadruple[];
  triples: Triple[];
  treeCode: TreeCodeRun;
  codegen?: CodegenRun;
  dags: DagBlock[];
  /** Blocks with computations that the replay skipped because of the limits. */
  dagSkipped: number;
  frames: IrFormsFrame[];
}

const valueText = (value: Value) => String(value);

function expressionNodes(expr: Expr, into: number[]) {
  into.push(expr.id);
  if (expr.kind === 'binary') { expressionNodes(expr.left, into); expressionNodes(expr.right, into); }
  else if (expr.kind === 'unary') expressionNodes(expr.operand, into);
  return into;
}
function depthOf(expr: Expr): number {
  if (expr.kind === 'binary') return 1 + Math.max(depthOf(expr.left), depthOf(expr.right));
  if (expr.kind === 'unary') return 1 + depthOf(expr.operand);
  return 1;
}
const ownExpression = (stmt: Exclude<Stmt, { kind: 'block' }>): Expr =>
  stmt.kind === 'declare' ? stmt.init : stmt.kind === 'assign' || stmt.kind === 'print' ? stmt.value : stmt.condition;

/** Statements in source order; an if or while comes before the statements in its body. */
function flatten(body: Stmt[], into: Exclude<Stmt, { kind: 'block' }>[] = []) {
  for (const stmt of body) {
    if (stmt.kind === 'block') { flatten(stmt.body, into); continue; }
    into.push(stmt);
    if (stmt.kind === 'if') flatten(stmt.otherwise ? [stmt.then, stmt.otherwise] : [stmt.then], into);
    else if (stmt.kind === 'while') flatten([stmt.body], into);
  }
  return into;
}

function hirTree(stmt: Exclude<Stmt, { kind: 'block' }>): HirNode[] {
  const nodes: HirNode[] = [];
  const add = (symbol: string, leaf: boolean) => {
    const node: HirNode = { id: nodes.length, symbol, children: [], createdAt: 0, ...(leaf ? { text: symbol } : {}) };
    nodes.push(node);
    return node;
  };
  const expr = (node: Expr): number => {
    if (node.kind === 'literal') return add(valueText(node.value), true).id;
    if (node.kind === 'identifier') return add(node.name, true).id;
    const own = add(node.kind === 'unary' ? '-' : node.op, false);
    own.children = node.kind === 'unary' ? [expr(node.operand)] : [expr(node.left), expr(node.right)];
    return own.id;
  };
  const root = add(
    stmt.kind === 'declare' ? `${stmt.dataType} ${stmt.name} =`
      : stmt.kind === 'assign' ? `${stmt.name} =`
      : stmt.kind,
    false,
  );
  root.children = [expr(ownExpression(stmt))];
  if (stmt.kind === 'if') {
    root.children.push(add(T('then { … }'), true).id);
    if (stmt.otherwise) root.children.push(add(T('else { … }'), true).id);
  } else if (stmt.kind === 'while') root.children.push(add(T('循环体 { … }'), true).id);
  return nodes;
}

function rpnOf(expr: Expr, analysis: Analysis): string {
  if (expr.kind === 'literal') return valueText(expr.value);
  if (expr.kind === 'identifier') return analysis.references.get(expr.id)!;
  if (expr.kind === 'unary') return `0 ${rpnOf(expr.operand, analysis)} -`;
  return `${rpnOf(expr.left, analysis)} ${rpnOf(expr.right, analysis)} ${expr.op}`;
}

/** Stack code straight from the tree by a post-order walk: values stay on the stack, so no temporary is named. */
function treeBytecode(body: Stmt[], analysis: Analysis, order: Map<number, number>) {
  const code: Bytecode[] = [];
  const owner: number[] = [];
  let label = 0;
  const unresolved: { index: number; target: string }[] = [];
  const labels = new Map<string, number>();
  let current = -1;
  const emit = (bytecode: Bytecode) => { code.push(bytecode); owner.push(current); };
  const expr = (node: Expr) => {
    if (node.kind === 'literal') emit({ op: 'PUSH', value: node.value });
    else if (node.kind === 'identifier') emit({ op: 'LOAD', name: analysis.references.get(node.id)! });
    else if (node.kind === 'unary') { emit({ op: 'PUSH', value: 0 }); expr(node.operand); emit({ op: 'SUB' }); }
    else { expr(node.left); expr(node.right); emit({ op: OPCODES[node.op] } as Bytecode); }
  };
  const place = (name: string) => { labels.set(name, code.length); emit({ op: 'LABEL', name }); };
  const jump = (op: 'JUMP' | 'BR_FALSE', target: string) => { unresolved.push({ index: code.length, target }); emit({ op, target: -1 }); };
  const statement = (node: Stmt) => {
    if (node.kind === 'block') { node.body.forEach(statement); return; }
    current = order.get(node.id)!;
    if (node.kind === 'if') {
      const otherwise = `L${label++}`;
      const end = node.otherwise ? `L${label++}` : otherwise;
      expr(node.condition);
      jump('BR_FALSE', otherwise);
      statement(node.then);
      current = order.get(node.id)!;
      if (node.otherwise) {
        jump('JUMP', end);
        place(otherwise);
        statement(node.otherwise);
        current = order.get(node.id)!;
      }
      place(end);
    } else if (node.kind === 'while') {
      const test = `L${label++}`, end = `L${label++}`;
      place(test);
      expr(node.condition);
      jump('BR_FALSE', end);
      statement(node.body);
      current = order.get(node.id)!;
      jump('JUMP', test);
      place(end);
    } else if (node.kind === 'print') { expr(node.value); emit({ op: 'PRINT' }); }
    else { expr(node.kind === 'declare' ? node.init : node.value); emit({ op: 'STORE', name: analysis.references.get(node.id)! }); }
  };
  body.forEach(statement);
  for (const fixup of unresolved) (code[fixup.index] as Extract<Bytecode, { target: number }>).target = labels.get(fixup.target)!;
  current = -1;
  emit({ op: 'HALT' });
  return { code, owner };
}

const executedCount = (execution: Execution) => execution.steps.filter((step) => step.pc >= 0).length;

/** Quadruples and triples drop labels: a jump names the number of the row it goes to. */
function tables(ir: Instruction[]) {
  const quads: Quadruple[] = [];
  const triples: Triple[] = [];
  const quadAt = new Map<string, number>();
  const tripleAt = new Map<string, number>();
  const pendingQuads: { row: Quadruple; label: string }[] = [];
  const pendingTriples: { row: Triple; label: string; field: 'arg1' | 'arg2' }[] = [];
  const tempRow = new Map<string, number>();
  const tripleOperand = (operand: Operand) =>
    operand.kind === 'ref' && tempRow.has(operand.name) ? `(${tempRow.get(operand.name)})` : operandText(operand);
  ir.forEach((instruction, tac) => {
    if (instruction.op === 'label') {
      quadAt.set(instruction.name, quads.length);
      tripleAt.set(instruction.name, triples.length);
      return;
    }
    const quad = (op: string, arg1: string, arg2: string, result: string) => {
      const row = { index: quads.length, tac, op, arg1, arg2, result };
      quads.push(row);
      return row;
    };
    const triple = (op: string, arg1: string, arg2: string) => {
      const row = { index: triples.length, tac, op, arg1, arg2 };
      triples.push(row);
      return row;
    };
    if (instruction.op === 'binary') {
      quad(instruction.operator, operandText(instruction.left), operandText(instruction.right), instruction.dest);
      const row = triple(instruction.operator, tripleOperand(instruction.left), tripleOperand(instruction.right));
      if (isTemp(instruction.dest)) tempRow.set(instruction.dest, row.index);
      else triple('=', instruction.dest, `(${row.index})`);
    } else if (instruction.op === 'move') {
      quad('=', operandText(instruction.value), '', instruction.dest);
      triple('=', instruction.dest, tripleOperand(instruction.value));
    } else if (instruction.op === 'print') {
      quad('print', operandText(instruction.value), '', '');
      triple('print', tripleOperand(instruction.value), '');
    } else if (instruction.op === 'jump') {
      pendingQuads.push({ row: quad('goto', '', '', ''), label: instruction.target });
      pendingTriples.push({ row: triple('goto', '', ''), label: instruction.target, field: 'arg1' });
    } else {
      pendingQuads.push({ row: quad('ifFalse', operandText(instruction.condition), '', ''), label: instruction.target });
      pendingTriples.push({ row: triple('ifFalse', tripleOperand(instruction.condition), ''), label: instruction.target, field: 'arg2' });
    }
  });
  for (const { row, label } of pendingQuads) row.result = `(${quadAt.get(label)!})`;
  for (const { row, label, field } of pendingTriples) row[field] = `(${tripleAt.get(label)!})`;
  return { quads, triples };
}

/** Builds the DAG of one basic block the classic way: one node per distinct value, names move from node to node. */
export function buildDag(code: Instruction[], start: number, end: number, block = ''): DagBlock {
  const nodes: DagNode[] = [];
  const byKey = new Map<string, number>();
  const current = new Map<string, number>();
  const steps: DagStep[] = [];
  const make = (key: string, node: Omit<DagNode, 'id'>) => {
    const id = nodes.length;
    nodes.push({ id, ...node });
    byKey.set(key, id);
    return id;
  };
  let leaves: number[] = [];
  const operand = (value: Operand) => {
    if (value.kind === 'ref' && current.has(value.name)) return current.get(value.name)!;
    const key = value.kind === 'constant' ? `#${typeof value.value}:${String(value.value)}` : `@${value.name}`;
    const known = byKey.get(key);
    if (known !== undefined) return known;
    const id = make(key, value.kind === 'constant'
      ? { kind: 'const', text: valueText(value.value), children: [], level: 0 }
      : { kind: 'leaf', text: `${value.name}₀`, children: [], level: 0 });
    leaves.push(id);
    return id;
  };
  const labels = () => {
    const grouped = new Map<number, string[]>();
    for (const [name, node] of current) grouped.set(node, [...(grouped.get(node) ?? []), name]);
    return [...grouped].sort((a, b) => a[0] - b[0]);
  };
  // The trees the block was flattened from: a temporary stands for the subtree that computed it. Each tree node
  // is recorded as the DAG node it became, so a DAG node seen more than once merged several tree nodes.
  const subtree = new Map<string, number[]>();
  const occurrences = new Map<number, number>();
  const treeOf = (value: Operand, node: number) => (value.kind === 'ref' && subtree.has(value.name) ? subtree.get(value.name)! : [node]);
  const root = (tree: number[]) => { for (const node of tree) occurrences.set(node, (occurrences.get(node) ?? 0) + 1); };
  for (let tac = start; tac < end; tac++) {
    const instruction = code[tac];
    leaves = [];
    let node: number, created = false, role: DagStep['role'], attach: DagStep['attach'];
    const name = (dest: string) => {
      attach = { name: dest, from: current.get(dest) };
      current.set(dest, node);
    };
    if (instruction.op === 'binary') {
      const left = operand(instruction.left), right = operand(instruction.right);
      const [a, b] = COMMUTATIVE.has(instruction.operator) && left > right ? [right, left] : [left, right];
      const key = `${instruction.operator}|${a}|${b}`;
      const known = byKey.get(key);
      created = known === undefined;
      node = known ?? make(key, { kind: 'op', text: instruction.operator, children: [left, right],
        level: 1 + Math.max(nodes[left].level, nodes[right].level) });
      role = 'compute';
      const tree = [node, ...treeOf(instruction.left, left), ...treeOf(instruction.right, right)];
      if (isTemp(instruction.dest)) subtree.set(instruction.dest, tree);
      else root(tree);
      name(instruction.dest);
    } else if (instruction.op === 'move') {
      node = operand(instruction.value);
      role = 'copy';
      if (isTemp(instruction.dest)) subtree.set(instruction.dest, treeOf(instruction.value, node));
      else root(treeOf(instruction.value, node));
      name(instruction.dest);
    } else if (instruction.op === 'print' || instruction.op === 'branch') {
      const value = instruction.op === 'print' ? instruction.value : instruction.condition;
      node = operand(value);
      role = instruction.op;
      root(treeOf(value, node));
    } else continue;
    steps.push({ tac, text: instructionText(instruction), node, created, role, leaves, ...(attach ? { attach } : {}), labels: labels() });
  }
  const merged = [...occurrences].filter(([, count]) => count >= 2).map(([node, count]) => ({ node, count })).sort((a, b) => a.node - b.node);
  let treeNodes = 0, treeOps = 0;
  for (const [node, count] of occurrences) { treeNodes += count; if (nodes[node].kind === 'op') treeOps += count; }
  return { block, start, end, nodes, steps, treeNodes, treeOps, dagOps: nodes.filter((node) => node.kind === 'op').length, merged };
}

/** Line and one-line text of a statement; an if or while shows only its condition. */
export function describeStatement(source: string, stmt: Exclude<Stmt, { kind: 'block' }>) {
  const clip = (text: string) => text.replace(/\s+/g, ' ').trim();
  const expr = ownExpression(stmt);
  return {
    line: source.slice(0, stmt.start).split('\n').length,
    source: stmt.kind === 'if' || stmt.kind === 'while'
      ? `${stmt.kind} (${clip(source.slice(expr.start, expr.end))})`
      : clip(source.slice(stmt.start, stmt.end)),
  };
}

/** Statements in flatten order, the statement owning each AST node, and the one owning each instruction. */
export function statementOwners(ast: Program, ir: Instruction[]) {
  const flat = flatten(ast.body);
  const owner = new Map<number, number>();
  flat.forEach((stmt, index) => {
    owner.set(stmt.id, index);
    for (const id of expressionNodes(ownExpression(stmt), [])) owner.set(id, index);
  });
  return { flat, owner, tacOwner: ir.map((instruction) => owner.get(instruction.nodeId)!) };
}

export function analyzeIrForms(source: string, ast: Program, analysis: Analysis, ir: Instruction[], bytecode: Bytecode[], baseline: Execution): IrFormsAnalysis {
  const { flat, owner } = statementOwners(ast, ir);
  const order = new Map(flat.map((stmt, index) => [stmt.id, index]));
  const tree = treeBytecode(ast.body, analysis, order);
  const treeExecution = execute(tree.code);
  const treeCode: TreeCodeRun = { code: tree.code, execution: treeExecution, executed: executedCount(treeExecution),
    outcome: compareVmExecutions(baseline, treeExecution) };
  const codegen = generateCode(ir, defaultCodegenSettings, 'tile', baseline, { record: false });
  const machine = codegen.valid ? codegen.program : [];
  const statements: LevelStatement[] = flat.map((stmt, index) => {
    const tac = ir.map((instruction, at) => (owner.get(instruction.nodeId) === index ? at : -1)).filter((at) => at >= 0);
    const tacSet = new Set(tac);
    const expr = ownExpression(stmt);
    const rpn = rpnOf(expr, analysis);
    return {
      nodeId: stmt.id, kind: stmt.kind, ...describeStatement(source, stmt),
      hir: hirTree(stmt), hirCount: 1 + expressionNodes(expr, []).length,
      tac,
      bytecode: bytecode.map((item, at) => (item.irIndex !== undefined && tacSet.has(item.irIndex) ? at : -1)).filter((at) => at >= 0),
      machine: machine.map((item, at) => (tacSet.has(item.origin) ? at : -1)).filter((at) => at >= 0),
      rpn: stmt.kind === 'declare' || stmt.kind === 'assign' ? `${analysis.references.get(stmt.id)} ${rpn} =`
        : stmt.kind === 'print' ? `${rpn} print` : `${rpn} ifFalse`,
      tree: tree.owner.map((at, position) => (at === index ? position : -1)).filter((at) => at >= 0),
    };
  });

  let astNodes = 0, depth = 0;
  const countStmt = (stmt: Stmt) => {
    astNodes++;
    if (stmt.kind === 'block') stmt.body.forEach(countStmt);
    else {
      const expr = ownExpression(stmt);
      astNodes += expressionNodes(expr, []).length;
      depth = Math.max(depth, depthOf(expr));
      if (stmt.kind === 'if') { countStmt(stmt.then); if (stmt.otherwise) countStmt(stmt.otherwise); }
      else if (stmt.kind === 'while') countStmt(stmt.body);
    }
  };
  ast.body.forEach(countStmt);
  const stats = codegen.valid ? countStats(codegen.program) : undefined;
  const facts: LevelFacts = {
    hir: { nodes: astNodes, structured: flat.filter((stmt) => stmt.kind === 'if' || stmt.kind === 'while').length, names: analysis.symbols.length, depth },
    mir: {
      instructions: ir.filter((instruction) => instruction.op !== 'label').length,
      temps: new Set(ir.flatMap((instruction) => ('dest' in instruction && isTemp(instruction.dest) ? [instruction.dest] : []))).size,
      labels: ir.filter((instruction) => instruction.op === 'label').length,
      jumps: ir.filter((instruction) => instruction.op === 'jump' || instruction.op === 'branch').length,
    },
    pcode: {
      instructions: bytecode.filter((item) => item.op !== 'LABEL').length,
      loads: bytecode.filter((item) => item.op === 'LOAD').length,
      stores: bytecode.filter((item) => item.op === 'STORE').length,
      maxStack: Math.max(0, ...baseline.steps.map((step) => step.stack.length)),
      executed: executedCount(baseline),
    },
    ...(stats ? { lir: {
      instructions: stats.instructions,
      registers: new Set(Object.values(codegen.assignment)).size,
      slots: Object.keys(codegen.slots).length,
      checks: stats.checks,
      frame: stats.frame,
      executed: codegen.execution?.executed ?? 0,
    } } : {}),
  };
  const { quads, triples } = tables(ir);

  const graph = buildCFG(ir);
  const computing = graph.blocks.filter((block) => block.instructions.some((instruction) => instruction.op === 'binary'));
  const dags = computing.slice(0, IRFORMS_LIMITS.dagBlocks).map((block) => buildDag(ir, block.start, block.end, block.id));

  const frames: IrFormsFrame[] = [];
  const lir = facts.lir;
  frames.push({ kind: 'levels', message: lir
    ? T('同一段程序在四个层次上的样子：语法树有 {#0} 个节点，三地址代码 {#1} 条指令，字节码 {#2} 条，x86-64 汇编 {#3} 条。越往下越接近机器，条数通常越多，每条做的事越少。', facts.hir.nodes, facts.mir.instructions, facts.pcode.instructions, lir.instructions)
    : T('同一段程序在三个层次上的样子：语法树有 {#0} 个节点，三地址代码 {#1} 条指令，字节码 {#2} 条。这段程序没能生成 x86-64 汇编：{#3}', facts.hir.nodes, facts.mir.instructions, facts.pcode.instructions, codegen.issues.join(' ')) });
  statements.slice(0, IRFORMS_LIMITS.statements).forEach((stmt, index) => {
    frames.push({ kind: 'statement', statement: index, message: lir
      ? T('第 {#0} 行的 {#1} 在语法树里有 {#2} 个节点，翻译成三地址代码 {#3} 条、字节码 {#4} 条、x86-64 汇编 {#5} 条。', stmt.line, stmt.source, stmt.hirCount, stmt.tac.length, stmt.bytecode.length, stmt.machine.length)
      : T('第 {#0} 行的 {#1} 在语法树里有 {#2} 个节点，翻译成三地址代码 {#3} 条、字节码 {#4} 条。', stmt.line, stmt.source, stmt.hirCount, stmt.tac.length, stmt.bytecode.length) });
  });
  if (statements.length > IRFORMS_LIMITS.statements)
    frames.push({ kind: 'statement', statement: IRFORMS_LIMITS.statements - 1,
      message: T('其余 {#0} 条语句不再逐条回放；上面的四层对照表仍然列出全部内容。', statements.length - IRFORMS_LIMITS.statements) });
  frames.push({ kind: 'quads', message: T('四元式把每条三地址指令写成“运算、输入 1、输入 2、结果”四栏，共 {#0} 行。标签不单独占一行，跳转直接写目标那一行的编号。', quads.length) });
  frames.push({ kind: 'triples', message: facts.mir.temps
    ? T('三元式去掉“结果”一栏，用行号指代那一行算出的值：{#0} 个临时变量的名字都省掉了。代价是行号就是名字，挪动一行，所有指向它的行号都要跟着改。', facts.mir.temps)
    : T('三元式去掉“结果”一栏，用行号指代那一行算出的值。这段程序没有临时变量，所以三元式和四元式一样多。') });
  const sameText = treeCode.outcome === 'same' ? T('输出与报错相同') : treeCode.outcome === 'different' ? T('输出或报错不同') : T('有一方达到执行上限，无法比较');
  frames.push({ kind: 'rpn', message: T('逆波兰式把运算符写在运算数后面，正是后序遍历的顺序。照着它直接从树生成栈式字节码，值留在操作数栈上，不用给中间结果起名字：执行 {#0} 条，经三地址代码生成的执行 {#1} 条；{#2}。', treeCode.executed, facts.pcode.executed, sameText) });
  let budget = IRFORMS_LIMITS.dagSteps;
  dags.forEach((dag, blockIndex) => {
    for (let step = 0; step < dag.steps.length && budget > 0; step++, budget--)
      frames.push({ kind: 'dag', block: blockIndex, step, message: dagMessage(dag, step) });
    frames.push({ kind: 'dag-summary', block: blockIndex, message: dagSummary(dag) });
  });
  const dagSkipped = computing.length - dags.length;
  const dagNodes = dags.reduce((sum, dag) => sum + dag.nodes.length, 0), treeNodes = dags.reduce((sum, dag) => sum + dag.treeNodes, 0);
  frames.push({ kind: 'complete', message: [
    T('小结：树形的 AST 适合检查语义；三地址代码这种线性的 IR 适合做数据流分析和优化；栈式字节码交给虚拟机解释；x86-64 汇编交给 CPU。'),
    treeCode.outcome === 'same' ? T('从树直接生成的字节码与经三地址代码生成的输出一致。') : '',
    dags.length ? T('有运算的 {#0} 个基本块里，树共 {#1} 个节点，DAG 共 {#2} 个。', dags.length, treeNodes, dagNodes) : T('这段程序没有运算，不需要建 DAG。'),
    dagSkipped > 0 ? T('另有 {#0} 个基本块超出回放上限，没有建 DAG。', dagSkipped) : '',
  ].filter(Boolean).reduce((all, part) => T('{#0}{#1}', all, part)) });
  return { statements, facts, quads, triples, treeCode, codegen: codegen.valid ? codegen : undefined, dags, dagSkipped, frames };
}

function dagMessage(dag: DagBlock, index: number) {
  const step = dag.steps[index];
  const node = `n${step.node}`;
  const parts: string[] = [];
  if (step.leaves.length)
    parts.push(T('先给第一次出现的值建叶子：{#0}。', step.leaves.map((leaf) => `n${leaf} = ${dag.nodes[leaf].text}`).join(T('、'))));
  if (step.role === 'compute')
    parts.push(step.created
      ? T('{#0}：DAG 里还没有这个运算，新建节点 {#1}，挂上名字 {#2}。', step.text, node, step.attach!.name)
      : T('{#0}：同一个运算作用在同样的节点上，已经是 {#1}，不新建，只把名字 {#2} 挂上去。', step.text, node, step.attach!.name));
  else if (step.role === 'copy') parts.push(T('{#0}：复制不新建节点，把名字 {#1} 挂到 {#2} 上。', step.text, step.attach!.name, node));
  else if (step.role === 'print') parts.push(T('{#0}：输出 {#1} 的值，不新建节点。', step.text, node));
  else parts.push(T('{#0}：按 {#1} 的值决定跳不跳，不新建节点。', step.text, node));
  if (step.attach?.from !== undefined && step.attach.from !== step.node)
    parts.push(T('{#0} 原来挂在 n{#1} 上，现在挪走；n{#1} 本身不变，用到它的节点也不变，所以图里不会出现环。', step.attach.name, step.attach.from));
  return parts.reduce((all, part) => T('{#0}{#1}', all, part));
}

function dagSummary(dag: DagBlock) {
  const merged = dag.merged.map((item) => T('n{#0}（树里 {#1} 处）', item.node, item.count)).join(T('、'));
  return T('{#0}{#1}',
    T('{#0}：把这个块的语句画成树，共 {#1} 个节点、{#2} 次运算；合并相同的值以后，DAG 有 {#3} 个节点、{#4} 次运算。', dag.block, dag.treeNodes, dag.treeOps, dag.nodes.length, dag.dagOps),
    merged ? T('合并了树里多处的节点：{#0}。', merged) : T('树里没有重复的值，DAG 和树一样大。'));
}
