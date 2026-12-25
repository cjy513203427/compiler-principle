// The two passes of CPython's symbol table (原书第 18 讲, Python/symtable.c). Pure functions only.
import type { PyExpr, PyParam, PyStmt } from './pylang';

export const PY_FLAGS = { global: 1, local: 2, param: 4, nonlocal: 8, use: 16, freeClass: 64 } as const;
export type PyFlag = keyof typeof PY_FLAGS;
export const PY_SCOPES = ['', 'LOCAL', 'GLOBAL_EXPLICIT', 'GLOBAL_IMPLICIT', 'FREE', 'CELL'] as const;
export type PyScope = 1 | 2 | 3 | 4 | 5;
const SHIFT = 11;
const BOUND = PY_FLAGS.local | PY_FLAGS.param;

export interface PyBlock {
  id: number;
  type: 'module' | 'class' | 'function';
  name: string;
  line: number;
  /** Part of the source that belongs to it. */
  start: number;
  end: number;
  parent?: PyBlock;
  children: PyBlock[];
  /** Flags after the first pass, in the order in which the names were met. */
  symbols: Map<string, number>;
  params: string[];
  nested: boolean;
  /** Filled by the second pass. */
  scopes: Map<string, PyScope>;
  final: Map<string, number>;
  /** A method uses super or __class__. */
  classCell: boolean;
  returns?: boolean;
}
/** One mark of the first pass, or a block that opens or closes. */
export type PyMark =
  | { kind: 'open' | 'close'; block: number }
  | { kind: 'flag'; block: number; name: string; flag: PyFlag; before: number; after: number; start: number; end: number; line: number };
export type PyReason = 'global' | 'nonlocal' | 'bound' | 'outer' | 'known' | 'nowhere';
export type PyVerdict =
  | { kind: 'names'; block: number; /** Names bound in functions outside; missing in a module. */ bound?: string[]; rows: { name: string; flags: number; scope: PyScope; reason: PyReason }[] }
  /** After the blocks inside: which names they want from here, and which go on outwards. */
  | { kind: 'cells'; block: number; wanted: string[]; cells: string[]; passed: string[]; final: { name: string; flags: number }[] };
export interface PyScopeError { text: string; line: number; start: number; end: number; phase: 'mark' | 'scope' | 'code' }
export class PyProblem extends Error {
  problem: PyScopeError;
  constructor(problem: PyScopeError) { super(problem.text); this.problem = problem; }
}
export interface PySymbols { blocks: PyBlock[]; of: Map<PyStmt | PyExpr, PyBlock>; marks: PyMark[]; verdicts: PyVerdict[]; problem?: PyScopeError }

/** Names such as __x inside class A are stored as _A__x. */
export function pyMangle(owner: string | undefined, name: string): string {
  if (!owner || !name.startsWith('__') || name.endsWith('__')) return name;
  const stem = owner.replace(/^_+/, '');
  return stem ? `_${stem}${name}` : name;
}
export const pyScopeOf = (flags: number) => ((flags >> SHIFT) & 15) as PyScope | 0;

export function pySymbols(body: PyStmt[], length: number): PySymbols {
  const blocks: PyBlock[] = [];
  const of = new Map<PyStmt | PyExpr, PyBlock>();
  const marks: PyMark[] = [];
  const verdicts: PyVerdict[] = [];
  /** Where a name was declared global or nonlocal: errors of the second pass point there. */
  const declared = new Map<string, { line: number; start: number; end: number }>();
  let current: PyBlock | undefined;
  let owner: string | undefined;

  const open = (type: PyBlock['type'], name: string, line: number, start: number, end: number): PyBlock => {
    const block: PyBlock = { id: blocks.length, type, name, line, start, end, parent: current, children: [], symbols: new Map(), params: [], nested: !!current && (current.nested || current.type === 'function'), scopes: new Map(), final: new Map(), classCell: false };
    current?.children.push(block);
    blocks.push(block);
    marks.push({ kind: 'open', block: block.id });
    current = block;
    return block;
  };
  const close = () => { marks.push({ kind: 'close', block: current!.id }); current = current!.parent; };
  const add = (raw: string, flag: PyFlag, place: { line: number; start: number; end: number }) => {
    const name = pyMangle(owner, raw);
    const before = current!.symbols.get(name) ?? 0;
    if (flag === 'param' && before & PY_FLAGS.param) throw new PyProblem({ text: `duplicate argument '${raw}' in function definition`, line: current!.line, start: place.start, end: place.end, phase: 'mark' });
    const after = before | PY_FLAGS[flag];
    current!.symbols.set(name, after);
    if (flag === 'param') current!.params.push(name);
    if (flag === 'global') blocks[0].symbols.set(name, (blocks[0].symbols.get(name) ?? 0) | PY_FLAGS.global);
    marks.push({ kind: 'flag', block: current!.id, name, flag, before, after, start: place.start, end: place.end, line: place.line });
  };
  const load = (exprs: PyExpr[]) => exprs.forEach((expr) => visit(expr, false));
  const params = (list: PyParam[], line: number) => list.forEach(({ name, start, end }) => add(name, 'param', { line, start, end }));
  function visit(expr: PyExpr, store: boolean) {
    switch (expr.kind) {
      case 'const': return;
      case 'name':
        add(expr.name, store ? 'local' : 'use', expr);
        if (!store && current!.type === 'function' && expr.name === 'super') add('__class__', 'use', expr);
        return;
      case 'binary': load([expr.left, expr.right]); return;
      case 'unary': load([expr.value]); return;
      case 'bool': load(expr.items); return;
      case 'compare': load([expr.left, ...expr.items]); return;
      case 'call': load([expr.callee, ...expr.args]); return;
      case 'attribute': load([expr.value]); return;
      case 'subscript': load([expr.value, expr.index]); return;
      case 'tuple': case 'list': expr.items.forEach((item) => visit(item, store)); return;
      case 'if': load([expr.test, expr.body, expr.other]); return;
      case 'lambda':
        load(expr.defaults);
        of.set(expr, open('function', 'lambda', expr.line, expr.start, expr.end));
        params(expr.params, expr.line);
        load([expr.body]);
        close();
    }
  }
  function statement(stmt: PyStmt) {
    switch (stmt.kind) {
      case 'def':
        add(stmt.name, 'local', stmt);
        load(stmt.defaults);
        of.set(stmt, open('function', stmt.name, stmt.line, stmt.start, stmt.end));
        params(stmt.params, stmt.line);
        stmt.body.forEach(statement);
        close();
        return;
      case 'class': {
        add(stmt.name, 'local', stmt);
        load(stmt.bases);
        of.set(stmt, open('class', stmt.name, stmt.line, stmt.start, stmt.end));
        const outer = owner;
        owner = stmt.name;
        stmt.body.forEach(statement);
        owner = outer;
        close();
        return;
      }
      case 'return': if (stmt.value) load([stmt.value]); return;
      case 'assign': stmt.targets.forEach((target) => visit(target, true)); load([stmt.value]); return;
      case 'augmented': visit(stmt.target, true); load([stmt.value]); return;
      case 'for': visit(stmt.target, true); load([stmt.iter]); [...stmt.body, ...stmt.other].forEach(statement); return;
      case 'while': case 'if': load([stmt.test]); [...stmt.body, ...stmt.other].forEach(statement); return;
      case 'expr': load([stmt.value]); return;
      case 'global': case 'nonlocal':
        for (const name of stmt.names) {
          const flags = current!.symbols.get(pyMangle(owner, name)) ?? 0;
          if (flags & (BOUND | PY_FLAGS.use)) {
            const text = flags & PY_FLAGS.param ? `name '${name}' is parameter and ${stmt.kind}` : flags & PY_FLAGS.use ? `name '${name}' is used prior to ${stmt.kind} declaration` : `name '${name}' is assigned to before ${stmt.kind} declaration`;
            throw new PyProblem({ text, line: stmt.line, start: stmt.start, end: stmt.end, phase: 'mark' });
          }
          add(name, stmt.kind, stmt);
          const key = `${current!.id} ${pyMangle(owner, name)}`;
          if (!declared.has(key)) declared.set(key, stmt);
        }
        return;
      default:
    }
  }

  /** Returns the names that this block and those inside take from further out. */
  function analyze(block: PyBlock, bound: Set<string> | undefined, global: Set<string>): Set<string> {
    const local = new Set<string>();
    const free = new Set<string>();
    const isClass = block.type === 'class';
    // What a class binds is not seen by its methods, so its own names are left out here.
    const inner = { bound: new Set(isClass ? bound : undefined), global: new Set(isClass ? global : undefined) };
    const before = bound && [...bound].sort();
    const rows: { name: string; flags: number; scope: PyScope; reason: PyReason }[] = [];
    for (const [name, flags] of block.symbols) {
      const at = declared.get(`${block.id} ${name}`) ?? { line: block.line, start: block.start, end: block.end };
      const wrong = (text: string) => new PyProblem({ text, line: at.line, start: at.start, end: at.end, phase: 'scope' });
      let [scope, reason]: [PyScope, PyReason] = [3, 'nowhere'];
      if (flags & PY_FLAGS.global) {
        if (flags & PY_FLAGS.nonlocal) throw wrong(`name '${name}' is nonlocal and global`);
        [scope, reason] = [2, 'global'];
        global.add(name);
        bound?.delete(name);
      } else if (flags & PY_FLAGS.nonlocal) {
        if (!bound) throw wrong('nonlocal declaration not allowed at module level');
        if (!bound.has(name)) throw wrong(`no binding for nonlocal '${name}' found`);
        [scope, reason] = [4, 'nonlocal'];
        free.add(name);
      } else if (flags & BOUND) {
        [scope, reason] = [1, 'bound'];
        local.add(name);
        global.delete(name);
      } else if (bound?.has(name)) {
        [scope, reason] = [4, 'outer'];
        free.add(name);
      } else if (global.has(name)) reason = 'known';
      block.scopes.set(name, scope);
      rows.push({ name, flags, scope, reason });
    }
    verdicts.push({ kind: 'names', block: block.id, bound: before, rows });
    if (!isClass) {
      if (block.type === 'function') local.forEach((name) => inner.bound.add(name));
      bound?.forEach((name) => inner.bound.add(name));
      global.forEach((name) => inner.global.add(name));
    } else inner.bound.add('__class__');
    const wanted = new Set<string>();
    for (const child of block.children) analyze(child, new Set(inner.bound), new Set(inner.global)).forEach((name) => wanted.add(name));
    const cells: string[] = [];
    if (block.type === 'function') {
      for (const [name, scope] of block.scopes) if (scope === 1 && wanted.has(name)) { block.scopes.set(name, 5); cells.push(name); }
    } else if (isClass && wanted.has('__class__')) { block.classCell = true; cells.push('__class__'); }
    const passed = [...wanted].filter((name) => !cells.includes(name)).sort();
    for (const [name, flags] of block.symbols) block.final.set(name, flags | (block.scopes.get(name)! << SHIFT));
    for (const name of passed) {
      const flags = block.final.get(name);
      if (flags !== undefined) { if (isClass && flags & (BOUND | PY_FLAGS.global)) block.final.set(name, flags | PY_FLAGS.freeClass); }
      else if (bound?.has(name)) { block.final.set(name, 4 << SHIFT); block.scopes.set(name, 4); }
    }
    verdicts.push({ kind: 'cells', block: block.id, wanted: [...wanted].sort(), cells: cells.sort(), passed, final: [...block.final].map(([name, flags]) => ({ name, flags })) });
    passed.forEach((name) => free.add(name));
    return free;
  }

  try {
    open('module', 'top', 0, 0, length);
    body.forEach(statement);
    close();
    analyze(blocks[0], undefined, new Set());
    return { blocks, of, marks, verdicts };
  } catch (error) {
    if (error instanceof PyProblem) return { blocks, of, marks, verdicts, problem: error.problem };
    throw error;
  }
}
