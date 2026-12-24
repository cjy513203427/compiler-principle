import type { LvClassInfo, LvMethodInfo } from './levellang';

// The one intermediate representation of lab 74. It is a tree in the style of Maple IR: statements hold expressions, and at
// the high level statements also hold statements. A level is not another data structure, only a set of allowed opcodes.

export type LvPrim = 'i32' | 'u1' | 'ref' | 'ptr' | 'void';
export interface LvVar { name: string; prim: LvPrim; param?: boolean }
export type LvArithmeticOp = 'add' | 'sub' | 'mul' | 'div' | 'rem';
export type LvCompareOp = 'eq' | 'ne' | 'lt' | 'le' | 'gt' | 'ge';
/** Expressions compute and read; they never change anything. */
export type LvExpr = { prim: LvPrim } & (
  | { op: 'constval'; value: number; /** The address of a class's table. */ table?: LvClassInfo }
  | { op: 'dread'; variable: LvVar }
  | { op: 'neg' | 'lnot' | 'cvt'; args: [LvExpr] }
  | { op: LvArithmeticOp | 'cand' | 'cior'; args: [LvExpr, LvExpr] }
  | { op: LvCompareOp; args: [LvExpr, LvExpr] }
  | { op: 'array'; args: [LvExpr, LvExpr]; check: boolean }
  | { op: 'length'; args: [LvExpr]; check: boolean }
  | { op: 'field'; args: [LvExpr]; owner: LvClassInfo; name: string }
  | { op: 'iread'; args: [LvExpr]; offset: number; /** Nothing ever writes here again: a length, a table. */ stable?: boolean }
);
export type LvAssert = 'assertnonnull' | 'assertbounds' | 'assertnonzero' | 'assertsize';
export type LvNode = { line: number; /** The bytecode instruction it was made from. */ from?: number } & (
  | { op: 'dassign'; variable: LvVar; args: [LvExpr] }
  | { op: 'arrayassign'; prim: LvPrim; args: [LvExpr, LvExpr, LvExpr]; check: boolean }
  | { op: 'fieldassign'; prim: LvPrim; args: [LvExpr, LvExpr]; owner: LvClassInfo; name: string }
  | { op: 'iassign'; prim: LvPrim; args: [LvExpr, LvExpr]; offset: number }
  | { op: 'call'; method: LvMethodInfo; args: LvExpr[]; result?: LvVar; /** The null check that a direct call to an object's method keeps. */ check?: boolean }
  | { op: 'virtualcall'; method: LvMethodInfo; site: LvClassInfo; slot: number; args: LvExpr[]; result?: LvVar }
  | { op: 'icall'; args: LvExpr[]; result?: LvVar }
  | { op: 'print'; prim: LvPrim; args: [LvExpr] }
  | { op: 'newobject'; cls: LvClassInfo; args: []; result: LvVar }
  | { op: 'newarray'; prim: LvPrim; of: string; args: [LvExpr]; result: LvVar }
  | { op: 'gcmalloc'; args: [LvExpr]; result: LvVar }
  | { op: LvAssert; args: LvExpr[] }
  | { op: 'if'; args: [LvExpr]; then: LvNode[]; otherwise: LvNode[] }
  | { op: 'while' | 'dowhile'; args: [LvExpr]; body: LvNode[] }
  | { op: 'doloop'; variable: LvVar; step: number; /** The first value and the condition to go on. */ args: [LvExpr, LvExpr]; body: LvNode[] }
  | { op: 'brtrue' | 'brfalse'; args: [LvExpr]; label: string }
  | { op: 'goto' | 'label'; args: []; label: string }
  | { op: 'return'; args: [] | [LvExpr] }
);
export interface LvFunction { method: LvMethodInfo; params: LvVar[]; body: LvNode[] }
export type LvOp = LvNode['op'] | LvExpr['op'] | 'regassign' | 'regread';

/** The four levels; each one allows less than the one before. */
export const LV_LEVELS = ['high', 'flow', 'memory', 'flat'] as const;
export type LvLevel = (typeof LV_LEVELS)[number];

const STRUCTURED: LvOp[] = ['if', 'doloop', 'while', 'dowhile', 'cand', 'cior'];
const OBJECTS: LvOp[] = ['array', 'arrayassign', 'length', 'field', 'fieldassign', 'virtualcall', 'newobject', 'newarray'];
const PLAIN: LvOp[] = ['brtrue', 'brfalse', 'goto', 'label', 'return', 'call', 'print', 'constval', 'neg', 'lnot', 'add', 'sub', 'mul', 'div', 'rem', 'eq', 'ne', 'lt', 'le', 'gt', 'ge'];
const NAMED: LvOp[] = ['dassign', 'dread'];
const MACHINE: LvOp[] = ['iread', 'iassign', 'icall', 'gcmalloc', 'cvt', 'assertnonnull', 'assertbounds', 'assertnonzero', 'assertsize'];
const REGISTERS: LvOp[] = ['regassign', 'regread'];
/** Everything, in the order the page lists it. */
export const LV_GROUPS = { structured: STRUCTURED, objects: OBJECTS, named: NAMED, plain: PLAIN, machine: MACHINE, registers: REGISTERS } as const;
export type LvGroup = keyof typeof LV_GROUPS;
export const LV_ALLOWED: Record<LvLevel, readonly LvGroup[]> = {
  high: ['structured', 'objects', 'named', 'plain', 'machine', 'registers'],
  flow: ['objects', 'named', 'plain', 'machine', 'registers'],
  memory: ['named', 'plain', 'machine', 'registers'],
  flat: ['plain', 'machine', 'registers'],
};
export const allowedOps = (level: LvLevel): LvOp[] => LV_ALLOWED[level].flatMap((group) => LV_GROUPS[group]);

export const isLeaf = (expr: LvExpr) => expr.op === 'constval' || expr.op === 'dread';
export const argsOf = (item: LvExpr | LvNode): LvExpr[] => ('args' in item ? item.args : []);
export const blocksOf = (node: LvNode): LvNode[][] => (node.op === 'if' ? [node.then, node.otherwise] : 'body' in node ? [node.body] : []);
export function walk(body: LvNode[], visit: (node: LvNode) => void) {
  for (const node of body) { visit(node); for (const block of blocksOf(node)) walk(block, visit); }
}
export function walkExpr(expr: LvExpr, visit: (expr: LvExpr) => void) {
  visit(expr);
  for (const arg of argsOf(expr)) walkExpr(arg, visit);
}
/** A copy in which every expression went through `change`, from the leaves up. */
export function mapExpr(expr: LvExpr, change: (expr: LvExpr) => LvExpr): LvExpr {
  return change('args' in expr ? ({ ...expr, args: expr.args.map((arg) => mapExpr(arg, change)) } as LvExpr) : expr);
}
export const withArgs = <N extends LvNode>(node: N, args: LvExpr[]): N => ({ ...node, args });
export const resultOf = (node: LvNode): LvVar | undefined => (node.op === 'dassign' || node.op === 'doloop' ? node.variable : 'result' in node ? node.result : undefined);

/** The name an opcode has at this level: at the lowest one every variable is a pseudo register. */
export function opAt(op: LvNode['op'] | LvExpr['op'], level: LvLevel): LvOp {
  return level !== 'flat' ? op : op === 'dread' ? 'regread' : op === 'dassign' ? 'regassign' : op;
}

export interface LvMeasure { statements: number; nodes: number; depth: number; ops: Map<LvOp, number> }
/** Counts statements, nodes and the longest way from the function down to a leaf. */
export function measure(body: LvNode[], level: LvLevel): LvMeasure {
  const total: LvMeasure = { statements: 0, nodes: 0, depth: 0, ops: new Map() };
  const count = (op: LvNode['op'] | LvExpr['op'], depth: number) => {
    const name = opAt(op, level);
    total.nodes++;
    total.depth = Math.max(total.depth, depth);
    total.ops.set(name, (total.ops.get(name) ?? 0) + 1);
  };
  const expr = (item: LvExpr, depth: number) => { count(item.op, depth); for (const arg of argsOf(item)) expr(arg, depth + 1); };
  const list = (nodes: LvNode[], depth: number) => {
    for (const node of nodes) {
      total.statements++;
      count(node.op, depth);
      for (const arg of argsOf(node)) expr(arg, depth + 1);
      for (const block of blocksOf(node)) list(block, depth + 1);
    }
  };
  list(body, 1);
  return total;
}
/** The opcodes a body uses although its level does not allow them; at the lowest level also trees that are too deep. */
export function violations(body: LvNode[], level: LvLevel): string[] {
  const allowed = new Set(allowedOps(level));
  const found = new Set<string>();
  for (const op of measure(body, level).ops.keys()) if (!allowed.has(op)) found.add(op);
  if (level === 'flat') walk(body, (node) => {
    const deep = argsOf(node).some((arg) => !isLeaf(arg) && (node.op !== 'dassign' || argsOf(arg).some((leaf) => !isLeaf(leaf))));
    if (deep) found.add(`${node.op} …`);
  });
  return [...found];
}

/* ---------- text */

/** Maple writes a character that is no letter or digit as an underscore and its code: `;` becomes `_3B`. */
export const mangle = (text: string) => text.replace(/[^A-Za-z0-9]/g, (mark) => `_${mark.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
const COMPARES = new Set<string>(['eq', 'ne', 'lt', 'le', 'gt', 'ge']);
export const isCompare = (op: string): op is LvCompareOp => COMPARES.has(op);

/** Maple calls the receiver `_this`. */
export const variableText = ({ name }: LvVar) => (name === 'this' ? '%_this' : `%${name}`);
export function exprText(expr: LvExpr, level: LvLevel): string {
  const inside = (list: LvExpr[]) => list.map((arg) => exprText(arg, level)).join(', ');
  switch (expr.op) {
    case 'constval': return expr.table ? `addrof ptr $vtab_${expr.table.name}` : `constval ${expr.prim} ${expr.value}`;
    case 'dread': return `${opAt('dread', level)} ${expr.prim} ${variableText(expr.variable)}`;
    case 'array': return `array ${Number(expr.check)} ${expr.prim} (${inside(expr.args)})`;
    case 'length': return `length ${Number(expr.check)} ${expr.prim} (${inside(expr.args)})`;
    case 'field': return `field ${expr.prim} ${expr.owner.name}.${expr.name} (${inside(expr.args)})`;
    case 'iread': return `iread ${expr.prim} ${expr.offset} (${inside(expr.args)})`;
    default: return isCompare(expr.op) ? `${expr.op} ${expr.prim} ${expr.args[0].prim} (${inside(expr.args)})` : `${expr.op} ${expr.prim} (${inside(expr.args)})`;
  }
}
export const functionName = (method: LvMethodInfo) => `&${method.owner.name}.${method.name}`;
/** One line of text for a statement; `open` is the part before its block. */
export function nodeText(node: LvNode, level: LvLevel): string {
  const list = node.args.map((arg) => `(${exprText(arg, level)})`).join(' ');
  const args = `(${node.args.map((arg) => exprText(arg, level)).join(', ')})`;
  const result = 'result' in node && node.result ? ` { ${opAt('dassign', level)} ${variableText(node.result)} }` : '';
  switch (node.op) {
    case 'dassign': return level === 'flat' ? `regassign ${node.variable.prim} ${variableText(node.variable)} ${list}` : `dassign ${variableText(node.variable)} 0 ${list}`;
    case 'arrayassign': return `arrayassign ${Number(node.check)} ${node.prim} ${args}`;
    case 'fieldassign': return `fieldassign ${node.prim} ${node.owner.name}.${node.name} ${args}`;
    case 'iassign': return `iassign ${node.prim} ${node.offset} ${args}`;
    case 'call': return `call${result ? 'assigned' : ''} ${functionName(node.method)} ${args}${result}`;
    case 'virtualcall': return `virtualcall${result ? 'assigned' : ''} ${functionName(node.method)} ${args}${result}`;
    case 'icall': return `icall${result ? 'assigned' : ''} ${args}${result}`;
    case 'print': return `call &print ${args}`;
    case 'newobject': return `newobject ${node.cls.name}${result}`;
    case 'newarray': return `newarray ${node.of} ${args}${result}`;
    case 'gcmalloc': return `gcmalloc ${args}${result}`;
    case 'if': case 'while': return `${node.op} ${list} {`;
    case 'dowhile': return 'dowhile {';
    case 'doloop': return `doloop ${variableText(node.variable)} (${exprText(node.args[0], level)}, ${exprText(node.args[1], level)}, ${node.step}) {`;
    case 'brtrue': case 'brfalse': return `${node.op} @${node.label} ${list}`;
    case 'goto': return `goto @${node.label}`;
    case 'label': return `@${node.label}`;
    case 'return': return `return ${list || '()'}`;
    default: return `${node.op} ${args}`;
  }
}
export interface LvLine { text: string; line: number; from?: number; node?: LvNode; indent: number }
export function bodyLines(body: LvNode[], level: LvLevel, indent = 1): LvLine[] {
  return body.flatMap((node): LvLine[] => {
    const at = { line: node.line, from: node.from, node, indent: node.op === 'label' ? indent - 1 : indent };
    const head: LvLine = { ...at, text: nodeText(node, level) };
    if (node.op === 'if') return [head, ...bodyLines(node.then, level, indent + 1), ...(node.otherwise.length ? [{ ...at, text: '} else {' }, ...bodyLines(node.otherwise, level, indent + 1)] : []), { ...at, text: '}' }];
    if (node.op === 'dowhile') return [head, ...bodyLines(node.body, level, indent + 1), { ...at, text: `} (${exprText(node.args[0], level)})` }];
    if ('body' in node) return [head, ...bodyLines(node.body, level, indent + 1), { ...at, text: '}' }];
    return [head];
  });
}
