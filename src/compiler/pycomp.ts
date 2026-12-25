// From the tree to basic blocks, and from basic blocks to bytecode (原书第 18 讲, Python/compile.c of CPython 3.8).
// Pure functions only.
import { pyConstKey, pyRepr, pyTruth } from './pyconst';
import type { PyBinary, PyCompare, PyConst, PyExpr, PyStmt } from './pylang';
import { pyPeephole, type PyRewrite } from './pypeep';
import { PyProblem, pyMangle, type PyBlock, type PyScopeError, type PySymbols } from './pysym';

/** Numbers of the opcodes in CPython 3.8 (Include/opcode.h). From 90 on they have an argument. */
export const PY_OPCODES = {
  POP_TOP: 1, ROT_TWO: 2, ROT_THREE: 3, DUP_TOP: 4, DUP_TOP_TWO: 5, NOP: 9, UNARY_POSITIVE: 10, UNARY_NEGATIVE: 11, UNARY_NOT: 12, UNARY_INVERT: 15,
  BINARY_POWER: 19, BINARY_MULTIPLY: 20, BINARY_MODULO: 22, BINARY_ADD: 23, BINARY_SUBTRACT: 24, BINARY_SUBSCR: 25, BINARY_FLOOR_DIVIDE: 26, BINARY_TRUE_DIVIDE: 27,
  INPLACE_FLOOR_DIVIDE: 28, INPLACE_TRUE_DIVIDE: 29, INPLACE_ADD: 55, INPLACE_SUBTRACT: 56, INPLACE_MULTIPLY: 57, INPLACE_MODULO: 59, STORE_SUBSCR: 60,
  BINARY_LSHIFT: 62, BINARY_RSHIFT: 63, BINARY_AND: 64, BINARY_XOR: 65, BINARY_OR: 66, INPLACE_POWER: 67, GET_ITER: 68, LOAD_BUILD_CLASS: 71,
  INPLACE_LSHIFT: 75, INPLACE_RSHIFT: 76, INPLACE_AND: 77, INPLACE_XOR: 78, INPLACE_OR: 79, RETURN_VALUE: 83,
  STORE_NAME: 90, UNPACK_SEQUENCE: 92, FOR_ITER: 93, STORE_ATTR: 95, STORE_GLOBAL: 97, LOAD_CONST: 100, LOAD_NAME: 101, BUILD_TUPLE: 102, BUILD_LIST: 103, LOAD_ATTR: 106,
  COMPARE_OP: 107, JUMP_FORWARD: 110, JUMP_IF_FALSE_OR_POP: 111, JUMP_IF_TRUE_OR_POP: 112, JUMP_ABSOLUTE: 113, POP_JUMP_IF_FALSE: 114, POP_JUMP_IF_TRUE: 115, LOAD_GLOBAL: 116,
  LOAD_FAST: 124, STORE_FAST: 125, CALL_FUNCTION: 131, MAKE_FUNCTION: 132, LOAD_CLOSURE: 135, LOAD_DEREF: 136, STORE_DEREF: 137, EXTENDED_ARG: 144, LOAD_CLASSDEREF: 148,
  LOAD_METHOD: 160, CALL_METHOD: 161,
} as const;
export type PyOp = keyof typeof PY_OPCODES;
export const PY_COMPARE_OPS: PyCompare[] = ['<', '<=', '==', '!=', '>', '>=', 'in', 'not in', 'is', 'is not'];
const BINARY: Record<PyBinary, string> = { '+': 'ADD', '-': 'SUBTRACT', '*': 'MULTIPLY', '/': 'TRUE_DIVIDE', '//': 'FLOOR_DIVIDE', '%': 'MODULO', '**': 'POWER', '<<': 'LSHIFT', '>>': 'RSHIFT', '&': 'AND', '|': 'OR', '^': 'XOR' };
export const pyIsRelative = (op: PyOp) => op === 'JUMP_FORWARD' || op === 'FOR_ITER';
export const pyIsAbsolute = (op: PyOp) => op === 'JUMP_ABSOLUTE' || op === 'POP_JUMP_IF_FALSE' || op === 'POP_JUMP_IF_TRUE' || op === 'JUMP_IF_FALSE_OR_POP' || op === 'JUMP_IF_TRUE_OR_POP';
export const pyIsJump = (op: PyOp) => pyIsRelative(op) || pyIsAbsolute(op);

export interface PyInstr { op: PyOp; arg: number; /** Set only where the line number changes. */ line?: number; /** The line it came from. */ source: number; target?: PyBasicBlock }
export interface PyBasicBlock { /** In the order of creation, from 1. */ id: number; instrs: PyInstr[]; next?: PyBasicBlock; returns: boolean; offset: number; depth: number }
export type PyValue = PyConst | { t: 'code'; code: PyCode };
/** One code unit is two bytes: opcode and argument. */
export interface PyUnit { op: PyOp; arg: number }
export interface PyCode {
  name: string;
  qualname: string;
  block: PyBlock;
  argcount: number;
  firstLine: number;
  consts: PyValue[];
  names: string[];
  varnames: string[];
  cellvars: string[];
  freevars: string[];
  stackSize: number;
  flags: number;
  blocks: PyBasicBlock[];
  /** Reachable blocks in the order in which they are written out. */
  order: PyBasicBlock[];
  /** Before and after the peephole pass. */
  plain: PyUnit[];
  code: PyUnit[];
  rewrites: PyRewrite[];
  /** Constants before the peephole pass added any. */
  plainConsts: number;
  /** Byte and line steps; before the peephole pass and after it. */
  plainLines: number[];
  lines: number[];
}
export const pyValueText = (value: PyValue): string => (value.t === 'code' ? `<code ${value.code.name}>` : pyRepr(value));
const valueKey = (value: PyValue): string => (value.t === 'code'
  ? `code ${JSON.stringify([value.code.name, value.code.argcount, value.code.firstLine, value.code.code, value.code.names, value.code.varnames, value.code.cellvars, value.code.freevars, value.code.flags])} ${value.code.consts.map(valueKey).join()}`
  : pyConstKey(value));
export const pyUnits = (arg: number) => (arg > 0xffffff ? 4 : arg > 0xffff ? 3 : arg > 0xff ? 2 : 1);

/** What an instruction does to the height of the stack. */
export function pyStackEffect({ op, arg }: PyUnit, jump: boolean): number {
  switch (op) {
    case 'POP_TOP': case 'RETURN_VALUE': case 'STORE_NAME': case 'STORE_GLOBAL': case 'STORE_FAST': case 'STORE_DEREF': case 'COMPARE_OP': case 'BINARY_SUBSCR': case 'POP_JUMP_IF_FALSE': case 'POP_JUMP_IF_TRUE': return -1;
    case 'DUP_TOP': case 'LOAD_CONST': case 'LOAD_NAME': case 'LOAD_GLOBAL': case 'LOAD_FAST': case 'LOAD_CLOSURE': case 'LOAD_DEREF': case 'LOAD_CLASSDEREF': case 'LOAD_METHOD': case 'LOAD_BUILD_CLASS': return 1;
    case 'DUP_TOP_TWO': return 2;
    case 'STORE_ATTR': return -2;
    case 'STORE_SUBSCR': return -3;
    case 'UNPACK_SEQUENCE': return arg - 1;
    case 'BUILD_TUPLE': case 'BUILD_LIST': return 1 - arg;
    case 'CALL_FUNCTION': return -arg;
    case 'CALL_METHOD': return -arg - 1;
    case 'MAKE_FUNCTION': return -1 - (arg & 1 ? 1 : 0) - (arg & 8 ? 1 : 0);
    case 'FOR_ITER': return jump ? -1 : 1;
    case 'JUMP_IF_FALSE_OR_POP': case 'JUMP_IF_TRUE_OR_POP': return jump ? 0 : -1;
    default: return /^(BINARY|INPLACE)_/.test(op) ? -1 : 0;
  }
}

interface Unit {
  block: PyBlock;
  name: string;
  qualname: string;
  argcount: number;
  firstLine: number;
  owner?: string;
  consts: PyValue[];
  constKeys: Map<string, number>;
  names: string[];
  varnames: string[];
  cellvars: string[];
  freevars: string[];
  blocks: PyBasicBlock[];
  current: PyBasicBlock;
  loops: { loop?: PyBasicBlock; end?: PyBasicBlock; isFor: boolean }[];
  line: number;
  lineSet: boolean;
  outer?: Unit;
}

export function pyCompile(body: PyStmt[], symbols: PySymbols): { codes: PyCode[]; top?: PyCode; problem?: PyScopeError } {
  const codes: PyCode[] = [];
  let unit!: Unit;
  /** Above zero while code is visited that can never run: names are still collected, instructions are not. */
  let silent = 0;

  const index = (list: string[], name: string) => { const at = list.indexOf(name); return at >= 0 ? at : list.push(name) - 1; };
  const newBlock = () => { const block: PyBasicBlock = { id: unit.blocks.length + 1, instrs: [], returns: false, offset: 0, depth: -1 }; unit.blocks.push(block); return block; };
  const use = (block: PyBasicBlock) => { unit.current.next = block; unit.current = block; };
  const emit = (op: PyOp, arg = 0, target?: PyBasicBlock) => {
    if (silent) return;
    unit.current.instrs.push({ op, arg, target, source: unit.line, line: unit.lineSet ? undefined : unit.line });
    unit.lineSet = true;
    if (op === 'RETURN_VALUE') unit.current.returns = true;
  };
  const addConst = (value: PyValue) => {
    const key = valueKey(value);
    if (!unit.constKeys.has(key)) unit.constKeys.set(key, unit.consts.push(value) - 1);
    return unit.constKeys.get(key)!;
  };
  const loadConst = (value: PyValue) => { if (!silent) emit('LOAD_CONST', addConst(value)); };
  const NONE: PyConst = { t: 'none' };
  const mangle = (name: string) => pyMangle(unit.owner, name);

  function nameOp(raw: string, store: boolean) {
    const name = mangle(raw);
    const scope = unit.block.scopes.get(name) ?? 0;
    const inFunction = unit.block.type === 'function';
    const act = store ? 'STORE' : 'LOAD';
    if (scope === 4 || scope === 5) {
      const slot = scope === 5 ? unit.cellvars.indexOf(name) : unit.cellvars.length + unit.freevars.indexOf(name);
      emit(!store && unit.block.type === 'class' ? 'LOAD_CLASSDEREF' : `${act}_DEREF`, slot);
    } else if (scope === 1 && inFunction) { if (!silent) emit(`${act}_FAST`, index(unit.varnames, name)); }
    else emit(scope === 2 || (scope === 3 && inFunction) ? `${act}_GLOBAL` : `${act}_NAME`, index(unit.names, name));
  }
  const nameArg = (op: PyOp, name: string) => { if (!silent) emit(op, index(unit.names, mangle(name))); };

  function enter(block: PyBlock, name: string, line: number) {
    const outer = unit as Unit | undefined;
    const sorted = (test: (name: string) => boolean) => [...block.final.keys()].filter(test).sort();
    const next: Unit = {
      block, name, qualname: name, argcount: block.params.length, firstLine: line, owner: outer?.owner, consts: [], constKeys: new Map(), names: [], varnames: [...block.params],
      cellvars: block.classCell ? ['__class__'] : sorted((item) => block.scopes.get(item) === 5),
      freevars: sorted((item) => block.scopes.get(item) === 4 || (block.final.get(item)! & 64) > 0),
      blocks: [], current: undefined as unknown as PyBasicBlock, loops: [], line: 0, lineSet: false, outer,
    };
    if (outer && outer.outer) {
      // A name declared global keeps its plain name.
      const forced = block.type !== 'module' && name !== '<lambda>' && outer.block.scopes.get(pyMangle(outer.owner, name)) === 2;
      if (!forced) next.qualname = `${outer.qualname}${outer.block.type === 'function' ? '.<locals>' : ''}.${name}`;
    }
    unit = next;
    unit.current = newBlock();
  }
  const leave = () => { unit = unit.outer!; };

  function makeFunction(code: PyCode, flags: number, qualname: string) {
    if (code.freevars.length) {
      for (const name of code.freevars) {
        const cell = (unit.block.type === 'class' && name === '__class__') || unit.block.scopes.get(name) === 5;
        emit('LOAD_CLOSURE', cell ? unit.cellvars.indexOf(name) : unit.cellvars.length + unit.freevars.indexOf(name));
      }
      emit('BUILD_TUPLE', code.freevars.length);
    }
    loadConst({ t: 'code', code });
    loadConst({ t: 'str', v: qualname });
    emit('MAKE_FUNCTION', flags | (code.freevars.length ? 8 : 0));
  }
  const defaults = (list: PyExpr[]) => { if (!list.length) return 0; list.forEach(visit); emit('BUILD_TUPLE', list.length); return 1; };
  const docOf = (stmts: PyStmt[]) => { const first = stmts[0]; return first?.kind === 'expr' && first.value.kind === 'const' && first.value.value.t === 'str' && !first.value.joined ? first.value : undefined; };

  /** A module or class body: a docstring is stored under __doc__. */
  function suite(stmts: PyStmt[]) {
    const doc = docOf(stmts);
    if (doc) { visit(doc); nameOp('__doc__', true); }
    (doc ? stmts.slice(1) : stmts).forEach(statement);
  }

  function visit(expr: PyExpr): void {
    const line = unit.line;
    if (expr.line !== line) { unit.line = expr.line; unit.lineSet = false; }
    expression(expr);
    if (unit.line !== line) { unit.line = line; unit.lineSet = false; }
  }
  function expression(expr: PyExpr) {
    switch (expr.kind) {
      case 'const': loadConst(expr.value); return;
      case 'name': nameOp(expr.name, false); return;
      case 'binary': visit(expr.left); visit(expr.right); emit(`BINARY_${BINARY[expr.op]}` as PyOp); return;
      case 'unary': visit(expr.value); emit(({ '-': 'UNARY_NEGATIVE', '+': 'UNARY_POSITIVE', '~': 'UNARY_INVERT', not: 'UNARY_NOT' } as const)[expr.op]); return;
      case 'bool': {
        const end = newBlock();
        expr.items.slice(0, -1).forEach((item) => { visit(item); emit(expr.op === 'and' ? 'JUMP_IF_FALSE_OR_POP' : 'JUMP_IF_TRUE_OR_POP', 0, end); });
        visit(expr.items[expr.items.length - 1]);
        use(end);
        return;
      }
      case 'compare': {
        visit(expr.left);
        const last = expr.ops.length - 1;
        if (!last) { visit(expr.items[0]); emit('COMPARE_OP', PY_COMPARE_OPS.indexOf(expr.ops[0])); return; }
        const cleanup = newBlock();
        for (let at = 0; at < last; at++) { chainLink(expr.items[at], expr.ops[at]); emit('JUMP_IF_FALSE_OR_POP', 0, cleanup); use(newBlock()); }
        visit(expr.items[last]);
        emit('COMPARE_OP', PY_COMPARE_OPS.indexOf(expr.ops[last]));
        const end = newBlock();
        emit('JUMP_FORWARD', 0, end);
        use(cleanup);
        emit('ROT_TWO');
        emit('POP_TOP');
        use(end);
        return;
      }
      case 'call':
        if (expr.callee.kind === 'attribute') {
          visit(expr.callee.value);
          nameArg('LOAD_METHOD', expr.callee.name);
          expr.args.forEach(visit);
          emit('CALL_METHOD', expr.args.length);
          return;
        }
        visit(expr.callee);
        expr.args.forEach(visit);
        emit('CALL_FUNCTION', expr.args.length);
        return;
      case 'attribute': visit(expr.value); nameArg('LOAD_ATTR', expr.name); return;
      case 'subscript': visit(expr.value); visit(expr.index); emit('BINARY_SUBSCR'); return;
      case 'tuple': case 'list': expr.items.forEach(visit); emit(expr.kind === 'tuple' ? 'BUILD_TUPLE' : 'BUILD_LIST', expr.items.length); return;
      case 'lambda': {
        const flags = defaults(expr.defaults);
        enter(symbols.of.get(expr)!, '<lambda>', expr.line);
        addConst(NONE);
        visit(expr.body);
        emit('RETURN_VALUE');
        const code = assemble();
        leave();
        makeFunction(code, flags, code.qualname);
        return;
      }
      case 'if': {
        const end = newBlock();
        const next = newBlock();
        jumpIf(expr.test, next, false);
        visit(expr.body);
        emit('JUMP_FORWARD', 0, end);
        use(next);
        visit(expr.other);
        use(end);
      }
    }
  }
  const chainLink = (item: PyExpr, op: PyCompare) => { visit(item); emit('DUP_TOP'); emit('ROT_THREE'); emit('COMPARE_OP', PY_COMPARE_OPS.indexOf(op)); };
  function store(expr: PyExpr) {
    const line = unit.line;
    if (expr.line !== line) { unit.line = expr.line; unit.lineSet = false; }
    if (expr.kind === 'name') nameOp(expr.name, true);
    else if (expr.kind === 'attribute') { visit(expr.value); nameArg('STORE_ATTR', expr.name); }
    else if (expr.kind === 'subscript') { visit(expr.value); visit(expr.index); emit('STORE_SUBSCR'); }
    else if (expr.kind === 'tuple' || expr.kind === 'list') { emit('UNPACK_SEQUENCE', expr.items.length); expr.items.forEach(store); }
    if (unit.line !== line) { unit.line = line; unit.lineSet = false; }
  }
  /** A condition that is only needed for a jump: `and`, `or` and `not` become jumps and leave no value behind. */
  function jumpIf(expr: PyExpr, next: PyBasicBlock, when: boolean) {
    if (expr.kind === 'unary' && expr.op === 'not') { jumpIf(expr.value, next, !when); return; }
    if (expr.kind === 'bool') {
      const early = expr.op === 'or';
      const next2 = early !== when ? newBlock() : next;
      expr.items.slice(0, -1).forEach((item) => jumpIf(item, next2, early));
      jumpIf(expr.items[expr.items.length - 1], next, when);
      if (next2 !== next) use(next2);
      return;
    }
    if (expr.kind === 'if') {
      const end = newBlock();
      const next2 = newBlock();
      jumpIf(expr.test, next2, false);
      jumpIf(expr.body, next, when);
      emit('JUMP_FORWARD', 0, end);
      use(next2);
      jumpIf(expr.other, next, when);
      use(end);
      return;
    }
    if (expr.kind === 'compare' && expr.ops.length > 1) {
      const last = expr.ops.length - 1;
      const cleanup = newBlock();
      visit(expr.left);
      for (let at = 0; at < last; at++) { chainLink(expr.items[at], expr.ops[at]); emit('POP_JUMP_IF_FALSE', 0, cleanup); use(newBlock()); }
      visit(expr.items[last]);
      emit('COMPARE_OP', PY_COMPARE_OPS.indexOf(expr.ops[last]));
      emit(when ? 'POP_JUMP_IF_TRUE' : 'POP_JUMP_IF_FALSE', 0, next);
      const end = newBlock();
      emit('JUMP_FORWARD', 0, end);
      use(cleanup);
      emit('POP_TOP');
      if (!when) emit('JUMP_FORWARD', 0, next);
      use(end);
      return;
    }
    visit(expr);
    emit(when ? 'POP_JUMP_IF_TRUE' : 'POP_JUMP_IF_FALSE', 0, next);
  }
  const quietly = (action: () => void) => { silent++; action(); silent--; };
  const known = (expr: PyExpr) => (expr.kind === 'const' ? pyTruth(expr.value) : undefined);
  const wrong = (stmt: PyStmt, text: string) => new PyProblem({ text, line: stmt.line, start: stmt.start, end: stmt.end, phase: 'code' });

  function statement(stmt: PyStmt) {
    unit.line = stmt.line;
    unit.lineSet = false;
    switch (stmt.kind) {
      case 'def': {
        const flags = defaults(stmt.defaults);
        enter(symbols.of.get(stmt)!, stmt.name, stmt.line);
        const doc = docOf(stmt.body);
        addConst(doc && doc.kind === 'const' ? doc.value : NONE);
        stmt.body.forEach(statement);
        const code = assemble();
        leave();
        makeFunction(code, flags, code.qualname);
        nameOp(stmt.name, true);
        return;
      }
      case 'class': {
        enter(symbols.of.get(stmt)!, stmt.name, stmt.line);
        unit.owner = stmt.name;
        nameOp('__name__', false);
        nameOp('__module__', true);
        loadConst({ t: 'str', v: unit.qualname });
        nameOp('__qualname__', true);
        suite(stmt.body);
        if (unit.block.classCell) { emit('LOAD_CLOSURE', 0); emit('DUP_TOP'); nameOp('__classcell__', true); } else loadConst(NONE);
        emit('RETURN_VALUE');
        const code = assemble();
        leave();
        emit('LOAD_BUILD_CLASS');
        makeFunction(code, 0, stmt.name);
        loadConst({ t: 'str', v: stmt.name });
        stmt.bases.forEach(visit);
        emit('CALL_FUNCTION', 2 + stmt.bases.length);
        nameOp(stmt.name, true);
        return;
      }
      case 'return': {
        if (unit.block.type !== 'function') throw wrong(stmt, "'return' outside function");
        const kept = stmt.value && stmt.value.kind !== 'const';
        if (kept) visit(stmt.value!);
        // The iterator of every for loop that is left is still on the stack.
        for (const { isFor } of [...unit.loops].reverse()) if (isFor) { if (kept) emit('ROT_TWO'); emit('POP_TOP'); }
        if (!stmt.value) loadConst(NONE);
        else if (!kept) visit(stmt.value);
        emit('RETURN_VALUE');
        return;
      }
      case 'assign':
        visit(stmt.value);
        stmt.targets.forEach((target, at) => { if (at < stmt.targets.length - 1) emit('DUP_TOP'); store(target); });
        return;
      case 'augmented': {
        const { target, value } = stmt;
        const op = `INPLACE_${BINARY[stmt.op]}` as PyOp;
        if (target.kind === 'name') { nameOp(target.name, false); visit(value); emit(op); nameOp(target.name, true); return; }
        const line = unit.line;
        const at = (action: () => void) => { if (target.line !== line) { unit.line = target.line; unit.lineSet = false; } action(); if (unit.line !== line) { unit.line = line; unit.lineSet = false; } };
        if (target.kind === 'attribute') {
          at(() => { visit(target.value); emit('DUP_TOP'); nameArg('LOAD_ATTR', target.name); });
          visit(value);
          emit(op);
          at(() => { emit('ROT_TWO'); nameArg('STORE_ATTR', target.name); });
        } else if (target.kind === 'subscript') {
          at(() => { visit(target.value); visit(target.index); emit('DUP_TOP_TWO'); emit('BINARY_SUBSCR'); });
          visit(value);
          emit(op);
          at(() => { emit('ROT_THREE'); emit('STORE_SUBSCR'); });
        }
        return;
      }
      case 'for': {
        const start = newBlock();
        const cleanup = newBlock();
        const end = newBlock();
        unit.loops.push({ loop: start, end, isFor: true });
        visit(stmt.iter);
        emit('GET_ITER');
        use(start);
        emit('FOR_ITER', 0, cleanup);
        store(stmt.target);
        stmt.body.forEach(statement);
        emit('JUMP_ABSOLUTE', 0, start);
        use(cleanup);
        unit.loops.pop();
        stmt.other.forEach(statement);
        use(end);
        return;
      }
      case 'while': {
        const constant = known(stmt.test);
        if (constant === false) {
          quietly(() => { unit.loops.push({ isFor: false }); stmt.body.forEach(statement); unit.loops.pop(); });
          stmt.other.forEach(statement);
          return;
        }
        const loop = newBlock();
        const end = newBlock();
        const anchor = constant === undefined ? newBlock() : undefined;
        if (stmt.other.length) newBlock();
        use(loop);
        unit.loops.push({ loop, end, isFor: false });
        if (anchor) jumpIf(stmt.test, anchor, false);
        stmt.body.forEach(statement);
        emit('JUMP_ABSOLUTE', 0, loop);
        if (anchor) use(anchor);
        unit.loops.pop();
        stmt.other.forEach(statement);
        use(end);
        return;
      }
      case 'if': {
        const end = newBlock();
        const constant = known(stmt.test);
        if (constant === false) { quietly(() => stmt.body.forEach(statement)); stmt.other.forEach(statement); }
        else if (constant) { stmt.body.forEach(statement); quietly(() => stmt.other.forEach(statement)); }
        else {
          const next = stmt.other.length ? newBlock() : end;
          jumpIf(stmt.test, next, false);
          stmt.body.forEach(statement);
          if (stmt.other.length) { emit('JUMP_FORWARD', 0, end); use(next); stmt.other.forEach(statement); }
        }
        use(end);
        return;
      }
      case 'expr':
        if (stmt.value.kind === 'const' && !stmt.value.joined) return;
        visit(stmt.value);
        emit('POP_TOP');
        return;
      case 'break': case 'continue': {
        const loop = unit.loops[unit.loops.length - 1];
        if (!loop) throw wrong(stmt, stmt.kind === 'break' ? "'break' outside loop" : "'continue' not properly in loop");
        if (stmt.kind === 'break' && loop.isFor) emit('POP_TOP');
        emit('JUMP_ABSOLUTE', 0, stmt.kind === 'break' ? loop.end : loop.loop);
      }
    }
  }

  function assemble(): PyCode {
    const wasSilent = silent;
    if (!unit.current.returns) { use(newBlock()); loadConst(NONE); emit('RETURN_VALUE'); }
    const { blocks } = unit;
    if (!unit.firstLine) unit.firstLine = blocks[0].instrs[0]?.line ?? 1;
    // Depth first: a chain of `next` first, then what each block of the chain jumps to, from the end of the chain.
    const seen = new Set<PyBasicBlock>();
    const post: PyBasicBlock[] = [];
    const walk = (first: PyBasicBlock) => {
      const chain: PyBasicBlock[] = [];
      for (let block: PyBasicBlock | undefined = first; block && !seen.has(block); block = block.next) { seen.add(block); chain.push(block); }
      for (const block of chain.reverse()) { block.instrs.forEach(({ target }) => { if (target) walk(target); }); post.push(block); }
    };
    walk(blocks[0]);
    const order = post.reverse();
    const sizeOf = (block: PyBasicBlock) => block.instrs.reduce((sum, instr) => sum + pyUnits(instr.arg), 0);
    for (let again = true; again;) {
      again = false;
      let total = 0;
      for (const block of order) { block.offset = total; total += sizeOf(block); }
      for (const block of blocks) {
        let at = block.offset;
        for (const instr of block.instrs) {
          const size = pyUnits(instr.arg);
          at += size;
          if (!instr.target) continue;
          instr.arg = 2 * (pyIsRelative(instr.op) ? instr.target.offset - at : instr.target.offset);
          if (pyUnits(instr.arg) !== size) again = true;
        }
      }
    }
    const plain: PyUnit[] = [];
    const plainLines: number[] = [];
    let [lineAt, line] = [0, unit.firstLine];
    for (const block of order) for (const instr of block.instrs) {
      if (instr.line !== undefined && instr.line !== 0) {
        let bytes = (plain.length - lineAt) * 2;
        let lines = instr.line - line;
        if (bytes || lines) {
          for (; bytes > 255; bytes -= 255) plainLines.push(255, 0);
          // Steps of lines fit a signed byte.
          for (const limit = lines < 0 ? -128 : 127; lines < -128 || lines > 127; lines -= limit) { plainLines.push(bytes, limit); bytes = 0; }
          plainLines.push(bytes, lines);
          [lineAt, line] = [plain.length, instr.line];
        }
      }
      pyEncode(instr.op, instr.arg, pyUnits(instr.arg)).forEach((item) => plain.push(item));
    }
    const plainConsts = unit.consts.length;
    const { code, rewrites, lines, consts } = pyPeephole(plain, unit.consts, plainLines);
    const flags = (unit.block.type === 'function' ? 3 | (unit.block.nested ? 16 : 0) : 0) | (unit.cellvars.length || unit.freevars.length ? 0 : 64);
    const result: PyCode = {
      name: unit.name, qualname: unit.qualname, block: unit.block, argcount: unit.argcount, firstLine: unit.firstLine, consts, names: unit.names, varnames: unit.varnames, cellvars: unit.cellvars, freevars: unit.freevars,
      stackSize: depthOf(blocks[0]), flags, blocks, order, plain, code, rewrites, plainConsts, plainLines, lines,
    };
    silent = wasSilent;
    if (!silent) codes.push(result);
    return result;
  }
  function depthOf(entry: PyBasicBlock): number {
    let most = 0;
    const stack = [entry];
    entry.depth = 0;
    const push = (block: PyBasicBlock, depth: number) => { if (block.depth < depth) { block.depth = depth; stack.push(block); } };
    while (stack.length) {
      const block = stack.pop()!;
      let { depth } = block;
      let falls = true;
      for (const instr of block.instrs) {
        most = Math.max(most, depth + pyStackEffect(instr, false));
        if (instr.target) { const there = depth + pyStackEffect(instr, true); most = Math.max(most, there); push(instr.target, there); }
        depth += pyStackEffect(instr, false);
        if (instr.op === 'JUMP_ABSOLUTE' || instr.op === 'JUMP_FORWARD' || instr.op === 'RETURN_VALUE') { falls = false; break; }
      }
      if (falls && block.next) push(block.next, depth);
    }
    return most;
  }

  try {
    enter(symbols.blocks[0], '<module>', 0);
    if (body.length) unit.line = body[0].line;
    suite(body);
    const top = assemble();
    return { codes, top };
  } catch (error) {
    if (error instanceof PyProblem) return { codes, problem: error.problem };
    throw error;
  }
}
/** An argument above 255 needs EXTENDED_ARG in front. */
export function pyEncode(op: PyOp, arg: number, size: number): PyUnit[] {
  const units: PyUnit[] = [];
  for (let at = size - 1; at > 0; at--) units.push({ op: 'EXTENDED_ARG', arg: (arg >>> (8 * at)) & 255 });
  units.push({ op, arg: arg & 255 });
  return units;
}
